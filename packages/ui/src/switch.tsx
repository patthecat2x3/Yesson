import { cn } from './utils.js';

export interface SwitchProps {
  id?: string | undefined;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean | undefined;
  'data-testid'?: string | undefined;
  ariaLabel?: string | undefined;
  ariaLabelledBy?: string | undefined;
  ariaDescribedBy?: string | undefined;
  className?: string | undefined;
}

export function Switch({
  id,
  checked,
  onCheckedChange,
  disabled = false,
  'data-testid': testId,
  ariaLabel,
  ariaLabelledBy,
  ariaDescribedBy,
  className,
}: SwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      aria-label={ariaLabelledBy ? undefined : ariaLabel}
      data-testid={testId}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onCheckedChange(!checked);
      }}
      className={cn(
        'relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full border p-[1px] transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--yesson-focus-ring,#1868b7)]',
        className,
      )}
      style={{
        backgroundColor: checked
          ? 'var(--yesson-accent-bg, var(--yesson-accent))'
          : 'var(--yesson-switch-off-bg, #8c8b87)',
        borderColor: checked
          ? 'var(--yesson-accent-bg, var(--yesson-accent))'
          : 'var(--yesson-control-border, #767571)',
      }}
    >
      <span
        aria-hidden="true"
        className={cn(
          'block h-[14px] w-[14px] rounded-full shadow-xs transition-transform duration-150',
          checked ? 'translate-x-[14px]' : 'translate-x-0',
        )}
        style={{
          backgroundColor: checked
            ? 'var(--yesson-accent-fg, #ffffff)'
            : '#ffffff',
        }}
      />
    </button>
  );
}
