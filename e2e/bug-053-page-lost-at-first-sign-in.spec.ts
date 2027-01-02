import { expect, type Page, test } from '@playwright/test';
import { withNewServer } from './helpers/isolated-server';

const PAGE_LIST = /\/internal\/workspaces\/[^/]+\/pages\?/;

/** Creates a page as soon as the app allows it, and checks that the server keeps it. */
async function createPageAtOnceAndReload(page: Page) {
  const title = page.getByTestId('page-title-input').first();
  const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror').first();
  await page.getByTestId('sidebar-new-page-btn').first().click();
  await expect(title).toHaveValue('');
  await title.fill('My first page');
  await editor.click();
  await page.keyboard.type('written right after signing in');

  // Long enough for the slowed page list to arrive and for the page to be saved.
  await page.waitForTimeout(3_000);
  await expect(title).toHaveValue('My first page');
  await expect(editor).toContainText('written right after signing in');

  await page.reload();
  await expect(title).toHaveValue('My first page', { timeout: 15_000 });
  await expect(editor).toContainText('written right after signing in', { timeout: 15_000 });
}

test('BUG-053: a page created right after the first sign-in is kept', async ({ browser }) => {
  test.setTimeout(100_000);
  await withNewServer(browser, { ENABLE_HOCUSPOCUS: 'true' }, async (page, signUp) => {
    await page.route(PAGE_LIST, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      await route.continue();
    });
    await signUp();
    await createPageAtOnceAndReload(page);
  });
});

test('BUG-053: nothing can be written until the workspace has loaded', async ({ browser }) => {
  test.setTimeout(100_000);
  await withNewServer(browser, {}, async (page, signUp) => {
    let isDown = true;
    let finishFirstLoad = () => {};
    const firstLoad = new Promise<void>((resolve) => {
      finishFirstLoad = resolve;
    });
    await page.route(PAGE_LIST, async (route) => {
      await firstLoad;
      await (isDown ? route.fulfill({ status: 500, json: {} }) : route.continue());
    });
    await signUp();

    await expect(page.getByTestId('workspace-loading')).toBeVisible();
    await expect(page.getByTestId('sidebar-new-page-btn')).toHaveCount(0);

    finishFirstLoad();
    const failure = page.getByTestId('workspace-load-failed');
    await expect(failure).toBeVisible();
    await expect(page.getByTestId('sidebar-new-page-btn')).toHaveCount(0);
    await page.getByTestId('workspace-load-retry-btn').click();
    await expect(failure).toBeVisible();

    isDown = false;
    await page.getByTestId('workspace-load-retry-btn').click();
    await expect(page.getByTestId('page-title-input').first()).toHaveValue('Getting Started');
    await createPageAtOnceAndReload(page);
  });
});
