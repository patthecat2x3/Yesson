import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Pool } from 'pg';

const REPO_ROOT = path.resolve(process.cwd());
const BASE_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';
const E2E_AUTH_SECRET = 'yesson-e2e-ms17-high-entropy-auth-secret-32bytes-minimum';
const E2E_HOST_ADMIN_TOKEN = 'yesson-e2e-ms17-host-admin-token-high-entropy-32bytes-min';
const WCAG_21_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not allocate free port')));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHttpReachable(
  url: string,
  timeoutMs = 25_000,
  getLogs?: () => string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status >= 200 && res.status < 600) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  const extra = getLogs ? `\nServer logs:\n${getLogs()}` : '';
  throw new Error(`Timed out waiting for ${url}${extra}`);
}

async function runPnpmCommand(
  args: string[],
  env: Record<string, string | undefined>,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', args, {
      cwd: REPO_ROOT,
      shell: process.platform === 'win32',
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`pnpm ${args.join(' ')} failed (${code}): ${stderr}`));
    });
    child.on('error', reject);
  });
}

async function stopChildProcess(child: ChildProcess | null): Promise<void> {
  if (!child || child.killed || child.pid === undefined) return;
  if (process.platform === 'win32') {
    await new Promise<void>((resolve) => {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
      });
      killer.on('exit', () => resolve());
      killer.on('error', () => resolve());
    });
  } else {
    child.kill('SIGTERM');
  }
}

function buildEphemeralDbUrl(
  baseUrl: string,
  dbName: string,
): { adminUrl: string; ephemeralUrl: string } {
  const parsed = new URL(baseUrl);
  const admin = new URL(baseUrl);
  admin.pathname = '/postgres';
  parsed.pathname = `/${dbName}`;
  return { adminUrl: admin.toString(), ephemeralUrl: parsed.toString() };
}

/**
 * Minimal in-process path-style S3 HTTP server compatible with `@aws-sdk/client-s3`.
 * Any bucket named `corrupt-*` returns tampered bytes on GET to exercise real SHA-256
 * readback mismatch detection end-to-end.
 */
async function startMockS3HttpServer(): Promise<{
  endpoint: string;
  objects: Map<string, { bytes: Buffer; contentType: string; meta: Record<string, string> }>;
  close: () => Promise<void>;
}> {
  const objects = new Map<
    string,
    { bytes: Buffer; contentType: string; meta: Record<string, string> }
  >();

  const server = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathParts = parsedUrl.pathname.replace(/^\/+/, '').split('/');
    const bucket = decodeURIComponent(pathParts[0] ?? '');
    const key = pathParts
      .slice(1)
      .map((s) => decodeURIComponent(s))
      .join('/');
    const storeKey = `${bucket}/${key}`;

    // ListObjectsV2: GET /<bucket>?list-type=2&prefix=...
    if (req.method === 'GET' && !key && parsedUrl.searchParams.get('list-type') === '2') {
      const prefix = parsedUrl.searchParams.get('prefix') ?? '';
      const matchedKeys = Array.from(objects.keys())
        .filter((k) => k.startsWith(`${bucket}/`))
        .map((k) => k.slice(bucket.length + 1))
        .filter((k) => k.startsWith(prefix))
        .sort();
      const contentsXml = matchedKeys.map((k) => `<Contents><Key>${k}</Key></Contents>`).join('');
      const xml =
        `<?xml version="1.0" encoding="UTF-8"?>` +
        `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
        `<Name>${bucket}</Name><IsTruncated>false</IsTruncated>${contentsXml}</ListBucketResult>`;
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(xml);
      return;
    }

    if (req.method === 'PUT' && key) {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const bytes = Buffer.concat(chunks);
        const meta: Record<string, string> = {};
        for (const [h, v] of Object.entries(req.headers)) {
          if (h.startsWith('x-amz-meta-') && typeof v === 'string') {
            meta[h.slice('x-amz-meta-'.length)] = v;
          }
        }
        objects.set(storeKey, {
          bytes,
          contentType:
            typeof req.headers['content-type'] === 'string'
              ? req.headers['content-type']
              : 'application/octet-stream',
          meta,
        });
        res.writeHead(200, { ETag: `"${crypto.createHash('md5').update(bytes).digest('hex')}"` });
        res.end();
      });
      return;
    }

    if (req.method === 'HEAD' && key) {
      const obj = objects.get(storeKey);
      if (!obj) {
        res.writeHead(404);
        res.end();
        return;
      }
      const headers: Record<string, string> = {
        'Content-Type': obj.contentType,
        'Content-Length': String(obj.bytes.byteLength),
      };
      for (const [k, v] of Object.entries(obj.meta)) {
        headers[`x-amz-meta-${k}`] = v;
      }
      res.writeHead(200, headers);
      res.end();
      return;
    }

    if (req.method === 'GET' && key) {
      const obj = objects.get(storeKey);
      if (!obj) {
        res.writeHead(404);
        res.end();
        return;
      }
      const payload = bucket.startsWith('corrupt-')
        ? Buffer.from('TAMPERED-S3-CORRUPT-READBACK-BYTES')
        : obj.bytes;
      res.writeHead(200, {
        'Content-Type': obj.contentType,
        'Content-Length': String(payload.byteLength),
      });
      res.end(payload);
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as net.AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${addr.port}`,
    objects,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function seedLocalFsBlob(blobDir: string, content: string, filename: string, contentType: string) {
  const bytes = Buffer.from(content, 'utf8');
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const dir = path.join(blobDir, 'blobs', 'sha256', sha256.slice(0, 2), sha256.slice(2, 4));
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, sha256);
  fs.writeFileSync(filePath, bytes);
  fs.writeFileSync(
    `${filePath}.meta.json`,
    JSON.stringify({
      contentType,
      contentLength: bytes.byteLength,
      sha256,
      originalFilename: filename,
    }),
    'utf8',
  );
  return { sha256, key: `blobs/sha256/${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}` };
}

async function assertZeroCriticalOrSeriousA11yViolations(page: Page, surfaceLabel: string) {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))),
  );
  const results = await new AxeBuilder({ page }).withTags(WCAG_21_AA_TAGS).analyze();
  const severe = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(
    severe,
    `WCAG 2.1 AA severe violations on ${surfaceLabel}: ${JSON.stringify(
      severe.map((v) => ({ id: v.id, impact: v.impact, help: v.help })),
      null,
      2,
    )}`,
  ).toEqual([]);
}

