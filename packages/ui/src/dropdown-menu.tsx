import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { computeRovingIndex } from './focus.js';
import type { OverlayAlign, OverlaySide } from './overlay.js';
import { Popover } from './popover.js';
import { cn } from './utils.js';
import { useUiLabels } from './labels.js';

function getEnabledMenuItems(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not([disabled]):not([aria-disabled="true"])',
    ),
  );
}

function applyRovingTabIndex(items: readonly HTMLElement[], activeIndex: number): void {
  items.forEach((item, idx) => {
    item.tabIndex = idx === activeIndex ? 0 : -1;
  });
}

function handleMenuRovingKeyDown(
  event: KeyboardEvent<HTMLDivElement>,
  container: HTMLElement | null,
  onClose?: () => void,
  closeOnArrowLeft = false,
): void {
  if (event.key === 'Tab') {
    onClose?.();
    return;
  }
  if (closeOnArrowLeft && event.key === 'ArrowLeft') {
    event.preventDefault();
    event.stopPropagation();
    onClose?.();
    return;
  }

  const items = getEnabledMenuItems(container);
  if (items.length === 0) return;

  const activeEl = document.activeElement as HTMLElement | null;
  const currentIdx = activeEl ? items.indexOf(activeEl) : -1;
  const nextIdx = computeRovingIndex(
    currentIdx === -1 ? 0 : currentIdx,
    items.length,
    event.key,
    'vertical',
  );
  if (nextIdx === null) return;

  event.preventDefault();
  event.stopPropagation();
  applyRovingTabIndex(items, nextIdx);
  items[nextIdx]?.focus();
}

export interface DropdownMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  id?: string | undefined;
  side?: OverlaySide | undefined;
  align?: OverlayAlign | undefined;
  sideOffset?: number | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  'data-testid'?: string | undefined;
  ariaLabel?: string | undefined;
  children: ReactNode;
}

export function DropdownMenu({
  open,
  onOpenChange,
  anchorRef,
  id,
  side = 'bottom',
  align = 'start',
  sideOffset = 4,
  className,
  style,
  'data-testid': testId,
  ariaLabel,
  children,
}: DropdownMenuProps) {
  const labels = useUiLabels();
  const menuListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    let raf2: number | null = null;
    const focusFirst = () => {
      const items = getEnabledMenuItems(menuListRef.current);
      if (items.length > 0) {
        applyRovingTabIndex(items, 0);
        items[0]?.focus();
      }
      return items[0] ?? null;
    };
    const raf1 = window.requestAnimationFrame(() => {
      const target = focusFirst();
      if (target && document.activeElement !== target) {
        raf2 = window.requestAnimationFrame(() => {
          focusFirst();
        });
      }
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2 !== null) window.cancelAnimationFrame(raf2);
    };
  }, [open]);

  return (
    <Popover
      id={id}
      open={open}
      onOpenChange={onOpenChange}
      anchorRef={anchorRef}
      side={side}
      align={align}
      sideOffset={sideOffset}
      role="menu"
      ariaLabel={ariaLabel ?? labels.menu}
      autoFocus={false}
      returnFocus={true}
      data-testid={testId}
      className={cn('min-w-[200px] overflow-y-auto p-1', className)}
      style={style}
      onKeyDown={(e) => handleMenuRovingKeyDown(e, menuListRef.current, () => onOpenChange(false))}
    >
      <div ref={menuListRef}>{children}</div>
    </Popover>
  );
}

export interface DropdownMenuItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: ReactNode | undefined;
  shortcut?: string | undefined;
  trailing?: ReactNode | undefined;
  destructive?: boolean | undefined;
  active?: boolean | undefined;
}

