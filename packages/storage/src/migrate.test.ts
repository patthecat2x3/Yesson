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
  GDriveBlobStore,
  LocalFsBlobStore,
  S3BlobStore,
  buildContentAddressedKey,
  bytesToStream,
  createBlobStore,
  hashBytesSha256,
  migrateBlobs,
  parseBlobStoreUri,
  redactBlobStoreUri,
  streamToBytes,
  type BlobStore,
} from './index.js';

function createMockS3Client() {
  const objects = new Map<
    string,
    { bytes: Uint8Array; contentType: string; metadata: Record<string, string> }
  >();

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
        const err = new Error('NotFound') as Error & { $metadata: { httpStatusCode: number } };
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
        const err = new Error('NoSuchKey') as Error & { $metadata: { httpStatusCode: number } };
        err.name = 'NoSuchKey';
        err.$metadata = { httpStatusCode: 404 };
        throw err;
      }
      return {
        Body: {
          transformToWebStream: () => bytesToStream(obj.bytes),
          transformToByteArray: async () => obj.bytes,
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
      return {
        Contents: matching.map((Key) => ({ Key })),
        IsTruncated: false,
      };
    }
    throw new Error(`Unexpected command: ${String(command)}`);
  };

  return { client: { send } as unknown as S3Client, objects };
}

function createMockGDriveFetch() {
  interface DriveRecord {
    id: string;
    name: string;
    parents: string[];
    mimeType: string;
    appProperties: Record<string, string>;
    bytes: Uint8Array;
  }

  const files = new Map<string, DriveRecord>();
  let nextId = 1;

  const parseMultipart = (contentType: string, body: Uint8Array) => {
    const match = /boundary=([^\s;]+)/.exec(contentType);
    if (!match?.[1]) throw new Error('Missing multipart boundary');
    const boundary = `--${match[1]}`;
    const raw = Buffer.from(body);
    const firstSep = raw.indexOf(boundary);
    const metaStart = raw.indexOf('\r\n\r\n', firstSep) + 4;
    const secondSep = raw.indexOf(`\r\n${boundary}`, metaStart);
    const metaJson = raw.subarray(metaStart, secondSep).toString('utf8');
    const mediaStart = raw.indexOf('\r\n\r\n', secondSep) + 4;
    const endSep = raw.indexOf(`\r\n${boundary}--`, mediaStart);
    const mediaBytes = new Uint8Array(raw.subarray(mediaStart, endSep));
    return {
      metadata: JSON.parse(metaJson) as {
        name: string;
        parents?: string[];
        mimeType?: string;
        appProperties?: Record<string, string>;
      },
      bytes: mediaBytes,
    };
  };

  const fetchFn: typeof fetch = async (input, init) => {
    const urlStr =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(urlStr);
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;

    if (headers['Authorization'] !== 'Bearer test-gdrive-token') {
      return new Response('Unauthorized', { status: 401 });
    }

    // Upload (POST / PATCH)
    if (url.pathname.includes('/upload/drive/v3/files')) {
      const { metadata, bytes } = parseMultipart(
        headers['Content-Type'] ?? '',
        init?.body as Uint8Array,
      );
      if (method === 'POST') {
        const id = `gd_${nextId++}`;
        files.set(id, {
          id,
          name: metadata.name,
          parents: metadata.parents ?? ['root'],
          mimeType: metadata.mimeType ?? 'application/octet-stream',
          appProperties: metadata.appProperties ?? {},
          bytes,
        });
        return new Response(JSON.stringify({ id }), { status: 200 });
      }
      if (method === 'PATCH') {
        const id = decodeURIComponent(url.pathname.split('/').pop() ?? '');
        const existing = files.get(id);
        if (!existing) return new Response('Not Found', { status: 404 });
        existing.name = metadata.name;
        existing.mimeType = metadata.mimeType ?? existing.mimeType;
        existing.appProperties = metadata.appProperties ?? existing.appProperties;
        existing.bytes = bytes;
        return new Response(JSON.stringify({ id }), { status: 200 });
      }
    }

    // Media download or delete: /drive/v3/files/:id
    const fileIdMatch = /\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (fileIdMatch?.[1]) {
      const id = decodeURIComponent(fileIdMatch[1]);
      const rec = files.get(id);
      if (!rec) return new Response('Not Found', { status: 404 });

      if (method === 'DELETE') {
        files.delete(id);
        return new Response(null, { status: 204 });
      }
      if (method === 'GET' && url.searchParams.get('alt') === 'media') {
        let slice = rec.bytes;
        let status = 200;
        const rangeHeader = headers['Range'];
        if (rangeHeader) {
          const m = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader);
          if (m) {
            const start = Number(m[1]);
            const end = m[2] ? Number(m[2]) + 1 : rec.bytes.byteLength;
            slice = rec.bytes.slice(start, end);
            status = 206;
          }
        }
        return new Response(bytesToStream(slice), { status });
      }
    }

    // List / Lookup: GET /drive/v3/files
    if (method === 'GET' && url.pathname.endsWith('/drive/v3/files')) {
      const q = url.searchParams.get('q') ?? '';
      const parentMatch = /'([^']+)' in parents/.exec(q);
      const folderId = parentMatch?.[1];
      const keyMatch = /key='yessonKey' and value='([^']+)'/.exec(q);
      const exactKey = keyMatch?.[1];

      const matched = Array.from(files.values()).filter((rec) => {
        if (folderId && !rec.parents.includes(folderId)) return false;
        if (exactKey && rec.appProperties['yessonKey'] !== exactKey) return false;
        return true;
      });

      return new Response(
        JSON.stringify({
          files: matched.map((r) => ({
            id: r.id,
            name: r.name,
            mimeType: r.mimeType,
            size: String(r.bytes.byteLength),
            appProperties: r.appProperties,
          })),
        }),
        { status: 200 },
      );
    }

    return new Response(`Unhandled ${method} ${urlStr}`, { status: 404 });
  };

  return { fetchFn, files };
}

