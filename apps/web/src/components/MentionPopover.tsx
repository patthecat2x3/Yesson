import { type Editor, type MentionKind, type MentionSuggestionState } from '@yesson/editor';
import { computeAnchoredPosition, pushEscapeHandler } from '@yesson/ui';
import { Bell, Calendar, ChevronLeft, ChevronRight, FilePlus2, FileText, User } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  addDaysToIsoDate,
  formatDateTime,
  formatMediumDate,
  formatMonthYear,
  formatTime,
  getLeadingBlankDays,
  getTodayIso,
  getWeekdayHeaders,
  getZonedDateParts,
  parseZonedInputValue,
  toZonedInputValue,
} from '../lib/i18n/formatters';
import { type I18nContextValue, useI18n } from '../lib/i18n/I18nProvider';
import { translate } from '../lib/i18n/translate';
import {
  DEFAULT_FORMAT_PREFERENCES,
  type FormatPreferences,
  type MessageKey,
} from '../lib/i18n/types';
import type { WorkspacePerson } from '../types/inbox';
import type { WorkspacePageSummary } from './BlockActionMenu';
import { normalizeForSearch } from './QuickSearchModal';

export interface MentionPopoverProps {
  editor: Editor;
  mentionState: MentionSuggestionState;
  position: { top: number; left: number };
  pages: readonly WorkspacePageSummary[];
  people: readonly WorkspacePerson[];
  selectedIndex: number;
  onSelectIndex: (index: number) => void;
  openRemindNonce?: number | undefined;
  onCreateAndLinkPage: (title: string) => { id: string; title: string; icon: string };
  onScheduleReminder: (input: { title: string; remindAtIso: string; blockUuid: string | null }) => {
    id: string;
  };
  onMentionPerson?: (person: WorkspacePerson, blockUuid: string | null) => void;
}

export type MentionOption =
  | { key: string; kind: 'page'; page: WorkspacePageSummary }
  | { key: string; kind: 'create_page'; title: string }
  | { key: string; kind: 'person'; person: WorkspacePerson }
  | { key: string; kind: 'date'; label: string; dateIso: string; display: string }
  | { key: string; kind: 'remind_trigger' };

function getActiveBlockUuid(editor: Editor): string | null {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d >= 1; d -= 1) {
    const bid = $from.node(d).attrs['blockId'];
    if (typeof bid === 'string' && bid.length > 0) {
      return bid;
    }
  }
  return null;
}

function defaultRemindDateTime(timezone: string): string {
  return toZonedInputValue(new Date(Date.now() + 60 * 60 * 1000), timezone);
}

/** Converts the picker's wall-clock value to an instant, falling back to one minute from now. */
function resolveRemindAtIso(remindDateTime: string, timezone: string): string {
  const parsed = parseZonedInputValue(remindDateTime, timezone);
  return (parsed ?? new Date(Date.now() + 60_000)).toISOString();
}

function buildReminderPresets({
  formatPrefs,
  timezone,
  t,
}: I18nContextValue): ReadonlyArray<{ id: string; label: string; isoLocal: string }> {
  const todayIso = getTodayIso(timezone);
  const tomorrowMorning = `${addDaysToIsoDate(todayIso, 1)}T09:00`;
  const nextWeek = `${addDaysToIsoDate(todayIso, 7)}T09:00`;
  const nineAm = formatTime(resolveRemindAtIso(tomorrowMorning, timezone), formatPrefs, 'compact');
  return [
    { id: 'in-1h', label: t('reminders.inOneHour'), isoLocal: defaultRemindDateTime(timezone) },
    {
      id: 'tomorrow-9am',
      label: t('reminders.tomorrowAt', { time: nineAm }),
      isoLocal: tomorrowMorning,
    },
    {
      id: 'next-week-9am',
      label: t('reminders.inOneWeekAt', { time: nineAm }),
      isoLocal: nextWeek,
    },
  ];
}

const DATE_MENTION_PRESETS: ReadonlyArray<{
  id: string;
  englishLabel: string;
  labelKey: MessageKey;
  offsetDays: number;
}> = [
  { id: 'today', englishLabel: 'Today', labelKey: 'common.today', offsetDays: 0 },
  { id: 'tomorrow', englishLabel: 'Tomorrow', labelKey: 'common.tomorrow', offsetDays: 1 },
  { id: 'next-week', englishLabel: 'Next week', labelKey: 'common.nextWeek', offsetDays: 7 },
  { id: 'yesterday', englishLabel: 'Yesterday', labelKey: 'common.yesterday', offsetDays: -1 },
];

