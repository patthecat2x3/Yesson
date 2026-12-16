import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { validateBlobKey } from '../keys.js';
import {
  BlobIntegrityError,
  BlobNotFoundError,
  type BlobMeta,
  type BlobRange,
  type BlobStore,
} from '../types.js';

const META_SUFFIX = '.meta.json';
const TMP_PREFIX = '.tmp-';

export interface LocalFsBlobStoreOptions {
  rootDir: string;
}

export class LocalFsBlobStore implements BlobStore {
  private readonly rootDir: string;

  constructor(options: LocalFsBlobStoreOptions) {
    this.rootDir = path.resolve(options.rootDir);
  }

  private resolveBlobPath(key: string): string {
    const safeKey = validateBlobKey(key);
    const fullPath = path.resolve(this.rootDir, safeKey);
    const relative = path.relative(this.rootDir, fullPath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`Blob key escapes storage root: "${key}"`);
    }
    return fullPath;
  }

  private resolveMetaPath(blobPath: string): string {
    return `${blobPath}${META_SUFFIX}`;
  }

  async put(key: string, body: ReadableStream<Uint8Array>, meta: BlobMeta): Promise<void> {
    const blobPath = this.resolveBlobPath(key);
    const dir = path.dirname(blobPath);
    await mkdir(dir, { recursive: true });

    const tmpPath = path.join(dir, `${TMP_PREFIX}${randomUUID()}`);
    const hash = createHash('sha256');
    let writtenBytes = 0;

    const reader = body.getReader();
    const writer = createWriteStream(tmpPath);

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        hash.update(value);
        writtenBytes += value.byteLength;
        if (!writer.write(value)) {
          await new Promise<void>((resolve, reject) => {
            writer.once('drain', resolve);
            writer.once('error', reject);
          });
        }
      }

      await new Promise<void>((resolve, reject) => {
        writer.end(() => resolve());
        writer.once('error', reject);
      });

      const actualSha256 = hash.digest('hex');
      if (meta.sha256 && actualSha256 !== meta.sha256.toLowerCase()) {
        throw new BlobIntegrityError(
          `SHA-256 mismatch for "${key}": expected ${meta.sha256}, got ${actualSha256}`,
        );
      }
      if (writtenBytes !== meta.contentLength) {
        throw new BlobIntegrityError(
          `Content length mismatch for "${key}": expected ${meta.contentLength}, got ${writtenBytes}`,
        );
      }

      await rename(tmpPath, blobPath);
      const persistedMeta: BlobMeta = {
        contentType: meta.contentType,
        contentLength: writtenBytes,
        sha256: actualSha256,
        ...(meta.originalFilename !== undefined ? { originalFilename: meta.originalFilename } : {}),
      };
      await writeFile(this.resolveMetaPath(blobPath), JSON.stringify(persistedMeta), 'utf8');
    } catch (err) {
      writer.destroy();
      await rm(tmpPath, { force: true }).catch(() => undefined);
      throw err;
    } finally {
      reader.releaseLock();
    }
  }

  async get(key: string, range?: BlobRange): Promise<ReadableStream<Uint8Array>> {
    const blobPath = this.resolveBlobPath(key);
    try {
      await stat(blobPath);
    } catch {
      throw new BlobNotFoundError(key);
    }

    const streamOptions =
      range !== undefined
        ? {
            start: range.start,
            ...(range.end !== undefined ? { end: range.end } : {}),
          }
        : undefined;

    const nodeStream = createReadStream(blobPath, streamOptions);
    return Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
  }

  async head(key: string): Promise<BlobMeta | null> {
    const blobPath = this.resolveBlobPath(key);
    try {
      const raw = await readFile(this.resolveMetaPath(blobPath), 'utf8');
      return JSON.parse(raw) as BlobMeta;
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    const blobPath = this.resolveBlobPath(key);
    await rm(blobPath, { force: true });
    await rm(this.resolveMetaPath(blobPath), { force: true });
  }

  async *list(prefix: string): AsyncIterable<string> {
    const normalizedPrefix = prefix.replace(/\\/g, '/').replace(/^\/+/, '');

    const walk = async function* (rootDir: string, currentDir: string): AsyncIterable<string> {
      let entries;
      try {
        entries = await readdir(currentDir, { withFileTypes: true });
      } catch {
        return;
      }

      entries.sort((a, b) => a.name.localeCompare(b.name));

      for (const entry of entries) {
        if (entry.name.startsWith(TMP_PREFIX)) {
          continue;
        }
        const fullPath = path.join(currentDir, entry.name);
        if (entry.isDirectory()) {
          yield* walk(rootDir, fullPath);
        } else if (entry.isFile() && !entry.name.endsWith(META_SUFFIX)) {
          const relKey = path.relative(rootDir, fullPath).replace(/\\/g, '/');
          if (!normalizedPrefix || relKey.startsWith(normalizedPrefix)) {
            yield relKey;
          }
        }
      }
    };

    yield* walk(this.rootDir, this.rootDir);
  }
}
