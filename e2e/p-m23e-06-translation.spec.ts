import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';
import { type ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { Pool } from 'pg';

const REPO_ROOT = path.resolve(process.cwd());
const QA_SCREENSHOT_DIR = process.env['QA_SCREENSHOT_DIR'] ?? '';
const BASE_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';
const PASSWORD = 'CorrectHorseBattery123!';
const API_KEY = 'e2e-translation-key';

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

async function expectAccessible(page: Page, testId: string) {
  const { violations } = await new AxeBuilder({ page })
    .include(`[data-testid="${testId}"]`)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
}

interface MockRequest {
  q: string[];
  target: string;
  api_key?: string;
}

/** A LibreTranslate server that answers every text with the same text in capitals. */
async function startMockLibreTranslate() {
  const requests: MockRequest[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += String(chunk)));
    req.on('end', () => {
      const payload = JSON.parse(body) as MockRequest;
      requests.push(payload);
      res.setHeader('content-type', 'application/json');
      if (payload.api_key !== API_KEY) {
        res.statusCode = 403;
        res.end(JSON.stringify({ error: 'Invalid API key' }));
        return;
      }
      res.end(
        JSON.stringify({
          translatedText: payload.q.map((q) => `${q.toUpperCase()} (${payload.target})`),
        }),
      );
    });
  });
  const port = await getFreePort();
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    requests,
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Runs `use` against a server in local-only mode with an empty database of its own. */
async function withServer(
  browser: Browser,
  use: (page: Page, appUrl: string) => Promise<void>,
): Promise<void> {
  const dbName = `yesson_e2e_m23e06_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const { adminUrl, ephemeralUrl } = buildEphemeralDbUrl(BASE_DATABASE_URL, dbName);
  const adminPool = new Pool({ connectionString: adminUrl });
  const apiPort = await getFreePort();
  const apiOrigin = `http://localhost:${apiPort}`;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  // Fail well before the test timeout, so cleanup below always gets to run.
  context.setDefaultTimeout(10_000);
  let serverProc: ChildProcess | null = null;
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
          // The mock service runs on this computer, which only this mode allows.
          YESSON_LOCAL_ONLY: 'true',
          REQUIRE_AUTH: 'true',
          AUTH_SECRET: 'yesson-e2e-m23e06-high-entropy-auth-secret-32bytes',
          AUTH_BASE_URL: apiOrigin,
          AUTH_TRUSTED_ORIGINS: 'http://localhost:5173',
          ENABLE_HOCUSPOCUS: 'false',
          ENABLE_PG_BOSS: 'false',
        },
        stdio: 'ignore',
      },
    );
    await waitForHttpOk(`${apiOrigin}/health`);
    await use(await context.newPage(), `/?api=${encodeURIComponent(apiOrigin)}`);
  } finally {
    await context.close();
    await stopChildProcess(serverProc);
    await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
    await adminPool.end();
  }
}

async function openTranslationSettings(page: Page) {
  await page.getByTestId('sidebar-more-btn').click();
  await page.getByTestId('open-settings-btn').click();
  await page.getByTestId('settings-tab-translation').click();
  await expect(page.getByTestId('translation-provider-select')).toBeVisible();
}

async function openPageMenu(page: Page) {
  await page.getByTestId('page-menu-trigger').click();
  await expect(page.getByTestId('page-action-duplicate')).toBeVisible();
}

async function openBlockMenu(page: Page, block: Locator) {
  await block.hover();
  await page.getByTestId('block-gutter-drag').click();
  await expect(page.getByTestId('block-action-menu')).toBeVisible();
}

