import { useEffect, useState } from 'react';

export const MOBILE_BREAKPOINT_PX = 768;
export const COMPACT_PHONE_BREAKPOINT_PX = 640;
export const COMPACT_DESKTOP_BREAKPOINT_PX = 1120;
export const MUTUAL_EXCLUSION_BREAKPOINT_PX = 960;
export const MIN_EDITOR_CANVAS_PX = 520;
const VIRTUAL_KEYBOARD_THRESHOLD_PX = 100;

/**
 * 3-tier CSS-pixel responsive viewport classification:
 * - `mobile`: `<= 768px` (phones, portrait tablets, 50% snap on 1366×768 [683px] & 1920×1080@125% [768px])
 * - `compactDesktop`: `769px–1120px` (half-screen 1920×1080 [960px], 150%–200% zoom, small laptops)
 * - `wideDesktop`: `> 1120px` (standard & ultrawide desktop displays)
 */
export type ViewportTier = 'mobile' | 'compactDesktop' | 'wideDesktop';

export function resolveViewportTier(viewportWidth: number): ViewportTier {
  if (viewportWidth <= MOBILE_BREAKPOINT_PX) return 'mobile';
  if (viewportWidth <= COMPACT_DESKTOP_BREAKPOINT_PX) return 'compactDesktop';
  return 'wideDesktop';
}

export interface AutoOverlayPanelOptions {
  viewportWidth: number;
  sidebarWidth: number;
  sidebarVisible: boolean;
  panelWidth: number;
  minCanvasWidth?: number;
}

/**
 * Returns `true` when docking a right-side panel (`CommentsPanel`, `UpdatesDrawer`,
 * `PageHistoryDrawer`, `LocalGraph`, or `PeekOverlay`) would squeeze the remaining
 * editor canvas below `minCanvasWidth` (`520px`), or whenever in `mobile` tier (`<= 768px`).
 */
export function shouldAutoOverlayRightPanel({
  viewportWidth,
  sidebarWidth,
  sidebarVisible,
  panelWidth,
  minCanvasWidth = MIN_EDITOR_CANVAS_PX,
}: AutoOverlayPanelOptions): boolean {
  if (viewportWidth <= MOBILE_BREAKPOINT_PX) return true;
  const effectiveSidebar = sidebarVisible ? sidebarWidth : 0;
  const remainingCanvas = viewportWidth - effectiveSidebar - panelWidth;
  return remainingCanvas < minCanvasWidth;
}

export interface ResponsiveViewportState {
  /** Explicit 3-tier CSS-px classification (`mobile` | `compactDesktop` | `wideDesktop`). */
  tier: ViewportTier;
  /** True for phone, portrait-tablet, and narrow half-screen viewports (`<= 768px`). */
  isMobile: boolean;
  /** True for compact desktop / half-screen / high-DPI viewports (`769px–1120px`). */
  isCompactDesktop: boolean;
  /** True for wide desktop viewports (`> 1120px`). */
  isWideDesktop: boolean;
  /** True for narrow phone viewports (`<= 640px`). */
  isCompactPhone: boolean;
  /** True when `PageTreeSidebar` and right panels/peek must be mutually exclusive (`<= 960px`). */
  enforcePanelMutualExclusion: boolean;
  /** Current layout viewport width in CSS pixels. */
  viewportWidth: number;
  /** Current layout viewport height in CSS pixels. */
  viewportHeight: number;
  /** Current device pixel ratio (changes on OS DPI scaling & browser zoom). */
  devicePixelRatio: number;
  /** Estimated bottom inset occupied by the on-screen virtual keyboard (`0` when closed). */
  keyboardInset: number;
  /** True when the on-screen virtual keyboard appears open (`keyboardInset > 100`). */
  isKeyboardOpen: boolean;
}

function readViewportState(): ResponsiveViewportState {
  if (typeof window === 'undefined') {
    return {
      tier: 'wideDesktop',
      isMobile: false,
      isCompactDesktop: false,
      isWideDesktop: true,
      isCompactPhone: false,
      enforcePanelMutualExclusion: false,
      viewportWidth: 1280,
      viewportHeight: 800,
      devicePixelRatio: 1,
      keyboardInset: 0,
      isKeyboardOpen: false,
    };
  }
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const devicePixelRatio = window.devicePixelRatio || 1;
  const tier = resolveViewportTier(viewportWidth);
  const isMobile = tier === 'mobile';
  const isCompactDesktop = tier === 'compactDesktop';
  const isWideDesktop = tier === 'wideDesktop';
  const isCompactPhone = viewportWidth <= COMPACT_PHONE_BREAKPOINT_PX;
  const enforcePanelMutualExclusion = viewportWidth <= MUTUAL_EXCLUSION_BREAKPOINT_PX;

  let keyboardInset = 0;
  const vv = window.visualViewport;
  if (vv && isMobile) {
    const rawInset = Math.round(window.innerHeight - vv.height - vv.offsetTop);
    if (rawInset > VIRTUAL_KEYBOARD_THRESHOLD_PX) {
      keyboardInset = rawInset;
    }
  }
  return {
    tier,
    isMobile,
    isCompactDesktop,
    isWideDesktop,
    isCompactPhone,
    enforcePanelMutualExclusion,
    viewportWidth,
    viewportHeight,
    devicePixelRatio,
    keyboardInset,
    isKeyboardOpen: keyboardInset > VIRTUAL_KEYBOARD_THRESHOLD_PX,
  };
}

/**
 * Reactive 3-tier viewport, DPR/zoom & virtual-keyboard hook for Yesson's responsive Web/Desktop/PWA shell.
 * Tracks `mobile` (`<= 768px`), `compactDesktop` (`769px–1120px`), `wideDesktop` (`> 1120px`),
 * `<= 960px` sidebar/panel mutual exclusion, and `window.visualViewport` keyboard/zoom updates.
 */
export function useResponsiveViewport(): ResponsiveViewportState {
  const [state, setState] = useState<ResponsiveViewportState>(() => readViewportState());

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const update = () => {
      const next = readViewportState();
      setState((prev) =>
        prev.tier === next.tier &&
        prev.isMobile === next.isMobile &&
        prev.isCompactDesktop === next.isCompactDesktop &&
        prev.isWideDesktop === next.isWideDesktop &&
        prev.isCompactPhone === next.isCompactPhone &&
        prev.enforcePanelMutualExclusion === next.enforcePanelMutualExclusion &&
        prev.viewportWidth === next.viewportWidth &&
        prev.viewportHeight === next.viewportHeight &&
        prev.devicePixelRatio === next.devicePixelRatio &&
        prev.keyboardInset === next.keyboardInset &&
        prev.isKeyboardOpen === next.isKeyboardOpen
          ? prev
          : next,
      );
    };

    let rafId: number | null = null;
    const scheduleUpdate = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        update();
      });
    };

    update();
    window.addEventListener('resize', scheduleUpdate, { passive: true });
    window.addEventListener('orientationchange', scheduleUpdate, { passive: true });
    const vv = window.visualViewport;
    vv?.addEventListener('resize', scheduleUpdate);
    vv?.addEventListener('scroll', scheduleUpdate);

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener('resize', scheduleUpdate);
      window.removeEventListener('orientationchange', scheduleUpdate);
      vv?.removeEventListener('resize', scheduleUpdate);
      vv?.removeEventListener('scroll', scheduleUpdate);
    };
  }, []);

  return state;
}
