import {
  type Editor,
  formatReminderLabel,
  getDateMentionPresets,
  type MentionSuggestionState,
} from '@yesson/editor';
import { Bell, Calendar, FilePlus2, FileText, User } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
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
  onCreateAndLinkPage: (title: string) => { id: string; title: string; icon: string };
  onScheduleReminder: (input: {
    title: string;
    remindAtIso: string;
    blockUuid: string | null;
  }) => { id: string };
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

function defaultRemindDateTimeLocal(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function buildMentionOptions(
  mentionState: MentionSuggestionState,
  pages: readonly WorkspacePageSummary[],
  people: readonly WorkspacePerson[],
): MentionOption[] {
  if (!mentionState.active) return [];
  const rawQuery = mentionState.query.trim();
  const normQ = normalizeForSearch(rawQuery);

  const matchingPages = pages.filter(
    (p) => !normQ || normalizeForSearch(p.title || 'Untitled').includes(normQ),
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

  // `@` trigger: Remind, People, Dates, Pages
  const opts: MentionOption[] = [];

  if (!normQ || 'remind'.includes(normQ) || 'reminder'.includes(normQ) || mentionState.isRemindMode) {
    opts.push({ key: 'remind:picker', kind: 'remind_trigger' });
  }

  const matchingPeople = people.filter(
    (p) =>
      !normQ ||
      normalizeForSearch(p.name).includes(normQ) ||
      normalizeForSearch(p.handle).includes(normQ),
  );
  for (const person of matchingPeople.slice(0, 4)) {
    opts.push({ key: `person:${person.id}`, kind: 'person', person });
  }

  const datePresets = getDateMentionPresets();
  const matchingDates = datePresets.filter(
    (d) =>
      !normQ ||
      normalizeForSearch(d.label).includes(normQ) ||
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

  for (const page of matchingPages.slice(0, 5)) {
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
  onCreateAndLinkPage,
  onScheduleReminder,
  onMentionPerson,
}: MentionPopoverProps) {
  const [remindPickerOpen, setRemindPickerOpen] = useState(false);
  const [remindDateTime, setRemindDateTime] = useState(defaultRemindDateTimeLocal);
  const [remindNote, setRemindNote] = useState('');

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

  const options = useMemo(
    () => buildMentionOptions(mentionState, pages, people),
    [mentionState, pages, people],
  );

  if (!mentionState.active) {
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

  const confirmReminder = () => {
    const parsed = new Date(remindDateTime);
    const iso = Number.isNaN(parsed.getTime())
      ? new Date(Date.now() + 60_000).toISOString()
      : parsed.toISOString();
    const blockUuid = getActiveBlockUuid(editor);
    const label = remindNote.trim()
      ? `${remindNote.trim()} · ${formatReminderLabel(iso)}`
      : formatReminderLabel(iso);

    const created = onScheduleReminder({
      title: remindNote.trim() || `Reminder (${formatReminderLabel(iso)})`,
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

  return (
    <div
      data-testid="mention-popover"
      role="listbox"
      aria-label={mentionState.trigger === '[[' ? 'Link page' : 'Mention'}
      className="fixed z-50 w-72 max-h-80 overflow-y-auto rounded-xl border p-1.5 shadow-xl text-xs"
      style={{
        top: Math.min(position.top + 24, window.innerHeight - 330),
        left: Math.min(position.left, window.innerWidth - 300),
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
      }}
      onMouseDown={(e) => {
        // Allow interacting with date/text inputs inside reminder picker
        if (
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLButtonElement
        ) {
          return;
        }
        e.preventDefault();
      }}
    >
      <div className="flex items-center justify-between px-2 py-1 text-[10px] font-semibold uppercase tracking-wider opacity-55">
        <span>
          {mentionState.trigger === '[['
            ? 'Link to page ([[)'
            : remindPickerOpen
              ? 'Schedule reminder (@remind)'
              : 'Mention person, page, date or @remind'}
        </span>
      </div>

      {remindPickerOpen ? (
        <div data-testid="mention-remind-picker" className="p-2 space-y-2.5">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium opacity-70">Remind at (date & time)</span>
            <input
              type="datetime-local"
              data-testid="mention-remind-datetime"
              value={remindDateTime}
              onChange={(e) => setRemindDateTime(e.target.value)}
              className="w-full rounded-md border bg-transparent px-2 py-1.5 text-xs outline-none focus:border-blue-500"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium opacity-70">Note (optional)</span>
            <input
              type="text"
              data-testid="mention-remind-note"
              value={remindNote}
              onChange={(e) => setRemindNote(e.target.value)}
              placeholder="Follow up on spec…"
              className="w-full rounded-md border bg-transparent px-2 py-1.5 text-xs outline-none focus:border-blue-500"
              style={{ borderColor: 'var(--yesson-border)' }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  confirmReminder();
                }
              }}
            />
          </label>
          <div className="flex items-center justify-end gap-1.5 pt-1">
            <button
              type="button"
              className="rounded-md px-2.5 py-1 text-[11px] hover:bg-neutral-500/15 cursor-pointer"
              onClick={() => {
                setRemindPickerOpen(false);
                editor.commands.dismissMentionSuggestion();
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="mention-remind-confirm"
              className="flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700 cursor-pointer"
              onClick={confirmReminder}
            >
              <Bell size={11} />
              Set reminder
            </button>
          </div>
        </div>
      ) : options.length === 0 ? (
        <div className="px-2 py-4 text-center opacity-60">No matches.</div>
      ) : (
        <div className="space-y-0.5">
          {options.map((opt, idx) => {
            const isSelected = idx === selectedIndex;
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
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left cursor-pointer ${
                  isSelected ? 'bg-blue-500/15' : 'hover:bg-neutral-500/10'
                }`}
                onMouseEnter={() => onSelectIndex(idx)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  executeOption(opt);
                }}
              >
                {opt.kind === 'page' && (
                  <>
                    <span className="text-sm">{opt.page.icon || '📄'}</span>
                    <span className="flex-1 truncate font-medium">{opt.page.title || 'Untitled'}</span>
                    <FileText size={11} className="opacity-45" />
                  </>
                )}
                {opt.kind === 'create_page' && (
                  <>
                    <FilePlus2 size={14} className="text-blue-500 shrink-0" />
                    <span className="flex-1 truncate font-medium text-blue-600 dark:text-blue-400">
                      Create new page “{opt.title}”
                    </span>
                  </>
                )}
                {opt.kind === 'person' && (
                  <>
                    <span className="text-sm">{opt.person.avatar}</span>
                    <div className="flex-1 min-w-0">
                      <div className="truncate font-medium">{opt.person.name}</div>
                      <div className="truncate text-[10px] opacity-55">@{opt.person.handle}</div>
                    </div>
                    <User size={11} className="opacity-45" />
                  </>
                )}
                {opt.kind === 'date' && (
                  <>
                    <Calendar size={13} className="opacity-65 shrink-0" />
                    <span className="flex-1 truncate font-medium">{opt.label}</span>
                    <span className="text-[10px] opacity-55">{opt.display}</span>
                  </>
                )}
                {opt.kind === 'remind_trigger' && (
                  <>
                    <Bell size={13} className="text-amber-500 shrink-0" />
                    <span className="flex-1 truncate font-medium">@remind — Set date & time</span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
