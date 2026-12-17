import {
  createUuidV7,
  HealthResponseSchema,
  MetaResponseSchema,
  type HealthResponse,
  type MetaResponse,
} from '@yesson/contracts';
import {
  createYessonSchema,
  type JSONContent,
  populateYDocFromJson,
  readProseMirrorDocFromYDoc,
  SyncedBlockRegistry,
  Y,
} from '@yesson/editor';
import { Button } from '@yesson/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageEditor } from './components/PageEditor';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api';

interface WorkspacePageRecord {
  id: string;
  title: string;
  icon: string;
  parentId: string | null;
}

const INITIAL_PAGES: WorkspacePageRecord[] = [
  { id: 'page-1', title: 'Untitled Page', icon: '📄', parentId: null },
  { id: 'page-2', title: 'Second Page', icon: '📝', parentId: 'page-1' },
];

export function App() {
  const [view, setView] = useState<'editor' | 'status'>('editor');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [pages, setPages] = useState<WorkspacePageRecord[]>(INITIAL_PAGES);
  const [activePageId, setActivePageId] = useState<string>('page-1');
  const [splitView, setSplitView] = useState<boolean>(false);
  const [secondaryPageId, setSecondaryPageId] = useState<string>('page-2');
  const [copiedSyncGroupId, setCopiedSyncGroupId] = useState<string | null>(null);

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

  const getAncestorsForPage = useCallback(
    (pageId: string) => {
      const chain: Array<{ id: string; title: string; icon: string }> = [];
      let current = pages.find((p) => p.id === pageId);
      const visited = new Set<string>();
      while (current && !visited.has(current.id)) {
        visited.add(current.id);
        chain.unshift({ id: current.id, title: current.title, icon: current.icon });
        current = current.parentId ? pages.find((p) => p.id === current!.parentId) : undefined;
      }
      return [{ id: 'workspace', title: 'Workspace', icon: '🏠' }, ...chain];
    },
    [pages],
  );

  const handleCreateChildPage = useCallback(
    (title: string): string => {
      const newId = createUuidV7();
      setPages((prev) => [
        ...prev,
        { id: newId, title, icon: '📄', parentId: activePageId },
      ]);
      return newId;
    },
    [activePageId],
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

  const activePage = pages.find((p) => p.id === activePageId) ?? pages[0]!;
  const secondaryPage =
    pages.find((p) => p.id === secondaryPageId && p.id !== activePage.id) ??
    pages.find((p) => p.id !== activePage.id) ??
    pages[0]!;

  return (
    <div className="min-h-screen" data-theme={theme}>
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
              {pages.map((p) => (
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
                  {p.icon} {p.title}
                </button>
              ))}
              <button
                type="button"
                data-testid="toggle-split-view"
                className={`ml-1 rounded border px-2 py-0.5 cursor-pointer ${
                  splitView ? 'bg-blue-600 text-white border-blue-600' : 'opacity-75 hover:opacity-100'
                }`}
                style={splitView ? undefined : { borderColor: 'var(--yesson-border)' }}
                onClick={() => {
                  if (!splitView && secondaryPageId === activePage.id) {
                    const other = pages.find((p) => p.id !== activePage.id);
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
        splitView ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x" style={{ borderColor: 'var(--yesson-border)' }}>
            <div data-testid="split-pane-primary">
              <PageEditor
                key={activePage.id}
                pageId={activePage.id}
                pageTitle={activePage.title}
                onChangeTitle={(nextTitle) =>
                  setPages((prev) =>
                    prev.map((p) => (p.id === activePage.id ? { ...p, title: nextTitle } : p)),
                  )
                }
                ancestors={getAncestorsForPage(activePage.id)}
                pages={pages}
                onNavigatePage={(id) => {
                  if (pages.some((p) => p.id === id)) setActivePageId(id);
                }}
                onCreateChildPage={handleCreateChildPage}
                onMoveBlocksToPage={handleMoveBlocksToPage}
                ydoc={getYDocForPage(activePage.id)}
                syncedBlockRegistry={syncedRegistry}
                copiedSyncGroupId={copiedSyncGroupId}
                onCopyAndSync={setCopiedSyncGroupId}
                theme={theme}
                onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
                compact
                editorTestId="yesson-editor"
              />
            </div>
            <div data-testid="split-pane-secondary">
              <PageEditor
                key={secondaryPage.id}
                pageId={secondaryPage.id}
                pageTitle={secondaryPage.title}
                onChangeTitle={(nextTitle) =>
                  setPages((prev) =>
                    prev.map((p) => (p.id === secondaryPage.id ? { ...p, title: nextTitle } : p)),
                  )
                }
                ancestors={getAncestorsForPage(secondaryPage.id)}
                pages={pages}
                onNavigatePage={(id) => {
                  if (pages.some((p) => p.id === id)) setSecondaryPageId(id);
                }}
                onCreateChildPage={handleCreateChildPage}
                onMoveBlocksToPage={handleMoveBlocksToPage}
                ydoc={getYDocForPage(secondaryPage.id)}
                syncedBlockRegistry={syncedRegistry}
                copiedSyncGroupId={copiedSyncGroupId}
                onCopyAndSync={setCopiedSyncGroupId}
                theme={theme}
                onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
                compact
                editorTestId="yesson-editor-secondary"
              />
            </div>
          </div>
        ) : (
          <PageEditor
            key={activePage.id}
            pageId={activePage.id}
            pageTitle={activePage.title}
            onChangeTitle={(nextTitle) =>
              setPages((prev) =>
                prev.map((p) => (p.id === activePage.id ? { ...p, title: nextTitle } : p)),
              )
            }
            ancestors={getAncestorsForPage(activePage.id)}
            pages={pages}
            onNavigatePage={(id) => {
              if (pages.some((p) => p.id === id)) setActivePageId(id);
            }}
            onCreateChildPage={handleCreateChildPage}
            onMoveBlocksToPage={handleMoveBlocksToPage}
            ydoc={getYDocForPage(activePage.id)}
            syncedBlockRegistry={syncedRegistry}
            copiedSyncGroupId={copiedSyncGroupId}
            onCopyAndSync={setCopiedSyncGroupId}
            theme={theme}
            onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
          />
        )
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
