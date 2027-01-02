import {
  type ChartType,
  createUuidV7,
  type DashboardEmbeddedViewType,
  type DashboardKpiAggregation,
  type DashboardKpiConfig,
  type DashboardViewConfig,
  type DashboardWidget,
  type DatabaseFilter,
  type FilterCondition,
  type FilterOperator,
  type PropertyOptionColor,
  type PropertyType,
} from '@yesson/contracts';
import { Popover, Select, Tooltip } from '@yesson/ui';
import {
  BarChart3,
  Filter,
  GripVertical,
  Hash,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Plus,
  Settings2,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { formatNumber, formatPercent } from '../../../lib/i18n/formatters';
import { useI18n } from '../../../lib/i18n/I18nProvider';
import type { MessageKey } from '../../../lib/i18n/types';
import { DEFAULT_FORMAT_PREFERENCES, type FormatPreferences } from '../../../lib/i18n/types';
import type { WorkspacePerson } from '../../../types/inbox';
import { evaluateCollectionRows, evaluateFilterTree } from '../query-client';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientPropertyDef,
  DEFAULT_CHART_VIEW_SETTINGS,
  DEFAULT_DASHBOARD_VIEW_SETTINGS,
  DEFAULT_VIEW_SETTINGS,
  type EvaluatedRow,
  FILTER_OPERATOR_LABELS,
  getOperatorsForPropertyType,
  getSelectOptions,
  OPTION_COLOR_CLASSES,
} from '../types';
import { BoardView } from './BoardView';
import { CalendarView } from './CalendarView';
import { ChartView } from './ChartView';
import { ListView } from './ListView';
import { TableView } from './TableView';

export interface DashboardViewProps {
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  visibleProperties: readonly ClientPropertyDef[];
  people: readonly WorkspacePerson[];
  startOfWeek?: 'monday' | 'sunday';
  workspaceId?: string;
  apiBaseUrl?: string;
  activePeekRowId?: string | null;
  onClosePeek?: (() => void) | undefined;
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onUpdateRow: (
    collectionId: string,
    rowId: string,
    patch: { title?: string; properties?: Record<string, unknown> },
  ) => void;
  onAddRow: (collectionId: string, initialProps?: Record<string, unknown>) => void;
  onDuplicateRow?: ((collectionId: string, rowId: string) => void) | undefined;
  onDeleteRow?: ((collectionId: string, rowId: string) => void) | undefined;
  onReorderRows?: ((collectionId: string, fromRowId: string, toRowId: string) => void) | undefined;
  onAddPropertyQuick?: ((collectionId: string) => void) | undefined;
  onAddProperty?:
    | ((collectionId: string, name: string, type: PropertyType, insertAtIndex?: number) => void)
    | undefined;
  onAddSelectOption: (
    collectionId: string,
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string } | null;
  onReorderSelectOptions?:
    | ((collectionId: string, propertyId: string, fromIndex: number, toIndex: number) => void)
    | undefined;
  onOpenRow: (rowId: string) => void;
  onOpenRelatedRow?: ((collectionId: string, rowId: string, title: string) => void) | undefined;
  onEditFormula: (property: ClientPropertyDef, anchorEl?: HTMLElement | null) => void;
}

const NOTION_ACCENT_COLORS: readonly PropertyOptionColor[] = [
  'default',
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

const KPI_AGGREGATION_LABELS: Record<DashboardKpiAggregation, MessageKey> = {
  count: 'databases.count',
  sum: 'databases.calculation.sum',
  avg: 'databases.calculation.average',
  min: 'databases.calculation.min',
  max: 'databases.calculation.max',
  percent_checked: 'databases.checked2',
};

function extractFilterConditions(filter: DatabaseFilter | null | undefined): FilterCondition[] {
  if (!filter) return [];
  if ('and' in filter && Array.isArray(filter.and)) {
    return filter.and.flatMap((child) => extractFilterConditions(child));
  }
  if ('or' in filter && Array.isArray(filter.or)) {
    return filter.or.flatMap((child) => extractFilterConditions(child));
  }
  if ('property_id' in filter && 'operator' in filter) {
    return [filter];
  }
  return [];
}

function buildFilterFromConditions(conditions: FilterCondition[]): DatabaseFilter | null {
  if (conditions.length === 0) return null;
  if (conditions.length === 1) return conditions[0]!;
  return { and: conditions };
}

function extractNumericValue(er: EvaluatedRow, prop: ClientPropertyDef | null): number | null {
  if (!prop) return null;
  const raw =
    prop.type === 'formula' || prop.type === 'rollup'
      ? er.computed[prop.id]
      : er.row.properties[prop.id];
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'boolean') return raw ? 1 : 0;
  if (typeof raw === 'string') {
    const n = Number(raw.replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : null;
  }
  if (
    typeof raw === 'object' &&
    'value' in raw &&
    typeof (raw as { value?: unknown }).value === 'number'
  ) {
    return (raw as { value: number }).value;
  }
  return null;
}

export interface KpiMetricResult {
  rawValue: number;
  formatted: string;
  matchingRowCount: number;
}

/**
 * Pure KPI aggregation helper exported for unit testing and DashboardView KPI cards.
 */
export function computeKpiMetric(
  rows: readonly EvaluatedRow[],
  properties: readonly ClientPropertyDef[],
  kpi: DashboardKpiConfig,
  formatPrefs: FormatPreferences = DEFAULT_FORMAT_PREFERENCES,
): KpiMetricResult {
  const filtered = kpi.filter
    ? rows.filter((er) => evaluateFilterTree(er, kpi.filter ?? null, properties))
    : rows;

  const targetProp =
    (kpi.property_id ? properties.find((p) => p.id === kpi.property_id) : null) ??
    (kpi.aggregation === 'percent_checked'
      ? (properties.find((p) => p.type === 'checkbox') ?? null)
      : (properties.find(
          (p) => p.type === 'number' || p.type === 'formula' || p.type === 'rollup',
        ) ?? null));

  let rawValue = 0;
  let coreText = '0';

  if (kpi.aggregation === 'count') {
    rawValue = filtered.length;
    coreText = formatNumber(rawValue, formatPrefs);
  } else if (kpi.aggregation === 'percent_checked') {
    if (filtered.length === 0) {
      rawValue = 0;
    } else {
      const checkedCount = filtered.filter((er) => {
        if (!targetProp) return false;
        const val =
          targetProp.type === 'formula' || targetProp.type === 'rollup'
            ? er.computed[targetProp.id]
            : er.row.properties[targetProp.id];
        return Boolean(val);
      }).length;
      rawValue = Math.round((checkedCount / filtered.length) * 1000) / 10;
    }
    coreText = formatPercent(rawValue, formatPrefs);
  } else {
    const nums = filtered
      .map((er) => extractNumericValue(er, targetProp))
      .filter((n): n is number => n !== null);
    if (nums.length === 0) {
      rawValue = 0;
    } else if (kpi.aggregation === 'sum') {
      rawValue = Number(nums.reduce((a, b) => a + b, 0).toFixed(2));
    } else if (kpi.aggregation === 'avg') {
      rawValue = Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2));
    } else if (kpi.aggregation === 'min') {
      rawValue = Number(Math.min(...nums).toFixed(2));
    } else {
      rawValue = Number(Math.max(...nums).toFixed(2));
    }
    coreText = formatNumber(rawValue, formatPrefs);
  }

  const prefix = kpi.prefix ?? '';
  const suffix = kpi.suffix ?? '';
  return {
    rawValue,
    formatted: `${prefix}${coreText}${suffix}`,
    matchingRowCount: filtered.length,
  };
}

