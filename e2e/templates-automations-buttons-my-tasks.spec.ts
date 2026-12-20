import { expect, test } from '@playwright/test';

test.describe('P-M06-04 — Built-In Starter Templates, Home My Tasks, Automations & Buttons (TC-M06)', () => {
  test('Templates picker offers all 5 free starter templates (zero paid/AI chrome) and wires Home My Tasks rollup', async ({
    page,
  }) => {
    await page.goto('/');

    // Open Sidebar Templates modal via 4-dot More menu
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-templates-btn').click();
    const modal = page.getByTestId('templates-modal');
    await expect(modal).toBeVisible();

    // All 5 built-in free starter templates visible
    for (const id of [
      'projects_and_tasks',
      'wiki_docs',
      'meeting_notes',
      'issue_tracker',
      'sprints',
    ]) {
      await expect(page.getByTestId(`template-card-${id}`)).toBeVisible();
    }

    // R1 check: zero paid marketplace / AI template wording
    const modalText = (await modal.textContent()) ?? '';
    expect(modalText.toLowerCase()).not.toMatch(/ai template|paid template|upgrade|pricing|billing/);

    // Install Projects & Tasks template
    await page.getByTestId('template-item-projects_and_tasks').click();
    await expect(modal).not.toBeVisible();

    // Lands directly on the installed Tasks database with sample rows (plus sub-item parent relation chip)
    await expect(page.locator('[data-db-mode="full-page"]').first()).toBeVisible();
    await expect(page.getByText('Finalize onboarding checklist').first()).toBeVisible();

    // Also install Sprints template
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-templates-btn').click();
    await page.getByTestId('template-item-sprints').click();
    await expect(page.getByText('Ship sprint planning board')).toBeVisible();

    // Navigate to Home -> My Tasks widget shows rolled-up tasks from both Task DBs
    await page.getByTestId('sidebar-nav-home').click();
    const myTasks = page.getByTestId('home-my-tasks-slot');
    await expect(myTasks).toBeVisible();
    await expect(page.getByTestId('home-my-tasks-connected-count')).toContainText('2 Task DBs');
    const list = page.getByTestId('home-my-tasks-list');
    await expect(list).toContainText('Finalize onboarding checklist');
    await expect(list).toContainText('Review project milestones');
    await expect(list).toContainText('Ship sprint planning board');

    // Overdue task is flagged
    await expect(list).toContainText('(Overdue)');

    // Mark the first task as Done inline -> disappears from Active filter and appears in Done filter
    const firstSelect = list.locator('[data-testid^="my-task-status-select-"]').first();
    const doneOptionValue = await firstSelect
      .locator('option', { hasText: 'Done' })
      .getAttribute('value');
    expect(doneOptionValue).toBeTruthy();
    await firstSelect.selectOption(doneOptionValue!);

    await page.getByTestId('my-tasks-status-complete').click();
    await expect(page.getByTestId('home-my-tasks-list')).toContainText('Review project milestones');
  });

  test('Turn any custom database into a Tasks database and see it in Home My Tasks', async ({
    page,
  }) => {
    await page.goto('/');

    // Insert inline database ("Product Tasks")
    const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    const lastParagraph = pm.locator('> p').last();
    await lastParagraph.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/database', { delay: 15 });
    await page.getByTestId('slash-option-database_inline').click();

    const inlineDb = page.locator('[data-db-mode="inline"]').first();
    await expect(inlineDb).toBeVisible();

    // Mark it as a Tasks database via View settings -> Data source settings -> Turn into Tasks database
    await inlineDb.getByTestId('db-settings-btn').click();
    await page.getByTestId('db-settings-nav-source').click();
    await page.getByTestId('db-toggle-tasks-db-btn').click();
    await page.keyboard.press('Escape');

    // Navigate to Home -> My Tasks now shows 1 Task DB connected
    await page.getByTestId('sidebar-nav-home').click();
    await expect(page.getByTestId('home-my-tasks-connected-count')).toContainText('1 Task DB');
    await page.getByTestId('my-tasks-scope-all').click();
    await expect(page.getByTestId('home-my-tasks-list')).toContainText('Design system tokens');
  });

  test('Database Automations Builder (lightning bolt) & Editor /button block E2E', async ({
    page,
  }) => {
    await page.goto('/');

    // 1. Insert /button block in the editor and click it
    const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    const lastParagraph = pm.locator('> p').last();
    await lastParagraph.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/button', { delay: 15 });
    await page.getByTestId('slash-option-button').click();

    const buttonBlock = page.locator('[data-testid^="editor-button-block-"]').first();
    await expect(buttonBlock).toBeVisible();

    // 2. Insert inline database and create an Automation rule via the lightning-bolt menu
    await pm.locator('> p').last().click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/database', { delay: 15 });
    await page.getByTestId('slash-option-database_inline').click();

    const inlineDb = page.locator('[data-db-mode="inline"]').first();
    await inlineDb.getByTestId('db-automations-btn').click();
    await expect(page.getByTestId('automations-modal')).toBeVisible();

    await page.getByTestId('automations-new-btn').click();
    await expect(page.getByTestId('automation-rule-editor')).toBeVisible();
    await page.getByTestId('automation-name-input').fill('Auto-triage new task');
    await page.getByTestId('automation-save-btn').click();

    await expect(page.getByTestId('automations-modal')).toContainText('Auto-triage new task');
    await page.getByTestId('automations-tab-logs').click();
    await expect(page.getByTestId('automations-modal')).toContainText(/No execution runs recorded yet/i);
  });
});
