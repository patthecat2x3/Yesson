import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { computeAnchoredPosition, type OverlaySide } from './overlay.js';

export interface TooltipProps {
  content: ReactNode;
  shortcut?: string | undefined;
  side?: OverlaySide | undefined;
  delayMs?: number | undefined;
  children: ReactNode;
}

export function Tooltip({
  content,
  shortcut,
  side = 'bottom',
  delayMs = 360,
  children,
}: TooltipProps) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLSpanElement | null>(null);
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
    clearTimer();
    timerRef.current = window.setTimeout(() => setOpen(true), delayMs);
  };

  const hide = () => {
    clearTimer();
    setOpen(false);
  };

  return (
    <span
      ref={anchorRef}
      className="inline-flex"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onPointerDown={hide}
    >
      {children}
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            className="pointer-events-none fixed z-[70] flex items-center gap-1.5 rounded-[6px] bg-[#1f1f1f] px-2 py-1 text-[11px] font-medium text-[#f1f1ef] shadow-lg"
            style={{
              top: coords.top,
              left: coords.left,
              visibility: coords.ready ? 'visible' : 'hidden',
            }}
          >
            <span>{content}</span>
            {shortcut && <span className="opacity-65 font-mono text-[10px]">{shortcut}</span>}
          </div>,
          document.body,
        )}
    </span>
  );
}
