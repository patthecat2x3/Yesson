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

test.describe('P-M03-06 — CSV Import/Merge/Export & 100k-Row Virtualized Table Scale', () => {
  test('CSV Import as new database with automatic type inference & column-mapping preview', async ({
    page,
  }) => {
    await page.goto('/');
    const inlineDb = await insertInlineDatabase(page);

    await inlineDb.getByTestId('db-settings-btn').click();
    await page.getByTestId('db-csv-import-btn').click();

    const modal = page.getByTestId('csv-import-modal');
    await expect(modal).toBeVisible();

    await modal.getByTestId('csv-import-title-input').fill('Q4 Launch Tracker');
    const csvSample = [
      'Task,Budget,Due,Done,Priority,Website,Email,Notes,Unused',
      '"Ship, v1",$1500,2026-12-20,true,High,https://yesson.dev/v1,alice@yesson.dev,"Quoted ""ok"" note",x',
      'Docs Pass,$400,2026-12-22,false,Low,https://yesson.dev/docs,bob@yesson.dev,Second note here,y',
      'QA Gate,$900,2026-12-28,yes,High,https://yesson.dev/qa,carol@yesson.dev,Third unique note,z',
    ].join('\n');

    await modal.getByTestId('csv-import-textarea').fill(csvSample);
    await expect(modal.getByTestId('csv-import-preview')).toBeVisible();

    // Verify automatic type inference across all 7 required types
    await expect(modal.getByTestId('csv-import-type-0')).toHaveText('Title');
    await expect(modal.getByTestId('csv-import-type-1')).toContainText('Number');
    await expect(modal.getByTestId('csv-import-type-2')).toContainText('Date');
    await expect(modal.getByTestId('csv-import-type-3')).toContainText('Checkbox');
    await expect(modal.getByTestId('csv-import-type-4')).toContainText('Select');
    await expect(modal.getByTestId('csv-import-type-5')).toContainText('URL');
    await expect(modal.getByTestId('csv-import-type-6')).toContainText('Email');
    await expect(modal.getByTestId('csv-import-type-7')).toContainText('Text');

    // Rename column 1 and skip column 8 ("Unused")
    await modal.getByTestId('csv-import-name-1').fill('Est Budget');
    await modal.getByTestId('csv-import-include-8').uncheck();

    await modal.getByTestId('csv-import-confirm-btn').click();
    await expect(modal).toBeHidden();

    // Newly imported full-page database opens automatically with all 3 imported rows
    const fullDb = page.locator('[data-db-mode="full-page"]').first();
    await expect(fullDb).toBeVisible();
    await expect(fullDb.getByTestId('database-title-input')).toHaveValue('Q4 Launch Tracker');
    await expect(fullDb).toContainText('Est Budget');
    await expect(fullDb).not.toContainText('Unused');
    await expect(fullDb).toContainText('Ship, v1');
    await expect(fullDb).toContainText('Docs Pass');
    await expect(fullDb).toContainText('QA Gate');
  });

  test('Merge with CSV into existing database & Export active view vs full database to RFC-4180 CSV', async ({
    page,
  }) => {
    await page.goto('/');
    const inlineDb = await insertInlineDatabase(page);

    // Open Merge with CSV modal
    await inlineDb.getByTestId('db-settings-btn').click();
    await page.getByTestId('db-csv-merge-btn').click();

    const mergeModal = page.getByTestId('csv-merge-modal');
    await expect(mergeModal).toBeVisible();

    // CSV matches Name & Points, tries to overwrite Formula "Score" (must auto-skip!), and adds new column "Region"
    const mergeCsv = [
      'Name,Points,Score,Region',
      '"Merged, ""Alpha""",12,99999,EMEA',
      'Merged Beta,7,88888,APAC',
    ].join('\n');

    await mergeModal.getByTestId('csv-merge-textarea').fill(mergeCsv);
    await expect(mergeModal.getByTestId('csv-merge-preview')).toBeVisible();

    // Verify matching & protection plan
    await expect(mergeModal.getByTestId('csv-merge-action-0')).toContainText('Match existing'); // Name
    await expect(mergeModal.getByTestId('csv-merge-action-1')).toContainText('Match existing'); // Points
    await expect(mergeModal.getByTestId('csv-merge-action-2')).toContainText('Skip'); // Score (protected formula!)
    await expect(mergeModal.getByTestId('csv-merge-action-3')).toContainText('Create new property'); // Region (new!)

    await mergeModal.getByTestId('csv-merge-confirm-btn').click();
    await expect(mergeModal).toBeHidden();

    // Merged rows appear and Formula 2.0 "Score" (= Points * 10) evaluates live to 120 and 70!
    await expect(inlineDb).toContainText('Region');
    await expect(inlineDb).toContainText('Merged, "Alpha"');
    await expect(inlineDb).toContainText('Merged Beta');

    // Export FULL database to RFC-4180 CSV
    await inlineDb.getByTestId('db-settings-btn').click();
    await page.getByTestId('db-csv-export-full-btn').click();

    const fullExport = await page.evaluate(
      () =>
        (
          window as unknown as {
            __yessonLastCsvExport?: { filename: string; csv: string; rowCount: number };
          }
        ).__yessonLastCsvExport,
    );
    expect(fullExport).toBeTruthy();
    expect(fullExport!.filename.endsWith('.csv')).toBe(true);
    expect(fullExport!.rowCount).toBeGreaterThanOrEqual(5);
    // RFC-4180 CRLF + proper quoting of comma & double-quote + resolved Formula 2.0 value 120!
    expect(fullExport!.csv).toContain('\r\n');
    expect(fullExport!.csv).toContain('"Merged, ""Alpha"""');
    expect(fullExport!.csv).toContain(',120,');
    expect(fullExport!.csv).toContain('EMEA');

    // Filter active view via search to "Merged Beta" and export ACTIVE VIEW only
    await inlineDb.getByTestId('db-search-btn').click();
    await inlineDb.getByTestId('db-search-input').fill('Merged Beta');
    await inlineDb.getByTestId('db-settings-btn').click();
    await page.getByTestId('db-csv-export-view-btn').click();

    const viewExport = await page.evaluate(
      () =>
        (
          window as unknown as {
            __yessonLastCsvExport?: { filename: string; csv: string; rowCount: number };
          }
        ).__yessonLastCsvExport,
    );
    expect(viewExport).toBeTruthy();
    expect(viewExport!.rowCount).toBe(1);
    expect(viewExport!.csv).toContain('Merged Beta');
    expect(viewExport!.csv).toContain(',70,');
    expect(viewExport!.csv).not.toContain('Merged, ""Alpha""');
  });

  test('100,000-row virtualized Table view renders bounded DOM and scrolls smoothly', async ({
    page,
  }) => {
    await page.goto('/');
    const inlineDb = await insertInlineDatabase(page);

    // Seed 100,000 rows directly into the active collection
    const seededCount = await page.evaluate(() => {
      const fn = (window as unknown as { __yessonSeedRows?: (n: number) => number })
        .__yessonSeedRows;
      return fn ? fn(100_000) : 0;
    });
    expect(seededCount).toBe(100_000);

    const tableScroll = inlineDb.getByTestId('db-table-scroll-container');
    await expect(tableScroll).toBeVisible();
    await expect(inlineDb).toContainText('Scale Row #1');

    // Confirm TanStack Virtual keeps DOM bounded (< 80 rendered rows out of 100,000!)
    const renderedRowsTop = await tableScroll.locator('[data-testid^="table-row-"]').count();
    expect(renderedRowsTop).toBeGreaterThan(0);
    expect(renderedRowsTop).toBeLessThan(80);

    // Scroll to row ~50,000 (50000 * 36px = 1,800,000px) and verify smooth virtualization
    await tableScroll.evaluate((el) => {
      el.scrollTop = 50_000 * 36;
    });
    await expect(tableScroll).toContainText(/Scale Row #500\d{2}/, { timeout: 5000 });
    const renderedRowsMid = await tableScroll.locator('[data-testid^="table-row-"]').count();
    expect(renderedRowsMid).toBeLessThan(80);

    // Scroll to the very bottom (row 100,000)
    await tableScroll.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(tableScroll).toContainText('Scale Row #100000', { timeout: 5000 });
  });
});
