import {
  createUuidV7,
  HealthResponseSchema,
  isUuidV7,
  MetaResponseSchema,
  type HealthResponse,
  type MetaResponse,
  type PageVerification,
  type TeamspaceSecurityPolicy,
  type VerificationPreset,
  WorkspaceGroupListResponseSchema,
  WorkspaceMemberListResponseSchema,
  type WorkspaceSecurityPolicy,
} from '@yesson/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDatabaseStore } from '../features/databases/store';
import { apiFetch, setLocalOnlyApiMode } from '../lib/api-fetch';
import {
  addTeamspaceMember,
  getPageVerification,
  listTeamspaceMembers,
  recordPageView,
  removeTeamspaceMember,
  unverifyPage,
  updateTeamspaceMemberRole,
  verifyPage,
} from '../lib/governance';
import { enqueueRequest } from '../lib/request-queue';
import {
  getOfflinePins,
  loadDatabaseSlicesForWorkspace,
  loadNavTreeCache,
  type OfflinePagePin,
  saveNavTreeCache,
  subscribeNavTreeSync,
} from '../lib/offline-cache';
import { type NavTreeMerge, NavTreeSyncTracker } from '../lib/nav-tree-sync';
import {
  type LocalPublishedPageRecord,
  loadLocalPublishedPages,
  saveLocalPublishedPages,
} from '../lib/publish';
import {
  createDefaultWorkspaceSecurityPolicy,
  getWorkspaceSecurityPolicy,
  updateTeamspaceSecurityPolicy,
} from '../lib/security';
import { getServerRootUrl } from '../lib/server-config';
import {
  type AdapterMode,
  DEFAULT_LOCAL_WORKSPACE_ID,
  LOCAL_INITIAL_PAGES,
  LOCAL_INITIAL_TEAMSPACES,
  LOCAL_INITIAL_WORKSPACES,
  WorkspaceAdapterError,
  WorkspaceDataAdapter,
  blockToWorkspacePageRecord,
  isExplicitLocalModeRequested,
  readStoredActiveWorkspaceId,
  writeStoredActiveWorkspaceId,
} from '../lib/workspace-adapter';
import { type ClientWorkspaceGroup, DEFAULT_WORKSPACE_GROUPS } from '../lib/sharing';
import { DEFAULT_WORKSPACE_PEOPLE, type WorkspacePerson } from '../types/inbox';
import { readLocalUserProfile, subscribeLocalUserProfile } from '../lib/local-profile';
import { areTestHooksEnabled } from '../lib/test-hooks';
import { DEFAULT_PAGE_SETTINGS, iconToShortString, type WorkspacePageRecord } from '../types/page';
import type {
  NavLocation,
  TeamspaceMemberSummary,
  TeamspaceRecord,
  TeamspaceVisibility,
  WorkspaceRecord,
} from '../types/workspace';

export interface InitialWorkspaceBootstrap {
  workspaceId: string;
  defaultPageId: string;
  workspaces: WorkspaceRecord[];
  teamspaces: TeamspaceRecord[];
  pages: WorkspacePageRecord[];
  isExplicitRemoteWs: boolean;
  urlWorkspaceId: string | null;
  urlPageId: string | null;
}

export function computeInitialWorkspaceBootstrap(): InitialWorkspaceBootstrap {
  if (typeof window === 'undefined') {
    return {
      workspaceId: DEFAULT_LOCAL_WORKSPACE_ID,
      defaultPageId: 'page-1',
      workspaces: LOCAL_INITIAL_WORKSPACES,
      teamspaces: LOCAL_INITIAL_TEAMSPACES,
      pages: LOCAL_INITIAL_PAGES,
      isExplicitRemoteWs: false,
      urlWorkspaceId: null,
      urlPageId: null,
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
      workspaces: [{ id: urlWs, name: 'Yesson Workspace', icon: 'Y' }],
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
          createdBy: 'local-user',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ],
      isExplicitRemoteWs: true,
      urlWorkspaceId: urlWs,
      urlPageId: urlPage,
    };
  }
  return {
    workspaceId: DEFAULT_LOCAL_WORKSPACE_ID,
    defaultPageId: 'page-1',
    workspaces: LOCAL_INITIAL_WORKSPACES,
    teamspaces: LOCAL_INITIAL_TEAMSPACES,
    pages: LOCAL_INITIAL_PAGES,
    isExplicitRemoteWs: false,
    urlWorkspaceId: null,
    urlPageId: urlPage,
  };
}

/** HTTP status of a refused request, or `null` when the server was never reached. */
function statusOf(err: unknown): number | null {
  const status =
    err && typeof err === 'object' && 'status' in err
      ? Number((err as { status: unknown }).status)
      : 0;
  return status > 0 ? status : null;
}

/**
 * Where to be once the workspace has loaded. A view or page the user is already on is kept;
 * `initialPageId` opens only when the current page is not in the loaded workspace.
 */
export function resolveLoadedLocation(
  current: NavLocation,
  pages: readonly WorkspacePageRecord[],
  initialPageId: string,
): NavLocation {
  const isOpenable = (id: string | null) =>
    id !== null && pages.some((p) => p.id === id && p.deletedAt === null);
  const hasPage = isOpenable(current.pageId);
  const keepsPeek = (hasPage || current.view !== 'page') && isOpenable(current.peekPageId);
  return {
    view: current.view,
    pageId: hasPage ? current.pageId : initialPageId,
    peekPageId: keepsPeek ? current.peekPageId : null,
    peekMode: keepsPeek ? current.peekMode : 'full',
  };
}

