import { useVirtualizer } from '@tanstack/react-virtual';
import { Popover, Select, Tooltip } from '@yesson/ui';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, Inbox, Plus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import {
  formatMonthYear,
  formatShortDate,
  getTodayIso,
  getWeekStartIndex,
  getWeekdayHeaders,
} from '../../../lib/i18n/formatters';
import { useI18n } from '../../../lib/i18n/I18nProvider';
import type { WorkspacePerson } from '../../../types/inbox';
import { formatPropertyValueForSearch } from '../blob-upload';
import {
  type CalendarMode,
  type ClientCollection,
  type ClientCollectionView,
  type ClientPropertyDef,
  type EvaluatedRow,
  getSelectOptions,
  OPTION_COLOR_CLASSES,
} from '../types';
import { allocateWeekLanes } from './calendar-lanes';

export interface CalendarViewProps {
  collection: ClientCollection;
  allCollections?: Readonly<Record<string, ClientCollection>>;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  visibleProperties?: readonly ClientPropertyDef[];
  people?: readonly WorkspacePerson[];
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
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta);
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
): { start: string; end: string } | null {
  if (!datePropId) return null;
  const raw = row.properties[datePropId];
  if (!raw) return null;
  if (typeof raw === 'string') {
    const parsed = parseIsoDate(raw);
    if (!parsed) return null;
    const iso = toIsoDate(parsed);
    return { start: iso, end: iso };
  }
  if (typeof raw === 'object' && raw !== null && 'start' in raw) {
    const obj = raw as { start?: unknown; end?: unknown };
    if (typeof obj.start === 'string') {
      const parsedStart = parseIsoDate(obj.start);
      if (!parsedStart) return null;
      const startIso = toIsoDate(parsedStart);
      const parsedEnd = typeof obj.end === 'string' ? parseIsoDate(obj.end) : null;
      const endIso =
        parsedEnd && toIsoDate(parsedEnd) >= startIso ? toIsoDate(parsedEnd) : startIso;
      return { start: startIso, end: endIso };
    }
  }
  return null;
}

const MAX_VISIBLE_PER_CELL = 3;
const CALENDAR_POPOVER_VIRTUAL_THRESHOLD = 40;

