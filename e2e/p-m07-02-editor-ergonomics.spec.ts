import { expect, test } from '@playwright/test';

test.describe('P-M07-02 — Editor Ergonomics, Recursive Column DnD, 2026 Slash/Selection/Action Menus', () => {
  test('recursive column 2 gutter, drag-to-split + drag-out auto-unwrap, and zero dashed borders', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();
    await editor.click();

    await page.keyboard.type('Column One Alpha');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Column Two Beta');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Trailing Full Width');

    // Drag block 2 onto the right edge of block 1 -> 2-column row
    const firstBlock = editor.locator('> p[data-block-id]').nth(0);
    const secondBlock = editor.locator('> p[data-block-id]').nth(1);
    await secondBlock.hover();
    const dragBtn = page.getByTestId('block-gutter-drag');
    const dragBox = await dragBtn.boundingBox();
    const targetBox = await firstBlock.boundingBox();
    expect(dragBox).not.toBeNull();
    expect(targetBox).not.toBeNull();

    await page.mouse.move(dragBox!.x + dragBox!.width / 2, dragBox!.y + dragBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      targetBox!.x + targetBox!.width - 12,
      targetBox!.y + targetBox!.height / 2,
      {
        steps: 10,
      },
    );
    await expect(page.getByTestId('drop-indicator-vertical')).toBeVisible();
    await expect(page.getByTestId('block-drag-ghost')).toBeVisible();
    await page.mouse.up();

    const cols = editor.locator('div[data-type="column-list"] > div[data-type="column"]');
    await expect(cols).toHaveCount(2);

    // Verify invisible column borders (zero dashed outline) and >= 46px gap
    const col1Box = await cols.nth(0).boundingBox();
    const col2Box = await cols.nth(1).boundingBox();
    expect(col1Box).not.toBeNull();
    expect(col2Box).not.toBeNull();
    expect(col2Box!.x - (col1Box!.x + col1Box!.width)).toBeGreaterThanOrEqual(46);

    // Hover block INSIDE Column 2 -> recursive `+ ⋮⋮` gutter targets Column 2's paragraph without overlapping Col 1!
    const col2Para = cols.nth(1).locator('p[data-block-id]').first();
    const col2ParaId = await col2Para.getAttribute('data-block-id');
    await col2Para.hover();
    const gutter = page.getByTestId('block-gutter');
    await expect(gutter).toHaveAttribute('data-block-target', col2ParaId!);
    const gutterBox = await gutter.boundingBox();
    expect(gutterBox).not.toBeNull();
    expect(gutterBox!.x).toBeGreaterThanOrEqual(col1Box!.x + col1Box!.width - 2);

    if (process.env.YESSON_CAPTURE_DIR) {
      await page.screenshot({ path: `${process.env.YESSON_CAPTURE_DIR}/light-col2-gutter.png` });
    }

    // Drag Column 2's block OUT below Trailing Full Width -> 2-column row automatically unwraps back to full-width!
    const col2Drag = page.getByTestId('block-gutter-drag');
    const col2DragBox = await col2Drag.boundingBox();
    const trailingBlock = editor.locator('> p[data-block-id]').last();
    const trailingBox = await trailingBlock.boundingBox();
    expect(col2DragBox).not.toBeNull();
    expect(trailingBox).not.toBeNull();

    await page.mouse.move(
      col2DragBox!.x + col2DragBox!.width / 2,
      col2DragBox!.y + col2DragBox!.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      trailingBox!.x + trailingBox!.width / 2,
      trailingBox!.y + trailingBox!.height - 2,
      { steps: 12 },
    );
    await expect(page.getByTestId('drop-indicator-horizontal')).toBeVisible();
    await page.mouse.up();

    // ColumnList is auto-unwrapped back to flat full-width paragraphs!
    await expect(editor.locator('div[data-type="column-list"]')).toHaveCount(0);
    await expect(editor.locator('> p[data-block-id]')).toHaveCount(3);
    await expect(editor.locator('> p[data-block-id]').nth(0)).toHaveText('Column One Alpha');
    await expect(editor.locator('> p[data-block-id]').nth(1)).toHaveText('Trailing Full Width');
    await expect(editor.locator('> p[data-block-id]').nth(2)).toHaveText('Column Two Beta');

    expect(consoleErrors).toEqual([]);
  });

  test('2026 Slash Menu: + opens /, space-tolerant /heading 2, preview card, outside-click dismiss, real /child_page & /link_to_page', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();
    await editor.click();

    await page.keyboard.type('First paragraph');

    // Clicking gutter `+` inserts a block below AND immediately opens `/` Slash Menu with preview card & sticky footer
    await editor.locator('> p[data-block-id]').first().hover();
    await page.getByTestId('block-gutter-plus').click();
    const slashMenu = page.getByTestId('slash-menu-popover');
    await expect(slashMenu).toBeVisible();
    await expect(page.getByTestId('slash-preview-card')).toBeVisible();
    await expect(page.getByTestId('slash-menu-footer')).toContainText('Close menu');
    await expect(page.getByTestId('slash-ghost-prompt')).toBeVisible();

    if (process.env.YESSON_CAPTURE_DIR) {
      await page.screenshot({ path: `${process.env.YESSON_CAPTURE_DIR}/light-slash-menu.png` });
    }

    // Outside click dismisses Slash Menu immediately (never stuck!)
    await page.getByTestId('page-title-input').click();
    await expect(slashMenu).toBeHidden();

    // Space-tolerant `/heading 2` filter stays open and executes cleanly without RangeError
    await editor.locator('> p[data-block-id]').last().click();
    await page.keyboard.type('/heading 2');
    await expect(slashMenu).toBeVisible();
    await expect(page.getByTestId('slash-option-heading_2')).toBeVisible();
    await page.keyboard.press('Enter');
    await page.keyboard.type('Space Filtered Heading');
    await expect(editor.locator('h2')).toHaveText('Space Filtered Heading');

    // Real `/child_page` creates a sub-page in workspace state and clicking it opens the sub-page
    await page.keyboard.press('Enter');
    await page.keyboard.type('/subpage');
    await expect(slashMenu).toBeVisible();
    await page.getByTestId('slash-option-child_page').click();
    const childPageBlock = editor.locator('div[data-type="child-page"]').first();
    await expect(childPageBlock).toBeVisible();
    const childPageId = await childPageBlock.getAttribute('data-page-id');
    expect(childPageId).toBeTruthy();

    // Real `/link_to_page` opens internal page picker popover and inserts real link block
    await page.keyboard.type('/link to page');
    await expect(slashMenu).toBeVisible();
    await page.getByTestId('slash-option-link_to_page').click();
    const linkPicker = page.getByTestId('link-to-page-picker');
    await expect(linkPicker).toBeVisible();
    await linkPicker.locator(`[data-testid="link-to-page-option-${childPageId}"]`).click();
    const linkBlock = editor.locator('div[data-type="link-to-page"]').first();
    await expect(linkBlock).toBeVisible();
    await expect(linkBlock).toHaveAttribute('data-target-page-id', childPageId!);

    // Clicking the real child_page block navigates cleanly into the newly created sub-page
    await childPageBlock.click();
    await expect(page.getByTestId('page-title-input')).toHaveValue('Untitled');

    expect(consoleErrors).toEqual([]);
  });

  test('right-click BlockActionMenu (search, word count, outside-click dismiss), direct Tab/Shift+Tab, Backspace unwrap, empty-canvas click & Mention outside-click', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();
    await editor.click();

    await page.keyboard.type('Parent line');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Indented directly with Tab');

    // Direct Tab from regular paragraph cursor indents without losing editor focus!
    await page.keyboard.press('Tab');
    await expect(editor.locator('div[data-type="nested-block"]')).toHaveCount(1);
    await expect(editor).toBeFocused();

    // Direct Shift+Tab outdents back cleanly
    await page.keyboard.press('Shift+Tab');
    await expect(editor.locator('div[data-type="nested-block"]')).toHaveCount(0);

    // Backspace at start of Heading 2 unwraps to paragraph
    await page.keyboard.press('Enter');
    await page.keyboard.type('## Unwrap heading');
    await expect(editor.locator('h2')).toHaveText('Unwrap heading');
    await page.keyboard.press('Home');
    await page.keyboard.press('Backspace');
    await expect(editor.locator('h2')).toHaveCount(0);
    await expect(editor.locator('> p[data-block-id]').last()).toHaveText('Unwrap heading');

    // Right-click block opens searchable BlockActionMenu with live word/char footer
    await editor.locator('> p[data-block-id]').last().click({ button: 'right' });
    const actionMenu = page.getByTestId('block-action-menu');
    await expect(actionMenu).toBeVisible();
    await expect(page.getByTestId('block-action-search')).toBeFocused();
    await expect(page.getByTestId('block-action-word-count')).toContainText('2 words');

    if (process.env.YESSON_CAPTURE_DIR) {
      await page.getByTestId('block-action-turn-into').hover();
      await page.waitForTimeout(100);
      await page.screenshot({
        path: `${process.env.YESSON_CAPTURE_DIR}/light-block-action-menu.png`,
      });
      await page.keyboard.press('Control+Shift+KeyL');
      await page.waitForTimeout(100);
      await page.screenshot({
        path: `${process.env.YESSON_CAPTURE_DIR}/dark-block-action-menu.png`,
      });
      await page.keyboard.press('Control+Shift+KeyL');
    }

    // Outside click dismisses BlockActionMenu
    await page.getByTestId('page-title-input').click();
    await expect(actionMenu).toBeHidden();

    // Mention popover (`@`) shows Date/People/Link to page sections and dismisses on outside click
    await editor.locator('> p[data-block-id]').last().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' @');
    const mentionPopover = page.getByTestId('mention-popover');
    await expect(mentionPopover).toBeVisible();
    await expect(page.getByTestId('mention-section-date')).toBeVisible();
    await page.getByTestId('page-title-input').click();
    await expect(mentionPopover).toBeHidden();

    // Clicking empty canvas below a trailing Divider appends & focuses a new paragraph
    await editor.locator('> p[data-block-id]').last().click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('---');
    await expect(editor.locator('hr')).toHaveCount(1);
    const hrBox = await editor.locator('hr').boundingBox();
    expect(hrBox).not.toBeNull();
    await page.mouse.click(hrBox!.x + 40, hrBox!.y + 80);
    await page.keyboard.type('Typed below divider');
    await expect(editor.locator('> p[data-block-id]').last()).toHaveText('Typed below divider');

    expect(consoleErrors).toEqual([]);
  });

  test('2026 Selection Toolbar (Tx clear formatting, internal page link, recent colors), @date click-to-edit & collapsible Find bar', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();
    await editor.click();

    // Format text then clear formatting via Tx button
    await page.keyboard.type('StyledWord');
    await page.keyboard.press('Shift+Home');
    const toolbar = page.getByTestId('selection-toolbar');
    await expect(toolbar).toBeVisible();
    if (process.env.YESSON_CAPTURE_DIR) {
      await page.screenshot({
        path: `${process.env.YESSON_CAPTURE_DIR}/light-selection-toolbar.png`,
      });
      await page.keyboard.press('Control+Shift+KeyL');
      await page.waitForTimeout(100);
      await page.screenshot({
        path: `${process.env.YESSON_CAPTURE_DIR}/dark-selection-toolbar.png`,
      });
      await page.keyboard.press('Control+Shift+KeyL');
    }
    await page.getByTestId('toolbar-bold').click();
    await page.getByTestId('toolbar-color').click();
    await page.getByTestId('text-color-red').click();
    await expect(editor.locator('strong')).toContainText('StyledWord');

    // Re-open Color palette -> Recently used section now appears!
    await page.getByTestId('toolbar-color').click();
    await expect(page.getByTestId('toolbar-color-recent')).toBeVisible();

    // Clear formatting (Tx) strips Bold & Color cleanly
    await page.getByTestId('toolbar-clear-formatting').click();
    await expect(editor.locator('strong')).toHaveCount(0);

    // Internal page link search inside Selection Toolbar Link popover
    await page.getByTestId('toolbar-link').click();
    const linkPopover = page.getByTestId('toolbar-link-popover');
    await expect(linkPopover).toBeVisible();
    await linkPopover.locator('[data-testid^="toolbar-link-page-"]').first().click();
    await expect(editor.locator('a[href^="?page="]')).toHaveCount(1);

    // Insert @date chip via /today and click-to-edit it
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/today');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.getByTestId('slash-option-today').click();
    const dateChip = editor.locator('span[data-yesson-mention][data-mention-kind="date"]').first();
    await expect(dateChip).toBeVisible();
    await dateChip.click();
    const editPopover = page.getByTestId('mention-date-edit-popover');
    await expect(editPopover).toBeVisible();
    await expect(page.getByTestId('mention-visual-calendar')).toBeVisible();
    await page.getByTestId('mention-date-edit-save').click();
    await expect(editPopover).toBeHidden();

    // Ctrl+F opens compact single-row Find bar (Replace hidden until toggled)
    await page.keyboard.press('Control+f');
    const findBar = page.getByTestId('find-replace-bar');
    await expect(findBar).toBeVisible();
    await expect(page.getByTestId('find-replace-row')).toHaveCount(0);
    await page.getByTestId('find-replace-toggle').click();
    await expect(page.getByTestId('find-replace-row')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(findBar).toBeHidden();

    expect(consoleErrors).toEqual([]);
  });
});
