import { expect, test } from '@playwright/test';

test.describe('P-M02-03: Backlinks Bar, Live Rename Sync & WebGL Graph View', () => {
  test('renders Backlinks bar (Popover/Expanded/Off), live-updates titles on rename, and supports Side Peek', async ({
    page,
  }) => {
    await page.goto('/');
    await page.waitForSelector('[data-testid="yesson-editor"]');

    // Rename page-1 so its title is clear
    const titleInput = page.getByTestId('page-title-input');
    await titleInput.fill('Source Hub');

    // Type a [[wikilink]] to "Second Page" (page-2) inside Source Hub
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await editor.click();
    await page.keyboard.type('Linking to [[Second');
    await page.waitForSelector('[data-testid="mention-popover"]');
    await page.keyboard.press('Enter');

    // Navigate to Second Page (page-2) via sidebar
    await page.getByTestId('tree-row-page-2').click();
    await expect(page.getByTestId('page-title-input')).toHaveValue('Second Page');

    // Default Customize Page mode is Popover -> backlinks trigger shows "1 backlink"
    const backlinksBar = page.getByTestId('backlinks-bar');
    await expect(backlinksBar).toBeVisible();
    await expect(backlinksBar).toHaveAttribute('data-backlinks-mode', 'popover');
    await expect(page.getByTestId('backlinks-count')).toContainText('1 backlink');

    // Open popover and verify snippet & live source title
    await page.getByTestId('backlinks-popover-trigger').click();
    await expect(page.getByTestId('backlinks-popover-panel')).toBeVisible();
    await expect(page.getByTestId('backlink-title-page-1')).toHaveText('Source Hub');

    // Switch Customize Page -> Backlinks: Expanded inside PageMenu -> Appearance & layout >
    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-menu-appearance-trigger').hover();
    await page.getByTestId('page-backlinks-mode-expanded').click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(backlinksBar).toHaveAttribute('data-backlinks-mode', 'expanded');
    await expect(page.getByTestId('backlink-title-page-1')).toHaveText('Source Hub');

    // Click Side Peek button on the backlink -> opens Source Hub in Side Peek!
    await page.getByTestId('backlink-peek-page-1').click({ force: true });
    await expect(page.getByTestId('peek-container')).toBeVisible();

    // Rename Source Hub inside Side Peek -> Backlinks bar on Second Page updates automatically!
    const peekTitle = page.locator(
      '[data-testid="peek-container"] [data-testid="page-title-input"]',
    );
    await peekTitle.fill('Renamed Source Hub');
    await expect(page.getByTestId('backlink-title-page-1')).toHaveText('Renamed Source Hub');

    // Close Side Peek
    await page.getByTestId('peek-close-btn').click();

    // Switch Customize Page -> Backlinks: Off -> Backlinks bar hides cleanly
    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-menu-appearance-trigger').hover();
    await page.getByTestId('page-backlinks-mode-off').click();
    await expect(page.getByTestId('backlinks-bar')).toHaveCount(0);
  });

  test('renders Global Graph (/graph) and Local Graph drawer with filters, depth slider, and Ctrl+Click Side Peek', async ({
    page,
  }) => {
    await page.goto('/');
    await page.waitForSelector('[data-testid="yesson-editor"]');

    // Create a link from page-1 -> page-2
    const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await editor.click();
    await page.keyboard.type('Connected to [[Second');
    await page.waitForSelector('[data-testid="mention-popover"]');
    await page.keyboard.press('Enter');

    // Open Local Graph drawer from PageMenu -> More >
    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-menu-more-trigger').hover();
    await page.getByTestId('page-action-local-graph').click();
    await expect(page.getByTestId('local-graph-drawer')).toBeVisible();
    await expect(page.getByTestId('local-graph-stats')).toContainText('2 nodes · 1 edges');

    // Open Local Graph controls and adjust depth slider 1 -> 3
    await page.getByTestId('local-graph-toggle-controls').click();
    const depthSlider = page.getByTestId('local-graph-depth-slider');
    await depthSlider.fill('3');
    await expect(page.getByTestId('local-graph-depth-value')).toContainText('3 hops');

    // Expand to Global Graph (/graph)
    await page.getByTestId('local-graph-expand-global').click();
    await expect(page).toHaveURL(/\/graph/);
    await expect(page.getByTestId('view-graph')).toBeVisible();
    await expect(page.getByTestId('graph-controls-panel')).toBeVisible();

    // Filter by search & switch color group
    await page.getByTestId('graph-color-type').click();
    await page.getByTestId('graph-search-input').fill('Second');
    await expect(page.getByTestId('graph-node-list-item-page-2')).toBeVisible();

    // Hover node in list -> preview card appears
    await page.getByTestId('graph-node-list-item-page-2').hover();
    await expect(page.getByTestId('graph-hover-card')).toBeVisible();

    // Ctrl+Click opens page-2 in Side Peek
    await page.getByTestId('graph-node-list-item-page-2').click({ modifiers: ['Control'] });
    await expect(page.getByTestId('peek-container')).toBeVisible();
  });

  test.describe('10k WebGL benchmarks (serialized)', () => {
    test.describe.configure({ mode: 'serial' });

    test('software-WebGL fallback renders 10,000 nodes / 50,000 edges (non-conforming for 30 FPS budget)', async ({
      page,
    }) => {
      test.setTimeout(60_000);
      await page.goto('/graph?bench=10k');
      await expect(page.getByTestId('view-graph')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('graph-stats')).toContainText('10,000 nodes · 50,000 edges', {
        timeout: 15_000,
      });

      const benchResult = await page.evaluate(async () => {
        const bench = window.__YESSON_GRAPH_BENCH__;
        if (!bench) throw new Error('__YESSON_GRAPH_BENCH__ not initialized');
        const perf = await bench.measurePanZoomFps(30);
        return {
          nodeCount: bench.nodeCount,
          edgeCount: bench.edgeCount,
          webglActive: bench.webglActive,
          isSoftwareWebGL: bench.isSoftwareWebGL,
          ...perf,
        };
      });

      test.skip(
        !benchResult.isSoftwareWebGL,
        'Hardware WebGL is active; software-WebGL fallback test is not applicable.',
      );

      expect(benchResult.nodeCount).toBe(10_000);
      expect(benchResult.edgeCount).toBe(50_000);
      expect(benchResult.webglActive).toBe(true);
      expect(benchResult.frames).toBe(30);
      expect(benchResult.fps).toBeGreaterThan(0);

      const status =
        benchResult.fps >= 30
          ? `CONFORMING (${benchResult.fps} FPS >= 30 FPS on software WebGL)`
          : `NON-CONFORMING (software-WebGL fallback measured ${benchResult.fps} FPS < 30 FPS budget)`;
      test.info().annotations.push({ type: 'graph-perf-status', description: status });
    });

    test('conformance: 10,000-node / 50,000-edge WebGL graph pan/zoom meets >= 30 FPS budget', async ({
      page,
    }) => {
      test.setTimeout(60_000);
      await page.goto('/graph?bench=10k');
      await expect(page.getByTestId('view-graph')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('graph-stats')).toContainText('10,000 nodes · 50,000 edges', {
        timeout: 15_000,
      });

      const benchResult = await page.evaluate(async () => {
        const bench = window.__YESSON_GRAPH_BENCH__;
        if (!bench) throw new Error('__YESSON_GRAPH_BENCH__ not initialized');
        const perf = await bench.measurePanZoomFps(30);
        return {
          nodeCount: bench.nodeCount,
          edgeCount: bench.edgeCount,
          webglActive: bench.webglActive,
          isSoftwareWebGL: bench.isSoftwareWebGL,
          ...perf,
        };
      });

      expect(benchResult.nodeCount).toBe(10_000);
      expect(benchResult.edgeCount).toBe(50_000);
      expect(benchResult.webglActive).toBe(true);
      expect(benchResult.frames).toBe(30);

      const strictConformance = process.env['YESSON_STRICT_PERF'] === '1';
      if (benchResult.isSoftwareWebGL && !strictConformance) {
        test.info().annotations.push({
          type: 'graph-perf-status',
          description: `NON-CONFORMING: software WebGL measured ${benchResult.fps} FPS; hardware WebGL required to satisfy >= 30 FPS conformance gate.`,
        });
        test.skip(
          true,
          `Software WebGL detected (${benchResult.fps} FPS); hardware WebGL required for >= 30 FPS conformance.`,
        );
      }

      expect(benchResult.fps).toBeGreaterThanOrEqual(30);
    });
  });
});
