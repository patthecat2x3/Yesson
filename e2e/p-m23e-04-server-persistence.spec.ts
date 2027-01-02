import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Request, test } from '@playwright/test';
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

async function waitForHttpOk(url: string, timeoutMs = 60_000): Promise<void> {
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
  await page
    .getByRole('option', { name: new RegExp(`^${label}`) })
    .first()
    .click();
}

async function adminPoolFor<T>(url: string, use: (pool: Pool) => Promise<T>): Promise<T> {
  const pool = new Pool({ connectionString: url });
  try {
    return await use(pool);
  } finally {
    await pool.end();
  }
}

type SettingsTab = 'people' | 'teamspaces' | 'emoji' | 'notifications';

async function openSettings(page: Page, tab: SettingsTab) {
  await page.getByTestId('sidebar-more-btn').click();
  await page.getByTestId('open-settings-btn').click();
  await page.getByTestId(`settings-tab-${tab}`).click();
}

/** Returns a function that waits until every change made on `page` has been answered. */
function trackChanges(page: Page): () => Promise<void> {
  const open = new Set<Request>();
  const isChange = (req: Request) => !['GET', 'OPTIONS'].includes(req.method());
  page.on('request', (req) => void (isChange(req) && open.add(req)));
  page.on('requestfinished', (req) => void open.delete(req));
  page.on('requestfailed', (req) => void open.delete(req));
  return async () => {
    let quiet = 0;
    await expect
      .poll(() => (quiet = open.size === 0 ? quiet + 1 : 0), { intervals: [100] })
      .toBeGreaterThanOrEqual(5);
  };
}

/** Reloads with an empty browser copy, so whatever is still there came from the server. */
async function reloadFresh(page: Page) {
  await page.evaluate(() => {
    window.localStorage.removeItem('yesson:prefs:v1');
    window.localStorage.removeItem('yesson.customEmoji.v1');
  });
  await page.reload();
  await expect(page.locator('[data-adapter-mode="server-api"]')).toBeVisible({ timeout: 15_000 });
}

