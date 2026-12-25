import type { NotionBackgroundColor, NotionColorHue, TurnIntoTarget } from '@yesson/editor';

export type ShortcutCategory = 'Navigation' | 'Inline Marks' | 'Blocks' | 'Help';

export type TurnBlockShortcutId =
  | 'turn_text'
  | 'turn_h1'
  | 'turn_h2'
  | 'turn_h3'
  | 'turn_todo'
  | 'turn_bullet'
  | 'turn_ordered'
  | 'turn_toggle'
  | 'turn_code'
  | 'turn_page';

export type ShortcutId =
  | 'quick_search'
  | 'toggle_sidebar'
  | 'toggle_theme'
  | 'nav_back'
  | 'nav_forward'
  | 'go_parent_page'
  | 'find_in_page'
  | 'new_page'
  | 'mark_bold'
  | 'mark_italic'
  | 'mark_underline'
  | 'mark_strike'
  | 'mark_code'
  | 'inline_link'
  | 'inline_equation'
  | 'apply_last_color'
  | TurnBlockShortcutId
  | 'duplicate_block'
  | 'move_to'
  | 'toggle_all_toggles'
  | 'shortcuts_help'
  | 'escape_stack';

export interface ShortcutDefinition {
  id: ShortcutId;
  category: ShortcutCategory;
  label: string;
  winKeys: string;
  macKeys: string;
  description: string;
}

/**
 * Canonical Notion-parity keyboard shortcut map (SDD-02 §2.4).
 * Strictly zero AI shortcuts per R1.
 */