export function buildDefaultDashboardWidgets(collection: ClientCollection): DashboardWidget[] {
  const statusProp =
    collection.properties.find((p) => p.type === 'status') ??
    collection.properties.find((p) => p.type === 'select') ??
    collection.properties[0] ??
    null;
  const numProp = collection.properties.find((p) => p.type === 'number') ?? null;

  return [
    {
      id: createUuidV7(),
      kind: 'kpi',
      title: 'Total Items',
      colSpan: 4,
      rowSpan: 1,
      kpi: {
        aggregation: 'count',
        property_id: null,
        filter: null,
        accent_color: 'blue',
        prefix: '',
        suffix: '',
      },
    },
    {
      id: createUuidV7(),
      kind: 'chart',
      title: statusProp ? `By ${statusProp.name}` : 'Overview Chart',
      colSpan: 8,
      rowSpan: 2,
      chart: {
        chart_type: 'vertical_bar',
        x_property_id: statusProp?.id ?? null,
        y_property_id: numProp?.id ?? null,
        aggregation: 'count',
        group_by_property_id: null,
        date_bucket: 'month',
        sort_by: 'x_asc',
        palette: 'colorful',
        show_legend: true,
        show_data_labels: false,
        omit_zero_values: false,
        filter: null,
      },
    },
    {
      id: createUuidV7(),
      kind: 'linked_view',
      title: `${collection.title} — Live Slice`,
      colSpan: 12,
      rowSpan: 2,
      linked_view: {
        source_collection_id: null,
        view_type: 'table',
        filter: null,
        limit: 10,
      },
    },
  ];
}

