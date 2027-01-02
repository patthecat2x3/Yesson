// @vitest-environment happy-dom
import type { Editor, MentionSuggestionState } from '@yesson/editor';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildMentionOptions, MentionPopover } from '../../components/MentionPopover';
import { useUserPreferences } from '../../hooks/useUserPreferences';
import type { UserPreferences } from '../../types/workspace';
import {
  addDaysToIsoDate,
  diffIsoDays,
  formatCurrency,
  formatDateTime,
  formatLongDate,
  formatMediumDate,
  formatMonthYear,
  formatNumber,
  formatPercent,
  formatRelativeTime,
  formatShortDate,
  formatTime,
  formatWeekday,
  getLeadingBlankDays,
  getTodayIso,
  getWeekdayHeaders,
  getZonedDateParts,
  parseZonedInputValue,
  resolveTimeZone,
  toZonedInputValue,
} from './formatters';
import { I18nProvider, useI18n } from './I18nProvider';
import { resolveLocale } from './locales';
import { formatMessage, translate } from './translate';
import type { FormatPreferences } from './types';

const EN_UTC: FormatPreferences = { locale: 'en-US', timezone: 'UTC' };
const EN_HCM: FormatPreferences = { locale: 'en-US', timezone: 'Asia/Ho_Chi_Minh' };
const VI_UTC: FormatPreferences = { locale: 'vi-VN', timezone: 'UTC' };
const VI_HCM: FormatPreferences = { locale: 'vi-VN', timezone: 'Asia/Ho_Chi_Minh' };

/** 20:30 on Jan 5 in UTC is 03:30 on Jan 6 in Ho Chi Minh City (UTC+7). */
const INSTANT = '2026-01-05T20:30:15.000Z';

/** ICU versions differ on which space character they emit. */
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ');

describe('locale resolution and messages', () => {
  it('resolves exact -> base language -> en-US', () => {
    expect(resolveLocale('vi-VN')).toBe('vi-VN');
    expect(resolveLocale('en-GB')).toBe('en-GB');
    expect(resolveLocale('VI_vn')).toBe('vi-VN');
    expect(resolveLocale('vi')).toBe('vi-VN');
    expect(resolveLocale('fr-CA')).toBe('fr-FR');
    expect(resolveLocale('pt-BR')).toBe('en-US');
    expect(resolveLocale('')).toBe('en-US');
    expect(resolveLocale(undefined)).toBe('en-US');
  });

  it('falls back to English messages for locales without a catalog', () => {
    expect(translate('vi-VN', 'common.today')).toBe('Hôm nay');
    expect(translate('en-GB', 'common.today')).toBe('Today');
    expect(translate('ja-JP', 'common.today')).toBe('Today');
  });

  it('substitutes params and selects plural branches', () => {
    expect(translate('en-US', 'topbar.edited', { time: '5m ago' })).toBe('Edited 5m ago');
    expect(translate('en-US', 'search.resultCount', { count: 1 })).toBe('1 result');
    expect(translate('en-US', 'search.resultCount', { count: 1200 })).toBe('1,200 results');
    expect(translate('vi-VN', 'search.resultCount', { count: 1200 })).toBe('1.200 kết quả');
    // English text keeps English plural rules even when shown to a locale without plurals
    expect(translate('ja-JP', 'search.resultCount', { count: 1 })).toBe('1 result');
    expect(
      formatMessage('{n, plural, =0 {none} one {# by {who}} other {# by {who}}}', 'en-US', {
        n: 2,
        who: 'Ada',
      }),
    ).toBe('2 by Ada');
    expect(formatMessage('{n, plural, =0 {none} other {#}}', 'en-US', { n: 0 })).toBe('none');
    expect(formatMessage('Hi {name}', 'en-US')).toBe('Hi {name}');
    expect(formatMessage('Hi {name}', 'en-US', { name: '{other}' })).toBe('Hi {other}');
  });
});

