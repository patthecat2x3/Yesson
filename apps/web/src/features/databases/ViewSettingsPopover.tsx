import {
  type CollectionViewType,
  type DatabaseGroupBy,
  type DependencyShiftMode,
  type PropertyOptionColor,
  type PropertyType,
} from '@yesson/contracts';
import { Popover, Select, Switch, Tooltip } from '@yesson/ui';
import {
  ArrowLeft,
  ArrowUpDown,
  BarChart3,
  Calendar,
  Check,
  ChevronRight,
  ClipboardList,
  Code2,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Filter,
  GanttChart,
  GitBranch,
  Kanban,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  LayoutPanelTop,
  Link2,
  List,
  ListTodo,
  ListTree,
  Lock,
  MapPin,
  MoreHorizontal,
  Newspaper,
  Palette,
  Plus,
  SlidersHorizontal,
  Table2,
  Trash2,
  Unlock,
  Upload,
  Zap,
} from 'lucide-react';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { AddPropertyPopover } from './AddPropertyPopover';
import { PropertyMenuPopover } from './PropertyMenuPopover';
import {
  type BoardCardPreview,
  type BoardCardSize,
  type ClientCollection,
  type ClientCollectionView,
  type ClientPropertyDef,
  type ConditionalColorRule,
  type DatabaseLoadLimit,
  type DatabasePeekPreference,
  FILTER_OPERATOR_LABELS,
  getOperatorsForPropertyType,
  OPTION_COLOR_CLASSES,
  PROPERTY_TYPE_LABELS,
} from './types';

export type ViewSettingsPane =
  | 'root'
  | 'layout'
  | 'properties'
  | 'group'
  | 'conditional_color'
  | 'edit_properties'
  | 'data_source'
  | 'more_settings';

export interface ViewSettingsPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  initialPane?: ViewSettingsPane;
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  activeView: ClientCollectionView;
  filterCount: number;
  sortCount: number;
  isLinked: boolean;
  onRenameView: (viewId: string, name: string) => void;
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onOpenFilterBar: () => void;
  onOpenSortPopover: () => void;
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
  onEditFormula?:
    ((property: ClientPropertyDef, anchorEl?: HTMLElement | null) => void) | undefined;
  onToggleLock: () => void;
  onToggleSubItems?: (() => void) | undefined;
  onToggleDependencies?: (() => void) | undefined;
  onChangeDependencyShiftMode?: ((mode: DependencyShiftMode) => void) | undefined;
  onOpenPageLayoutBuilder?: (() => void) | undefined;
  onOpenAutomations?: (() => void) | undefined;
  onToggleTasksDatabase?: (() => void) | undefined;
  onOpenCsvImport?: (() => void) | undefined;
  onOpenCsvMerge?: (() => void) | undefined;
  onExportCsv?: ((scope: 'view' | 'full') => void) | undefined;
  exportDisabled?: boolean | undefined;
  onCopyViewLink: () => void;
}

