import { Editor, type JSONContent } from '@tiptap/core';
import type { Transaction } from '@tiptap/pm/state';
import { Window } from 'happy-dom';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyTranslations,
  createYessonExtensions,
  detachCopiedBlocks,
  extractTranslatableRuns,
  findBlockById,
  insertTranslationBelow,
  readTranslationTarget,
  replaceWithTranslation,
  type TranslationTarget,
} from './index.js';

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

afterAll(async () => {
  for (const editor of editors) editor.destroy();
  await domWindow.happyDOM.close();
});

const text = (value: string, ...marks: string[]): JSONContent => ({
  type: 'text',
  text: value,
  ...(marks.length > 0 ? { marks: marks.map((type) => ({ type })) } : {}),
});
const ID = (n: number) => `0190f0a0-0000-7000-8000-00000000000${n}`;
const paragraph = (content: JSONContent[], n?: number): JSONContent => ({
  type: 'paragraph',
  ...(n ? { attrs: { blockId: ID(n) } } : {}),
  content,
});
const mention: JSONContent = { type: 'mention', attrs: { kind: 'person', label: 'Ann' } };

function createEditor(content: JSONContent[]): Editor {
  const editor = new Editor({
    element: domWindow.document.createElement('div') as unknown as HTMLElement,
    extensions: createYessonExtensions(),
    content: { type: 'doc', content },
  });
  editors.push(editor);
  return editor;
}

/** Range of the first place `value` appears in the document. */
function rangeOf(editor: Editor, from: string, to = from): TranslationTarget {
  let start = -1;
  let end = -1;
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    if (start < 0 && node.text!.includes(from)) start = pos + node.text!.indexOf(from);
    if (end < 0 && node.text!.includes(to)) end = pos + node.text!.indexOf(to) + to.length;
  });
  return { kind: 'range', from: start, to: end };
}

const upper = (editor: Editor, target: TranslationTarget) =>
  extractTranslatableRuns(readTranslationTarget(editor.state, target)!).map((run) =>
    run.text.toUpperCase(),
  );

function run(
  editor: Editor,
  target: TranslationTarget,
  command: (...args: Parameters<typeof replaceWithTranslation>) => Transaction | null,
): string[] {
  const tr = command(editor.state, target, upper(editor, target))!;
  tr.doc.check();
  editor.view.dispatch(tr);
  return editor.state.doc.content.content.map((node) => `${node.type.name}:${node.textContent}`);
}

