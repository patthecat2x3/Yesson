import { Extension, mergeAttributes, Node } from '@tiptap/core';
import { type EditorState, Plugin, PluginKey } from '@tiptap/pm/state';

export type MentionKind = 'person' | 'page' | 'date' | 'reminder';
export type MentionTrigger = '@' | '[[';

export interface MentionAttributes {
  kind: MentionKind;
  label: string;
  targetId: string | null;
  icon: string | null;
  remindAt: string | null;
  reminderId: string | null;
  trigger: MentionTrigger;
}

export interface MentionSuggestionState {
  active: boolean;
  trigger: MentionTrigger | null;
  query: string;
  from: number;
  to: number;
  isRemindMode: boolean;
  dismissedAtPos: number | null;
}

export const mentionSuggestionPluginKey = new PluginKey<MentionSuggestionState>(
  'yessonMentionSuggestion',
);

const DISMISS_META_KEY = 'yessonMentionDismiss';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    mention: {
      insertMention: (
        attrs: Partial<MentionAttributes> & { kind: MentionKind; label: string },
        replaceTrigger?: boolean,
      ) => ReturnType;
      updateMentionAt: (pos: number, attrs: Partial<MentionAttributes>) => ReturnType;
      dismissMentionSuggestion: () => ReturnType;
    };
  }
}

export interface DateMentionPreset {
  id: string;
  label: string;
  dateIso: string;
  display: string;
}

export function getDateMentionPresets(now: Date = new Date()): DateMentionPreset[] {
  const mk = (id: string, label: string, offsetDays: number): DateMentionPreset => {
    const d = new Date(now.getTime());
    d.setDate(d.getDate() + offsetDays);
    const iso = d.toISOString().slice(0, 10);
    const display = d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    return { id, label, dateIso: iso, display };
  };

  return [
    mk('today', 'Today', 0),
    mk('tomorrow', 'Tomorrow', 1),
    mk('next-week', 'Next week', 7),
    mk('yesterday', 'Yesterday', -1),
  ];
}

export function formatReminderLabel(remindAtIso: string): string {
  const date = new Date(remindAtIso);
  if (Number.isNaN(date.getTime())) {
    return remindAtIso;
  }
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getMentionSuggestionState(state: EditorState): MentionSuggestionState {
  return (
    mentionSuggestionPluginKey.getState(state) ?? {
      active: false,
      trigger: null,
      query: '',
      from: 0,
      to: 0,
      isRemindMode: false,
      dismissedAtPos: null,
    }
  );
}

const WIKILINK_TRIGGER_RE = /\[\[([^[\]\n]{0,60})$/;
const AT_TRIGGER_RE = /(?:^|\s)@([^\n@]{0,40})$/;

function computeMentionSuggestionState(
  state: EditorState,
  dismissedAtPos: number | null,
): MentionSuggestionState {
  const inactive: MentionSuggestionState = {
    active: false,
    trigger: null,
    query: '',
    from: 0,
    to: 0,
    isRemindMode: false,
    dismissedAtPos,
  };

  const { selection } = state;
  if (!selection.empty) {
    return { ...inactive, dismissedAtPos: null };
  }

  if (dismissedAtPos !== null && selection.from === dismissedAtPos) {
    return inactive;
  }

  const $from = selection.$from;
  if (!$from.parent.isTextblock || $from.parent.type.name === 'codeBlock') {
    return { ...inactive, dismissedAtPos: null };
  }

  const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC', '\uFFFC');
  const blockContentStart = $from.start();

  // Check `[[` first (page link + instant create-new-page)
  const wikiMatch = WIKILINK_TRIGGER_RE.exec(textBefore);
  if (wikiMatch) {
    const query = wikiMatch[1] ?? '';
    const startOffset = textBefore.lastIndexOf('[[');
    return {
      active: true,
      trigger: '[[',
      query,
      from: blockContentStart + startOffset,
      to: selection.from,
      isRemindMode: false,
      dismissedAtPos: null,
    };
  }

  // Check `@` trigger (Person, Page, Date, @remind)
  const atMatch = AT_TRIGGER_RE.exec(textBefore);
  if (atMatch) {
    const query = atMatch[1] ?? '';
    // Do not stay open after 2+ trailing spaces unless in @remind mode
    const lowerQ = query.toLowerCase();
    const isRemindMode =
      lowerQ === 'remind' || lowerQ.startsWith('remind ') || lowerQ.startsWith('reminder');
    if (!isRemindMode && /\s{2,}$/.test(query)) {
      return { ...inactive, dismissedAtPos: null };
    }
    const atOffset = textBefore.lastIndexOf('@');
    return {
      active: true,
      trigger: '@',
      query,
      from: blockContentStart + atOffset,
      to: selection.from,
      isRemindMode,
      dismissedAtPos: null,
    };
  }

  return { ...inactive, dismissedAtPos: null };
}

/**
 * Inline Mention node supporting `@` (Person, Page, Date, `@remind`) and `[[` (Page link).
 */
export const MentionNode = Node.create({
  name: 'mention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      kind: {
        default: 'page' as MentionKind,
        parseHTML: (el) => (el.getAttribute('data-mention-kind') as MentionKind) || 'page',
        renderHTML: (attrs) => ({ 'data-mention-kind': attrs['kind'] }),
      },
      label: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-mention-label') || el.textContent || '',
        renderHTML: (attrs) => ({ 'data-mention-label': attrs['label'] }),
      },
      targetId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-target-id') || null,
        renderHTML: (attrs) => (attrs['targetId'] ? { 'data-target-id': attrs['targetId'] } : {}),
      },
      icon: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-mention-icon') || null,
        renderHTML: (attrs) => (attrs['icon'] ? { 'data-mention-icon': attrs['icon'] } : {}),
      },
      remindAt: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-remind-at') || null,
        renderHTML: (attrs) => (attrs['remindAt'] ? { 'data-remind-at': attrs['remindAt'] } : {}),
      },
      reminderId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-reminder-id') || null,
        renderHTML: (attrs) =>
          attrs['reminderId'] ? { 'data-reminder-id': attrs['reminderId'] } : {},
      },
      trigger: {
        default: '@' as MentionTrigger,
        parseHTML: (el) => (el.getAttribute('data-mention-trigger') as MentionTrigger) || '@',
        renderHTML: (attrs) => ({ 'data-mention-trigger': attrs['trigger'] }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-yesson-mention]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const kind = (node.attrs['kind'] as MentionKind) || 'page';
    const label = String(node.attrs['label'] ?? '');
    const icon = typeof node.attrs['icon'] === 'string' ? node.attrs['icon'] : null;

    const prefix =
      kind === 'person'
        ? '@'
        : kind === 'reminder'
          ? '⏰ '
          : kind === 'date'
            ? '📅 '
            : icon
              ? `${icon} `
              : '📄 ';

    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-yesson-mention': 'true',
        class: `yesson-mention yesson-mention-${kind}`,
        contenteditable: 'false',
      }),
      `${prefix}${label}`,
    ];
  },

  renderText({ node }) {
    const kind = (node.attrs['kind'] as MentionKind) || 'page';
    const label = String(node.attrs['label'] ?? '');
    const trigger = (node.attrs['trigger'] as MentionTrigger) || '@';
    if (kind === 'page' && trigger === '[[') {
      return `[[${label}]]`;
    }
    if (kind === 'reminder') {
      return `@Remind ${label}`;
    }
    return `@${label}`;
  },
});

