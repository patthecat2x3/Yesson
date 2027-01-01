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
  getOperatorsForPropertyType,
  OPTION_COLOR_CLASSES,
} from './types';
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { MessageKey } from '../../lib/i18n/types';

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

const VIEW_LAYOUTS: Array<{ type: CollectionViewType; label: MessageKey; icon: typeof Table2 }> = [
  { type: 'table', label: 'databases.table', icon: Table2 },
  { type: 'board', label: 'databases.board', icon: Kanban },
  { type: 'timeline', label: 'databases.timeline', icon: GanttChart },
  { type: 'calendar', label: 'databases.calendar', icon: Calendar },
  { type: 'list', label: 'databases.list', icon: List },
  { type: 'gallery', label: 'databases.gallery', icon: LayoutGrid },
  { type: 'chart', label: 'databases.chart', icon: BarChart3 },
  { type: 'feed', label: 'databases.feed', icon: Newspaper },
  { type: 'map', label: 'databases.map', icon: MapPin },
  { type: 'form', label: 'databases.form', icon: ClipboardList },
  { type: 'dashboard', label: 'databases.dashboard', icon: LayoutDashboard },
  { type: 'custom', label: 'common.custom', icon: Code2 },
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
  const { t } = useI18n();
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
    ? (collection.properties.find((p) => p.id === activeView.groupBy?.property_id)?.name ??
      t('databases.set'))
    : t('databases.none');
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
        aria-label={t('databases.backToViewSettings')}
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
      ariaLabel={t('databases.viewSettings')}
      className="w-[min(290px,calc(100vw-16px))] max-w-[calc(100vw-16px)] p-2 overflow-y-auto"
    >
      {pane === 'root' && (
        <div className="space-y-0.5">
          <div className="mb-1.5 px-1">
            <div
              className="mb-1 text-[11px] font-semibold"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('databases.viewSettings')}
            </div>
            <input
              data-testid="db-settings-view-name"
              value={viewNameDraft}
              onChange={(e) => setViewNameDraft(e.target.value)}
              onBlur={commitViewName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitViewName();
              }}
              placeholder={t('databases.viewName')}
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
              {t('common.layout')}
            </span>
            <span
              className="flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t(VIEW_LAYOUTS.find((l) => l.type === activeView.type)?.label ?? 'databases.table')}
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
              {t('databases.propertyVisibility')}
            </span>
            <span
              className="flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('databases.shownCountShown', { shownCount })}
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
              {t('databases.filter')}
            </span>
            <span
              className="flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {filterCount > 0
                ? t('databases.filterCountActive', { filterCount })
                : t('databases.none')}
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
              {t('databases.sort')}
            </span>
            <span
              className="flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {sortCount > 0 ? t('databases.sortCountActive', { sortCount }) : t('databases.none')}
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
              {t('common.group')}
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
              {t('databases.conditionalColor')}
            </span>
            <span
              className="flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {conditionalRules.length > 0 ? `${conditionalRules.length}` : t('common.off')}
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
              {copiedLink ? t('common.linkCopied') : t('databases.copyLinkToView')}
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
              {t('databases.dataSourceSettings')}
            </span>
            <span
              className="flex items-center gap-1 text-[11px] truncate max-w-[100px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {collection.title || t('common.database')}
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
              {t('databases.editProperties')}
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
                {t('databases.automations')}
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
              {t('databases.moreSettings')}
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
              {t('databases.lockDatabase')}
            </span>
            <Switch
              data-testid="db-toggle-lock-btn"
              ariaLabel={t('databases.lockDatabase')}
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
                {t('databases.csvImportExport')}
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
                  {t('databases.importCsv')}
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
                  {t('databases.mergeWithCsv')}
                </button>
              )}
              {onExportCsv && (
                <div className="grid grid-cols-2 gap-1 px-1 pt-0.5">
                  <Tooltip
                    className="w-full"
                    content={
                      exportDisabled ? t('common.exportIsDisabledBySecurityPolicy') : undefined
                    }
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
                      {t('databases.exportView')}
                    </button>
                  </Tooltip>
                  <Tooltip
                    className="w-full"
                    content={
                      exportDisabled ? t('common.exportIsDisabledBySecurityPolicy') : undefined
                    }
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
                      {t('databases.exportFull')}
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
          {renderBackHeader(t('common.layout'))}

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
                  <span>{t(l.label)}</span>
                </button>
              );
            })}
          </div>

          <div className="h-px" style={{ backgroundColor: 'var(--yesson-border)' }} />

          <div className="flex items-center justify-between px-1 text-xs">
            <span>{t('databases.wrapAllColumns')}</span>
            <Switch
              data-testid="db-wrap-cells-toggle"
              ariaLabel={t('databases.wrapAllColumns')}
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
            <span>{t('databases.showVerticalLines')}</span>
            <Switch
              ariaLabel={t('databases.showVerticalLines')}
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
            <span>{t('databases.showPageIcon')}</span>
            <Switch
              ariaLabel={t('databases.showPageIcon')}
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
            <span>{t('databases.openPagesIn')}</span>
            <Select
              data-testid="db-open-pages-in-select"
              ariaLabel={t('databases.openPagesIn')}
              value={activeView.settings.openPagesIn}
              onValueChange={(val) =>
                onUpdateView((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, openPagesIn: val as DatabasePeekPreference },
                }))
              }
              options={[
                { value: 'side', label: t('databases.sidePeek') },
                { value: 'center', label: t('databases.centerPeek') },
                { value: 'full', label: t('databases.fullPage') },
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
                <span>{t('databases.cardPreview')}</span>
                <Select
                  data-testid="db-card-preview-select"
                  ariaLabel={t('databases.cardPreview')}
                  value={activeView.settings.cardPreview}
                  onValueChange={(val) =>
                    onUpdateView((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, cardPreview: val as BoardCardPreview },
                    }))
                  }
                  options={[
                    { value: 'none', label: t('databases.none') },
                    { value: 'page_cover', label: t('databases.pageCover') },
                    { value: 'page_content', label: t('databases.pageContent') },
                    { value: 'files', label: t('databases.filesAndMedia') },
                  ]}
                  className="h-7"
                />
              </div>
              <div className="flex items-center justify-between gap-2 px-1 text-xs">
                <span>{t('databases.cardSize')}</span>
                <Select
                  data-testid="db-card-size-select"
                  ariaLabel={t('databases.cardSize')}
                  value={activeView.settings.cardSize}
                  onValueChange={(val) =>
                    onUpdateView((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, cardSize: val as BoardCardSize },
                    }))
                  }
                  options={[
                    { value: 'small', label: t('databases.small') },
                    { value: 'medium', label: t('databases.medium') },
                    { value: 'large', label: t('databases.large') },
                  ]}
                  className="h-7"
                />
              </div>
              <div className="flex items-center justify-between px-1 text-xs">
                <span>{t('databases.fitImage')}</span>
                <Switch
                  data-testid="db-fit-image-toggle"
                  ariaLabel={t('databases.fitImage')}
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
                  <span>{t('databases.showCalendarBy')}</span>
                  <Select
                    ariaLabel={t('databases.showCalendarBy')}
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
                <span>{t('databases.showWeekends')}</span>
                <Switch
                  ariaLabel={t('databases.showWeekends')}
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
                <span>{t('databases.showTable')}</span>
                <Switch
                  ariaLabel={t('databases.showTable')}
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
                <span>{t('databases.showAuthor')}</span>
                <Switch
                  data-testid="feed-setting-author"
                  ariaLabel={t('databases.showAuthor')}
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
                <span>{t('databases.showTimestamps')}</span>
                <Switch
                  data-testid="feed-setting-timestamps"
                  ariaLabel={t('databases.showTimestamps')}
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
                <span>{t('databases.showContentPreview')}</span>
                <Switch
                  data-testid="feed-setting-snippet"
                  ariaLabel={t('databases.showContentPreview')}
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
          {renderBackHeader(t('databases.propertyVisibility'))}
          <input
            value={propSearch}
            onChange={(e) => setPropSearch(e.target.value)}
            placeholder={t('databases.searchProperties')}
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
              {t('databases.showAll')}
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
              {t('databases.hideAll')}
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
                        aria-label={
                          isHidden
                            ? t('databases.showName', { name: p.name })
                            : t('databases.hideName', { name: p.name })
                        }
                      >
                        {isHidden ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    ) : (
                      <span className="text-[10px]" style={{ color: 'var(--yesson-text-faint)' }}>
                        {t('databases.primary')}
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
                {t('databases.addAProperty')}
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
          {renderBackHeader(t('common.group'))}

          <div className="space-y-1 px-1">
            <div className="text-[11px] font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('databases.groupBy')}
            </div>
            <Select
              data-testid="db-group-by-select"
              ariaLabel={t('databases.groupBy')}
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
                { value: '__none__', label: t('databases.none') },
                ...groupableProps.map((p) => ({ value: p.id, label: p.name })),
              ]}
              className="w-full"
            />
          </div>

          <div className="space-y-1 px-1">
            <div className="text-[11px] font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('databases.subGroupBy')}
            </div>
            <Select
              data-testid="db-sub-group-by-select"
              ariaLabel={t('databases.subGroupBy')}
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
                { value: '__none__', label: t('databases.none') },
                ...groupableProps
                  .filter((p) => p.id !== activeView.groupBy?.property_id)
                  .map((p) => ({ value: p.id, label: p.name })),
              ]}
              className="w-full"
            />
          </div>

          {activeView.groupBy && (
            <div className="flex items-center justify-between px-1 text-xs">
              <span>{t('databases.hideEmptyGroups')}</span>
              <Switch
                ariaLabel={t('databases.hideEmptyGroups')}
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
              <span>{t('databases.colorColumns')}</span>
              <Switch
                data-testid="db-color-columns-toggle"
                ariaLabel={t('databases.colorColumns')}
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
          {renderBackHeader(t('databases.conditionalColor'))}
          {conditionalRules.length === 0 ? (
            <p className="px-1 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('databases.tintRowsAutomaticallyWhenAProperty')}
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
                        ariaLabel={t('databases.ruleProperty')}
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
                        aria-label={t('databases.removeColorRule')}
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
                        ariaLabel={t('databases.ruleOperator')}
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
                        options={ops.map((o) => ({
                          value: o,
                          label: t(`databases.operator.${o}`),
                        }))}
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
                          placeholder={t('databases.value')}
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
                          aria-label={t('databases.colorC', { c })}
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
            {t('databases.addColorRule')}
          </button>
        </div>
      )}

      {pane === 'edit_properties' && (
        <div className="space-y-1.5">
          {renderBackHeader(t('databases.editProperties'))}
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
                  {t(`databases.propertyType.${p.type}`)}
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
                {t('databases.addAProperty')}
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
          {renderBackHeader(t('databases.dataSourceSettings'))}
          <div
            className="rounded-[8px] border p-2.5 space-y-1"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <span>{collection.icon || '▦'}</span>
              <span className="truncate">
                {collection.title || t('databases.untitledDatabase')}
              </span>
            </div>
            <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('databases.countRowsCount2Properties', {
                count: collection.rows.length,
                count2: collection.properties.length,
              })}
            </div>
          </div>
          {onToggleTasksDatabase && (
            <div className="flex items-center justify-between px-1 text-xs">
              <span className="flex items-center gap-1.5">
                <ListTodo className="h-3.5 w-3.5 opacity-70" />
                {t('databases.turnIntoTasksDatabase')}
              </span>
              <Switch
                data-testid="db-toggle-tasks-db-btn"
                ariaLabel={t('databases.tasksDatabase')}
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
          {renderBackHeader(t('databases.moreSettings'))}

          {onToggleSubItems && (
            <div className="flex items-center justify-between px-1 text-xs">
              <span className="flex items-center gap-2">
                <ListTree className="h-3.5 w-3.5 opacity-70" />
                {t('databases.subItems')}
              </span>
              <Switch
                data-testid="db-toggle-subitems-btn"
                ariaLabel={t('databases.subItems')}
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
                  {t('databases.dependencies')}
                </span>
                <Switch
                  data-testid="db-toggle-dependencies-btn"
                  ariaLabel={t('databases.dependencies')}
                  disabled={collection.isLocked}
                  checked={Boolean(collection.dependenciesConfig?.enabled)}
                  onCheckedChange={() => onToggleDependencies()}
                />
              </div>
              {collection.dependenciesConfig?.enabled && onChangeDependencyShiftMode && (
                <div className="flex items-center justify-between gap-2 px-1 text-xs">
                  <span style={{ color: 'var(--yesson-text-muted)' }}>
                    {t('databases.dateShift')}
                  </span>
                  <Select
                    ariaLabel={t('databases.dependencyDateShiftMode')}
                    value={collection.dependenciesConfig.shift_mode}
                    onValueChange={(m) => onChangeDependencyShiftMode(m as DependencyShiftMode)}
                    options={[
                      {
                        value: 'shift_only_when_overlapping',
                        label: t('databases.shiftOverlapping'),
                      },
                      {
                        value: 'shift_and_maintain_time_between',
                        label: t('databases.maintainTime'),
                      },
                      { value: 'do_not_auto_shift', label: t('databases.noAutoShift') },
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
              {t('databases.customizeRowPageLayout')}
            </button>
          )}

          <div
            className="flex items-center justify-between gap-2 px-1 pt-1 border-t text-xs"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <span>{t('databases.loadLimit')}</span>
            <Select
              data-testid="db-load-limit-select"
              ariaLabel={t('databases.loadLimit')}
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
                { value: '10', label: t('nav.countPages', { count: 10 }) },
                { value: '25', label: t('nav.countPages', { count: 25 }) },
                { value: '50', label: t('nav.countPages', { count: 50 }) },
                { value: '100', label: t('nav.countPages', { count: 100 }) },
                { value: 'all', label: t('databases.allPages') },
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
            {t('databases.copyLinkToView')}
          </button>
        </div>
      )}
    </Popover>
  );
}
