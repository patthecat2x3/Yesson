import {
  type CollectionViewType,
  type DatabaseFilter,
  type DatabaseGroupBy,
  type DatabaseSort,
  type DependencyShiftMode,
  PROPERTY_TYPES,
  type PropertyType,
} from '@yesson/contracts';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Calendar,
  ChevronDown,
  ClipboardList,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Filter,
  GanttChart,
  GitBranch,
  Kanban,
  Layers,
  LayoutGrid,
  LayoutPanelTop,
  List,
  ListTodo,
  ListTree,
  Lock,
  MapPin,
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
  Unlock,
  Upload,
  WrapText,
  X,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import {
  type BoardCardPreview,
  type BoardCardSize,
  CALCULATION_LABELS,
  type ClientCollection,
  type ClientCollectionView,
  type ClientPropertyDef,
  type DatabaseLoadLimit,
  type DatabasePeekPreference,
  getSelectOptions,
  isAndFilter,
  isFilterCondition,
  isOrFilter,
  PROPERTY_TYPE_LABELS,
} from './types';

function countFilterRules(filter: DatabaseFilter | null): number {
  if (!filter) return 0;
  if (isAndFilter(filter)) return filter.and.reduce((s, c) => s + countFilterRules(c), 0);
  if (isOrFilter(filter)) return filter.or.reduce((s, c) => s + countFilterRules(c), 0);
  return 1;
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
    default:
      return <Table2 className="h-3.5 w-3.5" />;
  }
}

export interface DatabaseToolbarProps {
  collection: ClientCollection;
  views: readonly ClientCollectionView[];
  activeView: ClientCollectionView;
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
  onToggleLock: () => void;
  onToggleSubItems?: (() => void) | undefined;
  onToggleDependencies?: (() => void) | undefined;
  onChangeDependencyShiftMode?: ((mode: DependencyShiftMode) => void) | undefined;
  onOpenPageLayoutBuilder?: (() => void) | undefined;
  onOpenAutomations?: (() => void) | undefined;
  onToggleTasksDatabase?: (() => void) | undefined;
  onRenameCollection?: ((title: string) => void) | undefined;
  onOpenCsvImport?: (() => void) | undefined;
  onOpenCsvMerge?: (() => void) | undefined;
  onExportCsv?: ((scope: 'view' | 'full') => void) | undefined;
}

