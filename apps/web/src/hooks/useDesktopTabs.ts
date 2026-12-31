import { useCallback, useEffect, useReducer } from 'react';
import type { NavLocation } from '../types/workspace';

export interface DesktopTab {
  id: string;
  title: string;
  icon: string | null;
  location: NavLocation;
  history: NavLocation[];
  historyIndex: number;
}

export interface DesktopTabsState {
  tabs: DesktopTab[];
  activeTabId: string;
  closedStack: DesktopTab[];
}

export type DesktopTabsAction =
  | {
      type: 'OPEN_TAB';
      tab: DesktopTab;
      background?: boolean;
    }
  | {
      type: 'CLOSE_TAB';
      tabId: string;
      fallbackLocation?: NavLocation;
    }
  | {
      type: 'ACTIVATE_TAB';
      tabId: string;
    }
  | {
      type: 'CYCLE_TAB';
      delta: 1 | -1;
    }
  | {
      type: 'ACTIVATE_INDEX';
      index: number;
    }
  | {
      type: 'REOPEN_CLOSED_TAB';
    }
  | {
      type: 'UPDATE_ACTIVE_LOCATION';
      location: NavLocation;
      title: string;
      icon: string | null;
      replace?: boolean;
    }
  | {
      type: 'GO_BACK_ACTIVE_TAB';
    }
  | {
      type: 'GO_FORWARD_ACTIVE_TAB';
    }
  | {
      type: 'SYNC_TAB_META';
      pageTitles: Record<string, { title: string; icon: string | null }>;
    }
  | {
      type: 'REORDER_TAB';
      fromIndex: number;
      toIndex: number;
    };

const MAX_CLOSED_STACK = 20;
const MAX_TAB_HISTORY = 50;
const SESSION_STORAGE_KEY = 'yesson.desktop.tabs.v1';

let tabCounter = 1;
export function createDesktopTabId(): string {
  tabCounter += 1;
  return `tab-${Date.now().toString(36)}-${tabCounter.toString(36)}`;
}

export function sameNavLocation(a: NavLocation, b: NavLocation): boolean {
  return (
    a.view === b.view &&
    a.pageId === b.pageId &&
    a.peekPageId === b.peekPageId &&
    a.peekMode === b.peekMode
  );
}

export function normalizeDesktopTab(
  raw: Partial<DesktopTab> & { location: NavLocation },
): DesktopTab {
  const history =
    Array.isArray(raw.history) && raw.history.length > 0 ? raw.history : [raw.location];
  const rawIdx = typeof raw.historyIndex === 'number' ? raw.historyIndex : history.length - 1;
  const historyIndex = Math.max(0, Math.min(rawIdx, history.length - 1));
  return {
    id: typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : createDesktopTabId(),
    title: raw.title || (raw.location.view === 'new_tab' ? 'New tab' : 'New page'),
    icon: raw.icon ?? null,
    location: history[historyIndex] ?? raw.location,
    history,
    historyIndex,
  };
}

export function createDesktopTab(
  location: NavLocation,
  meta: { title: string; icon?: string | null },
): DesktopTab {
  return {
    id: createDesktopTabId(),
    title: meta.title || (location.view === 'new_tab' ? 'New tab' : 'New page'),
    icon: meta.icon ?? null,
    location,
    history: [location],
    historyIndex: 0,
  };
}

export function createInitialDesktopTabsState(
  initialLocation: NavLocation,
  initialTitle: string,
  initialIcon: string | null,
): DesktopTabsState {
  const firstTab = createDesktopTab(initialLocation, {
    title: initialTitle || 'New page',
    icon: initialIcon,
  });
  return {
    tabs: [firstTab],
    activeTabId: firstTab.id,
    closedStack: [],
  };
}

