import { expect, test } from '@playwright/test';

test.describe('P-M01-05 — Page Tree, Trash, Page Chrome, Page Menu, History & Export', () => {
  test('supports nested page tree operations: expand/collapse, inline child create, favorites pin, duplicate, Move-to modal & Trash modal', async ({
    page,
  }) => {
    await page.goto('/');
    const sidebar = page.getByTestId('page-tree-sidebar');
    await expect(sidebar).toBeVisible();

    // Expand/collapse page-1 children
    await expect(page.getByTestId('tree-children-page-1')).toBeVisible();
    await page.getByTestId('tree-toggle-page-1').click();
    await expect(page.getByTestId('tree-children-page-1')).toBeHidden();
    await page.getByTestId('tree-toggle-page-1').click();
    await expect(page.getByTestId('tree-children-page-1')).toBeVisible();

    // Inline create child page under page-1
    await page.getByTestId('tree-row-page-1').hover();
    await page.getByTestId('tree-add-child-page-1').click();
    await page.getByTestId('page-title-input').fill('Child Alpha');
    await expect(sidebar).toContainText('Child Alpha');

    // Pin page-1 to Favorites via tree menu
    await page.getByTestId('tree-row-page-1').hover();
    await page.getByTestId('tree-more-page-1').click();
    await page.getByTestId('tree-action-favorite-page-1').click();
    await expect(page.getByTestId('favorites-section')).toBeVisible();
    await expect(page.getByTestId('favorite-item-page-1')).toBeVisible();

    // Duplicate page-2
    await page.getByTestId('tree-row-page-2').hover();
    await page.getByTestId('tree-more-page-2').click();
    await page.getByTestId('tree-action-duplicate-page-2').click();
    await expect(sidebar).toContainText('Second Page (Copy)');

    // Move page-2 to Workspace Root via Move-To modal
    await page.getByTestId('tree-row-page-2').hover();
    await page.getByTestId('tree-more-page-2').click();
    await page.getByTestId('tree-action-move-page-2').click();
    await expect(page.getByTestId('move-to-modal')).toBeVisible();
    await page.getByTestId('move-target-root').click();
    await expect(page.getByTestId('move-to-modal')).toBeHidden();

    // Move page-2 to Trash -> verify Undo toast, search Trash, restore it, then trash & permanently delete
    await page.getByTestId('tree-row-page-2').hover();
    await page.getByTestId('tree-more-page-2').click();
    await page.getByTestId('tree-action-trash-page-2').click();
    await expect(page.getByTestId('global-toast')).toContainText('Moved to Trash');

    await page.getByTestId('sidebar-more-btn').click();
    await expect(page.getByTestId('trash-count-badge')).toHaveText('1');
    await page.getByTestId('open-trash-btn').click();
    await expect(page.getByTestId('trash-modal')).toBeVisible();
    await page.getByTestId('trash-search-input').fill('Second');
    await expect(page.getByTestId('trash-item-page-2')).toBeVisible();

    // Restore from Trash
    await page.getByTestId('trash-restore-page-2').click();
    await expect(page.getByTestId('trash-item-page-2')).toHaveCount(0);
    await page.getByTestId('close-trash-modal').click();
    await expect(page.getByTestId('tree-row-page-2')).toBeVisible();

    // Trash again and permanently delete
    await page.getByTestId('tree-row-page-2').hover();
    await page.getByTestId('tree-more-page-2').click();
    await page.getByTestId('tree-action-trash-page-2').click();
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-trash-btn').click();
    await page.getByTestId('trash-delete-permanent-page-2').click();
    await expect(page.getByTestId('trash-item-page-2')).toHaveCount(0);
  });

  test('supports Page Chrome (Emoji + Lucide Icon picker, Gallery Cover + Reposition), Page Menu (Font, Small text, Full width, Lock page, Word count), History diff/restore, Export & Zero-AI parity', async ({
    page,
  }) => {
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();

    // 1. Icon Picker: brand-new page starts with icon: null -> hover title header, click Add icon, pick Lucide Rocket
    await page.getByTestId('page-title-input').hover();
    await page.getByTestId('add-icon-btn').click();
    await expect(page.getByTestId('icon-picker-popover')).toBeVisible();
    await page.getByTestId('icon-tab-lucide').click();
    await page.getByTestId('icon-lucide-filter-input').fill('rocket');
    await page.getByTestId('icon-lucide-rocket').click();
    await expect(
      page.getByTestId('page-icon-trigger').locator('[data-lucide-name="rocket"]'),
    ).toBeVisible();

    // 2. Cover Picker: select curated gallery cover and reposition it
    await page.getByTestId('page-title-input').hover();
    await page.getByTestId('add-cover-btn').click();
    await expect(page.getByTestId('cover-picker-popover')).toBeVisible();
    await page.getByTestId('cover-gallery-art-dunes').click();
    const coverBanner = page.getByTestId('page-cover-banner');
    await expect(coverBanner).toBeVisible();

    await coverBanner.hover();
    await page.getByTestId('reposition-cover-btn').click();
    const coverBox = await coverBanner.boundingBox();
    expect(coverBox).not.toBeNull();
    await page.mouse.move(coverBox!.x + coverBox!.width / 2, coverBox!.y + coverBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(coverBox!.x + coverBox!.width / 2, coverBox!.y + 10, { steps: 6 });
    await page.mouse.up();
    await page.getByTestId('cover-reposition-save').click();
    const newPos = Number(await coverBanner.getAttribute('data-cover-position'));
    expect(newPos).not.toBe(50);

    // 3. Type v1 content and open Page Menu (...)
    await editor.click();
    await page.keyboard.type('First version body text');
    await expect(editor).toContainText('First version body text');

    await page.getByTestId('page-menu-trigger').click();
    const menu = page.getByTestId('page-menu-popover');
    await expect(menu).toBeVisible();

    // Zero AI / zero billing checks (R1)
    const menuText = await menu.innerText();
    expect(menuText).not.toMatch(/\bAI\b|Ask AI|Upgrade|Billing|Plan/i);

    // Verify Word count updates live
    await expect(page.getByTestId('page-word-count')).toContainText('Word count:');

    // Font (Serif), Small text, Full width inside Appearance & layout > flyout
    await page.getByTestId('page-menu-appearance-trigger').hover();
    await expect(page.getByTestId('page-menu-appearance-submenu')).toBeVisible();
    await page.getByTestId('page-font-serif').click();
    await expect(page.locator('[data-page-font="serif"]')).toHaveCount(1);
    await page.getByTestId('page-toggle-small-text').click();
    await expect(page.locator('[data-small-text="true"]')).toHaveCount(1);
    await page.getByTestId('page-toggle-full-width').click();
    await expect(page.locator('[data-full-width="true"]')).toHaveCount(1);

    // 4. Page History: save v1 snapshot, edit to v2, inspect diff, 1-click Restore
    await page.getByTestId('page-action-history').click();
    await expect(page.getByTestId('page-history-drawer')).toBeVisible();
    await page.getByTestId('history-save-snapshot-btn').click();
    await expect(page.getByTestId('history-snapshot-1')).toBeVisible();
    await page.getByTestId('history-close-btn').click();

    await editor.click();
    await page.keyboard.press('Enter');
    await page.keyboard.type('Second version extra line');
    await expect(editor).toContainText('Second version extra line');

    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-action-history').click();
    await page.getByTestId('history-snapshot-1').click();
    await expect(page.getByTestId('history-diff-view')).toContainText('Second version extra line');

    await page.getByTestId('history-restore-btn').click();
    await expect(page.getByTestId('page-history-drawer')).toBeHidden();
    await expect(editor).toContainText('First version body text');
    await expect(editor).not.toContainText('Second version extra line');

    // 5. Export Markdown & Export HTML via More > flyout
    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-menu-more-trigger').hover();
    await page.getByTestId('page-action-export-md').click();
    const mdExport = await page.evaluate(
      () =>
        (window as unknown as Record<string, { format: string; content: string }>)[
          '__yessonLastExport'
        ],
    );
    expect(mdExport?.format).toBe('markdown');
    expect(mdExport?.content).toContain('font: serif');
    expect(mdExport?.content).toContain('First version body text');

    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-menu-more-trigger').hover();
    await page.getByTestId('page-action-export-html').click();
    const htmlExport = await page.evaluate(
      () =>
        (window as unknown as Record<string, { format: string; content: string }>)[
          '__yessonLastExport'
        ],
    );
    expect(htmlExport?.format).toBe('html');
    expect(htmlExport?.content).toContain('<!DOCTYPE html>');
    expect(htmlExport?.content).toContain('First version body text');

    // 6. Lock page enforces read-only on client and unlock restores editability
    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-toggle-lock').click();
    await expect(page.getByTestId('page-locked-badge')).toBeVisible();
    await expect(page.getByTestId('page-title-input')).toBeDisabled();
    await expect(editor).toHaveAttribute('contenteditable', 'false');

    // Click Locked badge to unlock
    await page.getByTestId('page-locked-badge').click();
    await expect(page.getByTestId('page-title-input')).toBeEnabled();
    await expect(editor).toHaveAttribute('contenteditable', 'true');
  });
});
