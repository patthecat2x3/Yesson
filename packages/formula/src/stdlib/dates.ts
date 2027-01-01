import {
  type FormulaDate,
  type FormulaValue,
  formatFormulaValue,
  isDateValue,
  normalizeNumber,
} from '../types.js';
import { toNumeric } from './math.js';

export interface DateEvalContext {
  readonly now: Date;
  readonly timezone: string;
}

const MONTH_NAMES_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const MONTH_NAMES_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const DAY_NAMES_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const DAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function makeFormulaDate(
  ms: number,
  options: { hasTime?: boolean; end?: string | null; timezone?: string | null } = {},
): FormulaDate {
  const d = new Date(ms);
  const hasTime = options.hasTime ?? true;
  const start = hasTime
    ? d.toISOString()
    : `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  return {
    kind: 'date',
    start,
    ...(options.end !== undefined ? { end: options.end } : {}),
    ...(options.timezone !== undefined ? { timezone: options.timezone } : {}),
    hasTime,
  };
}

function parseDateMs(
  val: FormulaValue,
): { ms: number; hasTime: boolean; dateObj: FormulaDate } | null {
  if (val === null) return null;
  if (isDateValue(val)) {
    const ms = Date.parse(val.start);
    if (Number.isNaN(ms)) return null;
    const hasTime = val.hasTime ?? val.start.includes('T');
    return { ms, hasTime, dateObj: val };
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    if (Number.isNaN(ms)) return null;
    const hasTime = trimmed.includes('T') || /\d{2}:\d{2}/.test(trimmed);
    return {
      ms,
      hasTime,
      dateObj: { kind: 'date', start: trimmed, hasTime },
    };
  }
  return null;
}

interface DateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  weekday: number; // 0 (Sun) - 6 (Sat)
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function getDateParts(ms: number, timezone: string): DateParts {
  const d = new Date(ms);
  if (!timezone || timezone === 'UTC' || timezone === 'Etc/UTC') {
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      weekday: d.getUTCDay(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
    };
  }

  let fmt = dtfCache.get(timezone);
  if (!fmt) {
    try {
      fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });
      dtfCache.set(timezone, fmt);
    } catch {
      return getDateParts(ms, 'UTC');
    }
  }

  const parts = fmt.formatToParts(d);
  let year = d.getUTCFullYear();
  let month = d.getUTCMonth() + 1;
  let day = d.getUTCDate();
  let weekday = d.getUTCDay();
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const p of parts) {
    switch (p.type) {
      case 'year':
        year = Number(p.value);
        break;
      case 'month':
        month = Number(p.value);
        break;
      case 'day':
        day = Number(p.value);
        break;
      case 'weekday': {
        const idx = DAY_NAMES_SHORT.indexOf(p.value as (typeof DAY_NAMES_SHORT)[number]);
        if (idx >= 0) weekday = idx;
        break;
      }
      case 'hour':
        hour = Number(p.value) % 24;
        break;
      case 'minute':
        minute = Number(p.value);
        break;
      case 'second':
        second = Number(p.value);
        break;
    }
  }
  return { year, month, day, weekday, hour, minute, second };
}

function normalizeUnit(unitVal: FormulaValue): string {
  const raw = formatFormulaValue(unitVal).trim().toLowerCase();
  if (raw.endsWith('s')) return raw;
  return `${raw}s`;
}

function addUnitToDate(ms: number, amount: number, unit: string): number | null {
  const d = new Date(ms);
  const intAmount = Math.trunc(amount);
  switch (unit) {
    case 'years': {
      const origDay = d.getUTCDate();
      d.setUTCDate(1);
      d.setUTCFullYear(d.getUTCFullYear() + intAmount);
      const maxDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      d.setUTCDate(Math.min(origDay, maxDay));
      return d.getTime();
    }
    case 'quarters':
      return addUnitToDate(ms, intAmount * 3, 'months');
    case 'months': {
      const origDay = d.getUTCDate();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() + intAmount);
      const maxDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      d.setUTCDate(Math.min(origDay, maxDay));
      return d.getTime();
    }
    case 'weeks':
      return ms + amount * 7 * 86_400_000;
    case 'days':
      return ms + amount * 86_400_000;
    case 'hours':
      return ms + amount * 3_600_000;
    case 'minutes':
      return ms + amount * 60_000;
    case 'seconds':
      return ms + amount * 1_000;
    case 'milliseconds':
      return ms + amount;
    default:
      return null;
  }
}

export function fnNow(ctx: DateEvalContext): FormulaValue {
  return makeFormulaDate(ctx.now.getTime(), { hasTime: true, timezone: ctx.timezone });
}

export function fnToday(ctx: DateEvalContext): FormulaValue {
  const parts = getDateParts(ctx.now.getTime(), ctx.timezone);
  const isoDate = `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
  return {
    kind: 'date',
    start: isoDate,
    hasTime: false,
    timezone: ctx.timezone,
  };
}

