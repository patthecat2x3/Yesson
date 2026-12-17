import { Slot } from '@radix-ui/react-slot';
import type { ButtonHTMLAttributes, HTMLAttributes } from 'react';

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export type PeekMode = 'full' | 'side' | 'center';

export const SIDEBAR_WIDTH_DEFAULT = 248;
export const SIDEBAR_WIDTH_MIN = 200;
export const SIDEBAR_WIDTH_MAX = 420;

export const PEEK_WIDTH_DEFAULT = 520;
export const PEEK_WIDTH_MIN = 360;
export const PEEK_WIDTH_MAX = 840;

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (preference === 'system') {
    return systemPrefersDark ? 'dark' : 'light';
  }
  return preference;
}

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_WIDTH_DEFAULT;
  return Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, Math.round(width)));
}

export function clampPeekWidth(width: number): number {
  if (!Number.isFinite(width)) return PEEK_WIDTH_DEFAULT;
  return Math.min(PEEK_WIDTH_MAX, Math.max(PEEK_WIDTH_MIN, Math.round(width)));
}

export interface BreadcrumbItem {
  id: string;
  title: string;
  icon?: string;
}

export interface TruncatedBreadcrumbs<T extends BreadcrumbItem = BreadcrumbItem> {
  head: T[];
  overflow: T[];
  tail: T[];
}

/**
 * Splits a breadcrumb trail so that when its length exceeds `maxVisible` (default 3),
 * the first item stays visible, the last `maxVisible - 1` items stay visible,
 * and all middle ancestors are grouped into `overflow` for a dropdown menu.
 */
export function computeTruncatedBreadcrumbs<T extends BreadcrumbItem>(
  items: readonly T[],
  maxVisible = 3,
): TruncatedBreadcrumbs<T> {
  const limit = Math.max(2, maxVisible);
  if (items.length <= limit) {
    return {
      head: [...items],
      overflow: [],
      tail: [],
    };
  }
  const tailCount = limit - 1;
  return {
    head: [items[0]!],
    overflow: items.slice(1, items.length - tailCount),
    tail: items.slice(items.length - tailCount),
  };
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  variant?: 'primary' | 'secondary' | 'ghost';
}

export function Button({
  asChild = false,
  variant = 'primary',
  className,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  const variantClasses: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary: 'bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900',
    secondary:
      'bg-neutral-100 text-neutral-900 hover:bg-neutral-200 border border-neutral-200 dark:bg-neutral-800 dark:text-neutral-100 dark:border-neutral-700',
    ghost: 'bg-transparent hover:bg-neutral-500/10',
  };

  return (
    <Comp
      className={cn(
        'inline-flex items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:pointer-events-none disabled:opacity-50 cursor-pointer',
        variantClasses[variant],
        className,
      )}
      {...props}
    />
  );
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  size?: 'sm' | 'md';
}

export function IconButton({
  active = false,
  size = 'md',
  className,
  ...props
}: IconButtonProps) {
  const sizeClass = size === 'sm' ? 'h-6 w-6' : 'h-7 w-7';
  return (
    <button
      type="button"
      className={cn(
        'inline-flex items-center justify-center rounded-md transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-35',
        sizeClass,
        active ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400' : 'hover:bg-neutral-500/10',
        className,
      )}
      {...props}
    />
  );
}

export function Kbd({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn(
        'inline-flex items-center rounded border px-1 py-0.5 font-mono text-[10px] leading-none opacity-65',
        className,
      )}
      style={{ borderColor: 'var(--yesson-border)' }}
      {...props}
    />
  );
}