export function DropdownMenuItem({
  icon,
  shortcut,
  trailing,
  destructive = false,
  active = false,
  className,
  style,
  children,
  ...props
}: DropdownMenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      className={cn(
        'flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-40 select-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--yesson-focus-ring,#1868b7)]',
        !destructive && !active && 'yesson-hover',
        className,
      )}
      style={{
        color: destructive
          ? 'var(--yesson-danger, #c93737)'
          : active
            ? 'var(--yesson-accent)'
            : 'var(--yesson-text)',
        backgroundColor: active
          ? 'var(--yesson-accent-subtle, rgba(24, 104, 183, 0.14))'
          : undefined,
        ...style,
      }}
      {...props}
    >
      {icon && (
        <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-75">{icon}</span>
      )}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut && (
        <span
          className="ml-auto shrink-0 text-[11px]"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          {shortcut}
        </span>
      )}
      {trailing && <span className="ml-1 shrink-0 flex items-center">{trailing}</span>}
    </button>
  );
}

export function DropdownMenuSeparator({ className }: { className?: string | undefined }) {
  return (
    <div
      role="separator"
      className={cn('my-1 h-px w-full', className)}
      style={{ backgroundColor: 'var(--yesson-border)' }}
    />
  );
}

export function DropdownMenuLabel({
  className,
  children,
}: {
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div
      className={cn('px-2.5 py-1 text-[11px] font-medium select-none', className)}
      style={{ color: 'var(--yesson-text-muted)' }}
    >
      {children}
    </div>
  );
}

export interface DropdownMenuSubProps {
  label: ReactNode;
  icon?: ReactNode | undefined;
  'data-testid'?: string | undefined;
  contentTestId?: string | undefined;
  contentClassName?: string | undefined;
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  children: ReactNode;
}

export function DropdownMenuSub({
  label,
  icon,
  'data-testid': triggerTestId,
  contentTestId,
  contentClassName,
  open: controlledOpen,
  onOpenChange,
  children,
}: DropdownMenuSubProps) {
  const labels = useUiLabels();
  const subMenuId = useId();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    setUncontrolledOpen(next);
    onOpenChange?.(next);
  };
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const subContentRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => setOpen(false), 120);
  };

  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => {
      const items = getEnabledMenuItems(subContentRef.current);
      if (items.length > 0) {
        applyRovingTabIndex(items, 0);
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  const openAndFocusFirst = () => {
    cancelClose();
    setOpen(true);
    window.requestAnimationFrame(() => {
      const items = getEnabledMenuItems(subContentRef.current);
      if (items.length > 0) {
        applyRovingTabIndex(items, 0);
        items[0]?.focus();
      }
    });
  };

  return (
    <div
      onMouseEnter={() => {
        cancelClose();
        setOpen(true);
      }}
      onMouseLeave={scheduleClose}
    >
      <button
        ref={triggerRef}
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? subMenuId : undefined}
        data-testid={triggerTestId}
        className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] transition-colors yesson-hover cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--yesson-focus-ring,#1868b7)]"
        style={{
          color: 'var(--yesson-text)',
          backgroundColor: open ? 'var(--yesson-bg-hover)' : undefined,
        }}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            openAndFocusFirst();
          }
        }}
      >
        {icon && (
          <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-75">
            {icon}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="ml-auto text-[11px] opacity-65" aria-hidden="true">
          ›
        </span>
      </button>

      <Popover
        id={subMenuId}
        open={open}
        onOpenChange={setOpen}
        anchorRef={triggerRef}
        side="right"
        align="start"
        sideOffset={4}
        role="menu"
        ariaLabel={typeof label === 'string' ? label : labels.submenu}
        autoFocus={false}
        returnFocus={true}
        data-testid={contentTestId}
        className={cn('min-w-[216px] overflow-y-auto p-1', contentClassName)}
        onKeyDown={(e) =>
          handleMenuRovingKeyDown(e, subContentRef.current, () => setOpen(false), true)
        }
      >
        <div ref={subContentRef} onMouseEnter={cancelClose} onMouseLeave={scheduleClose}>
          {children}
        </div>
      </Popover>
    </div>
  );
}
