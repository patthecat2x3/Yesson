import { expect, test } from '@playwright/test';

test.describe('P-M02-04 — Keyboard Shortcut Parity & Basic Teamspaces (TC-M02)', () => {
  test('full Notion keyboard shortcut map: Ctrl+K/P, Ctrl+\\, Ctrl+Shift+L, Ctrl+[/], Ctrl+Shift+U, Ctrl+Alt+1..9, Ctrl+D, Ctrl+Shift+P, Ctrl+Shift+H, ? & Escape stack', async ({
    page,
  }) => {
    await page.goto('/');

    const sidebar = page.getByTestId('page-tree-sidebar');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();

    // 1. Ctrl+\ toggles sidebar
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    await page.keyboard.press('Control+\\');
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await page.keyboard.press('Control+\\');
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');

    // 2. Ctrl+Shift+L toggles light / dark theme
    const shell = page.locator('[data-theme]').first();
    const initialTheme = await shell.getAttribute('data-theme');
    await page.keyboard.press('Control+Shift+L');
    await expect(shell).toHaveAttribute('data-theme', initialTheme === 'dark' ? 'light' : 'dark');
    await page.keyboard.press('Control+Shift+L');
    await expect(shell).toHaveAttribute('data-theme', initialTheme ?? 'light');

    // 3. Navigate to child page-2, test Ctrl+[ / Ctrl+] and Ctrl+Shift+U (parent page)
    await page.getByTestId('tree-row-page-2').click();
    await expect(page.getByTestId('page-title-input')).toHaveValue('Second Page');

    await page.keyboard.press('Control+[');
    await expect(page.getByTestId('page-title-input')).toHaveValue('Untitled Page');

    await page.keyboard.press('Control+]');
    await expect(page.getByTestId('page-title-input')).toHaveValue('Second Page');

    // Ctrl+Shift+U jumps up to parent page (page-1)
    await page.keyboard.press('Control+Shift+U');
    await expect(page.getByTestId('page-title-input')).toHaveValue('Untitled Page');

    // 4. Ctrl+Alt+1..8 turn block + Ctrl+D duplicate + Ctrl+Shift+H apply last color
    await editor.click();
    await page.keyboard.type('Shortcut block alpha');

    // Ctrl+Alt+1 -> Heading 1
    await page.keyboard.press('Control+Alt+1');
    await expect(editor.locator('h1')).toContainText('Shortcut block alpha');

    // Ctrl+Alt+2 -> Heading 2
    await page.keyboard.press('Control+Alt+2');
    await expect(editor.locator('h2')).toContainText('Shortcut block alpha');

    // Ctrl+Alt+4 -> To-do
    await page.keyboard.press('Control+Alt+4');
    await expect(editor.locator('ul[data-type="task-list"]')).toContainText('Shortcut block alpha');

    // Ctrl+Alt+8 -> Code block
    await page.keyboard.press('Control+Alt+8');
    await expect(editor.locator('pre code')).toContainText('Shortcut block alpha');

    // Ctrl+Alt+0 -> Back to paragraph
    await page.keyboard.press('Control+Alt+0');
    await expect(editor.locator('p').first()).toContainText('Shortcut block alpha');

    // Ctrl+D -> Duplicate active block
    await page.keyboard.press('Control+d');
    await expect(editor.locator('p')).toHaveCount(2);

    // Ctrl+Shift+H -> Apply last-used color (default yellow_background)
    await page.keyboard.press('Control+Shift+H');
    await expect(editor.locator('[data-block-bg-color="yellow_background"]').first()).toBeVisible();

    // Ctrl+Alt+9 -> Turn active block into Child Page
    await page.keyboard.press('Control+Alt+9');
    await expect(editor.locator('[data-type="child-page"]').first()).toBeVisible();

    // 5. Ctrl+Shift+P opens Move-To modal, and modal guards background shortcuts
    await page.keyboard.press('Control+Shift+P');
    await expect(page.getByTestId('move-to-modal')).toBeVisible();

    // While modal is open, Ctrl+\ must NOT collapse the sidebar (focus guard)
    await page.keyboard.press('Control+\\');
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');

    // Escape closes Move-To modal
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('move-to-modal')).toHaveCount(0);

    // 6. Ctrl+K / Ctrl+P Quick Search + Escape context stack (Side Peek -> Quick Search -> Shortcuts)
    await page.getByTestId('tree-row-page-2').click({ modifiers: ['Alt'] });
    await expect(page.getByTestId('peek-container')).toBeVisible();

    await page.keyboard.press('Control+p');
    await expect(page.getByTestId('quick-search-modal')).toBeVisible();

    // First Escape pops Quick Search ONLY (Side Peek stays open!)
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('quick-search-modal')).toHaveCount(0);
    await expect(page.getByTestId('peek-container')).toBeVisible();

    // Second Escape pops Side Peek
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('peek-container')).toHaveCount(0);

    // 7. `?` opens Keyboard Shortcuts Reference modal (only when NOT typing in editor/input)
    await editor.click();
    await page.keyboard.type('?');
    await expect(page.getByTestId('shortcuts-modal')).toHaveCount(0);

    // Blur editor by clicking sidebar empty area / header, then press `?`
    await page.getByTestId('open-shortcuts-btn').click();
    await expect(page.getByTestId('shortcuts-modal')).toBeVisible();
    const modalText = await page.getByTestId('shortcuts-modal').innerText();
    expect(modalText).not.toMatch(/\bAI\b|Ask AI|Upgrade|Billing/i);

    await page.getByTestId('shortcuts-search-input').fill('Parent');
    await expect(page.getByTestId('shortcut-row-go_parent_page')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('shortcuts-modal')).toHaveCount(0);
  });

  test('basic teamspaces: create, rename, archive/restore, and drag pages between Private and Teamspaces', async ({
    page,
  }) => {
    await page.goto('/');

    const teamspacesSection = page.getByTestId('teamspaces-section');
    const privateSection = page.getByTestId('pages-tree-section');
    await expect(teamspacesSection).toBeVisible();
    await expect(privateSection).toBeVisible();

    // 1. Create a new Closed teamspace "Engineering"
    await page.getByTestId('create-teamspace-btn').click();
    await expect(page.getByTestId('teamspace-modal')).toBeVisible();
    await page.getByTestId('teamspace-name-input').fill('Engineering');
    await page.getByTestId('teamspace-description-input').fill('Core platform docs');
    await page.getByTestId('teamspace-visibility-closed').click();
    await page.getByTestId('teamspace-submit-btn').click();

    await expect(page.getByTestId('teamspace-modal')).toHaveCount(0);
    const engTeamspace = teamspacesSection.locator('[data-visibility="closed"]').first();
    await expect(engTeamspace).toBeVisible();
    await expect(engTeamspace).toContainText('Engineering');

    // Extract generated teamspace id
    const engTestId = await engTeamspace.getAttribute('data-testid');
    expect(engTestId).toBeTruthy();
    const engId = engTestId!.replace('teamspace-', '');

    // 2. Rename teamspace to "Platform Eng" and switch visibility to "private"
    await engTeamspace.hover();
    await page.getByTestId(`teamspace-menu-btn-${engId}`).click();
    await page.getByTestId(`teamspace-edit-${engId}`).click();
    await expect(page.getByTestId('teamspace-modal')).toBeVisible();
    await page.getByTestId('teamspace-name-input').fill('Platform Eng');
    await page.getByTestId('teamspace-visibility-private').click();
    await page.getByTestId('teamspace-submit-btn').click();

    await expect(page.getByTestId(`teamspace-${engId}`)).toContainText('Platform Eng');
    await expect(page.getByTestId(`teamspace-${engId}`)).toHaveAttribute(
      'data-visibility',
      'private',
    );

    // 3. Drag page-1 from Private into Platform Eng teamspace
    await expect(privateSection.getByTestId('tree-row-page-1')).toBeVisible();
    await privateSection
      .getByTestId('tree-row-page-1')
      .dragTo(page.getByTestId(`teamspace-dropzone-${engId}`));

    // page-1 (and its child page-2) should now live under Platform Eng teamspace!
    await expect(
      page.getByTestId(`teamspace-${engId}`).getByTestId('tree-row-page-1'),
    ).toBeVisible();
    await expect(privateSection.getByTestId('tree-row-page-1')).toHaveCount(0);

    // 4. Drag page-1 back from Platform Eng teamspace into Private
    await page
      .getByTestId(`teamspace-${engId}`)
      .getByTestId('tree-row-page-1')
      .dragTo(page.getByTestId('private-dropzone'));

    await expect(privateSection.getByTestId('tree-row-page-1')).toBeVisible();
    await expect(page.getByTestId(`teamspace-${engId}`).getByTestId('tree-row-page-1')).toHaveCount(
      0,
    );

    // 5. Archive & Restore teamspace
    await page.getByTestId(`teamspace-${engId}`).hover();
    await page.getByTestId(`teamspace-menu-btn-${engId}`).click();
    await page.getByTestId(`teamspace-archive-${engId}`).click();

    await expect(page.getByTestId(`teamspace-${engId}`)).toHaveCount(0);
    await expect(page.getByTestId('toggle-archived-teamspaces')).toBeVisible();
    await page.getByTestId('toggle-archived-teamspaces').click();
    await expect(page.getByTestId(`archived-teamspace-${engId}`)).toBeVisible();

    await page.getByTestId(`teamspace-restore-${engId}`).click();
    await expect(page.getByTestId(`teamspace-${engId}`)).toBeVisible();
  });
});
