import { expect, test } from '@playwright/test';

test.describe('P-M07-01 — 2026 Notion Tokens, Dark Mode Fix, Portal Primitives, Sidebar, TopBar & Page Header', () => {
  test('strips all prototype dev chrome, starts new pages iconless, supports Title<->Body keyboard flow, Undo Toast, Typing Fade & non-overlapping portal pickers', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // 1. Zero prototype/dev chrome on normal page
    await expect(page.getByTestId('quick-insert-bar')).toHaveCount(0);
    await expect(page.getByTestId('editor-undo')).toHaveCount(0);
    await expect(page.getByTestId('editor-redo')).toHaveCount(0);
    await expect(page.getByTestId('editor-block-count')).toHaveCount(0);
    await expect(page.getByTestId('permission-role-switcher')).toHaveCount(0);
    await expect(page.getByTestId('page-top-discussions')).toHaveCount(0);

    // Sidebar has zero EXTRA badge and zero noisy empty teamspace helper copy
    const sidebarText = await page.getByTestId('page-tree-sidebar').innerText();
    expect(sidebarText).not.toMatch(/\bEXTRA\b/i);
    expect(sidebarText).not.toContain('Drop pages here or click +');

    // TopBar is completely borderless (0px bottom border) and has no collision at 1024px
    const borderBottomWidth = await page
      .getByTestId('workspace-topbar')
      .evaluate((el) => getComputedStyle(el).borderBottomWidth);
    expect(borderBottomWidth).toBe('0px');

    // 2. Brand-new page starts cleanly with icon: null, "New page" placeholder & bottom empty chips (zero AI)
    await page.getByTestId('sidebar-new-page-btn').click();
    await expect(page.getByTestId('page-icon-trigger')).toHaveCount(0);
    const titleInput = page.getByTestId('page-title-input');
    await expect(titleInput).toHaveValue('');
    await expect(titleInput).toHaveAttribute('placeholder', 'New page');

    const chips = page.getByTestId('empty-page-quick-chips');
    await expect(chips).toBeVisible();
    await expect(page.getByTestId('empty-chip-database')).toBeVisible();
    await expect(page.getByTestId('empty-chip-templates')).toBeVisible();
    await expect(page.getByTestId('empty-chip-import')).toBeVisible();
    expect(await chips.innerText()).not.toMatch(/\bAI\b|Ask AI|Upgrade/i);

    // 3. Title <-> Body keyboard flow (Enter moves into Block 1; Backspace from empty Block 1 moves back to Title)
    await titleInput.click();
    await page.keyboard.type('Design Spec');
    await page.keyboard.press('Enter');
    const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(pm).toBeFocused();
    await page.keyboard.type('First block');
    await expect(pm).toContainText('First block');

    // Select all & clear Block 1, then press Backspace at start of empty Block 1 -> focuses Title
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await expect(titleInput).toBeFocused();

    // 4. Distraction-free typing fade in TopBar & instant restore on pointer move
    await pm.click();
    await page.keyboard.type('Typing fades topbar');
    await expect(page.getByTestId('workspace-topbar')).toHaveAttribute('data-typing-fade', 'true');
    await page.mouse.move(400, 22);
    await expect(page.getByTestId('workspace-topbar')).toHaveAttribute('data-typing-fade', 'false');

    // 5. Hover-only Add comment reveals PageDiscussionsSection on demand
    await titleInput.hover();
    await page.getByTestId('add-comment-btn').click();
    await expect(page.getByTestId('page-top-discussions')).toBeVisible();

    // 6. Portal Icon & Cover pickers never overlap and dismiss immediately on Escape / outside click
    await titleInput.hover();
    await page.getByTestId('add-icon-btn').click();
    await expect(page.getByTestId('icon-picker-popover')).toBeVisible();
    await page.getByTestId('add-cover-btn').click();
    await expect(page.getByTestId('cover-picker-popover')).toBeVisible();
    await expect(page.getByTestId('icon-picker-popover')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('cover-picker-popover')).toHaveCount(0);

    // 7. Global Undo Toast restores a trashed page in 1 click
    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-action-delete').click();
    const toast = page.getByTestId('global-toast');
    await expect(toast).toBeVisible();
    await expect(toast).toContainText('Moved to Trash');
    await page.getByTestId('global-toast-action').click();
    await expect(page.getByTestId('page-tree-sidebar')).toContainText('Design Spec');
  });

  test('verifies Light & Dark Tailwind v4 theme sync (including Light Mode inline database readability) and zero TopBar collision at 1024px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('/');

    // Light mode: html has data-theme="light" and NO .dark class
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect(html).not.toHaveClass(/\bdark\b/);

    // Verify TopBar left & right clusters do not collide/overlap at 1024px
    const collision = await page.getByTestId('workspace-topbar').evaluate((header) => {
      const [left, right] = Array.from(header.children) as HTMLElement[];
      if (!left || !right) return true;
      const lr = left.getBoundingClientRect();
      const rr = right.getBoundingClientRect();
      return lr.right > rr.left + 1;
    });
    expect(collision).toBe(false);

    // Insert inline database in Light Mode and verify background is NOT pitch-black (#0a0a0a / rgb(23,23,23))
    const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await pm.click();
    await page.keyboard.type('/database');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.getByTestId('slash-option-database_inline').click();
    const dbContainer = page.locator('[data-db-mode="inline"]').first();
    await expect(dbContainer).toBeVisible();

    const lightBgLum = await dbContainer.evaluate((el) => {
      const bg = getComputedStyle(el).backgroundColor;
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (!m) return 255;
      return (Number(m[1]) + Number(m[2]) + Number(m[3])) / 3;
    });
    expect(lightBgLum).toBeGreaterThan(200);

    // Toggle Dark mode -> both data-theme="dark" and .dark class activate
    await page.keyboard.press('Control+Shift+KeyL');
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(html).toHaveClass(/\bdark\b/);

    const darkBodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(darkBodyBg).toBe('rgb(25, 25, 25)');
  });
});
