import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BlobIntegrityError,
  BlobNotFoundError,
  LocalFsBlobStore,
  S3BlobStore,
  buildContentAddressedKey,
  bytesToStream,
  createBlobStore,
  hashBytesSha256,
  streamToBytes,
} from './index.js';

async function collectKeys(iterable: AsyncIterable<string>): Promise<string[]> {
  const keys: string[] = [];
  for await (const key of iterable) {
    keys.push(key);
  }
  return keys;
}

describe('@yesson/storage — key builder', () => {
  it('builds content-addressed SHA-256 keys', () => {
    const data = new TextEncoder().encode('hello yesson');
    const digest = hashBytesSha256(data);
    const key = buildContentAddressedKey(digest);
    expect(key).toBe(`blobs/sha256/${digest.slice(0, 2)}/${digest.slice(2, 4)}/${digest}`);
  });

  it('rejects invalid SHA-256 hashes', () => {
    expect(() => buildContentAddressedKey('not-a-hash')).toThrow();
  });
});

describe('@yesson/storage — LocalFsBlobStore', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('supports put, head, get (full + range), list, delete, and checksum verification', async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-blob-'));
    tempDirs.push(rootDir);

    const store = createBlobStore({ driver: 'local-fs', rootDir });
    expect(store).toBeInstanceOf(LocalFsBlobStore);

    const payload = new TextEncoder().encode('0123456789abcdef');
    const sha256 = hashBytesSha256(payload);
    const key = buildContentAddressedKey(sha256);

    await store.put(key, bytesToStream(payload), {
      contentType: 'text/plain',
      contentLength: payload.byteLength,
      sha256,
      originalFilename: 'sample.txt',
    });

    const head = await store.head(key);
    expect(head).toEqual({
      contentType: 'text/plain',
      contentLength: payload.byteLength,
      sha256,
      originalFilename: 'sample.txt',
    });

    const fullBytes = await streamToBytes(await store.get(key));
    expect(new TextDecoder().decode(fullBytes)).toBe('0123456789abcdef');

    const sliceBytes = await streamToBytes(await store.get(key, { start: 4, end: 9 }));
    expect(new TextDecoder().decode(sliceBytes)).toBe('456789');

    const listed = await collectKeys(store.list('blobs/sha256/'));
    expect(listed).toEqual([key]);

    await store.delete(key);
    expect(await store.head(key)).toBeNull();
    await expect(store.get(key)).rejects.toBeInstanceOf(BlobNotFoundError);
  });

  it('rejects corrupted payloads on put', async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-blob-err-'));
    tempDirs.push(rootDir);

    const store = new LocalFsBlobStore({ rootDir });
    const payload = new TextEncoder().encode('actual');
    await expect(
      store.put('blobs/test.bin', bytesToStream(payload), {
        contentType: 'application/octet-stream',
        contentLength: payload.byteLength,
        sha256: '0'.repeat(64),
      }),
    ).rejects.toBeInstanceOf(BlobIntegrityError);
  });
});