describe('time zones', () => {
  it('maps local, empty, and unknown zones to the browser zone', () => {
    expect(resolveTimeZone('local')).toBeUndefined();
    expect(resolveTimeZone('')).toBeUndefined();
    expect(resolveTimeZone('Mars/Olympus')).toBeUndefined();
    expect(resolveTimeZone('Mars/Olympus')).toBeUndefined();
    expect(resolveTimeZone('Asia/Ho_Chi_Minh')).toBe('Asia/Ho_Chi_Minh');
    expect(formatShortDate(INSTANT, { locale: 'en-US', timezone: 'Mars/Olympus' })).toBe(
      formatShortDate(INSTANT, { locale: 'en-US', timezone: 'local' }),
    );
  });

  it('shifts instants but never calendar dates', () => {
    expect(formatShortDate(INSTANT, EN_UTC)).toBe('Jan 5');
    expect(formatShortDate(INSTANT, EN_HCM)).toBe('Jan 6');
    for (const timezone of ['UTC', 'Asia/Ho_Chi_Minh', 'America/Los_Angeles']) {
      expect(formatMediumDate('2026-01-05', { locale: 'en-US', timezone })).toBe('Jan 5, 2026');
    }
  });

  it('reads wall-clock parts in the zone', () => {
    expect(getZonedDateParts(new Date(INSTANT), 'UTC')).toEqual({
      date: '2026-01-05',
      time: '20:30',
      hour: 20,
    });
    expect(getTodayIso('Asia/Ho_Chi_Minh', new Date(INSTANT))).toBe('2026-01-06');
    expect(getZonedDateParts(new Date('2026-01-05T00:00:00Z'), 'UTC').time).toBe('00:00');
  });

  it('round-trips datetime-local values, including across DST changes', () => {
    expect(parseZonedInputValue('2026-01-06T09:00', 'Asia/Ho_Chi_Minh')?.toISOString()).toBe(
      '2026-01-06T02:00:00.000Z',
    );
    for (const value of ['2026-03-08T01:30', '2026-03-08T03:30', '2026-11-01T09:00']) {
      const instant = parseZonedInputValue(value, 'America/New_York');
      expect(toZonedInputValue(instant!, 'America/New_York')).toBe(value);
    }
    expect(parseZonedInputValue('', 'UTC')).toBeNull();
  });

  it('does calendar-date arithmetic across month and year ends', () => {
    expect(addDaysToIsoDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysToIsoDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(diffIsoDays('2026-12-30', '2027-01-02')).toBe(3);
  });
});

describe('date and time formatting', () => {
  it('formats en-US', () => {
    expect(formatLongDate('2026-01-05', EN_UTC)).toBe('January 5, 2026');
    expect(formatMonthYear('2026-01-05', EN_UTC)).toBe('January 2026');
    expect(formatMonthYear('2026-01-05', EN_UTC, 'short')).toBe('Jan 2026');
    expect(formatWeekday('2026-01-05', EN_UTC)).toBe('Monday');
    expect(formatWeekday('2026-01-05', EN_UTC, 'compact')).toBe('Mon');
    expect(formatWeekday('2026-01-05', { ...EN_UTC, locale: 'vi-VN' }, 'compact')).toBe('T2');
    expect(plain(formatDateTime(INSTANT, EN_UTC))).toBe('Jan 5, 08:30 PM');
    expect(plain(formatDateTime(INSTANT, EN_HCM))).toBe('Jan 6, 03:30 AM');
    expect(plain(formatDateTime(INSTANT, EN_UTC, 'full'))).toBe('Jan 5, 2026, 8:30:15 PM');
    expect(plain(formatTime(INSTANT, EN_HCM))).toBe('03:30 AM');
    expect(plain(formatTime(INSTANT, EN_HCM, 'compact'))).toBe('3:30 AM');
    expect(plain(formatTime(INSTANT, EN_HCM, 'seconds'))).toBe('3:30:15 AM');
  });

  it('formats vi-VN', () => {
    expect(formatShortDate(INSTANT, VI_UTC)).toBe('5 thg 1');
    expect(formatShortDate(INSTANT, VI_HCM)).toBe('6 thg 1');
    expect(formatMonthYear('2026-01-05', VI_UTC)).toBe('tháng 1 năm 2026');
    expect(formatTime(INSTANT, VI_HCM)).toBe('03:30');
    expect(formatDateTime(INSTANT, VI_HCM)).toContain('03:30');
    expect(formatDateTime(INSTANT, VI_HCM)).toContain('6 thg 1');
  });

  it('returns unparseable input unchanged', () => {
    expect(formatShortDate('not a date', EN_UTC)).toBe('not a date');
    expect(formatRelativeTime('', EN_UTC)).toBe('');
    expect(formatTime(Number.NaN, EN_UTC)).toBe('');
  });

  it('formats relative time', () => {
    const now = Date.parse(INSTANT);
    const ago = (sec: number) => new Date(now - sec * 1000);
    expect(formatRelativeTime(ago(20), EN_UTC, { now })).toBe('Just now');
    expect(formatRelativeTime(ago(20), EN_UTC, { now, inline: true })).toBe('just now');
    expect(formatRelativeTime(ago(-90), EN_UTC, { now })).toBe('Just now');
    expect(formatRelativeTime(ago(5 * 60), EN_UTC, { now })).toBe('5m ago');
    expect(formatRelativeTime(ago(3 * 3600), EN_UTC, { now })).toBe('3h ago');
    expect(formatRelativeTime(ago(2 * 86400), EN_UTC, { now })).toBe('Jan 3');
    expect(formatRelativeTime(ago(2 * 86400), EN_UTC, { now, dateStyle: 'medium' })).toBe(
      'Jan 3, 2026',
    );
    expect(formatRelativeTime(ago(30), EN_UTC, { now, style: 'long' })).toBe('30 seconds ago');
    expect(formatRelativeTime(ago(60), EN_UTC, { now, style: 'long' })).toBe('1 minute ago');
    expect(formatRelativeTime(ago(2 * 86400), EN_UTC, { now, style: 'long' })).toBe('2 days ago');
    expect(formatRelativeTime(ago(20), VI_UTC, { now })).toBe('Vừa xong');
    expect(formatRelativeTime(ago(5 * 60), VI_UTC, { now })).toBe('5 phút trước');
  });
});

describe('number formatting', () => {
  it('uses locale separators and symbol placement', () => {
    expect(formatNumber(1234.5, EN_UTC)).toBe('1,234.5');
    expect(formatNumber(1234.5, VI_UTC)).toBe('1.234,5');
    expect(formatPercent(12.5, EN_UTC)).toBe('12.5%');
    expect(formatPercent(12.5, VI_UTC)).toBe('12,5%');
    expect(formatCurrency(1234.5, 'USD', EN_UTC)).toBe('$1,234.5');
    expect(formatCurrency(-5, 'USD', EN_UTC)).toBe('-$5');
    expect(plain(formatCurrency(1234, 'VND', VI_UTC))).toBe('1.234 ₫');
    expect(plain(formatCurrency(1234, 'CHF', EN_UTC, 'code'))).toBe('CHF 1,234');
    expect(formatCurrency(1234, 'not-a-code', EN_UTC)).toBe('not-a-code 1,234');
  });
});

describe('week start', () => {
  it('orders and localizes weekday headers', () => {
    expect(getWeekdayHeaders('en-US', 'monday', 'short').join(' ')).toBe(
      'Mon Tue Wed Thu Fri Sat Sun',
    );
    expect(getWeekdayHeaders('en-US', 'sunday', 'short').join(' ')).toBe(
      'Sun Mon Tue Wed Thu Fri Sat',
    );
    expect(getWeekdayHeaders('en-US', 'monday', 'compact').join(' ')).toBe('Mo Tu We Th Fr Sa Su');
    expect(getWeekdayHeaders('vi-VN', 'monday', 'compact').join(' ')).toBe('T2 T3 T4 T5 T6 T7 CN');
    expect(getWeekdayHeaders('vi-VN', 'sunday', 'compact').join(' ')).toBe('CN T2 T3 T4 T5 T6 T7');
  });

  it('offsets the first day of the month', () => {
    // Feb 1 2026 is a Sunday
    expect(getLeadingBlankDays(0, 'sunday')).toBe(0);
    expect(getLeadingBlankDays(0, 'monday')).toBe(6);
    expect(getLeadingBlankDays(1, 'monday')).toBe(0);
  });
});

describe('I18nProvider and MentionPopover', () => {
  const REMIND_STATE: MentionSuggestionState = {
    active: true,
    trigger: '@',
    query: 'remind',
    from: 1,
    to: 8,
    isRemindMode: true,
    dismissedAtPos: null,
  };

  let container: HTMLDivElement;
  let root: Root;
  let updatePreferences: (patch: Partial<UserPreferences>) => void;
  const onScheduleReminder = vi.fn(() => ({ id: 'reminder-1' }));
  const insertMention = vi.fn();

  function createEditorStub(): Editor {
    const chain = {
      focus: () => chain,
      insertMention: (attrs: unknown) => {
        insertMention(attrs);
        return chain;
      },
      run: () => true,
    };
    return {
      state: { selection: { $from: { depth: 0 } } },
      commands: { dismissMentionSuggestion: () => true },
      chain: () => chain,
    } as unknown as Editor;
  }

  /** Separate from the provider's own hook call, as in the real app tree. */
  function PreferencesControl() {
    updatePreferences = useUserPreferences().updatePreferences;
    return createElement('output', null, useI18n().t('common.today'));
  }

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-02-10T20:00:00Z') });
    onScheduleReminder.mockClear();
    insertMention.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        createElement(
          I18nProvider,
          null,
          createElement(PreferencesControl),
          createElement(MentionPopover, {
            editor: createEditorStub(),
            mentionState: REMIND_STATE,
            position: { top: 0, left: 0 },
            pages: [],
            people: [],
            selectedIndex: 0,
            onSelectIndex: () => {},
            onCreateAndLinkPage: () => ({ id: 'p', title: 'p', icon: '' }),
            onScheduleReminder,
          }),
        ),
      );
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  const setPreferences = (patch: Partial<UserPreferences>) =>
    act(async () => updatePreferences(patch));
  const calendar = () => document.querySelector('[data-testid="mention-visual-calendar"]')!;
  const weekdayHeaders = () =>
    [...calendar().querySelectorAll('[data-testid="mention-calendar-weekday"]')]
      .map((el) => el.textContent)
      .join(' ');
  const leadingBlanks = () => {
    const firstDay = calendar().querySelector('[data-testid="calendar-day-2026-02-01"]')!;
    return [...firstDay.parentElement!.children].indexOf(firstDay);
  };

  it('applies language changes to <html lang>, messages, and the calendar at once', async () => {
    await setPreferences({ language: 'en-US', timezone: 'UTC', startOfWeek: 'monday' });
    expect(document.documentElement.lang).toBe('en-US');
    expect(container.querySelector('output')!.textContent).toBe('Today');
    expect(calendar().textContent).toContain('February 2026');

    await setPreferences({ language: 'vi-VN' });
    expect(document.documentElement.lang).toBe('vi-VN');
    expect(container.querySelector('output')!.textContent).toBe('Hôm nay');
    expect(calendar().textContent).toContain('tháng 2 năm 2026');
    expect(weekdayHeaders()).toBe('T2 T3 T4 T5 T6 T7 CN');
  });

  it('starts the reminder calendar on the preferred weekday', async () => {
    await setPreferences({ language: 'en-US', timezone: 'UTC', startOfWeek: 'monday' });
    expect(weekdayHeaders()).toBe('Mo Tu We Th Fr Sa Su');
    expect(leadingBlanks()).toBe(6);

    await setPreferences({ startOfWeek: 'sunday' });
    expect(weekdayHeaders()).toBe('Su Mo Tu We Th Fr Sa');
    expect(leadingBlanks()).toBe(0);
  });

  it('schedules the reminder at the wall-clock time of the preferred zone', async () => {
    await setPreferences({
      language: 'en-US',
      timezone: 'Asia/Ho_Chi_Minh',
      startOfWeek: 'monday',
    });
    const click = (testId: string) =>
      act(async () => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!.click());
    await click('mention-remind-preset-tomorrow-9am');
    await click('mention-remind-confirm');

    // It is already Feb 11 in Ho Chi Minh City, so "tomorrow 9 AM" is Feb 12 09:00 (+07:00)
    expect(onScheduleReminder).toHaveBeenCalledWith(
      expect.objectContaining({ remindAtIso: '2026-02-12T02:00:00.000Z' }),
    );
    expect(plain(insertMention.mock.calls[0]![0].label)).toBe('Feb 12, 09:00 AM');
  });

  it('builds localized date mentions that English queries still match', () => {
    const state = { ...REMIND_STATE, query: 'tomorrow', isRemindMode: false };
    expect(buildMentionOptions(state, [], [], VI_HCM)).toEqual([
      {
        key: 'date:tomorrow',
        kind: 'date',
        label: 'Ngày mai',
        dateIso: '2026-02-12',
        display: '12 thg 2, 2026',
      },
    ]);
  });
});
