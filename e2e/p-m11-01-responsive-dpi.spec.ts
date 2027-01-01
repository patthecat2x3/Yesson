import { expect, type Page, test } from '@playwright/test';

interface MatrixViewport {
  width: number;
  height: number;
  expectedTier: 'mobile' | 'compactDesktop' | 'wideDesktop';
  label: string;
}

const VIEWPORT_MATRIX: readonly MatrixViewport[] = [
  { width: 375, height: 812, expectedTier: 'mobile', label: '375x812 (phone)' },
  { width: 683, height: 768, expectedTier: 'mobile', label: '683x768 (1366x768 50% snap)' },
  { width: 768, height: 864, expectedTier: 'mobile', label: '768x864 (1920x1080@125% 50% snap)' },
  {
    width: 960,
    height: 1080,
    expectedTier: 'compactDesktop',
    label: '960x1080 (1920x1080 50% snap)',
  },
  { width: 1280, height: 720, expectedTier: 'wideDesktop', label: '1280x720 (HD)' },
  { width: 1440, height: 900, expectedTier: 'wideDesktop', label: '1440x900 (laptop)' },
  { width: 1920, height: 1080, expectedTier: 'wideDesktop', label: '1920x1080 (FHD)' },
  { width: 2560, height: 1440, expectedTier: 'wideDesktop', label: '2560x1440 (QHD)' },
];

