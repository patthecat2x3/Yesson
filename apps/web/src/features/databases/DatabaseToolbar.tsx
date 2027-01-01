import {
  type CollectionViewType,
  type DatabaseFilter,
  type DatabaseSort,
  type DependencyShiftMode,
  type FilterCondition,
  type FilterOperator,
  type PropertyOptionColor,
  type PropertyType,
} from '@yesson/contracts';
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
  Popover,
  Select,
  Tooltip,
} from '@yesson/ui';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Calendar,
  ChevronDown,
  ClipboardList,
  Code2,
  Copy,
  Database,
  Filter,
  GanttChart,
  Kanban,
  LayoutDashboard,
  LayoutGrid,
  Link2,
  List,
  Lock,
  MapPin,
  Maximize2,
  MoreHorizontal,
  Newspaper,
  Pencil,
  Plus,
  Repeat,
  Search,
  Settings2,
  Star,
  Table2,
  Trash2,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientPropertyDef,
  getOperatorsForPropertyType,
  getSelectOptions,
  isAndFilter,
  isFilterCondition,
  isOrFilter,
} from './types';
import { ViewSettingsPopover, type ViewSettingsPane } from './ViewSettingsPopover';
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { MessageKey } from '../../lib/i18n/types';

function countFilterRules(filter: DatabaseFilter | null): number {
  if (!filter) return 0;
  if (isAndFilter(filter)) return filter.and.reduce((s, c) => s + countFilterRules(c), 0);
  if (isOrFilter(filter)) return filter.or.reduce((s, c) => s + countFilterRules(c), 0);
  return 1;
}

function flattenTopLevelConditions(filter: DatabaseFilter | null): {
  conditions: FilterCondition[];
  isComplex: boolean;
} {
  if (!filter) return { conditions: [], isComplex: false };
  if (isFilterCondition(filter)) return { conditions: [filter], isComplex: false };
  if (isAndFilter(filter)) {
    const simple = filter.and.every((c) => isFilterCondition(c));
    if (simple) {
      return { conditions: filter.and as FilterCondition[], isComplex: false };
    }
    const flat: FilterCondition[] = [];
    const walk = (node: DatabaseFilter) => {
      if (isFilterCondition(node)) flat.push(node);
      else if (isAndFilter(node)) node.and.forEach(walk);
      else if (isOrFilter(node)) node.or.forEach(walk);
    };
    walk(filter);
    return { conditions: flat, isComplex: true };
  }
  const flat: FilterCondition[] = [];
  const walk = (node: DatabaseFilter) => {
    if (isFilterCondition(node)) flat.push(node);
    else if (isAndFilter(node)) node.and.forEach(walk);
    else if (isOrFilter(node)) node.or.forEach(walk);
  };
  walk(filter);
  return { conditions: flat, isComplex: true };
}

function buildFilterFromConditions(conditions: FilterCondition[]): DatabaseFilter | null {
  if (conditions.length === 0) return null;
  if (conditions.length === 1) return conditions[0]!;
  return { and: conditions };
}

function getViewIcon(type: CollectionViewType) {
  switch (type) {
    case 'board':
      return <Kanban className="h-3.5 w-3.5" />;
    case 'list':
      return <List className="h-3.5 w-3.5" />;
    case 'gallery':
      return <LayoutGrid className="h-3.5 w-3.5" />;
    case 'calendar':
      return <Calendar className="h-3.5 w-3.5" />;
    case 'timeline':
      return <GanttChart className="h-3.5 w-3.5" />;
    case 'chart':
      return <BarChart3 className="h-3.5 w-3.5" />;
    case 'feed':
      return <Newspaper className="h-3.5 w-3.5" />;
    case 'map':
      return <MapPin className="h-3.5 w-3.5" />;
    case 'form':
      return <ClipboardList className="h-3.5 w-3.5" />;
    case 'dashboard':
      return <LayoutDashboard className="h-3.5 w-3.5" />;
    case 'custom':
      return <Code2 className="h-3.5 w-3.5" />;
    default:
      return <Table2 className="h-3.5 w-3.5" />;
  }
}

const ADD_VIEW_GRID: Array<{ type: CollectionViewType; label: MessageKey }> = [
  { type: 'table', label: 'databases.table' },
  { type: 'board', label: 'databases.board' },
  { type: 'gallery', label: 'databases.gallery' },
  { type: 'list', label: 'databases.list' },
  { type: 'chart', label: 'databases.chart' },
  { type: 'dashboard', label: 'databases.dashboard' },
  { type: 'timeline', label: 'databases.timeline' },
  { type: 'feed', label: 'databases.feed' },
  { type: 'map', label: 'databases.map' },
  { type: 'calendar', label: 'databases.calendar' },
  { type: 'form', label: 'databases.form' },
  { type: 'custom', label: 'common.custom' },
];

export interface DatabaseToolbarProps {
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  views: readonly ClientCollectionView[];
  activeView: ClientCollectionView;
  mode: 'full-page' | 'inline' | 'linked';
  isLinked: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSelectView: (viewId: string) => void;
  onCreateView: (type: CollectionViewType, name: string) => void;
  onRenameView: (viewId: string, name: string) => void;
  onDuplicateView: (viewId: string) => void;
  onDeleteView: (viewId: string) => void;
  onReorderViews: (fromIndex: number, toIndex: number) => void;
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onOpenAdvancedFilter: () => void;
  onAddRow: () => void;
  onAddRowFromTemplate: (templateId: string) => void;
  onOpenNewTemplate: () => void;
  onEditTemplate: (templateId: string) => void;
  onDuplicateTemplate: (templateId: string) => void;
  onDeleteTemplate: (templateId: string) => void;
  onSetDefaultTemplate: (templateId: string | null, scope: 'all' | 'view') => void;
  onAddProperty: (name: string, type: PropertyType) => void;
  onUpdateProperty: (
    propertyId: string,
    patch: Partial<Pick<ClientPropertyDef, 'name' | 'type' | 'config' | 'isVisible'>>,
  ) => void;
  onDuplicateProperty: (propertyId: string) => void;
  onDeleteProperty: (propertyId: string) => void;
  onAddSelectOption: (propertyId: string, name: string, color?: PropertyOptionColor) => void;
  onUpdateSelectOption: (
    propertyId: string,
    optionId: string,
    patch: { name?: string; color?: PropertyOptionColor },
  ) => void;
  onDeleteSelectOption: (propertyId: string, optionId: string) => void;
  onEditFormula?: (property: ClientPropertyDef, anchorEl?: HTMLElement | null) => void;
  onToggleLock: () => void;
  onToggleSubItems?: (() => void) | undefined;
  onToggleDependencies?: (() => void) | undefined;
  onChangeDependencyShiftMode?: ((mode: DependencyShiftMode) => void) | undefined;
  onOpenPageLayoutBuilder?: (() => void) | undefined;
  onOpenAutomations?: (() => void) | undefined;
  onToggleTasksDatabase?: (() => void) | undefined;
  onRenameCollection?: ((title: string) => void) | undefined;
  onExpandFullPage?: (() => void) | undefined;
  onCreateNewDataSource?: (() => void) | undefined;
  onOpenCsvImport?: (() => void) | undefined;
  onOpenCsvMerge?: (() => void) | undefined;
  onExportCsv?: ((scope: 'view' | 'full') => void) | undefined;
  exportDisabled?: boolean | undefined;
  isOffline?: boolean | undefined;
}