export function desktopTabsReducer(
  state: DesktopTabsState,
  action: DesktopTabsAction,
): DesktopTabsState {
  switch (action.type) {
    case 'OPEN_TAB': {
      const normalized = normalizeDesktopTab(action.tab);
      const nextTabs = [...state.tabs, normalized];
      return {
        ...state,
        tabs: nextTabs,
        activeTabId: action.background ? state.activeTabId : normalized.id,
      };
    }

    case 'CLOSE_TAB': {
      const idx = state.tabs.findIndex((t) => t.id === action.tabId);
      if (idx === -1) return state;
      const closing = state.tabs[idx]!;
      const nextClosed = [closing, ...state.closedStack].slice(0, MAX_CLOSED_STACK);

      // Always keep at least one tab open so the workspace never goes blank
      if (state.tabs.length <= 1) {
        const fallbackLoc: NavLocation = action.fallbackLocation ?? {
          view: 'new_tab',
          pageId: closing.location.pageId,
          peekPageId: null,
          peekMode: 'full',
        };
        const replacement = createDesktopTab(fallbackLoc, {
          title: fallbackLoc.view === 'new_tab' ? 'New tab' : 'Home',
          icon: null,
        });
        return {
          tabs: [replacement],
          activeTabId: replacement.id,
          closedStack: nextClosed,
        };
      }

      const nextTabs = state.tabs.filter((t) => t.id !== action.tabId);
      let nextActiveId = state.activeTabId;
      if (state.activeTabId === action.tabId) {
        const fallbackIdx = Math.min(idx, nextTabs.length - 1);
        nextActiveId = nextTabs[fallbackIdx]!.id;
      }

      return {
        tabs: nextTabs,
        activeTabId: nextActiveId,
        closedStack: nextClosed,
      };
    }

    case 'ACTIVATE_TAB': {
      if (state.activeTabId === action.tabId) return state;
      if (!state.tabs.some((t) => t.id === action.tabId)) return state;
      return { ...state, activeTabId: action.tabId };
    }

    case 'CYCLE_TAB': {
      if (state.tabs.length <= 1) return state;
      const curIdx = state.tabs.findIndex((t) => t.id === state.activeTabId);
      const safeIdx = curIdx === -1 ? 0 : curIdx;
      const nextIdx = (safeIdx + action.delta + state.tabs.length) % state.tabs.length;
      const target = state.tabs[nextIdx];
      if (!target) return state;
      return { ...state, activeTabId: target.id };
    }

    case 'ACTIVATE_INDEX': {
      if (state.tabs.length === 0) return state;
      const clamped = Math.max(0, Math.min(action.index, state.tabs.length - 1));
      const target = state.tabs[clamped];
      if (!target || target.id === state.activeTabId) return state;
      return { ...state, activeTabId: target.id };
    }

    case 'REOPEN_CLOSED_TAB': {
      const [restored, ...rest] = state.closedStack;
      if (!restored) return state;
      const reopened = normalizeDesktopTab({
        ...restored,
        id: state.tabs.some((t) => t.id === restored.id) ? createDesktopTabId() : restored.id,
      });
      return {
        tabs: [...state.tabs, reopened],
        activeTabId: reopened.id,
        closedStack: rest,
      };
    }

    case 'UPDATE_ACTIVE_LOCATION': {
      let changed = false;
      const nextTabs = state.tabs.map((tab) => {
        if (tab.id !== state.activeTabId) return tab;
        const nextTitle =
          action.title || (action.location.view === 'new_tab' ? 'New tab' : 'New page');
        const locSame = sameNavLocation(tab.location, action.location);
        if (locSame && tab.title === nextTitle && tab.icon === action.icon) {
          return tab;
        }
        changed = true;
        if (locSame) {
          return {
            ...tab,
            title: nextTitle,
            icon: action.icon,
          };
        }
        const safeHistory = tab.history.length > 0 ? tab.history : [tab.location];
        const safeIdx = Math.max(0, Math.min(tab.historyIndex, safeHistory.length - 1));
        if (action.replace || tab.location.view === 'new_tab') {
          const nextHistory = safeHistory.slice();
          nextHistory[safeIdx] = action.location;
          return {
            ...tab,
            title: nextTitle,
            icon: action.icon,
            location: action.location,
            history: nextHistory,
            historyIndex: safeIdx,
          };
        }
        const truncated = safeHistory.slice(0, safeIdx + 1);
        truncated.push(action.location);
        const bounded =
          truncated.length > MAX_TAB_HISTORY
            ? truncated.slice(truncated.length - MAX_TAB_HISTORY)
            : truncated;
        return {
          ...tab,
          title: nextTitle,
          icon: action.icon,
          location: action.location,
          history: bounded,
          historyIndex: bounded.length - 1,
        };
      });
      return changed ? { ...state, tabs: nextTabs } : state;
    }

    case 'GO_BACK_ACTIVE_TAB': {
      let changed = false;
      const nextTabs = state.tabs.map((tab) => {
        if (tab.id !== state.activeTabId) return tab;
        if (tab.historyIndex <= 0) return tab;
        const nextIdx = tab.historyIndex - 1;
        const nextLoc = tab.history[nextIdx];
        if (!nextLoc) return tab;
        changed = true;
        return {
          ...tab,
          location: nextLoc,
          historyIndex: nextIdx,
          title:
            nextLoc.view === 'home'
              ? 'Home'
              : nextLoc.view === 'inbox'
                ? 'Inbox'
                : nextLoc.view === 'graph'
                  ? 'Graph'
                  : nextLoc.view === 'new_tab'
                    ? 'New tab'
                    : tab.title,
        };
      });
      return changed ? { ...state, tabs: nextTabs } : state;
    }

    case 'GO_FORWARD_ACTIVE_TAB': {
      let changed = false;
      const nextTabs = state.tabs.map((tab) => {
        if (tab.id !== state.activeTabId) return tab;
        if (tab.historyIndex >= tab.history.length - 1) return tab;
        const nextIdx = tab.historyIndex + 1;
        const nextLoc = tab.history[nextIdx];
        if (!nextLoc) return tab;
        changed = true;
        return {
          ...tab,
          location: nextLoc,
          historyIndex: nextIdx,
          title:
            nextLoc.view === 'home'
              ? 'Home'
              : nextLoc.view === 'inbox'
                ? 'Inbox'
                : nextLoc.view === 'graph'
                  ? 'Graph'
                  : nextLoc.view === 'new_tab'
                    ? 'New tab'
                    : tab.title,
        };
      });
      return changed ? { ...state, tabs: nextTabs } : state;
    }

    case 'SYNC_TAB_META': {
      let changed = false;
      const nextTabs = state.tabs.map((tab) => {
        if (tab.location.view !== 'page') return tab;
        const meta = action.pageTitles[tab.location.pageId];
        if (!meta) return tab;
        const nextTitle = meta.title || 'New page';
        if (tab.title === nextTitle && tab.icon === meta.icon) return tab;
        changed = true;
        return { ...tab, title: nextTitle, icon: meta.icon };
      });
      return changed ? { ...state, tabs: nextTabs } : state;
    }

    case 'REORDER_TAB': {
      const { fromIndex, toIndex } = action;
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= state.tabs.length ||
        toIndex >= state.tabs.length
      ) {
        return state;
      }
      const nextTabs = state.tabs.slice();
      const [moved] = nextTabs.splice(fromIndex, 1);
      if (!moved) return state;
      nextTabs.splice(toIndex, 0, moved);
      return { ...state, tabs: nextTabs };
    }

    default:
      return state;
  }
}

