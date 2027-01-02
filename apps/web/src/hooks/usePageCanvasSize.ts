import { type RefObject, useLayoutEffect, useState } from 'react';

/**
 * How much room a page has beside its text. Measured on the page itself, because the sidebar, a
 * docked panel, split view or side peek can leave little room in a wide window.
 * - `phone`: no margin beside the text
 * - `narrow`: room for small badges
 * - `medium`: also room for the table of contents rail
 * - `wide`: also room for comment cards
 */
export type PageCanvasSize = 'phone' | 'narrow' | 'medium' | 'wide';

export function resolvePageCanvasSize(width: number): PageCanvasSize {
  if (width < 640) return 'phone';
  if (width < 860) return 'narrow';
  if (width < 1000) return 'medium';
  return 'wide';
}

export function usePageCanvasSize(ref: RefObject<HTMLElement | null>): PageCanvasSize {
  const [size, setSize] = useState<PageCanvasSize>('narrow');

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setSize(resolvePageCanvasSize(el.clientWidth));
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setSize(resolvePageCanvasSize(el.clientWidth)));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);

  return size;
}
