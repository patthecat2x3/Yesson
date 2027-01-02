import type { DefaultStartPage, NavLocation } from '../types/workspace';

const LAST_VISITED_PAGE_KEY = 'yesson:last-visited-page:v1';

/** Query parameters that choose a server or mode, and say nothing about where to open. */
const NEUTRAL_PARAMS = new Set(['wsUrl', 'api', 'mode']);

export function readLastVisitedPageId(): string | null {
  try {
    return window.localStorage.getItem(LAST_VISITED_PAGE_KEY) || null;
  } catch {
    return null;
  }
}

export function writeLastVisitedPageId(pageId: string): void {
  try {
    window.localStorage.setItem(LAST_VISITED_PAGE_KEY, pageId);
  } catch {
    // Storage can be full or blocked; the app then opens its initial page.
  }
}

export interface StartLocationInput {
  pathname: string;
  search: string;
  /** `window.history.state`: in-app navigation stores its location there, and a reload keeps it. */
  historyState: unknown;
  startPage: DefaultStartPage;
  lastVisitedPageId: string | null;
  defaultPageId: string;
}

/**
 * Where a fresh start opens, or `null` to follow the address. Links to a page, view, form or public
 * page always win, and so does the place the user was on before a reload.
 */
export function resolveStartLocation({
  pathname,
  search,
  historyState,
  startPage,
  lastVisitedPageId,
  defaultPageId,
}: StartLocationInput): NavLocation | null {
  if (pathname !== '/') return null;
  for (const key of new URLSearchParams(search).keys()) {
    if (!NEUTRAL_PARAMS.has(key)) return null;
  }
  if (historyState && typeof historyState === 'object' && 'view' in historyState) return null;

  if (startPage === 'home' || startPage === 'inbox') {
    return { view: startPage, pageId: defaultPageId, peekPageId: null, peekMode: 'full' };
  }
  if (!lastVisitedPageId) return null;
  return { view: 'page', pageId: lastVisitedPageId, peekPageId: null, peekMode: 'full' };
}
