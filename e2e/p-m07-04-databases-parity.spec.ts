import { expect, type Page, test } from '@playwright/test';

async function insertInlineDatabase(page: Page) {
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

test.describe('P-M07-04 — Database 10-View Parity, Drill-Down Settings, Portal Editors & Borderless Peek', () => {
  test('row page Y.Doc persistence across re-opens (no duplicate blocks) + borderless Side Peek chrome', async ({
    page,
  }) => {
    await page.goto('/');
    const inlineDb = await insertInlineDatabase(page);

    // Borderless inline shell check: zero outer border
    const borderTop = await inlineDb.evaluate((el) => getComputedStyle(el).borderTopWidth);
    expect(borderTop).toBe('0px');

    // Open first row via hover OPEN pill
    const firstRow = inlineDb.locator('[data-testid^="table-row-"]').first();
    const firstTitleCell = firstRow.locator('[data-testid^="table-cell-"]').first();
    await firstTitleCell.hover();
    const openBtn = firstTitleCell.locator('[data-testid^="open-row-btn-"]').first();
    await expect(openBtn).toBeVisible();
    await openBtn.click();

    const peek = page.getByTestId('peek-container');
    await expect(peek).toBeVisible();

    // Borderless Peek header: no "SIDE PEEK" dev label and no bottom border
    const peekHeader = page.getByTestId('peek-header');
    await expect(peekHeader).not.toContainText('SIDE PEEK');
    const headerBorderBottom = await peekHeader.evaluate(
      (el) => getComputedStyle(el).borderBottomWidth,
    );
    expect(headerBorderBottom).toBe('0px');
    await expect(page.getByTestId('peek-share-btn')).toBeVisible();
    await expect(page.getByTestId('peek-copy-link-btn')).toBeVisible();
    await expect(page.getByTestId('peek-favorite-btn')).toBeVisible();
    await expect(page.getByTestId('peek-more-btn')).toBeVisible();

    // Verify RowPropertyStack has no static "Linked references appear here." stub
    await expect(peek).not.toContainText('Linked references appear here.');

    // Type body text inside Side Peek editor
    const peekPm = peek.locator('.ProseMirror').first();
    await expect(peekPm).toBeVisible();
    await peekPm.click();
    await page.keyboard.type('Unique persistent body line 9942');
    await expect(peekPm).toContainText('Unique persistent body line 9942');

    // Close Peek and reopen the exact same row twice — body must NEVER duplicate or wipe
    await page.getByTestId('peek-close-btn').click();
    await expect(peek).toBeHidden();

    await firstTitleCell.hover();
    await openBtn.click();
    await expect(peek).toBeVisible();
    const bodyText1 = await peek.locator('.ProseMirror').first().innerText();
    expect(bodyText1.match(/Unique persistent body line 9942/g)?.length).toBe(1);

    await page.getByTestId('peek-close-btn').click();
    await firstTitleCell.hover();
    await openBtn.click();
    await expect(peek).toBeVisible();
    const bodyText2 = await peek.locator('.ProseMirror').first().innerText();
    expect(bodyText2.match(/Unique persistent body line 9942/g)?.length).toBe(1);
  });

  test('4x3 12-view Add View grid, full-property search + Escape, inline Filter/Sort pills, and 290px drill-down View settings', async ({
    page,
  }) => {
    await page.goto('/');
    const inlineDb = await insertInlineDatabase(page);

    // 4x3 Add View grid shows all 12 tiles including Dashboard & Custom + New data source
    await inlineDb.getByTestId('db-add-view-btn').click();
    const addViewPop = page.getByTestId('db-add-view-popover');
    await expect(addViewPop).toBeVisible();
    for (const viewType of [
      'table',
      'board',
      'gallery',
      'list',
      'chart',
      'dashboard',
      'timeline',
      'feed',
      'map',
      'calendar',
      'form',
      'custom',
    ]) {
      await expect(addViewPop.getByTestId(`db-create-view-${viewType}`)).toBeVisible();
    }
    await expect(addViewPop.getByTestId('db-new-data-source-btn')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(addViewPop).toBeHidden();

    // Full-property search matches non-title property values ("High" matches 2 seeded rows) and Escape closes cleanly
    await inlineDb.getByTestId('db-search-btn').click();
    const searchInput = inlineDb.getByTestId('db-search-input');
    await expect(searchInput).toBeVisible();
    await searchInput.fill('High');
    await expect(inlineDb.locator('[data-testid^="table-row-"]')).toHaveCount(2);
    await searchInput.press('Escape');
    await expect(searchInput).toBeHidden();
    await expect(inlineDb.locator('[data-testid^="table-row-"]')).toHaveCount(3);

    // Inline Filter Pill live edit + individual × remove
    await inlineDb.getByTestId('db-filter-btn').click();
    await expect(inlineDb.getByTestId('db-active-filter-bar')).toBeVisible();
    await inlineDb.getByTestId('db-inline-add-filter-btn').click();
    await page.locator('[data-testid^="db-quick-filter-prop-"]').first().click();

    await expect(inlineDb.getByTestId('db-filter-pill-0')).toBeVisible();
    await page.getByTestId('db-filter-pill-input-0').fill('Design');
    await expect(inlineDb.locator('[data-testid^="table-row-"]')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await inlineDb.getByTestId('db-filter-pill-remove-0').click();
    await expect(inlineDb.locator('[data-testid^="table-row-"]')).toHaveCount(3);

    // 290px drill-down View settings navigation (Root -> Layout -> Back -> Group)
    await inlineDb.getByTestId('db-settings-btn').click();
    const settings = page.getByTestId('db-settings-popover');
    await expect(settings).toBeVisible();
    const box = await settings.boundingBox();
    expect(box).not.toBeNull();
    expect(Math.abs(box!.width - 290)).toBeLessThanOrEqual(4);

    await settings.getByTestId('db-settings-nav-layout').click();
    await expect(settings.getByTestId('db-layout-switch-board')).toBeVisible();
    await settings.getByTestId('db-settings-back-btn').click();
    await expect(settings.getByTestId('db-settings-nav-group')).toBeVisible();
    await settings.getByTestId('db-settings-nav-group').click();
    await expect(settings.getByTestId('db-group-by-select')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();
  });

  test('Table column alignment, Column Header Menu CRUD, left-gutter bulk action bar, and portal DatePicker', async ({
    page,
  }) => {
    await page.goto('/');
    const inlineDb = await insertInlineDatabase(page);

    // Primary header & body column widths must match exactly (fixing the 240px vs 260px bug)
    const headerPrimary = inlineDb.locator('[data-testid^="table-header-"]').first();
    const bodyPrimary = inlineDb
      .locator('[data-testid^="table-row-"]')
      .first()
      .locator('[data-testid^="table-cell-"]')
      .first();
    const hBox = await headerPrimary.boundingBox();
    const bBox = await bodyPrimary.boundingBox();
    expect(hBox).not.toBeNull();
    expect(bBox).not.toBeNull();
    expect(Math.abs(hBox!.width - bBox!.width)).toBeLessThanOrEqual(1.5);

    // Left-gutter hover checkbox -> floating Multi-Select Bulk Action Bar
    const firstRow = inlineDb.locator('[data-testid^="table-row-"]').first();
    const secondRow = inlineDb.locator('[data-testid^="table-row-"]').nth(1);
    await firstRow.hover();
    await firstRow.locator('[data-testid^="table-select-row-"]').click();
    await secondRow.hover();
    await secondRow.locator('[data-testid^="table-select-row-"]').click();

    const bulkBar = inlineDb.getByTestId('table-bulk-bar');
    await expect(bulkBar).toBeVisible();
    await expect(bulkBar).toContainText('2 selected');
    await bulkBar.getByTestId('table-bulk-duplicate-btn').click();
    await expect(inlineDb.locator('[data-testid^="table-row-"]')).toHaveCount(5);

    // Column Header Menu: open on Priority column, duplicate it, verify new column appears
    const priorityHeader = inlineDb
      .locator('[data-testid^="table-header-"]', { hasText: 'Priority' })
      .first();
    await priorityHeader.click();
    const propMenu = page.getByTestId('property-menu-popover');
    await expect(propMenu).toBeVisible();
    await propMenu.getByTestId('property-menu-duplicate-btn').click();
    await expect(inlineDb).toContainText('Priority (copy)');

    // Portal DatePicker popover: End date toggle + Include time toggle
    const dateCell = inlineDb.locator('[data-testid^="cell-date-"]').first();
    await dateCell.click();
    const datePop = page.getByTestId('date-picker-popover');
    await expect(datePop).toBeVisible();
    await datePop.getByTestId('date-picker-end-toggle').click();
    await expect(datePop.getByTestId('date-picker-end-input')).toBeHidden();
    await datePop.getByTestId('date-picker-end-toggle').click();
    await expect(datePop.getByTestId('date-picker-end-input')).toBeVisible();
    await datePop.getByTestId('date-picker-time-toggle').click();
    await expect(datePop.getByTestId('date-picker-start-time')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(datePop).toBeHidden();
  });

  test('Calendar multi-day bars & No date tray, Timeline window nav & secondary cells, Chart drawer & Donut total, Map zoom & preview close, full-editor Template modal', async ({
    page,
  }) => {
    await page.goto('/');
    const inlineDb = await insertInlineDatabase(page);

    // Switch to Calendar: check red Today circle & collapsible No date tray button
    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-calendar').click();
    await expect(inlineDb.getByTestId('db-calendar-view')).toBeVisible();
    await expect(inlineDb.getByTestId('calendar-today-badge')).toBeVisible();
    await expect(inlineDb.getByTestId('calendar-nodate-toggle')).toBeVisible();

    // Switch to Timeline: check < Today > nav and secondary property cells in left pane
    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-timeline').click();
    await expect(inlineDb.getByTestId('db-timeline-view')).toBeVisible();
    await expect(inlineDb.getByTestId('timeline-prev-btn')).toBeVisible();
    await expect(inlineDb.getByTestId('timeline-today-btn')).toBeVisible();
    await expect(inlineDb.getByTestId('timeline-next-btn')).toBeVisible();
    await expect(
      inlineDb.locator('[data-testid^="timeline-secondary-cell-"]').first(),
    ).toBeVisible();

    // Switch to Chart: config panel hidden by default, Edit chart opens drawer, Donut shows center total
    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-chart').click();
    await expect(inlineDb.getByTestId('db-chart-view')).toBeVisible();
    await expect(inlineDb.getByTestId('chart-config-panel')).toBeHidden();
    await inlineDb.getByTestId('chart-customize-btn').click();
    await expect(inlineDb.getByTestId('chart-config-panel')).toBeVisible();
    await inlineDb.getByTestId('chart-type-donut').click();
    await expect(inlineDb.getByTestId('chart-donut-total')).toBeVisible();

    // Switch to Map: add Place property, set a coordinate on row 0, verify zoom stays zoomed & pin preview closes with ×
    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-map').click();
    await expect(inlineDb.getByTestId('db-map-view')).toBeVisible();
    const addPlaceBtn = inlineDb.getByTestId('map-add-place-prop-btn');
    if (await addPlaceBtn.isVisible()) {
      await addPlaceBtn.click();
    }
    // Populate one Place coordinate in Table view so Map has a live marker
    await inlineDb.locator('[data-testid^="db-view-tab-"]').first().click();
    await inlineDb.locator('[data-testid^="cell-place-"]').first().click();
    await page.getByTestId('place-name-input').fill('Tokyo');
    await page.getByTestId('place-lat-input').fill('35.6762');
    await page.getByTestId('place-lng-input').fill('139.6503');
    await page.getByTestId('place-save-btn').click();
    const mapTab = inlineDb.locator('[data-testid="db-view-tab-map"]').first();
    if (await mapTab.isVisible().catch(() => false)) {
      await mapTab.click();
    } else {
      await inlineDb.getByTestId('db-view-tabs-overflow-btn').click();
      await page
        .getByTestId('db-view-overflow-popover')
        .getByRole('button', { name: /Map/i })
        .first()
        .click();
    }
    await expect(inlineDb.getByTestId('db-map-view')).toBeVisible();

    const zoomBefore = (await inlineDb.getByTestId('map-zoom-level').innerText()).trim();
    await inlineDb.getByTestId('map-zoom-in').click();
    await expect(inlineDb.getByTestId('map-zoom-level')).not.toHaveText(zoomBefore);
    const zoomAfter = (await inlineDb.getByTestId('map-zoom-level').innerText()).trim();
    // Wait a tick to ensure fitBounds does NOT snap zoom back
    await page.waitForTimeout(250);
    await expect(inlineDb.getByTestId('map-zoom-level')).toHaveText(zoomAfter);

    const pin = inlineDb.locator('[data-testid^="map-marker-"]').first();
    await expect(pin).toBeVisible();
    await pin.click();
    await expect(inlineDb.getByTestId('map-pin-preview')).toBeVisible();
    await expect(page.getByTestId('peek-container')).toBeHidden();
    await inlineDb.getByTestId('map-pin-preview-close').click();
    await expect(inlineDb.getByTestId('map-pin-preview')).toBeHidden();

    // Full-editor TemplateEditorModal: blue "You're editing a template in ..." banner + real ProseMirror editor
    await inlineDb.getByTestId('db-new-template-dropdown-btn').click();
    await page.getByTestId('db-new-template-btn').click();
    const tplModal = page.getByTestId('template-editor-modal');
    await expect(tplModal).toBeVisible();
    await expect(tplModal.getByTestId('template-editing-banner')).toContainText(
      "You're editing a template in",
    );
    const tplPm = tplModal.locator('[data-testid="template-body-editor"] .ProseMirror');
    await expect(tplPm).toBeVisible();
    await page.keyboard.press('Escape');
  });
});