export function MiniCalendarGrid({
  selectedIso,
  onSelectDateIso,
}: {
  selectedIso: string;
  onSelectDateIso: (isoDate: string) => void;
}) {
  const { formatPrefs, locale, startOfWeek, timezone, t } = useI18n();
  const initialDate = useMemo(() => {
    const parts = selectedIso.slice(0, 10).split('-').map(Number);
    if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
      return new Date(parts[0], parts[1] - 1, 1);
    }
    const [y, m] = getTodayIso(timezone).split('-').map(Number) as [number, number];
    return new Date(y, m - 1, 1);
  }, [selectedIso, timezone]);

  const [viewMonth, setViewMonth] = useState(initialDate);

  const year = viewMonth.getFullYear();
  const month = viewMonth.getMonth();
  const leadingBlanks = getLeadingBlankDays(new Date(year, month, 1).getDay(), startOfWeek);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const pad = (n: number) => String(n).padStart(2, '0');
  const todayIso = getTodayIso(timezone);

  const cells: Array<{ day: number | null; iso: string }> = [];
  for (let i = 0; i < leadingBlanks; i += 1) {
    cells.push({ day: null, iso: `pad-${i}` });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push({ day: d, iso: `${year}-${pad(month + 1)}-${pad(d)}` });
  }

  return (
    <div data-testid="mention-visual-calendar" className="select-none space-y-1.5">
      <div className="flex items-center justify-between px-1">
        <span className="text-[11px] font-semibold">
          {formatMonthYear(`${year}-${pad(month + 1)}-01`, formatPrefs)}
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-label={t('common.previousMonth')}
            className="flex h-6 w-6 items-center justify-center rounded yesson-hover cursor-pointer"
            onClick={() => setViewMonth(new Date(year, month - 1, 1))}
          >
            <ChevronLeft size={13} />
          </button>
          <button
            type="button"
            aria-label={t('databases.operator.next_month')}
            className="flex h-6 w-6 items-center justify-center rounded yesson-hover cursor-pointer"
            onClick={() => setViewMonth(new Date(year, month + 1, 1))}
          >
            <ChevronRight size={13} />
          </button>
        </div>
      </div>

      <div
        className="grid grid-cols-7 gap-0.5 text-center text-[10px]"
        style={{ color: 'var(--yesson-text-muted)' }}
      >
        {getWeekdayHeaders(locale, startOfWeek, 'compact').map((wd) => (
          <div key={wd} data-testid="mention-calendar-weekday" className="py-0.5 font-medium">
            {wd}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-0.5 text-center">
        {cells.map((cell) => {
          if (cell.day === null) return <div key={cell.iso} className="h-6" />;
          const isSelected = selectedIso.startsWith(cell.iso);
          const isToday = cell.iso === todayIso;
          return (
            <button
              key={cell.iso}
              type="button"
              data-testid={`calendar-day-${cell.iso}`}
              className="flex h-6 items-center justify-center rounded text-[11px] transition-colors cursor-pointer"
              style={{
                backgroundColor: isSelected
                  ? 'var(--yesson-accent-bg)'
                  : isToday
                    ? 'var(--yesson-bg-hover)'
                    : 'transparent',
                color: isSelected ? 'var(--yesson-accent-fg)' : 'var(--yesson-text)',
                fontWeight: isToday || isSelected ? 600 : 400,
              }}
              onClick={() => onSelectDateIso(cell.iso)}
            >
              {cell.day}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Builds grouped mention options in deterministic order matching rendered section headers:
 * `Date` (date presets + `@remind`), `People`, and `Link to page`.
 */
export function buildMentionOptions(
  mentionState: MentionSuggestionState,
  pages: readonly WorkspacePageSummary[],
  people: readonly WorkspacePerson[],
  formatPrefs: FormatPreferences = DEFAULT_FORMAT_PREFERENCES,
): MentionOption[] {
  if (!mentionState.active) return [];
  const rawQuery = mentionState.query.trim();
  const normQ = normalizeForSearch(rawQuery);

  const matchingPages = pages.filter(
    (p) =>
      !normQ ||
      normalizeForSearch(p.title || translate(formatPrefs.locale, 'common.untitled')).includes(
        normQ,
      ),
  );

  if (mentionState.trigger === '[[') {
    const opts: MentionOption[] = matchingPages.slice(0, 8).map((page) => ({
      key: `page:${page.id}`,
      kind: 'page',
      page,
    }));
    const exactMatch = matchingPages.some(
      (p) => normalizeForSearch(p.title) === normQ && normQ.length > 0,
    );
    if (rawQuery.length > 0 && !exactMatch) {
      opts.push({
        key: `create:${rawQuery}`,
        kind: 'create_page',
        title: rawQuery,
      });
    }
    return opts;
  }

  // `@` trigger grouped strictly in section order: Date -> People -> Link to page
  const opts: MentionOption[] = [];

  // 1. Date (date presets + @remind)
  const todayIso = getTodayIso(formatPrefs.timezone);
  const matchingDates = DATE_MENTION_PRESETS.map((preset) => {
    const dateIso = addDaysToIsoDate(todayIso, preset.offsetDays);
    return {
      ...preset,
      label: translate(formatPrefs.locale, preset.labelKey),
      dateIso,
      display: formatMediumDate(dateIso, formatPrefs),
    };
  }).filter(
    (d) =>
      !normQ ||
      normalizeForSearch(d.label).includes(normQ) ||
      normalizeForSearch(d.englishLabel).includes(normQ) ||
      d.dateIso.includes(normQ) ||
      normalizeForSearch(d.display).includes(normQ),
  );
  for (const d of matchingDates.slice(0, 4)) {
    opts.push({
      key: `date:${d.id}`,
      kind: 'date',
      label: d.label,
      dateIso: d.dateIso,
      display: d.display,
    });
  }
  if (
    !normQ ||
    'remind'.includes(normQ) ||
    'reminder'.includes(normQ) ||
    mentionState.isRemindMode
  ) {
    opts.push({ key: 'remind:picker', kind: 'remind_trigger' });
  }

  // 2. People
  const matchingPeople = people.filter(
    (p) =>
      !normQ ||
      normalizeForSearch(p.name).includes(normQ) ||
      normalizeForSearch(p.handle).includes(normQ),
  );
  for (const person of matchingPeople.slice(0, 4)) {
    opts.push({ key: `person:${person.id}`, kind: 'person', person });
  }

  // 3. Link to page
  for (const page of matchingPages.slice(0, 6)) {
    opts.push({ key: `page:${page.id}`, kind: 'page', page });
  }

  return opts;
}

export function MentionPopover({
  editor,
  mentionState,
  position,
  pages,
  people,
  selectedIndex,
  onSelectIndex,
  openRemindNonce = 0,
  onCreateAndLinkPage,
  onScheduleReminder,
  onMentionPerson,
}: MentionPopoverProps) {
  const i18n = useI18n();
  const { t } = i18n;
  const { formatPrefs, timezone } = i18n;
  const portalId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [remindPickerOpen, setRemindPickerOpen] = useState(false);
  const [remindDateTime, setRemindDateTime] = useState(() => defaultRemindDateTime(timezone));
  const [remindNote, setRemindNote] = useState('');

  useEffect(() => {
    if (openRemindNonce > 0 && mentionState.active) {
      setRemindPickerOpen(true);
    }
  }, [openRemindNonce, mentionState.active]);

  useEffect(() => {
    if (!mentionState.active) {
      setRemindPickerOpen(false);
      setRemindNote('');
    } else if (mentionState.isRemindMode) {
      setRemindPickerOpen(true);
      const afterRemind = mentionState.query.replace(/^remind(?:er)?\s*/i, '').trim();
      if (afterRemind) setRemindNote(afterRemind);
    }
  }, [mentionState.active, mentionState.isRemindMode, mentionState.query]);

  // Dismiss immediately on outside pointerdown or LIFO Escape
  useEffect(() => {
    if (!mentionState.active) return;
    const unregisterEscape = pushEscapeHandler(`mention-${portalId}`, () => {
      setRemindPickerOpen(false);
      editor.commands.dismissMentionSuggestion();
    });
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && rootRef.current?.contains(target)) return;
      setRemindPickerOpen(false);
      editor.commands.dismissMentionSuggestion();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      unregisterEscape();
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [editor, mentionState.active, portalId]);

  // Keep keyboard-selected row scrolled into view strictly inside popover
  useEffect(() => {
    if (!mentionState.active || remindPickerOpen) return;
    const container = rootRef.current;
    if (!container) return;
    const selectedEl = container.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!selectedEl) return;
    selectedEl.scrollIntoView?.({ block: 'nearest' });
  }, [mentionState.active, remindPickerOpen, selectedIndex]);

  const options = useMemo(
    () => buildMentionOptions(mentionState, pages, people, formatPrefs),
    [mentionState, pages, people, formatPrefs],
  );

  const reminderPresets = useMemo(() => buildReminderPresets(i18n), [i18n]);

  if (!mentionState.active || typeof document === 'undefined') {
    return null;
  }

  const executeOption = (opt: MentionOption) => {
    const blockUuid = getActiveBlockUuid(editor);

    if (opt.kind === 'page') {
      editor
        .chain()
        .focus()
        .insertMention({
          kind: 'page',
          label: opt.page.title || 'Untitled',
          targetId: opt.page.id,
          icon: opt.page.icon,
          trigger: mentionState.trigger ?? '@',
        })
        .run();
      return;
    }

    if (opt.kind === 'create_page') {
      const created = onCreateAndLinkPage(opt.title);
      editor
        .chain()
        .focus()
        .insertMention({
          kind: 'page',
          label: created.title,
          targetId: created.id,
          icon: created.icon,
          trigger: '[[',
        })
        .run();
      return;
    }

    if (opt.kind === 'person') {
      editor
        .chain()
        .focus()
        .insertMention({
          kind: 'person',
          label: opt.person.name,
          targetId: opt.person.id,
          icon: opt.person.avatar,
          trigger: '@',
        })
        .run();
      onMentionPerson?.(opt.person, blockUuid);
      return;
    }

    if (opt.kind === 'date') {
      editor
        .chain()
        .focus()
        .insertMention({
          kind: 'date',
          label: `${opt.label} (${opt.display})`,
          targetId: opt.dateIso,
          trigger: '@',
        })
        .run();
      return;
    }

    if (opt.kind === 'remind_trigger') {
      setRemindPickerOpen(true);
    }
  };

  const confirmReminder = (overrideLocalIso?: string) => {
    const iso = resolveRemindAtIso(overrideLocalIso ?? remindDateTime, timezone);
    const blockUuid = getActiveBlockUuid(editor);
    const when = formatDateTime(iso, formatPrefs);
    const label = remindNote.trim() ? `${remindNote.trim()} · ${when}` : when;

    const created = onScheduleReminder({
      title: remindNote.trim() || t('editor.reminderWhen', { when }),
      remindAtIso: iso,
      blockUuid,
    });

    editor
      .chain()
      .focus()
      .insertMention({
        kind: 'reminder',
        label,
        remindAt: iso,
        reminderId: created.id,
        trigger: '@',
      })
      .run();
    setRemindPickerOpen(false);
    setRemindNote('');
  };

  const pos = computeAnchoredPosition({
    anchor: {
      top: position.top,
      left: position.left,
      right: position.left + 2,
      bottom: position.top + 22,
      width: 2,
      height: 22,
    },
    floating: { width: 296, height: remindPickerOpen ? 410 : 340 },
    viewport: { width: window.innerWidth, height: window.innerHeight },
    side: 'bottom',
    align: 'start',
    sideOffset: 4,
    padding: 8,
  });

  // Group options with clear section headers: Date / People / Link to page
  const sections: Array<{ title: string; items: Array<{ opt: MentionOption; flatIdx: number }> }> =
    [];
  const pushToSection = (title: string, opt: MentionOption, flatIdx: number) => {
    let sec = sections.find((s) => s.title === title);
    if (!sec) {
      sec = { title, items: [] };
      sections.push(sec);
    }
    sec.items.push({ opt, flatIdx });
  };

  options.forEach((opt, idx) => {
    if (opt.kind === 'date' || opt.kind === 'remind_trigger') {
      pushToSection(t('databases.propertyType.date'), opt, idx);
    } else if (opt.kind === 'person') {
      pushToSection(t('settings.people'), opt, idx);
    } else {
      pushToSection(t('editor.linkToPage'), opt, idx);
    }
  });

  return createPortal(
    <div
      ref={rootRef}
      data-testid="mention-popover"
      role="listbox"
      aria-label={mentionState.trigger === '[[' ? t('editor.linkToPage') : t('editor.mention')}
      className="yesson-animate-popover-in fixed z-[var(--yesson-z-popover,65)] w-[296px] overflow-y-auto rounded-[10px] border p-1.5 text-xs"
      style={{
        top: pos.top,
        left: pos.left,
        maxHeight: Math.min(430, pos.maxHeight),
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
        boxShadow: 'var(--yesson-shadow-popover)',
      }}
      onMouseDown={(e) => {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement) {
          return;
        }
        e.preventDefault();
      }}
    >
      {remindPickerOpen ? (
        <div data-testid="mention-remind-picker" className="p-1.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold">{t('editor.dateAndReminder')}</span>
            <button
              type="button"
              className="text-[11px] hover:underline cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
              onClick={() => setRemindPickerOpen(false)}
            >
              {t('topbar.back')}
            </button>
          </div>

          <MiniCalendarGrid
            selectedIso={remindDateTime.slice(0, 10)}
            onSelectDateIso={(isoDate) => {
              const timePart = remindDateTime.includes('T')
                ? remindDateTime.split('T')[1]
                : '09:00';
              setRemindDateTime(`${isoDate}T${timePart || '09:00'}`);
            }}
          />

          <div
            className="flex flex-wrap gap-1 border-t pt-2"
            style={{ borderColor: 'var(--yesson-border-subtle)' }}
          >
            {reminderPresets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                data-testid={`mention-remind-preset-${preset.id}`}
                className="rounded-[5px] border px-2 py-0.5 text-[11px] yesson-hover cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
                onClick={() => setRemindDateTime(preset.isoLocal)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('editor.remindAtDateAndTime')}
            </span>
            <input
              type="datetime-local"
              data-testid="mention-remind-datetime"
              value={remindDateTime}
              onChange={(e) => setRemindDateTime(e.target.value)}
              className="w-full rounded-[6px] border bg-transparent px-2 py-1 text-xs outline-none focus:border-[#2383e2]"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('editor.noteOptional')}
            </span>
            <input
              type="text"
              data-testid="mention-remind-note"
              value={remindNote}
              onChange={(e) => setRemindNote(e.target.value)}
              placeholder={t('editor.followUpOnSpec')}
              className="w-full rounded-[6px] border bg-transparent px-2 py-1 text-xs outline-none focus:border-[#2383e2]"
              style={{ borderColor: 'var(--yesson-border)' }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  confirmReminder();
                }
              }}
            />
          </label>

          <div className="flex items-center justify-end gap-1.5 pt-0.5">
            <button
              type="button"
              className="rounded-[6px] px-2.5 py-1 text-[11px] yesson-hover cursor-pointer"
              onClick={() => {
                setRemindPickerOpen(false);
                editor.commands.dismissMentionSuggestion();
              }}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              data-testid="mention-remind-confirm"
              className="flex items-center gap-1 rounded-[6px] px-2.5 py-1 text-[11px] font-medium hover:brightness-95 cursor-pointer"
              style={{
                backgroundColor: 'var(--yesson-accent-bg)',
                color: 'var(--yesson-accent-fg)',
              }}
              onClick={() => confirmReminder()}
            >
              <Bell size={11} />
              {t('editor.setReminder')}
            </button>
          </div>
        </div>
      ) : options.length === 0 ? (
        <div className="px-2 py-4 text-center" style={{ color: 'var(--yesson-text-muted)' }}>
          {t('editor.noMatches')}
        </div>
      ) : (
        <div className="space-y-1.5">
          {sections.map((section, secIdx) => (
            <div
              key={section.title}
              className={secIdx > 0 ? 'border-t pt-1.5' : ''}
              style={secIdx > 0 ? { borderColor: 'var(--yesson-border-subtle)' } : undefined}
            >
              <div
                data-testid={`mention-section-${section.title.toLowerCase().replace(/\s+/g, '-')}`}
                className="px-2 py-0.5 text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {section.title}
              </div>
              <div className="space-y-0.5">
                {section.items.map(({ opt, flatIdx }) => {
                  const isSelected = flatIdx === selectedIndex;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      data-testid={
                        opt.kind === 'create_page'
                          ? 'mention-option-create-page'
                          : opt.kind === 'remind_trigger'
                            ? 'mention-option-remind'
                            : `mention-option-${opt.key}`
                      }
                      className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left cursor-pointer transition-colors"
                      style={{
                        backgroundColor: isSelected ? 'var(--yesson-bg-hover)' : 'transparent',
                      }}
                      onMouseEnter={() => onSelectIndex(flatIdx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        executeOption(opt);
                      }}
                    >
                      {opt.kind === 'page' && (
                        <>
                          {opt.page.icon ? (
                            <span className="text-sm">{opt.page.icon}</span>
                          ) : (
                            <FileText size={13} className="opacity-60 shrink-0" />
                          )}
                          <span className="flex-1 truncate font-normal">
                            {opt.page.title || t('common.untitled')}
                          </span>
                        </>
                      )}
                      {opt.kind === 'create_page' && (
                        <>
                          <FilePlus2 size={14} className="text-[#2383e2] shrink-0" />
                          <span className="flex-1 truncate font-medium text-[#2383e2]">
                            {t('editor.createNewPageTitle', { title: opt.title })}
                          </span>
                        </>
                      )}
                      {opt.kind === 'person' && (
                        <>
                          <span className="text-sm">{opt.person.avatar}</span>
                          <div className="flex-1 min-w-0">
                            <div className="truncate font-normal">{opt.person.name}</div>
                          </div>
                          <User size={11} className="opacity-45" />
                        </>
                      )}
                      {opt.kind === 'date' && (
                        <>
                          <Calendar size={13} className="opacity-65 shrink-0" />
                          <span className="flex-1 truncate font-normal">{opt.label}</span>
                          <span
                            className="text-[11px]"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            {opt.display}
                          </span>
                        </>
                      )}
                      {opt.kind === 'remind_trigger' && (
                        <>
                          <Bell
                            size={13}
                            className="shrink-0"
                            style={{ color: 'var(--yesson-status-warn-fg)' }}
                          />
                          <span className="flex-1 truncate font-normal">
                            {t('editor.remindSetDateAndTime')}
                          </span>
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
}

/**
 * Click-to-edit popover for an already-inserted `@date` or `@remind` mention chip.
 */
export function MentionDateEditPopover({
  editor,
  targetPos,
  kind,
  initialDateIso,
  initialRemindAt,
  position,
  onScheduleReminder,
  onClose,
}: {
  editor: Editor;
  targetPos: number;
  kind: MentionKind;
  initialDateIso: string | null;
  initialRemindAt: string | null;
  position: { top: number; left: number };
  onScheduleReminder?: (input: {
    title: string;
    remindAtIso: string;
    blockUuid: string | null;
  }) => { id: string };
  onClose: () => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const { formatPrefs, timezone } = i18n;
  const portalId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<'date' | 'reminder'>(kind === 'reminder' ? 'reminder' : 'date');
  const [selectedDateIso, setSelectedDateIso] = useState(
    () =>
      initialDateIso ||
      (initialRemindAt
        ? getZonedDateParts(new Date(initialRemindAt), timezone).date
        : getTodayIso(timezone)),
  );
  const [remindDateTime, setRemindDateTime] = useState(() =>
    initialRemindAt
      ? toZonedInputValue(new Date(initialRemindAt), timezone)
      : defaultRemindDateTime(timezone),
  );
  const presets = useMemo(() => buildReminderPresets(i18n), [i18n]);

  useEffect(() => {
    const unregisterEscape = pushEscapeHandler(`mention-edit-${portalId}`, onClose);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && rootRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      unregisterEscape();
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [onClose, portalId]);

  if (typeof document === 'undefined') return null;

  const pos = computeAnchoredPosition({
    anchor: {
      top: position.top,
      left: position.left,
      right: position.left + 80,
      bottom: position.top + 22,
      width: 80,
      height: 22,
    },
    floating: { width: 276, height: 340 },
    viewport: { width: window.innerWidth, height: window.innerHeight },
    side: 'bottom',
    align: 'start',
    sideOffset: 6,
    padding: 8,
  });

  const handleSave = () => {
    if (mode === 'date') {
      editor.commands.updateMentionAt(targetPos, {
        kind: 'date',
        label: formatMediumDate(selectedDateIso, formatPrefs),
        targetId: selectedDateIso,
        remindAt: null,
      });
    } else {
      const iso = resolveRemindAtIso(remindDateTime, timezone);
      const label = formatDateTime(iso, formatPrefs);
      const created = onScheduleReminder?.({
        title: t('editor.reminderLabel', { label }),
        remindAtIso: iso,
        blockUuid: null,
      });
      editor.commands.updateMentionAt(targetPos, {
        kind: 'reminder',
        label,
        remindAt: iso,
        reminderId: created?.id ?? null,
      });
    }
    onClose();
  };

  return createPortal(
    <div
      ref={rootRef}
      data-testid="mention-date-edit-popover"
      role="dialog"
      aria-label={t('editor.editDateOrReminder')}
      className="fixed z-[var(--yesson-z-popover,65)] w-[276px] rounded-[10px] border p-2.5 text-xs space-y-2.5"
      style={{
        top: pos.top,
        left: pos.left,
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
        boxShadow: 'var(--yesson-shadow-popover)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="flex items-center gap-1 rounded-[6px] p-0.5"
        style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
      >
        <button
          type="button"
          className="flex-1 rounded-[5px] py-1 text-[11px] font-medium cursor-pointer"
          style={{
            backgroundColor: mode === 'date' ? 'var(--yesson-bg-elevated)' : 'transparent',
            color: 'var(--yesson-text)',
          }}
          onClick={() => setMode('date')}
        >
          {t('databases.propertyType.date')}
        </button>
        <button
          type="button"
          className="flex-1 rounded-[5px] py-1 text-[11px] font-medium cursor-pointer"
          style={{
            backgroundColor: mode === 'reminder' ? 'var(--yesson-bg-elevated)' : 'transparent',
            color: 'var(--yesson-text)',
          }}
          onClick={() => setMode('reminder')}
        >
          {t('common.remind')}
        </button>
      </div>

      <MiniCalendarGrid
        selectedIso={mode === 'date' ? selectedDateIso : remindDateTime.slice(0, 10)}
        onSelectDateIso={(isoDate) => {
          setSelectedDateIso(isoDate);
          const timePart = remindDateTime.includes('T') ? remindDateTime.split('T')[1] : '09:00';
          setRemindDateTime(`${isoDate}T${timePart || '09:00'}`);
        }}
      />

      {mode === 'reminder' && (
        <div
          className="space-y-2 border-t pt-2"
          style={{ borderColor: 'var(--yesson-border-subtle)' }}
        >
          <div className="flex flex-wrap gap-1">
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                className="rounded-[5px] border px-2 py-0.5 text-[11px] yesson-hover cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
                onClick={() => setRemindDateTime(p.isoLocal)}
              >
                {p.label}
              </button>
            ))}
          </div>
          <input
            type="datetime-local"
            data-testid="mention-edit-datetime"
            value={remindDateTime}
            onChange={(e) => setRemindDateTime(e.target.value)}
            className="w-full rounded-[6px] border bg-transparent px-2 py-1 text-xs outline-none focus:border-[#2383e2]"
            style={{ borderColor: 'var(--yesson-border)' }}
          />
        </div>
      )}

      <div
        className="flex items-center justify-end gap-1.5 border-t pt-2"
        style={{ borderColor: 'var(--yesson-border-subtle)' }}
      >
        <button
          type="button"
          className="rounded-[6px] px-2.5 py-1 text-[11px] yesson-hover cursor-pointer"
          onClick={onClose}
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          data-testid="mention-date-edit-save"
          className="rounded-[6px] px-2.5 py-1 text-[11px] font-medium hover:brightness-95 cursor-pointer"
          style={{
            backgroundColor: 'var(--yesson-accent-bg)',
            color: 'var(--yesson-accent-fg)',
          }}
          onClick={handleSave}
        >
          {t('common.save')}
        </button>
      </div>
    </div>,
    document.body,
  );
}
