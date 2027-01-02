import { expect, type Page, test } from '@playwright/test';

const SHOTS = process.env['YESSON_SHOTS_DIR'];
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

async function openPageMenuLayout(page: Page) {
  await page.getByTestId('page-menu-trigger').click();
  await page.getByTestId('page-menu-appearance-trigger').click();
}

async function closeMenus(page: Page) {
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('page-toggle-toc')).toHaveCount(0);
}

async function writeSections(page: Page, paragraphs: number) {
  const pm = page.getByTestId('yesson-editor').locator('.ProseMirror');
  await expect(pm).toBeVisible();
  await pm.click();
  for (const [marker, title] of [
    ['#', 'Overview'],
    ['##', 'Goals'],
    ['###', 'Details'],
    ['#', 'Wrap up'],
  ]) {
    await page.keyboard.type(`${marker} ${title}`);
    await page.keyboard.press('Enter');
    for (let i = 0; i < paragraphs; i += 1) {
      await page.keyboard.type(`${title} line ${i + 1}`);
      await page.keyboard.press('Enter');
    }
  }
  return pm;
}

test.describe('P-M23E-05: table of contents, inline comments and sidebar settings', () => {
  test('table of contents follows scrolling and jumps to a heading', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto('/');
    const pm = await writeSections(page, 12);
    await expect(page.getByTestId('page-toc')).toHaveCount(0);

    await openPageMenuLayout(page);
    await page.getByTestId('page-toggle-toc').click();
    await closeMenus(page);

    const toc = page.getByTestId('page-toc');
    await expect(toc).toHaveAttribute('data-variant', 'rail');
    await shot(page, 'toc-rail');
    await page.getByTestId('page-toc-trigger').hover();
    const items = page.getByTestId('page-toc-panel').getByRole('button');
    await expect(items).toHaveText(['Overview', 'Goals', 'Details', 'Wrap up']);
    await shot(page, 'toc-rail-open');

    await items.filter({ hasText: 'Details' }).click();
    await expect(pm.getByRole('heading', { name: 'Details' })).toBeInViewport();
    await expect(items.filter({ hasText: 'Details' })).toHaveAttribute('aria-current', 'location');

    // Scrolling moves the marker without any click.
    await page.waitForTimeout(1000);
    await page.getByTestId('main-scroll-container').evaluate((el) => el.scrollTo(0, 0));
    await expect(items.filter({ hasText: 'Overview' })).toHaveAttribute('aria-current', 'location');

    // Compact viewport: a pill that opens, jumps and closes.
    await page.mouse.move(600, 500);
    await page.setViewportSize({ width: 375, height: 800 });
    await expect(toc).toHaveAttribute('data-variant', 'pill');
    await page.getByTestId('page-toc-trigger').click();
    await shot(page, 'toc-pill-open');
    await items.filter({ hasText: 'Wrap up' }).click();
    await expect(page.getByTestId('page-toc-panel')).toHaveCount(0);
    await expect(pm.getByRole('heading', { name: 'Wrap up' })).toBeInViewport();
  });

  test('table of contents reaches headings in a very long page', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto('/');
    await expect(page.getByTestId('yesson-editor').locator('.ProseMirror')).toBeVisible();
    await page.evaluate(() => window.__YESSON_EDITOR_BENCH__!.loadSyntheticBlocks(1_000));
    await openPageMenuLayout(page);
    await page.getByTestId('page-toggle-toc').click();
    await closeMenus(page);

    await page.getByTestId('page-toc-trigger').hover();
    for (const title of ['Section 701:', 'Section 1:', 'Section 995:']) {
      const item = page.getByTestId('page-toc-panel').getByRole('button', { name: title });
      await item.click();
      await expect(item).toHaveAttribute('aria-current', 'location');
      const heading = page.getByTestId('yesson-editor').getByRole('heading', { name: title });
      await expect(heading).toBeInViewport();
      await page.waitForTimeout(1200);
      await expect(heading).toBeInViewport();
      await expect(item).toHaveAttribute('aria-current', 'location');
    }
  });

  test('inline comments show as cards, pills or not at all, and the choice survives a reload', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto('/');
    const pm = await writeSections(page, 2);
    await pm.getByText('Goals line 1').dblclick();
    await page.getByTestId('selection-comment-btn').click();
    await page.getByTestId('comment-draft-input').fill('Is this still the goal?');
    await page.getByTestId('comment-draft-submit').click();
    const margin = page.getByTestId('inline-comments-margin');
    await expect(page.getByTestId('comments-sidebar-panel')).toContainText('Is this still');
    await expect(margin).toHaveCount(0);

    await page.getByTestId('right-panel-collapse-btn').click();
    await expect(page.getByTestId('comments-sidebar-panel')).toHaveCount(0);
    await expect(margin).toHaveAttribute('data-layout', 'cards');
    await expect(margin).toContainText('Is this still the goal?');
    const card = (await margin.locator('[data-testid^="inline-comment-card-"]').boundingBox())!;
    const anchor = (await pm.locator('[data-comment-id]').boundingBox())!;
    expect(Math.abs(card.y - anchor.y)).toBeLessThan(12);
    expect(card.x).toBeGreaterThan(anchor.x + anchor.width);
    expect(card.x + card.width).toBeLessThanOrEqual(1440);
    await margin.locator('[data-testid^="comment-thread-"]').first().click();
    await shot(page, 'comments-cards');

    await openPageMenuLayout(page);
    await page.getByTestId('page-inline-comments-minimal').click();
    await shot(page, 'page-menu');
    await closeMenus(page);
    const pill = margin.locator('[data-testid^="inline-comment-pill-"]');
    await expect(pill).toHaveText('1');
    await shot(page, 'comments-pills');

    await page.setViewportSize({ width: 375, height: 800 });
    await expect(pill).toBeInViewport({ ratio: 1 });
    await shot(page, 'comments-pills-phone');
    await page.setViewportSize({ width: 1440, height: 800 });

    await page.waitForTimeout(800);
    await page.reload();
    await openPageMenuLayout(page);
    await expect(page.getByTestId('page-inline-comments-minimal')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByTestId('page-inline-comments-off').click();
    await closeMenus(page);
    await expect(margin).toHaveCount(0);
    await expect(page.getByTestId('topbar-comments-btn')).toBeVisible();
  });

  test('sidebar settings apply at once and on the next start', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const openSidebarSettings = async () => {
      await page.getByTestId('sidebar-more-btn').click();
      await page.getByTestId('open-settings-btn').click();
      await page.getByTestId('settings-tab-sidebar').click();
    };
    const resizer = page.getByTestId('sidebar-resize-handle');
    const width = async () => Number(await resizer.getAttribute('aria-valuenow'));
    await resizer.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    expect(await width()).toBe(280);

    await openSidebarSettings();
    await shot(page, 'settings-sidebar');
    await page.getByTestId('settings-reset-sidebar-width').click();
    expect(await width()).toBe(248);
    await expect(page.getByTestId('settings-reset-sidebar-width')).toBeDisabled();

    for (const [id, testId] of [
      ['teamspaces', 'teamspaces-section'],
      ['private', 'pages-tree-section'],
    ] as const) {
      await expect(page.getByTestId(testId)).toBeVisible();
      await page.getByTestId(`settings-sidebar-section-${id}`).click();
      await expect(page.getByTestId(testId)).toHaveCount(0);
    }
    await page.getByTestId('settings-sidebar-section-private').click();
    await expect(page.getByTestId('pages-tree-section')).toBeVisible();

    await page.getByTestId('settings-default-start-page').click();
    await page.getByRole('option', { name: 'Inbox' }).click();
    await page.getByTestId('close-settings-modal').click();
    await shot(page, 'sidebar-hidden-teamspaces');

    await page.goto('/');
    await expect(page).toHaveURL(/v=inbox/);
    await expect(page.getByTestId('teamspaces-section')).toHaveCount(0);

    // A link still wins, and a reload stays on the open page.
    await page.goto('/?p=page-2');
    await expect(page.getByTestId('page-title-input')).toBeVisible();

    await openSidebarSettings();
    await page.getByTestId('settings-default-start-page').click();
    await page.getByRole('option', { name: 'Last visited page' }).click();
    await page.getByTestId('close-settings-modal').click();
    await page.goto('/');
    await expect(page).toHaveURL(/p=page-2/);
  });
});
