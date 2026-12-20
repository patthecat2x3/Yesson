import { cn } from './utils.js';

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean | undefined;
  'data-testid'?: string | undefined;
  ariaLabel?: string | undefined;
  className?: string | undefined;
}

export function Switch({
  checked,
  onCheckedChange,
  disabled = false,
  'data-testid': testId,
  ariaLabel,
  className,
}: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-testid={testId}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onCheckedChange(!checked);
      }}
      className={cn(
        'relative inline-flex h-[18px] w-[30px] shrink-0 items-center rounded-full p-[2px] transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2383e2]',
        className,
      )}
      style={{
        backgroundColor: checked
          ? 'var(--yesson-accent)'
          : 'var(--yesson-border-strong, rgba(120, 119, 116, 0.3))',
      }}
    >
      <span
        className={cn(
          'block h-[14px] w-[14px] rounded-full bg-white shadow-xs transition-transform duration-150',
          checked ? 'translate-x-[12px]' : 'translate-x-0',
        )}
      />
    </button>
  );
}
