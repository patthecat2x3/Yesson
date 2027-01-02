import { translate } from './translate';
import type { FormatPreferences, StartOfWeek, SupportedLocale } from './types';

/**
 * An instant (ISO timestamp, epoch ms, `Date`) or a calendar date (`YYYY-MM-DD`).
 * Instants render in the user's time zone. Calendar dates have no time zone and never shift.
 */
export type DateInput = string | number | Date;

const MINUTE_SEC = 60;
const HOUR_SEC = 60 * MINUTE_SEC;
const DAY_SEC = 24 * HOUR_SEC;
const MS_PER_DAY = DAY_SEC * 1000;
const CALENDAR_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WALL_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;
/** Any Sunday works: it anchors weekday names to a known day index. */
const REFERENCE_SUNDAY_MS = Date.UTC(2023, 0, 1);

const DATE_STYLES = {
  shortDate: { month: 'short', day: 'numeric' },
  mediumDate: { month: 'short', day: 'numeric', year: 'numeric' },
  longDate: { month: 'long', day: 'numeric', year: 'numeric' },
  monthYearShort: { month: 'short', year: 'numeric' },
  monthYearLong: { month: 'long', year: 'numeric' },
  weekdayNarrow: { weekday: 'narrow' },
  weekdayShort: { weekday: 'short' },
  weekdayLong: { weekday: 'long' },
  dateTimeShort: { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' },
  dateTimeFull: { dateStyle: 'medium', timeStyle: 'medium' },
  timePadded: { hour: '2-digit', minute: '2-digit' },
  timeCompact: { hour: 'numeric', minute: '2-digit' },
  timeSeconds: { hour: 'numeric', minute: '2-digit', second: '2-digit' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

type DateStyle = keyof typeof DATE_STYLES;

const dateFormatCache = new Map<string, Intl.DateTimeFormat>();
const numberFormatCache = new Map<string, Intl.NumberFormat>();
const relativeFormatCache = new Map<string, Intl.RelativeTimeFormat>();
const zonedPartsCache = new Map<string, Intl.DateTimeFormat>();
const timeZoneCache = new Map<string, string | undefined>();

function cached<T>(cache: Map<string, T>, key: string, create: () => T): T {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const created = create();
  cache.set(key, created);
  return created;
}

/** Returns a valid IANA name, or `undefined` (browser local) for `'local'`, empty, or unknown zones. */
export function resolveTimeZone(timezone: string | null | undefined): string | undefined {
  const name = timezone?.trim();
  if (!name || name === 'local') return undefined;
  if (timeZoneCache.has(name)) return timeZoneCache.get(name);
  let resolved: string | undefined;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: name });
    resolved = name;
  } catch {
    resolved = undefined;
  }
  timeZoneCache.set(name, resolved);
  return resolved;
}

function parseDateInput(value: DateInput): { date: Date; isCalendarDate: boolean } | null {
  const isCalendarDate = typeof value === 'string' && CALENDAR_DATE_RE.test(value);
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : { date, isCalendarDate };
}

function getDateFormat(
  locale: SupportedLocale,
  timeZone: string | undefined,
  style: DateStyle,
): Intl.DateTimeFormat {
  return cached(
    dateFormatCache,
    `${locale}|${timeZone ?? ''}|${style}`,
    () => new Intl.DateTimeFormat(locale, { ...DATE_STYLES[style], timeZone }),
  );
}

/** Unparseable strings are returned unchanged so callers never render "Invalid Date". */
function formatDateStyle(value: DateInput, prefs: FormatPreferences, style: DateStyle): string {
  const parsed = parseDateInput(value);
  if (!parsed) return typeof value === 'string' ? value : '';
  const timeZone = parsed.isCalendarDate ? 'UTC' : resolveTimeZone(prefs.timezone);
  return getDateFormat(prefs.locale, timeZone, style).format(parsed.date);
}

/** `Jan 5` */
export function formatShortDate(value: DateInput, prefs: FormatPreferences): string {
  return formatDateStyle(value, prefs, 'shortDate');
}

/** `Jan 5, 2026` */
export function formatMediumDate(value: DateInput, prefs: FormatPreferences): string {
  return formatDateStyle(value, prefs, 'mediumDate');
}

/** `January 5, 2026` */
export function formatLongDate(value: DateInput, prefs: FormatPreferences): string {
  return formatDateStyle(value, prefs, 'longDate');
}

/** `January 2026` or `Jan 2026` */
export function formatMonthYear(
  value: DateInput,
  prefs: FormatPreferences,
  style: 'long' | 'short' = 'long',
): string {
  return formatDateStyle(value, prefs, style === 'long' ? 'monthYearLong' : 'monthYearShort');
}

