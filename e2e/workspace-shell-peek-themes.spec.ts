import { expect, test } from '@playwright/test';

test.describe('P-M02-01 — Workspace Shell, Sidebar, Peek Modes, Breadcrumbs & Themes', () => {
  test('sidebar shell: workspace switcher, primary/section/bottom links, zero AI/upgrade, resizable width, Ctrl+\\ collapse & hover-peek', async ({
    page,
  }) => {
    await page.goto('/');

    const sidebar = page.getByTestId('page-tree-sidebar');
    await expect(sidebar).toBeVisible();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');

    // Verify zero AI / upgrade / billing / pricing buttons in sidebar (R1)
    const sidebarText = await sidebar.innerText();
    expect(sidebarText).not.toMatch(/\bAI\b|Ask AI|Upgrade|Billing|Subscribe|Pricing/i);

    // Primary links: Search, Home, Inbox, Graph [EXTRA]
    await expect(page.getByTestId('sidebar-nav-search')).toBeVisible();
    await expect(page.getByTestId('sidebar-nav-home')).toBeVisible();
    await expect(page.getByTestId('sidebar-nav-inbox')).toBeVisible();
    await expect(page.getByTestId('sidebar-nav-graph')).toBeVisible();

    // Collapsible sections: Teamspaces, Private (Shared stays hidden when empty for calm Notion sidebar)
    await expect(page.getByTestId('teamspaces-section')).toBeVisible();
    await expect(page.getByTestId('shared-section')).toHaveCount(0);
    await expect(page.getByTestId('pages-tree-section')).toBeVisible();

    // Bottom utility links inside 4-dot More menu: Settings, Templates, Trash
    await page.getByTestId('sidebar-more-btn').click();
    await expect(page.getByTestId('open-settings-btn')).toBeVisible();
    await expect(page.getByTestId('open-templates-btn')).toBeVisible();
    await expect(page.getByTestId('open-trash-btn')).toBeVisible();
    await page.keyboard.press('Escape');

    // Switch primary views: Home -> Graph -> back to Page
    await page.getByTestId('sidebar-nav-home').click();
    await expect(page.getByTestId('view-home')).toBeVisible();
    await page.getByTestId('sidebar-nav-graph').click();
    await expect(page.getByTestId('view-graph')).toBeVisible();
    await page.getByTestId('tree-row-page-1').click();
    await expect(page.locator('[data-testid="yesson-editor"] .ProseMirror')).toBeVisible();

    // Resize sidebar width & verify persistence across reload
    const initialBox = await sidebar.boundingBox();
    expect(initialBox).not.toBeNull();
    const handle = page.getByTestId('sidebar-resize-handle');
    const handleBox = await handle.boundingBox();
    expect(handleBox).not.toBeNull();

    await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + 120);
    await page.mouse.down();
    await page.mouse.move(handleBox!.x + 80, handleBox!.y + 120, { steps: 6 });
    await page.mouse.up();

    const resizedBox = await sidebar.boundingBox();
    expect(resizedBox!.width).toBeGreaterThan(initialBox!.width + 40);

    await page.reload();
    const persistedBox = await page.getByTestId('page-tree-sidebar').boundingBox();
    expect(Math.abs(persistedBox!.width - resizedBox!.width)).toBeLessThanOrEqual(2);

    // Smooth collapse via Ctrl+\
    await page.keyboard.press('Control+Backslash');
    await expect(page.getByTestId('page-tree-sidebar')).toHaveAttribute('data-collapsed', 'true');
    await expect(page.getByTestId('sidebar-open-btn')).toBeVisible();

    // Left-edge hover-peek reveals floating sidebar
    const hoverZone = page.getByTestId('sidebar-hover-zone');
    const hzBox = await hoverZone.boundingBox();
    expect(hzBox).not.toBeNull();
    await page.mouse.move(hzBox!.x + 4, hzBox!.y + 120);
    await expect(page.getByTestId('sidebar-hover-peek')).toBeVisible();

    // Move away dismisses hover-peek; Ctrl+\ re-expands docked sidebar
    await page.mouse.move(600, 300);
    await expect(page.getByTestId('sidebar-hover-peek')).toBeHidden();
    await page.keyboard.press('Control+Backslash');
    await expect(page.getByTestId('page-tree-sidebar')).toHaveAttribute('data-collapsed', 'false');

    // Workspace Switcher: create & switch to a second workspace
    await page.getByTestId('workspace-switcher-btn').click();
    const switcher = page.getByTestId('workspace-switcher-popover');
    await expect(switcher).toBeVisible();
    expect(await switcher.innerText()).not.toMatch(/Upgrade|Billing|Plan|\bAI\b/i);
    await page.getByTestId('create-workspace-btn').click();
    await page.getByTestId('new-workspace-input').fill('Engineering HQ');
    await page.getByTestId('new-workspace-submit').click();
    await expect(page.getByTestId('workspace-switcher-btn')).toContainText('Engineering HQ');
  });

  test('top bar breadcrumbs with middle-overflow dropdown, Back/Forward history, and URL-synced Side/Center/Full peek transitions', async ({
    page,
  }) => {
    await page.goto('/');

    // Build a 4-level hierarchy: page-1 -> page-2 -> Level 3 -> Level 4
    await page.getByTestId('tree-row-page-2').hover();
    await page.getByTestId('tree-add-child-page-2').click();
    await page.getByTestId('page-title-input').fill('Level 3');

    const level3Row = page.locator('[data-testid^="tree-row-"]', { hasText: 'Level 3' }).first();
    const level3Id = (await level3Row.getAttribute('data-testid'))!.replace('tree-row-', '');

    await level3Row.hover();
    await page.getByTestId(`tree-add-child-${level3Id}`).click();
    await page.getByTestId('page-title-input').fill('Level 4');

    // Top bar breadcrumbs should truncate middle ancestor (page-2) into overflow dropdown
    await expect(page.getByTestId('topbar-breadcrumbs')).toBeVisible();
    await expect(page.getByTestId('breadcrumb-overflow-trigger')).toBeVisible();
    await page.getByTestId('breadcrumb-overflow-trigger').click();
    await expect(page.getByTestId('breadcrumb-overflow-menu')).toBeVisible();
    await expect(page.getByTestId('breadcrumb-overflow-item-page-2')).toBeVisible();

    // Navigate to hidden ancestor via overflow dropdown
    await page.getByTestId('breadcrumb-overflow-item-page-2').click();
    await expect(page.getByTestId('page-title-input')).toHaveValue('Second Page');

    // Back / Forward history stack
    const backBtn = page.getByTestId('nav-back-btn');
    const fwdBtn = page.getByTestId('nav-forward-btn');
    await expect(backBtn).toBeEnabled();
    await backBtn.click();
    await expect(page.getByTestId('page-title-input')).toHaveValue('Level 4');
    await expect(fwdBtn).toBeEnabled();
    await fwdBtn.click();
    await expect(page.getByTestId('page-title-input')).toHaveValue('Second Page');

    // Share stub & Updates | Analytics docked panel button
    await page.getByTestId('topbar-share-btn').click();
    await expect(page.getByTestId('share-popover')).toBeVisible();
    expect(await page.getByTestId('share-popover').innerText()).not.toMatch(/Upgrade|Billing/i);
    await page.keyboard.press('Escape');
    await page.getByTestId('topbar-updates-btn').click();
    await expect(page.getByTestId('updates-drawer')).toBeVisible();
    await page.getByTestId('right-panel-collapse-btn').click();

    // Navigate to page-1, then open page-2 in Side Peek
    await page.getByTestId('tree-row-page-1').click();
    await page.getByTestId('tree-row-page-2').hover();
    await page.getByTestId('tree-more-page-2').click();
    await page.getByTestId('tree-action-side-peek-page-2').click();

    const peekContainer = page.getByTestId('peek-container');
    await expect(peekContainer).toBeVisible();
    await expect(peekContainer).toHaveAttribute('data-peek-mode', 'side');
    expect(page.url()).toContain('peek=page-2');
    expect(page.url()).toContain('pm=side');

    // Type inside Side Peek editor
    const peekEditor = page.locator('[data-testid="yesson-editor-peek"] .ProseMirror');
    await peekEditor.click();
    await page.keyboard.type('Seamless peek state preserved');
    await expect(peekEditor).toContainText('Seamless peek state preserved');

    // Switch Side Peek -> Center Peek without losing content or focus
    await page.getByTestId('peek-mode-center').click();
    await expect(peekContainer).toHaveAttribute('data-peek-mode', 'center');
    expect(page.url()).toContain('peek=page-2');
    expect(page.url()).toContain('pm=center');
    await expect(peekEditor).toContainText('Seamless peek state preserved');

    // Switch Center Peek -> Full Page without losing content or editor focus
    await page.getByTestId('peek-expand-full').click();
    await expect(page.getByTestId('peek-container')).toHaveCount(0);
    expect(page.url()).toContain('p=page-2');
    expect(page.url()).not.toContain('peek=');

    const fullEditor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(fullEditor).toContainText('Seamless peek state preserved');
    // Verify editor focus was preserved/restored by typing directly
    await page.keyboard.type(' + full');
    await expect(fullEditor).toContainText('Seamless peek state preserved + full');
  });

  test('themes & user preferences: Ctrl+Shift+L toggle, Light/Dark/System & locale persistence', async ({
    page,
  }) => {
    await page.goto('/');
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-theme', 'light');

    // Quick toggle via Ctrl+Shift+L — syncs BOTH data-theme and .dark class
    await page.keyboard.press('Control+Shift+KeyL');
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(html).toHaveClass(/\bdark\b/);
    await page.keyboard.press('Control+Shift+KeyL');
    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect(html).not.toHaveClass(/\bdark\b/);

    // Open Settings modal via 4-dot More menu -> choose Dark, Vietnamese, Tokyo timezone, Sunday start-of-week
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await expect(page.getByTestId('settings-modal')).toBeVisible();

    await page.getByTestId('theme-option-dark').click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(html).toHaveAttribute('data-theme-preference', 'dark');

    await page.getByTestId('theme-option-system').click();
    await expect(html).toHaveAttribute('data-theme-preference', 'system');

    await page.getByTestId('theme-option-dark').click();
    await page.getByTestId('pref-language').click();
    await page.getByTestId('pref-language-option-vi-VN').click();
    await page.getByTestId('pref-timezone').click();
    await page.getByTestId('pref-timezone-option-Asia/Tokyo').click();
    await page.getByTestId('pref-start-of-week').click();
    await expect(page.getByTestId('pref-start-of-week')).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('close-settings-modal').click();

    // Reload and verify all preferences persisted
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(html).toHaveClass(/\bdark\b/);
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await expect(page.getByTestId('pref-language')).toHaveAttribute('data-value', 'vi-VN');
    await expect(page.getByTestId('pref-timezone')).toHaveAttribute('data-value', 'Asia/Tokyo');
    await expect(page.getByTestId('pref-start-of-week')).toHaveAttribute('aria-checked', 'false');
  });
});