/**
 * O(1) cursor-textblock `@` and `[[` autocomplete suggestion plugin.
 */
export const MentionSuggestionExtension = Extension.create({
  name: 'mentionSuggestion',

  addCommands() {
    return {
      insertMention:
        (input, replaceTrigger = true) =>
        ({ state, tr, dispatch }) => {
          const mentionType = state.schema.nodes['mention'];
          if (!mentionType) return false;

          const attrs: MentionAttributes = {
            kind: input.kind,
            label: input.label,
            targetId: input.targetId ?? null,
            icon: input.icon ?? null,
            remindAt: input.remindAt ?? null,
            reminderId: input.reminderId ?? null,
            trigger: input.trigger ?? '@',
          };

          const node = mentionType.create(attrs);
          const space = state.schema.text(' ');
          const suggestion = getMentionSuggestionState(state);

          const rawFrom = replaceTrigger && suggestion.active ? suggestion.from : tr.selection.from;
          const rawTo = replaceTrigger && suggestion.active ? suggestion.to : tr.selection.to;
          const maxPos = tr.doc.content.size;
          const from = Math.max(0, Math.min(rawFrom, maxPos));
          const to = Math.max(from, Math.min(rawTo, maxPos));

          if (dispatch) {
            tr.replaceWith(from, to, [node, space]);
            dispatch(tr);
          }
          return true;
        },

      updateMentionAt:
        (pos, attrs) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== 'mention') return false;
          if (dispatch) {
            dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
          }
          return true;
        },

      dismissMentionSuggestion:
        () =>
        ({ state, dispatch }) => {
          if (dispatch) {
            dispatch(state.tr.setMeta(DISMISS_META_KEY, state.selection.from));
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<MentionSuggestionState>({
        key: mentionSuggestionPluginKey,
        state: {
          init: (_config, state) => computeMentionSuggestionState(state, null),
          apply(tr, prev, _oldState, newState) {
            const dismissPos = tr.getMeta(DISMISS_META_KEY) as number | undefined;
            if (typeof dismissPos === 'number') {
              return {
                active: false,
                trigger: null,
                query: '',
                from: 0,
                to: 0,
                isRemindMode: false,
                dismissedAtPos: dismissPos,
              };
            }
            if (!tr.docChanged && !tr.selectionSet) {
              return prev;
            }
            return computeMentionSuggestionState(newState, prev.dismissedAtPos);
          },
        },
      }),
    ];
  },
});