async function assertNoHorizontalOverflow(page: Page, contextLabel: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow in ${contextLabel}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`,
  ).toBeLessThanOrEqual(metrics.clientWidth + 1);
}

async function assertNoOverlappingInteractiveRects(
  page: Page,
  containerSelector: string,
  contextLabel: string,
) {
  const overlaps = await page.evaluate((selector) => {
    const container = document.querySelector(selector);
    if (!container) return [];
    const getClippedRect = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      let left = r.left;
      let right = r.right;
      let top = r.top;
      let bottom = r.bottom;
      let cur: HTMLElement | null = el.parentElement;
      while (cur && cur !== document.body) {
        const cs = window.getComputedStyle(cur);
        if (
          cs.overflowX === 'hidden' ||
          cs.overflowX === 'auto' ||
          cs.overflowX === 'scroll' ||
          cs.overflowX === 'clip'
        ) {
          const pr = cur.getBoundingClientRect();
          left = Math.max(left, pr.left);
          right = Math.min(right, pr.right);
        }
        if (
          cs.overflowY === 'hidden' ||
          cs.overflowY === 'auto' ||
          cs.overflowY === 'scroll' ||
          cs.overflowY === 'clip'
        ) {
          const pr = cur.getBoundingClientRect();
          top = Math.max(top, pr.top);
          bottom = Math.min(bottom, pr.bottom);
        }
        if (cur === container) break;
        cur = cur.parentElement;
      }
      return { left, right, top, bottom, width: right - left, height: bottom - top };
    };

    const controls = Array.from(
      container.querySelectorAll<HTMLElement>(
        'button, a[href], input, select, [role="button"], [role="tab"]',
      ),
    )
      .map((el) => ({ el, rect: getClippedRect(el) }))
      .filter(({ el, rect }) => {
        const style = window.getComputedStyle(el);
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          Number(style.opacity) === 0
        ) {
          return false;
        }
        return rect.width > 1 && rect.height > 1;
      });

    const found: Array<{ a: string; b: string; overlapX: number; overlapY: number }> = [];
    for (let i = 0; i < controls.length; i += 1) {
      const { el: a, rect: ra } = controls[i]!;
      for (let j = i + 1; j < controls.length; j += 1) {
        const { el: b, rect: rb } = controls[j]!;
        if (a.contains(b) || b.contains(a)) continue;
        const overlapX = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const overlapY = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (overlapX > 2 && overlapY > 2) {
          found.push({
            a:
              a.getAttribute('data-testid') ||
              a.getAttribute('aria-label') ||
              a.textContent?.trim() ||
              a.tagName,
            b:
              b.getAttribute('data-testid') ||
              b.getAttribute('aria-label') ||
              b.textContent?.trim() ||
              b.tagName,
            overlapX: Math.round(overlapX),
            overlapY: Math.round(overlapY),
          });
        }
      }
    }
    return found;
  }, containerSelector);

  expect(overlaps, `Overlapping interactive controls in ${contextLabel}`).toEqual([]);
}

async function openSidebarOrDrawer(page: Page, isMobile: boolean) {
  if (isMobile) {
    await page.getByTestId('mobile-sidebar-open-btn').click();
    await expect(page.getByTestId('mobile-sidebar-drawer')).toBeVisible();
  } else {
    const sidebar = page.getByTestId('page-tree-sidebar');
    const collapsed = await sidebar.getAttribute('data-collapsed');
    if (collapsed === 'true') {
      await page.getByTestId('sidebar-open-btn').click();
      await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    }
  }
}

test.describe('P-M11-01: 3-Tier Responsive Engine, Half-Screen & High-DPI Layout Verification', () => {
  for (const vp of VIEWPORT_MATRIX) {
    test(`zero horizontal overflow, zero overlapping interactive rects & responsive modals/panels at ${vp.label}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/');

      const rootShell = page.locator('[data-viewport-tier]').first();
      await expect(rootShell).toHaveAttribute('data-viewport-tier', vp.expectedTier);

      // 1. Base page: zero horizontal overflow & zero overlapping interactive controls in TopBar
      await assertNoHorizontalOverflow(page, `${vp.label} base`);
      await assertNoOverlappingInteractiveRects(
        page,
        '[data-testid="workspace-topbar"]',
        `${vp.label} TopBar`,
      );

      // 2. ShareMenu fits cleanly inside viewport without horizontal overflow
      await page.getByTestId('topbar-share-btn').click();
      const sharePopover = page.getByTestId('share-popover');
      await expect(sharePopover).toBeVisible();
      const shareBox = await sharePopover.boundingBox();
      expect(shareBox).not.toBeNull();
      expect(shareBox!.x).toBeGreaterThanOrEqual(0);
      expect(shareBox!.x + shareBox!.width).toBeLessThanOrEqual(vp.width + 1);
      await assertNoHorizontalOverflow(page, `${vp.label} ShareMenu`);
      await page.keyboard.press('Escape');
      await expect(sharePopover).toHaveCount(0);

      // 3. FindReplaceBar + Replace row fits cleanly inside viewport
      const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
      await pm.click();
      await page.keyboard.press('Control+f');
      const findBar = page.getByTestId('find-replace-bar');
      await expect(findBar).toBeVisible();
      await page.getByTestId('find-replace-toggle').click();
      await expect(page.getByTestId('find-replace-row')).toBeVisible();
      const findBox = await findBar.boundingBox();
      expect(findBox).not.toBeNull();
      expect(findBox!.x).toBeGreaterThanOrEqual(0);
      expect(findBox!.x + findBox!.width).toBeLessThanOrEqual(vp.width + 1);
      await assertNoHorizontalOverflow(page, `${vp.label} FindReplaceBar`);
      await page.getByTestId('find-close').click();
      await expect(findBar).toHaveCount(0);

      // 4. SettingsModal responsive nav & zero clipping
      await openSidebarOrDrawer(page, vp.expectedTier === 'mobile');
      await page.getByTestId('sidebar-more-btn').click();
      await page.getByTestId('open-settings-btn').click();
      const settingsModal = page.getByTestId('settings-modal');
      await expect(settingsModal).toBeVisible();
      const expectedSettingsLayout =
        vp.width <= 768 ? 'stacked' : vp.width <= 960 ? 'compact' : 'wide';
      await expect(settingsModal.locator('[data-settings-layout]')).toHaveAttribute(
        'data-settings-layout',
        expectedSettingsLayout,
      );
      if (vp.width <= 768) {
        await expect(page.getByTestId('settings-mobile-nav')).toBeVisible();
      }
      await assertNoHorizontalOverflow(page, `${vp.label} SettingsModal`);
      await page.getByTestId('close-settings-modal').click();
      await expect(settingsModal).toHaveCount(0);

      // 5. TemplatesModal responsive nav & zero clipping
      await openSidebarOrDrawer(page, vp.expectedTier === 'mobile');
      await page.getByTestId('sidebar-more-btn').click();
      await page.getByTestId('open-templates-btn').click();
      const templatesModal = page.getByTestId('templates-modal');
      await expect(templatesModal).toBeVisible();
      const expectedTemplatesLayout =
        vp.width <= 768 ? 'stacked' : vp.width <= 960 ? 'compact' : 'wide';
      await expect(templatesModal).toHaveAttribute(
        'data-templates-layout',
        expectedTemplatesLayout,
      );
      await assertNoHorizontalOverflow(page, `${vp.label} TemplatesModal`);
      await page.getByTestId('templates-modal-close').click();
      await expect(templatesModal).toHaveCount(0);

      // 6. CommentsPanel + Updates/Analytics docked right panel zero overflow
      await page.getByTestId('topbar-comments-btn').click();
      await expect(page.getByTestId('comments-sidebar-panel')).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.label} CommentsPanel`);
      await page.getByTestId('right-panel-collapse-btn').click();

      await page.getByTestId('topbar-updates-btn').click();
      await expect(page.getByTestId('updates-drawer')).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.label} UpdatesDrawer`);
      await page.getByTestId('drawer-tab-analytics').click();
      await expect(page.getByTestId('page-analytics-tab')).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.label} PageAnalyticsTab`);
      await page.getByTestId('right-panel-collapse-btn').click();

      // 7. Inline Database toolbar: zero horizontal overflow & zero overlapping toolbar buttons
      await pm.click();
      await page.keyboard.press('Control+End');
      await page.keyboard.press('Enter');
      await page.keyboard.type('/database', { delay: 10 });
      await page.getByTestId('slash-option-database_inline').click();
      const dbToolbarRow = page.getByTestId('db-toolbar-row').first();
      await expect(dbToolbarRow).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.label} DatabaseToolbar`);
      await assertNoOverlappingInteractiveRects(
        page,
        '[data-testid="db-toolbar-row"]',
        `${vp.label} DatabaseToolbar`,
      );

      // 8. GraphView: zero horizontal overflow & non-colliding controls/camera HUD
      await openSidebarOrDrawer(page, vp.expectedTier === 'mobile');
      await page.getByTestId('sidebar-nav-graph').click();
      await expect(page.getByTestId('view-graph')).toBeVisible();
      if (vp.width <= 768) {
        await expect(page.getByTestId('graph-controls-panel')).toHaveCount(0);
      }
      await assertNoHorizontalOverflow(page, `${vp.label} GraphView`);
    });
  }

  test('enforces <= 960px mutual exclusion with PageTreeSidebar and < 520px canvas auto-overlay', async ({
    page,
  }) => {
    // 1. At 960x1080 (<= 960px): opening CommentsPanel collapses PageTreeSidebar; expanding sidebar closes CommentsPanel
    await page.setViewportSize({ width: 960, height: 1080 });
    await page.goto('/');
    const sidebar = page.getByTestId('page-tree-sidebar');
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');

    await page.getByTestId('topbar-comments-btn').click();
    await expect(page.getByTestId('comments-sidebar-panel')).toBeVisible();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');

    // Expanding sidebar closes CommentsPanel
    await page.getByTestId('sidebar-open-btn').click();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    await expect(page.getByTestId('comments-sidebar-panel')).toHaveCount(0);

    // Opening Side Peek at 960x1080 collapses sidebar AND auto-overlays (960 - 520 = 440 < 520)
    await page.getByTestId('tree-row-page-2').hover();
    await page.getByTestId('tree-more-page-2').click();
    await page.getByTestId('tree-action-side-peek-page-2').click();
    const peek = page.getByTestId('peek-container');
    await expect(peek).toBeVisible();
    await expect(peek).toHaveAttribute('data-panel-layout', 'overlay');
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await page.getByTestId('peek-close-btn').click();

    // 2. At 1040x800 (compactDesktop, > 960px): sidebar remains open (240px), so Comments (360px) leaves 440px < 520px -> auto-overlays!
    await page.setViewportSize({ width: 1040, height: 800 });
    await page.getByTestId('sidebar-open-btn').click();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    await page.getByTestId('topbar-comments-btn').click();
    const commentsPanel = page.getByTestId('comments-sidebar-panel');
    await expect(commentsPanel).toBeVisible();
    await expect(commentsPanel).toHaveAttribute('data-panel-layout', 'overlay');
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');

    // 3. Resize to 1280x720 (wideDesktop): 1280 - 240 - 360 = 680px >= 520px -> CommentsPanel switches to docked!
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(commentsPanel).toHaveAttribute('data-panel-layout', 'docked');
  });

  for (const dpiCase of [
    { label: '100% zoom (1920x1080 @ 1x)', width: 1920, height: 1080, dpr: 1 },
    { label: '125% zoom (1536x864 @ 1.25x)', width: 1536, height: 864, dpr: 1.25 },
    { label: '150% zoom (1280x720 @ 1.5x)', width: 1280, height: 720, dpr: 1.5 },
    { label: '200% zoom (960x540 @ 2x)', width: 960, height: 540, dpr: 2 },
    { label: '50% snap 1366x768 (683x768 @ 1x)', width: 683, height: 768, dpr: 1 },
  ]) {
    test(`aligns (+ ⋮⋮) editor block gutter cleanly without text overlap at ${dpiCase.label}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width: dpiCase.width, height: dpiCase.height },
        deviceScaleFactor: dpiCase.dpr,
      });
      const page = await context.newPage();
      try {
        await page.goto('/');
        const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
        await expect(pm).toBeVisible();
        await pm.click();
        await page.keyboard.type('# High DPI Heading');
        await page.keyboard.press('Enter');
        await page.keyboard.type('Aligned body paragraph under zoom');

        for (const locator of [
          pm.locator('h1').first(),
          pm.locator('p', { hasText: 'Aligned body paragraph' }).first(),
        ]) {
          await expect(locator).toBeVisible();
          const blockBox = await locator.boundingBox();
          expect(blockBox).not.toBeNull();

          await page.mouse.move(blockBox!.x + 40, blockBox!.y + Math.min(12, blockBox!.height / 2));
          const gutter = page.getByTestId('block-gutter');
          await expect(gutter).toBeVisible();

          const gutterBox = await gutter.boundingBox();
          expect(gutterBox).not.toBeNull();
          // Gutter stays inside viewport and strictly to the left of the block text (no text overlap)
          expect(gutterBox!.x).toBeGreaterThanOrEqual(0);
          expect(gutterBox!.x + gutterBox!.width).toBeLessThanOrEqual(blockBox!.x + 2);
          // Gutter vertically overlaps the first line of the block
          expect(gutterBox!.y).toBeGreaterThanOrEqual(blockBox!.y - 4);
          expect(gutterBox!.y + gutterBox!.height).toBeLessThanOrEqual(
            blockBox!.y + blockBox!.height + 6,
          );
        }

        await assertNoHorizontalOverflow(page, dpiCase.label);
      } finally {
        await context.close();
      }
    });
  }

  test('renders DesktopTabBar cleanly at 480px Tauri minWidth and 683px 50% Windows Snap without overflow or overlap', async ({
    page,
  }) => {
    await page.addInitScript(() => {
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
          return null;
        },
      };
    });

    for (const width of [480, 683, 960]) {
      await page.setViewportSize({ width, height: 700 });
      await page.goto('/');
      const tabBar = page.getByTestId('desktop-tab-bar');
      await expect(tabBar).toBeVisible();
      await assertNoHorizontalOverflow(page, `DesktopTabBar ${width}px`);
      await assertNoOverlappingInteractiveRects(
        page,
        '[data-testid="desktop-tab-bar"]',
        `DesktopTabBar ${width}px`,
      );
    }
  });
});
