import { Extension } from '@tiptap/core';
import { type EditorState, Plugin, PluginKey } from '@tiptap/pm/state';

export interface SlashCommandItem {
  id: string;
  label: string;
  keywords: readonly string[];
  nodeType: string;
}

/**
 * Notion-parity slash menu command catalog (strictly zero AI commands per R1).
 */
export const SLASH_MENU_COMMANDS: readonly SlashCommandItem[] = [
  { id: 'paragraph', label: 'Text', keywords: ['text', 'paragraph', 'p'], nodeType: 'paragraph' },
  { id: 'heading_1', label: 'Heading 1', keywords: ['h1', 'heading', 'title'], nodeType: 'heading' },
  { id: 'heading_2', label: 'Heading 2', keywords: ['h2', 'heading', 'subtitle'], nodeType: 'heading' },
  { id: 'heading_3', label: 'Heading 3', keywords: ['h3', 'heading'], nodeType: 'heading' },
  { id: 'heading_4', label: 'Heading 4', keywords: ['h4', 'heading'], nodeType: 'heading' },
  { id: 'toggle_heading_1', label: 'Toggle heading 1', keywords: ['th1', 'toggle', 'heading'], nodeType: 'toggleHeading' },
  { id: 'toggle_heading_2', label: 'Toggle heading 2', keywords: ['th2', 'toggle', 'heading'], nodeType: 'toggleHeading' },
  { id: 'toggle_heading_3', label: 'Toggle heading 3', keywords: ['th3', 'toggle', 'heading'], nodeType: 'toggleHeading' },
  { id: 'todo', label: 'To-do list', keywords: ['todo', 'checkbox', 'task', 'check'], nodeType: 'taskList' },
  { id: 'bullet_list', label: 'Bulleted list', keywords: ['bullet', 'ul', 'list'], nodeType: 'bulletList' },
  { id: 'ordered_list', label: 'Numbered list', keywords: ['number', 'ol', 'list'], nodeType: 'orderedList' },
  { id: 'toggle', label: 'Toggle list', keywords: ['toggle', 'collapse', 'details'], nodeType: 'toggle' },
  { id: 'quote', label: 'Quote', keywords: ['quote', 'blockquote'], nodeType: 'blockquote' },
  { id: 'callout', label: 'Callout', keywords: ['callout', 'note', 'box', 'info'], nodeType: 'callout' },
  { id: 'code_block', label: 'Code', keywords: ['code', 'snippet', 'fence'], nodeType: 'codeBlock' },
  { id: 'divider', label: 'Divider', keywords: ['divider', 'hr', 'line'], nodeType: 'horizontalRule' },
  { id: 'child_page', label: 'Page', keywords: ['page', 'subpage', 'child'], nodeType: 'childPage' },
  { id: 'link_to_page', label: 'Link to page', keywords: ['link', 'reference', 'page'], nodeType: 'linkToPage' },
];

export interface SlashMenuState {
  active: boolean;
  query: string;
  from: number;
  to: number;
  items: readonly SlashCommandItem[];
}

export const slashMenuPluginKey = new PluginKey<SlashMenuState>('yessonSlashMenu');

export function filterSlashCommands(
  query: string,
  catalog: readonly SlashCommandItem[] = SLASH_MENU_COMMANDS,
): readonly SlashCommandItem[] {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) {
    return catalog;
  }
  return catalog.filter(
    (item) =>
      item.label.toLowerCase().includes(normalized) ||
      item.id.toLowerCase().includes(normalized) ||
      item.keywords.some((kw) => kw.includes(normalized)),
  );
}

export function getSlashMenuState(state: EditorState): SlashMenuState {
  return (
    slashMenuPluginKey.getState(state) ?? {
      active: false,
      query: '',
      from: 0,
      to: 0,
      items: [],
    }
  );
}

const SLASH_TRIGGER_RE = /(?:^|\s)\/([a-z0-9_-]*)$/i;

function computeSlashState(state: EditorState): SlashMenuState {
  const { selection } = state;
  if (!selection.empty) {
    return { active: false, query: '', from: 0, to: 0, items: [] };
  }
  const $from = selection.$from;
  if (!$from.parent.isTextblock || $from.parent.type.name === 'codeBlock') {
    return { active: false, query: '', from: 0, to: 0, items: [] };
  }
  const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC', '\uFFFC');
  const match = SLASH_TRIGGER_RE.exec(textBefore);
  if (!match) {
    return { active: false, query: '', from: 0, to: 0, items: [] };
  }
  const query = match[1] ?? '';
  const slashOffsetInParent = textBefore.lastIndexOf('/');
  const blockContentStart = $from.start();
  return {
    active: true,
    query,
    from: blockContentStart + slashOffsetInParent,
    to: selection.from,
    items: filterSlashCommands(query),
  };
}

/**
 * Lightweight ProseMirror slash-menu trigger.
 * Evaluates ONLY the cursor's current textblock (O(1) regardless of document block count).
 */
export const SlashMenuExtension = Extension.create({
  name: 'slashMenu',

  addProseMirrorPlugins() {
    return [
      new Plugin<SlashMenuState>({
        key: slashMenuPluginKey,
        state: {
          init: (_config, state) => computeSlashState(state),
          apply(tr, prev, _oldState, newState) {
            if (!tr.docChanged && !tr.selectionSet) {
              return prev;
            }
            return computeSlashState(newState);
          },
        },
      }),
    ];
  },
});
