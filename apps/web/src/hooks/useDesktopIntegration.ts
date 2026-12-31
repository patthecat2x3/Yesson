import { isUuidV7, type HealthResponse, type MetaResponse } from '@yesson/contracts';
import { createYessonSchema, type JSONContent, populateYDocFromJson, type Y } from '@yesson/editor';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, clearCachedCsrfTokens } from '../lib/api-fetch';
import { APP_VERSION } from '../lib/app-version';
import { parseYessonDeepLink } from '../lib/deep-link';
import {
  appCheckReleaseUpdate,
  appGetPlatformInfo,
  type AppPlatformInfo,
  type AppReleaseUpdateInfo,
  DEFAULT_DESKTOP_CONFIG,
  desktopCheckUpdate,
  type DesktopConfig,
  desktopInstallUpdate,
  desktopSaveConfig,
  desktopSendNotification,
  desktopTakePendingDeepLink,
  type DesktopUpdateProgress,
  desktopUpdateShortcuts,
  ensureNativeConfigHydrated,
  isAndroidTauri,
  isDesktopTauri,
  isNativeTauriApp,
  isSafeReleaseDownloadUrl,
  listenDesktopEvent,
  listenDesktopUpdateProgress,
  LOCAL_ONLY_UPDATE_DISABLED_REASON,
} from '../lib/desktop-bridge';
import {
  getServerRootUrl,
  setConfiguredServerOrigin,
  setExplicitLocalOnlyOptIn,
} from '../lib/server-config';
import type { LocalInboxNotification, LocalNotificationKind } from '../types/inbox';
import { iconToShortString, type PageSection, type WorkspacePageRecord } from '../types/page';
import type { NavLocation, ShellPrimaryView } from '../types/workspace';
import { sameNavLocation, useDesktopTabs } from './useDesktopTabs';

const DESKTOP_YESSON_SCHEMA = createYessonSchema();
const APP_UPDATE_DISMISSED_STORAGE_KEY = 'yesson.appUpdate.dismissedVersion';

function readDismissedUpdateVersion(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(APP_UPDATE_DISMISSED_STORAGE_KEY);
    return raw && raw.trim().length > 0 ? raw.trim() : null;
  } catch {
    return null;
  }
}

