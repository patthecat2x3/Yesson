import {
  type CSSProperties,
  type KeyboardEventHandler,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from './focus.js';
import {
  computeAnchoredPosition,
  isTargetInsidePortalTree,
  type OverlayAlign,
  type OverlaySide,
  PortalParentContext,
  pushEscapeHandler,
  registerPortalLineage,
} from './overlay.js';
import { cn } from './utils.js';

export interface PopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  id?: string | undefined;
  side?: OverlaySide | undefined;
  align?: OverlayAlign | undefined;
  sideOffset?: number | undefined;
  alignOffset?: number | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  'data-testid'?: string | undefined;
  role?: string | undefined;
  ariaLabel?: string | undefined;
  ariaLabelledBy?: string | undefined;
  ariaModal?: boolean | undefined;
  /** Enforce Tab/Shift+Tab focus containment inside the popover (default false). */
  trapFocus?: boolean | undefined;
  /** Move initial focus inside the popover on open (default false unless trapFocus is true). */
  autoFocus?: boolean | undefined;
  /** Return focus to anchorRef on Escape/programmatic close (default true). */
  returnFocus?: boolean | undefined;
  initialFocusRef?: RefObject<HTMLElement | null> | undefined;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement> | undefined;
  /** Disable outside-click close (rare, e.g. when managed externally). */
  dismissOnOutsideClick?: boolean | undefined;
  /** Disable Escape close. */
  dismissOnEscape?: boolean | undefined;
  children: ReactNode;
}

export function Popover(props: PopoverProps) {
  if (!props.open || typeof document === 'undefined') return null;
  return <PopoverContent {...props} />;
}

function PopoverContent({
  open,
  onOpenChange,
  anchorRef,
  id,
  side = 'bottom',
  align = 'start',
  sideOffset = 6,
  alignOffset = 0,
  className,
  style,
  'data-testid': testId,
  role = 'dialog',
  ariaLabel,
  ariaLabelledBy,
  ariaModal,
  trapFocus = false,
  autoFocus,
  returnFocus = true,
  initialFocusRef,
  onKeyDown,
  dismissOnOutsideClick = true,
  dismissOnEscape = true,
  children,
}: PopoverProps) {
  const portalId = useId();
  const parentPortalId = useContext(PortalParentContext);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const closedByOutsidePointerRef = useRef(false);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    maxHeight: number;
    ready: boolean;
  }>({
    top: -9999,
    left: -9999,
    maxHeight: 600,
    ready: false,
  });

  useFocusTrap({
    active: open,
    containerRef: contentRef,
    initialFocusRef,
    trapTab: trapFocus,
    autoFocus: autoFocus ?? trapFocus,
    returnFocus,
    returnFocusRef: anchorRef,
    skipReturnFocusRef: closedByOutsidePointerRef,
  });

  const updatePosition = useCallback(() => {
    const anchorEl = anchorRef.current;
    const contentEl = contentRef.current;
    if (!anchorEl || !contentEl) return;

    const anchorRect = anchorEl.getBoundingClientRect();
    const contentRect = contentEl.getBoundingClientRect();
    const pos = computeAnchoredPosition({
      anchor: anchorRect,
      floating: {
        width: contentRect.width || 240,
        height: contentRect.height || 160,
      },
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
      },
      side,
      align,
      sideOffset,
      alignOffset,
      padding: 8,
    });
    setCoords({ top: pos.top, left: pos.left, maxHeight: pos.maxHeight, ready: true });
  }, [anchorRef, side, align, sideOffset, alignOffset]);

  useLayoutEffect(() => {
    if (!open) {
      setCoords((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    closedByOutsidePointerRef.current = false;
    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    return () => window.cancelAnimationFrame(raf);
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const unregisterLineage = registerPortalLineage(portalId, parentPortalId);
    const unregisterEscape = dismissOnEscape
      ? pushEscapeHandler(portalId, () => {
          closedByOutsidePointerRef.current = false;
          onOpenChangeRef.current(false);
        })
      : undefined;

    const onScrollOrResize = () => updatePosition();
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);

    const onPointerDown = (event: PointerEvent) => {
      if (!dismissOnOutsideClick) return;
      const target = event.target as Node | null;
      if (!target) return;
      if (anchorRef.current && anchorRef.current.contains(target)) return;
      if (contentRef.current && contentRef.current.contains(target)) return;
      if (isTargetInsidePortalTree(target, portalId)) return;
      closedByOutsidePointerRef.current = true;
      onOpenChangeRef.current(false);
    };

    document.addEventListener('pointerdown', onPointerDown, true);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && contentRef.current
        ? new ResizeObserver(() => updatePosition())
        : null;
    if (resizeObserver && contentRef.current) {
      resizeObserver.observe(contentRef.current);
    }

    return () => {
      unregisterLineage();
      unregisterEscape?.();
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      resizeObserver?.disconnect();
    };
  }, [
    open,
    portalId,
    parentPortalId,
    dismissOnEscape,
    dismissOnOutsideClick,
    anchorRef,
    updatePosition,
  ]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <PortalParentContext.Provider value={portalId}>
      <div
        ref={contentRef}
        id={id}
        tabIndex={-1}
        data-yesson-portal-id={portalId}
        data-testid={testId}
        role={role}
        aria-modal={ariaModal ? 'true' : undefined}
        aria-labelledby={ariaLabelledBy}
        aria-label={ariaLabelledBy ? undefined : ariaLabel}
        onKeyDown={onKeyDown}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'fixed z-[var(--yesson-z-popover,65)] rounded-[10px] border text-xs outline-none',
          coords.ready && 'yesson-animate-popover-in',
          className,
        )}
        style={{
          top: coords.top,
          left: coords.left,
          maxHeight: coords.maxHeight,
          opacity: coords.ready ? 1 : 0,
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          color: 'var(--yesson-text)',
          boxShadow: 'var(--yesson-shadow-popover)',
          ...style,
        }}
      >
        {children}
      </div>
    </PortalParentContext.Provider>,
    document.body,
  );
}
