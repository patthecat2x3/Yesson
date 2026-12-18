import { Extension } from '@tiptap/core';
import { type EditorState, Plugin, PluginKey } from '@tiptap/pm/state';

export type SlashCommandCategory =
  | 'Basic blocks'
  | 'Databases'
  | 'Media & Embeds'
  | 'Layout & Tables'
  | 'Advanced blocks';

export interface SlashCommandItem {
  id: string;
  label: string;
  description: string;
  category: SlashCommandCategory;
  icon: string;
  keywords: readonly string[];
  nodeType: string;
}

/**
 * Categorized Notion-parity slash menu command catalog (strictly zero AI commands per R1).
 */
export const SLASH_MENU_COMMANDS: readonly SlashCommandItem[] = [
  // Basic blocks
  {
    id: 'paragraph',
    label: 'Text',
    description: 'Start writing with plain text.',
    category: 'Basic blocks',
    icon: 'Aa',
    keywords: ['text', 'paragraph', 'p'],
    nodeType: 'paragraph',
  },
  {
    id: 'heading_1',
    label: 'Heading 1',
    description: 'Big section heading.',
    category: 'Basic blocks',
    icon: 'H1',
    keywords: ['h1', 'heading', 'title'],
    nodeType: 'heading',
  },
  {
    id: 'heading_2',
    label: 'Heading 2',
    description: 'Medium section heading.',
    category: 'Basic blocks',
    icon: 'H2',
    keywords: ['h2', 'heading', 'subtitle'],
    nodeType: 'heading',
  },
  {
    id: 'heading_3',
    label: 'Heading 3',
    description: 'Small section heading.',
    category: 'Basic blocks',
    icon: 'H3',
    keywords: ['h3', 'heading'],
    nodeType: 'heading',
  },
  {
    id: 'heading_4',
    label: 'Heading 4',
    description: 'Compact section heading.',
    category: 'Basic blocks',
    icon: 'H4',
    keywords: ['h4', 'heading'],
    nodeType: 'heading',
  },
  {
    id: 'toggle_heading_1',
    label: 'Toggle heading 1',
    description: 'Collapsible big heading.',
    category: 'Basic blocks',
    icon: '▸H1',
    keywords: ['th1', 'toggle', 'heading'],
    nodeType: 'toggleHeading',
  },
  {
    id: 'toggle_heading_2',
    label: 'Toggle heading 2',
    description: 'Collapsible medium heading.',
    category: 'Basic blocks',
    icon: '▸H2',
    keywords: ['th2', 'toggle', 'heading'],
    nodeType: 'toggleHeading',
  },
  {
    id: 'toggle_heading_3',
    label: 'Toggle heading 3',
    description: 'Collapsible small heading.',
    category: 'Basic blocks',
    icon: '▸H3',
    keywords: ['th3', 'toggle', 'heading'],
    nodeType: 'toggleHeading',
  },
  {
    id: 'todo',
    label: 'To-do list',
    description: 'Track tasks with a checkbox.',
    category: 'Basic blocks',
    icon: '☑',
    keywords: ['todo', 'checkbox', 'task', 'check'],
    nodeType: 'taskList',
  },
  {
    id: 'bullet_list',
    label: 'Bulleted list',
    description: 'Create a simple bulleted list.',
    category: 'Basic blocks',
    icon: '•',
    keywords: ['bullet', 'ul', 'list'],
    nodeType: 'bulletList',
  },
  {
    id: 'ordered_list',
    label: 'Numbered list',
    description: 'Create a list with numbering.',
    category: 'Basic blocks',
    icon: '1.',
    keywords: ['number', 'ol', 'list'],
    nodeType: 'orderedList',
  },
  {
    id: 'toggle',
    label: 'Toggle list',
    description: 'Toggles can hide and show content inside.',
    category: 'Basic blocks',
    icon: '▸',
    keywords: ['toggle', 'collapse', 'details'],
    nodeType: 'toggle',
  },
  {
    id: 'quote',
    label: 'Quote',
    description: 'Capture a quote.',
    category: 'Basic blocks',
    icon: '❝',
    keywords: ['quote', 'blockquote'],
    nodeType: 'blockquote',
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
    keywords: ['divider', 'hr', 'line'],
    nodeType: 'horizontalRule',
  },
  {
    id: 'child_page',
    label: 'Page',
    description: 'Embed a sub-page inside this page.',
    category: 'Basic blocks',
    icon: '📄',
    keywords: ['page', 'subpage', 'child'],
    nodeType: 'childPage',
  },
  {
    id: 'link_to_page',
    label: 'Link to page',
    description: 'Link to an existing page.',
    category: 'Basic blocks',
    icon: '↗',
    keywords: ['link', 'reference', 'page'],
    nodeType: 'linkToPage',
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
    keywords: ['bookmark', 'link', 'preview', 'url', 'unfurl'],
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

  // Databases
  {
    id: 'database_inline',
    label: 'Database - Inline',
    description: 'Create an inline database inside this page.',
    category: 'Databases',
    icon: '▦',
    keywords: ['database', 'db', 'inline', 'table', 'collection', 'database - inline'],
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

  // Layout & Tables
  {
    id: 'simple_table',
    label: 'Table',
    description: 'Add a simple tabular grid.',
    category: 'Layout & Tables',
    icon: '⊞',
    keywords: ['table', 'grid', 'rows', 'spreadsheet'],
    nodeType: 'simpleTable',
  },
  {
    id: 'columns_2',
    label: '2 columns',
    description: 'Create 2 columns of blocks.',
    category: 'Layout & Tables',
    icon: '▯▯',
    keywords: ['2col', 'columns', 'split', 'layout', 'two'],
    nodeType: 'columnList',
  },
  {
    id: 'columns_3',
    label: '3 columns',
    description: 'Create 3 columns of blocks.',
    category: 'Layout & Tables',
    icon: '▯▯▯',
    keywords: ['3col', 'columns', 'split', 'layout', 'three'],
    nodeType: 'columnList',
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
    keywords: ['equation', 'math', 'katex', 'latex', 'formula'],
    nodeType: 'blockEquation',
  },
  {
    id: 'inline_equation',
    label: 'Inline equation',
    description: 'Insert an inline KaTeX math expression.',
    category: 'Advanced blocks',
    icon: '√x',
    keywords: ['inline', 'equation', 'math', 'katex'],
    nodeType: 'inlineEquation',
  },
  {
    id: 'synced_block',
    label: 'Synced block',
    description: 'Sync content live across multiple pages.',
    category: 'Advanced blocks',
    icon: '⇄',
    keywords: ['sync', 'synced', 'mirror', 'reuse'],
    nodeType: 'syncedBlock',
  },
  {
    id: 'table_of_contents',
    label: 'Table of contents',
    description: 'Show an outline of headings on this page.',
    category: 'Advanced blocks',
    icon: '☰',
    keywords: ['toc', 'outline', 'contents', 'headings'],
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
];

export interface SlashMenuState {
  active: boolean;
  query: string;
  from: number;
  to: number;
  items: readonly SlashCommandItem[];
}

export const slashMenuPluginKey = new PluginKey<SlashMenuState>('yessonSlashMenu');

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

export function filterSlashCommands(
  query: string,
  catalog: readonly SlashCommandItem[] = SLASH_MENU_COMMANDS,
): readonly SlashCommandItem[] {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) {
    return catalog;
  }

  // Exact/substring matches first (preserves deterministic Notion-style prefix filtering)
  const directMatches: Array<{ item: SlashCommandItem; rank: number }> = [];
  const fuzzyMatches: Array<{ item: SlashCommandItem; rank: number }> = [];

  for (const item of catalog) {
    const labelLower = item.label.toLowerCase();
    const idLower = item.id.toLowerCase();
    if (labelLower.startsWith(normalized) || idLower.startsWith(normalized)) {
      directMatches.push({ item, rank: 100 });
    } else if (
      labelLower.includes(normalized) ||
      idLower.includes(normalized) ||
      item.keywords.some((kw) => kw.includes(normalized))
    ) {
      directMatches.push({ item, rank: 60 });
    } else {
      const fScore = Math.max(
        fuzzySubsequenceScore(normalized, labelLower),
        ...item.keywords.map((kw) => fuzzySubsequenceScore(normalized, kw)),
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

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    slashMenu: {
      dismissSlashMenu: () => ReturnType;
      executeSlashCommand: (commandId: string) => ReturnType;
    };
  }
}

/**
 * Lightweight ProseMirror categorized fuzzy slash-menu trigger & executor.
 * Evaluates ONLY the cursor's current textblock (O(1) regardless of document block count).
 */
export const SlashMenuExtension = Extension.create({
  name: 'slashMenu',

  addCommands() {
    return {
      dismissSlashMenu:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            dispatch(tr.setMeta(slashMenuPluginKey, { dismissed: true }));
          }
          return true;
        },

      executeSlashCommand:
        (commandId: string) =>
        ({ commands, state }) => {
          const menuState = getSlashMenuState(state);
          if (menuState.active && menuState.from < menuState.to) {
            commands.deleteRange({ from: menuState.from, to: menuState.to });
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
              return commands.insertChildPage({ title: 'Untitled Page' });
            case 'link_to_page':
              return commands.insertLinkToPage({ title: 'Linked Page' });
            case 'simple_table':
              return commands.insertSimpleTable({ rows: 3, cols: 3 });
            case 'columns_2':
              return commands.insertColumns(2);
            case 'columns_3':
              return commands.insertColumns(3);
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
          init: (_config, state) => computeSlashState(state),
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(slashMenuPluginKey) as { dismissed?: boolean } | undefined;
            if (meta?.dismissed) {
              return { active: false, query: '', from: 0, to: 0, items: [] };
            }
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
