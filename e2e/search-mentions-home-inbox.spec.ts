import { expect, test } from '@playwright/test';

test.describe('P-M02-02: Home, Quick Search Ctrl+K, Inbox, @ Mentions & Reminders', () => {
  test('Ctrl+K / Ctrl+P Quick Search with diacritic-aware search, filters, keyboard nav & zero AI', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByTestId('yesson-editor')).toBeVisible();

    // Rename Page 1 to include diacritics
    const titleInput = page.getByTestId('page-title-input');
    await titleInput.fill('Café Roadmap Tiếng Việt');

    // Type body content into Page 1
    const pm = page.getByTestId('yesson-editor').locator('.ProseMirror');
    await pm.click();
    await page.keyboard.type('Crème Brûlée launch checklist');

    // Open Quick Search via Ctrl+K
    await page.keyboard.press('Control+k');
    const modal = page.getByTestId('quick-search-modal');
    await expect(modal).toBeVisible();

    // R1: Zero AI Q&A inside Search
    await expect(modal).not.toContainText(/Ask AI|Notion AI|AI Q&A/i);

    // Diacritic-insensitive search: "cafe" matches "Café Roadmap Tiếng Việt"
    const searchInput = page.getByTestId('quick-search-input');
    await searchInput.fill('cafe');
    await expect(page.getByTestId('quick-search-item-page-1')).toBeVisible();
    await expect(page.getByTestId('quick-search-item-page-2')).toHaveCount(0);

    // Body-content diacritic search: "creme brulee" matches page-1 when Title-only is OFF
    await searchInput.fill('creme brulee');
    await expect(page.getByTestId('quick-search-item-page-1')).toBeVisible();

    // Open collapsible filters panel first (chips stay hidden until Filters toggle is clicked)
    await expect(page.getByTestId('search-filter-title-only')).toHaveCount(0);
    await page.getByTestId('quick-search-toggle-filters').click();

    // Toggle "Title only" filter -> body-only match disappears
    await page.getByTestId('search-filter-title-only').click();
    await expect(page.getByTestId('quick-search-empty')).toBeVisible();

    // Turn off "Title only" and verify full filters panel (Created by, Scope, Date)
    await page.getByTestId('search-filter-title-only').click();
    await expect(page.getByTestId('search-filter-created-by')).toBeVisible();
    await expect(page.getByTestId('search-filter-scope')).toBeVisible();
    await expect(page.getByTestId('search-filter-date')).toBeVisible();

    // Close and reopen with Ctrl+P, keyboard navigate with Enter
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);

    await page.keyboard.press('Control+p');
    await expect(modal).toBeVisible();
    await page.getByTestId('quick-search-input').fill('Second');
    await expect(page.getByTestId('quick-search-item-page-2')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(modal).toHaveCount(0);
    await expect(page.getByTestId('page-title-input')).toHaveValue('Second Page');
  });

  test('[[ create-and-link creates a new page and clicking mention navigates to it', async ({
    page,
  }) => {
    await page.goto('/');
    const pm = page.getByTestId('yesson-editor').locator('.ProseMirror');
    await pm.click();

    await page.keyboard.type('Linked spec: [[Q4 Architecture Notes');
    const popover = page.getByTestId('mention-popover');
    await expect(popover).toBeVisible();

    const createOption = page.getByTestId('mention-option-create-page');
    await expect(createOption).toContainText('Q4 Architecture Notes');
    await createOption.click();

    // Inline mention chip is inserted and clicking it navigates to the newly created page
    const mentionChip = pm.locator('span[data-yesson-mention][data-mention-kind="page"]').first();
    await expect(mentionChip).toBeVisible();
    await expect(mentionChip).toContainText('Q4 Architecture Notes');
    await mentionChip.click();

    await expect(page.getByTestId('page-title-input')).toHaveValue('Q4 Architecture Notes');
  });

  test('@remind delivers due reminder to Inbox, supports Unread/All/Archived filters & Home widgets', async ({
    page,
  }) => {
    await page.goto('/');
    const pm = page.getByTestId('yesson-editor').locator('.ProseMirror');
    await pm.click();

    // Trigger @remind picker
    await page.keyboard.type('Check launch @remind');
    await expect(page.getByTestId('mention-remind-picker')).toBeVisible();

    // Set due date in the past so it delivers immediately to Inbox
    await page.getByTestId('mention-remind-datetime').fill('2025-01-01T09:00');
    await page.getByTestId('mention-remind-note').fill('Publish release notes');
    await page.getByTestId('mention-remind-confirm').click();

    // Reminder mention pill appears in editor
    await expect(pm.locator('span[data-mention-kind="reminder"]')).toBeVisible();

    // Sidebar Inbox badge shows 1 unread notification
    await expect(page.getByTestId('sidebar-inbox-badge')).toHaveText('1');

    // Open Home view: verify Recently visited carousel, Upcoming reminders, My Tasks slot
    await page.getByTestId('sidebar-nav-home').click();
    await expect(page.getByTestId('view-home')).toBeVisible();
    await expect(page.getByTestId('home-recent-carousel')).toBeVisible();
    await expect(page.getByTestId('home-upcoming-reminders')).toContainText(
      'Publish release notes',
    );
    await expect(page.getByTestId('home-my-tasks-slot')).toContainText('My Tasks');

    // Open Inbox view: verify Unread notification, Mark Read, All, Archive, Jump-to-block
    await page.getByTestId('sidebar-nav-inbox').click();
    await expect(page.getByTestId('view-inbox')).toBeVisible();
    const inboxList = page.getByTestId('inbox-list');
    await expect(inboxList).toContainText('Publish release notes');

    // Toggle read -> moves out of Unread, visible in All
    await inboxList.locator('[data-testid^="inbox-toggle-read-"]').first().click();
    await expect(page.getByTestId('inbox-empty-state')).toBeVisible();

    await page.getByTestId('inbox-filter-all').click();
    await expect(page.getByTestId('inbox-list')).toContainText('Publish release notes');

    // Archive -> visible in Archived
    await page
      .getByTestId('inbox-list')
      .locator('[data-testid^="inbox-toggle-archive-"]')
      .first()
      .click();
    await page.getByTestId('inbox-filter-archived').click();
    await expect(page.getByTestId('inbox-list')).toContainText('Publish release notes');

    // Jump to block navigates back to the page
    await page.getByTestId('inbox-list').locator('[data-testid^="inbox-jump-"]').first().click();
    await expect(page.getByTestId('yesson-editor')).toBeVisible();
  });
});
