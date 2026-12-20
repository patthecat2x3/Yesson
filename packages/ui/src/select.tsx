import { type ReactNode, useRef, useState } from 'react';
import { Popover } from './popover.js';
import { cn } from './utils.js';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string | undefined;
  icon?: ReactNode | undefined;
  disabled?: boolean | undefined;
}

export interface SelectProps<T extends string = string> {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly SelectOption<T>[];
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  contentClassName?: string | undefined;
  'data-testid'?: string | undefined;
  ariaLabel?: string | undefined;
}

export function Select<T extends string = string>({
  value,
  onValueChange,
  options,
  placeholder = 'Select…',
  disabled = false,
  className,
  contentClassName,
  'data-testid': testId,
  ariaLabel,
}: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const selected = options.find((opt) => opt.value === value) ?? null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        data-testid={testId}
        data-value={value}
        disabled={disabled}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={cn(
          'inline-flex h-7 items-center justify-between gap-2 rounded-[6px] border px-2.5 text-xs transition-colors yesson-hover cursor-pointer disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-[#2383e2]',
          className,
        )}
        style={{
          backgroundColor: 'var(--yesson-bg)',
          borderColor: 'var(--yesson-border-strong, var(--yesson-border))',
          color: 'var(--yesson-text)',
        }}
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          {selected?.icon}
          <span className="truncate">{selected?.label ?? placeholder}</span>
        </span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden="true"
          className="shrink-0 opacity-60"
        >
          <path
            d="M3 4.5L6 7.5L9 4.5"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      <Popover
        open={open}
        onOpenChange={setOpen}
        anchorRef={triggerRef}
        side="bottom"
        align="start"
        sideOffset={4}
        role="listbox"
        ariaLabel={ariaLabel ?? 'Options'}
        data-testid={testId ? `${testId}-listbox` : undefined}
        className={cn('min-w-[160px] max-h-64 overflow-y-auto p-1', contentClassName)}
      >
        {options.map((opt) => {
          const isSelected = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              role="option"
              aria-selected={isSelected}
              disabled={opt.disabled}
              data-testid={testId ? `${testId}-option-${opt.value}` : undefined}
              onClick={() => {
                if (opt.disabled) return;
                onValueChange(opt.value);
                setOpen(false);
              }}
              className={cn(
                'flex w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] transition-colors yesson-hover cursor-pointer disabled:opacity-40',
                isSelected && 'font-medium',
              )}
              style={{
                backgroundColor: isSelected ? 'var(--yesson-bg-active)' : undefined,
                color: 'var(--yesson-text)',
              }}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {opt.icon}
                <span className="min-w-0">
                  <span className="block truncate">{opt.label}</span>
                  {opt.description && (
                    <span className="block text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                      {opt.description}
                    </span>
                  )}
                </span>
              </span>
              {isSelected && (
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                  className="shrink-0"
                  style={{ color: 'var(--yesson-accent)' }}
                >
                  <path
                    d="M3.5 8.5L6.5 11.5L12.5 4.5"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </button>
          );
        })}
      </Popover>
    </>
  );
}
