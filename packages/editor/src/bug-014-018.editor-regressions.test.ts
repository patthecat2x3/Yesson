// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  createYessonExtensions,
  Editor,
  readProseMirrorDocFromYDoc,
  TextSelection,
  Y,
} from './index.js';

describe('MS-12 Editor Regressions (BUG-014, BUG-018)', () => {
  it('BUG-014: TargetedYjsSyncController preserves exact Yjs structure when typing after inline mentions, equations, or marks', () => {
    // 1. Typing after an inline @mention must not inject characters before the mention in Yjs
    const mentionDoc = new Y.Doc();
    const el1 = document.createElement('div');
    document.body.appendChild(el1);
    const mentionEditor = new Editor({
      element: el1,
      extensions: createYessonExtensions({ ydoc: mentionDoc, yjsSyncMode: 'targeted' }),
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Hi ' },
              {
                type: 'mention',
                attrs: { kind: 'person', label: 'Alex', targetId: 'u1', trigger: '@' },
              },
              { type: 'text', text: ' end' },
            ],
          },
        ],
      },
    });

    const endPos1 = mentionEditor.state.doc.content.size - 1;
    mentionEditor.view.dispatch(mentionEditor.state.tr.insertText('!', endPos1));

    const yjsMentionJson = readProseMirrorDocFromYDoc(mentionDoc, mentionEditor.schema).toJSON();
    const pmMentionJson = mentionEditor.getJSON();
    expect(yjsMentionJson.content?.[0]?.content).toEqual(pmMentionJson.content?.[0]?.content);
    expect(yjsMentionJson.content?.[0]?.content?.[0]).toMatchObject({ type: 'text', text: 'Hi ' });
    expect(yjsMentionJson.content?.[0]?.content?.[2]).toMatchObject({
      type: 'text',
      text: ' end!',
    });

    mentionEditor.destroy();
    mentionDoc.destroy();
    el1.remove();

    // 2. Typing unmarked plain text immediately after bold text must not inherit bold in Yjs
    const boldDoc = new Y.Doc();
    const el2 = document.createElement('div');
    document.body.appendChild(el2);
    const boldEditor = new Editor({
      element: el2,
      extensions: createYessonExtensions({ ydoc: boldDoc, yjsSyncMode: 'targeted' }),
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Bold', marks: [{ type: 'bold' }] }],
          },
        ],
      },
    });

    const endPos2 = boldEditor.state.doc.content.size - 1;
    boldEditor.view.dispatch(
      boldEditor.state.tr
        .setSelection(TextSelection.create(boldEditor.state.doc, endPos2))
        .setStoredMarks([])
        .insertText(' plain', endPos2),
    );

    const yjsBoldJson = readProseMirrorDocFromYDoc(boldDoc, boldEditor.schema).toJSON();
    expect(yjsBoldJson.content?.[0]?.content).toEqual([
      { type: 'text', text: 'Bold', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' plain' },
    ]);

    boldEditor.destroy();
    boldDoc.destroy();
    el2.remove();
  });

  it('BUG-018: SmartPaste inserts single-line inline Markdown mid-sentence without splitting into 3 paragraphs', () => {
    const ydoc = new Y.Doc();
    const el = document.createElement('div');
    document.body.appendChild(el);
    const editor = new Editor({
      element: el,
      extensions: createYessonExtensions({ ydoc, yjsSyncMode: 'targeted' }),
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello  world' }] }],
      },
    });

    // Place caret between "Hello " and " world"
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 7)));

    const pasteEvent = {
      clipboardData: {
        files: [],
        items: [],
        getData: (mime: string) => (mime === 'text/plain' ? '**bold**' : ''),
      },
      preventDefault: () => {},
    } as unknown as ClipboardEvent;

    editor.view.someProp('handlePaste', (fn) =>
      fn(editor.view, pasteEvent, editor.state.selection.content()),
    );

    const blocks = editor.getJSON().content ?? [];
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.type).toBe('paragraph');
    expect(blocks[0]?.content).toEqual([
      { type: 'text', text: 'Hello ' },
      { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' world' },
    ]);

    editor.destroy();
    ydoc.destroy();
    el.remove();
  });
});
