import type { ReactNode } from 'react';
import { cn } from './utils.js';

export interface SettingSectionProps {
  title?: ReactNode | undefined;
  description?: ReactNode | undefined;
  action?: ReactNode | undefined;
  children: ReactNode;
  className?: string | undefined;
  'data-testid'?: string | undefined;
}

/**
 * Notion-exact flat hairline settings section.
 * Avoids nested bordered card boxes in favor of generous whitespace and 1px hairline rules.
 */
export function SettingSection({
  title,
  description,
  action,
  children,
  className,
  'data-testid': testId,
}: SettingSectionProps) {
  return (
    <section data-testid={testId} className={cn('space-y-2', className)}>
      {(title || description || action) && (
        <div
          className="flex items-start justify-between gap-4 border-b pb-2.5"
          style={{ borderColor: 'var(--yesson-border-subtle, var(--yesson-border))' }}
        >
          <div className="min-w-0">
            {title && (
              <h3
                className="text-sm font-semibold leading-5"
                style={{ color: 'var(--yesson-text)' }}
              >
                {title}
              </h3>
            )}
            {description && (
              <p
                className="mt-0.5 text-xs leading-relaxed"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {description}
              </p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className="divide-y divide-[var(--yesson-border-subtle,var(--yesson-border))]">
        {children}
      </div>
    </section>
  );
}

export interface SettingRowProps {
  title: ReactNode;
  description?: ReactNode | undefined;
  control?: ReactNode | undefined;
  children?: ReactNode | undefined;
  align?: 'center' | 'start' | undefined;
  className?: string | undefined;
  'data-testid'?: string | undefined;
}

/**
 * Notion-exact flat settings row: title + helper description on the left,
 * single aligned control on the right (never wraps switch to a cramped left line on mobile).
 */
export function SettingRow({
  title,
  description,
  control,
  children,
  align = 'center',
  className,
  'data-testid': testId,
}: SettingRowProps) {
  return (
    <div data-testid={testId} className={cn('py-3', className)}>
      <div
        className={cn(
          'flex justify-between gap-4',
          align === 'start' ? 'items-start' : 'items-center',
        )}
      >
        <div className="min-w-0 flex-1">
          <div
            className="text-[13px] font-medium leading-5"
            style={{ color: 'var(--yesson-text)' }}
          >
            {title}
          </div>
          {description && (
            <div
              className="mt-0.5 text-xs leading-relaxed"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {description}
            </div>
          )}
        </div>
        {control && <div className="shrink-0">{control}</div>}
      </div>
      {children && <div className="mt-2.5">{children}</div>}
    </div>
  );
}
