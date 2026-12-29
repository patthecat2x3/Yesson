import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  BlobAssetSchema,
  UnfurlResponseSchema,
  WorkspaceSchema,
  createUuidV7,
} from '@yesson/contracts';
import { createBlobStore, hashBytesSha256 } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { isPrivateOrReservedIp } from './modules/media/ssrf.js';

const TEST_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

describe('P-M01-04: Media Upload/Serve Pipeline, SHA-256 Dedup, Range Fetch & SSRF-Hardened Unfurl', () => {
  let db: Kysely<Database>;
  let app: FastifyInstance;
  let tmpBlobDir: string;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let ownerUserId: string;
  let ownerCookie: string;

  beforeAll(async () => {
    await runMigrations(TEST_DATABASE_URL);
    db = createDatabase(TEST_DATABASE_URL);
    tmpBlobDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-pm0104-blobs-'));
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: tmpBlobDir });

    const mockDnsResolver = async (hostname: string) => {
      if (hostname === 'rebind-loopback.example') {
        return [{ address: '127.0.0.1', family: 4 }];
      }
      if (hostname === 'rebind-private.example') {
        return [{ address: '10.20.30.40', family: 4 }];
      }
      return [{ address: '93.184.216.34', family: 4 }];
    };

    const mockFetch = async (input: string) => {
      if (input === 'https://redirect-ssrf.example/hop') {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        });
      }

      if (input === 'https://docs.example.com/oembed.json') {
        return new Response(
          JSON.stringify({
            type: 'rich',
            version: '1.0',
            title: 'Yesson Architecture Spec',
            author_name: 'Yesson Team',
            provider_name: 'Example Docs',
            thumbnail_url: 'https://docs.example.com/thumb.png',
            width: 800,
            height: 450,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (input === 'https://docs.example.com/guide') {
        const html = `<!doctype html>
          <html>
            <head>
              <title>Fallback Title</title>
              <meta property="og:title" content="Yesson Architecture Guide" />
              <meta property="og:description" content="Local-first Notion parity workspace." />
              <meta property="og:site_name" content="Example Docs" />
              <meta property="og:image" content="/og-cover.png" />
              <link rel="icon" href="/assets/favicon.png" />
              <link rel="alternate" type="application/json+oembed" href="/oembed.json" />
            </head>
            <body><h1>Guide</h1></body>
          </html>`;
        return new Response(html, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }

      if (input.startsWith('https://www.youtube.com/watch?v=dQw4w9WgXcQ')) {
        return new Response(
          '<html><head><meta property="og:title" content="Demo Video" /></head></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      }

      return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } });
    };

    app = await buildServer({
      config: {
        nodeEnv: 'test',
        version: '0.1.0-test',
        databaseUrl: TEST_DATABASE_URL,
        storageDriver: 'local-fs',
        blobStoreLocalDir: tmpBlobDir,
        requireAuth: false,
      },
      blobStore,
      unfurlOptions: {
        resolveDns: mockDnsResolver,
        fetchImpl: mockFetch,
      },
    });

    const signUpRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: {
        email: `media-owner-${createUuidV7().slice(-8)}@yesson.test`,
        password: 'StrongPassword123!',
        name: 'Media Owner',
      },
    });
    expect(signUpRes.statusCode).toBe(201);
    ownerUserId = (signUpRes.json() as { user: { id: string } }).user.id;
    const rawCookies = signUpRes.headers['set-cookie'];
    ownerCookie = (Array.isArray(rawCookies) ? rawCookies : [rawCookies ?? ''])
      .map((c) => c.split(';')[0] ?? '')
      .filter(Boolean)
      .join('; ');

    const ws1 = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: ownerCookie },
      payload: { slug: `media-ws-1-${createUuidV7().slice(-8)}`, name: 'Media WS 1' },
    });
    expect(ws1.statusCode).toBe(201);
    workspaceId = WorkspaceSchema.parse(ws1.json()).id;

    const ws2 = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: ownerCookie },
      payload: { slug: `media-ws-2-${createUuidV7().slice(-8)}`, name: 'Media WS 2' },
    });
    expect(ws2.statusCode).toBe(201);
    otherWorkspaceId = WorkspaceSchema.parse(ws2.json()).id;
  });

  afterAll(async () => {
    if (workspaceId) {
      await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
    }
    if (otherWorkspaceId) {
      await db.deleteFrom('workspace').where('id', '=', otherWorkspaceId).execute();
    }
    if (ownerUserId) {
      await db.deleteFrom('user').where('id', '=', ownerUserId).execute();
    }
    await app.close();
    await db.destroy();
    await rm(tmpBlobDir, { recursive: true, force: true });
  });

  it('creates workspace_id-scoped blob_asset table and deduplicates identical uploads via SHA-256', async () => {
    const colRes = await sql<{ column_name: string }>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'blob_asset' AND column_name = 'workspace_id'
    `.execute(db);
    expect(colRes.rows).toHaveLength(1);

    const payload = Buffer.from('0123456789abcdef'.repeat(64), 'utf8');
    const expectedSha = hashBytesSha256(payload);

    // First upload -> stored in BlobStore
    const firstRes = await app.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${workspaceId}&filename=sample.bin`,
      headers: { cookie: ownerCookie, 'content-type': 'application/octet-stream' },
      payload,
    });
    expect(firstRes.statusCode).toBe(201);
    const first = BlobAssetSchema.parse(firstRes.json());
    expect(first.sha256).toBe(expectedSha);
    expect(first.storage_key).toBe(
      `blobs/ws/${workspaceId}/sha256/${expectedSha.slice(0, 2)}/${expectedSha.slice(2, 4)}/${expectedSha}`,
    );
    expect(first.byte_size).toBe(payload.byteLength);
    expect(first.deduplicated).toBe(false);

    // Second upload with identical content -> deduplicated in BlobStore
    const secondRes = await app.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${workspaceId}&filename=duplicate.bin`,
      headers: { cookie: ownerCookie, 'content-type': 'application/octet-stream' },
      payload,
    });
    expect(secondRes.statusCode).toBe(201);
    const second = BlobAssetSchema.parse(secondRes.json());
    expect(second.sha256).toBe(expectedSha);
    expect(second.storage_key).toBe(first.storage_key);
    expect(second.deduplicated).toBe(true);

    // Workspace isolation: querying with a different workspace_id returns 404
    const crossWsRes = await app.inject({
      method: 'GET',
      url: `/internal/blobs/${first.id}?workspace_id=${otherWorkspaceId}`,
      headers: { cookie: ownerCookie },
    });
    expect(crossWsRes.statusCode).toBe(404);
  });

  it('serves streaming HTTP Range requests (206/416) and ETag 304 caching', async () => {
    const mediaBytes = Buffer.from(
      'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz',
      'utf8',
    );
    const uploadRes = await app.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${workspaceId}&filename=clip.mp4`,
      headers: { cookie: ownerCookie, 'content-type': 'video/mp4' },
      payload: mediaBytes,
    });
    expect(uploadRes.statusCode).toBe(201);
    const asset = BlobAssetSchema.parse(uploadRes.json());

    // Full 200 fetch
    const fullRes = await app.inject({
      method: 'GET',
      url: `/internal/blobs/${asset.id}`,
      headers: { cookie: ownerCookie },
    });
    expect(fullRes.statusCode).toBe(200);
    expect(fullRes.headers['accept-ranges']).toBe('bytes');
    expect(fullRes.headers['etag']).toBe(`"sha256-${asset.sha256}"`);
    expect(fullRes.headers['content-disposition']).toBe('inline; filename="clip.mp4"');
    expect(fullRes.rawPayload.equals(mediaBytes)).toBe(true);

    // ETag 304 Not Modified
    const cachedRes = await app.inject({
      method: 'GET',
      url: `/internal/blobs/${asset.id}`,
      headers: { cookie: ownerCookie, 'if-none-match': `"sha256-${asset.sha256}"` },
    });
    expect(cachedRes.statusCode).toBe(304);

    // Range 0-9 -> 206 Partial Content
    const range1 = await app.inject({
      method: 'GET',
      url: `/internal/blobs/${asset.id}`,
      headers: { cookie: ownerCookie, range: 'bytes=0-9' },
    });
    expect(range1.statusCode).toBe(206);
    expect(range1.headers['content-range']).toBe(`bytes 0-9/${mediaBytes.byteLength}`);
    expect(range1.body).toBe('ABCDEFGHIJ');

    // Suffix range -6 -> last 6 bytes
    const range2 = await app.inject({
      method: 'GET',
      url: `/internal/blobs/${asset.id}`,
      headers: { cookie: ownerCookie, range: 'bytes=-6' },
    });
    expect(range2.statusCode).toBe(206);
    expect(range2.body).toBe('uvwxyz');

    // Out-of-bounds range -> 416 Range Not Satisfiable
    const rangeInvalid = await app.inject({
      method: 'GET',
      url: `/internal/blobs/${asset.id}`,
      headers: { cookie: ownerCookie, range: 'bytes=9999-10000' },
    });
    expect(rangeInvalid.statusCode).toBe(416);
    expect(rangeInvalid.headers['content-range']).toBe(`bytes */${mediaBytes.byteLength}`);
  });

  it('enforces safe CSP, nosniff & attachment Content-Disposition for untrusted HTML/SVG uploads', async () => {
    const xssHtml = Buffer.from('<html><body><script>alert(1)</script></body></html>', 'utf8');
    const htmlUp = await app.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${workspaceId}&filename=evil.html`,
      headers: { cookie: ownerCookie, 'content-type': 'text/html' },
      payload: xssHtml,
    });
    expect(htmlUp.statusCode).toBe(201);
    const htmlAsset = BlobAssetSchema.parse(htmlUp.json());

    const htmlServe = await app.inject({
      method: 'GET',
      url: `/internal/blobs/${htmlAsset.id}`,
      headers: { cookie: ownerCookie },
    });
    expect(htmlServe.statusCode).toBe(200);
    expect(htmlServe.headers['content-disposition']).toBe('attachment; filename="evil.html"');
    expect(htmlServe.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(htmlServe.headers['x-content-type-options']).toBe('nosniff');

    const xssSvg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
      'utf8',
    );
    const svgUp = await app.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${workspaceId}&filename=icon.svg`,
      headers: { cookie: ownerCookie, 'content-type': 'image/svg+xml' },
      payload: xssSvg,
    });
    expect(svgUp.statusCode).toBe(201);
    const svgAsset = BlobAssetSchema.parse(svgUp.json());

    const svgServe = await app.inject({
      method: 'GET',
      url: `/internal/blobs/${svgAsset.id}`,
      headers: { cookie: ownerCookie },
    });
    expect(svgServe.statusCode).toBe(200);
    expect(svgServe.headers['content-disposition']).toBe('attachment; filename="icon.svg"');
    expect(svgServe.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(svgServe.headers['x-content-type-options']).toBe('nosniff');
  });

  it('blocks private, loopback, link-local, IPv6 ULA, DNS-rebind & redirect SSRF targets', async () => {
    // Direct CIDR checks
    for (const privateIp of [
      '127.0.0.1',
      '10.0.0.1',
      '172.16.0.1',
      '192.168.1.50',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.5',
    ]) {
      expect(isPrivateOrReservedIp(privateIp), `Expected ${privateIp} to be blocked`).toBe(true);
    }
    expect(isPrivateOrReservedIp('93.184.216.34')).toBe(false);
    expect(isPrivateOrReservedIp('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);

    const blockedUrls = [
      'http://127.0.0.1:5432/',
      'http://localhost:3001/health',
      'http://[::1]:3001/',
      'http://10.0.0.1/admin',
      'http://172.16.5.4/internal',
      'http://192.168.1.1/router',
      'http://169.254.169.254/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'file:///etc/passwd',
      'ftp://example.com/secret',
      'https://rebind-loopback.example/test',
      'https://rebind-private.example/test',
      'https://redirect-ssrf.example/hop',
    ];

    for (const url of blockedUrls) {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/unfurl',
        headers: { cookie: ownerCookie },
        payload: { url },
      });
      expect(res.statusCode, `Expected SSRF block for ${url}`).toBe(400);
    }
  });

  it('unfurls public OpenGraph metadata and oEmbed definitions', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/unfurl',
      headers: { cookie: ownerCookie },
      payload: { url: 'https://docs.example.com/guide' },
    });
    expect(res.statusCode).toBe(200);
    const data = UnfurlResponseSchema.parse(res.json());
    expect(data.title).toBe('Yesson Architecture Guide');
    expect(data.description).toBe('Local-first Notion parity workspace.');
    expect(data.site_name).toBe('Example Docs');
    expect(data.image_url).toBe('https://docs.example.com/og-cover.png');
    expect(data.favicon_url).toBe('https://docs.example.com/assets/favicon.png');
    expect(data.oembed?.provider_name).toBe('Example Docs');
    expect(data.oembed?.width).toBe(800);

    // Built-in YouTube oEmbed synthesis
    const ytRes = await app.inject({
      method: 'POST',
      url: '/internal/unfurl',
      headers: { cookie: ownerCookie },
      payload: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    });
    expect(ytRes.statusCode).toBe(200);
    const yt = UnfurlResponseSchema.parse(ytRes.json());
    expect(yt.oembed?.provider_name).toBe('YouTube');
    expect(yt.oembed?.embed_url).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  });
});
