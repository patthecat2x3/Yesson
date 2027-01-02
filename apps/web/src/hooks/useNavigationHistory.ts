import type { PeekMode } from '@yesson/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { NavLocation, ShellPrimaryView } from '../types/workspace';

export function parseLocationFromUrl(
  search: string,
  defaultPageId: string,
  pathname = typeof window !== 'undefined' ? window.location.pathname : '/',
): NavLocation {
  const params = new URLSearchParams(search);
  const rawView = params.get('v');
  const isGraphPath = pathname === '/graph' || pathname.startsWith('/graph/');
  const view: ShellPrimaryView =
    isGraphPath || rawView === 'graph'
      ? 'graph'
      : rawView === 'home' || rawView === 'inbox'
        ? rawView
        : 'page';
  const pageId = params.get('p') || defaultPageId;
  const rawPeek = params.get('peek');
  const rawPm = params.get('pm');
  const peekMode: PeekMode = rawPeek && (rawPm === 'side' || rawPm === 'center') ? rawPm : 'full';
  const peekPageId = peekMode === 'full' ? null : rawPeek;
  return { view, pageId, peekPageId, peekMode };
}

export function serializeLocationToUrl(loc: NavLocation, defaultPageId: string): string {
  const params = new URLSearchParams();
  if (typeof window !== 'undefined') {
    const existing = new URLSearchParams(window.location.search);
    const ws = existing.get('ws');
    const wsUrl = existing.get('wsUrl');
    const api = existing.get('api');
    const mode = existing.get('mode');
    if (ws) params.set('ws', ws);
    if (wsUrl) params.set('wsUrl', wsUrl);
    if (api) params.set('api', api);
    if (mode) params.set('mode', mode);
  }
  if (loc.view === 'graph') {
    if (loc.peekPageId && (loc.peekMode === 'side' || loc.peekMode === 'center')) {
      params.set('peek', loc.peekPageId);
      params.set('pm', loc.peekMode);
    }
    const qs = params.toString();
    return qs ? `/graph?${qs}` : '/graph';
  }
  if (loc.view !== 'page') {
    params.set('v', loc.view);
  }
  if (loc.pageId && loc.pageId !== defaultPageId) {
    params.set('p', loc.pageId);
  } else if (loc.peekPageId) {
    params.set('p', loc.pageId);
  }
  if (loc.peekPageId && (loc.peekMode === 'side' || loc.peekMode === 'center')) {
    params.set('peek', loc.peekPageId);
    params.set('pm', loc.peekMode);
  }
  const qs = params.toString();
  return qs ? `/?${qs}` : '/';
}

function sameLocation(a: NavLocation, b: NavLocation): boolean {
  return (
    a.view === b.view &&
    a.pageId === b.pageId &&
    a.peekPageId === b.peekPageId &&
    a.peekMode === b.peekMode
  );
}

interface HistoryState {
  entries: NavLocation[];
  index: number;
}

/** `startLocation` is where the app opens when its address names no page or view. */
export function useNavigationHistory(defaultPageId: string, startLocation?: NavLocation | null) {
  const [history, setHistory] = useState<HistoryState>(() => {
    const initial =
      startLocation ??
      parseLocationFromUrl(
        typeof window !== 'undefined' ? window.location.search : '',
        defaultPageId,
      );
    return { entries: [initial], index: 0 };
  });

  const current = history.entries[history.index]!;

  const syncUrl = useCallback(
    (loc: NavLocation, mode: 'push' | 'replace') => {
      if (typeof window === 'undefined') return;
      const nextUrl = serializeLocationToUrl(loc, defaultPageId);
      const currentFull = `${window.location.pathname}${window.location.search}`;
      const targetFull = nextUrl.startsWith('?')
        ? `${window.location.pathname}${nextUrl}`
        : nextUrl;
      if (currentFull === targetFull) return;
      if (mode === 'push') {
        window.history.pushState(loc, '', targetFull);
      } else {
        window.history.replaceState(loc, '', targetFull);
      }
    },
    [defaultPageId],
  );

  // Put the start page in the address, so leaving it adds a step that Back and reload can use.
  const startLocationRef = useRef(startLocation);
  useEffect(() => {
    const start = startLocationRef.current;
    startLocationRef.current = null;
    if (start) syncUrl(start, 'replace');
  }, [syncUrl]);

  const navigate = useCallback(
    (patch: Partial<NavLocation>, options?: { replace?: boolean }) => {
      setHistory((prev) => {
        const cur = prev.entries[prev.index]!;
        const next: NavLocation = {
          view: patch.view ?? cur.view,
          pageId: patch.pageId ?? cur.pageId,
          peekPageId: patch.peekPageId !== undefined ? patch.peekPageId : cur.peekPageId,
          peekMode: patch.peekMode ?? cur.peekMode,
        };
        if (next.peekMode === 'full') {
          next.peekPageId = null;
        }
        if (sameLocation(cur, next)) return prev;

        if (options?.replace) {
          const updated = prev.entries.slice();
          updated[prev.index] = next;
          syncUrl(next, 'replace');
          return { entries: updated, index: prev.index };
        }

        const truncated = prev.entries.slice(0, prev.index + 1);
        truncated.push(next);
        syncUrl(next, 'push');
        return { entries: truncated, index: truncated.length - 1 };
      });
    },
    [syncUrl],
  );

  const goBack = useCallback(() => {
    setHistory((prev) => {
      if (prev.index <= 0) return prev;
      const nextIndex = prev.index - 1;
      const target = prev.entries[nextIndex]!;
      syncUrl(target, 'replace');
      return { ...prev, index: nextIndex };
    });
  }, [syncUrl]);

  const goForward = useCallback(() => {
    setHistory((prev) => {
      if (prev.index >= prev.entries.length - 1) return prev;
      const nextIndex = prev.index + 1;
      const target = prev.entries[nextIndex]!;
      syncUrl(target, 'replace');
      return { ...prev, index: nextIndex };
    });
  }, [syncUrl]);

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseLocationFromUrl(
        window.location.search,
        defaultPageId,
        window.location.pathname,
      );
      setHistory((prev) => {
        const cur = prev.entries[prev.index]!;
        if (sameLocation(cur, parsed)) return prev;
        const truncated = prev.entries.slice(0, prev.index + 1);
        truncated.push(parsed);
        return { entries: truncated, index: truncated.length - 1 };
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [defaultPageId]);

  return {
    current,
    canGoBack: history.index > 0,
    canGoForward: history.index < history.entries.length - 1,
    navigate,
    goBack,
    goForward,
  };
}
