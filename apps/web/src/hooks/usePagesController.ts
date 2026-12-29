import {
  createUuidV7,
  isUuidV7,
  type SystemTemplateId,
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
import type { PeekMode } from '@yesson/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDatabaseStore } from '../features/databases/store';
import type { DatabasePeekPreference } from '../features/databases/types';
import { seedRowYDocIfEmpty } from '../features/databases/ydoc-seed';
import { buildWorkspaceLinkIndex, propagatePageRenameToYDocs } from '../lib/link-graph';
import {
  countPageDescendants,
  type OfflinePagePin,
  removeOfflinePin,
  resolveEffectiveOfflinePageIds,
  saveDatabaseSliceCache,
  setOfflinePin,
} from '../lib/offline-cache';
import { OfflineYjsManager } from '../lib/offline-yjs';
import {
  type LocalPublishedPageRecord,
  exportSinglePagePdfApi,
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
import type { ClientPageActivityCategory } from '../types/collaboration';
import { DEFAULT_WORKSPACE_PEOPLE, type WorkspacePerson } from '../types/inbox';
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
  const offlineYjsRef = useRef<OfflineYjsManager>(new OfflineYjsManager());
  const pagePlainTextCacheRef = useRef<Map<string, string>>(new Map());
  const syncedRegistry = useMemo(() => new SyncedBlockRegistry(), []);
  const renameTimersRef = useRef<Map<string, number>>(new Map());
  const pendingPageCreationsRef = useRef<Map<string, Promise<unknown>>>(new Map());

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
  const [docRevisionByPage, setDocRevisionByPage] = useState<Record<string, number>>({});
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

  useEffect(() => {
    const docsMap = ydocsRef.current;
    const offlineMgr = offlineYjsRef.current;
    const renameTimers = renameTimersRef.current;
    return () => {
      syncedRegistry.destroy();
      void offlineMgr.destroyAll();
      for (const doc of docsMap.values()) {
        doc.destroy();
      }
      docsMap.clear();
      for (const timer of renameTimers.values()) {
        window.clearTimeout(timer);
      }
      renameTimers.clear();
      if (docMutateTimerRef.current !== null) {
        window.clearTimeout(docMutateTimerRef.current);
      }
      if (docMutateIdleRef.current !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(docMutateIdleRef.current);
      }
    };
  }, [syncedRegistry]);

  const getYDocForPage = useCallback(
    (pageId: string): Y.Doc => {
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
    },
    [activeWorkspaceIdRef],
  );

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

  const waitPendingPageCreation = useCallback(async (pageId: string): Promise<void> => {
    const p = pendingPageCreationsRef.current.get(pageId);
    if (p) {
      await p.catch(() => {});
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
    ) => {
      const wsId = activeWorkspaceIdRef.current;
      if (adapterRef.current.mode !== 'server-api' || !isUuidV7(wsId) || !isUuidV7(pageId)) {
        return;
      }
      void waitPendingPageCreation(pageId).then(() =>
        adapterRef.current
          .updatePage(pageId, {
            workspaceId: wsId,
            ...patch,
          })
          .catch(() => {}),
      );
    },
    [activeWorkspaceIdRef, adapterRef, waitPendingPageCreation],
  );

  const updatePageRecord = useCallback(
    (
      pageId: string,
      updater: (prev: WorkspacePageRecord) => WorkspacePageRecord,
      options?: { reindexLinks?: boolean },
    ) => {
      let updatedPage: WorkspacePageRecord | null = null;
      setPages((prev) =>
        prev.map((p) => {
          if (p.id !== pageId) return p;
          updatedPage = updater(p);
          return updatedPage;
        }),
      );
      if (options?.reindexLinks) {
        setLinkIndexVersion((v) => v + 1);
      }
      if (updatedPage) {
        const next = updatedPage as WorkspacePageRecord;
        persistPagePatch(pageId, {
          title: next.title,
          icon: next.icon,
          cover: next.cover,
          settings: next.settings,
          isLocked: next.isLocked,
        });
      }
    },
    [persistPagePatch, setPages],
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
          if (p.databaseCollectionId) {
            dbStore.updateCollection(p.databaseCollectionId, { title: nextTitle });
          }
          return { ...p, title: nextTitle, updatedAt: new Date().toISOString() };
        }),
      );
      propagatePageRenameToYDocs(ydocsRef.current, pageId, nextTitle || 'Untitled');
      setLinkIndexVersion((v) => v + 1);

      const wsId = activeWorkspaceIdRef.current;
      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(pageId)) {
        const existingTimer = renameTimersRef.current.get(pageId);
        if (existingTimer !== undefined) {
          window.clearTimeout(existingTimer);
        }
        const timer = window.setTimeout(() => {
          renameTimersRef.current.delete(pageId);
          persistPagePatch(pageId, { title: nextTitle });
        }, 150);
        renameTimersRef.current.set(pageId, timer);
      }
    },
    [activeWorkspaceIdRef, adapterRef, dbStore, persistPagePatch, setPages],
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
      persistPagePatch(pageId, { icon: nextIcon });
    },
    [dbStore, pages, persistPagePatch, setPages],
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
      const newId = createUuidV7();
      const wsId = activeWorkspaceIdRef.current;
      const parentPage = parentId ? pages.find((p) => p.id === parentId) : undefined;
      const resolvedSection = options?.section ?? parentPage?.section ?? 'private';
      const resolvedTeamspaceId =
        options?.teamspaceId !== undefined
          ? options.teamspaceId
          : (parentPage?.teamspaceId ?? null);
      const nowIso = new Date().toISOString();

      setPages((prev) => {
        const maxOrder = prev.reduce((max, p) => Math.max(max, p.sortOrder), 0);
        return [
          ...prev,
          {
            id: newId,
            workspaceId: wsId,
            section: resolvedSection,
            teamspaceId: resolvedTeamspaceId,
            title: options?.title ?? '',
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
        const waitParent = parentId ? waitPendingPageCreation(parentId) : Promise.resolve();
        const promise = waitParent
          .then(() =>
            adapterRef.current.createPage({
              id: newId,
              workspaceId: wsId,
              parentId,
              teamspaceId: resolvedTeamspaceId,
              title: options?.title ?? '',
              icon: options?.icon ?? null,
            }),
          )
          .catch((err) => {
            if (err && typeof err === 'object' && 'status' in err && Number(err.status) === 403) {
              setPages((prev) => prev.filter((p) => p.id !== newId));
              pushToast({ message: 'Permission denied creating page' });
            }
          })
          .finally(() => {
            pendingPageCreationsRef.current.delete(newId);
          });
        pendingPageCreationsRef.current.set(newId, promise);
      }

      if (options?.navigate !== false) {
        onNavigate({ view: 'page', pageId: newId });
      }
      return newId;
    },
    [
      activeWorkspaceIdRef,
      adapterRef,
      currentUser.id,
      onNavigate,
      pages,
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

      const wsId = activeWorkspaceIdRef.current;
      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(pageId)) {
        void adapterRef.current
          .createPage({
            id: newId,
            workspaceId: wsId,
            parentId: source.parentId,
            teamspaceId: source.teamspaceId ?? null,
            title: `${source.title || 'Untitled'} (Copy)`,
            icon: source.icon,
            cover: source.cover,
            settings: { ...source.settings, isFavorite: false },
          })
          .catch(() => {});
      }

      onNavigate({ view: 'page', pageId: newId });
    },
    [activeWorkspaceIdRef, adapterRef, getYDocForPage, onNavigate, pages, setPages],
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
            title: `${source.title || 'Untitled'} (Copy)`,
          })
          .catch(() => {});
      }
      pushToast({ message: `Duplicated to ${targetWorkspace.name}` });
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
      let resolvedTeamspaceForServer: string | null | undefined = destination?.teamspaceId;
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

        if (resolvedDest) {
          resolvedTeamspaceForServer = resolvedDest.teamspaceId;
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

      const wsId = activeWorkspaceIdRef.current;
      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(pageId)) {
        void waitPendingPageCreation(pageId).then(() =>
          adapterRef.current
            .moveBlock(pageId, {
              workspaceId: wsId,
              parentId: targetParentId,
              ...(resolvedTeamspaceForServer !== undefined
                ? { teamspaceId: resolvedTeamspaceForServer }
                : {}),
            })
            .catch(() => {}),
        );
      }
    },
    [activeWorkspaceIdRef, adapterRef, setPages, waitPendingPageCreation],
  );

  const handleRestorePage = useCallback(
    (pageId: string) => {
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
      const wsId = activeWorkspaceIdRef.current;
      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(pageId)) {
        void adapterRef.current.restoreBlock(wsId, pageId).catch(() => {});
      }
    },
    [activeWorkspaceIdRef, adapterRef, setPages],
  );

  const handleTrashPage = useCallback(
    (pageId: string) => {
      const nowIso = new Date().toISOString();
      const wsId = activeWorkspaceIdRef.current;
      setPages((prev) => {
        const subtree = collectSubtreeIds(prev, pageId);
        const next = prev.map((p) =>
          subtree.has(p.id) && p.deletedAt === null ? { ...p, deletedAt: nowIso } : p,
        );
        if (subtree.has(activePageId)) {
          const fallback = next.find(
            (p) => (p.workspaceId ?? DEFAULT_LOCAL_WORKSPACE_ID) === wsId && p.deletedAt === null,
          );
          if (fallback) {
            onNavigate({ view: 'page', pageId: fallback.id, peekPageId: null, peekMode: 'full' });
          } else {
            const freshId = createUuidV7();
            next.push({
              id: freshId,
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
            if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId)) {
              void adapterRef.current
                .createPage({ id: freshId, workspaceId: wsId, title: '' })
                .catch(() => {});
            }
            onNavigate({ view: 'page', pageId: freshId, peekPageId: null, peekMode: 'full' });
          }
        } else if (peekPageId && subtree.has(peekPageId)) {
          onNavigate({ peekPageId: null, peekMode: 'full' });
        }
        return next;
      });

      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(pageId)) {
        void waitPendingPageCreation(pageId).then(() =>
          adapterRef.current.trashBlock(wsId, pageId).catch(() => {}),
        );
      }

      pushToast({
        message: 'Moved to Trash',
        action: {
          label: 'Undo',
          onClick: () => handleRestorePage(pageId),
        },
      });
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
      const wsId = activeWorkspaceIdRef.current;
      if (adapterRef.current.mode === 'server-api' && isUuidV7(wsId) && isUuidV7(pageId)) {
        void adapterRef.current.permanentDeleteBlock(wsId, pageId).catch(() => {});
      }
    },
    [activeWorkspaceIdRef, adapterRef, setPages],
  );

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
    [activeWorkspaceIdRef, getYDocForPage, pages, updatePageRecord],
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
          createPromise.finally(() => pendingPageCreationsRef.current.delete(newPageId)),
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
          recordPageActivity(pending.pageId, 'edit', 'block.updated', `Edited "${pending.title}"`);
        };
        if (typeof window.requestIdleCallback === 'function') {
          docMutateIdleRef.current = window.requestIdleCallback(flush, { timeout: 1000 });
        } else {
          flush();
        }
      }, 800);
    },
    [bumpLinkIndex, recordPageActivity],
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
  const allowSameOriginWs = adapterMode === 'server-api';
  const pageRealtime = usePageRealtime({
    workspaceId: activeWorkspaceId,
    pageId: activePage.id,
    ydoc: activePageYDoc,
    presenceUser: localPresenceUser,
    isOnline,
    allowSameOriginWs,
  });
  const useCollaborativeAwareness =
    pageRealtime.connected ||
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

      setPublishedPages((prev) => {
        const existing = prev[pageId];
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

      if (isUuidV7(wsId) && isUuidV7(pageId)) {
        const actorForApi = adapterRef.current.actorId ?? currentUser.id;
        void waitPendingPageCreation(pageId).then(() =>
          publishOrUpdatePageApi(
            wsId,
            pageId,
            { ...patch, slug: patch.slug ?? resolvedSlug },
            actorForApi,
          ).catch(() => {}),
        );
      }
      pushToast({ message: 'Publish settings saved' });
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
      const wsId = activeWorkspaceIdRef.current;
      if (isUuidV7(wsId) && isUuidV7(pageId)) {
        const actorForApi = adapterRef.current.actorId ?? currentUser.id;
        void unpublishPageApi(wsId, pageId, actorForApi).catch(() => {});
      }
      pushToast({ message: 'Page unpublished from web' });
    },
    [activeWorkspaceIdRef, adapterRef, currentUser.id, pushToast, setPublishedPages],
  );

  const handleExportSinglePdf = useCallback(async () => {
    const page = activePage;
    if (isUuidV7(activeWorkspaceId) && isUuidV7(page.id)) {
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
    pageRealtime,
    useCollaborativeAwareness,
    effectiveOfflinePageIds,
    activePageOfflinePin,
    activePageSubpageCount,
    getYDocForPage,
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
    handleDuplicatePageToOtherWorkspace,
    handleMovePage,
    handleTrashPage,
    handleRestorePage,
    handlePermanentDeletePage,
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
