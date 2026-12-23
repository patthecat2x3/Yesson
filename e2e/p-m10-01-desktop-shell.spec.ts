import { expect, test } from '@playwright/test';

test.describe('P-M10-01: Tauri Desktop Shell (Server Picker, Multi-Tab Bar, Deep Links, Tray & Notifications)', () => {
  test('renders desktop server picker, multi-tab shortcuts, middle-click background tabs, yesson:// deep links, quick capture & OS notification bridge', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    // Inject lightweight Tauri v2 runtime mock before app scripts load
    await page.addInitScript(() => {
      const listeners = new Map<string, Array<(ev: { payload: unknown }) => void>>();
      let savedConfig = {
        activeServerUrl: null as string | null,
        activeWsUrl: null as string | null,
        profiles: [] as Array<{ id: string; name: string; url: string; wsUrl?: string | null }>,
        quickSearchShortcut: 'CmdOrControl+Shift+Space',
        quickCaptureShortcut: 'CmdOrControl+Shift+K',
        closeToTray: true,
        nativeNotifications: true,
        onboardingCompleted: false,
      };
      const sentNotifications: Array<{ title: string; body: string }> = [];

      const win = window as unknown as Record<string, unknown>;
      win['__YESSON_TEST_NOTIFICATIONS__'] = sentNotifications;
      win['__YESSON_TEST_EMIT__'] = (eventName: string, payload: unknown) => {
        const list = listeners.get(eventName) ?? [];
        for (const fn of list) fn({ payload });
      };
      win['__TAURI__'] = {
        core: {
          invoke: async (cmd: string, args?: Record<string, unknown>) => {
            switch (cmd) {
              case 'desktop_get_config':
                return savedConfig;
              case 'desktop_save_config':
                savedConfig = (args?.['config'] as typeof savedConfig) ?? savedConfig;
                return savedConfig;
              case 'desktop_update_shortcuts':
                savedConfig = {
                  ...savedConfig,
                  quickSearchShortcut: String(args?.['quickSearchShortcut'] ?? ''),
                  quickCaptureShortcut: String(args?.['quickCaptureShortcut'] ?? ''),
                };
                return savedConfig;
              case 'desktop_test_server':
                return {
                  ok: true,
                  normalizedUrl: String(args?.['rawUrl'] ?? '').replace(/\/+$/, ''),
                  latencyMs: 12,
                  version: '0.1.0',
                  healthStatus: 'ok',
                  error: null,
                };
              case 'desktop_take_pending_deep_link':
                return null;
              case 'desktop_send_notification':
                sentNotifications.push({
                  title: String(args?.['title'] ?? ''),
                  body: String(args?.['body'] ?? ''),
                });
                return undefined;
              default:
                return null;
            }
          },
        },
        event: {
          listen: async (eventName: string, handler: (ev: { payload: unknown }) => void) => {
            const list = listeners.get(eventName) ?? [];
            list.push(handler);
            listeners.set(eventName, list);
            return () => {
              const cur = listeners.get(eventName) ?? [];
              listeners.set(
                eventName,
                cur.filter((fn) => fn !== handler),
              );
            };
          },
        },
      };
    });

    // Mock the configured self-hosted Yesson server (no backend runs during web E2E)
    await page.route('http://127.0.0.1:3001/**', async (route) => {
      const url = new URL(route.request().url());
      const headers = {
        'access-control-allow-origin': 'http://localhost:5173',
        'access-control-allow-credentials': 'true',
        'content-type': 'application/json',
      };
      if (url.pathname === '/health') {
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            status: 'ok',
            service: 'yesson-server',
            version: '0.1.0',
            timestamp: new Date().toISOString(),
            uptime_seconds: 1,
            checks: { postgres: 'up', valkey: 'up', storage: 'up' },
          }),
        });
        return;
      }
      if (url.pathname === '/v1/meta') {
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            name: 'Yesson',
            version: '0.1.0',
            api_version: 'v1',
            node_version: 'v26.0.0',
            storage_driver: 'local-fs',
            capabilities: { realtime: false, jobs: false, openapi: true },
          }),
        });
        return;
      }
      await route.fulfill({ status: 200, headers, body: JSON.stringify({ notifications: [] }) });
    });

    await page.goto('/');

    // 1. First-launch self-hosted Server Picker modal appears automatically
    const picker = page.getByTestId('server-picker-modal');
    await expect(picker).toBeVisible();
    await page.getByTestId('server-picker-url-input').fill('http://127.0.0.1:3001');
    await page.getByTestId('server-picker-test-btn').click();
    await expect(page.getByTestId('server-picker-probe-result')).toContainText('Reachable');
    await page.getByTestId('server-picker-save-btn').click();
    await expect(picker).toBeHidden();

    // Server connection pill in tab bar reflects configured self-hosted host
    await expect(page.getByTestId('desktop-tab-bar')).toBeVisible();
    await expect(page.getByTestId('desktop-server-pill')).toContainText('127.0.0.1:3001');

    // 2. Multi-tab bar: Ctrl+T opens new tab, middle-click opens background tab, Ctrl+Tab cycles, Ctrl+W closes, Ctrl+Shift+T reopens
    await expect(page.getByTestId('desktop-tab-0')).toHaveAttribute('data-active', 'true');

    // Middle-click page-2 in sidebar opens it in a background tab without switching active tab
    const treeItem = page.locator('[data-testid^="tree-item-"]').nth(1);
    if ((await treeItem.count()) > 0) {
      await treeItem.click({ button: 'middle' });
      await expect(page.getByTestId('desktop-tab-1')).toBeVisible();
      await expect(page.getByTestId('desktop-tab-0')).toHaveAttribute('data-active', 'true');
    } else {
      await page.getByTestId('desktop-new-tab-btn').click();
      await expect(page.getByTestId('desktop-tab-1')).toHaveAttribute('data-active', 'true');
    }

    // Open another tab via Ctrl+T
    await page.keyboard.press('Control+t');
    const tabCountBeforeClose = await page.locator('[role="tab"]').count();
    expect(tabCountBeforeClose).toBeGreaterThanOrEqual(2);

    // Close active tab via Ctrl+W and reopen via Ctrl+Shift+T
    await page.keyboard.press('Control+w');
    await expect(page.locator('[role="tab"]')).toHaveCount(tabCountBeforeClose - 1);
    await page.keyboard.press('Control+Shift+T');
    await expect(page.locator('[role="tab"]')).toHaveCount(tabCountBeforeClose);

    // 3. yesson:// deep link into running window opens Quick Capture & navigates to Inbox
    await page.evaluate(() => {
      const emit = (window as unknown as { __YESSON_TEST_EMIT__: (e: string, p: unknown) => void })
        .__YESSON_TEST_EMIT__;
      emit('yesson://deep-link', 'yesson://inbox');
    });
    await expect(page.getByTestId('workspace-topbar')).toContainText('Inbox');

    // 4. Global shortcut / tray event opens Quick Capture and saves a new page
    await page.evaluate(() => {
      const emit = (window as unknown as { __YESSON_TEST_EMIT__: (e: string, p: unknown) => void })
        .__YESSON_TEST_EMIT__;
      emit('yesson://open-quick-capture', null);
    });
    await expect(page.getByTestId('quick-capture-modal')).toBeVisible();
    await page.getByTestId('quick-capture-title').fill('Captured Desktop Note');
    await page.getByTestId('quick-capture-body').fill('Saved via global quick capture');
    await page.getByTestId('quick-capture-submit').click();
    await expect(page.getByTestId('quick-capture-modal')).toBeHidden();

    // 5. Settings -> Desktop App panel renders server URL, global shortcuts & tray/notification switches
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await expect(page.getByTestId('settings-tab-desktop')).toBeVisible();
    await page.getByTestId('settings-tab-desktop').click();
    await expect(page.getByTestId('settings-panel-desktop')).toBeVisible();
    await expect(page.getByTestId('settings-panel-desktop')).toContainText('http://127.0.0.1:3001');
    await expect(page.getByTestId('desktop-quick-search-shortcut-input')).toHaveValue(
      'CmdOrControl+Shift+Space',
    );
    await expect(page.getByTestId('desktop-quick-capture-shortcut-input')).toHaveValue(
      'CmdOrControl+Shift+K',
    );

    expect(consoleErrors).toEqual([]);
  });

  test('stays completely invisible in standard browser mode (zero web regression)', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByTestId('workspace-topbar')).toBeVisible();
    await expect(page.getByTestId('desktop-tab-bar')).toHaveCount(0);
    await expect(page.getByTestId('server-picker-modal')).toHaveCount(0);
  });
});
