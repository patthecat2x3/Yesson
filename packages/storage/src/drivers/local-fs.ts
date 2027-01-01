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
const WINDOWS_RENAME_CONFLICT_CODES = new Set(['EPERM', 'EEXIST', 'EBUSY', 'EACCES']);

function isRenameConflictError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' && WINDOWS_RENAME_CONFLICT_CODES.has(code);
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function hashFileSha256(filePath: string): Promise<{ sha256: string; byteSize: number }> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    let byteSize = 0;
    const stream = createReadStream(filePath);
    stream.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      hash.update(buf);
      byteSize += buf.byteLength;
    });
    stream.on('error', reject);
    stream.on('end', () => resolve({ sha256: hash.digest('hex'), byteSize }));
  });
}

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
            const onDrain = (): void => {
              writer.off('error', onError);
              resolve();
            };
            const onError = (err: Error): void => {
              writer.off('drain', onDrain);
              reject(err);
            };
            writer.once('drain', onDrain);
            writer.once('error', onError);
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

      await this.commitBlobAtomically(tmpPath, blobPath, actualSha256, writtenBytes);
      const persistedMeta: BlobMeta = {
        contentType: meta.contentType,
        contentLength: writtenBytes,
        sha256: actualSha256,
        ...(meta.originalFilename !== undefined ? { originalFilename: meta.originalFilename } : {}),
      };
      await this.commitMetaAtomically(this.resolveMetaPath(blobPath), persistedMeta);
    } catch (err) {
      writer.destroy();
      await rm(tmpPath, { force: true }).catch(() => undefined);
      throw err;
    } finally {
      reader.releaseLock();
    }
  }

  /**
   * Moves `tmpPath` into `blobPath`, cleanly handling concurrent identical-SHA-256
   * Windows `EPERM`/`EEXIST`/`EBUSY` rename collisions (BUG-034).
   */
  private async commitBlobAtomically(
    tmpPath: string,
    blobPath: string,
    expectedSha256: string,
    expectedLength: number,
  ): Promise<void> {
    const maxAttempts = 6;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await rename(tmpPath, blobPath);
        return;
      } catch (err) {
        if (!isRenameConflictError(err)) {
          throw err;
        }
        try {
          const existingStat = await stat(blobPath);
          if (existingStat.isFile() && existingStat.size === expectedLength) {
            const existing = await hashFileSha256(blobPath);
            if (existing.byteSize === expectedLength && existing.sha256 === expectedSha256) {
              // Concurrent identical upload won the race; discard our temp file cleanly
              await rm(tmpPath, { force: true }).catch(() => undefined);
              return;
            }
          }
        } catch {
          // Target file may still be mid-commit or briefly locked; fall through to retry
        }
        if (attempt === maxAttempts) {
          throw err;
        }
        await sleepMs(15 * attempt);
      }
    }
  }

  /**
   * Atomically writes `.meta.json` via a temp file + rename so concurrent uploads
   * never truncate or corrupt metadata JSON on Windows or POSIX.
   */
  private async commitMetaAtomically(metaPath: string, persistedMeta: BlobMeta): Promise<void> {
    const tmpMetaPath = path.join(path.dirname(metaPath), `${TMP_PREFIX}${randomUUID()}.meta.tmp`);
    const payload = JSON.stringify(persistedMeta);
    try {
      await writeFile(tmpMetaPath, payload, 'utf8');
      const maxAttempts = 6;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          await rename(tmpMetaPath, metaPath);
          return;
        } catch (err) {
          if (!isRenameConflictError(err)) {
            throw err;
          }
          try {
            const raw = await readFile(metaPath, 'utf8');
            const parsed = JSON.parse(raw) as Partial<BlobMeta>;
            if (
              parsed.sha256 === persistedMeta.sha256 &&
              parsed.contentLength === persistedMeta.contentLength
            ) {
              await rm(tmpMetaPath, { force: true }).catch(() => undefined);
              return;
            }
          } catch {
            // Concurrent metadata rename in progress; retry
          }
          if (attempt === maxAttempts) {
            throw err;
          }
          await sleepMs(15 * attempt);
        }
      }
    } catch (err) {
      await rm(tmpMetaPath, { force: true }).catch(() => undefined);
      throw err;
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
    let normalizedPrefix = prefix.replace(/\\/g, '/');
    let start = 0;
    while (start < normalizedPrefix.length && normalizedPrefix.charCodeAt(start) === 47) {
      start += 1;
    }
    normalizedPrefix = start === 0 ? normalizedPrefix : normalizedPrefix.slice(start);

    const resolvedRoot = path.resolve(this.rootDir);
    const rootPrefix = `${resolvedRoot}${path.sep}`;

    const walk = async function* (currentDir: string): AsyncIterable<string> {
      const resolvedCurrent = path.resolve(currentDir);
      if (resolvedCurrent !== resolvedRoot && !resolvedCurrent.startsWith(rootPrefix)) {
        return;
      }

      let entries;
      try {
        entries = await readdir(resolvedCurrent, { withFileTypes: true });
      } catch {
        return;
      }

      entries.sort((a, b) => a.name.localeCompare(b.name));

      for (const entry of entries) {
        if (entry.name.startsWith(TMP_PREFIX)) {
          continue;
        }
        const fullPath = path.resolve(resolvedCurrent, entry.name);
        if (!fullPath.startsWith(rootPrefix)) {
          continue;
        }
        if (entry.isDirectory()) {
          yield* walk(fullPath);
        } else if (entry.isFile() && !entry.name.endsWith(META_SUFFIX)) {
          const relKey = path.relative(resolvedRoot, fullPath).replace(/\\/g, '/');
          if (!normalizedPrefix || relKey.startsWith(normalizedPrefix)) {
            yield relKey;
          }
        }
      }
    };

    yield* walk(resolvedRoot);
  }
}
