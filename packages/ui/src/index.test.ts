import { describe, expect, it } from 'vitest';
import {
  clampPeekWidth,
  clampSidebarWidth,
  computeTruncatedBreadcrumbs,
  PEEK_WIDTH_DEFAULT,
  PEEK_WIDTH_MAX,
  PEEK_WIDTH_MIN,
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
});
