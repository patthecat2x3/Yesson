import {
  createUuidV7,
  HealthResponseSchema,
  isUuidV7,
  MetaResponseSchema,
  type HealthResponse,
  type MetaResponse,
  type PageVerification,
  type SystemTemplateId,
  type TeamspaceSecurityPolicy,
  type VerificationPreset,
  type WorkspaceSecurityPolicy,
} from '@yesson/contracts';
import {
  type CollaboratorPresence,
  createYessonSchema,
  docToMarkdown,
  type JSONContent,
  pickCollaboratorColor,
  populateYDocFromJson,
  type PresenceUser,
  readProseMirrorDocFromYDoc,
  SyncedBlockRegistry,
  Y,
} from '@yesson/editor';
import { hasActiveOverlay, type PeekMode, useToast } from '@yesson/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GraphView } from './components/GraphView';
import { CommentsSidebarPanel } from './components/CommentsPanel';
import { HomeView } from './components/HomeView';
import { InboxView } from './components/InboxView';
import { PageEditor } from './components/PageEditor';
import { PageTreeSidebar } from './components/PageTreeSidebar';
import { PeekOverlay } from './components/PeekOverlay';
import { QuickSearchModal } from './components/QuickSearchModal';
import { SettingsModal, type SettingsTab } from './components/SettingsModal';
import { ShareMenu, type ShareInvitePayload } from './components/ShareMenu';
import { TemplatesModal } from './components/ShellViews';
import { ShortcutsModal } from './components/ShortcutsModal';
import { TopBar } from './components/TopBar';
import { UpdatesDrawer } from './components/UpdatesDrawer';
import { WikiVerificationPopover } from './components/WikiVerificationPopover';
import { PublicPageView } from './components/PublicPageView';
import { BulkExportModal } from './components/BulkExportModal';
import { DesktopTabBar } from './components/DesktopTabBar';
import { MobileBottomNav } from './components/MobileBottomNav';
import { PwaInstallBanner } from './components/PwaInstallBanner';
import { QuickCaptureModal } from './components/QuickCaptureModal';
import { ServerPickerModal } from './components/ServerPickerModal';
import { useDesktopTabs } from './hooks/useDesktopTabs';
import { usePwaInstallPrompt } from './hooks/usePwaInstallPrompt';
import { shouldAutoOverlayRightPanel, useResponsiveViewport } from './hooks/useResponsiveViewport';
import { parseYessonDeepLink } from './lib/deep-link';
import {
  DEFAULT_DESKTOP_CONFIG,
  type DesktopConfig,
  desktopGetConfig,
  desktopSaveConfig,
  desktopSendNotification,
  desktopTakePendingDeepLink,
  desktopUpdateShortcuts,
  isDesktopApp,
  listenDesktopEvent,
} from './lib/desktop-bridge';
import {
  getConfiguredServerOrigin,
  getServerRootUrl,
  setConfiguredServerOrigin,
} from './lib/server-config';
import {
  type LocalPublishedPageRecord,
  exportSinglePagePdfApi,
  loadLocalPublishedPages,
  publishOrUpdatePageApi,
  saveLocalPublishedPages,
  slugifyForPublicUrl,
  unpublishPageApi,
} from './lib/publish';
import { DatabaseViewContainer } from './features/databases/DatabaseViewContainer';
import { useDatabaseStore } from './features/databases/store';
import type { DatabasePeekPreference } from './features/databases/types';
import { seedRowYDocIfEmpty } from './features/databases/ydoc-seed';
import {
  FormSubmissionRunner,
  loadSharedFormFromStorage,
} from './features/databases/views/FormView';
import { useNavigationHistory } from './hooks/useNavigationHistory';
import { useNetworkStatus } from './hooks/useNetworkStatus';
import {
  countPageDescendants,
  getOfflinePins,
  loadNavTreeCache,
  type OfflinePagePin,
  removeOfflinePin,
  resolveEffectiveOfflinePageIds,
  saveDatabaseSliceCache,
  saveNavTreeCache,
  setOfflinePin,
} from './lib/offline-cache';
import { OfflineYjsManager } from './lib/offline-yjs';

const CACHED_YESSON_SCHEMA = createYessonSchema();
import { useUserPreferences } from './hooks/useUserPreferences';
import {
  buildWorkspaceLinkIndex,
  getBacklinksForPage,
  propagatePageRenameToYDocs,
} from './lib/link-graph';
import { getRealtimeWsUrl, usePageRealtime } from './lib/realtime';
import {
  createDefaultWorkspaceSecurityPolicy,
  getWorkspaceSecurityPolicy,
  resolveClientEffectiveSecurityPolicy,
  updateTeamspaceSecurityPolicy,
} from './lib/security';
import { getPageVerification, recordPageView, unverifyPage, verifyPage } from './lib/governance';
import {
  type ClientGeneralAccessMode,
  type ClientShareConfigMap,
  type ClientShareSubjectType,
  DEFAULT_WORKSPACE_GROUPS,
  EMPTY_SHARE_CONFIG,
  personEmail,
  removeShareRuleFromConfig,
  type ResolvedPageShareState,
  resolvePageShareState,
  upsertShareRuleInConfig,
} from './lib/sharing';
import { isContentEditableElement, isTextInputElement, matchShortcutEvent } from './lib/shortcuts';
import {
  canCommentWithLevel,
  type ClientCommentAttachment,
  type ClientCommentThread,
  type ClientPageActivityCategory,
  type ClientPageActivityItem,
  type ClientPermissionLevel,
  type PendingCommentDraft,
  PERMISSION_LEVEL_LABELS,
} from './types/collaboration';
import {
  DEFAULT_WORKSPACE_PEOPLE,
  type LocalInboxNotification,
  type LocalNotificationKind,
  type LocalReminder,
  type RecentVisitEntry,
  type WorkspacePerson,
} from './types/inbox';
import {
  DEFAULT_PAGE_SETTINGS,
  iconToShortString,
  type PageCover,
  type PageIcon,
  type PageSection,
  type PageSettingsState,
  type PageSnapshotEntry,
  type WorkspacePageRecord,
} from './types/page';
import type {
  EditorViewSnapshot,
  PageEditorHandle,
  ShellPrimaryView,
  TeamspaceRecord,
  TeamspaceVisibility,
  WorkspaceRecord,
} from './types/workspace';

const DEFAULT_WORKSPACE_ID = 'ws-default';

const INITIAL_WORKSPACES: WorkspaceRecord[] = [
  { id: DEFAULT_WORKSPACE_ID, name: 'Yesson Workspace', icon: '✦' },
];

const INITIAL_TEAMSPACES: TeamspaceRecord[] = [
  {
    id: 'ts-general',
    workspaceId: DEFAULT_WORKSPACE_ID,
    name: 'General',
    icon: '🏛️',
    description: 'Default workspace teamspace',
    visibility: 'open',
    archivedAt: null,
  },
];

const INITIAL_PAGES: WorkspacePageRecord[] = [
  {
    id: 'page-1',
    workspaceId: DEFAULT_WORKSPACE_ID,
    section: 'private',
    teamspaceId: null,
    title: 'Untitled Page',
    icon: null,
    cover: null,
    parentId: null,
    sortOrder: 1000,
    settings: { ...DEFAULT_PAGE_SETTINGS },
    isLocked: false,
    deletedAt: null,
    createdBy: 'person-alex',
    createdAt: '2026-12-16T09:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
  },
  {
    id: 'page-2',
    workspaceId: DEFAULT_WORKSPACE_ID,
    section: 'private',
    teamspaceId: null,
    title: 'Second Page',
    icon: { type: 'emoji', value: '📝' },
    cover: null,
    parentId: 'page-1',
    sortOrder: 2000,
    settings: { ...DEFAULT_PAGE_SETTINGS },
    isLocked: false,
    deletedAt: null,
    createdBy: 'person-linh',
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-17T09:30:00.000Z',
  },
];

function collectSubtreeIds(pages: readonly WorkspacePageRecord[], rootId: string): Set<string> {
  const ids = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const p of pages) {
      if (p.parentId === cur && !ids.has(p.id)) {
        ids.add(p.id);
        queue.push(p.id);
      }
    }
  }
  return ids;
}

