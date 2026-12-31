// @vitest-environment happy-dom
import { Y } from '@yesson/editor';
import { act, createElement, StrictMode, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NewTabView } from '../components/NewTabView';
import type * as DesktopBridgeModule from '../lib/desktop-bridge';
import { DEFAULT_DESKTOP_CONFIG } from '../lib/desktop-bridge';
import { DEFAULT_PAGE_SETTINGS, type WorkspacePageRecord } from '../types/page';
import type { NavLocation } from '../types/workspace';
import { type DesktopIntegration, useDesktopIntegration } from './useDesktopIntegration';
import {
  createDesktopTab,
  createInitialDesktopTabsState,
  desktopTabsReducer,
} from './useDesktopTabs';

const bridgeMocks = vi.hoisted(() => ({
  appGetPlatformInfo: vi.fn(),
  desktopTakePendingDeepLink: vi.fn(),
  ensureNativeConfigHydrated: vi.fn(),
  isAndroidTauri: vi.fn(() => false),
  isDesktopTauri: vi.fn(() => true),
  isNativeTauriApp: vi.fn(() => true),
  listenDesktopEvent: vi.fn(async () => () => {}),
  listenDesktopUpdateProgress: vi.fn(async () => () => {}),
}));

vi.mock('../lib/desktop-bridge', async (importOriginal) => {
  const actual = await importOriginal<typeof DesktopBridgeModule>();
  return {
    ...actual,
    appGetPlatformInfo: bridgeMocks.appGetPlatformInfo,
    desktopTakePendingDeepLink: bridgeMocks.desktopTakePendingDeepLink,
    ensureNativeConfigHydrated: bridgeMocks.ensureNativeConfigHydrated,
    isAndroidTauri: bridgeMocks.isAndroidTauri,
    isDesktopTauri: bridgeMocks.isDesktopTauri,
    isNativeTauriApp: bridgeMocks.isNativeTauriApp,
    listenDesktopEvent: bridgeMocks.listenDesktopEvent,
    listenDesktopUpdateProgress: bridgeMocks.listenDesktopUpdateProgress,
  };
});

function makePage(id: string, title: string): WorkspacePageRecord {
  return {
    id,
    title,
    icon: null,
    cover: null,
    parentId: null,
    section: 'private',
    sortOrder: 0,
    settings: { ...DEFAULT_PAGE_SETTINGS },
    isLocked: false,
    deletedAt: null,
    createdAt: '2026-12-31T00:00:00.000Z',
    updatedAt: '2026-12-31T00:00:00.000Z',
  };
}