/**
 * `Monday` or `Mon`. `compact` fits narrow columns: it uses the locale's narrow name (`T2`) where
 * the short one is long (`Thứ 2`).
 */
export function formatWeekday(
  value: DateInput,
  prefs: FormatPreferences,
  style: 'long' | 'short' | 'compact' = 'long',
): string {
  if (style === 'long') return formatDateStyle(value, prefs, 'weekdayLong');
  const short = formatDateStyle(value, prefs, 'weekdayShort');
  return style === 'compact' && short.length > 4
    ? formatDateStyle(value, prefs, 'weekdayNarrow')
    : short;
}

/** `short`: `Jan 5, 09:30 AM`. `full` adds the year and seconds. */
export function formatDateTime(
  value: DateInput,
  prefs: FormatPreferences,
  style: 'short' | 'full' = 'short',
): string {
  return formatDateStyle(value, prefs, style === 'full' ? 'dateTimeFull' : 'dateTimeShort');
}

/** `padded`: `09:30 AM`. `compact`: `9:30 AM`. `seconds`: `9:30:15 AM`. */
export function formatTime(
  value: DateInput,
  prefs: FormatPreferences,
  style: 'padded' | 'compact' | 'seconds' = 'padded',
): string {
  const styles = {
    padded: 'timePadded',
    compact: 'timeCompact',
    seconds: 'timeSeconds',
  } as const;
  return formatDateStyle(value, prefs, styles[style]);
}

export interface RelativeTimeOptions {
  /**
   * `short` (default): `5m ago`, switching to a date after 24 hours.
   * `long`: `5 minutes ago`, counting seconds and days and switching to a date after 30 days.
   */
  style?: 'short' | 'long';
  /** Date format used once the value is too old. Defaults to `short` dates, `medium` for `long`. */
  dateStyle?: 'short' | 'medium';
  /** Lowercase "just now" for use inside a sentence. */
  inline?: boolean;
  now?: number;
}

/** Formats a past instant relative to now. Future values (clock skew) read as "just now". */
export function formatRelativeTime(
  value: DateInput,
  prefs: FormatPreferences,
  options: RelativeTimeOptions = {},
): string {
  const parsed = parseDateInput(value);
  if (!parsed) return typeof value === 'string' ? value : '';

  const { locale } = prefs;
  const isLong = options.style === 'long';
  const elapsedSec = Math.max(
    0,
    Math.floor(((options.now ?? Date.now()) - parsed.date.getTime()) / 1000),
  );

  if (elapsedSec < (isLong ? 5 : MINUTE_SEC)) {
    return translate(locale, options.inline ? 'time.justNowInline' : 'time.justNow');
  }
  if (elapsedSec >= (isLong ? 30 * DAY_SEC : DAY_SEC)) {
    const dateStyle = options.dateStyle ?? (isLong ? 'medium' : 'short');
    return dateStyle === 'medium' ? formatMediumDate(value, prefs) : formatShortDate(value, prefs);
  }

  // English `narrow` gives the compact "5m ago"; other languages drop the "ago" in `narrow`.
  const style = isLong ? 'long' : locale.startsWith('en') ? 'narrow' : 'short';
  const formatter = cached(
    relativeFormatCache,
    `${locale}|${style}`,
    () => new Intl.RelativeTimeFormat(locale, { style }),
  );
  if (elapsedSec < MINUTE_SEC) return formatter.format(-elapsedSec, 'second');
  if (elapsedSec < HOUR_SEC) return formatter.format(-Math.floor(elapsedSec / 60), 'minute');
  if (elapsedSec < DAY_SEC) return formatter.format(-Math.floor(elapsedSec / HOUR_SEC), 'hour');
  return formatter.format(-Math.floor(elapsedSec / DAY_SEC), 'day');
}

/** `1,234.5` */
export function formatNumber(value: number, prefs: FormatPreferences): string {
  return cached(numberFormatCache, prefs.locale, () => new Intl.NumberFormat(prefs.locale)).format(
    value,
  );
}

/** Takes percentage points, as stored in number properties: `12.5` -> `12.5%`. */
export function formatPercent(percentagePoints: number, prefs: FormatPreferences): string {
  return cached(
    numberFormatCache,
    `${prefs.locale}|percent`,
    () => new Intl.NumberFormat(prefs.locale, { style: 'percent', maximumFractionDigits: 2 }),
  ).format(percentagePoints / 100);
}

