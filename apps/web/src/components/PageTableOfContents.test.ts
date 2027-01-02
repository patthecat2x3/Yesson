// @vitest-environment happy-dom
import { createUuidV7 } from '@yesson/contracts';
import { createYessonExtensions, Editor } from '@yesson/editor';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../lib/i18n/I18nProvider';
import {
  extractPageHeadings,
  findActiveHeading,
  type PageHeading,
  PageTableOfContents,
} from './PageTableOfContents';

const [INTRO, GOALS, EMPTY, DETAIL, DEEP] = Array.from({ length: 5 }, () => createUuidV7()) as [
  string,
  string,
  string,
  string,
  string,
];

const heading = (blockId: string, level: number, text: string) => ({
  type: 'heading',
  attrs: { blockId, level },
  content: text ? [{ type: 'text', text }] : [],
});
const DOC = {
  type: 'doc',
  content: [
    heading(INTRO, 1, 'Intro'),
    { type: 'paragraph', content: [{ type: 'text', text: 'Body' }] },
    heading(GOALS, 2, 'Goals'),
    heading(EMPTY, 2, ''),
    heading(DETAIL, 3, 'Detail'),
    heading(DEEP, 4, 'Too deep'),
  ],
};

let root: Root;
let host: HTMLElement;
let scroller: HTMLElement;
let editor: Editor;
let notifyIntersection: () => void;
let observed: Element[];

const byTestId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = (id: string) => act(async () => byTestId(id)!.click());

async function render(variant: 'rail' | 'pill') {
  await act(async () => {
    root.render(
      createElement(I18nProvider, null, createElement(PageTableOfContents, { editor, variant })),
    );
  });
}

/** Places each heading at the given distance from the top of the visible page. */
function layOut(tops: Record<string, number>) {
  for (const [id, top] of Object.entries(tops)) {
    const el = editor.view.dom.querySelector<HTMLElement>(`[data-block-id="${id}"]`)!;
    el.getClientRects = () => [{}] as unknown as DOMRectList;
    el.getBoundingClientRect = () => ({ top }) as DOMRect;
  }
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  observed = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: () => void) {
        notifyIntersection = callback;
      }
      observe(el: Element) {
        observed.push(el);
      }
      disconnect() {
        observed = [];
      }
    },
  );
  scroller = document.createElement('div');
  scroller.style.overflowY = 'auto';
  Object.defineProperty(scroller, 'clientHeight', { value: 800 });
  scroller.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
  host = document.createElement('div');
  document.body.append(scroller, host);
  editor = new Editor({
    element: scroller,
    extensions: createYessonExtensions(),
    content: DOC,
  });
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  editor.destroy();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('page table of contents', () => {
  it('lists non-empty H1–H3 headings in reading order', () => {
    expect(extractPageHeadings(editor.state.doc)).toEqual([
      { blockId: INTRO, level: 1, text: 'Intro' },
      { blockId: GOALS, level: 2, text: 'Goals' },
      { blockId: DETAIL, level: 3, text: 'Detail' },
    ]);
  });

  it('follows edits to the document', async () => {
    await render('pill');
    await click('page-toc-trigger');
    expect(byTestId('page-toc-panel')!.textContent).toBe('IntroGoalsDetail');
    await act(async () => {
      editor.commands.insertContentAt(1, 'New ');
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(byTestId('page-toc-panel')!.textContent).toBe('New IntroGoalsDetail');
  });

  it('shows nothing on a page without headings', async () => {
    editor.commands.setContent({ type: 'doc', content: [{ type: 'paragraph' }] });
    await render('rail');
    expect(byTestId('page-toc')).toBeNull();
  });

  it('marks the heading that was scrolled to', async () => {
    await render('rail');
    await click('page-toc-trigger');
    expect(observed).toHaveLength(3);
    layOut({ [INTRO]: -500, [GOALS]: 120, [DETAIL]: 600 });
    await act(async () => notifyIntersection());
    const current = host.querySelectorAll('[aria-current="location"]');
    expect([...current].map((el) => el.textContent)).toEqual(['Goals']);
  });

  it('scrolls to a clicked heading and closes the pill list', async () => {
    const scrollTo = vi.fn();
    scroller.scrollTo = scrollTo as typeof scroller.scrollTo;
    await render('pill');
    layOut({ [INTRO]: 0, [GOALS]: 400, [DETAIL]: 900 });
    await click('page-toc-trigger');
    await click(`page-toc-item-${DETAIL}`);
    expect(scrollTo).toHaveBeenCalledWith({ top: 876, behavior: 'smooth' });
    expect(byTestId('page-toc-panel')).toBeNull();
  });
});

describe('findActiveHeading', () => {
  const headings: PageHeading[] = ['a', 'b', 'c'].map((blockId) => ({
    blockId,
    level: 1,
    text: blockId,
  }));

  it.each([
    ['the last one at or above the line', { a: -50, b: 90, c: 300 }, 'b'],
    ['the first one before any is reached', { a: 200, b: 300, c: 400 }, 'a'],
    ['the one before the first present when that is still below', { c: 400 }, 'b'],
    ['none when no heading is present', {}, null],
  ])('is %s', (_name, tops, expected) => {
    expect(findActiveHeading(headings, new Map(Object.entries(tops)), 100)).toBe(expected);
  });
});