function loadPersistedTabs(
  fallbackLocation: NavLocation,
  fallbackTitle: string,
  fallbackIcon: string | null,
): DesktopTabsState {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return createInitialDesktopTabsState(fallbackLocation, fallbackTitle, fallbackIcon);
    }
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return createInitialDesktopTabsState(fallbackLocation, fallbackTitle, fallbackIcon);
    }
    const parsed = JSON.parse(raw) as Partial<DesktopTabsState>;
    if (
      Array.isArray(parsed.tabs) &&
      parsed.tabs.length > 0 &&
      typeof parsed.activeTabId === 'string'
    ) {
      const tabs = parsed.tabs
        .filter((t): t is DesktopTab => Boolean(t && t.location))
        .map((t) => normalizeDesktopTab(t));
      if (tabs.length === 0) {
        return createInitialDesktopTabsState(fallbackLocation, fallbackTitle, fallbackIcon);
      }
      const activeExists = tabs.some((t) => t.id === parsed.activeTabId);
      const closedStack = Array.isArray(parsed.closedStack)
        ? parsed.closedStack
            .filter((t): t is DesktopTab => Boolean(t && t.location))
            .slice(0, MAX_CLOSED_STACK)
            .map((t) => normalizeDesktopTab(t))
        : [];
      return {
        tabs,
        activeTabId: activeExists ? parsed.activeTabId : tabs[0]!.id,
        closedStack,
      };
    }
  } catch {
    // ignore storage errors
  }
  return createInitialDesktopTabsState(fallbackLocation, fallbackTitle, fallbackIcon);
}

