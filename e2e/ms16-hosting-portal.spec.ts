import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Pool } from 'pg';

const REPO_ROOT = path.resolve(process.cwd());
const BASE_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';
const E2E_AUTH_SECRET = 'yesson-e2e-ms16-high-entropy-auth-secret-32bytes-minimum';
const E2E_HOST_ADMIN_TOKEN = 'yesson-e2e-ms16-host-admin-token-high-entropy-32bytes-min';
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
      // Server still starting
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

async function assertZeroCriticalOrSeriousA11yViolations(page: Page, surfaceLabel: string) {
  await page.evaluate(async () => {
    const running = document
      .getAnimations()
      .filter(
        (anim) => anim.playState === 'running' && anim.effect?.getTiming().iterations !== Infinity,
      );
    await Promise.all(running.map((anim) => anim.finished.catch(() => {})));
  });

  const results = await new AxeBuilder({ page }).withTags(WCAG_21_AA_TAGS).analyze();
  const severe = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(
    severe,
    `WCAG 2.1 AA severe violations on ${surfaceLabel}: ${JSON.stringify(
      severe.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.slice(0, 3).map((n) => n.target),
      })),
      null,
      2,
    )}`,
  ).toEqual([]);
}

test.describe('TC-M16: Standalone Hosting Portal UI, Bootstrap Mode, Workspace-Admin Isolation & Backup/Upgrade/Rollback', () => {
  test('verifies bootstrap-mode access with DB stopped, Workspace-Admin 403 isolation, Offline/Local-LAN/NAS wizards, and backup -> pre-upgrade -> /health -> 1-click rollback', async ({
    browser,
  }) => {
    test.setTimeout(150_000);

    const dbName = `yesson_e2e_ms16_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const { adminUrl, ephemeralUrl } = buildEphemeralDbUrl(BASE_DATABASE_URL, dbName);
    const adminPool = new Pool({ connectionString: adminUrl });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yesson-e2e-ms16-'));
    const bootstrapDataDir = path.join(tmpDir, 'bootstrap-data');
    const bootstrapBackupRoot = path.join(tmpDir, 'bootstrap-backups');
    const liveDataDir = path.join(tmpDir, 'live-data');
    const liveBackupRoot = path.join(tmpDir, 'live-backups');
    fs.mkdirSync(bootstrapDataDir, { recursive: true });
    fs.mkdirSync(liveDataDir, { recursive: true });

    const bootstrapPort = await getFreePort();
    const livePort = await getFreePort();
    const bootstrapOrigin = `http://localhost:${bootstrapPort}`;
    const liveOrigin = `http://localhost:${livePort}`;

    let bootstrapServer: ChildProcess | null = null;
    let liveServer: ChildProcess | null = null;
    const context = await browser.newContext();

    try {
      // ---------------------------------------------------------------------
      // 1. Boot Bootstrap-Mode Server (NO DATABASE_URL — simulates Postgres stopped)
      // ---------------------------------------------------------------------
      const bootstrapEnv = { ...process.env };
      delete bootstrapEnv['DATABASE_URL'];
      delete bootstrapEnv['VALKEY_URL'];

      let bootstrapLogs = '';
      bootstrapServer = spawn(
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
            ...bootstrapEnv,
            NODE_ENV: 'development',
            HOST: '127.0.0.1',
            PORT: String(bootstrapPort),
            REQUIRE_AUTH: 'true',
            AUTH_SECRET: E2E_AUTH_SECRET,
            AUTH_BASE_URL: bootstrapOrigin,
            AUTH_TRUSTED_ORIGINS: 'http://localhost:5173',
            HOST_ADMIN_TOKEN: E2E_HOST_ADMIN_TOKEN,
            HOST_ADMIN_LOOPBACK_ONLY: 'true',
            YESSON_DATA_DIR: bootstrapDataDir,
            BACKUP_ROOT: bootstrapBackupRoot,
            ENABLE_HOCUSPOCUS: 'false',
            ENABLE_PG_BOSS: 'false',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      bootstrapServer.stdout?.on('data', (c) => {
        bootstrapLogs += String(c);
      });
      bootstrapServer.stderr?.on('data', (c) => {
        bootstrapLogs += String(c);
      });
      await waitForHttpReachable(
        `http://127.0.0.1:${bootstrapPort}/health`,
        25_000,
        () => bootstrapLogs,
      );

      const page = await context.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      // Open /hosting directly in bootstrap mode (DB stopped, zero workspace session)
      await page.goto(`/hosting?api=${encodeURIComponent(bootstrapOrigin)}`);
      await expect(page.getByTestId('hosting-portal-view')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('hosting-bootstrap-banner')).toBeVisible();

      // Authenticate via HOST_ADMIN_TOKEN in bootstrap mode
      await page.getByTestId('hosting-token-input').fill(E2E_HOST_ADMIN_TOKEN);
      await page.getByTestId('hosting-connect-btn').click();
      await expect(page.getByTestId('hosting-connected-pill')).toContainText('bootstrap', {
        timeout: 10_000,
      });
      await expect(page.getByTestId('host-pg-status')).toHaveText('unconfigured');

      // Create a bootstrap metadata backup while Postgres is stopped
      await page.getByTestId('host-backup-label-input').fill('bootstrap-recovery-snap');
      await page.getByTestId('host-create-backup-btn').click();
      await expect(page.getByTestId('host-backups-table')).toContainText('bootstrap_metadata', {
        timeout: 10_000,
      });
      await expect(page.getByTestId('host-backups-table')).toContainText('SHA-256 OK');

      // ---------------------------------------------------------------------
      // 2. Provision Ephemeral Postgres 17 & Boot Live Hardened Server
      // ---------------------------------------------------------------------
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
            HOST_ADMIN_LOOPBACK_ONLY: 'false',
            YESSON_DATA_DIR: liveDataDir,
            BACKUP_ROOT: liveBackupRoot,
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

      // Bootstrap Workspace Owner account & workspace (sets workspace session cookie)
      await page.goto(`/?api=${encodeURIComponent(liveOrigin)}`);
      await expect(page.getByTestId('first-run-bootstrap-view')).toBeVisible({ timeout: 15_000 });
      await page.getByTestId('bootstrap-name-input').fill('Workspace Owner');
      await page.getByTestId('bootstrap-email-input').fill('owner@ms16-portal.example.com');
      await page.getByTestId('bootstrap-password-input').fill('OwnerStrongPassword123!');
      await page.getByTestId('bootstrap-confirm-password-input').fill('OwnerStrongPassword123!');
      await page.getByTestId('bootstrap-workspace-name-input').fill('MS16 Hosting Studio');
      await page.getByTestId('bootstrap-submit-btn').click();
      await expect(page.getByTestId('workspace-topbar')).toBeVisible({ timeout: 15_000 });

      // Strict Separation Check: Workspace Settings has ZERO Hosting tab
      await page.getByTestId('sidebar-more-btn').click();
      await page.getByTestId('open-settings-btn').click();
      await expect(page.getByTestId('settings-modal')).toBeVisible();
      await expect(
        page.locator('[data-testid^="settings-tab-"][data-testid*="hosting"]'),
      ).toHaveCount(0);
      await page.getByTestId('close-settings-modal').click();
      await expect(page.getByTestId('settings-modal')).toHaveCount(0);

      // Open standalone Hosting Portal from sidebar More menu
      await page.getByTestId('sidebar-more-btn').click();
      await page.getByTestId('open-hosting-portal-btn').click();
      await expect(page.getByTestId('hosting-portal-view')).toBeVisible();
      expect(page.url()).toContain('/hosting');

      // R1 Check: Zero embedded AI or billing/paywall copy
      await expect(page.getByTestId('hosting-portal-view')).not.toContainText(
        /Notion AI|Upgrade Plan|Billing|Seat limit|Subscription/i,
      );

      // ---------------------------------------------------------------------
      // 3. Workspace-Admin Isolation Verification (HTTP 403 on workspace cookie)
      // ---------------------------------------------------------------------
      await page.getByTestId('verify-workspace-isolation-btn').click();
      await expect(page.getByTestId('workspace-isolation-probe-result')).toContainText('HTTP 403', {
        timeout: 10_000,
      });

      const directCookieProbe = await page.evaluate(async (origin) => {
        const res = await fetch(`${origin}/host-admin/status`, {
          method: 'GET',
          credentials: 'include',
        });
        const body = (await res.json().catch(() => ({}))) as {
          details?: { reason?: string };
        };
        return { status: res.status, reason: body.details?.reason ?? null };
      }, liveOrigin);
      expect(directCookieProbe.status).toBe(403);
      expect(directCookieProbe.reason).toBe('host_admin_workspace_cookie_forbidden');

      // Authenticate into live server Host Control Plane via HOST_ADMIN_TOKEN (`credentials: 'omit'`)
      await page.getByTestId('hosting-token-input').fill(E2E_HOST_ADMIN_TOKEN);
      await page.getByTestId('hosting-connect-btn').click();
      await expect(page.getByTestId('hosting-connected-pill')).toContainText('host_token', {
        timeout: 10_000,
      });
      await expect(page.getByTestId('host-pg-status')).toHaveText('up');
      await expect(page.getByTestId('host-card-services')).toBeVisible();
      await expect(page.getByTestId('host-card-disk')).toBeVisible();
      await expect(page.getByTestId('host-card-tls')).toBeVisible();
      await expect(page.getByTestId('host-card-security')).toBeVisible();
      await expect(page.getByTestId('host-network-checks-list')).toBeVisible();

      // ---------------------------------------------------------------------
      // 4. Mode 1 — Entirely Offline (Local-Only) + Backup & Obsidian Mirror
      // ---------------------------------------------------------------------
      await page.getByTestId('hosting-tab-offline').click();
      await expect(page.getByTestId('hosting-mode-offline-panel')).toBeVisible();
      await page.getByTestId('offline-activate-local-only-btn').click();
      await expect(page.getByTestId('offline-profile-feedback')).toContainText('127.0.0.1');

      await page.getByTestId('offline-mirror-path-input').fill('~/Obsidian/Yesson-Mirror');
      await expect(page.getByTestId('offline-mirror-cli-preview')).toContainText(
        'yesson export mirror --workspace',
      );
      await expect(page.getByTestId('offline-mirror-cli-preview')).toContainText(
        '~/Obsidian/Yesson-Mirror',
      );
      await page.getByTestId('offline-run-mirror-now-btn').click();
      await expect(page.getByTestId('offline-profile-feedback')).toContainText('Obsidian mirror');

      await page.getByTestId('offline-run-backup-now-btn').click();
      await expect(page.getByTestId('offline-profile-feedback')).toContainText(
        'Verified local backup snapshot created',
        { timeout: 10_000 },
      );

      // ---------------------------------------------------------------------
      // 5. Mode 2 — "Host Right Here" (Local / LAN Host, QR, Firewall, HTTPS)
      // ---------------------------------------------------------------------
      await page.getByTestId('hosting-tab-local_lan').click();
      await expect(page.getByTestId('hosting-mode-lan-panel')).toBeVisible();
      await page.getByTestId('lan-host-start-btn').click();
      await expect(page.getByTestId('lan-host-running-badge')).toContainText('Running');
      await expect(page.getByTestId('lan-host-stop-btn')).toBeVisible();

      // Verify inline scannable SVG QR code
      await expect(page.locator('[data-testid="lan-qr-svg"] svg[role="img"]')).toBeVisible();

      // Verify firewall checklist interactive progress
      await page.getByTestId('firewall-checkbox-fw-windows').check();
      await page.getByTestId('firewall-checkbox-fw-macos').check();
      await page.getByTestId('firewall-checkbox-fw-linux').check();
      await expect(page.getByTestId('lan-firewall-progress')).toHaveText('3 / 3 verified');

      // Verify all 3 HTTPS-on-LAN guides
      await expect(page.getByTestId('lan-tls-guide-caddy_local_ca')).toBeVisible();
      await page.getByTestId('lan-tls-tab-custom_tls_cert').click();
      await expect(page.getByTestId('lan-tls-guide-custom_tls_cert')).toBeVisible();
      await page.getByTestId('lan-tls-tab-tailscale_wireguard').click();
      await expect(page.getByTestId('lan-tls-guide-tailscale_wireguard')).toBeVisible();

      // ---------------------------------------------------------------------
      // 6. Mode 3 — Own NAS / Internal Server Bundle Generator & Connection Tester
      // ---------------------------------------------------------------------
      await page.getByTestId('hosting-tab-nas_server').click();
      await expect(page.getByTestId('hosting-mode-nas-panel')).toBeVisible();

      await page.getByTestId('nas-domain-input').fill('notes.my-nas.local');
      await expect(page.getByTestId('nas-usercontent-domain-input')).toHaveValue(
        'usercontent.notes.my-nas.local',
      );

      // SeaweedFS profile
      await page.getByTestId('nas-storage-profile-select').click();
      await page.getByRole('option', { name: /SeaweedFS/i }).click();
      await page.getByTestId('nas-file-tab-env').click();
      const envBeforeRotate = await page.getByTestId('nas-generated-file-preview').textContent();
      expect(envBeforeRotate).toContain('BLOB_STORE_S3_ENDPOINT=http://seaweedfs:8333');
      await page.getByTestId('nas-regenerate-secrets-btn').click();
      const envAfterRotate = await page.getByTestId('nas-generated-file-preview').textContent();
      expect(envAfterRotate).not.toEqual(envBeforeRotate);

      // Garage profile + MCP + Valkey
      await page.getByTestId('nas-storage-profile-select').click();
      await page.getByRole('option', { name: /Garage/i }).click();
      await page.getByTestId('nas-valkey-switch').click();
      await page.getByTestId('nas-mcp-switch').click();
      await expect(page.getByTestId('nas-file-tab-garage')).toBeVisible();
      await page.getByTestId('nas-file-tab-garage').click();
      await expect(page.getByTestId('nas-generated-file-preview')).toContainText(
        's3_region = "garage"',
      );
      await expect(page.getByTestId('nas-launch-command')).toContainText(
        '--profile mcp --profile valkey --profile garage',
      );

      // Live Connection Tester against live server
      await page.getByTestId('nas-test-url-input').fill(liveOrigin);
      await page.getByTestId('nas-test-connection-btn').click();
      await expect(page.getByTestId('nas-connection-test-result')).toContainText('Connected to', {
        timeout: 10_000,
      });
      await expect(page.getByTestId('nas-connection-test-result')).toContainText('PostgreSQL: up');

      // ---------------------------------------------------------------------
      // 7. Health, Backup, Upgrade & 1-Click Rollback Console
      // ---------------------------------------------------------------------
      await page.getByTestId('hosting-tab-console').click();
      await expect(page.getByTestId('hosting-health-upgrade-console')).toBeVisible();

      // Create manual verified backup
      await page.getByTestId('host-backup-label-input').fill('ms16-e2e-manual');
      await page.getByTestId('host-create-backup-btn').click();
      await expect(page.getByTestId('host-backups-table')).toContainText('ms16-e2e-manual', {
        timeout: 10_000,
      });

      // Mandatory pre-upgrade snapshot -> apply -> /health verify -> 1-click rollback
      await page.getByTestId('upgrade-check-updates-btn').click();
      await page.getByTestId('upgrade-target-version-input').fill('0.2.0');
      await page.getByTestId('upgrade-prepare-snapshot-btn').click();
      await expect(page.getByTestId('host-upgrade-phase-badge')).toContainText(
        'Status: Backup created',
        { timeout: 10_000 },
      );

      await expect(page.getByTestId('upgrade-mark-applied-btn')).toBeEnabled();
      await page.getByTestId('upgrade-mark-applied-btn').click();

      await page.getByTestId('upgrade-verify-health-btn').click();
      await expect(page.getByTestId('upgrade-health-result')).toContainText('PASS: HTTP 200', {
        timeout: 10_000,
      });

      await page.getByTestId('upgrade-rollback-btn').click();
      await expect(page.getByTestId('upgrade-rollback-result')).toContainText(
        'Rolled back to SHA-256 verified snapshot',
        { timeout: 10_000 },
      );
      await expect(page.getByTestId('host-upgrade-phase-badge')).toContainText(
        'Status: Rolled back',
      );

      // ---------------------------------------------------------------------
      // 8. WCAG 2.1 AA Accessibility Audit (Light & Dark Themes)
      // ---------------------------------------------------------------------
      await assertZeroCriticalOrSeriousA11yViolations(page, 'HostingPortalView (Light)');
      await page.getByTestId('hosting-theme-toggle').click();
      await expect(page.getByTestId('hosting-portal-view')).toHaveAttribute('data-theme', 'dark');
      await assertZeroCriticalOrSeriousA11yViolations(page, 'HostingPortalView (Dark)');

      expect(pageErrors).toEqual([]);
    } finally {
      await context.close().catch(() => {});
      await stopChildProcess(bootstrapServer);
      await stopChildProcess(liveServer);
      await adminPool
        .query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [dbName],
        )
        .catch(() => {});
      await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}"`).catch(() => {});
      await adminPool.end().catch(() => {});
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