export interface UseWorkspaceStoreOptions {
  initialBootstrap: InitialWorkspaceBootstrap;
  isOnline: boolean;
  authReady?: boolean;
  /** Where the user is now. */
  location: NavLocation;
  currentUserId: string;
  currentUserName: string;
  onNavigate: (next: Partial<NavLocation>, options?: { replace?: boolean }) => void;
  pushToast: (toast: { message: string; action?: { label: string; onClick: () => void } }) => void;
  onAuthUnauthorized?: () => void;
}

export function useWorkspaceStore({
  initialBootstrap,
  isOnline,
  authReady = true,
  location,
  currentUserId,
  currentUserName,
  onNavigate,
  pushToast,
  onAuthUnauthorized,
}: UseWorkspaceStoreOptions) {
  const { view: activeView, pageId: activePageId } = location;
  const locationRef = useRef(location);
  locationRef.current = location;
  const dbStore = useDatabaseStore();
  const [adapter, setAdapter] = useState<WorkspaceDataAdapter>(
    () => new WorkspaceDataAdapter('local-offline', null),
  );
  const adapterRef = useRef(adapter);
  adapterRef.current = adapter;
  const adapterMode: AdapterMode = adapter.mode;
  /**
   * Whether the workspace has loaded since access was granted. Until then the store holds
   * placeholder records, and whatever is changed in them is lost (BUG-053).
   */
  const [serverHydrated, setServerHydrated] = useState(false);
  const [workspaceLoadFailed, setWorkspaceLoadFailed] = useState(false);

  // Sync Local-Only API barrier so relative /api/* calls never hit static HTML fallback
  useEffect(() => {
    setLocalOnlyApiMode(serverHydrated && adapterMode === 'local-offline');
    return () => {
      setLocalOnlyApiMode(false);
    };
  }, [adapterMode, serverHydrated]);

  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>(initialBootstrap.workspaces);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(initialBootstrap.workspaceId);
  const activeWorkspaceIdRef = useRef(activeWorkspaceId);
  activeWorkspaceIdRef.current = activeWorkspaceId;

  const [storedTeamspaces, setTeamspaces] = useState<TeamspaceRecord[]>(
    initialBootstrap.teamspaces,
  );
  // Members come from their own request, so reloading the teamspaces does not lose them.
  const [teamspaceMembers, setTeamspaceMembers] = useState<
    Record<string, readonly TeamspaceMemberSummary[]>
  >({});
  const teamspaceMembersRef = useRef(teamspaceMembers);
  const teamspacesRef = useRef(storedTeamspaces);
  teamspacesRef.current = storedTeamspaces;
  const teamspaces = useMemo(
    () =>
      storedTeamspaces.map((ts) =>
        teamspaceMembers[ts.id] ? { ...ts, members: teamspaceMembers[ts.id] } : ts,
      ),
    [storedTeamspaces, teamspaceMembers],
  );
  const [pages, setPages] = useState<WorkspacePageRecord[]>(initialBootstrap.pages);
  const [navTreeHydrated, setNavTreeHydrated] = useState(false);
  const [offlinePins, setOfflinePins] = useState<OfflinePagePin[]>([]);

  const [securityPoliciesByWorkspace, setSecurityPoliciesByWorkspace] = useState<
    Record<string, WorkspaceSecurityPolicy>
  >({});
  const [verificationsByPage, setVerificationsByPage] = useState<Record<string, PageVerification>>(
    {},
  );
  const [localViewsByPage, setLocalViewsByPage] = useState<Record<string, number>>({});
  const [publishedPages, setPublishedPages] = useState<Record<string, LocalPublishedPageRecord>>(
    () => loadLocalPublishedPages(),
  );

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [livePeople, setLivePeople] = useState<WorkspacePerson[] | null>(null);
  const [liveGroups, setLiveGroups] = useState<ClientWorkspaceGroup[] | null>(null);
  const [peopleRevision, setPeopleRevision] = useState(0);
  const reloadWorkspacePeople = useCallback(() => setPeopleRevision((n) => n + 1), []);

  // Fetch live workspace members & groups in server-api mode so authenticated workspaces
  // never display hardcoded placeholder people/groups (BUG-042).
  useEffect(() => {
    if (adapterMode !== 'server-api' || !isUuidV7(activeWorkspaceId) || !isOnline || !authReady) {
      if (adapterMode !== 'server-api') {
        setLivePeople(null);
        setLiveGroups(null);
      }
      return;
    }
    let cancelled = false;
    const serverRoot = getServerRootUrl();
    const wsId = encodeURIComponent(activeWorkspaceId);
    void Promise.allSettled([
      apiFetch(`${serverRoot}/api/workspaces/${wsId}/members`),
      apiFetch(`${serverRoot}/api/workspaces/${wsId}/groups`),
    ]).then(async ([membersOutcome, groupsOutcome]) => {
      if (cancelled) return;
      if (membersOutcome.status === 'fulfilled' && membersOutcome.value.ok) {
        try {
          const parsed = WorkspaceMemberListResponseSchema.safeParse(
            await membersOutcome.value.json(),
          );
          if (parsed.success && !cancelled) {
            const mapped: WorkspacePerson[] = parsed.data.results.map((m) => {
              const displayName = m.user?.name || m.user?.email || `Member ${m.user_id.slice(-6)}`;
              const handle =
                m.user?.email?.split('@')[0] ||
                displayName.toLowerCase().replace(/[^a-z0-9]+/g, '') ||
                m.user_id.slice(0, 8);
              return {
                id: m.user_id,
                name: displayName,
                handle,
                avatar: displayName.slice(0, 1).toUpperCase() || '👤',
                avatarUrl: m.user?.avatar_url ?? null,
                email: m.user?.email ?? null,
                isGuest: m.role === 'guest',
              };
            });
            setLivePeople(mapped);
          }
        } catch {
          // ignore malformed payload
        }
      }
      if (groupsOutcome.status === 'fulfilled' && groupsOutcome.value.ok) {
        try {
          const parsed = WorkspaceGroupListResponseSchema.safeParse(
            await groupsOutcome.value.json(),
          );
          if (parsed.success && !cancelled) {
            const mapped: ClientWorkspaceGroup[] = parsed.data.results.map((g) => ({
              id: g.id,
              name: g.name,
              icon: g.icon || '👥',
              memberCount: g.member_ids?.length ?? 0,
            }));
            setLiveGroups(mapped);
          }
        } catch {
          // ignore malformed payload
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId, adapterMode, authReady, isOnline, peopleRevision]);

  const [localProfile, setLocalProfile] = useState<WorkspacePerson>(() => readLocalUserProfile());

  useEffect(() => subscribeLocalUserProfile(setLocalProfile), []);

  const workspacePeople = useMemo<readonly WorkspacePerson[]>(() => {
    if (adapterMode !== 'server-api') {
      return areTestHooksEnabled() ? DEFAULT_WORKSPACE_PEOPLE : [localProfile];
    }
    if (livePeople && livePeople.length > 0) {
      return livePeople;
    }
    if (currentUserId) {
      return [
        {
          id: currentUserId,
          name: currentUserName || 'You',
          handle: (currentUserName || 'you').toLowerCase().replace(/[^a-z0-9]+/g, '') || 'you',
          avatar: (currentUserName || 'Y').slice(0, 1).toUpperCase(),
        },
      ];
    }
    return [];
  }, [adapterMode, currentUserId, currentUserName, livePeople, localProfile]);

  const workspaceGroups = useMemo<readonly ClientWorkspaceGroup[]>(() => {
    if (adapterMode !== 'server-api') {
      return DEFAULT_WORKSPACE_GROUPS;
    }
    return liveGroups ?? [];
  }, [adapterMode, liveGroups]);

  const hydrationEpochRef = useRef(0);
  const [initialNavTreeSync] = useState(
    () => new NavTreeSyncTracker(initialBootstrap.workspaceId, initialBootstrap),
  );
  const navTreeSyncRef = useRef(initialNavTreeSync);
  /** Save that is scheduled but not started yet; run early when the workspace changes. */
  const pendingNavTreeWriteRef = useRef<(() => void) | null>(null);
  /** Placeholder records that the stored tree replaces while it is still loading. */
  const navTreePlaceholdersRef = useRef<ReadonlySet<object>>(new Set());
  const applyNavTreeMerge = useCallback((merge: NavTreeMerge | null) => {
    if (!merge) return;
    setWorkspaces(merge.workspaces);
    setTeamspaces(merge.teamspaces);
    setPages(merge.pages);
  }, []);
  const workspacesRef = useRef(workspaces);
  workspacesRef.current = workspaces;
  const pagesStateRef = useRef(pages);
  pagesStateRef.current = pages;
  const onNavigateRef = useRef(onNavigate);
  onNavigateRef.current = onNavigate;
  const onAuthUnauthorizedRef = useRef(onAuthUnauthorized);
  onAuthUnauthorizedRef.current = onAuthUnauthorized;

  const loadStatus = useCallback(async () => {
    if (adapterRef.current.mode !== 'server-api') {
      setHealth(null);
      setMeta(null);
      setStatusError(null);
      setStatusLoading(false);
      return;
    }
    setStatusLoading(true);
    setStatusError(null);
    try {
      const serverRoot = getServerRootUrl();
      const [healthRes, metaRes] = await Promise.all([
        apiFetch(`${serverRoot}/health`),
        apiFetch(`${serverRoot}/v1/meta`),
      ]);
      if (!healthRes.ok || !metaRes.ok) {
        throw new Error(`Server returned ${healthRes.status} / ${metaRes.status}`);
      }
      const healthCt = (healthRes.headers.get('content-type') ?? '').toLowerCase();
      const metaCt = (metaRes.headers.get('content-type') ?? '').toLowerCase();
      if (!healthCt.includes('application/json') || !metaCt.includes('application/json')) {
        throw new Error(
          'Connected address did not return a JSON server response. Verify your server URL.',
        );
      }
      setHealth(HealthResponseSchema.parse(await healthRes.json()));
      setMeta(MetaResponseSchema.parse(await metaRes.json()));
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to reach Yesson server');
    } finally {
      setStatusLoading(false);
    }
  }, []);

  const reloadWorkspaceAdapter = useCallback(
    async (options?: { preserveActivePage?: boolean }) => {
      const epoch = ++hydrationEpochRef.current;
      setWorkspaceLoadFailed(false);
      const nextAdapter = await WorkspaceDataAdapter.create();
      if (epoch !== hydrationEpochRef.current) return;
      adapterRef.current = nextAdapter;
      setAdapter(nextAdapter);

      if (nextAdapter.mode !== 'server-api') {
        const savedWsId =
          !initialBootstrap.isExplicitRemoteWs && !isExplicitLocalModeRequested()
            ? readStoredActiveWorkspaceId()
            : null;
        if (savedWsId) {
          const [cachedNav, cachedSlices] = await Promise.all([
            loadNavTreeCache(savedWsId),
            loadDatabaseSlicesForWorkspace(savedWsId),
          ]);
          if (epoch !== hydrationEpochRef.current) return;
          if (cachedNav && cachedNav.pages.length > 0) {
            if (cachedNav.workspaces.length > 0) setWorkspaces(cachedNav.workspaces);
            setActiveWorkspaceId(savedWsId);
            activeWorkspaceIdRef.current = savedWsId;
            if (cachedNav.teamspaces.length > 0) setTeamspaces(cachedNav.teamspaces);
            setPages(cachedNav.pages);
            dbStore.setServerSyncContext({
              workspaceId: savedWsId,
              adapter: nextAdapter,
            });
            if (cachedSlices.length > 0) {
              dbStore.hydrateServerCollections(
                cachedSlices.map((s) => s.collection),
                { replaceWorkspace: true },
              );
            }
            const firstCachedPage =
              cachedNav.pages.find((p) => p.deletedAt === null) ?? cachedNav.pages[0]!;
            if (!options?.preserveActivePage && firstCachedPage) {
              onNavigateRef.current(
                resolveLoadedLocation(locationRef.current, cachedNav.pages, firstCachedPage.id),
                { replace: true },
              );
            }
            setNavTreeHydrated(true);
            setServerHydrated(true);
            return;
          }
        }
        dbStore.setServerSyncContext({
          workspaceId: activeWorkspaceIdRef.current,
          adapter: nextAdapter,
        });
        setServerHydrated(true);
        return;
      }

      try {
        const boot = await nextAdapter.bootstrapWorkspace({
          urlWorkspaceId: initialBootstrap.urlWorkspaceId,
          urlPageId: initialBootstrap.urlPageId,
        });
        if (epoch !== hydrationEpochRef.current) return;

        setWorkspaces(boot.workspaces);
        setActiveWorkspaceId(boot.activeWorkspaceId);
        activeWorkspaceIdRef.current = boot.activeWorkspaceId;
        setTeamspaces(boot.teamspaces);
        setPages(boot.pages);
        setPublishedPages((prev) => ({ ...prev, ...boot.publishedPages }));

        dbStore.setServerSyncContext({
          workspaceId: boot.activeWorkspaceId,
          adapter: nextAdapter,
        });
        dbStore.hydrateServerCollections(boot.collections, { replaceWorkspace: true });

        if (!options?.preserveActivePage) {
          onNavigateRef.current(
            resolveLoadedLocation(locationRef.current, boot.pages, boot.initialPageId),
            { replace: true },
          );
        }
        setNavTreeHydrated(true);
        setServerHydrated(true);
        void loadStatus();
      } catch (err) {
        if (err instanceof WorkspaceAdapterError && err.status === 401) {
          onAuthUnauthorizedRef.current?.();
          return;
        }
        if (epoch === hydrationEpochRef.current) {
          setWorkspaceLoadFailed(true);
        }
      }
    },
    [
      dbStore,
      initialBootstrap.isExplicitRemoteWs,
      initialBootstrap.urlPageId,
      initialBootstrap.urlWorkspaceId,
      loadStatus,
    ],
  );

  // Full-stack adapter probe & real UUIDv7 workspace hydration whenever auth unlocks
  useEffect(() => {
    if (!authReady) return;
    void reloadWorkspaceAdapter();
    return () => {
      hydrationEpochRef.current += 1;
      setServerHydrated(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady]);

  // Persist local published pages snapshot
  useEffect(() => {
    saveLocalPublishedPages(publishedPages);
  }, [publishedPages]);

  // Hydrate cached sidebar tree metadata & offline pins from IndexedDB on boot / workspace switch
  useEffect(() => {
    let cancelled = false;
    setNavTreeHydrated(false);
    // Save edits that are still due before reading, so the stored tree already contains them
    pendingNavTreeWriteRef.current?.();
    const startState = {
      workspaces: workspacesRef.current,
      teamspaces: teamspacesRef.current,
      pages: pagesStateRef.current,
    };
    if (!navTreeSyncRef.current.isFor(activeWorkspaceId)) {
      navTreeSyncRef.current = new NavTreeSyncTracker(activeWorkspaceId, startState);
    }
    // Only hydrate from IndexedDB cache when in local-offline mode or offline;
    // in live server-api mode the server snapshot is authoritative and writes through to IndexedDB.
    const usesStoredTree = () => adapterRef.current.mode !== 'server-api' || !isOnline;
    navTreePlaceholdersRef.current = new Set<object>(
      usesStoredTree()
        ? [
            ...startState.workspaces,
            ...startState.teamspaces,
            ...(initialBootstrap.isExplicitRemoteWs ? [] : startState.pages),
          ]
        : [],
    );
    void (async () => {
      const [cachedNav, pins] = await Promise.all([
        loadNavTreeCache(activeWorkspaceId),
        getOfflinePins(activeWorkspaceId),
      ]);
      if (cancelled) return;
      setOfflinePins((prev) => (prev.length === 0 && pins.length === 0 ? prev : pins));
      if (usesStoredTree() && cachedNav && cachedNav.pages.length > 0) {
        applyNavTreeMerge(
          navTreeSyncRef.current.hydrate(cachedNav, {
            disposable: navTreePlaceholdersRef.current,
          }),
        );
      }
      navTreePlaceholdersRef.current = new Set();
      setNavTreeHydrated(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId, applyNavTreeMerge, initialBootstrap.isExplicitRemoteWs, isOnline]);

  // Cross-tab BroadcastChannel nav_tree synchronization (BUG-038)
  useEffect(() => {
    return subscribeNavTreeSync(activeWorkspaceId, (incoming) => {
      applyNavTreeMerge(
        navTreeSyncRef.current.receive(incoming, { disposable: navTreePlaceholdersRef.current }),
      );
    });
  }, [activeWorkspaceId, applyNavTreeMerge]);

  // Persist sidebar navigation tree metadata to IndexedDB on idle for instant offline browsing
  useEffect(() => {
    if (!navTreeHydrated) return;
    const sync = navTreeSyncRef.current;
    if (!sync.isFor(activeWorkspaceId)) return;
    const state = { workspaces, teamspaces, pages };
    const changedIds = sync.getChangedIds(state);
    if (!sync.needsSave(changedIds)) {
      pendingNavTreeWriteRef.current = null;
      return;
    }
    let idleId: number | null = null;
    const write = () => {
      pendingNavTreeWriteRef.current = null;
      void saveNavTreeCache({ workspaceId: activeWorkspaceId, ...state }, { changedIds }).then(
        (saved) => {
          applyNavTreeMerge(
            sync.acknowledgeSave(state, changedIds, saved, {
              adopt: navTreeSyncRef.current === sync && adapterRef.current.mode !== 'server-api',
            }),
          );
        },
      );
    };
    pendingNavTreeWriteRef.current = write;
    const timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(write, { timeout: 1200 });
      } else {
        write();
      }
    }, 200);
    return () => {
      window.clearTimeout(timer);
      if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
    };
  }, [activeWorkspaceId, applyNavTreeMerge, navTreeHydrated, pages, teamspaces, workspaces]);

  // Notify cleanly when returning online and refresh server snapshot in server-api mode
  const prevOnlineStateRef = useRef(isOnline);
  useEffect(() => {
    const wasOnline = prevOnlineStateRef.current;
    prevOnlineStateRef.current = isOnline;
    if (!wasOnline && isOnline) {
      pushToast({
        message: 'Back online — syncing queued local edits.',
      });
      const currentAdapter = adapterRef.current;
      const wsId = activeWorkspaceIdRef.current;
      if (currentAdapter.mode === 'server-api' && isUuidV7(wsId)) {
        void currentAdapter
          .hydrateWorkspace(wsId, workspaces)
          .then((snap) => {
            if (snap.workspaceId !== activeWorkspaceIdRef.current) return;
            setTeamspaces(snap.teamspaces);
            if (snap.pages.length > 0) setPages(snap.pages);
            setPublishedPages((prev) => ({ ...prev, ...snap.publishedPages }));
            dbStore.hydrateServerCollections(snap.collections);
          })
          .catch(() => {});
      } else if (!isExplicitLocalModeRequested()) {
        // Offline-booted client reconnected: probe server and upgrade to server-api for CRDT resync
        void reloadWorkspaceAdapter({ preserveActivePage: isUuidV7(wsId) });
      }
    }
  }, [dbStore, isOnline, pushToast, reloadWorkspaceAdapter, workspaces]);

  // Workspace security policy hydration
  const activeWorkspaceSecurityPolicy = useMemo<WorkspaceSecurityPolicy>(
    () =>
      securityPoliciesByWorkspace[activeWorkspaceId] ??
      createDefaultWorkspaceSecurityPolicy(activeWorkspaceId),
    [activeWorkspaceId, securityPoliciesByWorkspace],
  );

  useEffect(() => {
    if (!authReady || adapterMode !== 'server-api' || !isUuidV7(activeWorkspaceId)) return;
    let cancelled = false;
    const rawActor = adapterRef.current.actorId ?? currentUserId;
    const actorForApi = isUuidV7(rawActor) ? rawActor : undefined;
    void getWorkspaceSecurityPolicy(activeWorkspaceId, actorForApi)
      .then((pol) => {
        if (!cancelled) {
          setSecurityPoliciesByWorkspace((prev) => ({ ...prev, [activeWorkspaceId]: pol }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authReady, adapterMode, activeWorkspaceId, currentUserId]);

  // Record privacy-respecting page view & hydrate Wiki Verification on active page change
  useEffect(() => {
    if (!authReady || activeView !== 'page' || !activePageId) return;
    const pid = activePageId;
    setLocalViewsByPage((prev) => ({ ...prev, [pid]: (prev[pid] ?? 0) + 1 }));
    if (
      adapterMode === 'server-api' &&
      serverHydrated &&
      isUuidV7(activeWorkspaceId) &&
      isUuidV7(pid)
    ) {
      const rawActor = adapterRef.current.actorId ?? currentUserId;
      const actorForApi = isUuidV7(rawActor) ? rawActor : undefined;
      void recordPageView(activeWorkspaceId, pid, actorForApi).catch(() => {});
      void getPageVerification(activeWorkspaceId, pid, actorForApi)
        .then((v) => {
          if (v) {
            setVerificationsByPage((prev) => ({ ...prev, [pid]: v }));
          }
        })
        .catch(() => {});
    }
  }, [
    authReady,
    adapterMode,
    activeView,
    activePageId,
    activeWorkspaceId,
    currentUserId,
    serverHydrated,
  ]);

  // Derived selectors
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0]!;

  const workspacePages = useMemo(
    () => pages.filter((p) => (p.workspaceId ?? DEFAULT_LOCAL_WORKSPACE_ID) === activeWorkspaceId),
    [pages, activeWorkspaceId],
  );

  const activePages = useMemo(
    () =>
      workspacePages.filter((p) => p.deletedAt === null).sort((a, b) => a.sortOrder - b.sortOrder),
    [workspacePages],
  );

  const activePagesRef = useRef(activePages);
  activePagesRef.current = activePages;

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

  // Workspace CRUD
  const handleSelectWorkspace = useCallback(
    (workspaceId: string) => {
      setActiveWorkspaceId(workspaceId);
      activeWorkspaceIdRef.current = workspaceId;
      writeStoredActiveWorkspaceId(workspaceId);

      const currentAdapter = adapterRef.current;
      dbStore.setServerSyncContext({ workspaceId, adapter: currentAdapter });

      if (currentAdapter.mode === 'server-api' && isUuidV7(workspaceId)) {
        const epoch = ++hydrationEpochRef.current;
        void currentAdapter
          .hydrateWorkspace(workspaceId, workspaces)
          .then(async (snap) => {
            if (epoch !== hydrationEpochRef.current) return;
            let nextPages = snap.pages;
            if (nextPages.filter((p) => !p.deletedAt).length === 0) {
              const created = await currentAdapter.createPage({
                workspaceId,
                title: 'Getting Started',
              });
              nextPages = [blockToWorkspacePageRecord(created, { sortOrder: 1000 })];
            }
            setTeamspaces(snap.teamspaces);
            setPages(nextPages);
            setPublishedPages((prev) => ({ ...prev, ...snap.publishedPages }));
            dbStore.hydrateServerCollections(snap.collections, { replaceWorkspace: true });
            const first = nextPages.find((p) => p.deletedAt === null);
            if (first) {
              onNavigateRef.current({
                view: 'page',
                pageId: first.id,
                peekPageId: null,
                peekMode: 'full',
              });
            }
          })
          .catch(() => {});
        return;
      }

      const firstPage = pages.find(
        (p) =>
          (p.workspaceId ?? DEFAULT_LOCAL_WORKSPACE_ID) === workspaceId && p.deletedAt === null,
      );
      if (firstPage) {
        onNavigateRef.current({
          view: 'page',
          pageId: firstPage.id,
          peekPageId: null,
          peekMode: 'full',
        });
      }
    },
    [dbStore, pages, workspaces],
  );

  const handleCreateWorkspace = useCallback(
    (name: string) => {
      const currentAdapter = adapterRef.current;
      if (currentAdapter.mode === 'server-api') {
        void (async () => {
          try {
            const ws = await currentAdapter.createWorkspace(name);
            const starter = await currentAdapter.createPage({
              workspaceId: ws.id,
              title: `${name} Home`,
            });
            const wsRec: WorkspaceRecord = {
              id: ws.id,
              name: ws.name,
              icon: ws.name.trim().charAt(0).toUpperCase() || 'Y',
            };
            const pageRec = blockToWorkspacePageRecord(starter, { sortOrder: 1000 });
            setWorkspaces((prev) => [...prev, wsRec]);
            setActiveWorkspaceId(ws.id);
            activeWorkspaceIdRef.current = ws.id;
            writeStoredActiveWorkspaceId(ws.id);
            setTeamspaces([]);
            setPages([pageRec]);
            dbStore.setServerSyncContext({ workspaceId: ws.id, adapter: currentAdapter });
            dbStore.hydrateServerCollections([], { replaceWorkspace: true });
            onNavigateRef.current({
              view: 'page',
              pageId: pageRec.id,
              peekPageId: null,
              peekMode: 'full',
            });
          } catch (err) {
            pushToast({
              message: err instanceof Error ? err.message : 'Failed to create workspace',
            });
          }
        })();
        return;
      }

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
      activeWorkspaceIdRef.current = wsId;
      onNavigateRef.current({
        view: 'page',
        pageId: firstPageId,
        peekPageId: null,
        peekMode: 'full',
      });
    },
    [dbStore, pushToast],
  );

  const handleRenameWorkspace = useCallback((workspaceId: string, name: string) => {
    setWorkspaces((prev) => prev.map((w) => (w.id === workspaceId ? { ...w, name } : w)));
    if (adapterRef.current.mode === 'server-api' && isUuidV7(workspaceId)) {
      void adapterRef.current.updateWorkspace(workspaceId, { name }).catch(() => {});
    }
  }, []);

  // Teamspace CRUD
  const handleCreateTeamspace = useCallback(
    (input: {
      name: string;
      icon: string;
      description: string;
      visibility: TeamspaceVisibility;
      isDefault?: boolean;
    }) => {
      const id = createUuidV7();
      const wsId = activeWorkspaceIdRef.current;
      setTeamspaces((prev) => [
        ...prev,
        {
          id,
          workspaceId: wsId,
          name: input.name,
          icon: input.icon || '🏛️',
          description: input.description,
          visibility: input.visibility,
          isDefault: Boolean(input.isDefault),
          // On a server the stored list is loaded instead: changes made to a guess are not saved.
          ...(adapterRef.current.mode === 'server-api'
            ? {}
            : {
                members: [{ userId: currentUserId, name: currentUserName, role: 'owner' as const }],
              }),
          archivedAt: null,
        },
      ]);
      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId)) {
        void enqueueRequest(`teamspace:${id}`, () =>
          adapterRef.current.createTeamspace({
            id,
            workspaceId: wsId,
            name: input.name,
            icon: input.icon || '🏛️',
            description: input.description,
            visibility: input.visibility,
            isDefault: Boolean(input.isDefault),
          }),
        ).catch((err: unknown) => {
          // Offline, the teamspace stays; anything else means the server turned it down.
          const status = statusOf(err);
          if (status === null) return;
          setTeamspaces((prev) => prev.filter((t) => t.id !== id));
          pushToast({
            message:
              status === 403
                ? 'Permission denied creating teamspace'
                : 'Could not create this teamspace',
          });
        });
      }
    },
    [currentUserId, currentUserName, pushToast],
  );

  /** Loads who belongs to a teamspace. Someone who may not see that gets no list. */
  const loadTeamspaceMembers = useCallback(async (teamspaceId: string): Promise<void> => {
    const wsId = activeWorkspaceIdRef.current;
    if (!isUuidV7(wsId) || !isUuidV7(teamspaceId)) return;
    let members: Awaited<ReturnType<typeof listTeamspaceMembers>> | null = null;
    // Members cannot be changed until the list is known, so one failed request must not end it.
    for (const waitMs of [0, 500, 2_000, 5_000]) {
      if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
      if (activeWorkspaceIdRef.current !== wsId) return;
      members = await listTeamspaceMembers(wsId, teamspaceId).catch(() => null);
      if (members) break;
    }
    if (!members) return;
    const summaries = members.map((m) => ({
      userId: m.user_id,
      name: m.user?.name || m.user?.email || `Member ${m.user_id.slice(-6)}`,
      role: m.role,
    }));
    teamspaceMembersRef.current = { ...teamspaceMembersRef.current, [teamspaceId]: summaries };
    setTeamspaceMembers(teamspaceMembersRef.current);
  }, []);

  /** Shows a change at once, and takes it back with a notice if the server refuses it. */
  const saveTeamspace = useCallback(
    (teamspaceId: string, patch: Partial<TeamspaceRecord>, send: () => Promise<unknown>) => {
      const before = teamspacesRef.current.find((ts) => ts.id === teamspaceId);
      const apply = (values: Partial<TeamspaceRecord>) => {
        teamspacesRef.current = teamspacesRef.current.map((ts) =>
          ts.id === teamspaceId ? { ...ts, ...values } : ts,
        );
        setTeamspaces((prev) =>
          prev.map((ts) => (ts.id === teamspaceId ? { ...ts, ...values } : ts)),
        );
      };
      apply(patch);
      const wsId = activeWorkspaceIdRef.current;
      if (
        !before ||
        adapterRef.current.mode !== 'server-api' ||
        !isUuidV7(wsId) ||
        !isUuidV7(teamspaceId)
      ) {
        return;
      }
      void enqueueRequest(`teamspace:${teamspaceId}`, send).catch((err: unknown) => {
        const current = teamspacesRef.current.find((ts) => ts.id === teamspaceId);
        // Undo only what nobody changed again since.
        const undo = Object.fromEntries(
          (Object.keys(patch) as Array<keyof TeamspaceRecord>)
            .filter((key) => current?.[key] === patch[key])
            .map((key) => [key, before[key]]),
        );
        apply(undo);
        pushToast({
          message:
            statusOf(err) === 403
              ? 'You do not have permission to change this teamspace'
              : 'Could not save teamspace changes',
        });
      });
    },
    [pushToast],
  );

  const saveTeamspaceMembers = useCallback(
    (teamspaceId: string, next: readonly TeamspaceMemberSummary[]) => {
      const wsId = activeWorkspaceIdRef.current;
      const before = teamspaceMembersRef.current[teamspaceId];
      if (!before) return false;
      teamspaceMembersRef.current = { ...teamspaceMembersRef.current, [teamspaceId]: next };
      setTeamspaceMembers(teamspaceMembersRef.current);

      const changes: Array<() => Promise<unknown>> = [];
      // Promotions go first, so handing over the last owner role is never refused halfway.
      for (const member of [...next].sort(
        (a, b) => Number(b.role === 'owner') - Number(a.role === 'owner'),
      )) {
        const old = before.find((m) => m.userId === member.userId);
        if (!old) {
          changes.push(() => addTeamspaceMember(wsId, teamspaceId, member.userId, member.role));
        } else if (old.role !== member.role) {
          changes.push(() =>
            updateTeamspaceMemberRole(wsId, teamspaceId, member.userId, member.role),
          );
        }
      }
      for (const member of before) {
        if (!next.some((m) => m.userId === member.userId)) {
          changes.push(() => removeTeamspaceMember(wsId, teamspaceId, member.userId));
        }
      }
      void enqueueRequest(`teamspace:${teamspaceId}`, async () => {
        for (const change of changes) await change();
      }).catch((err: unknown) => {
        const status = statusOf(err);
        pushToast({
          message:
            status === 403
              ? 'You do not have permission to change this teamspace'
              : status === 409
                ? 'A teamspace needs an owner, and guests cannot join it'
                : 'Could not save teamspace changes',
        });
        if (teamspaceMembersRef.current[teamspaceId] === next) {
          teamspaceMembersRef.current = { ...teamspaceMembersRef.current, [teamspaceId]: before };
          setTeamspaceMembers(teamspaceMembersRef.current);
        }
        // Some of the changes may have been saved before the one that failed.
        void loadTeamspaceMembers(teamspaceId);
      });
      return true;
    },
    [loadTeamspaceMembers, pushToast],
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
      const { members, ...settings } = patch;
      if (members && !saveTeamspaceMembers(teamspaceId, members)) {
        setTeamspaces((prev) =>
          prev.map((ts) => (ts.id === teamspaceId ? { ...ts, members } : ts)),
        );
      }
      if (Object.keys(settings).length > 0) {
        saveTeamspace(teamspaceId, settings, () =>
          adapterRef.current.updateTeamspace(teamspaceId, {
            workspaceId: activeWorkspaceIdRef.current,
            ...settings,
          }),
        );
      }
    },
    [saveTeamspace, saveTeamspaceMembers],
  );

  const handleArchiveTeamspace = useCallback(
    (teamspaceId: string) =>
      saveTeamspace(teamspaceId, { archivedAt: new Date().toISOString() }, () =>
        adapterRef.current.archiveTeamspace(activeWorkspaceIdRef.current, teamspaceId),
      ),
    [saveTeamspace],
  );

  const handleRestoreTeamspace = useCallback(
    (teamspaceId: string) =>
      saveTeamspace(teamspaceId, { archivedAt: null }, () =>
        adapterRef.current.restoreTeamspace(activeWorkspaceIdRef.current, teamspaceId),
      ),
    [saveTeamspace],
  );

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
        const actorForApi = adapterRef.current.actorId ?? currentUserId;
        void updateTeamspaceSecurityPolicy(
          activeWorkspaceId,
          teamspaceId,
          patch,
          actorForApi,
        ).catch(() => {});
      }
    },
    [activeWorkspaceId, currentUserId],
  );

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
      const actorForApi = adapterRef.current.actorId ?? currentUserId;
      const optimistic: PageVerification = {
        id: createUuidV7(),
        workspace_id: isUuidV7(activeWorkspaceId) ? activeWorkspaceId : createUuidV7(),
        block_id: isUuidV7(pageId) ? pageId : createUuidV7(),
        owner_id: isUuidV7(input.ownerId) ? input.ownerId : createUuidV7(),
        owner_name: input.ownerName,
        owner_email: null,
        verified_by: isUuidV7(actorForApi) ? actorForApi : null,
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
          actorForApi,
        )
          .then((saved) => setVerificationsByPage((prev) => ({ ...prev, [pageId]: saved })))
          .catch(() => {});
      }
      pushToast({ message: 'Page verified' });
    },
    [activeWorkspaceId, currentUserId, pushToast],
  );

  const handleUnverifyPage = useCallback(
    (pageId: string) => {
      setVerificationsByPage((prev) => {
        const next = { ...prev };
        delete next[pageId];
        return next;
      });
      if (isUuidV7(activeWorkspaceId) && isUuidV7(pageId)) {
        const actorForApi = adapterRef.current.actorId ?? currentUserId;
        void unverifyPage(activeWorkspaceId, pageId, actorForApi).catch(() => {});
      }
      pushToast({ message: 'Verification removed' });
    },
    [activeWorkspaceId, currentUserId, pushToast],
  );

  return {
    adapter,
    adapterRef,
    adapterMode,
    serverHydrated,
    workspaceLoadFailed,
    workspaces,
    setWorkspaces,
    activeWorkspaceId,
    activeWorkspaceIdRef,
    activeWorkspace,
    teamspaces,
    setTeamspaces,
    pages,
    setPages,
    workspacePages,
    activePages,
    activePagesRef,
    pageSummaries,
    getAncestorsForPage,
    navTreeHydrated,
    offlinePins,
    setOfflinePins,
    securityPoliciesByWorkspace,
    setSecurityPoliciesByWorkspace,
    activeWorkspaceSecurityPolicy,
    verificationsByPage,
    localViewsByPage,
    publishedPages,
    setPublishedPages,
    health,
    setHealth,
    meta,
    setMeta,
    statusError,
    setStatusError,
    statusLoading,
    workspacePeople,
    workspaceGroups,
    loadStatus,
    reloadWorkspacePeople,
    reloadWorkspaceAdapter,
    handleSelectWorkspace,
    handleCreateWorkspace,
    handleRenameWorkspace,
    handleCreateTeamspace,
    handleUpdateTeamspace,
    loadTeamspaceMembers,
    handleArchiveTeamspace,
    handleRestoreTeamspace,
    handleUpdateTeamspaceSecurityPolicy,
    handleVerifyPage,
    handleUnverifyPage,
  };
}

export type WorkspaceStore = ReturnType<typeof useWorkspaceStore>;
