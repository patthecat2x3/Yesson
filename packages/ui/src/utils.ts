export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export type PeekMode = 'full' | 'side' | 'center';

export const SIDEBAR_WIDTH_DEFAULT = 248;
export const SIDEBAR_WIDTH_MIN = 220;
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
  icon?: string | undefined;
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