export const SHORTCUT_REGISTRY: readonly ShortcutDefinition[] = [
  // Navigation
  {
    id: 'quick_search',
    category: 'Navigation',
    label: 'Quick Search / Jump to Page',
    winKeys: 'Ctrl+K / Ctrl+P',
    macKeys: '⌘K / ⌘P',
    description: 'Open Quick Search with filters and recently visited pages',
  },
  {
    id: 'toggle_sidebar',
    category: 'Navigation',
    label: 'Toggle Sidebar',
    winKeys: 'Ctrl+\\',
    macKeys: '⌘\\',
    description: 'Collapse or expand the workspace sidebar',
  },
  {
    id: 'toggle_theme',
    category: 'Navigation',
    label: 'Toggle Light / Dark Theme',
    winKeys: 'Ctrl+Shift+L',
    macKeys: '⌘⇧L',
    description: 'Switch immediately between Light and Dark mode',
  },
  {
    id: 'nav_back',
    category: 'Navigation',
    label: 'Go Back',
    winKeys: 'Ctrl+[',
    macKeys: '⌘[',
    description: 'Navigate backward in workspace history',
  },
  {
    id: 'nav_forward',
    category: 'Navigation',
    label: 'Go Forward',
    winKeys: 'Ctrl+]',
    macKeys: '⌘]',
    description: 'Navigate forward in workspace history',
  },
  {
    id: 'go_parent_page',
    category: 'Navigation',
    label: 'Go Up to Parent Page',
    winKeys: 'Ctrl+Shift+U',
    macKeys: '⌘⇧U',
    description: 'Navigate up one level to the current page parent',
  },
  {
    id: 'find_in_page',
    category: 'Navigation',
    label: 'Find & Replace in Page',
    winKeys: 'Ctrl+F',
    macKeys: '⌘F',
    description: 'Open in-page Find & Replace bar',
  },
  {
    id: 'new_page',
    category: 'Navigation',
    label: 'New Page',
    winKeys: 'Ctrl+Alt+N',
    macKeys: '⌘⌥N',
    description: 'Create a new page in the current section',
  },

  // Inline Marks
  {
    id: 'mark_bold',
    category: 'Inline Marks',
    label: 'Bold',
    winKeys: 'Ctrl+B',
    macKeys: '⌘B',
    description: 'Toggle bold formatting on selected text',
  },
  {
    id: 'mark_italic',
    category: 'Inline Marks',
    label: 'Italic',
    winKeys: 'Ctrl+I',
    macKeys: '⌘I',
    description: 'Toggle italic formatting on selected text',
  },
  {
    id: 'mark_underline',
    category: 'Inline Marks',
    label: 'Underline',
    winKeys: 'Ctrl+U',
    macKeys: '⌘U',
    description: 'Toggle underline formatting on selected text',
  },
  {
    id: 'mark_strike',
    category: 'Inline Marks',
    label: 'Strikethrough',
    winKeys: 'Ctrl+Shift+S',
    macKeys: '⌘⇧S',
    description: 'Toggle strikethrough on selected text',
  },
  {
    id: 'mark_code',
    category: 'Inline Marks',
    label: 'Inline Code',
    winKeys: 'Ctrl+E',
    macKeys: '⌘E',
    description: 'Toggle inline code formatting',
  },
  {
    id: 'inline_link',
    category: 'Inline Marks',
    label: 'Add Link (with Selection)',
    winKeys: 'Ctrl+K',
    macKeys: '⌘K',
    description: 'Attach a hyperlink when text is selected in the editor',
  },
  {
    id: 'inline_equation',
    category: 'Inline Marks',
    label: 'Inline Equation',
    winKeys: 'Ctrl+Shift+E',
    macKeys: '⌘⇧E',
    description: 'Turn selected text into an inline KaTeX equation',
  },
  {
    id: 'apply_last_color',
    category: 'Inline Marks',
    label: 'Apply Last Used Color',
    winKeys: 'Ctrl+Shift+H',
    macKeys: '⌘⇧H',
    description: 'Re-apply the most recently used text or background color',
  },

  // Blocks
  {
    id: 'turn_text',
    category: 'Blocks',
    label: 'Turn Into Text',
    winKeys: 'Ctrl+Alt+0 / Ctrl+Shift+0',
    macKeys: '⌘⌥0',
    description: 'Convert current block to plain text paragraph',
  },
  {
    id: 'turn_h1',
    category: 'Blocks',
    label: 'Turn Into Heading 1',
    winKeys: 'Ctrl+Alt+1 / Ctrl+Shift+1',
    macKeys: '⌘⌥1',
    description: 'Convert current block to Heading 1',
  },
  {
    id: 'turn_h2',
    category: 'Blocks',
    label: 'Turn Into Heading 2',
    winKeys: 'Ctrl+Alt+2 / Ctrl+Shift+2',
    macKeys: '⌘⌥2',
    description: 'Convert current block to Heading 2',
  },
  {
    id: 'turn_h3',
    category: 'Blocks',
    label: 'Turn Into Heading 3',
    winKeys: 'Ctrl+Alt+3 / Ctrl+Shift+3',
    macKeys: '⌘⌥3',
    description: 'Convert current block to Heading 3',
  },
  {
    id: 'turn_todo',
    category: 'Blocks',
    label: 'Turn Into To-Do List',
    winKeys: 'Ctrl+Alt+4 / Ctrl+Shift+4',
    macKeys: '⌘⌥4',
    description: 'Convert current block to To-Do checkbox',
  },
  {
    id: 'turn_bullet',
    category: 'Blocks',
    label: 'Turn Into Bulleted List',
    winKeys: 'Ctrl+Alt+5 / Ctrl+Shift+5',
    macKeys: '⌘⌥5',
    description: 'Convert current block to Bulleted list',
  },
  {
    id: 'turn_ordered',
    category: 'Blocks',
    label: 'Turn Into Numbered List',
    winKeys: 'Ctrl+Alt+6 / Ctrl+Shift+6',
    macKeys: '⌘⌥6',
    description: 'Convert current block to Numbered list',
  },
  {
    id: 'turn_toggle',
    category: 'Blocks',
    label: 'Turn Into Toggle List',
    winKeys: 'Ctrl+Alt+7 / Ctrl+Shift+7',
    macKeys: '⌘⌥7',
    description: 'Convert current block to Toggle list',
  },
  {
    id: 'turn_code',
    category: 'Blocks',
    label: 'Turn Into Code Block',
    winKeys: 'Ctrl+Alt+8 / Ctrl+Shift+8',
    macKeys: '⌘⌥8',
    description: 'Convert current block to Code block',
  },
  {
    id: 'turn_page',
    category: 'Blocks',
    label: 'Turn Into Page',
    winKeys: 'Ctrl+Alt+9 / Ctrl+Shift+9',
    macKeys: '⌘⌥9',
    description: 'Convert current block into a nested Child Page',
  },
  {
    id: 'duplicate_block',
    category: 'Blocks',
    label: 'Duplicate Block / Page',
    winKeys: 'Ctrl+D',
    macKeys: '⌘D',
    description: 'Duplicate selected block(s) in editor or active page',
  },
  {
    id: 'move_to',
    category: 'Blocks',
    label: 'Move Page To…',
    winKeys: 'Ctrl+Shift+P',
    macKeys: '⌘⇧P',
    description: 'Open Move To modal to relocate page across Private or Teamspaces',
  },
  {
    id: 'toggle_all_toggles',
    category: 'Blocks',
    label: 'Expand / Collapse All Toggles',
    winKeys: 'Ctrl+Alt+T',
    macKeys: '⌘⌥T',
    description: 'Expand or collapse every toggle block on the current page',
  },

  // Help
  {
    id: 'shortcuts_help',
    category: 'Help',
    label: 'Keyboard Shortcuts Reference',
    winKeys: '?',
    macKeys: '?',
    description: 'Open this searchable keyboard shortcuts reference modal',
  },
  {
    id: 'escape_stack',
    category: 'Help',
    label: 'Dismiss Topmost Layer',
    winKeys: 'Escape',
    macKeys: 'Esc',
    description: 'Close the active modal, menu, peek drawer, or block selection in stack order',
  },
];

