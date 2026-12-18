import type { DependencyShiftMode } from '@yesson/contracts';
import {
  Calendar as CalendarIcon,
  ChevronDown,
  ChevronRight,
  GitBranch,
  PanelLeft,
  Plus,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildSubItemTree } from '../hierarchy';
import type {
  ClientCollection,
  ClientCollectionView,
  ClientPropertyDef,
  EvaluatedRow,
  TimelineDependencyEdge,
  TimelineScale,
} from '../types';

export interface TimelineViewProps {
  collection: ClientCollection;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  visibleProperties: readonly ClientPropertyDef[];
  /** Clean MS-06 hook for Gantt dependency arrows */
  dependencies?: readonly TimelineDependencyEdge[];
  onUpdateRow: (
    rowId: string,
    patch: { title?: string; properties?: Record<string, unknown> },
  ) => void;
  onAddRow: (initialProperties?: Record<string, unknown>) => void;
  onAddSubItem?: ((parentRowId: string) => void) | undefined;
  onUpdateShiftMode?: ((mode: DependencyShiftMode) => void) | undefined;
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onOpenRow: (rowId: string) => void;
}

const SCALE_CONFIG: Record<
  TimelineScale,
  { label: string; pxPerDay: number; windowDays: number; stepDays: number }
> = {
  hours: { label: 'Hours', pxPerDay: 192, windowDays: 7, stepDays: 1 },
  day: { label: 'Day', pxPerDay: 48, windowDays: 28, stepDays: 1 },
  week: { label: 'Week', pxPerDay: 24, windowDays: 56, stepDays: 7 },
  biweek: { label: 'Bi-week', pxPerDay: 16, windowDays: 84, stepDays: 14 },
  month: { label: 'Month', pxPerDay: 10, windowDays: 150, stepDays: 30 },
  quarter: { label: 'Quarter', pxPerDay: 5, windowDays: 270, stepDays: 90 },
  year: { label: 'Year', pxPerDay: 2.5, windowDays: 420, stepDays: 180 },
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
  fallbackIso: string,
): { start: Date; end: Date; startIso: string; endIso: string } {
  const fallback = parseIsoDate(fallbackIso) ?? new Date();
  if (!datePropId) {
    return { start: fallback, end: fallback, startIso: toIsoDate(fallback), endIso: toIsoDate(fallback) };
  }
  const raw = row.properties[datePropId];
  if (typeof raw === 'string') {
    const s = parseIsoDate(raw) ?? fallback;
    return { start: s, end: s, startIso: toIsoDate(s), endIso: toIsoDate(s) };
  }
  if (raw && typeof raw === 'object' && 'start' in raw) {
    const obj = raw as { start?: unknown; end?: unknown };
    const s = typeof obj.start === 'string' ? (parseIsoDate(obj.start) ?? fallback) : fallback;
    const e = typeof obj.end === 'string' ? (parseIsoDate(obj.end) ?? s) : s;
    const finalEnd = e.getTime() < s.getTime() ? s : e;
    return { start: s, end: finalEnd, startIso: toIsoDate(s), endIso: toIsoDate(finalEnd) };
  }
  return { start: fallback, end: fallback, startIso: toIsoDate(fallback), endIso: toIsoDate(fallback) };
}

interface DragState {
  rowId: string;
  mode: 'start' | 'end' | 'move';
  originX: number;
  origStart: Date;
  origEnd: Date;
  deltaDays: number;
}

