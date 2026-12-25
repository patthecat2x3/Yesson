import { Editor } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { createUuidV7, isUuidV7 } from '@yesson/contracts';
import { Window } from 'happy-dom';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  BLOCK_ID_TYPES,
  blockIdPluginKey,
  createYessonExtensions,
  getEmojiPickerState,
  getFindReplaceState,
  NOTION_BACKGROUND_COLORS,
  NOTION_COLOR_HUES,
  NOTION_COLOR_PALETTE,
  SLASH_MENU_COMMANDS,
} from './index.js';

let domWindow: Window;

function installHappyDomGlobals(win: Window): void {
  const g = globalThis as Record<string, unknown>;
  g['window'] = win;
  g['document'] = win.document;
  g['Node'] = win.Node;
  g['Element'] = win.Element;
  g['HTMLElement'] = win.HTMLElement;
  g['DocumentFragment'] = win.DocumentFragment;
  g['Text'] = win.Text;
  g['Range'] = win.Range;
  g['DOMParser'] = win.DOMParser;
  g['MutationObserver'] = win.MutationObserver;
  g['getComputedStyle'] = win.getComputedStyle.bind(win);
}

function createTestEditor(options: Parameters<typeof createYessonExtensions>[0] = {}): {
  editor: Editor;
  mountEl: HTMLElement;
} {
  const mountEl = domWindow.document.createElement('div') as unknown as HTMLElement;
  const editor = new Editor({
    element: mountEl,
    extensions: createYessonExtensions(options),
    content: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Initial text' }] }],
    },
  });
  return { editor, mountEl };
}

function collectAllBlockIds(editor: Editor): Array<{ type: string; blockId: unknown }> {
  const typeSet = new Set<string>(BLOCK_ID_TYPES);
  const found: Array<{ type: string; blockId: unknown }> = [];
  editor.state.doc.descendants((node) => {
    if (typeSet.has(node.type.name)) {
      found.push({ type: node.type.name, blockId: node.attrs['blockId'] });
    }
    return true;
  });
  return found;
}

beforeAll(() => {
  domWindow = new Window({ url: 'https://yesson.local/' });
  installHappyDomGlobals(domWindow);
});

afterAll(async () => {
  await domWindow.happyDOM.close();
});

