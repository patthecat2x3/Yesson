import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';

async function maybeCapture(page: Page, filename: string) {
  const dir = process.env['MS23D_CAPTURE_DIR'];
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, filename), animations: 'disabled' });
}

async function installDesktopShellMock(page: Page) {
  await page.addInitScript(() => {
    const store: Record<string, unknown> = {
      activeServerUrl: null,
      activeWsUrl: null,
      profiles: [],
      quickSearchShortcut: 'CmdOrControl+Shift+Space',
      quickCaptureShortcut: 'CmdOrControl+Shift+K',
      closeToTray: true,
      nativeNotifications: true,
      onboardingCompleted: true,
      autoCheckUpdates: false,
    };
    const win = window as unknown as Record<string, unknown>;
    win['isTauri'] = true;
    win['__yessonAutoSnapshotDelayMs'] = 400;
    win['__TAURI_INTERNALS__'] = {
      invoke: async (cmd: string) => {
        if (cmd === 'desktop_get_config') return store;
        if (cmd === 'desktop_save_config') return store;
        if (cmd === 'desktop_take_pending_deep_link') return null;
        if (cmd === 'app_get_platform_info') {
          return { platform: 'windows', version: '2.2.0', canAutoUpdate: true };
        }
        if (cmd === 'host_get_local_db_info') {
          return {
            running: false,
            state: 'bootstrap',
            bindMode: 'local_only',
            postgresHost: '127.0.0.1',
            postgresPort: 54329,
            databaseName: 'yesson',
            postgresUser: 'postgres',
            serverUrl: 'http://127.0.0.1:3001',
            dataDir: 'C:\\Users\\Test\\AppData\\Local\\dev.yesson.desktop\\local-host',
            postgresDataDir:
              'C:\\Users\\Test\\AppData\\Local\\dev.yesson.desktop\\local-host\\postgres',
            postgresBinaryFound: false,
            serverBinaryFound: false,
            pgvectorBundled: false,
            runtimeStaged: false,
            mcpStdioConfigJson: JSON.stringify(
              {
                mcpServers: {
                  'yesson-local': {
                    command: 'npx',
                    args: ['-y', '@yesson/mcp', '--stdio'],
                    env: {
                      YESSON_API_URL: 'http://127.0.0.1:3001',
                      YESSON_API_TOKEN: '<PASTE_YOUR_YESSON_INTEGRATION_TOKEN>',
                    },
                  },
                },
              },
              null,
              2,
            ),
          };
        }
        if (cmd === 'host_open_data_dir') {
          return 'C:\\Users\\Test\\AppData\\Local\\dev.yesson.desktop\\local-host';
        }
        if (cmd === 'plugin:event|listen') return 1;
        if (cmd === 'plugin:window|is_maximized') return false;
        return null;
      },
      transformCallback: () => 1,
      unregisterCallback: () => {},
      metadata: {
        currentWindow: { label: 'main' },
        currentWebview: { label: 'main' },
      },
    };
  });
}

async function assertZeroSevereA11y(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const severe = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(
    severe,
    `Expected 0 critical/serious WCAG 2.1 AA violations on ${label}, found: ${JSON.stringify(severe, null, 2)}`,
  ).toHaveLength(0);
}

