import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useRef,
  useState,
} from 'react';
import type { OverlayAlign, OverlaySide } from './overlay.js';
import { Popover } from './popover.js';
import { cn } from './utils.js';

export interface DropdownMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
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
  side = 'bottom',
  align = 'start',
  sideOffset = 4,
  className,
  style,
  'data-testid': testId,
  ariaLabel = 'Menu',
  children,
}: DropdownMenuProps) {
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorRef={anchorRef}
      side={side}
      align={align}
      sideOffset={sideOffset}
      role="menu"
      ariaLabel={ariaLabel}
      data-testid={testId}
      className={cn('min-w-[200px] overflow-y-auto p-1', className)}
      style={style}
    >
      {children}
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
        'flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-40 select-none',
        !destructive && !active && 'yesson-hover',
        className,
      )}
      style={{
        color: destructive
          ? 'var(--yesson-danger, #eb5757)'
          : active
            ? 'var(--yesson-accent)'
            : 'var(--yesson-text)',
        backgroundColor: active
          ? 'var(--yesson-accent-subtle, rgba(35, 131, 226, 0.14))'
          : undefined,
        ...style,
      }}
      {...props}
    >
      {icon && <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-75">{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut && (
        <span className="ml-auto shrink-0 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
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
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    setUncontrolledOpen(next);
    onOpenChange?.(next);
  };
  const triggerRef = useRef<HTMLButtonElement | null>(null);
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
        data-testid={triggerTestId}
        className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] transition-colors yesson-hover cursor-pointer select-none"
        style={{
          color: 'var(--yesson-text)',
          backgroundColor: open ? 'var(--yesson-bg-hover)' : undefined,
        }}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        {icon && <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-75">{icon}</span>}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="ml-auto text-[11px] opacity-55">›</span>
      </button>

      <Popover
        open={open}
        onOpenChange={setOpen}
        anchorRef={triggerRef}
        side="right"
        align="start"
        sideOffset={4}
        role="menu"
        data-testid={contentTestId}
        className={cn('min-w-[216px] overflow-y-auto p-1', contentClassName)}
      >
        <div onMouseEnter={cancelClose} onMouseLeave={scheduleClose}>
          {children}
        </div>
      </Popover>
    </div>
  );
}
