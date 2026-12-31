import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

async function assertZeroSevereA11y(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const severe = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(
    severe,
    `Expected 0 critical/serious WCAG 2.1 AA violations on ${label}, found: ${JSON.stringify(severe, null, 2)}`,
  ).toHaveLength(0);
}

// Valid 1x1 blue PNG bytes
const VALID_1X1_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function dispatchOsFileDrop(
  page: Page,
  selector: string,
  files: Array<{ name: string; mimeType: string; base64: string }>,
) {
  await page.evaluate(
    async ({ sel, entries }) => {
      const target = document.querySelector(sel);
      if (!target) throw new Error(`Drop target not found: ${sel}`);

      const dt = new DataTransfer();
      for (const item of entries) {
        const bin = atob(item.base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) {
          bytes[i] = bin.charCodeAt(i);
        }
        const f = new File([bytes], item.name, { type: item.mimeType });
        dt.items.add(f);
      }

      const rect = target.getBoundingClientRect();
      const clientX = Math.round(rect.left + rect.width / 2);
      const clientY = Math.round(rect.top + Math.min(40, rect.height / 2));

      target.dispatchEvent(
        new DragEvent('dragenter', {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
          clientX,
          clientY,
        }),
      );
      target.dispatchEvent(
        new DragEvent('dragover', {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
          clientX,
          clientY,
        }),
      );
      target.dispatchEvent(
        new DragEvent('drop', {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
          clientX,
          clientY,
        }),
      );
    },
    { sel: selector, entries: files },
  );
}

