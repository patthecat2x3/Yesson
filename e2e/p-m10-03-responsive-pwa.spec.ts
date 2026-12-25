import { expect, test } from '@playwright/test';

test.describe('P-M10-03: Responsive PWA / Mobile Layout (375px–768px) & Desktop Parity', () => {
  test('serves valid PWA manifest, mobile icons, and interactive install prompt banner', async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');

    // 1. Validate <link rel="manifest"> and <link rel="apple-touch-icon">
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifest.webmanifest',
    );
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
      'href',
      '/icons/apple-touch-icon.png',
    );

    // 2. Fetch and validate manifest.webmanifest + every mobile icon asset
    const manifestRes = await request.get('/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as {
      name: string;
      short_name: string;
      display: string;
      start_url: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };
    expect(manifest.name).toBe('Yesson');
    expect(manifest.short_name).toBe('Yesson');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.icons.some((i) => i.sizes === '192x192')).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '512x512')).toBe(true);
    expect(manifest.icons.some((i) => (i.purpose ?? '').includes('maskable'))).toBe(true);

    for (const icon of manifest.icons) {
      const iconRes = await request.get(icon.src);
      expect(iconRes.status(), `Expected 200 for ${icon.src}`).toBe(200);
    }
    const appleRes = await request.get('/icons/apple-touch-icon.png');
    expect(appleRes.status()).toBe(200);

    // 3. Fire browser `beforeinstallprompt` and verify install prompt banner + prompt invocation
    await page.evaluate(() => {
      (window as unknown as { __pwaPromptCalled?: boolean }).__pwaPromptCalled = false;
      const evt = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
        prompt: () => Promise<void>;
        userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
      };
      evt.prompt = async () => {
        (window as unknown as { __pwaPromptCalled?: boolean }).__pwaPromptCalled = true;
      };
      evt.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });
      window.dispatchEvent(evt);
    });

    await expect(page.getByTestId('pwa-install-banner')).toBeVisible();
    await page.getByTestId('pwa-install-btn').click();
    await expect(page.getByTestId('pwa-install-banner')).toHaveCount(0);
    const promptCalled = await page.evaluate(
      () => (window as unknown as { __pwaPromptCalled?: boolean }).__pwaPromptCalled,
    );
    expect(promptCalled).toBe(true);
  });

  test('renders touch slide-over sidebar drawer, bottom quick-nav bar, and floating mobile editor formatting bar at 375px', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');

    // Docked desktop sidebar is hidden; mobile drawer trigger and bottom quick-nav are visible
    await expect(page.getByTestId('page-tree-sidebar')).toHaveCount(0);
    await expect(page.getByTestId('mobile-sidebar-open-btn')).toBeVisible();
    await expect(page.getByTestId('mobile-bottom-nav')).toBeVisible();

    // Zero horizontal overflow on 375px mobile viewport
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    // Open touch slide-over sidebar drawer, navigate to Second Page, drawer auto-closes
    await page.getByTestId('mobile-sidebar-open-btn').click();
    await expect(page.getByTestId('mobile-sidebar-drawer')).toBeVisible();
    await page.getByTestId('tree-row-page-2').click();
    await expect(page.getByTestId('mobile-sidebar-drawer')).toHaveCount(0);
    await expect(page.getByTestId('page-title-input')).toHaveValue('Second Page');

    // Bottom quick-nav bar: Home, Search, Inbox, New Page
    await page.getByTestId('mobile-nav-home').click();
    await expect(page.getByTestId('view-home')).toBeVisible();

    await page.getByTestId('mobile-nav-search').click();
    await expect(page.getByTestId('quick-search-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('quick-search-modal')).toHaveCount(0);

    await page.getByTestId('mobile-nav-inbox').click();
    await expect(page.getByTestId('view-inbox')).toBeVisible();

    await page.getByTestId('mobile-nav-new-page').click();
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();

    // Focus editor -> floating mobile formatting bar appears above bottom bar/keyboard
    await editor.click();
    const mobileBar = page.getByTestId('mobile-editor-toolbar');
    await expect(mobileBar).toBeVisible();

    // Toggle Bold via floating mobile bar, type text, verify <strong>
    await page.getByTestId('mobile-fmt-bold').click();
    await expect(page.getByTestId('mobile-fmt-bold')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.type('Mobile bold note');
    await expect(editor.locator('strong')).toContainText('Mobile bold note');

    // Zero AI / billing labels in mobile bar or bottom nav (R1)
    const barText = (
      (await mobileBar.innerText()) +
      ' ' +
      (await page.getByTestId('mobile-bottom-nav').innerText())
    ).toLowerCase();
    expect(barText).not.toMatch(/\b(ask ai|upgrade|pricing|billing|pro plan)\b/);

    // Dismiss mobile formatting bar cleanly via Done button
    await page.getByTestId('mobile-fmt-done').click();
    await expect(mobileBar).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
  });

  for (const vp of [
    { label: '375px phone', width: 375, height: 812 },
    { label: '768px portrait tablet', width: 768, height: 1024 },
  ]) {
    test(`stacks multi-column layouts, Table view, and Board view into single column at ${vp.label}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/');

      const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
      await expect(editor).toBeVisible();

      // 1. Insert 2-column layout and assert vertical single-column stacking
      await editor.click();
      await page.keyboard.type('/2 columns', { delay: 10 });
      const twoColOpt = page.getByTestId('slash-option-columns_2');
      await expect(twoColOpt).toBeVisible();
      await twoColOpt.click();

      const colList = editor.locator('div[data-type="column-list"]').first();
      await expect(colList).toBeVisible();
      const flexDir = await colList.evaluate((el) => getComputedStyle(el).flexDirection);
      expect(flexDir).toBe('column');

      const colBoxes = await colList.locator('> div[data-type="column"]').evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, left: r.left, width: r.width };
        }),
      );
      expect(colBoxes.length).toBe(2);
      expect(colBoxes[1]!.top).toBeGreaterThanOrEqual(colBoxes[0]!.bottom - 2);

      // 2. Insert inline database -> Table view renders stacked single-column cards
      await editor.click();
      await page.keyboard.press('Control+End');
      await page.keyboard.press('Enter');
      await page.keyboard.type('/database', { delay: 10 });
      const inlineDbOpt = page.getByTestId('slash-option-database_inline');
      await expect(inlineDbOpt).toBeVisible();
      await inlineDbOpt.click();

      const inlineDb = page.locator('[data-db-mode="inline"]').first();
      await expect(inlineDb).toBeVisible();

      const tableView = inlineDb.getByTestId('db-table-view');
      await expect(tableView).toBeVisible();
      await expect(tableView).toHaveAttribute('data-layout', 'stacked');
      await expect(inlineDb.getByTestId('table-mobile-stack')).toBeVisible();

      // User can optionally switch to Table grid and back to Stacked cards
      await inlineDb.getByTestId('table-mobile-layout-toggle').click();
      await expect(tableView).toHaveAttribute('data-layout', 'grid');
      await inlineDb.getByTestId('table-mobile-layout-toggle').click();
      await expect(tableView).toHaveAttribute('data-layout', 'stacked');

      // 3. Switch to Board view -> columns stack vertically into single column
      const boardTab = inlineDb.locator('[data-testid^="db-view-tab-"]', { hasText: 'Board' });
      if ((await boardTab.count()) > 0 && (await boardTab.first().isVisible())) {
        await boardTab.first().click();
      } else {
        // Compact tab switcher on narrow widths
        await inlineDb.getByTestId('db-view-switcher-compact').click();
        await page.getByTestId('db-view-switcher-popover').getByTestId('db-view-tab-board').click();
      }

      const boardCols = inlineDb.getByTestId('board-columns-container');
      await expect(boardCols).toBeVisible();
      await expect(boardCols).toHaveAttribute('data-layout', 'stacked');
      const boardDir = await boardCols.evaluate((el) => getComputedStyle(el).flexDirection);
      expect(boardDir).toBe('column');

      const boardColRects = await boardCols
        .locator('> [data-testid^="board-column-"]')
        .evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, width: r.width };
          }),
        );
      expect(boardColRects.length).toBeGreaterThanOrEqual(2);
      expect(boardColRects[1]!.top).toBeGreaterThanOrEqual(boardColRects[0]!.bottom - 2);

      // Verify zero page-level horizontal overflow across the whole viewport
      const pageOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(pageOverflow).toBeLessThanOrEqual(1);
    });
  }

  test('preserves desktop layout (docked sidebar, side-by-side columns, grid Table, horizontal Kanban Board) at 1280px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    await expect(page.getByTestId('page-tree-sidebar')).toBeVisible();
    await expect(page.getByTestId('mobile-bottom-nav')).toHaveCount(0);
    await expect(page.getByTestId('mobile-sidebar-open-btn')).toHaveCount(0);

    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await editor.click();
    await expect(page.getByTestId('mobile-editor-toolbar')).toHaveCount(0);

    // 2 columns stay horizontal side-by-side on desktop
    await page.keyboard.type('/2 columns', { delay: 10 });
    await page.getByTestId('slash-option-columns_2').click();
    const colList = editor.locator('div[data-type="column-list"]').first();
    const flexDir = await colList.evaluate((el) => getComputedStyle(el).flexDirection);
    expect(flexDir).toBe('row');

    // Inline DB defaults to grid Table & horizontal kanban Board on desktop
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/database', { delay: 10 });
    await page.getByTestId('slash-option-database_inline').click();
    const inlineDb = page.locator('[data-db-mode="inline"]').first();
    await expect(inlineDb.getByTestId('db-table-view')).toHaveAttribute('data-layout', 'grid');

    await inlineDb.locator('[data-testid^="db-view-tab-"]', { hasText: 'Board' }).first().click();
    await expect(inlineDb.getByTestId('board-columns-container')).toHaveAttribute(
      'data-layout',
      'kanban',
    );
  });
});