export function TimelineView({
  collection,
  view,
  rows,
  visibleProperties,
  dependencies = [],
  onUpdateRow,
  onAddRow,
  onAddSubItem,
  onUpdateShiftMode,
  onUpdateView,
  onOpenRow,
}: TimelineViewProps) {
  const [collapsedParentIds, setCollapsedParentIds] = useState<Set<string>>(() => new Set());
  const subItemsEnabled = Boolean(collection.subItemsConfig?.enabled);

  const hierarchyRows = useMemo(() => {
    const expanded = new Set<string>();
    for (const er of rows) {
      if (!collapsedParentIds.has(er.row.id)) expanded.add(er.row.id);
    }
    return buildSubItemTree(rows, collection.subItemsConfig, expanded);
  }, [collapsedParentIds, collection.subItemsConfig, rows]);

  const displayRows = useMemo(() => hierarchyRows.map((h) => h.evalRow), [hierarchyRows]);

  const resolvedDependencies = useMemo<TimelineDependencyEdge[]>(() => {
    const edges: TimelineDependencyEdge[] = [...dependencies];
    const seen = new Set(edges.map((e) => `${e.fromRowId}->${e.toRowId}`));
    const depCfg = collection.dependenciesConfig;
    if (depCfg?.enabled) {
      for (const er of displayRows) {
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
  }, [collection.dependenciesConfig, dependencies, displayRows]);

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

  const today = useMemo(() => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  }, []);
  const todayIso = toIsoDate(today);

  // Origin date = earliest row start (or today) minus padding
  const timelineOrigin = useMemo(() => {
    let minMs = today.getTime();
    for (const er of rows) {
      const span = getRowDateSpan(er.row, activeDatePropId, todayIso);
      if (span.start.getTime() < minMs) minMs = span.start.getTime();
    }
    return addDays(new Date(minMs), -5);
  }, [activeDatePropId, rows, today, todayIso]);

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
      if (deltaDays !== cur.deltaDays) {
        const updated: DragState = { ...cur, deltaDays };
        dragRef.current = updated;
        setDragState(updated);
      }
    };
    const onPointerUp = () => {
      const current = dragRef.current;
      dragRef.current = null;
      setDragState(null);
      if (current && current.deltaDays !== 0 && activeDatePropId) {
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
  }, [activeDatePropId, cfg.pxPerDay, isDragging, onUpdateRow]);

  const headerTicks = useMemo(() => {
    const ticks: Array<{ key: string; left: number; width: number; label: string }> = [];
    for (let dayIdx = 0; dayIdx < cfg.windowDays; dayIdx += cfg.stepDays) {
      const d = addDays(timelineOrigin, dayIdx);
      const label =
        scale === 'hours'
          ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
          : scale === 'day'
            ? `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${d.getDate()}`
            : scale === 'year'
              ? d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
              : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      ticks.push({
        key: toIsoDate(d),
        left: dayIdx * cfg.pxPerDay,
        width: cfg.stepDays * cfg.pxPerDay,
        label,
      });
    }
    return ticks;
  }, [cfg.pxPerDay, cfg.stepDays, cfg.windowDays, scale, timelineOrigin]);

  const todayLeftPx =
    ((today.getTime() - timelineOrigin.getTime()) / MS_PER_DAY) * cfg.pxPerDay +
    cfg.pxPerDay * 0.5;

  const scrollToToday = () => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollLeft = Math.max(0, todayLeftPx - scrollRef.current.clientWidth / 2);
  };

  // Compute bar coordinates for each visible row (and for MS-06 dependency SVG layer)
  const barGeometry = useMemo(() => {
    const map = new Map<
      string,
      { left: number; width: number; rowIndex: number; startIso: string; endIso: string }
    >();
    displayRows.forEach((er, idx) => {
      const span = getRowDateSpan(er.row, activeDatePropId, todayIso);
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
      const durationDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / MS_PER_DAY) + 1);
      map.set(er.row.id, {
        left: startDays * cfg.pxPerDay,
        width: Math.max(28, durationDays * cfg.pxPerDay),
        rowIndex: idx,
        startIso: toIsoDate(start),
        endIso: toIsoDate(end),
      });
    });
    return map;
  }, [activeDatePropId, cfg.pxPerDay, displayRows, dragState, timelineOrigin, todayIso]);

  const secondaryProps = visibleProperties.filter((p) => !p.isPrimary).slice(0, 1);

  return (
    <div
      data-testid="db-timeline-view"
      data-timeline-scale={scale}
      data-show-table={showTable ? 'true' : 'false'}
      className="flex flex-col"
    >
      {/* Timeline Sub-Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 px-3 py-2 text-xs dark:border-neutral-800">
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
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-medium ${
              showTable
                ? 'border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300'
                : 'border-neutral-200 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800'
            }`}
          >
            <PanelLeft className="h-3.5 w-3.5" />
            <span>Table</span>
          </button>

          <button
            type="button"
            data-testid="timeline-today-btn"
            onClick={scrollToToday}
            className="rounded-md border border-neutral-200 px-2.5 py-1 font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            Today
          </button>
        </div>

        <div className="flex items-center gap-2">
          {collection.dependenciesConfig?.enabled && onUpdateShiftMode && (
            <label className="inline-flex items-center gap-1 text-[11px] text-neutral-500">
              <GitBranch className="h-3 w-3 text-blue-500" />
              <span>Shift:</span>
              <select
                data-testid="timeline-shift-mode-select"
                disabled={collection.isLocked}
                value={collection.dependenciesConfig.shift_mode}
                onChange={(e) => onUpdateShiftMode(e.target.value as DependencyShiftMode)}
                className="rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-xs text-neutral-800 disabled:opacity-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200"
              >
                <option value="shift_only_when_overlapping">Shift only when overlapping</option>
                <option value="shift_and_maintain_time">
                  Shift and maintain time between items
                </option>
                <option value="do_not_shift">Do not automatically shift</option>
              </select>
            </label>
          )}

          {dateProps.length > 0 && (
            <label className="inline-flex items-center gap-1 text-[11px] text-neutral-500">
              <CalendarIcon className="h-3 w-3" />
              <span>By:</span>
              <select
                data-testid="timeline-date-prop-select"
                value={activeDatePropId ?? ''}
                onChange={(e) =>
                  onUpdateView((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, timelineDatePropertyId: e.target.value || null },
                  }))
                }
                className="rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-xs text-neutral-800 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200"
              >
                {dateProps.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {/* 7 Zoom Scales */}
          <select
            data-testid="timeline-scale-select"
            aria-label="Timeline zoom scale"
            value={scale}
            onChange={(e) =>
              onUpdateView((prev) => ({
                ...prev,
                settings: { ...prev.settings, timelineScale: e.target.value as TimelineScale },
              }))
            }
            className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs font-medium text-neutral-800 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200"
          >
            {SCALE_ORDER.map((s) => (
              <option key={s} value={s}>
                {SCALE_CONFIG[s].label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Split Pane: Optional Left Table + Right Gantt Canvas */}
      <div className="flex min-h-[260px] overflow-hidden">
        {showTable && (
          <div
            data-testid="timeline-table-pane"
            className="w-56 shrink-0 border-r border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950"
          >
            {/* Header matching timeline tick header height */}
            <div className="flex h-9 items-center justify-between border-b border-neutral-200 bg-neutral-50/70 px-3 text-[11px] font-semibold text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900/50">
              <span>Name</span>
              {secondaryProps[0] && (
                <span className="truncate text-[10px] font-normal">{secondaryProps[0].name}</span>
              )}
            </div>

            {hierarchyRows.map(({ evalRow: er, depth, hasChildren, isExpanded }) => (
              <div
                key={er.row.id}
                data-testid={`timeline-table-row-${er.row.id}`}
                data-depth={depth}
                onClick={() => onOpenRow(er.row.id)}
                style={{ height: ROW_HEIGHT, paddingLeft: subItemsEnabled ? 12 + depth * 16 : 12 }}
                className="group/trow flex cursor-pointer items-center justify-between gap-1 border-b border-neutral-100 pr-2 text-xs hover:bg-neutral-50 dark:border-neutral-800/70 dark:hover:bg-neutral-900"
              >
                <div className="flex min-w-0 items-center gap-1">
                  {subItemsEnabled &&
                    (hasChildren ? (
                      <button
                        type="button"
                        data-testid={`timeline-subitem-toggle-${er.row.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSubItemExpand(er.row.id);
                        }}
                        className="rounded p-0.5 text-neutral-400 hover:bg-neutral-200 hover:text-neutral-700 dark:hover:bg-neutral-800"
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
                    {er.row.title || 'Untitled'}
                  </span>
                </div>
                {subItemsEnabled && onAddSubItem && (
                  <button
                    type="button"
                    data-testid={`timeline-add-subitem-btn-${er.row.id}`}
                    title="Add sub-item"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddSubItem(er.row.id);
                    }}
                    className="rounded p-0.5 text-neutral-400 opacity-0 hover:bg-neutral-200 hover:text-neutral-800 group-hover/trow:opacity-100 dark:hover:bg-neutral-800"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}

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
              className="flex h-9 w-full items-center gap-1 px-3 text-xs text-neutral-500 hover:bg-neutral-50 hover:text-neutral-800 dark:hover:bg-neutral-900 dark:hover:text-neutral-200"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New</span>
            </button>
          </div>
        )}

        {/* Right Scrollable Gantt Area */}
        <div ref={scrollRef} className="relative flex-1 overflow-x-auto">
          <div style={{ width: totalWidth }} className="relative select-none">
            {/* Time Header */}
            <div className="relative h-9 border-b border-neutral-200 bg-neutral-50/70 dark:border-neutral-800 dark:bg-neutral-900/50">
              {headerTicks.map((tick) => (
                <div
                  key={tick.key}
                  style={{ left: tick.left, width: tick.width }}
                  className="absolute top-0 bottom-0 flex items-center border-r border-neutral-200/70 px-1.5 text-[10px] font-medium text-neutral-500 dark:border-neutral-800/80"
                >
                  <span className="truncate">{tick.label}</span>
                </div>
              ))}
            </div>

            {/* Gantt Lanes */}
            <div
              className="relative"
              style={{ height: Math.max(displayRows.length * ROW_HEIGHT + 36, 180) }}
            >
              {/* Background vertical grid lines */}
              {headerTicks.map((tick) => (
                <div
                  key={`grid-${tick.key}`}
                  style={{ left: tick.left, width: tick.width }}
                  className="pointer-events-none absolute top-0 bottom-0 border-r border-neutral-100 dark:border-neutral-800/50"
                />
              ))}

              {/* Today Indicator Line */}
              <div
                data-testid="timeline-today-line"
                style={{ left: todayLeftPx }}
                className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 bg-red-500"
              >
                <div className="absolute -top-1 -left-1 h-2.5 w-2.5 rounded-full bg-red-500" />
              </div>

              {/* Clean MS-06 Dependency Arrows SVG Layer */}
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
                    <path d="M0,0 L6,3 L0,6 Z" className="fill-neutral-400 dark:fill-neutral-500" />
                  </marker>
                </defs>
                {resolvedDependencies.map((edge) => {
                  const from = barGeometry.get(edge.fromRowId);
                  const to = barGeometry.get(edge.toRowId);
                  if (!from || !to) return null;
                  const x1 = from.left + from.width;
                  const y1 = from.rowIndex * ROW_HEIGHT + ROW_HEIGHT / 2;
                  const x2 = to.left;
                  const y2 = to.rowIndex * ROW_HEIGHT + ROW_HEIGHT / 2;
                  const midX = (x1 + x2) / 2;
                  return (
                    <path
                      key={edge.id}
                      data-testid={`timeline-dep-arrow-${edge.fromRowId}-${edge.toRowId}`}
                      d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      strokeWidth="1.75"
                      className="stroke-blue-500/80 dark:stroke-blue-400/80"
                      markerEnd="url(#yesson-dep-arrow)"
                    />
                  );
                })}
              </svg>

              {/* Row Bars */}
              {displayRows.map((er, idx) => {
                const geom = barGeometry.get(er.row.id);
                if (!geom) return null;
                const span = getRowDateSpan(er.row, activeDatePropId, todayIso);
                return (
                  <div
                    key={er.row.id}
                    style={{ top: idx * ROW_HEIGHT, height: ROW_HEIGHT }}
                    className="absolute inset-x-0 border-b border-neutral-100/80 dark:border-neutral-800/50"
                  >
                    <div
                      data-testid={`timeline-bar-${er.row.id}`}
                      data-start-date={geom.startIso}
                      data-end-date={geom.endIso}
                      style={{
                        left: geom.left,
                        width: geom.width,
                        top: 6,
                        height: ROW_HEIGHT - 12,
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
                        });
                      }}
                      onDoubleClick={() => onOpenRow(er.row.id)}
                      className="group/bar absolute z-10 flex cursor-grab items-center rounded-md border border-blue-500/40 bg-blue-500/15 px-2 text-xs font-medium text-blue-900 shadow-2xs transition-colors hover:bg-blue-500/25 active:cursor-grabbing dark:border-blue-400/40 dark:bg-blue-500/25 dark:text-blue-100"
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
                          });
                        }}
                        title={`Drag to adjust start (${geom.startIso})`}
                        className="absolute top-0 bottom-0 left-0 w-2 cursor-ew-resize rounded-l-md bg-blue-500/0 transition hover:bg-blue-500/60 group-hover/bar:bg-blue-500/35"
                      />

                      <span className="truncate px-1">
                        {er.row.icon && <span className="mr-1">{er.row.icon}</span>}
                        {er.row.title || 'Untitled'}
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
                          });
                        }}
                        title={`Drag to adjust end (${geom.endIso})`}
                        className="absolute top-0 right-0 bottom-0 w-2 cursor-ew-resize rounded-r-md bg-blue-500/0 transition hover:bg-blue-500/60 group-hover/bar:bg-blue-500/35"
                      />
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
