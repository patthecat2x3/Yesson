import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const WCAG_21_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function assertZeroCriticalOrSeriousA11yViolations(page: Page, surfaceLabel: string) {
  // Wait for any in-flight CSS theme/opacity transitions (e.g. 150ms transition-colors) to settle
  await page.evaluate(async () => {
    const running = document
      .getAnimations()
      .filter(
        (anim) => anim.playState === 'running' && anim.effect?.getTiming().iterations !== Infinity,
      );
    await Promise.all(running.map((anim) => anim.finished.catch(() => {})));
  });

  const results = await new AxeBuilder({ page }).withTags(WCAG_21_AA_TAGS).analyze();
  const severe = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  if (severe.length > 0) {
    const summary = severe.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.slice(0, 5).map((n) => ({
        target: n.target,
        failureSummary: n.failureSummary,
        html: n.html.slice(0, 180),
      })),
    }));
    expect(
      severe,
      `WCAG 2.1 AA critical/serious violations on ${surfaceLabel}:\n${JSON.stringify(summary, null, 2)}`,
    ).toEqual([]);
  }
}

async function applyThemeAndContrast(page: Page, theme: 'light' | 'dark', highContrast: boolean) {
  await page.getByTestId('sidebar-more-btn').click();
  await page.getByTestId('open-settings-btn').click();
  await expect(page.getByTestId('settings-modal')).toBeVisible();
  await page.getByTestId(`theme-option-${theme}`).click();

  const hcSwitch = page.getByTestId('pref-high-contrast');
  const isChecked = (await hcSwitch.getAttribute('aria-checked')) === 'true';
  if (isChecked !== highContrast) {
    await hcSwitch.click();
  }
  await expect(hcSwitch).toHaveAttribute('aria-checked', String(highContrast));
  await page.getByTestId('close-settings-modal').click();
  await expect(page.getByTestId('settings-modal')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await expect(page.locator('html')).toHaveAttribute('data-high-contrast', String(highContrast));
}

test.describe('P-M11-02: WCAG 2.1 AA Accessibility, Focus Traps, Roving Tabindex & Contrast', () => {
  test('passes WCAG 2.1 AA (0 critical/serious violations) on Editor across Light, Dark & High-Contrast themes', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await expect(page.getByTestId('workspace-topbar')).toBeVisible();

    const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await pm.click();
    await page.keyboard.type('Accessible WCAG 2.1 AA editor content');
    // Restore TopBar from distraction-free typing fade before WCAG contrast audit
    await page.mouse.move(400, 22);
    await expect(page.getByTestId('workspace-topbar')).toHaveAttribute('data-typing-fade', 'false');

    // Light theme
    await assertZeroCriticalOrSeriousA11yViolations(page, 'Editor (Light)');

    // Light + High-Contrast
    await applyThemeAndContrast(page, 'light', true);
    await assertZeroCriticalOrSeriousA11yViolations(page, 'Editor (Light High-Contrast)');

    // Dark theme
    await applyThemeAndContrast(page, 'dark', false);
    await assertZeroCriticalOrSeriousA11yViolations(page, 'Editor (Dark)');

    // Dark + High-Contrast
    await applyThemeAndContrast(page, 'dark', true);
    await assertZeroCriticalOrSeriousA11yViolations(page, 'Editor (Dark High-Contrast)');
  });

  test('passes WCAG 2.1 AA (0 critical/serious violations) on Databases, Settings, Share, Quick Search, Inbox & Public Page', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await expect(page.getByTestId('workspace-topbar')).toBeVisible();

    // 1. Databases surface (insert inline database + verify WCAG 2.1 AA)
    const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await pm.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/database', { delay: 10 });
    await page.getByTestId('slash-option-database_inline').click();
    await expect(page.getByTestId('db-toolbar-row').first()).toBeVisible();
    await page.mouse.move(400, 22);
    await expect(page.getByTestId('workspace-topbar')).toHaveAttribute('data-typing-fade', 'false');
    await assertZeroCriticalOrSeriousA11yViolations(page, 'Databases (Light)');

    // 2. Quick Search modal (default + expanded filters)
    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('quick-search-modal')).toBeVisible();
    await assertZeroCriticalOrSeriousA11yViolations(page, 'QuickSearchModal (default)');
    await page.getByTestId('quick-search-toggle-filters').click();
    await expect(page.getByTestId('quick-search-filter-bar')).toBeVisible();
    await assertZeroCriticalOrSeriousA11yViolations(page, 'QuickSearchModal (filters expanded)');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('quick-search-modal')).toHaveCount(0);

    // 3. Settings modal (Light & Dark)
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await expect(page.getByTestId('settings-modal')).toBeVisible();
    await assertZeroCriticalOrSeriousA11yViolations(page, 'SettingsModal (Light)');
    await page.getByTestId('theme-option-dark').click();
    await assertZeroCriticalOrSeriousA11yViolations(page, 'SettingsModal (Dark)');
    await page.getByTestId('theme-option-light').click();
    await page.getByTestId('close-settings-modal').click();
    await expect(page.getByTestId('settings-modal')).toHaveCount(0);

    // 4. Share menu (Share tab & Publish tab)
    await page.getByTestId('topbar-share-btn').click();
    await expect(page.getByTestId('share-popover')).toBeVisible();
    await assertZeroCriticalOrSeriousA11yViolations(page, 'ShareMenu (Share tab)');
    await page.getByTestId('share-tab-publish').click();
    await expect(page.getByTestId('share-publish-pane')).toBeVisible();
    await assertZeroCriticalOrSeriousA11yViolations(page, 'ShareMenu (Publish tab - unpublished)');
    await page.getByTestId('publish-toggle-btn').click();
    await expect(page.getByTestId('publish-url-input')).toBeVisible();
    await assertZeroCriticalOrSeriousA11yViolations(page, 'ShareMenu (Publish tab - published)');

    // 5. Public Page (/public/<slug>)
    await page.getByTestId('publish-open-site-btn').click();
    await expect(page.getByTestId('public-page-view')).toBeVisible();
    await assertZeroCriticalOrSeriousA11yViolations(page, 'PublicPageView (Light)');
    await page.getByTestId('public-back-to-workspace-btn').click();
    await expect(page.getByTestId('workspace-topbar')).toBeVisible();

    // 6. Inbox surface
    await page.getByTestId('sidebar-nav-inbox').click();
    await expect(page.getByTestId('view-inbox')).toBeVisible();
    await assertZeroCriticalOrSeriousA11yViolations(page, 'InboxView (Light)');
  });

  test('enforces focus traps, return-focus-on-close, roving tabindex, ARIA attributes & visible focus rings', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await expect(page.getByTestId('workspace-topbar')).toBeVisible();

    // 1. QuickSearchModal: aria-modal, aria-labelledby, focus trap & return-focus-on-close
    const searchTrigger = page.getByTestId('sidebar-nav-search');
    await searchTrigger.focus();
    await searchTrigger.click();
    const qsDialog = page.locator('[data-testid="quick-search-modal"] [role="dialog"]');
    await expect(qsDialog).toBeVisible();
    await expect(qsDialog).toHaveAttribute('aria-modal', 'true');
    await expect(qsDialog).toHaveAttribute('aria-labelledby', /.+/);
    await expect(page.getByTestId('quick-search-input')).toBeFocused();

    // Tab several times and Shift+Tab: focus must stay trapped inside QuickSearchModal
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => {
        const dialog = document.querySelector('[data-testid="quick-search-modal"] [role="dialog"]');
        return Boolean(dialog && document.activeElement && dialog.contains(document.activeElement));
      });
      expect(inside).toBe(true);
    }
    await page.keyboard.press('Shift+Tab');
    const stillInside = await page.evaluate(() => {
      const dialog = document.querySelector('[data-testid="quick-search-modal"] [role="dialog"]');
      return Boolean(dialog && document.activeElement && dialog.contains(document.activeElement));
    });
    expect(stillInside).toBe(true);

    // Escape closes and returns focus to the triggering search button
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('quick-search-modal')).toHaveCount(0);
    await expect(searchTrigger).toBeFocused();

    // 2. Visible :focus-visible ring verified on keyboard-focused control
    const focusOutline = await searchTrigger.evaluate((el) => {
      const cs = window.getComputedStyle(el);
      return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) };
    });
    expect(focusOutline.style).not.toBe('none');
    expect(focusOutline.width).toBeGreaterThanOrEqual(2);

    // 3. DropdownMenu roving tabindex + Escape return-focus-on-close
    const moreBtn = page.getByTestId('sidebar-more-btn');
    await moreBtn.focus();
    await expect(moreBtn).toHaveAttribute('aria-expanded', 'false');
    await moreBtn.click();
    await expect(moreBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(moreBtn).toHaveAttribute('aria-controls', /.+/);
    await expect(page.getByTestId('open-settings-btn')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('open-templates-btn')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('sidebar-more-menu')).toHaveCount(0);
    await expect(moreBtn).toBeFocused();

    // 4. SettingsModal: aria-modal, aria-labelledby, focus trap, Switch Space toggle & return-focus
    await moreBtn.click();
    await page.getByTestId('open-settings-btn').click();
    const settingsModal = page.getByTestId('settings-modal');
    await expect(settingsModal).toBeVisible();
    await expect(settingsModal).toHaveAttribute('aria-modal', 'true');
    await expect(settingsModal).toHaveAttribute('aria-labelledby', /.+/);

    // Roving vertical keyboard navigation across Settings nav tabs
    const prefTab = page.getByTestId('settings-tab-preferences');
    await prefTab.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('settings-tab-notifications')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(prefTab).toBeFocused();

    // Switch role="switch", aria-checked, Space toggle
    const hcSwitch = page.getByTestId('pref-high-contrast');
    await expect(hcSwitch).toHaveAttribute('role', 'switch');
    await expect(hcSwitch).toHaveAttribute('aria-checked', 'false');
    await hcSwitch.focus();
    await page.keyboard.press('Space');
    await expect(hcSwitch).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Space');
    await expect(hcSwitch).toHaveAttribute('aria-checked', 'false');

    // Focus trap inside SettingsModal
    for (let i = 0; i < 10; i += 1) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => {
        const modal = document.querySelector('[data-testid="settings-modal"]');
        return Boolean(modal && document.activeElement && modal.contains(document.activeElement));
      });
      expect(inside).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(settingsModal).toHaveCount(0);

    // 5. ShareMenu: trigger aria-expanded/aria-controls, roving tablist, Select keyboard nav & return-focus
    const shareBtn = page.getByTestId('topbar-share-btn');
    await shareBtn.focus();
    await expect(shareBtn).toHaveAttribute('aria-expanded', 'false');
    await shareBtn.click();
    await expect(shareBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(shareBtn).toHaveAttribute('aria-controls', /.+/);

    const shareTab = page.getByTestId('share-tab-share');
    const publishTab = page.getByTestId('share-tab-publish');
    await expect(shareTab).toHaveAttribute('aria-controls', /.+/);
    await shareTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(publishTab).toBeFocused();
    await expect(publishTab).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowLeft');
    await expect(shareTab).toBeFocused();
    await expect(shareTab).toHaveAttribute('aria-selected', 'true');

    // Select keyboard navigation + aria-controls + Escape return-focus to Select trigger
    const generalModeSelect = page.getByTestId('share-general-mode');
    await generalModeSelect.focus();
    await expect(generalModeSelect).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('ArrowDown');
    await expect(generalModeSelect).toHaveAttribute('aria-expanded', 'true');
    await expect(generalModeSelect).toHaveAttribute('aria-controls', /.+/);
    await page.keyboard.press('Escape');
    await expect(generalModeSelect).toHaveAttribute('aria-expanded', 'false');
    await expect(generalModeSelect).toBeFocused();

    // Escape closes Share popover and returns focus to Share button
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('share-popover')).toHaveCount(0);
    await expect(shareBtn).toBeFocused();

    // 6. PageTreeSidebar roving tabindex & section aria-expanded/aria-controls
    const privateToggle = page.getByTestId('section-toggle-private');
    await expect(privateToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(privateToggle).toHaveAttribute('aria-controls', /.+/);

    const treeItems = page.locator('[data-testid="page-tree-sidebar"] button[data-tree-item-id]');
    const itemCount = await treeItems.count();
    expect(itemCount).toBeGreaterThanOrEqual(2);
    const firstTreeBtn = treeItems.nth(0);
    const secondTreeBtn = treeItems.nth(1);
    await firstTreeBtn.focus();
    await page.keyboard.press('ArrowDown');
    await expect(secondTreeBtn).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(firstTreeBtn).toBeFocused();

    // 7. PeekOverlay (Center Peek): role="dialog", aria-modal="true", aria-labelledby, focus trap & return-focus
    await page.getByTestId('tree-row-page-2').hover();
    const morePage2 = page.getByTestId('tree-more-page-2');
    await morePage2.click();
    await page.getByTestId('tree-action-center-peek-page-2').click();
    const peek = page.getByTestId('peek-container');
    await expect(peek).toBeVisible();
    await expect(peek).toHaveAttribute('role', 'dialog');
    await expect(peek).toHaveAttribute('aria-modal', 'true');
    await expect(peek).toHaveAttribute('aria-labelledby', /.+/);

    // Tab stays trapped inside Center Peek
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');
      const insidePeek = await page.evaluate(() => {
        const container = document.querySelector('[data-testid="peek-container"]');
        return Boolean(
          container && document.activeElement && container.contains(document.activeElement),
        );
      });
      expect(insidePeek).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(peek).toHaveCount(0);

    // 8. Dialog primitive (Create Teamspace modal): role="dialog", aria-modal, aria-labelledby, focus trap, 0 axe violations & return-focus
    const createTsBtn = page.getByTestId('create-teamspace-btn');
    await createTsBtn.focus();
    await createTsBtn.click();
    const tsDialog = page.getByTestId('teamspace-modal');
    await expect(tsDialog).toBeVisible();
    await expect(tsDialog).toHaveAttribute('role', 'dialog');
    await expect(tsDialog).toHaveAttribute('aria-modal', 'true');
    await expect(tsDialog).toHaveAttribute('aria-labelledby', /.+/);
    await assertZeroCriticalOrSeriousA11yViolations(page, 'Dialog (Teamspace Modal)');

    for (let i = 0; i < 8; i += 1) {
      await page.keyboard.press('Tab');
      const insideDialog = await page.evaluate(() => {
        const dialog = document.querySelector('[data-testid="teamspace-modal"]');
        return Boolean(dialog && document.activeElement && dialog.contains(document.activeElement));
      });
      expect(insideDialog).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(tsDialog).toHaveCount(0);
    await expect(createTsBtn).toBeFocused();
  });

  test('verifies WCAG 2.1 AA >= 4.5:1 text & >= 3:1 UI control contrast tokens across Light, Dark & High-Contrast themes', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await expect(page.getByTestId('workspace-topbar')).toBeVisible();

    const checkContrastRatios = async (label: string) => {
      await page.evaluate(async () => {
        const running = document
          .getAnimations()
          .filter(
            (anim) =>
              anim.playState === 'running' && anim.effect?.getTiming().iterations !== Infinity,
          );
        await Promise.all(running.map((anim) => anim.finished.catch(() => {})));
      });

      const ratios = await page.evaluate(() => {
        const parseColor = (raw: string): [number, number, number] => {
          const probe = document.createElement('span');
          probe.style.color = raw;
          document.body.appendChild(probe);
          const computed = window.getComputedStyle(probe).color;
          probe.remove();
          const m = computed.match(/\d+/g);
          return m ? [Number(m[0]), Number(m[1]), Number(m[2])] : [0, 0, 0];
        };
        const lum = ([r, g, b]: [number, number, number]) => {
          const f = (v: number) => {
            const n = v / 255;
            return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const contrast = (a: string, b: string) => {
          const la = lum(parseColor(a));
          const lb = lum(parseColor(b));
          return Number(((Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)).toFixed(2));
        };

        const cs = window.getComputedStyle(document.documentElement);
        const v = (name: string) => cs.getPropertyValue(name).trim();
        const bg = v('--yesson-bg');
        const bgSubtle = v('--yesson-bg-subtle');
        const bgElevated = v('--yesson-bg-elevated');
        return {
          textOnBg: contrast(v('--yesson-text'), bg),
          mutedOnBg: contrast(v('--yesson-text-muted'), bg),
          mutedOnSubtle: contrast(v('--yesson-text-muted'), bgSubtle),
          accentOnElevated: contrast(v('--yesson-accent'), bgElevated),
          accentFgOnAccentBg: contrast(v('--yesson-accent-fg'), v('--yesson-accent-bg')),
          dangerOnElevated: contrast(v('--yesson-danger'), bgElevated),
          controlBorderOnElevated: contrast(v('--yesson-control-border'), bgElevated),
          switchOffOnElevated: contrast(v('--yesson-switch-off-bg'), bgElevated),
          focusRingOnBg: contrast(v('--yesson-focus-ring'), bg),
        };
      });

      expect(ratios.textOnBg, `${label} textOnBg`).toBeGreaterThanOrEqual(4.5);
      expect(ratios.mutedOnBg, `${label} mutedOnBg`).toBeGreaterThanOrEqual(4.5);
      expect(ratios.mutedOnSubtle, `${label} mutedOnSubtle`).toBeGreaterThanOrEqual(4.5);
      expect(ratios.accentOnElevated, `${label} accentOnElevated`).toBeGreaterThanOrEqual(4.5);
      expect(ratios.accentFgOnAccentBg, `${label} accentFgOnAccentBg`).toBeGreaterThanOrEqual(4.5);
      expect(ratios.dangerOnElevated, `${label} dangerOnElevated`).toBeGreaterThanOrEqual(4.5);
      expect(
        ratios.controlBorderOnElevated,
        `${label} controlBorderOnElevated`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(ratios.switchOffOnElevated, `${label} switchOffOnElevated`).toBeGreaterThanOrEqual(
        3.0,
      );
      expect(ratios.focusRingOnBg, `${label} focusRingOnBg`).toBeGreaterThanOrEqual(3.0);
    };

    await checkContrastRatios('Light');
    await applyThemeAndContrast(page, 'light', true);
    await checkContrastRatios('Light High-Contrast');
    await applyThemeAndContrast(page, 'dark', false);
    await checkContrastRatios('Dark');
    await applyThemeAndContrast(page, 'dark', true);
    await checkContrastRatios('Dark High-Contrast');
  });
});

