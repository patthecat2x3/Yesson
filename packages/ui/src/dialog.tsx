import {
  createContext,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from './focus.js';
import { PortalParentContext, pushEscapeHandler, registerPortalLineage } from './overlay.js';
import { cn } from './utils.js';
import { useUiLabels } from './labels.js';

export type DialogResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface DialogSize {
  width: number;
  height: number;
}

export interface DialogResizeBounds {
  minWidth: number;
  minHeight: number;
  maxWidth: number;
  maxHeight: number;
}

export interface DialogResizeContextValue {
  resizable: boolean;
  maximized: boolean;
  toggleMaximized: () => void;
  setMaximized: (next: boolean) => void;
  size: DialogSize | null;
}

const DialogResizeContext = createContext<DialogResizeContextValue>({
  resizable: false,
  maximized: false,
  toggleMaximized: () => {},
  setMaximized: () => {},
  size: null,
});

export function useDialogResize(): DialogResizeContextValue {
  return useContext(DialogResizeContext);
}

export const DIALOG_VIEWPORT_PADDING = 32;

export function resolveDialogResizeBounds(options: {
  minWidth?: number | undefined;
  minHeight?: number | undefined;
  maxWidth?: number | undefined;
  maxHeight?: number | undefined;
  viewportWidth: number;
  viewportHeight: number;
}): DialogResizeBounds {
  const safeVw = Number.isFinite(options.viewportWidth)
    ? Math.max(240, options.viewportWidth - DIALOG_VIEWPORT_PADDING)
    : 1200;
  const safeVh = Number.isFinite(options.viewportHeight)
    ? Math.max(200, options.viewportHeight - DIALOG_VIEWPORT_PADDING)
    : 800;

  const maxWidth =
    options.maxWidth !== undefined && Number.isFinite(options.maxWidth)
      ? Math.min(options.maxWidth, safeVw)
      : safeVw;
  const maxHeight =
    options.maxHeight !== undefined && Number.isFinite(options.maxHeight)
      ? Math.min(options.maxHeight, safeVh)
      : safeVh;

  const rawMinW =
    options.minWidth !== undefined && Number.isFinite(options.minWidth) ? options.minWidth : 360;
  const rawMinH =
    options.minHeight !== undefined && Number.isFinite(options.minHeight) ? options.minHeight : 240;

  return {
    minWidth: Math.min(Math.max(200, rawMinW), maxWidth),
    minHeight: Math.min(Math.max(160, rawMinH), maxHeight),
    maxWidth,
    maxHeight,
  };
}

export function clampDialogSize(
  size: DialogSize,
  bounds: DialogResizeBounds,
  fallback?: DialogSize,
): DialogSize {
  const w = Number.isFinite(size.width)
    ? size.width
    : (fallback?.width ?? Math.min(bounds.maxWidth, Math.max(bounds.minWidth, 680)));
  const h = Number.isFinite(size.height)
    ? size.height
    : (fallback?.height ?? Math.min(bounds.maxHeight, Math.max(bounds.minHeight, 520)));
  return {
    width: Math.round(Math.min(bounds.maxWidth, Math.max(bounds.minWidth, w))),
    height: Math.round(Math.min(bounds.maxHeight, Math.max(bounds.minHeight, h))),
  };
}

/**
 * Computes the next centered dialog dimensions for an 8-way edge/corner pointer drag.
 * Because the dialog stays centered in the flex viewport, dragging any edge outward by `delta`
 * scales the corresponding axis by `2 * delta` so the grabbed edge tracks the cursor 1:1.
 */
export function computeResizedDialogSize(params: {
  startSize: DialogSize;
  direction: DialogResizeDirection;
  deltaX: number;
  deltaY: number;
  bounds: DialogResizeBounds;
}): DialogSize {
  const { startSize, direction, deltaX, deltaY, bounds } = params;
  let nextWidth = startSize.width;
  let nextHeight = startSize.height;

  if (direction.includes('e')) {
    nextWidth = startSize.width + deltaX * 2;
  } else if (direction.includes('w')) {
    nextWidth = startSize.width - deltaX * 2;
  }

  if (direction.includes('s')) {
    nextHeight = startSize.height + deltaY * 2;
  } else if (direction.includes('n')) {
    nextHeight = startSize.height - deltaY * 2;
  }

  return clampDialogSize({ width: nextWidth, height: nextHeight }, bounds, startSize);
}

export function readStoredDialogSize(
  storageKey: string | undefined,
  bounds: DialogResizeBounds,
): DialogSize | null {
  if (!storageKey || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DialogSize>;
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof parsed.width !== 'number' ||
      typeof parsed.height !== 'number' ||
      !Number.isFinite(parsed.width) ||
      !Number.isFinite(parsed.height)
    ) {
      return null;
    }
    return clampDialogSize({ width: parsed.width, height: parsed.height }, bounds);
  } catch {
    return null;
  }
}

