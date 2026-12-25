import { expect, type Page, test } from '@playwright/test';

async function insertInlineDatabase(page: Page) {
  await page.goto('/');
  const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
  const lastParagraph = pm.locator('> p').last();
  await lastParagraph.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/database', { delay: 15 });
  const option = page.getByTestId('slash-option-database_inline');
  await expect(option).toBeVisible();
  await option.click();
  const inlineDb = page.locator('[data-db-mode="inline"]').first();
  await expect(inlineDb).toBeVisible();
  return inlineDb;
}

test.describe('P-M06-02 — Sub-Items, Dependencies, Recurring Templates, Page Layouts & DB Lock', () => {
  test('Sub-Items: 1-click enable, add nested sub-item, collapse & expand in Table, List & Timeline views', async ({
    page,
  }) => {
    const inlineDb = await insertInlineDatabase(page);

    // 1-click enable Sub-Items from Settings -> More settings
    await inlineDb.getByTestId('db-settings-btn').click();
    await page.getByTestId('db-settings-nav-more').click();
    await page.getByTestId('db-toggle-subitems-btn').click();
    await page.keyboard.press('Escape');

    // Verify Parent item & Sub-item columns were added
    const initialRows = inlineDb.locator('[data-testid^="table-row-"]');
    await expect(initialRows).toHaveCount(3);

    const firstRow = initialRows.first();
    const firstRowTestId = await firstRow.getAttribute('data-testid');
    const parentRowId = firstRowTestId!.replace('table-row-', '');

    // Add a nested sub-item under the first row
    await firstRow.hover();
    await inlineDb.getByTestId(`add-subitem-btn-${parentRowId}`).click();
    await expect(inlineDb.locator('[data-testid^="table-row-"]')).toHaveCount(4);

    // Child row should have data-depth="1"
    const childRow = inlineDb.locator('[data-testid^="table-row-"][data-depth="1"]');
    await expect(childRow).toHaveCount(1);

    // Collapse parent -> hides child row (back to 3 visible rows)
    await inlineDb.getByTestId(`subitem-toggle-${parentRowId}`).click();
    await expect(inlineDb.locator('[data-testid^="table-row-"]')).toHaveCount(3);

    // Expand parent -> shows child row again (4 visible rows)
    await inlineDb.getByTestId(`subitem-toggle-${parentRowId}`).click();
    await expect(inlineDb.locator('[data-testid^="table-row-"]')).toHaveCount(4);

    // Switch to List view and verify collapsible nested sub-item renders at depth 1
    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-list').click();
    await expect(inlineDb.getByTestId('db-list-view')).toBeVisible();
    await expect(inlineDb.locator('[data-testid^="list-row-"][data-depth="1"]')).toHaveCount(1);
    await inlineDb.getByTestId(`list-subitem-toggle-${parentRowId}`).click();
    await expect(inlineDb.locator('[data-testid^="list-row-"][data-depth="1"]')).toHaveCount(0);

    // Switch to Timeline view and verify nested sub-item in left table pane
    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-timeline').click();
    await expect(inlineDb.getByTestId('db-timeline-view')).toBeVisible();
    await expect(
      inlineDb.locator('[data-testid^="timeline-table-row-"][data-depth="1"]'),
    ).toHaveCount(1);
  });

  test('Dependencies: 1-click enable, SVG connector arrow in Timeline view & shift mode switching', async ({
    page,
  }) => {
    const inlineDb = await insertInlineDatabase(page);

    // 1-click enable Dependencies via Settings -> More settings
    await inlineDb.getByTestId('db-settings-btn').click();
    await page.getByTestId('db-settings-nav-more').click();
    await page.getByTestId('db-toggle-dependencies-btn').click();
    await page.keyboard.press('Escape');

    // Link Row 0 ("Design system tokens") Blocking -> Row 1 ("Virtualized table engine")
    const rows = inlineDb.locator('[data-testid^="table-row-"]');
    const row0Id = (await rows.nth(0).getAttribute('data-testid'))!.replace('table-row-', '');
    const row1Id = (await rows.nth(1).getAttribute('data-testid'))!.replace('table-row-', '');

    // Open Row 0 in Side Peek to set Blocking relation cleanly
    const row0TitleCell = rows.nth(0).locator('[data-testid^="table-cell-"]').first();
    await row0TitleCell.hover();
    await row0TitleCell.locator('[data-testid^="open-row-btn-"]').click();
    const peekDrawer = page.getByTestId('peek-container');
    await expect(peekDrawer).toBeVisible();
    const blockingRow = peekDrawer.getByTestId('row-prop-item-blocking');
    await expect(blockingRow).toBeVisible();
    await blockingRow.getByTestId('relation-trigger-blocking').click();
    await page
      .getByTestId('relation-popover-menu')
      .getByRole('button', { name: /Virtualized table engine/i })
      .click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // Add a Timeline view
    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-timeline').click();
    await expect(inlineDb.getByTestId('db-timeline-view')).toBeVisible();

    // Verify SVG connector arrow renders between Row 0 and Row 1
    const depArrow = inlineDb.getByTestId(`timeline-dep-arrow-${row0Id}-${row1Id}`);
    await expect(depArrow).toBeVisible();

    // Verify all 3 Notion shift modes are selectable in Timeline header (@yesson/ui Select)
    const shiftSelect = inlineDb.getByTestId('timeline-shift-mode-select');
    await expect(shiftSelect).toHaveAttribute('data-value', 'shift_only_when_overlapping');
    await shiftSelect.click();
    await page.getByTestId('timeline-shift-mode-select-option-shift_and_maintain_time').click();
    await expect(shiftSelect).toHaveAttribute('data-value', 'shift_and_maintain_time');
    await shiftSelect.click();
    await page.getByTestId('timeline-shift-mode-select-option-do_not_shift').click();
    await expect(shiftSelect).toHaveAttribute('data-value', 'do_not_shift');
  });

  test('Recurring Database Templates: schedule repeat + @Today/@Now mention stamping', async ({
    page,
  }) => {
    const inlineDb = await insertInlineDatabase(page);

    // Open New ▾ -> New template
    await inlineDb.getByTestId('db-new-template-dropdown-btn').click();
    await page.getByTestId('db-new-template-btn').click();

    const modal = page.getByTestId('template-editor-modal');
    await expect(modal).toBeVisible();

    await modal.getByTestId('template-name-input').fill('Weekly Sync');
    await modal.getByTestId('template-insert-today').click();
    await expect(modal.getByTestId('template-name-input')).toHaveValue('Weekly Sync @Today');

    // Enable recurring schedule (Weekly at 09:00 Asia/Ho_Chi_Minh) inside Repeat popover
    await modal.getByTestId('template-repeat-open-btn').click();
    await page.getByTestId('template-repeat-toggle').click();
    await page.getByTestId('template-repeat-frequency').click();
    await page.getByTestId('template-repeat-frequency-option-weekly').click();
    await page.getByTestId('template-repeat-time').fill('09:00');
    await page.getByTestId('template-repeat-timezone').click();
    await page.getByTestId('template-repeat-timezone-option-Asia/Ho_Chi_Minh').click();
    await page.keyboard.press('Escape');

    await modal.getByTestId('template-save-btn').click();
    await expect(modal).toBeHidden();

    // Open templates dropdown -> verify Repeat badge appears and instantiate template
    await inlineDb.getByTestId('db-new-template-dropdown-btn').click();
    const repeatBadge = page.locator('[data-testid^="db-template-repeat-badge-"]').first();
    await expect(repeatBadge).toBeVisible();
    await expect(repeatBadge).toContainText('weekly');

    // Instantiate template -> verify @Today is stamped as YYYY-MM-DD
    const useBtn = page.locator('[data-testid^="db-template-use-"]').last();
    await useBtn.click();
    const peekDrawer = page.getByTestId('peek-container');
    await expect(peekDrawer).toBeVisible();
    await expect(inlineDb).toContainText(/Weekly Sync \d{4}-\d{2}-\d{2}/);
  });

  test('Customizable Page Layout Builder (pinned bar, tabs, side panel) & Database Lock enforcement', async ({
    page,
  }) => {
    const inlineDb = await insertInlineDatabase(page);

    // Open Customize layout modal from Settings -> More settings
    await inlineDb.getByTestId('db-settings-btn').click();
    await page.getByTestId('db-settings-nav-more').click();
    await page.getByTestId('db-customize-layout-btn').click();

    const layoutModal = page.getByTestId('page-layout-builder-modal');
    await expect(layoutModal).toBeVisible();
    await expect(layoutModal.getByTestId('layout-pinned-count')).toContainText('2 / 4 pinned');

    // Pin a 3rd property ("Points") and switch to Tabs mode + add a new section
    await layoutModal.getByTestId('layout-pin-prop-points').click();
    await expect(layoutModal.getByTestId('layout-pinned-count')).toContainText('3 / 4 pinned');
    await layoutModal.getByTestId('layout-use-tabs-toggle').check();
    await layoutModal.getByTestId('layout-new-section-input').fill('Schedule');
    await layoutModal.getByTestId('layout-add-section-btn').click();
    await layoutModal.getByTestId('layout-save-btn').click();
    await expect(layoutModal).toBeHidden();

    // Open first row in Side Peek and verify pinned properties bar, tabs, and side-panel modules
    const firstTitleCell = inlineDb
      .locator('[data-testid^="table-row-"]')
      .first()
      .locator('[data-testid^="table-cell-"]')
      .first();
    await firstTitleCell.hover();
    await firstTitleCell.locator('[data-testid^="open-row-btn-"]').click();
    const peekDrawer = page.getByTestId('peek-container');
    await expect(peekDrawer).toBeVisible();
    await expect(peekDrawer.getByTestId('row-pinned-properties-bar')).toBeVisible();
    await expect(peekDrawer.getByTestId('row-pinned-prop-points')).toBeVisible();
    await expect(peekDrawer.getByTestId('row-layout-tabs')).toBeVisible();
    await expect(peekDrawer.getByTestId('row-side-panel-modules')).toBeVisible();
    await expect(peekDrawer.getByTestId('side-panel-module-backlinks')).toBeVisible();
    await expect(peekDrawer.getByTestId('side-panel-module-comments')).toBeVisible();
    await page.keyboard.press('Escape');

    // Toggle Database Lock ON
    await inlineDb.getByTestId('db-settings-btn').click();
    await page.getByTestId('db-toggle-lock-btn').click();
    await page.keyboard.press('Escape');
    await expect(inlineDb).toContainText('Locked');

    // Schema/view buttons are disabled while locked
    await expect(inlineDb.getByTestId('db-add-view-btn')).toBeDisabled();
    await inlineDb.getByTestId('db-settings-btn').click();
    await page.getByTestId('db-settings-nav-more').click();
    await expect(page.getByTestId('db-toggle-subitems-btn')).toBeDisabled();
    await expect(page.getByTestId('db-customize-layout-btn')).toBeDisabled();
    await page.keyboard.press('Escape');

    // Row creation MUST still succeed while database is locked
    const beforeCount = await inlineDb.locator('[data-testid^="table-row-"]').count();
    await inlineDb.getByTestId('db-new-row-btn').click();
    await expect(inlineDb.locator('[data-testid^="table-row-"]')).toHaveCount(beforeCount + 1);
  });
});
