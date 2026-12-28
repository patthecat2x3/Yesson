import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  GDriveConfigResponseSchema,
  GDriveTestResultSchema,
  HostDrConfigResponseSchema,
  StorageMigrationJobSchema,
} from '@yesson/contracts';
import {
  LocalFsBlobStore,
  buildContentAddressedKey,
  bytesToStream,
  hashBytesSha256,
} from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';

const TEST_AUTH_SECRET = 'yesson-p-m17-03-auth-secret-minimum-32-bytes-len';
const TEST_HOST_ADMIN_TOKEN = 'yesson-p-m17-03-host-admin-token-32bytes-minimum!';

interface MockDriveFile {
  id: string;
  name: string;
  parents: string[];
  mimeType: string;
  appProperties: Record<string, string>;
  bytes: Buffer;
}

async function startMockGoogleDriveServer(): Promise<{
  baseUrl: string;
  tokenUrl: string;
  apiBaseUrl: string;
  uploadBaseUrl: string;
  files: Map<string, MockDriveFile>;
  close: () => Promise<void>;
}> {
  const files = new Map<string, MockDriveFile>();
  let nextId = 1;

  const parseMultipart = (contentType: string, body: Buffer) => {
    const match = /boundary=([^\s;]+)/.exec(contentType);
    if (!match?.[1]) throw new Error('Missing multipart boundary');
    const boundary = `--${match[1]}`;
    const firstSep = body.indexOf(boundary);
    const metaStart = body.indexOf('\r\n\r\n', firstSep) + 4;
    const secondSep = body.indexOf(`\r\n${boundary}`, metaStart);
    const metaJson = body.subarray(metaStart, secondSep).toString('utf8');
    const mediaStart = body.indexOf('\r\n\r\n', secondSep) + 4;
    const endSep = body.indexOf(`\r\n${boundary}--`, mediaStart);
    const mediaBytes = Buffer.from(body.subarray(mediaStart, endSep));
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

  const server = http.createServer((req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const bodyBuf = Buffer.concat(chunks);

      // OAuth2 BYO refresh token exchange
      if (method === 'POST' && url.pathname === '/oauth2/token') {
        const params = new URLSearchParams(bodyBuf.toString('utf8'));
        if (
          params.get('grant_type') === 'refresh_token' &&
          params.get('client_id') === 'byo-client-id-123.apps.googleusercontent.com' &&
          params.get('client_secret') === 'SUPER-SECRET-BYO-CLIENT-SECRET-999' &&
          params.get('refresh_token') === 'SUPER-SECRET-BYO-REFRESH-TOKEN-888'
        ) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              access_token: 'mock-live-gdrive-access-token',
              expires_in: 3600,
              token_type: 'Bearer',
            }),
          );
          return;
        }
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: 'invalid_grant',
            error_description: 'Token has been expired or revoked.',
          }),
        );
        return;
      }

      if (req.headers.authorization !== 'Bearer mock-live-gdrive-access-token') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 401, message: 'Invalid Credentials' } }));
        return;
      }

      // GET /drive/v3/about
      if (method === 'GET' && url.pathname === '/drive/v3/about') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            user: {
              emailAddress: 'selfhoster@example.com',
              displayName: 'Yesson Self-Hoster',
            },
            storageQuota: {
              limit: String(15 * 1024 ** 3),
              usage: String(4 * 1024 ** 3),
              usageInDrive: String(3 * 1024 ** 3),
              usageInDriveTrash: String(256 * 1024 ** 2),
            },
          }),
        );
        return;
      }

      // Upload POST/PATCH /upload/drive/v3/files
      if (url.pathname.startsWith('/upload/drive/v3/files')) {
        const { metadata, bytes } = parseMultipart(
          String(req.headers['content-type'] ?? ''),
          bodyBuf,
        );
        if (method === 'POST') {
          const id = `gd_file_${nextId++}`;
          files.set(id, {
            id,
            name: metadata.name,
            parents: metadata.parents ?? ['root'],
            mimeType: metadata.mimeType ?? 'application/octet-stream',
            appProperties: metadata.appProperties ?? {},
            bytes,
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id }));
          return;
        }
        if (method === 'PATCH') {
          const id = decodeURIComponent(url.pathname.split('/').pop() ?? '');
          const rec = files.get(id);
          if (!rec) {
            res.writeHead(404);
            res.end();
            return;
          }
          rec.name = metadata.name;
          rec.mimeType = metadata.mimeType ?? rec.mimeType;
          rec.appProperties = metadata.appProperties ?? rec.appProperties;
          rec.bytes = bytes;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id }));
          return;
        }
      }

      // Folder metadata or media download: /drive/v3/files/:id
      const fileMatch = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
      if (fileMatch?.[1]) {
        const id = decodeURIComponent(fileMatch[1]);
        if (id === 'yesson-gdrive-folder-001' && method === 'GET' && !url.searchParams.get('alt')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id,
              name: 'Yesson Tier-2 Blobs',
              mimeType: 'application/vnd.google-apps.folder',
              trashed: false,
              capabilities: { canAddChildren: true },
            }),
          );
          return;
        }
        const rec = files.get(id);
        if (!rec) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 404, message: 'File not found' } }));
          return;
        }
        if (method === 'DELETE') {
          files.delete(id);
          res.writeHead(204);
          res.end();
          return;
        }
        if (method === 'GET' && url.searchParams.get('alt') === 'media') {
          res.writeHead(200, { 'Content-Type': rec.mimeType });
          res.end(rec.bytes);
          return;
        }
      }

      // List / lookup: GET /drive/v3/files
      if (method === 'GET' && url.pathname === '/drive/v3/files') {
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
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            files: matched.map((r) => ({
              id: r.id,
              name: r.name,
              mimeType: r.mimeType,
              size: String(r.bytes.byteLength),
              appProperties: r.appProperties,
            })),
          }),
        );
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind mock Google Drive server');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    tokenUrl: `${baseUrl}/oauth2/token`,
    apiBaseUrl: `${baseUrl}/drive/v3`,
    uploadBaseUrl: `${baseUrl}/upload/drive/v3`,
    files,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function startMockRcloneS3BridgeServer(): Promise<{
  endpoint: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer((req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    if (method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
          '<Name>yesson-gdrive-s3</Name>' +
          '<IsTruncated>false</IsTruncated>' +
          '</ListBucketResult>',
      );
      return;
    }
    res.writeHead(200);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind mock rclone serve s3 server');
  }
  return {
    endpoint: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

describe('P-M17-03: Google Drive Tier-2/3 Production GA (Option A — Zero CASA)', () => {
  let tmpRoot: string;
  let blobDir: string;
  let app: FastifyInstance;
  let mockDrive: Awaited<ReturnType<typeof startMockGoogleDriveServer>>;
  let mockRcloneS3: Awaited<ReturnType<typeof startMockRcloneS3BridgeServer>>;

  const hostHeaders = { 'x-host-admin-token': TEST_HOST_ADMIN_TOKEN };

  beforeAll(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'yesson-p-m17-03-'));
    blobDir = path.join(tmpRoot, 'blobs');
    fs.mkdirSync(blobDir, { recursive: true });

    const localStore = new LocalFsBlobStore({ rootDir: blobDir });
    const bytes = new TextEncoder().encode('gdrive-tier2-blob-payload-001');
    const sha256 = hashBytesSha256(bytes);
    await localStore.put(buildContentAddressedKey(sha256), bytesToStream(bytes), {
      contentType: 'text/plain',
      contentLength: bytes.byteLength,
      sha256,
      originalFilename: 'hello.txt',
    });

    mockDrive = await startMockGoogleDriveServer();
    mockRcloneS3 = await startMockRcloneS3BridgeServer();

    app = await buildServer({
      config: {
        nodeEnv: 'test',
        host: '127.0.0.1',
        port: 0,
        requireAuth: true,
        authSecret: TEST_AUTH_SECRET,
        hostAdminToken: TEST_HOST_ADMIN_TOKEN,
        localDataDir: tmpRoot,
        backupRoot: path.join(tmpRoot, 'backups'),
        blobStoreLocalDir: blobDir,
        storageDriver: 'local-fs',
      },
      blobStore: localStore,
    });
  });

  afterAll(async () => {
    await app.close();
    await mockDrive.close();
    await mockRcloneS3.close();
    await rm(tmpRoot, { recursive: true, force: true });
  });

  it('1. Enforces /host-admin/gdrive/* trust boundary (401 anon, 403 workspace cookies)', async () => {
    const anonRes = await app.inject({
      method: 'GET',
      url: '/host-admin/gdrive/config',
    });
    expect(anonRes.statusCode).toBe(401);

    const cookieRes = await app.inject({
      method: 'POST',
      url: '/host-admin/gdrive/test',
      headers: { cookie: 'better-auth.session_token=workspace-admin-cookie-fake' },
      payload: {},
    });
    expect(cookieRes.statusCode).toBe(403);
  });

  it('2. Encrypts BYO Google OAuth & rclone crypt secrets via CryptoKeyring, syncs Tier-3 DR remote, and passes live connectivity + quota test', async () => {
    const saveRes = await app.inject({
      method: 'PUT',
      url: '/host-admin/gdrive/config',
      headers: hostHeaders,
      payload: {
        mode: 'byo_oauth',
        tier2_enabled: true,
        tier3_rclone_enabled: true,
        folder_id: 'yesson-gdrive-folder-001',
        oauth_client_id: 'byo-client-id-123.apps.googleusercontent.com',
        oauth_token_url: mockDrive.tokenUrl,
        api_base_url: mockDrive.apiBaseUrl,
        upload_base_url: mockDrive.uploadBaseUrl,
        rclone_remote_name: 'gdrive-personal',
        backup_target_path: 'yesson/backups',
        obsidian_mirror_enabled: true,
        obsidian_mirror_path: 'yesson/obsidian-mirror',
        encrypt_with_crypt: true,
        sync_dr_remote: true,
        secrets: {
          client_secret: 'SUPER-SECRET-BYO-CLIENT-SECRET-999',
          refresh_token: 'SUPER-SECRET-BYO-REFRESH-TOKEN-888',
          crypt_password: 'SUPER-SECRET-RCLONE-CRYPT-PASSWORD-777',
        },
      },
    });
    expect(saveRes.statusCode, saveRes.body).toBe(200);
    const saved = GDriveConfigResponseSchema.parse(saveRes.json());
    expect(saved.configured).toBe(true);
    expect(saved.mode).toBe('byo_oauth');
    expect(saved.has_secrets).toBe(true);
    expect(saved.secret_keys_configured).toEqual([
      'client_secret',
      'crypt_password',
      'refresh_token',
    ]);
    expect(saved.dr_remote_id).toBeTruthy();
    expect(saved.zero_casa_attestation).toContain('$0');

    // Never leak plaintext secrets in HTTP response or snippets
    expect(saveRes.body).not.toContain('SUPER-SECRET-BYO-CLIENT-SECRET-999');
    expect(saveRes.body).not.toContain('SUPER-SECRET-BYO-REFRESH-TOKEN-888');
    expect(saveRes.body).not.toContain('SUPER-SECRET-RCLONE-CRYPT-PASSWORD-777');
    expect(saved.snippets.env_snippet_redacted).toContain('BLOB_STORE_DRIVER=gdrive');
    expect(saved.snippets.rclone_crypt_config_redacted).toContain('[gdrive-personal-crypt]');
    expect(saved.snippets.backup_and_mirror_command).toContain('yesson export mirror');

    // Never store plaintext secrets on disk (AES-256-GCM keyring encryption verified)
    const onDiskRaw = fs.readFileSync(path.join(tmpRoot, 'host-gdrive-config.json'), 'utf8');
    expect(onDiskRaw).not.toContain('SUPER-SECRET-BYO-CLIENT-SECRET-999');
    expect(onDiskRaw).not.toContain('SUPER-SECRET-BYO-REFRESH-TOKEN-888');
    expect(onDiskRaw).not.toContain('SUPER-SECRET-RCLONE-CRYPT-PASSWORD-777');
    expect(onDiskRaw).toContain('default:v1:');

    // Tier-3 DR remote automatically synchronized with redacted secrets
    const drRes = await app.inject({
      method: 'GET',
      url: '/host-admin/dr/config',
      headers: hostHeaders,
    });
    expect(drRes.statusCode).toBe(200);
    const drConfig = HostDrConfigResponseSchema.parse(drRes.json());
    const syncedRemote = drConfig.remotes.find((r) => r.id === saved.dr_remote_id);
    expect(syncedRemote).toBeDefined();
    expect(syncedRemote?.type).toBe('gdrive');
    expect(syncedRemote?.encrypt_with_crypt).toBe(true);

    // Live connectivity & quota test
    const testRes = await app.inject({
      method: 'POST',
      url: '/host-admin/gdrive/test',
      headers: hostHeaders,
      payload: {},
    });
    expect(testRes.statusCode, testRes.body).toBe(200);
    const tested = GDriveTestResultSchema.parse(testRes.json());
    expect(tested.ok).toBe(true);
    expect(tested.mode).toBe('byo_oauth');
    expect(tested.zero_casa_verified).toBe(true);
    expect(tested.account_email).toBe('selfhoster@example.com');
    expect(tested.folder_name).toBe('Yesson Tier-2 Blobs');
    expect(tested.folder_writable).toBe(true);
    expect(tested.quota?.limit_bytes).toBe(15 * 1024 ** 3);
    expect(tested.quota?.usage_bytes).toBe(4 * 1024 ** 3);
    expect(tested.quota?.free_bytes).toBe(11 * 1024 ** 3);
    expect(tested.quota?.used_percent).toBe(26.67);
    expect(testRes.body).not.toContain('SUPER-SECRET-BYO');

    // Run real local-fs -> gdrive SHA-256 verified blob migration using BYO OAuth
    const migRes = await app.inject({
      method: 'POST',
      url: '/host-admin/storage/migrations',
      headers: hostHeaders,
      payload: {
        destination: {
          driver: 'gdrive',
          folder_id: 'yesson-gdrive-folder-001',
          oauth_client_id: 'byo-client-id-123.apps.googleusercontent.com',
          oauth_client_secret: 'SUPER-SECRET-BYO-CLIENT-SECRET-999',
          oauth_refresh_token: 'SUPER-SECRET-BYO-REFRESH-TOKEN-888',
          oauth_token_url: mockDrive.tokenUrl,
          api_base_url: mockDrive.apiBaseUrl,
          upload_base_url: mockDrive.uploadBaseUrl,
        },
        dry_run: false,
        verify: true,
      },
    });
    expect(migRes.statusCode, migRes.body).toBe(201);
    const migJob = StorageMigrationJobSchema.parse(migRes.json());
    expect(migJob.status).toBe('completed');
    expect(migJob.migrated).toBe(1);
    expect(migJob.verified).toBe(1);
    expect(migJob.failed).toBe(0);
    expect(migJob.cutover_eligible).toBe(true);
    expect(migRes.body).not.toContain('SUPER-SECRET-BYO');
    expect(mockDrive.files.size).toBe(1);
  });

  it('3. Supports rclone serve s3 gdrive: bridge mode with live connectivity probe and copy-ready commands', async () => {
    const saveRes = await app.inject({
      method: 'PUT',
      url: '/host-admin/gdrive/config',
      headers: hostHeaders,
      payload: {
        mode: 'rclone_s3_bridge',
        tier2_enabled: true,
        tier3_rclone_enabled: true,
        folder_id: 'yesson-gdrive-folder-001',
        rclone_s3_endpoint: mockRcloneS3.endpoint,
        rclone_s3_bucket: 'yesson-gdrive-s3',
        rclone_remote_name: 'gdrive-bridge',
        backup_target_path: 'yesson/backups',
        obsidian_mirror_enabled: true,
        obsidian_mirror_path: 'yesson/obsidian',
        encrypt_with_crypt: true,
        secrets: {
          rclone_s3_access_key_id: 'bridge-ak-12345',
          rclone_s3_secret_access_key: 'BRIDGE-SUPER-SECRET-KEY-67890',
        },
      },
    });
    expect(saveRes.statusCode, saveRes.body).toBe(200);
    const saved = GDriveConfigResponseSchema.parse(saveRes.json());
    expect(saved.mode).toBe('rclone_s3_bridge');
    expect(saved.snippets.env_snippet_redacted).toContain('BLOB_STORE_DRIVER=s3');
    expect(saved.snippets.rclone_serve_s3_command).toContain(
      'rclone serve s3 gdrive-bridge:yesson-gdrive-s3',
    );
    expect(saveRes.body).not.toContain('BRIDGE-SUPER-SECRET-KEY-67890');

    const testRes = await app.inject({
      method: 'POST',
      url: '/host-admin/gdrive/test',
      headers: hostHeaders,
      payload: {},
    });
    expect(testRes.statusCode, testRes.body).toBe(200);
    const tested = GDriveTestResultSchema.parse(testRes.json());
    expect(tested.ok).toBe(true);
    expect(tested.mode).toBe('rclone_s3_bridge');
    expect(tested.zero_casa_verified).toBe(true);
    expect(tested.detail).toContain('rclone serve s3 bridge');
  });
});
