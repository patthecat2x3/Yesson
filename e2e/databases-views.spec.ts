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

test.describe('P-M03-04 — Table, Board & List Views + Inline & Linked Databases', () => {
  test('inline database & linked view stay live-synced across edits, with multi-view tab management and zero AI/billing chrome', async ({
    page,
  }) => {
    await page.goto('/');

    // 1. Insert /database - inline
    await insertSlashBlock(page, 'database', 'database_inline');
    const inlineDb = page.locator('[data-db-mode="inline"]').first();
    await expect(inlineDb).toBeVisible();
    const collectionId = await inlineDb.getAttribute('data-collection-id');
    expect(collectionId).toBeTruthy();

    // Rename the inline database so we can pick it cleanly
    const titleInput = inlineDb.getByTestId('database-title-input');
    await titleInput.fill('Sprint Tracker');

    // Verify zero AI/billing elements in database UI (R1)
    const dbText = await inlineDb.innerText();
    expect(dbText).not.toMatch(/\bAI\b|Ask AI|Upgrade|Billing|Subscribe|Pricing/i);

    // 2. Insert /linked view of database and bind it to the inline database
    await insertSlashBlock(page, 'linked', 'linked_database');
    const picker = page.getByTestId('linked-db-source-picker');
    await expect(picker).toBeVisible();
    await page.getByTestId(`pick-linked-source-${collectionId}`).click();

    const linkedDb = page.locator(`[data-db-mode="linked"][data-collection-id="${collectionId}"]`);
    await expect(linkedDb).toBeVisible();
    await expect(linkedDb.getByTestId('linked-db-badge')).toBeVisible();

    // 3. Add a new row in the inline database -> verify linked view updates live!
    const initialRowCount = await linkedDb.locator('[data-testid^="table-row-"]').count();
    await inlineDb.getByTestId('table-new-row-btn').click();
    await expect(linkedDb.locator('[data-testid^="table-row-"]')).toHaveCount(initialRowCount + 1);

    // Edit the newly added row's title in inline DB -> verify it appears live in linked DB
    const lastInlineRow = inlineDb.locator('[data-testid^="table-row-"]').last();
    const firstTitleCell = lastInlineRow.locator('[data-testid^="table-cell-"]').first();
    await firstTitleCell.click();
    const titleCellInput = firstTitleCell.locator('input').first();
    await titleCellInput.fill('Live Synced Row');
    await titleCellInput.press('Enter');
    await expect(linkedDb).toContainText('Live Synced Row');

    // 4. Multi-view tabs: duplicate a view and delete it
    await inlineDb.getByTestId('db-view-tab-menu-btn').click();
    await page.getByTestId('db-view-duplicate-btn').click();
    await expect(inlineDb.getByTestId('db-view-tabs')).toContainText('Table (Copy)');
    await inlineDb.getByTestId('db-view-tab-menu-btn').click();
    await page.getByTestId('db-view-delete-btn').click();
    await expect(inlineDb.getByTestId('db-view-tabs')).not.toContainText('Table (Copy)');
  });

  test('Table view: inline cell editing, footer calculations (Sum/Average/Count), wrap toggle, keyboard nav & Formula 2.0 editor popover', async ({
    page,
  }) => {
    await page.goto('/');
    await insertSlashBlock(page, 'database', 'database_inline');
    const inlineDb = page.locator('[data-db-mode="inline"]').first();
    await expect(inlineDb).toBeVisible();

    // Initial Points are 5 + 8 + 3 = 16 (Sum calculation is active on Points column)
    const calcValues = inlineDb.locator('[data-testid^="footer-calc-value-"]');
    await expect(calcValues.first()).toHaveText('16');

    // Edit first row's Points from 5 -> 15 and verify Sum updates to 26 AND Formula Score updates 50 -> 150
    const firstRow = inlineDb.locator('[data-testid^="table-row-"]').first();
    // Points is column index 4 (Name=0, Status=1, Priority=2, Tags=3, Points=4)
    const pointsCell = firstRow.getByTestId('table-cell-0-4');
    await pointsCell.click();
    const numInput = pointsCell.locator('input[type="number"]');
    await numInput.fill('15');
    await numInput.press('Enter');

    await expect(calcValues.first()).toHaveText('26');
    // Score (Formula 2.0: prop("Points") * 10) is column index 8
    const formulaCell = firstRow.getByTestId('table-cell-0-8');
    await expect(formulaCell).toContainText('150');

    // Change Points footer calculation from Sum -> Average (26 / 3 = 8.67)
    await inlineDb.getByTestId('footer-calc-trigger-points').click();
    await page.getByTestId('footer-calc-opt-average').click();
    await expect(calcValues.first()).toHaveText('8.67');

    // Keyboard cell navigation: focus cell (0,0) -> ArrowRight -> (0,1) -> ArrowDown -> (1,1)
    const cell00 = inlineDb.getByTestId('table-cell-0-0');
    await cell00.focus();
    await page.keyboard.press('ArrowRight');
    await expect(inlineDb.getByTestId('table-cell-0-1')).toHaveAttribute('data-focused', 'true');
    await page.keyboard.press('ArrowDown');
    await expect(inlineDb.getByTestId('table-cell-1-1')).toHaveAttribute('data-focused', 'true');

    // Toggle Wrap cells in drill-down view settings -> Layout
    await inlineDb.getByTestId('db-settings-btn').click();
    await page.getByTestId('db-settings-nav-layout').click();
    await page.getByTestId('db-wrap-cells-toggle').click();
    await page.keyboard.press('Escape');

    // Formula 2.0 Editor Popover: live syntax error diagnostics + live preview + save
    await formulaCell.locator('button').click();
    const formulaModal = page.getByTestId('formula-editor-popover');
    await expect(formulaModal).toBeVisible();
    const exprInput = page.getByTestId('formula-expression-input');

    // Type invalid syntax -> live error banner appears and Done is disabled
    await exprInput.fill('prop("Points") +');
    await expect(page.getByTestId('formula-error-banner')).toBeVisible();
    await expect(page.getByTestId('formula-save-btn')).toBeDisabled();

    // Type valid Formula 2.0 expression -> live preview updates (15 * 2 = 30) and save updates table
    await exprInput.fill('prop("Points") * 2');
    await expect(page.getByTestId('formula-preview-value')).toHaveText('30');
    await page.getByTestId('formula-save-btn').click();
    await expect(formulaCell).toContainText('30');
  });

  test('Board view: drag-and-drop across columns auto-updates Status property + sub-group swimlanes + List view', async ({
    page,
  }) => {
    await page.goto('/');
    await insertSlashBlock(page, 'database', 'database_inline');
    const inlineDb = page.locator('[data-db-mode="inline"]').first();
    await expect(inlineDb).toBeVisible();

    // Switch to Board view
    await inlineDb.getByTestId('db-view-tab-board').click();
    await expect(inlineDb.getByTestId('db-board-view')).toBeVisible();

    const notStartedCol = inlineDb.getByTestId('board-column-not-started');
    const doneCol = inlineDb.getByTestId('board-column-done');
    await expect(inlineDb.getByTestId('board-col-summary-not-started')).toHaveText('1');
    await expect(inlineDb.getByTestId('board-col-summary-done')).toHaveText('1');

    // Drag card from "Not started" to "Done"
    const card = notStartedCol.locator('[data-testid^="board-card-"]').first();
    await card.dragTo(doneCol, { targetPosition: { x: 24, y: 80 } });

    // Column counts auto-update: Not started = 0, Done = 2
    await expect(inlineDb.getByTestId('board-col-summary-not-started')).toHaveText('0');
    await expect(inlineDb.getByTestId('board-col-summary-done')).toHaveText('2');

    // Enable Sub-group swimlanes by Priority via drill-down View settings -> Group
    await inlineDb.getByTestId('db-settings-btn').click();
    await page.getByTestId('db-settings-nav-group').click();
    await page.getByTestId('db-sub-group-by-select').click();
    await page.getByRole('option', { name: 'Priority' }).click();
    await page.keyboard.press('Escape');
    await expect(inlineDb.getByTestId('board-swimlane-high')).toBeVisible();
    await expect(inlineDb.getByTestId('board-swimlane-low')).toBeVisible();

    // Switch to List view and verify compact rows with right-aligned properties
    await inlineDb.getByTestId('db-view-tab-list').click();
    await expect(inlineDb.getByTestId('db-list-view')).toBeVisible();
    await expect(inlineDb.locator('[data-testid^="list-row-"]')).toHaveCount(3);
  });

  test('Advanced nested AND/OR filter groups modal & /database - full page creation', async ({
    page,
  }) => {
    await page.goto('/');
    await insertSlashBlock(page, 'database', 'database_full_page');

    const fullDb = page.locator('[data-db-mode="full-page"]').first();
    await expect(fullDb).toBeVisible();
    await expect(fullDb.locator('[data-testid^="table-row-"]')).toHaveCount(3);

    // Open Advanced Filter Modal
    await fullDb.getByTestId('db-filter-btn').click();
    await fullDb.getByTestId('db-open-advanced-filter-btn').click();
    const modal = page.getByTestId('advanced-filter-modal');
    await expect(modal).toBeVisible();

    // Set root combinator to OR:
    // Rule 0: Done == true (matches "Formula 2.0 integration")
    // Nested Group 1 (AND): Priority == High AND Points >= 8 (matches "Virtualized table engine")
    await page.getByTestId('filter-combinator-root').selectOption('or');
    const propSelect0 = page.getByTestId('filter-prop-root-0');
    const doneVal = await propSelect0.locator('option', { hasText: 'Done' }).getAttribute('value');
    await propSelect0.selectOption(doneVal!);
    await page.getByTestId('filter-val-root-0').selectOption('true');

    // Add nested group
    await page.getByTestId('filter-add-group-root').click();
    await page.getByTestId('filter-combinator-root-1').selectOption('and');

    const nestedProp0 = page.getByTestId('filter-prop-root-1-0');
    const prioVal = await nestedProp0
      .locator('option', { hasText: 'Priority' })
      .getAttribute('value');
    await nestedProp0.selectOption(prioVal!);
    const highOptVal = await page
      .getByTestId('filter-val-root-1-0')
      .locator('option', { hasText: 'High' })
      .getAttribute('value');
    await page.getByTestId('filter-val-root-1-0').selectOption(highOptVal!);

    await page.getByTestId('filter-add-rule-root-1').click();
    const nestedProp1 = page.getByTestId('filter-prop-root-1-1');
    const ptsVal = await nestedProp1.locator('option', { hasText: 'Points' }).getAttribute('value');
    await nestedProp1.selectOption(ptsVal!);
    await page.getByTestId('filter-op-root-1-1').selectOption('greater_than_or_equal_to');
    await page.getByTestId('filter-val-root-1-1').fill('8');

    await page.getByTestId('filter-apply-btn').click();

    // Should match exactly 2 rows ("Virtualized table engine" and "Formula 2.0 integration")
    await expect(fullDb.locator('[data-testid^="table-row-"]')).toHaveCount(2);
    await expect(fullDb).toContainText('Virtualized table engine');
    await expect(fullDb).toContainText('Formula 2.0 integration');
    await expect(fullDb).not.toContainText('Design system tokens');
  });
});
