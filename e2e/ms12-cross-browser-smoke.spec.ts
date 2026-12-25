import { expect, type Page, test } from '@playwright/test';

function attachErrorGuard(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Ignore expected network-offline errors in standalone client preview when server is not running
      if (
        /Failed to load resource|ERR_CONNECTION_REFUSED|ERR_INTERNET_DISCONNECTED|NetworkError|Load failed|WebSocket/i.test(
          text,
        )
      ) {
        return;
      }
      errors.push(`console.error: ${text}`);
    }
  });
  return errors;
}

test.describe('P-M12-03: Multi-Browser Smoke Suite (Chromium, Firefox, WebKit)', () => {
  test('Editor: typing, Markdown shortcuts, Slash Menu blocks, Selection Toolbar & Undo/Redo', async ({
    page,
  }) => {
    const errors = attachErrorGuard(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();

    // 1. Page title & Markdown heading + bullet + todo shortcuts
    const titleInput = page.getByTestId('page-title-input');
    await titleInput.fill('Cross-Browser Smoke Page');
    await expect(titleInput).toHaveValue('Cross-Browser Smoke Page');

    await editor.click();
    await page.keyboard.type('# Engine Parity Heading', { delay: 10 });
    await expect(editor.locator('h1')).toContainText('Engine Parity Heading');

    await page.keyboard.press('Enter');
    await page.keyboard.type('- First bullet item', { delay: 10 });
    await expect(editor.locator('ul li')).toContainText('First bullet item');

    // Exit bullet list cleanly
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');

    // 2. Slash Menu keyboard navigation + Callout & 2-Column insertion
    await page.keyboard.type('/callout', { delay: 10 });
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.getByTestId('slash-option-callout').click();
    await page.keyboard.type('Cross-browser callout text', { delay: 10 });
    await expect(editor.locator('[data-type="callout"]')).toContainText(
      'Cross-browser callout text',
    );

    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/2 columns', { delay: 10 });
    const twoCols = page.getByTestId('slash-option-columns_2');
    await expect(twoCols).toBeVisible();
    await twoCols.click();
    const colList = editor.locator('div[data-type="column-list"]').first();
    await expect(colList).toBeVisible();
    const flexDir = await colList.evaluate((el) => getComputedStyle(el).flexDirection);
    expect(flexDir).toBe('row');

    // 3. Selection Toolbar formatting (Bold) + Undo/Redo
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('SelectMe', { delay: 10 });
    await page.keyboard.down('Shift');
    for (let i = 0; i < 'SelectMe'.length; i += 1) {
      await page.keyboard.press('ArrowLeft');
    }
    await page.keyboard.up('Shift');

    const toolbar = page.getByTestId('selection-toolbar');
    await expect(toolbar).toBeVisible({ timeout: 5_000 });
    await page.getByTestId('toolbar-bold').click();
    await expect(editor.locator('strong')).toContainText('SelectMe');

    // Undo removes the bold mark or last edit cleanly across browsers
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.press(`${mod}+z`);
    await page.waitForTimeout(100);
    await page.keyboard.press(`${mod}+Shift+z`);
    await page.waitForTimeout(100);

    expect(errors).toEqual([]);
  });

  test('Databases & Peek: inline DB CRUD, Table/Board/Calendar switching, Side & Center Peek', async ({
    page,
  }) => {
    const errors = attachErrorGuard(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();

    // Insert inline database
    await editor.click();
    await page.keyboard.type('/database', { delay: 10 });
    const inlineDbOption = page.getByTestId('slash-option-database_inline');
    await expect(inlineDbOption).toBeVisible();
    await inlineDbOption.click();

    const inlineDb = page.locator('[data-db-mode="inline"]').first();
    await expect(inlineDb).toBeVisible();

    // Add a row and edit its title
    await inlineDb.getByTestId('table-new-row-btn').click();
    const firstRow = inlineDb.locator('[data-testid^="table-row-"]').first();
    await expect(firstRow).toBeVisible();
    const titleCell = firstRow.locator('[data-testid^="table-cell-"]').first();
    await titleCell.click();
    const titleCellInput = titleCell.locator('input').first();
    await titleCellInput.fill('CrossBrowser Task Alpha');
    await titleCellInput.press('Enter');
    await expect(inlineDb).toContainText('CrossBrowser Task Alpha');

    // Switch to Board view & Calendar view
    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-board').click();
    await expect(inlineDb.getByTestId('board-columns-container')).toBeVisible();
    await expect(inlineDb).toContainText('CrossBrowser Task Alpha');

    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-calendar').click();
    await expect(inlineDb.getByTestId('db-calendar-view')).toBeVisible();

    // Return to Table view and open Row in Side Peek -> switch to Center Peek -> edit body -> Escape
    await inlineDb.locator('[data-testid^="db-view-tab-"]').first().click();
    await expect(inlineDb.getByTestId('db-table-view')).toBeVisible();

    const targetCell = inlineDb.getByTestId('table-cell-0-0');
    await targetCell.hover();
    const openRowBtn = inlineDb.locator('[data-testid^="open-row-btn-"]').first();
    await expect(openRowBtn).toBeVisible();
    await openRowBtn.click();

    const peekOverlay = page.getByTestId('peek-container');
    await expect(peekOverlay).toBeVisible();

    const peekEditor = page.locator('[data-testid="yesson-editor-peek"] .ProseMirror');
    await expect(peekEditor).toBeVisible();
    await peekEditor.click();
    await page.keyboard.type('Peek body synced across engines', { delay: 10 });
    await expect(peekEditor).toContainText('Peek body synced across engines');

    // Switch to Center Peek
    const centerPeekBtn = page.getByTestId('peek-mode-center');
    await expect(centerPeekBtn).toBeVisible();
    await centerPeekBtn.click();
    await expect(peekOverlay).toHaveAttribute('data-peek-mode', 'center');

    // Dismiss cleanly with Escape (1st Escape selects block, 2nd clears & blurs editor, 3rd closes Peek)
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!(await peekOverlay.isVisible().catch(() => false))) break;
      await page.keyboard.press('Escape');
      await page.waitForTimeout(80);
    }
    await expect(peekOverlay).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('Mobile PWA Layout (375x812): manifest, touch drawer, bottom nav, floating toolbar & single-column stacking', async ({
    page,
    request,
  }) => {
    const errors = attachErrorGuard(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');

    // W3C PWA manifest & mobile icons reachable
    const manifestRes = await request.get('/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as {
      name: string;
      display: string;
      icons: Array<{ src: string }>;
    };
    expect(manifest.name).toBe('Yesson');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(3);

    // Mobile shell controls visible, docked sidebar hidden, zero horizontal overflow
    await expect(page.getByTestId('page-tree-sidebar')).toHaveCount(0);
    await expect(page.getByTestId('mobile-sidebar-open-btn')).toBeVisible();
    await expect(page.getByTestId('mobile-bottom-nav')).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    // Touch slide-over sidebar drawer -> select Second Page -> auto-closes
    await page.getByTestId('mobile-sidebar-open-btn').click();
    await expect(page.getByTestId('mobile-sidebar-drawer')).toBeVisible();
    await page.getByTestId('tree-row-page-2').click();
    await expect(page.getByTestId('mobile-sidebar-drawer')).toHaveCount(0);
    await expect(page.getByTestId('page-title-input')).toHaveValue('Second Page');

    // Bottom quick-nav -> New Page -> floating mobile editor formatting bar
    await page.getByTestId('mobile-nav-new-page').click();
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();
    await editor.click();
    await expect(page.getByTestId('mobile-editor-toolbar')).toBeVisible();

    // 2-column block & inline DB Table stack vertically into single column on 375px
    await page.keyboard.type('/2 columns', { delay: 10 });
    await page.getByTestId('slash-option-columns_2').click();
    const colList = editor.locator('div[data-type="column-list"]').first();
    await expect(colList).toBeVisible();
    expect(await colList.evaluate((el) => getComputedStyle(el).flexDirection)).toBe('column');

    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/database', { delay: 10 });
    await page.getByTestId('slash-option-database_inline').click();
    const inlineDb = page.locator('[data-db-mode="inline"]').first();
    await expect(inlineDb.getByTestId('db-table-view')).toHaveAttribute('data-layout', 'stacked');

    const overflowAfter = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflowAfter).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });

  test('Offline IndexedDB Persistence: y-indexeddb body, nav tree title & offline pin survive hard reload', async ({
    page,
    context,
  }) => {
    const errors = attachErrorGuard(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    const titleInput = page.getByTestId('page-title-input');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();

    const sentinelTitle = 'Offline IDB Verified Page';
    const sentinelBody = 'Persisted cleanly inside y-indexeddb across Chromium Firefox WebKit';

    await titleInput.fill(sentinelTitle);
    await editor.click();
    await page.keyboard.type(sentinelBody, { delay: 10 });
    await expect(editor).toContainText(sentinelBody);

    // Pin page "Available offline" via PageMenu
    await page.getByTestId('page-menu-trigger').click();
    const offlineToggle = page.getByTestId('page-toggle-available-offline');
    await expect(offlineToggle).toBeVisible();
    await offlineToggle.click();
    await expect(offlineToggle).toHaveAttribute('data-offline-pinned', 'true');
    await page.keyboard.press('Escape');

    // Wait for coalesced y-indexeddb write (350ms) + nav-tree idle cache (500ms)
    await page.waitForTimeout(1_000);

    // Verify IndexedDB stores were actually created & populated in this browser engine
    const idbCheck = await page.evaluate(async () => {
      const readNav = () =>
        new Promise<boolean>((resolve) => {
          const req = indexedDB.open('yesson-offline-cache-v1', 1);
          req.onerror = () => resolve(false);
          req.onsuccess = () => {
            const db = req.result;
            try {
              const tx = db.transaction(['offline_pins', 'nav_tree'], 'readonly');
              const pinsReq = tx.objectStore('offline_pins').getAll();
              const navReq = tx.objectStore('nav_tree').getAll();
              tx.oncomplete = () => {
                db.close();
                const pins = Array.isArray(pinsReq.result) ? pinsReq.result : [];
                const navs = Array.isArray(navReq.result) ? navReq.result : [];
                resolve(pins.length > 0 && navs.length > 0);
              };
              tx.onerror = () => {
                db.close();
                resolve(false);
              };
            } catch {
              db.close();
              resolve(false);
            }
          };
        });
      return readNav();
    });
    expect(idbCheck).toBe(true);

    // Hard reload and verify title, Yjs body content, and offline pin survive
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-testid="yesson-editor"] .ProseMirror')).toContainText(
      sentinelBody,
      { timeout: 15_000 },
    );
    await expect(page.getByTestId('page-title-input')).toHaveValue(sentinelTitle, {
      timeout: 10_000,
    });

    // Simulate offline network state and verify offline badge + offline editing continue cleanly
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.getByTestId('topbar-offline-badge')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId('topbar-offline-badge')).toHaveAttribute(
      'data-sync-state',
      'offline',
    );

    const offlineEditor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await offlineEditor.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' and offline edit', { delay: 10 });
    await expect(offlineEditor).toContainText('and offline edit');

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    expect(errors).toEqual([]);
  });
});
