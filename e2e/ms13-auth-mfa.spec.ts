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
const E2E_AUTH_SECRET = 'yesson-e2e-ms13-high-entropy-auth-secret-32bytes-minimum';
const WCAG_21_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeBase32(encoded: string): Buffer {
  const cleaned = encoded.replace(/[\s=-]+/g, '').toUpperCase();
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
  return Buffer.from(bytes);
}

function generateTotpCode(base32Secret: string, timestampMs: number = Date.now()): string {
  const step = Math.floor(timestampMs / 1000 / 30);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step), 0);
  const digest = crypto.createHmac('sha1', decodeBase32(base32Secret)).update(counter).digest();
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

async function assertZeroSevereA11y(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_21_AA_TAGS).analyze();
  const severe = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(severe, `WCAG 2.1 AA violations on ${label}`).toEqual([]);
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

test.describe('TC-M13: Live Web Auth, First-Admin Bootstrap, TOTP/Passkey/Recovery MFA, SSO Discovery & Session Revocation', () => {
  test('First-Admin Bootstrap -> Permanent Lock -> TOTP QR + Recovery Codes + Passkey -> Sign-Out -> Sign-In + TOTP MFA -> Recovery Code -> Cross-Device Session Revocation -> SSO Discovery & Owner Break-Glass', async ({
    browser,
  }) => {
    test.setTimeout(120_000);

    const dbName = `yesson_e2e_ms13_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const { adminUrl, ephemeralUrl } = buildEphemeralDbUrl(BASE_DATABASE_URL, dbName);
    const adminPool = new Pool({ connectionString: adminUrl });
    const apiPort = await getFreePort();
    // Use `localhost` (matching http://localhost:5173) so SameSite=Lax cookies & WebAuthn RP ID `localhost` work natively
    const apiOrigin = `http://localhost:${apiPort}`;

    let serverProc: ChildProcess | null = null;
    let serverStderr = '';
    const contextA = await browser.newContext({ acceptDownloads: true });
    const contextB = await browser.newContext();
    const contextC = await browser.newContext();

    const ownerEmail = 'owner@acme.example.com';
    const ownerPassword = 'OwnerStrongPassword123!';
    const ownerName = 'Alex Owner';
    const workspaceName = 'Acme Security HQ';

    try {
      // 1. Provision isolated empty Postgres 17 database and run all migrations
      await adminPool.query(`CREATE DATABASE "${dbName}"`);
      await runPnpmCommand(['--filter', '@yesson/server', 'db:migrate'], {
        DATABASE_URL: ephemeralUrl,
      });

      // 2. Boot live apps/server with REQUIRE_AUTH=true (fail-closed)
      serverProc = spawn(
        process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
        ['--filter', '@yesson/server', 'exec', 'tsx', 'src/index.ts'],
        {
          cwd: REPO_ROOT,
          shell: process.platform === 'win32',
          env: {
            ...process.env,
            NODE_ENV: 'development',
            HOST: '127.0.0.1',
            PORT: String(apiPort),
            DATABASE_URL: ephemeralUrl,
            REQUIRE_AUTH: 'true',
            AUTH_SECRET: E2E_AUTH_SECRET,
            AUTH_BASE_URL: apiOrigin,
            AUTH_TRUSTED_ORIGINS: 'http://localhost:5173',
            WEBAUTHN_RP_ID: 'localhost',
            WEBAUTHN_RP_NAME: 'Yesson',
            ENABLE_HOCUSPOCUS: 'false',
            ENABLE_PG_BOSS: 'false',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      serverProc.stderr?.on('data', (chunk) => {
        serverStderr += String(chunk);
      });

      await waitForHttpOk(`${apiOrigin}/health`, 25_000);

      const appUrl = `/?api=${encodeURIComponent(apiOrigin)}`;
      const pageA = await contextA.newPage();

      // -----------------------------------------------------------------------
      // Step 1: First-Admin Bootstrap on empty DB + permanent 409 lock
      // -----------------------------------------------------------------------
      await pageA.goto(appUrl);
      await expect(pageA.getByTestId('first-run-bootstrap-view')).toBeVisible({ timeout: 15_000 });
      await assertZeroSevereA11y(pageA, 'FirstRunBootstrapView');

      await pageA.getByTestId('bootstrap-name-input').fill(ownerName);
      await pageA.getByTestId('bootstrap-email-input').fill(ownerEmail);
      await pageA.getByTestId('bootstrap-password-input').fill(ownerPassword);
      await pageA.getByTestId('bootstrap-confirm-password-input').fill(ownerPassword);
      await pageA.getByTestId('bootstrap-workspace-name-input').fill(workspaceName);
      await pageA.getByTestId('bootstrap-submit-btn').click();

      // Lands directly inside authenticated workspace with real server-api hydration
      await expect(pageA.getByTestId('workspace-topbar')).toBeVisible({ timeout: 15_000 });
      await expect(pageA.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });
      await expect(pageA.getByTestId('workspace-switcher-btn')).toContainText(workspaceName, {
        timeout: 15_000,
      });

      // Confirm instance bootstrap is now permanently locked with HTTP 409
      const secondBootstrapRes = await fetch(`${apiOrigin}/api/auth/bootstrap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Intruder',
          email: 'intruder@example.com',
          password: 'AnotherPassword123!',
          workspace_name: 'Hijack WS',
        }),
      });
      expect(secondBootstrapRes.status).toBe(409);

      // -----------------------------------------------------------------------
      // Step 2: AccountSecuritySection -> Enroll TOTP (QR + Recovery Codes download) & Passkey
      // -----------------------------------------------------------------------
      await pageA.getByTestId('sidebar-more-btn').click();
      await pageA.getByTestId('open-settings-btn').click();
      await expect(pageA.getByTestId('settings-modal')).toBeVisible();
      await pageA.getByTestId('settings-tab-profile').click();
      await expect(pageA.getByTestId('account-security-section')).toBeVisible();
      await expect(pageA.getByTestId('totp-status-badge')).toHaveText('Not enabled');

      await pageA.getByTestId('totp-enroll-btn').click();
      await expect(pageA.getByTestId('totp-enroll-panel')).toBeVisible();
      await expect(pageA.getByTestId('totp-qr-svg').locator('svg')).toBeVisible();
      const base32Secret = (await pageA.getByTestId('totp-manual-secret').textContent())?.trim();
      expect(base32Secret).toBeTruthy();

      // Use previous 30s window step (-30s, accepted by ±1 skew) so current-step code is immediately fresh for sign-in
      const enrollCode = generateTotpCode(base32Secret!, Date.now() - 30_000);
      await pageA.getByTestId('totp-enroll-code-input').fill(enrollCode);
      await pageA.getByTestId('totp-enroll-verify-btn').click();

      await expect(pageA.getByTestId('totp-status-badge')).toHaveText('Enabled', {
        timeout: 10_000,
      });
      await expect(pageA.getByTestId('recovery-codes-panel')).toBeVisible();
      const recoveryCodeItems = pageA.getByTestId('recovery-code-item');
      await expect(recoveryCodeItems).toHaveCount(10);
      const recoveryCodes = (await recoveryCodeItems.allTextContents()).map((s) => s.trim());
      expect(recoveryCodes[0]).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

      // Verify recovery codes .txt download works
      const [download] = await Promise.all([
        pageA.waitForEvent('download'),
        pageA.getByTestId('recovery-codes-download-btn').click(),
      ]);
      expect(download.suggestedFilename()).toBe('yesson-recovery-codes.txt');

      // Register & remove a WebAuthn Passkey using Chromium CDP Virtual Authenticator
      const cdp = await contextA.newCDPSession(pageA);
      await cdp.send('WebAuthn.enable');
      await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: {
          protocol: 'ctap2',
          transport: 'internal',
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });
      await pageA.getByTestId('passkey-label-input').fill('Owner Laptop Key');
      await pageA.getByTestId('passkey-register-btn').click();
      await expect(pageA.getByTestId('passkeys-list')).toContainText('Owner Laptop Key', {
        timeout: 10_000,
      });
      await pageA.locator('[data-testid^="passkey-delete-"]').first().click();
      await expect(pageA.getByTestId('passkeys-empty-state')).toBeVisible({ timeout: 10_000 });

      await pageA.getByTestId('close-settings-modal').click();

      // -----------------------------------------------------------------------
      // Step 3: Sign-Out -> AuthGateView -> Email/Password Sign-In -> TOTP MFA Challenge
      // -----------------------------------------------------------------------
      await pageA.getByTestId('workspace-switcher-btn').click();
      await pageA.getByTestId('switcher-signout-btn').click();
      await expect(pageA.getByTestId('auth-gate-view')).toBeVisible({ timeout: 10_000 });
      await assertZeroSevereA11y(pageA, 'AuthGateView (Sign In)');

      await pageA.getByTestId('auth-email-input').fill(ownerEmail);
      await pageA.getByTestId('auth-password-input').fill(ownerPassword);
      await pageA.getByTestId('auth-submit-btn').click();

      // Intercepted by MFA Challenge step before workspace unlocks
      await expect(pageA.getByTestId('auth-mfa-challenge')).toBeVisible({ timeout: 10_000 });

      // Invalid / replayed TOTP code rejected
      await pageA.getByTestId('mfa-totp-code-input').fill(enrollCode);
      await pageA.getByTestId('mfa-totp-submit-btn').click();
      await expect(pageA.getByTestId('auth-mfa-error')).toBeVisible({ timeout: 5_000 });

      // Fresh current-window TOTP code unlocks workspace
      const loginTotpCode = generateTotpCode(base32Secret!, Date.now());
      await pageA.getByTestId('mfa-totp-code-input').fill(loginTotpCode);
      await pageA.getByTestId('mfa-totp-submit-btn').click();
      await expect(pageA.getByTestId('workspace-topbar')).toBeVisible({ timeout: 15_000 });

      // -----------------------------------------------------------------------
      // Step 4: Second Device (contextB) -> Recovery Code MFA -> Cross-Device Session Revocation
      // -----------------------------------------------------------------------
      const pageB = await contextB.newPage();
      await pageB.goto(appUrl);
      await expect(pageB.getByTestId('auth-gate-view')).toBeVisible({ timeout: 15_000 });

      await pageB.getByTestId('auth-email-input').fill(ownerEmail);
      await pageB.getByTestId('auth-password-input').fill(ownerPassword);
      await pageB.getByTestId('auth-submit-btn').click();
      await expect(pageB.getByTestId('auth-mfa-challenge')).toBeVisible({ timeout: 10_000 });

      // Switch to Recovery code tab & verify with first single-use recovery code
      await pageB.getByTestId('mfa-tab-recovery').click();
      await pageB.getByTestId('mfa-recovery-code-input').fill(recoveryCodes[0]!);
      await pageB.getByTestId('mfa-recovery-submit-btn').click();
      await expect(pageB.getByTestId('workspace-topbar')).toBeVisible({ timeout: 15_000 });

      // In contextA Settings -> Account Security: verify 9 recovery codes remain & 2 active sessions exist
      await pageA.getByTestId('sidebar-more-btn').click();
      await pageA.getByTestId('open-settings-btn').click();
      await pageA.getByTestId('settings-tab-profile').click();
      await expect(pageA.getByTestId('recovery-codes-remaining-count')).toHaveText('9', {
        timeout: 10_000,
      });
      await expect(pageA.getByTestId('active-sessions-count')).toHaveText('2', {
        timeout: 10_000,
      });

      // Revoke the non-current session (contextB)
      const remoteSessionCard = pageA
        .locator('[data-testid^="session-item-"][data-session-current="false"]')
        .first();
      await expect(remoteSessionCard).toBeVisible();
      await remoteSessionCard.locator('[data-testid^="session-revoke-"]').click();
      await expect(pageA.getByTestId('active-sessions-count')).toHaveText('1', {
        timeout: 10_000,
      });

      // Confirm contextB is immediately forced back to AuthGateView on reload
      await pageB.reload({ waitUntil: 'domcontentloaded' });
      await expect(pageB.getByTestId('auth-gate-view')).toBeVisible({ timeout: 15_000 });

      // -----------------------------------------------------------------------
      // Step 5: SSO Email Discovery & Owner Break-Glass Sign-In
      // -----------------------------------------------------------------------
      // Configure an OIDC SSO provider + domain + Enforce SSO via contextA's authenticated owner session
      const ssoConfigured = await pageA.evaluate(async (origin) => {
        const wsRes = await fetch(`${origin}/internal/workspaces`, { credentials: 'include' });
        const wsData = (await wsRes.json()) as { results: Array<{ id: string }> };
        const wsId = wsData.results[0]!.id;

        const provRes = await fetch(`${origin}/api/workspaces/${wsId}/sso/providers`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            protocol: 'oidc',
            preset: 'keycloak',
            name: 'Acme Corporate SSO',
            enabled: true,
            oidc_issuer_url: 'https://sso.acme.example.com/realms/acme',
            oidc_client_id: 'yesson-web',
            oidc_client_secret: 'super-secret-client-value',
            oidc_authorization_endpoint: 'https://sso.acme.example.com/auth',
            oidc_token_endpoint: 'https://sso.acme.example.com/token',
            oidc_jwks_uri: 'https://sso.acme.example.com/certs',
          }),
        });
        if (!provRes.ok) throw new Error(`Create SSO provider failed: ${provRes.status}`);
        const provider = (await provRes.json()) as { id: string };

        const polRes = await fetch(`${origin}/api/workspaces/${wsId}/security/policy`, {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            enforce_sso: true,
            owner_break_glass_enabled: true,
            allowed_email_domains: [
              {
                domain: 'acme.example.com',
                auto_join: true,
                default_role: 'member',
                verified: true,
              },
            ],
          }),
        });
        if (!polRes.ok) throw new Error(`Update policy failed: ${polRes.status}`);
        return { wsId, providerId: provider.id };
      }, apiOrigin);

      const pageC = await contextC.newPage();
      await pageC.goto(appUrl);
      await expect(pageC.getByTestId('auth-gate-view')).toBeVisible({ timeout: 15_000 });

      // SSO Email Discovery shows configured OIDC provider + enforced banner + Owner Break-Glass recovery
      await pageC.getByTestId('auth-mode-sso').click();
      await pageC.getByTestId('sso-discover-email-input').fill(ownerEmail);
      await pageC.getByTestId('sso-discover-submit-btn').click();

      await expect(pageC.getByTestId('sso-enforced-banner')).toBeVisible({ timeout: 10_000 });
      await expect(pageC.getByTestId(`sso-provider-btn-${ssoConfigured.providerId}`)).toContainText(
        'Acme Corporate SSO',
      );

      // Use Owner Break-Glass recovery toggle -> signs in + passes MFA with recovery code #2
      await pageC.getByTestId('sso-use-break-glass-btn').click();
      await expect(pageC.getByTestId('auth-break-glass-toggle')).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await pageC.getByTestId('auth-password-input').fill(ownerPassword);
      await pageC.getByTestId('auth-submit-btn').click();

      await expect(pageC.getByTestId('auth-mfa-challenge')).toBeVisible({ timeout: 10_000 });
      await pageC.getByTestId('mfa-tab-recovery').click();

      // Reusing recoveryCodes[0] (already consumed) MUST fail
      await pageC.getByTestId('mfa-recovery-code-input').fill(recoveryCodes[0]!);
      await pageC.getByTestId('mfa-recovery-submit-btn').click();
      await expect(pageC.getByTestId('auth-mfa-error')).toBeVisible({ timeout: 5_000 });

      // Unused recoveryCodes[1] succeeds and unlocks workspace
      await pageC.getByTestId('mfa-recovery-code-input').fill(recoveryCodes[1]!);
      await pageC.getByTestId('mfa-recovery-submit-btn').click();
      await expect(pageC.getByTestId('workspace-topbar')).toBeVisible({ timeout: 15_000 });
    } finally {
      if (serverStderr.trim().length > 0) {
        // Surface stderr only if helpful during debugging
      }
      await contextA.close();
      await contextB.close();
      await contextC.close();
      await stopChildProcess(serverProc);
      await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
      await adminPool.end();
    }
  });
});