export function fnDateAdd(
  dateVal: FormulaValue,
  amountVal: FormulaValue,
  unitVal: FormulaValue,
): FormulaValue {
  const parsed = parseDateMs(dateVal);
  const amount = toNumeric(amountVal);
  if (!parsed || amount === null) return null;
  const unit = normalizeUnit(unitVal);
  const nextStartMs = addUnitToDate(parsed.ms, amount, unit);
  if (nextStartMs === null) return null;

  let nextEnd: string | null | undefined;
  if (parsed.dateObj.end) {
    const endMs = Date.parse(parsed.dateObj.end);
    if (!Number.isNaN(endMs)) {
      const shiftedEnd = addUnitToDate(endMs, amount, unit);
      if (shiftedEnd !== null) {
        nextEnd = makeFormulaDate(shiftedEnd, { hasTime: parsed.hasTime }).start;
      }
    }
  }

  return makeFormulaDate(nextStartMs, {
    hasTime: parsed.hasTime || unit === 'hours' || unit === 'minutes' || unit === 'seconds',
    ...(nextEnd !== undefined ? { end: nextEnd } : {}),
    ...(parsed.dateObj.timezone !== undefined ? { timezone: parsed.dateObj.timezone } : {}),
  });
}

export function fnDateSubtract(
  dateVal: FormulaValue,
  amountVal: FormulaValue,
  unitVal: FormulaValue,
): FormulaValue {
  const amount = toNumeric(amountVal);
  if (amount === null) return null;
  return fnDateAdd(dateVal, -amount, unitVal);
}

/**
 * Notion Formula 2.0 `dateBetween(date1, date2, unit)` computes `date1 - date2` in `unit` (truncated toward 0).
 */
export function fnDateBetween(
  date1Val: FormulaValue,
  date2Val: FormulaValue,
  unitVal: FormulaValue,
): FormulaValue {
  const d1 = parseDateMs(date1Val);
  const d2 = parseDateMs(date2Val);
  if (!d1 || !d2) return null;

  const diffMs = d1.ms - d2.ms;
  const unit = normalizeUnit(unitVal);
  switch (unit) {
    case 'milliseconds':
      return normalizeNumber(Math.trunc(diffMs));
    case 'seconds':
      return normalizeNumber(Math.trunc(diffMs / 1_000));
    case 'minutes':
      return normalizeNumber(Math.trunc(diffMs / 60_000));
    case 'hours':
      return normalizeNumber(Math.trunc(diffMs / 3_600_000));
    case 'days':
      return normalizeNumber(Math.trunc(diffMs / 86_400_000));
    case 'weeks':
      return normalizeNumber(Math.trunc(diffMs / (7 * 86_400_000)));
    case 'months': {
      const a = new Date(d1.ms);
      const b = new Date(d2.ms);
      let months =
        (a.getUTCFullYear() - b.getUTCFullYear()) * 12 + (a.getUTCMonth() - b.getUTCMonth());
      if (months > 0 && a.getUTCDate() < b.getUTCDate()) months--;
      if (months < 0 && a.getUTCDate() > b.getUTCDate()) months++;
      return normalizeNumber(months);
    }
    case 'quarters': {
      const months = fnDateBetween(date1Val, date2Val, 'months');
      return typeof months === 'number' ? normalizeNumber(Math.trunc(months / 3)) : null;
    }
    case 'years': {
      const a = new Date(d1.ms);
      const b = new Date(d2.ms);
      let years = a.getUTCFullYear() - b.getUTCFullYear();
      if (
        years > 0 &&
        (a.getUTCMonth() < b.getUTCMonth() ||
          (a.getUTCMonth() === b.getUTCMonth() && a.getUTCDate() < b.getUTCDate()))
      ) {
        years--;
      } else if (
        years < 0 &&
        (a.getUTCMonth() > b.getUTCMonth() ||
          (a.getUTCMonth() === b.getUTCMonth() && a.getUTCDate() > b.getUTCDate()))
      ) {
        years++;
      }
      return normalizeNumber(years);
    }
    default:
      return null;
  }
}