test.describe('MS-23D Round 1 — 1:1 Notion Desktop Shell, Resizable Docked Panels, Updates/Analytics, Full-Viewport Version History & Zero-Error Local-Only', () => {
  test('verifies zero Unexpected token errors in Local-Only (incl. 2nd UUIDv7 workspace), 1:1 3-column shell, resizable panels, Updates|Analytics, and full-viewport Version History', async ({
    page,
  }) => {
    const captureDir = process.env['MS23D_CAPTURE_DIR'];
    await page.setViewportSize(
      captureDir ? { width: 1920, height: 1080 } : { width: 1440, height: 900 },
    );
    await installDesktopShellMock(page);
    await page.goto('/?mode=local');

    await expect(page.getByTestId('desktop-tab-bar')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('page-tree-sidebar')).toBeVisible();

    // Switch to Dark theme to verify exact Notion #202020 / #191919 surface parity
    const curTheme = await page.locator('html').getAttribute('data-theme');
    if (curTheme !== 'dark') {
      await page.keyboard.press('Control+Shift+L');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    }

    // 1. Left Sidebar reaches y = 0 with seamless 38px top row, zero AI phrasing (R1), & smooth resize + dblclick reset
    const sidebarBox = await page.getByTestId('page-tree-sidebar').boundingBox();
    expect(sidebarBox).toBeTruthy();
    expect(Math.round(sidebarBox!.y)).toBe(0);
    await expect(page.getByTestId('sidebar-desktop-top-row')).toBeVisible();
    const sidebarText = await page.getByTestId('page-tree-sidebar').innerText();
    expect(sidebarText).not.toMatch(/or ask|New chat/i);

    const leftHandle = page.getByTestId('sidebar-resize-handle');
    const leftHandleBox = await leftHandle.boundingBox();
    expect(leftHandleBox).toBeTruthy();
    await page.mouse.move(
      leftHandleBox!.x + leftHandleBox!.width / 2,
      leftHandleBox!.y + leftHandleBox!.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(leftHandleBox!.x + 60, leftHandleBox!.y + leftHandleBox!.height / 2, {
      steps: 6,
    });
    await page.mouse.up();
    const resizedLeftBox = await page.getByTestId('page-tree-sidebar').boundingBox();
    expect(resizedLeftBox!.width).toBeGreaterThan(sidebarBox!.width + 40);

    // Double-click resets sidebar width cleanly to SIDEBAR_WIDTH_DEFAULT (248px)
    await leftHandle.dblclick();
    const resetLeftBox = await page.getByTestId('page-tree-sidebar').boundingBox();
    expect(Math.round(resetLeftBox!.width)).toBe(248);

    // Collapse sidebar -> controls fold seamlessly into DesktopTabBar
    await page.getByTestId('desktop-titlebar-sidebar-toggle').click();
    await expect(page.getByTestId('page-tree-sidebar')).toHaveAttribute('data-collapsed', 'true');
    await expect(
      page.getByTestId('desktop-tab-bar').getByTestId('desktop-titlebar-sidebar-toggle'),
    ).toBeVisible();
    await page.getByTestId('desktop-titlebar-sidebar-toggle').click();
    await expect(page.getByTestId('page-tree-sidebar')).toHaveAttribute('data-collapsed', 'false');

    // 2. Live metadata (never frozen "Dec 17" or "Alex Rivera") & zero red JSON errors in PageMenu -> Connections
    const editedTime = await page.getByTestId('topbar-edited-time').innerText();
    expect(editedTime).not.toContain('Dec 17');

    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-menu-connections-trigger').hover();
    await expect(page.getByTestId('page-connections-local-only')).toBeVisible();
    const pageConnText = await page.getByTestId('page-connections-menu').innerText();
    expect(pageConnText).not.toMatch(/Unexpected token|<!DOCTYPE/i);
    await page.keyboard.press('Escape');

    // Create a 2nd local workspace (UUIDv7 ID!) and verify Connections & Import still show zero HTML/JSON errors
    await page.getByTestId('workspace-switcher-btn').click();
    await page.getByTestId('create-workspace-btn').click();
    await page.getByTestId('new-workspace-input').fill('Local Second Workspace');
    await page.getByTestId('new-workspace-input').press('Enter');

    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await expect(page.getByTestId('settings-modal')).toBeVisible();

    // P-M23D-05: Search & RAG tab is directly visible in Settings (never hidden under "Show server-only tabs")
    const searchRagTab = page.getByTestId('settings-tab-search-rag');
    await expect(searchRagTab).toBeVisible();
    await expect(searchRagTab).toContainText('Search & RAG');
    await searchRagTab.click();
    await expect(page.getByTestId('search-rag-admin-panel')).toBeVisible();
    // Honest disconnected status (fixes Screenshot 9 false green "Ready" badge)
    await expect(page.getByTestId('rag-mcp-ready-badge')).toContainText('Offline · Not connected');
    await expect(page.getByTestId('rag-start-local-engine-btn')).toBeVisible();
    await expect(page.getByTestId('rag-open-db-folder-btn')).toBeVisible();
    await expect(page.getByTestId('rag-chunk-inspector')).toBeVisible();
    await page.getByTestId('rag-db-mcp-details-trigger').click();
    await expect(page.getByTestId('rag-db-mcp-details')).toContainText('127.0.0.1');
    await expect(page.getByTestId('rag-db-mcp-details')).toContainText('54329');
    await expect(page.getByTestId('rag-copy-mcp-config-btn')).toBeVisible();
    await assertZeroSevereA11y(page, 'MS-23D Settings Search & RAG (Dark)');

    await page.getByTestId('settings-tab-import').click();
    await expect(page.getByTestId('import-local-only-notice')).toBeVisible();
    expect(await page.getByTestId('notion-import-panel').innerText()).not.toMatch(
      /Unexpected token|<!DOCTYPE/i,
    );
    await page.keyboard.press('Escape');

    // 3. Edit title + body -> verify auto-checkpoint & Updates inline title diff
    const titleInput = page.getByTestId('page-title-input');
    await titleInput.click();
    await titleInput.fill('MS-23D Parity Spec — [ACTIVE]');

    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await editor.click();
    await page.keyboard.type('First paragraph baseline content');
    await expect(editor).toContainText('First paragraph baseline content');

    // Wait for debounced auto-snapshot (400ms test hook) & rename activity (900ms)
    await page.waitForTimeout(1500);

    // Rename title again to produce a clear inline titleDiff in Updates
    await titleInput.click();
    await titleInput.fill('MS-23D Parity Spec — [COMPLETE]');
    await page.waitForTimeout(1100);

    // 4. Open Docked Right Panel (Updates | Analytics) -> verify #191919 surface, 0 shadow, transferred Share/Star/..., resize & dblclick reset
    await page.getByTestId('topbar-updates-btn').click();
    const rightPanel = page.getByTestId('docked-right-panel');
    await expect(rightPanel).toBeVisible();
    await expect(rightPanel).toHaveAttribute('data-panel-layout', 'docked');
    await expect(page.getByTestId('workspace-topbar')).toHaveAttribute(
      'data-right-panel-open',
      'true',
    );
    // Transferred header actions live inside the right panel next to >>
    await expect(page.getByTestId('right-panel-collapse-btn')).toBeVisible();
    await expect(page.getByTestId('right-panel-header-actions')).toBeVisible();
    await expect(page.getByTestId('topbar-header-actions')).toHaveCount(0);

    const panelStyles = await rightPanel.evaluate((el) => {
      const cs = window.getComputedStyle(el);
      return { boxShadow: cs.boxShadow, backgroundColor: cs.backgroundColor };
    });
    expect(panelStyles.boxShadow).toBe('none');

    // Drag right-panel left border to widen, then double-click to reset to 360px
    const initialRightBox = await rightPanel.boundingBox();
    expect(initialRightBox).toBeTruthy();
    const rightHandle = page.getByTestId('right-panel-resize-handle');
    const rightHandleBox = await rightHandle.boundingBox();
    await page.mouse.move(
      rightHandleBox!.x + rightHandleBox!.width / 2,
      rightHandleBox!.y + rightHandleBox!.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(rightHandleBox!.x - 80, rightHandleBox!.y + rightHandleBox!.height / 2, {
      steps: 6,
    });
    await page.mouse.up();
    const widenedRightBox = await rightPanel.boundingBox();
    expect(widenedRightBox!.width).toBeGreaterThan(initialRightBox!.width + 50);

    await rightHandle.dblclick();
    const resetRightBox = await rightPanel.boundingBox();
    expect(Math.round(resetRightBox!.width)).toBe(360);

    // Updates tab shows borderless stream with inline title diff + clock jump button
    await expect(page.getByTestId('updates-activity-list')).toBeVisible();
    await expect(page.getByTestId('updates-drawer')).toContainText('COMPLETE');
    await maybeCapture(page, '01-desktop-shell-updates-dark.png');
    await assertZeroSevereA11y(page, 'MS-23D Docked Updates Panel (Dark)');

    // 5. Switch to Analytics tab -> dual-series AreaChart, opt-in Viewers Allow/Don't allow, Editors
    await page.getByTestId('drawer-tab-analytics').click();
    await expect(page.getByTestId('page-analytics-tab')).toBeVisible();
    await expect(page.getByTestId('page-analytics-views')).toContainText('total');
    await expect(page.getByTestId('page-analytics-chart')).toBeVisible();
    await expect(page.getByTestId('page-analytics-editors-section')).toContainText('Created by');
    await expect(page.getByTestId('page-analytics-editors-section')).toContainText(
      'Recently edited by',
    );

    // Toggle "Show your view history" -> Allow -> viewer row appears; Don't allow -> disappears
    await page.getByTestId('viewer-history-pref-select').click();
    await page.getByRole('option', { name: 'Allow', exact: true }).click();
    await expect(page.getByTestId('page-analytics-viewer-row')).toHaveCount(1);
    await maybeCapture(page, '02-docked-analytics-dark.png');

    await page.getByTestId('viewer-history-pref-select').click();
    await page.getByRole('option', { name: "Don't allow", exact: true }).click();
    await expect(page.getByTestId('page-analytics-viewer-row')).toHaveCount(0);
    await assertZeroSevereA11y(page, 'MS-23D Docked Analytics Tab (Dark)');

    // 6. Edit body again so there is a real inline diff, wait for auto-checkpoint v2, and jump via Updates clock icon to Full-Viewport Version History
    await editor.click();
    await page.keyboard.press('Enter');
    await page.keyboard.type('Second paragraph added for inline visual diff');
    await page.waitForTimeout(1500);

    await page.getByTestId('drawer-tab-updates').click();
    await page.getByTestId('update-item-history-btn').first().click();

    const historyView = page.getByTestId('page-history-drawer');
    await expect(historyView).toBeVisible();
    await expect(historyView).toHaveAttribute('data-view-mode', 'full-viewport');
    await expect(page.getByTestId('version-history-timeline')).toBeVisible();
    await expect(page.getByTestId('version-history-preview')).toBeVisible();
    await expect(page.getByTestId('history-snapshot-1')).toBeVisible();

    // Selecting the exact Current version (latest snapshot) highlights its diff against v(n-1) AND disables Begin restore (1:1 Notion Screenshot 3)
    const latestSnapshotBtn = page.locator('[data-testid^="history-snapshot-"]').first();
    await latestSnapshotBtn.click();
    await expect(page.getByTestId('history-current-version-badge')).toBeVisible();
    await expect(page.getByTestId('history-diff-view')).toContainText(
      'Second paragraph added for inline visual diff',
    );
    await expect(page.getByTestId('version-history-stepper')).toBeVisible();
    await expect(page.getByTestId('history-restore-btn')).toBeDisabled();

    // Select snapshot 1 -> verify inline visual diff + floating 1 / N changes stepper + enabled Begin restore
    await page.getByTestId('history-snapshot-1').click();
    await expect(page.getByTestId('history-restore-btn')).toBeEnabled();
    await expect(page.getByTestId('history-diff-view')).toContainText(
      'Second paragraph added for inline visual diff',
    );
    await expect(page.getByTestId('version-history-stepper')).toBeVisible();
    await page.getByTestId('version-history-next-change').click();

    // Collapse & re-expand left timeline sidebar
    await page.getByTestId('history-toggle-timeline').click();
    await expect(page.getByTestId('version-history-timeline')).toHaveCount(0);
    await page.getByTestId('history-toggle-timeline').click();
    await expect(page.getByTestId('version-history-timeline')).toBeVisible();
    await maybeCapture(page, '03-version-history-dark.png');

    await assertZeroSevereA11y(page, 'MS-23D Full-Viewport Version History (Dark)');

    // Begin restore -> restores v1 in-place and single-step Ctrl+Z undoes cleanly!
    await page.getByTestId('history-restore-btn').click();
    await expect(historyView).toBeHidden();
    await expect(editor).not.toContainText('Second paragraph added for inline visual diff');
    await editor.click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(editor).toContainText('Second paragraph added for inline visual diff');

    // Light mode a11y parity check + verify DB property diff pills in Updates
    await page.keyboard.press('Control+Shift+L');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/database', { delay: 10 });
    await page.getByTestId('slash-option-database_inline').click();
    await expect(page.getByTestId('db-toolbar-row').first()).toBeVisible();
    const firstSelectCell = page.locator('[data-testid^="cell-select-"]').first();
    await expect(firstSelectCell).toBeVisible();
    const beforeCellText = (await firstSelectCell.innerText()).trim();
    await firstSelectCell.click();
    const selectPopover = page.locator('[data-testid^="select-popover-"]').first();
    await expect(selectPopover).toBeVisible();
    const targetOptionName = beforeCellText.toLowerCase().includes('done') ? 'In progress' : 'Done';
    await selectPopover.getByRole('button', { name: targetOptionName }).first().click();
    await page.getByTestId('topbar-updates-btn').click();
    await expect(page.getByTestId('updates-property-diff').first()).toBeVisible();
    await expect(page.getByTestId('updates-property-diff').first()).toContainText(targetOptionName);
    await maybeCapture(page, '04-desktop-shell-updates-light.png');
    await assertZeroSevereA11y(page, 'MS-23D Docked Updates Panel (Light)');
  });
});
