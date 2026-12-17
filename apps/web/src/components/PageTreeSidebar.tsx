import {
  ChevronDown,
  ChevronRight,
  Copy,
  FolderInput,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { WorkspacePageRecord } from '../types/page';
import { PageIconDisplay } from './PageIconDisplay';

export type PageDropPlacement = 'before' | 'inside' | 'after';

export interface PageTreeSidebarProps {
  pages: readonly WorkspacePageRecord[];
  activePageId: string;
  onSelectPage: (pageId: string) => void;
  onCreatePage: (parentId: string | null) => void;
  onToggleFavorite: (pageId: string) => void;
  onDuplicatePage: (pageId: string) => void;
  onMovePage: (
    pageId: string,
    targetParentId: string | null,
    targetSiblingId?: string | null,
    placement?: 'before' | 'after',
  ) => void;
  onTrashPage: (pageId: string) => void;
  onRestorePage: (pageId: string) => void;
  onPermanentDeletePage: (pageId: string) => void;
  moveModalPageId: string | null;
  onOpenMoveModal: (pageId: string | null) => void;
}

function getDescendantIds(
  pages: readonly WorkspacePageRecord[],
  rootId: string,
): Set<string> {
  const result = new Set<string>();
  const queue = [rootId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const p of pages) {
      if (p.parentId === cur && !result.has(p.id)) {
        result.add(p.id);
        queue.push(p.id);
      }
    }
  }
  return result;
}