interface VisualViewportCase {
  width: number;
  height: number;
  isMobile: boolean;
  label: string;
}

const VISUAL_VIEWPORTS: readonly VisualViewportCase[] = [
  { width: 375, height: 812, isMobile: true, label: '375px' },
  { width: 683, height: 768, isMobile: true, label: '683px' },
  { width: 768, height: 864, isMobile: true, label: '768px' },
  { width: 960, height: 1080, isMobile: false, label: '960px' },
  { width: 1440, height: 900, isMobile: false, label: '1440px' },
];

const VISUAL_SNAPSHOT_OPTIONS = {
  animations: 'disabled' as const,
  caret: 'hide' as const,
  scale: 'css' as const,
  maxDiffPixelRatio: 0.015,
  threshold: 0.2,
};

async function setDeterministicTheme(page: Page, theme: 'light' | 'dark') {
  const themeBtn = page.getByTestId(`theme-option-${theme}`);
  if ((await themeBtn.count()) > 0 && (await themeBtn.isVisible())) {
    await themeBtn.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    return;
  }
  const current = await page.locator('html').getAttribute('data-theme');
  if (current !== theme) {
    await page.keyboard.press('Control+Shift+L');
  }
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

async function stabilizeForVisualSnapshot(page: Page, width: number, height: number) {
  await page.mouse.move(Math.min(width - 4, 240), 4);
  await page.mouse.move(width - 2, height - 2);
  await page.evaluate(async () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      active.blur();
    }
    if (document.fonts && 'ready' in document.fonts) {
      await document.fonts.ready;
    }
    const running = document
      .getAnimations()
      .filter(
        (anim) => anim.playState === 'running' && anim.effect?.getTiming().iterations !== Infinity,
      );
    await Promise.all(running.map((anim) => anim.finished.catch(() => {})));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function openSettingsForViewport(page: Page, isMobile: boolean) {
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
  await page.getByTestId('sidebar-more-btn').click();
  await page.getByTestId('open-settings-btn').click();
  await expect(page.getByTestId('settings-modal')).toBeVisible();
}

test.describe('P-M11-03: Deterministic Multi-Viewport Visual Regression Baselines (Light & Dark)', () => {
  for (const vp of VISUAL_VIEWPORTS) {
    test(`matches deterministic Light & Dark visual baselines at ${vp.label} (${vp.width}x${vp.height})`, async ({
      page,
    }) => {
      await page.clock.setFixedTime(new Date('2026-12-25T10:00:00.000Z'));
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/');
      await expect(page.getByTestId('workspace-topbar')).toBeVisible();
      await expect(page.locator('[data-testid="yesson-editor"] .ProseMirror')).toBeVisible();

      // 1. Workspace + Editor surface (Light & Dark)
      for (const theme of ['light', 'dark'] as const) {
        await setDeterministicTheme(page, theme);
        await stabilizeForVisualSnapshot(page, vp.width, vp.height);
        await expect(page).toHaveScreenshot(
          `editor-${vp.width}-${theme}.png`,
          VISUAL_SNAPSHOT_OPTIONS,
        );
      }

      // 2. Responsive Settings Modal surface (Light & Dark)
      await setDeterministicTheme(page, 'light');
      await openSettingsForViewport(page, vp.isMobile);
      for (const theme of ['light', 'dark'] as const) {
        await setDeterministicTheme(page, theme);
        await stabilizeForVisualSnapshot(page, vp.width, vp.height);
        await expect(page).toHaveScreenshot(
          `settings-${vp.width}-${theme}.png`,
          VISUAL_SNAPSHOT_OPTIONS,
        );
      }
      await page.getByTestId('close-settings-modal').click();
      await expect(page.getByTestId('settings-modal')).toHaveCount(0);

      // 3. Responsive Inline Database surface (Light & Dark)
      await setDeterministicTheme(page, 'light');
      const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
      await pm.click();
      await page.keyboard.press('Control+End');
      await page.keyboard.press('Enter');
      await page.keyboard.type('/database', { delay: 10 });
      await page.getByTestId('slash-option-database_inline').click();
      const dbToolbar = page.getByTestId('db-toolbar-row').first();
      await expect(dbToolbar).toBeVisible();
      await dbToolbar.scrollIntoViewIfNeeded();
      await expect(page.getByTestId('workspace-topbar')).toBeVisible();

      for (const theme of ['light', 'dark'] as const) {
        await setDeterministicTheme(page, theme);
        await stabilizeForVisualSnapshot(page, vp.width, vp.height);
        await expect(page).toHaveScreenshot(
          `database-${vp.width}-${theme}.png`,
          VISUAL_SNAPSHOT_OPTIONS,
        );
      }
    });
  }
});