export function fnDateRange(startVal: FormulaValue, endVal: FormulaValue): FormulaValue {
  const s = parseDateMs(startVal);
  const e = parseDateMs(endVal);
  if (!s) return null;
  if (!e) return s.dateObj;
  return {
    kind: 'date',
    start: s.dateObj.start,
    end: e.dateObj.start,
    hasTime: s.hasTime || e.hasTime,
    ...(s.dateObj.timezone !== undefined ? { timezone: s.dateObj.timezone } : {}),
  };
}

export function fnDateStart(val: FormulaValue): FormulaValue {
  const parsed = parseDateMs(val);
  if (!parsed) return null;
  return {
    kind: 'date',
    start: parsed.dateObj.start,
    hasTime: parsed.hasTime,
    ...(parsed.dateObj.timezone !== undefined ? { timezone: parsed.dateObj.timezone } : {}),
  };
}

export function fnDateEnd(val: FormulaValue): FormulaValue {
  const parsed = parseDateMs(val);
  if (!parsed) return null;
  const endStr = parsed.dateObj.end ?? parsed.dateObj.start;
  return {
    kind: 'date',
    start: endStr,
    hasTime: endStr.includes('T'),
    ...(parsed.dateObj.timezone !== undefined ? { timezone: parsed.dateObj.timezone } : {}),
  };
}

export function fnTimestamp(val: FormulaValue): FormulaValue {
  const parsed = parseDateMs(val);
  return parsed ? parsed.ms : null;
}

export function fnFromTimestamp(val: FormulaValue): FormulaValue {
  const ms = toNumeric(val);
  if (ms === null || !Number.isFinite(ms)) return null;
  return makeFormulaDate(ms, { hasTime: true });
}

export function fnParseDate(val: FormulaValue): FormulaValue {
  if (val === null) return null;
  const str = formatFormulaValue(val).trim();
  if (!str) return null;
  const ms = Date.parse(str);
  if (Number.isNaN(ms)) return null;
  const hasTime = str.includes('T') || /\d{2}:\d{2}/.test(str);
  return makeFormulaDate(ms, { hasTime });
}

const FORMAT_TOKENS = [
  'YYYY',
  'MMMM',
  'dddd',
  'MMM',
  'ddd',
  'YY',
  'MM',
  'DD',
  'HH',
  'hh',
  'mm',
  'ss',
  'M',
  'D',
  'H',
  'h',
  'm',
  's',
  'A',
  'a',
] as const;

