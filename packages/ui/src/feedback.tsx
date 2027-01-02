import { type CSSProperties, type ReactNode, useState } from 'react';
import { cn } from './utils.js';
import { useUiLabels } from './labels.js';

export type BadgeVariant = 'neutral' | 'ok' | 'warn' | 'critical' | 'info' | 'accent';

export interface BadgeProps {
  variant?: BadgeVariant | undefined;
  dot?: boolean | undefined;
  children: ReactNode;
  className?: string | undefined;
  'data-testid'?: string | undefined;
}

const BADGE_STYLES: Record<BadgeVariant, { bg: string; fg: string; border: string; dot: string }> =
  {
    neutral: {
      bg: 'var(--yesson-status-neutral-bg, var(--yesson-bg-subtle))',
      fg: 'var(--yesson-status-neutral-fg, var(--yesson-text-muted))',
      border: 'var(--yesson-status-neutral-border, var(--yesson-border))',
      dot: 'var(--yesson-status-neutral-dot, #9b9a97)',
    },
    ok: {
      bg: 'var(--yesson-status-ok-bg, rgba(47, 112, 78, 0.12))',
      fg: 'var(--yesson-status-ok-fg, #1f5c3d)',
      border: 'var(--yesson-status-ok-border, rgba(47, 112, 78, 0.35))',
      dot: 'var(--yesson-status-ok-dot, #22c55e)',
    },
    warn: {
      bg: 'var(--yesson-status-warn-bg, rgba(217, 119, 6, 0.12))',
      fg: 'var(--yesson-status-warn-fg, #854d0e)',
      border: 'var(--yesson-status-warn-border, rgba(217, 119, 6, 0.45))',
      dot: 'var(--yesson-status-warn-dot, #f59e0b)',
    },
    critical: {
      bg: 'var(--yesson-status-critical-bg, rgba(220, 38, 38, 0.1))',
      fg: 'var(--yesson-status-critical-fg, #991b1b)',
      border: 'var(--yesson-status-critical-border, rgba(220, 38, 38, 0.45))',
      dot: 'var(--yesson-status-critical-dot, #ef4444)',
    },
    info: {
      bg: 'var(--yesson-status-info-bg, rgba(37, 99, 235, 0.1))',
      fg: 'var(--yesson-status-info-fg, #1e40af)',
      border: 'var(--yesson-status-info-border, rgba(37, 99, 235, 0.4))',
      dot: 'var(--yesson-status-info-dot, #3b82f6)',
    },
    accent: {
      bg: 'var(--yesson-accent-subtle, rgba(24, 104, 183, 0.13))',
      fg: 'var(--yesson-accent)',
      border: 'var(--yesson-border)',
      dot: 'var(--yesson-accent)',
    },
  };

export function Badge({
  variant = 'neutral',
  dot = false,
  children,
  className,
  'data-testid': testId,
}: BadgeProps) {
  const palette = BADGE_STYLES[variant];
  return (
    <span
      data-testid={testId}
      className={cn(
        'inline-flex h-[22px] max-w-full shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 text-[11px] font-medium leading-none',
        className,
      )}
      style={{
        backgroundColor: palette.bg,
        color: palette.fg,
        borderColor: palette.border,
      }}
    >
      {dot && (
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: palette.dot }}
        />
      )}
      <span className="inline-flex min-w-0 items-center gap-1 truncate leading-4">{children}</span>
    </span>
  );
}

export interface TabOption<T extends string = string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode | undefined;
  'data-testid'?: string | undefined;
}

export interface TabsProps<T extends string = string> {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly TabOption<T>[];
  variant?: 'underline' | 'segmented' | undefined;
  ariaLabel?: string | undefined;
  className?: string | undefined;
}

