import { expect, test } from '@playwright/test';

test.describe('P-M01-03 — Block Ergonomics, Slash Menu & Advanced Layout Blocks', () => {
  test('supports gutter + (below & Alt+click above), drag-to-reorder, and block action menu', async ({
    page,
  }) => {
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();
    await editor.click();

    await page.keyboard.type('Alpha block');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Beta block');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Gamma block');

    const blocks = editor.locator('> p[data-block-id]');
    await expect(blocks).toHaveCount(3);

    // Hover Beta block to reveal gutter + and ⋮⋮
    await blocks.nth(1).hover();
    const gutterPlus = page.getByTestId('block-gutter-plus');
    await expect(gutterPlus).toBeVisible();

    // Alt+click `+` inserts a new block ABOVE Beta
    await gutterPlus.click({ modifiers: ['Alt'] });
    await page.keyboard.type('Inserted above Beta');
    await expect(editor.locator('> p[data-block-id]').nth(1)).toHaveText('Inserted above Beta');

    // Drag Gamma (last block) above Alpha (first block) via ⋮⋮ drag handle
    const gammaBlock = editor.locator('> p[data-block-id]').last();
    const alphaBlock = editor.locator('> p[data-block-id]').first();
    await gammaBlock.hover();
    const dragBtn = page.getByTestId('block-gutter-drag');
    const dragBox = await dragBtn.boundingBox();
    const alphaBox = await alphaBlock.boundingBox();
    expect(dragBox).not.toBeNull();
    expect(alphaBox).not.toBeNull();

    await page.mouse.move(dragBox!.x + dragBox!.width / 2, dragBox!.y + dragBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(alphaBox!.x + alphaBox!.width / 2, alphaBox!.y + 4, { steps: 10 });
    await expect(page.getByTestId('drop-indicator-horizontal')).toBeVisible();
    await page.mouse.up();

    // Gamma should now be the very first block!
    await expect(editor.locator('> p[data-block-id]').first()).toHaveText('Gamma block');

    // Click ⋮⋮ handle to open Block Action Menu -> Duplicate & Color
    await editor.locator('> p[data-block-id]').first().hover();
    await page.getByTestId('block-gutter-drag').click();
    await expect(page.getByTestId('block-action-menu')).toBeVisible();
    await page.getByTestId('block-action-duplicate').click();
    await expect(editor.locator('> p[data-block-id]').nth(1)).toHaveText('Gamma block');
  });

  test('supports drag-to-column vertical split indicator and resizable column layout', async ({
    page,
  }) => {
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await editor.click();

    await page.keyboard.type('Left Column Candidate');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Right Column Candidate');

    const firstBlock = editor.locator('> p[data-block-id]').nth(0);
    const secondBlock = editor.locator('> p[data-block-id]').nth(1);

    await secondBlock.hover();
    const dragBtn = page.getByTestId('block-gutter-drag');
    const dragBox = await dragBtn.boundingBox();
    const targetBox = await firstBlock.boundingBox();
    expect(dragBox).not.toBeNull();
    expect(targetBox).not.toBeNull();

    // Drag second block onto the RIGHT edge of the first block -> vertical column indicator
    await page.mouse.move(dragBox!.x + dragBox!.width / 2, dragBox!.y + dragBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      targetBox!.x + targetBox!.width - 10,
      targetBox!.y + targetBox!.height / 2,
      {
        steps: 12,
      },
    );
    await expect(page.getByTestId('drop-indicator-vertical')).toBeVisible();
    await page.mouse.up();

    const columnList = editor.locator('div[data-type="column-list"]');
    await expect(columnList).toHaveCount(1);
    const cols = columnList.locator('> div[data-type="column"]');
    await expect(cols).toHaveCount(2);
    await expect(cols.nth(0)).toContainText('Left Column Candidate');
    await expect(cols.nth(1)).toContainText('Right Column Candidate');

    // Drag resize divider to adjust column widths
    const divider = page.getByTestId('column-resize-divider-0');
    await expect(divider).toBeVisible();
    const divBox = await divider.boundingBox();
    expect(divBox).not.toBeNull();
    await page.mouse.move(divBox!.x + divBox!.width / 2, divBox!.y + divBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(divBox!.x - 80, divBox!.y + divBox!.height / 2, { steps: 6 });
    await page.mouse.up();

    const leftWidth = Number(await cols.nth(0).getAttribute('data-column-width'));
    expect(leftWidth).toBeLessThan(48);
  });

  test('supports multi-block Shift+Arrow selection and bulk Turn into', async ({ page }) => {
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await editor.click();

    await page.keyboard.type('Bulk line one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Bulk line two');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Bulk line three');

    // Move cursor to first block, press Escape to select block, then Shift+ArrowDown
    await editor.locator('> p[data-block-id]').first().click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+ArrowDown');

    // Soft blue selection tint without shifting canvas down (multi-block-toolbar removed per SDD-06)
    await expect(page.getByTestId('multi-block-toolbar')).toHaveCount(0);
    await expect(editor.locator('[data-block-selected="true"]')).toHaveCount(2);

    // Bulk turn into Heading 2 via ⋮⋮ Block Action Menu
    await editor.locator('> p[data-block-id]').first().hover();
    await page.getByTestId('block-gutter-drag').click();
    await expect(page.getByTestId('block-action-menu')).toBeVisible();
    await page.getByTestId('block-action-turn-into').hover();
    await page.getByTestId('block-turn-into-heading_2').click();

    const h2s = editor.locator('h2');
    await expect(h2s).toHaveCount(2);
    await expect(h2s.nth(0)).toHaveText('Bulk line one');
    await expect(h2s.nth(1)).toHaveText('Bulk line two');
  });

  test('supports categorized fuzzy / slash menu insertion, Simple Table, TOC, and Breadcrumb', async ({
    page,
  }) => {
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await editor.click();

    // Create a heading first so TOC populates live
    await page.keyboard.type('# Architecture Overview');
    await page.keyboard.press('Enter');

    // Open `/` slash menu and verify categorized sections & zero AI commands
    await page.keyboard.type('/');
    const slashMenu = page.getByTestId('slash-menu-popover');
    await expect(slashMenu).toBeVisible();
    await expect(page.getByTestId('slash-category-basic-blocks')).toBeVisible();
    await expect(page.getByTestId('slash-category-layout-tables')).toBeVisible();
    await expect(page.getByTestId('slash-category-advanced-blocks')).toBeVisible();
    expect(await slashMenu.innerText()).not.toMatch(/\bAI\b|Ask AI/i);

    // Filter for Table of Contents and press Enter
    await page.keyboard.type('toc');
    await page.keyboard.press('Enter');
    const toc = editor.locator('nav[data-type="table-of-contents"]');
    await expect(toc).toBeVisible();
    await expect(toc).toContainText('Architecture Overview');

    // Insert Breadcrumb via slash menu
    await page.keyboard.press('Enter');
    await page.keyboard.type('/bread');
    await page.keyboard.press('Enter');
    await expect(editor.locator('nav[data-type="breadcrumb"]')).toContainText('Workspace');

    // Insert Simple Table via slash menu and toggle header/add row
    await page.keyboard.press('Enter');
    await page.keyboard.type('/table');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.getByTestId('slash-option-simple_table').click();
    const table = editor.locator('table[data-type="simple-table"]');
    await expect(table).toBeVisible();
    await expect(table.locator('tr')).toHaveCount(3);
    // Hover table to reveal inline bottom + row bar and top column ⋮⋮ pill menu
    await table.locator('td').first().hover();
    await page.getByTestId('table-add-row').click();
    await expect(table.locator('tr')).toHaveCount(4);
    await table.locator('td').first().hover();
    await page.getByTestId('table-col-handle-0').click();
    await page.getByTestId('table-toggle-header-col').click();
    await expect(table).toHaveAttribute('data-header-col', 'true');
  });

  test('propagates Synced Block edits live across two pages in Split View and supports Unsync all', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-menu-more-trigger').hover();
    await page.getByTestId('page-action-split-view').click();

    const primaryPane = page.getByTestId('split-pane-primary');
    const secondaryPane = page.getByTestId('split-pane-secondary');
    const primaryEditor = primaryPane.locator('[data-testid="yesson-editor"] .ProseMirror');
    const secondaryEditor = secondaryPane.locator(
      '[data-testid="yesson-editor-secondary"] .ProseMirror',
    );

    await expect(primaryEditor).toBeVisible();
    await expect(secondaryEditor).toBeVisible();

    // Insert Synced Block on Page 1 via `/` Slash Menu and type content inside it
    await primaryEditor.click();
    await page.keyboard.type('/synced');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.getByTestId('slash-option-synced_block').click();
    const syncedOnPage1 = primaryEditor.locator('div[data-type="synced-block"]').first();
    await expect(syncedOnPage1).toBeVisible();
    await syncedOnPage1.locator('.yesson-synced-body p').first().click();
    await page.keyboard.type('Live synced truth');
    await expect(syncedOnPage1).toContainText('Live synced truth');

    // Hover/focus Synced Block on Page 1 to reveal inline floating pill -> Copy and sync
    await syncedOnPage1.hover();
    await primaryPane.getByTestId('synced-copy-and-sync-0').click();
    await secondaryPane.getByTestId('paste-synced-copy-btn').click();

    const syncedOnPage2 = secondaryEditor.locator('div[data-type="synced-block"]').first();
    await expect(syncedOnPage2).toContainText('Live synced truth');

    // Edit on Page 1 -> verify live propagation to Page 2
    await syncedOnPage1.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' + updated');
    await expect(syncedOnPage2).toContainText('Live synced truth + updated');

    // Unsync all via inline status dropdown detaches BOTH pages while preserving text
    await syncedOnPage1.hover();
    await primaryPane.getByTestId('synced-status-btn-0').click();
    await page.getByTestId('synced-unsync-all-0').click();
    await expect(primaryEditor.locator('div[data-type="synced-block"]')).toHaveCount(0);
    await expect(secondaryEditor.locator('div[data-type="synced-block"]')).toHaveCount(0);
    await expect(primaryEditor).toContainText('Live synced truth + updated');
    await expect(secondaryEditor).toContainText('Live synced truth + updated');
  });

  test('renders Mermaid diagrams in Code/Preview/Split modes and KaTeX inline & block equations', async ({
    page,
  }) => {
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await editor.click();

    // Inline KaTeX equation via `$math$` input rule
    await page.keyboard.type('Energy $E = mc^2$ formula');
    const inlineEq = editor.locator('span[data-type="inline-equation"]');
    await expect(inlineEq).toHaveCount(1);
    await expect(inlineEq.locator('.katex')).toHaveCount(1);

    // Block KaTeX equation via `/` Slash Menu + live preview modal edit
    await page.keyboard.press('Enter');
    await page.keyboard.type('/equation');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.getByTestId('slash-option-block_equation').click();
    const blockEq = editor.locator('div[data-type="block-equation"]');
    await expect(blockEq).toHaveCount(1);
    await expect(blockEq.locator('.katex')).toHaveCount(1);

    await blockEq.click();
    await expect(page.getByTestId('equation-editor-popover')).toBeVisible();
    await page.getByTestId('equation-latex-input').fill('\\alpha + \\beta = \\gamma');
    await expect(page.getByTestId('equation-live-preview').locator('.katex')).toHaveCount(1);
    await page.getByTestId('equation-save-btn').click();
    await expect(blockEq).toHaveAttribute('data-latex', '\\alpha + \\beta = \\gamma');

    // Mermaid diagram via `/` Slash Menu in Split -> Preview -> Code modes
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/mermaid');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.getByTestId('slash-option-mermaid').click();
    const mermaidPreview = page.getByTestId('mermaid-preview-svg');
    await expect(mermaidPreview).toBeVisible();
    await expect(mermaidPreview.locator('svg')).toHaveCount(1);

    await page.getByTestId('mermaid-mode-code').click();
    await expect(mermaidPreview).toBeHidden();

    await page.getByTestId('mermaid-mode-preview').click();
    await expect(mermaidPreview.locator('svg')).toHaveCount(1);
  });

  test('BUG-007: keeps keyboard-selected slash menu option scrolled into view near bottom viewport edge', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();
    await editor.click();

    // Populate paragraphs via real keyboard input so the caret sits near the bottom of the 1280x800 viewport
    for (let i = 0; i < 32; i += 1) {
      await page.keyboard.type(`Paragraph ${i + 1}`);
      await page.keyboard.press('Enter');
    }

    await page.keyboard.type('/');
    const slashMenu = page.getByTestId('slash-menu-popover');
    await expect(slashMenu).toBeVisible();

    for (let i = 0; i < 10; i += 1) {
      await page.keyboard.press('ArrowDown');
    }

    const activeOption = slashMenu.locator('[role="option"][aria-selected="true"]');
    await expect(activeOption).toHaveCount(1);
    const visibility = await slashMenu.evaluate((menu) => {
      const selected = menu.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!selected) return null;
      const mRect = menu.getBoundingClientRect();
      const sRect = selected.getBoundingClientRect();
      return {
        menuTop: mRect.top,
        menuBottom: mRect.bottom,
        menuScrollTop: menu.scrollTop,
        itemTop: sRect.top,
        itemBottom: sRect.bottom,
        label: selected.textContent ?? '',
      };
    });

    expect(visibility).not.toBeNull();
    expect(visibility!.menuScrollTop).toBeGreaterThan(0);
    expect(visibility!.itemTop).toBeGreaterThanOrEqual(visibility!.menuTop - 1);
    expect(visibility!.itemBottom).toBeLessThanOrEqual(visibility!.menuBottom + 1);
  });

  test('BUG-008: indents one and multiple plain blocks under a preceding block with Tab and outdents with Shift+Tab preserving types, order, and structure', async ({
    page,
  }) => {
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();
    await editor.click();

    // Enter 3 plain paragraphs: Parent, Child One, Child Two
    await page.keyboard.type('Parent block');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Child One');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Child Two');

    // Verify no-op (never converts to sibling <ul>) when indenting first block with no preceding block
    await editor.locator('> p[data-block-id]').nth(0).click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    await expect(editor.locator('ul')).toHaveCount(0);
    await expect(editor.locator('> p[data-block-id]')).toHaveCount(3);

    // Indent single block (Child One) under Parent block
    await editor.locator('> p[data-block-id]').nth(1).click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');

    await expect(editor.locator('ul')).toHaveCount(0);
    const nestedGroup = editor.locator('> div[data-type="nested-block"]');
    await expect(nestedGroup).toHaveCount(1);
    await expect(nestedGroup.locator('> p[data-block-id]')).toHaveText('Parent block');
    const nestedChildren = nestedGroup.locator('> div[data-type="nested-children"]');
    await expect(nestedChildren.locator('> p[data-block-id]')).toHaveCount(1);
    await expect(nestedChildren.locator('> p[data-block-id]').nth(0)).toHaveText('Child One');

    // Outdent single block (Child One) with Shift+Tab -> unwraps cleanly back to 3 sibling paragraphs
    await page.keyboard.press('Shift+Tab');
    await expect(editor.locator('div[data-type="nested-block"]')).toHaveCount(0);
    await expect(editor.locator('> p[data-block-id]')).toHaveCount(3);
    await expect(editor.locator('> p[data-block-id]').nth(0)).toHaveText('Parent block');
    await expect(editor.locator('> p[data-block-id]').nth(1)).toHaveText('Child One');
    await expect(editor.locator('> p[data-block-id]').nth(2)).toHaveText('Child Two');

    // Indent multiple blocks (Child One & Child Two) under Parent block
    await editor.locator('> p[data-block-id]').nth(1).click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+ArrowDown');
    await expect(editor.locator('[data-block-selected="true"]')).toHaveCount(2);
    await page.keyboard.press('Tab');

    await expect(editor.locator('ul')).toHaveCount(0);
    await expect(nestedGroup).toHaveCount(1);
    await expect(nestedChildren.locator('> p[data-block-id]')).toHaveCount(2);
    await expect(nestedChildren.locator('> p[data-block-id]').nth(0)).toHaveText('Child One');
    await expect(nestedChildren.locator('> p[data-block-id]').nth(1)).toHaveText('Child Two');

    // Outdent both blocks back to top level in exact order
    await page.keyboard.press('Shift+Tab');
    await expect(editor.locator('div[data-type="nested-block"]')).toHaveCount(0);
    await expect(editor.locator('> p[data-block-id]')).toHaveCount(3);
    await expect(editor.locator('> p[data-block-id]').nth(0)).toHaveText('Parent block');
    await expect(editor.locator('> p[data-block-id]').nth(1)).toHaveText('Child One');
    await expect(editor.locator('> p[data-block-id]').nth(2)).toHaveText('Child Two');
  });
});