export function fnFormatDate(
  dateVal: FormulaValue,
  formatVal: FormulaValue,
  ctx: DateEvalContext,
): FormulaValue {
  const parsed = parseDateMs(dateVal);
  if (!parsed) return '';
  const fmt = formatFormulaValue(formatVal);
  const tz = parsed.dateObj.timezone ?? ctx.timezone;
  const p = getDateParts(parsed.ms, tz);

  let out = '';
  let i = 0;
  while (i < fmt.length) {
    if (fmt[i] === '[') {
      const close = fmt.indexOf(']', i + 1);
      if (close !== -1) {
        out += fmt.slice(i + 1, close);
        i = close + 1;
        continue;
      }
    }

    let matched: (typeof FORMAT_TOKENS)[number] | null = null;
    for (const tok of FORMAT_TOKENS) {
      if (fmt.startsWith(tok, i)) {
        matched = tok;
        break;
      }
    }

    if (!matched) {
      out += fmt[i];
      i += 1;
      continue;
    }

    switch (matched) {
      case 'YYYY':
        out += String(p.year).padStart(4, '0');
        break;
      case 'YY':
        out += String(p.year).slice(-2);
        break;
      case 'MMMM':
        out += MONTH_NAMES_LONG[p.month - 1] ?? '';
        break;
      case 'MMM':
        out += MONTH_NAMES_SHORT[p.month - 1] ?? '';
        break;
      case 'MM':
        out += pad2(p.month);
        break;
      case 'M':
        out += String(p.month);
        break;
      case 'DD':
        out += pad2(p.day);
        break;
      case 'D':
        out += String(p.day);
        break;
      case 'dddd':
        out += DAY_NAMES_LONG[p.weekday] ?? '';
        break;
      case 'ddd':
        out += DAY_NAMES_SHORT[p.weekday] ?? '';
        break;
      case 'HH':
        out += pad2(p.hour);
        break;
      case 'H':
        out += String(p.hour);
        break;
      case 'hh':
        out += pad2(p.hour % 12 || 12);
        break;
      case 'h':
        out += String(p.hour % 12 || 12);
        break;
      case 'mm':
        out += pad2(p.minute);
        break;
      case 'm':
        out += String(p.minute);
        break;
      case 'ss':
        out += pad2(p.second);
        break;
      case 's':
        out += String(p.second);
        break;
      case 'A':
        out += p.hour >= 12 ? 'PM' : 'AM';
        break;
      case 'a':
        out += p.hour >= 12 ? 'pm' : 'am';
        break;
    }
    i += matched.length;
  }

  return out;
}

export function fnYear(val: FormulaValue, ctx: DateEvalContext): FormulaValue {
  const parsed = parseDateMs(val);
  if (!parsed) return null;
  return getDateParts(parsed.ms, parsed.dateObj.timezone ?? ctx.timezone).year;
}

export function fnMonth(val: FormulaValue, ctx: DateEvalContext): FormulaValue {
  const parsed = parseDateMs(val);
  if (!parsed) return null;
  return getDateParts(parsed.ms, parsed.dateObj.timezone ?? ctx.timezone).month;
}

export function fnDate(val: FormulaValue, ctx: DateEvalContext): FormulaValue {
  const parsed = parseDateMs(val);
  if (!parsed) return null;
  return getDateParts(parsed.ms, parsed.dateObj.timezone ?? ctx.timezone).day;
}

/**
 * Notion Formula 2.0 `day(d)` returns ISO day of week: 1 (Monday) .. 7 (Sunday).
 */
export function fnDay(val: FormulaValue, ctx: DateEvalContext): FormulaValue {
  const parsed = parseDateMs(val);
  if (!parsed) return null;
  const wd = getDateParts(parsed.ms, parsed.dateObj.timezone ?? ctx.timezone).weekday;
  return wd === 0 ? 7 : wd;
}

export function fnHour(val: FormulaValue, ctx: DateEvalContext): FormulaValue {
  const parsed = parseDateMs(val);
  if (!parsed) return null;
  return getDateParts(parsed.ms, parsed.dateObj.timezone ?? ctx.timezone).hour;
}

export function fnMinute(val: FormulaValue, ctx: DateEvalContext): FormulaValue {
  const parsed = parseDateMs(val);
  if (!parsed) return null;
  return getDateParts(parsed.ms, parsed.dateObj.timezone ?? ctx.timezone).minute;
}

/**
 * ISO 8601 week number (1..53).
 */
export function fnWeek(val: FormulaValue, ctx: DateEvalContext): FormulaValue {
  const parsed = parseDateMs(val);
  if (!parsed) return null;
  const p = getDateParts(parsed.ms, parsed.dateObj.timezone ?? ctx.timezone);
  const target = new Date(Date.UTC(p.year, p.month - 1, p.day));
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(((target.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}
