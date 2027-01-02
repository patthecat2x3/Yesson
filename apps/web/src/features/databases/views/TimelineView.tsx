import { useVirtualizer } from '@tanstack/react-virtual';
import type { DependencyShiftMode, PropertyOptionColor } from '@yesson/contracts';
import { Popover, Select, Tooltip } from '@yesson/ui';
import {
  Calendar as CalendarIcon,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  PanelLeft,
  Plus,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatMonthYear,
  formatShortDate,
  formatWeekday,
  getTodayIso,
} from '../../../lib/i18n/formatters';
import { useI18n } from '../../../lib/i18n/I18nProvider';
import type { MessageKey } from '../../../lib/i18n/types';
import type { WorkspacePerson } from '../../../types/inbox';
import { buildSubItemTree } from '../hierarchy';
import { PropertyEditor } from '../PropertyEditor';
import { groupEvaluatedRows } from '../query-client';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientPropertyDef,
  type EvaluatedRow,
  OPTION_COLOR_CLASSES,
  type TimelineDependencyEdge,
  type TimelineScale,
} from '../types';
import { groupLabel } from './group-label';

export interface TimelineViewProps {
  collection: ClientCollection;
  allCollections?: Readonly<Record<string, ClientCollection>>;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  visibleProperties: readonly ClientPropertyDef[];
  people?: readonly WorkspacePerson[];
  dependencies?: readonly TimelineDependencyEdge[];
  onUpdateRow: (
    rowId: string,
    patch: { title?: string; properties?: Record<string, unknown> },
  ) => void;
  onAddRow: (initialProperties?: Record<string, unknown>) => void;
  onAddSubItem?: ((parentRowId: string) => void) | undefined;
  onAddSelectOption?: (
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string } | null;
  onUpdateShiftMode?: ((mode: DependencyShiftMode) => void) | undefined;
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onOpenRow: (rowId: string) => void;
  onEditFormula?: (property: ClientPropertyDef, anchorEl?: HTMLElement | null) => void;
}

const SCALE_CONFIG: Record<
  TimelineScale,
  { label: MessageKey; pxPerDay: number; windowDays: number; stepDays: number; panDays: number }
> = {
  hours: { label: 'databases.hours', pxPerDay: 192, windowDays: 10, stepDays: 1, panDays: 3 },
  day: { label: 'databases.day', pxPerDay: 48, windowDays: 35, stepDays: 1, panDays: 14 },
  week: { label: 'databases.week', pxPerDay: 24, windowDays: 70, stepDays: 7, panDays: 28 },
  biweek: { label: 'databases.biWeek', pxPerDay: 16, windowDays: 98, stepDays: 14, panDays: 42 },
  month: { label: 'databases.month', pxPerDay: 10, windowDays: 180, stepDays: 30, panDays: 60 },
  quarter: { label: 'databases.quarter', pxPerDay: 5, windowDays: 300, stepDays: 90, panDays: 90 },
  year: { label: 'databases.year', pxPerDay: 2.5, windowDays: 450, stepDays: 180, panDays: 180 },
};

const SCALE_ORDER: readonly TimelineScale[] = [
  'hours',
  'day',
  'week',
  'biweek',
  'month',
  'quarter',
  'year',
];

const MS_PER_DAY = 86_400_000;
const ROW_HEIGHT = 40;
const TIMELINE_VIRTUAL_THRESHOLD = 40;

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseIsoDate(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function addDays(d: Date, delta: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta);
}

function getRowDateSpan(
  row: EvaluatedRow['row'],
  datePropId: string | null,
): { start: Date; end: Date; startIso: string; endIso: string } | null {
  if (!datePropId) return null;
  const raw = row.properties[datePropId];
  if (!raw) return null;
  if (typeof raw === 'string') {
    const s = parseIsoDate(raw);
    if (!s) return null;
    return { start: s, end: s, startIso: toIsoDate(s), endIso: toIsoDate(s) };
  }
  if (raw && typeof raw === 'object' && 'start' in raw) {
    const obj = raw as { start?: unknown; end?: unknown };
    const s = typeof obj.start === 'string' ? parseIsoDate(obj.start) : null;
    if (!s) return null;
    const e = typeof obj.end === 'string' ? (parseIsoDate(obj.end) ?? s) : s;
    const finalEnd = e.getTime() < s.getTime() ? s : e;
    return { start: s, end: finalEnd, startIso: toIsoDate(s), endIso: toIsoDate(finalEnd) };
  }
  return null;
}

interface DragState {
  rowId: string;
  mode: 'start' | 'end' | 'move';
  originX: number;
  origStart: Date;
  origEnd: Date;
  deltaDays: number;
  movedPx: number;
}

interface DepDragState {
  fromRowId: string;
  fromX: number;
  fromY: number;
  curX: number;
  curY: number;
}

