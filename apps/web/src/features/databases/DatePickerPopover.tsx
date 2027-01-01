import { Popover, Select, Switch } from '@yesson/ui';
import { Calendar, ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import { type RefObject, useEffect, useMemo, useState } from 'react';
import {
  formatMonthYear,
  getLeadingBlankDays,
  getTodayIso,
  getWeekdayHeaders,
} from '../../lib/i18n/formatters';
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { DatePropertyValue } from './types';

export interface DatePickerPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  value: DatePropertyValue | null;
  /** Defaults to the user's "Start week on Monday" preference. */
  startOfWeek?: 'monday' | 'sunday' | undefined;
  onChange: (next: DatePropertyValue | null) => void;
  'data-testid'?: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toIsoDate(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

function splitIso(iso: string | null | undefined): { date: string; time: string } {
  if (!iso) return { date: '', time: '09:00' };
  const date = iso.slice(0, 10);
  const time = iso.includes('T') && iso.length >= 16 ? iso.slice(11, 16) : '09:00';
  return { date, time };
}

function combineIso(date: string, time: string, includeTime: boolean): string {
  if (!date) return '';
  return includeTime ? `${date}T${time || '09:00'}` : date;
}

export function DatePickerPopover({
  open,
  onOpenChange,
  anchorRef,
  value,
  startOfWeek: startOfWeekProp,
  onChange,
  'data-testid': testId = 'date-picker-popover',
}: DatePickerPopoverProps) {
  const {
    formatPrefs,
    locale,
    startOfWeek: preferredStartOfWeek,
    timezone: userTimezone,
    t,
  } = useI18n();
  const startOfWeek = startOfWeekProp ?? preferredStartOfWeek;
  const todayIso = getTodayIso(userTimezone);
  const parsedStart = splitIso(value?.start);
  const parsedEnd = splitIso(value?.end);

  const [startDate, setStartDate] = useState(parsedStart.date);
  const [startTime, setStartTime] = useState(parsedStart.time);
  const [endDate, setEndDate] = useState(parsedEnd.date);
  const [endTime, setEndTime] = useState(parsedEnd.time);
  const [hasEndDate, setHasEndDate] = useState(Boolean(value?.end));
  const [includeTime, setIncludeTime] = useState(Boolean(value?.includeTime));
  const [format, setFormat] = useState<NonNullable<DatePropertyValue['format']>>(
    value?.format ?? 'full',
  );
  const [timezone, setTimezone] = useState(
    value?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC',
  );
  const [remind, setRemind] = useState<NonNullable<DatePropertyValue['remind']>>(
    value?.remind ?? 'none',
  );

  const initialAnchor = parsedStart.date || todayIso;
  const [viewYear, setViewYear] = useState(() => Number(initialAnchor.slice(0, 4)) || 2026);
  const [viewMonth, setViewMonth] = useState(() => (Number(initialAnchor.slice(5, 7)) || 1) - 1);

  useEffect(() => {
    if (!open) return;
    const s = splitIso(value?.start);
    const e = splitIso(value?.end);
    setStartDate(s.date);
    setStartTime(s.time);
    setEndDate(e.date);
    setEndTime(e.time);
    setHasEndDate(Boolean(value?.end));
    setIncludeTime(Boolean(value?.includeTime));
    setFormat(value?.format ?? 'full');
    setTimezone(value?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC');
    setRemind(value?.remind ?? 'none');
    const anchor = s.date || todayIso;
    setViewYear(Number(anchor.slice(0, 4)) || new Date().getFullYear());
    setViewMonth((Number(anchor.slice(5, 7)) || 1) - 1);
  }, [open, value, todayIso]);

  const emit = (
    overrides?: Partial<{
      startDate: string;
      startTime: string;
      endDate: string;
      endTime: string;
      hasEndDate: boolean;
      includeTime: boolean;
      format: NonNullable<DatePropertyValue['format']>;
      timezone: string;
      remind: NonNullable<DatePropertyValue['remind']>;
    }>,
  ) => {
    const sDate = overrides?.startDate ?? startDate;
    const sTime = overrides?.startTime ?? startTime;
    const eDate = overrides?.endDate ?? endDate;
    const eTime = overrides?.endTime ?? endTime;
    const useEnd = overrides?.hasEndDate ?? hasEndDate;
    const useTime = overrides?.includeTime ?? includeTime;
    const nextFormat = overrides?.format ?? format;
    const nextTz = overrides?.timezone ?? timezone;
    const nextRemind = overrides?.remind ?? remind;

    if (!sDate) {
      onChange(null);
      return;
    }
    const normalizedEnd =
      useEnd && eDate && eDate >= sDate ? combineIso(eDate, eTime, useTime) : null;
    onChange({
      start: combineIso(sDate, sTime, useTime),
      end: normalizedEnd,
      includeTime: useTime,
      format: nextFormat,
      timezone: nextTz,
      remind: nextRemind,
    });
  };

  const weekdayLabels = getWeekdayHeaders(locale, startOfWeek, 'compact');

  const calendarCells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const rawDow = firstDay.getDay(); // 0=Sun..6=Sat
    const leadingBlanks = getLeadingBlankDays(rawDow, startOfWeek);

    const cells: Array<{ iso: string; day: number; inMonth: boolean }> = [];
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();
    for (let i = leadingBlanks - 1; i >= 0; i--) {
      const d = prevMonthDays - i;
      const pm = viewMonth === 0 ? 11 : viewMonth - 1;
      const py = viewMonth === 0 ? viewYear - 1 : viewYear;
      cells.push({ iso: toIsoDate(py, pm, d), day: d, inMonth: false });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ iso: toIsoDate(viewYear, viewMonth, d), day: d, inMonth: true });
    }
    let nextDay = 1;
    while (cells.length % 7 !== 0) {
      const nm = viewMonth === 11 ? 0 : viewMonth + 1;
      const ny = viewMonth === 11 ? viewYear + 1 : viewYear;
      cells.push({ iso: toIsoDate(ny, nm, nextDay), day: nextDay, inMonth: false });
      nextDay++;
    }
    return cells;
  }, [viewYear, viewMonth, startOfWeek]);

  const monthTitle = formatMonthYear(toIsoDate(viewYear, viewMonth, 1), formatPrefs);

  const handleDayClick = (iso: string) => {
    if (!hasEndDate) {
      setStartDate(iso);
      emit({ startDate: iso });
      return;
    }
    // If no range yet, or a multi-day range is already chosen, or user clicks before startDate:
    // begin a fresh range anchored at the newly clicked date.
    if (!startDate || (endDate && endDate !== startDate) || iso < startDate) {
      setStartDate(iso);
      setEndDate(iso);
      emit({ startDate: iso, endDate: iso });
    } else {
      setEndDate(iso);
      emit({ endDate: iso });
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorRef={anchorRef}
      side="bottom"
      align="start"
      data-testid={testId}
      ariaLabel={t('databases.datePicker')}
      className="w-[284px] p-2.5 overflow-y-auto"
    >
      {/* Top date/time inputs */}
      <div className="space-y-1.5 pb-2 border-b" style={{ borderColor: 'var(--yesson-border)' }}>
        <div className="flex items-center gap-1.5">
          <input
            type="date"
            data-testid="date-picker-start-input"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              emit({ startDate: e.target.value });
            }}
            className="h-7 flex-1 rounded-[6px] border px-2 text-xs focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
            style={{
              backgroundColor: 'var(--yesson-bg)',
              borderColor: 'var(--yesson-border-strong)',
              color: 'var(--yesson-text)',
            }}
          />
          {includeTime && (
            <input
              type="time"
              data-testid="date-picker-start-time"
              value={startTime}
              onChange={(e) => {
                setStartTime(e.target.value);
                emit({ startTime: e.target.value });
              }}
              className="h-7 w-[92px] rounded-[6px] border px-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border-strong)',
                color: 'var(--yesson-text)',
              }}
            />
          )}
        </div>

        {hasEndDate && (
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              data-testid="date-picker-end-input"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                emit({ endDate: e.target.value });
              }}
              className="h-7 flex-1 rounded-[6px] border px-2 text-xs focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border-strong)',
                color: 'var(--yesson-text)',
              }}
            />
            {includeTime && (
              <input
                type="time"
                data-testid="date-picker-end-time"
                value={endTime}
                onChange={(e) => {
                  setEndTime(e.target.value);
                  emit({ endTime: e.target.value });
                }}
                className="h-7 w-[92px] rounded-[6px] border px-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-[#2383e2]"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border-strong)',
                  color: 'var(--yesson-text)',
                }}
              />
            )}
          </div>
        )}
      </div>

      {/* Month calendar grid */}
      <div className="py-2 border-b" style={{ borderColor: 'var(--yesson-border)' }}>
        <div className="mb-1.5 flex items-center justify-between px-1">
          <span className="text-xs font-medium">{monthTitle}</span>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => {
                setViewYear(Number(todayIso.slice(0, 4)));
                setViewMonth(Number(todayIso.slice(5, 7)) - 1);
              }}
              className="rounded px-1.5 py-0.5 text-[11px] yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('common.today')}
            </button>
            <button
              type="button"
              aria-label={t('common.previousMonth')}
              onClick={() => {
                if (viewMonth === 0) {
                  setViewYear((y) => y - 1);
                  setViewMonth(11);
                } else {
                  setViewMonth((m) => m - 1);
                }
              }}
              className="rounded p-1 yesson-hover cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label={t('databases.operator.next_month')}
              onClick={() => {
                if (viewMonth === 11) {
                  setViewYear((y) => y + 1);
                  setViewMonth(0);
                } else {
                  setViewMonth((m) => m + 1);
                }
              }}
              className="rounded p-1 yesson-hover cursor-pointer"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div
          className="grid grid-cols-7 gap-0.5 text-center text-[10px] font-medium mb-1"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          {weekdayLabels.map((w) => (
            <div key={w} className="py-0.5">
              {w}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-0.5 text-center">
          {calendarCells.map((cell) => {
            const isStart = startDate === cell.iso;
            const isEnd = hasEndDate && endDate === cell.iso;
            const inRange =
              hasEndDate && startDate && endDate && cell.iso > startDate && cell.iso < endDate;
            const isToday = cell.iso === todayIso;
            return (
              <button
                key={cell.iso}
                type="button"
                data-testid={`date-picker-day-${cell.iso}`}
                onClick={() => handleDayClick(cell.iso)}
                className="relative flex h-7 w-full items-center justify-center rounded-[5px] text-xs transition-colors cursor-pointer"
                style={{
                  backgroundColor:
                    isStart || isEnd
                      ? 'var(--yesson-accent-bg)'
                      : inRange
                        ? 'var(--yesson-accent-subtle)'
                        : undefined,
                  color:
                    isStart || isEnd
                      ? 'var(--yesson-accent-fg)'
                      : !cell.inMonth
                        ? 'var(--yesson-text-faint)'
                        : isToday
                          ? '#eb5757'
                          : 'var(--yesson-text)',
                  fontWeight: isStart || isEnd || isToday ? 600 : 400,
                }}
              >
                {cell.day}
              </button>
            );
          })}
        </div>
      </div>

      {/* Options: End date, Include time, Date format & timezone, Remind, Clear */}
      <div className="space-y-2 pt-2">
        <div className="flex items-center justify-between text-xs">
          <span>{t('databases.endDate')}</span>
          <Switch
            data-testid="date-picker-end-toggle"
            ariaLabel={t('databases.endDate')}
            checked={hasEndDate}
            onCheckedChange={(checked) => {
              setHasEndDate(checked);
              const nextEnd = checked ? endDate || startDate || todayIso : '';
              if (checked && !endDate) setEndDate(nextEnd);
              emit({ hasEndDate: checked, endDate: nextEnd });
            }}
          />
        </div>

        <div className="flex items-center justify-between text-xs">
          <span>{t('databases.includeTime')}</span>
          <Switch
            data-testid="date-picker-time-toggle"
            ariaLabel={t('databases.includeTime')}
            checked={includeTime}
            onCheckedChange={(checked) => {
              setIncludeTime(checked);
              emit({ includeTime: checked });
            }}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="truncate" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('databases.dateFormat')}
          </span>
          <Select
            data-testid="date-picker-format-select"
            ariaLabel={t('databases.dateFormat')}
            value={format}
            onValueChange={(next) => {
              const typed = next as NonNullable<DatePropertyValue['format']>;
              setFormat(typed);
              emit({ format: typed });
            }}
            options={[
              { value: 'full', label: t('databases.fullDate') },
              { value: 'mdy', label: t('databases.monthDayYear') },
              { value: 'dmy', label: t('databases.dayMonthYear') },
              { value: 'ymd', label: t('databases.yearMonthDay') },
              { value: 'relative', label: t('databases.operator.relative') },
            ]}
            className="h-6 text-[11px]"
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="truncate" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('databases.timezone')}
          </span>
          <Select
            data-testid="date-picker-tz-select"
            ariaLabel={t('databases.timezone')}
            value={timezone}
            onValueChange={(next) => {
              setTimezone(next);
              emit({ timezone: next });
            }}
            options={[
              { value: timezone, label: timezone },
              ...(timezone !== 'UTC' ? [{ value: 'UTC', label: 'UTC' }] : []),
              ...(timezone !== 'America/New_York'
                ? [{ value: 'America/New_York', label: 'America/New_York' }]
                : []),
              ...(timezone !== 'Europe/London'
                ? [{ value: 'Europe/London', label: 'Europe/London' }]
                : []),
              ...(timezone !== 'Asia/Ho_Chi_Minh'
                ? [{ value: 'Asia/Ho_Chi_Minh', label: 'Asia/Ho_Chi_Minh' }]
                : []),
              ...(timezone !== 'Asia/Tokyo' ? [{ value: 'Asia/Tokyo', label: 'Asia/Tokyo' }] : []),
            ]}
            className="h-6 max-w-[148px] text-[11px]"
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          <span
            className="flex items-center gap-1 truncate"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <Calendar className="h-3 w-3" />
            {t('common.remind')}
          </span>
          <Select
            data-testid="date-picker-remind-select"
            ariaLabel={t('common.remind')}
            value={remind}
            onValueChange={(next) => {
              const typed = next as NonNullable<DatePropertyValue['remind']>;
              setRemind(typed);
              emit({ remind: typed });
            }}
            options={[
              { value: 'none', label: t('databases.none') },
              { value: 'at_time', label: t('databases.onDay900Am') },
              { value: '1d', label: t('databases.1DayBefore') },
              { value: '2d', label: t('databases.2DaysBefore') },
              { value: '1w', label: t('databases.1WeekBefore') },
            ]}
            className="h-6 text-[11px]"
          />
        </div>

        <div className="pt-1 border-t" style={{ borderColor: 'var(--yesson-border)' }}>
          <button
            type="button"
            data-testid="date-picker-clear-btn"
            onClick={() => {
              setStartDate('');
              setEndDate('');
              onChange(null);
              onOpenChange(false);
            }}
            className="flex w-full items-center gap-1.5 rounded-[6px] px-2 py-1.5 text-xs yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {t('share.clear')}
          </button>
        </div>
      </div>
    </Popover>
  );
}