function writeDismissedUpdateVersion(version: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (version && version.trim().length > 0) {
      window.localStorage.setItem(APP_UPDATE_DISMISSED_STORAGE_KEY, version.trim());
    } else {
      window.localStorage.removeItem(APP_UPDATE_DISMISSED_STORAGE_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

export interface UseDesktopIntegrationOptions {
  activeView: ShellPrimaryView;
  activePage: WorkspacePageRecord;
  activePages: readonly WorkspacePageRecord[];
  activeWorkspaceId: string;
  currentUserId: string;
  navCurrent: NavLocation;
  onNavigate: (next: Partial<NavLocation>, options?: { replace?: boolean }) => void;
  getYDocForPage: (pageId: string) => Y.Doc;
  onCreatePage: (
    parentId: string | null,
    options?: { title?: string; section?: PageSection; navigate?: boolean },
  ) => string;
  onJumpToPageAndBlock: (pageId: string, blockUuid?: string | null) => void;
  setJumpBlockNonce: React.Dispatch<React.SetStateAction<number>>;
  setSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setSearchInitialQuery: React.Dispatch<React.SetStateAction<string | undefined>>;
  workspaceNotifications: readonly LocalInboxNotification[];
  setNotifications: React.Dispatch<React.SetStateAction<LocalInboxNotification[]>>;
  loadStatus: () => Promise<void>;
  reloadWorkspaceAdapter: (options?: { preserveActivePage?: boolean }) => Promise<void>;
  refreshAuthSession: (opts?: {
    forceAuthPrompt?: boolean;
    notifyUnlocked?: boolean;
    exitStartupPicker?: boolean;
  }) => Promise<void>;
  setHealth: React.Dispatch<React.SetStateAction<HealthResponse | null>>;
  setMeta: React.Dispatch<React.SetStateAction<MetaResponse | null>>;
  setStatusError: React.Dispatch<React.SetStateAction<string | null>>;
  pushToast: (toast: { message: string; action?: { label: string; onClick: () => void } }) => void;
}

export function useDesktopIntegration({
  activeView,
  activePage,
  activePages,
  activeWorkspaceId,
  currentUserId,
  navCurrent,
  onNavigate,
  getYDocForPage,
  onCreatePage,
  onJumpToPageAndBlock,
  setJumpBlockNonce,
  setSearchOpen,
  setSearchInitialQuery,
  workspaceNotifications,
  setNotifications,
  loadStatus,
  reloadWorkspaceAdapter,
  refreshAuthSession,
  setHealth,
  setMeta,
  setStatusError,
  pushToast,
}: UseDesktopIntegrationOptions) {
  const isNativeApp = useMemo(() => isNativeTauriApp(), []);
  const isDesktop = useMemo(() => isDesktopTauri(), []);
  const isAndroid = useMemo(() => isAndroidTauri(), []);
  const [desktopConfig, setDesktopConfig] = useState<DesktopConfig>(DEFAULT_DESKTOP_CONFIG);
  const [serverPickerOpen, setServerPickerOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [quickCaptureDraft, setQuickCaptureDraft] = useState<{ title: string; body: string }>({
    title: '',
    body: '',
  });
  const [platformInfo, setPlatformInfo] = useState<AppPlatformInfo>(() => ({
    platform: isAndroid ? 'android' : isDesktop ? 'windows' : 'web',
    version: APP_VERSION,
    canAutoUpdate: isDesktop,
  }));
  const [nativeHydrated, setNativeHydrated] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppReleaseUpdateInfo | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<DesktopUpdateProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(() =>
    readDismissedUpdateVersion(),
  );

  const currentTabTitle = useMemo(() => {
    if (activeView === 'new_tab') return 'New tab';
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
    canGoBack: desktopCanGoBack,
    canGoForward: desktopCanGoForward,
    openTab: openDesktopTab,
    closeTab: closeDesktopTab,
    activateTab: activateDesktopTab,
    cycleTab: cycleDesktopTab,
    activateTabIndex: activateDesktopTabIndex,
    reopenClosedTab: reopenClosedDesktopTab,
    updateActiveLocation: updateDesktopTabLocation,
    goBackActiveTab: goBackDesktopTab,
    goForwardActiveTab: goForwardDesktopTab,
    syncTabMeta: syncDesktopTabMeta,
    reorderTab: reorderDesktopTab,
  } = useDesktopTabs({
    enabled: isDesktop,
    initialLocation: navCurrent,
    initialTitle: currentTabTitle,
    initialIcon: currentTabIcon,
  });

  // Expose desktop shell attribute on <html> so --yesson-tabbar-height resolves to 38px on Desktop
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isDesktop) {
      document.documentElement.dataset.desktopShell = 'true';
    } else {
      delete document.documentElement.dataset.desktopShell;
    }
    return () => {
      delete document.documentElement.dataset.desktopShell;
    };
  }, [isDesktop]);

  // Atomic tab <-> nav synchronization (eliminates Effect 1 -> Effect 2 stale-location clobber race).
  const prevTabSyncKeyRef = useRef<string>(
    `${desktopActiveTabId}:${desktopActiveTab.historyIndex}`,
  );
  const pendingTabSyncLocationRef = useRef<NavLocation | null>(null);
  const desktopActiveTabLocationRef = useRef<NavLocation>(desktopActiveTab.location);
  desktopActiveTabLocationRef.current = desktopActiveTab.location;

  // Effect 1: Active tab switched OR per-tab Back/Forward stepped -> drive navCurrent
  useEffect(() => {
    if (!isDesktop) return;
    const syncKey = `${desktopActiveTabId}:${desktopActiveTab.historyIndex}`;
    if (prevTabSyncKeyRef.current !== syncKey) {
      prevTabSyncKeyRef.current = syncKey;
      const targetLoc = desktopActiveTab.location;
      if (!sameNavLocation(navCurrent, targetLoc)) {
        pendingTabSyncLocationRef.current = targetLoc;
        onNavigate(targetLoc, { replace: true });
      } else {
        pendingTabSyncLocationRef.current = null;
      }
    }
  }, [
    isDesktop,
    desktopActiveTabId,
    desktopActiveTab.historyIndex,
    desktopActiveTab.location,
    navCurrent,
    onNavigate,
  ]);

  // Effect 2: User-initiated navCurrent changes -> update ONLY the active tab's per-tab history
  useEffect(() => {
    if (!isDesktop) return;
    const pending = pendingTabSyncLocationRef.current;
    if (pending) {
      if (sameNavLocation(navCurrent, pending)) {
        pendingTabSyncLocationRef.current = null;
      }
      return;
    }
    const syncKey = `${desktopActiveTabId}:${desktopActiveTab.historyIndex}`;
    if (prevTabSyncKeyRef.current !== syncKey) {
      return;
    }
    updateDesktopTabLocation(navCurrent, currentTabTitle, currentTabIcon);
  }, [
    isDesktop,
    desktopActiveTabId,
    desktopActiveTab.historyIndex,
    updateDesktopTabLocation,
    navCurrent,
    currentTabTitle,
    currentTabIcon,
  ]);

  const openDesktopNewTab = useCallback(() => {
    return openDesktopTab(
      { view: 'new_tab', pageId: activePage.id, peekPageId: null, peekMode: 'full' },
      { title: 'New tab', icon: null },
    );
  }, [activePage.id, openDesktopTab]);

  const openTabPageIds = useMemo(() => {
    const ids: string[] = [];
    for (const tab of desktopTabList) {
      if (tab.location.view === 'page' && tab.location.pageId) {
        ids.push(tab.location.pageId);
      }
    }
    return ids;
  }, [desktopTabList]);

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
      clearCachedCsrfTokens();
      setConfiguredServerOrigin(saved.activeServerUrl, saved.activeWsUrl);
      if (saved.activeServerUrl) {
        setExplicitLocalOnlyOptIn(false);
        await refreshAuthSession({ notifyUnlocked: true, exitStartupPicker: true });
        void loadStatus();
        void reloadWorkspaceAdapter();
      } else {
        setExplicitLocalOnlyOptIn(true);
        setHealth(null);
        setMeta(null);
        setStatusError(null);
        await refreshAuthSession({ exitStartupPicker: true });
        void reloadWorkspaceAdapter();
      }
    },
    [loadStatus, refreshAuthSession, reloadWorkspaceAdapter, setHealth, setMeta, setStatusError],
  );

  const handleUpdateDesktopShortcuts = useCallback(
    async (quickSearchShortcut: string, quickCaptureShortcut: string) => {
      const updated = await desktopUpdateShortcuts(quickSearchShortcut, quickCaptureShortcut);
      setDesktopConfig(updated);
    },
    [],
  );

  const isLocalOnlyUpdatesSuppressed = isNativeApp && desktopConfig.autoCheckUpdates === false;
  const startupUpdateCheckedRef = useRef(false);

  const handleToggleAutoCheckUpdates = useCallback(
    async (enabled: boolean) => {
      const next: DesktopConfig = {
        ...desktopConfig,
        autoCheckUpdates: enabled,
      };
      try {
        const saved = await desktopSaveConfig(next);
        setDesktopConfig(saved);
        if (!enabled) {
          setUpdateInfo(null);
          setUpdateError(null);
        } else {
          setUpdateError(null);
        }
      } catch (err) {
        setUpdateError(
          err instanceof Error ? err.message : 'Unable to save update check preference.',
        );
      }
    },
    [desktopConfig],
  );

  const handleCheckForUpdates = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!isNativeApp) return null;
      if (isLocalOnlyUpdatesSuppressed) {
        const suppressed: AppReleaseUpdateInfo = {
          updateAvailable: false,
          currentVersion: platformInfo.version,
          latestVersion: null,
          releaseNotes: null,
          downloadUrl: null,
          sha256: null,
          disabledReason: LOCAL_ONLY_UPDATE_DISABLED_REASON,
        };
        setUpdateInfo(suppressed);
        setUpdateError(null);
        return suppressed;
      }

      startupUpdateCheckedRef.current = true;
      setUpdateChecking(true);
      if (!options?.silent) {
        setUpdateError(null);
      }
      try {
        const res = isDesktop
          ? await desktopCheckUpdate({
              currentVersion: platformInfo.version,
            })
          : await appCheckReleaseUpdate({
              currentVersion: platformInfo.version,
            });
        setUpdateInfo(res);
        setUpdateError(null);
        if (res.updateAvailable && res.latestVersion && !options?.silent) {
          setDismissedUpdateVersion(null);
          writeDismissedUpdateVersion(null);
        }
        return res;
      } catch (err) {
        if (!options?.silent) {
          setUpdateError(err instanceof Error ? err.message : 'Unable to check for updates.');
        }
        return null;
      } finally {
        setUpdateChecking(false);
      }
    },
    [isDesktop, isLocalOnlyUpdatesSuppressed, isNativeApp, platformInfo.version],
  );

  const handleInstallDesktopUpdate = useCallback(async () => {
    if (!isDesktop || updateInstalling) return;
    if (isLocalOnlyUpdatesSuppressed) {
      setUpdateError(LOCAL_ONLY_UPDATE_DISABLED_REASON);
      return;
    }
    setUpdateInstalling(true);
    setUpdateError(null);
    setUpdateProgress({
      stage: 'checking',
      downloadedBytes: 0,
      totalBytes: null,
      percent: null,
      version: updateInfo?.latestVersion ?? null,
      message: 'Verifying signed release...',
    });
    try {
      const started = await desktopInstallUpdate();
      if (!started) {
        setUpdateInstalling(false);
        setUpdateInfo((prev) => (prev ? { ...prev, updateAvailable: false } : prev));
        pushToast({ message: 'Yesson is already up to date.' });
      }
    } catch (err) {
      setUpdateInstalling(false);
      setUpdateError(err instanceof Error ? err.message : 'Failed to install update.');
    }
  }, [
    isDesktop,
    isLocalOnlyUpdatesSuppressed,
    pushToast,
    updateInfo?.latestVersion,
    updateInstalling,
  ]);

  const handleDownloadUpdateApk = useCallback((rawUrl: string) => {
    if (!isSafeReleaseDownloadUrl(rawUrl)) {
      setUpdateError('Blocked untrusted APK download URL.');
      return;
    }
    if (typeof window !== 'undefined') {
      window.open(rawUrl, '_blank', 'noopener,noreferrer');
    }
  }, []);

  const handleDismissUpdateBanner = useCallback(() => {
    const version = updateInfo?.latestVersion ?? 'dismissed';
    setDismissedUpdateVersion(version);
    writeDismissedUpdateVersion(version);
  }, [updateInfo?.latestVersion]);

  const handleQuickCaptureSubmit = useCallback(
    (payload: { title: string; body: string; parentId: string | null }) => {
      const newPageId = onCreatePage(payload.parentId, {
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
        populateYDocFromJson(ydoc, DESKTOP_YESSON_SCHEMA, {
          type: 'doc',
          content: paragraphs,
        });
      }
      pushToast({
        message: `Captured "${payload.title}"`,
        action: {
          label: 'Open',
          onClick: () => onNavigate({ view: 'page', pageId: newPageId }),
        },
      });
    },
    [getYDocForPage, onCreatePage, onNavigate, pushToast],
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
            onJumpToPageAndBlock(resolvedPageId, parsed.blockId);
            if (parsed.blockId) setJumpBlockNonce((n) => n + 1);
          }
          break;
        }
        case 'block': {
          const resolvedPageId = parsed.pageId ?? activePage.id;
          onJumpToPageAndBlock(resolvedPageId, parsed.blockId);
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
              onNavigate({ view: 'page', pageId: dbPage.id, peekPageId: null, peekMode: 'full' });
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
            onNavigate({ view: parsed.view });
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
    [
      activePage.id,
      activePages,
      isDesktop,
      onJumpToPageAndBlock,
      onNavigate,
      openDesktopTab,
      setJumpBlockNonce,
      setSearchInitialQuery,
      setSearchOpen,
    ],
  );

  const handleDeepLinkRef = useRef(handleDeepLinkUrl);
  handleDeepLinkRef.current = handleDeepLinkUrl;

  // Native Tauri lifecycle (Desktop + Android): hydrate persisted config, drain cold-start deep link, subscribe to Rust events
  useEffect(() => {
    if (!isNativeApp) return;
    let cancelled = false;
    const unsubs: Array<() => void> = [];

    void (async () => {
      const cfg = await ensureNativeConfigHydrated();
      if (cancelled) return;
      const info = await appGetPlatformInfo().catch(() => null);
      if (cancelled) return;
      setDesktopConfig(cfg);
      setConfiguredServerOrigin(cfg.activeServerUrl, cfg.activeWsUrl);
      if (info) {
        setPlatformInfo(info);
      }
      setNativeHydrated(true);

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
      const u5 = await listenDesktopUpdateProgress((progress) => {
        setUpdateProgress(progress);
        if (progress.stage === 'error') {
          setUpdateInstalling(false);
          if (progress.message) setUpdateError(progress.message);
        } else if (progress.stage === 'up_to_date') {
          setUpdateInstalling(false);
        }
      });
      if (cancelled) {
        u1();
        u2();
        u3();
        u4();
        u5();
      } else {
        unsubs.push(u1, u2, u3, u4, u5);
      }
    })();

    return () => {
      cancelled = true;
      for (const unsub of unsubs) unsub();
    };
  }, [isNativeApp, setSearchOpen]);

  // Desktop-only tab keyboard shortcuts (Ctrl+T, Ctrl+W, Ctrl+Tab, Ctrl+Shift+T, Ctrl+1..9)
  useEffect(() => {
    if (!isDesktop) return;
    const onDesktopTabKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const lower = e.key.toLowerCase();

      if (lower === 't' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        openDesktopNewTab();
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
    desktopActiveTabId,
    desktopTabList.length,
    openDesktopNewTab,
    reopenClosedDesktopTab,
    closeDesktopTab,
    cycleDesktopTab,
    activateDesktopTabIndex,
  ]);

  // Native OS notification bridge from Yesson Inbox
  const notifiedIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!isNativeApp) return;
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
  }, [isNativeApp, desktopConfig.nativeNotifications, workspaceNotifications]);

  // Self-hosted server inbox polling in native app mode
  useEffect(() => {
    if (!isNativeApp || !desktopConfig.activeServerUrl || !isUuidV7(activeWorkspaceId)) return;
    let cancelled = false;
    const pollInbox = async () => {
      try {
        const root = getServerRootUrl();
        const url = `${root}/internal/inbox?workspace_id=${encodeURIComponent(activeWorkspaceId)}&user_id=${encodeURIComponent(currentUserId)}&filter=unread`;
        const res = await apiFetch(url, { credentials: 'include' });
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
        // Ignore transient network errors
      }
    };
    void pollInbox();
    const timer = window.setInterval(() => void pollInbox(), 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    isNativeApp,
    desktopConfig.activeServerUrl,
    activeWorkspaceId,
    currentUserId,
    setNotifications,
  ]);

  const handleMiddleClickAux = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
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
    },
    [activePages, handleOpenPageInBackgroundTab, isDesktop],
  );

  // Quiet startup update check for native apps once config & platform version finish hydrating
  // (enabled in Local-Only mode by default; skipped when user disables update checks in Settings).
  const handleCheckForUpdatesRef = useRef(handleCheckForUpdates);
  handleCheckForUpdatesRef.current = handleCheckForUpdates;
  useEffect(() => {
    if (!isNativeApp || !nativeHydrated || isLocalOnlyUpdatesSuppressed) return;
    if (startupUpdateCheckedRef.current) return;
    const timer = window.setTimeout(() => {
      startupUpdateCheckedRef.current = true;
      void handleCheckForUpdatesRef.current({ silent: true });
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [isLocalOnlyUpdatesSuppressed, isNativeApp, nativeHydrated]);

  const showUpdateBanner =
    isNativeApp &&
    !isLocalOnlyUpdatesSuppressed &&
    (updateInstalling ||
      Boolean(
        updateInfo?.updateAvailable &&
        (!dismissedUpdateVersion || dismissedUpdateVersion !== updateInfo.latestVersion),
      ));

  return {
    isNativeApp,
    isDesktop,
    isAndroid,
    desktopConfig,
    platformInfo,
    updateInfo,
    updateChecking,
    updateInstalling,
    updateProgress,
    updateError,
    isLocalOnlyUpdatesSuppressed,
    showUpdateBanner,
    handleCheckForUpdates,
    handleToggleAutoCheckUpdates,
    handleInstallDesktopUpdate,
    handleDownloadUpdateApk,
    handleDismissUpdateBanner,
    serverPickerOpen,
    setServerPickerOpen,
    quickCaptureOpen,
    setQuickCaptureOpen,
    quickCaptureDraft,
    desktopTabList,
    desktopActiveTabId,
    desktopCanGoBack,
    desktopCanGoForward,
    openTabPageIds,
    openDesktopTab,
    openDesktopNewTab,
    closeDesktopTab,
    activateDesktopTab,
    goBackDesktopTab,
    goForwardDesktopTab,
    reorderDesktopTab,
    handleOpenPageInBackgroundTab,
    handleApplyDesktopConfig,
    handleUpdateDesktopShortcuts,
    handleQuickCaptureSubmit,
    handleMiddleClickAux,
  };
}

export type DesktopIntegration = ReturnType<typeof useDesktopIntegration>;
