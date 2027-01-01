import { expect, test } from '@playwright/test';

test.describe('P-M09-02: Teamspaces Governance, Wiki Verification, Audit Log, Analytics & Retention', () => {
  test('verifies Wiki Verification badge, Page Analytics popover, and Admin Teamspaces/Audit/Analytics/Retention panels with zero billing gates', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto('/');
    await expect(page.getByTestId('workspace-topbar')).toBeVisible();

    // 1. Wiki Verification via PageMenu -> Verify page (90 days) -> Verified badge in PageChrome
    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-action-verify').click();
    await expect(page.getByTestId('wiki-verification-popover')).toBeVisible();
    await page.getByTestId('wiki-verify-preset-90_days').click();
    await page.getByTestId('wiki-verify-save-btn').click();

    const badge = page.getByTestId('wiki-verification-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('data-status', 'verified');
    await expect(badge).toContainText('Verified');

    // 2. Docked Page Analytics tab inside Updates | Analytics right panel
    await page.getByTestId('topbar-updates-btn').click();
    await page.getByTestId('drawer-tab-analytics').click();
    const analyticsTab = page.getByTestId('page-analytics-tab');
    await expect(analyticsTab).toBeVisible();
    await expect(page.getByTestId('page-analytics-views')).toBeVisible();
    await expect(page.getByTestId('page-analytics-chart')).toBeVisible();
    await expect(page.getByTestId('page-analytics-viewers-section')).toBeVisible();
    await expect(page.getByTestId('page-analytics-editors-section')).toBeVisible();
    await page.keyboard.press('Escape');

    // 3. Open Settings -> Admin tabs (Teamspaces, Audit log, Analytics, Data retention)
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    const modal = page.getByTestId('settings-modal');
    await expect(modal).toBeVisible();

    // R1: Zero billing, upgrade, or AI gates in Settings Admin section
    await expect(modal).not.toContainText(/Upgrade|Billing|Enterprise Plan|Seat limit|Notion AI/i);

    // Teamspaces governance tab
    await page.getByTestId('settings-tab-teamspaces').click();
    await expect(modal).toContainText('Default for new workspace members');
    await expect(modal).toContainText('Owners & members');

    // Audit Log viewer tab
    await page.getByTestId('settings-tab-audit-log').click();
    const auditPanel = page.getByTestId('audit-log-panel');
    await expect(auditPanel).toBeVisible();
    await expect(page.getByTestId('audit-filter-category')).toBeVisible();
    await page.getByTestId('audit-advanced-filters-trigger').click();
    await expect(page.getByTestId('audit-filter-actor')).toBeVisible();
    await expect(page.getByTestId('audit-filter-target')).toBeVisible();
    await expect(page.getByTestId('audit-export-csv')).toBeVisible();
    await expect(page.getByTestId('audit-export-json')).toBeVisible();
    await page.getByTestId('audit-filter-category').click();
    await page.getByRole('option', { name: /Permissions & Sharing/i }).click();

    // Workspace Content Analytics tab
    await page.getByTestId('settings-tab-analytics').click();
    const wsAnalytics = page.getByTestId('workspace-analytics-panel');
    await expect(wsAnalytics).toBeVisible();
    await expect(page.getByTestId('ws-analytics-verified-pages')).toContainText('1');

    // Data Retention tab (defaults to unlimited; toggle on, set 60 days, save)
    await page.getByTestId('settings-tab-retention').click();
    const retentionPanel = page.getByTestId('retention-settings-panel');
    await expect(retentionPanel).toBeVisible();
    await expect(retentionPanel).toContainText(/Unlimited retention/i);
    await page.getByTestId('retention-auto-purge-toggle').click();
    await page.getByTestId('retention-preset-60').click();
    await page.getByTestId('retention-save-btn').click();
    await expect(page.getByTestId('retention-status-msg')).toContainText('60 days');

    await page.getByTestId('close-settings-modal').click();

    expect(consoleErrors).toEqual([]);
  });
});
