import { Slot } from '@radix-ui/react-slot';
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { computeAnchoredPosition, type OverlaySide } from './overlay.js';
import { cn } from './utils.js';

export interface TooltipProps {
  content: ReactNode;
  shortcut?: string | undefined;
  side?: OverlaySide | undefined;
  delayMs?: number | undefined;
  asChild?: boolean | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  children: ReactNode;
}

export function Tooltip({
  content,
  shortcut,
  side = 'bottom',
  delayMs = 360,
  asChild = false,
  disabled = false,
  className,
  children,
}: TooltipProps) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number; ready: boolean }>({
    top: -9999,
    left: -9999,
    ready: false,
  });

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  useEffect(() => {
    if (disabled && open) {
      clearTimer();
      setOpen(false);
    }
  }, [disabled, open, clearTimer]);

  useLayoutEffect(() => {
    if (!open || !anchorRef.current || !tipRef.current) {
      setCoords((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    const anchorRect = anchorRef.current.getBoundingClientRect();
    const tipRect = tipRef.current.getBoundingClientRect();
    const pos = computeAnchoredPosition({
      anchor: anchorRect,
      floating: { width: tipRect.width || 100, height: tipRect.height || 26 },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      side,
      align: 'center',
      sideOffset: 6,
      padding: 8,
    });
    setCoords({ top: pos.top, left: pos.left, ready: true });
  }, [open, side]);

  const show = () => {
    if (disabled || !content) return;
    clearTimer();
    timerRef.current = window.setTimeout(() => setOpen(true), delayMs);
  };

  const hide = () => {
    clearTimer();
    setOpen(false);
  };

  const portal =
    open && !disabled && content && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            className={cn(
              'pointer-events-none fixed z-[var(--yesson-z-tooltip,75)] flex max-w-[280px] items-center gap-1.5 rounded-[6px] border px-2 py-1 text-[11px] font-medium leading-snug shadow-lg',
              coords.ready && 'yesson-animate-tooltip-in',
            )}
            style={{
              top: coords.top,
              left: coords.left,
              visibility: coords.ready ? 'visible' : 'hidden',
              backgroundColor: 'var(--yesson-tooltip-bg, #1f1f1f)',
              color: 'var(--yesson-tooltip-fg, #f1f1ef)',
              borderColor: 'var(--yesson-tooltip-border, rgba(255, 255, 255, 0.08))',
            }}
          >
            <span>{content}</span>
            {shortcut && <span className="opacity-65 font-mono text-[10px]">{shortcut}</span>}
          </div>,
          document.body,
        )
      : null;

  if (asChild) {
    return (
      <>
        <Slot
          ref={anchorRef}
          onMouseEnter={show}
          onMouseLeave={hide}
          onFocus={show}
          onBlur={hide}
          onPointerDown={hide}
        >
          {children}
        </Slot>
        {portal}
      </>
    );
  }

  return (
    <span
      ref={anchorRef as RefObject<HTMLSpanElement | null>}
      className={cn('inline-flex', className)}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onPointerDown={hide}
    >
      {children}
      {portal}
    </span>
  );
}
