import { useEffect, useState } from 'react';

export const MOBILE_BREAKPOINT_PX = 768;
export const COMPACT_PHONE_BREAKPOINT_PX = 640;
const VIRTUAL_KEYBOARD_THRESHOLD_PX = 100;

export interface ResponsiveViewportState {
  /** True for phone and portrait-tablet viewports (`<= 768px`, e.g. `375px`–`768px`). */
  isMobile: boolean;
  /** True for narrow phone viewports (`<= 640px`). */
  isCompactPhone: boolean;
  /** Current layout viewport width in CSS pixels. */
  viewportWidth: number;
  /** Estimated bottom inset occupied by the on-screen virtual keyboard (`0` when closed). */
  keyboardInset: number;
  /** True when the on-screen virtual keyboard appears open (`keyboardInset > 100`). */
  isKeyboardOpen: boolean;
}

function readViewportState(): ResponsiveViewportState {
  if (typeof window === 'undefined') {
    return {
      isMobile: false,
      isCompactPhone: false,
      viewportWidth: 1280,
      keyboardInset: 0,
      isKeyboardOpen: false,
    };
  }
  const viewportWidth = window.innerWidth;
  const isMobile = viewportWidth <= MOBILE_BREAKPOINT_PX;
  const isCompactPhone = viewportWidth <= COMPACT_PHONE_BREAKPOINT_PX;

  let keyboardInset = 0;
  const vv = window.visualViewport;
  if (vv && isMobile) {
    const rawInset = Math.round(window.innerHeight - vv.height - vv.offsetTop);
    if (rawInset > VIRTUAL_KEYBOARD_THRESHOLD_PX) {
      keyboardInset = rawInset;
    }
  }
  return {
    isMobile,
    isCompactPhone,
    viewportWidth,
    keyboardInset,
    isKeyboardOpen: keyboardInset > VIRTUAL_KEYBOARD_THRESHOLD_PX,
  };
}

/**
 * Reactive viewport & virtual-keyboard hook for Yesson's responsive PWA/mobile shell.
 * Tracks `375px`–`768px` narrow-viewport stacking and `window.visualViewport` keyboard insets.
 */
export function useResponsiveViewport(): ResponsiveViewportState {
  const [state, setState] = useState<ResponsiveViewportState>(() => readViewportState());

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const update = () => {
      const next = readViewportState();
      setState((prev) =>
        prev.isMobile === next.isMobile &&
        prev.isCompactPhone === next.isCompactPhone &&
        prev.viewportWidth === next.viewportWidth &&
        prev.keyboardInset === next.keyboardInset &&
        prev.isKeyboardOpen === next.isKeyboardOpen
          ? prev
          : next,
      );
    };

    update();
    window.addEventListener('resize', update, { passive: true });
    window.addEventListener('orientationchange', update, { passive: true });
    const vv = window.visualViewport;
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);

    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
    };
  }, []);

  return state;
}
