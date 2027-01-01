import { memo, type ReactNode, useId } from 'react';
import { cn } from './utils.js';

const INDETERMINATE_ICON = (
  <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <path d="M2.5 6H9.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

const CHECK_ICON = (
  <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <path
      d="M2.25 6.25L4.75 8.75L9.75 3.25"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const CHECKBOX_ACTIVE_STYLE = {
  backgroundColor: 'var(--yesson-accent-bg, var(--yesson-accent))',
  borderColor: 'var(--yesson-accent-bg, var(--yesson-accent))',
  color: 'var(--yesson-accent-fg, #ffffff)',
} as const;

const CHECKBOX_INACTIVE_STYLE = {
  backgroundColor: 'var(--yesson-bg)',
  borderColor: 'var(--yesson-control-border, var(--yesson-border-strong))',
  color: 'var(--yesson-accent-fg, #ffffff)',
} as const;

const CHECKBOX_BASE_CLASS =
  'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[var(--yesson-radius-xs,4px)] border cursor-pointer disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--yesson-focus-ring,#1868b7)]';

export interface CheckboxProps {
  id?: string | undefined;
  checked: boolean;
  indeterminate?: boolean | undefined;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean | undefined;
  label?: ReactNode | undefined;
  description?: ReactNode | undefined;
  ariaLabel?: string | undefined;
  'data-testid'?: string | undefined;
  className?: string | undefined;
}

function LabeledCheckbox({
  id,
  checked,
  indeterminate = false,
  onCheckedChange,
  disabled = false,
  label,
  description,
  ariaLabel,
  'data-testid': testId,
  className,
}: CheckboxProps) {
  const generatedLabelId = useId();
  const isActive = checked || indeterminate;
  return (
    <div
      className={cn(
        'inline-flex items-start gap-2.5 select-none',
        disabled ? 'opacity-50' : 'cursor-pointer',
        className,
      )}
      onClick={() => {
        if (!disabled) onCheckedChange(!checked);
      }}
    >
      <span className="mt-[2px] inline-flex">
        <button
          id={id}
          type="button"
          role="checkbox"
          aria-checked={indeterminate ? 'mixed' : checked}
          aria-labelledby={label ? generatedLabelId : undefined}
          aria-label={label ? undefined : ariaLabel}
          data-testid={testId}
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation();
            if (!disabled) onCheckedChange(!checked);
          }}
          className={CHECKBOX_BASE_CLASS}
          style={isActive ? CHECKBOX_ACTIVE_STYLE : CHECKBOX_INACTIVE_STYLE}
        >
          {indeterminate ? INDETERMINATE_ICON : checked ? CHECK_ICON : null}
        </button>
      </span>
      <span className="min-w-0">
        {label && (
          <span
            id={generatedLabelId}
            className="block text-[13px] leading-snug"
            style={{ color: 'var(--yesson-text)' }}
          >
            {label}
          </span>
        )}
        {description && (
          <span
            className="mt-0.5 block text-xs leading-snug"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {description}
          </span>
        )}
      </span>
    </div>
  );
}

export const Checkbox = memo(function Checkbox(props: CheckboxProps) {
  if (props.label || props.description) {
    return <LabeledCheckbox {...props} />;
  }
  const {
    id,
    checked,
    indeterminate = false,
    onCheckedChange,
    disabled = false,
    ariaLabel,
    'data-testid': testId,
    className,
  } = props;
  const isActive = checked || indeterminate;
  return (
    <button
      id={id}
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? 'mixed' : checked}
      aria-label={ariaLabel}
      data-testid={testId}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onCheckedChange(!checked);
      }}
      className={className ? `${CHECKBOX_BASE_CLASS} ${className}` : CHECKBOX_BASE_CLASS}
      style={isActive ? CHECKBOX_ACTIVE_STYLE : CHECKBOX_INACTIVE_STYLE}
    >
      {indeterminate ? INDETERMINATE_ICON : checked ? CHECK_ICON : null}
    </button>
  );
});

export interface RadioGroupOption<T extends string = string> {
  value: T;
  label: ReactNode;
  description?: ReactNode | undefined;
  disabled?: boolean | undefined;
  'data-testid'?: string | undefined;
}

export interface RadioGroupProps<T extends string = string> {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly RadioGroupOption<T>[];
  ariaLabel?: string | undefined;
  orientation?: 'vertical' | 'horizontal' | undefined;
  className?: string | undefined;
}

export function RadioGroup<T extends string = string>({
  value,
  onValueChange,
  options,
  ariaLabel,
  orientation = 'vertical',
  className,
}: RadioGroupProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        orientation === 'horizontal' ? 'flex flex-wrap items-center gap-4' : 'space-y-2.5',
        className,
      )}
    >
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={opt.disabled}
            data-testid={opt['data-testid']}
            onClick={() => {
              if (!opt.disabled) onValueChange(opt.value);
            }}
            className="inline-flex items-start gap-2.5 text-left cursor-pointer disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--yesson-focus-ring,#1868b7)] rounded-[var(--yesson-radius-xs,4px)]"
          >
            <span
              aria-hidden="true"
              className="mt-[2px] inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors"
              style={{
                borderColor: selected
                  ? 'var(--yesson-accent-bg, var(--yesson-accent))'
                  : 'var(--yesson-control-border, var(--yesson-border-strong))',
                backgroundColor: 'var(--yesson-bg)',
              }}
            >
              {selected && (
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: 'var(--yesson-accent-bg, var(--yesson-accent))' }}
                />
              )}
            </span>
            <span className="min-w-0">
              <span
                className="block text-[13px] leading-snug"
                style={{ color: 'var(--yesson-text)' }}
              >
                {opt.label}
              </span>
              {opt.description && (
                <span
                  className="mt-0.5 block text-xs leading-snug"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {opt.description}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
