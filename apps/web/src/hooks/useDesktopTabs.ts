import { useCallback, useEffect, useReducer } from 'react';
import type { NavLocation } from '../types/workspace';

export interface DesktopTab {
  id: string;
  title: string;
  icon: string | null;
  location: NavLocation;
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

export function createInitialDesktopTabsState(
  initialLocation: NavLocation,
  initialTitle: string,
  initialIcon: string | null,
): DesktopTabsState {
  const firstTab: DesktopTab = {
    id: createDesktopTabId(),
    title: initialTitle || 'New page',
    icon: initialIcon,
    location: initialLocation,
  };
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
      const nextTabs = [...state.tabs, action.tab];
      return {
        ...state,
        tabs: nextTabs,
        activeTabId: action.background ? state.activeTabId : action.tab.id,
      };
    }

    case 'CLOSE_TAB': {
      const idx = state.tabs.findIndex((t) => t.id === action.tabId);
      if (idx === -1) return state;
      const closing = state.tabs[idx]!;
      const nextClosed = [closing, ...state.closedStack].slice(0, MAX_CLOSED_STACK);

      // Always keep at least one tab open so the workspace never goes blank
      if (state.tabs.length <= 1) {
        const replacement: DesktopTab = {
          id: createDesktopTabId(),
          title: 'Home',
          icon: null,
          location: action.fallbackLocation ?? {
            view: 'home',
            pageId: closing.location.pageId,
            peekPageId: null,
            peekMode: 'full',
          },
        };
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
      const reopened: DesktopTab = {
        ...restored,
        id: state.tabs.some((t) => t.id === restored.id) ? createDesktopTabId() : restored.id,
      };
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
        const nextTitle = action.title || 'New page';
        if (
          sameNavLocation(tab.location, action.location) &&
          tab.title === nextTitle &&
          tab.icon === action.icon
        ) {
          return tab;
        }
        changed = true;
        return {
          ...tab,
          title: nextTitle,
          icon: action.icon,
          location: action.location,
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
      const activeExists = parsed.tabs.some((t) => t.id === parsed.activeTabId);
      return {
        tabs: parsed.tabs,
        activeTabId: activeExists ? parsed.activeTabId : parsed.tabs[0]!.id,
        closedStack: Array.isArray(parsed.closedStack)
          ? parsed.closedStack.slice(0, MAX_CLOSED_STACK)
          : [],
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

  const openTab = useCallback(
    (
      location: NavLocation,
      meta: { title: string; icon?: string | null },
      opts?: { background?: boolean },
    ) => {
      const tab: DesktopTab = {
        id: createDesktopTabId(),
        title: meta.title || 'New page',
        icon: meta.icon ?? null,
        location,
      };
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
    (location: NavLocation, title: string, icon: string | null) => {
      dispatch({ type: 'UPDATE_ACTIVE_LOCATION', location, title, icon });
    },
    [],
  );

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
    canReopenClosedTab: state.closedStack.length > 0,
    openTab,
    closeTab,
    activateTab,
    cycleTab,
    activateTabIndex,
    reopenClosedTab,
    updateActiveLocation,
    syncTabMeta,
    reorderTab,
  };
}