describe('P-M21-02 Desktop Tabs — Per-Tab History, Race Fix & NewTabView', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    (globalThis as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true;
    window.sessionStorage?.clear?.();
    window.localStorage?.clear?.();
    container = document.createElement('div');
    document.body.appendChild(container);
    bridgeMocks.ensureNativeConfigHydrated.mockResolvedValue({
      ...DEFAULT_DESKTOP_CONFIG,
      autoCheckUpdates: false,
    });
    bridgeMocks.appGetPlatformInfo.mockResolvedValue({
      platform: 'windows',
      version: '2.1.7',
      canAutoUpdate: true,
    });
    bridgeMocks.desktopTakePendingDeepLink.mockResolvedValue(null);
    bridgeMocks.listenDesktopEvent.mockResolvedValue(() => {});
    bridgeMocks.listenDesktopUpdateProgress.mockResolvedValue(() => {});
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container?.remove();
    vi.clearAllMocks();
  });

  it('maintains strictly isolated Back/Forward history stacks per tab and reorders cleanly', () => {
    const locA: NavLocation = {
      view: 'page',
      pageId: 'page-a',
      peekPageId: null,
      peekMode: 'full',
    };
    const locB: NavLocation = {
      view: 'page',
      pageId: 'page-b',
      peekPageId: null,
      peekMode: 'full',
    };
    const locNew: NavLocation = {
      view: 'new_tab',
      pageId: 'page-b',
      peekPageId: null,
      peekMode: 'full',
    };
    const locC: NavLocation = {
      view: 'page',
      pageId: 'page-c',
      peekPageId: null,
      peekMode: 'full',
    };

    let state = createInitialDesktopTabsState(locA, 'Page A', null);
    const tab1Id = state.activeTabId;

    // Tab 1 navigates Page A -> Page B
    state = desktopTabsReducer(state, {
      type: 'UPDATE_ACTIVE_LOCATION',
      location: locB,
      title: 'Page B',
      icon: null,
    });
    expect(state.tabs[0]!.history).toHaveLength(2);
    expect(state.tabs[0]!.historyIndex).toBe(1);

    // Open Tab 2 as New Tab -> replace New Tab with Page C
    const tab2 = createDesktopTab(locNew, { title: 'New tab' });
    state = desktopTabsReducer(state, { type: 'OPEN_TAB', tab: tab2 });
    expect(state.activeTabId).toBe(tab2.id);
    expect(state.tabs[1]!.location.view).toBe('new_tab');

    state = desktopTabsReducer(state, {
      type: 'UPDATE_ACTIVE_LOCATION',
      location: locC,
      title: 'Page C',
      icon: null,
    });
    // Replacing new_tab with Page C keeps historyIndex at 0 (cannot go back into Tab 1!)
    expect(state.tabs[1]!.historyIndex).toBe(0);
    state = desktopTabsReducer(state, { type: 'GO_BACK_ACTIVE_TAB' });
    expect(state.tabs[1]!.location.pageId).toBe('page-c');

    // Switch back to Tab 1 -> Back goes to Page A, Forward returns to Page B
    state = desktopTabsReducer(state, { type: 'ACTIVATE_TAB', tabId: tab1Id });
    state = desktopTabsReducer(state, { type: 'GO_BACK_ACTIVE_TAB' });
    expect(state.tabs[0]!.location.pageId).toBe('page-a');
    state = desktopTabsReducer(state, { type: 'GO_FORWARD_ACTIVE_TAB' });
    expect(state.tabs[0]!.location.pageId).toBe('page-b');

    // Reorder Tab 2 before Tab 1
    state = desktopTabsReducer(state, { type: 'REORDER_TAB', fromIndex: 1, toIndex: 0 });
    expect(state.tabs.map((t) => t.id)).toEqual([tab2.id, tab1Id]);
  });

  it('does NOT clobber a newly opened tab back into the stale previous page under StrictMode', async () => {
    const page1 = makePage('page-1', 'Roadmap');
    const page2 = makePage('page-2', 'Architecture');
    let latestDesktop: DesktopIntegration | null = null;
    let latestNav: NavLocation | null = null;

    function Harness() {
      const [navCurrent, setNavCurrent] = useState<NavLocation>({
        view: 'page',
        pageId: 'page-1',
        peekPageId: null,
        peekMode: 'full',
      });
      latestNav = navCurrent;
      const activePage = navCurrent.pageId === 'page-2' ? page2 : page1;
      const desktop = useDesktopIntegration({
        activeView: navCurrent.view,
        activePage,
        activePages: [page1, page2],
        activeWorkspaceId: 'local-workspace',
        currentUserId: 'local-user',
        navCurrent,
        onNavigate: (patch) => {
          setNavCurrent((prev) => ({ ...prev, ...patch }));
        },
        getYDocForPage: () => new Y.Doc(),
        onCreatePage: () => 'page-3',
        onJumpToPageAndBlock: () => {},
        setJumpBlockNonce: () => {},
        setSearchOpen: () => {},
        setSearchInitialQuery: () => {},
        workspaceNotifications: [],
        setNotifications: () => {},
        loadStatus: async () => {},
        reloadWorkspaceAdapter: async () => {},
        refreshAuthSession: async () => {},
        setHealth: () => {},
        setMeta: () => {},
        setStatusError: () => {},
        pushToast: () => {},
      });
      latestDesktop = desktop;
      return null;
    }

    await act(async () => {
      root = createRoot(container);
      root.render(createElement(StrictMode, null, createElement(Harness)));
    });

    expect(document.documentElement.dataset.desktopShell).toBe('true');
    expect(latestDesktop!.desktopTabList).toHaveLength(1);
    expect(latestDesktop!.desktopTabList[0]!.location.view).toBe('page');

    // Open New Tab (+ button / Ctrl+T) — must stay on view: 'new_tab', NOT revert to 'page'!
    await act(async () => {
      latestDesktop!.openDesktopNewTab();
    });

    expect(latestDesktop!.desktopTabList).toHaveLength(2);
    expect(latestNav!.view).toBe('new_tab');
    expect(latestDesktop!.desktopTabList[1]!.location.view).toBe('new_tab');
    expect(latestDesktop!.desktopTabList[1]!.title).toBe('New tab');
    // Original tab remains untouched on Page 1
    expect(latestDesktop!.desktopTabList[0]!.location.view).toBe('page');
    expect(latestDesktop!.desktopTabList[0]!.location.pageId).toBe('page-1');
  });

  it('renders NewTabView with Creation/Search controls and toggleable live preview pane', async () => {
    const page1 = makePage('page-1', 'Design Spec');
    const onSelectPage = vi.fn();
    const onCreatePage = vi.fn();

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(NewTabView, {
          pages: [page1],
          teamspaces: [],
          getPagePlainText: () => 'Calm Notion desktop parity layout',
          onSelectPage,
          onCreatePage,
          onOpenTemplates: vi.fn(),
        }),
      );
    });

    expect(container.querySelector('[data-testid="new-tab-search-input"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="new-tab-preview-pane"]')).toBeTruthy();
    expect(container.textContent).toContain('New page');
    expect(container.textContent).toContain('Design Spec');

    // Toggle preview pane off
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="new-tab-toggle-preview"]')?.click();
    });
    expect(container.querySelector('[data-testid="new-tab-preview-pane"]')).toBeNull();

    // Clicking New page invokes onCreatePage
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="new-tab-item-new_page"]')?.click();
    });
    expect(onCreatePage).toHaveBeenCalledTimes(1);
  });
});