export function TimelineView({
  collection,
  allCollections = {},
  view,
  rows,
  visibleProperties,
  people = [],
  dependencies = [],
  onUpdateRow,
  onAddRow,
  onAddSubItem,
  onAddSelectOption,
  onUpdateShiftMode,
  onUpdateView,
  onOpenRow,
  onEditFormula,
}: TimelineViewProps) {
  const { formatPrefs, timezone, t } = useI18n();
  const [collapsedParentIds, setCollapsedParentIds] = useState<Set<string>>(() => new Set());
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [windowOffsetDays, setWindowOffsetDays] = useState(0);
  const [leftPaneWidth, setLeftPaneWidth] = useState(256);
  const [depDrag, setDepDrag] = useState<DepDragState | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<{
    edge: TimelineDependencyEdge;
    x: number;
    y: number;
  } | null>(null);

  const subItemsEnabled = Boolean(collection.subItemsConfig?.enabled);
  const ganttRef = useRef<HTMLDivElement | null>(null);
  const verticalScrollRef = useRef<HTMLDivElement | null>(null);
  const edgeAnchorRef = useRef<HTMLDivElement | null>(null);

  const hierarchyRows = useMemo(() => {
    const expanded = new Set<string>();
    for (const er of rows) {
      if (!collapsedParentIds.has(er.row.id)) expanded.add(er.row.id);
    }
    return buildSubItemTree(rows, collection.subItemsConfig, expanded);
  }, [collapsedParentIds, collection.subItemsConfig, rows]);

  const groupedBands = useMemo(() => {
    if (!view.groupBy) return null;
    return groupEvaluatedRows(rows, view.groupBy, null, collection.properties);
  }, [rows, view.groupBy, collection.properties]);

  type TimelineLaneItem =
    | { kind: 'group'; key: string; label: string; color: PropertyOptionColor; count: number }
    | {
        kind: 'row';
        evalRow: EvaluatedRow;
        depth: number;
        hasChildren: boolean;
        isExpanded: boolean;
      };

  const laneItems = useMemo<TimelineLaneItem[]>(() => {
    if (!groupedBands) {
      return hierarchyRows.map((h) => ({
        kind: 'row' as const,
        evalRow: h.evalRow,
        depth: h.depth,
        hasChildren: h.hasChildren,
        isExpanded: h.isExpanded,
      }));
    }
    const items: TimelineLaneItem[] = [];
    for (const grp of groupedBands) {
      items.push({
        kind: 'group',
        key: grp.key,
        label: groupLabel(grp, t),
        color: grp.color,
        count: grp.rows.length,
      });
      if (!collapsedGroups[grp.key]) {
        for (const er of grp.rows) {
          items.push({
            kind: 'row',
            evalRow: er,
            depth: 0,
            hasChildren: false,
            isExpanded: false,
          });
        }
      }
    }
    return items;
  }, [groupedBands, hierarchyRows, collapsedGroups, t]);

  const displayRowItems = useMemo(
    () =>
      laneItems
        .map((item, laneIndex) => (item.kind === 'row' ? { ...item, laneIndex } : null))
        .filter((x): x is NonNullable<typeof x> => x !== null),
    [laneItems],
  );

  const resolvedDependencies = useMemo<TimelineDependencyEdge[]>(() => {
    const edges: TimelineDependencyEdge[] = [...dependencies];
    const seen = new Set(edges.map((e) => `${e.fromRowId}->${e.toRowId}`));
    const depCfg = collection.dependenciesConfig;
    if (depCfg?.enabled) {
      for (const item of displayRowItems) {
        const er = item.evalRow;
        const rawBlocking = er.row.properties[depCfg.blocking_property_id];
        if (!Array.isArray(rawBlocking)) continue;
        for (const targetId of rawBlocking) {
          if (typeof targetId !== 'string') continue;
          const key = `${er.row.id}->${targetId}`;
          if (seen.has(key)) continue;
          seen.add(key);
          edges.push({
            id: key,
            fromRowId: er.row.id,
            toRowId: targetId,
            type: 'finish_to_start',
          });
        }
      }
    }
    return edges;
  }, [collection.dependenciesConfig, dependencies, displayRowItems]);

  const toggleSubItemExpand = (rowId: string) => {
    setCollapsedParentIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };

  const dateProps = useMemo(
    () => collection.properties.filter((p) => p.type === 'date'),
    [collection.properties],
  );
  const activeDatePropId =
    view.settings.timelineDatePropertyId &&
    dateProps.some((p) => p.id === view.settings.timelineDatePropertyId)
      ? view.settings.timelineDatePropertyId
      : (dateProps[0]?.id ?? null);

  const scale: TimelineScale = view.settings.timelineScale ?? 'day';
  const showTable = view.settings.timelineShowTable ?? true;
  const cfg = SCALE_CONFIG[scale];

  const todayIso = getTodayIso(timezone);
  const today = useMemo(() => {
    const [y, m, d] = todayIso.split('-').map(Number) as [number, number, number];
    return new Date(y, m - 1, d);
  }, [todayIso]);

  const baseOrigin = useMemo(() => {
    let minMs = today.getTime();
    for (const er of rows) {
      const span = getRowDateSpan(er.row, activeDatePropId);
      if (span && span.start.getTime() < minMs) minMs = span.start.getTime();
    }
    return addDays(new Date(minMs), -5);
  }, [activeDatePropId, rows, today]);

  const timelineOrigin = useMemo(
    () => addDays(baseOrigin, windowOffsetDays),
    [baseOrigin, windowOffsetDays],
  );

  const totalWidth = Math.max(900, Math.round(cfg.windowDays * cfg.pxPerDay));
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = dragState;
  const isDragging = dragState !== null;

  useEffect(() => {
    if (!isDragging) return;
    const onPointerMove = (e: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur) return;
      const dx = e.clientX - cur.originX;
      const deltaDays = Math.round(dx / cfg.pxPerDay);
      const movedPx = Math.max(cur.movedPx, Math.abs(dx));
      if (deltaDays !== cur.deltaDays || movedPx !== cur.movedPx) {
        const updated: DragState = { ...cur, deltaDays, movedPx };
        dragRef.current = updated;
        setDragState(updated);
      }
    };
    const onPointerUp = () => {
      const current = dragRef.current;
      dragRef.current = null;
      setDragState(null);
      if (!current) return;
      // Single-click (<= 4px drag) on bar body opens Side Peek!
      if (current.mode === 'move' && current.movedPx <= 4) {
        onOpenRow(current.rowId);
        return;
      }
      if (current.deltaDays !== 0 && activeDatePropId) {
        let nextStart = current.origStart;
        let nextEnd = current.origEnd;
        if (current.mode === 'start') {
          nextStart = addDays(current.origStart, current.deltaDays);
          if (nextStart.getTime() > nextEnd.getTime()) nextStart = nextEnd;
        } else if (current.mode === 'end') {
          nextEnd = addDays(current.origEnd, current.deltaDays);
          if (nextEnd.getTime() < nextStart.getTime()) nextEnd = nextStart;
        } else {
          nextStart = addDays(current.origStart, current.deltaDays);
          nextEnd = addDays(current.origEnd, current.deltaDays);
        }
        onUpdateRow(current.rowId, {
          properties: {
            [activeDatePropId]: {
              start: toIsoDate(nextStart),
              end: toIsoDate(nextEnd),
            },
          },
        });
      }
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [activeDatePropId, cfg.pxPerDay, isDragging, onOpenRow, onUpdateRow]);

  // Interactive drag-to-create dependency connector
  useEffect(() => {
    if (!depDrag) return;
    const onMove = (e: PointerEvent) => {
      const rect = ganttRef.current?.getBoundingClientRect();
      if (!rect) return;
      setDepDrag((prev) =>
        prev ? { ...prev, curX: e.clientX - rect.left, curY: e.clientY - rect.top } : null,
      );
    };
    const onUp = (e: PointerEvent) => {
      const targetEl = (e.target as HTMLElement | null)?.closest<HTMLElement>(
        '[data-timeline-row-id]',
      );
      const targetRowId = targetEl?.dataset['timelineRowId'];
      const depCfg = collection.dependenciesConfig;
      if (targetRowId && targetRowId !== depDrag.fromRowId && depCfg?.enabled) {
        const fromRow = collection.rows.find((r) => r.id === depDrag.fromRowId);
        if (fromRow) {
          const existing = Array.isArray(fromRow.properties[depCfg.blocking_property_id])
            ? (fromRow.properties[depCfg.blocking_property_id] as string[])
            : [];
          if (!existing.includes(targetRowId)) {
            onUpdateRow(depDrag.fromRowId, {
              properties: { [depCfg.blocking_property_id]: [...existing, targetRowId] },
            });
          }
        }
      }
      setDepDrag(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [depDrag, collection.dependenciesConfig, collection.rows, onUpdateRow]);

  const handleRemoveDependency = (edge: TimelineDependencyEdge) => {
    const depCfg = collection.dependenciesConfig;
    if (!depCfg?.enabled) return;
    const fromRow = collection.rows.find((r) => r.id === edge.fromRowId);
    if (!fromRow) return;
    const existing = Array.isArray(fromRow.properties[depCfg.blocking_property_id])
      ? (fromRow.properties[depCfg.blocking_property_id] as string[])
      : [];
    onUpdateRow(edge.fromRowId, {
      properties: {
        [depCfg.blocking_property_id]: existing.filter((id) => id !== edge.toRowId),
      },
    });
    setSelectedEdge(null);
  };

  const handleLeftPaneResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = leftPaneWidth;
    const onMove = (ev: MouseEvent) => {
      setLeftPaneWidth(Math.max(180, Math.min(420, Math.round(startW + (ev.clientX - startX)))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const headerTicks = useMemo(() => {
    const ticks: Array<{ key: string; left: number; width: number; label: string }> = [];
    for (let dayIdx = 0; dayIdx < cfg.windowDays; dayIdx += cfg.stepDays) {
      const d = addDays(timelineOrigin, dayIdx);
      const iso = toIsoDate(d);
      const label =
        scale === 'day'
          ? `${formatWeekday(iso, formatPrefs, 'compact')} ${d.getDate()}`
          : scale === 'year'
            ? formatMonthYear(iso, formatPrefs, 'short')
            : formatShortDate(iso, formatPrefs);
      ticks.push({
        key: iso,
        left: dayIdx * cfg.pxPerDay,
        width: cfg.stepDays * cfg.pxPerDay,
        label,
      });
    }
    return ticks;
  }, [cfg.pxPerDay, cfg.stepDays, cfg.windowDays, formatPrefs, scale, timelineOrigin]);

  const todayLeftPx =
    ((today.getTime() - timelineOrigin.getTime()) / MS_PER_DAY) * cfg.pxPerDay + cfg.pxPerDay * 0.5;

  const scrollToToday = () => {
    setWindowOffsetDays(0);
    // Compute Today's offset against `baseOrigin` directly (not stale pre-reset `todayLeftPx`, BUG-020)
    const baseTodayLeftPx =
      ((today.getTime() - baseOrigin.getTime()) / MS_PER_DAY) * cfg.pxPerDay + cfg.pxPerDay * 0.5;
    window.requestAnimationFrame(() => {
      if (!scrollRef.current) return;
      scrollRef.current.scrollLeft = Math.max(
        0,
        baseTodayLeftPx - scrollRef.current.clientWidth / 2,
      );
    });
  };

  const barGeometry = useMemo(() => {
    const map = new Map<
      string,
      { left: number; width: number; laneIndex: number; startIso: string; endIso: string }
    >();
    for (const item of displayRowItems) {
      const er = item.evalRow;
      const span = getRowDateSpan(er.row, activeDatePropId);
      if (!span) continue; // Undated rows do NOT render fake Today bars!
      let start = span.start;
      let end = span.end;
      if (dragState && dragState.rowId === er.row.id) {
        if (dragState.mode === 'start') {
          start = addDays(dragState.origStart, dragState.deltaDays);
          if (start.getTime() > end.getTime()) start = end;
        } else if (dragState.mode === 'end') {
          end = addDays(dragState.origEnd, dragState.deltaDays);
          if (end.getTime() < start.getTime()) end = start;
        } else {
          start = addDays(dragState.origStart, dragState.deltaDays);
          end = addDays(dragState.origEnd, dragState.deltaDays);
        }
      }
      const startDays = (start.getTime() - timelineOrigin.getTime()) / MS_PER_DAY;
      const durationDays = Math.max(
        1,
        Math.round((end.getTime() - start.getTime()) / MS_PER_DAY) + 1,
      );
      map.set(er.row.id, {
        left: startDays * cfg.pxPerDay,
        width: Math.max(28, durationDays * cfg.pxPerDay),
        laneIndex: item.laneIndex,
        startIso: toIsoDate(start),
        endIso: toIsoDate(end),
      });
    }
    return map;
  }, [activeDatePropId, cfg.pxPerDay, displayRowItems, dragState, timelineOrigin]);

  const secondaryProp = visibleProperties.find((p) => !p.isPrimary) ?? null;

  const shouldVirtualize = laneItems.length > TIMELINE_VIRTUAL_THRESHOLD;
  const laneVirtualizer = useVirtualizer({
    count: shouldVirtualize ? laneItems.length : 0,
    getScrollElement: () => verticalScrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    initialRect: { width: 1000, height: 600 },
  });

  const virtualItems = shouldVirtualize ? laneVirtualizer.getVirtualItems() : null;
  const visibleLaneIndices = useMemo(() => {
    if (!virtualItems) {
      return laneItems.map((_, idx) => idx);
    }
    return virtualItems.map((vi) => vi.index);
  }, [laneItems, virtualItems]);

  const visibleMinLaneIdx = visibleLaneIndices[0] ?? 0;
  const visibleMaxLaneIdx = visibleLaneIndices[visibleLaneIndices.length - 1] ?? -1;

  const visibleDependencies = useMemo(() => {
    if (!shouldVirtualize) return resolvedDependencies;
    return resolvedDependencies.filter((edge) => {
      const from = barGeometry.get(edge.fromRowId);
      const to = barGeometry.get(edge.toRowId);
      if (!from || !to) return false;
      const minEdge = Math.min(from.laneIndex, to.laneIndex);
      const maxEdge = Math.max(from.laneIndex, to.laneIndex);
      return maxEdge >= visibleMinLaneIdx - 2 && minEdge <= visibleMaxLaneIdx + 2;
    });
  }, [shouldVirtualize, resolvedDependencies, barGeometry, visibleMinLaneIdx, visibleMaxLaneIdx]);

  return (
    <div
      data-testid="db-timeline-view"
      data-timeline-scale={scale}
      data-show-table={showTable ? 'true' : 'false'}
      className="flex flex-col"
    >
      {/* Timeline Sub-Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="timeline-toggle-table-btn"
            onClick={() =>
              onUpdateView((prev) => ({
                ...prev,
                settings: { ...prev.settings, timelineShowTable: !showTable },
              }))
            }
            className="inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 font-medium yesson-hover cursor-pointer"
            style={{
              borderColor: showTable ? 'var(--yesson-accent)' : 'var(--yesson-border)',
              backgroundColor: showTable ? 'var(--yesson-accent-subtle)' : undefined,
              color: showTable ? 'var(--yesson-accent)' : 'var(--yesson-text-muted)',
            }}
          >
            <PanelLeft className="h-3.5 w-3.5" />
            <span>{t('databases.table')}</span>
          </button>

          {/* < Today > Infinite Window Navigation */}
          <div
            className="inline-flex h-7 items-center rounded-[6px] border"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <Tooltip content={t('databases.previousPeriod')} side="top" className="h-full">
              <button
                type="button"
                data-testid="timeline-prev-btn"
                aria-label={t('databases.previousPeriod')}
                onClick={() => setWindowOffsetDays((d) => d - cfg.panDays)}
                className="flex h-full items-center px-1.5 yesson-hover cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
            <button
              type="button"
              data-testid="timeline-today-btn"
              onClick={scrollToToday}
              className="h-full border-x px-2.5 font-medium yesson-hover cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              {t('common.today')}
            </button>
            <Tooltip content={t('databases.nextPeriod')} side="top" className="h-full">
              <button
                type="button"
                data-testid="timeline-next-btn"
                aria-label={t('databases.nextPeriod')}
                onClick={() => setWindowOffsetDays((d) => d + cfg.panDays)}
                className="flex h-full items-center px-1.5 yesson-hover cursor-pointer"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {collection.dependenciesConfig?.enabled && onUpdateShiftMode && (
            <div
              className="inline-flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <GitBranch className="h-3 w-3" style={{ color: 'var(--yesson-accent)' }} />
              <Select
                data-testid="timeline-shift-mode-select"
                ariaLabel={t('databases.dependencyShiftMode')}
                disabled={collection.isLocked}
                value={collection.dependenciesConfig.shift_mode}
                onValueChange={(val) => onUpdateShiftMode(val as DependencyShiftMode)}
                options={[
                  {
                    value: 'shift_only_when_overlapping',
                    label: t('databases.shiftOnlyWhenOverlapping'),
                  },
                  {
                    value: 'shift_and_maintain_time',
                    label: t('databases.shiftAndMaintainTimeBetweenItems'),
                  },
                  { value: 'do_not_shift', label: t('databases.doNotAutomaticallyShift') },
                ]}
                className="h-7"
              />
            </div>
          )}

          {dateProps.length > 0 && (
            <div
              className="inline-flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <CalendarIcon className="h-3 w-3" />
              <Select
                data-testid="timeline-date-prop-select"
                ariaLabel={t('databases.timelineDateProperty')}
                value={activeDatePropId ?? ''}
                onValueChange={(val) =>
                  onUpdateView((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, timelineDatePropertyId: val || null },
                  }))
                }
                options={dateProps.map((p) => ({ value: p.id, label: p.name }))}
                className="h-7"
              />
            </div>
          )}

          {/* 7 Zoom Scales (@yesson/ui Select) */}
          <Select
            data-testid="timeline-scale-select"
            ariaLabel={t('databases.timelineZoomScale')}
            value={scale}
            onValueChange={(val) =>
              onUpdateView((prev) => ({
                ...prev,
                settings: { ...prev.settings, timelineScale: val as TimelineScale },
              }))
            }
            options={SCALE_ORDER.map((s) => ({ value: s, label: t(SCALE_CONFIG[s].label) }))}
            className="h-7"
          />
        </div>
      </div>

      {/* Main Split Pane: Resizable Left Table + Right Gantt Canvas */}
      <div
        ref={verticalScrollRef}
        data-testid={shouldVirtualize ? 'timeline-virtual-scroll-container' : undefined}
        className={
          shouldVirtualize
            ? 'flex max-h-[600px] min-h-[260px] items-start overflow-y-auto overflow-x-hidden'
            : 'flex min-h-[260px] overflow-hidden'
        }
      >
        {showTable && (
          <div
            data-testid="timeline-table-pane"
            style={{
              width: leftPaneWidth,
              minWidth: leftPaneWidth,
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg)',
            }}
            className="relative shrink-0 border-r"
          >
            {/* Header matching timeline tick header height */}
            <div
              className="flex h-9 items-center justify-between gap-2 border-b px-3 text-[11px] font-semibold"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-text-muted)',
              }}
            >
              <span className="truncate">{t('connections.name')}</span>
              {secondaryProp && (
                <span className="max-w-[96px] shrink-0 truncate text-[10px] font-normal">
                  {secondaryProp.name}
                </span>
              )}
            </div>

            <div
              className="relative"
              style={shouldVirtualize ? { height: laneItems.length * ROW_HEIGHT } : undefined}
            >
              {visibleLaneIndices.map((laneIdx) => {
                const item = laneItems[laneIdx];
                if (!item) return null;
                const rowPosStyle: React.CSSProperties | undefined = shouldVirtualize
                  ? {
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${laneIdx * ROW_HEIGHT}px)`,
                    }
                  : undefined;

                if (item.kind === 'group') {
                  const cls = OPTION_COLOR_CLASSES[item.color];
                  const collapsed = Boolean(collapsedGroups[item.key]);
                  return (
                    <div
                      key={`tgrp-${item.key}`}
                      style={{
                        ...rowPosStyle,
                        height: ROW_HEIGHT,
                        borderColor: 'var(--yesson-border-subtle)',
                        backgroundColor: 'var(--yesson-bg-subtle)',
                      }}
                      className="flex items-center gap-1.5 border-b px-2 text-xs font-medium"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedGroups((prev) => ({ ...prev, [item.key]: !collapsed }))
                        }
                        className="rounded p-0.5 yesson-hover cursor-pointer"
                      >
                        {collapsed ? (
                          <ChevronRight className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] ${cls.bg} ${cls.text}`}
                      >
                        {item.label}
                      </span>
                      <span
                        className="font-mono text-[10px]"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        {item.count}
                      </span>
                    </div>
                  );
                }

                const { evalRow: er, depth, hasChildren, isExpanded } = item;
                return (
                  <div
                    key={er.row.id}
                    data-testid={`timeline-table-row-${er.row.id}`}
                    data-depth={depth}
                    onClick={() => onOpenRow(er.row.id)}
                    style={{
                      ...rowPosStyle,
                      height: ROW_HEIGHT,
                      paddingLeft: subItemsEnabled ? 12 + depth * 16 : 12,
                      borderColor: 'var(--yesson-border-subtle)',
                    }}
                    className="group/trow flex cursor-pointer items-center justify-between gap-2 border-b pr-2 text-xs yesson-hover"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-1">
                      {subItemsEnabled &&
                        (hasChildren ? (
                          <button
                            type="button"
                            data-testid={`timeline-subitem-toggle-${er.row.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSubItemExpand(er.row.id);
                            }}
                            className="rounded p-0.5 yesson-hover cursor-pointer"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3 w-3" />
                            ) : (
                              <ChevronRight className="h-3 w-3" />
                            )}
                          </button>
                        ) : (
                          <span className="inline-block w-4 shrink-0" />
                        ))}
                      <span className="truncate font-medium">
                        {er.row.icon && <span className="mr-1">{er.row.icon}</span>}
                        {er.row.title || t('common.untitled')}
                      </span>
                    </div>

                    {/* Render secondaryProp[0] in left table rows (fixing phantom column header!) */}
                    {secondaryProp && (
                      <div
                        data-testid={`timeline-secondary-cell-${er.row.id}`}
                        className="max-w-[96px] shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <PropertyEditor
                          collection={collection}
                          allCollections={allCollections}
                          evalRow={er}
                          property={secondaryProp}
                          people={people}
                          compact
                          onUpdateRow={(patch) => onUpdateRow(er.row.id, patch)}
                          onAddSelectOption={(pid, name, color) =>
                            onAddSelectOption?.(pid, name, color) ?? null
                          }
                          onEditFormula={onEditFormula}
                        />
                      </div>
                    )}

                    {subItemsEnabled && onAddSubItem && (
                      <Tooltip content={t('databases.addSubItem')} side="top">
                        <button
                          type="button"
                          data-testid={`timeline-add-subitem-btn-${er.row.id}`}
                          aria-label={t('databases.addSubItem')}
                          onClick={(e) => {
                            e.stopPropagation();
                            onAddSubItem(er.row.id);
                          }}
                          className="rounded p-0.5 opacity-0 yesson-hover group-hover/trow:opacity-100 cursor-pointer"
                          style={{ color: 'var(--yesson-text-muted)' }}
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              data-testid="timeline-new-row-btn"
              onClick={() =>
                onAddRow(
                  activeDatePropId
                    ? { [activeDatePropId]: { start: todayIso, end: toIsoDate(addDays(today, 2)) } }
                    : undefined,
                )
              }
              className="flex h-9 w-full items-center gap-1 px-3 text-xs yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t('databases.new')}</span>
            </button>

            {/* Resizable Left Pane Handle */}
            <div
              data-testid="timeline-pane-resize-handle"
              onMouseDown={handleLeftPaneResize}
              title={t('databases.resizeTablePane')}
              className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[#2383e2]/60"
            />
          </div>
        )}

        {/* Right Scrollable Gantt Area */}
        <div ref={scrollRef} className="relative flex-1 overflow-x-auto">
          <div style={{ width: totalWidth }} className="relative select-none">
            {/* Time Header */}
            <div
              className="relative h-9 border-b"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              {headerTicks.map((tick) => (
                <div
                  key={tick.key}
                  style={{
                    left: tick.left,
                    width: tick.width,
                    borderColor: 'var(--yesson-border-subtle)',
                    color: 'var(--yesson-text-muted)',
                  }}
                  className="absolute top-0 bottom-0 flex items-center border-r px-1.5 text-[10px] font-medium"
                >
                  <span className="truncate">{tick.label}</span>
                </div>
              ))}
            </div>

            {/* Gantt Lanes */}
            <div
              ref={ganttRef}
              className="relative"
              style={{ height: Math.max(laneItems.length * ROW_HEIGHT + 36, 180) }}
            >
              {headerTicks.map((tick) => (
                <div
                  key={`grid-${tick.key}`}
                  style={{
                    left: tick.left,
                    width: tick.width,
                    borderColor: 'var(--yesson-border-subtle)',
                  }}
                  className="pointer-events-none absolute top-0 bottom-0 border-r"
                />
              ))}

              {/* Today Indicator Line */}
              <div
                data-testid="timeline-today-line"
                style={{ left: todayLeftPx }}
                className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 bg-[#EB5757]"
              >
                <div className="absolute -top-1 -left-1 h-2.5 w-2.5 rounded-full bg-[#EB5757]" />
              </div>

              {/* Interactive Dependency Arrows SVG Layer */}
              <svg
                data-testid="timeline-dependencies-layer"
                className="pointer-events-none absolute inset-0 z-10 h-full w-full"
              >
                <defs>
                  <marker
                    id="yesson-dep-arrow"
                    markerWidth="6"
                    markerHeight="6"
                    refX="5"
                    refY="3"
                    orient="auto"
                  >
                    <path d="M0,0 L6,3 L0,6 Z" fill="var(--yesson-accent)" />
                  </marker>
                </defs>
                {visibleDependencies.map((edge) => {
                  const from = barGeometry.get(edge.fromRowId);
                  const to = barGeometry.get(edge.toRowId);
                  if (!from || !to) return null;
                  const x1 = from.left + from.width;
                  const y1 = from.laneIndex * ROW_HEIGHT + ROW_HEIGHT / 2;
                  const x2 = to.left;
                  const y2 = to.laneIndex * ROW_HEIGHT + ROW_HEIGHT / 2;
                  const midX = (x1 + x2) / 2;
                  return (
                    <path
                      key={edge.id}
                      data-testid={`timeline-dep-arrow-${edge.fromRowId}-${edge.toRowId}`}
                      d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      strokeWidth="2"
                      stroke="var(--yesson-accent)"
                      strokeOpacity="0.85"
                      markerEnd="url(#yesson-dep-arrow)"
                      style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedEdge({ edge, x: midX, y: (y1 + y2) / 2 });
                      }}
                    />
                  );
                })}
                {depDrag && (
                  <path
                    d={`M ${depDrag.fromX} ${depDrag.fromY} C ${(depDrag.fromX + depDrag.curX) / 2} ${depDrag.fromY}, ${(depDrag.fromX + depDrag.curX) / 2} ${depDrag.curY}, ${depDrag.curX} ${depDrag.curY}`}
                    fill="none"
                    stroke="var(--yesson-accent)"
                    strokeWidth="2"
                    strokeDasharray="4 3"
                  />
                )}
              </svg>

              {/* Click-to-delete dependency popover anchor */}
              {selectedEdge && (
                <>
                  <div
                    ref={edgeAnchorRef}
                    style={{
                      position: 'absolute',
                      left: selectedEdge.x,
                      top: selectedEdge.y,
                      width: 1,
                      height: 1,
                    }}
                  />
                  <Popover
                    open={true}
                    onOpenChange={(next) => {
                      if (!next) setSelectedEdge(null);
                    }}
                    anchorRef={edgeAnchorRef}
                    side="top"
                    align="center"
                    data-testid="timeline-dep-delete-popover"
                    className="p-1"
                  >
                    <button
                      type="button"
                      data-testid="timeline-dep-remove-btn"
                      onClick={() => handleRemoveDependency(selectedEdge.edge)}
                      className="flex items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-xs font-medium yesson-hover cursor-pointer"
                      style={{ color: 'var(--yesson-danger)' }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t('databases.removeDependency')}
                    </button>
                  </Popover>
                </>
              )}

              {/* Lanes (Group headers, Dated bars, or Undated click-to-schedule tracks) */}
              {visibleLaneIndices.map((laneIdx) => {
                const item = laneItems[laneIdx];
                if (!item) return null;
                if (item.kind === 'group') {
                  return (
                    <div
                      key={`gband-${item.key}`}
                      style={{
                        top: laneIdx * ROW_HEIGHT,
                        height: ROW_HEIGHT,
                        backgroundColor: 'var(--yesson-bg-subtle)',
                        borderColor: 'var(--yesson-border-subtle)',
                      }}
                      className="absolute inset-x-0 border-b"
                    />
                  );
                }

                const er = item.evalRow;
                const geom = barGeometry.get(er.row.id);
                const span = getRowDateSpan(er.row, activeDatePropId);

                if (!geom || !span) {
                  return (
                    <div
                      key={er.row.id}
                      data-timeline-row-id={er.row.id}
                      style={{
                        top: laneIdx * ROW_HEIGHT,
                        height: ROW_HEIGHT,
                        borderColor: 'var(--yesson-border-subtle)',
                      }}
                      className="group/undated absolute inset-x-0 flex items-center border-b px-3"
                    >
                      <button
                        type="button"
                        data-testid={`timeline-schedule-undated-${er.row.id}`}
                        onClick={() => {
                          if (!activeDatePropId) return;
                          onUpdateRow(er.row.id, {
                            properties: {
                              [activeDatePropId]: {
                                start: todayIso,
                                end: toIsoDate(addDays(today, 2)),
                              },
                            },
                          });
                        }}
                        className="rounded-[5px] border border-dashed px-2 py-0.5 text-[11px] opacity-60 transition hover:opacity-100 cursor-pointer"
                        style={{
                          borderColor: 'var(--yesson-border-strong)',
                          color: 'var(--yesson-text-muted)',
                        }}
                      >
                        {t('databases.clickToScheduleOnTimeline')}
                      </button>
                    </div>
                  );
                }

                return (
                  <div
                    key={er.row.id}
                    data-timeline-row-id={er.row.id}
                    style={{
                      top: laneIdx * ROW_HEIGHT,
                      height: ROW_HEIGHT,
                      borderColor: 'var(--yesson-border-subtle)',
                    }}
                    className="absolute inset-x-0 border-b"
                  >
                    <div
                      data-testid={`timeline-bar-${er.row.id}`}
                      data-timeline-row-id={er.row.id}
                      data-start-date={geom.startIso}
                      data-end-date={geom.endIso}
                      style={{
                        left: geom.left,
                        width: geom.width,
                        top: 6,
                        height: ROW_HEIGHT - 12,
                        backgroundColor: 'var(--yesson-accent-subtle)',
                        borderColor: 'rgba(35, 131, 226, 0.45)',
                        color: 'var(--yesson-text)',
                      }}
                      onPointerDown={(e) => {
                        if ((e.target as HTMLElement).dataset['handle']) return;
                        setDragState({
                          rowId: er.row.id,
                          mode: 'move',
                          originX: e.clientX,
                          origStart: span.start,
                          origEnd: span.end,
                          deltaDays: 0,
                          movedPx: 0,
                        });
                      }}
                      className="group/bar absolute z-10 flex cursor-pointer items-center rounded-[6px] border px-2 text-xs font-medium shadow-2xs transition-colors"
                    >
                      {/* Start Date Resize Handle */}
                      <div
                        data-handle="start"
                        data-testid={`timeline-handle-start-${er.row.id}`}
                        onPointerDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setDragState({
                            rowId: er.row.id,
                            mode: 'start',
                            originX: e.clientX,
                            origStart: span.start,
                            origEnd: span.end,
                            deltaDays: 0,
                            movedPx: 99,
                          });
                        }}
                        title={t('databases.dragToAdjustStartStartIso', {
                          startIso: geom.startIso,
                        })}
                        className="absolute top-0 bottom-0 left-0 w-2 cursor-ew-resize rounded-l-[6px] transition hover:bg-[#2383e2]/60 group-hover/bar:bg-[#2383e2]/30"
                      />

                      <span className="truncate px-1">
                        {er.row.icon && <span className="mr-1">{er.row.icon}</span>}
                        {er.row.title || t('common.untitled')}
                      </span>

                      {/* End Date Resize Handle */}
                      <div
                        data-handle="end"
                        data-testid={`timeline-handle-end-${er.row.id}`}
                        onPointerDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setDragState({
                            rowId: er.row.id,
                            mode: 'end',
                            originX: e.clientX,
                            origStart: span.start,
                            origEnd: span.end,
                            deltaDays: 0,
                            movedPx: 99,
                          });
                        }}
                        title={t('databases.dragToAdjustEndEndIso', { endIso: geom.endIso })}
                        className="absolute top-0 right-0 bottom-0 w-2 cursor-ew-resize rounded-r-[6px] transition hover:bg-[#2383e2]/60 group-hover/bar:bg-[#2383e2]/30"
                      />

                      {/* Drag-to-Create Dependency Connector Dot */}
                      {collection.dependenciesConfig?.enabled && !collection.isLocked && (
                        <div
                          data-handle="dep"
                          data-testid={`timeline-dep-handle-${er.row.id}`}
                          title={t('databases.dragToConnectDependency')}
                          onPointerDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const x = geom.left + geom.width;
                            const y = laneIdx * ROW_HEIGHT + ROW_HEIGHT / 2;
                            setDepDrag({
                              fromRowId: er.row.id,
                              fromX: x,
                              fromY: y,
                              curX: x,
                              curY: y,
                            });
                          }}
                          className="absolute -right-2.5 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 opacity-0 transition group-hover/bar:opacity-100 cursor-crosshair"
                          style={{
                            backgroundColor: 'var(--yesson-accent)',
                            borderColor: 'var(--yesson-bg)',
                          }}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
