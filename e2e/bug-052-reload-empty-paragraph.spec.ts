import { expect, type Page, test } from '@playwright/test';
import { withServer } from './helpers/isolated-server';

/** Every line of the page, the empty ones included. */
const linesOf = (page: Page) =>
  page.locator('[data-testid="yesson-editor"] .ProseMirror > *').allTextContents();

async function writeAndReload(page: Page) {
  const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
  await page.getByTestId('sidebar-new-page-btn').first().click();
  await expect(page.getByTestId('page-title-input').first()).toHaveValue('');
  await page.getByTestId('page-title-input').first().fill('Notes');
  await editor.click();
  await page.keyboard.type('first line');
  await page.keyboard.press('Enter');
  await page.keyboard.type('second line');
  await expect.poll(() => linesOf(page)).toEqual(['first line', 'second line']);

  for (let visit = 0; visit < 3; visit += 1) {
    // Long enough for the page to be saved, and for anything added while it opens.
    await page.waitForTimeout(1_500);
    await page.reload();
    await expect(editor).toContainText('second line', { timeout: 15_000 });
    await page.waitForTimeout(1_500);
    expect(await linesOf(page)).toEqual(['first line', 'second line']);
  }

  // The page still works as before. Clicking below the text would start a new line.
  await editor.getByText('second line').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' and more');
  await expect.poll(() => linesOf(page)).toEqual(['first line', 'second line and more']);
}

test('BUG-052: reloading a page adds nothing to it, on this device', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await writeAndReload(page);
});

for (const liveSync of ['true', 'false']) {
  test(`BUG-052: reloading a page adds nothing to it, on a server with live sync ${liveSync}`, async ({
    browser,
  }) => {
    test.setTimeout(100_000);
    await withServer(browser, { ENABLE_HOCUSPOCUS: liveSync }, writeAndReload);
  });
}
