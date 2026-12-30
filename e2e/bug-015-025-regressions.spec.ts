import { expect, test } from '@playwright/test';

test.describe('MS-12 Core UI/UX Defect Sweep Regressions (BUG-015..BUG-025)', () => {
  test('BUG-015: MobileEditorToolbar Undo/Redo and block Indent/Outdent work on Yjs pages with zero errors', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      hasTouch: true,
    });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();

    await editor.click();
    await page.keyboard.type('First block');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Second block');
    await expect(page.getByTestId('mobile-editor-toolbar')).toBeVisible();

    // Undo via mobile toolbar button (must call yjsUndo with 0 errors)
    await page.getByTestId('mobile-fmt-undo').click();
    await expect(editor).not.toContainText('Second block');
    expect(pageErrors).toEqual([]);

    // Redo via mobile toolbar button (must call yjsRedo with 0 errors)
    await page.getByTestId('mobile-fmt-redo').click();
    await expect(editor).toContainText('Second block');
    expect(pageErrors).toEqual([]);

    // Indent / Outdent regular paragraph block via mobile toolbar
    await page.getByTestId('mobile-fmt-indent').click();
    await expect(editor.locator('[data-type="nested-children"]')).toHaveCount(1);
    await page.getByTestId('mobile-fmt-outdent').click();
    await expect(editor.locator('[data-type="nested-children"]')).toHaveCount(0);
    expect(pageErrors).toEqual([]);

    await context.close();
  });

  test('BUG-017 & BUG-023: Peek Share opens ShareMenu for peeked page and Ctrl+F opens single FindReplaceBar in active pane only', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page.locator('[data-testid="yesson-editor"] .ProseMirror')).toBeVisible();

    // Open Second Page in Side Peek
    await page.getByTestId('tree-row-page-2').click({ modifiers: ['Alt'] });
    const peek = page.getByTestId('peek-container');
    await expect(peek).toBeVisible();

    // BUG-017: Clicking Share inside Peek opens ShareMenu popover with zero errors
    await page.getByTestId('peek-share-btn').click();
    await expect(page.getByTestId('share-popover')).toBeVisible();
    await expect(page.getByTestId('share-tab-publish')).toBeVisible();
    expect(pageErrors).toEqual([]);

    // Close Share popover with Escape (Peek remains open)
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('share-popover')).toHaveCount(0);
    await expect(peek).toBeVisible();

    // BUG-023: Pressing Ctrl+F while Peek is open opens exactly ONE FindReplaceBar (inside Peek)
    await page.keyboard.press('Control+f');
    await expect(page.locator('[data-testid="find-replace-bar"]')).toHaveCount(1);
    await expect(peek.getByTestId('find-replace-bar')).toBeVisible();

    // Dismiss Find bar and verify Ctrl+F does NOT open behind Quick Search modal
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="find-replace-bar"]')).toHaveCount(0);

    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('quick-search-modal')).toBeVisible();
    await page.keyboard.press('Control+f');
    await expect(page.locator('[data-testid="find-replace-bar"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
  });

  test('BUG-021 & BUG-022: Enter on @remind opens reminder picker, Escape dismisses emoji picker, and docked Comments sidebar allows Ctrl+K', async ({
    page,
  }) => {
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();

    // BUG-022: Open Comments sidebar and verify Ctrl+K Quick Search still works
    await page.getByTestId('topbar-comments-btn').click();
    await expect(page.getByTestId('comments-sidebar-panel')).toBeVisible();

    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('quick-search-modal')).toBeVisible();

    // Escape closes Quick Search first, keeping Comments sidebar open; second Escape closes Comments
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('quick-search-modal')).toHaveCount(0);
    await expect(page.getByTestId('comments-sidebar-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('comments-sidebar-panel')).toHaveCount(0);

    // BUG-021a: Type @, arrow down to Remind, press Enter -> reminder picker opens
    await editor.click();
    await page.keyboard.type('@');
    await expect(page.getByTestId('mention-popover')).toBeVisible();

    for (let i = 0; i < 10; i += 1) {
      const selected = await page
        .getByTestId('mention-option-remind')
        .getAttribute('aria-selected');
      if (selected === 'true') break;
      await page.keyboard.press('ArrowDown');
    }
    await expect(page.getByTestId('mention-option-remind')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('mention-remind-picker')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('mention-popover')).toHaveCount(0);

    // BUG-021b: Escape in :emoji: picker cleanly dismisses plugin state
    await page.keyboard.type(' :smi');
    await expect(page.getByTestId('emoji-picker-popover')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('emoji-picker-popover')).toHaveCount(0);
  });

  test('BUG-020: Calendar No-date popover keeps dragged item mounted and Timeline Today resets scroll after panning', async ({
    page,
  }) => {
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();

    // Insert an inline database via slash command
    await editor.click();
    await page.keyboard.type('/database - inline');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.keyboard.press('Enter');

    const dbContainer = page.locator('[data-db-mode="inline"]').first();
    await expect(dbContainer).toBeVisible();

    // Add a blank undated row via New button and explicitly edit its title cell
    const initialRowCount = await dbContainer.locator('[data-testid^="table-row-"]').count();
    await dbContainer.getByTestId('db-new-row-btn').click();
    await expect(dbContainer.locator('[data-testid^="table-row-"]')).toHaveCount(
      initialRowCount + 1,
    );
    const newRowFirstCell = dbContainer
      .locator('[data-testid^="table-row-"]')
      .last()
      .locator('[data-testid^="table-cell-"]')
      .first();
    const newRowTitleInput = newRowFirstCell.locator('input:not([type="checkbox"])').first();
    if (!(await newRowTitleInput.isVisible().catch(() => false))) {
      await newRowFirstCell.click();
    }
    await expect(newRowTitleInput).toBeVisible();
    await newRowTitleInput.fill('Undated Calendar Task');
    await newRowTitleInput.press('Enter');
    await expect(dbContainer).toContainText('Undated Calendar Task');

    // Switch to Calendar view (handles both inline compact dropdown and full-page tabs)
    const switchView = async (viewType: 'calendar' | 'timeline') => {
      const compactBtn = dbContainer.getByTestId('db-view-switcher-compact');
      if (await compactBtn.isVisible()) {
        await compactBtn.click();
        await page.getByTestId(`db-view-tab-${viewType}`).click();
      } else {
        await dbContainer.getByTestId(`db-view-tab-${viewType}`).click();
      }
    };

    await switchView('calendar');
    await expect(dbContainer.getByTestId('db-calendar-view')).toBeVisible();

    // Open No date tray and verify dragstart keeps item mounted in DOM while hiding popover
    await dbContainer.getByTestId('calendar-nodate-toggle').click();
    await expect(page.getByTestId('calendar-nodate-popover')).toBeVisible();
    const undatedItem = page
      .getByTestId('calendar-nodate-popover')
      .locator('button', { hasText: 'Undated Calendar Task' });
    await expect(undatedItem).toBeVisible();

    await undatedItem.dispatchEvent('dragstart', {
      dataTransfer: await page.evaluateHandle(() => new DataTransfer()),
    });
    // Must remain attached in DOM (not synchronously unmounted!)
    await expect(undatedItem).toBeAttached();
    await undatedItem.dispatchEvent('dragend');

    // Switch to Timeline view, pan forward twice, then click Today
    await switchView('timeline');
    await expect(dbContainer.getByTestId('db-timeline-view')).toBeVisible();

    await dbContainer.getByTestId('timeline-next-btn').click();
    await dbContainer.getByTestId('timeline-next-btn').click();
    await dbContainer.getByTestId('timeline-today-btn').click();
    await expect(dbContainer.getByTestId('timeline-today-line')).toBeVisible();
  });

  test('BUG-025: Desktop yesson://search?q=<query> deep link pre-fills Quick Search query', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      let pendingLink: string | null = 'yesson://search?q=Second';
      const win = window as unknown as Record<string, unknown>;
      win['isTauri'] = true;
      win['__TAURI_INTERNALS__'] = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => 1,
        unregisterCallback: () => {},
        invoke: async (cmd: string) => {
          if (cmd === 'desktop_get_config') {
            return {
              activeServerUrl: null,
              activeWsUrl: null,
              profiles: [],
              quickSearchShortcut: 'CmdOrControl+Shift+Space',
              quickCaptureShortcut: 'CmdOrControl+Shift+K',
              closeToTray: true,
              nativeNotifications: true,
              onboardingCompleted: true,
            };
          }
          if (cmd === 'app_get_platform_info') {
            return { platform: 'windows', version: '2.1.0', canAutoUpdate: true };
          }
          if (cmd === 'desktop_take_pending_deep_link') {
            const out = pendingLink;
            pendingLink = null;
            return out;
          }
          return null;
        },
      };
    });

    await page.goto('/');
    await expect(page.getByTestId('quick-search-modal')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('quick-search-input')).toHaveValue('Second');
    await expect(page.getByTestId('quick-search-item-page-2')).toBeVisible();
  });
});