export function Tabs<T extends string = string>({
  value,
  onValueChange,
  options,
  variant = 'underline',
  ariaLabel,
  className,
}: TabsProps<T>) {
  if (variant === 'segmented') {
    return (
      <div
        role="tablist"
        aria-label={ariaLabel}
        className={cn(
          'inline-flex items-center gap-0.5 rounded-[var(--yesson-radius-sm,6px)] p-0.5',
          className,
        )}
        style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
      >
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={opt['data-testid']}
              onClick={() => onValueChange(opt.value)}
              className={cn(
                'inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--yesson-radius-xs,4px)] px-2.5 text-xs transition-colors cursor-pointer',
                active ? 'font-medium' : 'yesson-hover',
              )}
              style={{
                backgroundColor: active ? 'var(--yesson-bg-elevated)' : undefined,
                color: active ? 'var(--yesson-text)' : 'var(--yesson-text-muted)',
              }}
            >
              {opt.icon}
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn('flex items-center gap-1 overflow-x-auto border-b', className)}
      style={{ borderColor: 'var(--yesson-border-subtle, var(--yesson-border))' }}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            data-testid={opt['data-testid']}
            onClick={() => onValueChange(opt.value)}
            className={cn(
              'relative inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 text-xs transition-colors cursor-pointer',
              active ? 'font-medium' : 'yesson-hover',
            )}
            style={{
              color: active ? 'var(--yesson-text)' : 'var(--yesson-text-muted)',
            }}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {active && (
              <span
                aria-hidden="true"
                className="absolute inset-x-1 bottom-0 h-[2px] rounded-full"
                style={{ backgroundColor: 'var(--yesson-text)' }}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

export type CalloutVariant = 'neutral' | 'info' | 'warn' | 'critical';

export interface CalloutProps {
  variant?: CalloutVariant | undefined;
  title?: ReactNode | undefined;
  icon?: ReactNode | undefined;
  children: ReactNode;
  className?: string | undefined;
  'data-testid'?: string | undefined;
}

const CALLOUT_STYLES: Record<CalloutVariant, CSSProperties> = {
  neutral: {
    backgroundColor: 'var(--yesson-bg-subtle)',
    borderColor: 'var(--yesson-border)',
    color: 'var(--yesson-text)',
  },
  info: {
    backgroundColor: 'var(--yesson-status-info-bg)',
    borderColor: 'var(--yesson-status-info-border)',
    color: 'var(--yesson-text)',
  },
  warn: {
    backgroundColor: 'var(--yesson-status-warn-bg)',
    borderColor: 'var(--yesson-status-warn-border)',
    color: 'var(--yesson-text)',
  },
  critical: {
    backgroundColor: 'var(--yesson-status-critical-bg)',
    borderColor: 'var(--yesson-status-critical-border)',
    color: 'var(--yesson-text)',
  },
};

export function Callout({
  variant = 'neutral',
  title,
  icon,
  children,
  className,
  'data-testid': testId,
}: CalloutProps) {
  return (
    <div
      data-testid={testId}
      className={cn(
        'flex items-start gap-2.5 rounded-[var(--yesson-radius-md,8px)] border px-3.5 py-2.5 text-xs leading-relaxed',
        className,
      )}
      style={CALLOUT_STYLES[variant]}
    >
      {icon && <span className="mt-0.5 shrink-0 opacity-80">{icon}</span>}
      <div className="min-w-0 flex-1">
        {title && <div className="mb-0.5 font-medium">{title}</div>}
        <div style={{ color: 'var(--yesson-text-muted)' }}>{children}</div>
      </div>
    </div>
  );
}

export interface CodeBlockProps {
  code: string;
  label?: string | undefined;
  copyLabel?: string | undefined;
  copiedLabel?: string;
  className?: string | undefined;
  'data-testid'?: string | undefined;
}

export function CodeBlock({
  code,
  label,
  copyLabel,
  copiedLabel,
  className,
  'data-testid': testId,
}: CodeBlockProps) {
  const labels = useUiLabels();
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <div
      data-testid={testId}
      className={cn('overflow-hidden rounded-[var(--yesson-radius-md,8px)] border', className)}
      style={{
        backgroundColor: 'var(--yesson-bg-subtle)',
        borderColor: 'var(--yesson-border)',
      }}
    >
      <div
        className="flex items-center justify-between gap-2 border-b px-3 py-1.5"
        style={{ borderColor: 'var(--yesson-border-subtle, var(--yesson-border))' }}
      >
        <span
          className="truncate text-[11px] font-medium"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          {label ?? labels.command}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex h-6 shrink-0 items-center rounded-[var(--yesson-radius-xs,4px)] px-2 text-[11px] font-medium yesson-hover cursor-pointer"
          style={{ color: copied ? 'var(--yesson-status-ok-fg)' : 'var(--yesson-text-muted)' }}
        >
          {copied ? (copiedLabel ?? labels.copied) : (copyLabel ?? labels.copy)}
        </button>
      </div>
      <pre
        tabIndex={0}
        className="overflow-x-auto p-3 font-mono text-xs leading-relaxed select-text"
        style={{ color: 'var(--yesson-text)' }}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

export interface EmptyStateProps {
  icon?: ReactNode | undefined;
  title: ReactNode;
  description?: ReactNode | undefined;
  action?: ReactNode | undefined;
  className?: string | undefined;
  'data-testid'?: string | undefined;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
  'data-testid': testId,
}: EmptyStateProps) {
  return (
    <div
      data-testid={testId}
      className={cn(
        'flex flex-col items-center justify-center rounded-[var(--yesson-radius-md,8px)] border border-dashed px-6 py-10 text-center',
        className,
      )}
      style={{ borderColor: 'var(--yesson-border)' }}
    >
      {icon && (
        <div className="mb-2.5 opacity-60" style={{ color: 'var(--yesson-text-muted)' }}>
          {icon}
        </div>
      )}
      <div className="text-sm font-medium" style={{ color: 'var(--yesson-text)' }}>
        {title}
      </div>
      {description && (
        <p
          className="mt-1 max-w-sm text-xs leading-relaxed"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