test.describe('MS-22: Resizable Settings, Two-Pane Search, OS File DnD & Persistent Local Media', () => {
  test('resizable Settings modal persists size, toggles maximize, persists Notifications & passes WCAG 2.1 AA', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByTestId('yesson-editor')).toBeVisible({ timeout: 15_000 });

    // Open Settings via sidebar 4-dot menu -> Settings
    await page.locator('[aria-label="Settings, Templates and Trash"]').click();
    await page.getByTestId('open-settings-btn').click();
    const modal = page.getByTestId('settings-modal');
    await expect(modal).toBeVisible();

    // Zero raw HTML <select> elements inside Settings
    await expect(modal.locator('select')).toHaveCount(0);

    // Resize via bottom-right SE corner handle
    const panel = modal.locator('[data-dialog-panel="true"]');
    const beforeBox = await panel.boundingBox();
    expect(beforeBox).toBeTruthy();

    const seHandle = modal.locator('[data-resize-handle="se"]');
    const handleBox = await seHandle.boundingBox();
    expect(handleBox).toBeTruthy();

    await page.mouse.move(
      handleBox!.x + handleBox!.width / 2,
      handleBox!.y + handleBox!.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      handleBox!.x + handleBox!.width / 2 - 90,
      handleBox!.y + handleBox!.height / 2 - 60,
      { steps: 6 },
    );
    await page.mouse.up();

    const afterResizeBox = await panel.boundingBox();
    expect(afterResizeBox).toBeTruthy();
    expect(afterResizeBox!.width).toBeLessThan(beforeBox!.width - 40);

    // Maximize & restore toggle
    await page.getByTestId('settings-maximize-btn').click();
    const maxBox = await panel.boundingBox();
    expect(maxBox!.width).toBeGreaterThan(afterResizeBox!.width + 100);
    await page.getByTestId('settings-maximize-btn').click();

    // Notification toggles persist across reload
    await page.getByTestId('settings-tab-notifications').click();
    const mentionsSwitch = page.getByTestId('settings-notify-mentions-switch');
    await expect(mentionsSwitch).toHaveAttribute('aria-checked', 'true');
    await mentionsSwitch.click();
    await expect(mentionsSwitch).toHaveAttribute('aria-checked', 'false');

    await assertZeroSevereA11y(page, 'MS-22 Settings Modal (Light)');

    // Switch to Dark theme & verify WCAG AA in Dark
    await page.getByTestId('settings-tab-preferences').click();
    await page.getByTestId('theme-option-dark').click();
    await assertZeroSevereA11y(page, 'MS-22 Settings Modal (Dark)');

    // Reload and confirm persisted size + notification toggle
    await page.reload();
    await expect(page.getByTestId('yesson-editor')).toBeVisible({ timeout: 15_000 });
    await page.locator('[aria-label="Settings, Templates and Trash"]').click();
    await page.getByTestId('open-settings-btn').click();
    const reopenedBox = await page
      .getByTestId('settings-modal')
      .locator('[data-dialog-panel="true"]')
      .boundingBox();
    expect(Math.abs(reopenedBox!.width - afterResizeBox!.width)).toBeLessThan(20);
    await page.getByTestId('settings-tab-notifications').click();
    await expect(page.getByTestId('settings-notify-mentions-switch')).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });

  test('renders two-pane Notion Quick Search with live preview & calm Inbox with zero WCAG violations', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByTestId('yesson-editor')).toBeVisible({ timeout: 15_000 });

    // Open Ctrl+K Quick Search
    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('quick-search-modal')).toBeVisible();
    await expect(page.getByTestId('quick-search-preview-pane')).toBeVisible();
    await assertZeroSevereA11y(page, 'MS-22 Two-Pane Quick Search');

    // Toggle preview pane off and back on
    await page.getByTestId('quick-search-toggle-preview').click();
    await expect(page.getByTestId('quick-search-preview-pane')).toHaveCount(0);
    await page.getByTestId('quick-search-toggle-preview').click();
    await expect(page.getByTestId('quick-search-preview-pane')).toBeVisible();
    await page.keyboard.press('Escape');

    // Open Inbox & verify clean borderless filter strip
    await page.getByTestId('sidebar-nav-inbox').click();
    await expect(page.getByTestId('view-inbox')).toBeVisible();
    await assertZeroSevereA11y(page, 'MS-22 Calm Inbox View');
  });

  test('drops OS image/video/PDF files onto canvas & media placeholder, persists across reload, and clears stuck block gutter', async ({
    page,
  }) => {
    await page.goto('/');
    const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(pm).toBeVisible({ timeout: 15_000 });

    // 1. Drop an image + PDF directly onto the editor canvas (with empty OS MIME on PDF to test extension inference)
    await dispatchOsFileDrop(page, '[data-testid="yesson-editor"] .ProseMirror', [
      { name: 'dropped-hero.png', mimeType: 'image/png', base64: VALID_1X1_PNG_BASE64 },
      { name: 'dropped-spec.pdf', mimeType: '', base64: btoa('%PDF-1.4\n%%EOF') },
    ]);

    const imageBlock = pm.locator('[data-type="image-block"]').first();
    const pdfBlock = pm.locator('[data-type="pdf-block"]').first();
    await expect(imageBlock).toBeVisible({ timeout: 10_000 });
    await expect(pdfBlock).toBeVisible({ timeout: 10_000 });

    // Must persist as local-blob://<sha256> (NOT ephemeral blob: URL!)
    await expect(imageBlock).toHaveAttribute('data-src', /^local-blob:\/\/[0-9a-f]{64}$/);
    await expect(pdfBlock).toHaveAttribute('data-src', /^local-blob:\/\/[0-9a-f]{64}$/);

    // Verify rendered portal <img> actually loaded pixel data
    const renderedImg = imageBlock.locator('.yesson-media-portal-host img.yesson-image-media');
    await expect(renderedImg).toBeVisible();
    await expect
      .poll(async () => renderedImg.evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBeGreaterThan(0);

    // 2. Insert an empty /image placeholder and drop a file straight onto the placeholder block
    await pm.locator('> p').first().click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/image', { delay: 15 });
    await page.getByTestId('slash-option-image').click();
    const placeholder = page.getByTestId('media-empty-placeholder-imageBlock');
    await expect(placeholder).toBeVisible();

    await dispatchOsFileDrop(page, '[data-testid="media-empty-placeholder-imageBlock"]', [
      { name: 'placeholder-drop.png', mimeType: 'image/png', base64: VALID_1X1_PNG_BASE64 },
    ]);
    await expect(placeholder).toHaveCount(0);
    await expect(pm.locator('[data-type="image-block"]')).toHaveCount(2);

    // 3. Verify block gutter appears on block hover and clears cleanly when mouse leaves editor
    const firstPara = pm.locator('> p').first();
    const paraBox = await firstPara.boundingBox();
    expect(paraBox).toBeTruthy();
    await page.mouse.move(paraBox!.x + 20, paraBox!.y + paraBox!.height / 2);
    await expect(page.getByTestId('block-gutter')).toBeVisible();

    // Move pointer to top-left sidebar (outside editor canvas) -> gutter must disappear
    await page.mouse.move(10, 10);
    await expect(page.getByTestId('block-gutter')).toHaveCount(0);

    // 4. Full page reload -> confirm dropped local-blob:// media survives in IndexedDB and still renders!
    await page.reload();
    await expect(page.locator('[data-testid="yesson-editor"] .ProseMirror')).toBeVisible({
      timeout: 15_000,
    });
    const reloadedImages = page.locator(
      '[data-testid="yesson-editor"] .ProseMirror [data-type="image-block"]',
    );
    await expect(reloadedImages).toHaveCount(2, { timeout: 10_000 });
    await expect(
      page.locator('[data-testid="yesson-editor"] .ProseMirror [data-type="pdf-block"]'),
    ).toHaveCount(1);

    const firstReloadedImg = reloadedImages
      .first()
      .locator('.yesson-media-portal-host img.yesson-image-media');
    await expect(firstReloadedImg).toBeVisible();
    await expect
      .poll(async () => firstReloadedImg.evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBeGreaterThan(0);
  });
});