export function DatabaseToolbar({
  collection,
  allCollections,
  views,
  activeView,
  mode,
  isLinked,
  searchQuery,
  onSearchChange,
  onSelectView,
  onCreateView,
  onRenameView,
  onDuplicateView,
  onDeleteView,
  onReorderViews,
  onUpdateView,
  onOpenAdvancedFilter,
  onAddRow,
  onAddRowFromTemplate,
  onOpenNewTemplate,
  onEditTemplate,
  onDuplicateTemplate,
  onDeleteTemplate,
  onSetDefaultTemplate,
  onAddProperty,
  onUpdateProperty,
  onDuplicateProperty,
  onDeleteProperty,
  onAddSelectOption,
  onUpdateSelectOption,
  onDeleteSelectOption,
  onEditFormula,
  onToggleLock,
  onToggleSubItems,
  onToggleDependencies,
  onChangeDependencyShiftMode,
  onOpenPageLayoutBuilder,
  onOpenAutomations,
  onToggleTasksDatabase,
  onRenameCollection,
  onExpandFullPage,
  onCreateNewDataSource,
  onOpenCsvImport,
  onOpenCsvMerge,
  onExportCsv,
  exportDisabled = false,
  isOffline = false,
}: DatabaseToolbarProps) {
  const { t } = useI18n();
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const viewTabsScrollRef = useRef<HTMLDivElement | null>(null);
  const overflowBtnRef = useRef<HTMLButtonElement | null>(null);
  const [compactTabs, setCompactTabs] = useState(false);
  const [stackedToolbar, setStackedToolbar] = useState(false);
  const [tabStripWidth, setTabStripWidth] = useState(800);
  const [overflowPopoverOpen, setOverflowPopoverOpen] = useState(false);

  useEffect(() => {
    const el = viewTabsScrollRef.current;
    if (!el || compactTabs) return;
    const updateWidth = () => {
      const nextWidth = Math.floor(el.clientWidth);
      if (nextWidth > 0) setTabStripWidth(nextWidth);
    };
    updateWidth();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateWidth) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
    };
  }, [compactTabs, views.length, stackedToolbar]);

  // Dynamic whole-tab collapsing: never slice a tab or icon mid-frame
  const estimateTabWidth = (v: ClientCollectionView) => {
    const isActive = v.id === activeView.id;
    const labelPx = Math.min(136, Math.max(28, v.name.length * 6.8));
    return Math.ceil(labelPx + 34 + (isActive ? 18 : 0));
  };

  let visibleViews: ClientCollectionView[] = [...views];
  const overflowViews: ClientCollectionView[] = [];
  if (!compactTabs && views.length > 1) {
    const totalNeeded = views.reduce((acc, v) => acc + estimateTabWidth(v) + 2, 0);
    if (totalNeeded > tabStripWidth) {
      const budget = Math.max(120, tabStripWidth - 78); // reserve room for "N more ▾"
      const kept: ClientCollectionView[] = [];
      let used = 0;
      for (const v of views) {
        const w = estimateTabWidth(v) + 2;
        if (kept.length === 0 || used + w <= budget) {
          kept.push(v);
          used += w;
        } else {
          overflowViews.push(v);
        }
      }
      if (!kept.some((v) => v.id === activeView.id)) {
        const activeIdxInOverflow = overflowViews.findIndex((v) => v.id === activeView.id);
        if (activeIdxInOverflow >= 0) {
          const [activeItem] = overflowViews.splice(activeIdxInOverflow, 1);
          const displaced = kept.pop();
          if (displaced) overflowViews.unshift(displaced);
          if (activeItem) kept.push(activeItem);
        }
      }
      visibleViews = kept;
    }
  }
  const tabsOverflowing = overflowViews.length > 0;

  const [compactSwitcherOpen, setCompactSwitcherOpen] = useState(false);
  const [addViewOpen, setAddViewOpen] = useState(false);
  const [viewMenuTargetId, setViewMenuTargetId] = useState<string | null>(null);
  const [renamingViewId, setRenamingViewId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [dragTabIdx, setDragTabIdx] = useState<number | null>(null);

  const [filterBarOpen, setFilterBarOpen] = useState(false);
  const [addFilterOpen, setAddFilterOpen] = useState(false);
  const [editingFilterIdx, setEditingFilterIdx] = useState<number | null>(null);
  const [sortOpen, setSortOpen] = useState(false);
  const [editingSortIdx, setEditingSortIdx] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialPane, setSettingsInitialPane] = useState<ViewSettingsPane>('root');
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templateActionsId, setTemplateActionsId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  const compactSwitcherRef = useRef<HTMLButtonElement | null>(null);
  const addViewBtnRef = useRef<HTMLButtonElement | null>(null);
  const viewTabRefs = useRef<Record<string, HTMLElement | null>>({});
  const sortBtnRef = useRef<HTMLButtonElement | null>(null);
  const settingsBtnRef = useRef<HTMLButtonElement | null>(null);
  const templateBtnRef = useRef<HTMLButtonElement | null>(null);
  const addFilterBtnRef = useRef<HTMLButtonElement | null>(null);
  const filterPillRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const sortPillRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Responsive View Tab Bar via ResizeObserver (prevents 768px Calendar tab clipping, BUG-041)
  useEffect(() => {
    const el = toolbarRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 1000;
      setCompactTabs(width < 520);
      setStackedToolbar(width >= 520 && width < 760);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);

  const filterCount = countFilterRules(activeView.filter);
  const sortCount = activeView.sorts.length;
  const { conditions: topConditions, isComplex: isComplexFilter } = flattenTopLevelConditions(
    activeView.filter,
  );
  const showFilterSortBar = filterBarOpen || filterCount > 0 || sortCount > 0;
  const automationCount = (collection.automations ?? []).length;

  const handleCopyViewLink = () => {
    const url = new URL(window.location.href);
    url.searchParams.set('v', activeView.id);
    void navigator.clipboard?.writeText(url.toString());
  };

  const handleAddFilterForProperty = (prop: ClientPropertyDef) => {
    const ops = getOperatorsForPropertyType(prop.type);
    const defaultOp: FilterOperator = ops.includes('contains') ? 'contains' : (ops[0] ?? 'equals');
    const nextCond: FilterCondition = {
      property_id: prop.id,
      operator: defaultOp,
      value: prop.type === 'checkbox' ? true : '',
    };
    const nextConditions = [...topConditions, nextCond];
    onUpdateView((prev) => ({
      ...prev,
      filter: buildFilterFromConditions(nextConditions),
    }));
    setFilterBarOpen(true);
    setAddFilterOpen(false);
    const newIdx = nextConditions.length - 1;
    window.requestAnimationFrame(() => setEditingFilterIdx(newIdx));
  };

  const handleUpdateCondition = (idx: number, patch: Partial<FilterCondition>) => {
    const next = topConditions.map((c, i) => (i === idx ? { ...c, ...patch } : c));
    onUpdateView((prev) => ({
      ...prev,
      filter: buildFilterFromConditions(next),
    }));
  };

  const handleRemoveCondition = (idx: number) => {
    const next = topConditions.filter((_, i) => i !== idx);
    onUpdateView((prev) => ({
      ...prev,
      filter: buildFilterFromConditions(next),
    }));
    if (editingFilterIdx === idx) setEditingFilterIdx(null);
  };

  const formatConditionSummary = (cond: FilterCondition): string => {
    const prop = collection.properties.find((p) => p.id === cond.property_id);
    const opLabel = t(`databases.operator.${cond.operator}`);
    if (
      cond.operator === 'is_empty' ||
      cond.operator === 'is_not_empty' ||
      cond.operator === 'today' ||
      cond.operator === 'tomorrow' ||
      cond.operator === 'yesterday' ||
      cond.operator === 'past_week' ||
      cond.operator === 'next_week' ||
      cond.operator === 'this_month'
    ) {
      return `${prop?.name ?? t('common.property')}: ${opLabel}`;
    }
    let valLabel = '';
    if (
      prop &&
      (prop.type === 'select' || prop.type === 'status' || prop.type === 'multi_select')
    ) {
      const opt = getSelectOptions(prop).find((o) => o.id === cond.value || o.name === cond.value);
      valLabel = opt?.name ?? String(cond.value ?? '');
    } else if (typeof cond.value === 'boolean') {
      valLabel = cond.value ? t('databases.checked') : t('databases.unchecked');
    } else {
      valLabel = String(cond.value ?? '');
    }
    return valLabel
      ? `${prop?.name ?? t('common.property')}: ${valLabel}`
      : `${prop?.name ?? t('common.property')} ${opLabel}`;
  };

  const menuTargetView = viewMenuTargetId
    ? (views.find((v) => v.id === viewMenuTargetId) ?? null)
    : null;

  return (
    <div ref={toolbarRef} className="select-none" style={{ color: 'var(--yesson-text)' }}>
      {/* Database Title Row */}
      <div className="mb-1 flex items-center gap-2 px-1">
        {collection.icon && <span className="text-base">{collection.icon}</span>}
        {onRenameCollection ? (
          <input
            aria-label={t('databases.databaseTitle')}
            data-testid="database-title-input"
            value={collection.title}
            disabled={collection.isLocked}
            onChange={(e) => onRenameCollection(e.target.value)}
            placeholder={t('databases.untitledDatabase')}
            className={`min-w-0 flex-1 bg-transparent font-semibold focus:outline-none ${
              mode === 'full-page' ? 'text-2xl tracking-tight' : 'text-[16px]'
            }`}
            style={{ color: 'var(--yesson-text)' }}
          />
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="truncate text-[16px] font-semibold">{collection.title}</span>
            {isLinked && (
              <span
                data-testid="linked-db-badge"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
                style={{
                  backgroundColor: 'var(--yesson-accent-subtle)',
                  color: 'var(--yesson-accent)',
                }}
              >
                <Link2 className="h-2.5 w-2.5" />
                {t('databases.linked')}
              </span>
            )}
          </div>
        )}
        {collection.isLocked && (
          <span
            data-testid="db-locked-badge"
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--yesson-bg-yellow)',
              color: 'var(--yesson-color-yellow)',
            }}
          >
            <Lock className="h-3 w-3" />
            {t('common.locked')}
          </span>
        )}
      </div>

      {/* Main Responsive View Tab Bar + Right Action Cluster */}
      <div
        data-testid="db-toolbar-row"
        className="group/toolbar flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b pb-0"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        {/* Left: View Tabs (Wide) or Dropdown Pill (Narrow Inline) */}
        <div
          className={`flex min-w-0 items-center gap-0.5 ${
            stackedToolbar ? 'basis-full' : 'flex-1'
          }`}
        >
          {compactTabs ? (
            <>
              <button
                ref={compactSwitcherRef}
                type="button"
                data-testid="db-view-switcher-compact"
                onClick={() => setCompactSwitcherOpen((v) => !v)}
                className="mb-1 inline-flex items-center gap-1.5 rounded-[6px] px-2 py-1 text-xs font-medium yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text)' }}
              >
                {getViewIcon(activeView.type)}
                <span className="max-w-[140px] truncate">{activeView.name}</span>
                <ChevronDown className="h-3 w-3 opacity-60" />
              </button>
              <Popover
                open={compactSwitcherOpen}
                onOpenChange={setCompactSwitcherOpen}
                anchorRef={compactSwitcherRef}
                side="bottom"
                align="start"
                data-testid="db-view-switcher-popover"
                className="w-[220px] p-1"
              >
                <div className="space-y-0.5">
                  {views.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      data-testid={`db-view-tab-${v.type}`}
                      onClick={() => {
                        onSelectView(v.id);
                        setCompactSwitcherOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-xs yesson-hover cursor-pointer"
                      style={{
                        backgroundColor:
                          v.id === activeView.id ? 'var(--yesson-bg-active)' : undefined,
                        fontWeight: v.id === activeView.id ? 600 : 400,
                      }}
                    >
                      {getViewIcon(v.type)}
                      <span className="truncate flex-1 text-left">{v.name}</span>
                    </button>
                  ))}
                  <div className="my-1 h-px" style={{ backgroundColor: 'var(--yesson-border)' }} />
                  <button
                    type="button"
                    data-testid="db-add-view-btn"
                    onClick={() => {
                      setCompactSwitcherOpen(false);
                      setAddViewOpen(true);
                    }}
                    className="flex w-full items-center gap-1.5 rounded-[6px] px-2 py-1.5 text-xs yesson-hover cursor-pointer"
                    style={{ color: 'var(--yesson-accent)' }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t('databases.addView')}
                  </button>
                </div>
              </Popover>
            </>
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-0.5">
              <div
                ref={viewTabsScrollRef}
                data-testid="db-view-tabs"
                className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden"
              >
                {visibleViews.map((v) => {
                  const idx = views.findIndex((item) => item.id === v.id);
                  const isActive = v.id === activeView.id;
                  const isRenaming = renamingViewId === v.id;
                  return (
                    <div
                      key={v.id}
                      ref={(el) => {
                        viewTabRefs.current[v.id] = el;
                      }}
                      draggable={!collection.isLocked}
                      onDragStart={() => setDragTabIdx(idx)}
                      onDragOver={(e) => {
                        if (dragTabIdx !== null && dragTabIdx !== idx) e.preventDefault();
                      }}
                      onDrop={() => {
                        if (dragTabIdx !== null && dragTabIdx !== idx) {
                          onReorderViews(dragTabIdx, idx);
                        }
                        setDragTabIdx(null);
                      }}
                      onDragEnd={() => setDragTabIdx(null)}
                      className="relative flex shrink-0 items-center"
                      style={{
                        borderBottom: isActive
                          ? '2px solid var(--yesson-text)'
                          : '2px solid transparent',
                      }}
                    >
                      {isRenaming ? (
                        <input
                          autoFocus
                          aria-label={t('databases.renameView')}
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => {
                            if (renameDraft.trim()) onRenameView(v.id, renameDraft.trim());
                            setRenamingViewId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              if (renameDraft.trim()) onRenameView(v.id, renameDraft.trim());
                              setRenamingViewId(null);
                            } else if (e.key === 'Escape') {
                              setRenamingViewId(null);
                            }
                          }}
                          className="my-0.5 h-6 w-28 rounded border px-1.5 text-xs focus:outline-none"
                          style={{
                            backgroundColor: 'var(--yesson-bg)',
                            borderColor: 'var(--yesson-accent)',
                            color: 'var(--yesson-text)',
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          data-testid={`db-view-tab-${v.type}`}
                          onClick={() => {
                            if (isActive) {
                              setViewMenuTargetId((prev) => (prev === v.id ? null : v.id));
                            } else {
                              onSelectView(v.id);
                            }
                          }}
                          className="flex items-center gap-1 rounded-[5px] px-1.5 py-1.5 text-xs transition-colors yesson-hover cursor-pointer"
                          style={{
                            color: isActive ? 'var(--yesson-text)' : 'var(--yesson-text-muted)',
                            fontWeight: isActive ? 500 : 400,
                          }}
                        >
                          {getViewIcon(v.type)}
                          <span className="max-w-[136px] truncate">{v.name}</span>
                        </button>
                      )}
                      {isActive && !isRenaming && (
                        <button
                          type="button"
                          data-testid="db-view-tab-menu-btn"
                          aria-label={t('databases.viewOptions')}
                          onClick={(e) => {
                            e.stopPropagation();
                            setViewMenuTargetId((prev) => (prev === v.id ? null : v.id));
                          }}
                          className="rounded p-0.5 yesson-hover cursor-pointer"
                          style={{ color: 'var(--yesson-text-muted)' }}
                        >
                          <ChevronDown className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {tabsOverflowing && (
                <>
                  <Tooltip content={t('databases.allViews')} side="bottom">
                    <button
                      ref={overflowBtnRef}
                      type="button"
                      data-testid="db-view-tabs-overflow-btn"
                      aria-label={t('databases.countMoreViews', { count: overflowViews.length })}
                      onClick={() => setOverflowPopoverOpen((v) => !v)}
                      className="mb-0.5 flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[11px] font-medium yesson-hover cursor-pointer shrink-0 whitespace-nowrap"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      <span>{t('databases.countMore', { count: overflowViews.length })}</span>
                      <ChevronDown className="h-3 w-3" />
                    </button>
                  </Tooltip>
                  <Popover
                    open={overflowPopoverOpen}
                    onOpenChange={setOverflowPopoverOpen}
                    anchorRef={overflowBtnRef}
                    side="bottom"
                    align="end"
                    data-testid="db-view-overflow-popover"
                    ariaLabel={t('databases.allDatabaseViews')}
                    className="w-[210px] p-1"
                  >
                    <div className="space-y-0.5">
                      {views.map((v) => (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => {
                            onSelectView(v.id);
                            setOverflowPopoverOpen(false);
                          }}
                          className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-xs yesson-hover cursor-pointer"
                          style={{
                            backgroundColor:
                              v.id === activeView.id ? 'var(--yesson-bg-active)' : undefined,
                            fontWeight: v.id === activeView.id ? 600 : 400,
                            color: 'var(--yesson-text)',
                          }}
                        >
                          {getViewIcon(v.type)}
                          <span className="truncate flex-1 text-left">{v.name}</span>
                        </button>
                      ))}
                    </div>
                  </Popover>
                </>
              )}

              {/* Hover-revealed + Add View button pinned outside tab strip so it never clips/overlaps */}
              <Tooltip
                content={
                  isOffline
                    ? t('databases.addingViewsRequiresAnOnlineConnection')
                    : t('databases.addAView')
                }
                side="bottom"
              >
                <button
                  ref={addViewBtnRef}
                  type="button"
                  data-testid="db-add-view-btn"
                  disabled={collection.isLocked || isOffline}
                  aria-label={t('databases.addView')}
                  onClick={() => setAddViewOpen((v) => !v)}
                  className={`mb-0.5 ml-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] transition-opacity yesson-hover cursor-pointer disabled:pointer-events-none disabled:opacity-35 ${
                    addViewOpen
                      ? 'opacity-100'
                      : 'opacity-40 group-hover/toolbar:opacity-100 focus:opacity-100'
                  }`}
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
            </div>
          )}

          {/* Active View Tab Dropdown Menu */}
          {menuTargetView && (
            <DropdownMenu
              open={true}
              onOpenChange={(next) => {
                if (!next) setViewMenuTargetId(null);
              }}
              anchorRef={{ current: viewTabRefs.current[menuTargetView.id] ?? null }}
              data-testid="db-view-tab-menu"
            >
              <DropdownMenuItem
                icon={<Pencil className="h-3.5 w-3.5" />}
                onClick={() => {
                  setRenameDraft(menuTargetView.name);
                  setRenamingViewId(menuTargetView.id);
                  setViewMenuTargetId(null);
                }}
              >
                {t('databases.rename')}
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={<Settings2 className="h-3.5 w-3.5" />}
                onClick={() => {
                  setViewMenuTargetId(null);
                  setSettingsInitialPane('root');
                  setSettingsOpen(true);
                }}
              >
                {t('databases.editView')}
              </DropdownMenuItem>
              <DropdownMenuItem
                data-testid="db-view-duplicate-btn"
                icon={<Copy className="h-3.5 w-3.5" />}
                onClick={() => {
                  onDuplicateView(menuTargetView.id);
                  setViewMenuTargetId(null);
                }}
              >
                {t('common.duplicate')}
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={<Link2 className="h-3.5 w-3.5" />}
                onClick={() => {
                  handleCopyViewLink();
                  setViewMenuTargetId(null);
                }}
              >
                {t('databases.copyLinkToView')}
              </DropdownMenuItem>
              {views.length > 1 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    destructive
                    data-testid="db-view-delete-btn"
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={() => {
                      onDeleteView(menuTargetView.id);
                      setViewMenuTargetId(null);
                    }}
                  >
                    {t('databases.delete')}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenu>
          )}

          {/* 4x3 12-View Add View Grid Popover */}
          <Popover
            open={addViewOpen}
            onOpenChange={setAddViewOpen}
            anchorRef={compactTabs ? compactSwitcherRef : addViewBtnRef}
            side="bottom"
            align="start"
            data-testid="db-add-view-popover"
            ariaLabel={t('databases.addView')}
            className="w-[min(348px,calc(100vw-16px))] max-w-[calc(100vw-16px)] p-2.5"
          >
            <div
              className="mb-2 text-[11px] font-semibold"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('databases.addView')}
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
              {ADD_VIEW_GRID.map((item) => (
                <button
                  key={item.type}
                  type="button"
                  data-testid={`db-create-view-${item.type}`}
                  onClick={() => {
                    onCreateView(item.type, t(item.label));
                    setAddViewOpen(false);
                  }}
                  className="flex flex-col items-center justify-center gap-1 rounded-[8px] border px-2 py-2.5 text-[11px] font-medium transition-colors yesson-hover cursor-pointer"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                >
                  {getViewIcon(item.type)}
                  <span className="truncate">{t(item.label)}</span>
                </button>
              ))}
            </div>
            {onCreateNewDataSource && (
              <div className="mt-2 border-t pt-2" style={{ borderColor: 'var(--yesson-border)' }}>
                <button
                  type="button"
                  data-testid="db-new-data-source-btn"
                  onClick={() => {
                    onCreateNewDataSource();
                    setAddViewOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-xs yesson-hover cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  <Database className="h-3.5 w-3.5" />
                  {t('databases.newDataSource')}
                </button>
              </div>
            )}
          </Popover>
        </div>

        {/* Right Action Cluster: Filter, Sort, ⚡ Automations, 🔍 Search, ⤢ Expand, ⚙ View settings, Blue New | ⌄ */}
        <div className="mb-1 flex flex-wrap shrink-0 items-center gap-0.5 max-w-full">
          {/* Filter */}
          <Tooltip content={t('databases.filter')} side="bottom">
            <button
              type="button"
              data-testid="db-filter-btn"
              aria-label={t('databases.filterDatabase')}
              aria-expanded={filterBarOpen}
              onClick={() => setFilterBarOpen((v) => !v)}
              className="inline-flex h-7 items-center gap-1 rounded-[5px] px-2 text-xs transition-colors yesson-hover cursor-pointer"
              style={{
                color:
                  filterCount > 0 || filterBarOpen
                    ? 'var(--yesson-accent)'
                    : 'var(--yesson-text-muted)',
              }}
            >
              <Filter className="h-3.5 w-3.5" />
              {filterCount > 0 && <span className="font-medium">{filterCount}</span>}
            </button>
          </Tooltip>

          {/* Sort */}
          <Tooltip content={t('databases.sort')} side="bottom">
            <button
              ref={sortBtnRef}
              type="button"
              data-testid="db-sort-btn"
              aria-label={t('databases.sortDatabase')}
              aria-haspopup="dialog"
              aria-expanded={sortOpen}
              onClick={() => setSortOpen((v) => !v)}
              className="inline-flex h-7 items-center gap-1 rounded-[5px] px-2 text-xs transition-colors yesson-hover cursor-pointer"
              style={{
                color:
                  sortCount > 0 || sortOpen ? 'var(--yesson-accent)' : 'var(--yesson-text-muted)',
              }}
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              {sortCount > 0 && <span className="font-medium">{sortCount}</span>}
            </button>
          </Tooltip>

          <Popover
            open={sortOpen}
            onOpenChange={setSortOpen}
            anchorRef={sortBtnRef}
            side="bottom"
            align="end"
            data-testid="db-sort-popover"
            ariaLabel={t('databases.sort')}
            className="w-[min(300px,calc(100vw-16px))] max-w-[calc(100vw-16px)] p-2.5 space-y-2"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">{t('databases.sorts')}</span>
              {sortCount > 0 && (
                <button
                  type="button"
                  onClick={() => onUpdateView((prev) => ({ ...prev, sorts: [] }))}
                  className="text-[11px] hover:underline cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('databases.clearAll')}
                </button>
              )}
            </div>
            {activeView.sorts.length === 0 ? (
              <div className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('databases.noSortsApplied')}
              </div>
            ) : (
              <div className="space-y-1.5">
                {activeView.sorts.map((s, idx) => (
                  <div key={`${s.property_id}-${idx}`} className="flex items-center gap-1.5">
                    <Select
                      ariaLabel={t('databases.sortProperty')}
                      value={s.property_id}
                      onValueChange={(pid) =>
                        onUpdateView((prev) => ({
                          ...prev,
                          sorts: prev.sorts.map((item, i) =>
                            i === idx ? { ...item, property_id: pid } : item,
                          ),
                        }))
                      }
                      options={collection.properties.map((p) => ({ value: p.id, label: p.name }))}
                      className="flex-1"
                    />
                    <Select
                      ariaLabel={t('databases.sortDirection')}
                      value={s.direction}
                      onValueChange={(dir) =>
                        onUpdateView((prev) => ({
                          ...prev,
                          sorts: prev.sorts.map((item, i) =>
                            i === idx
                              ? { ...item, direction: dir as DatabaseSort['direction'] }
                              : item,
                          ),
                        }))
                      }
                      options={[
                        { value: 'ascending', label: t('databases.ascending') },
                        { value: 'descending', label: t('databases.descending') },
                      ]}
                      className="w-[108px]"
                    />
                    <button
                      type="button"
                      aria-label={t('databases.removeSort')}
                      onClick={() =>
                        onUpdateView((prev) => ({
                          ...prev,
                          sorts: prev.sorts.filter((_, i) => i !== idx),
                        }))
                      }
                      className="rounded p-1 yesson-hover cursor-pointer"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <button
              type="button"
              data-testid="db-add-sort-btn"
              onClick={() => {
                const first = collection.properties[0];
                if (!first) return;
                onUpdateView((prev) => ({
                  ...prev,
                  sorts: [...prev.sorts, { property_id: first.id, direction: 'ascending' }],
                }));
              }}
              className="flex w-full items-center gap-1.5 rounded-[6px] px-2 py-1.5 text-xs font-medium yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-accent)' }}
            >
              <Plus className="h-3.5 w-3.5" />
              {t('databases.addSort')}
            </button>
          </Popover>

          {/* ⚡ Automations */}
          {onOpenAutomations && (
            <Tooltip
              content={
                isOffline
                  ? t('databases.automationsRequireAnOnlineConnection')
                  : t('databases.automations')
              }
              side="bottom"
            >
              <button
                type="button"
                data-testid="db-automations-btn"
                aria-label={t('databases.databaseAutomations')}
                disabled={isOffline}
                onClick={onOpenAutomations}
                className="inline-flex h-7 items-center gap-0.5 rounded-[5px] px-1.5 text-xs transition-colors yesson-hover cursor-pointer disabled:pointer-events-none disabled:opacity-40"
                style={{
                  color: automationCount > 0 ? 'var(--yesson-accent)' : 'var(--yesson-text-muted)',
                }}
              >
                <Zap className="h-3.5 w-3.5" />
                {automationCount > 0 && (
                  <span className="text-[11px] font-medium">{automationCount}</span>
                )}
              </button>
            </Tooltip>
          )}

          {/* 🔍 Expandable Search (all visible properties, Escape closes) */}
          {searchOpen || searchQuery ? (
            <div
              className="flex h-7 items-center gap-1 rounded-[6px] border px-2"
              style={{
                borderColor: 'var(--yesson-border-strong)',
                backgroundColor: 'var(--yesson-bg)',
              }}
            >
              <Search
                className="h-3 w-3 shrink-0"
                style={{ color: 'var(--yesson-text-muted)' }}
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                autoFocus
                aria-label={t('databases.searchDatabaseRows')}
                data-testid="db-search-input"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    onSearchChange('');
                    setSearchOpen(false);
                  }
                }}
                placeholder={t('databases.typeToSearch')}
                className="w-24 sm:w-36 max-w-[38vw] bg-transparent text-xs focus:outline-none"
                style={{ color: 'var(--yesson-text)' }}
              />
              <button
                type="button"
                aria-label={t('common.closeSearch')}
                onClick={() => {
                  onSearchChange('');
                  setSearchOpen(false);
                }}
                className="rounded p-0.5 yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <Tooltip content={t('common.search')} side="bottom">
              <button
                type="button"
                data-testid="db-search-btn"
                aria-label={t('databases.searchDatabase')}
                onClick={() => setSearchOpen(true)}
                className="flex h-7 w-7 items-center justify-center rounded-[5px] transition-colors yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <Search className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          )}

          {/* ⤢ Expand Full-Page (inline/linked only) */}
          {mode !== 'full-page' && onExpandFullPage && (
            <Tooltip content={t('databases.openAsFullPage')} side="bottom">
              <button
                type="button"
                data-testid="db-expand-fullpage-btn"
                aria-label={t('databases.openDatabaseAsFullPage')}
                onClick={onExpandFullPage}
                className="flex h-7 w-7 items-center justify-center rounded-[5px] transition-colors yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          )}

          {/* ⚙ View settings (290px drill-down popover) */}
          <Tooltip content={t('databases.viewSettings')} side="bottom">
            <button
              ref={settingsBtnRef}
              type="button"
              data-testid="db-settings-btn"
              aria-label={t('databases.viewSettings')}
              aria-haspopup="dialog"
              aria-expanded={settingsOpen}
              onClick={() => {
                setSettingsInitialPane('root');
                setSettingsOpen((v) => !v);
              }}
              className="flex h-7 w-7 items-center justify-center rounded-[5px] transition-colors yesson-hover cursor-pointer"
              style={{
                color: settingsOpen ? 'var(--yesson-text)' : 'var(--yesson-text-muted)',
                backgroundColor: settingsOpen ? 'var(--yesson-bg-active)' : undefined,
              }}
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
          </Tooltip>

          <ViewSettingsPopover
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            anchorRef={settingsBtnRef}
            initialPane={settingsInitialPane}
            collection={collection}
            allCollections={allCollections}
            activeView={activeView}
            filterCount={filterCount}
            sortCount={sortCount}
            isLinked={isLinked}
            onRenameView={onRenameView}
            onUpdateView={onUpdateView}
            onOpenFilterBar={() => setFilterBarOpen(true)}
            onOpenSortPopover={() => setSortOpen(true)}
            onAddProperty={onAddProperty}
            onUpdateProperty={onUpdateProperty}
            onDuplicateProperty={onDuplicateProperty}
            onDeleteProperty={onDeleteProperty}
            onAddSelectOption={onAddSelectOption}
            onUpdateSelectOption={onUpdateSelectOption}
            onDeleteSelectOption={onDeleteSelectOption}
            onEditFormula={onEditFormula}
            onToggleLock={onToggleLock}
            onToggleSubItems={onToggleSubItems}
            onToggleDependencies={onToggleDependencies}
            onChangeDependencyShiftMode={onChangeDependencyShiftMode}
            onOpenPageLayoutBuilder={onOpenPageLayoutBuilder}
            onOpenAutomations={onOpenAutomations}
            onToggleTasksDatabase={onToggleTasksDatabase}
            onOpenCsvImport={onOpenCsvImport}
            onOpenCsvMerge={onOpenCsvMerge}
            onExportCsv={onExportCsv}
            exportDisabled={exportDisabled}
            onCopyViewLink={handleCopyViewLink}
          />

          {/* Read-only offline badge */}
          {isOffline && (
            <Tooltip content={t('databases.databaseViewsAreReadOnlyWhile')} side="bottom">
              <span
                data-testid="db-toolbar-offline-pill"
                className="mr-1 inline-flex h-6 items-center gap-1 rounded-[5px] px-2 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--yesson-status-warn-bg)',
                  color: 'var(--yesson-status-warn-fg)',
                }}
              >
                <WifiOff className="h-3 w-3 shrink-0" />
                <span>{t('common.readOnly')}</span>
              </span>
            </Tooltip>
          )}

          {/* Accent Split New | ⌄ Button (WCAG AA contrast) */}
          <div className="ml-1 inline-flex h-7 items-stretch overflow-hidden rounded-[6px]">
            <Tooltip
              content={
                isOffline
                  ? t('databases.creatingRowsIsDisabledWhileOffline')
                  : t('databases.newRow')
              }
              side="bottom"
            >
              <button
                type="button"
                data-testid="db-new-row-btn"
                disabled={isOffline}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onAddRow();
                }}
                className="flex items-center px-2.5 text-xs font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                {t('databases.new')}
              </button>
            </Tooltip>
            <Tooltip
              content={
                isOffline
                  ? t('databases.databaseTemplatesRequireAnOnlineConnection')
                  : t('databases.newFromTemplate')
              }
              side="bottom"
            >
              <button
                ref={templateBtnRef}
                type="button"
                data-testid="db-new-template-dropdown-btn"
                disabled={isOffline}
                aria-label={t('databases.newFromTemplate')}
                aria-haspopup="dialog"
                aria-expanded={templatesOpen}
                onClick={() => setTemplatesOpen((v) => !v)}
                className="flex items-center border-l px-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                  borderColor: 'rgba(255, 255, 255, 0.25)',
                }}
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          </div>

          <Popover
            open={templatesOpen}
            onOpenChange={(next) => {
              setTemplatesOpen(next);
              if (!next) setTemplateActionsId(null);
            }}
            anchorRef={templateBtnRef}
            side="bottom"
            align="end"
            data-testid="db-templates-dropdown"
            ariaLabel={t('databases.databaseTemplates')}
            className="w-[min(264px,calc(100vw-16px))] max-w-[calc(100vw-16px)] p-1.5"
          >
            <div
              className="mb-1 px-2 py-0.5 text-[11px] font-medium"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('databases.templatesForTitle', { title: collection.title })}
            </div>
            <div className="max-h-56 space-y-0.5 overflow-y-auto">
              {collection.templates.map((tpl) => {
                const isDefaultAll = collection.defaultTemplateId === tpl.id;
                const isDefaultView = activeView.defaultTemplateId === tpl.id;
                return (
                  <div
                    key={tpl.id}
                    className="group/tpl relative flex items-center justify-between gap-1 rounded-[6px] px-1.5 py-1 yesson-hover"
                  >
                    <button
                      type="button"
                      data-testid={`db-template-use-${tpl.id}`}
                      onClick={() => {
                        onAddRowFromTemplate(tpl.id);
                        setTemplatesOpen(false);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs cursor-pointer"
                    >
                      <span>{tpl.icon || '📄'}</span>
                      <span className="truncate font-medium">{tpl.name}</span>
                      {(isDefaultAll || isDefaultView) && (
                        <span
                          className="rounded px-1 py-0.5 text-[10px]"
                          style={{
                            backgroundColor: 'var(--yesson-accent-subtle)',
                            color: 'var(--yesson-accent)',
                          }}
                        >
                          {t('common.default')}
                        </span>
                      )}
                      {tpl.recurrence?.enabled && (
                        <span
                          data-testid={`db-template-repeat-badge-${tpl.id}`}
                          className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px]"
                          style={{
                            backgroundColor: 'var(--yesson-bg-purple)',
                            color: 'var(--yesson-color-purple)',
                          }}
                        >
                          <Repeat className="h-2.5 w-2.5" />
                          {tpl.recurrence.frequency}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label={t('databases.templateActionsForName', { name: tpl.name })}
                      onClick={(e) => {
                        e.stopPropagation();
                        setTemplateActionsId((prev) => (prev === tpl.id ? null : tpl.id));
                      }}
                      className="rounded p-1 yesson-hover cursor-pointer"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </button>
                    {templateActionsId === tpl.id && (
                      <div
                        className="absolute right-1 top-full z-[var(--yesson-z-popover,65)] mt-1 w-44 rounded-[8px] border p-1 shadow-lg"
                        style={{
                          backgroundColor: 'var(--yesson-bg-elevated)',
                          borderColor: 'var(--yesson-border)',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onEditTemplate(tpl.id);
                            setTemplatesOpen(false);
                          }}
                          className="flex w-full items-center gap-2 rounded-[5px] px-2 py-1 text-xs yesson-hover cursor-pointer"
                        >
                          <Pencil className="h-3 w-3" />
                          {t('databases.edit')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onSetDefaultTemplate(isDefaultAll ? null : tpl.id, 'all');
                            setTemplateActionsId(null);
                          }}
                          className="flex w-full items-center gap-2 rounded-[5px] px-2 py-1 text-xs yesson-hover cursor-pointer"
                        >
                          <Star className="h-3 w-3" />
                          {isDefaultAll ? t('databases.unsetDefault') : t('databases.setAsDefault')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onDuplicateTemplate(tpl.id);
                            setTemplateActionsId(null);
                          }}
                          className="flex w-full items-center gap-2 rounded-[5px] px-2 py-1 text-xs yesson-hover cursor-pointer"
                        >
                          <Copy className="h-3 w-3" />
                          {t('common.duplicate')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteTemplate(tpl.id);
                            setTemplateActionsId(null);
                          }}
                          className="flex w-full items-center gap-2 rounded-[5px] px-2 py-1 text-xs yesson-hover cursor-pointer"
                          style={{ color: 'var(--yesson-danger)' }}
                        >
                          <Trash2 className="h-3 w-3" />
                          {t('databases.delete')}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mt-1 border-t pt-1" style={{ borderColor: 'var(--yesson-border)' }}>
              <button
                type="button"
                data-testid="db-new-template-btn"
                onClick={() => {
                  onOpenNewTemplate();
                  setTemplatesOpen(false);
                }}
                className="flex w-full items-center gap-1.5 rounded-[6px] px-2 py-1.5 text-xs font-medium yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-accent)' }}
              >
                <Plus className="h-3.5 w-3.5" />
                {t('databases.newTemplate')}
              </button>
            </div>
          </Popover>
        </div>
      </div>

      {/* Clickable Inline Filter & Sort Pills Bar */}
      {showFilterSortBar && (
        <div
          data-testid="db-active-filter-bar"
          className="flex flex-wrap items-center gap-1.5 border-b py-1.5 px-1 text-xs"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          {/* Sort Pills */}
          {activeView.sorts.map((sort, idx) => {
            const prop = collection.properties.find((p) => p.id === sort.property_id);
            return (
              <div key={`sort-${sort.property_id}-${idx}`} className="inline-flex items-center">
                <button
                  ref={(el) => {
                    sortPillRefs.current[idx] = el;
                  }}
                  type="button"
                  data-testid={`db-sort-pill-${idx}`}
                  onClick={() => setEditingSortIdx((prev) => (prev === idx ? null : idx))}
                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--yesson-accent-subtle)',
                    borderColor: 'rgba(35, 131, 226, 0.3)',
                    color: 'var(--yesson-accent)',
                  }}
                >
                  {sort.direction === 'ascending' ? (
                    <ArrowUp className="h-3 w-3" />
                  ) : (
                    <ArrowDown className="h-3 w-3" />
                  )}
                  <span>{prop?.name ?? t('common.property')}</span>
                  <ChevronDown className="h-3 w-3 opacity-70" />
                  <span
                    role="button"
                    aria-label={t('databases.removeSort')}
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateView((prev) => ({
                        ...prev,
                        sorts: prev.sorts.filter((_, i) => i !== idx),
                      }));
                    }}
                    className="ml-0.5 rounded-full p-0.5 yesson-hover"
                  >
                    <X className="h-2.5 w-2.5" />
                  </span>
                </button>
                <Popover
                  open={editingSortIdx === idx}
                  onOpenChange={(next) => {
                    if (!next) setEditingSortIdx(null);
                  }}
                  anchorRef={{ current: sortPillRefs.current[idx] ?? null }}
                  side="bottom"
                  align="start"
                  className="w-[240px] p-2 space-y-2"
                >
                  <Select
                    ariaLabel={t('databases.sortProperty')}
                    value={sort.property_id}
                    onValueChange={(pid) =>
                      onUpdateView((prev) => ({
                        ...prev,
                        sorts: prev.sorts.map((s, i) =>
                          i === idx ? { ...s, property_id: pid } : s,
                        ),
                      }))
                    }
                    options={collection.properties.map((p) => ({ value: p.id, label: p.name }))}
                    className="w-full"
                  />
                  <Select
                    ariaLabel={t('databases.sortDirection')}
                    value={sort.direction}
                    onValueChange={(dir) =>
                      onUpdateView((prev) => ({
                        ...prev,
                        sorts: prev.sorts.map((s, i) =>
                          i === idx ? { ...s, direction: dir as DatabaseSort['direction'] } : s,
                        ),
                      }))
                    }
                    options={[
                      { value: 'ascending', label: t('databases.ascending') },
                      { value: 'descending', label: t('databases.descending') },
                    ]}
                    className="w-full"
                  />
                </Popover>
              </div>
            );
          })}

          {/* Filter Pills */}
          {topConditions.map((cond, idx) => {
            const prop = collection.properties.find((p) => p.id === cond.property_id);
            const ops = prop ? getOperatorsForPropertyType(prop.type) : ['equals' as const];
            const selectOpts = prop ? getSelectOptions(prop) : [];
            const needsValue = ![
              'is_empty',
              'is_not_empty',
              'today',
              'tomorrow',
              'yesterday',
              'past_week',
              'next_week',
              'this_month',
            ].includes(cond.operator);

            return (
              <div key={`filter-${cond.property_id}-${idx}`} className="inline-flex items-center">
                <button
                  ref={(el) => {
                    filterPillRefs.current[idx] = el;
                  }}
                  type="button"
                  data-testid={`db-filter-pill-${idx}`}
                  onClick={() => {
                    if (isComplexFilter) {
                      onOpenAdvancedFilter();
                    } else {
                      setEditingFilterIdx((prev) => (prev === idx ? null : idx));
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--yesson-accent-subtle)',
                    borderColor: 'rgba(35, 131, 226, 0.3)',
                    color: 'var(--yesson-accent)',
                  }}
                >
                  <span>{formatConditionSummary(cond)}</span>
                  <ChevronDown className="h-3 w-3 opacity-70" />
                  <span
                    role="button"
                    data-testid={`db-filter-pill-remove-${idx}`}
                    aria-label={t('databases.removeFilter')}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isComplexFilter) {
                        onUpdateView((prev) => ({ ...prev, filter: null }));
                      } else {
                        handleRemoveCondition(idx);
                      }
                    }}
                    className="ml-0.5 rounded-full p-0.5 yesson-hover"
                  >
                    <X className="h-2.5 w-2.5" />
                  </span>
                </button>

                {!isComplexFilter && (
                  <Popover
                    open={editingFilterIdx === idx}
                    onOpenChange={(next) => {
                      if (!next) setEditingFilterIdx(null);
                    }}
                    anchorRef={{ current: filterPillRefs.current[idx] ?? null }}
                    side="bottom"
                    align="start"
                    data-testid={`db-filter-pill-popover-${idx}`}
                    className="w-[min(260px,calc(100vw-16px))] max-w-[calc(100vw-16px)] p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium">
                        {prop?.name ?? t('databases.filter')}
                      </span>
                      <Select
                        ariaLabel={t('databases.filterOperator')}
                        value={cond.operator}
                        onValueChange={(op) =>
                          handleUpdateCondition(idx, { operator: op as FilterOperator })
                        }
                        options={ops.map((o) => ({
                          value: o,
                          label: t(`databases.operator.${o}`),
                        }))}
                        className="h-6 text-[11px]"
                      />
                    </div>
                    {needsValue && (
                      <>
                        {prop &&
                        (prop.type === 'select' ||
                          prop.type === 'status' ||
                          prop.type === 'multi_select') ? (
                          <div className="max-h-44 space-y-0.5 overflow-y-auto">
                            {selectOpts.map((o) => {
                              const active = cond.value === o.id || cond.value === o.name;
                              return (
                                <button
                                  key={o.id}
                                  type="button"
                                  onClick={() => handleUpdateCondition(idx, { value: o.id })}
                                  className="flex w-full items-center justify-between rounded-[5px] px-2 py-1 text-xs yesson-hover cursor-pointer"
                                  style={{
                                    backgroundColor: active ? 'var(--yesson-bg-active)' : undefined,
                                  }}
                                >
                                  <span>{o.name}</span>
                                  {active && (
                                    <span style={{ color: 'var(--yesson-accent)' }}>✓</span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        ) : prop?.type === 'checkbox' ? (
                          <Select
                            ariaLabel={t('databases.checkboxFilterValue')}
                            value={cond.value ? 'true' : 'false'}
                            onValueChange={(v) =>
                              handleUpdateCondition(idx, { value: v === 'true' })
                            }
                            options={[
                              { value: 'true', label: t('databases.checked') },
                              { value: 'false', label: t('databases.unchecked') },
                            ]}
                            className="w-full"
                          />
                        ) : (
                          <input
                            autoFocus
                            data-testid={`db-filter-pill-input-${idx}`}
                            type={
                              prop?.type === 'number'
                                ? 'number'
                                : prop?.type === 'date'
                                  ? 'date'
                                  : 'text'
                            }
                            value={String(cond.value ?? '')}
                            onChange={(e) =>
                              handleUpdateCondition(idx, {
                                value:
                                  prop?.type === 'number' && e.target.value !== ''
                                    ? Number(e.target.value)
                                    : e.target.value,
                              })
                            }
                            placeholder={t('databases.typeAValue')}
                            className="h-7 w-full rounded-[6px] border px-2 text-xs focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
                            style={{
                              backgroundColor: 'var(--yesson-bg)',
                              borderColor: 'var(--yesson-border-strong)',
                              color: 'var(--yesson-text)',
                            }}
                          />
                        )}
                      </>
                    )}
                    <div
                      className="flex items-center justify-between border-t pt-1.5"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <button
                        type="button"
                        onClick={() => handleRemoveCondition(idx)}
                        className="text-[11px] hover:underline cursor-pointer"
                        style={{ color: 'var(--yesson-danger)' }}
                      >
                        {t('databases.deleteFilter')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingFilterIdx(null);
                          onOpenAdvancedFilter();
                        }}
                        className="text-[11px] hover:underline cursor-pointer"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        {t('databases.advancedFilter')}
                      </button>
                    </div>
                  </Popover>
                )}
              </div>
            );
          })}

          {/* + Filter Pill */}
          <button
            ref={addFilterBtnRef}
            type="button"
            data-testid="db-inline-add-filter-btn"
            onClick={() => setAddFilterOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <Plus className="h-3 w-3" />
            {t('databases.filter')}
          </button>

          <Popover
            open={addFilterOpen}
            onOpenChange={setAddFilterOpen}
            anchorRef={addFilterBtnRef}
            side="bottom"
            align="start"
            data-testid="db-inline-add-filter-popover"
            className="w-[220px] p-1"
          >
            <div className="max-h-56 space-y-0.5 overflow-y-auto">
              {collection.properties.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`db-quick-filter-prop-${p.id}`}
                  onClick={() => handleAddFilterForProperty(p)}
                  className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-left text-xs yesson-hover cursor-pointer"
                >
                  <span className="truncate">{p.name}</span>
                </button>
              ))}
            </div>
            <div className="mt-1 border-t pt-1" style={{ borderColor: 'var(--yesson-border)' }}>
              <button
                type="button"
                data-testid="db-open-advanced-filter-menu-btn"
                onClick={() => {
                  setAddFilterOpen(false);
                  onOpenAdvancedFilter();
                }}
                className="flex w-full items-center gap-1.5 rounded-[6px] px-2 py-1.5 text-xs font-medium yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-accent)' }}
              >
                <Plus className="h-3.5 w-3.5" />
                {t('databases.addAdvancedFilterAndOr')}
              </button>
            </div>
          </Popover>

          <button
            type="button"
            data-testid="db-open-advanced-filter-btn"
            onClick={onOpenAdvancedFilter}
            className="ml-auto rounded px-1.5 py-0.5 text-[11px] yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {t('databases.advancedFilter2')}
          </button>

          {(filterCount > 0 || sortCount > 0) && (
            <button
              type="button"
              onClick={() => onUpdateView((prev) => ({ ...prev, filter: null, sorts: [] }))}
              className="rounded px-1.5 py-0.5 text-[11px] yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('common.reset')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