describe('@yesson/storage — GDriveBlobStore', () => {
  it('supports put, head, get (full + range), list, delete, and checksum enforcement', async () => {
    const { fetchFn } = createMockGDriveFetch();
    const store = createBlobStore({
      driver: 'gdrive',
      folderId: 'yesson-folder-1',
      accessToken: 'test-gdrive-token',
      fetchFn,
    });
    expect(store).toBeInstanceOf(GDriveBlobStore);

    const payload = new TextEncoder().encode('gdrive-hello-yesson-world');
    const sha256 = hashBytesSha256(payload);
    const key = buildContentAddressedKey(sha256);

    await store.put(key, bytesToStream(payload), {
      contentType: 'text/plain',
      contentLength: payload.byteLength,
      sha256,
      originalFilename: 'note.txt',
    });

    expect(await store.head(key)).toEqual({
      contentType: 'text/plain',
      contentLength: payload.byteLength,
      sha256,
      originalFilename: 'note.txt',
    });

    const full = await streamToBytes(await store.get(key));
    expect(new TextDecoder().decode(full)).toBe('gdrive-hello-yesson-world');

    const slice = await streamToBytes(await store.get(key, { start: 7, end: 11 }));
    expect(new TextDecoder().decode(slice)).toBe('hello');

    const keys: string[] = [];
    for await (const k of store.list('blobs/sha256/')) {
      keys.push(k);
    }
    expect(keys).toEqual([key]);

    await expect(
      store.put(key, bytesToStream(payload), {
        contentType: 'text/plain',
        contentLength: payload.byteLength,
        sha256: 'f'.repeat(64),
      }),
    ).rejects.toBeInstanceOf(BlobIntegrityError);

    await store.delete(key);
    expect(await store.head(key)).toBeNull();
    await expect(store.get(key)).rejects.toBeInstanceOf(BlobNotFoundError);
  });

  it('supports BYO Google OAuth refresh token exchange/caching and live quota + folder probe', async () => {
    let tokenExchanges = 0;
    const mockFetch: typeof fetch = async (input, init) => {
      const urlStr =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(urlStr);
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url.pathname === '/token') {
        tokenExchanges += 1;
        const body = String(init?.body ?? '');
        expect(body).toContain('grant_type=refresh_token');
        expect(body).toContain('client_id=byo-client-123');
        expect(body).toContain('client_secret=byo-secret-456');
        expect(body).toContain('refresh_token=byo-refresh-789');
        return new Response(
          JSON.stringify({ access_token: 'fresh-access-tok', expires_in: 3600 }),
          { status: 200 },
        );
      }

      if (headers['Authorization'] !== 'Bearer fresh-access-tok') {
        return new Response('Unauthorized', { status: 401 });
      }

      if (url.pathname.endsWith('/drive/v3/about')) {
        return new Response(
          JSON.stringify({
            user: { emailAddress: 'owner@example.com', displayName: 'Yesson Owner' },
            storageQuota: {
              limit: String(15 * 1024 ** 3),
              usage: String(3 * 1024 ** 3),
              usageInDrive: String(2 * 1024 ** 3),
              usageInDriveTrash: String(128 * 1024 ** 2),
            },
          }),
          { status: 200 },
        );
      }

      if (url.pathname.endsWith('/drive/v3/files/folder-ga-1')) {
        return new Response(
          JSON.stringify({
            id: 'folder-ga-1',
            name: 'Yesson Blobs',
            mimeType: 'application/vnd.google-apps.folder',
            trashed: false,
            capabilities: { canAddChildren: true },
          }),
          { status: 200 },
        );
      }

      return new Response('Not Found', { status: 404 });
    };

    const store = new GDriveBlobStore({
      folderId: 'folder-ga-1',
      oauth: {
        clientId: 'byo-client-123',
        clientSecret: 'byo-secret-456',
        refreshToken: 'byo-refresh-789',
        tokenUrl: 'https://oauth.mock.local/token',
      },
      apiBaseUrl: 'https://drive.mock.local/drive/v3',
      fetchFn: mockFetch,
    });

    const probe1 = await store.probeConnectivity();
    expect(probe1.ok).toBe(true);
    expect(probe1.accountEmail).toBe('owner@example.com');
    expect(probe1.folderName).toBe('Yesson Blobs');
    expect(probe1.folderWritable).toBe(true);
    expect(probe1.quota?.limitBytes).toBe(15 * 1024 ** 3);
    expect(probe1.quota?.usageBytes).toBe(3 * 1024 ** 3);
    expect(probe1.quota?.freeBytes).toBe(12 * 1024 ** 3);
    expect(probe1.quota?.usedPercent).toBe(20);
    expect(tokenExchanges).toBe(1);

    // Second probe reuses cached OAuth access token without hitting /token again
    const probe2 = await store.probeConnectivity();
    expect(probe2.ok).toBe(true);
    expect(tokenExchanges).toBe(1);

    // Redaction covers BYO OAuth query keys
    const redacted = redactBlobStoreUri(
      'gdrive://folder-ga-1?clientId=cid&clientSecret=SUPERSECRET&refreshToken=REFRESHTK',
    );
    expect(redacted).not.toContain('SUPERSECRET');
    expect(redacted).not.toContain('REFRESHTK');
    expect(redacted).toContain('clientSecret=***');
    expect(redacted).toContain('refreshToken=***');
  });
});

