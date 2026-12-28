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
const E2E_AUTH_SECRET = 'yesson-e2e-ms17-gdrive-auth-secret-32bytes-minimum-key';
const E2E_HOST_ADMIN_TOKEN = 'yesson-e2e-ms17-gdrive-host-admin-token-32bytes-min!';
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
      // still starting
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

async function startMockGoogleDriveHttpServer(): Promise<{
  tokenUrl: string;
  apiBaseUrl: string;
  uploadBaseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer((req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      if (method === 'POST' && url.pathname === '/oauth2/token') {
        const params = new URLSearchParams(bodyStr);
        if (
          params.get('grant_type') === 'refresh_token' &&
          params.get('client_id') === 'e2e-byo-client.apps.googleusercontent.com' &&
          params.get('client_secret') === 'E2E-BYO-CLIENT-SECRET-NEVER-LEAK' &&
          params.get('refresh_token') === 'E2E-BYO-REFRESH-TOKEN-NEVER-LEAK'
        ) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              access_token: 'e2e-gdrive-access-token',
              expires_in: 3600,
              token_type: 'Bearer',
            }),
          );
          return;
        }
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_grant' }));
        return;
      }

      if (req.headers.authorization !== 'Bearer e2e-gdrive-access-token') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 401, message: 'Unauthorized' } }));
        return;
      }

      if (method === 'GET' && url.pathname === '/drive/v3/about') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            user: { emailAddress: 'e2e-drive-owner@example.com', displayName: 'Drive Owner' },
            storageQuota: {
              limit: String(15 * 1024 ** 3),
              usage: String(3 * 1024 ** 3),
              usageInDrive: String(2 * 1024 ** 3),
              usageInDriveTrash: String(128 * 1024 ** 2),
            },
          }),
        );
        return;
      }

      if (method === 'GET' && url.pathname === '/drive/v3/files/e2e-drive-folder-42') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'e2e-drive-folder-42',
            name: 'Yesson E2E Blobs',
            mimeType: 'application/vnd.google-apps.folder',
            trashed: false,
            capabilities: { canAddChildren: true },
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
  const base = `http://127.0.0.1:${addr.port}`;
  return {
    tokenUrl: `${base}/oauth2/token`,
    apiBaseUrl: `${base}/drive/v3`,
    uploadBaseUrl: `${base}/upload/drive/v3`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function startMockRcloneS3HttpServer(): Promise<{
  endpoint: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/xml' });
    res.end(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
        '<Name>yesson-rclone-s3-blobs</Name>' +
        '<IsTruncated>false</IsTruncated>' +
        '</ListBucketResult>',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind mock rclone S3 server');
  }
  return {
    endpoint: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function assertZeroSevereA11yViolations(page: Page, contextLabel: string): Promise<void> {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))),
  );
  const results = await new AxeBuilder({ page }).withTags(WCAG_21_AA_TAGS).analyze();
  const severe = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(
    severe,
    `WCAG 2.1 AA violations in ${contextLabel}: ${JSON.stringify(severe, null, 2)}`,
  ).toEqual([]);
}

