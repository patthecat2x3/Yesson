import { expect, test } from '@playwright/test';

test.describe('BUG-010 & BUG-013 UI Regressions', () => {
  test('BUG-010: clicking New row moves focus into new row title so typing spaces/Enter edits it instead of spawning blank rows', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Create a fresh page and insert an inline database via slash menu
    await page.getByTestId('sidebar-new-page-btn').click();
    const pm = page.getByTestId('yesson-editor').locator('.ProseMirror');
    await expect(pm).toBeVisible();
    await pm.click();
    await page.keyboard.type('/database_inline');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.keyboard.press('Enter');

    const dbTable = page.getByTestId('db-table-view');
    await expect(dbTable).toBeVisible();
    const rows = dbTable.locator('[data-testid^="table-row-"]');
    const initialCount = await rows.count();
    expect(initialCount).toBe(3);

    // Click New once -> focus leaves db-new-row-btn and enters the new row's title input
    await page.getByTestId('db-new-row-btn').click();
    await expect(rows).toHaveCount(initialCount + 1);

    const activeTestId = await page.evaluate(
      () => document.activeElement?.getAttribute('data-testid') ?? '',
    );
    expect(activeTestId).not.toBe('db-new-row-btn');
    expect(activeTestId).toMatch(/^cell-input-/);

    // Type a title containing spaces and press Enter with real keyboard events
    await page.keyboard.type('Live new row');
    await page.keyboard.press('Enter');

    // Exactly 1 new row was added (no extra blank rows from spaces/Enter) and it carries the typed title
    await expect(rows).toHaveCount(initialCount + 1);
    await expect(dbTable).toContainText('Live new row');
  });

  test('BUG-013: desktop Comments sidebar reserves layout width so page comment Post button is uncovered and clickable', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    await page.getByTestId('sidebar-new-page-btn').click();
    await expect(page.getByTestId('yesson-editor')).toBeVisible();

    // Open the Comments sidebar first
    await page.getByTestId('topbar-comments-btn').click();
    const sidebar = page.getByTestId('comments-sidebar-panel');
    await expect(sidebar).toBeVisible();

    // Reveal the page-level comment composer while sidebar remains open
    const titleInput = page.getByTestId('page-title-input');
    await titleInput.hover();
    await page.getByTestId('add-comment-btn').click();

    const composer = page.getByTestId('page-top-discussions');
    const input = page.getByTestId('page-comment-input');
    const submit = page.getByTestId('page-comment-submit');
    await expect(composer).toBeVisible();
    await expect(input).toBeVisible();
    await expect(submit).toBeVisible();

    // Geometry check: Post button & composer must not overlap the Comments sidebar
    const sidebarBox = await sidebar.boundingBox();
    const submitBox = await submit.boundingBox();
    expect(sidebarBox).not.toBeNull();
    expect(submitBox).not.toBeNull();
    expect(submitBox!.x + submitBox!.width).toBeLessThanOrEqual(sidebarBox!.x + 1);

    // Submit the page comment WITHOUT closing the Comments sidebar
    await input.fill('Live comment while sidebar open');
    await submit.click();

    // Posted comment appears in the still-open Comments sidebar
    await expect(sidebar).toContainText('Live comment while sidebar open');
  });
});
