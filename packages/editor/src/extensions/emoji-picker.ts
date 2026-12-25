import { Extension } from '@tiptap/core';
import { type EditorState, Plugin, PluginKey } from '@tiptap/pm/state';

export interface EmojiItem {
  shortcode: string;
  emoji: string;
  keywords: readonly string[];
  category: 'smileys' | 'objects' | 'symbols' | 'nature' | 'work';
}

export const EMOJI_CATALOG: readonly EmojiItem[] = [
  // Smileys
  { shortcode: 'smile', emoji: '😄', keywords: ['happy', 'grin', 'joy'], category: 'smileys' },
  { shortcode: 'grin', emoji: '😁', keywords: ['smile', 'happy'], category: 'smileys' },
  { shortcode: 'joy', emoji: '😂', keywords: ['laugh', 'tears'], category: 'smileys' },
  { shortcode: 'wink', emoji: '😉', keywords: ['flirt'], category: 'smileys' },
  { shortcode: 'thinking', emoji: '🤔', keywords: ['hmm', 'wonder'], category: 'smileys' },
  { shortcode: 'sunglasses', emoji: '😎', keywords: ['cool'], category: 'smileys' },
  { shortcode: 'party', emoji: '🥳', keywords: ['celebrate', 'tada'], category: 'smileys' },
  {
    shortcode: 'thumbsup',
    emoji: '👍',
    keywords: ['+1', 'yes', 'approve', 'ok'],
    category: 'smileys',
  },
  { shortcode: 'thumbsdown', emoji: '👎', keywords: ['-1', 'no'], category: 'smileys' },
  { shortcode: 'clap', emoji: '👏', keywords: ['applause', 'bravo'], category: 'smileys' },
  { shortcode: 'wave', emoji: '👋', keywords: ['hello', 'hi'], category: 'smileys' },
  { shortcode: 'eyes', emoji: '👀', keywords: ['look', 'watch', 'review'], category: 'smileys' },
  // Work & Docs
  { shortcode: 'memo', emoji: '📝', keywords: ['note', 'write', 'doc'], category: 'work' },
  { shortcode: 'page', emoji: '📄', keywords: ['document', 'file'], category: 'work' },
  { shortcode: 'book', emoji: '📖', keywords: ['read', 'wiki', 'docs'], category: 'work' },
  { shortcode: 'folder', emoji: '📁', keywords: ['directory'], category: 'work' },
  { shortcode: 'calendar', emoji: '📅', keywords: ['date', 'schedule'], category: 'work' },
  { shortcode: 'pin', emoji: '📌', keywords: ['pushpin', 'sticky'], category: 'work' },
  { shortcode: 'link', emoji: '🔗', keywords: ['url', 'chain'], category: 'work' },
  {
    shortcode: 'bulb',
    emoji: '💡',
    keywords: ['idea', 'tip', 'callout', 'light'],
    category: 'work',
  },
  { shortcode: 'wrench', emoji: '🔧', keywords: ['tool', 'fix', 'build'], category: 'work' },
  { shortcode: 'gear', emoji: '⚙️', keywords: ['settings', 'config'], category: 'work' },
  { shortcode: 'lock', emoji: '🔒', keywords: ['security', 'private'], category: 'work' },
  { shortcode: 'key', emoji: '🔑', keywords: ['auth', 'access'], category: 'work' },
  { shortcode: 'chart', emoji: '📊', keywords: ['metrics', 'data', 'stats'], category: 'work' },
  { shortcode: 'bug', emoji: '🐛', keywords: ['issue', 'defect'], category: 'work' },
  // Symbols
  { shortcode: 'check', emoji: '✅', keywords: ['done', 'pass', 'green'], category: 'symbols' },
  { shortcode: 'x', emoji: '❌', keywords: ['cross', 'fail', 'no'], category: 'symbols' },
  { shortcode: 'warning', emoji: '⚠️', keywords: ['alert', 'caution'], category: 'symbols' },
  { shortcode: 'info', emoji: 'ℹ️', keywords: ['information'], category: 'symbols' },
  { shortcode: 'question', emoji: '❓', keywords: ['help', 'ask'], category: 'symbols' },
  { shortcode: 'star', emoji: '⭐', keywords: ['favorite', 'bookmark'], category: 'symbols' },
  { shortcode: 'sparkles', emoji: '✨', keywords: ['shine', 'clean', 'new'], category: 'symbols' },
  { shortcode: 'zap', emoji: '⚡', keywords: ['fast', 'lightning', 'bolt'], category: 'symbols' },
  { shortcode: 'fire', emoji: '🔥', keywords: ['hot', 'lit', 'flame'], category: 'symbols' },
  { shortcode: 'heart', emoji: '❤️', keywords: ['love', 'red'], category: 'symbols' },
  { shortcode: '100', emoji: '💯', keywords: ['perfect', 'score'], category: 'symbols' },
  // Objects & Nature
  { shortcode: 'rocket', emoji: '🚀', keywords: ['launch', 'ship', 'deploy'], category: 'objects' },
  { shortcode: 'tada', emoji: '🎉', keywords: ['celebration', 'congrats'], category: 'objects' },
  { shortcode: 'target', emoji: '🎯', keywords: ['goal', 'bullseye'], category: 'objects' },
  { shortcode: 'trophy', emoji: '🏆', keywords: ['win', 'award'], category: 'objects' },
  { shortcode: 'bell', emoji: '🔔', keywords: ['notification', 'reminder'], category: 'objects' },
  { shortcode: 'clock', emoji: '🕒', keywords: ['time', 'timer'], category: 'objects' },
  { shortcode: 'coffee', emoji: '☕', keywords: ['tea', 'break'], category: 'objects' },
  { shortcode: 'globe', emoji: '🌐', keywords: ['web', 'world', 'publish'], category: 'nature' },
  { shortcode: 'seedling', emoji: '🌱', keywords: ['grow', 'plant', 'start'], category: 'nature' },
  { shortcode: 'sun', emoji: '☀️', keywords: ['light', 'day'], category: 'nature' },
  { shortcode: 'moon', emoji: '🌙', keywords: ['dark', 'night'], category: 'nature' },
];

