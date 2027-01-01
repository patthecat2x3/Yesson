import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.describe('P-M23C-05 — Persistent Local/Server Version History, Named Checkpoints & Ctrl+Z Undo', () => {
  test('persists named checkpoints across full page reload, creates "Before restore" checkpoint, and supports Ctrl+Z undo after restore', async ({
    page,
  }) => {
    await page.goto('/?mode=local');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();

    // 1. Write v1 content and save a named checkpoint
    await editor.click();
    await page.keyboard.type('Baseline specification v1');
    await expect(editor).toContainText('Baseline specification v1');

    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-action-history').click();
    await expect(page.getByTestId('page-history-drawer')).toBeVisible();

    await page.getByTestId('history-checkpoint-label-input').fill('Baseline v1');
    await page.getByTestId('history-save-snapshot-btn').click();
    await expect(page.getByTestId('history-snapshot-1')).toContainText('Baseline v1');
    await page.getByTestId('history-close-btn').click();

    // 2. Edit the page to v2
    await editor.click();
    await page.keyboard.press('Enter');
    await page.keyboard.type('Experimental draft v2');
    await expect(editor).toContainText('Experimental draft v2');

    // Allow IndexedDB writes to flush, then hard reload the page
    await page.waitForTimeout(300);
    await page.reload();

    const reloadedEditor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(reloadedEditor).toBeVisible();
    await expect(reloadedEditor).toContainText('Experimental draft v2');

    // 3. Re-open Version History after reload -> named checkpoint MUST persist via IndexedDB
    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-action-history').click();
    await expect(page.getByTestId('page-history-drawer')).toBeVisible();
    await expect(page.getByTestId('history-snapshot-1')).toBeVisible();
    await expect(page.getByTestId('history-snapshot-1')).toContainText('Baseline v1');

    // Inspect diff & rendered preview
    await page.getByTestId('history-snapshot-1').click();
    await expect(page.getByTestId('history-diff-view')).toContainText('Experimental draft v2');
    await page.getByTestId('history-mode-preview').click();
    await expect(page.getByTestId('history-rendered-preview')).toContainText(
      'Baseline specification v1',
    );

    // Accessibility check on History Drawer in Light & Dark modes
    const axeLight = await new AxeBuilder({ page })
      .include('[data-testid="page-history-drawer"]')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(
      axeLight.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious'),
    ).toEqual([]);

    // 4. Restore v1 -> content restores in-place without remounting editor
    await page.getByTestId('history-restore-btn').click();
    await expect(page.getByTestId('page-history-drawer')).toBeHidden();
    await expect(reloadedEditor).toContainText('Baseline specification v1');
    await expect(reloadedEditor).not.toContainText('Experimental draft v2');

    // 5. Single-step Ctrl+Z undoes the restore cleanly back to v2
    await reloadedEditor.click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(reloadedEditor).toContainText('Experimental draft v2');

    // 6. Verify automatic "Before restore" safety checkpoint was created
    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-action-history').click();
    await expect(page.getByTestId('page-history-drawer')).toContainText('Before restore');

    // Toggle Dark mode and re-verify zero serious/critical a11y violations
    await page.getByTestId('history-close-btn').click();
    await page.evaluate(() => {
      document.documentElement.classList.add('dark');
    });
    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-action-history').click();
    await expect(page.getByTestId('page-history-drawer')).toBeVisible();
    const axeDark = await new AxeBuilder({ page })
      .include('[data-testid="page-history-drawer"]')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(
      axeDark.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious'),
    ).toEqual([]);
  });
});
