import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useRef,
} from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from './focus.js';
import { PortalParentContext, pushEscapeHandler, registerPortalLineage } from './overlay.js';
import { cn } from './utils.js';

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
  children,
}: DialogProps) {
  const portalId = useId();
  const parentPortalId = useContext(PortalParentContext);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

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

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <PortalParentContext.Provider value={portalId}>
      <div
        data-yesson-portal-id={portalId}
        data-testid={testId}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-label={ariaLabelledBy ? undefined : (title ?? 'Dialog')}
        className="fixed inset-0 z-[var(--yesson-z-modal,55)] flex items-center justify-center bg-black/45 p-4"
        onClick={() => {
          if (dismissOnBackdrop) onOpenChange(false);
        }}
      >
        <div
          ref={panelRef}
          tabIndex={-1}
          className={cn(
            'w-full max-w-md overflow-hidden rounded-[12px] border text-xs outline-none',
            className,
          )}
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text)',
            boxShadow: 'var(--yesson-shadow-modal)',
            ...style,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {children}
        </div>
      </div>
    </PortalParentContext.Provider>,
    document.body,
  );
}