export function App() {
  const dbStore = useDatabaseStore();
  const networkStatus = useNetworkStatus();
  const isOffline = !networkStatus.isOnline;
  const { prefs, resolvedTheme, updatePreferences, toggleThemeQuick, toggleSidebarCollapsed } =
    useUserPreferences();

  const initialBootstrap = useMemo(() => {
    if (typeof window === 'undefined') {
      return {
        workspaceId: DEFAULT_WORKSPACE_ID,
        defaultPageId: 'page-1',
        workspaces: INITIAL_WORKSPACES,
        teamspaces: INITIAL_TEAMSPACES,
        pages: INITIAL_PAGES,
        isExplicitRemoteWs: false,
      };
    }
    const params = new URLSearchParams(window.location.search);
    const urlWs = params.get('ws');
    const urlPage = params.get('p');
    if (urlWs && isUuidV7(urlWs)) {
      const targetPageId = urlPage && urlPage.trim().length > 0 ? urlPage.trim() : createUuidV7();
      const nowIso = new Date().toISOString();
      return {
        workspaceId: urlWs,
        defaultPageId: targetPageId,
        workspaces: [{ id: urlWs, name: 'Yesson Workspace', icon: '✦' }],
        teamspaces: [
          {
            id: 'ts-general',
            workspaceId: urlWs,
            name: 'General',
            icon: '🏛️',
            description: 'Default workspace teamspace',
            visibility: 'open' as const,
            archivedAt: null,
          },
        ],
        pages: [
          {
            id: targetPageId,
            workspaceId: urlWs,
            section: 'private' as const,
            teamspaceId: null,
            title: 'Untitled Page',
            icon: null,
            cover: null,
            parentId: null,
            sortOrder: 1000,
            settings: { ...DEFAULT_PAGE_SETTINGS },
            isLocked: false,
            deletedAt: null,
            createdBy: 'person-alex',
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ],
        isExplicitRemoteWs: true,
      };
    }
    return {
      workspaceId: DEFAULT_WORKSPACE_ID,
      defaultPageId: 'page-1',
      workspaces: INITIAL_WORKSPACES,
      teamspaces: INITIAL_TEAMSPACES,
      pages: INITIAL_PAGES,
      isExplicitRemoteWs: false,
    };
  }, []);

  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>(initialBootstrap.workspaces);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(initialBootstrap.workspaceId);
  const [teamspaces, setTeamspaces] = useState<TeamspaceRecord[]>(initialBootstrap.teamspaces);
  const [pages, setPages] = useState<WorkspacePageRecord[]>(initialBootstrap.pages);
  const [navTreeHydrated, setNavTreeHydrated] = useState(false);
  const [offlinePins, setOfflinePins] = useState<OfflinePagePin[]>([]);
  const [securityPoliciesByWorkspace, setSecurityPoliciesByWorkspace] = useState<
    Record<string, WorkspaceSecurityPolicy>
  >({});
  const [verificationsByPage, setVerificationsByPage] = useState<Record<string, PageVerification>>(
    {},
  );
  const [verifyPopoverOpen, setVerifyPopoverOpen] = useState(false);
  const [analyticsPopoverOpen, setAnalyticsPopoverOpen] = useState(false);
  const [localViewsByPage, setLocalViewsByPage] = useState<Record<string, number>>({});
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
  const [publishedPages, setPublishedPages] = useState<Record<string, LocalPublishedPageRecord>>(
    () => loadLocalPublishedPages(),
  );
  const [bulkExportState, setBulkExportState] = useState<{
    open: boolean;
    scope: 'workspace' | 'page';
    rootBlockId: string | null;
    rootPageTitle?: string;
  }>({ open: false, scope: 'workspace', rootBlockId: null });

  useEffect(() => {
    saveLocalPublishedPages(publishedPages);
  }, [publishedPages]);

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
    };
    window.addEventListener('yesson:open-standalone-form', onOpenForm);
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('yesson:open-standalone-form', onOpenForm);
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  const nav = useNavigationHistory(initialBootstrap.defaultPageId);
  const activeView = nav.current.view;
  const activePageId = nav.current.pageId;
  const peekPageId = nav.current.peekPageId;
  const peekMode = nav.current.peekMode;

  const { pushToast } = useToast();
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
  const [copiedSyncGroupId, setCopiedSyncGroupId] = useState<string | null>(null);
  const [copiedSyncSourcePageId, setCopiedSyncSourcePageId] = useState<string | null>(null);
  type RightDrawerKind = 'none' | 'comments' | 'updates' | 'history' | 'local-graph';
  const [activeRightDrawer, setActiveRightDrawer] = useState<RightDrawerKind>('none');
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
  const setHistoryOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setActiveRightDrawer((cur) => {
      const resolved = typeof next === 'function' ? next(cur === 'history') : next;
      return resolved ? 'history' : cur === 'history' ? 'none' : cur;
    });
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

  // Auto-overlay right panels whenever remaining editor canvas would fall below 520px
  const sidebarVisible = !viewport.isMobile && !prefs.sidebarCollapsed;
  const commentsAutoOverlay = shouldAutoOverlayRightPanel({
    viewportWidth: viewport.viewportWidth,
    sidebarWidth: prefs.sidebarWidth,
    sidebarVisible,
    panelWidth: 360,
  });
  const updatesAutoOverlay = shouldAutoOverlayRightPanel({
    viewportWidth: viewport.viewportWidth,
    sidebarWidth: prefs.sidebarWidth,
    sidebarVisible,
    panelWidth: 380,
  });
  const historyAutoOverlay = shouldAutoOverlayRightPanel({
    viewportWidth: viewport.viewportWidth,
    sidebarWidth: prefs.sidebarWidth,
    sidebarVisible,
    panelWidth: 576,
  });
  const localGraphAutoOverlay = shouldAutoOverlayRightPanel({
    viewportWidth: viewport.viewportWidth,
    sidebarWidth: prefs.sidebarWidth,
    sidebarVisible,
    panelWidth: 360,
  });
  const peekAutoOverlay =
    peekMode === 'center' ||
    shouldAutoOverlayRightPanel({
      viewportWidth: viewport.viewportWidth,
      sidebarWidth: prefs.sidebarWidth,
      sidebarVisible,
      panelWidth: prefs.peekWidth,
    });
  const [linkIndexVersion, setLinkIndexVersion] = useState(0);
  const [moveModalPageId, setMoveModalPageId] = useState<string | null>(null);
  const [snapshotsByPage, setSnapshotsByPage] = useState<Record<string, PageSnapshotEntry[]>>({});
  const [docRevisionByPage, setDocRevisionByPage] = useState<Record<string, number>>({});
  const [activeDocStats, setActiveDocStats] = useState({ words: 0, chars: 0, blocks: 0 });
  const [isTyping, setIsTyping] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('preferences');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInitialQuery, setSearchInitialQuery] = useState<string | undefined>(undefined);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [teamspaceModalOpen, setTeamspaceModalOpen] = useState(false);

  // Desktop shell state (P-M10-01 — strictly inactive in browser/PWA mode)
  const isDesktop = useMemo(() => isDesktopApp(), []);
  const [desktopConfig, setDesktopConfig] = useState<DesktopConfig>(DEFAULT_DESKTOP_CONFIG);
  const [serverPickerOpen, setServerPickerOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [quickCaptureDraft, setQuickCaptureDraft] = useState<{ title: string; body: string }>({
    title: '',
    body: '',
  });

  // Collaboration state: active user/permission, comments, suggested edits, updates & follows (P-M04-03)
  const [currentUser, setCurrentUser] = useState<WorkspacePerson>(DEFAULT_WORKSPACE_PEOPLE[0]!);
  const [permissionLevel, setPermissionLevel] = useState<ClientPermissionLevel>('full_access');
  const [suggestingMode, setSuggestingMode] = useState(false);
  const [commentsByPage, setCommentsByPage] = useState<Record<string, ClientCommentThread[]>>({});
  const [activeCommentThreadId, setActiveCommentThreadId] = useState<string | null>(null);
  const [pendingCommentTarget, setPendingCommentTarget] = useState<{
    pageId: string;
    draft: PendingCommentDraft;
  } | null>(null);
  const pendingInlineMarkApplierRef = useRef<((threadId: string) => void) | null>(null);
  const [activitiesByPage, setActivitiesByPage] = useState<
    Record<string, ClientPageActivityItem[]>
  >({});
  const [followedPageIds, setFollowedPageIds] = useState<Record<string, boolean>>({});
  const [shareConfigs, setShareConfigs] = useState<ClientShareConfigMap>({});

  // Recently visited pages, reminders, and Inbox notifications (P-M02-02)
  const [recentVisits, setRecentVisits] = useState<RecentVisitEntry[]>([
    { pageId: 'page-1', visitedAt: new Date().toISOString() },
  ]);
  const [reminders, setReminders] = useState<LocalReminder[]>([]);
  const [notifications, setNotifications] = useState<LocalInboxNotification[]>([]);
  const [highlightBlock, setHighlightBlock] = useState<{
    pageId: string;
    blockUuid: string;
  } | null>(null);
  const [jumpBlockNonce, setJumpBlockNonce] = useState(0);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);

  const ydocsRef = useRef<Map<string, Y.Doc>>(new Map());
  const offlineYjsRef = useRef<OfflineYjsManager>(new OfflineYjsManager());
  const pagePlainTextCacheRef = useRef<Map<string, string>>(new Map());
  const syncedRegistry = useMemo(() => new SyncedBlockRegistry(), []);
  const activeWorkspaceIdRef = useRef(activeWorkspaceId);
  activeWorkspaceIdRef.current = activeWorkspaceId;

  // Scroll & focus state preservation across Peek <-> Full Page transitions
  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const peekScrollRef = useRef<HTMLDivElement | null>(null);
  const primaryEditorHandleRef = useRef<PageEditorHandle | null>(null);
  const secondaryEditorHandleRef = useRef<PageEditorHandle | null>(null);
  const peekEditorHandleRef = useRef<PageEditorHandle | null>(null);
  const [pendingViewState, setPendingViewState] = useState<{
    pageId: string;
    state: EditorViewSnapshot;
  } | null>(null);

  useEffect(() => {
    const docsMap = ydocsRef.current;
    const offlineMgr = offlineYjsRef.current;
    return () => {
      syncedRegistry.destroy();
      void offlineMgr.destroyAll();
      for (const doc of docsMap.values()) {
        doc.destroy();
      }
      docsMap.clear();
    };
  }, [syncedRegistry]);

  const getYDocForPage = useCallback((pageId: string): Y.Doc => {
    let doc = ydocsRef.current.get(pageId);
    if (!doc) {
      doc = new Y.Doc();
      doc.on('update', () => {
        pagePlainTextCacheRef.current.delete(pageId);
      });
      ydocsRef.current.set(pageId, doc);
    }
    offlineYjsRef.current.attach(activeWorkspaceIdRef.current, pageId, doc);
    return doc;
  }, []);

  // Hydrate cached sidebar tree metadata & offline pins from IndexedDB on boot / workspace switch
  useEffect(() => {
    let cancelled = false;
    setNavTreeHydrated(false);
    void (async () => {
      const [cachedNav, pins] = await Promise.all([
        loadNavTreeCache(activeWorkspaceId),
        getOfflinePins(activeWorkspaceId),
      ]);
      if (cancelled) return;
      setOfflinePins((prev) => (prev.length === 0 && pins.length === 0 ? prev : pins));
      if (cachedNav && cachedNav.pages.length > 0) {
        setWorkspaces((prev) => (cachedNav.workspaces.length > 0 ? cachedNav.workspaces : prev));
        setTeamspaces((prev) => (cachedNav.teamspaces.length > 0 ? cachedNav.teamspaces : prev));
        setPages((prev) => {
          // Ensure any explicitly requested URL page remains present alongside cached tree
          const byId = new Map(cachedNav.pages.map((p) => [p.id, p]));
          for (const p of prev) {
            if (initialBootstrap.isExplicitRemoteWs && !byId.has(p.id)) {
              byId.set(p.id, p);
            }
          }
          return Array.from(byId.values());
        });
      }
      setNavTreeHydrated(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId, initialBootstrap.isExplicitRemoteWs]);

  // Persist sidebar navigation tree metadata to IndexedDB on idle for instant offline browsing
  useEffect(() => {
    if (!navTreeHydrated) return;
    let idleId: number | null = null;
    const timer = window.setTimeout(() => {
      const write = () => {
        void saveNavTreeCache({
          workspaceId: activeWorkspaceId,
          workspaces,
          teamspaces,
          pages,
        });
      };
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(write, { timeout: 1200 });
      } else {
        write();
      }
    }, 500);
    return () => {
      window.clearTimeout(timer);
      if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
    };
  }, [activeWorkspaceId, navTreeHydrated, pages, teamspaces, workspaces]);

  // Pre-hydrate pinned offline pages (and sub-pages) into y-indexeddb on workspace load
  const effectiveOfflinePageIds = useMemo(
    () => resolveEffectiveOfflinePageIds(pages, offlinePins),
    [offlinePins, pages],
  );

  useEffect(() => {
    if (effectiveOfflinePageIds.size === 0) return;
    void offlineYjsRef.current.persistPageSubtree(
      activeWorkspaceId,
      Array.from(effectiveOfflinePageIds),
      getYDocForPage,
    );
  }, [activeWorkspaceId, effectiveOfflinePageIds, getYDocForPage]);

  // Notify cleanly when returning online after being offline
  const prevOnlineStateRef = useRef(networkStatus.isOnline);
  useEffect(() => {
    const wasOnline = prevOnlineStateRef.current;
    prevOnlineStateRef.current = networkStatus.isOnline;
    if (!wasOnline && networkStatus.isOnline) {
      pushToast({
        message: 'Back online — syncing queued local edits.',
      });
    }
  }, [networkStatus.isOnline, pushToast]);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError(null);
    try {
      const serverRoot = getServerRootUrl();
      const [healthRes, metaRes] = await Promise.all([
        fetch(`${serverRoot}/health`),
        fetch(`${serverRoot}/v1/meta`),
      ]);
      if (!healthRes.ok || !metaRes.ok) {
        throw new Error(`Server returned ${healthRes.status} / ${metaRes.status}`);
      }
      setHealth(HealthResponseSchema.parse(await healthRes.json()));
      setMeta(MetaResponseSchema.parse(await metaRes.json()));
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to reach Yesson server');
    } finally {
      setStatusLoading(false);
    }
  }, []);

  // Centralized keyboard shortcuts are registered below after page & teamspace handlers.

  // Track recently visited pages whenever active page changes
  useEffect(() => {
    if (activeView !== 'page' || !activePageId) return;
    const nowIso = new Date().toISOString();
    setRecentVisits((prev) => [
      { pageId: activePageId, visitedAt: nowIso },
      ...prev.filter((entry) => entry.pageId !== activePageId).slice(0, 19),
    ]);
  }, [activeView, activePageId]);

  // Next-due reminder timer — delivers due reminders into Inbox with ZERO idle polling
  useEffect(() => {
    const deliverDue = () => {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      setReminders((prev) => {
        const due = prev.filter(
          (r) => r.status === 'scheduled' && new Date(r.remindAt).getTime() <= nowMs,
        );
        if (due.length === 0) return prev;

        setNotifications((prevNotifs) => {
          const existingReminderIds = new Set(prevNotifs.map((n) => n.reminderId).filter(Boolean));
          const fresh: LocalInboxNotification[] = [];
          for (const rem of due) {
            if (existingReminderIds.has(rem.id)) continue;
            fresh.push({
              id: createUuidV7(),
              workspaceId: rem.workspaceId,
              userId: rem.userId,
              kind: 'reminder',
              title: `Reminder: ${rem.title}`,
              body: `Due on “${rem.pageTitle}”`,
              pageId: rem.pageId,
              pageTitle: rem.pageTitle,
              blockUuid: rem.blockUuid,
              reminderId: rem.id,
              isRead: false,
              isArchived: false,
              createdAt: nowIso,
            });
          }
          return fresh.length > 0 ? [...fresh, ...prevNotifs] : prevNotifs;
        });

        return prev.map((r) =>
          r.status === 'scheduled' && new Date(r.remindAt).getTime() <= nowMs
            ? { ...r, status: 'delivered', deliveredAt: nowIso }
            : r,
        );
      });
    };

    const scheduledTimes = reminders
      .filter((r) => r.status === 'scheduled')
      .map((r) => new Date(r.remindAt).getTime())
      .filter((t) => Number.isFinite(t));

    if (scheduledTimes.length === 0) return;

    const nextDueMs = Math.min(...scheduledTimes);
    const delayMs = nextDueMs - Date.now();
    if (delayMs <= 0) {
      deliverDue();
      return;
    }

    const clampedDelay = Math.min(delayMs, 2_147_483_647);
    const timer = window.setTimeout(deliverDue, clampedDelay);
    return () => window.clearTimeout(timer);
  }, [reminders]);

  const getPagePlainText = useCallback((pageId: string): string => {
    const cached = pagePlainTextCacheRef.current.get(pageId);
    if (cached !== undefined) return cached;
    const doc = ydocsRef.current.get(pageId);
    if (!doc) return '';
    try {
      const pmDoc = readProseMirrorDocFromYDoc(doc, CACHED_YESSON_SCHEMA);
      const text = pmDoc.textBetween(0, pmDoc.content.size, ' ', ' ').trim();
      pagePlainTextCacheRef.current.set(pageId, text);
      return text;
    } catch {
      return '';
    }
  }, []);

  const handleScheduleReminder = useCallback(
    (input: {
      pageId: string;
      title: string;
      remindAtIso: string;
      blockUuid: string | null;
    }): { id: string } => {
      const id = createUuidV7();
      const pageTitle = pages.find((p) => p.id === input.pageId)?.title || 'Untitled';
      const nowIso = new Date().toISOString();
      const isAlreadyDue = new Date(input.remindAtIso).getTime() <= Date.now();

      const newReminder: LocalReminder = {
        id,
        workspaceId: activeWorkspaceId,
        userId: 'person-alex',
        pageId: input.pageId,
        pageTitle,
        blockUuid: input.blockUuid,
        title: input.title,
        remindAt: input.remindAtIso,
        status: isAlreadyDue ? 'delivered' : 'scheduled',
        deliveredAt: isAlreadyDue ? nowIso : null,
        createdAt: nowIso,
      };

      setReminders((prev) => [newReminder, ...prev]);

      if (isAlreadyDue) {
        setNotifications((prev) => [
          {
            id: createUuidV7(),
            workspaceId: activeWorkspaceId,
            userId: 'person-alex',
            kind: 'reminder',
            title: `Reminder: ${input.title}`,
            body: `Due on “${pageTitle}”`,
            pageId: input.pageId,
            pageTitle,
            blockUuid: input.blockUuid,
            reminderId: id,
            isRead: false,
            isArchived: false,
            createdAt: nowIso,
          },
          ...prev,
        ]);
      }

      return { id };
    },
    [activeWorkspaceId, pages],
  );

  const handleMentionPerson = useCallback(
    (person: WorkspacePerson, pageId: string, blockUuid: string | null) => {
      const pageTitle = pages.find((p) => p.id === pageId)?.title || 'Untitled';
      setNotifications((prev) => [
        {
          id: createUuidV7(),
          workspaceId: activeWorkspaceId,
          userId: 'person-alex',
          kind: 'mention',
          title: `Mentioned ${person.name}`,
          body: `Referenced @${person.handle} in “${pageTitle}”`,
          pageId,
          pageTitle,
          blockUuid,
          actorName: person.name,
          reminderId: null,
          isRead: false,
          isArchived: false,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
    },
    [activeWorkspaceId, pages],
  );

  const handleJumpToPageAndBlock = useCallback(
    (pageId: string, blockUuid?: string | null) => {
      nav.navigate({ view: 'page', pageId, peekPageId: null, peekMode: 'full' });
      if (blockUuid) {
        setHighlightBlock({ pageId, blockUuid });
      } else {
        setHighlightBlock(null);
      }
    },
    [nav],
  );

  const workspaceReminders = useMemo(
    () => reminders.filter((r) => r.workspaceId === activeWorkspaceId),
    [reminders, activeWorkspaceId],
  );

  const workspaceNotifications = useMemo(
    () => notifications.filter((n) => n.workspaceId === activeWorkspaceId),
    [notifications, activeWorkspaceId],
  );

  const inboxUnreadCount = useMemo(
    () => workspaceNotifications.filter((n) => !n.isArchived && !n.isRead).length,
    [workspaceNotifications],
  );

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0]!;

  const workspacePages = useMemo(
    () => pages.filter((p) => (p.workspaceId ?? DEFAULT_WORKSPACE_ID) === activeWorkspaceId),
    [pages, activeWorkspaceId],
  );

  const activePages = useMemo(
    () =>
      workspacePages.filter((p) => p.deletedAt === null).sort((a, b) => a.sortOrder - b.sortOrder),
    [workspacePages],
  );

  const pageSummaries = useMemo(
    () =>
      activePages.map((p) => ({
        id: p.id,
        title: p.title,
        icon: iconToShortString(p.icon),
      })),
    [activePages],
  );

  const getAncestorsForPage = useCallback(
    (pageId: string) => {
      const chain: Array<{ id: string; title: string; icon: string }> = [];
      let current = activePages.find((p) => p.id === pageId);
      const visited = new Set<string>();
      while (current && !visited.has(current.id)) {
        visited.add(current.id);
        chain.unshift({
          id: current.id,
          title: current.title,
          icon: current.icon ? iconToShortString(current.icon) : '',
        });
        current = current.parentId
          ? activePages.find((p) => p.id === current!.parentId)
          : undefined;
      }
      return chain;
    },
    [activePages],
  );

  const updatePageRecord = useCallback(
    (
      pageId: string,
      updater: (prev: WorkspacePageRecord) => WorkspacePageRecord,
      options?: { reindexLinks?: boolean },
    ) => {
      setPages((prev) => prev.map((p) => (p.id === pageId ? updater(p) : p)));
      if (options?.reindexLinks) {
        setLinkIndexVersion((v) => v + 1);
      }
    },
    [],
  );

  const handleRenamePage = useCallback(
    (pageId: string, nextTitle: string) => {
      setPages((prev) =>
        prev.map((p) => {
          if (p.id !== pageId) return p;
          if (p.databaseRowMeta) {
            dbStore.updateRow(p.databaseRowMeta.collectionId, p.databaseRowMeta.rowId, {
              title: nextTitle,
            });
          }
          return { ...p, title: nextTitle, updatedAt: new Date().toISOString() };
        }),
      );
      propagatePageRenameToYDocs(ydocsRef.current, pageId, nextTitle || 'Untitled');
      setLinkIndexVersion((v) => v + 1);
    },
    [dbStore],
  );

  const handleChangePageIcon = useCallback(
    (pageId: string, nextIcon: PageIcon | null) => {
      setPages((prev) =>
        prev.map((p) => {
          if (p.id !== pageId) return p;
          if (p.databaseRowMeta) {
            dbStore.updateRow(p.databaseRowMeta.collectionId, p.databaseRowMeta.rowId, {
              icon: nextIcon ? iconToShortString(nextIcon) : null,
            });
          }
          return { ...p, icon: nextIcon, updatedAt: new Date().toISOString() };
        }),
      );
      const currentTitle = pages.find((p) => p.id === pageId)?.title || 'Untitled';
      propagatePageRenameToYDocs(
        ydocsRef.current,
        pageId,
        currentTitle,
        iconToShortString(nextIcon),
      );
      setLinkIndexVersion((v) => v + 1);
    },
    [dbStore, pages],
  );

  const activePagesRef = useRef(activePages);
  activePagesRef.current = activePages;

  const structuralPagesKey = useMemo(
    () =>
      activePages
        .map(
          (p) =>
            `${p.id}:${p.title}:${p.parentId ?? ''}:${p.teamspaceId ?? ''}:${p.deletedAt ? 1 : 0}`,
        )
        .join('|'),
    [activePages],
  );

  const workspaceLinkIndex = useMemo(() => {
    void linkIndexVersion;
    void structuralPagesKey;
    return buildWorkspaceLinkIndex(activePagesRef.current, ydocsRef.current);
  }, [structuralPagesKey, linkIndexVersion]);

  const bumpLinkIndex = useCallback(() => {
    setLinkIndexVersion((v) => v + 1);
  }, []);

  const docMutateTimerRef = useRef<number | null>(null);
  const docMutateIdleRef = useRef<number | null>(null);
  const pendingDocMutateRef = useRef<{ pageId: string; title: string } | null>(null);
  useEffect(() => {
    return () => {
      if (docMutateTimerRef.current !== null) {
        window.clearTimeout(docMutateTimerRef.current);
      }
      if (docMutateIdleRef.current !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(docMutateIdleRef.current);
      }
    };
  }, []);

  const initialGraphStressPreset = useMemo<'10k' | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    return params.get('bench') === '10k' ? '10k' : null;
  }, []);

  const handleSelectWorkspace = useCallback(
    (workspaceId: string) => {
      setActiveWorkspaceId(workspaceId);
      const firstPage = pages.find(
        (p) => (p.workspaceId ?? DEFAULT_WORKSPACE_ID) === workspaceId && p.deletedAt === null,
      );
      if (firstPage) {
        nav.navigate({ view: 'page', pageId: firstPage.id, peekPageId: null, peekMode: 'full' });
      }
    },
    [nav, pages],
  );

  const handleCreateWorkspace = useCallback(
    (name: string) => {
      const wsId = createUuidV7();
      const tsId = createUuidV7();
      const firstPageId = createUuidV7();
      setWorkspaces((prev) => [...prev, { id: wsId, name, icon: name.charAt(0).toUpperCase() }]);
      setTeamspaces((prev) => [
        ...prev,
        {
          id: tsId,
          workspaceId: wsId,
          name: 'General',
          icon: '🏛️',
          description: 'Default workspace teamspace',
          visibility: 'open',
          archivedAt: null,
        },
      ]);
      setPages((prev) => [
        ...prev,
        {
          id: firstPageId,
          workspaceId: wsId,
          section: 'private',
          teamspaceId: null,
          title: `${name} Home`,
          icon: null,
          cover: null,
          parentId: null,
          sortOrder: 1000,
          settings: { ...DEFAULT_PAGE_SETTINGS },
          isLocked: false,
          deletedAt: null,
        },
      ]);
      setActiveWorkspaceId(wsId);
      nav.navigate({ view: 'page', pageId: firstPageId, peekPageId: null, peekMode: 'full' });
    },
    [nav],
  );

  const handleRenameWorkspace = useCallback((workspaceId: string, name: string) => {
    setWorkspaces((prev) => prev.map((w) => (w.id === workspaceId ? { ...w, name } : w)));
  }, []);

  const handleCreatePage = useCallback(
    (
      parentId: string | null,
      options?: {
        title?: string;
        icon?: PageIcon;
        section?: PageSection;
        teamspaceId?: string | null;
        navigate?: boolean;
      },
    ): string => {
      const newId = createUuidV7();
      const parentPage = parentId ? pages.find((p) => p.id === parentId) : undefined;
      setPages((prev) => {
        const maxOrder = prev.reduce((max, p) => Math.max(max, p.sortOrder), 0);
        return [
          ...prev,
          {
            id: newId,
            workspaceId: activeWorkspaceId,
            section: options?.section ?? parentPage?.section ?? 'private',
            teamspaceId: options?.teamspaceId ?? parentPage?.teamspaceId ?? null,
            title: options?.title ?? '',
            icon: options?.icon ?? null,
            cover: null,
            parentId,
            sortOrder: maxOrder + 1000,
            settings: { ...DEFAULT_PAGE_SETTINGS },
            isLocked: false,
            deletedAt: null,
            createdBy: 'person-alex',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ];
      });
      if (options?.navigate !== false) {
        nav.navigate({ view: 'page', pageId: newId });
      }
      return newId;
    },
    [activeWorkspaceId, nav, pages],
  );

  const handleCreateChildPageFromEditor = useCallback(
    (title: string, initialBlocks?: JSONContent[]): string => {
      const newPageId = handleCreatePage(activePageId, { title, navigate: false });
      if (initialBlocks && initialBlocks.length > 0) {
        const ydoc = getYDocForPage(newPageId);
        if (ydoc.getXmlFragment('prosemirror').length === 0) {
          populateYDocFromJson(ydoc, createYessonSchema(), {
            type: 'doc',
            content: initialBlocks,
          });
        }
      }
      return newPageId;
    },
    [activePageId, getYDocForPage, handleCreatePage],
  );

  const handleInstallSystemTemplate = useCallback(
    (templateId: SystemTemplateId) => {
      const bundle = dbStore.installSystemTemplate(templateId, currentUser.name);
      const now = new Date().toISOString();
      const createdPages: WorkspacePageRecord[] = [];
      let landingPageId: string | null = null;

      if (bundle.collections.length === 1) {
        const col = bundle.collections[0]!;
        const dbPageId = createUuidV7();
        createdPages.push({
          id: dbPageId,
          workspaceId: activeWorkspaceId,
          section: 'private',
          teamspaceId: null,
          title: col.title,
          icon: { type: 'emoji', value: col.icon },
          cover: null,
          parentId: null,
          sortOrder: Date.now(),
          settings: { ...DEFAULT_PAGE_SETTINGS },
          isLocked: false,
          deletedAt: null,
          createdBy: currentUser.id,
          createdAt: now,
          updatedAt: now,
          databaseCollectionId: col.id,
        });
        landingPageId = dbPageId;
      } else {
        const hubId = createUuidV7();
        createdPages.push({
          id: hubId,
          workspaceId: activeWorkspaceId,
          section: 'private',
          teamspaceId: null,
          title: bundle.rootTitle,
          icon: { type: 'emoji', value: bundle.rootIcon },
          cover: null,
          parentId: null,
          sortOrder: Date.now(),
          settings: { ...DEFAULT_PAGE_SETTINGS },
          isLocked: false,
          deletedAt: null,
          createdBy: currentUser.id,
          createdAt: now,
          updatedAt: now,
        });

        let tasksLandingId: string | null = null;
        bundle.collections.forEach((col, idx) => {
          const dbPageId = createUuidV7();
          createdPages.push({
            id: dbPageId,
            workspaceId: activeWorkspaceId,
            section: 'private',
            teamspaceId: null,
            title: col.title,
            icon: { type: 'emoji', value: col.icon },
            cover: null,
            parentId: hubId,
            sortOrder: Date.now() + (idx + 1) * 100,
            settings: { ...DEFAULT_PAGE_SETTINGS },
            isLocked: false,
            deletedAt: null,
            createdBy: currentUser.id,
            createdAt: now,
            updatedAt: now,
            databaseCollectionId: col.id,
          });
          if (col.tasksConfig?.enabled && !tasksLandingId) {
            tasksLandingId = dbPageId;
          }
        });
        landingPageId = tasksLandingId ?? createdPages[1]?.id ?? hubId;
      }

      setPages((prev) => {
        const baseOrder = prev.reduce((max, p) => Math.max(max, p.sortOrder), 0);
        const normalized = createdPages.map((p, idx) => ({
          ...p,
          sortOrder: baseOrder + (idx + 1) * 1000,
        }));
        return [...prev, ...normalized];
      });

      if (landingPageId) {
        nav.navigate({ view: 'page', pageId: landingPageId, peekPageId: null, peekMode: 'full' });
      }
    },
    [activeWorkspaceId, currentUser.id, currentUser.name, dbStore, nav],
  );

  const handleToggleFavorite = useCallback(
    (pageId: string) => {
      updatePageRecord(pageId, (p) => ({
        ...p,
        settings: { ...p.settings, isFavorite: !p.settings.isFavorite },
      }));
    },
    [updatePageRecord],
  );

  const handleDuplicatePage = useCallback(
    (pageId: string) => {
      const source = pages.find((p) => p.id === pageId && p.deletedAt === null);
      if (!source) return;
      const newId = createUuidV7();

      const srcDoc = getYDocForPage(pageId);
      const dstDoc = getYDocForPage(newId);
      const stateUpdate = Y.encodeStateAsUpdate(srcDoc);
      if (stateUpdate.byteLength > 0) {
        Y.applyUpdate(dstDoc, stateUpdate);
      }

      setPages((prev) => {
        const siblings = prev
          .filter((p) => p.deletedAt === null && p.parentId === source.parentId)
          .sort((a, b) => a.sortOrder - b.sortOrder);
        const idx = siblings.findIndex((p) => p.id === source.id);
        const nextSibling = idx >= 0 ? siblings[idx + 1] : undefined;
        const sortOrder = nextSibling
          ? (source.sortOrder + nextSibling.sortOrder) / 2
          : source.sortOrder + 500;
        return [
          ...prev,
          {
            ...source,
            id: newId,
            title: `${source.title || 'Untitled'} (Copy)`,
            sortOrder,
            isLocked: false,
            settings: { ...source.settings, isFavorite: false },
          },
        ];
      });
      nav.navigate({ view: 'page', pageId: newId });
    },
    [getYDocForPage, nav, pages],
  );

  const handleCreateTeamspace = useCallback(
    (input: {
      name: string;
      icon: string;
      description: string;
      visibility: TeamspaceVisibility;
      isDefault?: boolean;
    }) => {
      const id = createUuidV7();
      setTeamspaces((prev) => [
        ...prev,
        {
          id,
          workspaceId: activeWorkspaceId,
          name: input.name,
          icon: input.icon || '🏛️',
          description: input.description,
          visibility: input.visibility,
          isDefault: Boolean(input.isDefault),
          members: [{ userId: currentUser.id, name: currentUser.name, role: 'owner' }],
          archivedAt: null,
        },
      ]);
    },
    [activeWorkspaceId, currentUser.id, currentUser.name],
  );

  const handleUpdateTeamspace = useCallback(
    (
      teamspaceId: string,
      patch: {
        name?: string;
        icon?: string;
        description?: string;
        visibility?: TeamspaceVisibility;
        isDefault?: boolean;
        members?: ReadonlyArray<{ userId: string; name: string; role: 'owner' | 'member' }>;
      },
    ) => {
      setTeamspaces((prev) => prev.map((ts) => (ts.id === teamspaceId ? { ...ts, ...patch } : ts)));
    },
    [],
  );

  const activeWorkspaceSecurityPolicy = useMemo<WorkspaceSecurityPolicy>(
    () =>
      securityPoliciesByWorkspace[activeWorkspaceId] ??
      createDefaultWorkspaceSecurityPolicy(activeWorkspaceId),
    [activeWorkspaceId, securityPoliciesByWorkspace],
  );

  useEffect(() => {
    if (!isUuidV7(activeWorkspaceId)) {
      return;
    }
    let cancelled = false;
    void getWorkspaceSecurityPolicy(activeWorkspaceId, currentUser.id)
      .then((pol) => {
        if (!cancelled) {
          setSecurityPoliciesByWorkspace((prev) => ({ ...prev, [activeWorkspaceId]: pol }));
        }
      })
      .catch(() => {
        // Offline / client-only fallback keeps default policy active
      });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId, currentUser.id]);

  const handleUpdateTeamspaceSecurityPolicy = useCallback(
    (teamspaceId: string, patch: TeamspaceSecurityPolicy) => {
      setTeamspaces((prev) =>
        prev.map((ts) =>
          ts.id === teamspaceId
            ? { ...ts, securityPolicy: { ...(ts.securityPolicy ?? {}), ...patch } }
            : ts,
        ),
      );
      if (isUuidV7(activeWorkspaceId) && isUuidV7(teamspaceId)) {
        void updateTeamspaceSecurityPolicy(
          activeWorkspaceId,
          teamspaceId,
          patch,
          currentUser.id,
        ).catch(() => {
          // Offline / client-only fallback already updated local state
        });
      }
    },
    [activeWorkspaceId, currentUser.id],
  );

  // Record privacy-respecting page view & hydrate Wiki Verification on active page change
  useEffect(() => {
    if (activeView !== 'page' || !activePageId) return;
    const pid = activePageId;
    setLocalViewsByPage((prev) => ({ ...prev, [pid]: (prev[pid] ?? 0) + 1 }));
    if (isUuidV7(activeWorkspaceId) && isUuidV7(pid)) {
      void recordPageView(activeWorkspaceId, pid, currentUser.id).catch(() => {});
      void getPageVerification(activeWorkspaceId, pid, currentUser.id)
        .then((v) => {
          if (v) {
            setVerificationsByPage((prev) => ({ ...prev, [pid]: v }));
          }
        })
        .catch(() => {});
    }
  }, [activeView, activePageId, activeWorkspaceId, currentUser.id]);

  const handleVerifyPage = useCallback(
    (
      pageId: string,
      input: {
        ownerId: string;
        ownerName: string;
        preset: VerificationPreset;
        expiresAt: string | null;
      },
    ) => {
      const nowIso = new Date().toISOString();
      const status: 'verified' | 'expired' =
        input.expiresAt && new Date(input.expiresAt).getTime() <= Date.now()
          ? 'expired'
          : 'verified';
      const optimistic: PageVerification = {
        id: createUuidV7(),
        workspace_id: isUuidV7(activeWorkspaceId) ? activeWorkspaceId : createUuidV7(),
        block_id: isUuidV7(pageId) ? pageId : createUuidV7(),
        owner_id: isUuidV7(input.ownerId) ? input.ownerId : createUuidV7(),
        owner_name: input.ownerName,
        owner_email: null,
        verified_by: isUuidV7(currentUser.id) ? currentUser.id : null,
        verified_at: nowIso,
        expires_at: input.expiresAt,
        preset: input.preset,
        status,
        expiry_notified_at: null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      setVerificationsByPage((prev) => ({ ...prev, [pageId]: optimistic }));
      if (isUuidV7(activeWorkspaceId) && isUuidV7(pageId) && isUuidV7(input.ownerId)) {
        void verifyPage(
          activeWorkspaceId,
          pageId,
          { ownerId: input.ownerId, preset: input.preset, expiresAt: input.expiresAt },
          currentUser.id,
        )
          .then((saved) => setVerificationsByPage((prev) => ({ ...prev, [pageId]: saved })))
          .catch(() => {});
      }
      pushToast({ message: 'Page verified' });
    },
    [activeWorkspaceId, currentUser.id, pushToast],
  );

  const handleUnverifyPage = useCallback(
    (pageId: string) => {
      setVerificationsByPage((prev) => {
        const next = { ...prev };
        delete next[pageId];
        return next;
      });
      if (isUuidV7(activeWorkspaceId) && isUuidV7(pageId)) {
        void unverifyPage(activeWorkspaceId, pageId, currentUser.id).catch(() => {});
      }
      pushToast({ message: 'Verification removed' });
    },
    [activeWorkspaceId, currentUser.id, pushToast],
  );

  const handleDuplicatePageToOtherWorkspace = useCallback(
    (pageId: string) => {
      const source = pages.find((p) => p.id === pageId && p.deletedAt === null);
      if (!source) return;
      const sourceTs = source.teamspaceId
        ? teamspaces.find((t) => t.id === source.teamspaceId)
        : undefined;
      const eff = resolveClientEffectiveSecurityPolicy(
        activeWorkspaceSecurityPolicy,
        source.teamspaceId ?? null,
        sourceTs?.securityPolicy,
      );
      if (eff.disable_duplicate_to_other_workspaces) {
        pushToast({
          message: 'Duplicating to other workspaces is disabled by security policy.',
        });
        return;
      }
      const targetWorkspace = workspaces.find((w) => w.id !== activeWorkspaceId);
      if (!targetWorkspace) {
        pushToast({ message: 'Create another workspace first to duplicate across workspaces.' });
        return;
      }
      const newId = createUuidV7();
      const srcDoc = getYDocForPage(pageId);
      const dstDoc = getYDocForPage(newId);
      const stateUpdate = Y.encodeStateAsUpdate(srcDoc);
      if (stateUpdate.byteLength > 0) {
        Y.applyUpdate(dstDoc, stateUpdate);
      }
      setPages((prev) => [
        ...prev,
        {
          ...source,
          id: newId,
          workspaceId: targetWorkspace.id,
          teamspaceId: null,
          parentId: null,
          title: `${source.title || 'Untitled'} (Copy)`,
          isLocked: false,
          settings: { ...source.settings, isFavorite: false },
        },
      ]);
      pushToast({ message: `Duplicated to ${targetWorkspace.name}` });
    },
    [
      activeWorkspaceId,
      activeWorkspaceSecurityPolicy,
      getYDocForPage,
      pages,
      pushToast,
      teamspaces,
      workspaces,
    ],
  );

  const handleArchiveTeamspace = useCallback((teamspaceId: string) => {
    const nowIso = new Date().toISOString();
    setTeamspaces((prev) =>
      prev.map((ts) => (ts.id === teamspaceId ? { ...ts, archivedAt: nowIso } : ts)),
    );
  }, []);

  const handleRestoreTeamspace = useCallback((teamspaceId: string) => {
    setTeamspaces((prev) =>
      prev.map((ts) => (ts.id === teamspaceId ? { ...ts, archivedAt: null } : ts)),
    );
  }, []);

  const handleMovePage = useCallback(
    (
      pageId: string,
      targetParentId: string | null,
      targetSiblingId?: string | null,
      placement?: 'before' | 'after',
      destination?: { section: PageSection; teamspaceId: string | null },
    ) => {
      setPages((prev) => {
        if (targetParentId === pageId) return prev;
        const subtree = collectSubtreeIds(prev, pageId);
        if (targetParentId && subtree.has(targetParentId)) {
          return prev;
        }
        const siblings = prev
          .filter((p) => p.deletedAt === null && p.parentId === targetParentId && p.id !== pageId)
          .sort((a, b) => a.sortOrder - b.sortOrder);

        let nextOrder = (siblings[siblings.length - 1]?.sortOrder ?? 0) + 1000;
        if (targetSiblingId && placement) {
          const targetIdx = siblings.findIndex((s) => s.id === targetSiblingId);
          if (targetIdx >= 0) {
            if (placement === 'before') {
              const prevSib = siblings[targetIdx - 1];
              const targetSib = siblings[targetIdx]!;
              nextOrder = prevSib
                ? (prevSib.sortOrder + targetSib.sortOrder) / 2
                : targetSib.sortOrder - 500;
            } else {
              const targetSib = siblings[targetIdx]!;
              const nextSib = siblings[targetIdx + 1];
              nextOrder = nextSib
                ? (targetSib.sortOrder + nextSib.sortOrder) / 2
                : targetSib.sortOrder + 500;
            }
          }
        }

        const resolvedDest =
          destination ??
          (targetParentId
            ? (() => {
                const parent = prev.find((p) => p.id === targetParentId);
                return parent
                  ? {
                      section: parent.section ?? 'private',
                      teamspaceId: parent.teamspaceId ?? null,
                    }
                  : undefined;
              })()
            : undefined);

        return prev.map((p) => {
          if (p.id === pageId) {
            return {
              ...p,
              parentId: targetParentId,
              sortOrder: nextOrder,
              ...(resolvedDest
                ? { section: resolvedDest.section, teamspaceId: resolvedDest.teamspaceId }
                : {}),
            };
          }
          if (resolvedDest && subtree.has(p.id)) {
            return {
              ...p,
              section: resolvedDest.section,
              teamspaceId: resolvedDest.teamspaceId,
            };
          }
          return p;
        });
      });
    },
    [],
  );

  const handleRestorePage = useCallback((pageId: string) => {
    setPages((prev) => {
      const target = prev.find((p) => p.id === pageId);
      if (!target || target.deletedAt === null) return prev;
      const subtree = collectSubtreeIds(prev, pageId);
      const parentRecord =
        target.parentId !== null ? prev.find((p) => p.id === target.parentId) : undefined;
      const parentStillTrashed =
        target.parentId !== null && (!parentRecord || parentRecord.deletedAt !== null);

      return prev.map((p) => {
        if (!subtree.has(p.id)) return p;
        return {
          ...p,
          deletedAt: null,
          ...(p.id === pageId && parentStillTrashed ? { parentId: null } : {}),
        };
      });
    });
  }, []);

  const handleTrashPage = useCallback(
    (pageId: string) => {
      const nowIso = new Date().toISOString();
      setPages((prev) => {
        const subtree = collectSubtreeIds(prev, pageId);
        const next = prev.map((p) =>
          subtree.has(p.id) && p.deletedAt === null ? { ...p, deletedAt: nowIso } : p,
        );
        if (subtree.has(activePageId)) {
          const fallback = next.find(
            (p) =>
              (p.workspaceId ?? DEFAULT_WORKSPACE_ID) === activeWorkspaceId && p.deletedAt === null,
          );
          if (fallback) {
            nav.navigate({ view: 'page', pageId: fallback.id, peekPageId: null, peekMode: 'full' });
          } else {
            const freshId = createUuidV7();
            next.push({
              id: freshId,
              workspaceId: activeWorkspaceId,
              section: 'private',
              teamspaceId: null,
              title: '',
              icon: null,
              cover: null,
              parentId: null,
              sortOrder: 1000,
              settings: { ...DEFAULT_PAGE_SETTINGS },
              isLocked: false,
              deletedAt: null,
            });
            nav.navigate({ view: 'page', pageId: freshId, peekPageId: null, peekMode: 'full' });
          }
        } else if (peekPageId && subtree.has(peekPageId)) {
          nav.navigate({ peekPageId: null, peekMode: 'full' });
        }
        return next;
      });
      pushToast({
        message: 'Moved to Trash',
        action: {
          label: 'Undo',
          onClick: () => handleRestorePage(pageId),
        },
      });
    },
    [activePageId, activeWorkspaceId, handleRestorePage, nav, peekPageId, pushToast],
  );

  const handlePermanentDeletePage = useCallback((pageId: string) => {
    setPages((prev) => {
      const subtree = collectSubtreeIds(prev, pageId);
      for (const id of subtree) {
        const doc = ydocsRef.current.get(id);
        if (doc) {
          doc.destroy();
          ydocsRef.current.delete(id);
        }
        void offlineYjsRef.current.clearAndDetach(activeWorkspaceIdRef.current, id);
        pagePlainTextCacheRef.current.delete(id);
      }
      return prev.filter((p) => !subtree.has(p.id));
    });
  }, []);

  const handleSaveSnapshot = useCallback(
    (pageId: string, markdown: string) => {
      const page = pages.find((p) => p.id === pageId);
      const ydoc = getYDocForPage(pageId);
      const yjsUpdate = Y.encodeStateAsUpdate(ydoc);
      setSnapshotsByPage((prev) => {
        const list = prev[pageId] ?? [];
        const nextVersion = (list[0]?.version ?? 0) + 1;
        const entry: PageSnapshotEntry = {
          id: createUuidV7(),
          version: nextVersion,
          title: page?.title ?? 'Untitled',
          markdown,
          yjsUpdate,
          createdAt: new Date().toISOString(),
        };
        return { ...prev, [pageId]: [entry, ...list] };
      });
    },
    [getYDocForPage, pages],
  );

  const handleRestoreSnapshot = useCallback(
    (pageId: string, snapshot: PageSnapshotEntry) => {
      const page = pages.find((p) => p.id === pageId);
      if (!page || page.isLocked) return;

      const currentDoc = getYDocForPage(pageId);
      const schema = createYessonSchema();
      const currentJson =
        currentDoc.getXmlFragment('prosemirror').length > 0
          ? (readProseMirrorDocFromYDoc(currentDoc, schema).toJSON() as JSONContent)
          : { type: 'doc', content: [] };
      const preRestoreMd = docToMarkdown(currentJson);
      const preRestoreBytes = Y.encodeStateAsUpdate(currentDoc);

      setSnapshotsByPage((prev) => {
        const list = prev[pageId] ?? [];
        const nextVersion = (list[0]?.version ?? 0) + 1;
        const checkpoint: PageSnapshotEntry = {
          id: createUuidV7(),
          version: nextVersion,
          title: page.title,
          markdown: preRestoreMd,
          yjsUpdate: preRestoreBytes,
          createdAt: new Date().toISOString(),
        };
        return { ...prev, [pageId]: [checkpoint, ...list] };
      });

      const restoredDoc = new Y.Doc();
      restoredDoc.on('update', () => {
        pagePlainTextCacheRef.current.delete(pageId);
      });
      Y.applyUpdate(restoredDoc, snapshot.yjsUpdate);
      currentDoc.destroy();
      ydocsRef.current.set(pageId, restoredDoc);
      offlineYjsRef.current.replaceDoc(activeWorkspaceIdRef.current, pageId, restoredDoc);
      pagePlainTextCacheRef.current.delete(pageId);

      updatePageRecord(pageId, (p) => ({ ...p, title: snapshot.title }), { reindexLinks: true });
      setDocRevisionByPage((prev) => ({ ...prev, [pageId]: (prev[pageId] ?? 0) + 1 }));
    },
    [getYDocForPage, pages, updatePageRecord],
  );

  const handleMoveBlocksToPage = useCallback(
    (targetPageId: string, blocks: JSONContent[]) => {
      const targetDoc = getYDocForPage(targetPageId);
      const schema = createYessonSchema();
      const existingFragment = targetDoc.getXmlFragment('prosemirror');
      const currentBlocks: JSONContent[] =
        existingFragment.length > 0
          ? ((readProseMirrorDocFromYDoc(targetDoc, schema).toJSON() as JSONContent).content ?? [])
          : [];
      targetDoc.transact(() => {
        existingFragment.delete(0, existingFragment.length);
      });
      populateYDocFromJson(targetDoc, schema, {
        type: 'doc',
        content: [...currentBlocks, ...blocks],
      });
    },
    [getYDocForPage],
  );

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

  const handleChangePeekMode = useCallback(
    (nextMode: PeekMode) => {
      if (!peekPageId) return;
      if (nextMode === 'full') {
        const snapshot = peekEditorHandleRef.current?.captureViewState();
        if (snapshot) {
          setPendingViewState({ pageId: peekPageId, state: snapshot });
        }
        nav.navigate({
          view: 'page',
          pageId: peekPageId,
          peekPageId: null,
          peekMode: 'full',
        });
      } else {
        // Side <-> Center keeps the exact same PageEditor mounted; preserve scroll + focus cleanly
        const snapshot = peekEditorHandleRef.current?.captureViewState();
        nav.navigate({ peekPageId, peekMode: nextMode });
        if (snapshot) {
          window.requestAnimationFrame(() => {
            peekEditorHandleRef.current?.restoreViewState(snapshot);
          });
        }
      }
    },
    [nav, peekPageId],
  );

  const activePage = activePages.find((p) => p.id === activePageId) ?? activePages[0]!;

  // Live Presence & Hocuspocus room binding for active page (P-M04-02)
  const localPresenceUser = useMemo<PresenceUser>(() => {
    const me = DEFAULT_WORKSPACE_PEOPLE[0];
    const id = me?.id ?? 'local-user';
    const name = me?.name ?? 'You';
    return {
      id,
      name,
      color: pickCollaboratorColor(id),
    };
  }, []);

  const activePageYDoc = getYDocForPage(activePage.id);
  const pageRealtime = usePageRealtime({
    workspaceId: activeWorkspaceId,
    pageId: activePage.id,
    ydoc: activePageYDoc,
    presenceUser: localPresenceUser,
    isOnline: networkStatus.isOnline,
  });
  const useCollaborativeAwareness =
    pageRealtime.connected || pageRealtime.collaborators.length > 0 || Boolean(getRealtimeWsUrl());

  const activePageOfflinePin = useMemo(
    () => offlinePins.find((pin) => pin.pageId === activePage.id) ?? null,
    [activePage.id, offlinePins],
  );
  const activePageSubpageCount = useMemo(
    () => countPageDescendants(activePages, activePage.id),
    [activePage.id, activePages],
  );

  const handleToggleAvailableOffline = useCallback(
    (pageId: string) => {
      const existing = offlinePins.find((p) => p.pageId === pageId);
      if (existing) {
        setOfflinePins((prev) => prev.filter((p) => p.pageId !== pageId));
        void removeOfflinePin(activeWorkspaceId, pageId);
        pushToast({
          message: 'Removed from offline pages',
        });
        return;
      }

      void (async () => {
        const pin = await setOfflinePin(activeWorkspaceId, pageId, false);
        setOfflinePins((prev) => [...prev.filter((p) => p.pageId !== pageId), pin]);
        await offlineYjsRef.current.ensureSynced(activeWorkspaceId, pageId, getYDocForPage(pageId));
        const targetPage = pages.find((p) => p.id === pageId);
        if (targetPage?.databaseCollectionId) {
          const col = dbStore.getCollection(targetPage.databaseCollectionId);
          if (col) {
            await saveDatabaseSliceCache(activeWorkspaceId, col);
          }
        }
        pushToast({
          message: 'Available offline — saved in IndexedDB for offline editing.',
        });
      })();
    },
    [activeWorkspaceId, dbStore, getYDocForPage, offlinePins, pages, pushToast],
  );

  const handleToggleIncludeSubpagesOffline = useCallback(
    (pageId: string) => {
      const existing = offlinePins.find((p) => p.pageId === pageId);
      const nextInclude = !(existing?.includeSubpages ?? false);
      void (async () => {
        const pin = await setOfflinePin(activeWorkspaceId, pageId, nextInclude);
        setOfflinePins((prev) => [...prev.filter((p) => p.pageId !== pageId), pin]);
        if (nextInclude) {
          const subtreeIds = Array.from(collectSubtreeIds(activePages, pageId));
          await offlineYjsRef.current.persistPageSubtree(
            activeWorkspaceId,
            subtreeIds,
            getYDocForPage,
          );
          for (const id of subtreeIds) {
            const sub = activePages.find((p) => p.id === id);
            if (sub?.databaseCollectionId) {
              const col = dbStore.getCollection(sub.databaseCollectionId);
              if (col) {
                await saveDatabaseSliceCache(activeWorkspaceId, col);
              }
            }
          }
          pushToast({
            message: `Sub-pages saved offline (${subtreeIds.length} ${subtreeIds.length === 1 ? 'page' : 'pages'} cached).`,
          });
        } else {
          pushToast({
            message: 'Sub-pages excluded from offline pin',
          });
        }
      })();
    },
    [activePages, activeWorkspaceId, dbStore, getYDocForPage, offlinePins, pushToast],
  );

  const handleJumpToCollaborator = useCallback(
    (collaborator: CollaboratorPresence) => {
      if (!collaborator.activeBlockId) {
        return;
      }
      setHighlightBlock({
        pageId: activePage.id,
        blockUuid: collaborator.activeBlockId,
      });
      setJumpBlockNonce((n) => n + 1);
    },
    [activePage.id],
  );
  const peekPage =
    peekPageId && (peekMode === 'side' || peekMode === 'center')
      ? (activePages.find((p) => p.id === peekPageId) ?? null)
      : null;
  const secondaryPage =
    activePages.find((p) => p.id === secondaryPageId && p.id !== activePage.id) ??
    activePages.find((p) => p.id !== activePage.id) ??
    activePages[0]!;

  const activeBreadcrumbs = useMemo(
    () => getAncestorsForPage(activePage.id),
    [activePage.id, getAncestorsForPage],
  );

  // Desktop multi-tab state machine (P-M10-01)
  const currentTabTitle = useMemo(() => {
    if (activeView === 'home') return 'Home';
    if (activeView === 'inbox') return 'Inbox';
    if (activeView === 'graph') return 'Graph';
    return activePage.title || 'New page';
  }, [activeView, activePage.title]);

  const currentTabIcon = useMemo(() => {
    if (activeView !== 'page') return null;
    return iconToShortString(activePage.icon) || null;
  }, [activeView, activePage.icon]);

  const {
    tabs: desktopTabList,
    activeTabId: desktopActiveTabId,
    activeTab: desktopActiveTab,
    openTab: openDesktopTab,
    closeTab: closeDesktopTab,
    activateTab: activateDesktopTab,
    cycleTab: cycleDesktopTab,
    activateTabIndex: activateDesktopTabIndex,
    reopenClosedTab: reopenClosedDesktopTab,
    updateActiveLocation: updateDesktopTabLocation,
    syncTabMeta: syncDesktopTabMeta,
    reorderTab: reorderDesktopTab,
  } = useDesktopTabs({
    enabled: isDesktop,
    initialLocation: nav.current,
    initialTitle: currentTabTitle,
    initialIcon: currentTabIcon,
  });

  const navCurrent = nav.current;
  const navNavigate = nav.navigate;
  const prevDesktopTabIdRef = useRef<string>(desktopActiveTabId);

  // Sync active tab switch -> nav location
  useEffect(() => {
    if (!isDesktop) return;
    if (prevDesktopTabIdRef.current !== desktopActiveTabId) {
      prevDesktopTabIdRef.current = desktopActiveTabId;
      navNavigate(desktopActiveTab.location, { replace: true });
    }
  }, [isDesktop, desktopActiveTabId, desktopActiveTab.location, navNavigate]);

  // Sync normal nav changes -> active tab entry
  useEffect(() => {
    if (!isDesktop) return;
    if (prevDesktopTabIdRef.current !== desktopActiveTabId) return;
    updateDesktopTabLocation(navCurrent, currentTabTitle, currentTabIcon);
  }, [
    isDesktop,
    desktopActiveTabId,
    updateDesktopTabLocation,
    navCurrent,
    currentTabTitle,
    currentTabIcon,
  ]);

  // Keep open tab titles/icons synced with page renames/icon updates
  useEffect(() => {
    if (!isDesktop) return;
    const map: Record<string, { title: string; icon: string | null }> = {};
    for (const p of activePages) {
      map[p.id] = { title: p.title || 'New page', icon: iconToShortString(p.icon) || null };
    }
    syncDesktopTabMeta(map);
  }, [isDesktop, activePages, syncDesktopTabMeta]);

  const handleOpenPageInBackgroundTab = useCallback(
    (pageId: string) => {
      if (!isDesktop) return;
      const target = activePages.find((p) => p.id === pageId);
      if (!target) return;
      openDesktopTab(
        { view: 'page', pageId: target.id, peekPageId: null, peekMode: 'full' },
        { title: target.title || 'New page', icon: iconToShortString(target.icon) || null },
        { background: true },
      );
    },
    [isDesktop, activePages, openDesktopTab],
  );

  const handleApplyDesktopConfig = useCallback(
    async (next: DesktopConfig) => {
      const saved = await desktopSaveConfig(next);
      setDesktopConfig(saved);
      setConfiguredServerOrigin(saved.activeServerUrl, saved.activeWsUrl);
      if (saved.activeServerUrl) {
        void loadStatus();
      } else {
        setHealth(null);
        setMeta(null);
        setStatusError(null);
      }
    },
    [loadStatus],
  );

  const handleUpdateDesktopShortcuts = useCallback(
    async (quickSearchShortcut: string, quickCaptureShortcut: string) => {
      const updated = await desktopUpdateShortcuts(quickSearchShortcut, quickCaptureShortcut);
      setDesktopConfig(updated);
    },
    [],
  );

  const handleQuickCaptureSubmit = useCallback(
    (payload: { title: string; body: string; parentId: string | null }) => {
      const newPageId = handleCreatePage(payload.parentId, {
        title: payload.title,
        section: 'private',
        navigate: false,
      });
      if (payload.body.trim().length > 0) {
        const ydoc = getYDocForPage(newPageId);
        const paragraphs: JSONContent[] = payload.body.split(/\r?\n/).map((line) => ({
          type: 'paragraph',
          ...(line.length > 0 ? { content: [{ type: 'text', text: line }] } : {}),
        }));
        populateYDocFromJson(ydoc, CACHED_YESSON_SCHEMA, {
          type: 'doc',
          content: paragraphs,
        });
      }
      pushToast({
        message: `Captured "${payload.title}"`,
        action: {
          label: 'Open',
          onClick: () => nav.navigate({ view: 'page', pageId: newPageId }),
        },
      });
    },
    [getYDocForPage, handleCreatePage, nav, pushToast],
  );

  const handleDeepLinkUrl = useCallback(
    (rawUrl: string) => {
      const parsed = parseYessonDeepLink(rawUrl);
      if (!parsed) return;

      switch (parsed.kind) {
        case 'page': {
          const targetPage = activePages.find((p) => p.id === parsed.pageId);
          const resolvedPageId = targetPage ? targetPage.id : parsed.pageId;
          if (parsed.openInNewTab && isDesktop) {
            openDesktopTab(
              { view: 'page', pageId: resolvedPageId, peekPageId: null, peekMode: 'full' },
              {
                title: targetPage?.title || 'New page',
                icon: targetPage ? iconToShortString(targetPage.icon) || null : null,
              },
            );
          } else {
            handleJumpToPageAndBlock(resolvedPageId, parsed.blockId);
            if (parsed.blockId) setJumpBlockNonce((n) => n + 1);
          }
          break;
        }
        case 'block': {
          const resolvedPageId = parsed.pageId ?? activePage.id;
          handleJumpToPageAndBlock(resolvedPageId, parsed.blockId);
          setJumpBlockNonce((n) => n + 1);
          break;
        }
        case 'database': {
          const dbPage = activePages.find((p) => p.databaseCollectionId === parsed.collectionId);
          if (dbPage) {
            if (parsed.openInNewTab && isDesktop) {
              openDesktopTab(
                { view: 'page', pageId: dbPage.id, peekPageId: null, peekMode: 'full' },
                { title: dbPage.title || 'Database', icon: iconToShortString(dbPage.icon) || null },
              );
            } else {
              navNavigate({ view: 'page', pageId: dbPage.id, peekPageId: null, peekMode: 'full' });
            }
          }
          break;
        }
        case 'view': {
          const label =
            parsed.view === 'home' ? 'Home' : parsed.view === 'inbox' ? 'Inbox' : 'Graph';
          if (parsed.openInNewTab && isDesktop) {
            openDesktopTab(
              { view: parsed.view, pageId: activePage.id, peekPageId: null, peekMode: 'full' },
              { title: label, icon: null },
            );
          } else {
            navNavigate({ view: parsed.view });
          }
          break;
        }
        case 'search': {
          setSearchInitialQuery(parsed.query);
          setSearchOpen(true);
          break;
        }
        case 'quick-capture': {
          setQuickCaptureDraft({ title: parsed.title, body: parsed.body });
          setQuickCaptureOpen(true);
          break;
        }
      }
    },
    [activePage.id, activePages, openDesktopTab, handleJumpToPageAndBlock, isDesktop, navNavigate],
  );

  const handleDeepLinkRef = useRef(handleDeepLinkUrl);
  handleDeepLinkRef.current = handleDeepLinkUrl;

  // Desktop lifecycle: load persisted config, drain cold-start deep link, subscribe to Rust events
  useEffect(() => {
    if (!isDesktop) return;
    let cancelled = false;
    const unsubs: Array<() => void> = [];

    void (async () => {
      const cfg = await desktopGetConfig();
      if (cancelled) return;
      setDesktopConfig(cfg);
      setConfiguredServerOrigin(cfg.activeServerUrl, cfg.activeWsUrl);
      if (!cfg.onboardingCompleted) {
        setServerPickerOpen(true);
      } else if (cfg.activeServerUrl) {
        void loadStatus();
      }

      const pendingLink = await desktopTakePendingDeepLink();
      if (!cancelled && pendingLink) {
        handleDeepLinkRef.current(pendingLink);
      }

      const u1 = await listenDesktopEvent<string>('yesson://deep-link', (url) => {
        handleDeepLinkRef.current(url);
      });
      const u2 = await listenDesktopEvent<void>('yesson://open-quick-search', () => {
        setSearchOpen(true);
      });
      const u3 = await listenDesktopEvent<void>('yesson://open-quick-capture', () => {
        setQuickCaptureDraft({ title: '', body: '' });
        setQuickCaptureOpen(true);
      });
      const u4 = await listenDesktopEvent<void>('yesson://open-server-picker', () => {
        setServerPickerOpen(true);
      });
      if (cancelled) {
        u1();
        u2();
        u3();
        u4();
      } else {
        unsubs.push(u1, u2, u3, u4);
      }
    })();

    return () => {
      cancelled = true;
      for (const unsub of unsubs) unsub();
    };
  }, [isDesktop, loadStatus]);

  // Desktop-only tab keyboard shortcuts (Ctrl+T, Ctrl+W, Ctrl+Tab, Ctrl+Shift+T, Ctrl+1..9)
  useEffect(() => {
    if (!isDesktop) return;
    const onDesktopTabKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const lower = e.key.toLowerCase();

      if (lower === 't' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        openDesktopTab(
          { view: 'home', pageId: activePage.id, peekPageId: null, peekMode: 'full' },
          { title: 'Home', icon: null },
        );
        return;
      }
      if (lower === 't' && e.shiftKey && !e.altKey) {
        e.preventDefault();
        reopenClosedDesktopTab();
        return;
      }
      if (lower === 'w' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        closeDesktopTab(desktopActiveTabId);
        return;
      }
      if (e.key === 'Tab' && e.ctrlKey && !e.altKey) {
        e.preventDefault();
        cycleDesktopTab(e.shiftKey ? -1 : 1);
        return;
      }
      if (!e.shiftKey && !e.altKey && e.key >= '1' && e.key <= '9') {
        const idx = Number(e.key) - 1;
        if (idx < desktopTabList.length) {
          e.preventDefault();
          activateDesktopTabIndex(idx);
        }
      }
    };

    window.addEventListener('keydown', onDesktopTabKeyDown, true);
    return () => window.removeEventListener('keydown', onDesktopTabKeyDown, true);
  }, [
    isDesktop,
    activePage.id,
    desktopActiveTabId,
    desktopTabList.length,
    openDesktopTab,
    reopenClosedDesktopTab,
    closeDesktopTab,
    cycleDesktopTab,
    activateDesktopTabIndex,
  ]);

  // Native OS notification bridge from Yesson Inbox (local + self-hosted server polling)
  const notifiedIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!isDesktop) return;
    if (notifiedIdsRef.current === null) {
      notifiedIdsRef.current = new Set(workspaceNotifications.map((n) => n.id));
      return;
    }
    if (!desktopConfig.nativeNotifications) return;
    for (const n of workspaceNotifications) {
      if (!notifiedIdsRef.current.has(n.id)) {
        notifiedIdsRef.current.add(n.id);
        if (!n.isRead && !n.isArchived) {
          void desktopSendNotification({ title: n.title, body: n.body });
        }
      }
    }
  }, [isDesktop, desktopConfig.nativeNotifications, workspaceNotifications]);

  useEffect(() => {
    if (!isDesktop || !desktopConfig.activeServerUrl || !isUuidV7(activeWorkspaceId)) return;
    let cancelled = false;
    const pollInbox = async () => {
      try {
        const root = getServerRootUrl();
        const url = `${root}/internal/inbox?workspace_id=${encodeURIComponent(activeWorkspaceId)}&user_id=${encodeURIComponent(currentUser.id)}&filter=unread`;
        const res = await fetch(url, { credentials: 'include' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          notifications?: Array<{
            id: string;
            workspace_id: string;
            user_id: string;
            kind: LocalNotificationKind;
            title: string;
            body: string;
            page_id?: string | null;
            block_id?: string | null;
            is_read: boolean;
            is_archived: boolean;
            created_at: string;
          }>;
        };
        if (!Array.isArray(data.notifications) || cancelled) return;
        setNotifications((prev) => {
          const existing = new Set(prev.map((item) => item.id));
          const incoming: LocalInboxNotification[] = [];
          for (const item of data.notifications ?? []) {
            if (existing.has(item.id)) continue;
            incoming.push({
              id: item.id,
              workspaceId: item.workspace_id,
              userId: item.user_id,
              kind: item.kind,
              title: item.title,
              body: item.body,
              pageId: item.page_id ?? null,
              pageTitle: '',
              blockUuid: item.block_id ?? null,
              actorName: null,
              reminderId: null,
              isRead: item.is_read,
              isArchived: item.is_archived,
              createdAt: item.created_at,
            });
          }
          return incoming.length > 0 ? [...incoming, ...prev] : prev;
        });
      } catch {
        // Ignore transient network errors when polling self-hosted server
      }
    };
    void pollInbox();
    const timer = window.setInterval(() => void pollInbox(), 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isDesktop, desktopConfig.activeServerUrl, activeWorkspaceId, currentUser.id]);

  // Centralized Keyboard Shortcut Registry & Context Stack (SDD-02 §2.4, P-M02-04)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
        serverPickerOpen ||
        quickCaptureOpen ||
        hasActiveOverlay(),
      );

      const inSecondarySplitPane =
        splitView &&
        target instanceof Element &&
        target.closest('[data-testid="split-pane-secondary"]') !== null;

      const activeEditorHandle = peekPageId
        ? (peekEditorHandleRef.current ?? primaryEditorHandleRef.current)
        : inSecondarySplitPane
          ? (secondaryEditorHandleRef.current ?? primaryEditorHandleRef.current)
          : primaryEditorHandleRef.current;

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

      // Respect ProseMirror's own Escape (block-select) and Mod-d (block duplicate) when no modal is open
      if (
        e.defaultPrevented &&
        !hasOpenModal &&
        (matched.id === 'escape_stack' || matched.id === 'duplicate_block')
      ) {
        return;
      }

      switch (matched.id) {
        case 'escape_stack': {
          // Portal popovers/dialogs/DB modals registered in @yesson/ui escapeStack handle Escape in capture phase.
          // Strict LIFO fallback for App-managed layers:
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
            setPendingCommentTarget(null);
            pendingInlineMarkApplierRef.current = null;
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
          toggleThemeQuick();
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
          if (activePage.parentId) {
            nav.navigate({ view: 'page', pageId: activePage.parentId });
          }
          return;
        }
        case 'new_page': {
          e.preventDefault();
          handleCreatePage(null, {
            section: activePage.section ?? 'private',
            teamspaceId: activePage.teamspaceId ?? null,
          });
          return;
        }
        case 'move_to': {
          e.preventDefault();
          setMoveModalPageId(activePage.id);
          return;
        }
        case 'duplicate_block': {
          e.preventDefault();
          if (inEditor && activeEditorHandle?.duplicateActiveBlock()) {
            return;
          }
          handleDuplicatePage(activePage.id);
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
    activePage.id,
    activePage.parentId,
    activePage.section,
    activePage.teamspaceId,
    commentsOpen,
    quickCaptureOpen,
    serverPickerOpen,
    handleCreatePage,
    handleDuplicatePage,
    historyOpen,
    localGraphOpen,
    moveModalPageId,
    nav,
    peekPageId,
    searchOpen,
    setCommentsOpen,
    setHistoryOpen,
    setLocalGraphOpen,
    setUpdatesOpen,
    settingsOpen,
    shortcutsOpen,
    splitView,
    teamspaceModalOpen,
    templatesOpen,
    handleToggleSidebarCollapsed,
    toggleThemeQuick,
    trashOpen,
    updatesOpen,
  ]);

  const handleOpenImportedDatabase = useCallback(
    (collectionId: string, title: string) => {
      const newPageId = createUuidV7();
      const now = new Date().toISOString();
      const parentPage = pages.find((p) => p.id === activePageId) ?? null;
      const newPage: WorkspacePageRecord = {
        id: newPageId,
        workspaceId: activeWorkspaceId,
        section: parentPage?.section ?? 'private',
        teamspaceId: parentPage?.teamspaceId ?? null,
        title,
        icon: { type: 'emoji', value: '📊' },
        cover: null,
        parentId: null,
        sortOrder: (pages.reduce((m, p) => Math.max(m, p.sortOrder), 0) || 0) + 1000,
        settings: { ...DEFAULT_PAGE_SETTINGS, fullWidth: true },
        isLocked: false,
        deletedAt: null,
        createdBy: 'person-alex',
        createdAt: now,
        updatedAt: now,
        databaseCollectionId: collectionId,
      };
      setPages((prev) => [...prev, newPage]);
      nav.navigate({ view: 'page', pageId: newPageId, peekPageId: null, peekMode: 'full' });
    },
    [activePageId, activeWorkspaceId, nav, pages],
  );

  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ collectionId: string; title: string }>).detail;
      if (detail?.collectionId) {
        handleOpenImportedDatabase(detail.collectionId, detail.title || 'Imported CSV');
      }
    };
    window.addEventListener('yesson:open-imported-database', handler);
    return () => window.removeEventListener('yesson:open-imported-database', handler);
  }, [handleOpenImportedDatabase]);

  const handleCreateFullPageDatabase = useCallback(
    (title: string): { pageId: string; collectionId: string } => {
      const col = dbStore.createCollection({ title, isInline: false });
      const newPageId = createUuidV7();
      const now = new Date().toISOString();
      const parentPage = pages.find((p) => p.id === activePageId) ?? null;
      const newPage: WorkspacePageRecord = {
        id: newPageId,
        workspaceId: activeWorkspaceId,
        section: parentPage?.section ?? 'private',
        teamspaceId: parentPage?.teamspaceId ?? null,
        title: col.title,
        icon: { type: 'emoji', value: '▦' },
        cover: null,
        parentId: activePageId,
        sortOrder: (pages.reduce((m, p) => Math.max(m, p.sortOrder), 0) || 0) + 1000,
        settings: { ...DEFAULT_PAGE_SETTINGS, fullWidth: true },
        isLocked: false,
        deletedAt: null,
        createdBy: 'person-alex',
        createdAt: now,
        updatedAt: now,
        databaseCollectionId: col.id,
      };
      setPages((prev) => [...prev, newPage]);
      nav.navigate({ view: 'page', pageId: newPageId, peekPageId: null, peekMode: 'full' });
      return { pageId: newPageId, collectionId: col.id };
    },
    [activePageId, activeWorkspaceId, dbStore, nav, pages],
  );

  const handleExpandDatabaseFullPage = useCallback(
    (collectionId: string) => {
      const existing = pages.find((p) => p.databaseCollectionId === collectionId && !p.deletedAt);
      if (existing) {
        nav.navigate({ view: 'page', pageId: existing.id, peekPageId: null, peekMode: 'full' });
        return;
      }
      const col = dbStore.getCollection(collectionId);
      if (!col) return;
      const now = new Date().toISOString();
      const newPageId = createUuidV7();
      const parentPage = pages.find((p) => p.id === activePageId);
      const newPage: WorkspacePageRecord = {
        id: newPageId,
        workspaceId: activeWorkspaceId,
        section: parentPage?.section ?? 'private',
        teamspaceId: parentPage?.teamspaceId ?? null,
        title: col.title || 'Untitled Database',
        icon: { type: 'emoji', value: col.icon || '▦' },
        cover: null,
        parentId: activePageId,
        sortOrder: (pages.reduce((m, p) => Math.max(m, p.sortOrder), 0) || 0) + 1000,
        settings: { ...DEFAULT_PAGE_SETTINGS, fullWidth: true },
        isLocked: false,
        deletedAt: null,
        createdBy: 'person-alex',
        createdAt: now,
        updatedAt: now,
        databaseCollectionId: col.id,
      };
      setPages((prev) => [...prev, newPage]);
      nav.navigate({ view: 'page', pageId: newPageId, peekPageId: null, peekMode: 'full' });
    },
    [activePageId, activeWorkspaceId, dbStore, nav, pages],
  );

  const handleOpenDatabaseRowPage = useCallback(
    (
      collectionId: string,
      rowId: string,
      rowTitle: string,
      peekPreference: DatabasePeekPreference,
    ) => {
      const col = dbStore.getCollection(collectionId);
      const row = col?.rows.find((r) => r.id === rowId);

      // Populate Y.Doc 'prosemirror' fragment with template/feed body blocks once on first open
      if (row?.initialBodyBlocks && row.initialBodyBlocks.length > 0) {
        const ydoc = getYDocForPage(rowId);
        seedRowYDocIfEmpty(ydoc, row.initialBodyBlocks);
      }

      setPages((prev) => {
        const existing = prev.find((p) => p.id === rowId);
        const rowIcon: PageIcon | null = row?.icon
          ? { type: 'emoji', value: row.icon }
          : { type: 'emoji', value: '📄' };
        const rowCover: PageCover | null = row?.cover
          ? {
              type: row.cover.startsWith('linear-gradient') ? 'gradient' : 'url',
              value: row.cover,
              position: row.coverPosition ?? 50,
            }
          : null;

        if (existing) {
          return prev.map((p) =>
            p.id === rowId
              ? {
                  ...p,
                  title: row?.title || rowTitle || p.title,
                  icon: row?.icon ? rowIcon : p.icon,
                  cover: rowCover ?? p.cover,
                  databaseRowMeta: { collectionId, rowId },
                }
              : p,
          );
        }
        const now = new Date().toISOString();
        return [
          ...prev,
          {
            id: rowId,
            workspaceId: activeWorkspaceId,
            section: 'private',
            teamspaceId: null,
            title: row?.title || rowTitle || 'Untitled',
            icon: rowIcon,
            cover: rowCover,
            parentId: null,
            sortOrder: (prev.reduce((m, p) => Math.max(m, p.sortOrder), 0) || 0) + 1000,
            settings: { ...DEFAULT_PAGE_SETTINGS },
            isLocked: false,
            deletedAt: null,
            createdBy: 'person-alex',
            createdAt: now,
            updatedAt: now,
            databaseRowMeta: { collectionId, rowId },
          },
        ];
      });
      if (peekPreference === 'full') {
        nav.navigate({ view: 'page', pageId: rowId, peekPageId: null, peekMode: 'full' });
      } else {
        nav.navigate({ peekPageId: rowId, peekMode: peekPreference });
      }
    },
    [activeWorkspaceId, dbStore, getYDocForPage, nav],
  );

  const consumePendingViewState = useCallback(() => {
    setPendingViewState(null);
  }, []);

  // Collaboration helpers: activity feed, Inbox delivery, comments, suggestions, page follows (P-M04-03)
  const pushCollaborationNotification = useCallback(
    (
      kind: LocalNotificationKind,
      title: string,
      body: string,
      pageId: string,
      blockUuid: string | null = null,
    ) => {
      const targetPage = pages.find((p) => p.id === pageId);
      setNotifications((prev) => [
        {
          id: createUuidV7(),
          workspaceId: activeWorkspaceId,
          userId: currentUser.id,
          kind,
          title,
          body,
          pageId,
          pageTitle: targetPage?.title || 'Untitled',
          blockUuid,
          actorName: currentUser.name,
          reminderId: null,
          isRead: false,
          isArchived: false,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
    },
    [activeWorkspaceId, currentUser.id, currentUser.name, pages],
  );

  const recordPageActivity = useCallback(
    (pageId: string, category: ClientPageActivityCategory, eventType: string, summary: string) => {
      const item: ClientPageActivityItem = {
        id: createUuidV7(),
        pageId,
        category,
        eventType,
        actorId: currentUser.id,
        actorName: currentUser.name,
        actorAvatar: currentUser.avatar,
        summary,
        createdAt: new Date().toISOString(),
      };
      setActivitiesByPage((prev) => ({
        ...prev,
        [pageId]: [item, ...(prev[pageId] ?? [])],
      }));
    },
    [currentUser],
  );

  const handleCreateCommentThread = useCallback(
    (
      pageId: string,
      draft: PendingCommentDraft,
      body: string,
      mentions: string[],
      attachments: ClientCommentAttachment[],
    ) => {
      const threadId = createUuidV7();
      const now = new Date().toISOString();
      const inlineMarkId = draft.anchorType === 'inline' ? threadId : (draft.inlineMarkId ?? null);

      if (draft.anchorType === 'inline' && pendingInlineMarkApplierRef.current) {
        pendingInlineMarkApplierRef.current(threadId);
        pendingInlineMarkApplierRef.current = null;
      }

      const newThread: ClientCommentThread = {
        id: threadId,
        pageId,
        anchorType: draft.anchorType,
        blockId: draft.blockId ?? null,
        inlineMarkId,
        propertyId: draft.propertyId ?? null,
        propertyName: draft.propertyName ?? null,
        quotedText: draft.quotedText ?? '',
        status: 'open',
        createdBy: currentUser.id,
        resolvedBy: null,
        resolvedAt: null,
        createdAt: now,
        updatedAt: now,
        messages: [
          {
            id: createUuidV7(),
            threadId,
            authorId: currentUser.id,
            authorName: currentUser.name,
            authorAvatar: currentUser.avatar,
            body,
            mentions,
            attachments,
            reactions: [],
            createdAt: now,
            editedAt: null,
          },
        ],
      };

      setCommentsByPage((prev) => ({
        ...prev,
        [pageId]: [newThread, ...(prev[pageId] ?? [])],
      }));
      setActiveCommentThreadId(threadId);
      setPendingCommentTarget(null);

      recordPageActivity(
        pageId,
        'comment',
        'comment.created',
        draft.quotedText
          ? `Commented on "${draft.quotedText.slice(0, 50)}": ${body.slice(0, 100)}`
          : draft.propertyName
            ? `Commented on property "${draft.propertyName}": ${body.slice(0, 100)}`
            : `Added comment: ${body.slice(0, 120)}`,
      );

      if (mentions.length > 0) {
        pushCollaborationNotification(
          'mention',
          `${currentUser.name} mentioned you in a comment`,
          body.slice(0, 200),
          pageId,
          draft.blockId ?? null,
        );
      } else if (followedPageIds[pageId]) {
        pushCollaborationNotification(
          'comment_reply',
          `New comment by ${currentUser.name}`,
          body.slice(0, 200),
          pageId,
          draft.blockId ?? null,
        );
      }
    },
    [currentUser, followedPageIds, pushCollaborationNotification, recordPageActivity],
  );

  const handleAddCommentReply = useCallback(
    (
      pageId: string,
      threadId: string,
      body: string,
      mentions: string[],
      attachments: ClientCommentAttachment[],
    ) => {
      const now = new Date().toISOString();
      const msg = {
        id: createUuidV7(),
        threadId,
        authorId: currentUser.id,
        authorName: currentUser.name,
        authorAvatar: currentUser.avatar,
        body,
        mentions,
        attachments,
        reactions: [],
        createdAt: now,
        editedAt: null,
      };
      setCommentsByPage((prev) => ({
        ...prev,
        [pageId]: (prev[pageId] ?? []).map((t) =>
          t.id === threadId ? { ...t, updatedAt: now, messages: [...t.messages, msg] } : t,
        ),
      }));

      recordPageActivity(
        pageId,
        'comment',
        'comment.replied',
        `Replied to comment: ${body.slice(0, 120)}`,
      );
      pushCollaborationNotification(
        mentions.length > 0 ? 'mention' : 'comment_reply',
        mentions.length > 0
          ? `${currentUser.name} mentioned you in a reply`
          : `New comment reply from ${currentUser.name}`,
        body.slice(0, 200),
        pageId,
        null,
      );
    },
    [currentUser, pushCollaborationNotification, recordPageActivity],
  );

  const handleToggleCommentReaction = useCallback(
    (pageId: string, threadId: string, messageId: string, emoji: string) => {
      setCommentsByPage((prev) => ({
        ...prev,
        [pageId]: (prev[pageId] ?? []).map((t) => {
          if (t.id !== threadId) return t;
          return {
            ...t,
            messages: t.messages.map((m) => {
              if (m.id !== messageId) return m;
              const existing = m.reactions.find((r) => r.emoji === emoji);
              let nextReactions = m.reactions;
              if (existing) {
                const hasMe = existing.userIds.includes(currentUser.id);
                const nextUsers = hasMe
                  ? existing.userIds.filter((id) => id !== currentUser.id)
                  : [...existing.userIds, currentUser.id];
                nextReactions =
                  nextUsers.length === 0
                    ? m.reactions.filter((r) => r.emoji !== emoji)
                    : m.reactions.map((r) =>
                        r.emoji === emoji
                          ? { ...r, userIds: nextUsers, count: nextUsers.length }
                          : r,
                      );
              } else {
                nextReactions = [...m.reactions, { emoji, userIds: [currentUser.id], count: 1 }];
              }
              return { ...m, reactions: nextReactions };
            }),
          };
        }),
      }));
    },
    [currentUser.id],
  );

  const handleSetCommentThreadStatus = useCallback(
    (pageId: string, threadId: string, status: 'open' | 'resolved') => {
      const now = new Date().toISOString();
      setCommentsByPage((prev) => ({
        ...prev,
        [pageId]: (prev[pageId] ?? []).map((t) =>
          t.id === threadId
            ? {
                ...t,
                status,
                resolvedBy: status === 'resolved' ? currentUser.id : null,
                resolvedAt: status === 'resolved' ? now : null,
                updatedAt: now,
              }
            : t,
        ),
      }));
      recordPageActivity(
        pageId,
        'comment',
        status === 'resolved' ? 'comment.resolved' : 'comment.reopened',
        status === 'resolved' ? 'Resolved a comment thread' : 'Reopened a comment thread',
      );
    },
    [currentUser.id, recordPageActivity],
  );

  const handleEditCommentMessage = useCallback(
    (pageId: string, threadId: string, messageId: string, newBody: string) => {
      const now = new Date().toISOString();
      setCommentsByPage((prev) => ({
        ...prev,
        [pageId]: (prev[pageId] ?? []).map((t) =>
          t.id === threadId
            ? {
                ...t,
                updatedAt: now,
                messages: t.messages.map((m) =>
                  m.id === messageId ? { ...m, body: newBody, editedAt: now } : m,
                ),
              }
            : t,
        ),
      }));
    },
    [],
  );

  const handleDeleteCommentMessage = useCallback(
    (pageId: string, threadId: string, messageId: string) => {
      setCommentsByPage((prev) => {
        const updatedThreads = (prev[pageId] ?? [])
          .map((t) =>
            t.id === threadId
              ? { ...t, messages: t.messages.filter((m) => m.id !== messageId) }
              : t,
          )
          .filter((t) => t.messages.length > 0);
        return { ...prev, [pageId]: updatedThreads };
      });
    },
    [],
  );

  const handleChangeActorAndPermission = useCallback(
    (user: WorkspacePerson, level: ClientPermissionLevel) => {
      setCurrentUser(user);
      setPermissionLevel(level);
      if (level === 'can_view') {
        setSuggestingMode(false);
      }
      recordPageActivity(
        activePage.id,
        'permission',
        'permission_rule.upserted',
        `Switched active role for ${user.name} to ${PERMISSION_LEVEL_LABELS[level]}`,
      );
      if (followedPageIds[activePage.id]) {
        pushCollaborationNotification(
          'page_update',
          `Permissions updated on "${activePage.title || 'Untitled'}"`,
          `${user.name} set to ${PERMISSION_LEVEL_LABELS[level]}`,
          activePage.id,
          null,
        );
      }
    },
    [
      activePage.id,
      activePage.title,
      followedPageIds,
      pushCollaborationNotification,
      recordPageActivity,
    ],
  );

  const activeCommentsPageId = pendingCommentTarget?.pageId ?? peekPage?.id ?? activePage.id;
  const activePageComments = commentsByPage[activeCommentsPageId] ?? [];
  const activePageOpenCommentsCount = (commentsByPage[activePage.id] ?? []).filter(
    (t) => t.status === 'open',
  ).length;
  const activePageActivities = activitiesByPage[activePage.id] ?? [];
  const isFollowingActivePage = Boolean(followedPageIds[activePage.id]);

  const activePageShareState = useMemo(
    () => resolvePageShareState(activePage.id, activePages, shareConfigs),
    [activePage.id, activePages, shareConfigs],
  );

  const peekPageShareState = useMemo(
    () => (peekPage ? resolvePageShareState(peekPage.id, activePages, shareConfigs) : null),
    [peekPage, activePages, shareConfigs],
  );

  const handleShareInviteForPage = useCallback(
    (targetPageId: string, payload: ShareInvitePayload) => {
      setShareConfigs((prev) => ({
        ...prev,
        [targetPageId]: upsertShareRuleInConfig(prev[targetPageId], {
          id: createUuidV7(),
          subjectType: payload.subjectType,
          subjectId: payload.subjectId,
          displayName: payload.displayName,
          email: payload.email,
          avatar: payload.avatar,
          level: payload.level,
          ...(payload.pending ? { pending: true } : {}),
        }),
      }));
      recordPageActivity(
        targetPageId,
        'permission',
        'permission_rule.upserted',
        `Shared with ${payload.displayName} (${PERMISSION_LEVEL_LABELS[payload.level]})`,
      );
    },
    [recordPageActivity],
  );

  const handleShareUpdateEntryLevelForPage = useCallback(
    (
      targetPageId: string,
      resolvedEntries: ResolvedPageShareState['entries'],
      subjectType: ClientShareSubjectType,
      subjectId: string,
      level: ClientPermissionLevel,
    ) => {
      const existingEntry = resolvedEntries.find(
        (e) => e.subjectType === subjectType && e.subjectId === subjectId,
      );
      const displayName = existingEntry?.displayName ?? subjectId;
      setShareConfigs((prev) => ({
        ...prev,
        [targetPageId]: upsertShareRuleInConfig(prev[targetPageId], {
          id: existingEntry?.id ?? createUuidV7(),
          subjectType,
          subjectId,
          displayName,
          email: existingEntry?.email ?? null,
          avatar: existingEntry?.avatar ?? '👤',
          level,
          ...(existingEntry?.pending ? { pending: true } : {}),
        }),
      }));
      recordPageActivity(
        targetPageId,
        'permission',
        'permission_rule.upserted',
        `Updated ${displayName} access to ${PERMISSION_LEVEL_LABELS[level]}`,
      );
    },
    [recordPageActivity],
  );

  const handleShareRemoveEntryForPage = useCallback(
    (
      targetPageId: string,
      resolvedEntries: ResolvedPageShareState['entries'],
      subjectType: ClientShareSubjectType,
      subjectId: string,
    ) => {
      const existingEntry = resolvedEntries.find(
        (e) => e.subjectType === subjectType && e.subjectId === subjectId,
      );
      setShareConfigs((prev) => ({
        ...prev,
        [targetPageId]: removeShareRuleFromConfig(prev[targetPageId], subjectType, subjectId),
      }));
      recordPageActivity(
        targetPageId,
        'permission',
        'permission_rule.deleted',
        `Removed access for ${existingEntry?.displayName ?? subjectId}`,
      );
    },
    [recordPageActivity],
  );

  const handleShareUpdateGeneralAccessForPage = useCallback(
    (targetPageId: string, mode: ClientGeneralAccessMode, level: ClientPermissionLevel | null) => {
      setShareConfigs((prev) => {
        const base = prev[targetPageId] ?? EMPTY_SHARE_CONFIG;
        return {
          ...prev,
          [targetPageId]: {
            ...base,
            generalAccess: { mode, level: mode === 'private' ? null : (level ?? 'can_view') },
          },
        };
      });
      const label =
        mode === 'private'
          ? 'Private'
          : mode === 'workspace'
            ? `Anyone in workspace (${PERMISSION_LEVEL_LABELS[level ?? 'can_view']})`
            : `Anyone with link (${PERMISSION_LEVEL_LABELS[level ?? 'can_view']})`;
      recordPageActivity(
        targetPageId,
        'permission',
        'share.general_access_updated',
        `Changed General Access to ${label}`,
      );
    },
    [recordPageActivity],
  );

  const handleShareToggleRestrictAccessForPage = useCallback(
    (targetPageId: string, restrict: boolean) => {
      setShareConfigs((prev) => {
        const base = prev[targetPageId] ?? EMPTY_SHARE_CONFIG;
        let next = { ...base, restrictAccess: restrict };
        if (restrict) {
          // Mirror server behavior: ensure current actor keeps explicit full_access when restricting.
          next = upsertShareRuleInConfig(next, {
            id: createUuidV7(),
            subjectType: 'user',
            subjectId: currentUser.id,
            displayName: currentUser.name,
            email: personEmail(currentUser),
            avatar: currentUser.avatar,
            level: 'full_access',
          });
        }
        return { ...prev, [targetPageId]: next };
      });
      recordPageActivity(
        targetPageId,
        'permission',
        'block.restrict_access_updated',
        restrict ? 'Enabled Restrict access (broke inheritance)' : 'Disabled Restrict access',
      );
    },
    [currentUser, recordPageActivity],
  );

  const handleShareInvite = useCallback(
    (payload: ShareInvitePayload) => handleShareInviteForPage(activePage.id, payload),
    [activePage.id, handleShareInviteForPage],
  );

  const handleShareUpdateEntryLevel = useCallback(
    (subjectType: ClientShareSubjectType, subjectId: string, level: ClientPermissionLevel) =>
      handleShareUpdateEntryLevelForPage(
        activePage.id,
        activePageShareState.entries,
        subjectType,
        subjectId,
        level,
      ),
    [activePage.id, activePageShareState.entries, handleShareUpdateEntryLevelForPage],
  );

  const handleShareRemoveEntry = useCallback(
    (subjectType: ClientShareSubjectType, subjectId: string) =>
      handleShareRemoveEntryForPage(
        activePage.id,
        activePageShareState.entries,
        subjectType,
        subjectId,
      ),
    [activePage.id, activePageShareState.entries, handleShareRemoveEntryForPage],
  );

  const handleShareUpdateGeneralAccess = useCallback(
    (mode: ClientGeneralAccessMode, level: ClientPermissionLevel | null) =>
      handleShareUpdateGeneralAccessForPage(activePage.id, mode, level),
    [activePage.id, handleShareUpdateGeneralAccessForPage],
  );

  const handleShareToggleRestrictAccess = useCallback(
    (restrict: boolean) => handleShareToggleRestrictAccessForPage(activePage.id, restrict),
    [activePage.id, handleShareToggleRestrictAccessForPage],
  );

  const renderPageEditor = (page: WorkspacePageRecord, role: 'primary' | 'secondary' | 'peek') => {
    const pageTeamspace = page.teamspaceId
      ? teamspaces.find((t) => t.id === page.teamspaceId)
      : undefined;
    const pageEffectiveSecurityPolicy = resolveClientEffectiveSecurityPolicy(
      activeWorkspaceSecurityPolicy,
      page.teamspaceId ?? null,
      pageTeamspace?.securityPolicy,
    );

    if (page.databaseCollectionId) {
      return (
        <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden px-8 pt-6 pb-4">
          <DatabaseViewContainer
            workspaceId={activeWorkspaceId}
            collectionId={page.databaseCollectionId}
            mode="full-page"
            people={DEFAULT_WORKSPACE_PEOPLE}
            startOfWeek={prefs.startOfWeek}
            permissionLevel={permissionLevel}
            isOffline={isOffline}
            activePeekRowId={peekPage?.databaseRowMeta?.rowId ?? null}
            onClosePeek={() => nav.navigate({ peekPageId: null, peekMode: 'full' })}
            onOpenRowPage={handleOpenDatabaseRowPage}
            onOpenImportedDatabase={handleOpenImportedDatabase}
            apiBaseUrl={getConfiguredServerOrigin() ?? ''}
            securityPolicy={pageEffectiveSecurityPolicy}
          />
        </div>
      );
    }

    const isPrimary = role === 'primary';
    const isPeek = role === 'peek';
    const testId =
      role === 'secondary'
        ? 'yesson-editor-secondary'
        : role === 'peek'
          ? 'yesson-editor-peek'
          : 'yesson-editor';

    return (
      <PageEditor
        key={`${page.id}-rev-${docRevisionByPage[page.id] ?? 0}`}
        pageId={page.id}
        apiBaseUrl={getConfiguredServerOrigin() ?? ''}
        pageTitle={page.title}
        onChangeTitle={(nextTitle) => handleRenamePage(page.id, nextTitle)}
        pageIcon={page.icon}
        onChangeIcon={(nextIcon: PageIcon | null) => handleChangePageIcon(page.id, nextIcon)}
        pageCover={page.cover}
        onChangeCover={(nextCover: PageCover | null) => {
          updatePageRecord(page.id, (p) => ({ ...p, cover: nextCover }));
          if (page.databaseRowMeta) {
            dbStore.updateRow(page.databaseRowMeta.collectionId, page.databaseRowMeta.rowId, {
              cover: nextCover?.value ?? null,
              coverPosition: nextCover?.position ?? 50,
            });
          }
        }}
        pageSettings={page.settings}
        onChangeSettings={(patch: Partial<PageSettingsState>) =>
          updatePageRecord(page.id, (p) => ({ ...p, settings: { ...p.settings, ...patch } }))
        }
        isLocked={page.isLocked}
        onToggleLock={() => updatePageRecord(page.id, (p) => ({ ...p, isLocked: !p.isLocked }))}
        snapshots={snapshotsByPage[page.id] ?? []}
        onSaveSnapshot={(md) => handleSaveSnapshot(page.id, md)}
        onRestoreSnapshot={(snap) => handleRestoreSnapshot(page.id, snap)}
        onDuplicatePage={() => handleDuplicatePage(page.id)}
        onOpenMoveModal={() => setMoveModalPageId(page.id)}
        onDeleteToTrash={() => handleTrashPage(page.id)}
        ancestors={[
          { id: 'workspace', title: activeWorkspace.name, icon: activeWorkspace.icon },
          ...getAncestorsForPage(page.id),
        ]}
        pages={pageSummaries}
        onNavigatePage={(id) => {
          if (activePages.some((p) => p.id === id)) {
            if (role === 'secondary') setSecondaryPageId(id);
            else if (role === 'peek') nav.navigate({ peekPageId: id, peekMode });
            else nav.navigate({ view: 'page', pageId: id });
          }
        }}
        onCreateChildPage={handleCreateChildPageFromEditor}
        onCreateFullPageDatabase={handleCreateFullPageDatabase}
        onOpenDatabaseRowPage={handleOpenDatabaseRowPage}
        activePeekRowId={peekPage?.databaseRowMeta?.rowId ?? null}
        onClosePeek={() => nav.navigate({ peekPageId: null, peekMode: 'full' })}
        onExpandFullPageDatabase={handleExpandDatabaseFullPage}
        databaseRowMeta={page.databaseRowMeta}
        startOfWeek={prefs.startOfWeek}
        onMoveBlocksToPage={handleMoveBlocksToPage}
        people={DEFAULT_WORKSPACE_PEOPLE}
        onScheduleReminder={handleScheduleReminder}
        onMentionPerson={handleMentionPerson}
        highlightBlockUuid={
          isPrimary && highlightBlock?.pageId === page.id ? highlightBlock.blockUuid : null
        }
        jumpBlockNonce={isPrimary ? jumpBlockNonce : 0}
        ydoc={getYDocForPage(page.id)}
        isOffline={isOffline}
        deferEmptyContentSeed={
          pageRealtime.canConnectRemote ||
          !offlineYjsRef.current.get(activeWorkspaceId, page.id)?.synced
        }
        awareness={
          isPrimary && page.id === activePage.id && useCollaborativeAwareness
            ? pageRealtime.awareness
            : null
        }
        presenceUser={isPrimary ? localPresenceUser : null}
        syncedBlockRegistry={syncedRegistry}
        copiedSyncGroupId={copiedSyncGroupId}
        copiedSyncSourcePageId={copiedSyncSourcePageId}
        onCopyAndSync={(syncGroupId) => {
          setCopiedSyncGroupId(syncGroupId);
          setCopiedSyncSourcePageId(page.id);
        }}
        backlinks={getBacklinksForPage(page.id, activePages, workspaceLinkIndex.links)}
        onOpenBacklink={(targetId, blockUuid) =>
          handleJumpToPageAndBlock(targetId, blockUuid ?? null)
        }
        onOpenBacklinkPeek={(targetId) => handleOpenPageInPeek(targetId, 'side')}
        localGraphOpen={localGraphOpen}
        onToggleLocalGraph={() => setLocalGraphOpen((v) => !v)}
        onDocumentMutated={() => {
          pendingDocMutateRef.current = {
            pageId: page.id,
            title: page.title || 'Untitled',
          };
          if (docMutateTimerRef.current !== null) {
            window.clearTimeout(docMutateTimerRef.current);
            docMutateTimerRef.current = null;
          }
          if (
            docMutateIdleRef.current !== null &&
            typeof window.cancelIdleCallback === 'function'
          ) {
            window.cancelIdleCallback(docMutateIdleRef.current);
            docMutateIdleRef.current = null;
          }
          docMutateTimerRef.current = window.setTimeout(() => {
            docMutateTimerRef.current = null;
            const flush = () => {
              docMutateIdleRef.current = null;
              const pending = pendingDocMutateRef.current;
              pendingDocMutateRef.current = null;
              if (!pending) return;
              bumpLinkIndex();
              recordPageActivity(
                pending.pageId,
                'edit',
                'block.updated',
                `Edited "${pending.title}"`,
              );
            };
            if (typeof window.requestIdleCallback === 'function') {
              docMutateIdleRef.current = window.requestIdleCallback(flush, { timeout: 1000 });
            } else {
              flush();
            }
          }, 800);
        }}
        permissionLevel={permissionLevel}
        suggestingMode={suggestingMode}
        onToggleSuggestingMode={() => setSuggestingMode((v) => !v)}
        currentUser={currentUser}
        commentThreads={commentsByPage[page.id] ?? []}
        onRequestInlineComment={(draft, applyMark) => {
          pendingInlineMarkApplierRef.current = applyMark;
          setPendingCommentTarget({ pageId: page.id, draft });
          setCommentsOpen(true);
        }}
        onCreatePageComment={(body, mentions, attachments) =>
          handleCreateCommentThread(page.id, { anchorType: 'page' }, body, mentions, attachments)
        }
        onReplyComment={(threadId, body, mentions, attachments) =>
          handleAddCommentReply(page.id, threadId, body, mentions, attachments)
        }
        onEditCommentMessage={(threadId, messageId, newBody) =>
          handleEditCommentMessage(page.id, threadId, messageId, newBody)
        }
        onDeleteCommentMessage={(threadId, messageId) =>
          handleDeleteCommentMessage(page.id, threadId, messageId)
        }
        onToggleCommentReaction={(threadId, messageId, emoji) =>
          handleToggleCommentReaction(page.id, threadId, messageId, emoji)
        }
        onSetCommentThreadStatus={(threadId, status) =>
          handleSetCommentThreadStatus(page.id, threadId, status)
        }
        onSelectCommentThread={(threadId) => {
          setActiveCommentThreadId(threadId);
          setCommentsOpen(true);
        }}
        onCommentProperty={(propertyId, propertyName) => {
          setPendingCommentTarget({
            pageId: page.id,
            draft: {
              anchorType: 'property',
              propertyId,
              propertyName,
              quotedText: propertyName,
            },
          });
          setCommentsOpen(true);
        }}
        onSuggestionAction={(action, s) => {
          const snippet = [
            s.deletedText ? `-"${s.deletedText.slice(0, 40)}"` : '',
            s.insertedText ? `+"${s.insertedText.slice(0, 40)}"` : '',
          ]
            .filter(Boolean)
            .join(' → ');
          const summary =
            action === 'created'
              ? `Suggested edit${snippet ? `: ${snippet}` : ''}`
              : action === 'accepted'
                ? `Accepted suggested edit${snippet ? `: ${snippet}` : ''}`
                : `Rejected suggested edit${snippet ? `: ${snippet}` : ''}`;
          recordPageActivity(page.id, 'suggestion', `suggestion.${action}`, summary);
          pushCollaborationNotification(
            'suggestion',
            action === 'created'
              ? `New suggested edit by ${s.authorName}`
              : action === 'accepted'
                ? `Suggested edit accepted by ${currentUser.name}`
                : `Suggested edit rejected by ${currentUser.name}`,
            summary,
            page.id,
            s.blockId,
          );
        }}
        theme={resolvedTheme}
        onToggleTheme={toggleThemeQuick}
        compact={splitView || isPeek}
        editorTestId={testId}
        hideTopChromeControls={isPrimary || isPeek}
        editorHandleRef={
          isPrimary
            ? primaryEditorHandleRef
            : isPeek
              ? peekEditorHandleRef
              : secondaryEditorHandleRef
        }
        scrollContainerRef={isPrimary ? mainScrollRef : isPeek ? peekScrollRef : undefined}
        initialViewState={
          isPrimary && pendingViewState?.pageId === page.id ? pendingViewState.state : null
        }
        onConsumeInitialViewState={consumePendingViewState}
        onStatsChange={isPrimary ? setActiveDocStats : undefined}
        onOpenTemplates={() => setTemplatesOpen(true)}
        onOpenImport={() => {
          setSettingsInitialTab('import');
          setSettingsOpen(true);
        }}
        onUserTyping={() => setIsTyping(true)}
        onOpenUpdates={() => setUpdatesOpen(true)}
        enterAddsNewline={prefs.enterAddsNewline}
        historyOpenControlled={isPrimary ? historyOpen : undefined}
        onHistoryOpenChange={isPrimary ? setHistoryOpen : undefined}
        historyLayoutMode={historyAutoOverlay ? 'overlay' : 'docked'}
        verificationSlot={
          isPrimary ? (
            <WikiVerificationPopover
              verification={verificationsByPage[page.id] ?? null}
              people={DEFAULT_WORKSPACE_PEOPLE}
              currentUser={currentUser}
              canEdit={permissionLevel === 'full_access' || permissionLevel === 'can_edit'}
              open={verifyPopoverOpen}
              onOpenChange={setVerifyPopoverOpen}
              onVerify={(input) => handleVerifyPage(page.id, input)}
              onUnverify={() => handleUnverifyPage(page.id)}
            />
          ) : undefined
        }
      />
    );
  };

  const handleOpenPublicSlug = useCallback((slug: string) => {
    const cleanSlug = slug.trim().toLowerCase();
    window.history.pushState({}, '', `/public/${encodeURIComponent(cleanSlug)}`);
    setPublicRouteSlug(cleanSlug);
    setPublicRoutePageId(null);
  }, []);

  const handleExitPublicView = useCallback(() => {
    window.history.pushState({}, '', '/');
    setPublicRouteSlug(null);
    setPublicRoutePageId(null);
  }, []);

  const handlePublishUpdate = useCallback(
    (
      pageId: string,
      patch: {
        slug?: string;
        is_published?: boolean;
        include_subpages?: boolean;
        allow_editing?: boolean;
        allow_comments?: boolean;
        allow_duplicate_as_template?: boolean;
        allow_search_indexing?: boolean;
        expires_at?: string | null;
        header_config?: {
          show_icon?: boolean;
          show_breadcrumbs?: boolean;
          show_search?: boolean;
        };
      },
    ) => {
      const page = pages.find((p) => p.id === pageId);
      if (!page) return;
      const now = new Date().toISOString();
      setPublishedPages((prev) => {
        const existing = prev[pageId];
        const nextSlug = (
          patch.slug ??
          existing?.slug ??
          slugifyForPublicUrl(page.title, page.id)
        ).toLowerCase();
        const nextRecord: LocalPublishedPageRecord = {
          id: existing?.id ?? createUuidV7(),
          workspace_id: activeWorkspaceId,
          block_id: page.id,
          page_title: page.title,
          slug: nextSlug,
          public_url: `/public/${nextSlug}`,
          is_published: patch.is_published ?? existing?.is_published ?? true,
          include_subpages: patch.include_subpages ?? existing?.include_subpages ?? true,
          allow_editing: patch.allow_editing ?? existing?.allow_editing ?? false,
          allow_comments: patch.allow_comments ?? existing?.allow_comments ?? false,
          allow_duplicate_as_template:
            patch.allow_duplicate_as_template ?? existing?.allow_duplicate_as_template ?? false,
          allow_search_indexing:
            patch.allow_search_indexing ?? existing?.allow_search_indexing ?? false,
          expires_at:
            patch.expires_at === undefined ? (existing?.expires_at ?? null) : patch.expires_at,
          header_config: {
            show_icon: patch.header_config?.show_icon ?? existing?.header_config.show_icon ?? true,
            show_breadcrumbs:
              patch.header_config?.show_breadcrumbs ??
              existing?.header_config.show_breadcrumbs ??
              true,
            show_search:
              patch.header_config?.show_search ?? existing?.header_config.show_search ?? true,
          },
          published_by: currentUser.id,
          published_at: existing?.published_at ?? now,
          created_at: existing?.created_at ?? now,
          updated_at: now,
        };
        return { ...prev, [pageId]: nextRecord };
      });

      if (isUuidV7(activeWorkspaceId) && isUuidV7(pageId)) {
        void publishOrUpdatePageApi(activeWorkspaceId, pageId, patch, currentUser.id).catch(
          () => {},
        );
      }
      pushToast({ message: 'Publish settings saved' });
    },
    [pages, activeWorkspaceId, currentUser.id, pushToast],
  );

  const handleUnpublishPage = useCallback(
    (pageId: string) => {
      setPublishedPages((prev) => {
        const existing = prev[pageId];
        if (!existing) return prev;
        return {
          ...prev,
          [pageId]: {
            ...existing,
            is_published: false,
            updated_at: new Date().toISOString(),
          },
        };
      });
      if (isUuidV7(activeWorkspaceId) && isUuidV7(pageId)) {
        void unpublishPageApi(activeWorkspaceId, pageId, currentUser.id).catch(() => {});
      }
      pushToast({ message: 'Page unpublished from web' });
    },
    [activeWorkspaceId, currentUser.id, pushToast],
  );

  const handleExportSinglePdf = useCallback(async () => {
    const page = activePage;
    if (isUuidV7(activeWorkspaceId) && isUuidV7(page.id)) {
      try {
        const blob = await exportSinglePagePdfApi({
          workspaceId: activeWorkspaceId,
          pageId: page.id,
          pdfPageFormat: 'A4',
          actorId: currentUser.id,
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${page.title || 'page'}.pdf`;
        a.click();
        URL.revokeObjectURL(url);
        pushToast({ message: `Exported "${page.title}" as PDF` });
        return;
      } catch (err) {
        pushToast({
          message: err instanceof Error ? err.message : 'PDF export failed',
        });
        return;
      }
    }
    // Standalone Vite client fallback: open Bulk Export modal scoped to this page in PDF format
    setBulkExportState({
      open: true,
      scope: 'page',
      rootBlockId: page.id,
      rootPageTitle: page.title,
    });
  }, [activePage, activeWorkspaceId, currentUser.id, pushToast]);

  const restrictedPageIds = useMemo(() => {
    const set = new Set<string>();
    for (const [pid, cfg] of Object.entries(shareConfigs)) {
      if (cfg.restrictAccess) set.add(pid);
    }
    return set;
  }, [shareConfigs]);

  if (publicRouteSlug) {
    return (
      <PublicPageView
        slug={publicRouteSlug}
        initialPageId={publicRoutePageId}
        resolvedTheme={resolvedTheme}
        pages={pages}
        getPagePlainText={getPagePlainText}
        publishedPages={publishedPages}
        securityPoliciesByWorkspace={securityPoliciesByWorkspace}
        currentUserId={currentUser.id}
        activeWorkspaceId={activeWorkspaceId}
        restrictedPageIds={restrictedPageIds}
        onDuplicateLocally={(sourcePageId) => {
          handleDuplicatePage(sourcePageId);
          return sourcePageId;
        }}
        onExitPublicView={handleExitPublicView}
      />
    );
  }

  if (standaloneFormSlug) {
    let matchedCollectionId: string | null = null;
    let matchedViewId: string | null = null;
    let matchedForm = null;
    let matchedProps = null;

    for (const col of dbStore.collectionList) {
      const foundView = col.views.find(
        (v) =>
          v.type === 'form' &&
          (v.settings.form?.shareSlug === standaloneFormSlug || v.id === standaloneFormSlug),
      );
      if (foundView) {
        matchedCollectionId = col.id;
        matchedViewId = foundView.id;
        matchedForm = foundView.settings.form;
        matchedProps = col.properties;
        break;
      }
    }

    if (!matchedForm) {
      const stored = loadSharedFormFromStorage(standaloneFormSlug);
      if (stored) {
        matchedCollectionId = stored.collectionId;
        matchedViewId = stored.viewId;
        matchedForm = stored.form;
        matchedProps = stored.properties;
      }
    }

    return (
      <div
        data-testid="standalone-form-page"
        data-theme={resolvedTheme}
        className="flex min-h-screen flex-col bg-neutral-50 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100"
      >
        <header className="flex items-center justify-between border-b border-neutral-200 bg-white px-6 py-3 dark:border-neutral-800 dark:bg-neutral-900">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <span>✦</span>
            <span>Yesson Form</span>
          </div>
          <button
            type="button"
            data-testid="standalone-form-back-btn"
            onClick={() => {
              const url = new URL(window.location.href);
              url.searchParams.delete('form');
              window.history.pushState({}, '', url.toString());
              setStandaloneFormSlug(null);
            }}
            className="rounded-md border border-neutral-200 px-3 py-1 text-xs font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            Back to workspace
          </button>
        </header>
        <main className="flex-1 px-4 py-10">
          {matchedForm && matchedProps && matchedCollectionId ? (
            <FormSubmissionRunner
              standalone
              form={matchedForm}
              properties={matchedProps}
              onSubmit={({ title, properties }) => {
                dbStore.addRow(matchedCollectionId!, {
                  title,
                  properties,
                  viewId: matchedViewId,
                });
              }}
            />
          ) : (
            <div className="mx-auto max-w-md rounded-xl border border-neutral-200 bg-white p-8 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900">
              Form not found.
            </div>
          )}
        </main>
      </div>
    );
  }

  const handleStartSplitResize = (e: React.PointerEvent<HTMLDivElement>) => {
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
  };

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden"
      data-theme={resolvedTheme}
      data-theme-preference={prefs.theme}
      data-viewport-mode={viewport.isMobile ? 'mobile' : 'desktop'}
      data-viewport-tier={viewport.tier}
      onPointerMove={isTyping ? () => setIsTyping(false) : undefined}
      onTouchStart={(e) => {
        if (!viewport.isMobile || mobileSidebarOpen) return;
        const t = e.touches[0];
        if (t && t.clientX <= 28) {
          edgeSwipeStartRef.current = { x: t.clientX, y: t.clientY };
        }
      }}
      onTouchEnd={(e) => {
        const start = edgeSwipeStartRef.current;
        edgeSwipeStartRef.current = null;
        if (!start || !viewport.isMobile) return;
        const t = e.changedTouches[0];
        if (!t) return;
        if (t.clientX - start.x > 56 && Math.abs(t.clientY - start.y) < 48) {
          handleMobileSidebarOpenChange(true);
        }
      }}
    >
      <a href="#yesson-main-content" className="yesson-skip-link">
        Skip to main content
      </a>
      {isDesktop && (
        <DesktopTabBar
          tabs={desktopTabList}
          activeTabId={desktopActiveTabId}
          onActivateTab={activateDesktopTab}
          onCloseTab={(tabId) => closeDesktopTab(tabId)}
          onNewTab={() =>
            openDesktopTab(
              { view: 'home', pageId: activePage.id, peekPageId: null, peekMode: 'full' },
              { title: 'Home', icon: null },
            )
          }
          onReorderTab={reorderDesktopTab}
          serverOrigin={desktopConfig.activeServerUrl}
          serverConnected={Boolean(desktopConfig.activeServerUrl && health && !statusError)}
          onOpenServerPicker={() => setServerPickerOpen(true)}
        />
      )}

      <div
        className="flex min-h-0 flex-1 overflow-hidden"
        onAuxClick={(e) => {
          if (!isDesktop || e.button !== 1) return;
          const target = e.target as HTMLElement | null;
          const anchor = target?.closest('a[href], [data-page-id]') as HTMLElement | null;
          if (!anchor) return;
          const explicitPageId = anchor.getAttribute('data-page-id');
          if (explicitPageId && activePages.some((p) => p.id === explicitPageId)) {
            e.preventDefault();
            handleOpenPageInBackgroundTab(explicitPageId);
            return;
          }
          const href = anchor.getAttribute('href');
          if (!href) return;
          if (href.startsWith('yesson://')) {
            const parsed = parseYessonDeepLink(href);
            if (parsed?.kind === 'page') {
              e.preventDefault();
              handleOpenPageInBackgroundTab(parsed.pageId);
            }
            return;
          }
          try {
            const parsedUrl = new URL(href, window.location.origin);
            const pId = parsedUrl.searchParams.get('p');
            if (pId && activePages.some((p) => p.id === pId)) {
              e.preventDefault();
              handleOpenPageInBackgroundTab(pId);
            }
          } catch {
            // ignore non-URL hrefs
          }
        }}
      >
        {/* Collapsible, Resizable Sidebar with Hover-Peek */}
        <PageTreeSidebar
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          onSelectWorkspace={handleSelectWorkspace}
          onCreateWorkspace={handleCreateWorkspace}
          teamspaces={teamspaces}
          pages={pages}
          activeView={activeView}
          activePageId={activePage.id}
          sidebarWidth={prefs.sidebarWidth}
          sidebarCollapsed={prefs.sidebarCollapsed}
          hoverPeekOpen={hoverPeekOpen}
          onHoverPeekChange={setHoverPeekOpen}
          onResizeSidebar={(w) => updatePreferences({ sidebarWidth: w })}
          onToggleCollapse={handleToggleSidebarCollapsed}
          onSelectPrimaryView={(v: ShellPrimaryView) => nav.navigate({ view: v })}
          onOpenSearch={() => setSearchOpen(true)}
          onOpenSettings={() => {
            setSettingsInitialTab('preferences');
            setSettingsOpen(true);
          }}
          onOpenTemplates={() => setTemplatesOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onSelectPage={(id) => nav.navigate({ view: 'page', pageId: id })}
          onOpenPageInPeek={handleOpenPageInPeek}
          onOpenPageInBackgroundTab={isDesktop ? handleOpenPageInBackgroundTab : undefined}
          onCreatePage={(parentId, opts) => handleCreatePage(parentId, opts)}
          onToggleFavorite={handleToggleFavorite}
          onDuplicatePage={handleDuplicatePage}
          onMovePage={handleMovePage}
          onTrashPage={handleTrashPage}
          onRestorePage={handleRestorePage}
          onPermanentDeletePage={handlePermanentDeletePage}
          onCreateTeamspace={handleCreateTeamspace}
          onUpdateTeamspace={handleUpdateTeamspace}
          onArchiveTeamspace={handleArchiveTeamspace}
          onRestoreTeamspace={handleRestoreTeamspace}
          moveModalPageId={moveModalPageId}
          onOpenMoveModal={setMoveModalPageId}
          trashOpen={trashOpen}
          onTrashOpenChange={setTrashOpen}
          teamspaceModalOpen={teamspaceModalOpen}
          onTeamspaceModalOpenChange={setTeamspaceModalOpen}
          inboxUnreadCount={inboxUnreadCount}
          offlineAvailablePageIds={effectiveOfflinePageIds}
          isMobile={viewport.isMobile}
          mobileDrawerOpen={mobileSidebarOpen}
          onMobileDrawerOpenChange={handleMobileSidebarOpenChange}
        />

        {/* Main Column: Top Bar + Page / Primary View Canvas */}
        <div className="flex flex-1 min-w-0 flex-col">
          <TopBar
            isMobile={viewport.isMobile}
            onOpenMobileSidebar={() => handleMobileSidebarOpenChange(true)}
            sidebarCollapsed={prefs.sidebarCollapsed}
            onExpandSidebar={handleExpandSidebarFromTopBar}
            onHoverSidebarTrigger={setHoverPeekOpen}
            canGoBack={nav.canGoBack}
            canGoForward={nav.canGoForward}
            onGoBack={nav.goBack}
            onGoForward={nav.goForward}
            activeView={activeView}
            breadcrumbs={activeBreadcrumbs}
            onNavigateBreadcrumb={(id) => nav.navigate({ view: 'page', pageId: id })}
            onOpenPageInBackgroundTab={isDesktop ? handleOpenPageInBackgroundTab : undefined}
            activePageTitle={activePage.title}
            activePageUpdatedAt={activePage.updatedAt}
            workspaceId={activeWorkspaceId}
            activePageId={activePage.id}
            canManageConnections={
              permissionLevel === 'full_access' || permissionLevel === 'can_edit'
            }
            onOpenConnectionsSettings={() => {
              setSettingsInitialTab('connections');
              setSettingsOpen(true);
            }}
            pageSettings={activePage.settings}
            isLocked={activePage.isLocked}
            docStats={activeDocStats}
            onChangeSettings={(patch) =>
              updatePageRecord(activePage.id, (p) => ({
                ...p,
                settings: { ...p.settings, ...patch },
              }))
            }
            onToggleLock={() =>
              updatePageRecord(activePage.id, (p) => ({ ...p, isLocked: !p.isLocked }))
            }
            onCopyLink={() => primaryEditorHandleRef.current?.copyLink()}
            onCopyPageContents={() => primaryEditorHandleRef.current?.copyPageContents()}
            onDuplicatePage={() => handleDuplicatePage(activePage.id)}
            onDuplicatePageToWorkspace={
              workspaces.length > 1
                ? () => handleDuplicatePageToOtherWorkspace(activePage.id)
                : undefined
            }
            securityPolicy={resolveClientEffectiveSecurityPolicy(
              activeWorkspaceSecurityPolicy,
              activePage.teamspaceId ?? null,
              activePage.teamspaceId
                ? teamspaces.find((t) => t.id === activePage.teamspaceId)?.securityPolicy
                : undefined,
            )}
            onOpenMoveModal={() => setMoveModalPageId(activePage.id)}
            onOpenHistory={() => {
              setHistoryOpen(true);
            }}
            onExportMarkdown={() => primaryEditorHandleRef.current?.exportMarkdown()}
            onExportHtml={() => primaryEditorHandleRef.current?.exportHtml()}
            onExportPdf={() => void handleExportSinglePdf()}
            onOpenBulkExport={() =>
              setBulkExportState({
                open: true,
                scope: 'page',
                rootBlockId: activePage.id,
                rootPageTitle: activePage.title,
              })
            }
            onOpenImport={() => {
              setSettingsInitialTab('import');
              setSettingsOpen(true);
            }}
            onDeleteToTrash={() => handleTrashPage(activePage.id)}
            resolvedTheme={resolvedTheme}
            onToggleTheme={toggleThemeQuick}
            splitView={splitView}
            onToggleSplitView={() => {
              if (!splitView && secondaryPageId === activePage.id) {
                const other = activePages.find((p) => p.id !== activePage.id);
                if (other) setSecondaryPageId(other.id);
              }
              setSplitView((v) => !v);
            }}
            localGraphOpen={localGraphOpen}
            onToggleLocalGraph={() => setLocalGraphOpen((v) => !v)}
            collaborators={pageRealtime.collaborators}
            onJumpToCollaborator={handleJumpToCollaborator}
            currentUser={currentUser}
            people={DEFAULT_WORKSPACE_PEOPLE}
            permissionLevel={permissionLevel}
            suggestingMode={suggestingMode}
            onToggleSuggestingMode={() => setSuggestingMode((v) => !v)}
            commentsOpen={commentsOpen}
            openCommentCount={activePageOpenCommentsCount}
            onToggleComments={() => setCommentsOpen((v) => !v)}
            updatesOpen={updatesOpen}
            onToggleUpdates={() => setUpdatesOpen((v) => !v)}
            onOpenUnifiedHistoryUpdates={() => {
              setHistoryOpen((v) => !v);
            }}
            isTyping={isTyping}
            onPointerActivity={() => setIsTyping(false)}
            shareState={activePageShareState}
            groups={DEFAULT_WORKSPACE_GROUPS}
            onShareInvite={handleShareInvite}
            onShareUpdateEntryLevel={handleShareUpdateEntryLevel}
            onShareRemoveEntry={handleShareRemoveEntry}
            onShareUpdateGeneralAccess={handleShareUpdateGeneralAccess}
            onShareToggleRestrictAccess={handleShareToggleRestrictAccess}
            publishState={publishedPages[activePage.id] ?? null}
            onPublishUpdate={(patch) => handlePublishUpdate(activePage.id, patch)}
            onUnpublish={() => handleUnpublishPage(activePage.id)}
            onOpenPublicSlug={handleOpenPublicSlug}
            isPageVerified={Boolean(verificationsByPage[activePage.id])}
            onOpenVerifyPage={() => setVerifyPopoverOpen(true)}
            localPageViews={localViewsByPage[activePage.id] ?? 1}
            localPageEdits={activePageActivities.filter((a) => a.category === 'edit').length}
            analyticsOpen={analyticsPopoverOpen}
            onAnalyticsOpenChange={setAnalyticsPopoverOpen}
            offlineSyncState={pageRealtime.syncState}
            pendingOfflineEdits={pageRealtime.pendingLocalUpdates}
            pinnedOfflineCount={effectiveOfflinePageIds.size}
            isAvailableOffline={Boolean(activePageOfflinePin)}
            includeSubpagesOffline={Boolean(activePageOfflinePin?.includeSubpages)}
            activePageSubpageCount={activePageSubpageCount}
            onToggleAvailableOffline={() => handleToggleAvailableOffline(activePage.id)}
            onToggleIncludeSubpagesOffline={() => handleToggleIncludeSubpagesOffline(activePage.id)}
          />

          <div
            id="yesson-main-content"
            ref={mainScrollRef}
            data-testid="main-scroll-container"
            className={`flex-1 min-h-0 overflow-y-auto overflow-x-hidden transition-[padding] duration-150 ${
              viewport.isMobile ? 'pb-[calc(64px+env(safe-area-inset-bottom,0px))]' : ''
            } ${commentsOpen && !commentsAutoOverlay ? 'pr-[360px]' : ''} ${
              updatesOpen && !updatesAutoOverlay ? 'pr-[380px]' : ''
            } ${historyOpen && !historyAutoOverlay ? 'pr-[576px]' : ''}`}
          >
            {activeView === 'home' ? (
              <HomeView
                pages={activePages}
                recentVisits={recentVisits}
                reminders={workspaceReminders}
                currentUserId={currentUser.id}
                currentUserName={currentUser.name}
                timezone={prefs.timezone}
                homeWidgets={prefs.homeWidgets}
                onUpdateHomeWidgets={(patch) =>
                  updatePreferences({ homeWidgets: { ...prefs.homeWidgets, ...patch } })
                }
                onSelectPage={handleJumpToPageAndBlock}
                onOpenPeek={handleOpenPageInPeek}
                onCreatePage={() => handleCreatePage(null)}
                onOpenSearch={() => setSearchOpen(true)}
                onOpenTemplates={() => setTemplatesOpen(true)}
                onOpenDatabaseRow={handleOpenDatabaseRowPage}
                onDismissReminder={(remId) =>
                  setReminders((prev) =>
                    prev.map((r) => (r.id === remId ? { ...r, status: 'dismissed' } : r)),
                  )
                }
              />
            ) : activeView === 'inbox' ? (
              <InboxView
                notifications={workspaceNotifications}
                pages={activePages}
                getPagePlainText={getPagePlainText}
                onToggleRead={(notifId, isRead) =>
                  setNotifications((prev) =>
                    prev.map((n) => (n.id === notifId ? { ...n, isRead } : n)),
                  )
                }
                onToggleArchive={(notifId, isArchived) =>
                  setNotifications((prev) =>
                    prev.map((n) => (n.id === notifId ? { ...n, isArchived } : n)),
                  )
                }
                onMarkAllRead={() =>
                  setNotifications((prev) =>
                    prev.map((n) =>
                      n.workspaceId === activeWorkspaceId && !n.isArchived
                        ? { ...n, isRead: true }
                        : n,
                    ),
                  )
                }
                onArchiveAll={() =>
                  setNotifications((prev) =>
                    prev.map((n) =>
                      n.workspaceId === activeWorkspaceId && !n.isArchived
                        ? { ...n, isArchived: true }
                        : n,
                    ),
                  )
                }
                onJumpToBlock={handleJumpToPageAndBlock}
                onOpenPeek={handleOpenPageInPeek}
              />
            ) : activeView === 'graph' ? (
              <main aria-label="Knowledge graph" className="h-full w-full">
                <GraphView
                  mode="global"
                  pages={activePages}
                  links={workspaceLinkIndex.links}
                  snippetsByPage={workspaceLinkIndex.snippetsByPage}
                  teamspaces={teamspaces.filter((t) => t.workspaceId === activeWorkspaceId)}
                  theme={resolvedTheme}
                  onOpenPage={(id) => nav.navigate({ view: 'page', pageId: id })}
                  onOpenPagePeek={(id) => handleOpenPageInPeek(id, 'side')}
                  initialStressPreset={initialGraphStressPreset}
                />
              </main>
            ) : splitView ? (
              <main
                aria-label="Split page editor"
                ref={splitContainerRef}
                data-testid="split-view-container"
                className={`flex h-full min-h-0 w-full overflow-hidden ${
                  viewport.isMobile ? 'flex-col' : 'flex-row'
                }`}
              >
                <div
                  data-testid="split-pane-primary"
                  className="min-w-0 min-h-0 overflow-y-auto overflow-x-hidden"
                  style={
                    viewport.isMobile
                      ? { height: '50%', width: '100%' }
                      : { height: '100%', width: `${splitRatio}%` }
                  }
                >
                  {renderPageEditor(activePage, 'primary')}
                </div>
                {!viewport.isMobile && (
                  <div
                    data-testid="split-view-resize-handle"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize split view"
                    onPointerDown={handleStartSplitResize}
                    className={`relative w-1 shrink-0 cursor-col-resize transition-colors ${
                      splitResizing ? 'bg-[#1868b7]/70' : 'hover:bg-[#1868b7]/40'
                    }`}
                    style={{ backgroundColor: splitResizing ? undefined : 'var(--yesson-border)' }}
                  />
                )}
                <div
                  data-testid="split-pane-secondary"
                  className={`min-w-0 min-h-0 flex-1 overflow-y-auto overflow-x-hidden ${
                    viewport.isMobile ? 'border-t' : 'h-full'
                  }`}
                  style={viewport.isMobile ? { borderColor: 'var(--yesson-border)' } : undefined}
                >
                  {renderPageEditor(secondaryPage, 'secondary')}
                </div>
              </main>
            ) : localGraphOpen ? (
              <main
                aria-label="Page editor and local graph"
                className="relative flex h-full min-h-0"
              >
                <div className="min-w-0 flex-1 overflow-y-auto">
                  {renderPageEditor(activePage, 'primary')}
                </div>
                <div
                  data-panel-layout={localGraphAutoOverlay ? 'overlay' : 'docked'}
                  className={
                    localGraphAutoOverlay
                      ? 'fixed right-0 top-[var(--yesson-topbar-height)] bottom-0 z-40 w-[min(360px,100vw)] max-w-full shadow-2xl'
                      : 'w-[360px] shrink-0 h-full'
                  }
                >
                  <GraphView
                    mode="local"
                    pages={activePages}
                    links={workspaceLinkIndex.links}
                    snippetsByPage={workspaceLinkIndex.snippetsByPage}
                    teamspaces={teamspaces.filter((t) => t.workspaceId === activeWorkspaceId)}
                    centerPageId={activePage.id}
                    theme={resolvedTheme}
                    onOpenPage={(id) => nav.navigate({ view: 'page', pageId: id })}
                    onOpenPagePeek={(id) => handleOpenPageInPeek(id, 'side')}
                    onClose={() => setLocalGraphOpen(false)}
                    onExpandToGlobal={() => {
                      setLocalGraphOpen(false);
                      nav.navigate({ view: 'graph' });
                    }}
                  />
                </div>
              </main>
            ) : (
              <main aria-label="Page editor">{renderPageEditor(activePage, 'primary')}</main>
            )}
          </div>
        </div>

        {/* URL-Synced Peek Overlay (Side Peek Drawer / Center Peek Modal) */}
        {peekPage && (peekMode === 'side' || peekMode === 'center') && (
          <PeekOverlay
            page={peekPage}
            mode={peekMode}
            width={prefs.peekWidth}
            layoutMode={peekAutoOverlay ? 'overlay' : 'docked'}
            isFavorite={Boolean(peekPage.settings.isFavorite)}
            onToggleFavorite={() => handleToggleFavorite(peekPage.id)}
            onCopyLink={() => {
              void navigator.clipboard?.writeText(window.location.href).catch(() => {});
              pushToast({ message: 'Link copied' });
            }}
            sharePopoverContent={
              peekPageShareState ? (
                <ShareMenu
                  embedded
                  pageTitle={peekPage.title}
                  shareState={peekPageShareState}
                  canShare={permissionLevel === 'full_access'}
                  people={DEFAULT_WORKSPACE_PEOPLE}
                  groups={DEFAULT_WORKSPACE_GROUPS}
                  onInvite={(payload) => handleShareInviteForPage(peekPage.id, payload)}
                  onUpdateEntryLevel={(st, sid, lvl) =>
                    handleShareUpdateEntryLevelForPage(
                      peekPage.id,
                      peekPageShareState.entries,
                      st,
                      sid,
                      lvl,
                    )
                  }
                  onRemoveEntry={(st, sid) =>
                    handleShareRemoveEntryForPage(peekPage.id, peekPageShareState.entries, st, sid)
                  }
                  onUpdateGeneralAccess={(m, lvl) =>
                    handleShareUpdateGeneralAccessForPage(peekPage.id, m, lvl)
                  }
                  onToggleRestrictAccess={(restrict) =>
                    handleShareToggleRestrictAccessForPage(peekPage.id, restrict)
                  }
                  onCopyLink={() => {
                    void navigator.clipboard?.writeText(window.location.href).catch(() => {});
                    pushToast({ message: 'Link copied' });
                  }}
                  securityPolicy={resolveClientEffectiveSecurityPolicy(
                    activeWorkspaceSecurityPolicy,
                    peekPage.teamspaceId ?? null,
                    peekPage.teamspaceId
                      ? teamspaces.find((t) => t.id === peekPage.teamspaceId)?.securityPolicy
                      : undefined,
                  )}
                  publishState={publishedPages[peekPage.id] ?? null}
                  onPublishUpdate={(patch) => handlePublishUpdate(peekPage.id, patch)}
                  onUnpublish={() => handleUnpublishPage(peekPage.id)}
                  onOpenPublicSlug={handleOpenPublicSlug}
                />
              ) : undefined
            }
            onToggleLock={() =>
              updatePageRecord(peekPage.id, (p) => ({ ...p, isLocked: !p.isLocked }))
            }
            onDuplicatePage={() => handleDuplicatePage(peekPage.id)}
            onDeletePage={() => handleTrashPage(peekPage.id)}
            onResizeWidth={(w) => updatePreferences({ peekWidth: w })}
            onChangeMode={handleChangePeekMode}
            onClose={() => nav.navigate({ peekPageId: null, peekMode: 'full' })}
            scrollContainerRef={peekScrollRef}
          >
            {renderPageEditor(peekPage, 'peek')}
          </PeekOverlay>
        )}

        {/* Open / Resolved Comments Sidebar Panel (docked strictly below TopBar) */}
        {commentsOpen && (
          <CommentsSidebarPanel
            threads={activePageComments}
            activeThreadId={activeCommentThreadId}
            pendingDraft={pendingCommentTarget?.draft ?? null}
            currentUserId={currentUser.id}
            canComment={canCommentWithLevel(permissionLevel)}
            people={DEFAULT_WORKSPACE_PEOPLE}
            enterAddsNewline={prefs.enterAddsNewline}
            layoutMode={commentsAutoOverlay ? 'overlay' : 'docked'}
            onClose={() => {
              setCommentsOpen(false);
              setPendingCommentTarget(null);
              pendingInlineMarkApplierRef.current = null;
            }}
            onCancelDraft={() => {
              setPendingCommentTarget(null);
              pendingInlineMarkApplierRef.current = null;
            }}
            onSubmitDraft={(draft, body, mentions, attachments) =>
              handleCreateCommentThread(activeCommentsPageId, draft, body, mentions, attachments)
            }
            onSelectThread={(tid) => setActiveCommentThreadId(tid)}
            onReply={(tid, body, mentions, attachments) =>
              handleAddCommentReply(activeCommentsPageId, tid, body, mentions, attachments)
            }
            onEditMessage={(tid, mid, newBody) =>
              handleEditCommentMessage(activeCommentsPageId, tid, mid, newBody)
            }
            onDeleteMessage={(tid, mid) =>
              handleDeleteCommentMessage(activeCommentsPageId, tid, mid)
            }
            onToggleReaction={(tid, mid, emoji) =>
              handleToggleCommentReaction(activeCommentsPageId, tid, mid, emoji)
            }
            onSetStatus={(tid, status) =>
              handleSetCommentThreadStatus(activeCommentsPageId, tid, status)
            }
          />
        )}

        {/* Per-Page Updates Feed & Follow Drawer (docked strictly below TopBar) */}
        {updatesOpen && (
          <UpdatesDrawer
            pageTitle={activePage.title}
            isFollowing={isFollowingActivePage}
            layoutMode={updatesAutoOverlay ? 'overlay' : 'docked'}
            onToggleFollow={() =>
              setFollowedPageIds((prev) => ({
                ...prev,
                [activePage.id]: !prev[activePage.id],
              }))
            }
            activities={activePageActivities}
            onSwitchToHistory={() => {
              setHistoryOpen(true);
            }}
            onClose={() => setUpdatesOpen(false)}
          />
        )}

        {/* User & Workspace Settings Modal (2026 776x622 4-Group Layout) */}
        <SettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          initialTab={settingsInitialTab}
          prefs={prefs}
          onUpdatePrefs={updatePreferences}
          activeWorkspace={activeWorkspace}
          teamspaces={teamspaces.filter((t) => t.workspaceId === activeWorkspaceId)}
          onRenameWorkspace={handleRenameWorkspace}
          health={health}
          meta={meta}
          statusError={statusError}
          statusLoading={statusLoading}
          onRefreshStatus={() => void loadStatus()}
          currentUser={currentUser}
          people={DEFAULT_WORKSPACE_PEOPLE}
          permissionLevel={permissionLevel}
          onChangeActorAndPermission={handleChangeActorAndPermission}
          workspaceSecurityPolicy={activeWorkspaceSecurityPolicy}
          onWorkspaceSecurityPolicyChange={(pol) =>
            setSecurityPoliciesByWorkspace((prev) => ({ ...prev, [activeWorkspaceId]: pol }))
          }
          onUpdateTeamspaceSecurityPolicy={handleUpdateTeamspaceSecurityPolicy}
          onUpdateTeamspaceGovernance={handleUpdateTeamspace}
          localPageCount={activePages.length}
          localVerifiedCount={
            Object.values(verificationsByPage).filter((v) => v.status === 'verified').length
          }
          publishedPages={Object.values(publishedPages)}
          onOpenPublicSlug={handleOpenPublicSlug}
          onUnpublishPage={handleUnpublishPage}
          onOpenWorkspaceExport={() => {
            setSettingsOpen(false);
            setBulkExportState({
              open: true,
              scope: 'workspace',
              rootBlockId: null,
            });
          }}
          desktopConfig={isDesktop ? desktopConfig : undefined}
          onOpenServerPicker={isDesktop ? () => setServerPickerOpen(true) : undefined}
          onSaveDesktopConfig={isDesktop ? handleApplyDesktopConfig : undefined}
          onUpdateDesktopShortcuts={isDesktop ? handleUpdateDesktopShortcuts : undefined}
        />

        {/* Bulk Workspace & Subtree Export Modal (Markdown/CSV, HTML, PDF ZIP) */}
        <BulkExportModal
          open={bulkExportState.open}
          onClose={() => setBulkExportState((prev) => ({ ...prev, open: false }))}
          workspaceId={activeWorkspaceId}
          workspaceName={activeWorkspace.name}
          scope={bulkExportState.scope}
          rootBlockId={bulkExportState.rootBlockId}
          {...(bulkExportState.rootPageTitle
            ? { rootPageTitle: bulkExportState.rootPageTitle }
            : {})}
          pageCount={activePages.length}
          actorId={currentUser.id}
          exportDisabled={Boolean(
            resolveClientEffectiveSecurityPolicy(
              activeWorkspaceSecurityPolicy,
              activePage.teamspaceId ?? null,
              activePage.teamspaceId
                ? teamspaces.find((t) => t.id === activePage.teamspaceId)?.securityPolicy
                : undefined,
            ).disable_export,
          )}
          onJobCompleted={(job) => {
            pushToast({
              message: `Export ready (${job.archive_filename ?? 'archive.zip'})`,
            });
          }}
        />

        {/* Quick Search Shell Modal (Ctrl+K / Ctrl+P) */}
        <QuickSearchModal
          open={searchOpen}
          initialQuery={searchInitialQuery}
          onClose={() => {
            setSearchOpen(false);
            setSearchInitialQuery(undefined);
          }}
          pages={activePages}
          teamspaces={teamspaces.filter((t) => t.workspaceId === activeWorkspaceId)}
          people={DEFAULT_WORKSPACE_PEOPLE}
          recentVisits={recentVisits}
          getPagePlainText={getPagePlainText}
          onSelectPage={handleJumpToPageAndBlock}
          onOpenPeek={handleOpenPageInPeek}
          onOpenDatabaseRow={handleOpenDatabaseRowPage}
          onCreatePage={() => handleCreatePage(null)}
          onToggleTheme={toggleThemeQuick}
          onOpenSettings={() => {
            setSettingsInitialTab('preferences');
            setSettingsOpen(true);
          }}
          onOpenTrash={() => setTrashOpen(true)}
        />

        {/* Starter Templates Modal */}
        <TemplatesModal
          open={templatesOpen}
          onClose={() => setTemplatesOpen(false)}
          onInstallTemplate={handleInstallSystemTemplate}
        />

        {/* Keyboard Shortcuts Reference Modal (?) */}
        <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

        {/* Mobile Bottom Quick-Nav Bar (`<= 768px`: Home, Search, Inbox, New Page) */}
        {viewport.isMobile && !viewport.isKeyboardOpen && (
          <MobileBottomNav
            activeView={activeView}
            inboxUnreadCount={inboxUnreadCount}
            onSelectHome={() => {
              setMobileSidebarOpen(false);
              nav.navigate({ view: 'home' });
            }}
            onOpenSearch={() => {
              setMobileSidebarOpen(false);
              setSearchOpen(true);
            }}
            onSelectInbox={() => {
              setMobileSidebarOpen(false);
              nav.navigate({ view: 'inbox' });
            }}
            onCreatePage={() => {
              setMobileSidebarOpen(false);
              handleCreatePage(null, { section: 'private' });
            }}
          />
        )}

        {/* Subtle Dismissible PWA Install Prompt Banner */}
        {pwaInstall.shouldShowBanner && (
          <PwaInstallBanner
            canPromptInstall={pwaInstall.canPromptInstall}
            isIosInstallHint={pwaInstall.isIosInstallHint}
            isMobile={viewport.isMobile}
            onInstall={() => {
              void pwaInstall.promptInstall().then((outcome) => {
                if (outcome === 'accepted') {
                  pushToast({ message: 'Yesson installed for offline app access' });
                }
              });
            }}
            onDismiss={pwaInstall.dismissBanner}
          />
        )}

        {/* Desktop Self-Hosted Server Picker & Quick Capture Modals (P-M10-01) */}
        {isDesktop && (
          <>
            <ServerPickerModal
              open={serverPickerOpen}
              isFirstLaunch={!desktopConfig.onboardingCompleted}
              config={desktopConfig}
              onClose={() => setServerPickerOpen(false)}
              onApplyServer={handleApplyDesktopConfig}
            />
            <QuickCaptureModal
              open={quickCaptureOpen}
              initialTitle={quickCaptureDraft.title}
              initialBody={quickCaptureDraft.body}
              pages={activePages}
              onClose={() => setQuickCaptureOpen(false)}
              onCapture={handleQuickCaptureSubmit}
            />
          </>
        )}
      </div>
    </div>
  );
}
