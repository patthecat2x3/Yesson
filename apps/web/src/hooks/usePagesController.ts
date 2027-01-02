import {
  createUuidV7,
  isUuidV7,
  type SystemTemplateId,
  type WorkspaceSecurityPolicy,
} from '@yesson/contracts';
import {
  applyForwardCrdtRestoreToYDoc,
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
import type { PeekMode } from '@yesson/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDatabaseStore } from '../features/databases/store';
import type { DatabasePeekPreference } from '../features/databases/types';
import { seedRowYDocIfEmpty } from '../features/databases/ydoc-seed';
import { buildWorkspaceLinkIndex, propagatePageRenameToYDocs } from '../lib/link-graph';
import {
  base64ToUint8,
  deleteLocalSnapshotsForPage,
  loadLocalSnapshots,
  saveLocalSnapshot,
  uint8ToBase64,
} from '../lib/local-snapshots';
import {
  countPageDescendants,
  type OfflinePagePin,
  removeOfflinePin,
  resolveEffectiveOfflinePageIds,
  saveDatabaseSliceCache,
  saveNavTreeCache,
  setOfflinePin,
} from '../lib/offline-cache';
import { OfflineYjsManager } from '../lib/offline-yjs';
import {
  type LocalPublishedPageRecord,
  exportSinglePagePdfApi,
  enqueuePublishRequest,
  publishOrUpdatePageApi,
  renderClientCollectionHtml,
  slugifyForPublicUrl,
  unpublishPageApi,
} from '../lib/publish';
import { getRealtimeWsUrl, usePageRealtime } from '../lib/realtime';
import { resolveClientEffectiveSecurityPolicy } from '../lib/security';
import {
  type AdapterMode,
  DEFAULT_LOCAL_WORKSPACE_ID,
  type WorkspaceDataAdapter,
} from '../lib/workspace-adapter';
import type { ClientPageActivityCategory, ClientPageActivityItem } from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import {
  DEFAULT_PAGE_SETTINGS,
  iconToShortString,
  type PageCover,
  type PageIcon,
  type PageSection,
  type PageSnapshotEntry,
  type WorkspacePageRecord,
} from '../types/page';
import type {
  EditorViewSnapshot,
  NavLocation,
  PageEditorHandle,
  TeamspaceRecord,
  WorkspaceRecord,
} from '../types/workspace';
import type { BulkExportModalState } from './useOverlayManager';

const CACHED_YESSON_SCHEMA = createYessonSchema();
export const MAX_PAGE_TITLE_LENGTH = 500;
export const MAX_CACHED_INACTIVE_PAGE_DOCS = 10;
export const MAX_PAGE_PLAINTEXT_CACHE_ENTRIES = 32;
const NEW_PAGE_RAPID_CLICK_WINDOW_MS = 600;

function decodeSnapshotMarkdown(yjsUpdate: Uint8Array): string {
  if (yjsUpdate.length === 0) return '';
  const tmp = new Y.Doc();
  try {
    Y.applyUpdate(tmp, yjsUpdate);
    if (tmp.getXmlFragment('prosemirror').length > 0) {
      const json = readProseMirrorDocFromYDoc(tmp, CACHED_YESSON_SCHEMA).toJSON() as JSONContent;
      return docToMarkdown(json);
    }
    const body = tmp.getText('body').toString();
    return body;
  } catch {
    return '';
  } finally {
    tmp.destroy();
  }
}

function mergeSnapshotLists(
  existing: readonly PageSnapshotEntry[],
  incoming: readonly PageSnapshotEntry[],
): PageSnapshotEntry[] {
  const byId = new Map<string, PageSnapshotEntry>();
  for (const item of existing) {
    byId.set(item.id, item);
  }
  for (const item of incoming) {
    const prev = byId.get(item.id);
    if (prev && !prev.pendingDetail && prev.yjsUpdate.length > 0 && item.pendingDetail) {
      const resolvedSource = item.source ?? prev.source;
      byId.set(item.id, {
        ...prev,
        version: item.version,
        title: item.title,
        label: item.label ?? prev.label ?? null,
        createdAt: item.createdAt,
        ...(resolvedSource ? { source: resolvedSource } : {}),
      });
    } else {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    if (b.version !== a.version) return b.version - a.version;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

function formatMutationError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return `${fallback}: ${err.message}`;
  }
  return fallback;
}

function isOfflineNetworkFailure(err: unknown, isOnline: boolean): boolean {
  return (
    !isOnline &&
    typeof err === 'object' &&
    err !== null &&
    'isNetworkError' in err &&
    Boolean((err as { isNetworkError?: boolean }).isNetworkError)
  );
}

export function collectSubtreeIds(
  pages: readonly WorkspacePageRecord[],
  rootId: string,
): Set<string> {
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

export interface UsePagesControllerOptions {
  adapterRef: React.RefObject<WorkspaceDataAdapter>;
  adapterMode: AdapterMode;
  isOnline: boolean;
  workspaces: readonly WorkspaceRecord[];
  activeWorkspaceId: string;
  activeWorkspaceIdRef: React.RefObject<string>;
  teamspaces: readonly TeamspaceRecord[];
  pages: readonly WorkspacePageRecord[];
  setPages: React.Dispatch<React.SetStateAction<WorkspacePageRecord[]>>;
  activePages: readonly WorkspacePageRecord[];
  activePagesRef: React.RefObject<readonly WorkspacePageRecord[]>;
  getAncestorsForPage: (pageId: string) => Array<{ id: string; title: string; icon: string }>;
  offlinePins: readonly OfflinePagePin[];
  setOfflinePins: React.Dispatch<React.SetStateAction<OfflinePagePin[]>>;
  activeWorkspaceSecurityPolicy: WorkspaceSecurityPolicy;
  setPublishedPages: React.Dispatch<React.SetStateAction<Record<string, LocalPublishedPageRecord>>>;
  activePageId: string;
  peekPageId: string | null;
  peekMode: PeekMode;
  secondaryPageId: string;
  currentUser: WorkspacePerson;
  onNavigate: (next: Partial<NavLocation>, options?: { replace?: boolean }) => void;
  pushToast: (toast: { message: string; action?: { label: string; onClick: () => void } }) => void;
  setBulkExportState: React.Dispatch<React.SetStateAction<BulkExportModalState>>;
  recordPageActivity: (
    pageId: string,
    category: ClientPageActivityCategory,
    eventType: string,
    summary: string,
    extras?: Partial<
      Pick<
        ClientPageActivityItem,
        'pageTitle' | 'pageIcon' | 'breadcrumbPath' | 'titleDiff' | 'propertyDiff' | 'snapshotId'
      >
    >,
  ) => void;
}

export function usePagesController({
  adapterRef,
  adapterMode,
  isOnline,
  workspaces,
  activeWorkspaceId,
  activeWorkspaceIdRef,
  teamspaces,
  pages,
  setPages,
  activePages,
  activePagesRef,
  getAncestorsForPage,
  offlinePins,
  setOfflinePins,
  activeWorkspaceSecurityPolicy,
  setPublishedPages,
  activePageId,
  peekPageId,
  peekMode,
  secondaryPageId,
  currentUser,
  onNavigate,
  pushToast,
  setBulkExportState,
  recordPageActivity,
}: UsePagesControllerOptions) {
  const dbStore = useDatabaseStore();

  const ydocsRef = useRef<Map<string, Y.Doc>>(new Map());
  const ydocWorkspaceRef = useRef<Map<string, string>>(new Map());
  const offlineYjsRef = useRef<OfflineYjsManager>(new OfflineYjsManager());
  const pagePlainTextCacheRef = useRef<Map<string, string>>(new Map());
  const syncedRegistry = useMemo(() => new SyncedBlockRegistry(), []);
  const renameTimersRef = useRef<Map<string, number>>(new Map());
  const renamePropTimersRef = useRef<Map<string, number>>(new Map());
  const renameBaseTitleRef = useRef<Map<string, string>>(new Map());
  const pendingPageCreationsRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const [pendingCreatedPageIds, setPendingCreatedPageIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const markPageCreationPending = useCallback((pageId: string) => {
    setPendingCreatedPageIds((prev) => {
      if (prev.has(pageId)) return prev;
      const next = new Set(prev);
      next.add(pageId);
      return next;
    });
  }, []);
  const clearPageCreationPending = useCallback((pageId: string) => {
    setPendingCreatedPageIds((prev) => {
      if (!prev.has(pageId)) return prev;
      const next = new Set(prev);
      next.delete(pageId);
      return next;
    });
  }, []);
  const lastQuickCreateRef = useRef<{ key: string; at: number; pageId: string } | null>(null);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const isOnlineRef = useRef(isOnline);
  isOnlineRef.current = isOnline;
  const workspacesRef = useRef(workspaces);
  workspacesRef.current = workspaces;
  const teamspacesRef = useRef(teamspaces);
  teamspacesRef.current = teamspaces;

  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const peekScrollRef = useRef<HTMLDivElement | null>(null);
  const primaryEditorHandleRef = useRef<PageEditorHandle | null>(null);
  const secondaryEditorHandleRef = useRef<PageEditorHandle | null>(null);
  const peekEditorHandleRef = useRef<PageEditorHandle | null>(null);
  const [pendingViewState, setPendingViewState] = useState<{
    pageId: string;
    state: EditorViewSnapshot;
  } | null>(null);

  const [copiedSyncGroupId, setCopiedSyncGroupId] = useState<string | null>(null);
  const [copiedSyncSourcePageId, setCopiedSyncSourcePageId] = useState<string | null>(null);
  const [linkIndexVersion, setLinkIndexVersion] = useState(0);
  const [snapshotsByPage, setSnapshotsByPage] = useState<Record<string, PageSnapshotEntry[]>>({});
  const snapshotsByPageRef = useRef(snapshotsByPage);
  snapshotsByPageRef.current = snapshotsByPage;
  const [docRevisionByPage] = useState<Record<string, number>>({});
  const [activeDocStats, setActiveDocStats] = useState({ words: 0, chars: 0, blocks: 0 });
  const [isTyping, setIsTyping] = useState(false);
  const [highlightBlock, setHighlightBlock] = useState<{
    pageId: string;
    blockUuid: string;
  } | null>(null);
  const [jumpBlockNonce, setJumpBlockNonce] = useState(0);

  const docMutateTimerRef = useRef<number | null>(null);
  const docMutateIdleRef = useRef<number | null>(null);
  const pendingDocMutateRef = useRef<{ pageId: string; title: string } | null>(null);
  const autoSnapshotTimersRef = useRef<Map<string, number>>(new Map());
  const scheduleAutoSnapshotRef = useRef<(pageId: string) => void>(() => {});
  const renameActivityTimersRef = useRef<Map<string, { timer: number; beforeTitle: string }>>(
    new Map(),
  );

  useEffect(() => {
    const docsMap = ydocsRef.current;
    const workspaceMap = ydocWorkspaceRef.current;
    const plainTextCache = pagePlainTextCacheRef.current;
    const offlineMgr = offlineYjsRef.current;
    const renameTimers = renameTimersRef.current;
    const renamePropTimers = renamePropTimersRef.current;
    const autoSnapshotTimers = autoSnapshotTimersRef.current;
    const renameActivityTimers = renameActivityTimersRef.current;
    return () => {
      syncedRegistry.destroy();
      void offlineMgr.destroyAll();
      for (const doc of docsMap.values()) {
        doc.destroy();
      }
      docsMap.clear();
      workspaceMap.clear();
      plainTextCache.clear();
      for (const timer of renameTimers.values()) {
        window.clearTimeout(timer);
      }
      renameTimers.clear();
      for (const timer of renamePropTimers.values()) {
        window.clearTimeout(timer);
      }
      renamePropTimers.clear();
      for (const timer of autoSnapshotTimers.values()) {
        window.clearTimeout(timer);
      }
      autoSnapshotTimers.clear();
      for (const entry of renameActivityTimers.values()) {
        window.clearTimeout(entry.timer);
      }
      renameActivityTimers.clear();
      if (docMutateTimerRef.current !== null) {
        window.clearTimeout(docMutateTimerRef.current);
      }
      if (docMutateIdleRef.current !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(docMutateIdleRef.current);
      }
    };
  }, [syncedRegistry]);

  const evictInactivePageDocs = useCallback(
    (protectedIds: ReadonlySet<string>) => {
      const docsMap = ydocsRef.current;
      let inactiveCount = 0;
      for (const id of docsMap.keys()) {
        if (!protectedIds.has(id) && !pendingPageCreationsRef.current.has(id)) {
          inactiveCount += 1;
        }
      }
      if (inactiveCount > MAX_CACHED_INACTIVE_PAGE_DOCS) {
        for (const [pageId, doc] of Array.from(docsMap.entries())) {
          if (inactiveCount <= MAX_CACHED_INACTIVE_PAGE_DOCS) break;
          if (protectedIds.has(pageId) || pendingPageCreationsRef.current.has(pageId)) continue;
          docsMap.delete(pageId);
          pagePlainTextCacheRef.current.delete(pageId);
          const wsId = ydocWorkspaceRef.current.get(pageId) ?? activeWorkspaceIdRef.current;
          ydocWorkspaceRef.current.delete(pageId);
          void offlineYjsRef.current
            .detach(wsId, pageId)
            .catch(() => {})
            .finally(() => {
              doc.destroy();
            });
          inactiveCount -= 1;
        }
      }

      // Enforce bounded LRU on plain-text cache
      const plainCache = pagePlainTextCacheRef.current;
      while (plainCache.size > MAX_PAGE_PLAINTEXT_CACHE_ENTRIES) {
        const oldestKey = plainCache.keys().next().value;
        if (oldestKey === undefined) break;
        plainCache.delete(oldestKey);
      }

      // Clean up 0-subscriber synced block sub-docs (preserving copied clipboard ref)
      const keepGroups = copiedSyncGroupId ? new Set([copiedSyncGroupId]) : undefined;
      syncedRegistry.pruneIdleGroups(keepGroups);
    },
    [activeWorkspaceIdRef, copiedSyncGroupId, syncedRegistry],
  );

  // Side-effect-free Y.Doc lookup for render phase (no IndexedDB attach or LRU map mutation
  // during React render; pair with `attachPageYDoc` inside `useEffect`, PERF-006).
  const getOrInitYDocForRender = useCallback((pageId: string): Y.Doc => {
    let doc = ydocsRef.current.get(pageId);
    if (!doc) {
      doc = new Y.Doc();
      doc.on('update', () => {
        pagePlainTextCacheRef.current.delete(pageId);
      });
      ydocsRef.current.set(pageId, doc);
    }
    return doc;
  }, []);

  const attachPageYDoc = useCallback(
    (pageId: string, doc: Y.Doc): void => {
      const wsId = activeWorkspaceIdRef.current;
      // Refresh LRU recency in effect (outside render)
      if (ydocsRef.current.get(pageId) === doc) {
        ydocsRef.current.delete(pageId);
        ydocsRef.current.set(pageId, doc);
      }
      ydocWorkspaceRef.current.set(pageId, wsId);
      offlineYjsRef.current.attach(wsId, pageId, doc);
    },
    [activeWorkspaceIdRef],
  );

  const getYDocForPage = useCallback(
    (pageId: string): Y.Doc => {
      const doc = getOrInitYDocForRender(pageId);
      attachPageYDoc(pageId, doc);
      return doc;
    },
    [attachPageYDoc, getOrInitYDocForRender],
  );

  const protectedTabPageIdsRef = useRef<readonly string[]>([]);
  const setProtectedTabPageIds = useCallback((ids: readonly string[]) => {
    protectedTabPageIdsRef.current = ids;
  }, []);

  // Evict least-recently-used inactive page Y.Docs, OfflineYjsManager IndexedDB bindings,
  // plain-text caches, and 0-subscriber synced-block docs whenever navigation changes (PERF-004).
  useEffect(() => {
    const protectedIds = new Set<string>([activePageId]);
    if (peekPageId) protectedIds.add(peekPageId);
    if (secondaryPageId) protectedIds.add(secondaryPageId);
    for (const tabPageId of protectedTabPageIdsRef.current) {
      protectedIds.add(tabPageId);
    }
    evictInactivePageDocs(protectedIds);
  }, [activePageId, activeWorkspaceId, evictInactivePageDocs, peekPageId, secondaryPageId]);

  const getPagePlainText = useCallback((pageId: string): string => {
    const cached = pagePlainTextCacheRef.current.get(pageId);
    if (cached !== undefined) {
      // Refresh LRU recency
      pagePlainTextCacheRef.current.delete(pageId);
      pagePlainTextCacheRef.current.set(pageId, cached);
      return cached;
    }
    const doc = ydocsRef.current.get(pageId);
    if (!doc) return '';
    try {
      const pmDoc = readProseMirrorDocFromYDoc(doc, CACHED_YESSON_SCHEMA);
      const text = pmDoc.textBetween(0, pmDoc.content.size, ' ', ' ').trim();
      pagePlainTextCacheRef.current.set(pageId, text);
      while (pagePlainTextCacheRef.current.size > MAX_PAGE_PLAINTEXT_CACHE_ENTRIES) {
        const oldestKey = pagePlainTextCacheRef.current.keys().next().value;
        if (oldestKey === undefined) break;
        pagePlainTextCacheRef.current.delete(oldestKey);
      }
      return text;
    } catch {
      return '';
    }
  }, []);

  const getPageDatabaseHtml = useCallback(
    (page: WorkspacePageRecord): string | null => {
      const htmlParts: string[] = [];
      if (page.databaseCollectionId) {
        const col = dbStore.getCollection(page.databaseCollectionId);
        if (col) {
          htmlParts.push(renderClientCollectionHtml(col));
        }
      }
      const doc = ydocsRef.current.get(page.id);
      if (doc) {
        const seen = new Set<string>(page.databaseCollectionId ? [page.databaseCollectionId] : []);
        const walk = (node: Y.XmlElement | Y.XmlFragment) => {
          for (let i = 0; i < node.length; i += 1) {
            const child = node.get(i);
            if (!(child instanceof Y.XmlElement)) continue;
            if (child.nodeName === 'inlineDatabase' || child.nodeName === 'linkedDatabase') {
              const cid = child.getAttribute('collectionId');
              if (typeof cid === 'string' && !seen.has(cid)) {
                seen.add(cid);
                const col = dbStore.getCollection(cid);
                if (col) {
                  htmlParts.push(renderClientCollectionHtml(col));
                }
              }
            }
            walk(child);
          }
        };
        const frag = doc.getXmlFragment('prosemirror');
        walk(frag.length > 0 ? frag : doc.getXmlFragment('default'));
      }
      return htmlParts.length > 0 ? htmlParts.join('\n') : null;
    },
    [dbStore],
  );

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
  }, [activePagesRef, structuralPagesKey, linkIndexVersion]);

  const bumpLinkIndex = useCallback(() => {
    setLinkIndexVersion((v) => v + 1);
  }, []);

  const waitPendingPageCreation = useCallback(async (pageId: string): Promise<boolean> => {
    const p = pendingPageCreationsRef.current.get(pageId);
    if (!p) return true;
    try {
      return await p;
    } catch {
      return false;
    }
  }, []);

  const persistPagePatch = useCallback(
    (
      pageId: string,
      patch: {
        title?: string;
        icon?: PageIcon | null;
        cover?: PageCover | null;
        settings?: WorkspacePageRecord['settings'];
        isLocked?: boolean;
      },
      options?: {
        rollback?: () => void;
        onSuccess?: () => void;
        errorLabel?: string;
      },
    ) => {
      const wsId = activeWorkspaceIdRef.current;
      if (adapterRef.current.mode !== 'server-api' || !isUuidV7(wsId) || !isUuidV7(pageId)) {
        options?.onSuccess?.();
        return;
      }
      void waitPendingPageCreation(pageId).then((createdOk) => {
        if (!createdOk) return;
        return adapterRef.current
          .updatePage(pageId, {
            workspaceId: wsId,
            ...patch,
          })
          .then(() => {
            options?.onSuccess?.();
          })
          .catch((err: unknown) => {
            if (isOfflineNetworkFailure(err, isOnlineRef.current)) return;
            options?.rollback?.();
            pushToast({
              message: formatMutationError(
                err,
                options?.errorLabel ?? 'Failed to save page changes',
              ),
            });
          });
      });
    },
    [activeWorkspaceIdRef, adapterRef, pushToast, waitPendingPageCreation],
  );

  const updatePageRecord = useCallback(
    (
      pageId: string,
      updater: (prev: WorkspacePageRecord) => WorkspacePageRecord,
      options?: { reindexLinks?: boolean },
    ) => {
      const prevPage = pagesRef.current.find((p) => p.id === pageId);
      if (!prevPage) return;
      const nextPage = updater(prevPage);
      setPages((prev) => prev.map((p) => (p.id === pageId ? updater(p) : p)));
      if (options?.reindexLinks) {
        setLinkIndexVersion((v) => v + 1);
      }
      persistPagePatch(
        pageId,
        {
          title: nextPage.title,
          icon: nextPage.icon,
          cover: nextPage.cover,
          settings: nextPage.settings,
          isLocked: nextPage.isLocked,
        },
        {
          rollback: () => {
            setPages((prev) => prev.map((p) => (p.id === pageId ? prevPage : p)));
            if (options?.reindexLinks) {
              setLinkIndexVersion((v) => v + 1);
            }
          },
          errorLabel: 'Failed to update page',
        },
      );
    },
    [persistPagePatch, setPages],
  );

  const handleRenamePage = useCallback(
    (pageId: string, rawNextTitle: string) => {
      const nextTitle = rawNextTitle.slice(0, MAX_PAGE_TITLE_LENGTH);
      const prevPage = pagesRef.current.find((p) => p.id === pageId);
      if (!prevPage) return;

      if (!renameBaseTitleRef.current.has(pageId)) {
        renameBaseTitleRef.current.set(pageId, prevPage.title);
      }
      const prevRowMeta = prevPage.databaseRowMeta;
      const prevColId = prevPage.databaseCollectionId;

      setPages((prev) =>
        prev.map((p) =>
          p.id === pageId ? { ...p, title: nextTitle, updatedAt: new Date().toISOString() } : p,
        ),
      );
      if (prevRowMeta) {
        dbStore.updateRow(prevRowMeta.collectionId, prevRowMeta.rowId, {
          title: nextTitle,
        });
      }
      if (prevColId) {
        dbStore.updateCollection(prevColId, { title: nextTitle });
      }
      // Debounce full-workspace Y.Doc rename propagation so title edits never walk all Y.Docs
      // synchronously per keystroke (PERF-006).
      const prevPropTimer = renamePropTimersRef.current.get(pageId);
      if (prevPropTimer !== undefined) {
        window.clearTimeout(prevPropTimer);
      }
      const propTimer = window.setTimeout(() => {
        renamePropTimersRef.current.delete(pageId);
        propagatePageRenameToYDocs(ydocsRef.current, pageId, nextTitle || 'Untitled');
        setLinkIndexVersion((v) => v + 1);
      }, 200);
      renamePropTimersRef.current.set(pageId, propTimer);

      // Debounced structured titleDiff activity for Notion-style Updates stream
      const prevRenameAct = renameActivityTimersRef.current.get(pageId);
      const beforeTitle = prevRenameAct?.beforeTitle ?? prevPage.title;
      if (prevRenameAct) {
        window.clearTimeout(prevRenameAct.timer);
      }
      const renameActTimer = window.setTimeout(() => {
        renameActivityTimersRef.current.delete(pageId);
        if (beforeTitle !== nextTitle) {
          const ancestors = getAncestorsForPage(pageId);
          const wsName =
            workspacesRef.current.find((w) => w.id === activeWorkspaceIdRef.current)?.name ??
            'Workspace';
          const parentNames = ancestors.slice(0, -1).map((a) => a.title || 'Untitled');
          const breadcrumbPath = [wsName, ...parentNames].join(' / ');
          recordPageActivity(
            pageId,
            'edit',
            'page.renamed',
            `Renamed "${beforeTitle}" to "${nextTitle}"`,
            {
              pageTitle: nextTitle || 'Untitled',
              pageIcon: prevPage.icon ? iconToShortString(prevPage.icon) : undefined,
              breadcrumbPath,
              titleDiff: { before: beforeTitle || 'Untitled', after: nextTitle || 'Untitled' },
            },
          );
          scheduleAutoSnapshotRef.current(pageId);
        }
      }, 900);
      renameActivityTimersRef.current.set(pageId, { timer: renameActTimer, beforeTitle });

      const wsId = activeWorkspaceIdRef.current;
      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(pageId)) {
        const existingTimer = renameTimersRef.current.get(pageId);
        if (existingTimer !== undefined) {
          window.clearTimeout(existingTimer);
        }
        const timer = window.setTimeout(() => {
          renameTimersRef.current.delete(pageId);
          const rollbackTitle = renameBaseTitleRef.current.get(pageId) ?? prevPage.title;
          persistPagePatch(
            pageId,
            { title: nextTitle },
            {
              onSuccess: () => {
                renameBaseTitleRef.current.delete(pageId);
              },
              rollback: () => {
                renameBaseTitleRef.current.delete(pageId);
                setPages((prev) =>
                  prev.map((p) => (p.id === pageId ? { ...p, title: rollbackTitle } : p)),
                );
                if (prevRowMeta) {
                  dbStore.updateRow(prevRowMeta.collectionId, prevRowMeta.rowId, {
                    title: rollbackTitle,
                  });
                }
                if (prevColId) {
                  dbStore.updateCollection(prevColId, { title: rollbackTitle });
                }
                propagatePageRenameToYDocs(ydocsRef.current, pageId, rollbackTitle || 'Untitled');
                setLinkIndexVersion((v) => v + 1);
              },
              errorLabel: 'Failed to rename page',
            },
          );
        }, 150);
        renameTimersRef.current.set(pageId, timer);
      } else {
        renameBaseTitleRef.current.delete(pageId);
      }
    },
    [
      activeWorkspaceIdRef,
      adapterRef,
      dbStore,
      getAncestorsForPage,
      persistPagePatch,
      recordPageActivity,
      setPages,
    ],
  );

  const handleChangePageIcon = useCallback(
    (pageId: string, nextIcon: PageIcon | null) => {
      const prevPage = pagesRef.current.find((p) => p.id === pageId);
      if (!prevPage) return;
      const prevIcon = prevPage.icon;
      const prevRowMeta = prevPage.databaseRowMeta;
      const currentTitle = prevPage.title || 'Untitled';

      setPages((prev) =>
        prev.map((p) =>
          p.id === pageId ? { ...p, icon: nextIcon, updatedAt: new Date().toISOString() } : p,
        ),
      );
      if (prevRowMeta) {
        dbStore.updateRow(prevRowMeta.collectionId, prevRowMeta.rowId, {
          icon: nextIcon ? iconToShortString(nextIcon) : null,
        });
      }
      propagatePageRenameToYDocs(
        ydocsRef.current,
        pageId,
        currentTitle,
        iconToShortString(nextIcon),
      );
      setLinkIndexVersion((v) => v + 1);
      persistPagePatch(
        pageId,
        { icon: nextIcon },
        {
          rollback: () => {
            setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, icon: prevIcon } : p)));
            if (prevRowMeta) {
              dbStore.updateRow(prevRowMeta.collectionId, prevRowMeta.rowId, {
                icon: prevIcon ? iconToShortString(prevIcon) : null,
              });
            }
            propagatePageRenameToYDocs(
              ydocsRef.current,
              pageId,
              currentTitle,
              iconToShortString(prevIcon),
            );
            setLinkIndexVersion((v) => v + 1);
          },
          errorLabel: 'Failed to update page icon',
        },
      );
    },
    [dbStore, persistPagePatch, setPages],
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
      const wsId = activeWorkspaceIdRef.current;
      const parentPage = parentId ? pagesRef.current.find((p) => p.id === parentId) : undefined;
      const resolvedSection = options?.section ?? parentPage?.section ?? 'private';
      const resolvedTeamspaceId =
        options?.teamspaceId !== undefined
          ? options.teamspaceId
          : (parentPage?.teamspaceId ?? null);

      // Guard rapid multi-click (e.g. accidental double/triple-click on New Page button, BUG-041)
      const isQuickUntitledCreate = !options?.title && options?.navigate !== false;
      const quickKey = `${wsId}|${parentId ?? ''}|${resolvedSection}|${resolvedTeamspaceId ?? ''}`;
      const nowMs = Date.now();
      if (isQuickUntitledCreate && lastQuickCreateRef.current) {
        const prev = lastQuickCreateRef.current;
        const prevRecord = pagesRef.current.find((p) => p.id === prev.pageId);
        const prevStillUntitledOrPending =
          !prevRecord || (prevRecord.deletedAt === null && prevRecord.title === '');
        if (
          prev.key === quickKey &&
          nowMs - prev.at < NEW_PAGE_RAPID_CLICK_WINDOW_MS &&
          prevStillUntitledOrPending
        ) {
          return prev.pageId;
        }
      }

      const newId = createUuidV7();
      const prevActivePageId = activePageId;
      const nowIso = new Date().toISOString();
      const clampedTitle = (options?.title ?? '').slice(0, MAX_PAGE_TITLE_LENGTH);
      if (isQuickUntitledCreate) {
        lastQuickCreateRef.current = { key: quickKey, at: nowMs, pageId: newId };
      }

      setPages((prev) => {
        const maxOrder = prev.reduce((max, p) => Math.max(max, p.sortOrder), 0);
        return [
          ...prev,
          {
            id: newId,
            workspaceId: wsId,
            section: resolvedSection,
            teamspaceId: resolvedTeamspaceId,
            title: clampedTitle,
            icon: options?.icon ?? null,
            cover: null,
            parentId,
            sortOrder: maxOrder + 1000,
            settings: { ...DEFAULT_PAGE_SETTINGS },
            isLocked: false,
            deletedAt: null,
            createdBy: currentUser.id,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ];
      });

      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId)) {
        markPageCreationPending(newId);
        const waitParent = parentId ? waitPendingPageCreation(parentId) : Promise.resolve(true);
        const promise: Promise<boolean> = waitParent
          .then((parentOk) => {
            if (!parentOk) {
              throw new Error('Parent page was not created');
            }
            return adapterRef.current.createPage({
              id: newId,
              workspaceId: wsId,
              parentId,
              teamspaceId: resolvedTeamspaceId,
              title: clampedTitle,
              icon: options?.icon ?? null,
            });
          })
          .then(() => true)
          .catch((err: unknown) => {
            if (isOfflineNetworkFailure(err, isOnlineRef.current)) {
              return true;
            }
            if (lastQuickCreateRef.current?.pageId === newId) {
              lastQuickCreateRef.current = null;
            }
            setPages((prev) => prev.filter((p) => p.id !== newId));
            const createdDoc = ydocsRef.current.get(newId);
            if (createdDoc) {
              createdDoc.destroy();
              ydocsRef.current.delete(newId);
            }
            void offlineYjsRef.current.clearAndDetach(wsId, newId);
            pagePlainTextCacheRef.current.delete(newId);
            if (options?.navigate !== false && prevActivePageId && prevActivePageId !== newId) {
              onNavigate({ view: 'page', pageId: prevActivePageId }, { replace: true });
            }
            const isForbidden =
              err && typeof err === 'object' && 'status' in err && Number(err.status) === 403;
            pushToast({
              message: isForbidden
                ? 'Permission denied creating page'
                : formatMutationError(err, 'Failed to create page'),
            });
            return false;
          })
          .finally(() => {
            pendingPageCreationsRef.current.delete(newId);
            clearPageCreationPending(newId);
          });
        pendingPageCreationsRef.current.set(newId, promise);
      }

      if (options?.navigate !== false) {
        onNavigate({ view: 'page', pageId: newId });
      }
      return newId;
    },
    [
      activePageId,
      activeWorkspaceIdRef,
      adapterRef,
      clearPageCreationPending,
      currentUser.id,
      markPageCreationPending,
      onNavigate,
      pushToast,
      setPages,
      waitPendingPageCreation,
    ],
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
        onNavigate({ view: 'page', pageId: landingPageId, peekPageId: null, peekMode: 'full' });
      }
    },
    [activeWorkspaceId, currentUser.id, currentUser.name, dbStore, onNavigate, setPages],
  );

  /** Adds a page below `source` with the same look, filled by `fillDoc`, and opens it. */
  const createPageCopy = useCallback(
    (source: WorkspacePageRecord, title: string, fillDoc: (copy: Y.Doc) => void) => {
      const newId = createUuidV7();
      fillDoc(getYDocForPage(newId));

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
            title,
            sortOrder,
            isLocked: false,
            settings: { ...source.settings, isFavorite: false },
          },
        ];
      });

      const wsId = activeWorkspaceIdRef.current;
      const prevActivePageId = activePageId;
      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(source.id)) {
        markPageCreationPending(newId);
        const promise: Promise<boolean> = adapterRef.current
          .createPage({
            id: newId,
            workspaceId: wsId,
            parentId: source.parentId,
            teamspaceId: source.teamspaceId ?? null,
            title: title.slice(0, MAX_PAGE_TITLE_LENGTH),
            icon: source.icon,
            cover: source.cover,
            settings: { ...source.settings, isFavorite: false },
          })
          .then(() => true)
          .catch((err: unknown) => {
            if (isOfflineNetworkFailure(err, isOnlineRef.current)) return true;
            setPages((prev) => prev.filter((p) => p.id !== newId));
            const dupDoc = ydocsRef.current.get(newId);
            if (dupDoc) {
              dupDoc.destroy();
              ydocsRef.current.delete(newId);
            }
            void offlineYjsRef.current.clearAndDetach(wsId, newId);
            pagePlainTextCacheRef.current.delete(newId);
            if (prevActivePageId && prevActivePageId !== newId) {
              onNavigate({ view: 'page', pageId: prevActivePageId }, { replace: true });
            }
            pushToast({ message: formatMutationError(err, 'Failed to duplicate page') });
            return false;
          })
          .finally(() => {
            pendingPageCreationsRef.current.delete(newId);
            clearPageCreationPending(newId);
          });
        pendingPageCreationsRef.current.set(newId, promise);
      }

      onNavigate({ view: 'page', pageId: newId });
    },
    [
      activePageId,
      activeWorkspaceIdRef,
      adapterRef,
      clearPageCreationPending,
      getYDocForPage,
      markPageCreationPending,
      onNavigate,
      pushToast,
      setPages,
    ],
  );

  const handleDuplicatePage = useCallback(
    (pageId: string) => {
      const source = pages.find((p) => p.id === pageId && p.deletedAt === null);
      if (!source) return;
      createPageCopy(source, `${source.title || 'Untitled'} (Copy)`, (copy) => {
        const stateUpdate = Y.encodeStateAsUpdate(getYDocForPage(pageId));
        if (stateUpdate.byteLength > 0) {
          Y.applyUpdate(copy, stateUpdate);
        }
      });
    },
    [createPageCopy, getYDocForPage, pages],
  );

  const handleCreateTranslatedCopy = useCallback(
    (pageId: string, title: string, content: JSONContent[]) => {
      const source = pages.find((p) => p.id === pageId && p.deletedAt === null);
      if (!source) return;
      createPageCopy(
        // A database row has one page. Its translation is a page of its own.
        { ...source, databaseRowMeta: null },
        title.replace(/\s+/g, ' ').slice(0, MAX_PAGE_TITLE_LENGTH),
        (copy) => {
          populateYDocFromJson(copy, createYessonSchema(), { type: 'doc', content });
        },
      );
    },
    [createPageCopy, pages],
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
      if (
        adapterRef.current.mode === 'server-api' &&
        isUuidV7(activeWorkspaceId) &&
        isUuidV7(targetWorkspace.id) &&
        isUuidV7(pageId)
      ) {
        void adapterRef.current
          .duplicatePage(pageId, {
            workspaceId: activeWorkspaceId,
            targetWorkspaceId: targetWorkspace.id,
            title: `${source.title || 'Untitled'} (Copy)`.slice(0, MAX_PAGE_TITLE_LENGTH),
          })
          .then(() => {
            pushToast({ message: `Duplicated to ${targetWorkspace.name}` });
          })
          .catch((err: unknown) => {
            if (isOfflineNetworkFailure(err, isOnlineRef.current)) return;
            setPages((prev) => prev.filter((p) => p.id !== newId));
            const dupDoc = ydocsRef.current.get(newId);
            if (dupDoc) {
              dupDoc.destroy();
              ydocsRef.current.delete(newId);
            }
            void offlineYjsRef.current.clearAndDetach(targetWorkspace.id, newId);
            pushToast({
              message: formatMutationError(err, 'Failed to duplicate page to workspace'),
            });
          });
      } else {
        pushToast({ message: `Duplicated to ${targetWorkspace.name}` });
      }
    },
    [
      activeWorkspaceId,
      activeWorkspaceSecurityPolicy,
      adapterRef,
      getYDocForPage,
      pages,
      pushToast,
      setPages,
      teamspaces,
      workspaces,
    ],
  );

  const handleMovePage = useCallback(
    (
      pageId: string,
      targetParentId: string | null,
      targetSiblingId?: string | null,
      placement?: 'before' | 'after',
      destination?: { section: PageSection; teamspaceId: string | null },
    ) => {
      if (targetParentId === pageId) return;
      const currentPages = pagesRef.current;
      const subtree = collectSubtreeIds(currentPages, pageId);
      if (targetParentId && subtree.has(targetParentId)) {
        return;
      }

      const prevAffected = new Map<string, WorkspacePageRecord>();
      for (const p of currentPages) {
        if (subtree.has(p.id)) {
          prevAffected.set(p.id, p);
        }
      }

      const resolvedDest =
        destination ??
        (targetParentId
          ? (() => {
              const parent = currentPages.find((p) => p.id === targetParentId);
              return parent
                ? {
                    section: parent.section ?? 'private',
                    teamspaceId: parent.teamspaceId ?? null,
                  }
                : undefined;
            })()
          : undefined);
      const resolvedTeamspaceForServer: string | null | undefined =
        resolvedDest?.teamspaceId ?? destination?.teamspaceId;

      setPages((prev) => {
        if (targetParentId === pageId) return prev;
        const prevSubtree = collectSubtreeIds(prev, pageId);
        if (targetParentId && prevSubtree.has(targetParentId)) {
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
          if (resolvedDest && prevSubtree.has(p.id)) {
            return {
              ...p,
              section: resolvedDest.section,
              teamspaceId: resolvedDest.teamspaceId,
            };
          }
          return p;
        });
      });

      const wsId = activeWorkspaceIdRef.current;
      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(pageId)) {
        void waitPendingPageCreation(pageId).then((createdOk) => {
          if (!createdOk) return;
          return adapterRef.current
            .moveBlock(pageId, {
              workspaceId: wsId,
              parentId: targetParentId,
              ...(resolvedTeamspaceForServer !== undefined
                ? { teamspaceId: resolvedTeamspaceForServer }
                : {}),
            })
            .catch((err: unknown) => {
              if (isOfflineNetworkFailure(err, isOnlineRef.current)) return;
              setPages((prev) => prev.map((p) => prevAffected.get(p.id) ?? p));
              pushToast({ message: formatMutationError(err, 'Failed to move page') });
            });
        });
      }
    },
    [activeWorkspaceIdRef, adapterRef, pushToast, setPages, waitPendingPageCreation],
  );

  const handleRestorePage = useCallback(
    (pageId: string) => {
      const currentPages = pagesRef.current;
      const target = currentPages.find((p) => p.id === pageId);
      if (!target || target.deletedAt === null) return;
      const subtree = collectSubtreeIds(currentPages, pageId);
      const prevAffected = new Map<string, WorkspacePageRecord>();
      for (const p of currentPages) {
        if (subtree.has(p.id)) prevAffected.set(p.id, p);
      }

      setPages((prev) => {
        const curTarget = prev.find((p) => p.id === pageId);
        if (!curTarget || curTarget.deletedAt === null) return prev;
        const curSubtree = collectSubtreeIds(prev, pageId);
        const parentRecord =
          curTarget.parentId !== null ? prev.find((p) => p.id === curTarget.parentId) : undefined;
        const parentStillTrashed =
          curTarget.parentId !== null && (!parentRecord || parentRecord.deletedAt !== null);

        return prev.map((p) => {
          if (!curSubtree.has(p.id)) return p;
          return {
            ...p,
            deletedAt: null,
            ...(p.id === pageId && parentStillTrashed ? { parentId: null } : {}),
          };
        });
      });
      const wsId = activeWorkspaceIdRef.current;
      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(pageId)) {
        void adapterRef.current.restoreBlock(wsId, pageId).catch((err: unknown) => {
          if (isOfflineNetworkFailure(err, isOnlineRef.current)) return;
          setPages((prev) => prev.map((p) => prevAffected.get(p.id) ?? p));
          pushToast({ message: formatMutationError(err, 'Failed to restore page') });
        });
      }
    },
    [activeWorkspaceIdRef, adapterRef, pushToast, setPages],
  );

  const handleTrashPage = useCallback(
    (pageId: string) => {
      const nowIso = new Date().toISOString();
      const wsId = activeWorkspaceIdRef.current;
      const currentPages = pagesRef.current;
      const subtree = collectSubtreeIds(currentPages, pageId);
      const prevAffected = new Map<string, WorkspacePageRecord>();
      for (const p of currentPages) {
        if (subtree.has(p.id)) prevAffected.set(p.id, p);
      }
      const prevActivePageId = activePageId;

      const remainingAfterTrash = currentPages.filter(
        (p) =>
          (p.workspaceId ?? DEFAULT_LOCAL_WORKSPACE_ID) === wsId &&
          p.deletedAt === null &&
          !subtree.has(p.id),
      );
      const needsFallbackPage = subtree.has(activePageId) && remainingAfterTrash.length === 0;
      const freshFallbackId = needsFallbackPage ? createUuidV7() : null;
      const fallbackTarget = subtree.has(activePageId) ? (remainingAfterTrash[0] ?? null) : null;

      setPages((prev) => {
        const curSubtree = collectSubtreeIds(prev, pageId);
        const next = prev.map((p) =>
          curSubtree.has(p.id) && p.deletedAt === null ? { ...p, deletedAt: nowIso } : p,
        );
        if (freshFallbackId && !next.some((p) => p.id === freshFallbackId)) {
          next.push({
            id: freshFallbackId,
            workspaceId: wsId,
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
        }
        return next;
      });

      if (subtree.has(activePageId)) {
        if (fallbackTarget) {
          onNavigate({
            view: 'page',
            pageId: fallbackTarget.id,
            peekPageId: null,
            peekMode: 'full',
          });
        } else if (freshFallbackId) {
          onNavigate({ view: 'page', pageId: freshFallbackId, peekPageId: null, peekMode: 'full' });
        }
      } else if (peekPageId && subtree.has(peekPageId)) {
        onNavigate({ peekPageId: null, peekMode: 'full' });
      }

      if (freshFallbackId && adapterRef.current.mode === 'server-api' && isUuidV7(wsId)) {
        void adapterRef.current
          .createPage({ id: freshFallbackId, workspaceId: wsId, title: '' })
          .catch((err: unknown) => {
            if (isOfflineNetworkFailure(err, isOnlineRef.current)) return;
            setPages((prev) => prev.filter((p) => p.id !== freshFallbackId));
            pushToast({ message: formatMutationError(err, 'Failed to create fallback page') });
          });
      }

      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(pageId)) {
        void waitPendingPageCreation(pageId).then((createdOk) => {
          if (!createdOk) return;
          return adapterRef.current
            .trashBlock(wsId, pageId)
            .then(() => {
              pushToast({
                message: 'Moved to Trash',
                action: {
                  label: 'Undo',
                  onClick: () => handleRestorePage(pageId),
                },
              });
            })
            .catch((err: unknown) => {
              if (isOfflineNetworkFailure(err, isOnlineRef.current)) return;
              setPages((prev) =>
                prev
                  .filter((p) => p.id !== freshFallbackId)
                  .map((p) => prevAffected.get(p.id) ?? p),
              );
              if (prevActivePageId) {
                onNavigate({ view: 'page', pageId: prevActivePageId }, { replace: true });
              }
              pushToast({ message: formatMutationError(err, 'Failed to move page to Trash') });
            });
        });
      } else {
        pushToast({
          message: 'Moved to Trash',
          action: {
            label: 'Undo',
            onClick: () => handleRestorePage(pageId),
          },
        });
      }
    },
    [
      activePageId,
      activeWorkspaceIdRef,
      adapterRef,
      handleRestorePage,
      onNavigate,
      peekPageId,
      pushToast,
      setPages,
      waitPendingPageCreation,
    ],
  );

  const handlePermanentDeletePage = useCallback(
    (pageId: string) => {
      const wsId = activeWorkspaceIdRef.current;
      const currentPages = pagesRef.current;
      const subtree = collectSubtreeIds(currentPages, pageId);
      const removedPages = currentPages.filter((p) => subtree.has(p.id));
      const remainingPages = currentPages.filter((p) => !subtree.has(p.id));

      const cleanupLocalDocs = () => {
        for (const id of subtree) {
          const doc = ydocsRef.current.get(id);
          if (doc) {
            doc.destroy();
            ydocsRef.current.delete(id);
          }
          void offlineYjsRef.current.clearAndDetach(wsId, id);
          void deleteLocalSnapshotsForPage(wsId, id);
          pagePlainTextCacheRef.current.delete(id);
        }
        void saveNavTreeCache(
          {
            workspaceId: wsId,
            workspaces: [...workspacesRef.current],
            teamspaces: [...teamspacesRef.current],
            pages: remainingPages,
          },
          { removedPageIds: Array.from(subtree) },
        );
      };

      setPages((prev) => prev.filter((p) => !subtree.has(p.id)));

      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(pageId)) {
        void adapterRef.current
          .permanentDeleteBlock(wsId, pageId)
          .then(() => {
            cleanupLocalDocs();
          })
          .catch((err: unknown) => {
            if (isOfflineNetworkFailure(err, isOnlineRef.current)) {
              cleanupLocalDocs();
              return;
            }
            setPages((prev) => {
              const existingIds = new Set(prev.map((p) => p.id));
              const restored = removedPages.filter((p) => !existingIds.has(p.id));
              return restored.length > 0 ? [...prev, ...restored] : prev;
            });
            pushToast({ message: formatMutationError(err, 'Failed to permanently delete page') });
          });
      } else {
        cleanupLocalDocs();
      }
    },
    [activeWorkspaceIdRef, adapterRef, pushToast, setPages],
  );

  const loadSnapshotDetail = useCallback(
    async (pageId: string, snapshotId: string): Promise<PageSnapshotEntry | null> => {
      const existing = (snapshotsByPageRef.current[pageId] ?? []).find((s) => s.id === snapshotId);
      if (existing && !existing.pendingDetail && existing.yjsUpdate.length > 0) {
        return existing;
      }
      const wsId = activeWorkspaceIdRef.current;
      if (
        adapterRef.current.mode !== 'server-api' ||
        !isUuidV7(wsId) ||
        !isUuidV7(pageId) ||
        !isUuidV7(snapshotId)
      ) {
        return existing ?? null;
      }
      try {
        const detail = await adapterRef.current.getPageSnapshot(wsId, pageId, snapshotId);
        const bytes = base64ToUint8(detail.yjs_state_base64);
        const hydrated: PageSnapshotEntry = {
          id: detail.id,
          version: detail.state_vector_version,
          title: detail.title,
          label: detail.label ?? null,
          markdown: decodeSnapshotMarkdown(bytes),
          yjsUpdate: bytes,
          createdAt: detail.created_at,
          pendingDetail: false,
          source: 'server',
        };
        setSnapshotsByPage((prev) => ({
          ...prev,
          [pageId]: mergeSnapshotLists(prev[pageId] ?? [], [hydrated]),
        }));
        void saveLocalSnapshot(wsId, pageId, hydrated);
        return hydrated;
      } catch (err) {
        if (!isOfflineNetworkFailure(err, isOnlineRef.current)) {
          pushToast({ message: formatMutationError(err, 'Failed to load snapshot details') });
        }
        return existing ?? null;
      }
    },
    [activeWorkspaceIdRef, adapterRef, pushToast],
  );

  const loadSnapshotsForPage = useCallback(
    async (pageId: string): Promise<void> => {
      const wsId = activeWorkspaceIdRef.current;
      const localList = await loadLocalSnapshots(wsId, pageId);
      if (localList.length > 0) {
        setSnapshotsByPage((prev) => ({
          ...prev,
          [pageId]: mergeSnapshotLists(prev[pageId] ?? [], localList),
        }));
      }
      if (adapterRef.current.mode !== 'server-api' || !isUuidV7(wsId) || !isUuidV7(pageId)) {
        return;
      }
      const createdOk = await waitPendingPageCreation(pageId);
      if (!createdOk) return;
      try {
        const serverSummaries = await adapterRef.current.listPageSnapshots(wsId, pageId);
        const mapped: PageSnapshotEntry[] = serverSummaries.map((s) => ({
          id: s.id,
          version: s.state_vector_version,
          title: s.title,
          label: s.label ?? null,
          markdown: '',
          yjsUpdate: new Uint8Array(0),
          createdAt: s.created_at,
          pendingDetail: true,
          source: 'server',
        }));
        let mergedTop: PageSnapshotEntry | undefined;
        setSnapshotsByPage((prev) => {
          const merged = mergeSnapshotLists(prev[pageId] ?? [], mapped);
          mergedTop = merged[0];
          return { ...prev, [pageId]: merged };
        });
        if (mergedTop?.pendingDetail) {
          void loadSnapshotDetail(pageId, mergedTop.id);
        }
      } catch (err) {
        if (!isOfflineNetworkFailure(err, isOnlineRef.current)) {
          pushToast({ message: formatMutationError(err, 'Failed to load version history') });
        }
      }
    },
    [activeWorkspaceIdRef, adapterRef, loadSnapshotDetail, pushToast, waitPendingPageCreation],
  );

  const handleSaveSnapshot = useCallback(
    (pageId: string, markdown: string, label?: string | null) => {
      const wsId = activeWorkspaceIdRef.current;
      const page = pagesRef.current.find((p) => p.id === pageId);
      const ydoc = getYDocForPage(pageId);
      const yjsUpdate = Y.encodeStateAsUpdate(ydoc);
      const cleanLabel = label && label.trim().length > 0 ? label.trim().slice(0, 120) : null;
      const optimisticId = createUuidV7();
      const existingList = snapshotsByPageRef.current[pageId] ?? [];
      const nextVersion = (existingList[0]?.version ?? 0) + 1;
      const title = page?.title ?? 'Untitled';
      const entry: PageSnapshotEntry = {
        id: optimisticId,
        version: nextVersion,
        title,
        label: cleanLabel,
        markdown,
        yjsUpdate,
        createdAt: new Date().toISOString(),
        pendingDetail: false,
        source: adapterRef.current.mode === 'server-api' ? 'server' : 'local',
      };
      setSnapshotsByPage((prev) => ({
        ...prev,
        [pageId]: mergeSnapshotLists(prev[pageId] ?? [], [entry]),
      }));
      void saveLocalSnapshot(wsId, pageId, entry);

      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(pageId)) {
        void waitPendingPageCreation(pageId).then((createdOk) => {
          if (!createdOk) return;
          return adapterRef.current
            .createPageSnapshot(wsId, pageId, {
              title,
              ...(cleanLabel ? { label: cleanLabel } : {}),
              yjsStateBase64: uint8ToBase64(yjsUpdate),
            })
            .then((created) => {
              const reconciled: PageSnapshotEntry = {
                ...entry,
                id: created.id,
                version: created.state_vector_version,
                title: created.title,
                label: created.label ?? cleanLabel,
                createdAt: created.created_at,
                pendingDetail: false,
                source: 'server',
              };
              setSnapshotsByPage((prev) => ({
                ...prev,
                [pageId]: mergeSnapshotLists(
                  (prev[pageId] ?? []).filter((s) => s.id !== optimisticId),
                  [reconciled],
                ),
              }));
              void saveLocalSnapshot(wsId, pageId, reconciled);
            })
            .catch((err: unknown) => {
              if (isOfflineNetworkFailure(err, isOnlineRef.current)) return;
              pushToast({ message: formatMutationError(err, 'Saved locally; server sync failed') });
            });
        });
      }
    },
    [activeWorkspaceIdRef, adapterRef, getYDocForPage, pushToast, waitPendingPageCreation],
  );

  const handleRestoreSnapshot = useCallback(
    async (pageId: string, snapshot: PageSnapshotEntry) => {
      const wsId = activeWorkspaceIdRef.current;
      const page = pagesRef.current.find((p) => p.id === pageId);
      if (!page || page.isLocked) return;

      const resolvedSnapshot =
        snapshot.pendingDetail || snapshot.yjsUpdate.length === 0
          ? await loadSnapshotDetail(pageId, snapshot.id)
          : snapshot;
      if (!resolvedSnapshot) return;

      const currentDoc = getYDocForPage(pageId);
      const currentJson =
        currentDoc.getXmlFragment('prosemirror').length > 0
          ? (readProseMirrorDocFromYDoc(currentDoc, CACHED_YESSON_SCHEMA).toJSON() as JSONContent)
          : { type: 'doc', content: [] };
      const preRestoreMd = docToMarkdown(currentJson);
      const preRestoreBytes = Y.encodeStateAsUpdate(currentDoc);

      const existingList = snapshotsByPageRef.current[pageId] ?? [];
      const nextVersion = (existingList[0]?.version ?? 0) + 1;
      const checkpoint: PageSnapshotEntry = {
        id: createUuidV7(),
        version: nextVersion,
        title: page.title,
        label: 'Before restore',
        markdown: preRestoreMd,
        yjsUpdate: preRestoreBytes,
        createdAt: new Date().toISOString(),
        pendingDetail: false,
        source: adapterRef.current.mode === 'server-api' ? 'server' : 'local',
      };
      setSnapshotsByPage((prev) => ({
        ...prev,
        [pageId]: mergeSnapshotLists(prev[pageId] ?? [], [checkpoint]),
      }));
      void saveLocalSnapshot(wsId, pageId, checkpoint);

      // Forward-CRDT restore in-place on the live Y.Doc:
      // - No Y.Doc destruction or editor remount (`docRevisionByPage` stays unchanged)
      // - Broadcasts forward CRDT mutations monotonically to multiplayer Hocuspocus peers
      // - Persists automatically to `y-indexeddb` via OfflineYjsManager
      // - Recorded as a single-step `Ctrl+Z` undo entry via `YESSON_YJS_RESTORE_ORIGIN`
      applyForwardCrdtRestoreToYDoc(currentDoc, resolvedSnapshot.yjsUpdate, CACHED_YESSON_SCHEMA);
      pagePlainTextCacheRef.current.delete(pageId);

      updatePageRecord(pageId, (p) => ({ ...p, title: resolvedSnapshot.title }), {
        reindexLinks: true,
      });

      if (
        adapterRef.current.mode === 'server-api' &&
        isUuidV7(wsId) &&
        isUuidV7(pageId) &&
        isUuidV7(resolvedSnapshot.id) &&
        resolvedSnapshot.source === 'server'
      ) {
        void adapterRef.current
          .restorePageSnapshot(wsId, pageId, resolvedSnapshot.id)
          .then(() => loadSnapshotsForPage(pageId))
          .catch((err: unknown) => {
            if (isOfflineNetworkFailure(err, isOnlineRef.current)) return;
            pushToast({
              message: formatMutationError(err, 'Restored locally; server history sync failed'),
            });
          });
      }
    },
    [
      activeWorkspaceIdRef,
      adapterRef,
      getYDocForPage,
      loadSnapshotDetail,
      loadSnapshotsForPage,
      pushToast,
      updatePageRecord,
    ],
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

  const handleChangePeekMode = useCallback(
    (nextMode: PeekMode) => {
      if (!peekPageId) return;
      if (nextMode === 'full') {
        const snapshot = peekEditorHandleRef.current?.captureViewState();
        if (snapshot) {
          setPendingViewState({ pageId: peekPageId, state: snapshot });
        }
        onNavigate({
          view: 'page',
          pageId: peekPageId,
          peekPageId: null,
          peekMode: 'full',
        });
      } else {
        const snapshot = peekEditorHandleRef.current?.captureViewState();
        onNavigate({ peekPageId, peekMode: nextMode });
        if (snapshot) {
          window.requestAnimationFrame(() => {
            peekEditorHandleRef.current?.restoreViewState(snapshot);
          });
        }
      }
    },
    [onNavigate, peekPageId],
  );

  const handleJumpToPageAndBlock = useCallback(
    (pageId: string, blockUuid?: string | null) => {
      onNavigate({ view: 'page', pageId, peekPageId: null, peekMode: 'full' });
      if (blockUuid) {
        setHighlightBlock({ pageId, blockUuid });
      } else {
        setHighlightBlock(null);
      }
    },
    [onNavigate],
  );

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
        createdBy: currentUser.id,
        createdAt: now,
        updatedAt: now,
        databaseCollectionId: collectionId,
      };
      setPages((prev) => [...prev, newPage]);
      onNavigate({ view: 'page', pageId: newPageId, peekPageId: null, peekMode: 'full' });
    },
    [activePageId, activeWorkspaceId, currentUser.id, onNavigate, pages, setPages],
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
      const isServerMode =
        adapterRef.current.mode === 'server-api' && isUuidV7(activeWorkspaceIdRef.current);
      const col = dbStore.createCollection({
        title,
        isInline: false,
        emptyRows: isServerMode,
      });
      const newPageId = createUuidV7();
      const now = new Date().toISOString();
      const parentPage = pages.find((p) => p.id === activePageId) ?? null;
      const wsId = activeWorkspaceIdRef.current;

      const newPage: WorkspacePageRecord = {
        id: newPageId,
        workspaceId: wsId,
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
        createdBy: currentUser.id,
        createdAt: now,
        updatedAt: now,
        databaseCollectionId: col.id,
      };
      setPages((prev) => [...prev, newPage]);

      if (isServerMode) {
        const titleProp = col.properties.find((p) => p.isPrimary);
        const nonTitleProps = col.properties
          .filter((p) => !p.isPrimary && p.type !== 'title')
          .map((p) => ({
            id: p.id,
            name: p.name,
            type: p.type,
            config: p.config,
            is_visible: p.isVisible,
          }));
        const waitParent = activePageId ? waitPendingPageCreation(activePageId) : Promise.resolve();
        const createPromise = waitParent.then(() =>
          adapterRef.current.createCollection({
            id: col.id,
            blockId: newPageId,
            ...(titleProp ? { titlePropertyId: titleProp.id } : {}),
            workspaceId: wsId,
            title: col.title,
            isInline: false,
            parentId: isUuidV7(activePageId) ? activePageId : null,
            teamspaceId: parentPage?.teamspaceId ?? null,
            properties: nonTitleProps,
          }),
        );
        dbStore.registerPendingCollection(col.id, createPromise);
        pendingPageCreationsRef.current.set(
          newPageId,
          createPromise
            .then(() => true)
            .catch(() => false)
            .finally(() => pendingPageCreationsRef.current.delete(newPageId)),
        );
      }

      onNavigate({ view: 'page', pageId: newPageId, peekPageId: null, peekMode: 'full' });
      return { pageId: newPageId, collectionId: col.id };
    },
    [
      activePageId,
      activeWorkspaceIdRef,
      adapterRef,
      currentUser.id,
      dbStore,
      onNavigate,
      pages,
      setPages,
      waitPendingPageCreation,
    ],
  );

  const handleExpandDatabaseFullPage = useCallback(
    (collectionId: string) => {
      const existing = pages.find((p) => p.databaseCollectionId === collectionId && !p.deletedAt);
      if (existing) {
        onNavigate({ view: 'page', pageId: existing.id, peekPageId: null, peekMode: 'full' });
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
        createdBy: currentUser.id,
        createdAt: now,
        updatedAt: now,
        databaseCollectionId: col.id,
      };
      setPages((prev) => [...prev, newPage]);
      onNavigate({ view: 'page', pageId: newPageId, peekPageId: null, peekMode: 'full' });
    },
    [activePageId, activeWorkspaceId, currentUser.id, dbStore, onNavigate, pages, setPages],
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
            createdBy: currentUser.id,
            createdAt: now,
            updatedAt: now,
            databaseRowMeta: { collectionId, rowId },
          },
        ];
      });
      if (peekPreference === 'full') {
        onNavigate({ view: 'page', pageId: rowId, peekPageId: null, peekMode: 'full' });
      } else {
        onNavigate({ peekPageId: rowId, peekMode: peekPreference });
      }
    },
    [activeWorkspaceId, currentUser.id, dbStore, getYDocForPage, onNavigate, setPages],
  );

  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          pageId: string;
          collectionId?: string | null;
          title?: string | null;
          peek?: DatabasePeekPreference | null;
        }>
      ).detail;
      if (!detail?.pageId) return;
      ev.preventDefault();
      const peekMode: DatabasePeekPreference = detail.peek ?? 'side';
      if (detail.collectionId) {
        handleOpenDatabaseRowPage(
          detail.collectionId,
          detail.pageId,
          detail.title || 'Untitled',
          peekMode,
        );
        return;
      }
      if (peekMode === 'full') {
        onNavigate({ view: 'page', pageId: detail.pageId, peekPageId: null, peekMode: 'full' });
      } else {
        onNavigate({ peekPageId: detail.pageId, peekMode });
      }
    };
    window.addEventListener('yesson:open-page', handler);
    return () => window.removeEventListener('yesson:open-page', handler);
  }, [handleOpenDatabaseRowPage, onNavigate]);

  // Wire structured DB property mutations into Notion-style Updates stream (`Triaged > Fixed`)
  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          collectionId: string;
          rowId: string;
          rowTitle?: string;
          rowIcon?: string;
          propertyName: string;
          before: string;
          after: string;
          beforeColor?: string;
          afterColor?: string;
        }>
      ).detail;
      if (!detail?.collectionId || !detail.propertyName) return;

      const dbPage =
        pagesRef.current.find((p) => p.databaseCollectionId === detail.collectionId) ??
        pagesRef.current.find((p) => p.id === activePageId);
      const rowPage = pagesRef.current.find(
        (p) =>
          p.id === detail.rowId ||
          (p.databaseRowMeta?.collectionId === detail.collectionId &&
            p.databaseRowMeta?.rowId === detail.rowId),
      );
      const targetPageIds = new Set<string>();
      if (dbPage) targetPageIds.add(dbPage.id);
      if (rowPage) targetPageIds.add(rowPage.id);
      if (targetPageIds.size === 0) return;

      const nowIso = new Date().toISOString();
      setPages((prev) =>
        prev.map((p) => (targetPageIds.has(p.id) ? { ...p, updatedAt: nowIso } : p)),
      );

      const wsName =
        workspacesRef.current.find((w) => w.id === activeWorkspaceIdRef.current)?.name ??
        'Workspace';
      const parentTitle = dbPage?.title || 'Database';

      for (const pid of targetPageIds) {
        const ancestors = getAncestorsForPage(pid);
        const parentNames = ancestors.slice(0, -1).map((a) => a.title || 'Untitled');
        const breadcrumbPath = [
          wsName,
          ...parentNames,
          ...(pid === dbPage?.id ? [parentTitle] : []),
        ]
          .filter(Boolean)
          .join(' / ');
        recordPageActivity(
          pid,
          'edit',
          'database.property_updated',
          `Updated ${detail.propertyName}: ${detail.before} → ${detail.after}`,
          {
            pageTitle: detail.rowTitle || 'Untitled',
            pageIcon: detail.rowIcon,
            breadcrumbPath,
            propertyDiff: {
              propertyName: detail.propertyName,
              before: detail.before,
              after: detail.after,
              ...(detail.beforeColor ? { beforeColor: detail.beforeColor } : {}),
              ...(detail.afterColor ? { afterColor: detail.afterColor } : {}),
            },
          },
        );
      }
    };
    window.addEventListener('yesson:db-property-updated', handler);
    return () => window.removeEventListener('yesson:db-property-updated', handler);
  }, [activePageId, activeWorkspaceIdRef, getAncestorsForPage, recordPageActivity, setPages]);

  const scheduleLocalAutoSnapshot = useCallback(
    (pageId: string) => {
      if (adapterRef.current.mode === 'server-api') return;
      const existingAutoTimer = autoSnapshotTimersRef.current.get(pageId);
      if (existingAutoTimer !== undefined) {
        window.clearTimeout(existingAutoTimer);
      }
      const configuredDelay =
        typeof window !== 'undefined' &&
        typeof (window as unknown as Record<string, unknown>)['__yessonAutoSnapshotDelayMs'] ===
          'number'
          ? Number((window as unknown as Record<string, unknown>)['__yessonAutoSnapshotDelayMs'])
          : 60_000;
      const autoTimer = window.setTimeout(
        () => {
          autoSnapshotTimersRef.current.delete(pageId);
          const doc = ydocsRef.current.get(pageId);
          if (!doc) return;
          const yjsUpdate = Y.encodeStateAsUpdate(doc);
          const md = decodeSnapshotMarkdown(yjsUpdate);
          const liveTitle = pagesRef.current.find((p) => p.id === pageId)?.title ?? 'Untitled';
          const latest = snapshotsByPageRef.current[pageId]?.[0];
          if (latest && latest.markdown === md && latest.title === liveTitle) {
            return;
          }
          handleSaveSnapshot(pageId, md, null);
        },
        Math.max(250, configuredDelay),
      );
      autoSnapshotTimersRef.current.set(pageId, autoTimer);
    },
    [adapterRef, handleSaveSnapshot],
  );
  scheduleAutoSnapshotRef.current = scheduleLocalAutoSnapshot;

  const consumePendingViewState = useCallback(() => {
    setPendingViewState(null);
  }, []);

  const handleDocumentMutated = useCallback(
    (pageId: string, title: string) => {
      pendingDocMutateRef.current = { pageId, title: title || 'Untitled' };
      if (docMutateTimerRef.current !== null) {
        window.clearTimeout(docMutateTimerRef.current);
        docMutateTimerRef.current = null;
      }
      if (docMutateIdleRef.current !== null && typeof window.cancelIdleCallback === 'function') {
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
          const nowIso = new Date().toISOString();
          setPages((prev) =>
            prev.map((p) => (p.id === pending.pageId ? { ...p, updatedAt: nowIso } : p)),
          );
          const ancestors = getAncestorsForPage(pending.pageId);
          const wsName =
            workspacesRef.current.find((w) => w.id === activeWorkspaceIdRef.current)?.name ??
            'Workspace';
          const targetPage = pagesRef.current.find((p) => p.id === pending.pageId);
          const parentNames = ancestors.slice(0, -1).map((a) => a.title || 'Untitled');
          const breadcrumbPath = [wsName, ...parentNames].join(' / ');
          const latestSnapId = snapshotsByPageRef.current[pending.pageId]?.[0]?.id;
          recordPageActivity(pending.pageId, 'edit', 'block.updated', `Edited "${pending.title}"`, {
            pageTitle: pending.title,
            pageIcon: targetPage?.icon ? iconToShortString(targetPage.icon) : undefined,
            breadcrumbPath,
            ...(latestSnapId ? { snapshotId: latestSnapId } : {}),
          });

          // Debounced automatic Local-Only checkpoint (60s idle, bounded to 200 per page, never blocks typing)
          scheduleLocalAutoSnapshot(pending.pageId);
        };
        if (typeof window.requestIdleCallback === 'function') {
          docMutateIdleRef.current = window.requestIdleCallback(flush, { timeout: 1000 });
        } else {
          flush();
        }
      }, 800);
    },
    [
      activeWorkspaceIdRef,
      bumpLinkIndex,
      getAncestorsForPage,
      recordPageActivity,
      scheduleLocalAutoSnapshot,
      setPages,
    ],
  );

  const activePage = activePages.find((p) => p.id === activePageId) ?? activePages[0]!;

  // Live Presence & Hocuspocus room binding for active page (P-M04-02, BUG-042)
  const localPresenceUser = useMemo<PresenceUser>(() => {
    const id = currentUser.id || 'local-user';
    const name = currentUser.name || 'You';
    return {
      id,
      name,
      color: pickCollaboratorColor(id),
      avatarUrl: currentUser.avatarUrl ?? null,
    };
  }, [currentUser.avatarUrl, currentUser.id, currentUser.name]);

  const activePageYDoc = getOrInitYDocForRender(activePage.id);
  useEffect(() => {
    attachPageYDoc(activePage.id, activePageYDoc);
  }, [activePage.id, activePageYDoc, attachPageYDoc]);

  const allowSameOriginWs = adapterMode === 'server-api';
  const pageRealtime = usePageRealtime({
    workspaceId: activeWorkspaceId,
    pageId: activePage.id,
    ydoc: activePageYDoc,
    presenceUser: localPresenceUser,
    isOnline,
    allowSameOriginWs,
    deferRemoteConnect: pendingCreatedPageIds.has(activePage.id),
  });
  const useCollaborativeAwareness =
    pageRealtime.canConnectRemote ||
    pageRealtime.collaborators.length > 0 ||
    Boolean(getRealtimeWsUrl({ allowSameOriginFallback: allowSameOriginWs }));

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
        pushToast({ message: 'Removed from offline pages' });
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
    [activeWorkspaceId, dbStore, getYDocForPage, offlinePins, pages, pushToast, setOfflinePins],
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
          pushToast({ message: 'Sub-pages excluded from offline pin' });
        }
      })();
    },
    [
      activePages,
      activeWorkspaceId,
      dbStore,
      getYDocForPage,
      offlinePins,
      pushToast,
      setOfflinePins,
    ],
  );

  const handleJumpToCollaborator = useCallback(
    (collaborator: CollaboratorPresence) => {
      if (!collaborator.activeBlockId) return;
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

  // Publish to Web & PDF Export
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
      const wsId = activeWorkspaceIdRef.current;
      let resolvedSlug = (patch.slug ?? slugifyForPublicUrl(page.title, page.id)).toLowerCase();

      let previousPublishRecord: LocalPublishedPageRecord | undefined;
      let capturedPrevious = false;
      setPublishedPages((prev) => {
        const existing = prev[pageId];
        if (!capturedPrevious) {
          previousPublishRecord = existing;
          capturedPrevious = true;
        }
        resolvedSlug = (
          patch.slug ??
          existing?.slug ??
          slugifyForPublicUrl(page.title, page.id)
        ).toLowerCase();
        const nextRecord: LocalPublishedPageRecord = {
          id: existing?.id ?? createUuidV7(),
          workspace_id: wsId,
          block_id: page.id,
          page_title: page.title,
          slug: resolvedSlug,
          public_url: `/public/${resolvedSlug}`,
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

      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(pageId)) {
        const actorForApi = adapterRef.current.actorId ?? currentUser.id;
        void waitPendingPageCreation(pageId).then((createdOk) => {
          if (!createdOk) return;
          return enqueuePublishRequest(pageId, () =>
            publishOrUpdatePageApi(
              wsId,
              pageId,
              { ...patch, slug: patch.slug ?? resolvedSlug },
              actorForApi,
            ),
          )
            .then(() => {
              pushToast({ message: 'Publish settings saved' });
            })
            .catch((err: unknown) => {
              if (isOfflineNetworkFailure(err, isOnlineRef.current)) return;
              setPublishedPages((prev) => {
                const next = { ...prev };
                if (previousPublishRecord) {
                  next[pageId] = previousPublishRecord;
                } else {
                  delete next[pageId];
                }
                return next;
              });
              pushToast({ message: formatMutationError(err, 'Failed to save publish settings') });
            });
        });
      } else {
        pushToast({ message: 'Publish settings saved' });
      }
    },
    [
      activeWorkspaceIdRef,
      adapterRef,
      currentUser.id,
      pages,
      pushToast,
      setPublishedPages,
      waitPendingPageCreation,
    ],
  );

  const handleUnpublishPage = useCallback(
    (pageId: string) => {
      let previousPublishRecord: LocalPublishedPageRecord | undefined;
      let capturedPrevious = false;
      setPublishedPages((prev) => {
        const existing = prev[pageId];
        if (!capturedPrevious) {
          previousPublishRecord = existing;
          capturedPrevious = true;
        }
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
      const wsId = activeWorkspaceIdRef.current;
      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(pageId)) {
        const actorForApi = adapterRef.current.actorId ?? currentUser.id;
        void waitPendingPageCreation(pageId)
          .then(() =>
            enqueuePublishRequest(pageId, () => unpublishPageApi(wsId, pageId, actorForApi)),
          )
          .then(() => {
            pushToast({ message: 'Page unpublished from web' });
          })
          .catch((err: unknown) => {
            if (isOfflineNetworkFailure(err, isOnlineRef.current)) return;
            setPublishedPages((prev) => {
              const next = { ...prev };
              if (previousPublishRecord) {
                next[pageId] = previousPublishRecord;
              } else {
                delete next[pageId];
              }
              return next;
            });
            pushToast({ message: formatMutationError(err, 'Failed to unpublish page') });
          });
      } else {
        pushToast({ message: 'Page unpublished from web' });
      }
    },
    [
      activeWorkspaceIdRef,
      adapterRef,
      currentUser.id,
      pushToast,
      setPublishedPages,
      waitPendingPageCreation,
    ],
  );

  const handleExportSinglePdf = useCallback(async () => {
    const page = activePage;
    if (
      adapterRef.current.mode === 'server-api' &&
      isUuidV7(activeWorkspaceId) &&
      isUuidV7(page.id)
    ) {
      try {
        const actorForApi = adapterRef.current.actorId ?? currentUser.id;
        const blob = await exportSinglePagePdfApi({
          workspaceId: activeWorkspaceId,
          pageId: page.id,
          pdfPageFormat: 'A4',
          actorId: actorForApi,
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
    setBulkExportState({
      open: true,
      scope: 'page',
      rootBlockId: page.id,
      rootPageTitle: page.title,
    });
  }, [activePage, activeWorkspaceId, adapterRef, currentUser.id, pushToast, setBulkExportState]);

  return {
    ydocsRef,
    offlineYjsRef,
    syncedRegistry,
    mainScrollRef,
    peekScrollRef,
    primaryEditorHandleRef,
    secondaryEditorHandleRef,
    peekEditorHandleRef,
    pendingViewState,
    consumePendingViewState,
    copiedSyncGroupId,
    setCopiedSyncGroupId,
    copiedSyncSourcePageId,
    setCopiedSyncSourcePageId,
    workspaceLinkIndex,
    snapshotsByPage,
    docRevisionByPage,
    activeDocStats,
    setActiveDocStats,
    isTyping,
    setIsTyping,
    highlightBlock,
    jumpBlockNonce,
    setJumpBlockNonce,
    activePage,
    peekPage,
    secondaryPage,
    activeBreadcrumbs,
    localPresenceUser,
    pendingCreatedPageIds,
    pageRealtime,
    useCollaborativeAwareness,
    effectiveOfflinePageIds,
    activePageOfflinePin,
    activePageSubpageCount,
    getYDocForPage,
    getOrInitYDocForRender,
    attachPageYDoc,
    setProtectedTabPageIds,
    getPagePlainText,
    getPageDatabaseHtml,
    updatePageRecord,
    handleRenamePage,
    handleChangePageIcon,
    handleToggleFavorite,
    handleCreatePage,
    handleCreateChildPageFromEditor,
    handleInstallSystemTemplate,
    handleDuplicatePage,
    handleCreateTranslatedCopy,
    handleDuplicatePageToOtherWorkspace,
    handleMovePage,
    handleTrashPage,
    handleRestorePage,
    handlePermanentDeletePage,
    loadSnapshotsForPage,
    loadSnapshotDetail,
    handleSaveSnapshot,
    handleRestoreSnapshot,
    handleMoveBlocksToPage,
    handleChangePeekMode,
    handleJumpToPageAndBlock,
    handleOpenImportedDatabase,
    handleCreateFullPageDatabase,
    handleExpandDatabaseFullPage,
    handleOpenDatabaseRowPage,
    handleDocumentMutated,
    handleToggleAvailableOffline,
    handleToggleIncludeSubpagesOffline,
    handleJumpToCollaborator,
    handlePublishUpdate,
    handleUnpublishPage,
    handleExportSinglePdf,
  };
}

export type PagesController = ReturnType<typeof usePagesController>;
