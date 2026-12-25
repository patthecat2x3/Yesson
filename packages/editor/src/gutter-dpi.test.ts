import { describe, expect, it } from 'vitest';
import { computeGutterPosition, snapToDevicePixel } from './index.js';

describe('P-M11-01: High-DPI (+ ⋮⋮) Block Gutter Alignment', () => {
  it('snaps coordinates cleanly to physical device pixels at 100%, 125%, 150%, and 200% zoom', () => {
    expect(snapToDevicePixel(12.3, 1)).toBe(12);
    expect(snapToDevicePixel(12.3, 1.25)).toBe(12); // 15.375 -> 15 / 1.25 = 12
    expect(snapToDevicePixel(12.7, 1.25)).toBe(12.8); // 15.875 -> 16 / 1.25 = 12.8
    expect(snapToDevicePixel(10.67, 1.5)).toBeCloseTo(10.6667, 3); // 16 / 1.5
    expect(snapToDevicePixel(10.26, 2)).toBe(10.5); // 20.52 -> 21 / 2 = 10.5
  });

  it('vertically centers gutter on heading and callout first lines without overlapping block left edge', () => {
    // Standard paragraph (lineHeight 24px, gutterHeight 24px, block left offset 52px)
    const para = computeGutterPosition({
      blockRect: { top: 200, left: 152, height: 24 },
      containerRect: { top: 100, left: 100, width: 812 },
      firstLineHeight: 24,
      paddingTop: 0,
      devicePixelRatio: 1,
    });
    expect(para.top).toBe(100);
    expect(para.left).toBe(6); // 52 - (42 + 4) = 6, completely to the left of block edge 52

    // H1 heading (lineHeight 39px -> vertical offset (39 - 24)/2 = 7.5px) at 125% DPI
    const h1 = computeGutterPosition({
      blockRect: { top: 240.4, left: 152.4, height: 39 },
      containerRect: { top: 100, left: 100, width: 812 },
      firstLineHeight: 39,
      paddingTop: 0,
      devicePixelRatio: 1.25,
    });
    expect(h1.top).toBeCloseTo(148, 2); // 140.4 + 7.5 = 147.9 -> snaps to 185/1.25 = 148
    expect(h1.left).toBeCloseTo(6.4, 2); // 52.4 - 46 = 6.4 -> snaps cleanly to 8/1.25 = 6.4

    // Callout with 13.6px paddingTop at 150% DPI
    const callout = computeGutterPosition({
      blockRect: { top: 300, left: 152, height: 52 },
      containerRect: { top: 100, left: 100, width: 812 },
      firstLineHeight: 24,
      paddingTop: 13.6,
      devicePixelRatio: 1.5,
    });
    expect(callout.top).toBeCloseTo(213.3333, 3); // 200 + 13.6 = 213.6 -> 320/1.5 = 213.3333
    expect(callout.left).toBe(6);
  });

  it('clamps left cleanly inside narrow containers without producing negative coordinates', () => {
    const narrow = computeGutterPosition({
      blockRect: { top: 120, left: 116, height: 24 },
      containerRect: { top: 100, left: 100, width: 375 },
      firstLineHeight: 24,
      devicePixelRatio: 2,
    });
    expect(narrow.left).toBe(2);
    expect(narrow.top).toBe(20);
  });
});