export const DIGIT_TO_TURN_TARGET: Record<
  number,
  { id: TurnBlockShortcutId; target: TurnIntoTarget | 'turn_into_page' }
> = {
  0: { id: 'turn_text', target: 'paragraph' },
  1: { id: 'turn_h1', target: 'heading_1' },
  2: { id: 'turn_h2', target: 'heading_2' },
  3: { id: 'turn_h3', target: 'heading_3' },
  4: { id: 'turn_todo', target: 'todo' },
  5: { id: 'turn_bullet', target: 'bullet_list' },
  6: { id: 'turn_ordered', target: 'ordered_list' },
  7: { id: 'turn_toggle', target: 'toggle' },
  8: { id: 'turn_code', target: 'code_block' },
  9: { id: 'turn_page', target: 'turn_into_page' },
};

export interface ShortcutMatchContext {
  hasOpenModal: boolean;
  quickSearchOpen: boolean;
  hasOpenMenu: boolean;
  inTextInput: boolean;
  inEditor: boolean;
  hasNonCollapsedSelection: boolean;
}

export interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export type MatchedShortcut =
  | { id: Exclude<ShortcutId, TurnBlockShortcutId> }
  | { id: TurnBlockShortcutId; digit: number; target: TurnIntoTarget | 'turn_into_page' };

export function isTextInputElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; type?: string };
  const tag = el.tagName?.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const inputType = (el.type ?? 'text').toLowerCase();
    return !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(inputType);
  }
  return false;
}

export function isContentEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const node = target as HTMLElement;
  if (node.isContentEditable) return true;
  if (typeof node.closest === 'function') {
    return node.closest('.ProseMirror, [contenteditable="true"]') !== null;
  }
  return false;
}

function extractDigit(e: KeyEventLike): number | null {
  if (e.code && /^Digit[0-9]$/.test(e.code)) {
    return Number(e.code.slice(5));
  }
  if (e.code && /^Numpad[0-9]$/.test(e.code)) {
    return Number(e.code.slice(6));
  }
  if (/^[0-9]$/.test(e.key)) {
    return Number(e.key);
  }
  const shiftedDigitMap: Record<string, number> = {
    ')': 0,
    '!': 1,
    '@': 2,
    '#': 3,
    $: 4,
    '%': 5,
    '^': 6,
    '&': 7,
    '*': 8,
    '(': 9,
  };
  if (e.key in shiftedDigitMap) {
    return shiftedDigitMap[e.key]!;
  }
  return null;
}

/**
 * Pure, deterministic shortcut matcher with strict modal/input/menu focus guards.
 */