/** `$1,234.5`. `display: 'code'` gives `USD 1,234.5`. Unknown currency codes fall back to `XX 1,234.5`. */
export function formatCurrency(
  value: number,
  currency: string,
  prefs: FormatPreferences,
  display: 'symbol' | 'code' = 'symbol',
): string {
  try {
    return cached(
      numberFormatCache,
      `${prefs.locale}|${currency}|${display}`,
      () =>
        new Intl.NumberFormat(prefs.locale, {
          style: 'currency',
          currency,
          currencyDisplay: display === 'code' ? 'code' : 'narrowSymbol',
          // Show stored precision as is: no padded zeros, no currency-specific rounding
          minimumFractionDigits: 0,
          maximumFractionDigits: 3,
        }),
    ).format(value);
  } catch {
    return `${currency} ${formatNumber(value, prefs)}`;
  }
}

/** First day of the week as a `Date#getDay()` index. */
export function getWeekStartIndex(startOfWeek: StartOfWeek): 0 | 1 {
  return startOfWeek === 'sunday' ? 0 : 1;
}

/** Number of blank cells before `firstDayIndex` (`Date#getDay()`) in a month grid. */
export function getLeadingBlankDays(firstDayIndex: number, startOfWeek: StartOfWeek): number {
  return (firstDayIndex - getWeekStartIndex(startOfWeek) + 7) % 7;
}

/**
 * Seven weekday labels ordered from the user's first day of the week.
 * `compact` fits small calendars: the locale's narrow names when they are unambiguous
 * (`T2`, `月`), otherwise the first two letters of the short name (`Mo`).
 */
export function getWeekdayHeaders(
  locale: SupportedLocale,
  startOfWeek: StartOfWeek,
  style: 'long' | 'short' | 'narrow' | 'compact' = 'short',
): string[] {
  const names = (dateStyle: DateStyle) =>
    Array.from({ length: 7 }, (_, i) =>
      getDateFormat(locale, 'UTC', dateStyle).format(REFERENCE_SUNDAY_MS + i * MS_PER_DAY),
    );

  let labels: string[];
  if (style === 'compact') {
    const narrow = names('weekdayNarrow');
    labels =
      new Set(narrow).size === 7 ? narrow : names('weekdayShort').map((name) => name.slice(0, 2));
  } else {
    labels = names(
      style === 'long' ? 'weekdayLong' : style === 'narrow' ? 'weekdayNarrow' : 'weekdayShort',
    );
  }
  const start = getWeekStartIndex(startOfWeek);
  return [...labels.slice(start), ...labels.slice(0, start)];
}

export interface ZonedDateParts {
  /** `YYYY-MM-DD` */
  date: string;
  /** `HH:mm` (24-hour) */
  time: string;
  hour: number;
}

/** Machine-readable wall-clock date and time of an instant in a time zone. Not for display. */
export function getZonedDateParts(date: Date, timezone: string): ZonedDateParts {
  const timeZone = resolveTimeZone(timezone);
  const format = cached(
    zonedPartsCache,
    timeZone ?? '',
    () =>
      // Fixed calendar and digits, so the output never depends on the display language
      new Intl.DateTimeFormat('en-u-ca-gregory-nu-latn', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
  );
  const parts = new Map(format.formatToParts(date).map((part) => [part.type, part.value]));
  const hour = parts.get('hour') ?? '00';
  return {
    date: `${parts.get('year')?.padStart(4, '0')}-${parts.get('month')}-${parts.get('day')}`,
    time: `${hour}:${parts.get('minute')}`,
    hour: Number(hour),
  };
}

/** Today's `YYYY-MM-DD` in the given time zone. */
export function getTodayIso(timezone: string, now: Date = new Date()): string {
  return getZonedDateParts(now, timezone).date;
}

/** Adds days to a `YYYY-MM-DD` calendar date. */
export function addDaysToIsoDate(isoDate: string, days: number): string {
  return new Date(Date.parse(isoDate) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Whole calendar days from `from` to `to` (both `YYYY-MM-DD`). */
export function diffIsoDays(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / MS_PER_DAY);
}

/** `YYYY-MM-DDTHH:mm` in the given time zone, as used by `<input type="datetime-local">`. */
export function toZonedInputValue(date: Date, timezone: string): string {
  const parts = getZonedDateParts(date, timezone);
  return `${parts.date}T${parts.time}`;
}

/** Inverse of `toZonedInputValue`: the instant at which the zone's clock reads `value`. */
export function parseZonedInputValue(value: string, timezone: string): Date | null {
  const match = WALL_TIME_RE.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const wallMs = Date.UTC(year, month - 1, day, hour, minute);
  if (Number.isNaN(wallMs)) return null;
  const offsetAt = (ms: number) =>
    Date.parse(`${toZonedInputValue(new Date(ms), timezone)}:00Z`) - ms;
  // Two passes settle the offset when the first guess lands across a DST change
  const firstGuess = wallMs - offsetAt(wallMs);
  return new Date(wallMs - offsetAt(firstGuess));
}