export function DatabaseToolbar({
  collection,
  views,
  activeView,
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
  onToggleLock,
  onToggleSubItems,
  onToggleDependencies,
  onChangeDependencyShiftMode,
  onOpenPageLayoutBuilder,
  onOpenAutomations,
  onToggleTasksDatabase,
  onRenameCollection,
  onOpenCsvImport,
  onOpenCsvMerge,
  onExportCsv,
}: DatabaseToolbarProps) {
  const [openMenu, setOpenMenu] = useState<
    | null
    | 'add_view'
    | 'view_actions'
    | 'sort'
    | 'group'
    | 'properties'
    | 'settings'
    | 'quick_filter'
    | 'templates'
  >(null);
  const [templateActionsId, setTemplateActionsId] = useState<string | null>(null);
  const [viewMenuTargetId, setViewMenuTargetId] = useState<string | null>(null);
  const [renamingViewId, setRenamingViewId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [newPropName, setNewPropName] = useState('');
  const [newPropType, setNewPropType] = useState<PropertyType>('text');

  const filterCount = countFilterRules(activeView.filter);
  const sortCount = activeView.sorts.length;

  const groupableProps = collection.properties.filter((p) =>
    ['status', 'select', 'person', 'checkbox', 'relation', 'date'].includes(p.type),
  );
  const numericProps = collection.properties.filter(
    (p) => p.type === 'number' || p.type === 'formula',
  );

  // Quick filter pill helpers
  const topQuickConditions = (() => {
    if (!activeView.filter) return [];
    if (isFilterCondition(activeView.filter)) return [activeView.filter];
    if (isAndFilter(activeView.filter)) {
      return activeView.filter.and.filter(isFilterCondition);
    }
    return [];
  })();

  const handleAddQuickFilter = (prop: ClientPropertyDef) => {
    const firstOpt = getSelectOptions(prop)[0];
    const cond =
      prop.type === 'checkbox'
        ? { property_id: prop.id, operator: 'equals' as const, value: true }
        : firstOpt
          ? { property_id: prop.id, operator: 'equals' as const, value: firstOpt.id }
          : { property_id: prop.id, operator: 'is_not_empty' as const };
    onUpdateView((prev) => {
      if (!prev.filter) return { ...prev, filter: cond };
      if (isAndFilter(prev.filter)) {
        return { ...prev, filter: { and: [...prev.filter.and, cond] } };
      }
      return { ...prev, filter: { and: [prev.filter, cond] } };
    });
    setOpenMenu(null);
  };

  const toggleMenu = (next: typeof openMenu) => {
    setOpenMenu((prev) => (prev === next ? null : next));
  };

  const hiddenSet = new Set(activeView.settings.hiddenProperties);
  const orderedProps = (() => {
    const order = activeView.settings.columnOrder;
    if (order.length === 0) return collection.properties;
    const byId = new Map(collection.properties.map((p) => [p.id, p]));
    const result: ClientPropertyDef[] = [];
    for (const id of order) {
      const p = byId.get(id);
      if (p) {
        result.push(p);
        byId.delete(id);
      }
    }
    for (const p of byId.values()) result.push(p);
    return result;
  })();

  const movePropertyOrder = (propId: string, delta: -1 | 1) => {
    const ids = orderedProps.map((p) => p.id);
    const idx = ids.indexOf(propId);
    const target = idx + delta;
    if (idx === -1 || target < 0 || target >= ids.length) return;
    const next = [...ids];
    const [item] = next.splice(idx, 1);
    if (item) next.splice(target, 0, item);
    onUpdateView((prev) => ({
      ...prev,
      settings: { ...prev.settings, columnOrder: next },
    }));
  };

  return (
    <div className="border-b border-neutral-200 dark:border-neutral-800">
      {/* Database Title Bar (for inline & linked blocks) */}
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1">
        <div className="flex min-w-0 items-center gap-1.5">
          {isLinked && (
            <span
              data-testid="linked-db-badge"
              title="Linked view of database"
              className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400"
            >
              ↗ Linked
            </span>
          )}
          <span className="text-sm">{collection.icon}</span>
          {onRenameCollection && !collection.isLocked && !isLinked ? (
            <input
              data-testid="database-title-input"
              value={collection.title}
              onChange={(e) => onRenameCollection(e.target.value)}
              className="min-w-[120px] bg-transparent text-sm font-semibold focus:outline-none"
            />
          ) : (
            <span data-testid="database-title-text" className="truncate text-sm font-semibold">
              {collection.title}
            </span>
          )}
          {collection.isLocked && (
            <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
              <Lock className="h-2.5 w-2.5" /> Locked
            </span>
          )}
        </div>
      </div>

      {/* Multi-View Tab Bar + Primary Toolbar Controls */}
      <div className="relative flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
        {/* View Tabs */}
        <div className="flex flex-wrap items-center gap-1" data-testid="db-view-tabs">
          {views.map((view, idx) => {
            const active = view.id === activeView.id;
            const isRenaming = renamingViewId === view.id;
            return (
              <div key={view.id} className="relative flex items-center">
                {isRenaming ? (
                  <input
                    autoFocus
                    data-testid={`view-rename-input-${view.id}`}
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={() => {
                      if (renameDraft.trim()) onRenameView(view.id, renameDraft.trim());
                      setRenamingViewId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        if (renameDraft.trim()) onRenameView(view.id, renameDraft.trim());
                        setRenamingViewId(null);
                      } else if (e.key === 'Escape') {
                        setRenamingViewId(null);
                      }
                    }}
                    className="w-28 rounded border border-blue-500 bg-white px-2 py-0.5 text-xs dark:bg-neutral-900"
                  />
                ) : (
                  <button
                    type="button"
                    data-testid={`db-view-tab-${view.type}`}
                    data-view-id={view.id}
                    data-active={active ? 'true' : 'false'}
                    onClick={() => onSelectView(view.id)}
                    onDoubleClick={() => {
                      setRenamingViewId(view.id);
                      setRenameDraft(view.name);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                        : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                    }`}
                  >
                    {getViewIcon(view.type)}
                    <span>{view.name}</span>
                  </button>
                )}

                {active && !isRenaming && (
                  <button
                    type="button"
                    data-testid="db-view-tab-menu-btn"
                    onClick={() => {
                      setViewMenuTargetId(view.id);
                      toggleMenu('view_actions');
                    }}
                    className="ml-0.5 rounded p-1 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    title="View options"
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                )}

                {openMenu === 'view_actions' && viewMenuTargetId === view.id && (
                  <div
                    data-testid="db-view-actions-popover"
                    className="absolute left-0 top-full z-40 mt-1 w-44 rounded-lg border border-neutral-200 bg-white p-1 shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setRenamingViewId(view.id);
                        setRenameDraft(view.name);
                        setOpenMenu(null);
                      }}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    >
                      Rename view
                    </button>
                    <button
                      type="button"
                      data-testid="db-view-duplicate-btn"
                      onClick={() => {
                        onDuplicateView(view.id);
                        setOpenMenu(null);
                      }}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    >
                      <Copy className="h-3 w-3" /> Duplicate view
                    </button>
                    {idx > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          onReorderViews(idx, idx - 1);
                          setOpenMenu(null);
                        }}
                        className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        <ArrowLeft className="h-3 w-3" /> Move left
                      </button>
                    )}
                    {idx < views.length - 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          onReorderViews(idx, idx + 1);
                          setOpenMenu(null);
                        }}
                        className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        <ArrowRight className="h-3 w-3" /> Move right
                      </button>
                    )}
                    {views.length > 1 && (
                      <button
                        type="button"
                        data-testid="db-view-delete-btn"
                        onClick={() => {
                          onDeleteView(view.id);
                          setOpenMenu(null);
                        }}
                        className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-red-600 hover:bg-red-500/10"
                      >
                        <Trash2 className="h-3 w-3" /> Delete view
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* + Add View */}
          <div className="relative">
            <button
              type="button"
              data-testid="db-add-view-btn"
              disabled={!isLinked && collection.isLocked}
              onClick={() => toggleMenu('add_view')}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
              title={!isLinked && collection.isLocked ? 'Database is locked' : 'Add view'}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            {openMenu === 'add_view' && (
              <div
                data-testid="db-add-view-popover"
                className="absolute left-0 top-full z-40 mt-1 w-44 rounded-lg border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
              >
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                  Add view
                </div>
                {(
                  [
                    { type: 'table', label: 'Table' },
                    { type: 'board', label: 'Board' },
                    { type: 'list', label: 'List' },
                    { type: 'gallery', label: 'Gallery' },
                    { type: 'calendar', label: 'Calendar' },
                    { type: 'timeline', label: 'Timeline' },
                    { type: 'chart', label: 'Chart' },
                    { type: 'feed', label: 'Feed' },
                    { type: 'map', label: 'Map' },
                    { type: 'form', label: 'Form' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    data-testid={`db-create-view-${item.type}`}
                    onClick={() => {
                      onCreateView(item.type, item.label);
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    {getViewIcon(item.type)}
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Toolbar Controls */}
        <div className="flex flex-wrap items-center gap-1">
          {/* Quick Filter */}
          <div className="relative">
            <button
              type="button"
              data-testid="db-filter-btn"
              onClick={() => toggleMenu('quick_filter')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
                filterCount > 0
                  ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                  : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
              }`}
            >
              <Filter className="h-3.5 w-3.5" />
              <span>Filter{filterCount > 0 ? ` (${filterCount})` : ''}</span>
            </button>
            {openMenu === 'quick_filter' && (
              <div className="absolute left-0 top-full z-40 mt-1 w-56 rounded-lg border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-neutral-900">
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                  Quick filter by property
                </div>
                <div className="max-h-48 overflow-auto">
                  {collection.properties.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleAddQuickFilter(p)}
                      className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    >
                      <span>{p.name}</span>
                      <span className="text-[10px] text-neutral-400">
                        {PROPERTY_TYPE_LABELS[p.type]}
                      </span>
                    </button>
                  ))}
                </div>
                <div className="mt-1 border-t border-neutral-200 pt-1 dark:border-neutral-700">
                  <button
                    type="button"
                    data-testid="db-open-advanced-filter-btn"
                    onClick={() => {
                      setOpenMenu(null);
                      onOpenAdvancedFilter();
                    }}
                    className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-xs font-medium text-blue-600 hover:bg-blue-500/10 dark:text-blue-400"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add advanced filter (AND / OR)
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Sort Popover */}
          <div className="relative">
            <button
              type="button"
              data-testid="db-sort-btn"
              onClick={() => toggleMenu('sort')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
                sortCount > 0
                  ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                  : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
              }`}
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              <span>Sort{sortCount > 0 ? ` (${sortCount})` : ''}</span>
            </button>
            {openMenu === 'sort' && (
              <div
                data-testid="db-sort-popover"
                className="absolute right-0 top-full z-40 mt-1 w-72 rounded-lg border border-neutral-200 bg-white p-2.5 shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold">Sorts</span>
                  <button
                    type="button"
                    onClick={() => setOpenMenu(null)}
                    className="rounded p-0.5 text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="space-y-1.5">
                  {activeView.sorts.map((sort, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <select
                        value={sort.property_id}
                        onChange={(e) =>
                          onUpdateView((prev) => {
                            const next: DatabaseSort[] = [...prev.sorts];
                            next[idx] = { ...sort, property_id: e.target.value };
                            return { ...prev, sorts: next };
                          })
                        }
                        className="flex-1 rounded border border-neutral-300 bg-white px-1.5 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                      >
                        {collection.properties.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={sort.direction}
                        onChange={(e) =>
                          onUpdateView((prev) => {
                            const next: DatabaseSort[] = [...prev.sorts];
                            next[idx] = {
                              ...sort,
                              direction:
                                e.target.value === 'descending' ? 'descending' : 'ascending',
                            };
                            return { ...prev, sorts: next };
                          })
                        }
                        className="rounded border border-neutral-300 bg-white px-1.5 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                      >
                        <option value="ascending">Ascending</option>
                        <option value="descending">Descending</option>
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateView((prev) => ({
                            ...prev,
                            sorts: prev.sorts.filter((_, i) => i !== idx),
                          }))
                        }
                        className="rounded p-1 text-neutral-400 hover:text-red-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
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
                  className="mt-2 inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-blue-600 hover:bg-blue-500/10"
                >
                  <Plus className="h-3.5 w-3.5" /> Add sort
                </button>
              </div>
            )}
          </div>

          {/* Lightning-Bolt Automations Menu (P-M06-03) */}
          {onOpenAutomations && (
            <button
              type="button"
              data-testid="db-automations-btn"
              onClick={onOpenAutomations}
              title="Database automations & run logs"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
                (collection.automations ?? []).some((r) => r.enabled)
                  ? 'bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300'
                  : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
              }`}
            >
              <Zap className="h-3.5 w-3.5" />
              {(collection.automations ?? []).filter((r) => r.enabled).length > 0 && (
                <span>{(collection.automations ?? []).filter((r) => r.enabled).length}</span>
              )}
            </button>
          )}

          {/* Group & Sub-group Config */}
          <div className="relative">
            <button
              type="button"
              data-testid="db-group-btn"
              onClick={() => toggleMenu('group')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
                activeView.groupBy
                  ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                  : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Group</span>
            </button>
            {openMenu === 'group' && (
              <div
                data-testid="db-group-popover"
                className="absolute right-0 top-full z-40 mt-1 w-64 space-y-2.5 rounded-lg border border-neutral-200 bg-white p-3 shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
              >
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-neutral-500">
                    Group by
                  </label>
                  <select
                    data-testid="db-group-by-select"
                    value={activeView.groupBy?.property_id ?? ''}
                    onChange={(e) => {
                      const propId = e.target.value;
                      onUpdateView((prev) => ({
                        ...prev,
                        groupBy: propId
                          ? ({
                              property_id: propId,
                              direction: prev.groupBy?.direction ?? 'ascending',
                              hide_empty: prev.groupBy?.hide_empty ?? false,
                              date_granularity: 'month',
                              status_by: prev.groupBy?.status_by ?? 'option',
                            } satisfies DatabaseGroupBy)
                          : null,
                      }));
                    }}
                    className="w-full rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                  >
                    <option value="">None</option>
                    {groupableProps.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-neutral-500">
                    Sub-group by (Swimlanes)
                  </label>
                  <select
                    data-testid="db-sub-group-by-select"
                    value={activeView.subGroupBy?.property_id ?? ''}
                    onChange={(e) => {
                      const propId = e.target.value;
                      onUpdateView((prev) => ({
                        ...prev,
                        subGroupBy: propId
                          ? ({
                              property_id: propId,
                              direction: 'ascending',
                              hide_empty: false,
                              date_granularity: 'month',
                              status_by: 'option',
                            } satisfies DatabaseGroupBy)
                          : null,
                      }));
                    }}
                    className="w-full rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                  >
                    <option value="">None</option>
                    {groupableProps
                      .filter((p) => p.id !== activeView.groupBy?.property_id)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </div>

                {activeView.groupBy && (
                  <label className="flex cursor-pointer items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      data-testid="db-hide-empty-groups-toggle"
                      checked={activeView.groupBy.hide_empty}
                      onChange={(e) =>
                        onUpdateView((prev) =>
                          prev.groupBy
                            ? {
                                ...prev,
                                groupBy: { ...prev.groupBy, hide_empty: e.target.checked },
                              }
                            : prev,
                        )
                      }
                    />
                    <span>Hide empty groups</span>
                  </label>
                )}
              </div>
            )}
          </div>

          {/* Properties Visibility & Order + Add Property */}
          <div className="relative">
            <button
              type="button"
              data-testid="db-properties-btn"
              onClick={() => toggleMenu('properties')}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>Properties</span>
            </button>
            {openMenu === 'properties' && (
              <div
                data-testid="db-properties-popover"
                className="absolute right-0 top-full z-40 mt-1 w-72 rounded-lg border border-neutral-200 bg-white p-2.5 shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
              >
                <div className="mb-2 text-xs font-semibold">Properties visibility & order</div>
                <div className="max-h-52 space-y-1 overflow-auto">
                  {orderedProps.map((prop, idx) => {
                    const isHidden = hiddenSet.has(prop.id);
                    return (
                      <div
                        key={prop.id}
                        className="flex items-center justify-between gap-1 rounded px-1.5 py-1 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        <span className="truncate font-medium">{prop.name}</span>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => movePropertyOrder(prop.id, -1)}
                            className="rounded p-0.5 text-neutral-400 hover:text-neutral-700 disabled:opacity-30"
                            title="Move up"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === orderedProps.length - 1}
                            onClick={() => movePropertyOrder(prop.id, 1)}
                            className="rounded p-0.5 text-neutral-400 hover:text-neutral-700 disabled:opacity-30"
                            title="Move down"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                          {!prop.isPrimary && (
                            <button
                              type="button"
                              data-testid={`prop-visibility-${prop.id}`}
                              onClick={() =>
                                onUpdateView((prev) => {
                                  const nextHidden = isHidden
                                    ? prev.settings.hiddenProperties.filter((id) => id !== prop.id)
                                    : [...prev.settings.hiddenProperties, prop.id];
                                  return {
                                    ...prev,
                                    settings: { ...prev.settings, hiddenProperties: nextHidden },
                                  };
                                })
                              }
                              className="rounded p-0.5 text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
                              title={isHidden ? 'Show property' : 'Hide property'}
                            >
                              {isHidden ? (
                                <EyeOff className="h-3.5 w-3.5 opacity-50" />
                              ) : (
                                <Eye className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {!collection.isLocked && (
                  <div className="mt-2.5 border-t border-neutral-200 pt-2 dark:border-neutral-700">
                    <div className="mb-1 text-[11px] font-semibold text-neutral-500">
                      New property
                    </div>
                    <div className="flex items-center gap-1">
                      <input
                        data-testid="new-property-name-input"
                        value={newPropName}
                        onChange={(e) => setNewPropName(e.target.value)}
                        placeholder="Property name..."
                        className="w-full rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                      />
                      <select
                        data-testid="new-property-type-select"
                        value={newPropType}
                        onChange={(e) => setNewPropType(e.target.value as PropertyType)}
                        className="rounded border border-neutral-300 bg-white px-1.5 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                      >
                        {PROPERTY_TYPES.filter((t) => t !== 'title').map((t) => (
                          <option key={t} value={t}>
                            {PROPERTY_TYPE_LABELS[t]}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        data-testid="new-property-add-btn"
                        onClick={() => {
                          if (!newPropName.trim()) return;
                          onAddProperty(newPropName.trim(), newPropType);
                          setNewPropName('');
                        }}
                        className="rounded bg-blue-600 px-2 py-1 text-xs font-medium text-white hover:bg-blue-700"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* View Settings (Load limit, Open pages in, Wrap cells, Board card options, Lock) */}
          <div className="relative">
            <button
              type="button"
              data-testid="db-settings-btn"
              onClick={() => toggleMenu('settings')}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
              title="View settings"
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
            {openMenu === 'settings' && (
              <div
                data-testid="db-settings-popover"
                className="absolute right-0 top-full z-40 mt-1 w-64 space-y-2.5 rounded-lg border border-neutral-200 bg-white p-3 text-xs shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
              >
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-neutral-500">
                    Open pages in
                  </label>
                  <select
                    data-testid="db-open-pages-in-select"
                    value={activeView.settings.openPagesIn}
                    onChange={(e) =>
                      onUpdateView((prev) => ({
                        ...prev,
                        settings: {
                          ...prev.settings,
                          openPagesIn: e.target.value as DatabasePeekPreference,
                        },
                      }))
                    }
                    className="w-full rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                  >
                    <option value="side">Side peek</option>
                    <option value="center">Center peek</option>
                    <option value="full">Full page</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-neutral-500">
                    Load limit
                  </label>
                  <select
                    data-testid="db-load-limit-select"
                    value={String(activeView.settings.loadLimit)}
                    onChange={(e) => {
                      const val = e.target.value === 'all' ? 'all' : (Number(e.target.value) as DatabaseLoadLimit);
                      onUpdateView((prev) => ({
                        ...prev,
                        settings: { ...prev.settings, loadLimit: val },
                      }));
                    }}
                    className="w-full rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                  >
                    <option value="10">10 pages</option>
                    <option value="25">25 pages</option>
                    <option value="50">50 pages</option>
                    <option value="100">100 pages</option>
                    <option value="all">All</option>
                  </select>
                </div>

                {activeView.type === 'table' && (
                  <label className="flex cursor-pointer items-center justify-between">
                    <span className="inline-flex items-center gap-1.5">
                      <WrapText className="h-3.5 w-3.5" /> Wrap all cells
                    </span>
                    <input
                      type="checkbox"
                      data-testid="db-wrap-cells-toggle"
                      checked={activeView.settings.wrapCells}
                      onChange={(e) =>
                        onUpdateView((prev) => ({
                          ...prev,
                          settings: { ...prev.settings, wrapCells: e.target.checked },
                        }))
                      }
                    />
                  </label>
                )}

                {(activeView.type === 'board' || activeView.type === 'gallery') && (
                  <>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-neutral-500">
                        Card preview
                      </label>
                      <select
                        data-testid="db-card-preview-select"
                        value={activeView.settings.cardPreview}
                        onChange={(e) =>
                          onUpdateView((prev) => ({
                            ...prev,
                            settings: {
                              ...prev.settings,
                              cardPreview: e.target.value as BoardCardPreview,
                            },
                          }))
                        }
                        className="w-full rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                      >
                        <option value="none">None</option>
                        <option value="page_cover">Page cover</option>
                        <option value="page_content">Page content</option>
                        <option value="files">Files & media</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-neutral-500">
                        Card size
                      </label>
                      <select
                        data-testid="db-card-size-select"
                        value={activeView.settings.cardSize}
                        onChange={(e) =>
                          onUpdateView((prev) => ({
                            ...prev,
                            settings: {
                              ...prev.settings,
                              cardSize: e.target.value as BoardCardSize,
                            },
                          }))
                        }
                        className="w-full rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                      >
                        <option value="small">Small</option>
                        <option value="medium">Medium</option>
                        <option value="large">Large</option>
                      </select>
                    </div>
                    {activeView.type === 'gallery' && (
                      <label className="flex cursor-pointer items-center justify-between">
                        <span>Fit image</span>
                        <input
                          type="checkbox"
                          data-testid="db-fit-image-toggle"
                          checked={activeView.settings.fitImage}
                          onChange={(e) =>
                            onUpdateView((prev) => ({
                              ...prev,
                              settings: { ...prev.settings, fitImage: e.target.checked },
                            }))
                          }
                        />
                      </label>
                    )}
                    {activeView.type === 'board' && (
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-neutral-500">
                          Column calculation
                        </label>
                        <select
                          data-testid="db-board-calc-select"
                          value={activeView.settings.boardColumnCalculation}
                          onChange={(e) =>
                            onUpdateView((prev) => ({
                              ...prev,
                              settings: {
                                ...prev.settings,
                                boardColumnCalculation: e.target.value as ClientCollectionView['settings']['boardColumnCalculation'],
                                boardCalculationPropertyId:
                                  prev.settings.boardCalculationPropertyId ?? numericProps[0]?.id ?? null,
                              },
                            }))
                          }
                          className="w-full rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                        >
                          <option value="count_all">{CALCULATION_LABELS.count_all}</option>
                          <option value="sum">{CALCULATION_LABELS.sum}</option>
                          <option value="average">{CALCULATION_LABELS.average}</option>
                          <option value="none">{CALCULATION_LABELS.none}</option>
                        </select>
                      </div>
                    )}
                  </>
                )}

                <div className="space-y-0.5 border-t border-neutral-200 pt-2 dark:border-neutral-700">
                  <div className="px-1.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                    CSV Workflows
                  </div>
                  {onOpenCsvImport && (
                    <button
                      type="button"
                      data-testid="db-csv-import-btn"
                      onClick={() => {
                        onOpenCsvImport();
                        setOpenMenu(null);
                      }}
                      className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" /> Import CSV as new DB
                    </button>
                  )}
                  {onOpenCsvMerge && (
                    <button
                      type="button"
                      data-testid="db-csv-merge-btn"
                      disabled={collection.isLocked}
                      onClick={() => {
                        onOpenCsvMerge();
                        setOpenMenu(null);
                      }}
                      className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
                    >
                      <Upload className="h-3.5 w-3.5" /> Merge with CSV
                    </button>
                  )}
                  {onExportCsv && (
                    <>
                      <button
                        type="button"
                        data-testid="db-csv-export-view-btn"
                        onClick={() => {
                          onExportCsv('view');
                          setOpenMenu(null);
                        }}
                        className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        <Download className="h-3.5 w-3.5" /> Export view (CSV)
                      </button>
                      <button
                        type="button"
                        data-testid="db-csv-export-full-btn"
                        onClick={() => {
                          onExportCsv('full');
                          setOpenMenu(null);
                        }}
                        className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        <Download className="h-3.5 w-3.5" /> Export full database (CSV)
                      </button>
                    </>
                  )}
                </div>

                {/* Sub-Items, Dependencies & Page Layout (P-M06-02) */}
                <div className="space-y-1 border-t border-neutral-200 pt-2 dark:border-neutral-700">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                    Structure & Layout
                  </div>
                  {onToggleSubItems && (
                    <button
                      type="button"
                      data-testid="db-toggle-subitems-btn"
                      disabled={collection.isLocked}
                      onClick={() => {
                        onToggleSubItems();
                        setOpenMenu(null);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
                    >
                      <span className="inline-flex items-center gap-2">
                        <ListTree className="h-3.5 w-3.5" /> Sub-items
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          collection.subItemsConfig?.enabled
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-neutral-100 text-neutral-500 dark:bg-neutral-800'
                        }`}
                      >
                        {collection.subItemsConfig?.enabled ? 'On' : 'Off'}
                      </span>
                    </button>
                  )}
                  {onToggleDependencies && (
                    <button
                      type="button"
                      data-testid="db-toggle-dependencies-btn"
                      disabled={collection.isLocked}
                      onClick={() => {
                        onToggleDependencies();
                        setOpenMenu(null);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
                    >
                      <span className="inline-flex items-center gap-2">
                        <GitBranch className="h-3.5 w-3.5" /> Dependencies
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          collection.dependenciesConfig?.enabled
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-neutral-100 text-neutral-500 dark:bg-neutral-800'
                        }`}
                      >
                        {collection.dependenciesConfig?.enabled ? 'On' : 'Off'}
                      </span>
                    </button>
                  )}
                  {collection.dependenciesConfig?.enabled && onChangeDependencyShiftMode && (
                    <div className="px-1.5 py-1">
                      <select
                        data-testid="db-dependencies-shift-mode"
                        disabled={collection.isLocked}
                        value={collection.dependenciesConfig.shift_mode}
                        onChange={(e) =>
                          onChangeDependencyShiftMode(e.target.value as DependencyShiftMode)
                        }
                        className="w-full rounded border border-neutral-300 bg-white px-1.5 py-1 text-[11px] disabled:opacity-40 dark:border-neutral-700 dark:bg-neutral-950"
                      >
                        <option value="shift_only_when_overlapping">
                          Shift only when overlapping
                        </option>
                        <option value="shift_and_maintain_time">
                          Shift and maintain time between items
                        </option>
                        <option value="do_not_shift">Do not automatically shift</option>
                      </select>
                    </div>
                  )}
                  {onOpenPageLayoutBuilder && (
                    <button
                      type="button"
                      data-testid="db-customize-layout-btn"
                      disabled={collection.isLocked}
                      onClick={() => {
                        onOpenPageLayoutBuilder();
                        setOpenMenu(null);
                      }}
                      className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
                    >
                      <LayoutPanelTop className="h-3.5 w-3.5" /> Customize layout
                    </button>
                  )}
                  {onToggleTasksDatabase && (
                    <button
                      type="button"
                      data-testid="db-toggle-tasks-db-btn"
                      disabled={
                        collection.isLocked ||
                        (!collection.tasksConfig?.enabled &&
                          (!collection.properties.some((p) => p.type === 'person') ||
                            !collection.properties.some((p) => p.type === 'status')))
                      }
                      onClick={() => {
                        onToggleTasksDatabase();
                        setOpenMenu(null);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
                    >
                      <span className="flex items-center gap-2">
                        <ListTodo className="h-3.5 w-3.5" />
                        {collection.tasksConfig?.enabled
                          ? 'Tasks database (My Tasks)'
                          : 'Turn into Tasks database'}
                      </span>
                      <span className="text-[10px] font-medium text-blue-600 dark:text-blue-400">
                        {collection.tasksConfig?.enabled ? 'On' : 'Off'}
                      </span>
                    </button>
                  )}
                </div>

                <div className="border-t border-neutral-200 pt-2 dark:border-neutral-700">
                  <button
                    type="button"
                    data-testid="db-toggle-lock-btn"
                    onClick={() => {
                      onToggleLock();
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    {collection.isLocked ? (
                      <>
                        <Unlock className="h-3.5 w-3.5" /> Unlock database
                      </>
                    ) : (
                      <>
                        <Lock className="h-3.5 w-3.5" /> Lock database
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Search */}
          {searchOpen ? (
            <div className="flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-1.5 py-0.5 dark:border-neutral-700 dark:bg-neutral-900">
              <Search className="h-3 w-3 text-neutral-400" />
              <input
                autoFocus
                data-testid="db-search-input"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Type to search..."
                className="w-28 bg-transparent text-xs focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  onSearchChange('');
                  setSearchOpen(false);
                }}
                className="text-neutral-400 hover:text-neutral-700"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="db-search-btn"
              onClick={() => setSearchOpen(true)}
              className="rounded-md p-1 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              title="Search rows"
            >
              <Search className="h-3.5 w-3.5" />
            </button>
          )}

          {/* Split New ▾ CTA with Database Templates Dropdown */}
          <div className="relative inline-flex items-stretch">
            <button
              type="button"
              data-testid="db-new-row-btn"
              onClick={onAddRow}
              className="inline-flex items-center gap-1 rounded-l-md bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New</span>
            </button>
            <button
              type="button"
              data-testid="db-new-template-dropdown-btn"
              onClick={() => {
                setTemplateActionsId(null);
                toggleMenu('templates');
              }}
              title="Database templates"
              className="inline-flex items-center rounded-r-md border-l border-blue-500 bg-blue-600 px-1.5 py-1 text-white hover:bg-blue-700"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>

            {openMenu === 'templates' && (
              <div
                data-testid="db-templates-dropdown"
                className="absolute right-0 top-full z-50 mt-1 w-72 rounded-lg border border-neutral-200 bg-white p-1.5 text-xs shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
              >
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                  Templates for {collection.title}
                </div>

                {collection.templates.length === 0 ? (
                  <div className="px-2 py-2 text-[11px] text-neutral-400">No templates yet</div>
                ) : (
                  <div className="max-h-60 space-y-0.5 overflow-y-auto">
                    {collection.templates.map((tmpl) => {
                      const isViewDefault = activeView.defaultTemplateId === tmpl.id;
                      const isColDefault = collection.defaultTemplateId === tmpl.id;
                      const actionsOpen = templateActionsId === tmpl.id;
                      return (
                        <div key={tmpl.id} className="rounded-md hover:bg-neutral-50 dark:hover:bg-neutral-800/60">
                          <div className="flex items-center gap-1 px-1.5 py-1">
                            <button
                              type="button"
                              data-testid={`db-template-use-${tmpl.id}`}
                              onClick={() => {
                                onAddRowFromTemplate(tmpl.id);
                                setOpenMenu(null);
                              }}
                              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                            >
                              <span>{tmpl.icon ?? '📋'}</span>
                              <span className="truncate font-medium">{tmpl.name}</span>
                              {tmpl.recurrence?.enabled && (
                                <span
                                  data-testid={`db-template-repeat-badge-${tmpl.id}`}
                                  title={`Repeats ${tmpl.recurrence.frequency} at ${tmpl.recurrence.time_of_day} (${tmpl.recurrence.timezone})`}
                                  className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-500/15 px-1 py-0.5 text-[9px] font-semibold text-emerald-700 dark:text-emerald-300"
                                >
                                  <Repeat className="h-2.5 w-2.5" />
                                  {tmpl.recurrence.frequency}
                                </span>
                              )}
                              {(isViewDefault || isColDefault) && (
                                <span
                                  data-testid={`db-template-default-badge-${tmpl.id}`}
                                  className="ml-auto shrink-0 rounded bg-blue-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-blue-600 dark:text-blue-400"
                                >
                                  {isViewDefault ? 'View default' : 'Default'}
                                </span>
                              )}
                            </button>
                            <button
                              type="button"
                              data-testid={`db-template-menu-${tmpl.id}`}
                              onClick={() =>
                                setTemplateActionsId((cur) => (cur === tmpl.id ? null : tmpl.id))
                              }
                              className="rounded p-1 text-neutral-400 hover:bg-neutral-200 hover:text-neutral-700 dark:hover:bg-neutral-700"
                              title="Template options"
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          {actionsOpen && (
                            <div
                              data-testid={`db-template-actions-${tmpl.id}`}
                              className="mx-1.5 mb-1.5 space-y-0.5 rounded border border-neutral-200 bg-white p-1 dark:border-neutral-700 dark:bg-neutral-950"
                            >
                              <button
                                type="button"
                                data-testid={`db-template-edit-${tmpl.id}`}
                                onClick={() => {
                                  onEditTemplate(tmpl.id);
                                  setOpenMenu(null);
                                }}
                                className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-[11px] hover:bg-neutral-100 dark:hover:bg-neutral-800"
                              >
                                <Pencil className="h-3 w-3" /> Edit
                              </button>
                              <button
                                type="button"
                                data-testid={`db-template-set-default-all-${tmpl.id}`}
                                onClick={() => {
                                  onSetDefaultTemplate(isColDefault ? null : tmpl.id, 'all');
                                  setTemplateActionsId(null);
                                }}
                                className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-[11px] hover:bg-neutral-100 dark:hover:bg-neutral-800"
                              >
                                <Star className="h-3 w-3" />
                                {isColDefault
                                  ? 'Remove default (all views)'
                                  : 'Set as default (all views)'}
                              </button>
                              <button
                                type="button"
                                data-testid={`db-template-set-default-view-${tmpl.id}`}
                                onClick={() => {
                                  onSetDefaultTemplate(isViewDefault ? null : tmpl.id, 'view');
                                  setTemplateActionsId(null);
                                }}
                                className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-[11px] hover:bg-neutral-100 dark:hover:bg-neutral-800"
                              >
                                <Star className="h-3 w-3" />
                                {isViewDefault
                                  ? `Remove default (${activeView.name})`
                                  : `Set as default (${activeView.name})`}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onDuplicateTemplate(tmpl.id);
                                  setTemplateActionsId(null);
                                }}
                                className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-[11px] hover:bg-neutral-100 dark:hover:bg-neutral-800"
                              >
                                <Copy className="h-3 w-3" /> Duplicate
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteTemplate(tmpl.id);
                                  setTemplateActionsId(null);
                                }}
                                className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-[11px] text-red-600 hover:bg-red-500/10"
                              >
                                <Trash2 className="h-3 w-3" /> Delete
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="mt-1 border-t border-neutral-200 pt-1 dark:border-neutral-800">
                  <button
                    type="button"
                    data-testid="db-new-template-btn"
                    disabled={collection.isLocked}
                    onClick={() => {
                      onOpenNewTemplate();
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left font-medium text-blue-600 hover:bg-blue-500/10 disabled:cursor-not-allowed disabled:opacity-40 dark:text-blue-400"
                  >
                    <Plus className="h-3.5 w-3.5" /> New template
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Active Filter Pills Bar */}
      {filterCount > 0 && (
        <div
          data-testid="db-active-filter-bar"
          className="flex flex-wrap items-center gap-1.5 border-t border-neutral-100 px-3 py-1.5 text-xs dark:border-neutral-800/80"
        >
          {topQuickConditions.length > 0 && topQuickConditions.length === filterCount ? (
            topQuickConditions.map((cond, idx) => {
              const prop = collection.properties.find((p) => p.id === cond.property_id);
              const opt = prop
                ? getSelectOptions(prop).find((o) => o.id === cond.value)
                : undefined;
              const valLabel = opt ? opt.name : cond.value !== undefined ? String(cond.value) : '';
              return (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1 rounded-full border border-blue-300 bg-blue-500/10 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:border-blue-700 dark:text-blue-300"
                >
                  <span>{prop?.name ?? 'Property'}</span>
                  <span className="opacity-70">{cond.operator.replace(/_/g, ' ')}</span>
                  {valLabel && <span>&ldquo;{valLabel}&rdquo;</span>}
                </span>
              );
            })
          ) : (
            <button
              type="button"
              onClick={onOpenAdvancedFilter}
              className="inline-flex items-center gap-1 rounded-full border border-blue-300 bg-blue-500/10 px-2.5 py-0.5 text-[11px] font-medium text-blue-700 dark:border-blue-700 dark:text-blue-300"
            >
              Advanced filter ({filterCount} rules)
            </button>
          )}
          <button
            type="button"
            onClick={onOpenAdvancedFilter}
            className="text-[11px] text-blue-600 hover:underline dark:text-blue-400"
          >
            Edit filters
          </button>
          <button
            type="button"
            onClick={() => onUpdateView((prev) => ({ ...prev, filter: null }))}
            className="text-[11px] text-neutral-500 hover:text-red-600"
          >
            Clear
          </button>
        </div>
      )}
    </div>
  );
}
