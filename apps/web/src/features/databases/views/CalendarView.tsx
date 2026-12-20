import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  CalendarMode,
  ClientCollection,
  ClientCollectionView,
  EvaluatedRow,
} from '../types';

export interface CalendarViewProps {
  collection: ClientCollection;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  startOfWeek: 'monday' | 'sunday';
  onUpdateRow: (
    rowId: string,
    patch: { title?: string; properties?: Record<string, unknown> },
  ) => void;
  onAddRow: (initialProperties?: Record<string, unknown>) => void;
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onOpenRow: (rowId: string) => void;
}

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
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta);
  return next;
}

function diffDays(startIso: string, endIso: string): number {
  const a = parseIsoDate(startIso);
  const b = parseIsoDate(endIso);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

function getRowDateRange(
  row: EvaluatedRow['row'],
  datePropId: string | null,
): { start: string; end?: string } | null {
  if (!datePropId) return null;
  const raw = row.properties[datePropId];
  if (!raw) return null;
  if (typeof raw === 'string') {
    const parsed = parseIsoDate(raw);
    return parsed ? { start: toIsoDate(parsed) } : null;
  }
  if (typeof raw === 'object' && raw !== null && 'start' in raw) {
    const obj = raw as { start?: unknown; end?: unknown };
    if (typeof obj.start === 'string') {
      const parsedStart = parseIsoDate(obj.start);
      if (!parsedStart) return null;
      const parsedEnd = typeof obj.end === 'string' ? parseIsoDate(obj.end) : null;
      return {
        start: toIsoDate(parsedStart),
        ...(parsedEnd ? { end: toIsoDate(parsedEnd) } : {}),
      };
    }
  }
  return null;
}

export function CalendarView({
  collection,
  view,
  rows,
  startOfWeek,
  onUpdateRow,
  onAddRow,
  onUpdateView,
  onOpenRow,
}: CalendarViewProps) {
  const dateProps = useMemo(
    () => collection.properties.filter((p) => p.type === 'date'),
    [collection.properties],
  );
  const activeDatePropId =
    view.settings.calendarDatePropertyId &&
    dateProps.some((p) => p.id === view.settings.calendarDatePropertyId)
      ? view.settings.calendarDatePropertyId
      : (dateProps[0]?.id ?? null);

  const calendarMode: CalendarMode = view.settings.calendarMode ?? 'month';

  // Anchor defaults to first dated row's month or today so sample items are immediately visible
  const [anchorDate, setAnchorDate] = useState<Date>(() => {
    for (const er of rows) {
      const range = getRowDateRange(er.row, activeDatePropId);
      if (range) {
        const parsed = parseIsoDate(range.start);
        if (parsed) return parsed;
      }
    }
    return new Date();
  });

  const [draggedRowId, setDraggedRowId] = useState<string | null>(null);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);

  const todayIso = toIsoDate(new Date());
  const weekStartsOn = startOfWeek === 'sunday' ? 0 : 1;

  const weekdayLabels =
    startOfWeek === 'sunday'
      ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
      : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  const gridDays = useMemo(() => {
    if (calendarMode === 'week') {
      const dow = anchorDate.getDay();
      const offset = (dow - weekStartsOn + 7) % 7;
      const weekStart = addDays(anchorDate, -offset);
      return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    }
    const firstOfMonth = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
    const dow = firstOfMonth.getDay();
    const leading = (dow - weekStartsOn + 7) % 7;
    const gridStart = addDays(firstOfMonth, -leading);
    return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  }, [anchorDate, calendarMode, weekStartsOn]);

  const rowsByDate = useMemo(() => {
    const map = new Map<string, EvaluatedRow[]>();
    const unscheduled: EvaluatedRow[] = [];
    for (const er of rows) {
      const range = getRowDateRange(er.row, activeDatePropId);
      if (!range) {
        unscheduled.push(er);
        continue;
      }
      const list = map.get(range.start) ?? [];
      list.push(er);
      map.set(range.start, list);
    }
    return { map, unscheduled };
  }, [activeDatePropId, rows]);

  const handleShiftPeriod = (delta: -1 | 1) => {
    setAnchorDate((prev) =>
      calendarMode === 'week'
        ? addDays(prev, delta * 7)
        : new Date(prev.getFullYear(), prev.getMonth() + delta, 1),
    );
  };

  const handleJumpToday = () => {
    setAnchorDate(new Date());
  };

  const handleDropOnDay = (targetIso: string, transferRowId?: string) => {
    const resolvedRowId = draggedRowId || transferRowId || null;
    if (!resolvedRowId || !activeDatePropId) return;
    const targetRow = rows.find((r) => r.row.id === resolvedRowId)?.row;
    if (!targetRow) return;
    const existing = getRowDateRange(targetRow, activeDatePropId);
    const nextVal: { start: string; end?: string } = { start: targetIso };
    if (existing?.end) {
      const span = diffDays(existing.start, existing.end);
      const targetDate = parseIsoDate(targetIso);
      if (targetDate && span >= 0) {
        nextVal.end = toIsoDate(addDays(targetDate, span));
      }
    }
    onUpdateRow(resolvedRowId, {
      properties: { [activeDatePropId]: nextVal },
    });
    setDraggedRowId(null);
    setDragOverDate(null);
  };

  const headerTitle = anchorDate.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  return (
    <div
      data-testid="db-calendar-view"
      data-calendar-mode={calendarMode}
      data-start-of-week={startOfWeek}
      className="flex flex-col"
    >
      {/* Calendar Sub-Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 px-3 py-2 text-xs dark:border-neutral-800">
        <div className="flex items-center gap-2">
          <span data-testid="calendar-period-label" className="text-sm font-semibold">
            {headerTitle}
          </span>
          <div className="flex items-center rounded-md border border-neutral-200 dark:border-neutral-700">
            <button
              type="button"
              data-testid="calendar-prev-btn"
              onClick={() => handleShiftPeriod(-1)}
              className="px-1.5 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              title={calendarMode === 'week' ? 'Previous week' : 'Previous month'}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="calendar-today-btn"
              onClick={handleJumpToday}
              className="border-x border-neutral-200 px-2.5 py-1 font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
            >
              Today
            </button>
            <button
              type="button"
              data-testid="calendar-next-btn"
              onClick={() => handleShiftPeriod(1)}
              className="px-1.5 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              title={calendarMode === 'week' ? 'Next week' : 'Next month'}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Date Property Selector */}
          {dateProps.length > 0 && (
            <label className="inline-flex items-center gap-1 text-[11px] text-neutral-500">
              <CalendarIcon className="h-3 w-3" />
              <span>By:</span>
              <select
                data-testid="calendar-date-prop-select"
                value={activeDatePropId ?? ''}
                onChange={(e) =>
                  onUpdateView((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, calendarDatePropertyId: e.target.value || null },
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

          {/* Month / Week Switch */}
          <div className="inline-flex rounded-md border border-neutral-200 p-0.5 dark:border-neutral-700">
            {(['month', 'week'] as const).map((m) => (
              <button
                key={m}
                type="button"
                data-testid={`calendar-mode-${m}`}
                onClick={() =>
                  onUpdateView((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, calendarMode: m },
                  }))
                }
                className={`rounded px-2 py-0.5 text-[11px] font-medium capitalize ${
                  calendarMode === m
                    ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                    : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
      </div>

      {!activeDatePropId ? (
        <div className="p-8 text-center text-xs text-neutral-500">
          Add a Date property to this database to plot items on the calendar.
        </div>
      ) : (
        <>
          {/* Weekday Headers */}
          <div
            data-testid="calendar-weekday-headers"
            className="grid grid-cols-7 border-b border-neutral-200 bg-neutral-50/70 text-center text-[11px] font-semibold text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900/50"
          >
            {weekdayLabels.map((lbl) => (
              <div key={lbl} className="py-1.5">
                {lbl}
              </div>
            ))}
          </div>

          {/* Calendar Grid */}
          <div className="grid grid-cols-7 divide-x divide-y divide-neutral-200 dark:divide-neutral-800">
            {gridDays.map((day) => {
              const iso = toIsoDate(day);
              const isCurrentMonth = day.getMonth() === anchorDate.getMonth();
              const isToday = iso === todayIso;
              const isOver = dragOverDate === iso;
              const dayRows = rowsByDate.map.get(iso) ?? [];

              return (
                <div
                  key={iso}
                  data-testid={`calendar-cell-${iso}`}
                  data-date={iso}
                  data-is-today={isToday ? 'true' : 'false'}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverDate !== iso) setDragOverDate(iso);
                  }}
                  onDragLeave={() => {
                    if (dragOverDate === iso) setDragOverDate(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleDropOnDay(iso, e.dataTransfer.getData('text/plain'));
                  }}
                  className={`group/cell flex flex-col p-1.5 transition-colors ${
                    calendarMode === 'week' ? 'min-h-[220px]' : 'min-h-[104px]'
                  } ${
                    isOver
                      ? 'bg-blue-500/15 ring-1 ring-inset ring-blue-500'
                      : !isCurrentMonth && calendarMode === 'month'
                        ? 'bg-neutral-50/60 text-neutral-400 dark:bg-neutral-950/60 dark:text-neutral-600'
                        : 'bg-white dark:bg-neutral-950'
                  }`}
                >
                  {/* Day Number + Quick Add `+` Button */}
                  <div className="mb-1 flex items-center justify-between">
                    <button
                      type="button"
                      data-testid={`calendar-add-${iso}`}
                      onClick={() =>
                        onAddRow({
                          [activeDatePropId]: { start: iso },
                        })
                      }
                      title={`Add item on ${iso}`}
                      className="rounded p-0.5 text-neutral-400 opacity-0 transition hover:bg-neutral-200 hover:text-neutral-800 group-hover/cell:opacity-100 focus:opacity-100 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                    <span
                      className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 text-[11px] font-medium ${
                        isToday
                          ? 'bg-red-500 text-white'
                          : isCurrentMonth || calendarMode === 'week'
                            ? 'text-neutral-700 dark:text-neutral-300'
                            : 'text-neutral-400 dark:text-neutral-600'
                      }`}
                    >
                      {day.getDate() === 1
                        ? day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                        : day.getDate()}
                    </span>
                  </div>

                  {/* Day Event Cards */}
                  <div className="flex flex-col gap-1">
                    {dayRows.map((er) => (
                      <div
                        key={er.row.id}
                        draggable
                        data-testid={`calendar-card-${er.row.id}`}
                        data-date={iso}
                        onDragStart={(e) => {
                          e.stopPropagation();
                          setDraggedRowId(er.row.id);
                          e.dataTransfer.setData('text/plain', er.row.id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragEnd={() => {
                          setDraggedRowId(null);
                          setDragOverDate(null);
                        }}
                        onClick={() => onOpenRow(er.row.id)}
                        className="cursor-grab truncate rounded border border-neutral-200 bg-white px-1.5 py-1 text-[11px] font-medium text-neutral-800 shadow-2xs transition hover:border-blue-400 hover:bg-blue-50/40 active:cursor-grabbing dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:border-blue-500"
                      >
                        {er.row.icon && <span className="mr-1">{er.row.icon}</span>}
                        <span>{er.row.title || 'Untitled'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Unscheduled Pill Bar */}
          {rowsByDate.unscheduled.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-neutral-200 bg-neutral-50/50 px-3 py-2 text-[11px] dark:border-neutral-800 dark:bg-neutral-900/40">
              <span className="font-medium text-neutral-500">
                No date ({rowsByDate.unscheduled.length}):
              </span>
              {rowsByDate.unscheduled.map((er) => (
                <button
                  key={er.row.id}
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    setDraggedRowId(er.row.id);
                    e.dataTransfer.setData('text/plain', er.row.id);
                  }}
                  onClick={() => onOpenRow(er.row.id)}
                  className="rounded border border-neutral-200 bg-white px-2 py-0.5 text-neutral-700 hover:border-blue-400 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300"
                >
                  {er.row.icon && <span className="mr-1">{er.row.icon}</span>}
                  {er.row.title || 'Untitled'}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
