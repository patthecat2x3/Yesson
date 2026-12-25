import { expect, test } from '@playwright/test';

test.describe('P-M09-03: Publish to Web & Bulk Workspace Exports (incl. PDF)', () => {
  test('publishes a page to /public/:slug, verifies breadcrumbs/subtree search/robots meta/duplicate, and tests Bulk Export + security toggles with 0 console errors', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto('/');
    await expect(page.getByTestId('workspace-topbar')).toBeVisible();

    // 1. Open Share -> Publish tab (verify zero billing/AI gates per R1)
    await page.getByTestId('topbar-share-btn').click();
    await expect(page.getByTestId('share-popover')).toBeVisible();
    await page.getByTestId('share-tab-publish').click();

    const publishPane = page.getByTestId('share-publish-pane');
    await expect(publishPane).toBeVisible();
    await expect(publishPane).not.toContainText(
      /Upgrade|Billing|Enterprise Plan|Seat limit|Notion AI/i,
    );

    // Publish the current page to web
    await page.getByTestId('publish-toggle-btn').click();
    await expect(page.getByTestId('publish-url-input')).toBeVisible();

    // Set a custom slug & enable Duplicate as template + Search engine indexing
    await page.getByTestId('publish-slug-input').fill('e2e-handbook');
    await page.getByTestId('publish-slug-save-btn').click();
    await expect(page.getByTestId('publish-url-input')).toHaveValue(/\/public\/e2e-handbook$/);

    await page.getByTestId('publish-toggle-duplicate').click();
    await page.getByTestId('publish-toggle-indexing').click();

    // Open the live public page view (/public/e2e-handbook)
    await page.getByTestId('publish-open-site-btn').click();
    await expect(page.getByTestId('public-page-view')).toBeVisible();
    await expect(page.getByTestId('public-page-header')).toBeVisible();
    await expect(page.getByTestId('public-breadcrumbs')).toBeVisible();
    await expect(page.getByTestId('public-duplicate-btn')).toBeVisible();

    // Verify dynamic <meta name="robots" content="index, follow">
    const robotsContent = await page.locator('meta[name="robots"]').first().getAttribute('content');
    expect(robotsContent).toBe('index, follow');

    // Verify subtree-scoped public page search popover works
    await page.getByTestId('public-search-btn').click();
    await expect(page.getByTestId('public-search-popover')).toBeVisible();
    const pageTitle = (await page.getByTestId('public-page-title').textContent())?.trim() ?? '';
    await page.getByTestId('public-search-input').fill(pageTitle.slice(0, 6));
    await expect(page.getByTestId('public-search-results')).toContainText(pageTitle);

    // Duplicate as template from public header
    await page.getByTestId('public-duplicate-btn').click();
    await expect(page.getByTestId('public-duplicate-status')).toContainText('Duplicated template');

    // Return to workspace
    await page.getByTestId('public-back-to-workspace-btn').click();
    await expect(page.getByTestId('workspace-topbar')).toBeVisible();

    // 2. Verify Settings -> Features -> Public pages lists the published page
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await expect(page.getByTestId('settings-modal')).toBeVisible();

    await page.getByTestId('settings-tab-public-pages').click();
    await expect(page.getByTestId('settings-public-pages-panel')).toContainText(
      '/public/e2e-handbook',
    );

    // 3. Verify Settings -> Workspace -> Export all workspace content opens Bulk Export Modal (Markdown/CSV, HTML, PDF)
    await page.getByTestId('settings-tab-workspace').click();
    await expect(page.getByTestId('settings-workspace-export-section')).toBeVisible();
    await page.getByTestId('settings-workspace-export-btn').click();

    const exportModal = page.getByTestId('bulk-export-modal');
    await expect(exportModal).toBeVisible();
    await expect(exportModal).not.toContainText(
      /Upgrade|Billing|Enterprise Plan|Seat limit|Notion AI/i,
    );
    await expect(page.getByTestId('export-format-markdown_csv')).toBeVisible();
    await expect(page.getByTestId('export-format-html')).toBeVisible();
    await expect(page.getByTestId('export-format-pdf')).toBeVisible();

    await page.getByTestId('export-format-pdf').click();
    await expect(page.getByTestId('export-pdf-page-format')).toBeVisible();
    await page.getByTestId('export-start-btn').click();
    await expect(page.getByTestId('export-job-status-card')).toContainText('completed');
    await expect(page.getByTestId('export-download-btn')).toBeVisible();
    await page.keyboard.press('Escape');

    // 4. Verify PageMenu has Export PDF and Export... (Subtree / ZIP)
    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-menu-search').fill('Export');
    await expect(page.getByTestId('page-action-export-pdf')).toBeVisible();
    await expect(page.getByTestId('page-action-export-bulk')).toBeVisible();
    await page.keyboard.press('Escape');

    // 5. Enable Disable public page sharing & Disable export in Security & SSO and verify strict UI enforcement
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-tab-security').click();
    await page.getByTestId('security-toggle-disable-public-sharing').click();
    await page.getByTestId('security-toggle-disable-export').click();
    await page.getByTestId('close-settings-modal').click();

    await page.getByTestId('topbar-share-btn').click();
    await page.getByTestId('share-tab-publish').click();
    await expect(page.getByTestId('publish-disabled-banner')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-menu-search').fill('Export');
    await expect(page.getByTestId('page-action-export-pdf')).toBeDisabled();
    await expect(page.getByTestId('page-action-export-bulk')).toBeDisabled();
    await page.keyboard.press('Escape');

    expect(consoleErrors).toEqual([]);
  });
});
