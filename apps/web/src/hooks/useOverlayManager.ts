import { hasActiveOverlay, type PeekMode } from '@yesson/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SettingsTab } from '../components/SettingsModal';
import { isContentEditableElement, isTextInputElement, matchShortcutEvent } from '../lib/shortcuts';
import { readLastVisitedPageId, resolveStartLocation } from '../lib/start-page';
import type { PageSection } from '../types/page';
import type { PageEditorHandle, UserPreferences } from '../types/workspace';
import { useLocalizedToast } from './useLocalizedToast';
import { useNavigationHistory } from './useNavigationHistory';
import { usePwaInstallPrompt } from './usePwaInstallPrompt';
import { shouldAutoOverlayRightPanel, useResponsiveViewport } from './useResponsiveViewport';

export type RightDrawerKind = 'none' | 'comments' | 'updates' | 'history' | 'local-graph';

export interface BulkExportModalState {
  open: boolean;
  scope: 'workspace' | 'page';
  rootBlockId: string | null;
  rootPageTitle?: string;
}

export interface UseOverlayManagerOptions {
  initialPageId: string;
  prefs: UserPreferences;
  updatePreferences: (patch: Partial<UserPreferences>) => void;
  toggleSidebarCollapsed: () => void;
}

export interface GlobalShortcutsBinding {
  activePageId: string;
  activePageParentId: string | null;
  activePageSection: PageSection;
  activePageTeamspaceId: string | null;
  serverPickerOpen: boolean;
  quickCaptureOpen: boolean;
  primaryEditorHandleRef: React.RefObject<PageEditorHandle | null>;
  secondaryEditorHandleRef: React.RefObject<PageEditorHandle | null>;
  peekEditorHandleRef: React.RefObject<PageEditorHandle | null>;
  onToggleTheme: () => void;
  onCreatePage: (
    parentId: string | null,
    options?: { section?: PageSection; teamspaceId?: string | null },
  ) => void;
  onDuplicatePage: (pageId: string) => void;
  onClearPendingComment: () => void;
}

