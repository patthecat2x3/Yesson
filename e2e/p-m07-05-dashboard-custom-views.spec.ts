import { expect, type Page, test } from '@playwright/test';

async function insertInlineDatabase(page: Page) {
  const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
  const lastParagraph = pm.locator('> p').last();
  await lastParagraph.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/database', { delay: 15 });
  const option = page.getByTestId('slash-option-database_inline');
  await expect(option).toBeVisible();
  await option.click();
  const inlineDb = page.locator('[data-db-mode="inline"]').first();
  await expect(inlineDb).toBeVisible();
  return inlineDb;
}

test.describe('P-M07-05 — Dashboard View & Sandboxed Custom View with ACL-Scoped Data Bridge', () => {
  test('Dashboard View renders KPI, Chart, and Embedded Table widgets, cascades shared filters, and live-updates on row edits', async ({
    page,
  }) => {
    await page.goto('/');
    const inlineDb = await insertInlineDatabase(page);

    // Open 4x3 Add View popover and create a Dashboard view (unlocked free per R1)
    await inlineDb.getByTestId('db-add-view-btn').click();
    await expect(page.getByTestId('db-add-view-popover')).toBeVisible();
    await page.getByTestId('db-create-view-dashboard').click();

    const dashboard = inlineDb.getByTestId('db-dashboard-view');
    await expect(dashboard).toBeVisible();

    // Verify seeded KPI, Chart, and Embedded Table widgets render
    const kpiWidget = dashboard.locator('[data-widget-kind="kpi"]').first();
    const chartWidget = dashboard.locator('[data-widget-kind="chart"]').first();
    const tableWidget = dashboard.locator('[data-widget-kind="linked_view"]').first();
    await expect(kpiWidget).toBeVisible();
    await expect(chartWidget).toBeVisible();
    await expect(tableWidget).toBeVisible();

    // Initial KPI count matches 3 seeded rows
    const kpiValue = kpiWidget.locator('[data-testid^="dashboard-kpi-value-"]').first();
    await expect(kpiValue).toHaveText('3');
    await expect(chartWidget.getByTestId('dashboard-chart-canvas')).toBeVisible();

    // Add a new KPI widget via + Add widget popover
    await dashboard.getByTestId('dashboard-add-widget-btn').click();
    await expect(page.getByTestId('dashboard-add-widget-popover')).toBeVisible();
    await page.getByTestId('dashboard-add-kpi-btn').click();
    await expect(dashboard.locator('[data-widget-kind="kpi"]')).toHaveCount(2);

    // Resize the first KPI widget wider (+2 cols: 4 -> 6)
    const firstKpiId = (await kpiWidget.getAttribute('data-testid'))!.replace(
      'dashboard-widget-',
      '',
    );
    expect(await kpiWidget.getAttribute('data-col-span')).toBe('4');
    await kpiWidget.getByTestId(`dashboard-widget-expand-${firstKpiId}`).click();
    await expect(kpiWidget).toHaveAttribute('data-col-span', '6');

    // Add a new row via the embedded Table widget -> KPI and row count badge live-update from 3 -> 4!
    const addRowBtn = tableWidget
      .locator('[data-testid="table-add-row-btn"], button:has-text("New")')
      .first();
    await addRowBtn.click();
    await expect(kpiValue).toHaveText('4');
    await expect(dashboard.getByTestId('dashboard-row-count-badge')).toContainText(
      '4 matching rows',
    );

    // Apply a shared dashboard filter bar condition cascading across all widgets
    await dashboard.getByTestId('dashboard-add-filter-btn').click();
    const filterPop = page.getByTestId('dashboard-filter-popover');
    await expect(filterPop).toBeVisible();
    // Filter by Priority = High (matches 2 seeded rows)
    await filterPop.getByTestId('dashboard-filter-property-select').click();
    await page.getByRole('option', { name: 'Priority', exact: true }).click();
    await filterPop.getByTestId('dashboard-filter-value-input').click();
    await page.getByRole('option', { name: 'High', exact: true }).click();
    await filterPop.getByTestId('dashboard-filter-apply-btn').click();

    // Shared filter cascades live into KPI card (4 -> 2) and embedded table
    await expect(kpiValue).toHaveText('2');
    await expect(dashboard.getByTestId('dashboard-shared-filter-pill-0')).toBeVisible();

    // Clear filter restores 4 rows
    await dashboard.getByTestId('dashboard-clear-filters-btn').click();
    await expect(kpiValue).toHaveText('4');
  });

  test('Custom View renders live rows via window.yesson.getRows(), opens Side Peek via openRow(), enforces allowWrites & read-only ACL denial, and proves SecurityError sandbox isolation', async ({
    page,
  }) => {
    await page.goto('/');
    const inlineDb = await insertInlineDatabase(page);

    // Create Custom view from 4x3 Add View grid
    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-custom').click();

    const customView = inlineDb.getByTestId('db-custom-view');
    await expect(customView).toBeVisible();

    // Verify strict sandbox attributes: NEVER allow-same-origin
    const iframeEl = customView.getByTestId('custom-view-iframe');
    await expect(iframeEl).toBeVisible();
    const sandboxAttr = await iframeEl.getAttribute('sandbox');
    expect(sandboxAttr).toBe('allow-scripts allow-forms allow-popups');
    expect(sandboxAttr).not.toContain('allow-same-origin');
    expect(await iframeEl.getAttribute('referrerpolicy')).toBe('no-referrer');

    // Verify Status Matrix starter template renders live rows via window.yesson.getRows()
    const frame = customView.frameLocator('[data-testid="custom-view-iframe"]');
    const firstRowCard = frame.locator('[data-row-id]').first();
    await expect(firstRowCard).toBeVisible({ timeout: 10_000 });
    await expect(frame.locator('#app')).toContainText('3 rows');

    // Click row inside iframe -> window.yesson.openRow(rowId) opens Yesson Side Peek!
    await firstRowCard.click();
    const peek = page.getByTestId('peek-container');
    await expect(peek).toBeVisible();
    await page.getByTestId('peek-close-btn').click();
    await expect(peek).toBeHidden();

    // Switch to Split mode and inject a security + write-gating probe script
    await customView.getByTestId('custom-view-mode-split').click();
    const codeEditor = customView.getByTestId('custom-view-code-editor');
    await expect(codeEditor).toBeVisible();

    const securityAndWriteProbeHtml = `
<div id="probe" style="padding:12px;font-family:monospace">
  <div id="sec-parent">pending</div>
  <div id="sec-cookie">pending</div>
  <div id="sec-storage">pending</div>
  <div id="write-result">idle</div>
  <div id="row-title">loading</div>
  <button id="try-write" type="button">Try Write</button>
</div>
<script>
  function probeErr(fn) {
    try {
      fn();
      return 'LEAKED';
    } catch (err) {
      return (err && err.name) ? err.name : 'Error';
    }
  }
  document.getElementById('sec-parent').textContent = probeErr(function () { return window.parent.document.title; });
  document.getElementById('sec-cookie').textContent = probeErr(function () { return document.cookie; });
  document.getElementById('sec-storage').textContent = probeErr(function () { return window.localStorage.getItem('x'); });

  var targetRowId = null;
  async function sync(payload) {
    var rows = payload ? payload.rows : await window.yesson.getRows();
    if (rows.length > 0) {
      targetRowId = rows[0].id;
      document.getElementById('row-title').textContent = rows[0].title;
    }
  }
  window.yesson.onDataChange(sync);
  sync();

  document.getElementById('try-write').addEventListener('click', async function () {
    try {
      await window.yesson.updateRow(targetRowId, { title: 'Updated Via Bridge' });
      document.getElementById('write-result').textContent = 'OK';
    } catch (err) {
      document.getElementById('write-result').textContent = 'ERR:' + (err.code || err.message);
    }
  });
</script>`;

    await codeEditor.fill(securityAndWriteProbeHtml);

    // 1) Verify strict SecurityError on window.parent.document, document.cookie, and window.localStorage
    await expect(frame.locator('#sec-parent')).toHaveText('SecurityError', { timeout: 10_000 });
    await expect(frame.locator('#sec-cookie')).toHaveText('SecurityError');
    await expect(frame.locator('#sec-storage')).toHaveText('SecurityError');

    // 2) Verify updateRow is DENIED when allowWrites is false (default)
    await expect(frame.locator('#row-title')).not.toHaveText('loading');
    const originalTitle = await frame.locator('#row-title').innerText();
    await frame.locator('#try-write').click();
    await expect(frame.locator('#write-result')).toHaveText('ERR:FORBIDDEN');
    await expect(frame.locator('#row-title')).toHaveText(originalTitle);

    // 3) Enable Allow writes -> write succeeds for full_access user and onDataChange reflects live update
    await customView.getByTestId('custom-view-allow-writes-toggle').click();
    await frame.locator('#try-write').click();
    await expect(frame.locator('#write-result')).toHaveText('OK');
    await expect(frame.locator('#row-title')).toHaveText('Updated Via Bridge');

    // 4) Switch actor to read-only `can_view` role via Settings -> Developer -> updateRow is DENIED even with allowWrites=true
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-tab-developer').click();
    await page.getByTestId('role-option-can_view').click();
    await page.keyboard.press('Escape');

    await frame.locator('#try-write').click();
    await expect(frame.locator('#write-result')).toHaveText('ERR:FORBIDDEN');
  });

  test('Starter templates show option names, including in views saved with the old template code', async ({
    page,
  }) => {
    await page.goto('/');
    const inlineDb = await insertInlineDatabase(page);
    await inlineDb.getByTestId('db-add-view-btn').click();
    await page.getByTestId('db-create-view-custom').click();
    const customView = inlineDb.getByTestId('db-custom-view');
    const frame = customView.frameLocator('[data-testid="custom-view-iframe"]');

    const expectMatrixColumns = async () => {
      await expect(frame.locator('.col-head')).toHaveText([
        'Not started1',
        'In progress1',
        'Done1',
      ]);
      await expect(frame.locator('.col').first()).toContainText('Design system tokens');
    };
    await expectMatrixColumns();

    // A view saved before the fix holds the old lines in its own copy of the template
    await customView.getByTestId('custom-view-mode-split').click();
    const codeEditor = customView.getByTestId('custom-view-code-editor');
    const current = await codeEditor.inputValue();
    const saved = current
      .replace(/ {2}function optionName[\s\S]*?\n {2}\}\n/, '')
      .replace(
        / {6}const key = \(groupProp.*\n/,
        "      const val = groupProp ? row.properties[groupProp.id] : null;\n      const key = val ? String(val) : 'Uncategorized';\n",
      );
    expect(saved).toContain('String(val)');
    await codeEditor.fill(saved);
    await expect(frame.locator('.col-head').first()).toHaveText('Not started0');
    await page.waitForTimeout(1000);
    await page.reload();
    await inlineDb.getByTestId('db-view-tab-custom').click();
    await expect(codeEditor).toHaveValue(current);
    await expectMatrixColumns();

    const pickTemplate = async (from: string, to: string) => {
      const select = customView.getByTestId('custom-view-template-select');
      await expect(select).toContainText(from);
      await select.click();
      await page.getByRole('option', { name: to }).click();
    };
    await pickTemplate('Status Matrix', 'Priority Scorecard');
    await expect(frame.locator('.kpi').nth(1)).toHaveText('Completed1');
    await expect(frame.locator('tr.row-item').first()).toContainText('Not started');

    await pickTemplate('Priority Scorecard', 'Compact Asset Grid');
    await expect(frame.locator('.asset').first()).toContainText('Status: Not started');
    await expect(frame.locator('.asset').first()).toContainText('Tags: Design, Frontend');
  });

  test('Slash Menu /dashboard view and /custom view create inline databases directly in Dashboard and Custom views', async ({
    page,
  }) => {
    await page.goto('/');
    const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    const lastParagraph = pm.locator('> p').last();
    await lastParagraph.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');

    await page.keyboard.type('/dashboard view', { delay: 15 });
    const dashOption = page.getByTestId('slash-option-db_view_dashboard');
    await expect(dashOption).toBeVisible();
    await dashOption.click();
    await expect(page.getByTestId('db-dashboard-view').first()).toBeVisible();

    // Insert /custom view on a new paragraph
    await page.getByTestId('sidebar-new-page-btn').click();
    const pm2 = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await pm2.click();
    await page.keyboard.type('/custom view', { delay: 15 });
    const customOption = page.getByTestId('slash-option-db_view_custom');
    await expect(customOption).toBeVisible();
    await customOption.click();
    await expect(page.getByTestId('db-custom-view').first()).toBeVisible();
  });
});
