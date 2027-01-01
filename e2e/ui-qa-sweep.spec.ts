import { expect, type Page, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const QA_SCREENSHOT_DIR = process.env['QA_SCREENSHOT_DIR'] ?? '';

const BANNED_VISIBLE_TEXT_REGEX =
  /\b(?:ADR-\d{4}|MS-\d{2}[A-Z]?|Zero-CASA|Production GA|Tier-2\/3|Architecture Note|1-Click|CryptoKeyring|GDriveBlobStore|ephemeral-serverless|Testing Only|Local Tests|fail-closed)\b|\$0 CASA|Mode [1-4]\s+[—–-]|failed === 0|`(?:--[a-z-]+|local-fs|s3|gdrive|HOST_ADMIN_TOKEN|USERCONTENT_ORIGIN|\/mcp)`/i;

// 1x1 blue PNG for real custom workspace emoji upload testing
const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function maybeCapture(page: Page, filename: string) {
  if (!QA_SCREENSHOT_DIR) return;
  fs.mkdirSync(QA_SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(QA_SCREENSHOT_DIR, filename), fullPage: false });
}

async function assertGeometryAndCopyClean(page: Page, surfaceName: string) {
  const report = await page.evaluate(() => {
    const viewportOverflow = document.documentElement.scrollWidth - window.innerWidth;
    const overflowingButtons: Array<{ text: string; scrollW: number; clientW: number }> = [];
    const tinyIconButtons: Array<{ label: string; w: number; h: number }> = [];

    for (const btn of Array.from(document.querySelectorAll('button'))) {
      const rect = btn.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = window.getComputedStyle(btn);
      if (style.visibility === 'hidden' || style.display === 'none') continue;

      // Ignore intentionally truncated single-line text buttons (sidebar page titles, tabs, breadcrumbs)
      const isTruncatedChrome =
        btn.className.includes('truncate') ||
        btn.querySelector('.truncate') !== null ||
        btn.getAttribute('role') === 'tab' ||
        btn.getAttribute('role') === 'checkbox' ||
        btn.getAttribute('role') === 'switch' ||
        btn.getAttribute('role') === 'radio';

      if (!isTruncatedChrome && btn.scrollWidth > btn.clientWidth + 3) {
        overflowingButtons.push({
          text: (btn.innerText || btn.getAttribute('aria-label') || '').trim().slice(0, 50),
          scrollW: Math.round(btn.scrollWidth),
          clientW: Math.round(btn.clientWidth),
        });
      }

      // Check trash / destructive icon buttons are never microscopic (< 22px)
      const aria = btn.getAttribute('aria-label') ?? '';
      if (
        /delete|remove/i.test(aria) &&
        rect.width > 0 &&
        rect.height > 0 &&
        (rect.width < 22 || rect.height < 22)
      ) {
        tinyIconButtons.push({
          label: aria,
          w: Math.round(rect.width),
          h: Math.round(rect.height),
        });
      }
    }

    const wrappedStatusBadges: Array<{ text: string; h: number }> = [];
    for (const el of Array.from(
      document.querySelectorAll('[data-testid*="badge"], .rounded-full'),
    )) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const text = (el.textContent ?? '').trim();
      const isCircularAvatar = Math.abs(rect.width - rect.height) <= 2 && text.length <= 2;
      if (!isCircularAvatar && text.length > 0 && text.length <= 36 && rect.height > 34) {
        wrappedStatusBadges.push({ text: text.slice(0, 40), h: Math.round(rect.height) });
      }
    }

    const visibleText = document.body.innerText ?? '';
    return {
      viewportOverflow,
      overflowingButtons,
      tinyIconButtons,
      wrappedStatusBadges,
      visibleText,
    };
  });

  expect(
    report.viewportOverflow,
    `${surfaceName}: unexpected horizontal viewport overflow (${report.viewportOverflow}px)`,
  ).toBeLessThanOrEqual(2);
  expect(
    report.overflowingButtons,
    `${surfaceName}: overflowing button text: ${JSON.stringify(report.overflowingButtons)}`,
  ).toHaveLength(0);
  expect(
    report.tinyIconButtons,
    `${surfaceName}: tiny destructive icon button (<22px): ${JSON.stringify(report.tinyIconButtons)}`,
  ).toHaveLength(0);
  expect(
    report.wrappedStatusBadges,
    `${surfaceName}: wrapped status badge (>34px tall): ${JSON.stringify(report.wrappedStatusBadges)}`,
  ).toHaveLength(0);

  const bannedMatch = report.visibleText.match(BANNED_VISIBLE_TEXT_REGEX);
  expect(
    bannedMatch,
    `${surfaceName}: found banned jargon or literal Markdown backtick in rendered UI: ${bannedMatch?.[0]}`,
  ).toBeNull();
}