describe('translatable runs', () => {
  it('reads prose only, split around inline objects', () => {
    const runs = extractTranslatableRuns([
      { type: 'heading', attrs: { level: 1 }, content: [text('Plan')] },
      paragraph([text('Ask '), mention, text(' about it.')]),
      paragraph([text('2027-01-02 · 50%')]),
      { type: 'codeBlock', content: [text('const answer = 42;')] },
      { type: 'syncedBlock', content: [paragraph([text('Shared text')])] },
      paragraph([text('Kept'), text(' removed', 'suggestionDelete')]),
    ]);
    expect(runs.map((r) => [r.line, r.lineType, r.text])).toEqual([
      [0, 'heading', 'Plan'],
      [1, 'paragraph', 'Ask'],
      [1, 'paragraph', 'about it.'],
      [3, 'paragraph', 'Kept'],
    ]);
  });

  it('keeps spaces, objects and formatting that covers a whole run', () => {
    const nodes = [
      paragraph([text('Ask ', 'bold'), mention, text(' about '), text('it', 'italic')]),
      paragraph([text('All bold', 'bold')]),
    ];
    expect(extractTranslatableRuns(nodes).map((r) => r.losesFormatting)).toEqual([
      false,
      true,
      false,
    ]);
    expect(applyTranslations(nodes, ['Hỏi', 'về nó', 'Đậm'])).toEqual([
      paragraph([text('Hỏi ', 'bold'), mention, text(' về nó')]),
      paragraph([text('Đậm', 'bold')]),
    ]);
  });

  it('leaves text alone when its translation is missing', () => {
    const nodes = [paragraph([text('One')]), paragraph([text('Two')])];
    expect(applyTranslations(nodes, ['', 'Hai'])).toEqual([
      paragraph([text('One')]),
      paragraph([text('Hai')]),
    ]);
  });

  it('detaches copies from comments, suggestions and block IDs', () => {
    const [copy] = detachCopiedBlocks([
      paragraph([text('Noted', 'bold', 'commentAnchor'), text('gone', 'suggestionDelete')], 1),
    ]);
    expect(copy!.content).toEqual([text('Noted', 'bold')]);
    expect(copy!.attrs!['blockId']).not.toBe(ID(1));
    expect(copy!.attrs!['blockId']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('replacing', () => {
  it('changes only the selected words', () => {
    const editor = createEditor([paragraph([text('one two three')], 1)]);
    expect(run(editor, rangeOf(editor, 'two'), replaceWithTranslation)).toEqual([
      'paragraph:one TWO three',
    ]);
    expect(findBlockById(editor.state, ID(1))).not.toBeNull();
  });

  it('handles a selection across several blocks', () => {
    const editor = createEditor([
      paragraph([text('first line')], 1),
      { type: 'heading', attrs: { level: 2, blockId: ID(2) }, content: [text('middle')] },
      paragraph([text('last line')], 3),
    ]);
    expect(
      run(editor, rangeOf(editor, 'line', 'last'), replaceWithTranslation).slice(0, 3),
    ).toEqual(['paragraph:first LINE', 'heading:MIDDLE', 'paragraph:LAST line']);
  });

  it('keeps the type and ID of chosen blocks', () => {
    const editor = createEditor([
      paragraph([text('keep')], 1),
      { type: 'heading', attrs: { level: 2, blockId: ID(2) }, content: [text('title')] },
      paragraph([text('body')], 3),
    ]);
    const target: TranslationTarget = { kind: 'blocks', blockIds: [ID(3), ID(2)] };
    expect(run(editor, target, replaceWithTranslation).slice(0, 3)).toEqual([
      'paragraph:keep',
      'heading:TITLE',
      'paragraph:BODY',
    ]);
    expect(findBlockById(editor.state, ID(2))?.node.attrs['level']).toBe(2);
  });

  it('does nothing when the block is gone', () => {
    const editor = createEditor([paragraph([text('here')], 1)]);
    const target: TranslationTarget = { kind: 'blocks', blockIds: [ID(9)] };
    expect(readTranslationTarget(editor.state, target)).toBeNull();
    expect(replaceWithTranslation(editor.state, target, ['x'])).toBeNull();
    expect(insertTranslationBelow(editor.state, target, ['x'])).toBeNull();
  });
});

describe('inserting below', () => {
  const list = (...items: string[]): JSONContent => ({
    type: 'bulletList',
    content: items.map((item) => ({ type: 'listItem', content: [paragraph([text(item)])] })),
  });
  const toggle: JSONContent = {
    type: 'toggle',
    attrs: { open: true },
    content: [
      { type: 'toggleSummary', content: [text('summary text')] },
      paragraph([text('inside')]),
    ],
  };
  const table: JSONContent = {
    type: 'simpleTable',
    content: [
      {
        type: 'simpleTableRow',
        content: ['cell one', 'cell two'].map((cell) => ({
          type: 'simpleTableCell',
          content: [paragraph([text(cell)])],
        })),
      },
    ],
  };

  it('adds the selected words in a block of the same kind', () => {
    const editor = createEditor([
      { type: 'heading', attrs: { level: 2, blockId: ID(1) }, content: [text('one two')] },
      paragraph([text('after')], 2),
    ]);
    expect(run(editor, rangeOf(editor, 'two'), insertTranslationBelow).slice(0, 3)).toEqual([
      'heading:one two',
      'heading:TWO',
      'paragraph:after',
    ]);
    const ids = new Set<unknown>();
    editor.state.doc.forEach((node) => ids.add(node.attrs['blockId']));
    expect(ids.size).toBe(editor.state.doc.childCount);
  });

  it('copies whole blocks and leaves the original', () => {
    const editor = createEditor([paragraph([text('one')], 1), paragraph([text('two')], 2)]);
    const target: TranslationTarget = { kind: 'blocks', blockIds: [ID(1), ID(2)] };
    expect(run(editor, target, insertTranslationBelow).slice(0, 4)).toEqual([
      'paragraph:one',
      'paragraph:two',
      'paragraph:ONE',
      'paragraph:TWO',
    ]);
  });

  it.each([
    ['several list items', list('alpha', 'beta', 'gamma'), 'alpha', 'beta', 'ALPHABETA'],
    ['one list item', list('alpha', 'beta'), 'alpha', 'alpha', 'ALPHA'],
    ['a toggle title', toggle, 'summary', 'summary', 'SUMMARY'],
    ['one table cell', table, 'cell one', 'cell one', 'CELL ONE'],
    ['a table row', table, 'cell one', 'cell two', 'CELL ONECELL TWO'],
  ])('keeps the document valid for %s', (_name, block, from, to, expected) => {
    const editor = createEditor([block, paragraph([text('end')])]);
    const before = editor.state.doc.textContent;
    run(editor, rangeOf(editor, from, to), insertTranslationBelow);
    const after = editor.state.doc.textContent;
    expect(after).toContain(expected);
    expect(after.replace(expected, '')).toBe(before);
  });
});