export function useDesktopTabs(options: {
  enabled: boolean;
  initialLocation: NavLocation;
  initialTitle: string;
  initialIcon: string | null;
}) {
  const { enabled, initialLocation, initialTitle, initialIcon } = options;

  const [state, dispatch] = useReducer(desktopTabsReducer, undefined, () =>
    loadPersistedTabs(initialLocation, initialTitle, initialIcon),
  );

  useEffect(() => {
    if (!enabled) return;
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(state));
      }
    } catch {
      // ignore storage errors
    }
  }, [enabled, state]);

  const activeTab = state.tabs.find((t) => t.id === state.activeTabId) ?? state.tabs[0]!;
  const canGoBack = activeTab.historyIndex > 0;
  const canGoForward = activeTab.historyIndex < activeTab.history.length - 1;

  const openTab = useCallback(
    (
      location: NavLocation,
      meta: { title: string; icon?: string | null },
      opts?: { background?: boolean },
    ) => {
      const tab = createDesktopTab(location, meta);
      dispatch({
        type: 'OPEN_TAB',
        tab,
        ...(opts?.background !== undefined ? { background: opts.background } : {}),
      });
      return tab;
    },
    [],
  );

  const closeTab = useCallback((tabId: string, fallbackLocation?: NavLocation) => {
    dispatch({
      type: 'CLOSE_TAB',
      tabId,
      ...(fallbackLocation ? { fallbackLocation } : {}),
    });
  }, []);

  const activateTab = useCallback((tabId: string) => {
    dispatch({ type: 'ACTIVATE_TAB', tabId });
  }, []);

  const cycleTab = useCallback((delta: 1 | -1) => {
    dispatch({ type: 'CYCLE_TAB', delta });
  }, []);

  const activateTabIndex = useCallback((index: number) => {
    dispatch({ type: 'ACTIVATE_INDEX', index });
  }, []);

  const reopenClosedTab = useCallback(() => {
    dispatch({ type: 'REOPEN_CLOSED_TAB' });
  }, []);

  const updateActiveLocation = useCallback(
    (location: NavLocation, title: string, icon: string | null, replace?: boolean) => {
      dispatch({
        type: 'UPDATE_ACTIVE_LOCATION',
        location,
        title,
        icon,
        ...(replace !== undefined ? { replace } : {}),
      });
    },
    [],
  );

  const goBackActiveTab = useCallback(() => {
    dispatch({ type: 'GO_BACK_ACTIVE_TAB' });
  }, []);

  const goForwardActiveTab = useCallback(() => {
    dispatch({ type: 'GO_FORWARD_ACTIVE_TAB' });
  }, []);

  const syncTabMeta = useCallback(
    (pageTitles: Record<string, { title: string; icon: string | null }>) => {
      dispatch({ type: 'SYNC_TAB_META', pageTitles });
    },
    [],
  );

  const reorderTab = useCallback((fromIndex: number, toIndex: number) => {
    dispatch({ type: 'REORDER_TAB', fromIndex, toIndex });
  }, []);

  return {
    tabs: state.tabs,
    activeTabId: state.activeTabId,
    activeTab,
    canGoBack,
    canGoForward,
    canReopenClosedTab: state.closedStack.length > 0,
    openTab,
    closeTab,
    activateTab,
    cycleTab,
    activateTabIndex,
    reopenClosedTab,
    updateActiveLocation,
    goBackActiveTab,
    goForwardActiveTab,
    syncTabMeta,
    reorderTab,
  };
}
