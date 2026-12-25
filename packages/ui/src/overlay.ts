import { createContext } from 'react';

export type OverlaySide = 'bottom' | 'top' | 'left' | 'right';
export type OverlayAlign = 'start' | 'center' | 'end';

export interface RectLike {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface SizeLike {
  width: number;
  height: number;
}

export interface AnchoredPositionResult {
  top: number;
  left: number;
  actualSide: OverlaySide;
  maxHeight: number;
}

/**
 * Computes fixed viewport coordinates for an anchored overlay with automatic
 * collision flipping (top<->bottom, left<->right) and viewport clamping.
 */
export function computeAnchoredPosition(input: {
  anchor: RectLike;
  floating: SizeLike;
  viewport: SizeLike;
  side?: OverlaySide | undefined;
  align?: OverlayAlign | undefined;
  sideOffset?: number | undefined;
  alignOffset?: number | undefined;
  padding?: number | undefined;
}): AnchoredPositionResult {
  const side = input.side ?? 'bottom';
  const align = input.align ?? 'start';
  const sideOffset = input.sideOffset ?? 6;
  const alignOffset = input.alignOffset ?? 0;
  const pad = input.padding ?? 8;

  const { anchor, floating, viewport } = input;
  let actualSide: OverlaySide = side;

  if (side === 'bottom') {
    const spaceBelow = viewport.height - anchor.bottom - pad - sideOffset;
    const spaceAbove = anchor.top - pad - sideOffset;
    if (floating.height > spaceBelow && spaceAbove > spaceBelow) {
      actualSide = 'top';
    }
  } else if (side === 'top') {
    const spaceAbove = anchor.top - pad - sideOffset;
    const spaceBelow = viewport.height - anchor.bottom - pad - sideOffset;
    if (floating.height > spaceAbove && spaceBelow > spaceAbove) {
      actualSide = 'bottom';
    }
  } else if (side === 'right') {
    const spaceRight = viewport.width - anchor.right - pad - sideOffset;
    const spaceLeft = anchor.left - pad - sideOffset;
    if (floating.width > spaceRight && spaceLeft > spaceRight) {
      actualSide = 'left';
    }
  } else if (side === 'left') {
    const spaceLeft = anchor.left - pad - sideOffset;
    const spaceRight = viewport.width - anchor.right - pad - sideOffset;
    if (floating.width > spaceLeft && spaceRight > spaceLeft) {
      actualSide = 'right';
    }
  }

  let top = 0;
  let left = 0;

  if (actualSide === 'bottom' || actualSide === 'top') {
    top =
      actualSide === 'bottom'
        ? anchor.bottom + sideOffset
        : anchor.top - floating.height - sideOffset;

    if (align === 'start') {
      left = anchor.left + alignOffset;
    } else if (align === 'center') {
      left = anchor.left + anchor.width / 2 - floating.width / 2 + alignOffset;
    } else {
      left = anchor.right - floating.width + alignOffset;
    }
  } else {
    left =
      actualSide === 'right'
        ? anchor.right + sideOffset
        : anchor.left - floating.width - sideOffset;

    if (align === 'start') {
      top = anchor.top + alignOffset;
    } else if (align === 'center') {
      top = anchor.top + anchor.height / 2 - floating.height / 2 + alignOffset;
    } else {
      top = anchor.bottom - floating.height + alignOffset;
    }
  }

  const maxLeft = Math.max(pad, viewport.width - floating.width - pad);
  const maxTop = Math.max(pad, viewport.height - floating.height - pad);
  left = Math.min(maxLeft, Math.max(pad, Math.round(left)));
  top = Math.min(maxTop, Math.max(pad, Math.round(top)));

  const maxHeight = Math.max(120, Math.round(viewport.height - pad * 2));

  return { top, left, actualSide, maxHeight };
}

/* --------------------------------------------------------------------------
 * Global LIFO Escape stack so Escape always dismisses ONLY the topmost
 * portal Popover / DropdownMenu / Select / Dialog.
 * -------------------------------------------------------------------------- */

interface EscapeEntry {
  id: string;
  onEscape: () => void;
  modal: boolean;
}

const escapeStack: EscapeEntry[] = [];
let globalKeyListenerAttached = false;

function handleGlobalKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  const top = escapeStack[escapeStack.length - 1];
  if (!top) return;
  event.preventDefault();
  event.stopPropagation();
  top.onEscape();
}

function ensureGlobalKeyListener() {
  if (globalKeyListenerAttached || typeof window === 'undefined') return;
  window.addEventListener('keydown', handleGlobalKeyDown, true);
  globalKeyListenerAttached = true;
}

export function pushEscapeHandler(
  id: string,
  onEscape: () => void,
  options?: { modal?: boolean },
): () => void {
  ensureGlobalKeyListener();
  const idx = escapeStack.findIndex((entry) => entry.id === id);
  if (idx !== -1) escapeStack.splice(idx, 1);
  escapeStack.push({ id, onEscape, modal: options?.modal ?? true });

  return () => {
    const removeIdx = escapeStack.findIndex((entry) => entry.id === id);
    if (removeIdx !== -1) escapeStack.splice(removeIdx, 1);
  };
}

export function hasActiveOverlay(): boolean {
  return escapeStack.some((entry) => entry.modal);
}

/* --------------------------------------------------------------------------
 * Portal lineage tracking so clicking inside a nested portal (e.g. a Select
 * or flyout opened inside a Popover) does NOT dismiss the parent Popover.
 * -------------------------------------------------------------------------- */

export const PortalParentContext = createContext<string | null>(null);

const portalParentMap = new Map<string, string | null>();

export function registerPortalLineage(portalId: string, parentId: string | null): () => void {
  portalParentMap.set(portalId, parentId);
  return () => {
    portalParentMap.delete(portalId);
  };
}

export function isTargetInsidePortalTree(target: Node | null, rootPortalId: string): boolean {
  if (!target || !(target instanceof Element)) return false;
  let el: Element | null = target;
  while (el) {
    const pid = el.getAttribute('data-yesson-portal-id');
    if (pid) {
      let cur: string | null | undefined = pid;
      let guard = 0;
      while (cur && guard < 20) {
        if (cur === rootPortalId) return true;
        cur = portalParentMap.get(cur) ?? null;
        guard += 1;
      }
      return false;
    }
    el = el.parentElement;
  }
  return false;
}
