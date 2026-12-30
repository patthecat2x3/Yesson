import { expect, test } from '@playwright/test';

test.describe('P-M20A-06 — Editor CRDT Sync, Page-Switch Virtualization & Client Memory Gates (PERF-002..004)', () => {
  test('PERF-002 & PERF-003: 3k-block warm switch (< 200 ms), 0 hidden virt placeholders, Side Peek (< 50 ms) & 5k CSV paste cap', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto('/');
    const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(pm).toBeVisible();

    // 1. Hydrate 3,000 synthetic blocks on page-1 and verify O(visible window) DOM (0 hidden placeholders)
    const loadInfo = await page.evaluate(() => {
      const bench = window.__YESSON_EDITOR_BENCH__;
      if (!bench) throw new Error('__YESSON_EDITOR_BENCH__ missing');
      const loaded = bench.loadSyntheticBlocks(3_000);
      const pmEl = document.querySelector<HTMLElement>(
        '[data-testid="yesson-editor"] .ProseMirror',
      );
      return {
        ...loaded,
        hiddenVirtCount: document.querySelectorAll('[data-yesson-virt="true"]').length,
        pmDirectChildren: pmEl?.children.length ?? 0,
      };
    });

    expect(loadInfo.blockCount).toBe(3_000);
    expect(loadInfo.hiddenVirtCount).toBe(0);
    expect(loadInfo.pmDirectChildren).toBeLessThanOrEqual(140);

    // 2. Switch page-1 -> page-2 -> page-1 and measure warm switch latency (< 200 ms budget)
    await page.getByTestId('tree-row-page-2').click();
    await expect(page.getByTestId('page-title-input')).toHaveValue('Second Page');
    await page.waitForTimeout(80);

    const switchBackMs = await page.evaluate(async () => {
      const row = document.querySelector<HTMLElement>('[data-testid="tree-row-page-1"]');
      if (!row) throw new Error('tree-row-page-1 missing');
      const t0 = performance.now();
      row.click();
      await new Promise<void>((resolve) => {
        const poll = () => {
          const bench = window.__YESSON_EDITOR_BENCH__;
          if (bench && bench.getBlockCount() === 3_000) {
            requestAnimationFrame(() => resolve());
            return;
          }
          requestAnimationFrame(poll);
        };
        requestAnimationFrame(poll);
      });
      return Number((performance.now() - t0).toFixed(2));
    });

    const afterSwitchDom = await page.evaluate(() => {
      const pmEl = document.querySelector<HTMLElement>(
        '[data-testid="yesson-editor"] .ProseMirror',
      );
      return {
        hiddenVirtCount: document.querySelectorAll('[data-yesson-virt="true"]').length,
        pmDirectChildren: pmEl?.children.length ?? 0,
      };
    });

    console.log(
      `[p-m20a-06-switch-3k] switchBackMs=${switchBackMs} pmDirectChildren=${afterSwitchDom.pmDirectChildren} hiddenVirt=${afterSwitchDom.hiddenVirtCount}`,
    );
    expect(switchBackMs).toBeLessThan(200);
    expect(afterSwitchDom.hiddenVirtCount).toBe(0);
    expect(afterSwitchDom.pmDirectChildren).toBeLessThanOrEqual(140);

    // 3. Measure typing 50 chars inside a nested bulletList item on the 3,000-block doc (< 16.7 ms P95)
    const nestedTyping = await page.evaluate(() => {
      const pmEl = document.querySelector<HTMLElement>(
        '[data-testid="yesson-editor"] .ProseMirror',
      );
      const firstLiPara = pmEl?.querySelector<HTMLElement>('ul li p');
      if (!firstLiPara) throw new Error('No nested bullet list item rendered in live window');
      firstLiPara.click();
      const sel = window.getSelection();
      if (sel && firstLiPara.firstChild) {
        const range = document.createRange();
        range.setStart(firstLiPara.firstChild, 0);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      const bench = window.__YESSON_EDITOR_BENCH__!;
      const samples: number[] = [];
      for (let i = 0; i < 50; i += 1) {
        const t0 = performance.now();
        bench.typeCharViaEditor('x');
        samples.push(performance.now() - t0);
      }
      const sorted = [...samples].sort((a, b) => a - b);
      const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
      return {
        p95: Number(p95.toFixed(2)),
        max: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
      };
    });
    console.log(`[p-m20a-06-nested-typing] p95=${nestedTyping.p95}ms max=${nestedTyping.max}ms`);
    expect(nestedTyping.p95).toBeLessThan(16.7);

    // 4. Open Side Peek on the 3k-block doc via Alt+Click on tree-row-page-2 and measure max rAF gap / Long Task
    // Wait past the 800ms post-typing link-index idle debounce so we measure Side Peek open cleanly
    await page.waitForTimeout(1000);
    const sidePeekMetrics = await page.evaluate(async () => {
      const row = document.querySelector<HTMLElement>('[data-testid="tree-row-page-2"]');
      if (!row) throw new Error('tree-row-page-2 missing');
      const longTasks: number[] = [];
      let observer: PerformanceObserver | null = null;
      if (typeof PerformanceObserver !== 'undefined') {
        try {
          observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              longTasks.push(entry.duration);
            }
          });
          observer.observe({ entryTypes: ['longtask'] });
        } catch {
          observer = null;
        }
      }
      let maxRafGap = 0;
      let prevTs = performance.now();
      const t0 = prevTs;
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
      await new Promise<void>((resolve) => {
        const poll = (now: number) => {
          const gap = now - prevTs;
          if (gap > maxRafGap) maxRafGap = gap;
          prevTs = now;
          if (document.querySelector('[data-testid="yesson-editor-peek"] .ProseMirror')) {
            resolve();
            return;
          }
          requestAnimationFrame(poll);
        };
        requestAnimationFrame(poll);
      });
      for (let i = 0; i < 2; i += 1) {
        const now = await new Promise<number>((r) => requestAnimationFrame(r));
        const gap = now - prevTs;
        if (gap > maxRafGap) maxRafGap = gap;
        prevTs = now;
      }
      observer?.disconnect();
      return {
        totalMs: Number((performance.now() - t0).toFixed(2)),
        maxRafGap: Number(maxRafGap.toFixed(2)),
        maxLongTask: Number((longTasks.length > 0 ? Math.max(...longTasks) : 0).toFixed(2)),
      };
    });
    console.log(
      `[p-m20a-06-side-peek] totalMs=${sidePeekMetrics.totalMs} maxRafGap=${sidePeekMetrics.maxRafGap}ms maxLongTask=${sidePeekMetrics.maxLongTask}ms`,
    );
    expect(sidePeekMetrics.maxRafGap).toBeLessThan(50);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="yesson-editor-peek"]')).toHaveCount(0);

    // 5. Navigate to page-2 and paste 5,000 CSV lines -> verify NO giant simpleTable is created and toast appears.
    await page.getByTestId('tree-row-page-2').click();
    await expect(page.getByTestId('page-title-input')).toHaveValue('Second Page');
    await pm.click();

    const csvPasteResult = await page.evaluate(() => {
      const pmEl = document.querySelector<HTMLElement>(
        '[data-testid="yesson-editor"] .ProseMirror',
      );
      if (!pmEl) throw new Error('ProseMirror missing');
      const lines = ['col1,col2,col3'];
      for (let i = 0; i < 5_000; i += 1) {
        lines.push(`a${i},b${i},c${i}`);
      }
      const dt = new DataTransfer();
      dt.setData('text/plain', lines.join('\n'));
      const ev = new ClipboardEvent('paste', {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      });
      pmEl.dispatchEvent(ev);
      return {
        simpleTableCount: pmEl.querySelectorAll('table[data-type="simple-table"]').length,
        totalDomNodes: document.querySelectorAll('*').length,
      };
    });

    expect(csvPasteResult.simpleTableCount).toBe(0);
    expect(csvPasteResult.totalDomNodes).toBeLessThan(5_000);
    await expect(page.getByText(/simple table limit/i)).toBeVisible();
  });

  test('PERF-004: navigating across 30 pages keeps CDP JS heap (< 80 MB) and JSEventListeners bounded (<= +15 over baseline)', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.goto('/');
    await expect(page.locator('[data-testid="yesson-editor"] .ProseMirror')).toBeVisible();

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    await cdp.send('HeapProfiler.enable');

    // 1. Seed 30 pages in the sidebar first so the fixed sidebar row count is part of baseline
    //    (we measure per-visited-page leaked listeners/Y.Docs/IDB handles, not rendered sidebar rows).
    const initialRowIds = new Set(
      await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tree-row-"]'))
          .map((el) => el.getAttribute('data-testid'))
          .filter((id): id is string => Boolean(id)),
      ),
    );
    for (let i = 0; i < 30; i += 1) {
      await page.getByTestId('sidebar-new-page-btn').click();
      await page.getByTestId('page-title-input').fill(`Nav Page ${i + 1}`);
    }
    const pageRowTestIds = await page.evaluate((existing) => {
      const existingSet = new Set(existing);
      return Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tree-row-"]'))
        .map((el) => el.getAttribute('data-testid'))
        .filter((id): id is string => Boolean(id) && !existingSet.has(id));
    }, Array.from(initialRowIds));
    expect(pageRowTestIds.length).toBe(30);

    // Return to page-1 and settle GC to capture steady-state baseline with LRU already populated
    await page.getByTestId('tree-row-page-1').click();
    await page.waitForTimeout(200);
    await cdp.send('HeapProfiler.collectGarbage');
    await page.waitForTimeout(100);

    const baselineMetrics = (await cdp.send('Performance.getMetrics')).metrics;
    const baselineListeners =
      baselineMetrics.find((m) => m.name === 'JSEventListeners')?.value ?? 0;

    // 2. Navigate across all 30 pages sequentially, editing each page to exercise Y.Doc + IDB + LRU eviction
    const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    for (let i = 0; i < pageRowTestIds.length; i += 1) {
      await page.getByTestId(pageRowTestIds[i]!).click();
      await pm.click();
      await page.keyboard.type(`Edit ${i + 1}`);
    }

    // 3. Return to page-1 and collect garbage
    await page.getByTestId('tree-row-page-1').click();
    await page.waitForTimeout(250);
    await cdp.send('HeapProfiler.collectGarbage');
    await page.waitForTimeout(150);

    const afterMetrics = (await cdp.send('Performance.getMetrics')).metrics;
    const afterListeners = afterMetrics.find((m) => m.name === 'JSEventListeners')?.value ?? 0;
    const afterHeapBytes = afterMetrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0;
    const afterHeapMB = Number((afterHeapBytes / (1024 * 1024)).toFixed(2));
    const listenerDelta = afterListeners - baselineListeners;

    console.log(
      `[p-m20a-06-30-pages] heapMB=${afterHeapMB} (< 80 MB) listeners=${afterListeners} baseline=${baselineListeners} delta=${listenerDelta} (<= +15)`,
    );

    await cdp.detach();

    expect(afterHeapMB).toBeLessThan(80);
    expect(listenerDelta).toBeLessThanOrEqual(15);
  });
});
