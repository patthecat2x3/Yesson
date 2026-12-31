import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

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

test.describe('MS-21: Frameless Desktop Tabs, Per-Tab History, New Tab & Calm Hosting Portal', () => {
  test('opens NewTabView on +, preserves per-tab Back/Forward history, and pointer-reorders tabs cleanly', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const store: Record<string, unknown> = {
        activeServerUrl: null,
        activeWsUrl: null,
        profiles: [],
        quickSearchShortcut: 'CmdOrControl+Shift+Space',
        quickCaptureShortcut: 'CmdOrControl+Shift+K',
        closeToTray: true,
        nativeNotifications: true,
        onboardingCompleted: false,
        autoCheckUpdates: false,
      };
      const win = window as unknown as Record<string, unknown>;
      win['isTauri'] = true;
      win['__TAURI_INTERNALS__'] = {
        invoke: async (cmd: string) => {
          if (cmd === 'desktop_get_config') return store;
          if (cmd === 'desktop_save_config') return store;
          if (cmd === 'desktop_take_pending_deep_link') return null;
          if (cmd === 'app_get_platform_info') {
            return { platform: 'windows', version: '2.1.7', canAutoUpdate: true };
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

    await page.goto('/');
    await expect(page.getByTestId('startup-mode-picker')).toBeVisible({ timeout: 15_000 });
    await assertZeroSevereA11y(page, 'MS-21 Calm Startup Mode Picker');
    await page.getByTestId('startup-continue-local-btn').click();
    await expect(page.getByTestId('desktop-tab-bar')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('desktop-window-minimize')).toBeVisible();
    await expect(page.getByTestId('desktop-window-maximize')).toBeVisible();
    await expect(page.getByTestId('desktop-window-close')).toBeVisible();

    // Desktop shell owns Sidebar toggle, Inbox, New Page, and Back/Forward (zero duplicate chrome)
    await expect(page.getByTestId('sidebar-collapse-btn')).toHaveCount(0);
    await expect(page.getByTestId('sidebar-nav-inbox')).toHaveCount(0);
    await expect(page.getByTestId('sidebar-new-page-btn')).toHaveCount(0);
    await expect(page.getByTestId('nav-back-btn')).toHaveCount(0);

    // Create a second page in Tab 0 so Tab 0 builds Back/Forward history
    await page.getByTestId('desktop-titlebar-new-page-btn').click();
    await expect(page.getByTestId('desktop-titlebar-back-btn')).toBeEnabled();

    // Click "+" -> must open NewTabView (NOT clobber back into a duplicate page!)
    await page.getByTestId('desktop-new-tab-btn').click();
    await expect(page.getByTestId('desktop-new-tab-view')).toBeVisible();
    await expect(page.getByTestId('new-tab-preview-pane')).toBeVisible();
    await expect(page.getByTestId('desktop-tab-1')).toHaveAttribute('data-active', 'true');
    await expect(page.getByTestId('desktop-tab-1')).toContainText('New tab');

    // Tab 1 has isolated history (Back disabled, does NOT jump into Tab 0's pages)
    await expect(page.getByTestId('desktop-titlebar-back-btn')).toBeDisabled();

    // Pointer-drag Tab 1 to the left of Tab 0
    const tab0Box = await page.getByTestId('desktop-tab-0').boundingBox();
    const tab1Box = await page.getByTestId('desktop-tab-1').boundingBox();
    expect(tab0Box).toBeTruthy();
    expect(tab1Box).toBeTruthy();

    await page.mouse.move(tab1Box!.x + tab1Box!.width / 2, tab1Box!.y + tab1Box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(tab0Box!.x + 12, tab0Box!.y + tab0Box!.height / 2, { steps: 8 });
    await page.mouse.up();

    // New tab is now at index 0 after smooth pointer reorder!
    await expect(page.getByTestId('desktop-tab-0')).toContainText('New tab');
    await expect(page.getByTestId('desktop-tab-0')).toHaveAttribute('data-active', 'true');

    await assertZeroSevereA11y(page, 'MS-21 Desktop NewTabView');
  });

  test('renders calm 2-pane Hosting Portal with zero raw <select> elements and zero WCAG violations', async ({
    page,
  }) => {
    await page.goto('/hosting');
    await expect(page.getByTestId('hosting-portal-view')).toBeVisible({ timeout: 15_000 });

    // Confirm zero raw OS <select> elements on initial manage tab and setup tabs
    expect(await page.locator('select').count()).toBe(0);
    await page.getByTestId('hosting-tab-nas_server').click();
    await expect(page.getByTestId('hosting-mode-nas-panel')).toBeVisible();
    expect(await page.locator('select').count()).toBe(0);

    await page.getByTestId('hosting-tab-cloud_presets').click();
    await expect(page.getByTestId('hosting-mode-cloud-presets-panel')).toBeVisible();
    expect(await page.locator('select').count()).toBe(0);

    await assertZeroSevereA11y(page, 'MS-21 Calm Hosting Portal (Light)');
    await page.getByTestId('hosting-theme-toggle').click();
    await assertZeroSevereA11y(page, 'MS-21 Calm Hosting Portal (Dark)');
  });
});