test.describe('MS-17 P-M17-03: Google Drive Tier-2/3 Production GA Hosting Portal Wizard', () => {
  test.describe.configure({ mode: 'serial' });
  test.setTimeout(150_000);

  let dbName = '';
  let adminUrl = '';
  let ephemeralUrl = '';
  let tmpDataDir = '';
  let serverProc: ChildProcess | null = null;
  let serverOrigin = '';
  let serverLogs = '';
  let mockDrive: Awaited<ReturnType<typeof startMockGoogleDriveHttpServer>>;
  let mockRcloneS3: Awaited<ReturnType<typeof startMockRcloneS3HttpServer>>;

  test.beforeAll(async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    dbName = `yesson_e2e_ms17_gd_${suffix}`;
    const urls = buildEphemeralDbUrl(BASE_DATABASE_URL, dbName);
    adminUrl = urls.adminUrl;
    ephemeralUrl = urls.ephemeralUrl;

    const adminPool = new Pool({ connectionString: adminUrl });
    try {
      await adminPool.query(`CREATE DATABASE "${dbName}"`);
    } finally {
      await adminPool.end();
    }

    await runPnpmCommand(['--filter', '@yesson/server', 'db:migrate'], {
      DATABASE_URL: ephemeralUrl,
    });

    const webDistIndex = path.join(REPO_ROOT, 'apps', 'web', 'dist', 'index.html');
    if (!fs.existsSync(webDistIndex)) {
      await runPnpmCommand(['--filter', '@yesson/web', 'build'], {});
    }

    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yesson-e2e-ms17-gd-'));
    const blobDir = path.join(tmpDataDir, 'blobs');
    const backupDir = path.join(tmpDataDir, 'backups');
    fs.mkdirSync(blobDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });

    mockDrive = await startMockGoogleDriveHttpServer();
    mockRcloneS3 = await startMockRcloneS3HttpServer();

    const serverPort = await getFreePort();
    serverOrigin = `http://127.0.0.1:${serverPort}`;

    const tsxBin = path.join(
      REPO_ROOT,
      'node_modules',
      '.bin',
      process.platform === 'win32' ? 'tsx.cmd' : 'tsx',
    );
    serverProc = spawn(tsxBin, ['apps/server/src/index.ts'], {
      cwd: REPO_ROOT,
      shell: process.platform === 'win32',
      env: {
        ...process.env,
        NODE_ENV: 'development',
        HOST: '127.0.0.1',
        PORT: String(serverPort),
        DATABASE_URL: ephemeralUrl,
        VALKEY_URL: '',
        ENABLE_HOCUSPOCUS: 'false',
        ENABLE_PG_BOSS: 'false',
        REQUIRE_AUTH: 'true',
        AUTH_SECRET: E2E_AUTH_SECRET,
        AUTH_BASE_URL: serverOrigin,
        CORS_ALLOWED_ORIGINS: serverOrigin,
        HOST_ADMIN_TOKEN: E2E_HOST_ADMIN_TOKEN,
        HOST_ADMIN_LOOPBACK_ONLY: 'true',
        SERVE_WEB_DIST: 'true',
        WEB_DIST_DIR: path.join(REPO_ROOT, 'apps', 'web', 'dist'),
        YESSON_DATA_DIR: tmpDataDir,
        BLOB_STORE_DRIVER: 'local-fs',
        BLOB_STORE_LOCAL_DIR: blobDir,
        BACKUP_ROOT: backupDir,
        LOG_LEVEL: 'error',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    serverProc.stdout?.on('data', (d) => {
      serverLogs += String(d);
    });
    serverProc.stderr?.on('data', (d) => {
      serverLogs += String(d);
    });

    await waitForHttpReachable(`${serverOrigin}/health`, 30_000, () => serverLogs);
  });

  test.afterAll(async () => {
    await stopChildProcess(serverProc);
    if (mockDrive) await mockDrive.close();
    if (mockRcloneS3) await mockRcloneS3.close();
    if (tmpDataDir) {
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    }
    if (adminUrl && dbName) {
      const adminPool = new Pool({ connectionString: adminUrl });
      try {
        await adminPool.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [dbName],
        );
        await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}"`);
      } finally {
        await adminPool.end();
      }
    }
  });

  test('configures BYO Google OAuth + rclone crypt + Obsidian mirror, verifies live quota & rclone S3 bridge, and passes Light/Dark WCAG 2.1 AA', async ({
    page,
  }) => {
    await page.goto(`${serverOrigin}/hosting`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('hosting-portal-view')).toBeVisible();

    // Authenticate to /host-admin/* control plane
    await page.getByTestId('hosting-server-origin-input').fill(serverOrigin);
    await page.getByTestId('hosting-token-input').fill(E2E_HOST_ADMIN_TOKEN);
    await page.getByTestId('hosting-connect-btn').click();
    await expect(page.getByTestId('hosting-connected-pill')).toBeVisible();

    // Open Google Drive (Tier-2/3) wizard tab
    await page.getByTestId('hosting-tab-gdrive').click();
    await expect(page.getByTestId('gdrive-wizard-panel')).toBeVisible();
    await expect(page.getByTestId('gdrive-zero-casa-badge')).toContainText('$0 CASA');

    // Expand BYO OAuth 4-step guide and verify instructions
    await page.getByTestId('gdrive-byo-guide-toggle').click();
    await expect(page.getByTestId('gdrive-wizard-panel')).toContainText('drive.file');

    // Configure Path A: BYO Google OAuth + Tier-3 rclone crypt + Obsidian mirror
    await page.getByTestId('gdrive-folder-id-input').fill('e2e-drive-folder-42');
    await page
      .getByTestId('gdrive-oauth-client-id-input')
      .fill('e2e-byo-client.apps.googleusercontent.com');
    await page
      .getByTestId('gdrive-oauth-client-secret-input')
      .fill('E2E-BYO-CLIENT-SECRET-NEVER-LEAK');
    await page
      .getByTestId('gdrive-oauth-refresh-token-input')
      .fill('E2E-BYO-REFRESH-TOKEN-NEVER-LEAK');
    await page.getByTestId('gdrive-rclone-remote-name-input').fill('gdrive-e2e');
    await page.getByTestId('gdrive-backup-path-input').fill('yesson-e2e-backups');
    await page.getByTestId('gdrive-crypt-password-input').fill('E2E-CRYPT-PASSPHRASE-NEVER-LEAK');
    await page.getByTestId('gdrive-obsidian-mirror-path-input').fill('yesson-e2e-obsidian');

    // Point OAuth & Drive endpoints at local mock server
    await page.getByTestId('gdrive-advanced-endpoints-toggle').click();
    await page.getByTestId('gdrive-oauth-token-url-input').fill(mockDrive.tokenUrl);
    await page.getByTestId('gdrive-api-base-url-input').fill(mockDrive.apiBaseUrl);
    await page.getByTestId('gdrive-upload-base-url-input').fill(mockDrive.uploadBaseUrl);

    await page.getByTestId('gdrive-save-btn').click();
    await expect(page.getByTestId('gdrive-secret-badge-client_secret')).toBeVisible();
    await expect(page.getByTestId('gdrive-secret-badge-refresh_token')).toBeVisible();
    await expect(page.getByTestId('gdrive-secret-badge-crypt_password')).toBeVisible();

    // Verify zero plaintext secret leakage in rendered DOM
    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('E2E-BYO-CLIENT-SECRET-NEVER-LEAK');
    expect(bodyText).not.toContain('E2E-BYO-REFRESH-TOKEN-NEVER-LEAK');
    expect(bodyText).not.toContain('E2E-CRYPT-PASSPHRASE-NEVER-LEAK');
    await expect(page.getByTestId('gdrive-snippet-env')).toContainText('BLOB_STORE_DRIVER=gdrive');
    await expect(page.getByTestId('gdrive-snippet-rclone-conf')).toContainText(
      '[gdrive-e2e-crypt]',
    );

    // Run live connectivity & quota probe
    await page.getByTestId('gdrive-test-btn').click();
    await expect(page.getByTestId('gdrive-test-result')).toBeVisible();
    await expect(page.getByTestId('gdrive-test-status')).toHaveText('PASS');
    await expect(page.getByTestId('gdrive-test-email')).toContainText(
      'e2e-drive-owner@example.com',
    );
    await expect(page.getByTestId('gdrive-test-folder')).toContainText('Yesson E2E Blobs');
    await expect(page.getByTestId('gdrive-quota-card')).toBeVisible();
    await expect(page.getByTestId('gdrive-quota-summary')).toContainText('20%');

    // WCAG 2.1 AA in Light mode
    await assertZeroSevereA11yViolations(page, 'Google Drive Wizard (Light)');

    // Switch to Path B: rclone serve s3 gdrive: bridge and run live probe
    await page.getByTestId('gdrive-mode-rclone-s3').click();
    await page.getByTestId('gdrive-rclone-s3-endpoint-input').fill(mockRcloneS3.endpoint);
    await page.getByTestId('gdrive-rclone-s3-bucket-input').fill('yesson-rclone-s3-blobs');
    await page.getByTestId('gdrive-rclone-s3-ak-input').fill('e2e-bridge-ak');
    await page.getByTestId('gdrive-rclone-s3-sk-input').fill('E2E-BRIDGE-SK-NEVER-LEAK');

    await page.getByTestId('gdrive-save-btn').click();
    await expect(page.getByTestId('gdrive-snippet-env')).toContainText('BLOB_STORE_DRIVER=s3');
    await expect(page.getByTestId('gdrive-snippet-rclone-s3')).toContainText(
      'rclone serve s3 gdrive-e2e:yesson-rclone-s3-blobs',
    );

    await page.getByTestId('gdrive-test-btn').click();
    await expect(page.getByTestId('gdrive-test-status')).toHaveText('PASS');
    await expect(page.getByTestId('gdrive-test-detail')).toContainText('rclone serve s3 bridge');

    // Verify synced Tier-3 gdrive remote is visible in DR & Mode Switch tab
    await page.getByTestId('hosting-tab-dr_and_switch').click();
    await expect(page.getByTestId('dr-and-mode-switch-panel')).toContainText('gdrive-e2e');

    // Switch back to Google Drive tab, toggle Dark theme, and check WCAG 2.1 AA in Dark mode
    await page.getByTestId('hosting-tab-gdrive').click();
    await page.getByTestId('hosting-theme-toggle').click();
    await expect(page.getByTestId('hosting-portal-view')).toHaveAttribute('data-theme', 'dark');
    await assertZeroSevereA11yViolations(page, 'Google Drive Wizard (Dark)');
  });
});
