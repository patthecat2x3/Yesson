import { describe, expect, it } from 'vitest';
import {
  clampPeekWidth,
  clampSidebarWidth,
  computeAnchoredPosition,
  computeRovingIndex,
  computeTruncatedBreadcrumbs,
  hasActiveOverlay,
  PEEK_WIDTH_DEFAULT,
  PEEK_WIDTH_MAX,
  PEEK_WIDTH_MIN,
  pushEscapeHandler,
  resolveTheme,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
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