test('translation stays hidden until it is turned on, then changes a page only when asked', async ({
  browser,
}) => {
  test.setTimeout(100_000);
  const mock = await startMockLibreTranslate();
  try {
    await withServer(browser, async (page, appUrl) => {
      await page.goto(appUrl);
      await page.getByTestId('bootstrap-name-input').fill('Olivia Owner');
      await page.getByTestId('bootstrap-email-input').fill('olivia@example.com');
      await page.getByTestId('bootstrap-password-input').fill(PASSWORD);
      await page.getByTestId('bootstrap-confirm-password-input').fill(PASSWORD);
      await page.getByTestId('bootstrap-workspace-name-input').fill('Acme');
      await page.getByTestId('bootstrap-submit-btn').click();
      await expect(page.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });

      // The first page list replaces what the app showed while it was loading.
      await page.waitForLoadState('networkidle');

      const editor = page.getByTestId('yesson-editor').locator('.ProseMirror').first();
      const title = page.getByTestId('page-title-input').first();
      await page.getByTestId('sidebar-new-page-btn').first().click();
      await expect(title).toHaveValue('');
      await title.fill('Launch plan');
      await expect(page.getByTestId('page-tree-sidebar')).toContainText('Launch plan');
      await editor.click();
      await page.keyboard.type('first line');
      await page.keyboard.press('Enter');
      await page.keyboard.type('second line');
      const blocks = editor.locator('p').filter({ hasText: /\S/ });
      await expect(blocks).toHaveText(['first line', 'second line']);

      // Off by default: no entry point, no request
      await page.keyboard.press('Shift+Home');
      await expect(page.getByTestId('selection-toolbar')).toBeVisible();
      await expect(page.getByTestId('selection-translate-btn')).toHaveCount(0);
      await page.keyboard.press('ArrowRight');
      await openBlockMenu(page, blocks.nth(1));
      await expect(page.getByTestId('block-action-translate')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await openPageMenu(page);
      await expect(page.getByTestId('page-action-translate')).toHaveCount(0);
      await page.keyboard.press('Escape');

      // Settings: off, another computer refused, then tested and turned on
      await openTranslationSettings(page);
      const toggle = page.getByTestId('translation-enabled-toggle');
      const notice = page.getByTestId('translation-notice');
      await expect(toggle).not.toBeChecked();
      await expectAccessible(page, 'settings-modal');
      await capture(page, 'translation-settings-off');
      await page.getByTestId('translation-endpoint-input').fill('https://translate.example.com');
      await page.getByTestId('translation-test-btn').click();
      await expect(notice).toContainText('must run on the same computer');
      expect(mock.requests).toEqual([]);

      await page.getByTestId('translation-endpoint-input').fill(mock.url);
      await page.getByTestId('translation-test-btn').click();
      await expect(notice).toContainText('refused the API key');
      await page.getByTestId('translation-api-key-input').fill(API_KEY);
      await page.getByTestId('translation-test-btn').click();
      await expect(notice).toContainText('Sample translation:');
      await toggle.click();
      await page.getByTestId('translation-save-btn').click();
      await expect(notice).toContainText('Translation is on');
      await expect(page.getByTestId('translation-api-key-input')).toHaveValue('');
      await expectAccessible(page, 'settings-modal');
      await capture(page, 'translation-settings-on');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('settings-modal')).toHaveCount(0);

      // Selection: nothing changes until an action is chosen, and one Undo takes it back
      const modal = page.getByTestId('translation-preview-modal');
      await blocks.nth(1).click();
      await page.keyboard.press('End');
      await page.keyboard.press('Shift+Home');
      await capture(page, 'translation-toolbar');
      await page.getByTestId('selection-translate-btn').click();
      await expect(modal.getByTestId('translation-original')).toHaveText('second line');
      await expect(modal.getByTestId('translation-translated')).toHaveText('SECOND LINE (vi)');
      await expect(blocks).toHaveText(['first line', 'second line']);
      await expectAccessible(page, 'translation-preview-modal');
      await capture(page, 'translation-selection');
      await page.getByTestId('translation-insert-btn').click();
      await expect(modal).toHaveCount(0);
      await expect(blocks).toHaveText(['first line', 'second line', 'SECOND LINE (vi)']);
      await editor.press('Control+z');
      await expect(blocks).toHaveText(['first line', 'second line']);

      // Block: another language, then replaced in place
      await page.keyboard.press('ArrowRight');
      await openBlockMenu(page, blocks.first());
      await capture(page, 'translation-block-menu');
      await page.getByTestId('block-action-translate').click();
      await expect(modal.getByTestId('translation-translated')).toHaveText('FIRST LINE (vi)');
      await page.getByTestId('translation-target-select').click();
      await page.getByRole('option', { name: 'French' }).click();
      await expect(modal.getByTestId('translation-translated')).toHaveText('FIRST LINE (fr)');
      await page.getByTestId('translation-replace-btn').click();
      await expect(blocks).toHaveText(['FIRST LINE (fr)', 'second line']);

      // Whole page: the original stays, a translated page is added
      await openPageMenu(page);
      await capture(page, 'translation-page-menu');
      await page.getByTestId('page-action-translate').click();
      await expect(modal.getByTestId('translation-translated')).toHaveText([
        'LAUNCH PLAN (vi)',
        'FIRST LINE (FR) (vi)',
        'SECOND LINE (vi)',
      ]);
      await expect(page.getByTestId('translation-replace-btn')).toHaveCount(0);
      await capture(page, 'translation-page');
      await page.setViewportSize({ width: 375, height: 812 });
      await expectAccessible(page, 'translation-preview-modal');
      await capture(page, 'translation-page-mobile');
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.getByTestId('translation-create-copy-btn').click();
      await expect(title).toHaveValue('LAUNCH PLAN (vi)');
      await expect(blocks).toHaveText(['FIRST LINE (FR) (vi)', 'SECOND LINE (vi)']);
      await expect(
        page.locator('[data-testid^="tree-row-"]').getByText('Launch plan', { exact: true }),
      ).toBeVisible();
      await page.reload();
      await expect(title).toHaveValue('LAUNCH PLAN (vi)', { timeout: 15_000 });
      await expect(blocks).toHaveText(['FIRST LINE (FR) (vi)', 'SECOND LINE (vi)']);

      // The saved key is used but never sent back to the browser
      expect(mock.requests.length).toBeGreaterThan(0);
      const [configResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().endsWith('/translation/config')),
        openTranslationSettings(page),
      ]);
      const body = await configResponse.text();
      expect(body).toContain('"has_api_key":true');
      expect(body).not.toContain(API_KEY);

      // Dark theme
      await page.getByTestId('settings-tab-preferences').click();
      await page.getByTestId('theme-option-dark').click();
      await page.getByTestId('settings-tab-translation').click();
      await expect(page.getByTestId('translation-provider-select')).toBeVisible();
      await expectAccessible(page, 'settings-modal');
      await capture(page, 'translation-settings-dark');
      await page.keyboard.press('Escape');
      await openPageMenu(page);
      await page.getByTestId('page-action-translate').click();
      await expect(page.getByTestId('translation-create-copy-btn')).toBeEnabled();
      await expectAccessible(page, 'translation-preview-modal');
      await capture(page, 'translation-page-dark');
      await page.keyboard.press('Escape');
      await openTranslationSettings(page);

      // Turned off again: the actions disappear at once
      await page.getByTestId('translation-enabled-toggle').click();
      await page.getByTestId('translation-save-btn').click();
      await expect(page.getByTestId('translation-notice')).toContainText('Translation is off');
      await page.keyboard.press('Escape');
      const sent = mock.requests.length;
      await openPageMenu(page);
      await expect(page.getByTestId('page-action-translate')).toHaveCount(0);
      expect(mock.requests).toHaveLength(sent);
    });
  } finally {
    await mock.close();
  }
});