test('sharing, teamspaces, emoji, notification choices, Inbox and updates survive a reload', async ({
  browser,
}) => {
  test.setTimeout(100_000);
  const dbName = `yesson_e2e_m23e04_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const { adminUrl, ephemeralUrl } = buildEphemeralDbUrl(BASE_DATABASE_URL, dbName);
  const adminPool = new Pool({ connectionString: adminUrl });
  const apiPort = await getFreePort();
  const apiOrigin = `http://localhost:${apiPort}`;
  const appUrl = `/?api=${encodeURIComponent(apiOrigin)}`;
  let serverProc: ChildProcess | null = null;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  for (const context of [ownerContext, memberContext]) {
    // Fail well before the test timeout, so cleanup below always gets to run.
    context.setDefaultTimeout(10_000);
  }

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
          AUTH_SECRET: 'yesson-e2e-m23e04-high-entropy-auth-secret-32bytes',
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
    const ownerSaved = trackChanges(page);
    await page.goto(appUrl);
    await page.getByTestId('bootstrap-name-input').fill('Olivia Owner');
    await page.getByTestId('bootstrap-email-input').fill('olivia@example.com');
    await page.getByTestId('bootstrap-password-input').fill(PASSWORD);
    await page.getByTestId('bootstrap-confirm-password-input').fill(PASSWORD);
    await page.getByTestId('bootstrap-workspace-name-input').fill('Acme');
    await page.getByTestId('bootstrap-submit-btn').click();
    await expect(page.locator('[data-adapter-mode="server-api"]')).toBeVisible({ timeout: 15_000 });

    const signUp = await fetch(`${apiOrigin}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: apiOrigin },
      body: JSON.stringify({ email: 'minh@example.com', name: 'Minh Tran', password: PASSWORD }),
    });
    expect(signUp.ok).toBe(true);
    await openSettings(page, 'people');
    await page.getByTestId('people-invite-email').fill('minh@example.com');
    await page.getByTestId('people-invite-btn').click();
    await expect(page.getByTestId('people-panel')).toContainText('Minh Tran');

    // Teamspaces: default flag and members
    await reloadFresh(page);
    await page.getByTestId('create-teamspace-btn').click();
    await page.getByTestId('teamspace-name-input').fill('Design');
    await page.getByTestId('teamspace-visibility-closed').click();
    await page.getByTestId('teamspace-submit-btn').click();
    await expect(page.getByTestId('teamspaces-section')).toContainText('Design');
    // While the members cannot be loaded nobody can be added, and loading is tried again
    let refusals = 0;
    let refuse = true;
    const membersUrl = /\/api\/teamspaces\/[^/]+\/members\?/;
    await page.route(membersUrl, async (route) => {
      if (!refuse) return route.continue();
      refusals += 1;
      return route.abort();
    });
    await openSettings(page, 'teamspaces');
    const settings = page.getByTestId('settings-modal');
    const addMember = settings.locator('[data-testid$="-add-member"]');
    await expect.poll(() => refusals).toBeGreaterThan(0);
    await expect(settings).toContainText('Default for new workspace members');
    await expect(addMember).toHaveCount(0);
    refuse = false;
    await expect(addMember).toBeVisible({ timeout: 10_000 });
    await page.unroute(membersUrl);
    await expect(settings).toContainText('Owners & members (1)');
    await choose(page, addMember, 'Minh Tran');
    await settings.locator('[data-testid$="-default-toggle"]').click();
    await choose(page, settings.getByRole('combobox', { name: /Minh Tran/ }), 'Owner');
    await expect(settings.getByRole('combobox', { name: /Minh Tran/ })).toContainText('Owner');
    await ownerSaved();
    await reloadFresh(page);
    await openSettings(page, 'teamspaces');
    await expect(settings.getByRole('combobox', { name: /Minh Tran/ })).toContainText('Owner');
    await expect(settings.locator('[data-testid$="-default-toggle"]')).toBeChecked();
    await expectAccessible(page);
    await capture(page, 'teamspaces');

    // Custom emoji
    await page.getByTestId('settings-tab-emoji').click();
    await page.getByTestId('emoji-add-open-btn').click();
    await page
      .getByTestId('emoji-file-input')
      .setInputFiles({ name: 'parrot.png', mimeType: 'image/png', buffer: PNG });
    await page.getByTestId('emoji-save-btn').click();
    await expect(page.getByTestId('custom-emoji-row-parrot')).toContainText('Olivia Owner');
    await expectAccessible(page);

    // Notification choices
    await page.getByTestId('settings-tab-notifications').click();
    await page.getByTestId('settings-notify-page-updates-switch').click();
    await choose(page, page.getByTestId('settings-notify-digest-select'), 'Once a day');
    await expectAccessible(page);
    await capture(page, 'notifications');
    await ownerSaved();
    await reloadFresh(page);
    await openSettings(page, 'notifications');
    await expect(page.getByTestId('settings-notify-page-updates-switch')).not.toBeChecked();
    await expect(page.getByTestId('settings-notify-mentions-switch')).toBeChecked();
    await expect(page.getByTestId('settings-notify-digest-select')).toContainText('Once a day');
    await page.getByTestId('settings-tab-emoji').click();
    await expect(page.getByTestId('custom-emoji-row-parrot')).toBeVisible();
    await page.keyboard.press('Escape');

    // Sharing: general access, a member and a pending guest
    await page.getByTestId('topbar-share-btn').click();
    await choose(page, page.getByTestId('share-general-level'), 'Can view');
    const inviteToPage = async (who: string, suggestion: Locator) => {
      await page.getByTestId('share-invite-input').fill(who);
      await suggestion.click();
      await page.getByTestId('share-invite-submit').click();
    };
    await inviteToPage('Minh', page.locator('[data-testid^="share-suggest-user-"]').first());
    await inviteToPage('guest@example.com', page.getByTestId('share-suggest-guest'));
    const entries = page.getByTestId('share-entries-list');
    await expect(entries).toContainText('guest@example.com');
    await ownerSaved();
    await reloadFresh(page);
    await page.getByTestId('topbar-share-btn').click();
    await expect(entries).toContainText('Olivia Owner');
    await expect(entries).toContainText('Minh Tran');
    await expect(entries).toContainText('guest@example.com');
    await expect(page.getByTestId('share-general-level')).toContainText('Can view');
    await expect(page.getByTestId('share-readonly-notice')).toHaveCount(0);
    await capture(page, 'share');

    // A refused change is taken back: nobody else has full access yet
    const ownRow = entries.locator('[data-testid^="share-entry-"]', { hasText: 'Olivia Owner' });
    await ownRow.first().locator('[data-testid^="share-entry-remove-"]').click();
    await expect(page.getByText('Give someone else full access before')).toBeVisible();
    await expect(entries).toContainText('Olivia Owner');
    await capture(page, 'share-refused');
    await page.keyboard.press('Escape');

    // Following a page and its history of changes
    await page.getByTestId('topbar-updates-btn').click();
    const drawer = page.getByTestId('updates-drawer');
    await page.getByTestId('page-follow-toggle').click();
    await expect(page.getByTestId('page-follow-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expect(drawer.getByTestId('updates-item-permission').first()).toBeVisible({
      timeout: 20_000,
    });
    await ownerSaved();
    await reloadFresh(page);
    await page.getByTestId('topbar-updates-btn').click();
    await expect(page.getByTestId('page-follow-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expect(drawer.getByTestId('updates-item-permission').first()).toBeVisible();
    await capture(page, 'updates');

    // Inbox: another member is notified on the server, and reading it is remembered
    const minh = await memberContext.newPage();
    const memberSaved = trackChanges(minh);
    await minh.goto(appUrl);
    await minh.getByTestId('auth-email-input').fill('minh@example.com');
    await minh.getByTestId('auth-password-input').fill(PASSWORD);
    await minh.getByTestId('auth-submit-btn').click();
    await expect(minh.locator('[data-adapter-mode="server-api"]')).toBeVisible({ timeout: 15_000 });
    const { rows } = await adminPoolFor(ephemeralUrl, async (pool) =>
      pool.query<{ ws: string; minh: string; owner: string }>(
        `SELECT w.id AS ws, m.id AS minh, o.id AS owner FROM workspace w, "user" m, "user" o
         WHERE m.email = 'minh@example.com' AND o.email = 'olivia@example.com'`,
      ),
    );
    const ids = rows[0]!;
    const pageId = new URL(page.url()).searchParams.get('p') ?? '';
    const commented = await page.evaluate(
      async ({ origin, workspaceId, blockId, mention }) => {
        const csrf = (await (
          await fetch(`${origin}/api/auth/csrf`, { credentials: 'include' })
        ).json()) as { csrf_token: string };
        const res = await fetch(`${origin}/api/pages/${blockId}/comments`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf.csrf_token },
          body: JSON.stringify({
            workspace_id: workspaceId,
            body: 'Please review',
            mentions: [mention],
          }),
        });
        return res.status;
      },
      { origin: apiOrigin, workspaceId: ids.ws, blockId: pageId, mention: ids.minh },
    );
    expect(commented).toBe(201);
    await expect(async () => {
      await minh.reload();
      await expect(minh.getByTestId('sidebar-inbox-badge')).toHaveText('1', { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await minh.getByTestId('sidebar-nav-inbox').click();
    const item = minh.locator('[data-testid^="inbox-item-"]');
    await expect(item).toContainText('Please review');
    await capture(minh, 'inbox');
    await minh.getByTestId('inbox-mark-all-read').click();
    await expect(minh.getByTestId('sidebar-inbox-badge')).toHaveCount(0);
    await memberSaved();
    // The Inbox stays open when the page is reloaded on it
    await expect(minh).toHaveURL(/[?&]v=inbox/);
    await minh.reload();
    await expect(minh.locator('[data-adapter-mode="server-api"]')).toBeVisible({ timeout: 15_000 });
    await minh.getByTestId('inbox-filter-all').click();
    await expect(item).toContainText('Please review');
    // So does one that is opened before the server has answered
    await minh.goto(appUrl);
    await minh.getByTestId('sidebar-nav-inbox').click();
    await expect(minh.locator('[data-adapter-mode="server-api"]')).toBeVisible({ timeout: 15_000 });
    await minh.getByTestId('inbox-filter-all').click();
    await expect(item).toContainText('Please review');
    await expect(minh.getByTestId('sidebar-inbox-badge')).toHaveCount(0);

    // The other member sees the same emoji
    await openSettings(minh, 'emoji');
    await expect(minh.getByTestId('custom-emoji-row-parrot').locator('img')).toBeVisible();
    await capture(minh, 'emoji-member');
  } finally {
    await ownerContext.close();
    await memberContext.close();
    await stopChildProcess(serverProc);
    await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
    await adminPool.end();
  }
});