function VirtualizedCalendarPopoverList({
  items,
  maxHeightClass = 'max-h-60',
  renderItem,
}: {
  items: readonly EvaluatedRow[];
  maxHeightClass?: string;
  renderItem: (er: EvaluatedRow) => React.ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const shouldVirtualize = items.length > CALENDAR_POPOVER_VIRTUAL_THRESHOLD;
  const virtualizer = useVirtualizer({
    count: shouldVirtualize ? items.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 34,
    overscan: 6,
    initialRect: { width: 240, height: 240 },
  });

  if (!shouldVirtualize) {
    return (
      <div className={`${maxHeightClass} space-y-1 overflow-y-auto`}>{items.map(renderItem)}</div>
    );
  }

  return (
    <div ref={scrollRef} className={`${maxHeightClass} overflow-y-auto`}>
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((vItem) => {
          const er = items[vItem.index];
          if (!er) return null;
          return (
            <div
              key={er.row.id}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: 34,
                transform: `translateY(${vItem.start}px)`,
              }}
              className="pb-1"
            >
              {renderItem(er)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CalendarView({
  collection,
  allCollections = {},
  view,
  rows,
  visibleProperties = [],
  people = [],
  startOfWeek,
  onUpdateRow,
  onAddRow,
  onUpdateView,
  onOpenRow,
}: CalendarViewProps) {
  const { formatPrefs, locale, timezone, t } = useI18n();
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
  const showWeekends = view.settings.calendarShowWeekends !== false;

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
  const [noDateOpen, setNoDateOpen] = useState(false);
  const [draggingFromNoDate, setDraggingFromNoDate] = useState(false);
  const [overflowDayIso, setOverflowDayIso] = useState<string | null>(null);

  const noDateBtnRef = useRef<HTMLButtonElement | null>(null);
  const overflowBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const todayIso = getTodayIso(timezone);
  const weekStartsOn = getWeekStartIndex(startOfWeek);

  const fullWeekdayLabels = getWeekdayHeaders(locale, startOfWeek, 'short');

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

  const { datedEvents, eventById, rowById, unscheduled } = useMemo(() => {
    const events: Array<{ id: string; start: string; end: string }> = [];
    const evMap = new Map<string, { id: string; start: string; end: string }>();
    const byId = new Map<string, EvaluatedRow>();
    const noDate: EvaluatedRow[] = [];
    for (const er of rows) {
      byId.set(er.row.id, er);
      const range = getRowDateRange(er.row, activeDatePropId);
      if (!range) {
        noDate.push(er);
      } else {
        const ev = { id: er.row.id, start: range.start, end: range.end };
        events.push(ev);
        evMap.set(er.row.id, ev);
      }
    }
    return { datedEvents: events, eventById: evMap, rowById: byId, unscheduled: noDate };
  }, [activeDatePropId, rows]);

  const cardExtraProps = useMemo(
    () => visibleProperties.filter((p) => !p.isPrimary && p.id !== activeDatePropId),
    [visibleProperties, activeDatePropId],
  );

  // Split gridDays into week chunks of 7 and compute multi-day lane segments per week
  // Pre-filter events to the visible grid window and use O(1) eventById Map lookups (PERF-005).
  const weeks = useMemo(() => {
    const gridStartIso = gridDays[0] ? toIsoDate(gridDays[0]) : '';
    const gridEndIso = gridDays[gridDays.length - 1]
      ? toIsoDate(gridDays[gridDays.length - 1]!)
      : '';
    const visibleGridEvents =
      gridStartIso && gridEndIso
        ? datedEvents.filter((ev) => ev.end >= gridStartIso && ev.start <= gridEndIso)
        : datedEvents;

    const out: Array<{
      days: Date[];
      dayIsos: string[];
      segmentsByStartIso: Map<
        string,
        Array<{
          id: string;
          spanCols: number;
          continuesBefore: boolean;
          continuesAfter: boolean;
          laneIndex: number;
          isMultiDay: boolean;
          rangeStart: string;
          rangeEnd: string;
        }>
      >;
      allCoveringByIso: Map<string, EvaluatedRow[]>;
    }> = [];

    for (let i = 0; i < gridDays.length; i += 7) {
      const days = gridDays.slice(i, i + 7);
      const dayIsos = days.map(toIsoDate);
      const weekStartIso = dayIsos[0] ?? '';
      const weekEndIso = dayIsos[dayIsos.length - 1] ?? '';
      const weekEvents = visibleGridEvents.filter(
        (ev) => ev.end >= weekStartIso && ev.start <= weekEndIso,
      );
      const segments = allocateWeekLanes(dayIsos, weekEvents);
      const segmentsByStartIso = new Map<
        string,
        Array<{
          id: string;
          spanCols: number;
          continuesBefore: boolean;
          continuesAfter: boolean;
          laneIndex: number;
          isMultiDay: boolean;
          rangeStart: string;
          rangeEnd: string;
        }>
      >();
      const allCoveringByIso = new Map<string, EvaluatedRow[]>();

      for (const seg of segments) {
        const startIso = dayIsos[seg.startCol]!;
        const ev = eventById.get(seg.id);
        const list = segmentsByStartIso.get(startIso) ?? [];
        list.push({
          id: seg.id,
          spanCols: seg.spanCols,
          continuesBefore: seg.continuesBefore,
          continuesAfter: seg.continuesAfter,
          laneIndex: seg.laneIndex,
          isMultiDay: Boolean(ev && ev.end > ev.start),
          rangeStart: ev?.start ?? startIso,
          rangeEnd: ev?.end ?? startIso,
        });
        segmentsByStartIso.set(startIso, list);

        const er = rowById.get(seg.id);
        if (er) {
          for (let c = seg.startCol; c < seg.startCol + seg.spanCols; c++) {
            const iso = dayIsos[c];
            if (!iso) continue;
            const cov = allCoveringByIso.get(iso) ?? [];
            cov.push(er);
            allCoveringByIso.set(iso, cov);
          }
        }
      }

      out.push({ days, dayIsos, segmentsByStartIso, allCoveringByIso });
    }
    return out;
  }, [gridDays, datedEvents, eventById, rowById]);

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
    if (existing && existing.end > existing.start) {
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
    setDraggingFromNoDate(false);
    setNoDateOpen(false);
  };

  const renderCardBadges = (er: EvaluatedRow) => {
    if (cardExtraProps.length === 0) return null;
    return (
      <div className="mt-0.5 flex flex-wrap items-center gap-1">
        {cardExtraProps.slice(0, 3).map((prop) => {
          if (prop.type === 'select' || prop.type === 'status') {
            const raw = er.row.properties[prop.id];
            const opt = getSelectOptions(prop).find((o) => o.id === raw || o.name === raw);
            if (!opt) return null;
            const cls = OPTION_COLOR_CLASSES[opt.color];
            return (
              <span
                key={prop.id}
                className={`rounded-full px-1.5 py-0 text-[10px] font-medium ${cls.bg} ${cls.text}`}
              >
                {opt.name}
              </span>
            );
          }
          const txt = formatPropertyValueForSearch(
            prop,
            er,
            collection,
            allCollections,
            people,
            formatPrefs,
          );
          if (!txt) return null;
          return (
            <span
              key={prop.id}
              className="truncate max-w-[90px] text-[10px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {txt}
            </span>
          );
        })}
      </div>
    );
  };

  const headerTitle = formatMonthYear(toIsoDate(anchorDate), formatPrefs);

  const visibleWeekdayIndices = fullWeekdayLabels
    .map((label, i) => ({ label, i }))
    .filter(({ i }) => showWeekends || ![0, 6].includes((i + weekStartsOn) % 7));

  const overflowRows = useMemo(() => {
    if (!overflowDayIso) return [];
    for (const w of weeks) {
      const found = w.allCoveringByIso.get(overflowDayIso);
      if (found) return found;
    }
    return [];
  }, [overflowDayIso, weeks]);

  return (
    <div
      data-testid="db-calendar-view"
      data-calendar-mode={calendarMode}
      data-start-of-week={startOfWeek}
      className="flex flex-col"
    >
      {/* Calendar Sub-Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex items-center gap-2">
          <span data-testid="calendar-period-label" className="text-sm font-semibold">
            {headerTitle}
          </span>
          <div
            className="flex items-center rounded-[6px] border"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <Tooltip
              content={
                calendarMode === 'week' ? t('databases.previousWeek') : t('common.previousMonth')
              }
              side="top"
            >
              <button
                type="button"
                data-testid="calendar-prev-btn"
                onClick={() => handleShiftPeriod(-1)}
                className="px-1.5 py-1 yesson-hover cursor-pointer"
                aria-label={
                  calendarMode === 'week' ? t('databases.previousWeek') : t('common.previousMonth')
                }
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
            <button
              type="button"
              data-testid="calendar-today-btn"
              onClick={handleJumpToday}
              className="border-x px-2.5 py-1 font-medium yesson-hover cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              {t('common.today')}
            </button>
            <Tooltip
              content={calendarMode === 'week' ? t('common.nextWeek') : t('databases.nextMonth')}
              side="top"
            >
              <button
                type="button"
                data-testid="calendar-next-btn"
                onClick={() => handleShiftPeriod(1)}
                className="px-1.5 py-1 yesson-hover cursor-pointer"
                aria-label={
                  calendarMode === 'week' ? t('common.nextWeek') : t('databases.nextMonth')
                }
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Collapsible No date (N) Header Tray */}
          <button
            ref={noDateBtnRef}
            type="button"
            data-testid="calendar-nodate-toggle"
            onClick={() => setNoDateOpen((v) => !v)}
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2 text-xs font-medium yesson-hover cursor-pointer"
            style={{
              borderColor: 'var(--yesson-border)',
              color: 'var(--yesson-text-muted)',
              backgroundColor: noDateOpen ? 'var(--yesson-bg-active)' : undefined,
            }}
          >
            <Inbox className="h-3.5 w-3.5" />
            <span>{t('databases.noDateCount', { count: unscheduled.length })}</span>
          </button>

          <Popover
            open={noDateOpen}
            onOpenChange={(next) => {
              setNoDateOpen(next);
              if (!next) setDraggingFromNoDate(false);
            }}
            anchorRef={noDateBtnRef}
            side="bottom"
            align="end"
            data-testid="calendar-nodate-popover"
            ariaLabel={t('databases.unscheduledItems')}
            className={`w-[260px] p-2 transition-opacity ${
              draggingFromNoDate ? 'pointer-events-none opacity-0' : ''
            }`}
          >
            <div
              className="mb-1.5 text-[11px] font-semibold"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('databases.noDateCountDragOntoA', { count: unscheduled.length })}
            </div>
            {unscheduled.length === 0 ? (
              <div
                className="py-3 text-center text-xs"
                style={{ color: 'var(--yesson-text-faint)' }}
              >
                {t('databases.allItemsAreScheduled')}
              </div>
            ) : (
              <VirtualizedCalendarPopoverList
                items={unscheduled}
                renderItem={(er) => (
                  <button
                    key={er.row.id}
                    type="button"
                    data-testid={`calendar-nodate-item-${er.row.id}`}
                    draggable
                    onDragStart={(e) => {
                      setDraggedRowId(er.row.id);
                      e.dataTransfer.setData('text/plain', er.row.id);
                      // Keep dragged node mounted during drag; visually hide popover via rAF (BUG-020)
                      window.requestAnimationFrame(() => setDraggingFromNoDate(true));
                    }}
                    onDragEnd={() => {
                      setDraggedRowId(null);
                      setDragOverDate(null);
                      setDraggingFromNoDate(false);
                      setNoDateOpen(false);
                    }}
                    onClick={() => {
                      setNoDateOpen(false);
                      onOpenRow(er.row.id);
                    }}
                    className="flex w-full items-center gap-1.5 rounded-[6px] border px-2 py-1.5 text-left text-xs yesson-hover cursor-grab"
                    style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-text)' }}
                  >
                    {er.row.icon && <span>{er.row.icon}</span>}
                    <span className="truncate">{er.row.title || t('common.untitled')}</span>
                  </button>
                )}
              />
            )}
          </Popover>

          {/* Date Property Selector (@yesson/ui Select) */}
          {dateProps.length > 0 && (
            <div
              className="inline-flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <CalendarIcon className="h-3 w-3" />
              <Select
                data-testid="calendar-date-prop-select"
                ariaLabel={t('databases.calendarDateProperty')}
                value={activeDatePropId ?? ''}
                onValueChange={(val) =>
                  onUpdateView((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, calendarDatePropertyId: val || null },
                  }))
                }
                options={dateProps.map((p) => ({ value: p.id, label: p.name }))}
                className="h-7"
              />
            </div>
          )}

          {/* Month / Week Switch */}
          <div
            className="inline-flex rounded-[6px] border p-0.5"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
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
                className="rounded-[5px] px-2 py-0.5 text-[11px] font-medium capitalize cursor-pointer"
                style={{
                  backgroundColor: calendarMode === m ? 'var(--yesson-bg-active)' : undefined,
                  color: calendarMode === m ? 'var(--yesson-text)' : 'var(--yesson-text-muted)',
                }}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
      </div>

      {!activeDatePropId ? (
        <div className="p-8 text-center text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
          {t('databases.addADatePropertyToThis')}
        </div>
      ) : (
        <>
          {/* Weekday Headers */}
          <div
            data-testid="calendar-weekday-headers"
            className={`grid border-b text-center text-[11px] font-semibold ${
              showWeekends ? 'grid-cols-7' : 'grid-cols-5'
            }`}
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            {visibleWeekdayIndices.map(({ label }) => (
              <div key={label} className="py-1.5">
                {label}
              </div>
            ))}
          </div>

          {/* Calendar Week Rows */}
          <div
            className="divide-y divide-[var(--yesson-border)]"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            {weeks.map((week, wIdx) => (
              <div
                key={`week-${wIdx}`}
                className={`grid divide-x divide-[var(--yesson-border)] ${showWeekends ? 'grid-cols-7' : 'grid-cols-5'}`}
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                {visibleWeekdayIndices.map(({ i: colIdx }) => {
                  const day = week.days[colIdx]!;
                  const iso = toIsoDate(day);
                  const isCurrentMonth = day.getMonth() === anchorDate.getMonth();
                  const isToday = iso === todayIso;
                  const isOver = dragOverDate === iso;
                  const cellSegments = week.segmentsByStartIso.get(iso) ?? [];
                  const visibleSegments = cellSegments.slice(0, MAX_VISIBLE_PER_CELL);
                  const hiddenCount = Math.max(0, cellSegments.length - MAX_VISIBLE_PER_CELL);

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
                      className={`group/cell relative flex flex-col p-1.5 transition-colors ${
                        calendarMode === 'week' ? 'min-h-[220px]' : 'min-h-[164px]'
                      }`}
                      style={{
                        borderColor: 'var(--yesson-border)',
                        backgroundColor: isOver
                          ? 'var(--yesson-accent-subtle)'
                          : !isCurrentMonth && calendarMode === 'month'
                            ? 'var(--yesson-bg-subtle)'
                            : 'var(--yesson-bg)',
                      }}
                    >
                      {/* Day Number (Red Circle on Today) + Quick Add + */}
                      <div className="mb-1 flex items-center justify-between">
                        <Tooltip content={t('databases.addItemOnIso', { iso })} side="top">
                          <button
                            type="button"
                            data-testid={`calendar-add-${iso}`}
                            onClick={() => onAddRow({ [activeDatePropId]: { start: iso } })}
                            aria-label={t('databases.addItemOnIso', { iso })}
                            className="rounded p-0.5 opacity-0 transition yesson-hover group-hover/cell:opacity-100 focus:opacity-100 cursor-pointer"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </Tooltip>
                        <span
                          data-testid={isToday ? 'calendar-today-badge' : undefined}
                          className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 text-[11px] font-medium"
                          style={
                            isToday
                              ? {
                                  backgroundColor: 'var(--yesson-danger)',
                                  color: 'var(--yesson-bg)',
                                }
                              : {
                                  color:
                                    isCurrentMonth || calendarMode === 'week'
                                      ? 'var(--yesson-text)'
                                      : 'var(--yesson-text-faint)',
                                }
                          }
                        >
                          {day.getDate() === 1
                            ? formatShortDate(toIsoDate(day), formatPrefs)
                            : day.getDate()}
                        </span>
                      </div>

                      {/* Event Cards (Multi-day spanning bars + single-day cards) */}
                      <div className="flex flex-col gap-1">
                        {visibleSegments.map((seg, segIdx) => {
                          const er = rowById.get(seg.id);
                          if (!er) return null;
                          const isSpanning = seg.spanCols > 1;
                          const isOtherDuringDrag =
                            draggedRowId !== null && draggedRowId !== er.row.id;
                          const laneGapOffset = Math.max(0, seg.laneIndex - segIdx);
                          return (
                            <div
                              key={`${seg.id}-${iso}`}
                              draggable
                              data-testid={
                                !seg.continuesBefore
                                  ? `calendar-card-${er.row.id}`
                                  : `calendar-card-cont-${er.row.id}-${iso}`
                              }
                              data-date={iso}
                              data-date-span={
                                seg.isMultiDay ? `${seg.rangeStart}..${seg.rangeEnd}` : undefined
                              }
                              data-span-cols={seg.spanCols}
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
                              className={`cursor-grab rounded-[5px] border px-1.5 text-[11px] font-medium shadow-2xs transition active:cursor-grabbing ${
                                seg.isMultiDay ? 'h-[20px] py-0 leading-[18px]' : 'py-1'
                              } ${isSpanning ? 'relative z-10' : ''} ${
                                isOtherDuringDrag ? 'pointer-events-none' : ''
                              }`}
                              style={{
                                marginTop: laneGapOffset > 0 ? laneGapOffset * 22 : undefined,
                                width: isSpanning
                                  ? `calc(${seg.spanCols * 100}% + ${(seg.spanCols - 1) * 13}px)`
                                  : '100%',
                                backgroundColor: seg.isMultiDay
                                  ? 'var(--yesson-accent-subtle)'
                                  : 'var(--yesson-bg-elevated)',
                                borderColor: seg.isMultiDay
                                  ? 'rgba(35, 131, 226, 0.35)'
                                  : 'var(--yesson-border)',
                                color: 'var(--yesson-text)',
                              }}
                            >
                              <div className="flex items-center gap-1 truncate">
                                {seg.continuesBefore && (
                                  <span className="text-[10px] opacity-60">←</span>
                                )}
                                {er.row.icon && <span>{er.row.icon}</span>}
                                <span className="truncate">
                                  {er.row.title || t('common.untitled')}
                                </span>
                                {seg.continuesAfter && (
                                  <span className="ml-auto text-[10px] opacity-60">→</span>
                                )}
                              </div>
                              {!seg.isMultiDay && renderCardBadges(er)}
                            </div>
                          );
                        })}

                        {hiddenCount > 0 && (
                          <button
                            ref={(el) => {
                              overflowBtnRefs.current[iso] = el;
                            }}
                            type="button"
                            data-testid={`calendar-more-${iso}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOverflowDayIso((prev) => (prev === iso ? null : iso));
                            }}
                            className="rounded px-1.5 py-0.5 text-left text-[11px] font-medium yesson-hover cursor-pointer"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            {t('databases.hiddenCountMore', { hiddenCount })}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          {/* +N more day overflow popover */}
          {overflowDayIso && (
            <Popover
              open={true}
              onOpenChange={(next) => {
                if (!next) setOverflowDayIso(null);
              }}
              anchorRef={{ current: overflowBtnRefs.current[overflowDayIso] ?? null }}
              side="bottom"
              align="start"
              data-testid="calendar-overflow-popover"
              className="w-[240px] p-2 space-y-1"
            >
              <div
                className="mb-1 text-[11px] font-semibold"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {overflowDayIso}
              </div>
              <VirtualizedCalendarPopoverList
                items={overflowRows}
                renderItem={(er) => (
                  <button
                    key={er.row.id}
                    type="button"
                    onClick={() => {
                      setOverflowDayIso(null);
                      onOpenRow(er.row.id);
                    }}
                    className="flex w-full items-center gap-1.5 rounded-[5px] px-2 py-1 text-left text-xs yesson-hover cursor-pointer"
                  >
                    {er.row.icon && <span>{er.row.icon}</span>}
                    <span className="truncate">{er.row.title || t('common.untitled')}</span>
                  </button>
                )}
              />
            </Popover>
          )}
        </>
      )}
    </div>
  );
}
