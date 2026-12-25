import { expect, test } from '@playwright/test';

test.describe('P-M07-03 — Inline Block NodeViews, /tabs (FIX-PG-43) & Sandboxed /html Block', () => {
  test('renders inline/hover controls with zero detached bottom piles, editable rich-text Toggles, Callout Icon Picker, Table Tab nav, and searchable 65+ Code Picker', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();
    await editor.click();

    // 1. Toggle via `> ` Markdown input rule with directly editable rich-text header & rotating SVG caret
    await page.keyboard.type('> Interactive **Rich** Toggle');
    const toggleEl = editor.locator('details[data-type="toggle"]').first();
    await expect(toggleEl).toBeVisible();
    await expect(toggleEl.locator('.yesson-toggle-summary strong')).toHaveText('Rich');
    await expect(toggleEl.locator('.yesson-toggle-empty')).toBeVisible();

    // Click empty toggle placeholder to insert & focus a child paragraph
    await toggleEl.locator('.yesson-toggle-empty').click();
    await page.keyboard.type('Inside toggle child');
    await expect(toggleEl).toContainText('Inside toggle child');

    // Click rotating SVG caret to collapse & expand
    const caret = toggleEl.locator('.yesson-toggle-caret');
    await caret.click();
    await expect(toggleEl).toHaveAttribute('data-open', 'false');
    await caret.click();
    await expect(toggleEl).toHaveAttribute('data-open', 'true');

    // 2. Callout with clickable leading icon opening real portal Icon Picker (Callout category)
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/callout');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.getByTestId('slash-option-callout').click();
    const callout = editor.locator('div[data-type="callout"]').first();
    await expect(callout).toBeVisible();
    await callout.locator('.yesson-callout-icon-btn').click();
    await expect(page.getByTestId('callout-icon-picker-popover')).toBeVisible();
    await expect(page.getByTestId('callout-emoji-category')).toBeVisible();
    await page.getByTestId('icon-picker-emoji-🔥').click();
    await expect(callout).toHaveAttribute('data-icon', '🔥');

    // 3. Simple Table Tab navigation auto-adding row at last cell + hover + bars
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/table');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.getByTestId('slash-option-simple_table').click();
    const table = editor.locator('table[data-type="simple-table"]').first();
    await expect(table.locator('tr')).toHaveCount(3);
    // Click last cell of 3x3 table and press Tab -> auto-adds row 4
    await table.locator('td').last().click();
    await page.keyboard.press('Tab');
    await expect(table.locator('tr')).toHaveCount(4);

    // 4. Code block searchable 65+ language picker + Tab indent + Mod+Enter exit
    // Click empty canvas below the table to append a trailing top-level paragraph
    const editorBox = await editor.boundingBox();
    expect(editorBox).not.toBeNull();
    await page.mouse.click(editorBox!.x + 40, editorBox!.y + editorBox!.height + 30);
    await page.keyboard.type('/code');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.getByTestId('slash-option-code_block').click();
    const codeWrap = editor.locator('.yesson-code-block-wrap').first();
    await codeWrap.hover();
    await page.getByTestId('code-lang-trigger-0').click();
    await page.getByTestId('code-lang-search-0').fill('rust');
    await page.getByTestId('code-lang-option-rust').click();
    await expect(codeWrap).toHaveAttribute('data-language', 'rust');

    // Type inside code block with Tab indent, then Mod+Enter exits cleanly to trailing paragraph
    await codeWrap.locator('pre').click();
    await page.keyboard.press('Tab');
    await page.keyboard.type('fn main() {}');
    await expect(codeWrap.locator('pre')).toContainText('  fn main() {}');
    await page.keyboard.press('Control+Enter');

    // 5. Media inline "Upload | Embed link" popover
    await page.keyboard.type('/image');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.getByTestId('slash-option-image').click();
    await page.getByTestId('media-empty-placeholder-imageBlock').click();
    await expect(page.getByTestId('media-source-popover-imageBlock')).toBeVisible();
    await page.getByTestId('media-tab-embed').click();
    await page.getByTestId('media-embed-url-input').fill('https://example.com/yesson-preview.png');
    await page.getByTestId('media-embed-submit-btn').click();
    await expect(page.getByTestId('image-resize-handle-right')).toBeAttached();

    // 6. Verify ZERO detached bottom-of-page control piles exist
    await expect(page.getByTestId('advanced-block-controls')).toHaveCount(0);
    await expect(page.getByTestId('media-block-controls')).toHaveCount(0);

    // 7. Capture Light & Dark visual parity screenshots when YESSON_CAPTURE_DIR is set
    const captureDir = process.env['YESSON_CAPTURE_DIR'];
    if (captureDir) {
      await page.screenshot({ path: `${captureDir}/p-m07-03-blocks-light.png`, fullPage: false });
      await page.keyboard.press('Control+Shift+L');
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${captureDir}/p-m07-03-blocks-dark.png`, fullPage: false });
    }

    expect(consoleErrors).toEqual([]);
  });

  test('supports /tabs container (FIX-PG-43) with switching, renaming, adding tabs, and nested blocks', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();
    await editor.click();

    await page.keyboard.type('/tabs');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.getByTestId('slash-option-tabs').click();

    const tabsBlock = editor.locator('div[data-type="tabs-block"]').first();
    await expect(tabsBlock).toBeVisible();
    await expect(page.getByTestId('tab-btn-0')).toHaveText('Tab 1');
    await expect(page.getByTestId('tab-btn-1')).toHaveText('Tab 2');
    await expect(page.getByTestId('tab-btn-2')).toHaveText('Tab 3');

    // Type inside Tab 1 panel
    const panel0 = tabsBlock.locator('.yesson-tab-panel').nth(0);
    await panel0.click();
    await page.keyboard.type('Alpha panel content');
    await expect(panel0).toContainText('Alpha panel content');

    // Switch to Tab 2, double-click rename it, and type nested content
    await page.getByTestId('tab-btn-1').click();
    await page.getByTestId('tab-btn-1').dblclick();
    await page.getByTestId('tab-rename-input-1').fill('Specs');
    await page.getByTestId('tab-rename-input-1').press('Enter');
    await expect(page.getByTestId('tab-btn-1')).toHaveText('Specs');

    const panel1 = tabsBlock.locator('.yesson-tab-panel').nth(1);
    await panel1.click();
    await page.keyboard.type('Beta panel content');
    await expect(panel1).toContainText('Beta panel content');

    // Hover tab bar and click + to add a 4th tab
    await page.getByTestId('tabs-bar').hover();
    await page.getByTestId('tabs-add-btn').click();
    await expect(page.getByTestId('tab-btn-3')).toHaveText('Tab 4');

    // Switch back to Tab 1 -> original content preserved
    await page.getByTestId('tab-btn-0').click();
    await expect(panel0).toBeVisible();
    await expect(panel0).toContainText('Alpha panel content');

    expect(consoleErrors).toEqual([]);
  });

  test('implements /html block with 6 non-AI presets, Preview/Code/Split, and proves strict iframe sandbox blocks parent DOM, cookies, and localStorage', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.goto('/');
    // Plant a host cookie & localStorage secret to prove iframe sandbox CANNOT read them
    await page.evaluate(() => {
      document.cookie = 'yesson_secret=top_secret_cookie; path=/';
      window.localStorage.setItem('yesson_host_secret', 'do_not_leak');
    });

    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();
    await editor.click();

    // Insert /html block via Slash Menu
    await page.keyboard.type('/html');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
    await page.getByTestId('slash-option-html').click();

    // Click "Create or upload HTML" card -> opens Add / Edit HTML dialog
    await page.getByTestId('html-block-empty-card').click();
    const dialog = page.getByTestId('html-block-dialog');
    await expect(dialog).toBeVisible();

    // R1 check: all 6 non-AI starter presets present, ZERO AI prompt UI anywhere
    for (const presetId of ['slides', 'dashboard', 'report', 'explainer', 'prototype', 'game']) {
      await expect(page.getByTestId(`html-preset-${presetId}`)).toBeVisible();
    }
    const dialogText = await dialog.innerText();
    expect(dialogText).not.toMatch(/\bAsk AI\b|Generate with AI|AI prompt|Notion AI/i);

    // Click Slides preset to verify deterministic starter fills textarea, then test adversarial sandbox probe
    await page.getByTestId('html-preset-slides').click();
    await expect(page.getByTestId('html-code-textarea')).toContainText('slides');

    // Wire a window message listener on the host page to capture the sandbox probe results
    await page.evaluate(() => {
      (window as unknown as { __sandboxProbe?: unknown }).__sandboxProbe = null;
      window.addEventListener('message', (ev) => {
        if (ev.data && typeof ev.data === 'object' && ev.data.kind === 'yesson-sandbox-probe') {
          (window as unknown as { __sandboxProbe?: unknown }).__sandboxProbe = ev.data;
        }
      });
    });

    const adversarialHtml = `<!doctype html>
<html><body>
<div id="probe-status">running</div>
<script>
  const report = { kind: 'yesson-sandbox-probe', parentBlocked: false, cookieBlocked: false, storageBlocked: false, origin: window.origin };
  try {
    const t = window.parent.document.title;
    report.parentBlocked = false;
    report.leakedTitle = t;
  } catch (e) {
    report.parentBlocked = true;
  }
  try {
    const c = document.cookie;
    report.cookieBlocked = !c || !c.includes('top_secret_cookie');
  } catch (e) {
    report.cookieBlocked = true;
  }
  try {
    const s = window.localStorage.getItem('yesson_host_secret');
    report.storageBlocked = !s;
  } catch (e) {
    report.storageBlocked = true;
  }
  document.getElementById('probe-status').textContent = JSON.stringify(report);
  window.parent.postMessage(report, '*');
</script>
</body></html>`;

    await page.getByTestId('html-title-input').fill('Sandbox Security Test');
    await page.getByTestId('html-code-textarea').fill(adversarialHtml);
    await page.getByTestId('html-save-btn').click();

    // Assert strict sandbox attributes (NEVER allow-same-origin)
    const iframe = page.getByTestId('html-block-iframe');
    await expect(iframe).toBeVisible();
    const sandboxAttr = await iframe.getAttribute('sandbox');
    expect(sandboxAttr).toBe('allow-scripts allow-forms allow-popups');
    expect(sandboxAttr).not.toContain('allow-same-origin');
    expect(await iframe.getAttribute('referrerpolicy')).toBe('no-referrer');

    // Wait for sandboxed script to postMessage back and prove all 3 host vectors are blocked!
    await page.waitForFunction(
      () => Boolean((window as unknown as { __sandboxProbe?: unknown }).__sandboxProbe),
      undefined,
      { timeout: 5000 },
    );
    const probe = await page.evaluate(
      () =>
        (
          window as unknown as {
            __sandboxProbe: {
              parentBlocked: boolean;
              cookieBlocked: boolean;
              storageBlocked: boolean;
              origin: string;
            };
          }
        ).__sandboxProbe,
    );
    expect(probe.parentBlocked).toBe(true);
    expect(probe.cookieBlocked).toBe(true);
    expect(probe.storageBlocked).toBe(true);
    expect(probe.origin).toBe('null');

    // Verify Preview | Code | Split toolbar toggles and resize handle
    await page.getByTestId('html-block-iframe').hover();
    await page.getByTestId('html-mode-split').click();
    await expect(page.getByTestId('html-inline-code-editor')).toBeVisible();
    await expect(page.getByTestId('html-block-iframe')).toBeVisible();
    await page.getByTestId('html-mode-code').click();
    await expect(page.getByTestId('html-block-iframe')).toHaveCount(0);
    await page.getByTestId('html-mode-preview').click();
    await expect(page.getByTestId('html-block-iframe')).toBeVisible();
    await expect(page.getByTestId('html-resize-handle')).toBeVisible();

    const captureDir = process.env['YESSON_CAPTURE_DIR'];
    if (captureDir) {
      await page.screenshot({ path: `${captureDir}/p-m07-03-html-sandbox.png`, fullPage: false });
    }

    expect(consoleErrors).toEqual([]);
  });
});
