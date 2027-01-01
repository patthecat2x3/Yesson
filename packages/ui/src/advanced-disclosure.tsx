import { type ReactNode, useId, useState } from 'react';
import { cn } from './utils.js';

export interface AdvancedDisclosureProps {
  label: string;
  description?: string | undefined;
  count?: number | undefined;
  defaultOpen?: boolean | undefined;
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  children: ReactNode;
  className?: string | undefined;
  'data-testid'?: string | undefined;
  triggerTestId?: string | undefined;
  contentTestId?: string | undefined;
}

/**
 * Flat Notion hairline collapsible disclosure used to keep everyday views calm
 * while preserving 100% of power-user tinkering controls one click away.
 */
export function AdvancedDisclosure({
  label,
  description,
  count,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  children,
  className,
  'data-testid': testId,
  triggerTestId,
  contentTestId,
}: AdvancedDisclosureProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const contentId = useId();

  const toggle = () => {
    const next = !isOpen;
    if (controlledOpen === undefined) {
      setInternalOpen(next);
    }
    onOpenChange?.(next);
  };

  return (
    <div
      data-testid={testId}
      className={cn('border-t pt-2', className)}
      style={{ borderColor: 'var(--yesson-border-subtle, var(--yesson-border))' }}
    >
      <button
        type="button"
        data-testid={triggerTestId ?? (testId ? `${testId}-trigger` : undefined)}
        aria-expanded={isOpen}
        aria-controls={contentId}
        onClick={toggle}
        className="flex w-full items-center justify-between gap-3 rounded-[var(--yesson-radius-sm,6px)] px-2 py-2 text-left transition-colors yesson-hover cursor-pointer"
      >
        <span className="flex min-w-0 items-center gap-2">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={cn('shrink-0 transition-transform duration-150', isOpen && 'rotate-90')}
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
          <span
            className="truncate text-[12.5px] font-medium leading-none"
            style={{ color: 'var(--yesson-text)' }}
          >
            {label}
          </span>
          {count !== undefined && (
            <span
              className="inline-flex h-[18px] shrink-0 items-center rounded-full border px-1.5 text-[10.5px] font-medium leading-none"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-text-muted)',
              }}
            >
              {count}
            </span>
          )}
        </span>
        {description && (
          <span
            className="hidden sm:inline shrink-0 text-[11px]"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {description}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          id={contentId}
          data-testid={contentTestId ?? (testId ? `${testId}-content` : undefined)}
          className="mt-2.5 space-y-3 pl-1"
        >
          {children}
        </div>
      )}
    </div>
  );
}
