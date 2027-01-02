import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { computeRovingIndex } from './focus.js';
import { Popover } from './popover.js';
import { cn } from './utils.js';
import { useUiLabels } from './labels.js';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string | undefined;
  icon?: ReactNode | undefined;
  disabled?: boolean | undefined;
}

export type SelectSize = 'sm' | 'md' | 'lg';

export interface SelectProps<T extends string = string> {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly SelectOption<T>[];
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  size?: SelectSize | undefined;
  fullWidth?: boolean | undefined;
  className?: string | undefined;
  contentClassName?: string | undefined;
  'data-testid'?: string | undefined;
  ariaLabel?: string | undefined;
  ariaLabelledBy?: string | undefined;
  id?: string | undefined;
}

const SELECT_SIZE_CLASSES: Record<SelectSize, string> = {
  sm: 'h-7 px-2.5 text-xs',
  md: 'h-8 px-2.5 text-[13px]',
  lg: 'h-9 px-3 text-sm',
};

export function Select<T extends string = string>({
  value,
  onValueChange,
  options,
  placeholder: placeholderProp,
  disabled = false,
  size = 'sm',
  fullWidth = false,
  className,
  contentClassName,
  'data-testid': testId,
  ariaLabel,
  ariaLabelledBy,
  id,
}: SelectProps<T>) {
  const labels = useUiLabels();
  const placeholder = placeholderProp ?? labels.selectPlaceholder;
  const generatedId = useId();
  const listboxId = `${id ?? generatedId}-listbox`;
  const [open, setOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selectedIndex = options.findIndex((opt) => opt.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex]! : null;

  const findNearestEnabledIndex = (start: number, step: 1 | -1 = 1): number => {
    if (options.length === 0) return -1;
    for (let offset = 0; offset < options.length; offset += 1) {
      const idx = (start + offset * step + options.length) % options.length;
      if (!options[idx]?.disabled) return idx;
    }
    return -1;
  };

  useEffect(() => {
    if (!open) return;
    const initialIdx =
      selectedIndex >= 0 && !options[selectedIndex]?.disabled
        ? selectedIndex
        : findNearestEnabledIndex(0, 1);
    const targetIdx = Math.max(0, initialIdx);
    setHighlightedIdx(targetIdx);
    const raf = window.requestAnimationFrame(() => {
      optionRefs.current[targetIdx]?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const moveHighlight = (key: string) => {
    const enabledIndices = options
      .map((opt, idx) => (opt.disabled ? -1 : idx))
      .filter((idx) => idx !== -1);
    if (enabledIndices.length === 0) return;

    const posInEnabled = Math.max(0, enabledIndices.indexOf(highlightedIdx));
    const nextPos = computeRovingIndex(posInEnabled, enabledIndices.length, key, 'vertical');
    if (nextPos === null) return;
    const nextRealIdx = enabledIndices[nextPos]!;
    setHighlightedIdx(nextRealIdx);
    optionRefs.current[nextRealIdx]?.focus();
  };

  const handleTriggerKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      if (!open) {
        e.preventDefault();
        setOpen(true);
      }
    }
  };

  const handleListboxKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      moveHighlight(e.key);
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      const opt = options[highlightedIdx];
      if (opt && !opt.disabled) {
        e.preventDefault();
        e.stopPropagation();
        onValueChange(opt.value);
        setOpen(false);
      }
    }
  };

  const activeOptionId =
    open && highlightedIdx >= 0 && options[highlightedIdx]
      ? `${listboxId}-opt-${highlightedIdx}`
      : undefined;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
        aria-labelledby={ariaLabelledBy}
        aria-label={ariaLabelledBy ? undefined : (ariaLabel ?? placeholder)}
        data-testid={testId}
        data-value={value}
        disabled={disabled}
        onKeyDown={handleTriggerKeyDown}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={cn(
          'inline-flex min-w-0 items-center justify-between gap-2 rounded-[var(--yesson-radius-sm,6px)] border transition-[background-color,border-color,color] duration-120 yesson-hover cursor-pointer disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--yesson-focus-ring,#1868b7)]',
          SELECT_SIZE_CLASSES[size],
          fullWidth && 'w-full',
          className,
        )}
        style={{
          backgroundColor: 'var(--yesson-bg)',
          borderColor: open
            ? 'var(--yesson-border-strong, var(--yesson-border))'
            : 'var(--yesson-control-border, var(--yesson-border))',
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
          className="shrink-0 opacity-75"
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
        id={listboxId}
        open={open}
        onOpenChange={setOpen}
        anchorRef={triggerRef}
        side="bottom"
        align="start"
        sideOffset={4}
        role="listbox"
        ariaLabel={ariaLabel ?? labels.options}
        autoFocus={false}
        returnFocus={true}
        onKeyDown={handleListboxKeyDown}
        data-testid={testId ? `${testId}-listbox` : undefined}
        className={cn('min-w-[160px] max-h-64 overflow-y-auto p-1', contentClassName)}
      >
        {options.map((opt, idx) => {
          const isSelected = opt.value === value;
          const isHighlighted = idx === highlightedIdx;
          return (
            <button
              key={opt.value}
              ref={(el) => {
                optionRefs.current[idx] = el;
              }}
              id={`${listboxId}-opt-${idx}`}
              type="button"
              role="option"
              tabIndex={isHighlighted ? 0 : -1}
              aria-selected={isSelected}
              disabled={opt.disabled}
              data-testid={testId ? `${testId}-option-${opt.value}` : undefined}
              onMouseEnter={() => {
                if (!opt.disabled) setHighlightedIdx(idx);
              }}
              onClick={() => {
                if (opt.disabled) return;
                onValueChange(opt.value);
                setOpen(false);
              }}
              className={cn(
                'flex w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] transition-colors yesson-hover cursor-pointer disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--yesson-focus-ring,#1868b7)]',
                isSelected && 'font-medium',
              )}
              style={{
                backgroundColor:
                  isSelected || isHighlighted ? 'var(--yesson-bg-active)' : undefined,
                color: 'var(--yesson-text)',
              }}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {opt.icon}
                <span className="min-w-0">
                  <span className="block truncate">{opt.label}</span>
                  {opt.description && (
                    <span
                      className="block text-[11px]"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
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