export interface EmojiPickerState {
  active: boolean;
  query: string;
  from: number;
  to: number;
  items: readonly EmojiItem[];
}

export const emojiPickerPluginKey = new PluginKey<EmojiPickerState>('yessonEmojiPicker');

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    emojiPicker: {
      insertEmoji: (emoji: string, replaceTrigger?: boolean) => ReturnType;
      dismissEmojiPicker: () => ReturnType;
    };
  }
}

export function filterEmoji(
  query: string,
  catalog: readonly EmojiItem[] = EMOJI_CATALOG,
): readonly EmojiItem[] {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) {
    return catalog.slice(0, 12);
  }
  return catalog.filter(
    (item) =>
      item.shortcode.toLowerCase().includes(normalized) ||
      item.keywords.some((kw) => kw.toLowerCase().includes(normalized)),
  );
}

export function getEmojiPickerState(state: EditorState): EmojiPickerState {
  return (
    emojiPickerPluginKey.getState(state) ?? {
      active: false,
      query: '',
      from: 0,
      to: 0,
      items: [],
    }
  );
}

const EMOJI_TRIGGER_RE = /(?:^|\s):([a-z0-9_+-]{1,24})$/i;

function computeEmojiPickerState(
  state: EditorState,
  catalog: readonly EmojiItem[],
): EmojiPickerState {
  const { selection } = state;
  if (!selection.empty) {
    return { active: false, query: '', from: 0, to: 0, items: [] };
  }
  const $from = selection.$from;
  if (!$from.parent.isTextblock || $from.parent.type.name === 'codeBlock') {
    return { active: false, query: '', from: 0, to: 0, items: [] };
  }
  const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC', '\uFFFC');
  const match = EMOJI_TRIGGER_RE.exec(textBefore);
  if (!match) {
    return { active: false, query: '', from: 0, to: 0, items: [] };
  }
  const query = match[1] ?? '';
  const colonOffsetInParent = textBefore.lastIndexOf(':');
  const blockContentStart = $from.start();
  const items = filterEmoji(query, catalog);
  return {
    active: items.length > 0,
    query,
    from: blockContentStart + colonOffsetInParent,
    to: selection.from,
    items,
  };
}

export interface EmojiPickerOptions {
  customEmojis: readonly EmojiItem[];
}

/**
 * Inline `:emoji:` picker extension (SDD-01 §2.2).
 * Evaluates only the cursor's current textblock (O(1)).
 */
export const EmojiPickerExtension = Extension.create<EmojiPickerOptions>({
  name: 'emojiPicker',

  addOptions() {
    return {
      customEmojis: [],
    };
  },

  addCommands() {
    return {
      insertEmoji:
        (emoji: string, replaceTrigger = true) =>
        ({ state, dispatch }) => {
          const pickerState = getEmojiPickerState(state);
          if (replaceTrigger && pickerState.active) {
            if (dispatch) {
              dispatch(state.tr.insertText(emoji, pickerState.from, pickerState.to));
            }
            return true;
          }
          if (dispatch) {
            dispatch(state.tr.insertText(emoji, state.selection.from, state.selection.to));
          }
          return true;
        },
      dismissEmojiPicker:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            dispatch(tr.setMeta(emojiPickerPluginKey, { dismissed: true }));
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const catalog =
      this.options.customEmojis.length > 0
        ? [...this.options.customEmojis, ...EMOJI_CATALOG]
        : EMOJI_CATALOG;

    return [
      new Plugin<EmojiPickerState>({
        key: emojiPickerPluginKey,
        state: {
          init: (_config, state) => computeEmojiPickerState(state, catalog),
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(emojiPickerPluginKey) as { dismissed?: boolean } | undefined;
            if (meta?.dismissed) {
              return { active: false, query: '', from: 0, to: 0, items: [] };
            }
            if (!tr.docChanged && !tr.selectionSet) {
              return prev;
            }
            return computeEmojiPickerState(newState, catalog);
          },
        },
      }),
    ];
  },
});