const VIEW_LAYOUTS: Array<{ type: CollectionViewType; label: string; icon: typeof Table2 }> = [
  { type: 'table', label: 'Table', icon: Table2 },
  { type: 'board', label: 'Board', icon: Kanban },
  { type: 'timeline', label: 'Timeline', icon: GanttChart },
  { type: 'calendar', label: 'Calendar', icon: Calendar },
  { type: 'list', label: 'List', icon: List },
  { type: 'gallery', label: 'Gallery', icon: LayoutGrid },
  { type: 'chart', label: 'Chart', icon: BarChart3 },
  { type: 'feed', label: 'Feed', icon: Newspaper },
  { type: 'map', label: 'Map', icon: MapPin },
  { type: 'form', label: 'Form', icon: ClipboardList },
  { type: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { type: 'custom', label: 'Custom', icon: Code2 },
];

const CONDITIONAL_COLORS: PropertyOptionColor[] = [
  'blue',
  'green',
  'yellow',
  'orange',
  'red',
  'purple',
  'pink',
  'brown',
  'gray',
];

export function ViewSettingsPopover({
  open,
  onOpenChange,
  anchorRef,
  initialPane = 'root',
  collection,
  allCollections,
  activeView,
  filterCount,
  sortCount,
  isLinked,
  onRenameView,
  onUpdateView,
  onOpenFilterBar,
  onOpenSortPopover,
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
  onOpenCsvImport,
  onOpenCsvMerge,
  onExportCsv,
  exportDisabled = false,
  onCopyViewLink,
}: ViewSettingsPopoverProps) {
  const [pane, setPane] = useState<ViewSettingsPane>(initialPane);
  const [viewNameDraft, setViewNameDraft] = useState(activeView.name);
  const [propSearch, setPropSearch] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [addPropOpen, setAddPropOpen] = useState(false);
  const [editingPropId, setEditingPropId] = useState<string | null>(null);
  const addPropBtnRef = useRef<HTMLButtonElement | null>(null);
  const propRowRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (open) {
      setPane(initialPane);
      setViewNameDraft(activeView.name);
      setPropSearch('');
      setCopiedLink(false);
      setEditingPropId(null);
    }
  }, [open, initialPane, activeView.name]);

  const hiddenSet = new Set(activeView.settings.hiddenProperties);
  const shownCount = collection.properties.filter(
    (p) => p.isPrimary || !hiddenSet.has(p.id),
  ).length;
  const groupableProps = collection.properties.filter((p) =>
    ['status', 'select', 'person', 'checkbox', 'relation', 'date'].includes(p.type),
  );
  const dateProps = collection.properties.filter(
    (p) => p.type === 'date' || p.type === 'created_time' || p.type === 'last_edited_time',
  );
  const groupedPropName = activeView.groupBy
    ? (collection.properties.find((p) => p.id === activeView.groupBy?.property_id)?.name ?? 'Set')
    : 'None';
  const conditionalRules = activeView.settings.conditionalColors ?? [];
  const editingProp = editingPropId
    ? (collection.properties.find((p) => p.id === editingPropId) ?? null)
    : null;

  const commitViewName = () => {
    const trimmed = viewNameDraft.trim();
    if (trimmed && trimmed !== activeView.name) {
      onRenameView(activeView.id, trimmed);
    }
  };

  const renderBackHeader = (title: string) => (
    <div
      className="mb-1.5 flex items-center gap-1.5 border-b pb-1.5"
      style={{ borderColor: 'var(--yesson-border)' }}
    >
      <button
        type="button"
        data-testid="db-settings-back-btn"
        onClick={() => setPane('root')}
        className="flex h-6 w-6 items-center justify-center rounded-[5px] yesson-hover cursor-pointer"
        style={{ color: 'var(--yesson-text-muted)' }}
        aria-label="Back to view settings"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
      </button>
      <span className="text-xs font-semibold">{title}</span>
    </div>
  );

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorRef={anchorRef}
      side="bottom"
      align="end"
      data-testid="db-settings-popover"
      ariaLabel="View settings"
      className="w-[min(290px,calc(100vw-16px))] max-w-[calc(100vw-16px)] p-2 overflow-y-auto"
    >
      {pane === 'root' && (
        <div className="space-y-0.5">
          <div className="mb-1.5 px-1">
            <div
              className="mb-1 text-[11px] font-semibold"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              View settings
            </div>
            <input
              data-testid="db-settings-view-name"
              value={viewNameDraft}
              onChange={(e) => setViewNameDraft(e.target.value)}
              onBlur={commitViewName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitViewName();
              }}
              placeholder="View name"
              className="h-7 w-full rounded-[6px] border px-2 text-xs font-medium focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border-strong)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>

          <button
            type="button"
            data-testid="db-settings-nav-layout"
            onClick={() => setPane('layout')}
            className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <LayoutPanelTop className="h-3.5 w-3.5 opacity-70" />
              Layout
            </span>
            <span
              className="flex items-center gap-1 text-[11px] capitalize"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {activeView.type}
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>

          <button
            type="button"
            data-testid="db-settings-nav-properties"
            onClick={() => setPane('properties')}
            className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Eye className="h-3.5 w-3.5 opacity-70" />
              Property visibility
            </span>
            <span
              className="flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {shownCount} shown
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>

          <button
            type="button"
            data-testid="db-settings-nav-filter"
            onClick={() => {
              onOpenChange(false);
              onOpenFilterBar();
            }}
            className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Filter className="h-3.5 w-3.5 opacity-70" />
              Filter
            </span>
            <span
              className="flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {filterCount > 0 ? `${filterCount} active` : 'None'}
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>

          <button
            type="button"
            data-testid="db-settings-nav-sort"
            onClick={() => {
              onOpenChange(false);
              onOpenSortPopover();
            }}
            className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <ArrowUpDown className="h-3.5 w-3.5 opacity-70" />
              Sort
            </span>
            <span
              className="flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {sortCount > 0 ? `${sortCount} active` : 'None'}
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>

          <button
            type="button"
            data-testid="db-settings-nav-group"
            onClick={() => setPane('group')}
            className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Layers className="h-3.5 w-3.5 opacity-70" />
              Group
            </span>
            <span
              className="flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {groupedPropName}
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>

          <button
            type="button"
            data-testid="db-settings-nav-color"
            onClick={() => setPane('conditional_color')}
            className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Palette className="h-3.5 w-3.5 opacity-70" />
              Conditional color
            </span>
            <span
              className="flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {conditionalRules.length > 0 ? `${conditionalRules.length}` : 'Off'}
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>

          <div className="my-1 h-px" style={{ backgroundColor: 'var(--yesson-border)' }} />

          <button
            type="button"
            data-testid="db-settings-copy-link"
            onClick={() => {
              onCopyViewLink();
              setCopiedLink(true);
              setTimeout(() => setCopiedLink(false), 1400);
            }}
            className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
          >
            <span className="flex items-center gap-2">
              {copiedLink ? (
                <Check className="h-3.5 w-3.5" style={{ color: 'var(--yesson-status-ok-fg)' }} />
              ) : (
                <Link2 className="h-3.5 w-3.5 opacity-70" />
              )}
              {copiedLink ? 'Link copied' : 'Copy link to view'}
            </span>
          </button>

          <button
            type="button"
            data-testid="db-settings-nav-source"
            onClick={() => setPane('data_source')}
            className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Database className="h-3.5 w-3.5 opacity-70" />
              Data source settings
            </span>
            <span
              className="flex items-center gap-1 text-[11px] truncate max-w-[100px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {collection.title || 'Database'}
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            </span>
          </button>

          <button
            type="button"
            data-testid="db-settings-nav-edit-properties"
            onClick={() => setPane('edit_properties')}
            className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <SlidersHorizontal className="h-3.5 w-3.5 opacity-70" />
              Edit properties
            </span>
            <span
              className="flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {collection.properties.length}
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>

          {onOpenAutomations && (
            <button
              type="button"
              data-testid="db-settings-nav-automations"
              onClick={() => {
                onOpenChange(false);
                onOpenAutomations();
              }}
              className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Zap className="h-3.5 w-3.5 opacity-70" />
                Automations
              </span>
              <span
                className="flex items-center gap-1 text-[11px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {(collection.automations ?? []).length}
                <ChevronRight className="h-3.5 w-3.5" />
              </span>
            </button>
          )}

          <button
            type="button"
            data-testid="db-settings-nav-more"
            onClick={() => setPane('more_settings')}
            className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <MoreHorizontal className="h-3.5 w-3.5 opacity-70" />
              More settings
            </span>
            <ChevronRight className="h-3.5 w-3.5 opacity-60" />
          </button>

          <div className="my-1 h-px" style={{ backgroundColor: 'var(--yesson-border)' }} />

          {/* Lock database */}
          <div className="flex items-center justify-between rounded-[6px] px-2 py-1.5 text-[13px]">
            <span className="flex items-center gap-2">
              {collection.isLocked ? (
                <Lock className="h-3.5 w-3.5" style={{ color: 'var(--yesson-status-warn-fg)' }} />
              ) : (
                <Unlock className="h-3.5 w-3.5 opacity-70" />
              )}
              Lock database
            </span>
            <Switch
              data-testid="db-toggle-lock-btn"
              ariaLabel="Lock database"
              checked={collection.isLocked}
              onCheckedChange={() => onToggleLock()}
            />
          </div>

          {/* CSV Import / Export */}
          {(onOpenCsvImport || onOpenCsvMerge || onExportCsv) && (
            <>
              <div className="my-1 h-px" style={{ backgroundColor: 'var(--yesson-border)' }} />
              <div
                className="px-2 py-0.5 text-[10px] font-semibold uppercase"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                CSV Import / Export
              </div>
              {onOpenCsvImport && (
                <button
                  type="button"
                  data-testid="db-csv-import-btn"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenCsvImport();
                  }}
                  className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5 opacity-70" />
                  Import CSV
                </button>
              )}
              {onOpenCsvMerge && !isLinked && (
                <button
                  type="button"
                  data-testid="db-csv-merge-btn"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenCsvMerge();
                  }}
                  className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] yesson-hover cursor-pointer"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 opacity-70" />
                  Merge with CSV
                </button>
              )}
              {onExportCsv && (
                <div className="grid grid-cols-2 gap-1 px-1 pt-0.5">
                  <Tooltip
                    className="w-full"
                    content={exportDisabled ? 'Export is disabled by security policy' : undefined}
                    side="top"
                  >
                    <button
                      type="button"
                      data-testid="db-csv-export-view-btn"
                      disabled={exportDisabled}
                      onClick={() => {
                        if (exportDisabled) return;
                        onExportCsv('view');
                        onOpenChange(false);
                      }}
                      className="flex w-full items-center justify-center gap-1 rounded-[6px] border px-2 py-1 text-[11px] yesson-hover cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <Download className="h-3 w-3" />
                      Export view
                    </button>
                  </Tooltip>
                  <Tooltip
                    className="w-full"
                    content={exportDisabled ? 'Export is disabled by security policy' : undefined}
                    side="top"
                  >
                    <button
                      type="button"
                      data-testid="db-csv-export-full-btn"
                      disabled={exportDisabled}
                      onClick={() => {
                        if (exportDisabled) return;
                        onExportCsv('full');
                        onOpenChange(false);
                      }}
                      className="flex w-full items-center justify-center gap-1 rounded-[6px] border px-2 py-1 text-[11px] yesson-hover cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <Download className="h-3 w-3" />
                      Export full
                    </button>
                  </Tooltip>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {pane === 'layout' && (
        <div className="space-y-2.5">
          {renderBackHeader('Layout')}

          <div className="grid grid-cols-2 gap-1">
            {VIEW_LAYOUTS.map((l) => {
              const Icon = l.icon;
              const active = activeView.type === l.type;
              return (
                <button
                  key={l.type}
                  type="button"
                  data-testid={`db-layout-switch-${l.type}`}
                  onClick={() =>
                    onUpdateView((prev) => ({
                      ...prev,
                      type: l.type,
                    }))
                  }
                  className="flex items-center gap-1.5 rounded-[6px] border px-2 py-1.5 text-xs cursor-pointer transition-colors yesson-hover"
                  style={{
                    borderColor: active ? 'var(--yesson-accent)' : 'var(--yesson-border)',
                    backgroundColor: active ? 'var(--yesson-accent-subtle)' : undefined,
                    color: active ? 'var(--yesson-accent)' : 'var(--yesson-text)',
                  }}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{l.label}</span>
                </button>
              );
            })}
          </div>

          <div className="h-px" style={{ backgroundColor: 'var(--yesson-border)' }} />

          <div className="flex items-center justify-between px-1 text-xs">
            <span>Wrap all columns</span>
            <Switch
              data-testid="db-wrap-cells-toggle"
              ariaLabel="Wrap all columns"
              checked={activeView.settings.wrapCells}
              onCheckedChange={(checked) =>
                onUpdateView((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, wrapCells: checked },
                }))
              }
            />
          </div>

          <div className="flex items-center justify-between px-1 text-xs">
            <span>Show vertical lines</span>
            <Switch
              ariaLabel="Show vertical lines"
              checked={activeView.settings.showVerticalLines !== false}
              onCheckedChange={(checked) =>
                onUpdateView((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, showVerticalLines: checked },
                }))
              }
            />
          </div>

          <div className="flex items-center justify-between px-1 text-xs">
            <span>Show page icon</span>
            <Switch
              ariaLabel="Show page icon"
              checked={activeView.settings.showPageIcon !== false}
              onCheckedChange={(checked) =>
                onUpdateView((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, showPageIcon: checked },
                }))
              }
            />
          </div>

          <div className="flex items-center justify-between gap-2 px-1 text-xs">
            <span>Open pages in</span>
            <Select
              data-testid="db-open-pages-in-select"
              ariaLabel="Open pages in"
              value={activeView.settings.openPagesIn}
              onValueChange={(val) =>
                onUpdateView((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, openPagesIn: val as DatabasePeekPreference },
                }))
              }
              options={[
                { value: 'side', label: 'Side peek' },
                { value: 'center', label: 'Center peek' },
                { value: 'full', label: 'Full page' },
              ]}
              className="h-7"
            />
          </div>

          {(activeView.type === 'gallery' || activeView.type === 'board') && (
            <div
              className="space-y-2 border-t pt-2"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <div className="flex items-center justify-between gap-2 px-1 text-xs">
                <span>Card preview</span>
                <Select
                  data-testid="db-card-preview-select"
                  ariaLabel="Card preview"
                  value={activeView.settings.cardPreview}
                  onValueChange={(val) =>
                    onUpdateView((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, cardPreview: val as BoardCardPreview },
                    }))
                  }
                  options={[
                    { value: 'none', label: 'None' },
                    { value: 'page_cover', label: 'Page cover' },
                    { value: 'page_content', label: 'Page content' },
                    { value: 'files', label: 'Files & media' },
                  ]}
                  className="h-7"
                />
              </div>
              <div className="flex items-center justify-between gap-2 px-1 text-xs">
                <span>Card size</span>
                <Select
                  data-testid="db-card-size-select"
                  ariaLabel="Card size"
                  value={activeView.settings.cardSize}
                  onValueChange={(val) =>
                    onUpdateView((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, cardSize: val as BoardCardSize },
                    }))
                  }
                  options={[
                    { value: 'small', label: 'Small' },
                    { value: 'medium', label: 'Medium' },
                    { value: 'large', label: 'Large' },
                  ]}
                  className="h-7"
                />
              </div>
              <div className="flex items-center justify-between px-1 text-xs">
                <span>Fit image</span>
                <Switch
                  data-testid="db-fit-image-toggle"
                  ariaLabel="Fit image"
                  checked={activeView.settings.fitImage}
                  onCheckedChange={(checked) =>
                    onUpdateView((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, fitImage: checked },
                    }))
                  }
                />
              </div>
            </div>
          )}

          {activeView.type === 'calendar' && (
            <div
              className="space-y-2 border-t pt-2"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              {dateProps.length > 0 && (
                <div className="flex items-center justify-between gap-2 px-1 text-xs">
                  <span>Show calendar by</span>
                  <Select
                    ariaLabel="Show calendar by"
                    value={activeView.settings.calendarDatePropertyId ?? dateProps[0]!.id}
                    onValueChange={(val) =>
                      onUpdateView((prev) => ({
                        ...prev,
                        settings: { ...prev.settings, calendarDatePropertyId: val },
                      }))
                    }
                    options={dateProps.map((p) => ({ value: p.id, label: p.name }))}
                    className="h-7"
                  />
                </div>
              )}
              <div className="flex items-center justify-between px-1 text-xs">
                <span>Show weekends</span>
                <Switch
                  ariaLabel="Show weekends"
                  checked={activeView.settings.calendarShowWeekends !== false}
                  onCheckedChange={(checked) =>
                    onUpdateView((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, calendarShowWeekends: checked },
                    }))
                  }
                />
              </div>
            </div>
          )}

          {activeView.type === 'timeline' && (
            <div
              className="space-y-2 border-t pt-2"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <div className="flex items-center justify-between px-1 text-xs">
                <span>Show table</span>
                <Switch
                  ariaLabel="Show table"
                  checked={activeView.settings.timelineShowTable}
                  onCheckedChange={(checked) =>
                    onUpdateView((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, timelineShowTable: checked },
                    }))
                  }
                />
              </div>
            </div>
          )}

          {activeView.type === 'feed' && (
            <div
              className="space-y-2 border-t pt-2"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <div className="flex items-center justify-between px-1 text-xs">
                <span>Show author</span>
                <Switch
                  data-testid="feed-setting-author"
                  ariaLabel="Show author"
                  checked={activeView.settings.feed.showAuthor}
                  onCheckedChange={(checked) =>
                    onUpdateView((prev) => ({
                      ...prev,
                      settings: {
                        ...prev.settings,
                        feed: { ...prev.settings.feed, showAuthor: checked },
                      },
                    }))
                  }
                />
              </div>
              <div className="flex items-center justify-between px-1 text-xs">
                <span>Show timestamps</span>
                <Switch
                  data-testid="feed-setting-timestamps"
                  ariaLabel="Show timestamps"
                  checked={activeView.settings.feed.showTimestamps}
                  onCheckedChange={(checked) =>
                    onUpdateView((prev) => ({
                      ...prev,
                      settings: {
                        ...prev.settings,
                        feed: { ...prev.settings.feed, showTimestamps: checked },
                      },
                    }))
                  }
                />
              </div>
              <div className="flex items-center justify-between px-1 text-xs">
                <span>Show content preview</span>
                <Switch
                  data-testid="feed-setting-snippet"
                  ariaLabel="Show content preview"
                  checked={activeView.settings.feed.showSnippet}
                  onCheckedChange={(checked) =>
                    onUpdateView((prev) => ({
                      ...prev,
                      settings: {
                        ...prev.settings,
                        feed: { ...prev.settings.feed, showSnippet: checked },
                      },
                    }))
                  }
                />
              </div>
            </div>
          )}
        </div>
      )}

      {pane === 'properties' && (
        <div className="space-y-2">
          {renderBackHeader('Property visibility')}
          <input
            value={propSearch}
            onChange={(e) => setPropSearch(e.target.value)}
            placeholder="Search properties…"
            className="yesson-input-shell h-7 w-full rounded-[6px] border px-2 text-xs outline-none"
            style={{
              backgroundColor: 'var(--yesson-bg)',
              borderColor: 'var(--yesson-border)',
              color: 'var(--yesson-text)',
            }}
          />
          <div className="flex items-center justify-between px-1 text-[11px]">
            <button
              type="button"
              onClick={() =>
                onUpdateView((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, hiddenProperties: [] },
                }))
              }
              className="hover:underline cursor-pointer"
              style={{ color: 'var(--yesson-accent)' }}
            >
              Show all
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateView((prev) => ({
                  ...prev,
                  settings: {
                    ...prev.settings,
                    hiddenProperties: collection.properties
                      .filter((p) => !p.isPrimary)
                      .map((p) => p.id),
                  },
                }))
              }
              className="hover:underline cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              Hide all
            </button>
          </div>
          <div className="max-h-60 space-y-0.5 overflow-y-auto">
            {collection.properties
              .filter(
                (p) =>
                  !propSearch.trim() || p.name.toLowerCase().includes(propSearch.toLowerCase()),
              )
              .map((p) => {
                const isHidden = hiddenSet.has(p.id);
                return (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-[6px] px-2 py-1 text-xs yesson-hover"
                  >
                    <span className="truncate">{p.name}</span>
                    {!p.isPrimary ? (
                      <button
                        type="button"
                        data-testid={`db-prop-vis-toggle-${p.id}`}
                        onClick={() =>
                          onUpdateView((prev) => {
                            const nextHidden = isHidden
                              ? prev.settings.hiddenProperties.filter((id) => id !== p.id)
                              : [...prev.settings.hiddenProperties, p.id];
                            return {
                              ...prev,
                              settings: { ...prev.settings, hiddenProperties: nextHidden },
                            };
                          })
                        }
                        className="rounded p-1 yesson-hover cursor-pointer"
                        style={{
                          color: isHidden ? 'var(--yesson-text-faint)' : 'var(--yesson-text)',
                        }}
                        aria-label={isHidden ? `Show ${p.name}` : `Hide ${p.name}`}
                      >
                        {isHidden ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    ) : (
                      <span className="text-[10px]" style={{ color: 'var(--yesson-text-faint)' }}>
                        Primary
                      </span>
                    )}
                  </div>
                );
              })}
          </div>
          {!collection.isLocked && (
            <>
              <button
                ref={addPropBtnRef}
                type="button"
                data-testid="db-settings-add-prop-btn"
                onClick={() => setAddPropOpen(true)}
                className="flex w-full items-center gap-1.5 rounded-[6px] border-t px-2 pt-2 pb-1 text-xs font-medium yesson-hover cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-accent)' }}
              >
                <Plus className="h-3.5 w-3.5" />
                Add a property
              </button>
              <AddPropertyPopover
                open={addPropOpen}
                onOpenChange={setAddPropOpen}
                anchorRef={addPropBtnRef}
                onSelectType={(type, name) => onAddProperty(name, type)}
              />
            </>
          )}
        </div>
      )}

      {pane === 'group' && (
        <div className="space-y-2.5">
          {renderBackHeader('Group')}

          <div className="space-y-1 px-1">
            <div className="text-[11px] font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
              Group by
            </div>
            <Select
              data-testid="db-group-by-select"
              ariaLabel="Group by"
              value={activeView.groupBy?.property_id ?? '__none__'}
              onValueChange={(val) => {
                if (val === '__none__') {
                  onUpdateView((prev) => ({ ...prev, groupBy: null, subGroupBy: null }));
                } else {
                  const nextGroup: DatabaseGroupBy = {
                    property_id: val,
                    direction: 'ascending',
                    hide_empty: activeView.groupBy?.hide_empty ?? false,
                    date_granularity: 'month',
                    status_by: 'option',
                  };
                  onUpdateView((prev) => ({ ...prev, groupBy: nextGroup }));
                }
              }}
              options={[
                { value: '__none__', label: 'None' },
                ...groupableProps.map((p) => ({ value: p.id, label: p.name })),
              ]}
              className="w-full"
            />
          </div>

          <div className="space-y-1 px-1">
            <div className="text-[11px] font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
              Sub-group by
            </div>
            <Select
              data-testid="db-sub-group-by-select"
              ariaLabel="Sub-group by"
              value={activeView.subGroupBy?.property_id ?? '__none__'}
              onValueChange={(val) => {
                if (val === '__none__') {
                  onUpdateView((prev) => ({ ...prev, subGroupBy: null }));
                } else {
                  const nextSub: DatabaseGroupBy = {
                    property_id: val,
                    direction: 'ascending',
                    hide_empty: false,
                    date_granularity: 'month',
                    status_by: 'option',
                  };
                  onUpdateView((prev) => ({ ...prev, subGroupBy: nextSub }));
                }
              }}
              options={[
                { value: '__none__', label: 'None' },
                ...groupableProps
                  .filter((p) => p.id !== activeView.groupBy?.property_id)
                  .map((p) => ({ value: p.id, label: p.name })),
              ]}
              className="w-full"
            />
          </div>

          {activeView.groupBy && (
            <div className="flex items-center justify-between px-1 text-xs">
              <span>Hide empty groups</span>
              <Switch
                ariaLabel="Hide empty groups"
                checked={activeView.groupBy.hide_empty}
                onCheckedChange={(checked) =>
                  onUpdateView((prev) => ({
                    ...prev,
                    groupBy: prev.groupBy ? { ...prev.groupBy, hide_empty: checked } : null,
                  }))
                }
              />
            </div>
          )}

          {activeView.type === 'board' && (
            <div className="flex items-center justify-between px-1 text-xs">
              <span>Color columns</span>
              <Switch
                data-testid="db-color-columns-toggle"
                ariaLabel="Color columns"
                checked={Boolean(activeView.settings.colorColumns)}
                onCheckedChange={(checked) =>
                  onUpdateView((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, colorColumns: checked },
                  }))
                }
              />
            </div>
          )}
        </div>
      )}

      {pane === 'conditional_color' && (
        <div className="space-y-2">
          {renderBackHeader('Conditional color')}
          {conditionalRules.length === 0 ? (
            <p className="px-1 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              Tint rows automatically when a property matches a rule.
            </p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {conditionalRules.map((rule) => {
                const prop = collection.properties.find((p) => p.id === rule.propertyId);
                const ops = prop ? getOperatorsForPropertyType(prop.type) : ['equals' as const];
                return (
                  <div
                    key={rule.id}
                    className="rounded-[6px] border p-2 space-y-1.5"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <Select
                        ariaLabel="Rule property"
                        value={rule.propertyId}
                        onValueChange={(pid) =>
                          onUpdateView((prev) => ({
                            ...prev,
                            settings: {
                              ...prev.settings,
                              conditionalColors: (prev.settings.conditionalColors ?? []).map((r) =>
                                r.id === rule.id ? { ...r, propertyId: pid } : r,
                              ),
                            },
                          }))
                        }
                        options={collection.properties.map((p) => ({ value: p.id, label: p.name }))}
                        className="h-6 flex-1 text-[11px]"
                      />
                      <button
                        type="button"
                        aria-label="Remove color rule"
                        onClick={() =>
                          onUpdateView((prev) => ({
                            ...prev,
                            settings: {
                              ...prev.settings,
                              conditionalColors: (prev.settings.conditionalColors ?? []).filter(
                                (r) => r.id !== rule.id,
                              ),
                            },
                          }))
                        }
                        className="rounded p-1 yesson-hover cursor-pointer"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="flex items-center gap-1">
                      <Select
                        ariaLabel="Rule operator"
                        value={rule.operator}
                        onValueChange={(op) =>
                          onUpdateView((prev) => ({
                            ...prev,
                            settings: {
                              ...prev.settings,
                              conditionalColors: (prev.settings.conditionalColors ?? []).map((r) =>
                                r.id === rule.id
                                  ? { ...r, operator: op as ConditionalColorRule['operator'] }
                                  : r,
                              ),
                            },
                          }))
                        }
                        options={ops.map((o) => ({ value: o, label: FILTER_OPERATOR_LABELS[o] }))}
                        className="h-6 text-[11px]"
                      />
                      {rule.operator !== 'is_empty' && rule.operator !== 'is_not_empty' && (
                        <input
                          value={String(rule.value ?? '')}
                          onChange={(e) =>
                            onUpdateView((prev) => ({
                              ...prev,
                              settings: {
                                ...prev.settings,
                                conditionalColors: (prev.settings.conditionalColors ?? []).map(
                                  (r) => (r.id === rule.id ? { ...r, value: e.target.value } : r),
                                ),
                              },
                            }))
                          }
                          placeholder="Value…"
                          className="h-6 flex-1 rounded border px-1.5 text-[11px]"
                          style={{
                            backgroundColor: 'var(--yesson-bg)',
                            borderColor: 'var(--yesson-border-strong)',
                            color: 'var(--yesson-text)',
                          }}
                        />
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      {CONDITIONAL_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          aria-label={`Color ${c}`}
                          onClick={() =>
                            onUpdateView((prev) => ({
                              ...prev,
                              settings: {
                                ...prev.settings,
                                conditionalColors: (prev.settings.conditionalColors ?? []).map(
                                  (r) => (r.id === rule.id ? { ...r, color: c } : r),
                                ),
                              },
                            }))
                          }
                          className={`h-4 w-4 rounded-full cursor-pointer ${OPTION_COLOR_CLASSES[c].dot} ${
                            rule.color === c
                              ? 'ring-2 ring-[#2383e2]'
                              : 'opacity-70 hover:opacity-100'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <button
            type="button"
            data-testid="db-add-conditional-color-btn"
            onClick={() => {
              const firstProp = collection.properties[1] ?? collection.properties[0];
              if (!firstProp) return;
              const nextRule: ConditionalColorRule = {
                id: `cc-${Date.now()}`,
                propertyId: firstProp.id,
                operator: 'is_not_empty',
                color: 'blue',
              };
              onUpdateView((prev) => ({
                ...prev,
                settings: {
                  ...prev.settings,
                  conditionalColors: [...(prev.settings.conditionalColors ?? []), nextRule],
                },
              }));
            }}
            className="flex w-full items-center gap-1.5 rounded-[6px] px-2 py-1.5 text-xs font-medium yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-accent)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            Add color rule
          </button>
        </div>
      )}

      {pane === 'edit_properties' && (
        <div className="space-y-1.5">
          {renderBackHeader('Edit properties')}
          <div className="max-h-64 space-y-0.5 overflow-y-auto">
            {collection.properties.map((p) => (
              <button
                key={p.id}
                ref={(el) => {
                  propRowRefs.current[p.id] = el;
                }}
                type="button"
                data-testid={`db-edit-prop-row-${p.id}`}
                onClick={() => setEditingPropId(p.id)}
                className="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-left text-xs yesson-hover cursor-pointer"
              >
                <span className="truncate font-medium">{p.name}</span>
                <span
                  className="flex items-center gap-1 text-[11px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {PROPERTY_TYPE_LABELS[p.type]}
                  <ChevronRight className="h-3 w-3" />
                </span>
              </button>
            ))}
          </div>
          {editingProp && (
            <PropertyMenuPopover
              open={true}
              onOpenChange={(next) => {
                if (!next) setEditingPropId(null);
              }}
              anchorRef={{ current: propRowRefs.current[editingProp.id] ?? null }}
              collection={collection}
              allCollections={allCollections}
              property={editingProp}
              isLocked={collection.isLocked}
              onUpdateProperty={(patch) => onUpdateProperty(editingProp.id, patch)}
              onDuplicateProperty={() => onDuplicateProperty(editingProp.id)}
              onDeleteProperty={() => onDeleteProperty(editingProp.id)}
              onAddSelectOption={(name, color) => onAddSelectOption(editingProp.id, name, color)}
              onUpdateSelectOption={(optId, patch) =>
                onUpdateSelectOption(editingProp.id, optId, patch)
              }
              onDeleteSelectOption={(optId) => onDeleteSelectOption(editingProp.id, optId)}
              onEditFormula={
                onEditFormula
                  ? () => onEditFormula(editingProp, propRowRefs.current[editingProp.id])
                  : undefined
              }
            />
          )}
          {!collection.isLocked && (
            <>
              <button
                ref={addPropBtnRef}
                type="button"
                onClick={() => setAddPropOpen(true)}
                className="flex w-full items-center gap-1.5 border-t px-2 pt-2 pb-1 text-xs font-medium yesson-hover cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-accent)' }}
              >
                <Plus className="h-3.5 w-3.5" />
                Add a property
              </button>
              <AddPropertyPopover
                open={addPropOpen}
                onOpenChange={setAddPropOpen}
                anchorRef={addPropBtnRef}
                onSelectType={(type, name) => onAddProperty(name, type)}
              />
            </>
          )}
        </div>
      )}

      {pane === 'data_source' && (
        <div className="space-y-2.5">
          {renderBackHeader('Data source settings')}
          <div
            className="rounded-[8px] border p-2.5 space-y-1"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <span>{collection.icon || '▦'}</span>
              <span className="truncate">{collection.title || 'Untitled Database'}</span>
            </div>
            <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {collection.rows.length} rows · {collection.properties.length} properties
            </div>
          </div>
          {onToggleTasksDatabase && (
            <div className="flex items-center justify-between px-1 text-xs">
              <span className="flex items-center gap-1.5">
                <ListTodo className="h-3.5 w-3.5 opacity-70" />
                Turn into Tasks database
              </span>
              <Switch
                data-testid="db-toggle-tasks-db-btn"
                ariaLabel="Tasks database"
                disabled={collection.isLocked}
                checked={Boolean(collection.tasksConfig?.enabled)}
                onCheckedChange={() => onToggleTasksDatabase()}
              />
            </div>
          )}
        </div>
      )}

      {pane === 'more_settings' && (
        <div className="space-y-2">
          {renderBackHeader('More settings')}

          {onToggleSubItems && (
            <div className="flex items-center justify-between px-1 text-xs">
              <span className="flex items-center gap-2">
                <ListTree className="h-3.5 w-3.5 opacity-70" />
                Sub-items
              </span>
              <Switch
                data-testid="db-toggle-subitems-btn"
                ariaLabel="Sub-items"
                disabled={collection.isLocked}
                checked={Boolean(collection.subItemsConfig?.enabled)}
                onCheckedChange={() => onToggleSubItems()}
              />
            </div>
          )}

          {onToggleDependencies && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-1 text-xs">
                <span className="flex items-center gap-2">
                  <GitBranch className="h-3.5 w-3.5 opacity-70" />
                  Dependencies
                </span>
                <Switch
                  data-testid="db-toggle-dependencies-btn"
                  ariaLabel="Dependencies"
                  disabled={collection.isLocked}
                  checked={Boolean(collection.dependenciesConfig?.enabled)}
                  onCheckedChange={() => onToggleDependencies()}
                />
              </div>
              {collection.dependenciesConfig?.enabled && onChangeDependencyShiftMode && (
                <div className="flex items-center justify-between gap-2 px-1 text-xs">
                  <span style={{ color: 'var(--yesson-text-muted)' }}>Date shift</span>
                  <Select
                    ariaLabel="Dependency date shift mode"
                    value={collection.dependenciesConfig.shift_mode}
                    onValueChange={(m) => onChangeDependencyShiftMode(m as DependencyShiftMode)}
                    options={[
                      { value: 'shift_only_when_overlapping', label: 'Shift overlapping' },
                      { value: 'shift_and_maintain_time_between', label: 'Maintain time' },
                      { value: 'do_not_auto_shift', label: 'No auto-shift' },
                    ]}
                    className="h-7"
                  />
                </div>
              )}
            </div>
          )}

          {onOpenPageLayoutBuilder && (
            <button
              type="button"
              data-testid="db-customize-layout-btn"
              disabled={collection.isLocked}
              onClick={() => {
                onOpenChange(false);
                onOpenPageLayoutBuilder();
              }}
              className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-xs yesson-hover cursor-pointer disabled:pointer-events-none disabled:opacity-40"
            >
              <LayoutPanelTop className="h-3.5 w-3.5 opacity-70" />
              Customize row page layout
            </button>
          )}

          <div
            className="flex items-center justify-between gap-2 px-1 pt-1 border-t text-xs"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <span>Load limit</span>
            <Select
              data-testid="db-load-limit-select"
              ariaLabel="Load limit"
              value={String(activeView.settings.loadLimit)}
              onValueChange={(val) =>
                onUpdateView((prev) => ({
                  ...prev,
                  settings: {
                    ...prev.settings,
                    loadLimit: (val === 'all' ? 'all' : Number(val)) as DatabaseLoadLimit,
                  },
                }))
              }
              options={[
                { value: '10', label: '10 pages' },
                { value: '25', label: '25 pages' },
                { value: '50', label: '50 pages' },
                { value: '100', label: '100 pages' },
                { value: 'all', label: 'All pages' },
              ]}
              className="h-7"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              onCopyViewLink();
              onOpenChange(false);
            }}
            className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-xs yesson-hover cursor-pointer"
          >
            <Copy className="h-3.5 w-3.5 opacity-70" />
            Copy link to view
          </button>
        </div>
      )}
    </Popover>
  );
}
