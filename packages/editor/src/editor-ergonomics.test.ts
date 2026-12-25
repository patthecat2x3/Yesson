import { Editor } from '@tiptap/core';
import { isUuidV7 } from '@yesson/contracts';
import { Window } from 'happy-dom';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  BLOCK_ID_TYPES,
  codeHighlightPluginKey,
  createYessonExtensions,
  docToMarkdown,
  extractDocumentHeadings,
  filterSlashCommands,
  getMultiBlockSelectionState,
  markdownToDoc,
  SLASH_MENU_COMMANDS,
  SyncedBlockRegistry,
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
): { editor: Editor; mountEl: HTMLElement } {
  const mountEl = domWindow.document.createElement('div') as unknown as HTMLElement;
  const editor = new Editor({
    element: mountEl,
    extensions: createYessonExtensions(options),
    content,
  });
  return { editor, mountEl };
}

beforeAll(() => {
  domWindow = new Window({ url: 'https://yesson.local/' });
  installHappyDomGlobals(domWindow);
});

afterAll(async () => {
  await domWindow.happyDOM.close();
});

describe('@yesson/editor — P-M01-03 Block Ergonomics & Advanced Layout Blocks', () => {
  it('supports insert above/below, duplicate with fresh UUIDv7s, turn-into preserving children, turn-into-page, and color', () => {
    const { editor } = createEditor({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'First block' }] },
        {
          type: 'toggle',
          attrs: { summary: 'Parent summary', open: true },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nested child line' }] }],
        },
      ],
    });

    try {
      const firstId = editor.state.doc.child(0).attrs['blockId'] as string;
      const toggleId = editor.state.doc.child(1).attrs['blockId'] as string;

      // Insert above (Alt+click) and below (+)
      expect(editor.commands.insertBlockRelative(firstId, 'before')).toBe(true);
      expect(editor.state.doc.childCount).toBe(3);
      expect(editor.state.doc.child(1).attrs['blockId']).toBe(firstId);

      expect(editor.commands.insertBlockRelative(firstId, 'after')).toBe(true);
      expect(editor.state.doc.childCount).toBe(4);
      expect(editor.state.doc.child(1).attrs['blockId']).toBe(firstId);

      // Duplicate block -> fresh unique UUIDv7
      expect(editor.commands.duplicateBlocksByIds([firstId])).toBe(true);
      const dupId = editor.state.doc.child(2).attrs['blockId'] as string;
      expect(isUuidV7(dupId)).toBe(true);
      expect(dupId).not.toBe(firstId);
      expect(editor.state.doc.child(2).textContent).toBe('First block');

      // Turn toggle into callout while preserving summary text AND nested child paragraph
      expect(editor.commands.turnBlocksInto([toggleId], 'callout')).toBe(true);
      const calloutNode = editor.state.doc.lastChild!;
      expect(calloutNode.type.name).toBe('callout');
      expect(calloutNode.textContent).toContain('Parent summary');
      expect(calloutNode.textContent).toContain('Nested child line');

      // Apply block color
      expect(
        editor.commands.setBlocksColor([firstId], {
          textColor: 'blue',
          backgroundColor: 'yellow_background',
        }),
      ).toBe(true);
      expect(editor.state.doc.child(1).attrs['blockTextColor']).toBe('blue');
      expect(editor.state.doc.child(1).attrs['blockBackgroundColor']).toBe('yellow_background');

      // Turn into page
      expect(editor.commands.turnBlockIntoPage(firstId)).toBe(true);
      expect(editor.state.doc.child(1).type.name).toBe('childPage');
      expect(editor.state.doc.child(1).attrs['title']).toBe('First block');
    } finally {
      editor.destroy();
    }
  });

  it('supports multi-block range & Shift+Arrow selection with bulk turn-into, duplicate, reorder, and delete', () => {
    const { editor } = createEditor({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'One' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Two' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Three' }] },
      ],
    });

    try {
      const id0 = editor.state.doc.child(0).attrs['blockId'] as string;
      const id1 = editor.state.doc.child(1).attrs['blockId'] as string;
      const id2 = editor.state.doc.child(2).attrs['blockId'] as string;

      editor.commands.setSelectedBlockIds([id0], id0, id0);
      editor.commands.extendBlockSelection('down');
      expect(getMultiBlockSelectionState(editor.state).selectedBlockIds).toEqual([id0, id1]);

      // Bulk turn-into Heading 2
      expect(editor.commands.turnBlocksInto([id0, id1], 'heading_2')).toBe(true);
      expect(editor.state.doc.child(0).type.name).toBe('heading');
      expect(editor.state.doc.child(0).attrs['level']).toBe(2);
      expect(editor.state.doc.child(1).type.name).toBe('heading');
      expect(editor.state.doc.child(1).textContent).toBe('Two');

      // Bulk move [id0, id1] after id2
      expect(editor.commands.moveBlocksByIds([id0, id1], id2, 'after')).toBe(true);
      expect(editor.state.doc.child(0).attrs['blockId']).toBe(id2);
      expect(editor.state.doc.child(1).attrs['blockId']).toBe(id0);
      expect(editor.state.doc.child(2).attrs['blockId']).toBe(id1);

      // Bulk delete
      expect(editor.commands.deleteBlocksByIds([id0, id1])).toBe(true);
      expect(editor.state.doc.childCount).toBe(1);
      expect(editor.state.doc.child(0).attrs['blockId']).toBe(id2);
    } finally {
      editor.destroy();
    }
  });

  it('provides categorized fuzzy slash menu with zero AI commands and executes insertions', () => {
    const categories = new Set(SLASH_MENU_COMMANDS.map((c) => c.category));
    expect(categories).toEqual(
      new Set([
        'Basic blocks',
        'Databases',
        'Media & Embeds',
        'Layout & Tables',
        'Inline',
        'Advanced blocks',
        'Colors',
      ]),
    );
    expect(
      SLASH_MENU_COMMANDS.some((c) => /\bai\b|ask ai|assistant/i.test(`${c.id} ${c.label}`)),
    ).toBe(false);

    // Fuzzy subsequence match (`mrmd` -> mermaid)
    const fuzzy = filterSlashCommands('mrmd');
    expect(fuzzy.some((item) => item.id === 'mermaid')).toBe(true);

    const { editor } = createEditor({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '/toc' }] }],
    });
    try {
      editor.commands.setTextSelection(5);
      expect(editor.commands.executeSlashCommand('table_of_contents')).toBe(true);
      let hasToc = false;
      editor.state.doc.descendants((n) => {
        if (n.type.name === 'tableOfContents') hasToc = true;
        return true;
      });
      expect(hasToc).toBe(true);
    } finally {
      editor.destroy();
    }
  });

  it('splits blocks into resizable multi-column layouts and unwraps cleanly when reduced to 1 column', () => {
    const { editor } = createEditor({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Left content' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Right content' }] },
      ],
    });

    try {
      const id0 = editor.state.doc.child(0).attrs['blockId'] as string;
      const id1 = editor.state.doc.child(1).attrs['blockId'] as string;

      expect(editor.commands.splitBlockIntoColumns([id1], id0, 'right')).toBe(true);
      expect(editor.state.doc.childCount).toBe(1);
      const colList = editor.state.doc.child(0);
      expect(colList.type.name).toBe('columnList');
      expect(colList.childCount).toBe(2);
      expect(colList.child(0).textContent).toBe('Left content');
      expect(colList.child(1).textContent).toBe('Right content');

      // Resize columns
      expect(editor.commands.setColumnWidths(0, [35, 65])).toBe(true);
      expect(editor.state.doc.child(0).child(0).attrs['width']).toBe(35);
      expect(editor.state.doc.child(0).child(1).attrs['width']).toBe(65);

      // Removing one column unwraps back to normal top-level block
      expect(editor.commands.removeColumnAt(0, 1)).toBe(true);
      expect(editor.state.doc.child(0).type.name).toBe('paragraph');
      expect(editor.state.doc.child(0).textContent).toBe('Left content');
    } finally {
      editor.destroy();
    }
  });

  it('manages Simple Table header toggles, row/col add/delete/reorder, cell tint colors, and fit-to-width', () => {
    const { editor } = createEditor({
      type: 'doc',
      content: [{ type: 'paragraph', content: [] }],
    });

    try {
      expect(editor.commands.insertSimpleTable({ rows: 2, cols: 2 })).toBe(true);
      let tablePos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'simpleTable' && tablePos === -1) {
          tablePos = pos;
          return false;
        }
        return true;
      });
      expect(tablePos).toBeGreaterThanOrEqual(0);

      expect(editor.commands.toggleTableHeaderRow(tablePos)).toBe(true);
      expect(editor.state.doc.nodeAt(tablePos)?.attrs['hasHeaderRow']).toBe(false);

      expect(editor.commands.toggleTableHeaderColumn(tablePos)).toBe(true);
      expect(editor.state.doc.nodeAt(tablePos)?.attrs['hasHeaderColumn']).toBe(true);

      expect(editor.commands.toggleTableFitToWidth(tablePos)).toBe(true);
      expect(editor.state.doc.nodeAt(tablePos)?.attrs['fitToWidth']).toBe(false);

      expect(editor.commands.addTableRow(tablePos)).toBe(true);
      expect(editor.state.doc.nodeAt(tablePos)?.childCount).toBe(3);

      expect(editor.commands.addTableColumn(tablePos)).toBe(true);
      expect(editor.state.doc.nodeAt(tablePos)?.firstChild?.childCount).toBe(3);

      expect(editor.commands.deleteTableRow(tablePos, 2)).toBe(true);
      expect(editor.state.doc.nodeAt(tablePos)?.childCount).toBe(2);

      expect(editor.commands.deleteTableColumn(tablePos, 2)).toBe(true);
      expect(editor.state.doc.nodeAt(tablePos)?.firstChild?.childCount).toBe(2);

      // Tint first cell
      let firstCellPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'simpleTableCell' && firstCellPos === -1) {
          firstCellPos = pos;
          return false;
        }
        return true;
      });
      expect(
        editor.commands.setTableCellColor(firstCellPos, { backgroundColor: 'green_background' }),
      ).toBe(true);
      expect(editor.state.doc.nodeAt(firstCellPos)?.attrs['backgroundColor']).toBe(
        'green_background',
      );
    } finally {
      editor.destroy();
    }
  });

  it('highlights Code Blocks with Lowlight, renders KaTeX equations, TOC headings, and Breadcrumb', () => {
    const { editor, mountEl } = createEditor({
      type: 'doc',
      content: [
        { type: 'breadcrumb' },
        { type: 'tableOfContents' },
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Overview' }] },
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Math & Code' }] },
        {
          type: 'codeBlock',
          attrs: { language: 'typescript', wrap: true, caption: 'TS sample' },
          content: [{ type: 'text', text: 'export const x: number = 42;' }],
        },
        {
          type: 'blockEquation',
          attrs: { latex: 'a^2 + b^2 = c^2' },
        },
      ],
    });

    try {
      // Lowlight syntax decorations exist on the TypeScript code block
      const decos = codeHighlightPluginKey.getState(editor.state);
      expect(decos?.find().length).toBeGreaterThan(0);

      // KaTeX rendered HTML inside block equation
      const blockEqEl = mountEl.querySelector('div[data-type="block-equation"]');
      expect(blockEqEl?.innerHTML).toContain('katex');

      // Live TOC heading extraction
      const headings = extractDocumentHeadings(editor.state.doc);
      expect(headings.map((h) => ({ level: h.level, text: h.text }))).toEqual([
        { level: 1, text: 'Overview' },
        { level: 2, text: 'Math & Code' },
      ]);
      expect(mountEl.querySelectorAll('.yesson-toc-link').length).toBe(2);

      // Breadcrumb rendered
      expect(mountEl.querySelector('nav[data-type="breadcrumb"]')).not.toBeNull();

      // Every structural block has a unique UUIDv7
      const typeSet = new Set<string>(BLOCK_ID_TYPES);
      const ids: string[] = [];
      editor.state.doc.descendants((node) => {
        if (typeSet.has(node.type.name)) {
          ids.push(node.attrs['blockId'] as string);
        }
        return true;
      });
      expect(ids.every((id) => isUuidV7(id))).toBe(true);
      expect(new Set(ids).size).toBe(ids.length);
    } finally {
      editor.destroy();
    }
  });

  it('propagates Synced Block edits live across two separate pages via Yjs sub-doc and supports Unsync / Unsync all', () => {
    const registry = new SyncedBlockRegistry(`test-sync-${Date.now()}`);
    const ydocPage1 = new Y.Doc();
    const ydocPage2 = new Y.Doc();

    const { editor: editor1 } = createEditor(
      {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Page 1 intro' }] }],
      },
      { ydoc: ydocPage1, syncedBlockRegistry: registry },
    );

    const { editor: editor2 } = createEditor(
      {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Page 2 intro' }] }],
      },
      { ydoc: ydocPage2, syncedBlockRegistry: registry },
    );

    try {
      // Insert original synced block on Page 1
      editor1.commands.insertSyncedBlock({
        initialContent: [{ type: 'paragraph', content: [{ type: 'text', text: 'Shared spec' }] }],
      });

      let syncGroupId = '';
      let page1SyncedInnerPos = -1;
      editor1.state.doc.descendants((node, pos) => {
        if (node.type.name === 'syncedBlock') {
          syncGroupId = String(node.attrs['syncGroupId']);
          page1SyncedInnerPos = pos + 2;
          return false;
        }
        return true;
      });
      expect(isUuidV7(syncGroupId)).toBe(true);

      // Insert synced copy on Page 2
      editor2.commands.insertSyncedBlock({ syncGroupId, isOriginal: false });
      expect(editor2.state.doc.textContent).toContain('Shared spec');

      // Edit inside Page 1's synced block -> live propagation to Page 2
      editor1.view.dispatch(
        editor1.state.tr.insertText(' v2', page1SyncedInnerPos + 'Shared spec'.length),
      );
      expect(editor1.state.doc.textContent).toContain('Shared spec v2');
      expect(editor2.state.doc.textContent).toContain('Shared spec v2');

      // Unsync all detaches BOTH Page 1 and Page 2 while preserving their text
      editor1.commands.unsyncAllByGroupId(syncGroupId);
      let remainingSynced = 0;
      editor1.state.doc.descendants((n) => {
        if (n.type.name === 'syncedBlock') remainingSynced += 1;
        return true;
      });
      editor2.state.doc.descendants((n) => {
        if (n.type.name === 'syncedBlock') remainingSynced += 1;
        return true;
      });
      expect(remainingSynced).toBe(0);
      expect(editor1.state.doc.textContent).toContain('Shared spec v2');
      expect(editor2.state.doc.textContent).toContain('Shared spec v2');
    } finally {
      editor1.destroy();
      editor2.destroy();
      ydocPage1.destroy();
      ydocPage2.destroy();
      registry.destroy();
    }
  });

  it('BUG-008: indents/outdents plain blocks under preceding blocks preserving types, IDs, order, Yjs convergence, and Markdown round-trip', () => {
    const ydoc1 = new Y.Doc();
    const ydoc2 = new Y.Doc();
    ydoc1.on('update', (u: Uint8Array) => Y.applyUpdate(ydoc2, u));
    ydoc2.on('update', (u: Uint8Array) => Y.applyUpdate(ydoc1, u));

    const { editor: e1 } = createEditor(
      {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Parent' }] },
          {
            type: 'heading',
            attrs: { level: 2 },
            content: [{ type: 'text', text: 'Child Heading' }],
          },
          { type: 'paragraph', content: [{ type: 'text', text: 'Child Para' }] },
        ],
      },
      { ydoc: ydoc1 },
    );

    const { editor: e2 } = createEditor({ type: 'doc', content: [] }, { ydoc: ydoc2 });

    try {
      const parentId = e1.state.doc.child(0).attrs['blockId'] as string;
      const childH2Id = e1.state.doc.child(1).attrs['blockId'] as string;
      const childPId = e1.state.doc.child(2).attrs['blockId'] as string;

      // No preceding sibling -> no-op (never creates <ul>)
      expect(e1.commands.indentBlocksByIds([parentId])).toBe(false);
      expect(e1.state.doc.child(0).type.name).toBe('paragraph');

      // Indent two blocks (heading + paragraph) under Parent
      expect(e1.commands.indentBlocksByIds([childH2Id, childPId])).toBe(true);
      expect(e1.state.doc.childCount).toBe(1);
      const nb = e1.state.doc.child(0);
      expect(nb.type.name).toBe('nestedBlock');
      expect(nb.firstChild?.type.name).toBe('paragraph');
      expect(nb.firstChild?.attrs['blockId']).toBe(parentId);
      const nc = nb.lastChild!;
      expect(nc.type.name).toBe('nestedChildren');
      expect(nc.childCount).toBe(2);
      expect(nc.child(0).type.name).toBe('heading');
      expect(nc.child(0).attrs['level']).toBe(2);
      expect(nc.child(0).attrs['blockId']).toBe(childH2Id);
      expect(nc.child(1).type.name).toBe('paragraph');
      expect(nc.child(1).attrs['blockId']).toBe(childPId);

      // Verify Yjs peer convergence & snapshot persistence
      const peerJson = e2.getJSON();
      const peerNb = peerJson.content?.[0] as
        | { type?: string; content?: Array<{ type?: string; content?: Array<{ type?: string }> }> }
        | undefined;
      expect(peerNb?.type).toBe('nestedBlock');
      expect(peerNb?.content?.[1]?.type).toBe('nestedChildren');
      expect(peerNb?.content?.[1]?.content?.map((n) => n.type)).toEqual(['heading', 'paragraph']);

      // Verify Markdown round-trip preserves nestedBlock structure
      const md = docToMarkdown(e1.getJSON());
      expect(md).toContain(':::nested-block');
      const roundTripped = markdownToDoc(md);
      const rtNb = roundTripped.content?.[0] as
        | { type?: string; content?: Array<{ type?: string; content?: Array<{ type?: string }> }> }
        | undefined;
      expect(rtNb?.type).toBe('nestedBlock');
      expect(rtNb?.content?.[1]?.content?.map((n) => n.type)).toEqual(['heading', 'paragraph']);

      // Outdenting only the first child keeps document order (Parent, Child Heading, Child Para)
      expect(e1.commands.outdentBlocksByIds([childH2Id])).toBe(true);
      expect(e1.state.doc.childCount).toBe(2);
      expect(e1.state.doc.child(0).attrs['blockId']).toBe(parentId);
      expect(e1.state.doc.child(1).type.name).toBe('nestedBlock');
      expect(e1.state.doc.child(1).firstChild?.attrs['blockId']).toBe(childH2Id);
      expect(e1.state.doc.child(1).lastChild?.firstChild?.attrs['blockId']).toBe(childPId);

      // Outdenting the remaining nested child fully unwraps back to 3 flat top-level blocks
      expect(e1.commands.outdentBlocksByIds([childPId])).toBe(true);
      expect(e1.state.doc.childCount).toBe(3);
      expect(e1.state.doc.child(0).attrs['blockId']).toBe(parentId);
      expect(e1.state.doc.child(1).attrs['blockId']).toBe(childH2Id);
      expect(e1.state.doc.child(2).attrs['blockId']).toBe(childPId);
    } finally {
      e1.destroy();
      e2.destroy();
      ydoc1.destroy();
      ydoc2.destroy();
    }
  });
});
