import { type RefObject, useEffect, useId, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
  '[contenteditable=""]',
].join(', ');

/**
 * Returns all visible, enabled, non-inert focusable elements inside `container` in DOM order.
 */
export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => {
    if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
      return false;
    }
    if (el.hasAttribute('inert') || el.closest('[inert], [hidden], [aria-hidden="true"]')) {
      return false;
    }
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return false;
      }
    }
    return true;
  });
}

export type RovingOrientation = 'vertical' | 'horizontal' | 'both';

/**
 * Computes the next roving-tabindex position for Arrow / Home / End keys with wrap-around.
 * Returns `null` when the key is not a roving navigation key or `count <= 0`.
 */
export function computeRovingIndex(
  currentIndex: number,
  count: number,
  key: string,
  orientation: RovingOrientation = 'vertical',
): number | null {
  if (count <= 0) return null;
  const safeCurrent = currentIndex >= 0 && currentIndex < count ? currentIndex : 0;

  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;

  const allowVertical = orientation === 'vertical' || orientation === 'both';
  const allowHorizontal = orientation === 'horizontal' || orientation === 'both';

  if ((allowVertical && key === 'ArrowDown') || (allowHorizontal && key === 'ArrowRight')) {
    return (safeCurrent + 1) % count;
  }
  if ((allowVertical && key === 'ArrowUp') || (allowHorizontal && key === 'ArrowLeft')) {
    return (safeCurrent - 1 + count) % count;
  }
  return null;
}

/* --------------------------------------------------------------------------
 * LIFO focus-trap stack so nested portals (Dialog -> Popover -> Select)
 * only trap Tab/Shift+Tab at the topmost active layer.
 * -------------------------------------------------------------------------- */

const focusTrapStack: string[] = [];

function pushFocusTrap(id: string): () => void {
  const idx = focusTrapStack.indexOf(id);
  if (idx !== -1) focusTrapStack.splice(idx, 1);
  focusTrapStack.push(id);
  return () => {
    const removeIdx = focusTrapStack.indexOf(id);
    if (removeIdx !== -1) focusTrapStack.splice(removeIdx, 1);
  };
}

function isTopmostFocusTrap(id: string): boolean {
  return focusTrapStack.length > 0 && focusTrapStack[focusTrapStack.length - 1] === id;
}

export interface UseFocusTrapOptions {
  active: boolean;
  containerRef: RefObject<HTMLElement | null>;
  /** Optional specific element to focus when opened. */
  initialFocusRef?: RefObject<HTMLElement | null> | undefined;
  /** Whether to trap Tab/Shift+Tab inside the container (default true). */
  trapTab?: boolean | undefined;
  /** Whether to move initial focus inside the container on open (default true). */
  autoFocus?: boolean | undefined;
  /** Whether to return focus to the previously focused element (or `returnFocusRef`) on close (default true). */
  returnFocus?: boolean | undefined;
  /** Preferred element to restore focus to on close (e.g. Popover anchor trigger). */
  returnFocusRef?: RefObject<HTMLElement | null> | undefined;
  /** When `ref.current === true`, skip returning focus on close (e.g. dismissed by clicking outside). */
  skipReturnFocusRef?: RefObject<boolean> | undefined;
}

/**
 * Enforces accessible focus containment (Tab / Shift+Tab wrap), initial focus placement,
 * and return-focus-on-close for dialogs, drawers, and interactive popovers.
 */
export function useFocusTrap({
  active,
  containerRef,
  initialFocusRef,
  trapTab = true,
  autoFocus = true,
  returnFocus = true,
  returnFocusRef,
  skipReturnFocusRef,
}: UseFocusTrapOptions): void {
  const trapId = useId();
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasActiveRef = useRef(false);
  const optsRef = useRef({ returnFocus, returnFocusRef, skipReturnFocusRef });
  optsRef.current = { returnFocus, returnFocusRef, skipReturnFocusRef };

  // Capture previously focused element synchronously before React commits any child `autoFocus`
  if (active && !wasActiveRef.current) {
    wasActiveRef.current = true;
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      previousFocusRef.current = document.activeElement;
    }
  } else if (!active && wasActiveRef.current) {
    wasActiveRef.current = false;
  }

  useEffect(() => {
    if (!active || typeof document === 'undefined') return;

    const unregisterTrap = trapTab ? pushFocusTrap(trapId) : undefined;

    let rafId: number | null = null;
    if (autoFocus) {
      const focusInitial = () => {
        const container = containerRef.current;
        if (!container) return;
        const explicit = initialFocusRef?.current;
        if (explicit && explicit.isConnected) {
          explicit.focus();
          return;
        }
        if (document.activeElement && container.contains(document.activeElement)) {
          return;
        }
        const autoEl = container.querySelector<HTMLElement>('[autofocus]');
        if (autoEl) {
          autoEl.focus();
          return;
        }
        const focusables = getFocusableElements(container);
        if (focusables.length > 0) {
          focusables[0]!.focus();
        } else {
          if (!container.hasAttribute('tabindex')) {
            container.setAttribute('tabindex', '-1');
          }
          container.focus();
        }
      };

      // Focus immediately when mounted; re-verify after paint in case portal children mounted lazily.
      focusInitial();
      rafId = window.requestAnimationFrame(focusInitial);
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (!trapTab || event.key !== 'Tab') return;
      if (!isTopmostFocusTrap(trapId)) return;
      const container = containerRef.current;
      if (!container) return;

      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        event.preventDefault();
        if (!container.hasAttribute('tabindex')) {
          container.setAttribute('tabindex', '-1');
        }
        container.focus();
        return;
      }

      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const activeEl = document.activeElement as HTMLElement | null;
      const inside = Boolean(activeEl && container.contains(activeEl));

      if (event.shiftKey) {
        if (!inside || activeEl === first || activeEl === container) {
          event.preventDefault();
          last.focus();
        }
      } else {
        if (!inside || activeEl === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    if (trapTab) {
      document.addEventListener('keydown', onKeyDown, true);
    }

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      unregisterTrap?.();
      if (trapTab) {
        document.removeEventListener('keydown', onKeyDown, true);
      }
      const {
        returnFocus: shouldReturn,
        returnFocusRef: preferredRef,
        skipReturnFocusRef: skipRef,
      } = optsRef.current;
      if (shouldReturn && !skipRef?.current) {
        const preferred = preferredRef?.current;
        const target = preferred && preferred.isConnected ? preferred : previousFocusRef.current;
        if (target && target.isConnected && typeof target.focus === 'function') {
          target.focus();
        }
      }
    };
  }, [active, trapId, containerRef, initialFocusRef, trapTab, autoFocus]);
}
