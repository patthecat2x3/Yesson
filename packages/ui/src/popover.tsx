import {
  type CSSProperties,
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
  side?: OverlaySide | undefined;
  align?: OverlayAlign | undefined;
  sideOffset?: number | undefined;
  alignOffset?: number | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  'data-testid'?: string | undefined;
  role?: string | undefined;
  ariaLabel?: string | undefined;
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
  side = 'bottom',
  align = 'start',
  sideOffset = 6,
  alignOffset = 0,
  className,
  style,
  'data-testid': testId,
  role = 'dialog',
  ariaLabel,
  dismissOnOutsideClick = true,
  dismissOnEscape = true,
  children,
}: PopoverProps) {
  const portalId = useId();
  const parentPortalId = useContext(PortalParentContext);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const [coords, setCoords] = useState<{ top: number; left: number; maxHeight: number; ready: boolean }>({
    top: -9999,
    left: -9999,
    maxHeight: 600,
    ready: false,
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
    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    return () => window.cancelAnimationFrame(raf);
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const unregisterLineage = registerPortalLineage(portalId, parentPortalId);
    const unregisterEscape = dismissOnEscape
      ? pushEscapeHandler(portalId, () => onOpenChangeRef.current(false))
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
  }, [open, portalId, parentPortalId, dismissOnEscape, dismissOnOutsideClick, anchorRef, updatePosition]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <PortalParentContext.Provider value={portalId}>
      <div
        ref={contentRef}
        data-yesson-portal-id={portalId}
        data-testid={testId}
        role={role}
        aria-label={ariaLabel}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'fixed z-50 rounded-[10px] border text-xs outline-none',
          className,
        )}
        style={{
          top: coords.top,
          left: coords.left,
          maxHeight: coords.maxHeight,
          visibility: coords.ready ? 'visible' : 'hidden',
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
