import { expect, test } from '@playwright/test';

test.describe('BUG-004 — 5,000-Block Real Browser Typing Frame Rate Gate', () => {
  test('types on a rendered 5,000-block page and reports browser rAF frame metrics (>= 60 FPS / 0 dropped frames)', async ({
    page,
  }) => {
    await page.goto('/');
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(editor).toBeVisible();

    const setup = await page.evaluate(() => {
      const bench = window.__YESSON_EDITOR_BENCH__;
      if (!bench) throw new Error('__YESSON_EDITOR_BENCH__ not initialized');
      const loaded = bench.loadSyntheticBlocks(5_000);
      const target = bench.focusMiddleBlock();
      return { ...loaded, target };
    });

    expect(setup.blockCount).toBe(5_000);

    // Sample real Chromium requestAnimationFrame intervals while inserting 20 characters
    // (1 per animation frame so every keystroke exercises full layout + paint + React sync).
    const metrics = await page.evaluate(async () => {
      const bench = window.__YESSON_EDITOR_BENCH__!;
      // Warmup 5 frames + 1 warmup keystroke after 5k render settles so JIT & initial layout don't pollute frame 0
      for (let w = 0; w < 5; w += 1) {
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      }
      bench.typeCharViaEditor(' ');
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));

      const samples = '0123456789abcdefghij';
      const frameIntervals: number[] = [];
      const dispatchTimes: number[] = [];
      let prevTs = await new Promise<number>((resolve) =>
        window.requestAnimationFrame((ts) => resolve(ts)),
      );

      for (let i = 0; i < samples.length; i += 1) {
        const ch = samples[i]!;
        const tDispatch0 = performance.now();
        bench.typeCharViaEditor(ch);
        dispatchTimes.push(performance.now() - tDispatch0);
        const now = await new Promise<number>((resolve) =>
          window.requestAnimationFrame((ts) => resolve(ts)),
        );
        frameIntervals.push(now - prevTs);
        prevTs = now;
      }

      const sorted = [...frameIntervals].sort((a, b) => a - b);
      const avg =
        frameIntervals.reduce((acc, v) => acc + v, 0) / Math.max(1, frameIntervals.length);
      const avgDispatch =
        dispatchTimes.reduce((acc, v) => acc + v, 0) / Math.max(1, dispatchTimes.length);
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? avg;
      const maxFrameMs = sorted[sorted.length - 1] ?? avg;
      // At 60 Hz VSync, nominal frame spacing is 16.67 ms (16.6–16.7 ms rounded).
      // Any frame > 20 ms indicates a dropped/janked typing frame.
      const droppedFramesBudget = frameIntervals.filter((dt) => dt > 20.0).length;

      return {
        fps: Number((1000 / Math.max(0.1, avg)).toFixed(1)),
        avgFrameMs: Number(avg.toFixed(2)),
        avgDispatchMs: Number(avgDispatch.toFixed(2)),
        p95FrameMs: Number(p95.toFixed(2)),
        maxFrameMs: Number(maxFrameMs.toFixed(2)),
        droppedFramesBudget,
        frames: frameIntervals.length,
        middleText: bench.getTextAtMiddle(),
      };
    });

    expect(metrics.frames).toBe(20);
    expect(metrics.middleText).toContain('0123456789abcdefghij');

    const perfSummary = `hydrateMs=${setup.hydrateMs} fps=${metrics.fps} avg=${metrics.avgFrameMs}ms dispatch=${metrics.avgDispatchMs}ms p95=${metrics.p95FrameMs}ms max=${metrics.maxFrameMs}ms dropped=${metrics.droppedFramesBudget}`;
    console.log(`[editor-5k-perf] ${perfSummary}`);
    test.info().annotations.push({
      type: 'editor-5k-browser-perf',
      description: perfSummary,
    });

    // Enforce the documented 60 FPS / 0 dropped typing frame budget against real browser rAF.
    expect(metrics.fps).toBeGreaterThanOrEqual(58);
    expect(metrics.droppedFramesBudget).toBe(0);

    // Also verify active-block exclusion keeps caret position intact when typing into a
    // brand-new empty block created inside a 5,000-block virtualized page.
    await page.keyboard.press('Enter');
    await page.keyboard.type('/db');
    await expect(page.getByTestId('slash-menu-popover')).toBeVisible();
  });
});
