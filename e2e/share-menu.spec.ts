import { expect, test } from '@playwright/test';

test.describe('P-M04-04: Share Menu UI (Members, Groups, Guests, General Access, Inheritance & Restrict Access)', () => {
  test('invites members, groups, and external guests across all 5 permission levels, configures General Access, and propagates/breaks inheritance on child pages', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByTestId('workspace-topbar')).toBeVisible();

    // Name the root page clearly so inherited badges are easy to assert
    const titleInput = page.getByTestId('page-title-input');
    await titleInput.fill('Company Engineering Hub');

    // Open Share Menu
    await page.getByTestId('topbar-share-btn').click();
    const popover = page.getByTestId('share-popover');
    await expect(popover).toBeVisible();

    // Verify all 5 Notion permission levels are present in the portal dropdown (R1: zero AI/pricing text)
    const levelSelect = page.getByTestId('share-invite-level');
    await levelSelect.click();
    const listbox = page.getByTestId('share-invite-level-listbox');
    await expect(listbox).toBeVisible();
    for (const label of [
      'Full access',
      'Can edit',
      'Can edit content',
      'Can comment',
      'Can view',
    ]) {
      await expect(listbox).toContainText(label);
    }
    await page.keyboard.press('Escape');
    await expect(popover).not.toContainText(/Notion AI|Upgrade|Seat limit/i);

    // 1. Invite workspace member by email with Can comment
    await page.getByTestId('share-invite-input').fill('linh@yesson.local');
    await levelSelect.click();
    await page.getByTestId('share-invite-level-option-can_comment').click();
    await page.getByTestId('share-invite-submit').click();
    await expect(page.getByTestId('share-entry-person-linh')).toBeVisible();
    await expect(page.getByTestId('share-entry-level-person-linh')).toHaveAttribute(
      'data-value',
      'can_comment',
    );

    // 2. Invite workspace group (Engineering) with Can edit content
    await page.getByTestId('share-invite-input').click();
    await page.getByTestId('share-invite-input').fill('Engineering');
    await page.getByTestId('share-suggest-group-group-engineering').click();
    await levelSelect.click();
    await page.getByTestId('share-invite-level-option-can_edit_content').click();
    await page.getByTestId('share-invite-submit').click();
    await expect(page.getByTestId('share-entry-group-engineering')).toBeVisible();
    await expect(page.getByTestId('share-entry-group-engineering')).toContainText('Group');
    await expect(page.getByTestId('share-entry-level-group-engineering')).toHaveAttribute(
      'data-value',
      'can_edit_content',
    );

    // 3. Invite external guest by email with Can view
    await page.getByTestId('share-invite-input').fill('contractor@partner.org');
    await levelSelect.click();
    await page.getByTestId('share-invite-level-option-can_view').click();
    await page.getByTestId('share-invite-submit').click();
    await expect(page.getByTestId('share-entry-guest:contractor@partner.org')).toBeVisible();
    await expect(page.getByTestId('share-entry-guest:contractor@partner.org')).toContainText(
      'Guest',
    );
    await expect(
      page.getByTestId('share-entry-level-guest:contractor@partner.org'),
    ).toHaveAttribute('data-value', 'can_view');

    // 4. Configure General Access: Private -> Anyone in workspace (Can edit) -> Anyone with link (Can view)
    const generalMode = page.getByTestId('share-general-mode');
    await generalMode.click();
    await page.getByTestId('share-general-mode-option-private').click();
    await expect(page.getByTestId('share-general-level')).toHaveCount(0);

    await generalMode.click();
    await page.getByTestId('share-general-mode-option-workspace').click();
    await page.getByTestId('share-general-level').click();
    await page.getByTestId('share-general-level-option-can_edit').click();
    await expect(page.getByTestId('share-general-level')).toHaveAttribute('data-value', 'can_edit');

    await generalMode.click();
    await page.getByTestId('share-general-mode-option-public_link').click();
    await page.getByTestId('share-general-level').click();
    await page.getByTestId('share-general-level-option-can_view').click();
    await expect(page.getByTestId('share-general-level')).toHaveAttribute('data-value', 'can_view');

    // 5. Copy link button works
    await page.getByTestId('share-copy-link-btn').click();
    await expect(page.getByTestId('share-copy-link-btn')).toContainText('Link copied');

    // Close Share Menu
    await page.getByTestId('topbar-share-btn').click();
    await expect(popover).toHaveCount(0);

    // 6. Create a child page under Company Engineering Hub (page-1) via sidebar '+' button
    await page.getByTestId('tree-row-page-1').hover();
    await page.getByTestId('tree-add-child-page-1').click();
    await page.getByTestId('page-title-input').fill('Confidential Sub-Spec');

    // Open Share Menu on the child page -> verify inherited badges for people, group, guest & General Access
    await page.getByTestId('topbar-share-btn').click();
    await expect(popover).toBeVisible();
    await expect(page.getByTestId('share-inherited-badge-group-engineering')).toContainText(
      'Inherited from Company Engineering Hub',
    );
    await expect(page.getByTestId('share-inherited-badge-person-linh')).toContainText(
      'Inherited from Company Engineering Hub',
    );
    await expect(page.getByTestId('share-general-inherited-badge')).toContainText(
      'Inherited from Company Engineering Hub',
    );
    await expect(page.getByTestId('share-general-mode')).toHaveAttribute(
      'data-value',
      'public_link',
    );

    // 7. Enable Restrict access toggle -> breaks inheritance cleanly
    const restrictToggle = page.getByTestId('share-restrict-toggle');
    await expect(restrictToggle).toBeVisible();
    await restrictToggle.check();

    await expect(page.getByTestId('share-restricted-pill')).toBeVisible();
    await expect(page.getByTestId('share-entry-group-engineering')).toHaveCount(0);
    await expect(page.getByTestId('share-entry-person-linh')).toHaveCount(0);
    await expect(page.getByTestId('share-general-mode')).toHaveAttribute('data-value', 'private');
    // Current owner retains explicit Full access
    await expect(page.getByTestId('share-entry-person-alex')).toBeVisible();

    // Disable Restrict access -> inheritance resumes
    await restrictToggle.uncheck();
    await expect(page.getByTestId('share-restricted-pill')).toHaveCount(0);
    await expect(page.getByTestId('share-inherited-badge-group-engineering')).toBeVisible();
    await expect(page.getByTestId('share-general-mode')).toHaveAttribute(
      'data-value',
      'public_link',
    );

    // 8. Non-full-access user (can_edit) cannot mutate Share settings
    await page.getByTestId('topbar-share-btn').click();
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-tab-developer').click();
    await page.getByTestId('role-option-can_edit').click();
    await page.getByTestId('close-settings-modal').click();
    await page.getByTestId('topbar-share-btn').click();

    await expect(page.getByTestId('share-readonly-notice')).toBeVisible();
    await expect(page.getByTestId('share-invite-input')).toBeDisabled();
    await expect(page.getByTestId('share-general-mode')).toBeDisabled();
    await expect(page.getByTestId('share-restrict-toggle')).toBeDisabled();
  });
});