describe('@yesson/storage — parseBlobStoreUri & redactBlobStoreUri', () => {
  it('parses local-fs, s3, and gdrive URIs with env fallbacks and redacts secrets', () => {
    const localCfg = parseBlobStoreUri('local-fs:///tmp/yesson-blobs');
    expect(localCfg.driver).toBe('local-fs');

    const s3Cfg = parseBlobStoreUri('s3://yesson-prod?endpoint=http://localhost:8333&region=auto', {
      BLOB_STORE_S3_ACCESS_KEY_ID: 'env-ak',
      BLOB_STORE_S3_SECRET_ACCESS_KEY: 'env-sk',
    });
    expect(s3Cfg).toMatchObject({
      driver: 's3',
      bucket: 'yesson-prod',
      endpoint: 'http://localhost:8333',
      region: 'auto',
      accessKeyId: 'env-ak',
      secretAccessKey: 'env-sk',
      forcePathStyle: true,
    });

    const gdriveCfg = parseBlobStoreUri('gdrive://folder-123', {
      BLOB_STORE_GDRIVE_ACCESS_TOKEN: 'env-token',
    });
    expect(gdriveCfg).toEqual({
      driver: 'gdrive',
      folderId: 'folder-123',
      accessToken: 'env-token',
    });

    const redacted = redactBlobStoreUri(
      's3://bucket?endpoint=http://localhost:8333&accessKeyId=AKIA123&secretAccessKey=SECRET456',
    );
    expect(redacted).not.toContain('AKIA123');
    expect(redacted).not.toContain('SECRET456');
    expect(redacted).toContain('accessKeyId=***');
    expect(redacted).toContain('secretAccessKey=***');
  });
});