test.describe('P-M17-02: Visual Storage Migration, Checksum Cutover Refusal, rclone DR & Mode Switcher E2E', () => {
  test('migrates local-fs -> s3, blocks cutover on SHA-256 mismatch, configures redacted rclone DR, runs 5-gate restore drill & switches host mode', async ({
    browser,
  }) => {
    test.setTimeout(150_000);

    const dbName = `yesson_e2e_ms17_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const { adminUrl, ephemeralUrl } = buildEphemeralDbUrl(BASE_DATABASE_URL, dbName);
    const adminPool = new Pool({ connectionString: adminUrl });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yesson-e2e-ms17-'));
    const dataDir = path.join(tmpDir, 'data');
    const blobDir = path.join(dataDir, 'blobs');
    const backupRoot = path.join(tmpDir, 'backups');
    fs.mkdirSync(blobDir, { recursive: true });

    seedLocalFsBlob(blobDir, 'e2e-alpha-blob-payload-for-s3-migration', 'alpha.txt', 'text/plain');
    seedLocalFsBlob(blobDir, 'e2e-beta-blob-payload-for-s3-migration', 'beta.png', 'image/png');

    const mockS3 = await startMockS3HttpServer();
    const livePort = await getFreePort();
    const liveOrigin = `http://localhost:${livePort}`;

    let liveServer: ChildProcess | null = null;
    const context = await browser.newContext();

    try {
      await adminPool.query(`CREATE DATABASE "${dbName}"`);
      await runPnpmCommand(['--filter', '@yesson/server', 'db:migrate'], {
        DATABASE_URL: ephemeralUrl,
      });

      const liveEnv = { ...process.env };
      delete liveEnv['VALKEY_URL'];

      let liveLogs = '';
      liveServer = spawn(
        process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
        [
          '--filter',
          '@yesson/server',
          'exec',
          'tsx',
          '../../e2e/helpers/boot-hosting-test-server.ts',
        ],
        {
          cwd: REPO_ROOT,
          shell: process.platform === 'win32',
          env: {
            ...liveEnv,
            NODE_ENV: 'development',
            HOST: '127.0.0.1',
            PORT: String(livePort),
            DATABASE_URL: ephemeralUrl,
            REQUIRE_AUTH: 'true',
            AUTH_SECRET: E2E_AUTH_SECRET,
            AUTH_BASE_URL: liveOrigin,
            AUTH_TRUSTED_ORIGINS: 'http://localhost:5173',
            HOST_ADMIN_TOKEN: E2E_HOST_ADMIN_TOKEN,
            HOST_ADMIN_LOOPBACK_ONLY: 'true',
            YESSON_DATA_DIR: dataDir,
            BLOB_STORE_DRIVER: 'local-fs',
            BLOB_STORE_LOCAL_DIR: blobDir,
            BACKUP_ROOT: backupRoot,
            ENABLE_HOCUSPOCUS: 'false',
            ENABLE_PG_BOSS: 'false',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      liveServer.stdout?.on('data', (c) => {
        liveLogs += String(c);
      });
      liveServer.stderr?.on('data', (c) => {
        liveLogs += String(c);
      });
      await waitForHttpReachable(`http://127.0.0.1:${livePort}/health`, 25_000, () => liveLogs);

      const page = await context.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      // Open Hosting Portal & authenticate with HOST_ADMIN_TOKEN
      await page.goto(`/hosting?api=${encodeURIComponent(liveOrigin)}`);
      await expect(page.getByTestId('hosting-portal-view')).toBeVisible({ timeout: 15_000 });
      await page.getByTestId('hosting-token-input').fill(E2E_HOST_ADMIN_TOKEN);
      await page.getByTestId('hosting-connect-btn').click();
      await expect(page.getByTestId('hosting-connected-pill')).toBeVisible({ timeout: 10_000 });

      // ---------------------------------------------------------------------
      // 1. Storage Migration Wizard: Checksum Mismatch Cutover Refusal
      // ---------------------------------------------------------------------
      await page.getByTestId('hosting-tab-storage_migration').click();
      await expect(page.getByTestId('storage-migration-wizard')).toBeVisible();
      await expect(page.getByTestId('storage-active-driver-value')).toHaveText('local-fs');

      await page.getByTestId('storage-s3-bucket-input').fill('corrupt-e2e-bucket');
      await page.getByTestId('storage-s3-endpoint-input').fill(mockS3.endpoint);
      await page.getByTestId('storage-s3-access-key-input').fill('e2e-ak-secret');
      await page.getByTestId('storage-s3-secret-key-input').fill('e2e-sk-never-leak-999');

      // Run live verified migration against corrupt bucket -> MUST detect SHA-256 mismatch & lock cutover
      await page.getByTestId('storage-start-migration-btn').click();
      await expect(page.getByTestId('storage-metric-failed')).toHaveText('2', { timeout: 15_000 });
      await expect(page.getByTestId('storage-migration-failures')).toContainText(
        'Destination SHA-256 verification failed',
      );
      await expect(page.getByTestId('storage-cutover-lock-state')).toContainText('Cutover Locked');
      await expect(page.getByTestId('storage-cutover-btn')).toBeDisabled();

      // Verify server-side hard cutover lock returns 409 even if called directly
      const corruptJobIdText = await page
        .getByTestId('storage-migration-job-panel')
        .locator('h3 span')
        .textContent();
      const forcedCutoverStatus = await page.evaluate(
        async ({ origin, token, jobId }) => {
          const r = await fetch(`${origin}/host-admin/storage/cutover`, {
            method: 'POST',
            credentials: 'omit',
            headers: {
              'Content-Type': 'application/json',
              'X-Host-Admin-Token': token,
            },
            body: JSON.stringify({ job_id: jobId, confirm_driver: 's3' }),
          });
          return r.status;
        },
        {
          origin: liveOrigin,
          token: E2E_HOST_ADMIN_TOKEN,
          jobId: (corruptJobIdText ?? '').trim(),
        },
      );
      expect(forcedCutoverStatus).toBe(409);

      // ---------------------------------------------------------------------
      // 2. Storage Migration Wizard: Healthy local-fs -> s3 Dry-Run + --verify + Cutover
      // ---------------------------------------------------------------------
      await page.getByTestId('storage-s3-bucket-input').fill('healthy-e2e-bucket');
      await page.getByTestId('storage-dry-run-btn').click();
      await expect(page.getByTestId('storage-metric-scanned')).toHaveText('2', { timeout: 10_000 });
      await expect(page.getByTestId('storage-metric-migrated')).toHaveText('2');
      await expect(page.getByTestId('storage-cutover-btn')).toBeDisabled();

      await page.getByTestId('storage-start-migration-btn').click();
      await expect(page.getByTestId('storage-metric-verified')).toHaveText('2', {
        timeout: 15_000,
      });
      await expect(page.getByTestId('storage-metric-failed')).toHaveText('0');
      await expect(page.getByTestId('storage-job-percent')).toHaveText('100%');
      await expect(page.getByTestId('storage-cutover-btn')).toBeEnabled();

      await page.getByTestId('storage-cutover-btn').click();
      await expect(page.getByTestId('storage-cutover-success')).toContainText('local-fs → s3', {
        timeout: 10_000,
      });
      await expect(page.getByTestId('storage-active-driver-value')).toHaveText('s3');
      // Verify secret never appears in DOM
      await expect(page.getByTestId('storage-migration-wizard')).not.toContainText(
        'e2e-sk-never-leak-999',
      );
      expect(mockS3.objects.size).toBeGreaterThanOrEqual(2);

      // WCAG 2.1 AA check on Storage Migration Wizard (Light)
      await assertZeroCriticalOrSeriousA11yViolations(page, 'Storage Migration Wizard (Light)');

      // ---------------------------------------------------------------------
      // 3. DR, rclone Remote (Redacted), Schedule, 5-Gate Restore Drill & Host Mode Switcher
      // ---------------------------------------------------------------------
      await page.getByTestId('hosting-tab-dr_and_switch').click();
      await expect(page.getByTestId('dr-and-mode-switch-panel')).toBeVisible();

      // Configure Tier-3 rclone remote with secrets
      await page.getByTestId('dr-remote-name-input').fill('e2e-r2-offsite');
      await page.getByTestId('dr-remote-access-key-input').fill('E2E_RCLONE_AK_123');
      await page.getByTestId('dr-remote-secret-key-input').fill('E2E_RCLONE_SECRET_999');
      await page.getByTestId('dr-remote-crypt-pass-input').fill('E2E_CRYPT_PASS_888');
      await page.getByTestId('dr-save-remote-btn').click();

      await expect(page.getByTestId('dr-remote-row-e2e-r2-offsite')).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.getByTestId('dr-rclone-section')).not.toContainText(
        'E2E_RCLONE_SECRET_999',
      );
      await expect(page.getByTestId('dr-rclone-section')).not.toContainText('E2E_CRYPT_PASS_888');

      // Test remote connectivity
      await page.getByTestId('dr-test-remote-e2e-r2-offsite').click();
      await expect(page.getByTestId('dr-remote-test-result')).toContainText('Remote Validated', {
        timeout: 10_000,
      });

      // Save nightly backup + Obsidian export mirror schedule
      await page.getByTestId('dr-nightly-cron-input').fill('15 2 * * *');
      await page.getByTestId('dr-save-schedule-btn').click();

      // Create verified snapshot & run On-Demand 5-Gate Restore Drill
      await page.getByTestId('dr-quick-backup-btn').click();
      await expect(page.getByTestId('dr-drill-snapshot-select')).toContainText('SHA-256 OK', {
        timeout: 10_000,
      });

      await page.getByTestId('dr-run-drill-btn').click();
      await expect(page.getByTestId('dr-latest-drill-report')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('dr-drill-status-pill')).toContainText('pass');
      await expect(page.getByTestId('dr-drill-gate-dump_checksum')).toContainText('pass');
      await expect(page.getByTestId('dr-drill-gate-pg_restore')).toContainText('pass');
      await expect(page.getByTestId('dr-drill-gate-row_counts_match')).toContainText('pass');
      await expect(page.getByTestId('dr-drill-gate-blob_integrity')).toContainText('pass');
      await expect(page.getByTestId('dr-drill-gate-yesson_health_check')).toContainText('pass');

      // Guided Host Mode Switcher (Offline -> NAS/VPS)
      await page.getByTestId('mode-switch-source-select').click();
      await page.getByRole('option', { name: /Offline/i }).click();
      await page.getByTestId('mode-switch-target-select').click();
      await page.getByRole('option', { name: /NAS/i }).click();
      await page.getByTestId('mode-switch-plan-btn').click();
      await expect(page.getByTestId('mode-switch-plan-result')).toBeVisible({ timeout: 10_000 });

      await page.getByTestId('mode-switch-execute-btn').click();
      await expect(page.getByTestId('mode-switch-complete-banner')).toContainText(
        'Mode Switch Verified',
        { timeout: 10_000 },
      );

      // WCAG 2.1 AA check on DR & Mode Switcher (Light & Dark)
      await assertZeroCriticalOrSeriousA11yViolations(page, 'DR & Mode Switcher (Light)');
      await page.getByTestId('hosting-theme-toggle').click();
      await assertZeroCriticalOrSeriousA11yViolations(page, 'DR & Mode Switcher (Dark)');

      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
      await stopChildProcess(liveServer);
      await mockS3.close();
      try {
        await adminPool.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [dbName],
        );
        await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}"`);
      } catch {
        // Ignore cleanup errors
      }
      await adminPool.end();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
