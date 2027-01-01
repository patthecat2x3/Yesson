import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { Pool } from 'pg';

const REPO_ROOT = path.resolve(process.cwd());
const BASE_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';
const E2E_AUTH_SECRET = 'yesson-e2e-ms14-high-entropy-auth-secret-32bytes-minimum';
const WCAG_21_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function generateTotpCode(base32Secret: string, timestampMs: number = Date.now()): string {
  const cleaned = base32Secret.replace(/[\s=-]+/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error(`Invalid base32 char "${ch}"`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const step = Math.floor(timestampMs / 1000 / 30);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step), 0);
  const digest = crypto.createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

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

async function waitForHttpOk(url: string, timeoutMs = 25_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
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
): {
  adminUrl: string;
  ephemeralUrl: string;
} {
  const parsed = new URL(baseUrl);
  const admin = new URL(baseUrl);
  admin.pathname = '/postgres';
  parsed.pathname = `/${dbName}`;
  return {
    adminUrl: admin.toString(),
    ephemeralUrl: parsed.toString(),
  };
}

async function openSecuritySettings(page: Page): Promise<void> {
  await page.getByTestId('sidebar-more-btn').click();
  await page.getByTestId('open-settings-btn').click();
  await expect(page.getByTestId('settings-modal')).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('settings-tab-security').click();
  await expect(page.getByTestId('security-settings-panel')).toBeVisible({ timeout: 10_000 });
}

test.describe('TC-M14: Consolidated Security Settings UI, 5-Tier Presets, Overrides, Host Locks & Exposure Warnings', () => {
  test('verifies single consolidated tab, 5-tier preset switching, custom override tracking, 1-click reset, search, host-locked read-only network controls, and remote Local-only disablement', async ({
    browser,
  }) => {
    test.setTimeout(120_000);

    const dbName = `yesson_e2e_ms14_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const { adminUrl, ephemeralUrl } = buildEphemeralDbUrl(BASE_DATABASE_URL, dbName);
    const adminPool = new Pool({ connectionString: adminUrl });
    const loopbackPort = await getFreePort();
    const remotePort = await getFreePort();
    const loopbackOrigin = `http://localhost:${loopbackPort}`;
    const remoteOrigin = `http://localhost:${remotePort}`;

    let loopbackServer: ChildProcess | null = null;
    let remoteServer: ChildProcess | null = null;
    const context = await browser.newContext();
    const remoteContext = await browser.newContext();

    const ownerEmail = 'sec-owner@acme.example.com';
    const ownerPassword = 'OwnerStrongPassword123!';
    const ownerName = 'Security Owner';
    const workspaceName = 'Acme Hardened HQ';

    try {
      // 1. Provision isolated empty Postgres 17 database and run migrations
      await adminPool.query(`CREATE DATABASE "${dbName}"`);
      await runPnpmCommand(['--filter', '@yesson/server', 'db:migrate'], {
        DATABASE_URL: ephemeralUrl,
      });

      // 2. Boot loopback live server (HOST=127.0.0.1, REQUIRE_AUTH=true)
      loopbackServer = spawn(
        process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
        ['--filter', '@yesson/server', 'exec', 'tsx', 'src/index.ts'],
        {
          cwd: REPO_ROOT,
          shell: process.platform === 'win32',
          env: {
            ...process.env,
            NODE_ENV: 'development',
            HOST: '127.0.0.1',
            PORT: String(loopbackPort),
            DATABASE_URL: ephemeralUrl,
            REQUIRE_AUTH: 'true',
            AUTH_SECRET: E2E_AUTH_SECRET,
            AUTH_BASE_URL: loopbackOrigin,
            AUTH_TRUSTED_ORIGINS: 'http://localhost:5173',
            WEBAUTHN_RP_ID: 'localhost',
            WEBAUTHN_RP_NAME: 'Yesson',
            ENABLE_HOCUSPOCUS: 'false',
            ENABLE_PG_BOSS: 'false',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      await waitForHttpOk(`${loopbackOrigin}/health`, 25_000);

      const page = await context.newPage();
      const pageErrors: string[] = [];
      const unexpectedConsoleErrors: string[] = [];
      page.on('pageerror', (err) => {
        pageErrors.push(err.message);
      });
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const text = msg.text();
          if (!text.includes('401 (Unauthorized)') && !text.includes('WebSocket connection to')) {
            unexpectedConsoleErrors.push(text);
          }
        }
      });

      // Bootstrap owner account & workspace
      const loopbackAppUrl = `/?api=${encodeURIComponent(loopbackOrigin)}`;
      await page.goto(loopbackAppUrl);
      await expect(page.getByTestId('first-run-bootstrap-view')).toBeVisible({ timeout: 15_000 });
      await page.getByTestId('bootstrap-name-input').fill(ownerName);
      await page.getByTestId('bootstrap-email-input').fill(ownerEmail);
      await page.getByTestId('bootstrap-password-input').fill(ownerPassword);
      await page.getByTestId('bootstrap-confirm-password-input').fill(ownerPassword);
      await page.getByTestId('bootstrap-workspace-name-input').fill(workspaceName);
      await page.getByTestId('bootstrap-submit-btn').click();

      await expect(page.getByTestId('workspace-topbar')).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });

      // Enroll & verify TOTP MFA for the owner session so switching to High preset
      // (`require_mfa_for_all_users: true`, enforced server-side per BUG-029) keeps the session verified.
      const totpSecret = await page.evaluate(async (origin) => {
        const csrfRes = await fetch(`${origin}/api/auth/csrf`, { credentials: 'include' });
        const csrfJson = (await csrfRes.json()) as { csrf_token: string };
        const enrollRes = await fetch(`${origin}/api/auth/mfa/totp/enroll`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfJson.csrf_token,
          },
          body: JSON.stringify({}),
        });
        if (!enrollRes.ok) throw new Error(`TOTP enroll failed: ${enrollRes.status}`);
        const enrolled = (await enrollRes.json()) as { secret: string };
        return enrolled.secret;
      }, loopbackOrigin);
      // Use previous 30s step (-30s, accepted by ±1 skew) so current-step code is fresh for remote sign-in
      const totpCode = generateTotpCode(totpSecret, Date.now() - 30_000);
      await page.evaluate(
        async ({ origin, code }) => {
          const csrfRes = await fetch(`${origin}/api/auth/csrf`, { credentials: 'include' });
          const csrfJson = (await csrfRes.json()) as { csrf_token: string };
          const verifyRes = await fetch(`${origin}/api/auth/mfa/totp/verify`, {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              'X-CSRF-Token': csrfJson.csrf_token,
            },
            body: JSON.stringify({ code }),
          });
          if (!verifyRes.ok) throw new Error(`TOTP verify failed: ${verifyRes.status}`);
        },
        { origin: loopbackOrigin, code: totpCode },
      );

      // -----------------------------------------------------------------------
      // Step 1: Consolidated Single Security Tab, R1 Guard, 5-Tier Presets & 31 Controls
      // -----------------------------------------------------------------------
      await openSecuritySettings(page);

      // Zero duplicate security tabs in SettingsModal
      await expect(page.locator('[data-testid="settings-tab-security"]')).toHaveCount(1);
      await expect(
        page.locator('[data-testid^="settings-tab-"][data-testid*="security"]'),
      ).toHaveCount(1);

      const panel = page.getByTestId('security-settings-panel');
      // R1: Zero billing, paywall, or embedded AI text
      await expect(panel).not.toContainText(
        /Upgrade|Billing|Enterprise Plan|Seat limit|Notion AI/i,
      );

      // Protection Level dropdown + `?` measures popup render cleanly; Medium active by default
      await expect(page.getByTestId('security-preset-selector')).toBeVisible();
      await expect(page.getByTestId('security-preset-select')).toBeVisible();
      await expect(page.getByTestId('security-preset-select')).toContainText(
        'Medium (Recommended)',
      );
      await expect(page.getByTestId('security-custom-overrides-badge')).toHaveCount(0);

      // `?` popup shows included measures for active preset + comparison view
      await page.getByTestId('security-preset-help-btn').click();
      await expect(page.getByTestId('security-preset-help-popover')).toBeVisible();
      await expect(page.getByTestId('security-preset-help-popover')).toContainText(
        'Medium (Recommended)',
      );
      await page.getByTestId('security-preset-compare-btn').click();
      await expect(page.getByTestId('security-preset-compare-list')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('security-preset-help-popover')).toHaveCount(0);

      // Expand Advanced security controls (31) -> all 5 categories & 31 controls render with valid source badges
      await page.getByTestId('security-advanced-controls-trigger').click();
      for (const catId of [
        'auth_mfa_sso_scim',
        'network_tls_cors_ip_egress',
        'access_sharing_sandboxing',
        'crypto_signed_urls_logs',
        'rate_limits_audit',
      ]) {
        await expect(page.getByTestId(`security-category-section-${catId}`)).toBeVisible();
      }
      await expect(page.locator('[data-testid^="security-control-row-"]')).toHaveCount(31);
      const sourceBadges = page.locator('[data-testid^="security-control-source-"]');
      await expect(sourceBadges).toHaveCount(31);
      const badgeTexts = await sourceBadges.allTextContents();
      for (const txt of badgeTexts) {
        expect(['Host Config', 'Preset', 'Workspace', 'Teamspace']).toContain(txt.trim());
      }

      // -----------------------------------------------------------------------
      // Step 2: Live Search & Host-Locked Read-Only Network Controls
      // -----------------------------------------------------------------------
      await page.getByTestId('security-controls-search').fill('CORS');
      await expect(page.getByTestId('security-control-row-strict_cors_allowlist')).toBeVisible();
      await expect(page.getByTestId('security-control-locked-strict_cors_allowlist')).toBeVisible();
      await expect(page.getByTestId('security-control-input-strict_cors_allowlist')).toBeDisabled();
      await expect(page.getByTestId('security-control-row-disable_export')).toHaveCount(0);

      // Clear search restores all 31 controls
      await page.getByTestId('security-controls-search-clear').click();
      await expect(page.locator('[data-testid^="security-control-row-"]')).toHaveCount(31);

      // -----------------------------------------------------------------------
      // Step 3: Preset Switching via Dropdown (Low -> Exposure Warnings, High -> Persist Reload)
      // -----------------------------------------------------------------------
      await page.getByTestId('security-preset-select').click();
      await page.getByTestId('security-preset-select-option-low').click();
      await expect(page.getByTestId('security-preset-select')).toContainText('Low', {
        timeout: 10_000,
      });
      await expect(page.getByTestId('security-exposure-banner')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId('security-warning-mfa_disabled_for_admins')).toBeVisible();

      // Switch to High preset -> verify live warnings & persistence across full page reload
      await page.getByTestId('security-preset-select').click();
      await page.getByTestId('security-preset-select-option-high').click();
      await expect(page.getByTestId('security-preset-select')).toContainText('High', {
        timeout: 10_000,
      });
      await expect(page.getByTestId('security-exposure-banner')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId('security-warning-missing_usercontent_origin')).toBeVisible();

      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('workspace-topbar')).toBeVisible({ timeout: 15_000 });
      await openSecuritySettings(page);
      await expect(page.getByTestId('security-preset-select')).toContainText('High', {
        timeout: 10_000,
      });

      // -----------------------------------------------------------------------
      // Step 4: Custom Override Tracking & 1-Click Reset-to-Preset
      // -----------------------------------------------------------------------
      // On High, disable_export defaults to false; tightening to true produces 1 Workspace override
      await page.getByTestId('security-toggle-disable-export').click();
      await expect(page.getByTestId('security-toggle-disable-export')).toHaveAttribute(
        'aria-checked',
        'true',
        { timeout: 10_000 },
      );
      await expect(page.getByTestId('security-custom-overrides-badge')).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.getByTestId('security-custom-overrides-badge')).toHaveText(
        'Custom (1 override from High)',
      );
      await page.getByTestId('security-advanced-controls-trigger').click();
      await expect(page.getByTestId('security-control-source-disable_export')).toHaveText(
        'Workspace',
      );
      await expect(page.getByTestId('security-reset-preset-btn')).toBeEnabled();

      // WCAG 2.1 AA audit on upgraded Security Settings Panel in Light Mode (zero severe violations)
      const axeResults = await new AxeBuilder({ page })
        .include('[data-testid="security-settings-panel"]')
        .withTags(WCAG_21_AA_TAGS)
        .analyze();
      const severeViolations = axeResults.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious',
      );
      expect(severeViolations, 'WCAG 2.1 AA violations on SecuritySettingsPanel (Light)').toEqual(
        [],
      );

      // WCAG 2.1 AA audit in Dark Mode (verifying badges, override pills, and exposure warnings contrast)
      await page.getByTestId('settings-tab-preferences').click();
      await page.getByTestId('theme-option-dark').click();
      await page.getByTestId('settings-tab-security').click();
      await expect(page.getByTestId('security-settings-panel')).toBeVisible({ timeout: 10_000 });
      const darkAxeResults = await new AxeBuilder({ page })
        .include('[data-testid="security-settings-panel"]')
        .withTags(WCAG_21_AA_TAGS)
        .analyze();
      const darkSevereViolations = darkAxeResults.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious',
      );
      expect(
        darkSevereViolations,
        'WCAG 2.1 AA violations on SecuritySettingsPanel (Dark)',
      ).toEqual([]);

      // Verify quick navigation pointers to Account -> Profile and Admin -> Teamspaces
      await page.getByTestId('security-goto-profile-btn').click();
      await expect(page.getByTestId('settings-tab-profile')).toHaveAttribute(
        'aria-current',
        'page',
      );
      await page.getByTestId('settings-tab-security').click();
      await page.getByTestId('security-goto-teamspaces-btn').click();
      await expect(page.getByTestId('settings-tab-teamspaces')).toHaveAttribute(
        'aria-current',
        'page',
      );
      await page.getByTestId('settings-tab-security').click();
      await expect(page.getByTestId('security-settings-panel')).toBeVisible({ timeout: 10_000 });

      // 1-click Reset-to-Preset clears override badge, reverts toggle, and persists across reload
      await page.getByTestId('security-reset-preset-btn').click();
      await expect(page.getByTestId('security-custom-overrides-badge')).toHaveCount(0, {
        timeout: 10_000,
      });
      await expect(page.getByTestId('security-toggle-disable-export')).toHaveAttribute(
        'aria-checked',
        'false',
        { timeout: 10_000 },
      );
      await expect(page.getByTestId('security-reset-preset-btn')).toBeDisabled();

      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('workspace-topbar')).toBeVisible({ timeout: 15_000 });
      await openSecuritySettings(page);
      await expect(page.getByTestId('security-custom-overrides-badge')).toHaveCount(0);
      await expect(page.getByTestId('security-toggle-disable-export')).toHaveAttribute(
        'aria-checked',
        'false',
      );

      // -----------------------------------------------------------------------
      // Step 5: Remote / Non-Loopback Server Disables Local-only Preset with Explanation
      // -----------------------------------------------------------------------
      remoteServer = spawn(
        process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
        ['--filter', '@yesson/server', 'exec', 'tsx', 'src/index.ts'],
        {
          cwd: REPO_ROOT,
          shell: process.platform === 'win32',
          env: {
            ...process.env,
            NODE_ENV: 'development',
            HOST: '0.0.0.0',
            PORT: String(remotePort),
            DATABASE_URL: ephemeralUrl,
            REQUIRE_AUTH: 'true',
            AUTH_SECRET: E2E_AUTH_SECRET,
            AUTH_BASE_URL: remoteOrigin,
            AUTH_TRUSTED_ORIGINS: 'http://localhost:5173',
            WEBAUTHN_RP_ID: 'localhost',
            WEBAUTHN_RP_NAME: 'Yesson',
            ENABLE_HOCUSPOCUS: 'false',
            ENABLE_PG_BOSS: 'false',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      await waitForHttpOk(`${remoteOrigin}/health`, 25_000);

      const remotePage = await remoteContext.newPage();
      await remotePage.goto(`/?api=${encodeURIComponent(remoteOrigin)}`);
      await expect(remotePage.getByTestId('auth-gate-view')).toBeVisible({ timeout: 15_000 });
      await remotePage.getByTestId('auth-email-input').fill(ownerEmail);
      await remotePage.getByTestId('auth-password-input').fill(ownerPassword);
      await remotePage.getByTestId('auth-submit-btn').click();
      // Owner has TOTP MFA enrolled -> complete MFA challenge using current 30s TOTP step
      await expect(remotePage.getByTestId('auth-mfa-challenge')).toBeVisible({ timeout: 10_000 });
      const remoteTotpCode = generateTotpCode(totpSecret, Date.now());
      await remotePage.getByTestId('mfa-totp-code-input').fill(remoteTotpCode);
      await remotePage.getByTestId('mfa-totp-submit-btn').click();
      await expect(remotePage.getByTestId('workspace-topbar')).toBeVisible({ timeout: 15_000 });

      await openSecuritySettings(remotePage);
      await remotePage.getByTestId('security-preset-select').click();
      await expect(remotePage.getByTestId('security-preset-select-option-local_only')).toBeDisabled(
        { timeout: 10_000 },
      );
      await remotePage.keyboard.press('Escape');
      await expect(remotePage.getByTestId('security-preset-local-only-reason')).toBeVisible();
      await expect(remotePage.getByTestId('security-preset-local-only-reason')).toContainText(
        /remote|loopback/i,
      );
      await expect(
        remotePage.getByTestId('security-warning-local_only_remote_toggle_blocked'),
      ).toBeVisible();

      expect(pageErrors).toEqual([]);
      expect(unexpectedConsoleErrors).toEqual([]);
    } finally {
      await context.close();
      await remoteContext.close();
      await stopChildProcess(loopbackServer);
      await stopChildProcess(remoteServer);
      await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
      await adminPool.end();
    }
  });
});