export function writeStoredDialogSize(storageKey: string | undefined, size: DialogSize): void {
  if (!storageKey || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      storageKey,
      JSON.stringify({ width: Math.round(size.width), height: Math.round(size.height) }),
    );
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

const RESIZE_HANDLES: ReadonlyArray<{
  dir: DialogResizeDirection;
  className: string;
}> = [
  { dir: 'n', className: 'top-0 left-3 right-3 h-1.5 cursor-ns-resize' },
  { dir: 's', className: 'bottom-0 left-3 right-3 h-1.5 cursor-ns-resize' },
  { dir: 'e', className: 'right-0 top-3 bottom-3 w-1.5 cursor-ew-resize' },
  { dir: 'w', className: 'left-0 top-3 bottom-3 w-1.5 cursor-ew-resize' },
  { dir: 'nw', className: 'top-0 left-0 h-3 w-3 cursor-nwse-resize' },
  { dir: 'ne', className: 'top-0 right-0 h-3 w-3 cursor-nesw-resize' },
  { dir: 'sw', className: 'bottom-0 left-0 h-3 w-3 cursor-nesw-resize' },
  { dir: 'se', className: 'bottom-0 right-0 h-3 w-3 cursor-nwse-resize' },
];

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string | undefined;
  ariaLabelledBy?: string | undefined;
  ariaDescribedBy?: string | undefined;
  initialFocusRef?: RefObject<HTMLElement | null> | undefined;
  returnFocus?: boolean | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  'data-testid'?: string | undefined;
  dismissOnBackdrop?: boolean | undefined;
  dismissOnEscape?: boolean | undefined;
  /** Render edge-to-edge full viewport (e.g., mobile sheets) without backdrop padding or border radius. */
  fullScreen?: boolean | undefined;
  /** Enable 8-way edge/corner resizing and maximize/restore support. */
  resizable?: boolean | undefined;
  defaultWidth?: number | undefined;
  defaultHeight?: number | undefined;
  minWidth?: number | undefined;
  minHeight?: number | undefined;
  maxWidth?: number | undefined;
  maxHeight?: number | undefined;
  maximized?: boolean | undefined;
  onMaximizedChange?: ((maximized: boolean) => void) | undefined;
  /** Optional localStorage key to persist user-resized dimensions. */
  storageKey?: string | undefined;
  children: ReactNode;
}

export function Dialog(props: DialogProps) {
  if (!props.open || typeof document === 'undefined') return null;
  return <DialogContent {...props} />;
}

