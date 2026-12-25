import { expect, test } from '@playwright/test';

const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

test.describe('P-M01-02 — Notion-Style Block Editor Core', () => {
  test('renders basic blocks, Markdown shortcuts, and unique UUIDv7 blockIds on every block', async ({
    page,
  }) => {
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();
    await editor.click();

    // Headings H1–H4 via Markdown shortcuts
    await page.keyboard.type('# Heading One');
    await page.keyboard.press('Enter');
    await page.keyboard.type('## Heading Two');
    await page.keyboard.press('Enter');
    await page.keyboard.type('### Heading Three');
    await page.keyboard.press('Enter');
    await page.keyboard.type('#### Heading Four');
    await page.keyboard.press('Enter');

    await expect(editor.locator('h1')).toHaveText('Heading One');
    await expect(editor.locator('h2')).toHaveText('Heading Two');
    await expect(editor.locator('h3')).toHaveText('Heading Three');
    await expect(editor.locator('h4')).toHaveText('Heading Four');

    // Bulleted list via `- `
    await page.keyboard.type('- Bullet item');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter'); // exit list
    await expect(editor.locator('ul:not([data-type="task-list"]) li')).toContainText('Bullet item');

    // Numbered list via `1. `
    await page.keyboard.type('1. Numbered item');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter'); // exit list
    await expect(editor.locator('ol li')).toContainText('Numbered item');

    // To-do list via `[] `
    await page.keyboard.type('[] Ship editor core');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter'); // exit task list
    const taskItem = editor.locator('li[data-type="task-item"]').first();
    await expect(taskItem).toContainText('Ship editor core');
    await expect(taskItem).toHaveAttribute('data-checked', 'false');

    // Click checkbox area on left of task item to toggle checked + strikethrough
    const box = await taskItem.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(box!.x + 10, box!.y + 10);
    await expect(taskItem).toHaveAttribute('data-checked', 'true');

    // Move cursor to the trailing empty paragraph below the task list before typing Quote
    await editor.locator('> p').last().click();

    // Quote via `" ` (2026 Notion shortcut; `> ` is Toggle per P-M07-03)
    await page.keyboard.type('" Quoted wisdom');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(editor.locator('blockquote[data-type="quote"]').first()).toContainText(
      'Quoted wisdom',
    );

    // Divider via `---`
    await page.keyboard.type('---');
    await expect(editor.locator('hr')).toHaveCount(1);

    // Insert Toggle, Toggle H1, Callout, Child Page, Link to Page via `/` Slash Menu
    const slashInsert = async (query: string, optionId: string) => {
      // Ensure a clean trailing top-level paragraph by clicking the bottom of the editor
      const lastP = editor.locator('> p').last();
      if ((await lastP.count()) > 0) {
        await lastP.click();
        await page.keyboard.press('End');
        await page.keyboard.press('Enter');
      } else {
        await editor.click();
        await page.keyboard.press('Control+End');
        await page.keyboard.press('Enter');
      }
      await page.keyboard.type(`/${query}`);
      await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
      await page.getByTestId(`slash-option-${optionId}`).click();
    };

    await slashInsert('toggle', 'toggle');
    await slashInsert('th1', 'toggle_heading_1');
    await slashInsert('callout', 'callout');
    await slashInsert('subpage', 'child_page');
    await slashInsert('link', 'link_to_page');
    const linkPicker = page.getByTestId('link-to-page-picker');
    await expect(linkPicker).toBeVisible();
    await linkPicker.locator('[data-testid^="link-to-page-option-"]').first().click();

    await expect(editor.locator('details[data-type="toggle"]')).toHaveCount(1);
    await expect(editor.locator('details[data-type="toggle-heading"][data-level="1"]')).toHaveCount(
      1,
    );
    await expect(editor.locator('div[data-type="callout"]')).toHaveCount(1);
    await expect(editor.locator('div[data-type="child-page"]')).toHaveCount(1);
    await expect(editor.locator('div[data-type="link-to-page"]')).toHaveCount(1);

    // Verify every rendered block with data-block-id has a unique valid UUIDv7
    const blockIds = await editor
      .locator('[data-block-id]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-block-id') ?? ''));
    expect(blockIds.length).toBeGreaterThanOrEqual(10);
    for (const id of blockIds) {
      expect(id).toMatch(UUID_V7_RE);
    }
    expect(new Set(blockIds).size).toBe(blockIds.length);
  });

  test('shows Notion-ordered bubble toolbar with zero AI buttons, applies inline marks/colors in light & dark mode, and converts pasted URL over selection to link', async ({
    page,
  }) => {
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await editor.click();

    // Inline Markdown shortcuts: **bold**, *italic*, `code`, ~~strike~~
    await page.keyboard.type('**bold** *italic* `code` ~~strike~~ ');
    await expect(editor.locator('strong')).toHaveText('bold');
    await expect(editor.locator('em')).toHaveText('italic');
    await expect(editor.locator('code')).toHaveText('code');
    await expect(editor.locator('s')).toHaveText('strike');

    // Type a fresh line and select text to trigger floating bubble toolbar
    await page.keyboard.press('Enter');
    await page.keyboard.type('FormatMe');
    await page.keyboard.press('Shift+Home');

    const toolbar = page.getByTestId('selection-toolbar');
    await expect(toolbar).toBeVisible();

    // Verify 2026 Notion stacked toolbar buttons and ZERO AI button (R1)
    const buttons = toolbar.locator('button[data-testid^="toolbar-"]');
    const testIds = await buttons.evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-testid')),
    );
    expect(testIds).toEqual([
      'toolbar-turn-into',
      'toolbar-color',
      'toolbar-bold',
      'toolbar-italic',
      'toolbar-underline',
      'toolbar-clear-formatting',
      'toolbar-link',
      'toolbar-strike',
      'toolbar-code',
      'toolbar-equation',
      'toolbar-more',
    ]);
    const toolbarText = await toolbar.innerText();
    expect(toolbarText).not.toMatch(/\bAI\b|Ask AI/i);

    // Apply Underline + Blue text + Yellow background
    await page.getByTestId('toolbar-underline').click();
    await page.getByTestId('toolbar-color').click();
    await page.getByTestId('text-color-blue').click();
    await page.getByTestId('toolbar-color').click();
    await page.getByTestId('bg-color-yellow_background').click();

    await expect(editor.locator('u')).toContainText('FormatMe');
    await expect(
      editor.locator('span[data-text-color="blue"][data-bg-color="yellow_background"]'),
    ).toContainText('FormatMe');

    // Toggle dark mode via Ctrl+Shift+L and verify both data-theme & .dark class update cleanly
    await page.keyboard.press('Control+Shift+KeyL');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);

    // Refocus editor, add a new line, select it deterministically, and paste URL over selection
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('VisitYesson');
    await editor.getByText('VisitYesson').dblclick();
    await expect(toolbar).toBeVisible();

    await editor.evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', 'https://yesson.dev');
      const pasteEvent = new ClipboardEvent('paste', {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      });
      el.dispatchEvent(pasteEvent);
    });

    await expect(editor.locator('a[href="https://yesson.dev"]')).toHaveText('VisitYesson');
  });

  test('supports :emoji: inline picker, Yjs undo/redo, and Ctrl+F Find & Replace', async ({
    page,
  }) => {
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await editor.click();

    // :emoji: inline picker
    await page.keyboard.type('Launch :rock');
    const emojiPopover = page.getByTestId('emoji-picker-popover');
    await expect(emojiPopover).toBeVisible();
    await page.getByTestId('emoji-option-rocket').click();
    await expect(editor).toContainText('Launch 🚀');

    // Yjs Undo / Redo
    await page.waitForTimeout(250);
    await page.keyboard.press('Enter');
    await page.keyboard.type('UndoTarget alpha and alpha');
    await expect(editor).toContainText('UndoTarget alpha and alpha');

    await page.keyboard.press('Control+z');
    await expect(editor).not.toContainText('UndoTarget alpha and alpha');

    await page.keyboard.press('Control+Shift+z');
    await expect(editor).toContainText('UndoTarget alpha and alpha');

    // Ctrl+F in-page Find & Replace
    await page.keyboard.press('Control+f');
    const findBar = page.getByTestId('find-replace-bar');
    await expect(findBar).toBeVisible();

    await page.getByTestId('find-input').fill('alpha');
    await expect(page.getByTestId('find-match-count')).toHaveText('1 / 2');

    await page.getByTestId('find-replace-toggle').click();
    await page.getByTestId('replace-input').fill('omega');
    await page.getByTestId('replace-all').click();
    await expect(editor).toContainText('UndoTarget omega and omega');
    await expect(page.getByTestId('find-match-count')).toHaveText('0 / 0');

    // Escape closes Find & Replace bar
    await page.keyboard.press('Escape');
    await expect(findBar).toBeHidden();
  });
});
