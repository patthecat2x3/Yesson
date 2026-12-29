import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BlobIntegrityError,
  BlobNotFoundError,
  GDriveBlobStore,
  LocalFsBlobStore,
  S3BlobStore,
  buildContentAddressedKey,
  buildWorkspaceContentAddressedKey,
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

  it('handles concurrent identical-SHA-256 puts cleanly without Windows EPERM rename collisions (BUG-034)', async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-blob-concurrent-'));
    tempDirs.push(rootDir);

    const store = new LocalFsBlobStore({ rootDir });
    const payload = new Uint8Array(64 * 1024);
    for (let i = 0; i < payload.byteLength; i += 1) {
      payload[i] = (i * 31) & 0xff;
    }
    const sha256 = hashBytesSha256(payload);
    const key = buildWorkspaceContentAddressedKey('01947c01-0000-7000-8000-000000000001', sha256);

    await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        store.put(key, bytesToStream(payload), {
          contentType: 'application/octet-stream',
          contentLength: payload.byteLength,
          sha256,
          originalFilename: `race-${idx}.bin`,
        }),
      ),
    );

    const meta = await store.head(key);
    expect(meta?.sha256).toBe(sha256);
    expect(meta?.contentLength).toBe(payload.byteLength);
    const readback = await streamToBytes(await store.get(key));
    expect(hashBytesSha256(readback)).toBe(sha256);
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

  it('streams large uploads via S3 Multipart Upload and aborts on SHA-256 mismatch (BUG-034)', async () => {
    const uploadedParts: Array<{ partNumber: number; size: number; bytes: Uint8Array }> = [];
    let aborted = false;
    let completed = false;
    const objects = new Map<string, Uint8Array>();

    const mockClient = {
      send: async (cmd: unknown) => {
        if (cmd instanceof PutObjectCommand) {
          const body = cmd.input.Body as Uint8Array;
          objects.set(cmd.input.Key!, new Uint8Array(body));
          return {};
        }
        if (cmd instanceof CreateMultipartUploadCommand) {
          return { UploadId: 'upload-123' };
        }
        if (cmd instanceof UploadPartCommand) {
          const body = cmd.input.Body as Uint8Array;
          uploadedParts.push({
            partNumber: cmd.input.PartNumber!,
            size: body.byteLength,
            bytes: new Uint8Array(body),
          });
          return { ETag: `"etag-part-${cmd.input.PartNumber}"` };
        }
        if (cmd instanceof CompleteMultipartUploadCommand) {
          completed = true;
          const total = uploadedParts.reduce((acc, p) => acc + p.size, 0);
          const merged = new Uint8Array(total);
          let off = 0;
          for (const p of uploadedParts) {
            merged.set(p.bytes, off);
            off += p.size;
          }
          objects.set(cmd.input.Key!, merged);
          return {};
        }
        if (cmd instanceof AbortMultipartUploadCommand) {
          aborted = true;
          return {};
        }
        throw new Error(`Unexpected command: ${String(cmd)}`);
      },
    } as unknown as S3Client;

    const store = new S3BlobStore({
      bucket: 'yesson-stream-test',
      region: 'us-east-1',
      client: mockClient,
      multipartThresholdBytes: 1024,
      multipartPartSizeBytes: 1024,
    });

    const payload = new Uint8Array(2500);
    for (let i = 0; i < payload.byteLength; i += 1) payload[i] = i & 0xff;
    const sha256 = hashBytesSha256(payload);
    const key = buildContentAddressedKey(sha256);

    // Multi-chunk stream -> 3 parts (1024 + 1024 + 452)
    const chunkedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let off = 0; off < payload.byteLength; off += 500) {
          controller.enqueue(payload.subarray(off, Math.min(off + 500, payload.byteLength)));
        }
        controller.close();
      },
    });

    await store.put(key, chunkedStream, {
      contentType: 'application/octet-stream',
      contentLength: payload.byteLength,
      sha256,
    });

    expect(completed).toBe(true);
    expect(aborted).toBe(false);
    expect(uploadedParts.map((p) => p.size)).toEqual([1024, 1024, 452]);
    expect(hashBytesSha256(objects.get(key)!)).toBe(sha256);

    // Exact multiple of multipartPartSizeBytes (2048 bytes = 2 x 1024-byte parts)
    uploadedParts.length = 0;
    completed = false;
    aborted = false;
    const exactPayload = new Uint8Array(2048);
    for (let i = 0; i < exactPayload.byteLength; i += 1) exactPayload[i] = (i * 3) & 0xff;
    const exactSha = hashBytesSha256(exactPayload);
    const exactKey = buildContentAddressedKey(exactSha);
    await store.put(exactKey, bytesToStream(exactPayload), {
      contentType: 'application/octet-stream',
      contentLength: exactPayload.byteLength,
      sha256: exactSha,
    });
    expect(completed).toBe(true);
    expect(aborted).toBe(false);
    expect(uploadedParts.map((p) => p.size)).toEqual([1024, 1024]);
    expect(hashBytesSha256(objects.get(exactKey)!)).toBe(exactSha);

    // 0-byte empty blob uses small-object PutObject cleanly
    const emptyPayload = new Uint8Array(0);
    const emptySha = hashBytesSha256(emptyPayload);
    const emptyKey = buildContentAddressedKey(emptySha);
    await store.put(emptyKey, bytesToStream(emptyPayload), {
      contentType: 'application/octet-stream',
      contentLength: 0,
      sha256: emptySha,
    });
    expect(objects.get(emptyKey)?.byteLength).toBe(0);

    // Corrupt SHA-256 -> aborts multipart upload cleanly
    uploadedParts.length = 0;
    completed = false;
    await expect(
      store.put(key, bytesToStream(payload), {
        contentType: 'application/octet-stream',
        contentLength: payload.byteLength,
        sha256: 'f'.repeat(64),
      }),
    ).rejects.toBeInstanceOf(BlobIntegrityError);
    expect(aborted).toBe(true);
    expect(completed).toBe(false);
  });
});

