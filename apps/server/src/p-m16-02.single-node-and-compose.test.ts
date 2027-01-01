import fs from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBlobStore } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';

const TEST_AUTH_SECRET = 'yesson-pm16-02-single-node-static-test-secret-32b';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('P-M16-02: Single-Node Static Serving (@fastify/static), Prod Compose & Caddy', () => {
  let tmpDir: string;
  let fakeWebDist: string;
  let tmpBlobs: string;
  const appsToClose: FastifyInstance[] = [];

  beforeAll(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-pm1602-'));
    fakeWebDist = path.join(tmpDir, 'web-dist');
    tmpBlobs = path.join(tmpDir, 'blobs');

    await mkdir(path.join(fakeWebDist, 'assets'), { recursive: true });
    await mkdir(path.join(fakeWebDist, 'icons'), { recursive: true });
    await mkdir(tmpBlobs, { recursive: true });

    await writeFile(
      path.join(fakeWebDist, 'index.html'),
      '<!doctype html><html lang="en"><head><title>Yesson</title></head><body><div id="root">Yesson SPA</div></body></html>\n',
      'utf8',
    );
    await writeFile(
      path.join(fakeWebDist, 'sw.js'),
      'self.addEventListener("install", () => self.skipWaiting());\n',
      'utf8',
    );
    await writeFile(
      path.join(fakeWebDist, 'manifest.webmanifest'),
      JSON.stringify({ name: 'Yesson', short_name: 'Yesson', display: 'standalone' }),
      'utf8',
    );
    await writeFile(
      path.join(fakeWebDist, 'assets', 'index-AbCd1234.js'),
      'console.log("yesson-bundle");\n',
      'utf8',
    );
    await writeFile(
      path.join(fakeWebDist, 'icons', 'icon-192.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
  });

  afterAll(async () => {
    for (const app of appsToClose) {
      await app.close().catch(() => {});
    }
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('1. Fails closed on startup if SERVE_WEB_DIST=true points to a missing directory or missing index.html', async () => {
    const emptyDir = path.join(tmpDir, 'empty-dist');
    await mkdir(emptyDir, { recursive: true });

    await expect(
      buildServer({
        config: {
          nodeEnv: 'test',
          authSecret: TEST_AUTH_SECRET,
          serveWebDist: true,
          webDistDir: path.join(tmpDir, 'does-not-exist'),
          enableHocuspocus: false,
          enablePgBoss: false,
        },
        blobStore: createBlobStore({ driver: 'local-fs', rootDir: tmpBlobs }),
      }),
    ).rejects.toThrow(/SERVE_WEB_DIST=true requires an existing web dist directory/i);

    await expect(
      buildServer({
        config: {
          nodeEnv: 'test',
          authSecret: TEST_AUTH_SECRET,
          serveWebDist: true,
          webDistDir: emptyDir,
          enableHocuspocus: false,
          enablePgBoss: false,
        },
        blobStore: createBlobStore({ driver: 'local-fs', rootDir: tmpBlobs }),
      }),
    ).rejects.toThrow(/index\.html/i);
  });

  it('2. Serves static files with strict sw.js/manifest.webmanifest/assets cache rules, SPA fallback, and backend/traversal isolation', async () => {
    const app = await buildServer({
      config: {
        nodeEnv: 'test',
        host: '127.0.0.1',
        authSecret: TEST_AUTH_SECRET,
        requireAuth: true,
        localOnly: true,
        serveWebDist: true,
        webDistDir: fakeWebDist,
        usercontentOrigin: 'https://usercontent.yesson.localhost',
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      blobStore: createBlobStore({ driver: 'local-fs', rootDir: tmpBlobs }),
    });
    appsToClose.push(app);
    await app.ready();

    // 1. Root index.html
    const rootRes = await app.inject({ method: 'GET', url: '/' });
    expect(rootRes.statusCode).toBe(200);
    expect(rootRes.headers['content-type']).toMatch(/text\/html/i);
    expect(rootRes.headers['cache-control']).toBe('no-cache, must-revalidate');
    expect(rootRes.headers['x-content-type-options']).toBe('nosniff');
    expect(rootRes.headers['x-frame-options']).toBe('DENY');
    expect(rootRes.headers['content-security-policy']).toContain("script-src 'self'");
    expect(rootRes.headers['content-security-policy']).toContain(
      'https://usercontent.yesson.localhost',
    );
    expect(rootRes.body).toContain('Yesson SPA');

    // 2. Service Worker (`sw.js`) must never be cached stale, allows root scope, and permits self fetch
    const swRes = await app.inject({ method: 'GET', url: '/sw.js' });
    expect(swRes.statusCode).toBe(200);
    expect(swRes.headers['cache-control']).toBe('no-cache, no-store, must-revalidate');
    expect(swRes.headers['service-worker-allowed']).toBe('/');
    expect(swRes.headers['content-type']).toMatch(/javascript/i);
    expect(swRes.headers['content-security-policy']).toContain("connect-src 'self'");
    expect(swRes.body).toContain('skipWaiting');

    // 3. Web App Manifest (`manifest.webmanifest`)
    const manifestRes = await app.inject({ method: 'GET', url: '/manifest.webmanifest' });
    expect(manifestRes.statusCode).toBe(200);
    expect(manifestRes.headers['cache-control']).toBe('no-cache, must-revalidate');
    expect(manifestRes.headers['content-type']).toMatch(/application\/manifest\+json/i);
    expect(manifestRes.json()).toMatchObject({ name: 'Yesson', display: 'standalone' });

    // 4. Immutable hashed Vite asset + ETag 304 support
    const assetRes = await app.inject({ method: 'GET', url: '/assets/index-AbCd1234.js' });
    expect(assetRes.statusCode).toBe(200);
    expect(assetRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(assetRes.headers['etag']).toBeTruthy();

    const conditionalRes = await app.inject({
      method: 'GET',
      url: '/assets/index-AbCd1234.js',
      headers: { 'if-none-match': String(assetRes.headers['etag']) },
    });
    expect(conditionalRes.statusCode).toBe(304);

    // 5. Static icon asset gets standard cache header
    const iconRes = await app.inject({ method: 'GET', url: '/icons/icon-192.png' });
    expect(iconRes.statusCode).toBe(200);
    expect(iconRes.headers['cache-control']).toBe('public, max-age=3600');

    // 6. Client-side SPA routes fall back cleanly to index.html
    for (const spaPath of ['/graph', '/inbox', '/hosting', '/workspace/demo/page/abc']) {
      const spaRes = await app.inject({ method: 'GET', url: spaPath });
      expect(spaRes.statusCode, `SPA fallback failed for ${spaPath}`).toBe(200);
      expect(spaRes.headers['cache-control']).toBe('no-cache, must-revalidate');
      expect(spaRes.body).toContain('Yesson SPA');
    }

    // 7. Missing explicit static asset extensions return JSON 404 (not index.html)
    const missingChunk = await app.inject({ method: 'GET', url: '/assets/missing-chunk.js' });
    expect(missingChunk.statusCode).toBe(404);
    expect(missingChunk.json()).toMatchObject({ status: 404, code: 'not_found' });

    // 8. Reserved backend prefixes & mutating methods NEVER fall back to index.html
    for (const apiPath of [
      '/api/does-not-exist',
      '/internal/does-not-exist',
      '/host-admin/does-not-exist',
      '/scim/v2/UnknownResource',
    ]) {
      const res = await app.inject({ method: 'GET', url: apiPath });
      expect([401, 404], `Expected 401/404 for ${apiPath}`).toContain(res.statusCode);
      expect(res.body).not.toContain('Yesson SPA');
      // API responses keep strict default-src 'none' CSP
      expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    }

    const postSpa = await app.inject({ method: 'POST', url: '/graph' });
    expect([401, 404]).toContain(postSpa.statusCode);
    expect(postSpa.body).not.toContain('Yesson SPA');

    // Verify non-auth server returns explicit JSON 404 on unknown backend prefixes (never SPA fallback)
    const nonStrictApp = await buildServer({
      config: {
        nodeEnv: 'test',
        host: '127.0.0.1',
        authSecret: TEST_AUTH_SECRET,
        requireAuth: false,
        serveWebDist: true,
        webDistDir: fakeWebDist,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      blobStore: createBlobStore({ driver: 'local-fs', rootDir: tmpBlobs }),
    });
    appsToClose.push(nonStrictApp);
    await nonStrictApp.ready();

    const api404 = await nonStrictApp.inject({ method: 'GET', url: '/api/does-not-exist' });
    expect(api404.statusCode).toBe(404);
    expect(api404.json()).toMatchObject({ status: 404, code: 'not_found' });
    expect(api404.headers['content-security-policy']).toContain("default-src 'none'");

    const post404 = await nonStrictApp.inject({ method: 'POST', url: '/graph' });
    expect(post404.statusCode).toBe(404);
    expect(post404.json()).toMatchObject({ status: 404, code: 'not_found' });

    // 9. Path traversal attempts are rejected with 404 (never leaking host files or index.html)
    for (const traversal of ['/%2e%2e/package.json', '/..%2f..%2fetc/passwd', '/%00index.html']) {
      const res = await app.inject({ method: 'GET', url: traversal });
      expect(res.statusCode, `Traversal should be rejected: ${traversal}`).toBe(404);
      expect(res.body).not.toContain('Yesson SPA');
    }
  });

  it('3. Live HTTP single-node smoke test: /health (no Valkey) and SPA boot over real TCP socket', async () => {
    const app = await buildServer({
      config: {
        nodeEnv: 'test',
        host: '127.0.0.1',
        authSecret: TEST_AUTH_SECRET,
        requireAuth: true,
        valkeyUrl: undefined,
        serveWebDist: true,
        webDistDir: fakeWebDist,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      blobStore: createBlobStore({ driver: 'local-fs', rootDir: tmpBlobs }),
    });
    appsToClose.push(app);
    const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });

    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      status: string;
      checks: { valkey: string; storage: string };
    };
    expect(healthJson.status).toBe('ok');
    expect(healthJson.checks.valkey).toBe('unconfigured');
    expect(healthJson.checks.storage).toBe('up');

    const htmlRes = await fetch(`${baseUrl}/`);
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toContain('Yesson SPA');

    const swRes = await fetch(`${baseUrl}/sw.js`);
    expect(swRes.status).toBe(200);
    expect(swRes.headers.get('cache-control')).toBe('no-cache, no-store, must-revalidate');
    expect(swRes.headers.get('service-worker-allowed')).toBe('/');

    const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get('cache-control')).toBe('no-cache, must-revalidate');

    const deepLinkRes = await fetch(`${baseUrl}/hosting/lan`);
    expect(deepLinkRes.status).toBe(200);
    expect(await deepLinkRes.text()).toContain('Yesson SPA');
  });

  it('4. Production docker-compose.prod.yml, Caddyfile, and Dockerfile.server satisfy ADR-0009 & MS-15 invariants', () => {
    const composePath = path.join(REPO_ROOT, 'infra/docker-compose.prod.yml');
    const caddyPath = path.join(REPO_ROOT, 'infra/caddy/Caddyfile');
    const dockerfilePath = path.join(REPO_ROOT, 'infra/docker/Dockerfile.server');

    expect(fs.existsSync(composePath)).toBe(true);
    expect(fs.existsSync(caddyPath)).toBe(true);

    const composeText = fs.readFileSync(composePath, 'utf8');

    // Core services + hardened runtime + optional profiles
    expect(composeText).toContain('image: pgvector/pgvector:pg17');
    expect(composeText).toContain('yesson-server:');
    expect(composeText).toContain('read_only: true');
    expect(composeText).toContain('- ALL');
    expect(composeText).toContain('- no-new-privileges:true');
    expect(composeText).toContain('SERVE_WEB_DIST: ${SERVE_WEB_DIST:-true}');
    expect(composeText).toContain('WEB_DIST_DIR: /app/web-dist');
    expect(composeText).toContain("REQUIRE_AUTH: 'true'");

    // Optional profiles: mcp, valkey, seaweedfs
    expect(composeText).toMatch(/yesson-mcp:[\s\S]*?profiles:\s*\n\s*-\s*mcp/);
    expect(composeText).toMatch(/valkey:[\s\S]*?profiles:\s*\n\s*-\s*valkey/);
    expect(composeText).toMatch(/seaweedfs:[\s\S]*?profiles:\s*\n\s*-\s*seaweedfs/);

    // Caddy HTTPS proxy exposing 80 and 443
    expect(composeText).toMatch(/caddy:[\s\S]*?image:\s*caddy:/);
    expect(composeText).toContain(':80');
    expect(composeText).toContain(':443');

    // Caddyfile dual-origin isolation
    const caddyfile = fs.readFileSync(caddyPath, 'utf8');
    expect(caddyfile).toContain('{$YESSON_DOMAIN:yesson.localhost}');
    expect(caddyfile).toContain('{$YESSON_USERCONTENT_DOMAIN:usercontent.yesson.localhost}');
    expect(caddyfile).toContain('reverse_proxy yesson-server:1234');
    expect(caddyfile).toContain('reverse_proxy yesson-server:3001');
    expect(caddyfile).toContain('reverse_proxy {$YESSON_MCP_UPSTREAM:yesson-mcp:3002}');
    expect(caddyfile).toContain(`Content-Security-Policy "default-src 'none'; sandbox"`);
    expect(caddyfile).toContain('path /internal/blobs/*');
    expect(caddyfile).toContain('header_up -Cookie');
    expect(caddyfile).toContain('respond "Not Found" 404');

    // Dockerfile.server bundles apps/web/dist read-only
    const dockerfile = fs.readFileSync(dockerfilePath, 'utf8');
    expect(dockerfile).toContain('pnpm --filter @yesson/web... build');
    expect(dockerfile).toContain('/prod/web-dist /app/web-dist');
    expect(dockerfile).toContain('WEB_DIST_DIR=/app/web-dist');
  });
});
