import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { Window } from 'happy-dom';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createYessonExtensions,
  extractBlockChildrenForPage,
  filterSlashCommands,
  getSlashMenuState,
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

function createEditor(
  content: Record<string, unknown>,
  options: Parameters<typeof createYessonExtensions>[0] = {},
): Editor {
  const mountEl = domWindow.document.createElement('div') as unknown as HTMLElement;
  return new Editor({
    element: mountEl,
    extensions: createYessonExtensions(options),
    content,
  });
}

beforeAll(() => {
  domWindow = new Window({ url: 'https://yesson.local/' });
  installHappyDomGlobals(domWindow);
});

afterAll(async () => {
  await domWindow.happyDOM.close();
});

describe('P-M07-02 — Editor Core Ergonomics, Recursive Column DnD, Slash Menu & Perf', () => {
  it('preserves child blocks when turning Toggle or Callout into Paragraph or Heading', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        {
          type: 'toggle',
          attrs: { summary: 'Toggle Title', open: true },
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Toggle child A' }] },
            { type: 'paragraph', content: [{ type: 'text', text: 'Toggle child B' }] },
          ],
        },
        {
          type: 'callout',
          attrs: { icon: '💡', color: 'blue' },
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Callout lead' }] },
            { type: 'paragraph', content: [{ type: 'text', text: 'Callout child' }] },
          ],
        },
      ],
    });

    try {
      const toggleId = editor.state.doc.child(0).attrs['blockId'] as string;
      expect(editor.commands.turnBlocksInto([toggleId], 'heading_2')).toBe(true);

      // Toggle summary became H2 AND both child paragraphs survived directly below it
      expect(editor.state.doc.child(0).type.name).toBe('heading');
      expect(editor.state.doc.child(0).attrs['level']).toBe(2);
      expect(editor.state.doc.child(0).textContent).toBe('Toggle Title');
      expect(editor.state.doc.child(1).textContent).toBe('Toggle child A');
      expect(editor.state.doc.child(2).textContent).toBe('Toggle child B');

      // Now turn Callout into Paragraph -> lead + child both preserved
      const calloutId = editor.state.doc.child(3).attrs['blockId'] as string;
      expect(editor.commands.turnBlocksInto([calloutId], 'paragraph')).toBe(true);
      expect(editor.state.doc.child(3).type.name).toBe('paragraph');
      expect(editor.state.doc.child(3).textContent).toBe('Callout lead');
      expect(editor.state.doc.child(4).type.name).toBe('paragraph');
      expect(editor.state.doc.child(4).textContent).toBe('Callout child');
    } finally {
      editor.destroy();
    }
  });

  it('extracts nested child blocks on turnBlockIntoPage and replaces nestedBlock wrapper cleanly', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Parent Heading' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Indented child one' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Indented child two' }] },
      ],
    });

    try {
      const parentId = editor.state.doc.child(0).attrs['blockId'] as string;
      const child1Id = editor.state.doc.child(1).attrs['blockId'] as string;
      const child2Id = editor.state.doc.child(2).attrs['blockId'] as string;
      expect(editor.commands.indentBlocksByIds([child1Id, child2Id])).toBe(true);

      const extracted = extractBlockChildrenForPage(editor.state, parentId);
      expect(extracted.title).toBe('Parent Heading');
      expect(extracted.childBlocks).toHaveLength(2);
      expect(extracted.childBlocks[0]?.content?.[0]?.text).toBe('Indented child one');
      expect(extracted.childBlocks[1]?.content?.[0]?.text).toBe('Indented child two');

      expect(editor.commands.turnBlockIntoPage(parentId, 'page-new-123')).toBe(true);
      expect(editor.state.doc.childCount).toBe(1);
      expect(editor.state.doc.child(0).type.name).toBe('childPage');
      expect(editor.state.doc.child(0).attrs['pageId']).toBe('page-new-123');
      expect(editor.state.doc.child(0).attrs['title']).toBe('Parent Heading');
    } finally {
      editor.destroy();
    }
  });

  it('patches only the minimal affected range on indentBlocksByIds/outdentBlocksByIds (never whole doc)', () => {
    const ydoc = new Y.Doc();
    const editor = createEditor(
      {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Block 0' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'Block 1' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'Block 2 untouched' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'Block 3 untouched' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'Block 4 untouched' }] },
        ],
      },
      { ydoc },
    );

    try {
      const docSizeBefore = editor.state.doc.content.size;
      const block1Id = editor.state.doc.child(1).attrs['blockId'] as string;

      let lastStepSpan = -1;
      editor.on('transaction', ({ transaction }) => {
        if (transaction.docChanged && transaction.steps.length > 0) {
          const stepJson = transaction.steps[0]?.toJSON() as { from?: number; to?: number };
          if (typeof stepJson.from === 'number' && typeof stepJson.to === 'number') {
            lastStepSpan = stepJson.to - stepJson.from;
          }
        }
      });

      expect(editor.commands.indentBlocksByIds([block1Id])).toBe(true);
      // Must NOT replace the entire document (only Block 0 + Block 1 range!)
      expect(lastStepSpan).toBeGreaterThan(0);
      expect(lastStepSpan).toBeLessThan(docSizeBefore / 2);

      // Outdent also patches only the nestedBlock range, not the whole doc
      lastStepSpan = -1;
      expect(editor.commands.outdentBlocksByIds([block1Id])).toBe(true);
      expect(lastStepSpan).toBeGreaterThan(0);
      expect(lastStepSpan).toBeLessThan(docSizeBefore / 2);
      expect(editor.state.doc.childCount).toBe(5);
    } finally {
      editor.destroy();
      ydoc.destroy();
    }
  });

  it('supports recursive column DnD: insert inside column, split to 3 columns, and auto-unwrap on drag-out', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Col A' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Col B' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Third block' }] },
      ],
    });

    try {
      const idA = editor.state.doc.child(0).attrs['blockId'] as string;
      const idB = editor.state.doc.child(1).attrs['blockId'] as string;
      const idC = editor.state.doc.child(2).attrs['blockId'] as string;

      // 1. Split into 2 columns: [Col A | Col B], followed by Third block
      expect(editor.commands.splitBlockIntoColumns([idB], idA, 'right')).toBe(true);
      expect(editor.state.doc.childCount).toBe(2);
      expect(editor.state.doc.child(0).type.name).toBe('columnList');
      expect(editor.state.doc.child(0).childCount).toBe(2);

      // 2. Drag Third block inside Column 2 (after Col B)
      expect(editor.commands.moveBlocksByIds([idC], idB, 'after')).toBe(true);
      expect(editor.state.doc.childCount).toBe(1);
      expect(editor.state.doc.child(0).child(1).childCount).toBe(2);
      expect(editor.state.doc.child(0).child(1).child(1).textContent).toBe('Third block');

      // 3. Drag Third block onto the right side of Col B -> expands to 3 columns!
      expect(editor.commands.splitBlockIntoColumns([idC], idB, 'right')).toBe(true);
      expect(editor.state.doc.child(0).childCount).toBe(3);
      expect(editor.state.doc.child(0).child(2).textContent).toBe('Third block');

      // 4. Drag Col C out below the row -> 2 columns remain; then drag Col B out -> AUTO-UNWRAPS to flat top-level!
      expect(editor.commands.moveBlocksByIds([idC], idA, 'after')).toBe(true);
      expect(editor.state.doc.child(0).childCount).toBe(2); // Col 1 has [Col A, Third block], Col 2 has [Col B]

      // Drag Col B out after Third block -> Col 2 becomes empty -> columnList auto-unwraps!
      expect(editor.commands.moveBlocksByIds([idB], idC, 'after')).toBe(true);
      expect(editor.state.doc.childCount).toBe(3);
      expect(editor.state.doc.child(0).type.name).toBe('paragraph');
      expect(editor.state.doc.child(0).textContent).toBe('Col A');
      expect(editor.state.doc.child(1).textContent).toBe('Third block');
      expect(editor.state.doc.child(2).textContent).toBe('Col B');
    } finally {
      editor.destroy();
    }
  });

  it('supports space-tolerant slash queries (/heading 2, /to do, /table view), openSlashMenu auto-dismiss, and zero AI commands (R1)', () => {
    // Verify zero AI commands across entire expanded 2026 catalog
    expect(
      SLASH_MENU_COMMANDS.some((c) =>
        /\bai\b|ask ai|assistant|copilot/i.test(`${c.id} ${c.label} ${c.description}`),
      ),
    ).toBe(false);

    // Space-tolerant filtering
    expect(filterSlashCommands('heading 2')[0]?.id).toBe('heading_2');
    expect(filterSlashCommands('to do')[0]?.id).toBe('todo');
    expect(filterSlashCommands('4 columns')[0]?.id).toBe('columns_4');
    expect(filterSlashCommands('5 columns')[0]?.id).toBe('columns_5');
    expect(filterSlashCommands('board view')[0]?.id).toBe('db_view_board');
    expect(filterSlashCommands('dashboard view')[0]?.id).toBe('db_view_dashboard');
    expect(filterSlashCommands('custom view')[0]?.id).toBe('db_view_custom');
    expect(filterSlashCommands('yellow background')[0]?.id).toBe('bg_yellow');
    expect(filterSlashCommands('tabs')[0]?.id).toBe('tabs');
    expect(filterSlashCommands('html')[0]?.id).toBe('html');

    const editor = createEditor({
      type: 'doc',
      content: [{ type: 'paragraph', content: [] }],
    });

    try {
      // Typing `/heading 2` keeps slash menu open
      editor.commands.insertContent('/heading 2');
      const posEnd = editor.state.doc.content.size - 1;
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, posEnd)),
      );
      const slashState = getSlashMenuState(editor.state);
      expect(slashState.active).toBe(true);
      expect(slashState.query).toBe('heading 2');
      expect(slashState.items[0]?.id).toBe('heading_2');

      // Executing heading_2 deletes `/heading 2` cleanly without RangeError
      expect(editor.commands.executeSlashCommand('heading_2')).toBe(true);
      expect(editor.state.doc.child(0).type.name).toBe('heading');
      expect(editor.state.doc.child(0).attrs['level']).toBe(2);

      // Programmatic openSlashMenu (from `+` gutter click) opens without `/` and auto-dismisses on plain prose
      const firstId = editor.state.doc.child(0).attrs['blockId'] as string;
      expect(editor.commands.insertBlockRelative(firstId, 'after')).toBe(true);
      expect(editor.commands.openSlashMenu()).toBe(true);
      expect(getSlashMenuState(editor.state).active).toBe(true);
      editor.commands.insertContent('Plain prose note');
      expect(getSlashMenuState(editor.state).active).toBe(false);
      expect(editor.state.doc.child(1).textContent).toBe('Plain prose note');
    } finally {
      editor.destroy();
    }
  });

  it('supports updateMentionAt for click-to-edit @date and @remind chips', () => {
    const editor = createEditor({
      type: 'doc',
      content: [{ type: 'paragraph', content: [] }],
    });

    try {
      expect(
        editor.commands.insertMention(
          {
            kind: 'date',
            label: 'Today (Dec 20, 2026)',
            targetId: '2026-12-20',
            trigger: '@',
          },
          false,
        ),
      ).toBe(true);

      let mentionPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'mention' && mentionPos === -1) {
          mentionPos = pos;
          return false;
        }
        return true;
      });
      expect(mentionPos).toBeGreaterThanOrEqual(0);

      expect(
        editor.commands.updateMentionAt(mentionPos, {
          kind: 'date',
          label: 'Dec 25, 2026',
          targetId: '2026-12-25',
        }),
      ).toBe(true);
      expect(editor.state.doc.nodeAt(mentionPos)?.attrs['label']).toBe('Dec 25, 2026');
      expect(editor.state.doc.nodeAt(mentionPos)?.attrs['targetId']).toBe('2026-12-25');
    } finally {
      editor.destroy();
    }
  });
});