export function useOverlayManager({
  initialPageId,
  prefs,
  updatePreferences,
  toggleSidebarCollapsed,
}: UseOverlayManagerOptions) {
  const [startLocation] = useState(() =>
    typeof window === 'undefined'
      ? null
      : resolveStartLocation({
          pathname: window.location.pathname,
          search: window.location.search,
          historyState: window.history.state as unknown,
          startPage: prefs.defaultStartPage,
          lastVisitedPageId: readLastVisitedPageId(),
          defaultPageId: initialPageId,
        }),
  );
  const nav = useNavigationHistory(initialPageId, startLocation);
  const activeView = nav.current.view;
  const activePageId = nav.current.pageId;
  const peekPageId = nav.current.peekPageId;
  const peekMode = nav.current.peekMode;

  const { pushToast } = useLocalizedToast();
  const viewport = useResponsiveViewport();
  const pwaInstall = usePwaInstallPrompt();

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const edgeSwipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const [hoverPeekOpen, setHoverPeekOpen] = useState(false);

  useEffect(() => {
    if (!viewport.isMobile && mobileSidebarOpen) {
      setMobileSidebarOpen(false);
    }
  }, [viewport.isMobile, mobileSidebarOpen]);

  const [splitView, setSplitView] = useState(false);
  const [splitRatio, setSplitRatio] = useState(50);
  const [splitResizing, setSplitResizing] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const [secondaryPageId, setSecondaryPageId] = useState<string>('page-2');

  const [activeRightDrawer, setActiveRightDrawer] = useState<RightDrawerKind>('none');
  const [updatesTab, setUpdatesTab] = useState<'updates' | 'analytics'>('updates');
  const [historyFocusSnapshotId, setHistoryFocusSnapshotId] = useState<string | null>(null);
  const localGraphOpen = activeRightDrawer === 'local-graph';
  const commentsOpen = activeRightDrawer === 'comments';
  const updatesOpen = activeRightDrawer === 'updates';
  const historyOpen = activeRightDrawer === 'history';

  const setLocalGraphOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setActiveRightDrawer((cur) => {
      const resolved = typeof next === 'function' ? next(cur === 'local-graph') : next;
      return resolved ? 'local-graph' : cur === 'local-graph' ? 'none' : cur;
    });
  }, []);

  const setCommentsOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setActiveRightDrawer((cur) => {
      const resolved = typeof next === 'function' ? next(cur === 'comments') : next;
      return resolved ? 'comments' : cur === 'comments' ? 'none' : cur;
    });
  }, []);

  const setUpdatesOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setActiveRightDrawer((cur) => {
      const resolved = typeof next === 'function' ? next(cur === 'updates') : next;
      return resolved ? 'updates' : cur === 'updates' ? 'none' : cur;
    });
  }, []);

  const openRightPanelAnalytics = useCallback(() => {
    setUpdatesTab('analytics');
    setActiveRightDrawer('updates');
  }, []);

  const openRightPanelUpdates = useCallback(() => {
    setUpdatesTab('updates');
    setActiveRightDrawer('updates');
  }, []);

  const setHistoryOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setActiveRightDrawer((cur) => {
      const resolved = typeof next === 'function' ? next(cur === 'history') : next;
      if (!resolved) setHistoryFocusSnapshotId(null);
      return resolved ? 'history' : cur === 'history' ? 'none' : cur;
    });
  }, []);

  const openVersionHistoryAt = useCallback((snapshotId?: string | null) => {
    setHistoryFocusSnapshotId(snapshotId ?? null);
    setActiveRightDrawer('history');
  }, []);

  // Enforce mutual exclusion with PageTreeSidebar whenever shrinking to <= 960px
  useEffect(() => {
    if (!viewport.enforcePanelMutualExclusion) return;
    const hasRightSurface =
      activeRightDrawer !== 'none' || Boolean(peekPageId && peekMode !== 'full');
    if (hasRightSurface && !prefs.sidebarCollapsed) {
      updatePreferences({ sidebarCollapsed: true });
    }
    if (hasRightSurface && mobileSidebarOpen) {
      setMobileSidebarOpen(false);
    }
  }, [
    viewport.enforcePanelMutualExclusion,
    activeRightDrawer,
    peekPageId,
    peekMode,
    prefs.sidebarCollapsed,
    mobileSidebarOpen,
    updatePreferences,
  ]);

  const handleToggleSidebarCollapsed = useCallback(() => {
    const willExpand = prefs.sidebarCollapsed;
    if (willExpand && viewport.enforcePanelMutualExclusion) {
      setActiveRightDrawer('none');
      if (peekPageId) {
        nav.navigate({ peekPageId: null, peekMode: 'full' });
      }
    }
    toggleSidebarCollapsed();
  }, [
    nav,
    peekPageId,
    prefs.sidebarCollapsed,
    toggleSidebarCollapsed,
    viewport.enforcePanelMutualExclusion,
  ]);

  const handleExpandSidebarFromTopBar = useCallback(() => {
    if (viewport.enforcePanelMutualExclusion) {
      setActiveRightDrawer('none');
      if (peekPageId) {
        nav.navigate({ peekPageId: null, peekMode: 'full' });
      }
    }
    updatePreferences({ sidebarCollapsed: false });
    setHoverPeekOpen(false);
  }, [nav, peekPageId, updatePreferences, viewport.enforcePanelMutualExclusion]);

  const handleMobileSidebarOpenChange = useCallback(
    (open: boolean) => {
      if (open) {
        setActiveRightDrawer('none');
        if (peekPageId) {
          nav.navigate({ peekPageId: null, peekMode: 'full' });
        }
      }
      setMobileSidebarOpen(open);
    },
    [nav, peekPageId],
  );

  // Auto-overlay right panels whenever remaining editor canvas would fall below 520px or < 1024px
  const sidebarVisible = !viewport.isMobile && !prefs.sidebarCollapsed;
  const effectiveRightPanelWidth = prefs.rightPanelWidth ?? 360;
  const rightPanelAutoOverlay =
    viewport.viewportWidth < 1024 ||
    shouldAutoOverlayRightPanel({
      viewportWidth: viewport.viewportWidth,
      sidebarWidth: prefs.sidebarWidth,
      sidebarVisible,
      panelWidth: effectiveRightPanelWidth,
    });
  const commentsAutoOverlay = rightPanelAutoOverlay;
  const updatesAutoOverlay = rightPanelAutoOverlay;
  const historyAutoOverlay = false;
  const localGraphAutoOverlay = rightPanelAutoOverlay;
  const peekAutoOverlay =
    peekMode === 'center' ||
    shouldAutoOverlayRightPanel({
      viewportWidth: viewport.viewportWidth,
      sidebarWidth: prefs.sidebarWidth,
      sidebarVisible,
      panelWidth: prefs.peekWidth,
    });

  // Modals, popovers, standalone routes
  const [moveModalPageId, setMoveModalPageId] = useState<string | null>(null);
  const [verifyPopoverOpen, setVerifyPopoverOpen] = useState(false);
  const [analyticsPopoverOpen, setAnalyticsPopoverOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('preferences');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInitialQuery, setSearchInitialQuery] = useState<string | undefined>(undefined);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [teamspaceModalOpen, setTeamspaceModalOpen] = useState(false);

  const [bulkExportState, setBulkExportState] = useState<BulkExportModalState>({
    open: false,
    scope: 'workspace',
    rootBlockId: null,
  });

  const [standaloneFormSlug, setStandaloneFormSlug] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('form');
  });

  const [publicRouteSlug, setPublicRouteSlug] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const match = window.location.pathname.match(/^\/public\/([^/?#]+)/);
    if (match?.[1]) return decodeURIComponent(match[1]);
    return new URLSearchParams(window.location.search).get('public');
  });

  const [publicRoutePageId, setPublicRoutePageId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('page_id');
  });

  const [hostingPortalOpen, setHostingPortalOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const p = window.location.pathname;
    if (p === '/hosting' || p.startsWith('/hosting/')) return true;
    return new URLSearchParams(window.location.search).get('hosting') === '1';
  });

  useEffect(() => {
    const onOpenForm = (e: Event) => {
      const detail = (e as CustomEvent<{ shareSlug?: string }>).detail;
      if (!detail?.shareSlug) return;
      const url = new URL(window.location.href);
      url.searchParams.set('form', detail.shareSlug);
      window.history.pushState({}, '', url.toString());
      setStandaloneFormSlug(detail.shareSlug);
    };
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      setStandaloneFormSlug(params.get('form'));
      const match = window.location.pathname.match(/^\/public\/([^/?#]+)/);
      setPublicRouteSlug(match?.[1] ? decodeURIComponent(match[1]) : params.get('public'));
      setPublicRoutePageId(params.get('page_id'));
      const p = window.location.pathname;
      setHostingPortalOpen(
        p === '/hosting' || p.startsWith('/hosting/') || params.get('hosting') === '1',
      );
    };
    window.addEventListener('yesson:open-standalone-form', onOpenForm);
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('yesson:open-standalone-form', onOpenForm);
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  const handleOpenPublicSlug = useCallback((slug: string) => {
    const cleanSlug = slug.trim().toLowerCase();
    const url = new URL(window.location.href);
    url.pathname = `/public/${encodeURIComponent(cleanSlug)}`;
    url.searchParams.delete('page_id');
    window.history.pushState({}, '', url.toString());
    setPublicRouteSlug(cleanSlug);
    setPublicRoutePageId(null);
  }, []);

  const handleExitPublicView = useCallback(() => {
    const url = new URL(window.location.href);
    url.pathname = '/';
    url.searchParams.delete('public');
    url.searchParams.delete('page_id');
    window.history.pushState({}, '', url.toString());
    setPublicRouteSlug(null);
    setPublicRoutePageId(null);
  }, []);

  const handleOpenHostingPortal = useCallback(() => {
    const url = new URL(window.location.href);
    url.pathname = '/hosting';
    url.searchParams.delete('public');
    url.searchParams.delete('form');
    window.history.pushState({}, '', url.toString());
    setHostingPortalOpen(true);
  }, []);

  const handleExitHostingPortal = useCallback(() => {
    const url = new URL(window.location.href);
    url.pathname = '/';
    url.searchParams.delete('hosting');
    window.history.pushState({}, '', url.toString());
    setHostingPortalOpen(false);
  }, []);

  const handleStartSplitResize = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setSplitResizing(true);
    const onMove = (ev: PointerEvent) => {
      const box = splitContainerRef.current?.getBoundingClientRect();
      if (!box || box.width <= 0) return;
      const pct = ((ev.clientX - box.left) / box.width) * 100;
      setSplitRatio(Math.min(75, Math.max(25, Math.round(pct * 10) / 10)));
    };
    const onUp = () => {
      setSplitResizing(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, []);

  const handleOpenPageInPeek = useCallback(
    (pageId: string, mode: Exclude<PeekMode, 'full'>) => {
      if (viewport.enforcePanelMutualExclusion) {
        updatePreferences({ sidebarCollapsed: true });
        setMobileSidebarOpen(false);
      }
      nav.navigate({ peekPageId: pageId, peekMode: mode });
    },
    [nav, updatePreferences, viewport.enforcePanelMutualExclusion],
  );

  return {
    nav,
    activeView,
    activePageId,
    peekPageId,
    peekMode,
    pushToast,
    viewport,
    pwaInstall,
    mobileSidebarOpen,
    setMobileSidebarOpen,
    edgeSwipeStartRef,
    hoverPeekOpen,
    setHoverPeekOpen,
    splitView,
    setSplitView,
    splitRatio,
    splitResizing,
    splitContainerRef,
    handleStartSplitResize,
    secondaryPageId,
    setSecondaryPageId,
    activeRightDrawer,
    setActiveRightDrawer,
    updatesTab,
    setUpdatesTab,
    historyFocusSnapshotId,
    setHistoryFocusSnapshotId,
    openRightPanelAnalytics,
    openRightPanelUpdates,
    openVersionHistoryAt,
    rightPanelAutoOverlay,
    localGraphOpen,
    setLocalGraphOpen,
    commentsOpen,
    setCommentsOpen,
    updatesOpen,
    setUpdatesOpen,
    historyOpen,
    setHistoryOpen,
    commentsAutoOverlay,
    updatesAutoOverlay,
    historyAutoOverlay,
    localGraphAutoOverlay,
    peekAutoOverlay,
    handleToggleSidebarCollapsed,
    handleExpandSidebarFromTopBar,
    handleMobileSidebarOpenChange,
    handleOpenPageInPeek,
    moveModalPageId,
    setMoveModalPageId,
    verifyPopoverOpen,
    setVerifyPopoverOpen,
    analyticsPopoverOpen,
    setAnalyticsPopoverOpen,
    settingsOpen,
    setSettingsOpen,
    settingsInitialTab,
    setSettingsInitialTab,
    searchOpen,
    setSearchOpen,
    searchInitialQuery,
    setSearchInitialQuery,
    templatesOpen,
    setTemplatesOpen,
    shortcutsOpen,
    setShortcutsOpen,
    trashOpen,
    setTrashOpen,
    teamspaceModalOpen,
    setTeamspaceModalOpen,
    bulkExportState,
    setBulkExportState,
    standaloneFormSlug,
    setStandaloneFormSlug,
    publicRouteSlug,
    publicRoutePageId,
    handleOpenPublicSlug,
    handleExitPublicView,
    hostingPortalOpen,
    handleOpenHostingPortal,
    handleExitHostingPortal,
  };
}

export type OverlayManager = ReturnType<typeof useOverlayManager>;

// Centralized Keyboard Shortcut Registry & Context Stack (SDD-02 §2.4, P-M02-04)
export function useGlobalShortcuts(overlay: OverlayManager, binding: GlobalShortcutsBinding) {
  const bindingRef = useRef(binding);
  bindingRef.current = binding;

  const {
    nav,
    peekPageId,
    splitView,
    shortcutsOpen,
    setShortcutsOpen,
    teamspaceModalOpen,
    setTeamspaceModalOpen,
    settingsOpen,
    setSettingsOpen,
    templatesOpen,
    setTemplatesOpen,
    moveModalPageId,
    setMoveModalPageId,
    trashOpen,
    setTrashOpen,
    searchOpen,
    setSearchOpen,
    setSearchInitialQuery,
    commentsOpen,
    setCommentsOpen,
    updatesOpen,
    setUpdatesOpen,
    historyOpen,
    setHistoryOpen,
    localGraphOpen,
    setLocalGraphOpen,
    setHoverPeekOpen,
    handleToggleSidebarCollapsed,
  } = overlay;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const b = bindingRef.current;
      const target = e.target;
      const inTextInput = isTextInputElement(target);
      const inEditor = isContentEditableElement(target);
      const sel = window.getSelection();
      const hasNonCollapsedSelection = Boolean(sel && !sel.isCollapsed);

      const hasOpenModal = Boolean(
        shortcutsOpen ||
        teamspaceModalOpen ||
        settingsOpen ||
        templatesOpen ||
        moveModalPageId !== null ||
        trashOpen ||
        searchOpen ||
        b.serverPickerOpen ||
        b.quickCaptureOpen ||
        hasActiveOverlay(),
      );

      const inSecondarySplitPane =
        splitView &&
        target instanceof Element &&
        target.closest('[data-testid="split-pane-secondary"]') !== null;

      const activeEditorHandle = peekPageId
        ? (b.peekEditorHandleRef.current ?? b.primaryEditorHandleRef.current)
        : inSecondarySplitPane
          ? (b.secondaryEditorHandleRef.current ?? b.primaryEditorHandleRef.current)
          : b.primaryEditorHandleRef.current;

      const hasOpenMenu = Boolean(activeEditorHandle?.hasOpenMenu());

      const matched = matchShortcutEvent(e, {
        hasOpenModal,
        quickSearchOpen: searchOpen,
        hasOpenMenu,
        inTextInput,
        inEditor,
        hasNonCollapsedSelection,
      });

      if (!matched) return;

      if (
        e.defaultPrevented &&
        !hasOpenModal &&
        (matched.id === 'escape_stack' || matched.id === 'duplicate_block')
      ) {
        return;
      }

      switch (matched.id) {
        case 'escape_stack': {
          if (shortcutsOpen) {
            e.preventDefault();
            setShortcutsOpen(false);
          } else if (teamspaceModalOpen) {
            e.preventDefault();
            setTeamspaceModalOpen(false);
          } else if (settingsOpen) {
            e.preventDefault();
            setSettingsOpen(false);
          } else if (templatesOpen) {
            e.preventDefault();
            setTemplatesOpen(false);
          } else if (moveModalPageId !== null) {
            e.preventDefault();
            setMoveModalPageId(null);
          } else if (trashOpen) {
            e.preventDefault();
            setTrashOpen(false);
          } else if (searchOpen) {
            e.preventDefault();
            setSearchOpen(false);
          } else if (activeEditorHandle?.dismissTopOverlay()) {
            e.preventDefault();
          } else if (commentsOpen) {
            e.preventDefault();
            setCommentsOpen(false);
            b.onClearPendingComment();
          } else if (updatesOpen) {
            e.preventDefault();
            setUpdatesOpen(false);
          } else if (historyOpen) {
            e.preventDefault();
            setHistoryOpen(false);
          } else if (localGraphOpen) {
            e.preventDefault();
            setLocalGraphOpen(false);
          } else if (peekPageId) {
            e.preventDefault();
            nav.navigate({ peekPageId: null, peekMode: 'full' });
          }
          return;
        }
        case 'quick_search': {
          e.preventDefault();
          setSearchInitialQuery(undefined);
          setSearchOpen((v) => !v);
          return;
        }
        case 'find_in_page': {
          if (activeEditorHandle) {
            e.preventDefault();
            activeEditorHandle.openFindReplace();
          }
          return;
        }
        case 'inline_link': {
          if (activeEditorHandle?.openInlineLinkPrompt()) {
            e.preventDefault();
          }
          return;
        }
        case 'toggle_sidebar': {
          e.preventDefault();
          handleToggleSidebarCollapsed();
          setHoverPeekOpen(false);
          return;
        }
        case 'toggle_theme': {
          e.preventDefault();
          b.onToggleTheme();
          return;
        }
        case 'nav_back': {
          e.preventDefault();
          nav.goBack();
          return;
        }
        case 'nav_forward': {
          e.preventDefault();
          nav.goForward();
          return;
        }
        case 'go_parent_page': {
          e.preventDefault();
          if (b.activePageParentId) {
            nav.navigate({ view: 'page', pageId: b.activePageParentId });
          }
          return;
        }
        case 'new_page': {
          e.preventDefault();
          b.onCreatePage(null, {
            section: b.activePageSection,
            teamspaceId: b.activePageTeamspaceId,
          });
          return;
        }
        case 'move_to': {
          e.preventDefault();
          setMoveModalPageId(b.activePageId);
          return;
        }
        case 'duplicate_block': {
          e.preventDefault();
          if (inEditor && activeEditorHandle?.duplicateActiveBlock()) {
            return;
          }
          b.onDuplicatePage(b.activePageId);
          return;
        }
        case 'apply_last_color': {
          if (activeEditorHandle?.applyLastColor()) {
            e.preventDefault();
          }
          return;
        }
        case 'toggle_all_toggles': {
          if (activeEditorHandle?.toggleAllToggles()) {
            e.preventDefault();
          }
          return;
        }
        case 'shortcuts_help': {
          e.preventDefault();
          setShortcutsOpen(true);
          return;
        }
        case 'turn_text':
        case 'turn_h1':
        case 'turn_h2':
        case 'turn_h3':
        case 'turn_todo':
        case 'turn_bullet':
        case 'turn_ordered':
        case 'turn_toggle':
        case 'turn_code':
        case 'turn_page': {
          if (activeEditorHandle?.turnActiveBlockInto(matched.target)) {
            e.preventDefault();
          }
          return;
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    commentsOpen,
    handleToggleSidebarCollapsed,
    historyOpen,
    localGraphOpen,
    moveModalPageId,
    nav,
    peekPageId,
    searchOpen,
    setCommentsOpen,
    setHistoryOpen,
    setHoverPeekOpen,
    setLocalGraphOpen,
    setMoveModalPageId,
    setSearchInitialQuery,
    setSearchOpen,
    setSettingsOpen,
    setShortcutsOpen,
    setTeamspaceModalOpen,
    setTemplatesOpen,
    setTrashOpen,
    setUpdatesOpen,
    settingsOpen,
    shortcutsOpen,
    splitView,
    teamspaceModalOpen,
    templatesOpen,
    trashOpen,
    updatesOpen,
  ]);
}