describe('@yesson/storage — migrateBlobs across local-fs, s3, and gdrive', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('streams blobs local-fs -> s3 -> gdrive -> local-fs with SHA-256 verification and idempotency', async () => {
    const srcDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-mig-src-'));
    const roundTripDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-mig-dst-'));
    tempDirs.push(srcDir, roundTripDir);

    const localSrc = new LocalFsBlobStore({ rootDir: srcDir });
    const { client: s3Client } = createMockS3Client();
    const s3Store = new S3BlobStore({
      bucket: 'yesson-blobs',
      region: 'us-east-1',
      client: s3Client,
    });
    const { fetchFn } = createMockGDriveFetch();
    const gdriveStore = new GDriveBlobStore({
      folderId: 'yesson-folder',
      accessToken: 'test-gdrive-token',
      fetchFn,
    });
    const localDest = new LocalFsBlobStore({ rootDir: roundTripDir });

    const payloads = [
      { content: 'alpha-document-image-bytes', type: 'image/png', name: 'alpha.png' },
      {
        content: 'beta-pdf-attachment-bytes-0123456789',
        type: 'application/pdf',
        name: 'beta.pdf',
      },
      { content: 'gamma-markdown-attachment', type: 'text/markdown', name: 'gamma.md' },
    ];

    const expectedKeys: string[] = [];
    for (const item of payloads) {
      const bytes = new TextEncoder().encode(item.content);
      const sha256 = hashBytesSha256(bytes);
      const key = buildContentAddressedKey(sha256);
      expectedKeys.push(key);
      await localSrc.put(key, bytesToStream(bytes), {
        contentType: item.type,
        contentLength: bytes.byteLength,
        sha256,
        originalFilename: item.name,
      });
    }

    // Dry run does not write to destination
    const dryRes = await migrateBlobs({ from: localSrc, to: s3Store, dryRun: true, verify: true });
    expect(dryRes.totalScanned).toBe(3);
    expect(dryRes.migrated).toBe(3);
    expect(dryRes.verified).toBe(0);
    expect(await s3Store.head(expectedKeys[0]!)).toBeNull();

    // 1. local-fs -> s3 with SHA-256 verification
    let scannedTotal = -1;
    const step1 = await migrateBlobs({
      from: localSrc,
      to: s3Store,
      verify: true,
      onScanComplete: ({ totalKeys }) => {
        scannedTotal = totalKeys;
      },
    });
    expect(scannedTotal).toBe(3);
    expect(step1.failed).toBe(0);
    expect(step1.migrated).toBe(3);
    expect(step1.skipped).toBe(0);
    expect(step1.verified).toBe(3);

    // Idempotent re-run skips all 3 blobs but still verifies all 3 when verify=true
    const step1Again = await migrateBlobs({ from: localSrc, to: s3Store, verify: true });
    expect(step1Again.failed).toBe(0);
    expect(step1Again.migrated).toBe(0);
    expect(step1Again.skipped).toBe(3);
    expect(step1Again.verified).toBe(3);

    // 2. s3 -> gdrive with SHA-256 verification
    const step2 = await migrateBlobs({ from: s3Store, to: gdriveStore, verify: true });
    expect(step2.failed).toBe(0);
    expect(step2.migrated).toBe(3);
    expect(step2.verified).toBe(3);

    // 3. gdrive -> local-fs with SHA-256 verification
    const step3 = await migrateBlobs({ from: gdriveStore, to: localDest, verify: true });
    expect(step3.failed).toBe(0);
    expect(step3.migrated).toBe(3);
    expect(step3.verified).toBe(3);

    // Verify metadata and bytes survived the entire 3-provider chain
    for (let i = 0; i < payloads.length; i += 1) {
      const key = expectedKeys[i]!;
      const meta = await localDest.head(key);
      expect(meta?.originalFilename).toBe(payloads[i]!.name);
      expect(meta?.contentType).toBe(payloads[i]!.type);
      const bytes = await streamToBytes(await localDest.get(key));
      expect(new TextDecoder().decode(bytes)).toBe(payloads[i]!.content);
    }
  });

  it('detects destination corruption during --verify and reports failure', async () => {
    const srcDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-corrupt-src-'));
    tempDirs.push(srcDir);

    const src = new LocalFsBlobStore({ rootDir: srcDir });
    const bytes = new TextEncoder().encode('clean-payload-bytes');
    const sha256 = hashBytesSha256(bytes);
    const key = buildContentAddressedKey(sha256);
    await src.put(key, bytesToStream(bytes), {
      contentType: 'application/octet-stream',
      contentLength: bytes.byteLength,
      sha256,
    });

    const corruptDest: BlobStore = {
      async put() {
        // Pretends write succeeded
      },
      async head() {
        return null;
      },
      async get() {
        return bytesToStream(new TextEncoder().encode('TAMPERED-PAYLOAD!!!'));
      },
      async delete() {},
      async *list() {},
    };

    const res = await migrateBlobs({ from: src, to: corruptDest, verify: true });
    expect(res.failed).toBe(1);
    expect(res.verified).toBe(0);
    expect(res.failures[0]?.key).toBe(key);
    expect(res.failures[0]?.error).toContain('Destination SHA-256 verification failed');
  });
});
