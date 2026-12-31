import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import {
  Button,
  clampDialogSize,
  clampPeekWidth,
  clampSidebarWidth,
  computeAnchoredPosition,
  computeResizedDialogSize,
  computeRovingIndex,
  computeTruncatedBreadcrumbs,
  DIALOG_VIEWPORT_PADDING,
  hasActiveOverlay,
  PEEK_WIDTH_DEFAULT,
  PEEK_WIDTH_MAX,
  PEEK_WIDTH_MIN,
  pushEscapeHandler,
  readStoredDialogSize,
  resolveDialogResizeBounds,
  resolveTheme,
  Select,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  Tooltip,
  writeStoredDialogSize,
} from './index.js';

describe('@yesson/ui shell helpers', () => {
  it('resolves light, dark, and system theme preferences', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('clamps sidebar and peek widths within Notion-calm bounds', () => {
    expect(clampSidebarWidth(100)).toBe(SIDEBAR_WIDTH_MIN);
    expect(clampSidebarWidth(999)).toBe(SIDEBAR_WIDTH_MAX);
    expect(clampSidebarWidth(275.4)).toBe(275);
    expect(clampSidebarWidth(Number.NaN)).toBe(SIDEBAR_WIDTH_DEFAULT);

    expect(clampPeekWidth(120)).toBe(PEEK_WIDTH_MIN);
    expect(clampPeekWidth(1500)).toBe(PEEK_WIDTH_MAX);
    expect(clampPeekWidth(540.6)).toBe(541);
    expect(clampPeekWidth(Number.POSITIVE_INFINITY)).toBe(PEEK_WIDTH_DEFAULT);
  });

  it('truncates long breadcrumb chains into head, middle overflow, and tail', () => {
    const shortChain = [
      { id: '1', title: 'Root' },
      { id: '2', title: 'Child' },
      { id: '3', title: 'Leaf' },
    ];
    expect(computeTruncatedBreadcrumbs(shortChain, 3)).toEqual({
      head: shortChain,
      overflow: [],
      tail: [],
    });

    const deepChain = [
      { id: '1', title: 'Root' },
      { id: '2', title: 'Level 1' },
      { id: '3', title: 'Level 2' },
      { id: '4', title: 'Level 3' },
      { id: '5', title: 'Current' },
    ];
    expect(computeTruncatedBreadcrumbs(deepChain, 3)).toEqual({
      head: [{ id: '1', title: 'Root' }],
      overflow: [
        { id: '2', title: 'Level 1' },
        { id: '3', title: 'Level 2' },
      ],
      tail: [
        { id: '4', title: 'Level 3' },
        { id: '5', title: 'Current' },
      ],
    });
  });

  it('flips anchored popovers on viewport collision and clamps inside bounds', () => {
    const flippedUp = computeAnchoredPosition({
      anchor: { top: 680, bottom: 710, left: 20, right: 120, width: 100, height: 30 },
      floating: { width: 220, height: 240 },
      viewport: { width: 1280, height: 740 },
      side: 'bottom',
      align: 'start',
      sideOffset: 6,
    });
    expect(flippedUp.actualSide).toBe('top');
    expect(flippedUp.top).toBe(680 - 240 - 6);
    expect(flippedUp.left).toBe(20);

    const flippedLeft = computeAnchoredPosition({
      anchor: { top: 100, bottom: 130, left: 1120, right: 1250, width: 130, height: 30 },
      floating: { width: 240, height: 180 },
      viewport: { width: 1280, height: 740 },
      side: 'right',
      align: 'start',
      sideOffset: 6,
    });
    expect(flippedLeft.actualSide).toBe('left');
    expect(flippedLeft.left).toBe(1120 - 240 - 6);
  });

  it('tracks LIFO escape handlers cleanly', () => {
    const calls: string[] = [];
    expect(hasActiveOverlay()).toBe(false);
    const popA = pushEscapeHandler('a', () => calls.push('a'));
    const popB = pushEscapeHandler('b', () => calls.push('b'));
    expect(hasActiveOverlay()).toBe(true);
    popB();
    expect(hasActiveOverlay()).toBe(true);
    popA();
    expect(hasActiveOverlay()).toBe(false);
  });

  it('computes roving tabindex wrap-around for vertical, horizontal, and Home/End navigation', () => {
    expect(computeRovingIndex(0, 4, 'ArrowDown', 'vertical')).toBe(1);
    expect(computeRovingIndex(3, 4, 'ArrowDown', 'vertical')).toBe(0);
    expect(computeRovingIndex(0, 4, 'ArrowUp', 'vertical')).toBe(3);
    expect(computeRovingIndex(1, 4, 'Home', 'vertical')).toBe(0);
    expect(computeRovingIndex(1, 4, 'End', 'vertical')).toBe(3);
    expect(computeRovingIndex(0, 4, 'ArrowRight', 'vertical')).toBeNull();

    expect(computeRovingIndex(0, 3, 'ArrowRight', 'horizontal')).toBe(1);
    expect(computeRovingIndex(0, 3, 'ArrowLeft', 'horizontal')).toBe(2);
    expect(computeRovingIndex(0, 3, 'ArrowDown', 'horizontal')).toBeNull();

    expect(computeRovingIndex(0, 0, 'ArrowDown', 'vertical')).toBeNull();
  });
});

describe('@yesson/ui P-M21-01 primitives & resizable Dialog', () => {
  afterEach(() => {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.clear();
    }
  });

  it('renders Button with whitespace-nowrap and shrink-0 so labels never wrap or clip', () => {
    const html = renderToStaticMarkup(
      createElement(Button, { variant: 'secondary', size: 'sm' }, 'Export workspace'),
    );
    expect(html).toContain('whitespace-nowrap');
    expect(html).toContain('shrink-0');
    expect(html).toContain('Export workspace');
  });

  it('renders Select trigger and Tooltip asChild cleanly without extra wrapper elements', () => {
    const selectHtml = renderToStaticMarkup(
      createElement(Select, {
        value: 'a',
        onValueChange: () => {},
        options: [{ value: 'a', label: 'Option A' }],
      }),
    );
    expect(selectHtml).toContain('Option A');

    const tooltipHtml = renderToStaticMarkup(
      createElement(Tooltip, {
        content: 'Helpful hint',
        asChild: true,
        children: createElement('button', { type: 'button', 'data-testid': 'tt-btn' }, 'Hover me'),
      }),
    );
    expect(tooltipHtml).toContain('data-testid="tt-btn"');
    expect(tooltipHtml).not.toContain('inline-flex');
  });

  it('resolves, clamps, resizes, and persists Dialog dimensions safely', () => {
    const bounds = resolveDialogResizeBounds({
      minWidth: 680,
      minHeight: 480,
      viewportWidth: 1440,
      viewportHeight: 900,
    });
    expect(bounds.minWidth).toBe(680);
    expect(bounds.minHeight).toBe(480);
    expect(bounds.maxWidth).toBe(1440 - DIALOG_VIEWPORT_PADDING);
    expect(bounds.maxHeight).toBe(900 - DIALOG_VIEWPORT_PADDING);

    expect(clampDialogSize({ width: 200, height: 100 }, bounds)).toEqual({
      width: 680,
      height: 480,
    });
    expect(clampDialogSize({ width: 5000, height: 5000 }, bounds)).toEqual({
      width: bounds.maxWidth,
      height: bounds.maxHeight,
    });

    expect(
      computeResizedDialogSize({
        startSize: { width: 900, height: 600 },
        direction: 'se',
        deltaX: 50,
        deltaY: 40,
        bounds,
      }),
    ).toEqual({ width: 1000, height: 680 });

    expect(
      computeResizedDialogSize({
        startSize: { width: 900, height: 600 },
        direction: 'nw',
        deltaX: -40,
        deltaY: -25,
        bounds,
      }),
    ).toEqual({ width: 980, height: 650 });

    // SSR/Node without window.localStorage safely returns null and no-ops writes
    writeStoredDialogSize('yesson:test-dialog-size', { width: 960, height: 640 });
    const stored = readStoredDialogSize('yesson:test-dialog-size', bounds);
    if (typeof window !== 'undefined' && window.localStorage) {
      expect(stored).toEqual({ width: 960, height: 640 });
    } else {
      expect(stored).toBeNull();
    }
  });
});
