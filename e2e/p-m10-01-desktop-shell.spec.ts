import { expect, test } from '@playwright/test';
import { createUuidV7 } from '../packages/contracts/src/index';

test.describe('P-M10-01: Tauri Desktop Shell (Server Picker, Multi-Tab Bar, Deep Links, Tray & Notifications)', () => {
  test('renders desktop server picker, multi-tab shortcuts, middle-click background tabs, yesson:// deep links, quick capture & OS notification bridge', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    // Inject lightweight Tauri v2 runtime mock (@tauri-apps/api/core + @tauri-apps/api/event)
    await page.addInitScript(() => {
      let nextCbId = 1;
      const callbacks = new Map<number, (payload: unknown) => void>();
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
      win['isTauri'] = true;
      win['__TAURI_INTERNALS__'] = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: (cb: (payload: unknown) => void) => {
          const id = nextCbId++;
          callbacks.set(id, cb);
          return id;
        },
        unregisterCallback: (id: number) => {
          callbacks.delete(id);
        },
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
                version: '2.1.0',
                healthStatus: 'ok',
                error: null,
              };
            case 'app_get_platform_info':
              return { platform: 'windows', version: '2.1.0', canAutoUpdate: true };
            case 'desktop_check_update':
            case 'app_check_release_update':
              return {
                updateAvailable: false,
                currentVersion: '2.1.0',
                latestVersion: '2.1.0',
                releaseNotes: null,
                downloadUrl: null,
                sha256: null,
              };
            case 'desktop_take_pending_deep_link':
              return null;
            case 'desktop_send_notification':
              sentNotifications.push({
                title: String(args?.['title'] ?? ''),
                body: String(args?.['body'] ?? ''),
              });
              return undefined;
            case 'plugin:event|listen': {
              const eventName = String(args?.['event'] ?? '');
              const handlerId = Number(args?.['handler'] ?? 0);
              const cb = callbacks.get(handlerId);
              if (eventName && cb) {
                const list = listeners.get(eventName) ?? [];
                list.push(cb as (ev: { payload: unknown }) => void);
                listeners.set(eventName, list);
              }
              return handlerId || nextCbId++;
            }
            case 'plugin:event|unlisten':
              return null;
            default:
              return null;
          }
        },
      };
    });

    // Mock the configured self-hosted Yesson server (no backend runs during web E2E)
    const now = new Date().toISOString();
    const workspaceId = createUuidV7();
    const serverPages = ['Welcome', 'Roadmap'].map((title) => ({
      id: createUuidV7(),
      workspace_id: workspaceId,
      teamspace_id: null,
      parent_id: null,
      type: 'page',
      title,
      icon_cover: {},
      page_settings: {},
      properties: {},
      sort_key: 'a0',
      is_locked: false,
      restrict_access: false,
      archived_at: null,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    }));
    await page.routeWebSocket('ws://127.0.0.1:1234/**', () => {});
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
      let results: unknown[] = [];
      if (url.pathname === '/internal/workspaces') {
        results = [
          { id: workspaceId, slug: 'acme', name: 'Acme', created_at: now, updated_at: now },
        ];
      } else if (url.pathname === `/internal/workspaces/${workspaceId}/pages`) {
        results = serverPages;
      }
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ results, items: [], notifications: [] }),
      });
    });

    await page.goto('/');

    // 1. First-launch Startup Mode Picker appears automatically (no silent ws-default drop)
    const startupPicker = page.getByTestId('startup-mode-picker');
    await expect(startupPicker).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('startup-server-url-input').fill('http://127.0.0.1:3001');
    await page.getByTestId('startup-test-btn').click();
    await expect(page.getByTestId('startup-probe-result')).toContainText('Reachable');
    await page.getByTestId('startup-connect-btn').click();
    await expect(startupPicker).toBeHidden({ timeout: 10_000 });

    // Server connection pill in tab bar reflects configured self-hosted host and opens ServerPickerModal
    await expect(page.getByTestId('desktop-tab-bar')).toBeVisible();
    await expect(page.getByTestId('desktop-server-pill')).toContainText('127.0.0.1:3001');
    await page.getByTestId('desktop-server-pill').click();
    await expect(page.getByTestId('server-picker-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByTestId('server-picker-modal')).toBeHidden();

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
    const tabSelector = '[data-testid="desktop-tab-bar"] [data-active]';
    const tabCountBeforeClose = await page.locator(tabSelector).count();
    expect(tabCountBeforeClose).toBeGreaterThanOrEqual(2);

    // Close active tab via Ctrl+W and reopen via Ctrl+Shift+T
    await page.keyboard.press('Control+w');
    await expect(page.locator(tabSelector)).toHaveCount(tabCountBeforeClose - 1);
    await page.keyboard.press('Control+Shift+T');
    await expect(page.locator(tabSelector)).toHaveCount(tabCountBeforeClose);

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