describe('@yesson/editor — P-M01-02 Block Editor Core', () => {
  it('assigns & preserves unique UUIDv7 blockIds across edits, splits, merges, and regenerates on paste/duplicate', () => {
    const { editor } = createTestEditor();
    try {
      // Initial block gets a valid UUIDv7
      editor.commands.insertContent('!');
      const originalId = editor.state.doc.child(0).attrs['blockId'] as string;
      expect(isUuidV7(originalId)).toBe(true);

      // Inline edit preserves blockId
      editor.view.dispatch(editor.state.tr.insertText(' updated', 8));
      expect(editor.state.doc.child(0).attrs['blockId']).toBe(originalId);

      // Split block: original keeps ID, second block gets a fresh unique UUIDv7
      editor.commands.setTextSelection(6);
      editor.commands.splitBlock();
      expect(editor.state.doc.childCount).toBe(2);
      const idAfterSplit0 = editor.state.doc.child(0).attrs['blockId'] as string;
      const idAfterSplit1 = editor.state.doc.child(1).attrs['blockId'] as string;
      expect(idAfterSplit0).toBe(originalId);
      expect(isUuidV7(idAfterSplit1)).toBe(true);
      expect(idAfterSplit1).not.toBe(originalId);

      // Merge blocks back: surviving first block keeps originalId
      const secondBlockStart = editor.state.doc.child(0).nodeSize + 1;
      editor.commands.setTextSelection(secondBlockStart);
      editor.commands.joinBackward();
      expect(editor.state.doc.childCount).toBe(1);
      expect(editor.state.doc.child(0).attrs['blockId']).toBe(originalId);

      // Paste slice via transformPasted strips old IDs and regenerates fresh UUIDv7s
      const pastedPara = editor.schema.nodes['paragraph']!.create(
        { blockId: originalId },
        editor.schema.text('Pasted copy'),
      );
      const rawSlice = new Slice(Fragment.from(pastedPara), 0, 0);
      const plugin = editor.state.plugins.find((p) => p.spec.key === blockIdPluginKey);
      const transformed = plugin?.props.transformPasted?.call(plugin, rawSlice, editor.view, false);
      expect(transformed).toBeDefined();
      expect(transformed!.content.firstChild?.attrs['blockId']).toBeNull();

      // Inserting transformed slice assigns a brand-new UUIDv7 != originalId
      const endPos = editor.state.doc.content.size;
      editor.view.dispatch(editor.state.tr.replace(endPos, endPos, transformed!));
      const allIds = collectAllBlockIds(editor).map((b) => b.blockId as string);
      expect(allIds.length).toBe(2);
      expect(allIds[0]).toBe(originalId);
      expect(isUuidV7(allIds[1]!)).toBe(true);
      expect(allIds[1]).not.toBe(originalId);
    } finally {
      editor.destroy();
    }
  });

  it('supports all SDD-01 §2.1 Basic Blocks with nested unique UUIDv7 blockIds', () => {
    const { editor, mountEl } = createTestEditor();
    try {
      editor.commands.setContent({
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Body paragraph' }] },
          { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'H1' }] },
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'H2' }] },
          { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'H3' }] },
          { type: 'heading', attrs: { level: 4 }, content: [{ type: 'text', text: 'H4' }] },
          {
            type: 'toggleHeading',
            attrs: { level: 1, summary: 'TH1', open: true },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nested TH1' }] }],
          },
          {
            type: 'toggleHeading',
            attrs: { level: 2, summary: 'TH2', open: false },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nested TH2' }] }],
          },
          {
            type: 'toggleHeading',
            attrs: { level: 3, summary: 'TH3', open: true },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nested TH3' }] }],
          },
          {
            type: 'taskList',
            content: [
              {
                type: 'taskItem',
                attrs: { checked: false },
                content: [
                  { type: 'paragraph', content: [{ type: 'text', text: 'Unchecked task' }] },
                ],
              },
              {
                type: 'taskItem',
                attrs: { checked: true },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Done task' }] }],
              },
            ],
          },
          {
            type: 'bulletList',
            content: [
              {
                type: 'listItem',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bullet 1' }] }],
              },
            ],
          },
          {
            type: 'orderedList',
            content: [
              {
                type: 'listItem',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Number 1' }] }],
              },
            ],
          },
          {
            type: 'toggle',
            attrs: { summary: 'Collapsible', open: true },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Inside toggle' }] }],
          },
          {
            type: 'blockquote',
            attrs: { size: 'standard' },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Standard quote' }] }],
          },
          {
            type: 'blockquote',
            attrs: { size: 'large' },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Large quote' }] }],
          },
          {
            type: 'callout',
            attrs: { icon: '🚀', color: 'purple' },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Callout body' }] }],
          },
          { type: 'horizontalRule' },
          {
            type: 'childPage',
            attrs: { pageId: createUuidV7(), title: 'Child Spec', icon: '📄' },
          },
          {
            type: 'linkToPage',
            attrs: {
              targetPageId: createUuidV7(),
              title: 'Roadmap',
              icon: '↗',
              targetType: 'page',
            },
          },
        ],
      });

      // Every top-level AND nested block has a unique valid UUIDv7
      const blocks = collectAllBlockIds(editor);
      expect(blocks.length).toBeGreaterThanOrEqual(25);
      const uniqueIds = new Set<string>();
      for (const b of blocks) {
        expect(isUuidV7(b.blockId as string)).toBe(true);
        uniqueIds.add(b.blockId as string);
      }
      expect(uniqueIds.size).toBe(blocks.length);

      // Verify DOM renders every block type
      expect(mountEl.querySelectorAll('h1, h2, h3, h4').length).toBe(4);
      expect(mountEl.querySelectorAll('details[data-type="toggle-heading"]').length).toBe(3);
      expect(mountEl.querySelectorAll('li[data-type="task-item"]').length).toBe(2);
      expect(
        mountEl.querySelectorAll('li[data-type="task-item"][data-checked="true"]').length,
      ).toBe(1);
      expect(mountEl.querySelectorAll('blockquote[data-size="large"]').length).toBe(1);
      expect(mountEl.querySelectorAll('div[data-type="callout"][data-color="purple"]').length).toBe(
        1,
      );
      expect(mountEl.querySelectorAll('hr').length).toBe(1);
      expect(mountEl.querySelectorAll('div[data-type="child-page"]').length).toBe(1);
      expect(mountEl.querySelectorAll('div[data-type="link-to-page"]').length).toBe(1);
    } finally {
      editor.destroy();
    }
  });

  it('applies all inline marks, 10-hue Notion text/bg colors, inline equation stub, and :emoji: picker', () => {
    expect(NOTION_COLOR_HUES.length).toBe(10);
    expect(NOTION_BACKGROUND_COLORS.length).toBe(10);
    expect(NOTION_COLOR_PALETTE.length).toBe(10);
    expect(
      SLASH_MENU_COMMANDS.some((cmd) => /\bai\b|assistant|ask/i.test(`${cmd.id} ${cmd.label}`)),
    ).toBe(false);

    const { editor, mountEl } = createTestEditor();
    try {
      editor.commands.setTextSelection({ from: 1, to: 8 });
      editor.commands.toggleBold();
      editor.commands.toggleItalic();
      editor.commands.toggleUnderline();
      editor.commands.toggleStrike();
      editor.commands.setLink({ href: 'https://yesson.dev' });
      editor.commands.setTextColor('blue');
      editor.commands.setBackgroundColor('yellow_background');

      expect(editor.isActive('bold')).toBe(true);
      expect(editor.isActive('italic')).toBe(true);
      expect(editor.isActive('underline')).toBe(true);
      expect(editor.isActive('strike')).toBe(true);
      expect(editor.isActive('link', { href: 'https://yesson.dev' })).toBe(true);
      expect(
        mountEl.querySelector('span[data-text-color="blue"][data-bg-color="yellow_background"]'),
      ).not.toBeNull();

      // Inline code mark on its own span
      editor.commands.setTextSelection({ from: 9, to: 13 });
      editor.commands.toggleCode();
      expect(editor.isActive('code')).toBe(true);

      // Inline equation stub
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertInlineEquation('a^2 + b^2 = c^2');
      const eqEl = mountEl.querySelector('span[data-type="inline-equation"]');
      expect(eqEl?.getAttribute('data-latex')).toBe('a^2 + b^2 = c^2');

      // :emoji: inline picker
      editor.commands.insertContent(' :rock');
      const endPos = editor.state.doc.content.size - 1;
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, endPos)),
      );
      const picker = getEmojiPickerState(editor.state);
      expect(picker.active).toBe(true);
      expect(picker.query).toBe('rock');
      expect(picker.items.some((e) => e.shortcode === 'rocket')).toBe(true);

      editor.commands.insertEmoji('🚀');
      expect(editor.state.doc.textContent).toContain('🚀');
      expect(editor.state.doc.textContent).not.toContain(':rock');
    } finally {
      editor.destroy();
    }
  });

  it('supports Yjs-bound per-user undo/redo in targeted mode without undoing concurrent remote peer edits', () => {
    const ydocA = new Y.Doc();
    const ydocB = new Y.Doc();
    ydocA.on('update', (u: Uint8Array) => Y.applyUpdate(ydocB, u, 'remote-peer'));
    ydocB.on('update', (u: Uint8Array) => Y.applyUpdate(ydocA, u, 'remote-peer'));

    const { editor: editorA } = createTestEditor({
      ydoc: ydocA,
      yjsSyncMode: 'targeted',
      undoCaptureTimeout: 0,
    });
    const mountB = domWindow.document.createElement('div') as unknown as HTMLElement;
    const editorB = new Editor({
      element: mountB,
      extensions: createYessonExtensions({
        ydoc: ydocB,
        yjsSyncMode: 'targeted',
        undoCaptureTimeout: 0,
      }),
    });

    try {
      // Peer A types local text
      editorA.view.dispatch(
        editorA.state.tr.insertText(' Alpha', editorA.state.doc.content.size - 1),
      );
      expect(editorA.state.doc.textContent).toContain('Alpha');
      expect(editorB.state.doc.textContent).toContain('Alpha');

      // Peer B concurrently appends its own edit
      editorB.view.dispatch(
        editorB.state.tr.insertText(' Beta', editorB.state.doc.content.size - 1),
      );
      expect(editorA.state.doc.textContent).toContain('Beta');

      // Peer A undoes: should undo ONLY Peer A's ' Alpha', keeping Peer B's ' Beta'
      expect(editorA.commands.yjsUndo()).toBe(true);
      expect(editorA.state.doc.textContent).not.toContain('Alpha');
      expect(editorA.state.doc.textContent).toContain('Beta');

      // Peer A redoes: ' Alpha' returns
      expect(editorA.commands.yjsRedo()).toBe(true);
      expect(editorA.state.doc.textContent).toContain('Alpha');
      expect(editorA.state.doc.textContent).toContain('Beta');
    } finally {
      editorA.destroy();
      editorB.destroy();
      ydocA.destroy();
      ydocB.destroy();
    }
  });

  it('supports stock yUndoPlugin undo/redo cleanly in stock syncMode', () => {
    const ydoc = new Y.Doc();
    const { editor } = createTestEditor({
      ydoc,
      yjsSyncMode: 'stock',
      undoCaptureTimeout: 0,
    });
    try {
      editor.commands.insertContent('Hello stock undo');
      expect(editor.state.doc.textContent).toContain('Hello stock undo');
      expect(editor.commands.yjsUndo()).toBe(true);
      expect(editor.state.doc.textContent).not.toContain('Hello stock undo');
      expect(editor.commands.yjsRedo()).toBe(true);
      expect(editor.state.doc.textContent).toContain('Hello stock undo');
    } finally {
      editor.destroy();
      ydoc.destroy();
    }
  });

  it('finds, navigates, replaces, and replaces-all matches via FindReplaceExtension', () => {
    const { editor } = createTestEditor();
    try {
      editor.commands.setContent({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Notion parity and notion speed.' }],
          },
          { type: 'paragraph', content: [{ type: 'text', text: 'Another NOTION reference.' }] },
        ],
      });

      editor.commands.setSearchQuery('notion');
      let state = getFindReplaceState(editor.state);
      expect(state.matches.length).toBe(3);
      expect(state.activeIndex).toBe(0);

      editor.commands.nextSearchMatch();
      state = getFindReplaceState(editor.state);
      expect(state.activeIndex).toBe(1);

      editor.commands.prevSearchMatch();
      state = getFindReplaceState(editor.state);
      expect(state.activeIndex).toBe(0);

      // Case-sensitive search matches only exact 'Notion'
      editor.commands.setSearchQuery('Notion', { caseSensitive: true });
      expect(getFindReplaceState(editor.state).matches.length).toBe(1);

      // Replace all case-insensitive
      editor.commands.setSearchQuery('notion', { caseSensitive: false });
      editor.commands.replaceAllMatches('Yesson');
      expect(editor.state.doc.textContent).toContain('Yesson parity and Yesson speed.');
      expect(editor.state.doc.textContent).toContain('Another Yesson reference.');
      expect(getFindReplaceState(editor.state).matches.length).toBe(0);

      editor.commands.clearSearch();
      expect(getFindReplaceState(editor.state).query).toBe('');
    } finally {
      editor.destroy();
    }
  });
});
