import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import http from 'node:http';
import path from 'node:path';
import { getFreePort, withServer } from './helpers/isolated-server';

const QA_SCREENSHOT_DIR = process.env['QA_SCREENSHOT_DIR'] ?? '';
const API_KEY = 'e2e-translation-key';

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
    // The mock service runs on this computer, which only this mode allows.
    await withServer(browser, { YESSON_LOCAL_ONLY: 'true' }, async (page) => {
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