function DialogContent({
  open,
  onOpenChange,
  title,
  ariaLabelledBy,
  ariaDescribedBy,
  initialFocusRef,
  returnFocus = true,
  className,
  style,
  'data-testid': testId,
  dismissOnBackdrop = true,
  dismissOnEscape = true,
  fullScreen = false,
  resizable = false,
  defaultWidth,
  defaultHeight,
  minWidth = 360,
  minHeight = 240,
  maxWidth,
  maxHeight,
  maximized: controlledMaximized,
  onMaximizedChange,
  storageKey,
  children,
}: DialogProps) {
  const labels = useUiLabels();
  const portalId = useId();
  const parentPortalId = useContext(PortalParentContext);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const [uncontrolledMaximized, setUncontrolledMaximized] = useState(false);
  const isMaximized = controlledMaximized ?? uncontrolledMaximized;

  const setMaximized = useCallback(
    (next: boolean) => {
      if (controlledMaximized === undefined) {
        setUncontrolledMaximized(next);
      }
      onMaximizedChange?.(next);
    },
    [controlledMaximized, onMaximizedChange],
  );

  const toggleMaximized = useCallback(() => {
    setMaximized(!isMaximized);
  }, [isMaximized, setMaximized]);

  const computeBounds = useCallback(
    () =>
      resolveDialogResizeBounds({
        minWidth,
        minHeight,
        maxWidth,
        maxHeight,
        viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1280,
        viewportHeight: typeof window !== 'undefined' ? window.innerHeight : 800,
      }),
    [minWidth, minHeight, maxWidth, maxHeight],
  );

  const [size, setSize] = useState<DialogSize | null>(() => {
    if (!resizable) return null;
    const bounds = resolveDialogResizeBounds({
      minWidth,
      minHeight,
      maxWidth,
      maxHeight,
      viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1280,
      viewportHeight: typeof window !== 'undefined' ? window.innerHeight : 800,
    });
    const stored = readStoredDialogSize(storageKey, bounds);
    if (stored) return stored;
    if (defaultWidth !== undefined || defaultHeight !== undefined) {
      return clampDialogSize(
        {
          width: defaultWidth ?? Math.min(bounds.maxWidth, 960),
          height: defaultHeight ?? Math.min(bounds.maxHeight, 640),
        },
        bounds,
      );
    }
    return null;
  });

  const dragStateRef = useRef<{
    direction: DialogResizeDirection;
    startX: number;
    startY: number;
    startSize: DialogSize;
    latestSize: DialogSize;
  } | null>(null);
  const cleanupDragListenersRef = useRef<(() => void) | null>(null);
  const [isResizing, setIsResizing] = useState(false);

  useEffect(() => {
    return () => {
      cleanupDragListenersRef.current?.();
      cleanupDragListenersRef.current = null;
    };
  }, []);

  useFocusTrap({
    active: open,
    containerRef: panelRef,
    initialFocusRef,
    trapTab: true,
    autoFocus: true,
    returnFocus,
  });

  useEffect(() => {
    if (!open) return;
    const unregisterLineage = registerPortalLineage(portalId, parentPortalId);
    const unregisterEscape = dismissOnEscape
      ? pushEscapeHandler(portalId, () => onOpenChangeRef.current(false))
      : undefined;
    return () => {
      unregisterLineage();
      unregisterEscape?.();
    };
  }, [open, portalId, parentPortalId, dismissOnEscape]);

  useEffect(() => {
    if (!resizable || !open) return;
    const handleWindowResize = () => {
      setSize((prev) => {
        if (!prev) return prev;
        return clampDialogSize(prev, computeBounds(), prev);
      });
    };
    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, [resizable, open, computeBounds]);

  const handleResizePointerDown = useCallback(
    (direction: DialogResizeDirection) => (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!resizable || isMaximized || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();

      const rect = panelRef.current?.getBoundingClientRect();
      const startSize: DialogSize = {
        width: size?.width ?? rect?.width ?? minWidth,
        height: size?.height ?? rect?.height ?? minHeight,
      };
      dragStateRef.current = {
        direction,
        startX: event.clientX,
        startY: event.clientY,
        startSize,
        latestSize: startSize,
      };
      setIsResizing(true);

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const drag = dragStateRef.current;
        if (!drag) return;
        const next = computeResizedDialogSize({
          startSize: drag.startSize,
          direction: drag.direction,
          deltaX: moveEvent.clientX - drag.startX,
          deltaY: moveEvent.clientY - drag.startY,
          bounds: computeBounds(),
        });
        drag.latestSize = next;
        setSize(next);
      };

      const handlePointerUp = () => {
        const drag = dragStateRef.current;
        dragStateRef.current = null;
        setIsResizing(false);
        cleanup();
        if (drag && storageKey) {
          writeStoredDialogSize(storageKey, drag.latestSize);
        }
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
        window.removeEventListener('pointercancel', handlePointerUp);
        cleanupDragListenersRef.current = null;
      };

      cleanupDragListenersRef.current?.();
      cleanupDragListenersRef.current = cleanup;
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUp);
      window.addEventListener('pointercancel', handlePointerUp);
    },
    [resizable, isMaximized, size, minWidth, minHeight, computeBounds, storageKey],
  );

  if (!open || typeof document === 'undefined') return null;

  const resizeStyle: CSSProperties | undefined = resizable
    ? isMaximized
      ? {
          width: `calc(100vw - ${DIALOG_VIEWPORT_PADDING}px)`,
          height: `calc(100vh - ${DIALOG_VIEWPORT_PADDING}px)`,
          maxWidth: `calc(100vw - ${DIALOG_VIEWPORT_PADDING}px)`,
          maxHeight: `calc(100vh - ${DIALOG_VIEWPORT_PADDING}px)`,
        }
      : size
        ? {
            width: `${size.width}px`,
            height: `${size.height}px`,
            maxWidth: `calc(100vw - ${DIALOG_VIEWPORT_PADDING}px)`,
            maxHeight: `calc(100vh - ${DIALOG_VIEWPORT_PADDING}px)`,
          }
        : undefined
    : undefined;

  return createPortal(
    <PortalParentContext.Provider value={portalId}>
      <DialogResizeContext.Provider
        value={{
          resizable,
          maximized: isMaximized,
          toggleMaximized,
          setMaximized,
          size,
        }}
      >
        <div
          data-yesson-portal-id={portalId}
          data-testid={testId}
          role="dialog"
          aria-modal="true"
          aria-labelledby={ariaLabelledBy}
          aria-describedby={ariaDescribedBy}
          aria-label={ariaLabelledBy ? undefined : (title ?? labels.dialog)}
          className={cn(
            'yesson-animate-fade-in fixed inset-0 z-[var(--yesson-z-modal,55)] flex items-center justify-center',
            fullScreen ? 'p-0' : 'p-4',
          )}
          style={{ backgroundColor: 'var(--yesson-backdrop, rgba(0, 0, 0, 0.45))' }}
          onClick={() => {
            if (dismissOnBackdrop) onOpenChange(false);
          }}
        >
          <div
            ref={panelRef}
            tabIndex={-1}
            data-dialog-panel="true"
            data-maximized={resizable && isMaximized ? 'true' : undefined}
            data-resizing={isResizing ? 'true' : undefined}
            className={cn(
              'yesson-animate-dialog-in relative w-full overflow-hidden outline-none',
              fullScreen
                ? 'h-[100dvh] w-screen max-w-none rounded-none border-0'
                : 'rounded-[12px] border',
              !fullScreen && (resizable ? 'max-w-none' : 'max-w-md'),
              isResizing && 'select-none',
              className,
            )}
            style={{
              backgroundColor: 'var(--yesson-bg-elevated)',
              borderColor: 'var(--yesson-border)',
              color: 'var(--yesson-text)',
              boxShadow: 'var(--yesson-shadow-modal)',
              ...style,
              ...resizeStyle,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {children}
            {resizable &&
              !isMaximized &&
              RESIZE_HANDLES.map((handle) => (
                <div
                  key={handle.dir}
                  aria-hidden="true"
                  data-resize-handle={handle.dir}
                  className={cn('absolute z-20', handle.className)}
                  onPointerDown={handleResizePointerDown(handle.dir)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    toggleMaximized();
                  }}
                />
              ))}
          </div>
        </div>
      </DialogResizeContext.Provider>
    </PortalParentContext.Provider>,
    document.body,
  );
}
