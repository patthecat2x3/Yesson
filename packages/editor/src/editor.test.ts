import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { isUuidV7 } from '@yesson/contracts';
import { Window } from 'happy-dom';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  compareDocumentStructure,
  createYessonExtensions,
  createYessonSchema,
  docToMarkdown,
  dragHandlePluginKey,
  getSlashMenuState,
  markdownToDoc,
  populateYDocFromJson,
  readProseMirrorDocFromYDoc,
  seedSyntheticDocument,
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

beforeAll(() => {
  domWindow = new Window({ url: 'https://yesson.local/' });
  installHappyDomGlobals(domWindow);
});

afterAll(async () => {
  await domWindow.happyDOM.close();
});

describe('@yesson/editor — Tiptap + Yjs (y-prosemirror) prototype', () => {
  it('binds Tiptap to Yjs, preserves stable UUIDv7 blockIds across peer sync, and renders custom callout/toggle nodes', () => {
    const schema = createYessonSchema();
    const seed = seedSyntheticDocument(14);
    const ydocA = new Y.Doc();
    populateYDocFromJson(ydocA, schema, seed);

    // Simulate persisting Yjs binary snapshot and hydrating on Peer B
    const snapshot = Y.encodeStateAsUpdate(ydocA);
    const ydocB = new Y.Doc();
    Y.applyUpdate(ydocB, snapshot);

    const mountEl = domWindow.document.createElement('div') as unknown as HTMLElement;
    const editor = new Editor({
      element: mountEl,
      extensions: createYessonExtensions({ ydoc: ydocB }),
    });

    try {
      expect(editor.state.doc.childCount).toBe(14);

      const expectedIds = (seed.content ?? []).map((n) => n.attrs?.['blockId']);
      const actualIds: string[] = [];
      for (let i = 0; i < editor.state.doc.childCount; i += 1) {
        const id = editor.state.doc.child(i).attrs['blockId'] as string;
        expect(isUuidV7(id)).toBe(true);
        actualIds.push(id);
      }
      expect(actualIds).toEqual(expectedIds);

      // Verify custom callout and toggle nodes rendered into DOM
      expect(mountEl.querySelectorAll('div[data-type="callout"]').length).toBe(2);
      expect(mountEl.querySelectorAll('details[data-type="toggle"]').length).toBe(2);
    } finally {
      editor.destroy();
      ydocA.destroy();
      ydocB.destroy();
    }
  });

  it('reorders blocks atomically via dragHandle.moveBlockById while preserving UUIDv7s and syncing to Yjs', () => {
    const schema = createYessonSchema();
    const seed = seedSyntheticDocument(7);
    const ydocA = new Y.Doc();
    populateYDocFromJson(ydocA, schema, seed);

    const mountEl = domWindow.document.createElement('div') as unknown as HTMLElement;
    const editor = new Editor({
      element: mountEl,
      extensions: createYessonExtensions({ ydoc: ydocA }),
    });

    try {
      const firstId = editor.state.doc.child(0).attrs['blockId'] as string;
      const lastId = editor.state.doc.child(6).attrs['blockId'] as string;

      editor.commands.setActiveDragBlock(lastId);
      expect(dragHandlePluginKey.getState(editor.state)?.activeBlockId).toBe(lastId);

      const moved = editor.commands.moveBlockById(lastId, firstId, 'before');
      expect(moved).toBe(true);
      expect(editor.state.doc.child(0).attrs['blockId']).toBe(lastId);
      expect(editor.state.doc.child(1).attrs['blockId']).toBe(firstId);

      // Verify Yjs fragment reflects the exact reordered UUIDs
      const ydocReplica = new Y.Doc();
      Y.applyUpdate(ydocReplica, Y.encodeStateAsUpdate(ydocA));
      const replicaDoc = readProseMirrorDocFromYDoc(ydocReplica, schema);
      expect(replicaDoc.child(0).attrs['blockId']).toBe(lastId);
      expect(replicaDoc.child(1).attrs['blockId']).toBe(firstId);
      ydocReplica.destroy();
    } finally {
      editor.destroy();
      ydocA.destroy();
    }
  });

  it('triggers slash menu on `/` query, filters commands, and contains zero AI commands (R1)', () => {
    // R1 check: zero AI commands in slash menu catalog
    expect(
      SLASH_MENU_COMMANDS.some((cmd) => /\bai\b|assistant|ask/i.test(`${cmd.id} ${cmd.label}`)),
    ).toBe(false);

    const ydoc = new Y.Doc();
    const mountEl = domWindow.document.createElement('div') as unknown as HTMLElement;
    const editor = new Editor({
      element: mountEl,
      extensions: createYessonExtensions({ ydoc }),
    });

    try {
      editor.commands.insertContent('/cal');
      const endPos = editor.state.doc.content.size - 1;
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, endPos)),
      );
      const menuState = getSlashMenuState(editor.state);
      expect(menuState.active).toBe(true);
      expect(menuState.query).toBe('cal');
      expect(menuState.items[0]?.id).toBe('callout');
      expect(menuState.items.map((item) => item.id)).toContain('db_view_calendar');
    } finally {
      editor.destroy();
      ydoc.destroy();
    }
  });

  it('round-trips mixed blocks (headings, lists, toggles, code, callouts) through Markdown at 100% accuracy', () => {
    const original = seedSyntheticDocument(70);
    const md = docToMarkdown(original);
    const parsed = markdownToDoc(md);
    const report = compareDocumentStructure(original, parsed);

    expect(report.totalBlocks).toBe(70);
    expect(report.accuracyPercent).toBe(100);
    expect(report.mismatches).toEqual([]);
  });

  it('meets the < 200 ms warm open budget for a 1,000-block Yjs snapshot', () => {
    const schema = createYessonSchema();
    const seed = seedSyntheticDocument(1000);
    const seedYDoc = new Y.Doc();
    populateYDocFromJson(seedYDoc, schema, seed);
    const snapshot = Y.encodeStateAsUpdate(seedYDoc);
    seedYDoc.destroy();

    // Warm V8 JIT once before timing the warm-open budget
    const warmupYDoc = new Y.Doc();
    Y.applyUpdate(warmupYDoc, snapshot);
    readProseMirrorDocFromYDoc(warmupYDoc, schema);
    warmupYDoc.destroy();

    const start = performance.now();
    const warmYDoc = new Y.Doc();
    Y.applyUpdate(warmYDoc, snapshot);
    const pmDoc = readProseMirrorDocFromYDoc(warmYDoc, schema);
    const elapsedMs = performance.now() - start;

    expect(pmDoc.childCount).toBe(1000);
    expect(elapsedMs).toBeLessThan(200);
    warmYDoc.destroy();
  });

  it('syncs inline keystrokes in O(1) targeted mode and converges identically on a remote Yjs peer', () => {
    const schema = createYessonSchema();
    const seed = seedSyntheticDocument(7);
    const ydocLocal = new Y.Doc();
    populateYDocFromJson(ydocLocal, schema, seed);
    const snapshot = Y.encodeStateAsUpdate(ydocLocal);

    const ydocPeer = new Y.Doc();
    Y.applyUpdate(ydocPeer, snapshot);

    let deltaCount = 0;
    ydocLocal.on('update', (delta: Uint8Array) => {
      deltaCount += 1;
      Y.applyUpdate(ydocPeer, delta);
    });

    const mountEl = domWindow.document.createElement('div') as unknown as HTMLElement;
    const editor = new Editor({
      element: mountEl,
      extensions: createYessonExtensions({ ydoc: ydocLocal, yjsSyncMode: 'targeted' }),
    });

    try {
      deltaCount = 0;
      editor.view.dispatch(editor.state.tr.insertText('XYZ ', 1));
      expect(deltaCount).toBe(1);

      const peerDoc = readProseMirrorDocFromYDoc(ydocPeer, schema);
      expect(peerDoc.child(0).textContent).toBe(editor.state.doc.child(0).textContent);
      expect(peerDoc.child(0).textContent.startsWith('XYZ ')).toBe(true);
    } finally {
      editor.destroy();
      ydocLocal.destroy();
      ydocPeer.destroy();
    }
  });
});
