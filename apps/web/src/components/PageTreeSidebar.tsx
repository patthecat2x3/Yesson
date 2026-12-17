import { Kbd, type PeekMode } from '@yesson/ui';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  ChevronsUpDown,
  Copy,
  FolderInput,
  Globe,
  Home,
  Inbox,
  Keyboard,
  LayoutTemplate,
  Lock,
  LogOut,
  MoreHorizontal,
  Network,
  PanelRight,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Shield,
  Square,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PageSection, WorkspacePageRecord } from '../types/page';
import type {
  ShellPrimaryView,
  TeamspaceRecord,
  TeamspaceVisibility,
  WorkspaceRecord,
} from '../types/workspace';
import { PageIconDisplay } from './PageIconDisplay';

export type PageDropPlacement = 'before' | 'inside' | 'after';

export interface PageTreeSidebarProps {
  workspaces: readonly WorkspaceRecord[];
  activeWorkspaceId: string;
  onSelectWorkspace: (workspaceId: string) => void;
  onCreateWorkspace: (name: string) => void;
  teamspaces: readonly TeamspaceRecord[];
  pages: readonly WorkspacePageRecord[];
  activeView: ShellPrimaryView;
  activePageId: string;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  hoverPeekOpen: boolean;
  onHoverPeekChange: (open: boolean) => void;
  onResizeSidebar: (width: number) => void;
  onToggleCollapse: () => void;
  onSelectPrimaryView: (view: ShellPrimaryView) => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onOpenTemplates: () => void;
  onOpenShortcuts: () => void;
  onSelectPage: (pageId: string) => void;
  onOpenPageInPeek: (pageId: string, mode: Exclude<PeekMode, 'full'>) => void;
  onCreatePage: (
    parentId: string | null,
    options?: { section?: PageSection; teamspaceId?: string | null },
  ) => void;
  onToggleFavorite: (pageId: string) => void;
  onDuplicatePage: (pageId: string) => void;
  onMovePage: (
    pageId: string,
    targetParentId: string | null,
    targetSiblingId?: string | null,
    placement?: 'before' | 'after',
    destination?: { section: PageSection; teamspaceId: string | null },
  ) => void;
  onTrashPage: (pageId: string) => void;
  onRestorePage: (pageId: string) => void;
  onPermanentDeletePage: (pageId: string) => void;
  onCreateTeamspace: (input: {
    name: string;
    icon: string;
    description: string;
    visibility: TeamspaceVisibility;
  }) => void;
  onUpdateTeamspace: (
    teamspaceId: string,
    patch: {
      name?: string;
      icon?: string;
      description?: string;
      visibility?: TeamspaceVisibility;
    },
  ) => void;
  onArchiveTeamspace: (teamspaceId: string) => void;
  onRestoreTeamspace: (teamspaceId: string) => void;
  moveModalPageId: string | null;
  onOpenMoveModal: (pageId: string | null) => void;
  trashOpen: boolean;
  onTrashOpenChange: (open: boolean) => void;
  teamspaceModalOpen: boolean;
  onTeamspaceModalOpenChange: (open: boolean) => void;
  inboxUnreadCount?: number;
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
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  onCreateWorkspace,
  teamspaces,
  pages,
  activeView,
  activePageId,
  sidebarWidth,
  sidebarCollapsed,
  hoverPeekOpen,
  onHoverPeekChange,
  onResizeSidebar,
  onToggleCollapse,
  onSelectPrimaryView,
  onOpenSearch,
  onOpenSettings,
  onOpenTemplates,
  onOpenShortcuts,
  onSelectPage,
  onOpenPageInPeek,
  onCreatePage,
  onToggleFavorite,
  onDuplicatePage,
  onMovePage,
  onTrashPage,
  onRestorePage,
  onPermanentDeletePage,
  onCreateTeamspace,
  onUpdateTeamspace,
  onArchiveTeamspace,
  onRestoreTeamspace,
  moveModalPageId,
  onOpenMoveModal,
  trashOpen,
  onTrashOpenChange,
  teamspaceModalOpen,
  onTeamspaceModalOpenChange,
  inboxUnreadCount = 0,
}: PageTreeSidebarProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ 'page-1': true });
  const [favoritesOpen, setFavoritesOpen] = useState(true);
  const [teamspacesOpen, setTeamspacesOpen] = useState(true);
  const [expandedTeamspaces, setExpandedTeamspaces] = useState<Record<string, boolean>>({});
  const [showArchivedTeamspaces, setShowArchivedTeamspaces] = useState(false);
  const [teamspaceMenuId, setTeamspaceMenuId] = useState<string | null>(null);
  const [editingTeamspaceId, setEditingTeamspaceId] = useState<string | null>(null);
  const [tsName, setTsName] = useState('');
  const [tsIcon, setTsIcon] = useState('🏛️');
  const [tsDescription, setTsDescription] = useState('');
  const [tsVisibility, setTsVisibility] = useState<TeamspaceVisibility>('open');
  const [sharedOpen, setSharedOpen] = useState(true);
  const [privateOpen, setPrivateOpen] = useState(true);

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [signOutToast, setSignOutToast] = useState(false);

  const [menuPageId, setMenuPageId] = useState<string | null>(null);
  const [trashQuery, setTrashQuery] = useState('');
  const [moveQuery, setMoveQuery] = useState('');
  const [resizing, setResizing] = useState(false);

  const hoverCloseTimerRef = useRef<number | null>(null);

  // Drag-and-drop state
  const [draggedPageId, setDraggedPageId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    pageId: string;
    placement: PageDropPlacement;
  } | null>(null);
  const [dropSectionZone, setDropSectionZone] = useState<string | null>(null);

  const activeWorkspace =
    workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0]!;

  const workspacePages = useMemo(
    () =>
      pages.filter((p) => (p.workspaceId ?? activeWorkspaceId) === activeWorkspaceId),
    [pages, activeWorkspaceId],
  );

  const activePages = useMemo(
    () =>
      workspacePages
        .filter((p) => p.deletedAt === null)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [workspacePages],
  );

  const trashedPages = useMemo(
    () =>
      workspacePages
        .filter((p) => p.deletedAt !== null)
        .sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? '')),
    [workspacePages],
  );

  const favoritePages = useMemo(
    () => activePages.filter((p) => p.settings.isFavorite),
    [activePages],
  );

  const sharedPages = useMemo(
    () => activePages.filter((p) => p.section === 'shared'),
    [activePages],
  );

  const privatePages = useMemo(
    () => activePages.filter((p) => (p.section ?? 'private') === 'private'),
    [activePages],
  );

  const teamspacePagesMap = useMemo(() => {
    const map = new Map<string, WorkspacePageRecord[]>();
    for (const p of activePages) {
      if (p.section === 'teamspace' && p.teamspaceId) {
        const list = map.get(p.teamspaceId) ?? [];
        list.push(p);
        map.set(p.teamspaceId, list);
      }
    }
    return map;
  }, [activePages]);

  const workspaceTeamspaces = useMemo(
    () => teamspaces.filter((t) => t.workspaceId === activeWorkspaceId && t.archivedAt === null),
    [teamspaces, activeWorkspaceId],
  );

  const archivedTeamspaces = useMemo(
    () => teamspaces.filter((t) => t.workspaceId === activeWorkspaceId && t.archivedAt !== null),
    [teamspaces, activeWorkspaceId],
  );

  const openCreateTeamspaceModal = () => {
    setEditingTeamspaceId(null);
    setTsName('');
    setTsIcon('🚀');
    setTsDescription('');
    setTsVisibility('open');
    onTeamspaceModalOpenChange(true);
  };

  const openEditTeamspaceModal = (ts: TeamspaceRecord) => {
    setEditingTeamspaceId(ts.id);
    setTsName(ts.name);
    setTsIcon(ts.icon);
    setTsDescription(ts.description);
    setTsVisibility(ts.visibility);
    setTeamspaceMenuId(null);
    onTeamspaceModalOpenChange(true);
  };

  const handleSubmitTeamspace = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = tsName.trim();
    if (!trimmed) return;
    if (editingTeamspaceId) {
      onUpdateTeamspace(editingTeamspaceId, {
        name: trimmed,
        icon: tsIcon.trim() || '🏛️',
        description: tsDescription.trim(),
        visibility: tsVisibility,
      });
    } else {
      onCreateTeamspace({
        name: trimmed,
        icon: tsIcon.trim() || '🏛️',
        description: tsDescription.trim(),
        visibility: tsVisibility,
      });
    }
    onTeamspaceModalOpenChange(false);
  };

  useEffect(() => {
    return () => {
      if (hoverCloseTimerRef.current !== null) {
        window.clearTimeout(hoverCloseTimerRef.current);
      }
    };
  }, []);

  const scheduleHoverClose = () => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
    }
    hoverCloseTimerRef.current = window.setTimeout(() => {
      onHoverPeekChange(false);
    }, 180);
  };

  const cancelHoverClose = () => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setResizing(true);
    const startX = e.clientX;
    const startWidth = sidebarWidth;

    const onMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX;
      onResizeSidebar(startWidth + delta);
    };
    const onUp = () => {
      setResizing(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const buildChildrenMap = (subset: readonly WorkspacePageRecord[]) => {
    const map = new Map<string | null, WorkspacePageRecord[]>();
    const ids = new Set(subset.map((p) => p.id));
    for (const p of subset) {
      const key = p.parentId && ids.has(p.parentId) ? p.parentId : null;
      const list = map.get(key) ?? [];
      list.push(p);
      map.set(key, list);
    }
    return map;
  };

  const privateChildrenByParent = useMemo(
    () => buildChildrenMap(privatePages),
    [privatePages],
  );

  const sharedChildrenByParent = useMemo(
    () => buildChildrenMap(sharedPages),
    [sharedPages],
  );

  const toggleExpand = (pageId: string) => {
    setExpanded((prev) => ({ ...prev, [pageId]: !(prev[pageId] ?? true) }));
  };

  const handleDropOnRow = (targetPage: WorkspacePageRecord, placement: PageDropPlacement) => {
    if (!draggedPageId || draggedPageId === targetPage.id) return;
    const descendants = getDescendantIds(activePages, draggedPageId);
    if (descendants.has(targetPage.id)) return;

    const destination = {
      section: targetPage.section ?? 'private',
      teamspaceId: targetPage.teamspaceId ?? null,
    };

    if (placement === 'inside') {
      onMovePage(draggedPageId, targetPage.id, undefined, undefined, destination);
      setExpanded((prev) => ({ ...prev, [targetPage.id]: true }));
    } else {
      onMovePage(draggedPageId, targetPage.parentId, targetPage.id, placement, destination);
    }
    setDraggedPageId(null);
    setDropTarget(null);
    setDropSectionZone(null);
  };

  const handleDropOnTeamspace = (e: React.DragEvent, teamspaceId: string) => {
    e.preventDefault();
    e.stopPropagation();
    const movingId = draggedPageId || e.dataTransfer.getData('text/plain');
    if (movingId) {
      onMovePage(movingId, null, undefined, undefined, {
        section: 'teamspace',
        teamspaceId,
      });
      setExpandedTeamspaces((prev) => ({ ...prev, [teamspaceId]: true }));
    }
    setDraggedPageId(null);
    setDropTarget(null);
    setDropSectionZone(null);
  };

  const handleDropOnPrivate = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const movingId = draggedPageId || e.dataTransfer.getData('text/plain');
    if (movingId) {
      onMovePage(movingId, null, undefined, undefined, {
        section: 'private',
        teamspaceId: null,
      });
      setPrivateOpen(true);
    }
    setDraggedPageId(null);
    setDropTarget(null);
    setDropSectionZone(null);
  };

  const renderTreeNodes = (
    childrenMap: Map<string | null, WorkspacePageRecord[]>,
    parentId: string | null,
    depth: number,
  ): React.ReactNode => {
    const nodes = childrenMap.get(parentId) ?? [];
    return nodes.map((page) => {
      const childNodes = childrenMap.get(page.id) ?? [];
      const hasChildren = childNodes.length > 0;
      const isExpanded = expanded[page.id] ?? true;
      const isActive = activeView === 'page' && page.id === activePageId;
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
            className={`group relative flex items-center gap-1 rounded-md py-1 pr-1.5 text-[13px] select-none cursor-pointer transition-colors ${
              isActive
                ? 'font-medium'
                : 'opacity-85 hover:opacity-100'
            } ${
              isDropHere && dropTarget.placement === 'inside'
                ? 'ring-2 ring-blue-500 bg-blue-500/10'
                : ''
            }`}
            style={{
              paddingLeft: `${8 + depth * 14}px`,
              backgroundColor: isActive ? 'var(--yesson-bg-active)' : undefined,
            }}
            onClick={(e) => {
              if (e.altKey) {
                onOpenPageInPeek(page.id, 'side');
              } else {
                onSelectPage(page.id);
              }
            }}
          >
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
                  onCreatePage(page.id, {
                    section: page.section ?? 'private',
                    teamspaceId: page.teamspaceId ?? null,
                  });
                }}
              >
                <Plus size={13} />
              </button>
            </div>

            {/* Per-page context menu */}
            {menuPageId === page.id && (
              <div
                data-testid={`tree-menu-${page.id}`}
                className="absolute right-1 top-7 z-50 w-48 rounded-lg border p-1 shadow-xl text-xs"
                style={{
                  backgroundColor: 'var(--yesson-bg-elevated)',
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                  boxShadow: 'var(--yesson-shadow-popover)',
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  data-testid={`tree-action-side-peek-${page.id}`}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
                  onClick={() => {
                    onOpenPageInPeek(page.id, 'side');
                    setMenuPageId(null);
                  }}
                >
                  <PanelRight size={13} />
                  Open in Side Peek
                </button>
                <button
                  type="button"
                  data-testid={`tree-action-center-peek-${page.id}`}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
                  onClick={() => {
                    onOpenPageInPeek(page.id, 'center');
                    setMenuPageId(null);
                  }}
                >
                  <Square size={13} />
                  Open in Center Peek
                </button>
                <div className="my-1 border-t" style={{ borderColor: 'var(--yesson-border)' }} />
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
              {renderTreeNodes(childrenMap, page.id, depth + 1)}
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

  const handleSubmitNewWorkspace = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newWorkspaceName.trim();
    if (!trimmed) return;
    onCreateWorkspace(trimmed);
    setNewWorkspaceName('');
    setCreatingWorkspace(false);
    setSwitcherOpen(false);
  };

  const sidebarContent = (isFloatingPeek: boolean) => (
    <div
      className="flex h-full flex-col select-none"
      onClick={() => {
        setMenuPageId(null);
        setSwitcherOpen(false);
      }}
    >
      {/* Workspace Switcher Header */}
      <div
        className="relative flex items-center justify-between gap-1 px-2.5 py-2"
        style={{ minHeight: 'var(--yesson-topbar-height)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          data-testid={isFloatingPeek ? 'hover-peek-workspace-switcher' : 'workspace-switcher-btn'}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left text-[13px] font-medium hover:bg-neutral-500/10 cursor-pointer"
          onClick={() => setSwitcherOpen((v) => !v)}
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-neutral-500/15 text-xs">
            {activeWorkspace.icon}
          </span>
          <span className="truncate flex-1">{activeWorkspace.name}</span>
          <ChevronsUpDown size={13} className="shrink-0 opacity-55" />
        </button>

        <button
          type="button"
          data-testid={isFloatingPeek ? 'sidebar-pin-btn' : 'sidebar-collapse-btn'}
          title={isFloatingPeek ? 'Pin sidebar open (Ctrl+\\)' : 'Collapse sidebar (Ctrl+\\)'}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-neutral-500/15 opacity-65 hover:opacity-100 cursor-pointer"
          onClick={() => {
            onToggleCollapse();
            if (isFloatingPeek) {
              onHoverPeekChange(false);
            }
          }}
        >
          <ChevronsLeft size={15} className={isFloatingPeek ? 'rotate-180' : undefined} />
        </button>

        {/* Workspace Switcher Popover (Zero AI / Zero Billing) */}
        {switcherOpen && (
          <div
            data-testid="workspace-switcher-popover"
            className="absolute left-2 top-11 z-50 w-64 rounded-xl border p-2 text-xs space-y-2"
            style={{
              backgroundColor: 'var(--yesson-bg-elevated)',
              borderColor: 'var(--yesson-border)',
              boxShadow: 'var(--yesson-shadow-popover)',
            }}
          >
            <div className="px-1.5 text-[10px] font-semibold uppercase tracking-wider opacity-55">
              Workspaces
            </div>
            <div className="space-y-0.5">
              {workspaces.map((ws) => (
                <button
                  key={ws.id}
                  type="button"
                  data-testid={`workspace-item-${ws.id}`}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
                  onClick={() => {
                    onSelectWorkspace(ws.id);
                    setSwitcherOpen(false);
                  }}
                >
                  <span className="flex h-5 w-5 items-center justify-center rounded bg-neutral-500/15 text-xs">
                    {ws.icon}
                  </span>
                  <span className="truncate flex-1 font-medium">{ws.name}</span>
                  {ws.id === activeWorkspaceId && <Check size={13} className="text-blue-500" />}
                </button>
              ))}
            </div>

            {creatingWorkspace ? (
              <form onSubmit={handleSubmitNewWorkspace} className="space-y-1.5 px-1 pt-1">
                <input
                  type="text"
                  data-testid="new-workspace-input"
                  value={newWorkspaceName}
                  onChange={(e) => setNewWorkspaceName(e.target.value)}
                  placeholder="Workspace name…"
                  autoFocus
                  className="w-full rounded-md border bg-transparent px-2 py-1 text-xs outline-none focus:border-blue-500"
                  style={{ borderColor: 'var(--yesson-border)' }}
                />
                <div className="flex items-center justify-end gap-1">
                  <button
                    type="button"
                    className="rounded px-2 py-1 opacity-70 hover:bg-neutral-500/10 cursor-pointer"
                    onClick={() => setCreatingWorkspace(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    data-testid="new-workspace-submit"
                    className="rounded bg-blue-600 px-2 py-1 text-white hover:bg-blue-700 cursor-pointer"
                  >
                    Create
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                data-testid="create-workspace-btn"
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
                onClick={() => setCreatingWorkspace(true)}
              >
                <Plus size={13} />
                Create workspace
              </button>
            )}

            <div className="border-t pt-1.5 space-y-0.5" style={{ borderColor: 'var(--yesson-border)' }}>
              <button
                type="button"
                data-testid="switcher-settings-btn"
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
                onClick={() => {
                  setSwitcherOpen(false);
                  onOpenSettings();
                }}
              >
                <Settings size={13} />
                Workspace &amp; user settings
              </button>
              <button
                type="button"
                data-testid="switcher-signout-btn"
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left opacity-75 hover:bg-neutral-500/10 hover:opacity-100 cursor-pointer"
                onClick={() => {
                  setSignOutToast(true);
                  setSwitcherOpen(false);
                  window.setTimeout(() => setSignOutToast(false), 2200);
                }}
              >
                <LogOut size={13} />
                Sign out
              </button>
            </div>
          </div>
        )}
      </div>

      {signOutToast && (
        <div className="mx-2 mb-1 rounded-md border px-2 py-1 text-[11px] opacity-80" style={{ borderColor: 'var(--yesson-border)' }}>
          Local single-user session (multi-user auth arrives in MS-04).
        </div>
      )}

      {/* Primary Utility Links: Search, Home, Inbox, Graph [EXTRA] */}
      <div className="px-2 pb-2 space-y-0.5 text-[13px]" data-testid={isFloatingPeek ? undefined : 'sidebar-primary-nav'}>
        <button
          type="button"
          data-testid={isFloatingPeek ? undefined : 'sidebar-nav-search'}
          className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left opacity-85 hover:bg-neutral-500/10 hover:opacity-100 cursor-pointer"
          onClick={onOpenSearch}
        >
          <span className="flex items-center gap-2">
            <Search size={14} className="opacity-70" />
            Search
          </span>
          <Kbd>Ctrl+K</Kbd>
        </button>

        <button
          type="button"
          data-testid={isFloatingPeek ? undefined : 'sidebar-nav-home'}
          className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left cursor-pointer ${
            activeView === 'home' ? 'font-medium' : 'opacity-85 hover:bg-neutral-500/10 hover:opacity-100'
          }`}
          style={{ backgroundColor: activeView === 'home' ? 'var(--yesson-bg-active)' : undefined }}
          onClick={() => onSelectPrimaryView('home')}
        >
          <Home size={14} className="opacity-70" />
          Home
        </button>

        <button
          type="button"
          data-testid={isFloatingPeek ? undefined : 'sidebar-nav-inbox'}
          className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left cursor-pointer ${
            activeView === 'inbox' ? 'font-medium' : 'opacity-85 hover:bg-neutral-500/10 hover:opacity-100'
          }`}
          style={{ backgroundColor: activeView === 'inbox' ? 'var(--yesson-bg-active)' : undefined }}
          onClick={() => onSelectPrimaryView('inbox')}
        >
          <Inbox size={14} className="opacity-70" />
          <span className="flex-1">Inbox</span>
          {inboxUnreadCount > 0 && (
            <span
              data-testid={isFloatingPeek ? undefined : 'sidebar-inbox-badge'}
              className="rounded-full bg-blue-600 px-1.5 py-0.2 text-[10px] font-semibold text-white"
            >
              {inboxUnreadCount}
            </span>
          )}
        </button>

        <button
          type="button"
          data-testid={isFloatingPeek ? undefined : 'sidebar-nav-graph'}
          className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left cursor-pointer ${
            activeView === 'graph' ? 'font-medium' : 'opacity-85 hover:bg-neutral-500/10 hover:opacity-100'
          }`}
          style={{ backgroundColor: activeView === 'graph' ? 'var(--yesson-bg-active)' : undefined }}
          onClick={() => onSelectPrimaryView('graph')}
        >
          <span className="flex items-center gap-2">
            <Network size={14} className="opacity-70" />
            Graph
          </span>
          <span className="rounded px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide opacity-55 border" style={{ borderColor: 'var(--yesson-border)' }}>
            Extra
          </span>
        </button>
      </div>

      {/* Scrollable Collapsible Sections: Favorites, Teamspaces, Shared, Private */}
      <div className="flex-1 overflow-y-auto px-2 py-1 space-y-3">
        {/* Favorites Section */}
        {favoritePages.length > 0 && (
          <section data-testid={isFloatingPeek ? undefined : 'favorites-section'}>
            <button
              type="button"
              data-testid={isFloatingPeek ? undefined : 'section-toggle-favorites'}
              className="mb-1 flex w-full items-center gap-1 px-2 text-[11px] font-semibold uppercase tracking-wider opacity-55 hover:opacity-100 cursor-pointer"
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
                    data-testid={isFloatingPeek ? undefined : `favorite-item-${fav.id}`}
                    className={`flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[13px] cursor-pointer ${
                      activeView === 'page' && fav.id === activePageId
                        ? 'font-medium'
                        : 'opacity-85 hover:bg-neutral-500/10 hover:opacity-100'
                    }`}
                    style={{
                      backgroundColor:
                        activeView === 'page' && fav.id === activePageId
                          ? 'var(--yesson-bg-active)'
                          : undefined,
                    }}
                    onClick={(e) => {
                      if (e.altKey) onOpenPageInPeek(fav.id, 'side');
                      else onSelectPage(fav.id);
                    }}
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

        {/* Teamspaces Section */}
        <section data-testid={isFloatingPeek ? undefined : 'teamspaces-section'}>
          <div className="mb-1 flex items-center justify-between px-2">
            <button
              type="button"
              data-testid={isFloatingPeek ? undefined : 'section-toggle-teamspaces'}
              className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider opacity-55 hover:opacity-100 cursor-pointer"
              onClick={() => setTeamspacesOpen((v) => !v)}
            >
              {teamspacesOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              Teamspaces
            </button>
            <button
              type="button"
              data-testid={isFloatingPeek ? undefined : 'create-teamspace-btn'}
              title="New teamspace"
              className="flex h-5 w-5 items-center justify-center rounded opacity-70 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
              onClick={openCreateTeamspaceModal}
            >
              <Plus size={13} />
            </button>
          </div>
          {teamspacesOpen && (
            <div className="space-y-1">
              {workspaceTeamspaces.map((ts) => {
                const tsPages = teamspacePagesMap.get(ts.id) ?? [];
                const tsOpen = expandedTeamspaces[ts.id] ?? true;
                const tsChildrenMap = buildChildrenMap(tsPages);
                const isDropHere = dropSectionZone === `ts:${ts.id}`;
                const VisibilityIcon =
                  ts.visibility === 'private'
                    ? Shield
                    : ts.visibility === 'closed'
                      ? Lock
                      : Globe;
                return (
                  <div
                    key={ts.id}
                    data-testid={isFloatingPeek ? undefined : `teamspace-${ts.id}`}
                    data-visibility={ts.visibility}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDropSectionZone(`ts:${ts.id}`);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setDropSectionZone((cur) => (cur === `ts:${ts.id}` ? null : cur));
                      }
                    }}
                    onDrop={(e) => handleDropOnTeamspace(e, ts.id)}
                    className={`relative rounded-md transition-colors ${
                      isDropHere ? 'ring-2 ring-blue-500 bg-blue-500/10' : ''
                    }`}
                  >
                    <div
                      data-testid={isFloatingPeek ? undefined : `teamspace-dropzone-${ts.id}`}
                      className="group flex items-center gap-1 rounded-md px-2 py-1 text-[13px] hover:bg-neutral-500/10"
                    >
                      <button
                        type="button"
                        className="flex h-4 w-4 items-center justify-center rounded opacity-65 cursor-pointer"
                        onClick={() =>
                          setExpandedTeamspaces((prev) => ({ ...prev, [ts.id]: !tsOpen }))
                        }
                      >
                        {tsOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      </button>
                      <span className="text-xs">{ts.icon}</span>
                      <span className="truncate flex-1 font-medium">{ts.name}</span>
                      <span
                        title={`Visibility: ${ts.visibility}`}
                        className="opacity-45 shrink-0"
                        data-testid={isFloatingPeek ? undefined : `teamspace-visibility-badge-${ts.id}`}
                      >
                        <VisibilityIcon size={11} />
                      </span>
                      <button
                        type="button"
                        data-testid={isFloatingPeek ? undefined : `teamspace-menu-btn-${ts.id}`}
                        title={`Manage ${ts.name}`}
                        className="flex h-5 w-5 items-center justify-center rounded opacity-0 group-hover:opacity-100 hover:bg-neutral-500/20 cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation();
                          setTeamspaceMenuId((cur) => (cur === ts.id ? null : ts.id));
                        }}
                      >
                        <MoreHorizontal size={13} />
                      </button>
                      <button
                        type="button"
                        data-testid={isFloatingPeek ? undefined : `teamspace-add-page-${ts.id}`}
                        title={`Add page to ${ts.name}`}
                        className="flex h-5 w-5 items-center justify-center rounded opacity-0 group-hover:opacity-100 hover:bg-neutral-500/20 cursor-pointer"
                        onClick={() =>
                          onCreatePage(null, { section: 'teamspace', teamspaceId: ts.id })
                        }
                      >
                        <Plus size={13} />
                      </button>
                    </div>

                    {teamspaceMenuId === ts.id && !isFloatingPeek && (
                      <div
                        data-testid={`teamspace-menu-${ts.id}`}
                        className="absolute right-1 top-7 z-40 w-44 rounded-lg border p-1 text-xs shadow-xl"
                        style={{
                          backgroundColor: 'var(--yesson-bg-elevated)',
                          borderColor: 'var(--yesson-border)',
                        }}
                      >
                        <button
                          type="button"
                          data-testid={`teamspace-edit-${ts.id}`}
                          className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
                          onClick={() => openEditTeamspaceModal(ts)}
                        >
                          <Pencil size={12} />
                          Rename &amp; settings
                        </button>
                        <button
                          type="button"
                          data-testid={`teamspace-archive-${ts.id}`}
                          className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 cursor-pointer"
                          onClick={() => {
                            onArchiveTeamspace(ts.id);
                            setTeamspaceMenuId(null);
                          }}
                        >
                          <Archive size={12} />
                          Archive teamspace
                        </button>
                      </div>
                    )}

                    {tsOpen && (
                      <div className="pl-2">
                        {tsPages.length === 0 ? (
                          <p className="px-4 py-1 text-[11px] opacity-45">
                            Drop pages here or click +
                          </p>
                        ) : (
                          renderTreeNodes(tsChildrenMap, null, 0)
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {archivedTeamspaces.length > 0 && !isFloatingPeek && (
                <div className="pt-1">
                  <button
                    type="button"
                    data-testid="toggle-archived-teamspaces"
                    className="flex w-full items-center gap-1 px-2 py-0.5 text-[11px] opacity-55 hover:opacity-100 cursor-pointer"
                    onClick={() => setShowArchivedTeamspaces((v) => !v)}
                  >
                    {showArchivedTeamspaces ? (
                      <ChevronDown size={11} />
                    ) : (
                      <ChevronRight size={11} />
                    )}
                    Archived ({archivedTeamspaces.length})
                  </button>
                  {showArchivedTeamspaces && (
                    <div className="mt-0.5 space-y-0.5 pl-2">
                      {archivedTeamspaces.map((ts) => (
                        <div
                          key={ts.id}
                          data-testid={`archived-teamspace-${ts.id}`}
                          className="flex items-center justify-between gap-1 rounded px-2 py-1 text-[12px] opacity-65"
                        >
                          <span className="truncate">
                            {ts.icon} {ts.name}
                          </span>
                          <button
                            type="button"
                            data-testid={`teamspace-restore-${ts.id}`}
                            className="rounded border px-1.5 py-0.5 text-[10px] hover:bg-neutral-500/10 cursor-pointer"
                            style={{ borderColor: 'var(--yesson-border)' }}
                            onClick={() => onRestoreTeamspace(ts.id)}
                          >
                            Restore
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Shared Section */}
        <section data-testid={isFloatingPeek ? undefined : 'shared-section'}>
          <button
            type="button"
            data-testid={isFloatingPeek ? undefined : 'section-toggle-shared'}
            className="mb-1 flex w-full items-center gap-1 px-2 text-[11px] font-semibold uppercase tracking-wider opacity-55 hover:opacity-100 cursor-pointer"
            onClick={() => setSharedOpen((v) => !v)}
          >
            {sharedOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            Shared
          </button>
          {sharedOpen && (
            <div className="space-y-0.5">
              {sharedPages.length === 0 ? (
                <div className="flex items-center gap-2 px-3 py-1 text-[12px] opacity-45">
                  <Users size={12} />
                  <span>No shared pages</span>
                </div>
              ) : (
                renderTreeNodes(sharedChildrenByParent, null, 0)
              )}
            </div>
          )}
        </section>

        {/* Private Section (Main Nested Page Tree) */}
        <section
          data-testid={isFloatingPeek ? undefined : 'pages-tree-section'}
          onDragOver={(e) => {
            e.preventDefault();
            setDropSectionZone('private');
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDropSectionZone((cur) => (cur === 'private' ? null : cur));
            }
          }}
          onDrop={handleDropOnPrivate}
          className={`rounded-md transition-colors ${
            dropSectionZone === 'private' ? 'ring-2 ring-blue-500 bg-blue-500/10' : ''
          }`}
        >
          <div
            data-testid={isFloatingPeek ? undefined : 'private-dropzone'}
            className="mb-1 flex items-center justify-between px-2 py-0.5"
          >
            <button
              type="button"
              data-testid={isFloatingPeek ? undefined : 'section-toggle-private'}
              className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider opacity-55 hover:opacity-100 cursor-pointer"
              onClick={() => setPrivateOpen((v) => !v)}
            >
              {privateOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              Private
            </button>
            <button
              type="button"
              data-testid={isFloatingPeek ? undefined : 'tree-new-root-page'}
              title="New private page"
              className="flex h-5 w-5 items-center justify-center rounded opacity-70 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
              onClick={() => onCreatePage(null, { section: 'private' })}
            >
              <Plus size={13} />
            </button>
          </div>
          {privateOpen && (
            <div className="space-y-0.5">{renderTreeNodes(privateChildrenByParent, null, 0)}</div>
          )}
        </section>
      </div>

      {/* Bottom Utility Links: Settings, Templates, Trash (Zero AI / Zero Upgrade) */}
      <div
        className="border-t p-2 space-y-0.5 text-[13px]"
        style={{ borderColor: 'var(--yesson-border)' }}
        data-testid={isFloatingPeek ? undefined : 'sidebar-bottom-nav'}
      >
        <button
          type="button"
          data-testid={isFloatingPeek ? undefined : 'open-settings-btn'}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1 opacity-85 hover:bg-neutral-500/10 hover:opacity-100 cursor-pointer"
          onClick={onOpenSettings}
        >
          <Settings size={14} className="opacity-70" />
          Settings
        </button>
        <button
          type="button"
          data-testid={isFloatingPeek ? undefined : 'open-templates-btn'}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1 opacity-85 hover:bg-neutral-500/10 hover:opacity-100 cursor-pointer"
          onClick={onOpenTemplates}
        >
          <LayoutTemplate size={14} className="opacity-70" />
          Templates
        </button>
        <button
          type="button"
          data-testid={isFloatingPeek ? undefined : 'open-shortcuts-btn'}
          className="flex w-full items-center justify-between rounded-md px-2 py-1 opacity-85 hover:bg-neutral-500/10 hover:opacity-100 cursor-pointer"
          onClick={onOpenShortcuts}
        >
          <span className="flex items-center gap-2">
            <Keyboard size={14} className="opacity-70" />
            Shortcuts
          </span>
          <Kbd>?</Kbd>
        </button>
        <button
          type="button"
          data-testid={isFloatingPeek ? undefined : 'open-trash-btn'}
          className="flex w-full items-center justify-between rounded-md px-2 py-1 opacity-85 hover:bg-neutral-500/10 hover:opacity-100 cursor-pointer"
          onClick={() => onTrashOpenChange(true)}
        >
          <span className="flex items-center gap-2">
            <Trash2 size={14} className="opacity-70" />
            Trash
          </span>
          {trashedPages.length > 0 && (
            <span
              data-testid={isFloatingPeek ? undefined : 'trash-count-badge'}
              className="rounded-full bg-neutral-500/20 px-1.5 py-0.5 text-[10px] font-mono"
            >
              {trashedPages.length}
            </span>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Docked Collapsible & Resizable Sidebar */}
      <aside
        data-testid="page-tree-sidebar"
        data-collapsed={sidebarCollapsed ? 'true' : 'false'}
        className={`relative shrink-0 overflow-hidden ${
          resizing ? '' : 'transition-[width] duration-200 ease-out'
        }`}
        style={{
          width: sidebarCollapsed ? 0 : sidebarWidth,
          borderRight: sidebarCollapsed ? 'none' : '1px solid var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
        aria-hidden={sidebarCollapsed}
      >
        {!sidebarCollapsed && (
          <div style={{ width: sidebarWidth }} className="h-full">
            {sidebarContent(false)}
          </div>
        )}

        {/* Right-edge Resize Handle */}
        {!sidebarCollapsed && (
          <div
            data-testid="sidebar-resize-handle"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            onPointerDown={startResize}
            className={`absolute right-0 top-0 bottom-0 z-20 w-1.5 cursor-col-resize transition-colors ${
              resizing ? 'bg-blue-500/60' : 'hover:bg-blue-500/35'
            }`}
          />
        )}
      </aside>

      {/* Collapsed Left-Edge Hover-Peek Trigger Zone & Floating Sidebar */}
      {sidebarCollapsed && (
        <>
          <div
            data-testid="sidebar-hover-zone"
            className="fixed left-0 top-11 bottom-0 z-30 w-3"
            onMouseEnter={() => {
              cancelHoverClose();
              onHoverPeekChange(true);
            }}
            onMouseLeave={scheduleHoverClose}
          />
          {hoverPeekOpen && (
            <div
              data-testid="sidebar-hover-peek"
              className="fixed left-2 top-12 bottom-3 z-40 overflow-hidden rounded-xl border"
              style={{
                width: sidebarWidth,
                backgroundColor: 'var(--yesson-bg-subtle)',
                borderColor: 'var(--yesson-border)',
                boxShadow: 'var(--yesson-shadow-modal)',
              }}
              onMouseEnter={cancelHoverClose}
              onMouseLeave={scheduleHoverClose}
            >
              {sidebarContent(true)}
            </div>
          )}
        </>
      )}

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
                  onMovePage(moveSourcePage.id, null, undefined, undefined, {
                    section: 'private',
                    teamspaceId: null,
                  });
                  onOpenMoveModal(null);
                  setMoveQuery('');
                }}
              >
                <span>🏠</span>
                <span className="font-medium">Private (Workspace Root)</span>
              </button>
              {workspaceTeamspaces.map((ts) => (
                <button
                  key={`move-ts-${ts.id}`}
                  type="button"
                  data-testid={`move-target-teamspace-${ts.id}`}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-neutral-500/10 cursor-pointer"
                  onClick={() => {
                    onMovePage(moveSourcePage.id, null, undefined, undefined, {
                      section: 'teamspace',
                      teamspaceId: ts.id,
                    });
                    setExpandedTeamspaces((prev) => ({ ...prev, [ts.id]: true }));
                    onOpenMoveModal(null);
                    setMoveQuery('');
                  }}
                >
                  <span>{ts.icon}</span>
                  <span className="font-medium truncate">Teamspace: {ts.name}</span>
                </button>
              ))}
              {moveCandidates.map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  data-testid={`move-target-${cand.id}`}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-neutral-500/10 cursor-pointer"
                  onClick={() => {
                    onMovePage(moveSourcePage.id, cand.id, undefined, undefined, {
                      section: cand.section ?? 'private',
                      teamspaceId: cand.teamspaceId ?? null,
                    });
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
          onClick={() => onTrashOpenChange(false)}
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
                onClick={() => onTrashOpenChange(false)}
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
      {/* Create / Edit Teamspace Modal */}
      {teamspaceModalOpen && (
        <div
          data-testid="teamspace-modal"
          role="dialog"
          aria-modal="true"
          aria-label={editingTeamspaceId ? 'Edit teamspace' : 'Create teamspace'}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={() => onTeamspaceModalOpenChange(false)}
        >
          <form
            onSubmit={handleSubmitTeamspace}
            className="w-full max-w-md rounded-xl border p-4 shadow-2xl space-y-3 text-xs"
            style={{
              backgroundColor: 'var(--yesson-bg-elevated)',
              borderColor: 'var(--yesson-border)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                {editingTeamspaceId ? 'Teamspace Settings' : 'Create a Teamspace'}
              </h3>
              <button
                type="button"
                data-testid="close-teamspace-modal"
                className="rounded p-1 hover:bg-neutral-500/15 cursor-pointer"
                onClick={() => onTeamspaceModalOpenChange(false)}
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium opacity-75">Icon &amp; Name</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  data-testid="teamspace-icon-input"
                  value={tsIcon}
                  onChange={(e) => setTsIcon(e.target.value)}
                  className="w-12 rounded-md border bg-transparent px-2 py-1.5 text-center text-sm outline-none focus:border-blue-500"
                  style={{ borderColor: 'var(--yesson-border)' }}
                  maxLength={8}
                />
                <input
                  type="text"
                  data-testid="teamspace-name-input"
                  value={tsName}
                  onChange={(e) => setTsName(e.target.value)}
                  placeholder="e.g. Engineering, Design, Operations…"
                  autoFocus
                  required
                  className="flex-1 rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
                  style={{ borderColor: 'var(--yesson-border)' }}
                />
              </div>
              <div className="flex items-center gap-1 pt-1">
                {['🏛️', '⚙️', '🚀', '🎨', '🛡️', '📚'].map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className={`rounded px-1.5 py-0.5 text-xs hover:bg-neutral-500/15 cursor-pointer ${
                      tsIcon === emoji ? 'bg-blue-500/15 ring-1 ring-blue-500' : ''
                    }`}
                    onClick={() => setTsIcon(emoji)}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium opacity-75">Description</label>
              <input
                type="text"
                data-testid="teamspace-description-input"
                value={tsDescription}
                onChange={(e) => setTsDescription(e.target.value)}
                placeholder="What is this teamspace for?"
                className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium opacity-75">Visibility</label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['open', 'closed', 'private'] as const).map((vis) => (
                  <button
                    key={vis}
                    type="button"
                    data-testid={`teamspace-visibility-${vis}`}
                    className={`rounded-md border px-2 py-1.5 text-left capitalize cursor-pointer ${
                      tsVisibility === vis
                        ? 'border-blue-500 bg-blue-500/15 font-semibold'
                        : 'hover:bg-neutral-500/10'
                    }`}
                    style={{
                      borderColor: tsVisibility === vis ? undefined : 'var(--yesson-border)',
                    }}
                    onClick={() => setTsVisibility(vis)}
                  >
                    <div>{vis}</div>
                    <div className="text-[10px] font-normal opacity-60">
                      {vis === 'open'
                        ? 'Anyone can join'
                        : vis === 'closed'
                          ? 'Visible, invite only'
                          : 'Hidden, invite only'}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                className="rounded-md px-3 py-1.5 opacity-75 hover:bg-neutral-500/10 cursor-pointer"
                onClick={() => onTeamspaceModalOpenChange(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="teamspace-submit-btn"
                className="rounded-md bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700 cursor-pointer"
              >
                {editingTeamspaceId ? 'Save changes' : 'Create teamspace'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
