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

test.describe('P-M03-05 — Gallery, Calendar & Timeline Views + Row Pages & Templates', () => {
  test('Gallery view: responsive card sizes, card preview modes, fit-image toggle & cover reposition', async ({
    page,
  }) => {
    await page.goto('/');
    const inlineDb = await insertInlineDatabase(page);

    // Switch to Gallery view
    await inlineDb.getByTestId('db-view-tab-gallery').click();
    const gallery = inlineDb.getByTestId('db-gallery-view');
    await expect(gallery).toBeVisible();
    await expect(gallery).toHaveAttribute('data-card-preview', 'page_cover');
    await expect(gallery).toHaveAttribute('data-card-size', 'medium');
    await expect(gallery).toHaveAttribute('data-fit-image', 'false');

    // Reposition cover on first card ("Design system tokens")
    const firstCard = gallery.locator('[data-testid^="gallery-card-"]').first();
    const firstPreview = firstCard.locator('[data-testid^="gallery-card-preview-"]').first();
    await expect(firstPreview).toHaveAttribute('data-cover-position', '50');

    await firstCard.hover();
    const repositionBtn = firstCard.locator('[data-testid^="gallery-reposition-btn-"]');
    await expect(repositionBtn).toBeVisible();
    await repositionBtn.click();

    const slider = firstCard.locator('[data-testid^="gallery-reposition-slider-"]');
    await slider.fill('80');
    await firstCard.locator('[data-testid^="gallery-reposition-save-"]').click();
    await expect(firstPreview).toHaveAttribute('data-cover-position', '80');

    // Open Settings -> Layout: toggle Fit image, switch Card Size -> Large, switch Card Preview -> Page content -> Files -> None
    await inlineDb.getByTestId('db-settings-btn').click();
    await page.getByTestId('db-settings-nav-layout').click();
    await page.getByTestId('db-fit-image-toggle').click();
    await page.getByTestId('db-card-size-select').click();
    await page.getByTestId('db-card-size-select-option-large').click();
    await expect(gallery).toHaveAttribute('data-fit-image', 'true');
    await expect(gallery).toHaveAttribute('data-card-size', 'large');

    await page.getByTestId('db-card-preview-select').click();
    await page.getByTestId('db-card-preview-select-option-page_content').click();
    await expect(gallery).toHaveAttribute('data-card-preview', 'page_content');
    await expect(
      gallery.locator('[data-testid^="gallery-content-preview-"]').first(),
    ).toContainText('Audit light and dark mode palette variables');

    await page.getByTestId('db-card-preview-select').click();
    await page.getByTestId('db-card-preview-select-option-files').click();
    await expect(gallery).toHaveAttribute('data-card-preview', 'files');

    await page.getByTestId('db-card-preview-select').click();
    await page.getByTestId('db-card-preview-select-option-none').click();
    await expect(gallery).toHaveAttribute('data-card-preview', 'none');
    await expect(gallery.locator('[data-testid^="gallery-card-preview-"]')).toHaveCount(0);
  });

  test('Calendar view: drag-reschedule, click + on day cell, Month/Week toggle, Today jump & start-of-week preference', async ({
    page,
  }) => {
    await page.goto('/');
    const inlineDb = await insertInlineDatabase(page);

    // Switch to Calendar view
    await inlineDb.getByTestId('db-view-tab-calendar').click();
    const calendar = inlineDb.getByTestId('db-calendar-view');
    await expect(calendar).toBeVisible();
    await expect(calendar).toHaveAttribute('data-calendar-mode', 'month');
    await expect(calendar).toHaveAttribute('data-start-of-week', 'monday');
    await expect(
      calendar.getByTestId('calendar-weekday-headers').locator('> div').first(),
    ).toHaveText('Mon');

    // Drag card "Design system tokens" from 2026-12-20 -> 2026-12-24
    const sourceCell = calendar.getByTestId('calendar-cell-2026-12-20');
    const targetCell = calendar.getByTestId('calendar-cell-2026-12-24');
    const card = sourceCell.locator('[data-testid^="calendar-card-"]', {
      hasText: 'Design system tokens',
    });
    await expect(card).toBeVisible();
    await targetCell.scrollIntoViewIfNeeded();
    await card.dragTo(targetCell);

    await expect(
      targetCell.locator('[data-testid^="calendar-card-"]', { hasText: 'Design system tokens' }),
    ).toBeVisible();
    await expect(
      sourceCell.locator('[data-testid^="calendar-card-"]', { hasText: 'Design system tokens' }),
    ).toHaveCount(0);

    // Click `+` on day cell 2026-12-15 -> creates a new row prefilled with 2026-12-15
    const dec15Cell = calendar.getByTestId('calendar-cell-2026-12-15');
    await dec15Cell.hover();
    await calendar.getByTestId('calendar-add-2026-12-15').click();
    await expect(dec15Cell.locator('[data-testid^="calendar-card-"]')).toHaveCount(1);

    // Switch to Week mode and click Today
    await calendar.getByTestId('calendar-mode-week').click();
    await expect(calendar).toHaveAttribute('data-calendar-mode', 'week');
    await calendar.getByTestId('calendar-today-btn').click();
    await expect(calendar.locator('[data-is-today="true"]')).toHaveCount(1);

    // Change Start-of-Week preference to Sunday via Settings modal -> Calendar respects it immediately
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('pref-start-of-week').click();
    await expect(page.getByTestId('pref-start-of-week')).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');
    await expect(calendar).toHaveAttribute('data-start-of-week', 'sunday');
    await expect(
      calendar.getByTestId('calendar-weekday-headers').locator('> div').first(),
    ).toHaveText('Sun');
  });

  test('Timeline view: 7 zoom scales, optional left table pane, Today line & draggable bar end-date resize', async ({
    page,
  }) => {
    await page.goto('/');
    const inlineDb = await insertInlineDatabase(page);

    // Switch to Timeline view
    await inlineDb.getByTestId('db-view-tab-timeline').click();
    const timeline = inlineDb.getByTestId('db-timeline-view');
    await expect(timeline).toBeVisible();
    await expect(timeline.getByTestId('timeline-today-line')).toBeVisible();
    await expect(timeline.getByTestId('timeline-dependencies-layer')).toBeAttached();
    await expect(timeline.getByTestId('timeline-table-pane')).toBeVisible();

    // Toggle optional left table pane off and back on
    await timeline.getByTestId('timeline-toggle-table-btn').click();
    await expect(timeline.getByTestId('timeline-table-pane')).toHaveCount(0);
    await timeline.getByTestId('timeline-toggle-table-btn').click();
    await expect(timeline.getByTestId('timeline-table-pane')).toBeVisible();

    // Verify all 7 zoom scales are selectable via @yesson/ui Select
    const scaleSelect = timeline.getByTestId('timeline-scale-select');
    for (const scale of ['hours', 'day', 'week', 'biweek', 'month', 'quarter', 'year']) {
      await scaleSelect.click();
      await page.getByTestId(`timeline-scale-select-option-${scale}`).click();
      await expect(timeline).toHaveAttribute('data-timeline-scale', scale);
    }

    // Set scale to Day (48px/day) and resize first bar's end handle right by +144px (+3 days)
    await scaleSelect.click();
    await page.getByTestId('timeline-scale-select-option-day').click();
    const firstBar = timeline.locator('[data-testid^="timeline-bar-"]').first();
    const initialEnd = await firstBar.getAttribute('data-end-date');
    expect(initialEnd).toBe('2026-12-23');

    const endHandle = firstBar.locator('[data-testid^="timeline-handle-end-"]');
    await endHandle.scrollIntoViewIfNeeded();
    const box = await endHandle.boundingBox();
    expect(box).toBeTruthy();

    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width / 2 + 144, box!.y + box!.height / 2, { steps: 6 });
    await page.mouse.up();

    await expect(firstBar).toHaveAttribute('data-end-date', '2026-12-26');
  });

  test('Row pages (Side Peek property stack + hide/show) & Database Templates (create, set default, instantiate)', async ({
    page,
  }) => {
    await page.goto('/');
    const inlineDb = await insertInlineDatabase(page);

    // 1. Open New ▾ templates dropdown and create a new default template "Sprint Spec"
    await inlineDb.getByTestId('db-new-template-dropdown-btn').click();
    await expect(page.getByTestId('db-templates-dropdown')).toBeVisible();
    await page.getByTestId('db-new-template-btn').click();

    const tmplModal = page.getByTestId('template-editor-modal');
    await expect(tmplModal).toBeVisible();
    await expect(tmplModal.getByTestId('template-editing-banner')).toContainText(
      "You're editing a template in",
    );
    await tmplModal.getByTestId('template-name-input').fill('Sprint Spec');

    // Fill body blocks inside the embedded full PageEditor
    const tmplPm = tmplModal.locator('[data-testid="yesson-template-editor"] .ProseMirror');
    await expect(tmplPm).toBeVisible();
    await tmplPm.click();
    await page.keyboard.type('Overview');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Acceptance criteria go here.');

    // Set as default template for all views and save
    await tmplModal.getByTestId('template-set-default-checkbox').check();
    await tmplModal.getByTestId('template-save-btn').click();
    await expect(tmplModal).toHaveCount(0);

    // 2. Click primary `New` button -> instantiates default template "Sprint Spec"
    // Per BUG-010, creating a row focuses its title input; verify value then commit edit mode
    const initialRows = await inlineDb.locator('[data-testid^="table-row-"]').count();
    await inlineDb.getByTestId('db-new-row-btn').click();
    await expect(inlineDb.locator('[data-testid^="table-row-"]')).toHaveCount(initialRows + 1);
    const newRow = inlineDb.locator('[data-testid^="table-row-"]').last();
    const newRowTitleInput = newRow.locator('input[type="text"], input:not([type])').first();
    if (await newRowTitleInput.isVisible()) {
      await expect(newRowTitleInput).toHaveValue('Sprint Spec');
      await newRowTitleInput.press('Escape');
    }
    await expect(newRow).toContainText('Sprint Spec');

    // 3. Open the new row in Side Peek -> verify Row Property Stack + Yjs body blocks from template
    const titleCell = newRow.locator('[data-testid^="table-cell-"]').first();
    await titleCell.hover();
    await titleCell.locator('[data-testid^="open-row-btn-"]').click();
    const peek = page.getByTestId('peek-container');
    await expect(peek).toBeVisible();

    const propStack = peek.getByTestId('row-property-stack');
    await expect(propStack).toBeVisible();

    // Template body blocks were populated into the row's Yjs editor
    const peekEditor = peek.getByTestId('yesson-editor-peek');
    await expect(peekEditor).toContainText('Overview');
    await expect(peekEditor).toContainText('Acceptance criteria go here.');

    // 4. Per-property visibility in Row Property Stack: hide "Points" -> collapses under hidden toggle
    const pointsPropRow = propStack.getByTestId('row-prop-item-points');
    await expect(pointsPropRow).toBeVisible();
    await pointsPropRow.hover();
    await propStack.getByTestId('row-prop-vis-btn-points').click();
    await page.getByTestId('row-prop-vis-opt-always_hide').click();

    await expect(propStack.getByTestId('row-hidden-props-toggle')).toBeVisible();
    await expect(propStack.getByTestId('row-prop-item-points')).toHaveCount(0);

    // Expand hidden properties -> Points reappears
    await propStack.getByTestId('row-hidden-props-toggle').click();
    await expect(propStack.getByTestId('row-prop-item-points')).toBeVisible();
  });
});
