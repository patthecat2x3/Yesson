import { expect, test } from '@playwright/test';

test.describe('P-M09-01: Security & SSO Settings + UI Security Toggle Enforcement', () => {
  test('configures Security & SSO admin toggles and enforces them across ShareMenu, PageMenu, and Teamspaces with zero billing gates', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto('/');
    await expect(page.getByTestId('workspace-topbar')).toBeVisible();

    // Open Settings -> Admin -> Security & SSO
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await expect(page.getByTestId('settings-modal')).toBeVisible();

    await page.getByTestId('settings-tab-security').click();
    const panel = page.getByTestId('security-settings-panel');
    await expect(panel).toBeVisible();

    // R1: Zero billing, upgrade, or paywall gates on Enterprise security controls
    await expect(panel).not.toContainText(/Upgrade|Billing|Enterprise Plan|Seat limit|Notion AI/i);

    // Verify SAML/OIDC SSO creation form and SCIM section render cleanly
    await page.getByTestId('security-add-sso-btn').click();
    await expect(page.getByTestId('security-sso-create-form')).toBeVisible();
    await page.getByTestId('sso-protocol-oidc').click();
    await expect(page.getByTestId('sso-oidc-preset')).toBeVisible();
    await page.getByTestId('sso-protocol-saml').click();
    await expect(page.getByTestId('sso-saml-metadata-input')).toBeVisible();
    await page.getByTestId('security-add-sso-btn').click(); // close form

    // Enable all 4 workspace security toggles
    await page.getByTestId('security-toggle-disable-public-sharing').click();
    await page.getByTestId('security-toggle-disable-guest-invites').click();
    await page.getByTestId('security-toggle-disable-export').click();
    await page.getByTestId('security-toggle-disable-duplicate-other-workspaces').click();

    await expect(page.getByTestId('security-toggle-disable-public-sharing')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByTestId('security-toggle-disable-export')).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // Verify Admin -> Teamspaces shows "Enforced by workspace policy" disabled switches
    await page.getByTestId('settings-tab-teamspaces').click();
    await expect(page.getByTestId('settings-modal')).toContainText('Enforced by workspace policy');

    await page.getByTestId('close-settings-modal').click();

    // 1. ShareMenu enforces Disable public page sharing & Disable guest invites
    await page.getByTestId('topbar-share-btn').click();
    await expect(page.getByTestId('share-popover')).toBeVisible();

    // Public link option is disabled by policy
    await page.getByTestId('share-general-mode').click();
    const publicOpt = page.getByTestId('share-general-mode-option-public_link');
    await expect(publicOpt).toBeDisabled();
    await expect(publicOpt).toContainText('Disabled by policy');
    await page.keyboard.press('Escape');

    // External guest email invite is rejected by policy
    await page.getByTestId('share-invite-input').fill('outsider@external.example');
    await page.getByTestId('share-invite-submit').click();
    await expect(page.getByTestId('share-popover')).toContainText(
      'External guest invites are disabled by security policy.',
    );
    await page.keyboard.press('Escape');

    // 2. PageMenu enforces Disable export (Markdown + HTML disabled)
    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-menu-search').fill('Export');
    await expect(page.getByTestId('page-action-export-md')).toBeDisabled();
    await expect(page.getByTestId('page-action-export-html')).toBeDisabled();
    await page.keyboard.press('Escape');

    // Verify zero console errors
    expect(consoleErrors).toEqual([]);
  });
});
