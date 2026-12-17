import {
  createUuidV7,
  HealthResponseSchema,
  MetaResponseSchema,
  type HealthResponse,
  type MetaResponse,
} from '@yesson/contracts';
import {
  createYessonSchema,
  docToMarkdown,
  type JSONContent,
  populateYDocFromJson,
  readProseMirrorDocFromYDoc,
  SyncedBlockRegistry,
  Y,
} from '@yesson/editor';
import { Button } from '@yesson/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageEditor } from './components/PageEditor';
import { PageTreeSidebar } from './components/PageTreeSidebar';
import {
  DEFAULT_PAGE_SETTINGS,
  iconToShortString,
  type PageCover,
  type PageIcon,
  type PageSettingsState,
  type PageSnapshotEntry,
  type WorkspacePageRecord,
} from './types/page';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api';

const INITIAL_PAGES: WorkspacePageRecord[] = [
  {
    id: 'page-1',
    title: 'Untitled Page',
    icon: { type: 'emoji', value: '📄' },
    cover: null,
    parentId: null,
    sortOrder: 1000,
    settings: { ...DEFAULT_PAGE_SETTINGS },
    isLocked: false,
    deletedAt: null,
  },
  {
    id: 'page-2',
    title: 'Second Page',
    icon: { type: 'emoji', value: '📝' },
    cover: null,
    parentId: 'page-1',
    sortOrder: 2000,
    settings: { ...DEFAULT_PAGE_SETTINGS },
    isLocked: false,
    deletedAt: null,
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
  const [view, setView] = useState<'editor' | 'status'>('editor');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [pages, setPages] = useState<WorkspacePageRecord[]>(INITIAL_PAGES);
  const [activePageId, setActivePageId] = useState<string>('page-1');
  const [splitView, setSplitView] = useState<boolean>(false);
  const [secondaryPageId, setSecondaryPageId] = useState<string>('page-2');
  const [copiedSyncGroupId, setCopiedSyncGroupId] = useState<string | null>(null);
  const [moveModalPageId, setMoveModalPageId] = useState<string | null>(null);
  const [snapshotsByPage, setSnapshotsByPage] = useState<Record<string, PageSnapshotEntry[]>>({});
  const [docRevisionByPage, setDocRevisionByPage] = useState<Record<string, number>>({});

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const ydocsRef = useRef<Map<string, Y.Doc>>(new Map());
  const syncedRegistry = useMemo(() => new SyncedBlockRegistry(), []);

  useEffect(() => {
    const docsMap = ydocsRef.current;
    return () => {
      syncedRegistry.destroy();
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
      ydocsRef.current.set(pageId, doc);
    }
    return doc;
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [healthRes, metaRes] = await Promise.all([
        fetch(`${API_BASE}/health`),
        fetch(`${API_BASE}/v1/meta`),
      ]);
      if (!healthRes.ok || !metaRes.ok) {
        throw new Error(`Server returned ${healthRes.status} / ${metaRes.status}`);
      }
      setHealth(HealthResponseSchema.parse(await healthRes.json()));
      setMeta(MetaResponseSchema.parse(await metaRes.json()));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reach Yesson server');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (view === 'status') {
      void loadStatus();
    }
  }, [view, loadStatus]);

  const activePages = useMemo(
    () =>
      pages
        .filter((p) => p.deletedAt === null)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [pages],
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
          icon: iconToShortString(current.icon),
        });
        current = current.parentId
          ? activePages.find((p) => p.id === current!.parentId)
          : undefined;
      }
      return [{ id: 'workspace', title: 'Workspace', icon: '🏠' }, ...chain];
    },
    [activePages],
  );

  const updatePageRecord = useCallback(
    (pageId: string, updater: (prev: WorkspacePageRecord) => WorkspacePageRecord) => {
      setPages((prev) => prev.map((p) => (p.id === pageId ? updater(p) : p)));
    },
    [],
  );

  const handleCreatePage = useCallback((parentId: string | null, title = 'Untitled Page'): string => {
    const newId = createUuidV7();
    setPages((prev) => {
      const maxOrder = prev.reduce((max, p) => Math.max(max, p.sortOrder), 0);
      return [
        ...prev,
        {
          id: newId,
          title,
          icon: { type: 'emoji', value: '📄' },
          cover: null,
          parentId,
          sortOrder: maxOrder + 1000,
          settings: { ...DEFAULT_PAGE_SETTINGS },
          isLocked: false,
          deletedAt: null,
        },
      ];
    });
    setActivePageId(newId);
    return newId;
  }, []);

  const handleCreateChildPageFromEditor = useCallback(
    (title: string): string => handleCreatePage(activePageId, title),
    [activePageId, handleCreatePage],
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

      // Clone Yjs document state into the new page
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
      setActivePageId(newId);
    },
    [getYDocForPage, pages],
  );

  const handleMovePage = useCallback(
    (
      pageId: string,
      targetParentId: string | null,
      targetSiblingId?: string | null,
      placement?: 'before' | 'after',
    ) => {
      setPages((prev) => {
        if (targetParentId === pageId) return prev;
        if (targetParentId && collectSubtreeIds(prev, pageId).has(targetParentId)) {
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

        return prev.map((p) =>
          p.id === pageId ? { ...p, parentId: targetParentId, sortOrder: nextOrder } : p,
        );
      });
    },
    [],
  );

  const handleTrashPage = useCallback(
    (pageId: string) => {
      const nowIso = new Date().toISOString();
      setPages((prev) => {
        const subtree = collectSubtreeIds(prev, pageId);
        const next = prev.map((p) =>
          subtree.has(p.id) && p.deletedAt === null ? { ...p, deletedAt: nowIso } : p,
        );
        if (subtree.has(activePageId)) {
          const fallback = next.find((p) => p.deletedAt === null);
          if (fallback) {
            setActivePageId(fallback.id);
          } else {
            const freshId = createUuidV7();
            next.push({
              id: freshId,
              title: 'Untitled Page',
              icon: { type: 'emoji', value: '📄' },
              cover: null,
              parentId: null,
              sortOrder: 1000,
              settings: { ...DEFAULT_PAGE_SETTINGS },
              isLocked: false,
              deletedAt: null,
            });
            setActivePageId(freshId);
          }
        }
        return next;
      });
    },
    [activePageId],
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

  const handlePermanentDeletePage = useCallback((pageId: string) => {
    setPages((prev) => {
      const subtree = collectSubtreeIds(prev, pageId);
      for (const id of subtree) {
        const doc = ydocsRef.current.get(id);
        if (doc) {
          doc.destroy();
          ydocsRef.current.delete(id);
        }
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

      // Save a pre-restore checkpoint first so nothing is ever lost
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

      // Replace the page's Y.Doc with a fresh Y.Doc hydrated from the snapshot
      const restoredDoc = new Y.Doc();
      Y.applyUpdate(restoredDoc, snapshot.yjsUpdate);
      currentDoc.destroy();
      ydocsRef.current.set(pageId, restoredDoc);

      updatePageRecord(pageId, (p) => ({ ...p, title: snapshot.title }));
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

  const activePage = activePages.find((p) => p.id === activePageId) ?? activePages[0]!;
  const secondaryPage =
    activePages.find((p) => p.id === secondaryPageId && p.id !== activePage.id) ??
    activePages.find((p) => p.id !== activePage.id) ??
    activePages[0]!;

  const renderPageEditor = (page: WorkspacePageRecord, isSecondary: boolean) => (
    <PageEditor
      key={`${page.id}-rev-${docRevisionByPage[page.id] ?? 0}`}
      pageId={page.id}
      pageTitle={page.title}
      onChangeTitle={(nextTitle) =>
        updatePageRecord(page.id, (p) => ({ ...p, title: nextTitle }))
      }
      pageIcon={page.icon}
      onChangeIcon={(nextIcon: PageIcon | null) =>
        updatePageRecord(page.id, (p) => ({ ...p, icon: nextIcon }))
      }
      pageCover={page.cover}
      onChangeCover={(nextCover: PageCover | null) =>
        updatePageRecord(page.id, (p) => ({ ...p, cover: nextCover }))
      }
      pageSettings={page.settings}
      onChangeSettings={(patch: Partial<PageSettingsState>) =>
        updatePageRecord(page.id, (p) => ({ ...p, settings: { ...p.settings, ...patch } }))
      }
      isLocked={page.isLocked}
      onToggleLock={() =>
        updatePageRecord(page.id, (p) => ({ ...p, isLocked: !p.isLocked }))
      }
      snapshots={snapshotsByPage[page.id] ?? []}
      onSaveSnapshot={(md) => handleSaveSnapshot(page.id, md)}
      onRestoreSnapshot={(snap) => handleRestoreSnapshot(page.id, snap)}
      onDuplicatePage={() => handleDuplicatePage(page.id)}
      onOpenMoveModal={() => setMoveModalPageId(page.id)}
      onDeleteToTrash={() => handleTrashPage(page.id)}
      ancestors={getAncestorsForPage(page.id)}
      pages={pageSummaries}
      onNavigatePage={(id) => {
        if (activePages.some((p) => p.id === id)) {
          if (isSecondary) setSecondaryPageId(id);
          else setActivePageId(id);
        }
      }}
      onCreateChildPage={handleCreateChildPageFromEditor}
      onMoveBlocksToPage={handleMoveBlocksToPage}
      ydoc={getYDocForPage(page.id)}
      syncedBlockRegistry={syncedRegistry}
      copiedSyncGroupId={copiedSyncGroupId}
      onCopyAndSync={setCopiedSyncGroupId}
      theme={theme}
      onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
      compact={splitView}
      editorTestId={isSecondary ? 'yesson-editor-secondary' : 'yesson-editor'}
    />
  );

  return (
    <div className="flex min-h-screen flex-col" data-theme={theme}>
      <nav
        className="flex flex-wrap items-center justify-between gap-2 border-b px-6 py-2.5 text-sm"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div className="flex items-center gap-3">
          <span className="font-semibold tracking-tight">Yesson</span>
          {view === 'editor' && (
            <div className="flex items-center gap-1 text-xs" data-testid="page-switcher">
              {activePages.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`switch-page-${p.id}`}
                  className={`rounded px-2 py-0.5 cursor-pointer ${
                    p.id === activePage.id
                      ? 'bg-blue-500/15 text-blue-600 font-medium'
                      : 'opacity-70 hover:opacity-100'
                  }`}
                  onClick={() => setActivePageId(p.id)}
                >
                  {iconToShortString(p.icon)} {p.title}
                </button>
              ))}
              <button
                type="button"
                data-testid="toggle-split-view"
                className={`ml-1 rounded border px-2 py-0.5 cursor-pointer ${
                  splitView
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'opacity-75 hover:opacity-100'
                }`}
                style={splitView ? undefined : { borderColor: 'var(--yesson-border)' }}
                onClick={() => {
                  if (!splitView && secondaryPageId === activePage.id) {
                    const other = activePages.find((p) => p.id !== activePage.id);
                    if (other) setSecondaryPageId(other.id);
                  }
                  setSplitView((v) => !v);
                }}
              >
                {splitView ? 'Single View' : 'Split View'}
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            data-testid="nav-editor"
            className={`rounded px-2.5 py-1 cursor-pointer ${
              view === 'editor'
                ? 'bg-blue-500/15 text-blue-600 font-medium'
                : 'opacity-70 hover:opacity-100'
            }`}
            onClick={() => setView('editor')}
          >
            Page Editor
          </button>
          <button
            type="button"
            data-testid="nav-status"
            className={`rounded px-2.5 py-1 cursor-pointer ${
              view === 'status'
                ? 'bg-blue-500/15 text-blue-600 font-medium'
                : 'opacity-70 hover:opacity-100'
            }`}
            onClick={() => setView('status')}
          >
            Server Status
          </button>
        </div>
      </nav>

      {view === 'editor' ? (
        <div className="flex flex-1 min-h-0">
          <PageTreeSidebar
            pages={pages}
            activePageId={activePage.id}
            onSelectPage={setActivePageId}
            onCreatePage={(parentId) => handleCreatePage(parentId)}
            onToggleFavorite={handleToggleFavorite}
            onDuplicatePage={handleDuplicatePage}
            onMovePage={handleMovePage}
            onTrashPage={handleTrashPage}
            onRestorePage={handleRestorePage}
            onPermanentDeletePage={handlePermanentDeletePage}
            moveModalPageId={moveModalPageId}
            onOpenMoveModal={setMoveModalPageId}
          />

          <div className="flex-1 min-w-0 overflow-y-auto">
            {splitView ? (
              <div
                className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <div data-testid="split-pane-primary">{renderPageEditor(activePage, false)}</div>
                <div data-testid="split-pane-secondary">
                  {renderPageEditor(secondaryPage, true)}
                </div>
              </div>
            ) : (
              renderPageEditor(activePage, false)
            )}
          </div>
        </div>
      ) : (
        <main className="mx-auto flex max-w-2xl flex-col justify-center gap-6 px-6 py-12">
          <header className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">Yesson Server Status</h1>
            <p className="text-sm opacity-70">
              Contracts, Storage &amp; Server Health Round-Trip
            </p>
          </header>

          <section
            className="rounded-lg border p-5 space-y-4"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium">Health Check</h2>
              <Button variant="secondary" onClick={() => void loadStatus()} disabled={loading}>
                {loading ? 'Checking…' : 'Refresh'}
              </Button>
            </div>

            {error && (
              <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                {error}
              </p>
            )}

            {health && (
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="opacity-60">Status</dt>
                  <dd className="font-mono font-medium">{health.status}</dd>
                </div>
                <div>
                  <dt className="opacity-60">Version</dt>
                  <dd className="font-mono">{health.version}</dd>
                </div>
                <div>
                  <dt className="opacity-60">PostgreSQL</dt>
                  <dd className="font-mono">{health.checks.postgres}</dd>
                </div>
                <div>
                  <dt className="opacity-60">Valkey</dt>
                  <dd className="font-mono">{health.checks.valkey}</dd>
                </div>
                <div>
                  <dt className="opacity-60">Storage</dt>
                  <dd className="font-mono">
                    {health.checks.storage} ({meta?.storage_driver ?? 'local-fs'})
                  </dd>
                </div>
                <div>
                  <dt className="opacity-60">API Version</dt>
                  <dd className="font-mono">{meta?.api_version ?? '—'}</dd>
                </div>
              </dl>
            )}
          </section>
        </main>
      )}
    </div>
  );
}
