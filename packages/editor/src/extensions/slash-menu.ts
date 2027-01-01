import { Extension } from '@tiptap/core';
import { type EditorState, Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { getEmojiPickerState } from './emoji-picker.js';
import { getDateMentionPresets, getMentionSuggestionState } from './mention.js';
import {
  NOTION_COLOR_PALETTE,
  type NotionBackgroundColor,
  type NotionColorHue,
} from './notion-color.js';
import { editorText, getLocalizedCommandLabel } from './localization.js';

export type SlashCommandCategory =
  | 'Basic blocks'
  | 'Databases'
  | 'Media & Embeds'
  | 'Layout & Tables'
  | 'Inline'
  | 'Advanced blocks'
  | 'Colors';

export interface SlashCommandItem {
  id: string;
  label: string;
  description: string;
  category: SlashCommandCategory;
  icon: string;
  keywords: readonly string[];
  nodeType: string;
  shortcutHint?: string;
  colorHue?: NotionColorHue;
  backgroundColor?: NotionBackgroundColor;
}

const COLOR_TEXT_COMMANDS: SlashCommandItem[] = NOTION_COLOR_PALETTE.map((entry) => ({
  id: `color_${entry.hue}`,
  label: `${entry.label} text`,
  description: `Set block text color to ${entry.label.toLowerCase()}.`,
  category: 'Colors',
  icon: 'A',
  keywords: [entry.hue, `${entry.hue} text`, 'color', 'text color'],
  nodeType: 'color',
  colorHue: entry.hue,
}));

const COLOR_BG_COMMANDS: SlashCommandItem[] = NOTION_COLOR_PALETTE.map((entry) => ({
  id: `bg_${entry.hue}`,
  label: `${entry.label} background`,
  description: `Highlight block with ${entry.label.toLowerCase()} background.`,
  category: 'Colors',
  icon: 'A',
  keywords: [
    `${entry.hue} background`,
    `${entry.hue} bg`,
    entry.backgroundKey,
    'background',
    'highlight',
    'color',
  ],
  nodeType: 'color',
  backgroundColor: entry.backgroundKey,
}));

/**
 * Categorized 2026 Notion-parity slash menu command catalog (strictly zero AI commands per R1).
 */
export const SLASH_MENU_COMMANDS: readonly SlashCommandItem[] = [
  // Basic blocks
  {
    id: 'paragraph',
    label: 'Text',
    description: 'Start writing with plain text.',
    category: 'Basic blocks',
    icon: 'Aa',
    keywords: ['text', 'paragraph', 'p', 'plain'],
    nodeType: 'paragraph',
  },
  {
    id: 'heading_1',
    label: 'Heading 1',
    description: 'Big section heading.',
    category: 'Basic blocks',
    icon: 'H1',
    keywords: ['h1', 'heading 1', 'heading', 'title'],
    nodeType: 'heading',
    shortcutHint: '#',
  },
  {
    id: 'heading_2',
    label: 'Heading 2',
    description: 'Medium section heading.',
    category: 'Basic blocks',
    icon: 'H2',
    keywords: ['h2', 'heading 2', 'heading', 'subtitle'],
    nodeType: 'heading',
    shortcutHint: '##',
  },
  {
    id: 'heading_3',
    label: 'Heading 3',
    description: 'Small section heading.',
    category: 'Basic blocks',
    icon: 'H3',
    keywords: ['h3', 'heading 3', 'heading'],
    nodeType: 'heading',
    shortcutHint: '###',
  },
  {
    id: 'heading_4',
    label: 'Heading 4',
    description: 'Compact section heading.',
    category: 'Basic blocks',
    icon: 'H4',
    keywords: ['h4', 'heading 4', 'heading'],
    nodeType: 'heading',
    shortcutHint: '####',
  },
  {
    id: 'toggle_heading_1',
    label: 'Toggle heading 1',
    description: 'Collapsible big heading.',
    category: 'Basic blocks',
    icon: '▸H1',
    keywords: ['th1', 'toggle heading 1', 'toggle', 'heading'],
    nodeType: 'toggleHeading',
    shortcutHint: '>#',
  },
  {
    id: 'toggle_heading_2',
    label: 'Toggle heading 2',
    description: 'Collapsible medium heading.',
    category: 'Basic blocks',
    icon: '▸H2',
    keywords: ['th2', 'toggle heading 2', 'toggle', 'heading'],
    nodeType: 'toggleHeading',
    shortcutHint: '>##',
  },
  {
    id: 'toggle_heading_3',
    label: 'Toggle heading 3',
    description: 'Collapsible small heading.',
    category: 'Basic blocks',
    icon: '▸H3',
    keywords: ['th3', 'toggle heading 3', 'toggle', 'heading'],
    nodeType: 'toggleHeading',
    shortcutHint: '>###',
  },
  {
    id: 'todo',
    label: 'To-do list',
    description: 'Track tasks with a checkbox.',
    category: 'Basic blocks',
    icon: '☑',
    keywords: ['todo', 'to do', 'to-do', 'checkbox', 'task', 'check'],
    nodeType: 'taskList',
    shortcutHint: '[]',
  },
  {
    id: 'bullet_list',
    label: 'Bulleted list',
    description: 'Create a simple bulleted list.',
    category: 'Basic blocks',
    icon: '•',
    keywords: ['bullet', 'bulleted list', 'ul', 'list'],
    nodeType: 'bulletList',
    shortcutHint: '-',
  },
  {
    id: 'ordered_list',
    label: 'Numbered list',
    description: 'Create a list with numbering.',
    category: 'Basic blocks',
    icon: '1.',
    keywords: ['number', 'numbered list', 'ol', 'list'],
    nodeType: 'orderedList',
    shortcutHint: '1.',
  },
  {
    id: 'toggle',
    label: 'Toggle list',
    description: 'Toggles can hide and show content inside.',
    category: 'Basic blocks',
    icon: '▸',
    keywords: ['toggle', 'toggle list', 'collapse', 'details'],
    nodeType: 'toggle',
    shortcutHint: '>',
  },
  {
    id: 'quote',
    label: 'Quote',
    description: 'Capture a quote.',
    category: 'Basic blocks',
    icon: '❝',
    keywords: ['quote', 'blockquote'],
    nodeType: 'blockquote',
    shortcutHint: '"',
  },
  {
    id: 'callout',
    label: 'Callout',
    description: 'Make writing stand out.',
    category: 'Basic blocks',
    icon: '💡',
    keywords: ['callout', 'note', 'box', 'info'],
    nodeType: 'callout',
  },
  {
    id: 'divider',
    label: 'Divider',
    description: 'Visually divide blocks.',
    category: 'Basic blocks',
    icon: '―',
    keywords: ['divider', 'hr', 'line', 'separator'],
    nodeType: 'horizontalRule',
    shortcutHint: '---',
  },
  {
    id: 'child_page',
    label: 'Page',
    description: 'Embed a sub-page inside this page.',
    category: 'Basic blocks',
    icon: '📄',
    keywords: ['page', 'subpage', 'child', 'child page'],
    nodeType: 'childPage',
  },
  {
    id: 'link_to_page',
    label: 'Link to page',
    description: 'Link to an existing page.',
    category: 'Basic blocks',
    icon: '↗',
    keywords: ['link', 'link to page', 'reference', 'page'],
    nodeType: 'linkToPage',
  },

  // Databases (Core + All 12 individual view shortcuts)
  {
    id: 'database_inline',
    label: 'Database - Inline',
    description: 'Create an inline database inside this page.',
    category: 'Databases',
    icon: '▦',
    keywords: ['database', 'db', 'inline', 'collection', 'database - inline'],
    nodeType: 'inlineDatabase',
  },
  {
    id: 'database_full_page',
    label: 'Database - Full page',
    description: 'Create a full-page database as a sub-page.',
    category: 'Databases',
    icon: '▤',
    keywords: ['database', 'db', 'full', 'page', 'collection', 'database - full page'],
    nodeType: 'childPage',
  },
  {
    id: 'linked_database',
    label: 'Linked view of database',
    description: 'Embed a live synced view of an existing database.',
    category: 'Databases',
    icon: '↗▦',
    keywords: ['linked', 'view', 'database', 'db', 'mirror', 'linked view of database'],
    nodeType: 'linkedDatabase',
  },
  {
    id: 'db_view_table',
    label: 'Table view',
    description: 'Add an inline database starting in Table view.',
    category: 'Databases',
    icon: '▦',
    keywords: ['table view', 'database table', 'db table', 'spreadsheet'],
    nodeType: 'inlineDatabase',
  },
  {
    id: 'db_view_board',
    label: 'Board view',
    description: 'Add an inline database starting in Kanban Board view.',
    category: 'Databases',
    icon: '▥',
    keywords: ['board view', 'kanban', 'board', 'database board'],
    nodeType: 'inlineDatabase',
  },
  {
    id: 'db_view_gallery',
    label: 'Gallery view',
    description: 'Add an inline database starting in Gallery card view.',
    category: 'Databases',
    icon: '⊞',
    keywords: ['gallery view', 'gallery', 'cards', 'grid'],
    nodeType: 'inlineDatabase',
  },
  {
    id: 'db_view_list',
    label: 'List view',
    description: 'Add an inline database starting in compact List view.',
    category: 'Databases',
    icon: '☰',
    keywords: ['list view', 'database list'],
    nodeType: 'inlineDatabase',
  },
  {
    id: 'db_view_calendar',
    label: 'Calendar view',
    description: 'Add an inline database starting in Calendar view.',
    category: 'Databases',
    icon: '📅',
    keywords: ['calendar view', 'calendar', 'schedule', 'dates'],
    nodeType: 'inlineDatabase',
  },
  {
    id: 'db_view_timeline',
    label: 'Timeline view',
    description: 'Add an inline database starting in Gantt Timeline view.',
    category: 'Databases',
    icon: '━',
    keywords: ['timeline view', 'timeline', 'gantt', 'roadmap'],
    nodeType: 'inlineDatabase',
  },
  {
    id: 'db_view_chart',
    label: 'Chart view',
    description: 'Add an inline database starting in Chart view.',
    category: 'Databases',
    icon: '📊',
    keywords: ['chart view', 'chart', 'bar', 'line', 'donut', 'analytics'],
    nodeType: 'inlineDatabase',
  },
  {
    id: 'db_view_feed',
    label: 'Feed view',
    description: 'Add an inline database starting in Feed stream view.',
    category: 'Databases',
    icon: '📰',
    keywords: ['feed view', 'feed', 'stream', 'updates'],
    nodeType: 'inlineDatabase',
  },
  {
    id: 'db_view_map',
    label: 'Map view',
    description: 'Add an inline database starting in interactive Map view.',
    category: 'Databases',
    icon: '🗺',
    keywords: ['map view', 'map', 'place', 'location', 'geo'],
    nodeType: 'inlineDatabase',
  },
  {
    id: 'db_view_form',
    label: 'Form view',
    description: 'Add an inline database starting in shareable Form view.',
    category: 'Databases',
    icon: '📝',
    keywords: ['form view', 'form', 'intake', 'survey'],
    nodeType: 'inlineDatabase',
  },
  {
    id: 'db_view_dashboard',
    label: 'Dashboard view',
    description: 'Combine KPIs, charts, and linked views in a Dashboard.',
    category: 'Databases',
    icon: '◫',
    keywords: ['dashboard view', 'dashboard', 'kpi', 'metrics'],
    nodeType: 'inlineDatabase',
  },
  {
    id: 'db_view_custom',
    label: 'Custom view',
    description: 'Build a sandboxed custom HTML/JS view for your database.',
    category: 'Databases',
    icon: '⌘',
    keywords: ['custom view', 'custom', 'html view', 'widget'],
    nodeType: 'inlineDatabase',
  },

  // Media & Embeds
  {
    id: 'image',
    label: 'Image',
    description: 'Upload or embed an image with resize & lightbox.',
    category: 'Media & Embeds',
    icon: '🖼️',
    keywords: ['image', 'img', 'photo', 'picture', 'upload'],
    nodeType: 'imageBlock',
  },
  {
    id: 'video',
    label: 'Video',
    description: 'Upload or embed a video with native controls.',
    category: 'Media & Embeds',
    icon: '🎬',
    keywords: ['video', 'movie', 'mp4', 'webm'],
    nodeType: 'videoBlock',
  },
  {
    id: 'audio',
    label: 'Audio',
    description: 'Upload or embed an audio player.',
    category: 'Media & Embeds',
    icon: '🎵',
    keywords: ['audio', 'sound', 'mp3', 'podcast'],
    nodeType: 'audioBlock',
  },
  {
    id: 'file',
    label: 'File',
    description: 'Upload a downloadable file attachment.',
    category: 'Media & Embeds',
    icon: '📎',
    keywords: ['file', 'attachment', 'upload', 'download'],
    nodeType: 'fileBlock',
  },
  {
    id: 'pdf',
    label: 'PDF',
    description: 'Embed an inline scrollable PDF viewer.',
    category: 'Media & Embeds',
    icon: '📑',
    keywords: ['pdf', 'document', 'viewer'],
    nodeType: 'pdfBlock',
  },
  {
    id: 'bookmark',
    label: 'Web bookmark',
    description: 'Save a link as a rich visual preview card.',
    category: 'Media & Embeds',
    icon: '🔖',
    keywords: ['bookmark', 'web bookmark', 'link', 'preview', 'url', 'unfurl'],
    nodeType: 'bookmarkBlock',
  },
  {
    id: 'embed',
    label: 'Embed',
    description: 'Embed YouTube, Figma, Miro, Docs, Loom, CodePen, or iframe.',
    category: 'Media & Embeds',
    icon: '🌐',
    keywords: ['embed', 'iframe', 'youtube', 'figma', 'miro', 'loom', 'codepen', 'gist', 'maps'],
    nodeType: 'embedBlock',
  },
  {
    id: 'html',
    label: 'HTML',
    description: 'Create or upload an interactive sandboxed HTML block.',
    category: 'Media & Embeds',
    icon: '</>',
    keywords: ['html', 'custom html', 'widget', 'prototype', 'interactive'],
    nodeType: 'htmlBlock',
  },

  // Layout & Tables
  {
    id: 'simple_table',
    label: 'Table',
    description: 'Add a simple tabular grid.',
    category: 'Layout & Tables',
    icon: '⊞',
    keywords: ['table', 'simple table', 'grid', 'rows', 'spreadsheet'],
    nodeType: 'simpleTable',
  },
  {
    id: 'columns_2',
    label: '2 columns',
    description: 'Create 2 columns of blocks side by side.',
    category: 'Layout & Tables',
    icon: '▯▯',
    keywords: ['2col', '2 columns', 'columns', 'split', 'layout', 'two columns'],
    nodeType: 'columnList',
  },
  {
    id: 'columns_3',
    label: '3 columns',
    description: 'Create 3 columns of blocks side by side.',
    category: 'Layout & Tables',
    icon: '▯▯▯',
    keywords: ['3col', '3 columns', 'columns', 'split', 'layout', 'three columns'],
    nodeType: 'columnList',
  },
  {
    id: 'columns_4',
    label: '4 columns',
    description: 'Create 4 columns of blocks side by side.',
    category: 'Layout & Tables',
    icon: '▯▯▯▯',
    keywords: ['4col', '4 columns', 'columns', 'split', 'layout', 'four columns'],
    nodeType: 'columnList',
  },
  {
    id: 'columns_5',
    label: '5 columns',
    description: 'Create 5 columns of blocks side by side.',
    category: 'Layout & Tables',
    icon: '▯▯▯▯▯',
    keywords: ['5col', '5 columns', 'columns', 'split', 'layout', 'five columns'],
    nodeType: 'columnList',
  },
  {
    id: 'tabs',
    label: 'Tabs',
    description: 'Organize content into switchable horizontal tabs.',
    category: 'Layout & Tables',
    icon: '▭',
    keywords: ['tabs', 'tabbed', 'panels', 'layout', 'sections'],
    nodeType: 'tabsBlock',
  },

  // Inline
  {
    id: 'today',
    label: 'Today',
    description: 'Insert today’s date mention inline.',
    category: 'Inline',
    icon: '📅',
    keywords: ['today', 'date', 'now', 'calendar'],
    nodeType: 'mention',
  },
  {
    id: 'remind',
    label: 'Reminder',
    description: 'Schedule a date & time reminder inline.',
    category: 'Inline',
    icon: '⏰',
    keywords: ['remind', 'reminder', 'alarm', 'schedule', 'alert'],
    nodeType: 'mention',
    shortcutHint: '@remind',
  },
  {
    id: 'emoji',
    label: 'Emoji',
    description: 'Open the inline emoji picker.',
    category: 'Inline',
    icon: '😊',
    keywords: ['emoji', 'smiley', 'emoticon', 'icon'],
    nodeType: 'text',
    shortcutHint: ':',
  },
  {
    id: 'inline_equation',
    label: 'Inline equation',
    description: 'Insert an inline KaTeX math expression.',
    category: 'Inline',
    icon: '√x',
    keywords: ['inline', 'inline equation', 'equation', 'math', 'katex'],
    nodeType: 'inlineEquation',
    shortcutHint: '$$',
  },

  // Advanced blocks
  {
    id: 'button',
    label: 'Button',
    description: 'Run custom actions like inserting blocks or updating databases with 1 click.',
    category: 'Advanced blocks',
    icon: '⚡',
    keywords: ['button', 'action', 'automation', 'click', 'workflow', 'insert'],
    nodeType: 'buttonBlock',
  },
  {
    id: 'code_block',
    label: 'Code',
    description: 'Capture a code snippet with syntax highlighting.',
    category: 'Advanced blocks',
    icon: '</>',
    keywords: ['code', 'snippet', 'fence', 'syntax'],
    nodeType: 'codeBlock',
    shortcutHint: '```',
  },
  {
    id: 'mermaid',
    label: 'Mermaid diagram',
    description: 'Flowchart, sequence, or diagram with live preview.',
    category: 'Advanced blocks',
    icon: '◇',
    keywords: ['mermaid', 'diagram', 'flowchart', 'chart'],
    nodeType: 'codeBlock',
  },
  {
    id: 'block_equation',
    label: 'Block equation',
    description: 'Display a centered LaTeX / KaTeX math formula.',
    category: 'Advanced blocks',
    icon: '∑',
    keywords: ['equation', 'block equation', 'math', 'katex', 'latex', 'formula'],
    nodeType: 'blockEquation',
    shortcutHint: '$$',
  },
  {
    id: 'synced_block',
    label: 'Synced block',
    description: 'Sync content live across multiple pages.',
    category: 'Advanced blocks',
    icon: '⇄',
    keywords: ['sync', 'synced', 'synced block', 'mirror', 'reuse'],
    nodeType: 'syncedBlock',
  },
  {
    id: 'table_of_contents',
    label: 'Table of contents',
    description: 'Show an outline of headings on this page.',
    category: 'Advanced blocks',
    icon: '☰',
    keywords: ['toc', 'table of contents', 'outline', 'contents', 'headings'],
    nodeType: 'tableOfContents',
  },
  {
    id: 'breadcrumb',
    label: 'Breadcrumb',
    description: 'Show the current page ancestor path.',
    category: 'Advanced blocks',
    icon: '›',
    keywords: ['breadcrumb', 'path', 'navigation', 'ancestors'],
    nodeType: 'breadcrumb',
  },

  // Colors (10 Text + 10 Background)
  ...COLOR_TEXT_COMMANDS,
  ...COLOR_BG_COMMANDS,
];

export interface SlashMenuState {
  active: boolean;
  query: string;
  from: number;
  to: number;
  items: readonly SlashCommandItem[];
  /** Non-null when opened via `+` gutter button without inserting a literal `/` character. */
  forcedFrom: number | null;
  focused: boolean;
}

export const slashMenuPluginKey = new PluginKey<SlashMenuState>('yessonSlashMenu');

function normalizeQuery(text: string): string {
  return text.toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function fuzzySubsequenceScore(query: string, target: string): number {
  let qi = 0;
  let score = 0;
  let consecutive = 0;
  for (let ti = 0; ti < target.length && qi < query.length; ti += 1) {
    if (target[ti] === query[qi]) {
      qi += 1;
      consecutive += 1;
      score += consecutive * 2;
    } else {
      consecutive = 0;
    }
  }
  return qi === query.length ? score : -1;
}

function stripDiacritics(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
}

function searchKeywords(item: SlashCommandItem): readonly string[] {
  const label = getLocalizedCommandLabel(item.id)?.normalize('NFC');
  return label && label !== item.label
    ? [...item.keywords, label, stripDiacritics(label)]
    : item.keywords;
}

export function filterSlashCommands(
  query: string,
  catalog: readonly SlashCommandItem[] = SLASH_MENU_COMMANDS,
): readonly SlashCommandItem[] {
  const rawNormalized = query.trim().toLowerCase();
  const normalized = normalizeQuery(query.normalize('NFC'));
  if (normalized.length === 0) {
    return catalog;
  }
  const compactQuery = normalized.replace(/\s+/g, '');

  const directMatches: Array<{ item: SlashCommandItem; rank: number }> = [];
  const fuzzyMatches: Array<{ item: SlashCommandItem; rank: number }> = [];

  for (const item of catalog) {
    const keywords = searchKeywords(item);
    const labelNorm = normalizeQuery(item.label);
    const idNorm = normalizeQuery(item.id);
    const labelCompact = labelNorm.replace(/\s+/g, '');
    const idLower = item.id.toLowerCase();

    if (
      labelNorm === normalized ||
      idNorm === normalized ||
      idLower === rawNormalized ||
      keywords.some((kw) => normalizeQuery(kw) === normalized)
    ) {
      directMatches.push({ item, rank: 140 });
    } else if (
      labelNorm.startsWith(normalized) ||
      idNorm.startsWith(normalized) ||
      idLower.startsWith(rawNormalized) ||
      labelCompact.startsWith(compactQuery)
    ) {
      directMatches.push({ item, rank: 100 });
    } else if (
      labelNorm.includes(normalized) ||
      idNorm.includes(normalized) ||
      labelCompact.includes(compactQuery) ||
      keywords.some((kw) => {
        const kwNorm = normalizeQuery(kw);
        return kwNorm.includes(normalized) || kwNorm.replace(/\s+/g, '').includes(compactQuery);
      })
    ) {
      directMatches.push({ item, rank: 60 });
    } else {
      const fScore = Math.max(
        fuzzySubsequenceScore(compactQuery, labelCompact),
        ...keywords.map((kw) =>
          fuzzySubsequenceScore(compactQuery, normalizeQuery(kw).replace(/\s+/g, '')),
        ),
      );
      if (fScore > 0) {
        fuzzyMatches.push({ item, rank: fScore });
      }
    }
  }

  if (directMatches.length > 0) {
    directMatches.sort((a, b) => b.rank - a.rank);
    return directMatches.map((entry) => entry.item);
  }

  fuzzyMatches.sort((a, b) => b.rank - a.rank);
  return fuzzyMatches.map((entry) => entry.item);
}

export function getSlashMenuState(state: EditorState): SlashMenuState {
  return (
    slashMenuPluginKey.getState(state) ?? {
      active: false,
      query: '',
      from: 0,
      to: 0,
      items: [],
      forcedFrom: null,
      focused: false,
    }
  );
}

// Space-tolerant slash trigger (allows `/heading 2`, `/to do`, `/table view`, `/yellow background`)
const SLASH_TRIGGER_RE = /(?:^|\s)\/([\p{L}\p{M}0-9 _-]{0,40})$/u;

function computeSlashState(
  state: EditorState,
  prevForcedFrom: number | null,
  focused: boolean,
): SlashMenuState {
  const inactive: SlashMenuState = {
    active: false,
    query: '',
    from: 0,
    to: 0,
    items: [],
    forcedFrom: null,
    focused,
  };

  const { selection } = state;
  if (!selection.empty) {
    return inactive;
  }
  const $from = selection.$from;
  if (!$from.parent.isTextblock || $from.parent.type.name === 'codeBlock') {
    return inactive;
  }

  const blockContentStart = $from.start();
  const blockContentEnd = $from.end();

  // Check programmatic `+` gutter-opened slash menu first
  if (
    prevForcedFrom !== null &&
    prevForcedFrom >= blockContentStart &&
    prevForcedFrom <= selection.from &&
    selection.from <= blockContentEnd
  ) {
    const query = state.doc.textBetween(prevForcedFrom, selection.from, '\uFFFC', '\uFFFC');
    if (/\s{2}/.test(query)) {
      return inactive;
    }
    const items = filterSlashCommands(query);
    // If user starts typing normal prose after clicking `+` that matches 0 commands, auto-dismiss cleanly!
    if (query.trim().length > 0 && items.length === 0) {
      return inactive;
    }
    return {
      active: true,
      query,
      from: prevForcedFrom,
      to: selection.from,
      items,
      forcedFrom: prevForcedFrom,
      focused,
    };
  }

  const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC', '\uFFFC');
  const match = SLASH_TRIGGER_RE.exec(textBefore);
  if (!match) {
    return inactive;
  }
  const query = match[1] ?? '';
  // Close on double spaces so normal prose after a slash never keeps the menu stuck open
  if (/\s{2}/.test(query)) {
    return inactive;
  }
  const items = filterSlashCommands(query);
  // If the user typed a space after a query that already has 0 matches, dismiss gracefully
  if (/\s$/.test(query) && items.length === 0) {
    return inactive;
  }

  const slashOffsetInParent = textBefore.lastIndexOf('/');
  return {
    active: true,
    query,
    from: blockContentStart + slashOffsetInParent,
    to: selection.from,
    items,
    forcedFrom: null,
    focused,
  };
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    slashMenu: {
      openSlashMenu: () => ReturnType;
      dismissSlashMenu: () => ReturnType;
      executeSlashCommand: (commandId: string) => ReturnType;
    };
  }
}

interface SlashPluginMeta {
  dismissed?: boolean;
  openAt?: number;
  focused?: boolean;
}

/**
 * 2026 Notion-parity ProseMirror Slash Menu trigger, inline `/Type to search` ghost prompt,
 * focused-only empty-block placeholder, and safe range-clamped command executor.
 * Evaluates ONLY the cursor's current textblock (O(1) regardless of document block count).
 */
export const SlashMenuExtension = Extension.create({
  name: 'slashMenu',

  addCommands() {
    return {
      openSlashMenu:
        () =>
        ({ state, tr, dispatch }) => {
          if (dispatch) {
            dispatch(
              tr.setMeta(slashMenuPluginKey, {
                openAt: state.selection.from,
              } satisfies SlashPluginMeta),
            );
          }
          return true;
        },

      dismissSlashMenu:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            dispatch(tr.setMeta(slashMenuPluginKey, { dismissed: true } satisfies SlashPluginMeta));
          }
          return true;
        },

      executeSlashCommand:
        (commandId: string) =>
        ({ commands, state, tr }) => {
          // Execute delete + dismiss + target command inside Tiptap's single shared `tr`
          // so there is NEVER a mismatched transaction or RangeError.
          const menuState = getSlashMenuState(state);
          const docMax = tr.doc.content.size;
          const delFrom = Math.max(0, Math.min(menuState.from, docMax));
          const delTo = Math.max(delFrom, Math.min(menuState.to, docMax));

          if (menuState.active && delFrom < delTo) {
            commands.deleteRange({ from: delFrom, to: delTo });
          }
          commands.dismissSlashMenu();

          // Color shortcuts
          if (commandId.startsWith('color_')) {
            const hue = commandId.slice('color_'.length) as NotionColorHue;
            return commands.setBlockTextColor(hue);
          }
          if (commandId.startsWith('bg_')) {
            const hue = commandId.slice('bg_'.length);
            const bg = `${hue}_background` as NotionBackgroundColor;
            return commands.setBlockBackgroundColor(bg);
          }

          // Individual database view shortcuts (inline database fallback when handled directly)
          if (commandId.startsWith('db_view_')) {
            const viewName = commandId.slice('db_view_'.length);
            const title = `${viewName.charAt(0).toUpperCase()}${viewName.slice(1)} Database`;
            return commands.insertInlineDatabase({ title });
          }

          switch (commandId) {
            case 'paragraph':
              return commands.setParagraph();
            case 'heading_1':
              return commands.setHeading({ level: 1 });
            case 'heading_2':
              return commands.setHeading({ level: 2 });
            case 'heading_3':
              return commands.setHeading({ level: 3 });
            case 'heading_4':
              return commands.setHeading({ level: 4 });
            case 'toggle_heading_1':
              return commands.insertToggleHeading({ level: 1, summary: 'Toggle Heading 1' });
            case 'toggle_heading_2':
              return commands.insertToggleHeading({ level: 2, summary: 'Toggle Heading 2' });
            case 'toggle_heading_3':
              return commands.insertToggleHeading({ level: 3, summary: 'Toggle Heading 3' });
            case 'todo':
              return commands.toggleTaskList();
            case 'bullet_list':
              return commands.toggleBulletList();
            case 'ordered_list':
              return commands.toggleOrderedList();
            case 'toggle':
              return commands.insertToggle({ summary: 'Toggle' });
            case 'quote':
              return commands.setBlockquote();
            case 'callout':
              return commands.insertCallout({ icon: '💡', color: 'blue' });
            case 'divider':
              return commands.setHorizontalRule();
            case 'child_page':
              return commands.insertChildPage({ title: 'Untitled' });
            case 'link_to_page':
              return commands.insertLinkToPage({ title: 'Linked Page' });
            case 'simple_table':
              return commands.insertSimpleTable({ rows: 3, cols: 3 });
            case 'columns_2':
              return commands.insertColumns(2);
            case 'columns_3':
              return commands.insertColumns(3);
            case 'columns_4':
              return commands.insertColumns(4);
            case 'columns_5':
              return commands.insertColumns(5);
            case 'tabs':
              return commands.insertTabsBlock();
            case 'html':
              return commands.insertHtmlBlock();
            case 'today': {
              const today = getDateMentionPresets()[0]!;
              return commands.insertMention(
                {
                  kind: 'date',
                  label: `${today.label} (${today.display})`,
                  targetId: today.dateIso,
                  trigger: '@',
                },
                false,
              );
            }
            case 'remind':
              return commands.insertContent('@remind');
            case 'emoji':
              return commands.insertContent(':s');
            case 'code_block':
              return commands.setCodeBlock({ language: 'typescript' });
            case 'button':
              return commands.insertButtonBlock({ label: 'Click me', icon: '⚡', actions: [] });
            case 'mermaid':
              return commands.insertMermaidBlock(
                'graph TD\n  A[Start] --> B[Yesson]\n  B --> C[Done]',
              );
            case 'block_equation':
              return commands.insertBlockEquation('E = mc^2');
            case 'inline_equation':
              return commands.insertInlineEquation('E = mc^2');
            case 'synced_block':
              return commands.insertSyncedBlock();
            case 'table_of_contents':
              return commands.insertTableOfContents();
            case 'breadcrumb':
              return commands.insertBreadcrumb();
            case 'image':
              return commands.insertImageBlock();
            case 'video':
              return commands.insertVideoBlock();
            case 'audio':
              return commands.insertAudioBlock();
            case 'file':
              return commands.insertFileBlock();
            case 'pdf':
              return commands.insertPdfBlock();
            case 'bookmark':
              return commands.insertBookmarkBlock();
            case 'embed':
              return commands.insertEmbedBlock();
            case 'database_inline':
              return commands.insertInlineDatabase({ title: 'Untitled Database' });
            case 'database_full_page':
              return commands.insertChildPage({ title: 'Untitled Database', icon: '▦' });
            case 'linked_database':
              return commands.insertLinkedDatabase({ title: 'Linked Database' });
            default:
              return false;
          }
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<SlashMenuState>({
        key: slashMenuPluginKey,
        state: {
          init: (_config, state) => computeSlashState(state, null, false),
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(slashMenuPluginKey) as SlashPluginMeta | undefined;
            const nextFocused = meta?.focused !== undefined ? meta.focused : prev.focused;

            if (meta?.dismissed) {
              return {
                active: false,
                query: '',
                from: 0,
                to: 0,
                items: [],
                forcedFrom: null,
                focused: nextFocused,
              };
            }

            if (typeof meta?.openAt === 'number') {
              return computeSlashState(newState, meta.openAt, nextFocused);
            }

            if (meta?.focused === false && prev.active) {
              return {
                active: false,
                query: '',
                from: 0,
                to: 0,
                items: [],
                forcedFrom: null,
                focused: false,
              };
            }

            if (!tr.docChanged && !tr.selectionSet) {
              if (nextFocused !== prev.focused) {
                return { ...prev, focused: nextFocused };
              }
              return prev;
            }

            const mappedForced =
              prev.forcedFrom !== null ? tr.mapping.map(prev.forcedFrom, -1) : null;
            return computeSlashState(newState, mappedForced, nextFocused);
          },
        },
        props: {
          handleDOMEvents: {
            focus(view) {
              view.dispatch(
                view.state.tr.setMeta(slashMenuPluginKey, {
                  focused: true,
                } satisfies SlashPluginMeta),
              );
              return false;
            },
            blur(view) {
              view.dispatch(
                view.state.tr.setMeta(slashMenuPluginKey, {
                  focused: false,
                } satisfies SlashPluginMeta),
              );
              return false;
            },
          },
          decorations(state) {
            const pluginState = slashMenuPluginKey.getState(state);
            if (!pluginState) return DecorationSet.empty;

            // 1. Inline `/Type to search` ghost decoration when Slash Menu is active with empty query
            if (pluginState.active && pluginState.query.length === 0) {
              const widgetPos = Math.max(0, Math.min(pluginState.to, state.doc.content.size));
              const deco = Decoration.widget(
                widgetPos,
                () => {
                  const span = document.createElement('span');
                  span.className = 'yesson-slash-ghost';
                  span.setAttribute('data-testid', 'slash-ghost-prompt');
                  span.setAttribute('contenteditable', 'false');
                  span.textContent = `${pluginState.forcedFrom !== null ? '/' : ''}${editorText('Type to search')}`;
                  return span;
                },
                { side: 1, key: 'slash-ghost' },
              );
              return DecorationSet.create(state.doc, [deco]);
            }

            // 2. Focused-only empty-paragraph placeholder (`Write, press '/' for commands…`)
            if (pluginState.focused && state.selection.empty) {
              const { $from } = state.selection;
              if (
                $from.parent.type.name === 'paragraph' &&
                $from.parent.content.size === 0 &&
                !getMentionSuggestionState(state).active &&
                !getEmojiPickerState(state).active
              ) {
                const deco = Decoration.node($from.before(), $from.after(), {
                  class: 'yesson-empty-focused-block',
                  'data-placeholder': editorText("Write, press '/' for commands…"),
                });
                return DecorationSet.create(state.doc, [deco]);
              }
            }

            return DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