describe('@yesson/storage — S3BlobStore (mocked S3 client)', () => {
  interface StoredObject {
    bytes: Uint8Array;
    contentType: string;
    metadata: Record<string, string>;
  }

  function createMockS3Client() {
    const objects = new Map<string, StoredObject>();

    const send = async (command: unknown): Promise<unknown> => {
      if (command instanceof PutObjectCommand) {
        const key = command.input.Key!;
        const body = command.input.Body as Uint8Array;
        objects.set(key, {
          bytes: new Uint8Array(body),
          contentType: command.input.ContentType ?? 'application/octet-stream',
          metadata: command.input.Metadata ?? {},
        });
        return {};
      }

      if (command instanceof HeadObjectCommand) {
        const obj = objects.get(command.input.Key!);
        if (!obj) {
          const err = new Error('NotFound') as Error & {
            $metadata: { httpStatusCode: number };
          };
          err.name = 'NotFound';
          err.$metadata = { httpStatusCode: 404 };
          throw err;
        }
        return {
          ContentType: obj.contentType,
          ContentLength: obj.bytes.byteLength,
          Metadata: obj.metadata,
        };
      }

      if (command instanceof GetObjectCommand) {
        const obj = objects.get(command.input.Key!);
        if (!obj) {
          const err = new Error('NoSuchKey') as Error & {
            $metadata: { httpStatusCode: number };
          };
          err.name = 'NoSuchKey';
          err.$metadata = { httpStatusCode: 404 };
          throw err;
        }
        let slice = obj.bytes;
        if (command.input.Range) {
          const match = /^bytes=(\d+)-(\d*)$/.exec(command.input.Range);
          if (match) {
            const start = Number(match[1]);
            const end = match[2] ? Number(match[2]) + 1 : obj.bytes.byteLength;
            slice = obj.bytes.slice(start, end);
          }
        }
        return {
          Body: {
            transformToWebStream: () => bytesToStream(slice),
            transformToByteArray: async () => slice,
          },
        };
      }

      if (command instanceof DeleteObjectCommand) {
        objects.delete(command.input.Key!);
        return {};
      }

      if (command instanceof ListObjectsV2Command) {
        const prefix = command.input.Prefix ?? '';
        const matching = Array.from(objects.keys())
          .filter((k) => k.startsWith(prefix))
          .sort();
        const startIdx = command.input.ContinuationToken
          ? Number(command.input.ContinuationToken)
          : 0;
        const page = matching.slice(startIdx, startIdx + 1);
        const nextIdx = startIdx + 1;
        return {
          Contents: page.map((Key) => ({ Key })),
          IsTruncated: nextIdx < matching.length,
          NextContinuationToken: nextIdx < matching.length ? String(nextIdx) : undefined,
        };
      }

      throw new Error(`Unexpected command: ${String(command)}`);
    };

    return { send } as unknown as S3Client;
  }

  it('supports put, head, get (full + range), paginated list, signedUrl, and delete', async () => {
    const client = createMockS3Client();
    const store = new S3BlobStore({
      bucket: 'yesson-test',
      region: 'us-east-1',
      client,
      signUrl: async (_c, cmd, ttlSec) =>
        `https://s3.local/${cmd.input.Bucket}/${cmd.input.Key}?ttl=${ttlSec}`,
    });

    const dataA = new TextEncoder().encode('yesson-s3-object-A');
    const shaA = hashBytesSha256(dataA);
    const keyA = buildContentAddressedKey(shaA);

    const dataB = new TextEncoder().encode('yesson-s3-object-B');
    const shaB = hashBytesSha256(dataB);
    const keyB = buildContentAddressedKey(shaB);

    await store.put(keyA, bytesToStream(dataA), {
      contentType: 'text/plain',
      contentLength: dataA.byteLength,
      sha256: shaA,
      originalFilename: 'a.txt',
    });
    await store.put(keyB, bytesToStream(dataB), {
      contentType: 'text/plain',
      contentLength: dataB.byteLength,
      sha256: shaB,
    });

    expect(await store.head(keyA)).toEqual({
      contentType: 'text/plain',
      contentLength: dataA.byteLength,
      sha256: shaA,
      originalFilename: 'a.txt',
    });

    const fullA = await streamToBytes(await store.get(keyA));
    expect(new TextDecoder().decode(fullA)).toBe('yesson-s3-object-A');

    const rangeA = await streamToBytes(await store.get(keyA, { start: 0, end: 5 }));
    expect(new TextDecoder().decode(rangeA)).toBe('yesson');

    const listed = await collectKeys(store.list('blobs/sha256/'));
    expect(listed).toEqual([keyA, keyB].sort());

    const signed = await store.signedUrl(keyA, 120);
    expect(signed).toBe(`https://s3.local/yesson-test/${keyA}?ttl=120`);

    await store.delete(keyA);
    expect(await store.head(keyA)).toBeNull();
    await expect(store.get(keyA)).rejects.toBeInstanceOf(BlobNotFoundError);
  });
});
