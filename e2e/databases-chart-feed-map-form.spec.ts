import { expect, type Page, test } from '@playwright/test';

async function insertSlashBlock(page: Page, query: string, optionId: string) {
  const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
  const lastParagraph = pm.locator('> p').last();
  await lastParagraph.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type(`/${query}`, { delay: 15 });
  const option = page.getByTestId(`slash-option-${optionId}`);
  await expect(option).toBeVisible();
  await option.click();
}

test.describe('P-M06-01 — Chart, Feed, Map & Form Database Views', () => {
  test('Chart View: Vertical Bar, Horizontal Bar, Line, Donut, aggregations, palettes, labels & linked-view embedding', async ({
    page,
  }) => {
    await page.goto('/');
    await insertSlashBlock(page, 'database', 'database_inline');
    const inlineDb = page.locator('[data-db-mode="inline"]').first();
    await expect(inlineDb).toBeVisible();
    const collectionId = await inlineDb.getAttribute('data-collection-id');
    expect(collectionId).toBeTruthy();

    // Add a Chart view
    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-chart').click();
    await expect(inlineDb.getByTestId('db-chart-view')).toBeVisible();
    await expect(inlineDb.getByTestId('chart-canvas')).toHaveAttribute(
      'data-chart-type',
      'vertical_bar',
    );
    // Config drawer is hidden by default -> click Edit chart to open it
    await expect(inlineDb.getByTestId('chart-config-panel')).toHaveCount(0);
    await inlineDb.getByTestId('chart-customize-btn').click();
    await expect(inlineDb.getByTestId('chart-config-panel')).toBeVisible();

    // Switch aggregation to Sum, palette to Ocean, enable data labels, set custom X label
    await inlineDb.getByTestId('chart-aggregation-select').click();
    await page.getByTestId('chart-aggregation-select-option-sum').click();
    await inlineDb.getByTestId('chart-palette-select').click();
    await page.getByTestId('chart-palette-select-option-ocean').click();
    await inlineDb.getByTestId('chart-show-data-labels').click();
    await inlineDb.getByTestId('chart-x-label-input').fill('Workflow Stage');
    await expect(inlineDb.getByTestId('chart-canvas')).toHaveAttribute(
      'data-chart-palette',
      'ocean',
    );

    // Switch through Horizontal Bar, Line, and Donut charts
    await inlineDb.getByTestId('chart-type-horizontal_bar').click();
    await expect(inlineDb.getByTestId('chart-canvas')).toHaveAttribute(
      'data-chart-type',
      'horizontal_bar',
    );
    await inlineDb.getByTestId('chart-type-line').click();
    await expect(inlineDb.getByTestId('chart-canvas')).toHaveAttribute('data-chart-type', 'line');
    await inlineDb.getByTestId('chart-type-donut').click();
    await expect(inlineDb.getByTestId('chart-canvas')).toHaveAttribute('data-chart-type', 'donut');
    await expect(inlineDb.getByTestId('chart-donut-total')).toBeVisible();

    // Embed as a Linked View and switch it to Chart independently
    await insertSlashBlock(page, 'linked', 'linked_database');
    await page.getByTestId(`pick-linked-source-${collectionId}`).click();
    const linkedDb = page.locator(`[data-db-mode="linked"][data-collection-id="${collectionId}"]`);
    await expect(linkedDb).toBeVisible();
    await linkedDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-chart').click();
    await expect(linkedDb.getByTestId('db-chart-view')).toBeVisible();
  });

  test('Feed View: chronological stream with author, timestamps, snippet preview & inline quick-create', async ({
    page,
  }) => {
    await page.goto('/');
    await insertSlashBlock(page, 'database', 'database_inline');
    const inlineDb = page.locator('[data-db-mode="inline"]').first();
    await expect(inlineDb).toBeVisible();

    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-feed').click();
    await expect(inlineDb.getByTestId('db-feed-view')).toBeVisible();

    // Existing rows render with author & timestamp
    const initialCards = inlineDb.locator('[data-testid^="feed-card-"]');
    await expect(initialCards).toHaveCount(3);
    await expect(inlineDb.locator('[data-testid^="feed-author-"]').first()).toBeVisible();
    await expect(inlineDb.locator('[data-testid^="feed-timestamp-"]').first()).toBeVisible();

    // Quick-create a new feed entry with title + body snippet
    await inlineDb.getByTestId('feed-quick-create-title').fill('Weekly Architecture Update');
    await inlineDb
      .getByTestId('feed-quick-create-body')
      .fill('Shipped Chart, Feed, Map, and Form database views with zero AI/pricing gates.');
    await inlineDb.getByTestId('feed-quick-create-submit').click();

    await expect(initialCards).toHaveCount(4);
    await expect(inlineDb.getByTestId('db-feed-view')).toContainText('Weekly Architecture Update');
    await expect(inlineDb.getByTestId('db-feed-view')).toContainText(
      'Shipped Chart, Feed, Map, and Form database views',
    );
  });

  test('Map View: Place coordinates, clustered markers & side-peek click preview', async ({
    page,
  }) => {
    await page.goto('/');
    await insertSlashBlock(page, 'database', 'database_inline');
    const inlineDb = page.locator('[data-db-mode="inline"]').first();
    await expect(inlineDb).toBeVisible();

    // Add Map View -> click 1-click "Add Place property"
    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-map').click();
    await expect(inlineDb.getByTestId('db-map-view')).toBeVisible();
    await inlineDb.getByTestId('map-add-place-prop-btn').click();
    await expect(inlineDb.getByTestId('map-pin-count')).toContainText('0 plotted');

    // Switch back to Table view and add coordinates to 3 rows (2 close in SF Bay Area -> cluster, 1 in Tokyo)
    await inlineDb.locator('[data-testid^="db-view-tab-"]').first().click();
    const placeCells = inlineDb.locator('[data-testid^="cell-place-"]');
    await expect(placeCells).toHaveCount(3);

    const coords = [
      { name: 'San Francisco', lat: '37.7749', lng: '-122.4194' },
      { name: 'Oakland', lat: '37.8044', lng: '-122.2712' },
      { name: 'Tokyo', lat: '35.6762', lng: '139.6503' },
    ];
    for (let i = 0; i < coords.length; i++) {
      await placeCells.nth(i).click();
      await page.getByTestId('place-name-input').fill(coords[i]!.name);
      await page.getByTestId('place-lat-input').fill(coords[i]!.lat);
      await page.getByTestId('place-lng-input').fill(coords[i]!.lng);
      await page.getByTestId('place-save-btn').click();
    }

    // Switch back to Map View -> verify 3 plotted pins & cluster of 2
    await inlineDb.locator('[data-testid^="db-view-tab-"]').last().click();
    await expect(inlineDb.getByTestId('map-pin-count')).toContainText('3 plotted');
    const clusterBadge = inlineDb.getByTestId('map-cluster-2');
    await expect(clusterBadge).toBeVisible();

    // Disable clustering and click the Tokyo pin -> opens preview card, then Open page -> Side Peek!
    await inlineDb.getByTestId('map-cluster-toggle').click();
    const tokyoPin = inlineDb.locator('[data-testid^="map-marker-"]').last();
    await expect(tokyoPin).toBeVisible();
    await tokyoPin.click();

    await expect(inlineDb.getByTestId('map-pin-preview')).toBeVisible();
    await inlineDb.getByTestId('map-pin-preview-open').click();
    await expect(page.getByTestId('peek-container')).toBeVisible();
  });

  test('Form View: question builder, shareable form URL, required validation & row creation', async ({
    page,
  }) => {
    await page.goto('/');
    await insertSlashBlock(page, 'database', 'database_inline');
    const inlineDb = page.locator('[data-db-mode="inline"]').first();
    await expect(inlineDb).toBeVisible();

    // Add Form View
    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-form').click();
    await expect(inlineDb.getByTestId('db-form-view')).toBeVisible();

    // Customize form title & confirmation message
    await inlineDb.getByTestId('form-builder-title').fill('Bug Triage Intake');
    await inlineDb
      .getByTestId('form-confirmation-input')
      .fill('Thanks! Bug report logged into Yesson.');

    // Open shareable standalone Form URL
    await inlineDb.getByTestId('form-open-share-url-btn').click();
    await expect(page.getByTestId('standalone-form-page')).toBeVisible();
    await expect(page.getByTestId('form-runner-title')).toHaveText('Bug Triage Intake');

    // Submit empty -> required validation error on primary Name field
    await page.getByTestId('form-submit-btn').click();
    await expect(page.locator('[data-testid^="form-error-"]').first()).toContainText('required');

    // Fill out Title, select dropdown, number, date, checkbox and submit
    const formInputs = page.locator('[data-testid^="form-input-"]');
    await formInputs.first().fill('Crash on offline reconnect');

    const selectTrigger = page
      .locator('button[role="combobox"][data-testid^="form-input-"]')
      .first();
    if ((await selectTrigger.count()) > 0) {
      await selectTrigger.click();
      await page.getByRole('option').first().click();
    }
    const checkboxEl = page.locator('input[type="checkbox"][data-testid^="form-input-"]').first();
    if ((await checkboxEl.count()) > 0) {
      await checkboxEl.check();
    }
    const dateEl = page.locator('input[type="date"][data-testid^="form-input-"]').first();
    if ((await dateEl.count()) > 0) {
      await dateEl.fill('2026-12-20');
    }

    await page.getByTestId('form-submit-btn').click();
    await expect(page.getByTestId('form-confirmation-view')).toBeVisible();
    await expect(page.getByTestId('form-confirmation-message')).toHaveText(
      'Thanks! Bug report logged into Yesson.',
    );

    // Return to workspace and verify the submitted row exists in Table View
    await page.getByTestId('standalone-form-back-btn').click();
    const inlineDbAfter = page.locator('[data-db-mode="inline"]').first();
    await inlineDbAfter.locator('[data-testid^="db-view-tab-"]').first().click();
    await expect(inlineDbAfter).toContainText('Crash on offline reconnect');
  });
});