export function DashboardView({
  collection,
  allCollections,
  view,
  rows,
  visibleProperties,
  people,
  startOfWeek = 'monday',
  workspaceId = '',
  apiBaseUrl = '',
  activePeekRowId = null,
  onClosePeek,
  onUpdateView,
  onUpdateRow,
  onAddRow,
  onDuplicateRow,
  onDeleteRow,
  onReorderRows,
  onAddPropertyQuick,
  onAddProperty,
  onAddSelectOption,
  onReorderSelectOptions,
  onOpenRow,
  onOpenRelatedRow,
  onEditFormula,
}: DashboardViewProps) {
  const { t } = useI18n();
  const cfg: DashboardViewConfig = useMemo(() => {
    const raw = view.settings.dashboard;
    if (!raw) return DEFAULT_DASHBOARD_VIEW_SETTINGS;
    return {
      ...DEFAULT_DASHBOARD_VIEW_SETTINGS,
      ...raw,
      widgets: Array.isArray(raw.widgets) ? raw.widgets : [],
    };
  }, [view.settings.dashboard]);

  const [addWidgetOpen, setAddWidgetOpen] = useState(false);
  const addWidgetBtnRef = useRef<HTMLButtonElement>(null);
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);
  const filterBtnRef = useRef<HTMLButtonElement>(null);
  const [editingWidgetId, setEditingWidgetId] = useState<string | null>(null);
  const [draggedWidgetId, setDraggedWidgetId] = useState<string | null>(null);
  const [dragOverWidgetId, setDragOverWidgetId] = useState<string | null>(null);

  // Add-filter draft state
  const filterableProps = useMemo(
    () => collection.properties.filter((p) => p.type !== 'button'),
    [collection.properties],
  );
  const [draftFilterPropId, setDraftFilterPropId] = useState<string>(filterableProps[0]?.id ?? '');
  const activeDraftProp =
    filterableProps.find((p) => p.id === draftFilterPropId) ?? filterableProps[0] ?? null;
  const availableOps = activeDraftProp ? getOperatorsForPropertyType(activeDraftProp.type) : [];
  const [draftFilterOp, setDraftFilterOp] = useState<FilterOperator>('equals');
  const [draftFilterVal, setDraftFilterVal] = useState<string>('');

  const updateDashboard = (updater: (prev: DashboardViewConfig) => DashboardViewConfig) => {
    onUpdateView((prev) => {
      const current: DashboardViewConfig = {
        ...DEFAULT_DASHBOARD_VIEW_SETTINGS,
        ...(prev.settings.dashboard ?? {}),
        widgets: Array.isArray(prev.settings.dashboard?.widgets)
          ? prev.settings.dashboard.widgets
          : [],
      };
      return {
        ...prev,
        settings: {
          ...prev.settings,
          dashboard: updater(current),
        },
      };
    });
  };

  // Shared top dashboard filter bar cascading live across all widgets
  const sharedConditions = useMemo(
    () => extractFilterConditions(cfg.shared_filter),
    [cfg.shared_filter],
  );

  const dashboardRows = useMemo(() => {
    if (!cfg.shared_filter) return rows;
    return rows.filter((er) =>
      evaluateFilterTree(er, cfg.shared_filter ?? null, collection.properties),
    );
  }, [rows, cfg.shared_filter, collection.properties]);

  const handleAddSharedFilter = () => {
    if (!activeDraftProp) return;
    const op: FilterOperator = availableOps.includes(draftFilterOp)
      ? draftFilterOp
      : (availableOps[0] ?? 'equals');
    const needsVal = op !== 'is_empty' && op !== 'is_not_empty';
    let parsedValue: unknown = draftFilterVal;
    if (activeDraftProp.type === 'number') {
      parsedValue = draftFilterVal.trim() === '' ? '' : Number(draftFilterVal);
    } else if (activeDraftProp.type === 'checkbox') {
      parsedValue = draftFilterVal === 'true';
    }
    const nextCond: FilterCondition = needsVal
      ? { property_id: activeDraftProp.id, operator: op, value: parsedValue }
      : { property_id: activeDraftProp.id, operator: op };
    updateDashboard((prev) => ({
      ...prev,
      shared_filter: buildFilterFromConditions([...sharedConditions, nextCond]),
    }));
    setDraftFilterVal('');
    setFilterPopoverOpen(false);
  };

  const handleRemoveSharedFilter = (index: number) => {
    const next = sharedConditions.filter((_, i) => i !== index);
    updateDashboard((prev) => ({
      ...prev,
      shared_filter: buildFilterFromConditions(next),
    }));
  };

  const handleAddWidget = (kind: DashboardWidget['kind']) => {
    if (collection.isLocked) return;
    const statusProp =
      collection.properties.find((p) => p.type === 'status') ??
      collection.properties.find((p) => p.type === 'select') ??
      collection.properties[0] ??
      null;
    const numProp = collection.properties.find((p) => p.type === 'number') ?? null;

    let widget: DashboardWidget;
    if (kind === 'kpi') {
      widget = {
        id: createUuidV7(),
        kind: 'kpi',
        title: numProp ? `Total ${numProp.name}` : 'Row Count',
        colSpan: 4,
        rowSpan: 1,
        kpi: {
          aggregation: numProp ? 'sum' : 'count',
          property_id: numProp?.id ?? null,
          filter: null,
          accent_color: 'green',
          prefix: '',
          suffix: '',
        },
      };
    } else if (kind === 'chart') {
      widget = {
        id: createUuidV7(),
        kind: 'chart',
        title: statusProp ? `${statusProp.name} Breakdown` : 'Chart Widget',
        colSpan: 6,
        rowSpan: 2,
        chart: {
          chart_type: 'donut',
          x_property_id: statusProp?.id ?? null,
          y_property_id: numProp?.id ?? null,
          aggregation: 'count',
          group_by_property_id: null,
          date_bucket: 'month',
          sort_by: 'x_asc',
          palette: 'colorful',
          show_legend: true,
          show_data_labels: false,
          omit_zero_values: false,
          filter: null,
        },
      };
    } else {
      widget = {
        id: createUuidV7(),
        kind: 'linked_view',
        title: `${collection.title} — View`,
        colSpan: 12,
        rowSpan: 2,
        linked_view: {
          source_collection_id: null,
          view_type: 'table',
          filter: null,
          limit: 10,
        },
      };
    }

    updateDashboard((prev) => ({
      ...prev,
      widgets: [...prev.widgets, widget],
    }));
    setAddWidgetOpen(false);
  };

  const handleUpdateWidget = (
    widgetId: string,
    updater: (prev: DashboardWidget) => DashboardWidget,
  ) => {
    updateDashboard((prev) => ({
      ...prev,
      widgets: prev.widgets.map((w) => (w.id === widgetId ? updater(w) : w)),
    }));
  };

  const handleDeleteWidget = (widgetId: string) => {
    if (collection.isLocked) return;
    updateDashboard((prev) => ({
      ...prev,
      widgets: prev.widgets.filter((w) => w.id !== widgetId),
    }));
    if (editingWidgetId === widgetId) setEditingWidgetId(null);
  };

  const handleReorderWidgets = (fromId: string, toId: string) => {
    if (collection.isLocked || fromId === toId) return;
    updateDashboard((prev) => {
      const fromIdx = prev.widgets.findIndex((w) => w.id === fromId);
      const toIdx = prev.widgets.findIndex((w) => w.id === toId);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return prev;
      const copy = [...prev.widgets];
      const [moved] = copy.splice(fromIdx, 1);
      if (!moved) return prev;
      copy.splice(toIdx, 0, moved);
      return { ...prev, widgets: copy };
    });
  };

  const handleResizeWidget = (widget: DashboardWidget, deltaCol: number, deltaRow: number) => {
    if (collection.isLocked) return;
    const minCol = widget.kind === 'kpi' ? 2 : 4;
    const nextCol = Math.max(minCol, Math.min(12, widget.colSpan + deltaCol));
    const nextRow = Math.max(1, Math.min(6, widget.rowSpan + deltaRow));
    if (nextCol === widget.colSpan && nextRow === widget.rowSpan) return;
    handleUpdateWidget(widget.id, (prev) => ({
      ...prev,
      colSpan: nextCol,
      rowSpan: nextRow,
    }));
  };

  const startPointerResize = (
    e: React.PointerEvent<HTMLButtonElement>,
    widget: DashboardWidget,
  ) => {
    if (collection.isLocked) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const startCol = widget.colSpan;
    const startRow = widget.rowSpan;
    const minCol = widget.kind === 'kpi' ? 2 : 4;

    const onMove = (ev: PointerEvent) => {
      const deltaCols = Math.round((ev.clientX - startX) / 80);
      const deltaRows = Math.round((ev.clientY - startY) / 110);
      const nextCol = Math.max(minCol, Math.min(12, startCol + deltaCols));
      const nextRow = Math.max(1, Math.min(6, startRow + deltaRows));
      handleUpdateWidget(widget.id, (prev) =>
        prev.colSpan === nextCol && prev.rowSpan === nextRow
          ? prev
          : { ...prev, colSpan: nextCol, rowSpan: nextRow },
      );
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const availableCollections = useMemo(() => Object.values(allCollections), [allCollections]);

  return (
    <div
      data-testid="db-dashboard-view"
      className="flex flex-col gap-3 p-4"
      style={{ color: 'var(--yesson-text)' }}
    >
      {/* Shared Top Dashboard Filter Bar + Add Widget Control */}
      <div
        data-testid="dashboard-filter-bar"
        className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border px-3 py-2"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className="inline-flex items-center gap-1 text-xs font-medium"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <Filter className="h-3.5 w-3.5" />
            <span>{t('databases.dashboardFilter')}</span>
          </span>

          {sharedConditions.map((cond, idx) => {
            const prop = collection.properties.find((p) => p.id === cond.property_id);
            const label = `${prop?.name ?? cond.property_id} ${FILTER_OPERATOR_LABELS[cond.operator] ?? cond.operator}${
              cond.value !== undefined && cond.value !== '' ? ` ${String(cond.value)}` : ''
            }`;
            return (
              <span
                key={`${cond.property_id}-${idx}`}
                data-testid={`dashboard-shared-filter-pill-${idx}`}
                className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium"
                style={{
                  borderColor: 'var(--yesson-accent)',
                  backgroundColor: 'var(--yesson-accent-subtle)',
                  color: 'var(--yesson-accent)',
                }}
              >
                <span>{label}</span>
                <button
                  type="button"
                  data-testid={`dashboard-shared-filter-remove-${idx}`}
                  onClick={() => handleRemoveSharedFilter(idx)}
                  className="rounded-full p-0.5 hover:opacity-80 cursor-pointer"
                  aria-label={t('databases.removeDashboardFilter')}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            );
          })}

          <button
            ref={filterBtnRef}
            type="button"
            data-testid="dashboard-add-filter-btn"
            onClick={() => setFilterPopoverOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-[6px] border px-2 py-1 text-xs font-medium yesson-hover cursor-pointer"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg)',
              color: 'var(--yesson-text)',
            }}
          >
            <Plus className="h-3 w-3" />
            <span>{t('databases.filterAllWidgets')}</span>
          </button>

          {sharedConditions.length > 0 && (
            <button
              type="button"
              data-testid="dashboard-clear-filters-btn"
              onClick={() => updateDashboard((prev) => ({ ...prev, shared_filter: null }))}
              className="text-xs underline-offset-2 hover:underline cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('share.clear')}
            </button>
          )}

          <Popover
            open={filterPopoverOpen}
            onOpenChange={setFilterPopoverOpen}
            anchorRef={filterBtnRef}
            side="bottom"
            align="start"
            data-testid="dashboard-filter-popover"
            ariaLabel={t('databases.addDashboardFilter')}
            className="w-[300px] p-3"
          >
            <div className="flex flex-col gap-2">
              <div className="text-xs font-semibold">
                {t('databases.filterAcrossAllDashboardWidgets')}
              </div>
              <Select
                aria-label={t('databases.dashboardFilterProperty')}
                data-testid="dashboard-filter-property-select"
                value={activeDraftProp?.id ?? ''}
                onValueChange={(nextId) => {
                  setDraftFilterPropId(nextId);
                  const nextProp = filterableProps.find((p) => p.id === nextId);
                  const ops: FilterOperator[] = nextProp
                    ? getOperatorsForPropertyType(nextProp.type)
                    : ['equals'];
                  setDraftFilterOp(ops[0] ?? 'equals');
                  setDraftFilterVal('');
                }}
                options={filterableProps.map((p) => ({ value: p.id, label: p.name }))}
                className="h-8 w-full text-xs"
              />

              <Select
                aria-label={t('databases.dashboardFilterOperator')}
                data-testid="dashboard-filter-operator-select"
                value={
                  availableOps.includes(draftFilterOp)
                    ? draftFilterOp
                    : (availableOps[0] ?? 'equals')
                }
                onValueChange={(v) => setDraftFilterOp(v as FilterOperator)}
                options={availableOps.map((op) => ({
                  value: op,
                  label: FILTER_OPERATOR_LABELS[op] ?? op,
                }))}
                className="h-8 w-full text-xs"
              />

              {draftFilterOp !== 'is_empty' &&
                draftFilterOp !== 'is_not_empty' &&
                (activeDraftProp &&
                (activeDraftProp.type === 'status' ||
                  activeDraftProp.type === 'select' ||
                  activeDraftProp.type === 'multi_select') ? (
                  <Select
                    aria-label={t('databases.dashboardFilterValue')}
                    data-testid="dashboard-filter-value-input"
                    value={draftFilterVal}
                    onValueChange={setDraftFilterVal}
                    placeholder={t('databases.selectValue')}
                    options={getSelectOptions(activeDraftProp).map((opt) => ({
                      value: opt.name,
                      label: opt.name,
                    }))}
                    className="h-8 w-full text-xs"
                  />
                ) : activeDraftProp?.type === 'checkbox' ? (
                  <Select
                    aria-label={t('databases.dashboardFilterCheckboxValue')}
                    data-testid="dashboard-filter-value-input"
                    value={draftFilterVal || 'true'}
                    onValueChange={setDraftFilterVal}
                    options={[
                      { value: 'true', label: t('databases.checked') },
                      { value: 'false', label: t('databases.unchecked') },
                    ]}
                    className="h-8 w-full text-xs"
                  />
                ) : (
                  <input
                    data-testid="dashboard-filter-value-input"
                    type={activeDraftProp?.type === 'number' ? 'number' : 'text'}
                    value={draftFilterVal}
                    onChange={(e) => setDraftFilterVal(e.target.value)}
                    placeholder={t('databases.filterValue')}
                    className="yesson-input-shell h-8 rounded-[6px] border px-2 text-xs outline-none"
                    style={{
                      borderColor: 'var(--yesson-control-border)',
                      backgroundColor: 'var(--yesson-bg)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                ))}

              <button
                type="button"
                data-testid="dashboard-filter-apply-btn"
                onClick={handleAddSharedFilter}
                className="rounded-[6px] px-2.5 py-1.5 text-xs font-medium hover:brightness-95 cursor-pointer"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                {t('databases.applyFilter')}
              </button>
            </div>
          </Popover>
        </div>

        <div className="flex items-center gap-2">
          <span
            data-testid="dashboard-row-count-badge"
            className="text-xs"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {t('databases.countMatchingCount', { count: dashboardRows.length })}
          </span>

          <button
            ref={addWidgetBtnRef}
            type="button"
            disabled={collection.isLocked}
            data-testid="dashboard-add-widget-btn"
            onClick={() => setAddWidgetOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-xs font-medium transition-opacity hover:brightness-95 disabled:opacity-50 cursor-pointer"
            style={{
              backgroundColor: 'var(--yesson-accent-bg)',
              color: 'var(--yesson-accent-fg)',
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t('databases.addWidget')}</span>
          </button>

          <Popover
            open={addWidgetOpen}
            onOpenChange={setAddWidgetOpen}
            anchorRef={addWidgetBtnRef}
            side="bottom"
            align="end"
            data-testid="dashboard-add-widget-popover"
            ariaLabel={t('databases.addDashboardWidget')}
            className="w-[260px] p-2"
          >
            <div
              className="mb-1.5 px-2 text-[11px] font-semibold"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('databases.addWidget')}
            </div>
            <button
              type="button"
              data-testid="dashboard-add-kpi-btn"
              onClick={() => handleAddWidget('kpi')}
              className="flex w-full items-start gap-2.5 rounded-[6px] px-2 py-2 text-left yesson-hover cursor-pointer"
            >
              <Hash
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{ color: 'var(--yesson-status-info-fg)' }}
              />
              <div>
                <div className="text-xs font-medium">{t('databases.kpiMetricCard')}</div>
                <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('databases.countSumAvgMinMaxOr')}
                </div>
              </div>
            </button>
            <button
              type="button"
              data-testid="dashboard-add-chart-btn"
              onClick={() => handleAddWidget('chart')}
              className="flex w-full items-start gap-2.5 rounded-[6px] px-2 py-2 text-left yesson-hover cursor-pointer"
            >
              <BarChart3
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{ color: 'var(--yesson-status-ok-fg)' }}
              />
              <div>
                <div className="text-xs font-medium">{t('databases.chartWidget')}</div>
                <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('databases.barLineOrDonutChartSynced')}
                </div>
              </div>
            </button>
            <button
              type="button"
              data-testid="dashboard-add-linked-view-btn"
              onClick={() => handleAddWidget('linked_view')}
              className="flex w-full items-start gap-2.5 rounded-[6px] px-2 py-2 text-left yesson-hover cursor-pointer"
            >
              <Table2
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{ color: 'var(--yesson-color-purple)' }}
              />
              <div>
                <div className="text-xs font-medium">{t('databases.embeddedView')}</div>
                <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('databases.tableBoardListOrCalendarSlice')}
                </div>
              </div>
            </button>
          </Popover>
        </div>
      </div>

      {/* 12-Column Responsive Draggable & Resizable Widget Grid */}
      {cfg.widgets.length === 0 ? (
        <div
          className="flex flex-col items-center justify-center gap-2 rounded-[10px] border border-dashed py-14 text-center"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <LayoutGrid className="h-6 w-6 opacity-50" />
          <div className="text-sm font-medium">{t('databases.emptyDashboard')}</div>
          <div className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('databases.clickAddWidgetToAddKpi')}
          </div>
        </div>
      ) : (
        <div
          data-testid="dashboard-widget-grid"
          className="grid grid-cols-12 gap-3 auto-rows-[minmax(130px,auto)]"
        >
          {cfg.widgets.map((widget) => {
            const isEditing = editingWidgetId === widget.id;
            const isDragTarget = dragOverWidgetId === widget.id && draggedWidgetId !== widget.id;

            return (
              <div
                key={widget.id}
                data-testid={`dashboard-widget-${widget.id}`}
                data-widget-kind={widget.kind}
                data-col-span={widget.colSpan}
                data-row-span={widget.rowSpan}
                draggable={!collection.isLocked}
                onDragStart={(e) => {
                  if (collection.isLocked) return;
                  setDraggedWidgetId(widget.id);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', widget.id);
                }}
                onDragOver={(e) => {
                  if (!draggedWidgetId || draggedWidgetId === widget.id) return;
                  e.preventDefault();
                  setDragOverWidgetId(widget.id);
                }}
                onDragLeave={() => {
                  if (dragOverWidgetId === widget.id) setDragOverWidgetId(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const fromId = draggedWidgetId || e.dataTransfer.getData('text/plain');
                  if (fromId) handleReorderWidgets(fromId, widget.id);
                  setDraggedWidgetId(null);
                  setDragOverWidgetId(null);
                }}
                onDragEnd={() => {
                  setDraggedWidgetId(null);
                  setDragOverWidgetId(null);
                }}
                className="relative flex flex-col overflow-hidden rounded-[10px] border transition-shadow"
                style={{
                  gridColumn: `span ${widget.colSpan} / span ${widget.colSpan}`,
                  gridRow: `span ${widget.rowSpan} / span ${widget.rowSpan}`,
                  borderColor: isDragTarget ? '#2383E2' : 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg)',
                  boxShadow: isDragTarget ? '0 0 0 2px rgba(35, 131, 226, 0.25)' : undefined,
                }}
              >
                {/* Widget Card Header */}
                <div
                  className="flex items-center justify-between gap-2 border-b px-3 py-2"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    {!collection.isLocked && (
                      <span
                        data-testid={`dashboard-widget-drag-${widget.id}`}
                        className="cursor-grab opacity-55 hover:opacity-100 transition-opacity"
                        style={{ color: 'var(--yesson-text-muted)' }}
                        title={t('databases.dragToReorderWidget')}
                      >
                        <GripVertical className="h-3.5 w-3.5" />
                      </span>
                    )}
                    <span className="truncate text-xs font-semibold">{widget.title}</span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {!collection.isLocked && (
                      <>
                        <Tooltip content={t('databases.narrower')} side="top">
                          <button
                            type="button"
                            data-testid={`dashboard-widget-shrink-${widget.id}`}
                            onClick={() => handleResizeWidget(widget, -2, 0)}
                            aria-label={t('databases.narrower')}
                            className="rounded p-1 yesson-hover cursor-pointer"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            <Minimize2 className="h-3 w-3" />
                          </button>
                        </Tooltip>
                        <Tooltip content={t('databases.wider')} side="top">
                          <button
                            type="button"
                            data-testid={`dashboard-widget-expand-${widget.id}`}
                            onClick={() => handleResizeWidget(widget, 2, 0)}
                            aria-label={t('databases.wider')}
                            className="rounded p-1 yesson-hover cursor-pointer"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            <Maximize2 className="h-3 w-3" />
                          </button>
                        </Tooltip>
                        <Tooltip content={t('databases.configureWidget')} side="top">
                          <button
                            type="button"
                            data-testid={`dashboard-widget-settings-${widget.id}`}
                            onClick={() =>
                              setEditingWidgetId((prev) => (prev === widget.id ? null : widget.id))
                            }
                            aria-label={t('databases.configureWidget')}
                            className="rounded p-1 yesson-hover cursor-pointer"
                            style={{
                              color: isEditing
                                ? 'var(--yesson-accent)'
                                : 'var(--yesson-text-muted)',
                            }}
                          >
                            <Settings2 className="h-3.5 w-3.5" />
                          </button>
                        </Tooltip>
                        <Tooltip content={t('databases.removeWidget')} side="top">
                          <button
                            type="button"
                            data-testid={`dashboard-widget-delete-${widget.id}`}
                            onClick={() => handleDeleteWidget(widget.id)}
                            aria-label={t('databases.removeWidget')}
                            className="rounded p-1 yesson-hover cursor-pointer"
                            style={{ color: 'var(--yesson-danger)' }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </Tooltip>
                      </>
                    )}
                  </div>
                </div>

                {/* Optional Inline Widget Config Panel */}
                {isEditing && !collection.isLocked && (
                  <div
                    data-testid={`dashboard-widget-config-${widget.id}`}
                    className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg-subtle)',
                    }}
                  >
                    <input
                      type="text"
                      value={widget.title}
                      onChange={(e) =>
                        handleUpdateWidget(widget.id, (prev) => ({
                          ...prev,
                          title: e.target.value || 'Widget',
                        }))
                      }
                      aria-label={t('databases.widgetTitle')}
                      className="w-36 rounded border px-2 py-1 text-xs"
                      style={{
                        borderColor: 'var(--yesson-border)',
                        backgroundColor: 'var(--yesson-bg)',
                      }}
                    />

                    {widget.kind === 'kpi' && (
                      <>
                        <Select
                          aria-label={t('databases.kpiAggregation')}
                          data-testid={`dashboard-kpi-agg-${widget.id}`}
                          value={widget.kpi.aggregation}
                          onValueChange={(val) =>
                            handleUpdateWidget(widget.id, (prev) =>
                              prev.kind !== 'kpi'
                                ? prev
                                : {
                                    ...prev,
                                    kpi: {
                                      ...prev.kpi,
                                      aggregation: val as DashboardKpiAggregation,
                                    },
                                  },
                            )
                          }
                          options={(
                            Object.keys(KPI_AGGREGATION_LABELS) as DashboardKpiAggregation[]
                          ).map((agg) => ({ value: agg, label: t(KPI_AGGREGATION_LABELS[agg]) }))}
                          className="h-7 min-w-[110px] text-xs"
                        />

                        {widget.kpi.aggregation !== 'count' && (
                          <Select
                            aria-label={t('databases.kpiProperty')}
                            value={widget.kpi.property_id ?? '__auto__'}
                            onValueChange={(val) =>
                              handleUpdateWidget(widget.id, (prev) =>
                                prev.kind !== 'kpi'
                                  ? prev
                                  : {
                                      ...prev,
                                      kpi: {
                                        ...prev.kpi,
                                        property_id: val === '__auto__' ? null : val,
                                      },
                                    },
                              )
                            }
                            options={[
                              { value: '__auto__', label: t('databases.autoProperty') },
                              ...collection.properties.map((p) => ({ value: p.id, label: p.name })),
                            ]}
                            className="h-7 min-w-[110px] text-xs"
                          />
                        )}

                        <Select
                          aria-label={t('databases.kpiAccentColor')}
                          value={widget.kpi.accent_color ?? 'default'}
                          onValueChange={(val) =>
                            handleUpdateWidget(widget.id, (prev) =>
                              prev.kind !== 'kpi'
                                ? prev
                                : {
                                    ...prev,
                                    kpi: {
                                      ...prev.kpi,
                                      accent_color: val as PropertyOptionColor,
                                    },
                                  },
                            )
                          }
                          options={NOTION_ACCENT_COLORS.map((c) => ({
                            value: c,
                            label: t('databases.accentC', { c }),
                          }))}
                          className="h-7 min-w-[110px] text-xs"
                        />
                      </>
                    )}

                    {widget.kind === 'chart' && (
                      <Select
                        aria-label={t('databases.chartWidgetType')}
                        value={widget.chart.chart_type}
                        onValueChange={(val) =>
                          handleUpdateWidget(widget.id, (prev) =>
                            prev.kind !== 'chart'
                              ? prev
                              : {
                                  ...prev,
                                  chart: {
                                    ...prev.chart,
                                    chart_type: val as ChartType,
                                  },
                                },
                          )
                        }
                        options={[
                          { value: 'vertical_bar', label: t('databases.verticalBar') },
                          { value: 'horizontal_bar', label: t('databases.horizontalBar') },
                          { value: 'line', label: t('databases.line') },
                          { value: 'donut', label: t('databases.donut') },
                        ]}
                        className="h-7 min-w-[120px] text-xs"
                      />
                    )}

                    {widget.kind === 'linked_view' && (
                      <>
                        <Select
                          aria-label={t('databases.embeddedViewSourceDatabase')}
                          value={widget.linked_view.source_collection_id ?? '__current__'}
                          onValueChange={(val) =>
                            handleUpdateWidget(widget.id, (prev) =>
                              prev.kind !== 'linked_view'
                                ? prev
                                : {
                                    ...prev,
                                    linked_view: {
                                      ...prev.linked_view,
                                      source_collection_id: val === '__current__' ? null : val,
                                    },
                                  },
                            )
                          }
                          options={[
                            {
                              value: '__current__',
                              label: t('databases.currentDatabaseTitle', {
                                title: collection.title,
                              }),
                            },
                            ...availableCollections
                              .filter((c) => c.id !== collection.id)
                              .map((c) => ({ value: c.id, label: c.title })),
                          ]}
                          className="h-7 min-w-[140px] text-xs"
                        />

                        <Select
                          aria-label={t('databases.embeddedViewLayout')}
                          data-testid={`dashboard-linked-view-type-${widget.id}`}
                          value={widget.linked_view.view_type}
                          onValueChange={(val) =>
                            handleUpdateWidget(widget.id, (prev) =>
                              prev.kind !== 'linked_view'
                                ? prev
                                : {
                                    ...prev,
                                    linked_view: {
                                      ...prev.linked_view,
                                      view_type: val as DashboardEmbeddedViewType,
                                    },
                                  },
                            )
                          }
                          options={[
                            { value: 'table', label: t('databases.table') },
                            { value: 'board', label: t('databases.board') },
                            { value: 'list', label: t('databases.list') },
                            { value: 'calendar', label: t('databases.calendar') },
                          ]}
                          className="h-7 min-w-[100px] text-xs"
                        />
                      </>
                    )}
                  </div>
                )}

                {/* Widget Body */}
                <div className="min-h-0 flex-1 overflow-auto p-3">
                  {widget.kind === 'kpi' && (
                    <KpiWidgetBody
                      widgetId={widget.id}
                      kpi={widget.kpi}
                      rows={dashboardRows}
                      properties={collection.properties}
                    />
                  )}

                  {widget.kind === 'chart' && (
                    <DashboardChartWidgetBody
                      collection={collection}
                      baseView={view}
                      widget={widget}
                      rows={dashboardRows}
                      onOpenRow={onOpenRow}
                      onChangeChart={(nextChart) =>
                        handleUpdateWidget(widget.id, (prev) =>
                          prev.kind !== 'chart' ? prev : { ...prev, chart: nextChart },
                        )
                      }
                    />
                  )}

                  {widget.kind === 'linked_view' && (
                    <DashboardEmbeddedViewBody
                      currentCollection={collection}
                      allCollections={allCollections}
                      baseView={view}
                      widget={widget}
                      dashboardRows={dashboardRows}
                      visibleProperties={visibleProperties}
                      people={people}
                      startOfWeek={startOfWeek}
                      workspaceId={workspaceId}
                      apiBaseUrl={apiBaseUrl}
                      activePeekRowId={activePeekRowId}
                      onClosePeek={onClosePeek}
                      onUpdateRow={onUpdateRow}
                      onAddRow={onAddRow}
                      onDuplicateRow={onDuplicateRow}
                      onDeleteRow={onDeleteRow}
                      onReorderRows={onReorderRows}
                      onAddPropertyQuick={onAddPropertyQuick}
                      onAddProperty={onAddProperty}
                      onAddSelectOption={onAddSelectOption}
                      onReorderSelectOptions={onReorderSelectOptions}
                      onOpenRow={onOpenRow}
                      onOpenRelatedRow={onOpenRelatedRow}
                      onEditFormula={onEditFormula}
                    />
                  )}
                </div>

                {/* Bottom-Right Pointer Resize Handle */}
                {!collection.isLocked && (
                  <Tooltip asChild content={t('databases.dragToResizeWidget')} side="top">
                    <button
                      type="button"
                      data-testid={`dashboard-widget-resize-handle-${widget.id}`}
                      onPointerDown={(e) => startPointerResize(e, widget)}
                      aria-label={t('databases.resizeWidget')}
                      className="absolute right-0.5 bottom-0.5 h-3.5 w-3.5 cursor-nwse-resize opacity-40 hover:opacity-100"
                      style={{
                        background:
                          'linear-gradient(135deg, transparent 50%, var(--yesson-text-muted) 50%)',
                      }}
                    />
                  </Tooltip>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function KpiWidgetBody({
  widgetId,
  kpi,
  rows,
  properties,
}: {
  widgetId: string;
  kpi: DashboardKpiConfig;
  rows: readonly EvaluatedRow[];
  properties: readonly ClientPropertyDef[];
}) {
  const { formatPrefs, t } = useI18n();
  const result = useMemo(
    () => computeKpiMetric(rows, properties, kpi, formatPrefs),
    [rows, properties, kpi, formatPrefs],
  );
  const accent =
    OPTION_COLOR_CLASSES[kpi.accent_color ?? 'default'] ?? OPTION_COLOR_CLASSES.default;
  const targetProp = kpi.property_id ? properties.find((p) => p.id === kpi.property_id) : null;

  return (
    <div
      className={`flex h-full flex-col justify-between rounded-[8px] border p-3 ${accent.bg} ${accent.border}`}
    >
      <div
        className="flex items-center justify-between text-[11px] font-medium"
        style={{ color: 'var(--yesson-text-muted)' }}
      >
        <span>
          {t(KPI_AGGREGATION_LABELS[kpi.aggregation])}
          {targetProp ? ` · ${targetProp.name}` : ''}
        </span>
        <span className={`h-2 w-2 rounded-full ${accent.dot}`} />
      </div>
      <div
        data-testid={`dashboard-kpi-value-${widgetId}`}
        className={`mt-2 text-3xl font-bold tracking-tight ${accent.text}`}
      >
        {result.formatted}
      </div>
      <div className="mt-1 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
        {t('databases.acrossCountCount', { count: result.matchingRowCount })}
      </div>
    </div>
  );
}

function DashboardChartWidgetBody({
  collection,
  baseView,
  widget,
  rows,
  onOpenRow,
  onChangeChart,
}: {
  collection: ClientCollection;
  baseView: ClientCollectionView;
  widget: Extract<DashboardWidget, { kind: 'chart' }>;
  rows: readonly EvaluatedRow[];
  onOpenRow: (rowId: string) => void;
  onChangeChart: (next: Extract<DashboardWidget, { kind: 'chart' }>['chart']) => void;
}) {
  const widgetRows = useMemo(() => {
    if (!widget.chart.filter) return rows;
    return rows.filter((er) =>
      evaluateFilterTree(er, widget.chart.filter ?? null, collection.properties),
    );
  }, [rows, widget.chart.filter, collection.properties]);

  const syntheticView = useMemo<ClientCollectionView>(
    () => ({
      ...baseView,
      id: `dash-chart-${widget.id}`,
      type: 'chart',
      settings: {
        ...DEFAULT_VIEW_SETTINGS,
        chart: {
          ...DEFAULT_CHART_VIEW_SETTINGS,
          chartType: widget.chart.chart_type,
          xPropertyId: widget.chart.x_property_id ?? null,
          yPropertyId: widget.chart.y_property_id ?? null,
          aggregation: widget.chart.aggregation,
          groupByPropertyId: widget.chart.group_by_property_id ?? null,
          dateBucket: widget.chart.date_bucket ?? 'month',
          sortBy: widget.chart.sort_by ?? 'x_asc',
          palette: widget.chart.palette ?? 'colorful',
          showLegend: widget.chart.show_legend ?? true,
          showDataLabels: widget.chart.show_data_labels ?? false,
          omitZeroValues: widget.chart.omit_zero_values ?? false,
        },
      },
    }),
    [baseView, widget],
  );

  return (
    <ChartView
      compact
      collection={collection}
      view={syntheticView}
      rows={widgetRows}
      onOpenRow={onOpenRow}
      onUpdateView={(updater) => {
        const updated = updater(syntheticView);
        const c = updated.settings.chart;
        onChangeChart({
          ...widget.chart,
          chart_type: c.chartType,
          x_property_id: c.xPropertyId,
          y_property_id: c.yPropertyId,
          aggregation: c.aggregation,
          group_by_property_id: c.groupByPropertyId,
          date_bucket: c.dateBucket,
          sort_by: c.sortBy,
          palette: c.palette,
          show_legend: c.showLegend,
          show_data_labels: c.showDataLabels,
          omit_zero_values: c.omitZeroValues,
        });
      }}
    />
  );
}

function DashboardEmbeddedViewBody({
  currentCollection,
  allCollections,
  baseView,
  widget,
  dashboardRows,
  visibleProperties,
  people,
  startOfWeek,
  workspaceId,
  apiBaseUrl,
  activePeekRowId,
  onClosePeek,
  onUpdateRow,
  onAddRow,
  onDuplicateRow,
  onDeleteRow,
  onReorderRows,
  onAddPropertyQuick,
  onAddProperty,
  onAddSelectOption,
  onReorderSelectOptions,
  onOpenRow,
  onOpenRelatedRow,
  onEditFormula,
}: {
  currentCollection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  baseView: ClientCollectionView;
  widget: Extract<DashboardWidget, { kind: 'linked_view' }>;
  dashboardRows: readonly EvaluatedRow[];
  visibleProperties: readonly ClientPropertyDef[];
  people: readonly WorkspacePerson[];
  startOfWeek: 'monday' | 'sunday';
  workspaceId: string;
  apiBaseUrl: string;
  activePeekRowId: string | null;
  onClosePeek?: (() => void) | undefined;
  onUpdateRow: (
    collectionId: string,
    rowId: string,
    patch: { title?: string; properties?: Record<string, unknown> },
  ) => void;
  onAddRow: (collectionId: string, initialProps?: Record<string, unknown>) => void;
  onDuplicateRow?: ((collectionId: string, rowId: string) => void) | undefined;
  onDeleteRow?: ((collectionId: string, rowId: string) => void) | undefined;
  onReorderRows?: ((collectionId: string, fromRowId: string, toRowId: string) => void) | undefined;
  onAddPropertyQuick?: ((collectionId: string) => void) | undefined;
  onAddProperty?:
    | ((collectionId: string, name: string, type: PropertyType, insertAtIndex?: number) => void)
    | undefined;
  onAddSelectOption: (
    collectionId: string,
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string } | null;
  onReorderSelectOptions?:
    | ((collectionId: string, propertyId: string, fromIndex: number, toIndex: number) => void)
    | undefined;
  onOpenRow: (rowId: string) => void;
  onOpenRelatedRow?: ((collectionId: string, rowId: string, title: string) => void) | undefined;
  onEditFormula: (property: ClientPropertyDef, anchorEl?: HTMLElement | null) => void;
}) {
  const { t } = useI18n();
  const isExternal =
    Boolean(widget.linked_view.source_collection_id) &&
    widget.linked_view.source_collection_id !== currentCollection.id;
  const targetCollection = isExternal
    ? (allCollections[widget.linked_view.source_collection_id!] ?? currentCollection)
    : currentCollection;

  const targetProperties = useMemo(
    () =>
      isExternal
        ? targetCollection.properties.filter((p) => p.isVisible || p.isPrimary)
        : visibleProperties,
    [isExternal, targetCollection.properties, visibleProperties],
  );

  const sliceRows = useMemo(() => {
    const base = isExternal
      ? evaluateCollectionRows(targetCollection, allCollections)
      : dashboardRows;
    const filtered = widget.linked_view.filter
      ? base.filter((er) =>
          evaluateFilterTree(er, widget.linked_view.filter ?? null, targetCollection.properties),
        )
      : base;
    return filtered.slice(0, widget.linked_view.limit ?? 10);
  }, [isExternal, targetCollection, allCollections, dashboardRows, widget.linked_view]);

  const groupProp =
    targetCollection.properties.find((p) => p.type === 'status') ??
    targetCollection.properties.find((p) => p.type === 'select') ??
    null;
  const dateProp = targetCollection.properties.find((p) => p.type === 'date') ?? null;

  const [localView, setLocalView] = useState<ClientCollectionView>(() => ({
    ...baseView,
    id: `dash-lv-${widget.id}`,
    type: widget.linked_view.view_type,
    groupBy:
      widget.linked_view.view_type === 'board' && groupProp
        ? {
            property_id: groupProp.id,
            direction: 'ascending',
            hide_empty: false,
            date_granularity: 'month',
            status_by: 'option',
          }
        : null,
    settings: {
      ...DEFAULT_VIEW_SETTINGS,
      calendarDatePropertyId: dateProp?.id ?? null,
      listProperties: targetProperties
        .filter((p) => !p.isPrimary)
        .slice(0, 3)
        .map((p) => p.id),
    },
  }));

  const effectiveView = useMemo<ClientCollectionView>(
    () => ({
      ...localView,
      type: widget.linked_view.view_type,
      groupBy:
        widget.linked_view.view_type === 'board' && !localView.groupBy && groupProp
          ? {
              property_id: groupProp.id,
              direction: 'ascending',
              hide_empty: false,
              date_granularity: 'month',
              status_by: 'option',
            }
          : localView.groupBy,
    }),
    [localView, widget.linked_view.view_type, groupProp],
  );

  const handleOpen = (rowId: string) => {
    if (isExternal && onOpenRelatedRow) {
      const row = targetCollection.rows.find((r) => r.id === rowId);
      onOpenRelatedRow(targetCollection.id, rowId, row?.title || t('common.untitled'));
      return;
    }
    onOpenRow(rowId);
  };

  return (
    <div
      data-testid={`dashboard-embedded-${widget.linked_view.view_type}-${widget.id}`}
      className="max-h-[340px] overflow-auto"
    >
      {widget.linked_view.view_type === 'board' ? (
        <BoardView
          collection={targetCollection}
          allCollections={allCollections}
          view={effectiveView}
          rows={sliceRows}
          visibleProperties={targetProperties}
          people={people}
          startOfWeek={startOfWeek}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          onUpdateRow={(rowId, patch) => onUpdateRow(targetCollection.id, rowId, patch)}
          onAddRow={(initialProps) => onAddRow(targetCollection.id, initialProps)}
          onDuplicateRow={
            onDuplicateRow ? (rowId) => onDuplicateRow(targetCollection.id, rowId) : undefined
          }
          onDeleteRow={onDeleteRow ? (rowId) => onDeleteRow(targetCollection.id, rowId) : undefined}
          onReorderRows={
            onReorderRows
              ? (fromId, toId) => onReorderRows(targetCollection.id, fromId, toId)
              : undefined
          }
          onAddSelectOption={(propId, name, color) =>
            onAddSelectOption(targetCollection.id, propId, name, color)
          }
          onReorderSelectOptions={
            onReorderSelectOptions
              ? (propId, from, to) => onReorderSelectOptions(targetCollection.id, propId, from, to)
              : undefined
          }
          onOpenRow={handleOpen}
          onOpenRelatedRow={onOpenRelatedRow}
          onEditFormula={onEditFormula}
        />
      ) : widget.linked_view.view_type === 'list' ? (
        <ListView
          collection={targetCollection}
          allCollections={allCollections}
          view={effectiveView}
          rows={sliceRows}
          visibleProperties={targetProperties}
          people={people}
          startOfWeek={startOfWeek}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          onUpdateRow={(rowId, patch) => onUpdateRow(targetCollection.id, rowId, patch)}
          onAddRow={(initialProps) => onAddRow(targetCollection.id, initialProps)}
          onDuplicateRow={
            onDuplicateRow ? (rowId) => onDuplicateRow(targetCollection.id, rowId) : undefined
          }
          onDeleteRow={onDeleteRow ? (rowId) => onDeleteRow(targetCollection.id, rowId) : undefined}
          onReorderRows={
            onReorderRows
              ? (fromId, toId) => onReorderRows(targetCollection.id, fromId, toId)
              : undefined
          }
          onAddSelectOption={(propId, name, color) =>
            onAddSelectOption(targetCollection.id, propId, name, color)
          }
          onOpenRow={handleOpen}
          onOpenRelatedRow={onOpenRelatedRow}
          onEditFormula={onEditFormula}
        />
      ) : widget.linked_view.view_type === 'calendar' ? (
        <CalendarView
          collection={targetCollection}
          allCollections={allCollections}
          view={effectiveView}
          rows={sliceRows}
          visibleProperties={targetProperties}
          people={people}
          startOfWeek={startOfWeek}
          onUpdateRow={(rowId, patch) => onUpdateRow(targetCollection.id, rowId, patch)}
          onAddRow={(initialProps) => onAddRow(targetCollection.id, initialProps)}
          onUpdateView={(updater) => setLocalView((prev) => updater(prev))}
          onOpenRow={handleOpen}
        />
      ) : (
        <TableView
          collection={targetCollection}
          allCollections={allCollections}
          view={effectiveView}
          mode="inline"
          rows={sliceRows}
          visibleProperties={targetProperties}
          people={people}
          startOfWeek={startOfWeek}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          activePeekRowId={activePeekRowId}
          onClosePeek={onClosePeek}
          onUpdateRow={(rowId, patch) => onUpdateRow(targetCollection.id, rowId, patch)}
          onAddRow={(initialProps) => onAddRow(targetCollection.id, initialProps)}
          onDuplicateRow={
            onDuplicateRow ? (rowId) => onDuplicateRow(targetCollection.id, rowId) : undefined
          }
          onDeleteRow={onDeleteRow ? (rowId) => onDeleteRow(targetCollection.id, rowId) : undefined}
          onReorderRows={
            onReorderRows
              ? (fromId, toId) => onReorderRows(targetCollection.id, fromId, toId)
              : undefined
          }
          onAddPropertyQuick={() => onAddPropertyQuick?.(targetCollection.id)}
          onAddProperty={
            onAddProperty
              ? (name, type, idx) => onAddProperty(targetCollection.id, name, type, idx)
              : undefined
          }
          onAddSelectOption={(propId, name, color) =>
            onAddSelectOption(targetCollection.id, propId, name, color)
          }
          onUpdateView={(updater) => setLocalView((prev) => updater(prev))}
          onOpenRow={handleOpen}
          onOpenRelatedRow={onOpenRelatedRow}
          onEditFormula={onEditFormula}
        />
      )}
    </div>
  );
}