export function matchShortcutEvent(
  e: KeyEventLike,
  ctx: ShortcutMatchContext,
): MatchedShortcut | null {
  const mod = e.ctrlKey || e.metaKey;
  const keyLower = e.key.toLowerCase();

  // 1. Escape ALWAYS pops the topmost layer in the context stack
  if (e.key === 'Escape' && !mod && !e.altKey) {
    return { id: 'escape_stack' };
  }

  // 2. When a modal is open, guard ALL background shortcuts except toggling Quick Search off
  if (ctx.hasOpenModal) {
    if (
      ctx.quickSearchOpen &&
      mod &&
      !e.shiftKey &&
      !e.altKey &&
      (keyLower === 'k' || keyLower === 'p')
    ) {
      return { id: 'quick_search' };
    }
    return null;
  }

  // 3. Global Shell Shortcuts (safe even when in editor or non-modal text input)
  if (mod && !e.shiftKey && !e.altKey && (e.key === '\\' || e.code === 'Backslash')) {
    return { id: 'toggle_sidebar' };
  }

  if (mod && e.shiftKey && !e.altKey && keyLower === 'l') {
    return { id: 'toggle_theme' };
  }

  if (mod && !e.shiftKey && !e.altKey && (e.key === '[' || e.code === 'BracketLeft')) {
    return { id: 'nav_back' };
  }

  if (mod && !e.shiftKey && !e.altKey && (e.key === ']' || e.code === 'BracketRight')) {
    return { id: 'nav_forward' };
  }

  if (mod && e.shiftKey && !e.altKey && keyLower === 'u') {
    return { id: 'go_parent_page' };
  }

  if (mod && !e.shiftKey && !e.altKey && (keyLower === 'k' || keyLower === 'p')) {
    if (keyLower === 'k' && ctx.inEditor && ctx.hasNonCollapsedSelection) {
      return { id: 'inline_link' };
    }
    return { id: 'quick_search' };
  }

  if (mod && !e.shiftKey && !e.altKey && keyLower === 'f') {
    return { id: 'find_in_page' };
  }

  // 4. Guard remaining shortcuts when a standard text input or open popover menu has focus
  if (ctx.inTextInput || ctx.hasOpenMenu) {
    return null;
  }

  // Ctrl+Alt+N : New page
  if (mod && e.altKey && !e.shiftKey && keyLower === 'n') {
    return { id: 'new_page' };
  }

  // Ctrl+Shift+P : Move page to...
  if (mod && e.shiftKey && !e.altKey && keyLower === 'p') {
    return { id: 'move_to' };
  }

  // Ctrl+D : Duplicate current block (in editor) or active page
  if (mod && !e.shiftKey && !e.altKey && keyLower === 'd') {
    return { id: 'duplicate_block' };
  }

  // Ctrl+Shift+H : Apply last-used text/background color
  if (mod && e.shiftKey && !e.altKey && keyLower === 'h') {
    return { id: 'apply_last_color' };
  }

  // Ctrl+Alt+T : Expand / Collapse all toggles
  if (mod && e.altKey && !e.shiftKey && keyLower === 't') {
    return { id: 'toggle_all_toggles' };
  }

  // Ctrl+Alt+0..9 OR Ctrl+Shift+0..9 : Turn block into (0=Text, 1..3=H1..H3, 4=Todo, 5=Bullet, 6=Numbered, 7=Toggle, 8=Code, 9=Page)
  if (mod && ((e.altKey && !e.shiftKey) || (e.shiftKey && !e.altKey))) {
    const digit = extractDigit(e);
    if (digit !== null && digit in DIGIT_TO_TURN_TARGET) {
      const mapping = DIGIT_TO_TURN_TARGET[digit]!;
      return {
        id: mapping.id,
        digit,
        target: mapping.target,
      };
    }
  }

  // `?` : Open Keyboard Shortcuts Reference (only when NOT typing in editor or input)
  if (!mod && !e.altKey && !ctx.inEditor && e.key === '?') {
    return { id: 'shortcuts_help' };
  }

  return null;
}

export type LastUsedColor =
  { kind: 'text'; value: NotionColorHue } | { kind: 'background'; value: NotionBackgroundColor };

const LAST_COLOR_STORAGE_KEY = 'yesson.lastUsedColor.v1';

export const DEFAULT_LAST_USED_COLOR: LastUsedColor = {
  kind: 'background',
  value: 'yellow_background',
};

export function loadLastUsedColor(): LastUsedColor {
  if (typeof window === 'undefined') return DEFAULT_LAST_USED_COLOR;
  try {
    const raw = window.localStorage.getItem(LAST_COLOR_STORAGE_KEY);
    if (!raw) return DEFAULT_LAST_USED_COLOR;
    const parsed = JSON.parse(raw) as Partial<LastUsedColor>;
    if (
      (parsed.kind === 'text' || parsed.kind === 'background') &&
      typeof parsed.value === 'string' &&
      parsed.value.length > 0
    ) {
      return parsed as LastUsedColor;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_LAST_USED_COLOR;
}

export function saveLastUsedColor(color: LastUsedColor): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAST_COLOR_STORAGE_KEY, JSON.stringify(color));
  } catch {
    // ignore storage errors
  }
}