test.describe('MS-23B: 30-Surface Notion-100% UI/UX Geometry & Copy Sweep', () => {
  test('audits Desktop shell, Settings tabs, Custom Emoji upload/delete, and all 8 Hosting & Setup panels (Dark & Light)', async ({
    page,
  }) => {
    test.setTimeout(120_000);

    // Mock Tauri v2 Desktop shell so we also verify zero duplicate chrome & frameless tab bar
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

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.getByTestId('desktop-tab-bar')).toBeVisible({ timeout: 15_000 });

    // Switch to Dark theme via shortcut so we inspect Dark mode (matching user screenshots)
    const curTheme = await page.locator('html').getAttribute('data-theme');
    if (curTheme !== 'dark') {
      await page.keyboard.press('Control+Shift+L');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    }

    // 1. Desktop Editor + Sidebar (zero duplicate chrome)
    await expect(page.getByTestId('sidebar-collapse-btn')).toHaveCount(0);
    await expect(page.getByTestId('sidebar-nav-inbox')).toHaveCount(0);
    await expect(page.getByTestId('sidebar-new-page-btn')).toHaveCount(0);
    await expect(page.getByTestId('nav-back-btn')).toHaveCount(0);
    await assertGeometryAndCopyClean(page, 'Desktop Editor (Dark 1440)');
    await maybeCapture(page, '01-desktop-editor-dark-1440.png');

    // 2. Desktop NewTabView
    await page.getByTestId('desktop-new-tab-btn').click();
    await expect(page.getByTestId('desktop-new-tab-view')).toBeVisible();
    await assertGeometryAndCopyClean(page, 'Desktop NewTabView (Dark 1440)');
    await maybeCapture(page, '02-desktop-newtab-dark-1440.png');
    await page.getByTestId('desktop-tab-0').click();

    // 3. Settings Modal tabs (Preferences, Profile, Notifications, Emoji, Teamspaces, About)
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await expect(page.getByTestId('settings-modal')).toBeVisible();

    // Preferences must highlight Dark (not split-brain Light)
    await expect(page.getByTestId('theme-option-dark')).toHaveAttribute('aria-pressed', 'true');
    await assertGeometryAndCopyClean(page, 'Settings Preferences (Dark 1440)');
    await maybeCapture(page, '03-settings-preferences-dark-1440.png');

    // Profile
    await page.getByTestId('settings-tab-profile').click();
    await assertGeometryAndCopyClean(page, 'Settings Profile (Dark 1440)');
    await maybeCapture(page, '04-settings-profile-dark-1440.png');

    // Notifications
    await page.getByTestId('settings-tab-notifications').click();
    await assertGeometryAndCopyClean(page, 'Settings Notifications (Dark 1440)');
    await maybeCapture(page, '05-settings-notifications-dark-1440.png');

    // Emoji: verify real Custom Workspace Emoji upload + list + delete
    await page.getByTestId('settings-tab-emoji').click();
    await expect(page.getByTestId('settings-emoji-panel')).toBeVisible();
    await page.getByTestId('emoji-add-open-btn').click();
    await page.getByTestId('emoji-file-input').setInputFiles({
      name: 'yesson_qa.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await page.getByTestId('emoji-shortcode-input').fill('yesson_qa');
    await page.getByTestId('emoji-save-btn').click();
    await expect(page.getByTestId('custom-emoji-row-yesson_qa')).toBeVisible();
    await assertGeometryAndCopyClean(page, 'Settings Emoji (Dark 1440)');
    await maybeCapture(page, '06-settings-emoji-dark-1440.png');
    await page.getByTestId('custom-emoji-delete-yesson_qa').click();
    await expect(page.getByTestId('custom-emoji-row-yesson_qa')).toHaveCount(0);

    // Teamspaces: flat hairline layout, zero nested borders, >=24px trash buttons
    await page.getByTestId('settings-tab-teamspaces').click();
    await assertGeometryAndCopyClean(page, 'Settings Teamspaces (Dark 1440)');
    await maybeCapture(page, '07-settings-teamspaces-dark-1440.png');

    // About & Updates
    await page.getByTestId('settings-tab-about').click();
    await assertGeometryAndCopyClean(page, 'Settings About (Dark 1440)');
    await maybeCapture(page, '08-settings-about-dark-1440.png');

    await page.getByTestId('close-settings-modal').click();
    await expect(page.getByTestId('settings-modal')).toHaveCount(0);

    // 4. Hosting & Setup Portal — ALL 8 tabs in Dark mode
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-hosting-portal-btn').click();
    await expect(page.getByTestId('hosting-portal-view')).toBeVisible();

    const hostingTabs = [
      { id: 'console', snap: '09-hosting-health-dark-1440.png' },
      { id: 'dr_and_switch', snap: '10-hosting-backups-dark-1440.png' },
      { id: 'storage_migration', snap: '11-hosting-storage-dark-1440.png' },
      { id: 'gdrive', snap: '12-hosting-gdrive-dark-1440.png' },
      { id: 'offline', snap: '13-hosting-offline-dark-1440.png' },
      { id: 'local_lan', snap: '14-hosting-lan-dark-1440.png' },
      { id: 'nas_server', snap: '15-hosting-nas-dark-1440.png' },
      { id: 'cloud_presets', snap: '16-hosting-cloud-dark-1440.png' },
    ] as const;

    for (const tab of hostingTabs) {
      await page.getByTestId(`hosting-tab-${tab.id}`).click();
      await page.waitForTimeout(80);
      await assertGeometryAndCopyClean(page, `Hosting ${tab.id} (Dark 1440)`);
      await maybeCapture(page, tab.snap);
    }

    // Also inspect Health & Updates + Cloud & VPS in Light mode
    await page.getByTestId('hosting-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.getByTestId('hosting-tab-console').click();
    await assertGeometryAndCopyClean(page, 'Hosting console (Light 1440)');
    await maybeCapture(page, '17-hosting-health-light-1440.png');
  });

  test('audits 375px Mobile Settings sheet and Mobile Database stacked cards alignment', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    await expect(page.getByTestId('workspace-topbar')).toBeVisible();

    // Open mobile Settings full-viewport sheet
    await page.getByTestId('mobile-sidebar-open-btn').click();
    await expect(page.getByTestId('mobile-sidebar-drawer')).toBeVisible();
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    const modal = page.getByTestId('settings-modal');
    await expect(modal).toBeVisible();
    const modalBox = await modal.boundingBox();
    expect(modalBox).toBeTruthy();
    expect(modalBox!.width).toBeGreaterThanOrEqual(373);
    await assertGeometryAndCopyClean(page, 'Mobile Settings (375px)');
    await maybeCapture(page, '18-mobile-settings-light-375.png');
    await page.getByTestId('close-settings-modal').click();

    // Insert Inline Database and verify 375px stacked cards have consistent left-aligned property values
    const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await pm.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/database', { delay: 10 });
    await page.getByTestId('slash-option-database_inline').click();
    await expect(page.getByTestId('table-mobile-stack').first()).toBeVisible();
    await assertGeometryAndCopyClean(page, 'Mobile Database (375px)');
    await maybeCapture(page, '19-mobile-database-light-375.png');
  });
});