describe('@yesson/storage — GDriveBlobStore streaming resumable upload (BUG-034)', () => {
  it('streams large uploads via uploadType=resumable in bounded chunks and aborts on mismatch', async () => {
    const receivedRanges: string[] = [];
    const receivedChunks: Uint8Array[] = [];
    let sessionAborted = false;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (method === 'GET' && url.includes('/files?')) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (method === 'POST' && url.includes('uploadType=multipart')) {
        return new Response(JSON.stringify({ id: 'drive-file-empty' }), { status: 200 });
      }
      if (method === 'POST' && url.includes('uploadType=resumable')) {
        return new Response('', {
          status: 200,
          headers: { location: 'https://www.googleapis.com/upload/drive/v3/session/abc123' },
        });
      }
      if (method === 'PUT' && url.includes('/session/abc123')) {
        const headers = init?.headers as Record<string, string>;
        const range = headers['Content-Range'] ?? '';
        receivedRanges.push(range);
        const body = init?.body as Uint8Array;
        receivedChunks.push(new Uint8Array(body));
        const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
        const isFinal = match && Number(match[2]) + 1 === Number(match[3]);
        return new Response(isFinal ? JSON.stringify({ id: 'drive-file-1' }) : '', {
          status: isFinal ? 200 : 308,
        });
      }
      if (method === 'DELETE' && url.includes('/session/abc123')) {
        sessionAborted = true;
        return new Response('', { status: 499 });
      }
      throw new Error(`Unexpected GDrive fetch: ${method} ${url}`);
    };

    const store = new GDriveBlobStore({
      folderId: 'folder-1',
      accessToken: 'test-token',
      resumableThresholdBytes: 1024,
      resumableChunkSizeBytes: 1024,
      fetchFn: mockFetch,
    });

    const payload = new Uint8Array(2500);
    for (let i = 0; i < payload.byteLength; i += 1) payload[i] = (i * 7) & 0xff;
    const sha256 = hashBytesSha256(payload);
    const key = buildContentAddressedKey(sha256);

    await store.put(key, bytesToStream(payload), {
      contentType: 'application/octet-stream',
      contentLength: payload.byteLength,
      sha256,
    });

    expect(receivedRanges).toEqual([
      'bytes 0-1023/2500',
      'bytes 1024-2047/2500',
      'bytes 2048-2499/2500',
    ]);
    const merged = new Uint8Array(2500);
    let off = 0;
    for (const c of receivedChunks) {
      merged.set(c, off);
      off += c.byteLength;
    }
    expect(hashBytesSha256(merged)).toBe(sha256);
    expect(sessionAborted).toBe(false);

    // Exact multiple of resumableChunkSizeBytes (2048 bytes = 2 x 1024-byte chunks)
    receivedRanges.length = 0;
    receivedChunks.length = 0;
    sessionAborted = false;
    const exactPayload = new Uint8Array(2048);
    for (let i = 0; i < exactPayload.byteLength; i += 1) exactPayload[i] = (i * 5) & 0xff;
    const exactSha = hashBytesSha256(exactPayload);
    await store.put(buildContentAddressedKey(exactSha), bytesToStream(exactPayload), {
      contentType: 'application/octet-stream',
      contentLength: exactPayload.byteLength,
      sha256: exactSha,
    });
    expect(receivedRanges).toEqual(['bytes 0-1023/2048', 'bytes 1024-2047/2048']);
    expect(sessionAborted).toBe(false);

    // 0-byte empty blob uploads via multipart cleanly
    const emptyPayload = new Uint8Array(0);
    const emptySha = hashBytesSha256(emptyPayload);
    await store.put(buildContentAddressedKey(emptySha), bytesToStream(emptyPayload), {
      contentType: 'application/octet-stream',
      contentLength: 0,
      sha256: emptySha,
    });

    // SHA-256 mismatch aborts the resumable upload session before committing final chunk
    receivedRanges.length = 0;
    await expect(
      store.put(key, bytesToStream(payload), {
        contentType: 'application/octet-stream',
        contentLength: payload.byteLength,
        sha256: 'a'.repeat(64),
      }),
    ).rejects.toBeInstanceOf(BlobIntegrityError);
    expect(sessionAborted).toBe(true);
    expect(receivedRanges).not.toContain('bytes 2048-2499/2500');
  });
});
