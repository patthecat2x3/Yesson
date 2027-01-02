import { Editor } from '@tiptap/core';
import { Window } from 'happy-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { createYessonExtensions, createYessonSchema, populateYDocFromJson } from './index.js';

let domWindow: Window;
const editors: Editor[] = [];

beforeAll(() => {
  domWindow = new Window({ url: 'https://yesson.local/' });
  const g = globalThis as Record<string, unknown>;
  g['window'] = domWindow;
  g['getComputedStyle'] = domWindow.getComputedStyle.bind(domWindow);
  for (const name of [
    'document',
    'Node',
    'Element',
    'HTMLElement',
    'DocumentFragment',
    'Text',
    'Range',
    'DOMParser',
    'MutationObserver',
  ] as const) {
    g[name] = domWindow[name];
  }
});

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

afterAll(async () => {
  await domWindow.happyDOM.close();
});

/** What is stored for a page with two lines, as a saved copy on the device or server. */
function savedPage(): { update: Uint8Array; lines: string[] } {
  const lines = ['first line', 'second line'];
  const ydoc = new Y.Doc();
  populateYDocFromJson(ydoc, createYessonSchema(), {
    type: 'doc',
    content: lines.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
  });
  return { update: Y.encodeStateAsUpdate(ydoc), lines };
}

const linesOf = (editor: Editor) =>
  editor.state.doc.content.content.map((node) => node.textContent);
const stored = (ydoc: Y.Doc) => ydoc.getXmlFragment('prosemirror');

describe.each([
  ['on this device', false],
  ['with live collaboration', true],
])('the empty line of an unloaded page, %s', (_name, collaborative) => {
  function open(ydoc: Y.Doc, content?: object): Editor {
    const editor = new Editor({
      element: domWindow.document.createElement('div') as unknown as HTMLElement,
      extensions: createYessonExtensions({
        ydoc,
        ...(collaborative ? { awareness: new Awareness(ydoc) } : {}),
      }),
      ...(content ? { content } : {}),
    });
    editors.push(editor);
    return editor;
  }

  it('is not stored by opening the page', () => {
    for (const content of [undefined, { type: 'doc', content: [{ type: 'paragraph' }] }]) {
      const ydoc = new Y.Doc();
      const editor = open(ydoc, content);
      expect(stored(ydoc).length).toBe(0);
      // Menus and drag handles still need an ID to work with.
      expect(editor.state.doc.firstChild!.attrs['blockId']).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it('does not stay behind when the saved content arrives, however often it is opened', () => {
    let { update } = savedPage();
    const { lines } = savedPage();
    for (let visit = 0; visit < 3; visit += 1) {
      const ydoc = new Y.Doc();
      const editor = open(ydoc);
      Y.applyUpdate(ydoc, update);
      expect(linesOf(editor)).toEqual(lines);
      expect(stored(ydoc).length).toBe(lines.length);
      update = Y.encodeStateAsUpdate(ydoc);
    }
  });

  it('is stored together with the first text typed into it', () => {
    const ydoc = new Y.Doc();
    const editor = open(ydoc);
    const blockId = editor.state.doc.firstChild!.attrs['blockId'];
    editor.view.dispatch(editor.state.tr.insertText('h', 1));
    editor.view.dispatch(editor.state.tr.insertText('i', 2));
    expect(stored(ydoc).length).toBe(1);
    const other = open(new Y.Doc());
    const otherDoc = new Y.Doc();
    Y.applyUpdate(otherDoc, Y.encodeStateAsUpdate(ydoc));
    other.destroy();
    const reopened = open(otherDoc);
    expect(linesOf(reopened)).toEqual(['hi']);
    expect(reopened.state.doc.firstChild!.attrs['blockId']).toBe(blockId);
  });

  it('keeps text typed before the saved content arrives', () => {
    const { update, lines } = savedPage();
    const ydoc = new Y.Doc();
    const editor = open(ydoc);
    editor.view.dispatch(editor.state.tr.insertText('early', 1));
    Y.applyUpdate(ydoc, update);
    expect(linesOf(editor).sort()).toEqual(['early', ...lines].sort());
  });

  it('can be typed into again after undoing everything', () => {
    const ydoc = new Y.Doc();
    const editor = open(ydoc);
    editor.view.dispatch(editor.state.tr.insertText('draft', 1));
    editor.commands.yjsUndo();
    expect(linesOf(editor)).toEqual(['']);
    editor.view.dispatch(editor.state.tr.insertText('again', 1));
    expect(linesOf(editor)).toEqual(['again']);
    expect(stored(ydoc).toString()).toContain('again');
  });

  it('is stored once it is more than an empty paragraph', () => {
    const ydoc = new Y.Doc();
    const editor = open(ydoc);
    editor.commands.setHeading({ level: 1 });
    expect(stored(ydoc).toString()).toContain('heading');
  });

  it('stays when somebody empties a page that had content', () => {
    const ydoc = new Y.Doc();
    Y.applyUpdate(ydoc, savedPage().update);
    const editor = open(ydoc);
    editor.view.dispatch(editor.state.tr.delete(0, editor.state.doc.content.size));
    expect(linesOf(editor)).toEqual(['']);
    expect(stored(ydoc).length).toBe(1);
    expect(stored(ydoc).toString()).not.toContain('line');
  });
});
