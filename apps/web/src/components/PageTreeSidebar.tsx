import {
  Button,
  Checkbox,
  computeRovingIndex,
  Dialog,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
  IconButton,
  isTargetInsidePortalTree,
  Kbd,
  type PeekMode,
  Popover,
  PortalParentContext,
  pushEscapeHandler,
  registerPortalLineage,
  Select,
  SIDEBAR_WIDTH_DEFAULT,
  Tooltip,
  useFocusTrap,
  useToast,
} from '@yesson/ui';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  ChevronsUpDown,
  CloudDownload,
  Copy,
  FolderInput,
  Globe,
  HelpCircle,
  Home,
  Inbox,
  LayoutGrid,
  LayoutTemplate,
  Lock,
  LogOut,
  MoreHorizontal,
  Network,
  PanelLeft,
  PanelRight,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Shield,
  Square,
  SquarePen,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { RecentVisitEntry } from '../types/inbox';
import type { PageSection, WorkspacePageRecord } from '../types/page';
import type {
  ShellPrimaryView,
  SidebarSectionsPreferences,
  TeamspaceRecord,
  TeamspaceVisibility,
  WorkspaceRecord,
} from '../types/workspace';
import { PageIconDisplay } from './PageIconDisplay';
import { useI18n } from '../lib/i18n/I18nProvider';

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
  sidebarSections: SidebarSectionsPreferences;
  hoverPeekOpen: boolean;
  onHoverPeekChange: (open: boolean) => void;
  onResizeSidebar: (width: number) => void;
  onToggleCollapse: () => void;
  onSelectPrimaryView: (view: ShellPrimaryView) => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onOpenTemplates: () => void;
  onOpenShortcuts: () => void;
  onOpenHostingPortal?: () => void;
  onSelectPage: (pageId: string) => void;
  onOpenPageInPeek: (pageId: string, mode: Exclude<PeekMode, 'full'>) => void;
  onOpenPageInBackgroundTab?: ((pageId: string) => void) | undefined;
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
    isDefault?: boolean;
  }) => void;
  onUpdateTeamspace: (
    teamspaceId: string,
    patch: {
      name?: string;
      icon?: string;
      description?: string;
      visibility?: TeamspaceVisibility;
      isDefault?: boolean;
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
  recentVisits?: readonly RecentVisitEntry[] | undefined;
  offlineAvailablePageIds?: ReadonlySet<string> | undefined;
  /** True when rendered beneath DesktopTabBar, which owns Collapse, Inbox, and New Page icons. */
  isDesktopShell?: boolean;
  /** Narrow-viewport responsive mode (`<= 768px`): renders a touch-friendly slide-over drawer. */
  isMobile?: boolean;
  mobileDrawerOpen?: boolean;
  onMobileDrawerOpenChange?: (open: boolean) => void;
  /** Authenticated account sign-out handler when connected to a live server. */
  onSignOut?: (() => void) | undefined;
}

function getDescendantIds(pages: readonly WorkspacePageRecord[], rootId: string): Set<string> {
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
  sidebarSections,
  hoverPeekOpen,
  onHoverPeekChange,
  onResizeSidebar,
  onToggleCollapse,
  onSelectPrimaryView,
  onOpenSearch,
  onOpenSettings,
  onOpenTemplates,
  onOpenShortcuts,
  onOpenHostingPortal,
  onSelectPage,
  onOpenPageInPeek,
  onOpenPageInBackgroundTab,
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
  recentVisits = [],
  offlineAvailablePageIds,
  isDesktopShell = false,
  isMobile = false,
  mobileDrawerOpen = false,
  onMobileDrawerOpenChange,
  onSignOut,
}: PageTreeSidebarProps) {
  const { t } = useI18n();
  const { pushToast } = useToast();

  const [expanded, setExpanded] = useState<Record<string, boolean>>({ 'page-1': true });
  const [recentsOpen, setRecentsOpen] = useState(true);
  const [favoritesOpen, setFavoritesOpen] = useState(true);
  const [teamspacesOpen, setTeamspacesOpen] = useState(true);
  const [expandedTeamspaces, setExpandedTeamspaces] = useState<Record<string, boolean>>({});
  const [showArchivedTeamspaces, setShowArchivedTeamspaces] = useState(false);
  const [editingTeamspaceId, setEditingTeamspaceId] = useState<string | null>(null);
  const [tsName, setTsName] = useState('');
  const [tsIcon, setTsIcon] = useState('🏛️');
  const [tsDescription, setTsDescription] = useState('');
  const [tsVisibility, setTsVisibility] = useState<TeamspaceVisibility>('open');
  const [tsIsDefault, setTsIsDefault] = useState(false);
  const [sharedOpen, setSharedOpen] = useState(true);
  const [privateOpen, setPrivateOpen] = useState(true);

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  const [menuPageId, setMenuPageId] = useState<string | null>(null);
  const pageMenuAnchorRef = useRef<HTMLElement | null>(null);
  const [teamspaceMenuId, setTeamspaceMenuId] = useState<string | null>(null);
  const teamspaceMenuAnchorRef = useRef<HTMLElement | null>(null);

  const switcherBtnRef = useRef<HTMLButtonElement | null>(null);
  const peekSwitcherBtnRef = useRef<HTMLButtonElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const peekMoreBtnRef = useRef<HTMLButtonElement | null>(null);
  const activeSwitcherAnchorRef = useRef<HTMLElement | null>(null);
  const activeMoreAnchorRef = useRef<HTMLElement | null>(null);

  const sidebarId = useId();
  const recentsListId = `${sidebarId}-recents`;
  const favoritesListId = `${sidebarId}-favorites`;
  const teamspacesListId = `${sidebarId}-teamspaces`;
  const sharedListId = `${sidebarId}-shared`;
  const privateListId = `${sidebarId}-private`;
  const switcherPopoverId = `${sidebarId}-switcher`;
  const moreMenuId = `${sidebarId}-more-menu`;
  const pageMenuDomId = `${sidebarId}-page-menu`;
  const teamspaceMenuDomId = `${sidebarId}-ts-menu`;
  const trashTitleId = `${sidebarId}-trash-title`;
  const moveModalTitleId = `${sidebarId}-move-title`;
  const teamspaceModalTitleId = `${sidebarId}-teamspace-title`;
  const mobileDrawerTitleId = `${sidebarId}-mobile-drawer-title`;
  const mobileDrawerRef = useRef<HTMLElement | null>(null);
  const sidebarNavRef = useRef<HTMLDivElement | null>(null);
  const [focusedTreePageId, setFocusedTreePageId] = useState<string>(activePageId);

  const [trashQuery, setTrashQuery] = useState('');
  const [trashEditedBy, setTrashEditedBy] = useState('');
  const [trashInFilter, setTrashInFilter] = useState('');
  const [trashTeamspaceFilter, setTrashTeamspaceFilter] = useState('');
  const trashPopoverId = useId();
  const trashPopoverRef = useRef<HTMLDivElement | null>(null);
  const trashClosedOutsideRef = useRef(false);
  const [moveQuery, setMoveQuery] = useState('');
  const [resizing, setResizing] = useState(false);

  const hoverCloseTimerRef = useRef<number | null>(null);
  const mobileDrawerId = useId();
  const drawerTouchStartRef = useRef<{ x: number; y: number } | null>(null);
  const [drawerSwipeOffset, setDrawerSwipeOffset] = useState(0);

  useFocusTrap({
    active: isMobile && mobileDrawerOpen,
    containerRef: mobileDrawerRef,
    trapTab: true,
    autoFocus: true,
    returnFocus: true,
  });

  useFocusTrap({
    active: trashOpen,
    containerRef: trashPopoverRef,
    trapTab: true,
    autoFocus: true,
    returnFocus: true,
    skipReturnFocusRef: trashClosedOutsideRef,
  });

  const closeMobileDrawerIfOpen = () => {
    if (isMobile && mobileDrawerOpen) {
      onMobileDrawerOpenChange?.(false);
    }
  };

  useEffect(() => {
    if (!isMobile || !mobileDrawerOpen) return;
    const unregisterEscape = pushEscapeHandler(`mobile-sidebar-${mobileDrawerId}`, () =>
      onMobileDrawerOpenChange?.(false),
    );
    return unregisterEscape;
  }, [isMobile, mobileDrawerId, mobileDrawerOpen, onMobileDrawerOpenChange]);

  // Drag-and-drop state
  const [draggedPageId, setDraggedPageId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    pageId: string;
    placement: PageDropPlacement;
  } | null>(null);
  const [dropSectionZone, setDropSectionZone] = useState<string | null>(null);

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0]!;

  const workspacePages = useMemo(
    () => pages.filter((p) => (p.workspaceId ?? activeWorkspaceId) === activeWorkspaceId),
    [pages, activeWorkspaceId],
  );

  const activePages = useMemo(
    () =>
      workspacePages.filter((p) => p.deletedAt === null).sort((a, b) => a.sortOrder - b.sortOrder),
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

  const menuPage = useMemo(
    () => (menuPageId ? (activePages.find((p) => p.id === menuPageId) ?? null) : null),
    [menuPageId, activePages],
  );

  const menuTeamspace = useMemo(
    () =>
      teamspaceMenuId ? (workspaceTeamspaces.find((t) => t.id === teamspaceMenuId) ?? null) : null,
    [teamspaceMenuId, workspaceTeamspaces],
  );

  const openCreateTeamspaceModal = () => {
    setEditingTeamspaceId(null);
    setTsName('');
    setTsIcon('🚀');
    setTsDescription('');
    setTsVisibility('open');
    setTsIsDefault(false);
    onTeamspaceModalOpenChange(true);
  };

  const openEditTeamspaceModal = (ts: TeamspaceRecord) => {
    setEditingTeamspaceId(ts.id);
    setTsName(ts.name);
    setTsIcon(ts.icon);
    setTsDescription(ts.description);
    setTsVisibility(ts.visibility);
    setTsIsDefault(Boolean(ts.isDefault));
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
        isDefault: tsVisibility === 'private' ? false : tsIsDefault,
      });
    } else {
      onCreateTeamspace({
        name: trimmed,
        icon: tsIcon.trim() || '🏛️',
        description: tsDescription.trim(),
        visibility: tsVisibility,
        isDefault: tsVisibility === 'private' ? false : tsIsDefault,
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

  const privateChildrenByParent = useMemo(() => buildChildrenMap(privatePages), [privatePages]);

  const sharedChildrenByParent = useMemo(() => buildChildrenMap(sharedPages), [sharedPages]);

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
            className={`group relative flex h-[30px] items-center gap-1 rounded-[6px] pr-1 text-[13.5px] select-none cursor-pointer transition-colors ${
              isActive ? 'font-medium' : 'yesson-hover'
            } ${
              isDropHere && dropTarget.placement === 'inside'
                ? 'ring-2 ring-[#2383e2] bg-[#2383e2]/10'
                : ''
            }`}
            style={{
              paddingLeft: `${6 + depth * 14}px`,
              backgroundColor: isActive ? 'var(--yesson-bg-active)' : undefined,
              color: isActive ? 'var(--yesson-text)' : 'var(--yesson-text)',
            }}
            onMouseDown={(e) => {
              if (e.button === 1 && onOpenPageInBackgroundTab) {
                e.preventDefault();
              }
            }}
            onAuxClick={(e) => {
              if (e.button === 1 && onOpenPageInBackgroundTab) {
                e.preventDefault();
                e.stopPropagation();
                onOpenPageInBackgroundTab(page.id);
              }
            }}
            onClick={(e) => {
              if (e.altKey) {
                onOpenPageInPeek(page.id, 'side');
              } else {
                onSelectPage(page.id);
              }
              closeMobileDrawerIfOpen();
            }}
          >
            {isDropHere && dropTarget.placement === 'before' && (
              <div className="pointer-events-none absolute left-2 right-2 top-0 h-[2px] rounded bg-[#2383e2]" />
            )}
            {isDropHere && dropTarget.placement === 'after' && (
              <div className="pointer-events-none absolute left-2 right-2 bottom-0 h-[2px] rounded bg-[#2383e2]" />
            )}

            <button
              type="button"
              data-testid={`tree-toggle-${page.id}`}
              aria-label={
                isExpanded
                  ? t('nav.collapseTitle', { title: page.title || t('common.newPage') })
                  : t('nav.expandTitle', { title: page.title || t('common.newPage') })
              }
              aria-expanded={hasChildren ? isExpanded : undefined}
              aria-controls={hasChildren && isExpanded ? `tree-children-${page.id}` : undefined}
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] yesson-hover cursor-pointer transition-opacity ${
                hasChildren
                  ? 'opacity-65 hover:opacity-100'
                  : 'opacity-0 group-hover:opacity-55 focus:opacity-100 hover:opacity-90'
              }`}
              onClick={(e) => {
                e.stopPropagation();
                toggleExpand(page.id);
              }}
            >
              {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>

            <button
              type="button"
              data-tree-item-id={page.id}
              tabIndex={
                focusedTreePageId === page.id ||
                (!activePages.some((p) => p.id === focusedTreePageId) && isActive)
                  ? 0
                  : -1
              }
              aria-current={isActive ? 'page' : undefined}
              className="flex min-w-0 flex-1 items-center gap-1 text-left bg-transparent border-0 p-0 cursor-pointer"
              onFocus={() => setFocusedTreePageId(page.id)}
              onKeyDown={(e) => {
                const container = sidebarNavRef.current;
                if (!container) return;
                const treeButtons = Array.from(
                  container.querySelectorAll<HTMLButtonElement>('button[data-tree-item-id]'),
                );
                const curIdx = treeButtons.indexOf(e.currentTarget);
                if (e.key === 'ArrowRight') {
                  if (hasChildren && !isExpanded) {
                    e.preventDefault();
                    toggleExpand(page.id);
                  } else if (hasChildren && isExpanded && curIdx >= 0 && treeButtons[curIdx + 1]) {
                    e.preventDefault();
                    const nextBtn = treeButtons[curIdx + 1]!;
                    const nextId = nextBtn.getAttribute('data-tree-item-id');
                    if (nextId) setFocusedTreePageId(nextId);
                    nextBtn.focus();
                  }
                  return;
                }
                if (e.key === 'ArrowLeft') {
                  if (hasChildren && isExpanded) {
                    e.preventDefault();
                    toggleExpand(page.id);
                  } else if (page.parentId) {
                    const parentBtn = container.querySelector<HTMLButtonElement>(
                      `button[data-tree-item-id="${page.parentId}"]`,
                    );
                    if (parentBtn) {
                      e.preventDefault();
                      setFocusedTreePageId(page.parentId);
                      parentBtn.focus();
                    }
                  }
                  return;
                }
                const nextIdx = computeRovingIndex(curIdx, treeButtons.length, e.key, 'vertical');
                if (nextIdx !== null) {
                  e.preventDefault();
                  const nextBtn = treeButtons[nextIdx];
                  if (nextBtn) {
                    const nextId = nextBtn.getAttribute('data-tree-item-id');
                    if (nextId) setFocusedTreePageId(nextId);
                    nextBtn.focus();
                  }
                }
              }}
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                <PageIconDisplay icon={page.icon} size="sm" />
              </span>

              <span className="min-w-0 flex-1 truncate" title={page.title || t('common.newPage')}>
                {page.title || t('common.newPage')}
              </span>
            </button>

            {offlineAvailablePageIds?.has(page.id) && (
              <span
                data-testid={`tree-offline-badge-${page.id}`}
                title={t('common.availableOffline')}
                className="shrink-0 opacity-65"
              >
                <CloudDownload size={11} aria-label={t('common.availableOffline')} />
              </span>
            )}

            {page.isLocked && (
              <Lock size={11} className="shrink-0 opacity-55" aria-label={t('common.locked')} />
            )}

            {/* Hover-only More (...) and Create Child (+) */}
            <div
              className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
              onClick={(e) => e.stopPropagation()}
            >
              <Tooltip content={t('common.pageActions')} side="top">
                <button
                  type="button"
                  data-testid={`tree-more-${page.id}`}
                  aria-label={t('nav.pageActionsForTitle', {
                    title: page.title || t('common.newPage'),
                  })}
                  aria-haspopup="menu"
                  aria-expanded={menuPageId === page.id}
                  aria-controls={menuPageId === page.id ? pageMenuDomId : undefined}
                  className="flex h-5 w-5 items-center justify-center rounded-[4px] yesson-hover opacity-75 hover:opacity-100 cursor-pointer"
                  onClick={(e) => {
                    pageMenuAnchorRef.current = e.currentTarget;
                    setMenuPageId((prev) => (prev === page.id ? null : page.id));
                  }}
                >
                  <MoreHorizontal size={13} />
                </button>
              </Tooltip>
              <Tooltip content={t('nav.addAPageInside')} side="top">
                <button
                  type="button"
                  data-testid={`tree-add-child-${page.id}`}
                  aria-label={t('nav.addAPageInsideTitle', {
                    title: page.title || t('common.newPage'),
                  })}
                  className="flex h-5 w-5 items-center justify-center rounded-[4px] yesson-hover opacity-75 hover:opacity-100 cursor-pointer"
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
              </Tooltip>
            </div>
          </div>

          {hasChildren && isExpanded && (
            <div id={`tree-children-${page.id}`} data-testid={`tree-children-${page.id}`}>
              {renderTreeNodes(childrenMap, page.id, depth + 1)}
            </div>
          )}
        </div>
      );
    });
  };

  // Valid targets for Move-To modal
  const moveSourcePage = moveModalPageId
    ? (activePages.find((p) => p.id === moveModalPageId) ?? null)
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

  const trashAuthors = useMemo(() => {
    const set = new Set<string>();
    for (const p of trashedPages) {
      if (p.createdBy) set.add(p.createdBy);
    }
    return Array.from(set);
  }, [trashedPages]);

  const filteredTrash = useMemo(() => {
    const q = trashQuery.trim().toLowerCase();
    return trashedPages.filter((p) => {
      if (q && !(p.title || t('common.newPage')).toLowerCase().includes(q)) return false;
      if (trashEditedBy && (p.createdBy ?? '') !== trashEditedBy) return false;
      if (trashInFilter === 'private' && (p.section ?? 'private') !== 'private') return false;
      if (trashInFilter === 'shared' && p.section !== 'shared') return false;
      if (trashInFilter === 'teamspace' && p.section !== 'teamspace') return false;
      if (trashTeamspaceFilter && (p.teamspaceId ?? '') !== trashTeamspaceFilter) return false;
      return true;
    });
  }, [trashedPages, trashQuery, trashEditedBy, trashInFilter, trashTeamspaceFilter, t]);

  useEffect(() => {
    if (!trashOpen) return;
    trashClosedOutsideRef.current = false;
    const unregisterLineage = registerPortalLineage(trashPopoverId, null);
    const unregisterEscape = pushEscapeHandler(`trash-popover-${trashPopoverId}`, () => {
      trashClosedOutsideRef.current = false;
      onTrashOpenChange(false);
    });
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (trashPopoverRef.current?.contains(target)) return;
      if (isTargetInsidePortalTree(target, trashPopoverId)) return;
      trashClosedOutsideRef.current = true;
      onTrashOpenChange(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      unregisterLineage();
      unregisterEscape();
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [trashOpen, trashPopoverId, onTrashOpenChange]);

  const handleSubmitNewWorkspace = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newWorkspaceName.trim();
    if (!trimmed) return;
    onCreateWorkspace(trimmed);
    setNewWorkspaceName('');
    setCreatingWorkspace(false);
    setSwitcherOpen(false);
  };

  const sidebarContent = (isFloatingPeek: boolean) => {
    const recentPages = recentVisits
      .map((r) => activePages.find((p) => p.id === r.pageId))
      .filter((p): p is WorkspacePageRecord => Boolean(p))
      .slice(0, 6);

    return (
      <div className="flex h-full flex-col select-none">
        {/* Top Integrated 38px Desktop Header (Notion 1:1 — zero border-b, reaches y=0) */}
        {isDesktopShell && !isMobile && !isFloatingPeek ? (
          <div
            data-testid="sidebar-desktop-top-row"
            data-tauri-drag-region
            className="flex h-[38px] shrink-0 items-center justify-between px-2.5"
          >
            <div className="flex items-center gap-1">
              <span
                aria-hidden="true"
                data-tauri-drag-region
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] text-[11px] font-bold tracking-tight"
                style={{
                  backgroundColor: 'var(--yesson-bg-active)',
                  color: 'var(--yesson-text)',
                }}
              >
                Y
              </span>
              <Tooltip content={t('nav.closeSidebar')} shortcut="Ctrl+\" asChild>
                <button
                  type="button"
                  data-testid="desktop-titlebar-sidebar-toggle"
                  aria-label={t('nav.closeSidebar')}
                  onClick={onToggleCollapse}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--yesson-radius-sm,6px)] opacity-70 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
                >
                  <PanelLeft size={14.5} />
                </button>
              </Tooltip>
            </div>

            <div className="flex items-center gap-0.5">
              <Tooltip content={t('common.inbox')} asChild>
                <button
                  type="button"
                  data-testid="desktop-titlebar-inbox-btn"
                  aria-label={t('nav.openInbox')}
                  onClick={() => onSelectPrimaryView('inbox')}
                  className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--yesson-radius-sm,6px)] opacity-70 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
                >
                  <Inbox size={14.5} />
                  {inboxUnreadCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: 'var(--yesson-accent-bg)' }}
                    />
                  )}
                </button>
              </Tooltip>

              <Tooltip content={t('common.newPage')} shortcut="Ctrl+N" asChild>
                <button
                  type="button"
                  data-testid="desktop-titlebar-new-page-btn"
                  aria-label={t('nav.createNewPage')}
                  onClick={() => onCreatePage(null, { section: 'private' })}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--yesson-radius-sm,6px)] opacity-70 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
                >
                  <SquarePen size={14} />
                </button>
              </Tooltip>
            </div>
          </div>
        ) : (
          <div
            className="flex shrink-0 items-center justify-between px-2"
            style={{ height: 'var(--yesson-topbar-height)' }}
          >
            {isMobile ? (
              <IconButton
                data-testid="mobile-sidebar-close-btn"
                aria-label={t('nav.closeNavigationMenu')}
                onClick={() => onMobileDrawerOpenChange?.(false)}
              >
                <X size={16} className="opacity-75" />
              </IconButton>
            ) : (
              <Tooltip
                content={isFloatingPeek ? t('nav.pinSidebarOpen') : t('nav.collapseSidebar')}
                shortcut="Ctrl+\"
                asChild
              >
                <IconButton
                  data-testid={isFloatingPeek ? 'sidebar-pin-btn' : 'sidebar-collapse-btn'}
                  aria-label={isFloatingPeek ? t('nav.pinSidebarOpen') : t('nav.collapseSidebar')}
                  onClick={() => {
                    onToggleCollapse();
                    if (isFloatingPeek) {
                      onHoverPeekChange(false);
                    }
                  }}
                >
                  <ChevronsLeft
                    size={16}
                    className={isFloatingPeek ? 'rotate-180 opacity-65' : 'opacity-65'}
                  />
                </IconButton>
              </Tooltip>
            )}

            <div className="flex items-center gap-0.5">
              <Tooltip content={t('common.inbox')} asChild>
                <IconButton
                  data-testid={isFloatingPeek ? undefined : 'sidebar-nav-inbox'}
                  active={activeView === 'inbox'}
                  aria-label={t('common.inbox')}
                  onClick={() => {
                    onSelectPrimaryView('inbox');
                    closeMobileDrawerIfOpen();
                  }}
                >
                  <span className="relative inline-flex items-center justify-center">
                    <Inbox size={15} className="opacity-75" />
                    {inboxUnreadCount > 0 && (
                      <span
                        data-testid={isFloatingPeek ? undefined : 'sidebar-inbox-badge'}
                        className="absolute -right-1.5 -top-1.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full px-1 text-[9px] font-bold"
                        style={{
                          backgroundColor: 'var(--yesson-accent-bg)',
                          color: 'var(--yesson-accent-fg)',
                        }}
                      >
                        {inboxUnreadCount}
                      </span>
                    )}
                  </span>
                </IconButton>
              </Tooltip>

              <Tooltip content={t('common.newPage')} asChild>
                <IconButton
                  data-testid={isFloatingPeek ? undefined : 'sidebar-new-page-btn'}
                  aria-label={t('common.newPage')}
                  onClick={() => {
                    onCreatePage(null, { section: 'private' });
                    closeMobileDrawerIfOpen();
                  }}
                >
                  <SquarePen size={15} className="opacity-75" />
                </IconButton>
              </Tooltip>
            </div>
          </div>
        )}

        {/* Recessed Bordered Quick Search + Primary Nav (Home, New page, Graph — zero AI per R1) */}
        <div
          className="px-2.5 pb-2 pt-1 space-y-1.5"
          data-testid={isFloatingPeek ? undefined : 'sidebar-primary-nav'}
        >
          <button
            type="button"
            data-testid={isFloatingPeek ? undefined : 'sidebar-nav-search'}
            className="flex h-[32px] w-full items-center justify-between rounded-[7px] border px-2.5 text-left text-[13px] transition-colors yesson-hover cursor-pointer"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-hover)',
              color: 'var(--yesson-text-muted)',
            }}
            onClick={() => {
              onOpenSearch();
              closeMobileDrawerIfOpen();
            }}
          >
            <span className="flex items-center gap-2">
              <Search size={14} className="shrink-0 opacity-70" />
              <span>{t('common.search')}</span>
            </span>
            {!isMobile && <Kbd>Ctrl+K</Kbd>}
          </button>

          <div className="space-y-0.5 pt-0.5">
            <button
              type="button"
              data-testid={isFloatingPeek ? undefined : 'sidebar-nav-home'}
              className={`flex h-[34px] md:h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13.5px] transition-colors cursor-pointer ${
                activeView === 'home' ? 'font-medium' : 'yesson-hover'
              }`}
              style={{
                backgroundColor: activeView === 'home' ? 'var(--yesson-bg-active)' : undefined,
                color: 'var(--yesson-text)',
              }}
              onClick={() => {
                onSelectPrimaryView('home');
                closeMobileDrawerIfOpen();
              }}
            >
              <Home size={15} className="shrink-0 opacity-65" />
              <span className="truncate">{t('nav.home')}</span>
            </button>

            <button
              type="button"
              data-testid={isFloatingPeek ? undefined : 'sidebar-nav-new-page'}
              className="flex h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13.5px] transition-colors yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-text)' }}
              onClick={() => {
                onCreatePage(null, { section: 'private' });
                closeMobileDrawerIfOpen();
              }}
            >
              <SquarePen size={14.5} className="shrink-0 opacity-65" />
              <span className="truncate">{t('common.newPage')}</span>
            </button>

            <button
              type="button"
              data-testid={isFloatingPeek ? undefined : 'sidebar-nav-graph'}
              className={`flex h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13.5px] transition-colors cursor-pointer ${
                activeView === 'graph' ? 'font-medium' : 'yesson-hover'
              }`}
              style={{
                backgroundColor: activeView === 'graph' ? 'var(--yesson-bg-active)' : undefined,
                color: 'var(--yesson-text)',
              }}
              onClick={() => onSelectPrimaryView('graph')}
            >
              <Network size={15} className="shrink-0 opacity-65" />
              <span className="truncate">{t('common.graph')}</span>
            </button>
          </div>
        </div>

        {/* Scrollable Sentence-Case Collapsible Sections: Recents, Favorites, Teamspaces, Shared, Private */}
        <nav
          ref={isFloatingPeek ? undefined : sidebarNavRef}
          aria-label={t('nav.workspacePages')}
          className="flex-1 overflow-y-auto px-2 py-1 space-y-3"
        >
          {/* Recents */}
          {recentPages.length > 0 && (
            <section data-testid={isFloatingPeek ? undefined : 'recents-section'}>
              <div className="group/section mb-0.5 flex h-6 items-center justify-between px-1.5">
                <button
                  type="button"
                  data-testid={isFloatingPeek ? undefined : 'section-toggle-recents'}
                  aria-expanded={recentsOpen}
                  aria-controls={recentsOpen ? recentsListId : undefined}
                  className="flex items-center gap-1 rounded px-1 py-0.5 text-[12px] font-medium yesson-hover cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                  onClick={() => setRecentsOpen((v) => !v)}
                >
                  <span>{t('nav.recents')}</span>
                </button>
              </div>
              {recentsOpen && (
                <div id={recentsListId} className="space-y-0.5">
                  {recentPages.map((rec) => {
                    const isActive = activeView === 'page' && rec.id === activePageId;
                    return (
                      <button
                        key={`rec-${rec.id}`}
                        type="button"
                        data-testid={isFloatingPeek ? undefined : `recent-item-${rec.id}`}
                        className={`flex h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13.5px] transition-colors cursor-pointer ${
                          isActive ? 'font-medium' : 'yesson-hover'
                        }`}
                        style={{
                          backgroundColor: isActive ? 'var(--yesson-bg-active)' : undefined,
                        }}
                        onClick={(e) => {
                          if (e.altKey) onOpenPageInPeek(rec.id, 'side');
                          else onSelectPage(rec.id);
                          closeMobileDrawerIfOpen();
                        }}
                      >
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                          <PageIconDisplay icon={rec.icon} size="sm" />
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          {rec.title || t('common.newPage')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}
          {/* Favorites */}
          {sidebarSections.favorites && favoritePages.length > 0 && (
            <section data-testid={isFloatingPeek ? undefined : 'favorites-section'}>
              <div className="group/section mb-0.5 flex h-6 items-center justify-between px-1.5">
                <button
                  type="button"
                  data-testid={isFloatingPeek ? undefined : 'section-toggle-favorites'}
                  aria-expanded={favoritesOpen}
                  aria-controls={favoritesOpen ? favoritesListId : undefined}
                  className="flex items-center gap-1 rounded px-1 py-0.5 text-[12px] font-medium yesson-hover cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                  onClick={() => setFavoritesOpen((v) => !v)}
                >
                  <span>{t('nav.favorites')}</span>
                </button>
              </div>
              {favoritesOpen && (
                <div id={favoritesListId} className="space-y-0.5">
                  {favoritePages.map((fav) => {
                    const isActive = activeView === 'page' && fav.id === activePageId;
                    return (
                      <button
                        key={`fav-${fav.id}`}
                        type="button"
                        data-testid={isFloatingPeek ? undefined : `favorite-item-${fav.id}`}
                        className={`flex h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13.5px] transition-colors cursor-pointer ${
                          isActive ? 'font-medium' : 'yesson-hover'
                        }`}
                        style={{
                          backgroundColor: isActive ? 'var(--yesson-bg-active)' : undefined,
                        }}
                        onMouseDown={(e) => {
                          if (e.button === 1 && onOpenPageInBackgroundTab) {
                            e.preventDefault();
                          }
                        }}
                        onAuxClick={(e) => {
                          if (e.button === 1 && onOpenPageInBackgroundTab) {
                            e.preventDefault();
                            e.stopPropagation();
                            onOpenPageInBackgroundTab(fav.id);
                          }
                        }}
                        onClick={(e) => {
                          if (e.altKey) onOpenPageInPeek(fav.id, 'side');
                          else onSelectPage(fav.id);
                        }}
                      >
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                          <PageIconDisplay icon={fav.icon} size="sm" />
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          {fav.title || t('common.newPage')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Teamspaces */}
          {sidebarSections.teamspaces && (
            <section
              className="group/section"
              data-testid={isFloatingPeek ? undefined : 'teamspaces-section'}
            >
              <div className="mb-0.5 flex h-6 items-center justify-between px-1.5">
                <button
                  type="button"
                  data-testid={isFloatingPeek ? undefined : 'section-toggle-teamspaces'}
                  aria-expanded={teamspacesOpen}
                  aria-controls={teamspacesOpen ? teamspacesListId : undefined}
                  className="flex items-center gap-1 rounded px-1 py-0.5 text-[12px] font-medium yesson-hover cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                  onClick={() => setTeamspacesOpen((v) => !v)}
                >
                  <span>{t('common.teamspaces')}</span>
                </button>
                <Tooltip content={t('nav.newTeamspace')} side="top">
                  <button
                    type="button"
                    data-testid={isFloatingPeek ? undefined : 'create-teamspace-btn'}
                    aria-label={t('nav.newTeamspace')}
                    className="flex h-5 w-5 items-center justify-center rounded-[4px] opacity-0 group-hover/section:opacity-80 focus:opacity-100 hover:opacity-100 yesson-hover cursor-pointer transition-opacity"
                    style={{ color: 'var(--yesson-text-muted)' }}
                    onClick={openCreateTeamspaceModal}
                  >
                    <Plus size={13} />
                  </button>
                </Tooltip>
              </div>
              {teamspacesOpen && (
                <div id={teamspacesListId} className="space-y-0.5">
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
                        className={`relative rounded-[6px] transition-colors ${
                          isDropHere ? 'ring-2 ring-[#2383e2] bg-[#2383e2]/10' : ''
                        }`}
                      >
                        <div
                          data-testid={isFloatingPeek ? undefined : `teamspace-dropzone-${ts.id}`}
                          className="group flex h-[30px] items-center gap-1 rounded-[6px] px-1.5 text-[13.5px] yesson-hover cursor-pointer"
                          onClick={() =>
                            setExpandedTeamspaces((prev) => ({ ...prev, [ts.id]: !tsOpen }))
                          }
                        >
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-55">
                            {tsOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                          </span>
                          <span className="text-xs leading-none shrink-0">{ts.icon}</span>
                          <span className="min-w-0 flex-1 truncate font-medium">{ts.name}</span>
                          {ts.visibility !== 'open' && (
                            <span
                              title={t('nav.visibilityVisibility', {
                                visibility: t(`common.visibility.${ts.visibility}`),
                              })}
                              className="shrink-0 opacity-45"
                              data-testid={
                                isFloatingPeek ? undefined : `teamspace-visibility-badge-${ts.id}`
                              }
                            >
                              <VisibilityIcon size={11} />
                            </span>
                          )}
                          <div
                            className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Tooltip content={t('nav.manageName', { name: ts.name })} side="top">
                              <button
                                type="button"
                                data-testid={
                                  isFloatingPeek ? undefined : `teamspace-menu-btn-${ts.id}`
                                }
                                aria-label={t('nav.manageName', { name: ts.name })}
                                aria-haspopup="menu"
                                aria-expanded={teamspaceMenuId === ts.id}
                                aria-controls={
                                  teamspaceMenuId === ts.id ? teamspaceMenuDomId : undefined
                                }
                                className="flex h-5 w-5 items-center justify-center rounded-[4px] yesson-hover opacity-75 hover:opacity-100 cursor-pointer"
                                onClick={(e) => {
                                  teamspaceMenuAnchorRef.current = e.currentTarget;
                                  setTeamspaceMenuId((cur) => (cur === ts.id ? null : ts.id));
                                }}
                              >
                                <MoreHorizontal size={13} />
                              </button>
                            </Tooltip>
                            <Tooltip content={t('nav.addPageToName', { name: ts.name })} side="top">
                              <button
                                type="button"
                                data-testid={
                                  isFloatingPeek ? undefined : `teamspace-add-page-${ts.id}`
                                }
                                aria-label={t('nav.addPageToName', { name: ts.name })}
                                className="flex h-5 w-5 items-center justify-center rounded-[4px] yesson-hover opacity-75 hover:opacity-100 cursor-pointer"
                                onClick={() =>
                                  onCreatePage(null, { section: 'teamspace', teamspaceId: ts.id })
                                }
                              >
                                <Plus size={13} />
                              </button>
                            </Tooltip>
                          </div>
                        </div>

                        {tsOpen && tsPages.length > 0 && (
                          <div className="pl-2">{renderTreeNodes(tsChildrenMap, null, 0)}</div>
                        )}
                      </div>
                    );
                  })}

                  {archivedTeamspaces.length > 0 && !isFloatingPeek && (
                    <div className="pt-0.5">
                      <button
                        type="button"
                        data-testid="toggle-archived-teamspaces"
                        aria-expanded={showArchivedTeamspaces}
                        className="flex w-full items-center gap-1 rounded px-2 py-1 text-[11.5px] yesson-hover cursor-pointer"
                        style={{ color: 'var(--yesson-text-muted)' }}
                        onClick={() => setShowArchivedTeamspaces((v) => !v)}
                      >
                        {showArchivedTeamspaces ? (
                          <ChevronDown size={11} />
                        ) : (
                          <ChevronRight size={11} />
                        )}
                        {t('nav.archivedCount', { count: archivedTeamspaces.length })}
                      </button>
                      {showArchivedTeamspaces && (
                        <div className="mt-0.5 space-y-0.5 pl-2">
                          {archivedTeamspaces.map((ts) => (
                            <div
                              key={ts.id}
                              data-testid={`archived-teamspace-${ts.id}`}
                              className="flex h-[28px] items-center justify-between gap-1 rounded px-2 text-[12px] opacity-70"
                            >
                              <span className="truncate">
                                {ts.icon} {ts.name}
                              </span>
                              <button
                                type="button"
                                data-testid={`teamspace-restore-${ts.id}`}
                                className="rounded border px-1.5 py-0.5 text-[10px] yesson-hover cursor-pointer"
                                style={{ borderColor: 'var(--yesson-border)' }}
                                onClick={() => onRestoreTeamspace(ts.id)}
                              >
                                {t('nav.restore')}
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
          )}

          {/* Shared (hidden when empty for calm Notion sidebar) */}
          {sidebarSections.shared && sharedPages.length > 0 && (
            <section
              className="group/section"
              data-testid={isFloatingPeek ? undefined : 'shared-section'}
            >
              <div className="mb-0.5 flex h-6 items-center justify-between px-1.5">
                <button
                  type="button"
                  data-testid={isFloatingPeek ? undefined : 'section-toggle-shared'}
                  aria-expanded={sharedOpen}
                  aria-controls={sharedOpen ? sharedListId : undefined}
                  className="flex items-center gap-1 rounded px-1 py-0.5 text-[12px] font-medium yesson-hover cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                  onClick={() => setSharedOpen((v) => !v)}
                >
                  <span>{t('nav.shared')}</span>
                </button>
              </div>
              {sharedOpen && (
                <div id={sharedListId} className="space-y-0.5">
                  {renderTreeNodes(sharedChildrenByParent, null, 0)}
                </div>
              )}
            </section>
          )}

          {/* Private */}
          {sidebarSections.private && (
            <section
              className={`group/section rounded-[6px] transition-colors ${
                dropSectionZone === 'private' ? 'ring-2 ring-[#1868b7] bg-[#1868b7]/10' : ''
              }`}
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
            >
              <div
                data-testid={isFloatingPeek ? undefined : 'private-dropzone'}
                className="mb-0.5 flex h-6 items-center justify-between px-1.5"
              >
                <button
                  type="button"
                  data-testid={isFloatingPeek ? undefined : 'section-toggle-private'}
                  aria-expanded={privateOpen}
                  aria-controls={privateOpen ? privateListId : undefined}
                  className="flex items-center gap-1 rounded px-1 py-0.5 text-[12px] font-medium yesson-hover cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                  onClick={() => setPrivateOpen((v) => !v)}
                >
                  <span>{t('common.private')}</span>
                </button>
                <Tooltip content={t('nav.addAPrivatePage')} side="top">
                  <button
                    type="button"
                    data-testid={isFloatingPeek ? undefined : 'tree-new-root-page'}
                    aria-label={t('nav.addAPrivatePage')}
                    className="flex h-5 w-5 items-center justify-center rounded-[4px] opacity-0 group-hover/section:opacity-80 focus:opacity-100 hover:opacity-100 yesson-hover cursor-pointer transition-opacity"
                    style={{ color: 'var(--yesson-text-muted)' }}
                    onClick={() => onCreatePage(null, { section: 'private' })}
                  >
                    <Plus size={13} />
                  </button>
                </Tooltip>
              </div>
              {privateOpen && (
                <div id={privateListId} className="space-y-0.5">
                  {renderTreeNodes(privateChildrenByParent, null, 0)}
                </div>
              )}
            </section>
          )}
        </nav>

        {/* 2026 Bottom Footer: Workspace Switcher on left; circular ? Help + 4-dot More menu on right */}
        <div
          className="flex shrink-0 items-center justify-between gap-1 border-t px-2 py-1.5"
          style={{ borderColor: 'var(--yesson-border)' }}
          data-testid={isFloatingPeek ? undefined : 'sidebar-bottom-nav'}
        >
          <button
            ref={isFloatingPeek ? peekSwitcherBtnRef : switcherBtnRef}
            type="button"
            data-testid={
              isFloatingPeek ? 'hover-peek-workspace-switcher' : 'workspace-switcher-btn'
            }
            aria-haspopup="dialog"
            aria-expanded={switcherOpen}
            aria-controls={switcherOpen ? switcherPopoverId : undefined}
            className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[6px] px-1.5 text-left text-[13px] font-medium yesson-hover cursor-pointer"
            onClick={(e) => {
              activeSwitcherAnchorRef.current = e.currentTarget;
              setSwitcherOpen((v) => !v);
            }}
          >
            <span
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border text-[11px] font-semibold leading-none"
              style={{
                backgroundColor: 'var(--yesson-bg-active)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            >
              {activeWorkspace.icon && activeWorkspace.icon !== '✦'
                ? activeWorkspace.icon
                : activeWorkspace.name.trim().charAt(0).toUpperCase() || 'Y'}
            </span>
            <span className="min-w-0 flex-1 truncate leading-none">{activeWorkspace.name}</span>
            <ChevronsUpDown size={12} className="shrink-0 opacity-55" />
          </button>

          <div className="flex shrink-0 items-center gap-0.5">
            <Tooltip content={t('nav.helpAndShortcuts')} side="top">
              <IconButton
                data-testid={isFloatingPeek ? undefined : 'open-shortcuts-btn'}
                aria-label={t('nav.helpAndKeyboardShortcuts')}
                onClick={onOpenShortcuts}
              >
                <HelpCircle size={15} className="opacity-70" />
              </IconButton>
            </Tooltip>

            <Tooltip content={t('nav.settingsTemplatesAndTrash')} side="top">
              <IconButton
                ref={isFloatingPeek ? peekMoreBtnRef : moreBtnRef}
                data-testid={isFloatingPeek ? 'hover-peek-more-btn' : 'sidebar-more-btn'}
                aria-label={t('nav.settingsTemplatesAndTrash2')}
                aria-haspopup="menu"
                aria-expanded={moreMenuOpen}
                aria-controls={moreMenuOpen ? moreMenuId : undefined}
                active={moreMenuOpen}
                onClick={(e) => {
                  activeMoreAnchorRef.current = e.currentTarget;
                  setMoreMenuOpen((v) => !v);
                }}
              >
                <span className="relative inline-flex items-center justify-center">
                  <LayoutGrid size={15} className="opacity-70" />
                  {trashedPages.length > 0 && (
                    <span
                      className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: 'var(--yesson-text-muted)' }}
                    />
                  )}
                </span>
              </IconButton>
            </Tooltip>
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Narrow-Viewport Touch Slide-Over Sidebar Drawer (`<= 768px`) */}
      {isMobile && mobileDrawerOpen && (
        <div
          data-testid="mobile-sidebar-backdrop"
          className="fixed inset-0 z-[var(--yesson-z-drawer,40)] flex backdrop-blur-[1px] transition-opacity"
          style={{ backgroundColor: 'var(--yesson-backdrop, rgba(0, 0, 0, 0.4))' }}
          onClick={() => onMobileDrawerOpenChange?.(false)}
        >
          <aside
            ref={mobileDrawerRef}
            tabIndex={-1}
            data-testid="mobile-sidebar-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby={mobileDrawerTitleId}
            className="relative flex h-full w-[min(84vw,300px)] flex-col overflow-hidden border-r shadow-2xl transition-transform duration-200 ease-out outline-none"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
              transform:
                drawerSwipeOffset > 0 ? `translateX(-${drawerSwipeOffset}px)` : 'translateX(0)',
            }}
            onClick={(e) => e.stopPropagation()}
            onTouchStart={(e) => {
              const t = e.touches[0];
              if (t) drawerTouchStartRef.current = { x: t.clientX, y: t.clientY };
            }}
            onTouchMove={(e) => {
              const start = drawerTouchStartRef.current;
              const t = e.touches[0];
              if (!start || !t) return;
              const dx = start.x - t.clientX;
              const dy = Math.abs(t.clientY - start.y);
              if (dx > 8 && dy < 48) {
                setDrawerSwipeOffset(Math.min(280, dx));
              }
            }}
            onTouchEnd={() => {
              if (drawerSwipeOffset > 56) {
                onMobileDrawerOpenChange?.(false);
              }
              setDrawerSwipeOffset(0);
              drawerTouchStartRef.current = null;
            }}
          >
            <h2 id={mobileDrawerTitleId} className="sr-only">
              {t('nav.workspaceNavigation')}
            </h2>
            {sidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Docked Collapsible & Resizable Desktop Sidebar */}
      {!isMobile && (
        <aside
          aria-label={t('nav.workspaceSidebar')}
          data-testid="page-tree-sidebar"
          data-collapsed={sidebarCollapsed ? 'true' : 'false'}
          className={`relative shrink-0 ${sidebarCollapsed ? 'overflow-hidden' : ''}`}
          style={{
            width: sidebarCollapsed ? 0 : sidebarWidth,
            borderRight: sidebarCollapsed ? 'none' : '1px solid var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
          aria-hidden={sidebarCollapsed}
        >
          {!sidebarCollapsed && (
            <div style={{ width: sidebarWidth }} className="h-full overflow-hidden">
              {sidebarContent(false)}
            </div>
          )}

          {/* Right-edge Resize Handle (straddles 1px border; double-click resets to 240px) */}
          {!sidebarCollapsed && (
            <div
              data-testid="sidebar-resize-handle"
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label={t('nav.resizeSidebar')}
              aria-valuemin={220}
              aria-valuemax={420}
              aria-valuenow={Math.round(sidebarWidth)}
              onPointerDown={startResize}
              onDoubleClick={() => onResizeSidebar(SIDEBAR_WIDTH_DEFAULT)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  onResizeSidebar(sidebarWidth + 16);
                } else if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  onResizeSidebar(sidebarWidth - 16);
                }
              }}
              className="absolute -right-1.5 top-0 bottom-0 z-30 w-3 cursor-col-resize transition-colors"
              style={{
                backgroundColor: resizing ? 'var(--yesson-accent-subtle)' : 'transparent',
              }}
            />
          )}
        </aside>
      )}

      {/* Collapsed Left-Edge Hover-Peek Trigger Zone & Floating Sidebar */}
      {!isMobile && sidebarCollapsed && (
        <>
          <div
            data-testid="sidebar-hover-zone"
            className="fixed left-0 top-[calc(var(--yesson-tabbar-height)+var(--yesson-topbar-height))] bottom-0 z-30 w-3"
            onMouseEnter={() => {
              cancelHoverClose();
              onHoverPeekChange(true);
            }}
            onMouseLeave={scheduleHoverClose}
          />
          {hoverPeekOpen && (
            <div
              data-testid="sidebar-hover-peek"
              className="yesson-animate-drawer-left-in fixed left-2 top-[calc(var(--yesson-tabbar-height)+var(--yesson-topbar-height)+4px)] bottom-3 z-40 overflow-hidden rounded-[12px] border"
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

      {/* Portal: Workspace Switcher Popover (Zero AI / Zero Billing) */}
      {switcherOpen && (
        <Popover
          id={switcherPopoverId}
          open={true}
          onOpenChange={setSwitcherOpen}
          anchorRef={activeSwitcherAnchorRef}
          side="top"
          align="start"
          sideOffset={8}
          autoFocus={true}
          returnFocus={true}
          data-testid="workspace-switcher-popover"
          ariaLabel={t('nav.workspaces')}
          className="w-64 p-2 space-y-2"
        >
          <div
            className="px-1.5 text-[11px] font-medium"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {t('nav.workspaces')}
          </div>
          <div className="space-y-0.5">
            {workspaces.map((ws) => (
              <button
                key={ws.id}
                type="button"
                data-testid={`workspace-item-${ws.id}`}
                className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] yesson-hover cursor-pointer"
                onClick={() => {
                  onSelectWorkspace(ws.id);
                  setSwitcherOpen(false);
                }}
              >
                <span
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border text-[11px] font-semibold leading-none"
                  style={{
                    backgroundColor: 'var(--yesson-bg-active)',
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                >
                  {ws.icon && ws.icon !== '✦'
                    ? ws.icon
                    : ws.name.trim().charAt(0).toUpperCase() || 'Y'}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium leading-none">{ws.name}</span>
                {ws.id === activeWorkspaceId && (
                  <Check size={13} style={{ color: 'var(--yesson-accent)' }} />
                )}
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
                placeholder={t('nav.workspaceName')}
                autoFocus
                className="w-full rounded-[6px] border bg-transparent px-2 py-1 text-xs outline-none focus:border-[#2383e2]"
                style={{ borderColor: 'var(--yesson-border-strong, var(--yesson-border))' }}
              />
              <div className="flex items-center justify-end gap-1">
                <Button
                  variant="ghost"
                  size="xs"
                  type="button"
                  onClick={() => setCreatingWorkspace(false)}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  variant="primary"
                  size="xs"
                  type="submit"
                  data-testid="new-workspace-submit"
                >
                  {t('nav.create')}
                </Button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              data-testid="create-workspace-btn"
              className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] yesson-hover cursor-pointer"
              onClick={() => setCreatingWorkspace(true)}
            >
              <Plus size={13} className="opacity-70" />
              {t('nav.createWorkspace')}
            </button>
          )}

          <div
            className="border-t pt-1.5 space-y-0.5"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <button
              type="button"
              data-testid="switcher-settings-btn"
              className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] yesson-hover cursor-pointer"
              onClick={() => {
                setSwitcherOpen(false);
                closeMobileDrawerIfOpen();
                onOpenSettings();
              }}
            >
              <Settings size={13} className="opacity-70" />
              {t('nav.settings')}
            </button>
            <button
              type="button"
              data-testid="switcher-signout-btn"
              className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] opacity-75 hover:opacity-100 yesson-hover cursor-pointer"
              onClick={() => {
                setSwitcherOpen(false);
                if (onSignOut) {
                  onSignOut();
                } else {
                  pushToast({ message: t('nav.signedOutOfLocalSession') });
                }
              }}
            >
              <LogOut size={13} className="opacity-70" />
              {t('nav.logOut')}
            </button>
          </div>
        </Popover>
      )}

      {/* Portal: 4-dot More Menu (Settings, Templates, Trash) */}
      {moreMenuOpen && (
        <DropdownMenu
          id={moreMenuId}
          open={true}
          onOpenChange={setMoreMenuOpen}
          anchorRef={activeMoreAnchorRef}
          side="top"
          align="end"
          sideOffset={8}
          data-testid="sidebar-more-menu"
          ariaLabel={t('nav.moreWorkspaceTools')}
          className="w-52"
        >
          <DropdownMenuItem
            data-testid="open-settings-btn"
            icon={<Settings size={14} />}
            onClick={() => {
              setMoreMenuOpen(false);
              closeMobileDrawerIfOpen();
              onOpenSettings();
            }}
          >
            {t('nav.settings')}
          </DropdownMenuItem>
          <DropdownMenuItem
            data-testid="open-templates-btn"
            icon={<LayoutTemplate size={14} />}
            onClick={() => {
              setMoreMenuOpen(false);
              closeMobileDrawerIfOpen();
              onOpenTemplates();
            }}
          >
            {t('nav.templates')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            data-testid="open-trash-btn"
            icon={<Trash2 size={14} />}
            trailing={
              trashedPages.length > 0 ? (
                <span
                  data-testid="trash-count-badge"
                  className="rounded-full px-1.5 py-0.5 text-[10px] font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg-active)',
                    color: 'var(--yesson-text-muted)',
                  }}
                >
                  {trashedPages.length}
                </span>
              ) : undefined
            }
            onClick={() => {
              setMoreMenuOpen(false);
              closeMobileDrawerIfOpen();
              onTrashOpenChange(true);
            }}
          >
            {t('nav.trash')}
          </DropdownMenuItem>
          {onOpenHostingPortal && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                data-testid="open-hosting-portal-btn"
                icon={<Shield size={14} />}
                onClick={() => {
                  setMoreMenuOpen(false);
                  closeMobileDrawerIfOpen();
                  onOpenHostingPortal();
                }}
              >
                {t('nav.hostingPortal')}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenu>
      )}

      {/* Portal: Per-page Row Context Menu */}
      {menuPage !== null && (
        <DropdownMenu
          id={pageMenuDomId}
          open={true}
          onOpenChange={(open) => {
            if (!open) setMenuPageId(null);
          }}
          anchorRef={pageMenuAnchorRef}
          side="right"
          align="start"
          sideOffset={6}
          data-testid={menuPage ? `tree-menu-${menuPage.id}` : 'tree-menu'}
          ariaLabel={t('common.pageActions')}
          className="w-52"
        >
          {menuPage && (
            <>
              <DropdownMenuItem
                data-testid={`tree-action-side-peek-${menuPage.id}`}
                icon={<PanelRight size={13} />}
                onClick={() => {
                  onOpenPageInPeek(menuPage.id, 'side');
                  setMenuPageId(null);
                }}
              >
                {t('common.openInSidePeek')}
              </DropdownMenuItem>
              <DropdownMenuItem
                data-testid={`tree-action-center-peek-${menuPage.id}`}
                icon={<Square size={13} />}
                onClick={() => {
                  onOpenPageInPeek(menuPage.id, 'center');
                  setMenuPageId(null);
                }}
              >
                {t('nav.openInCenterPeek')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                data-testid={`tree-action-favorite-${menuPage.id}`}
                icon={<Star size={13} />}
                onClick={() => {
                  onToggleFavorite(menuPage.id);
                  setMenuPageId(null);
                }}
              >
                {menuPage.settings.isFavorite
                  ? t('nav.removeFromFavorites')
                  : t('nav.addToFavorites')}
              </DropdownMenuItem>
              <DropdownMenuItem
                data-testid={`tree-action-duplicate-${menuPage.id}`}
                icon={<Copy size={13} />}
                onClick={() => {
                  onDuplicatePage(menuPage.id);
                  setMenuPageId(null);
                }}
              >
                {t('common.duplicate')}
              </DropdownMenuItem>
              <DropdownMenuItem
                data-testid={`tree-action-move-${menuPage.id}`}
                icon={<FolderInput size={13} />}
                onClick={() => {
                  onOpenMoveModal(menuPage.id);
                  setMenuPageId(null);
                }}
              >
                {t('common.moveTo')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                data-testid={`tree-action-trash-${menuPage.id}`}
                icon={<Trash2 size={13} />}
                destructive
                onClick={() => {
                  onTrashPage(menuPage.id);
                  setMenuPageId(null);
                }}
              >
                {t('common.moveToTrash')}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenu>
      )}

      {/* Portal: Per-teamspace Context Menu */}
      {menuTeamspace !== null && (
        <DropdownMenu
          id={teamspaceMenuDomId}
          open={true}
          onOpenChange={(open) => {
            if (!open) setTeamspaceMenuId(null);
          }}
          anchorRef={teamspaceMenuAnchorRef}
          side="right"
          align="start"
          sideOffset={6}
          data-testid={menuTeamspace ? `teamspace-menu-${menuTeamspace.id}` : 'teamspace-menu'}
          ariaLabel={t('nav.teamspaceActions')}
          className="w-48"
        >
          {menuTeamspace && (
            <>
              <DropdownMenuItem
                data-testid={`teamspace-edit-${menuTeamspace.id}`}
                icon={<Pencil size={13} />}
                onClick={() => openEditTeamspaceModal(menuTeamspace)}
              >
                {t('nav.renameAndSettings')}
              </DropdownMenuItem>
              <DropdownMenuItem
                data-testid={`teamspace-archive-${menuTeamspace.id}`}
                icon={<Archive size={13} />}
                destructive
                onClick={() => {
                  onArchiveTeamspace(menuTeamspace.id);
                  setTeamspaceMenuId(null);
                }}
              >
                {t('nav.archiveTeamspace')}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenu>
      )}

      {/* Move-To Dialog */}
      {moveSourcePage !== null && (
        <Dialog
          open={true}
          onOpenChange={(open) => {
            if (!open) onOpenMoveModal(null);
          }}
          title={t('nav.movePage')}
          ariaLabelledBy={moveModalTitleId}
          data-testid="move-to-modal"
          className="p-4 space-y-3"
        >
          {moveSourcePage && (
            <>
              <div className="flex items-center justify-between">
                <h3 id={moveModalTitleId} className="text-sm font-semibold">
                  {t('nav.moveTitleTo', { title: moveSourcePage.title || t('common.newPage') })}
                </h3>
                <IconButton
                  size="sm"
                  onClick={() => onOpenMoveModal(null)}
                  aria-label={t('nav.close')}
                >
                  <X size={15} />
                </IconButton>
              </div>

              <div className="relative">
                <Search
                  size={14}
                  className="absolute left-2.5 top-2 opacity-60"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  aria-label={t('nav.searchDestinationPage')}
                  data-testid="move-to-search"
                  value={moveQuery}
                  onChange={(e) => setMoveQuery(e.target.value)}
                  placeholder={t('nav.searchDestinationPage2')}
                  autoFocus
                  className="w-full rounded-[6px] border bg-transparent py-1.5 pl-8 pr-3 text-xs outline-none focus:border-[#2383e2]"
                  style={{ borderColor: 'var(--yesson-border-strong, var(--yesson-border))' }}
                />
              </div>

              <div className="max-h-60 overflow-y-auto space-y-0.5">
                <button
                  type="button"
                  data-testid="move-target-root"
                  className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-xs yesson-hover cursor-pointer"
                  onClick={() => {
                    onMovePage(moveSourcePage.id, null, undefined, undefined, {
                      section: 'private',
                      teamspaceId: null,
                    });
                    onOpenMoveModal(null);
                    setMoveQuery('');
                  }}
                >
                  <Home size={13} className="opacity-65" />
                  <span className="font-medium">{t('nav.privateWorkspaceRoot')}</span>
                </button>
                {workspaceTeamspaces.map((ts) => (
                  <button
                    key={`move-ts-${ts.id}`}
                    type="button"
                    data-testid={`move-target-teamspace-${ts.id}`}
                    className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-xs yesson-hover cursor-pointer"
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
                    <span className="font-medium truncate">
                      {t('nav.teamspaceName', { name: ts.name })}
                    </span>
                  </button>
                ))}
                {moveCandidates.map((cand) => (
                  <button
                    key={cand.id}
                    type="button"
                    data-testid={`move-target-${cand.id}`}
                    className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-xs yesson-hover cursor-pointer"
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
                    <span className="truncate">{cand.title || t('common.newPage')}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </Dialog>
      )}

      {/* Floating Bottom-Left Trash Popover (414×361px Notion 2026 spec) */}
      {trashOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <PortalParentContext.Provider value={trashPopoverId}>
            <div
              ref={trashPopoverRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-labelledby={trashTitleId}
              data-yesson-portal-id={trashPopoverId}
              data-testid="trash-modal"
              className="yesson-animate-popover-in fixed bottom-3 left-3 z-[var(--yesson-z-popover,65)] flex h-[361px] w-[414px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-64px)] flex-col overflow-hidden rounded-[var(--yesson-radius-popover)] border outline-none"
              style={{
                backgroundColor: 'var(--yesson-bg-elevated)',
                borderColor: 'var(--yesson-border)',
                boxShadow: 'var(--yesson-shadow-popover)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <h2 id={trashTitleId} className="sr-only">
                {t('nav.trash')}
              </h2>
              {/* Search Header */}
              <div
                className="flex shrink-0 items-center gap-1.5 border-b px-2.5 py-2"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <div
                  className="yesson-input-shell relative flex-1 rounded-[6px] border"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg)',
                  }}
                >
                  <Search
                    size={13}
                    className="pointer-events-none absolute left-2 top-1.5 opacity-60"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    aria-label={t('nav.searchPagesInTrash')}
                    data-testid="trash-search-input"
                    value={trashQuery}
                    onChange={(e) => setTrashQuery(e.target.value)}
                    placeholder={t('nav.searchPagesInTrash')}
                    autoFocus
                    className="w-full bg-transparent py-1 pl-7 pr-2.5 text-xs outline-none"
                  />
                </div>
                <IconButton
                  size="sm"
                  data-testid="close-trash-modal"
                  onClick={() => onTrashOpenChange(false)}
                  aria-label={t('nav.closeTrash')}
                >
                  <X size={14} />
                </IconButton>
              </div>

              {/* Filter Chips Row: Last edited by / In / Teamspaces */}
              <div
                data-testid="trash-filter-chips"
                className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-2.5 py-1.5"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                }}
              >
                <Select
                  ariaLabel={t('nav.lastEditedBy')}
                  data-testid="trash-filter-edited-by"
                  value={trashEditedBy}
                  onValueChange={setTrashEditedBy}
                  className="h-6 rounded-full px-2 text-[11px]"
                  options={[
                    { value: '', label: t('nav.lastEditedBy') },
                    ...trashAuthors.map((author) => ({
                      value: author,
                      label: author,
                    })),
                  ]}
                />
                <Select
                  ariaLabel={t('nav.inLocation')}
                  data-testid="trash-filter-in"
                  value={trashInFilter}
                  onValueChange={setTrashInFilter}
                  className="h-6 rounded-full px-2 text-[11px]"
                  options={[
                    { value: '', label: t('nav.in') },
                    { value: 'private', label: t('common.private') },
                    { value: 'teamspace', label: t('common.teamspaces') },
                    { value: 'shared', label: t('nav.shared') },
                  ]}
                />
                <Select
                  ariaLabel={t('common.teamspaces')}
                  data-testid="trash-filter-teamspace"
                  value={trashTeamspaceFilter}
                  onValueChange={setTrashTeamspaceFilter}
                  className="h-6 rounded-full px-2 text-[11px]"
                  options={[
                    { value: '', label: t('common.teamspaces') },
                    ...workspaceTeamspaces.map((ts) => ({
                      value: ts.id,
                      label: `${ts.icon} ${ts.name}`,
                    })),
                  ]}
                />
              </div>

              {/* Trashed Pages List */}
              <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
                {filteredTrash.length === 0 ? (
                  <p
                    className="py-10 text-center text-xs"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {trashedPages.length === 0
                      ? t('nav.trashIsEmpty')
                      : t('nav.noMatchingPagesInTrash')}
                  </p>
                ) : (
                  filteredTrash.map((item) => (
                    <div
                      key={item.id}
                      data-testid={`trash-item-${item.id}`}
                      className="group flex items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-xs yesson-hover transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <PageIconDisplay icon={item.icon} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">
                            {item.title || t('common.newPage')}
                          </div>
                          {item.teamspaceId && (
                            <div
                              className="truncate text-[10px]"
                              style={{ color: 'var(--yesson-text-muted)' }}
                            >
                              {workspaceTeamspaces.find((t) => t.id === item.teamspaceId)?.name ??
                                t('common.teamspace')}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                        <Tooltip content={t('nav.restore')} side="top">
                          <IconButton
                            size="sm"
                            aria-label={t('nav.restore')}
                            data-testid={`trash-restore-${item.id}`}
                            onClick={() => onRestorePage(item.id)}
                          >
                            <RotateCcw size={13} />
                          </IconButton>
                        </Tooltip>
                        <Tooltip content={t('nav.deletePermanently')} side="top">
                          <IconButton
                            size="sm"
                            aria-label={t('nav.deletePermanently')}
                            data-testid={`trash-delete-permanent-${item.id}`}
                            style={{ color: 'var(--yesson-danger)' }}
                            onClick={() => onPermanentDeletePage(item.id)}
                          >
                            <Trash2 size={13} />
                          </IconButton>
                        </Tooltip>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* 30-Day Retention Footer */}
              <div
                data-testid="trash-retention-footer"
                className="shrink-0 border-t px-3 py-2 text-[11px]"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                  color: 'var(--yesson-text-muted)',
                }}
              >
                {t('nav.pagesInTrashForOver30')}
              </div>
            </div>
          </PortalParentContext.Provider>,
          document.body,
        )}

      {/* Create / Edit Teamspace Dialog */}
      {teamspaceModalOpen && (
        <Dialog
          open={true}
          onOpenChange={onTeamspaceModalOpenChange}
          title={editingTeamspaceId ? t('nav.editTeamspace') : t('nav.createTeamspace')}
          ariaLabelledBy={teamspaceModalTitleId}
          data-testid="teamspace-modal"
          className="p-4"
        >
          <form onSubmit={handleSubmitTeamspace} className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 id={teamspaceModalTitleId} className="text-sm font-semibold">
                {editingTeamspaceId ? t('nav.teamspaceSettings') : t('nav.createATeamspace')}
              </h3>
              <IconButton
                size="sm"
                data-testid="close-teamspace-modal"
                onClick={() => onTeamspaceModalOpenChange(false)}
                aria-label={t('nav.close')}
              >
                <X size={15} />
              </IconButton>
            </div>

            <div className="space-y-1">
              <label
                htmlFor={`${sidebarId}-ts-name`}
                className="block text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('nav.iconAndName')}
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  aria-label={t('nav.teamspaceIcon')}
                  data-testid="teamspace-icon-input"
                  value={tsIcon}
                  onChange={(e) => setTsIcon(e.target.value)}
                  className="w-12 rounded-[6px] border bg-transparent px-2 py-1.5 text-center text-sm outline-none focus:border-[var(--yesson-accent)]"
                  style={{ borderColor: 'var(--yesson-control-border, var(--yesson-border))' }}
                  maxLength={8}
                />
                <input
                  id={`${sidebarId}-ts-name`}
                  type="text"
                  data-testid="teamspace-name-input"
                  value={tsName}
                  onChange={(e) => setTsName(e.target.value)}
                  placeholder={t('nav.eGEngineeringDesignOperations')}
                  autoFocus
                  required
                  className="flex-1 rounded-[6px] border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-[var(--yesson-accent)]"
                  style={{ borderColor: 'var(--yesson-control-border, var(--yesson-border))' }}
                />
              </div>
              <div className="flex items-center gap-1 pt-1">
                {['🏛️', '⚙️', '🚀', '🎨', '🛡️', '📚'].map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    aria-label={t('nav.chooseIconEmoji', { emoji })}
                    className={`rounded px-1.5 py-0.5 text-xs yesson-hover cursor-pointer ${
                      tsIcon === emoji
                        ? 'ring-1 ring-[var(--yesson-accent)] bg-[var(--yesson-accent-subtle)]'
                        : ''
                    }`}
                    onClick={() => setTsIcon(emoji)}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor={`${sidebarId}-ts-desc`}
                className="block text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('nav.description')}
              </label>
              <input
                id={`${sidebarId}-ts-desc`}
                type="text"
                data-testid="teamspace-description-input"
                value={tsDescription}
                onChange={(e) => setTsDescription(e.target.value)}
                placeholder={t('nav.whatIsThisTeamspaceFor')}
                className="w-full rounded-[6px] border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-[#2383e2]"
                style={{ borderColor: 'var(--yesson-border-strong, var(--yesson-border))' }}
              />
            </div>

            <div className="space-y-1">
              <label
                className="block text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('nav.visibility')}
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['open', 'closed', 'private'] as const).map((vis) => (
                  <button
                    key={vis}
                    type="button"
                    data-testid={`teamspace-visibility-${vis}`}
                    className={`rounded-[6px] border px-2 py-1.5 text-left cursor-pointer ${
                      tsVisibility === vis
                        ? 'border-[#2383e2] bg-[#2383e2]/12 font-semibold'
                        : 'yesson-hover'
                    }`}
                    style={{
                      borderColor: tsVisibility === vis ? undefined : 'var(--yesson-border)',
                    }}
                    onClick={() => setTsVisibility(vis)}
                  >
                    <div className="first-letter:uppercase">{t(`common.visibility.${vis}`)}</div>
                    <div
                      className="text-[10px] font-normal"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {vis === 'open'
                        ? t('nav.anyoneCanJoin')
                        : vis === 'closed'
                          ? t('nav.visibleInviteOnly')
                          : t('nav.hiddenInviteOnly')}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {tsVisibility !== 'private' && (
              <div
                onClick={() => setTsIsDefault((v) => !v)}
                className="flex items-center justify-between gap-2 rounded-[6px] border px-2.5 py-2 cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <div>
                  <div className="font-medium text-[11.5px]">{t('nav.defaultForNewMembers')}</div>
                  <div className="text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    {t('nav.autoJoinNewWorkspaceMembersInto')}
                  </div>
                </div>
                <Checkbox
                  ariaLabel={t('nav.defaultForNewMembers')}
                  data-testid="teamspace-default-checkbox"
                  checked={tsIsDefault}
                  onCheckedChange={setTsIsDefault}
                />
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() => onTeamspaceModalOpenChange(false)}
              >
                {t('common.cancel')}
              </Button>
              <Button variant="primary" size="sm" type="submit" data-testid="teamspace-submit-btn">
                {editingTeamspaceId ? t('nav.saveChanges') : t('nav.createTeamspace')}
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