export function PageTreeSidebar({
  pages,
  activePageId,
  onSelectPage,
  onCreatePage,
  onToggleFavorite,
  onDuplicatePage,
  onMovePage,
  onTrashPage,
  onRestorePage,
  onPermanentDeletePage,
  moveModalPageId,
  onOpenMoveModal,
}: PageTreeSidebarProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ 'page-1': true });
  const [favoritesOpen, setFavoritesOpen] = useState(true);
  const [menuPageId, setMenuPageId] = useState<string | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [trashQuery, setTrashQuery] = useState('');
  const [moveQuery, setMoveQuery] = useState('');

  // Drag-and-drop state
  const [draggedPageId, setDraggedPageId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    pageId: string;
    placement: PageDropPlacement;
  } | null>(null);

  const activePages = useMemo(
    () =>
      pages
        .filter((p) => p.deletedAt === null)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [pages],
  );

  const trashedPages = useMemo(
    () =>
      pages
        .filter((p) => p.deletedAt !== null)
        .sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? '')),
    [pages],
  );

  const favoritePages = useMemo(
    () => activePages.filter((p) => p.settings.isFavorite),
    [activePages],
  );

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, WorkspacePageRecord[]>();
    for (const p of activePages) {
      const key = p.parentId && activePages.some((x) => x.id === p.parentId) ? p.parentId : null;
      const list = map.get(key) ?? [];
      list.push(p);
      map.set(key, list);
    }
    return map;
  }, [activePages]);

  const toggleExpand = (pageId: string) => {
    setExpanded((prev) => ({ ...prev, [pageId]: !(prev[pageId] ?? true) }));
  };

  const handleDropOnRow = (targetPage: WorkspacePageRecord, placement: PageDropPlacement) => {
    if (!draggedPageId || draggedPageId === targetPage.id) return;
    const descendants = getDescendantIds(activePages, draggedPageId);
    if (descendants.has(targetPage.id)) return;

    if (placement === 'inside') {
      onMovePage(draggedPageId, targetPage.id);
      setExpanded((prev) => ({ ...prev, [targetPage.id]: true }));
    } else {
      onMovePage(draggedPageId, targetPage.parentId, targetPage.id, placement);
    }
    setDraggedPageId(null);
    setDropTarget(null);
  };

  const renderTreeNodes = (parentId: string | null, depth: number): React.ReactNode => {
    const nodes = childrenByParent.get(parentId) ?? [];
    return nodes.map((page) => {
      const childNodes = childrenByParent.get(page.id) ?? [];
      const hasChildren = childNodes.length > 0;
      const isExpanded = expanded[page.id] ?? true;
      const isActive = page.id === activePageId;
      const isDropHere = dropTarget?.pageId === page.id;

      return (
        <div key={page.id} data-testid={`tree-node-${page.id}`}>
          <div
            draggable
            data-testid={`tree-row-${page.id}`}
            onDragStart={(e) => {
              setDraggedPageId(page.id);
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', page.id);
            }}
            onDragOver={(e) => {
              if (!draggedPageId || draggedPageId === page.id) return;
              e.preventDefault();
              const rect = e.currentTarget.getBoundingClientRect();
              const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
              const placement: PageDropPlacement =
                relY < 0.28 ? 'before' : relY > 0.72 ? 'after' : 'inside';
              setDropTarget({ pageId: page.id, placement });
            }}
            onDragLeave={() => {
              if (dropTarget?.pageId === page.id) {
                setDropTarget(null);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dropTarget?.pageId === page.id) {
                handleDropOnRow(page, dropTarget.placement);
              }
            }}
            onDragEnd={() => {
              setDraggedPageId(null);
              setDropTarget(null);
            }}
            className={`group relative flex items-center gap-1 rounded-md py-1 pr-1.5 text-xs select-none cursor-pointer transition-colors ${
              isActive
                ? 'bg-blue-500/15 font-medium text-blue-600 dark:text-blue-400'
                : 'hover:bg-neutral-500/10'
            } ${
              isDropHere && dropTarget.placement === 'inside'
                ? 'ring-2 ring-blue-500 bg-blue-500/10'
                : ''
            }`}
            style={{ paddingLeft: `${8 + depth * 14}px` }}
            onClick={() => onSelectPage(page.id)}
          >
            {/* Top / Bottom drop line indicator */}
            {isDropHere && dropTarget.placement === 'before' && (
              <div className="pointer-events-none absolute left-2 right-2 top-0 h-0.5 bg-blue-500 rounded" />
            )}
            {isDropHere && dropTarget.placement === 'after' && (
              <div className="pointer-events-none absolute left-2 right-2 bottom-0 h-0.5 bg-blue-500 rounded" />
            )}

            <button
              type="button"
              data-testid={`tree-toggle-${page.id}`}
              aria-label={isExpanded ? 'Collapse' : 'Expand'}
              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-neutral-500/15 cursor-pointer ${
                hasChildren ? 'opacity-70' : 'opacity-25'
              }`}
              onClick={(e) => {
                e.stopPropagation();
                toggleExpand(page.id);
              }}
            >
              {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>

            <PageIconDisplay icon={page.icon} size="sm" />

            <span className="truncate flex-1" title={page.title || 'Untitled'}>
              {page.title || 'Untitled'}
            </span>

            {page.isLocked && (
              <span className="text-[10px] opacity-60" title="Locked">
                🔒
              </span>
            )}

            {/* Inline hover actions: More (...) and Create Child (+) */}
            <div
              className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                data-testid={`tree-more-${page.id}`}
                title="Page actions"
                className="flex h-5 w-5 items-center justify-center rounded hover:bg-neutral-500/20 cursor-pointer"
                onClick={() => setMenuPageId((prev) => (prev === page.id ? null : page.id))}
              >
                <MoreHorizontal size={13} />
              </button>
              <button
                type="button"
                data-testid={`tree-add-child-${page.id}`}
                title="Add a page inside"
                className="flex h-5 w-5 items-center justify-center rounded hover:bg-neutral-500/20 cursor-pointer"
                onClick={() => {
                  setExpanded((prev) => ({ ...prev, [page.id]: true }));
                  onCreatePage(page.id);
                }}
              >
                <Plus size={13} />
              </button>
            </div>

            {/* Per-page context menu */}
            {menuPageId === page.id && (
              <div
                data-testid={`tree-menu-${page.id}`}
                className="absolute right-1 top-7 z-50 w-44 rounded-lg border p-1 shadow-xl text-xs"
                style={{
                  backgroundColor: 'var(--yesson-bg-elevated)',
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  data-testid={`tree-action-favorite-${page.id}`}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
                  onClick={() => {
                    onToggleFavorite(page.id);
                    setMenuPageId(null);
                  }}
                >
                  <Star size={13} />
                  {page.settings.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
                </button>
                <button
                  type="button"
                  data-testid={`tree-action-duplicate-${page.id}`}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
                  onClick={() => {
                    onDuplicatePage(page.id);
                    setMenuPageId(null);
                  }}
                >
                  <Copy size={13} />
                  Duplicate
                </button>
                <button
                  type="button"
                  data-testid={`tree-action-move-${page.id}`}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
                  onClick={() => {
                    onOpenMoveModal(page.id);
                    setMenuPageId(null);
                  }}
                >
                  <FolderInput size={13} />
                  Move to…
                </button>
                <div className="my-1 border-t" style={{ borderColor: 'var(--yesson-border)' }} />
                <button
                  type="button"
                  data-testid={`tree-action-trash-${page.id}`}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
                  onClick={() => {
                    onTrashPage(page.id);
                    setMenuPageId(null);
                  }}
                >
                  <Trash2 size={13} />
                  Delete (Trash)
                </button>
              </div>
            )}
          </div>

          {hasChildren && isExpanded && (
            <div data-testid={`tree-children-${page.id}`}>
              {renderTreeNodes(page.id, depth + 1)}
            </div>
          )}
        </div>
      );
    });
  };

  // Valid targets for Move-To modal
  const moveSourcePage = moveModalPageId
    ? activePages.find((p) => p.id === moveModalPageId) ?? null
    : null;
  const moveCandidates = useMemo(() => {
    if (!moveSourcePage) return [];
    const forbidden = getDescendantIds(activePages, moveSourcePage.id);
    forbidden.add(moveSourcePage.id);
    const q = moveQuery.trim().toLowerCase();
    return activePages.filter(
      (p) => !forbidden.has(p.id) && (!q || p.title.toLowerCase().includes(q)),
    );
  }, [activePages, moveSourcePage, moveQuery]);

  const filteredTrash = useMemo(() => {
    const q = trashQuery.trim().toLowerCase();
    return trashedPages.filter((p) => !q || p.title.toLowerCase().includes(q));
  }, [trashedPages, trashQuery]);

  return (
    <>
      <aside
        data-testid="page-tree-sidebar"
        className="flex w-60 shrink-0 flex-col border-r text-xs"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
        onClick={() => setMenuPageId(null)}
      >
        <div className="flex-1 overflow-y-auto px-2 py-3 space-y-4">
          {/* Favorites Section */}
          {favoritePages.length > 0 && (
            <section data-testid="favorites-section">
              <button
                type="button"
                className="mb-1 flex w-full items-center gap-1 px-2 text-[11px] font-semibold uppercase tracking-wider opacity-60 hover:opacity-100 cursor-pointer"
                onClick={() => setFavoritesOpen((v) => !v)}
              >
                {favoritesOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                Favorites
              </button>
              {favoritesOpen && (
                <div className="space-y-0.5">
                  {favoritePages.map((fav) => (
                    <button
                      key={`fav-${fav.id}`}
                      type="button"
                      data-testid={`favorite-item-${fav.id}`}
                      className={`flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left cursor-pointer ${
                        fav.id === activePageId
                          ? 'bg-blue-500/15 font-medium text-blue-600 dark:text-blue-400'
                          : 'hover:bg-neutral-500/10'
                      }`}
                      onClick={() => onSelectPage(fav.id)}
                    >
                      <PageIconDisplay icon={fav.icon} size="sm" />
                      <span className="truncate flex-1">{fav.title || 'Untitled'}</span>
                      <Star size={11} className="shrink-0 fill-amber-400 text-amber-400" />
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Main Nested Page Tree */}
          <section data-testid="pages-tree-section">
            <div className="mb-1 flex items-center justify-between px-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider opacity-60">
                Pages
              </span>
              <button
                type="button"
                data-testid="tree-new-root-page"
                title="New page"
                className="flex h-5 w-5 items-center justify-center rounded opacity-70 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
                onClick={() => onCreatePage(null)}
              >
                <Plus size={13} />
              </button>
            </div>
            <div className="space-y-0.5">{renderTreeNodes(null, 0)}</div>
          </section>
        </div>

        {/* Bottom Trash Utility */}
        <div
          className="border-t p-2"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <button
            type="button"
            data-testid="open-trash-btn"
            className="flex w-full items-center justify-between rounded-md px-2 py-1.5 hover:bg-neutral-500/10 cursor-pointer"
            onClick={() => setTrashOpen(true)}
          >
            <span className="flex items-center gap-2">
              <Trash2 size={14} className="opacity-70" />
              Trash
            </span>
            {trashedPages.length > 0 && (
              <span
                data-testid="trash-count-badge"
                className="rounded-full bg-neutral-500/20 px-1.5 py-0.5 text-[10px] font-mono"
              >
                {trashedPages.length}
              </span>
            )}
          </button>
        </div>
      </aside>

      {/* Move-To Modal */}
      {moveSourcePage && (
        <div
          data-testid="move-to-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => onOpenMoveModal(null)}
        >
          <div
            className="w-full max-w-md rounded-xl border p-4 shadow-2xl space-y-3"
            style={{
              backgroundColor: 'var(--yesson-bg-elevated)',
              borderColor: 'var(--yesson-border)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                Move &ldquo;{moveSourcePage.title || 'Untitled'}&rdquo; to…
              </h3>
              <button
                type="button"
                className="rounded p-1 hover:bg-neutral-500/15 cursor-pointer"
                onClick={() => onOpenMoveModal(null)}
              >
                <X size={15} />
              </button>
            </div>

            <div className="relative">
              <Search size={14} className="absolute left-2.5 top-2.5 opacity-50" />
              <input
                type="text"
                data-testid="move-to-search"
                value={moveQuery}
                onChange={(e) => setMoveQuery(e.target.value)}
                placeholder="Search destination page…"
                className="w-full rounded-md border bg-transparent py-1.5 pl-8 pr-3 text-xs outline-none focus:border-blue-500"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </div>

            <div className="max-h-60 overflow-y-auto space-y-0.5">
              <button
                type="button"
                data-testid="move-target-root"
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-neutral-500/10 cursor-pointer"
                onClick={() => {
                  onMovePage(moveSourcePage.id, null);
                  onOpenMoveModal(null);
                  setMoveQuery('');
                }}
              >
                <span>🏠</span>
                <span className="font-medium">Workspace Root</span>
              </button>
              {moveCandidates.map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  data-testid={`move-target-${cand.id}`}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-neutral-500/10 cursor-pointer"
                  onClick={() => {
                    onMovePage(moveSourcePage.id, cand.id);
                    setExpanded((prev) => ({ ...prev, [cand.id]: true }));
                    onOpenMoveModal(null);
                    setMoveQuery('');
                  }}
                >
                  <PageIconDisplay icon={cand.icon} size="sm" />
                  <span className="truncate">{cand.title || 'Untitled'}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Trash Modal (Search, Restore, Permanent Delete) */}
      {trashOpen && (
        <div
          data-testid="trash-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setTrashOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl border p-4 shadow-2xl space-y-3"
            style={{
              backgroundColor: 'var(--yesson-bg-elevated)',
              borderColor: 'var(--yesson-border)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Trash2 size={15} />
                Trash ({trashedPages.length})
              </h3>
              <button
                type="button"
                data-testid="close-trash-modal"
                className="rounded p-1 hover:bg-neutral-500/15 cursor-pointer"
                onClick={() => setTrashOpen(false)}
              >
                <X size={15} />
              </button>
            </div>

            <div className="relative">
              <Search size={14} className="absolute left-2.5 top-2.5 opacity-50" />
              <input
                type="text"
                data-testid="trash-search-input"
                value={trashQuery}
                onChange={(e) => setTrashQuery(e.target.value)}
                placeholder="Search pages in Trash…"
                className="w-full rounded-md border bg-transparent py-1.5 pl-8 pr-3 text-xs outline-none focus:border-blue-500"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </div>

            <div className="max-h-72 overflow-y-auto space-y-1">
              {filteredTrash.length === 0 ? (
                <p className="py-8 text-center text-xs opacity-60">
                  {trashedPages.length === 0 ? 'Trash is empty.' : 'No matching pages in Trash.'}
                </p>
              ) : (
                filteredTrash.map((item) => (
                  <div
                    key={item.id}
                    data-testid={`trash-item-${item.id}`}
                    className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <PageIconDisplay icon={item.icon} size="sm" />
                      <span className="truncate font-medium">{item.title || 'Untitled'}</span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        data-testid={`trash-restore-${item.id}`}
                        className="flex items-center gap-1 rounded border px-2 py-1 hover:bg-neutral-500/10 cursor-pointer"
                        style={{ borderColor: 'var(--yesson-border)' }}
                        onClick={() => onRestorePage(item.id)}
                      >
                        <RotateCcw size={12} />
                        Restore
                      </button>
                      <button
                        type="button"
                        data-testid={`trash-delete-permanent-${item.id}`}
                        className="flex items-center gap-1 rounded border border-red-400/50 px-2 py-1 text-red-600 dark:text-red-400 hover:bg-red-500/15 cursor-pointer"
                        onClick={() => onPermanentDeletePage(item.id)}
                      >
                        <Trash2 size={12} />
                        Delete permanently
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
