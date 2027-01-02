import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { type ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { Pool } from 'pg';

const REPO_ROOT = path.resolve(process.cwd());
const QA_SCREENSHOT_DIR = process.env['QA_SCREENSHOT_DIR'] ?? '';
const BASE_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';
const PASSWORD = 'CorrectHorseBattery123!';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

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

async function capture(page: Page, name: string) {
  if (!QA_SCREENSHOT_DIR) return;
  await page.screenshot({ path: path.join(QA_SCREENSHOT_DIR, `${name}.png`) });
}

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .include('[data-testid="settings-modal"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
}

async function choose(page: Page, select: Locator, label: string) {
  await select.click();
  await page.getByRole('option', { name: label, exact: true }).click();
}

async function openSettings(page: Page, tab: 'profile' | 'people') {
  await page.getByTestId('sidebar-more-btn').click();
  await page.getByTestId('open-settings-btn').click();
  await page.getByTestId(`settings-tab-${tab}`).click();
}

test('signed-in profile editing, workspace people management and guest invite links', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const dbName = `yesson_e2e_m23e03_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const { adminUrl, ephemeralUrl } = buildEphemeralDbUrl(BASE_DATABASE_URL, dbName);
  const adminPool = new Pool({ connectionString: adminUrl });
  const apiPort = await getFreePort();
  const apiOrigin = `http://localhost:${apiPort}`;
  const appUrl = `/?api=${encodeURIComponent(apiOrigin)}`;
  let serverProc: ChildProcess | null = null;
  const ownerContext = await browser.newContext();
  const guestContext = await browser.newContext();
  for (const context of [ownerContext, guestContext]) {
    // Fail well before the test timeout, so cleanup below always gets to run.
    context.setDefaultTimeout(10_000);
  }

  const signUp = async (name: string): Promise<string> => {
    const email = `${name.toLowerCase().replace(/\s+/g, '.')}@example.com`;
    const res = await fetch(`${apiOrigin}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: apiOrigin },
      body: JSON.stringify({ email, name, password: PASSWORD }),
    });
    expect(res.ok, await res.text()).toBe(true);
    return email;
  };

  try {
    await adminPool.query(`CREATE DATABASE "${dbName}"`);
    await runPnpmCommand(['--filter', '@yesson/server', 'db:migrate'], {
      DATABASE_URL: ephemeralUrl,
    });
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
          AUTH_SECRET: 'yesson-e2e-m23e03-high-entropy-auth-secret-32bytes',
          AUTH_BASE_URL: apiOrigin,
          AUTH_TRUSTED_ORIGINS: 'http://localhost:5173',
          ENABLE_HOCUSPOCUS: 'false',
          ENABLE_PG_BOSS: 'false',
        },
        stdio: 'ignore',
      },
    );
    await waitForHttpOk(`${apiOrigin}/health`);

    const page = await ownerContext.newPage();
    await page.goto(appUrl);
    await page.getByTestId('bootstrap-name-input').fill('Olivia Owner');
    await page.getByTestId('bootstrap-email-input').fill('olivia@example.com');
    await page.getByTestId('bootstrap-password-input').fill(PASSWORD);
    await page.getByTestId('bootstrap-confirm-password-input').fill(PASSWORD);
    await page.getByTestId('bootstrap-workspace-name-input').fill('Acme');
    await page.getByTestId('bootstrap-submit-btn').click();
    await expect(page.locator('[data-adapter-mode="server-api"]')).toBeVisible({ timeout: 15_000 });
    const minhEmail = await signUp('Minh Tran');
    const gitaEmail = await signUp('Gita Guest');

    // Profile: name and picture are saved on the server and survive a reload
    await openSettings(page, 'profile');
    await page.getByTestId('profile-name-input').fill('Olivia Nguyen');
    await page.getByTestId('profile-name-save-btn').click();
    await expect(page.getByTestId('profile-name-save-btn')).toHaveText('Saved');
    await page
      .getByTestId('profile-avatar-file-input')
      .setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByTestId('profile-avatar-remove-btn')).toBeVisible();
    await expect(page.getByTestId('person-avatar-image')).toBeVisible();
    await expectAccessible(page);
    await capture(page, 'profile');
    await page.reload();
    await openSettings(page, 'profile');
    await expect(page.getByTestId('profile-name-input')).toHaveValue('Olivia Nguyen');
    await expect(page.getByTestId('person-avatar-image')).toBeVisible();

    // Members
    await page.getByTestId('settings-tab-people').click();
    const panel = page.getByTestId('people-panel');
    await page.getByTestId('people-invite-email').fill('nobody@example.com');
    await page.getByTestId('people-invite-btn').click();
    await expect(page.getByTestId('people-error')).toContainText('Ask them to sign up first');
    await page.getByTestId('people-invite-email').fill(minhEmail);
    await page.getByTestId('people-invite-btn').click();
    const minhRow = panel.locator('[data-testid^="people-member-"]', { hasText: 'Minh Tran' });
    await expect(minhRow).toBeVisible();
    await expect(page.getByTestId('people-error')).toHaveCount(0);
    await choose(page, minhRow.getByRole('combobox'), 'Admin');
    await expect(minhRow).toContainText('Admin');
    await expectAccessible(page);
    await capture(page, 'members');

    // Groups
    await page.getByTestId('people-tab-groups').click();
    await page.getByTestId('people-group-name').fill('Design');
    await page.getByTestId('people-group-create-btn').click();
    await panel.getByRole('button', { name: /Design 0 people/ }).click();
    await choose(page, panel.getByRole('combobox'), 'Minh Tran');
    await expect(panel.getByRole('button', { name: /Design 1 person/ })).toBeVisible();
    await expectAccessible(page);
    await capture(page, 'groups');

    // Guest invite: the link works once, for the signed-in visitor
    await page.getByTestId('people-tab-guests').click();
    await page.getByTestId('people-guest-email').fill(gitaEmail);
    await page.getByTestId('people-guest-page').fill('e');
    await page.getByTestId('people-guest-page-matches').getByRole('button').first().click();
    const inviteResponse = page.waitForResponse(
      (res) => res.url().endsWith('/guest-invites') && res.request().method() === 'POST',
    );
    await page.getByTestId('people-guest-invite-btn').click();
    const invite = (await (await inviteResponse).json()) as { token: string; block_id: string };
    await expect(panel.locator('[data-testid^="people-invite-copy-"]')).toBeVisible();
    await expectAccessible(page);
    await capture(page, 'guests');

    const guestPage = await guestContext.newPage();
    await guestPage.goto(`${appUrl}&guest_invite=${invite.token}`);
    await guestPage.getByTestId('auth-email-input').fill(gitaEmail);
    await guestPage.getByTestId('auth-password-input').fill(PASSWORD);
    await guestPage.getByTestId('auth-submit-btn').click();
    await expect(guestPage.getByText('Invite accepted')).toBeVisible({ timeout: 15_000 });
    await expect(guestPage.getByTestId('workspace-switcher-btn')).toContainText('Acme');
    expect(guestPage.url()).not.toContain('guest_invite');
    expect(guestPage.url()).toContain(invite.block_id);
    await capture(guestPage, 'guest-landed');

    // The guest shows up for the owner, and removal asks first
    await page.getByTestId('settings-tab-profile').click();
    await page.getByTestId('settings-tab-people').click();
    await page.getByTestId('people-tab-guests').click();
    const guestRow = panel.locator('[data-testid^="people-member-"]', { hasText: 'Gita Guest' });
    await guestRow.getByRole('button', { name: 'Remove Gita Guest' }).click();
    await capture(page, 'confirm');
    await page.getByTestId('people-confirm-btn').click();
    await expect(guestRow).toHaveCount(0);

    await page.setViewportSize({ width: 375, height: 740 });
    await page.getByTestId('people-tab-members').click();
    await capture(page, 'members-mobile');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  } finally {
    await ownerContext.close();
    await guestContext.close();
    await stopChildProcess(serverProc);
    await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
    await adminPool.end();
  }
});
