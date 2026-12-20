import {
  type CSSProperties,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
} from 'react';
import { createPortal } from 'react-dom';
import {
  PortalParentContext,
  pushEscapeHandler,
  registerPortalLineage,
} from './overlay.js';
import { cn } from './utils.js';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string | undefined;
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
  className,
  style,
  'data-testid': testId,
  dismissOnBackdrop = true,
  dismissOnEscape = true,
  children,
}: DialogProps) {
  const portalId = useId();
  const parentPortalId = useContext(PortalParentContext);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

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
        aria-label={title}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
        onClick={() => {
          if (dismissOnBackdrop) onOpenChange(false);
        }}
      >
        <div
          className={cn(
            'w-full max-w-md overflow-hidden rounded-[12px] border text-xs',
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
