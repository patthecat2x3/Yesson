import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { Window } from 'happy-dom';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { blockVirtualizeKey, createYessonExtensions, seedSyntheticDocument } from './index.js';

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

describe('@yesson/editor — BlockVirtualizationExtension (BUG-004)', () => {
  it('stays disabled below 200 blocks and virtualizes offscreen top-level blocks at >= 200 blocks', () => {
    const mountEl = domWindow.document.createElement('div') as unknown as HTMLElement;
    const editor = new Editor({
      element: mountEl,
      extensions: createYessonExtensions(),
      content: seedSyntheticDocument(50),
    });

    try {
      const smallState = blockVirtualizeKey.getState(editor.state);
      expect(smallState?.enabled).toBe(false);
      expect(mountEl.querySelectorAll('[data-yesson-virt="true"]').length).toBe(0);

      // Load 500 blocks -> setContent places selection at the end (index 499), keeping 379..499 live
      // PERF-003: off-screen blocks render into a shared empty DocumentFragment (0 hidden placeholder <div>s),
      // so .ProseMirror.children.length stays O(visible window) while top/bottom padding preserves scroll height.
      editor.commands.setContent(seedSyntheticDocument(500), { emitUpdate: false });
      const virtState = blockVirtualizeKey.getState(editor.state);
      expect(virtState?.enabled).toBe(true);
      expect(mountEl.querySelectorAll('[data-yesson-virt="true"]').length).toBe(0);
      expect(editor.view.dom.getAttribute('data-yesson-virt-active')).toBe('true');
      expect(editor.view.dom.children.length).toBe(121);
      expect(virtState?.topSpacerPx).toBeGreaterThan(0);

      // Jump selection to block 250 -> window shifts to middle, DOM stays strictly O(visible window)
      let pos250 = 0;
      for (let i = 0; i < 250; i += 1) {
        pos250 += editor.state.doc.child(i).nodeSize;
      }
      const targetPos = pos250 + 1;
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, targetPos)),
      );
      const shiftedState = blockVirtualizeKey.getState(editor.state);
      expect(shiftedState?.startIndex).toBeLessThanOrEqual(250);
      expect(shiftedState?.endIndex).toBeGreaterThanOrEqual(250);
      expect(shiftedState?.topSpacerPx).toBeGreaterThan(0);
      expect(shiftedState?.bottomSpacerPx).toBeGreaterThan(0);
      expect(mountEl.querySelectorAll('[data-yesson-virt="true"]').length).toBe(0);
      expect(editor.view.dom.children.length).toBe(
        shiftedState!.endIndex - shiftedState!.startIndex + 1,
      );
      expect(editor.view.dom.textContent).toContain(editor.state.doc.child(250).textContent);

      // Inline typing inside the live window preserves outOfWindow and updates text cleanly
      const beforeText = editor.state.doc.child(250).textContent;
      editor.view.dispatch(editor.state.tr.insertText('XYZ', targetPos));
      expect(editor.state.doc.child(250).textContent).toBe(`XYZ${beforeText}`);
      expect(blockVirtualizeKey.getState(editor.state)?.outOfWindow).toBe(
        shiftedState?.outOfWindow,
      );

      // Dropping back below 200 blocks disables virtualization and expands every remaining block
      editor.commands.setContent(seedSyntheticDocument(20), { emitUpdate: false });
      expect(blockVirtualizeKey.getState(editor.state)?.enabled).toBe(false);
      expect(mountEl.querySelectorAll('[data-yesson-virt="true"]').length).toBe(0);
      expect(editor.view.dom.getAttribute('data-yesson-virt-active')).toBeNull();
      expect(editor.view.dom.children.length).toBe(20);
    } finally {
      editor.destroy();
    }
  });

  it('delegates cleanly to custom interactive NodeViews for in-window blocks while virtualizing off-screen blocks (P-M07-03)', () => {
    const mountEl = domWindow.document.createElement('div') as unknown as HTMLElement;
    const base = seedSyntheticDocument(260);
    const items = base.content ?? [];
    // Append custom interactive blocks at the end (in-window when selection lands at end)
    items.push(
      {
        type: 'tabsBlock',
        attrs: { activeTabId: 't1' },
        content: [
          {
            type: 'tabPanel',
            attrs: { tabId: 't1', label: 'Tab 1' },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Tab body' }] }],
          },
        ],
      },
      {
        type: 'htmlBlock',
        attrs: { title: 'Widget', html: '<h1>Hello</h1>', height: 320, viewMode: 'preview' },
      },
    );

    const editor = new Editor({
      element: mountEl,
      extensions: createYessonExtensions(),
      content: { type: 'doc', content: items },
    });

    try {
      // Jump selection to the end so the appended interactive blocks are strictly in-window
      const endPos = editor.state.doc.content.size - 1;
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(endPos), -1)),
      );
      const virtState = blockVirtualizeKey.getState(editor.state);
      expect(virtState?.enabled).toBe(true);
      expect(mountEl.querySelectorAll('[data-yesson-virt="true"]').length).toBe(0);
      expect(editor.view.dom.children.length).toBeLessThan(150);

      // In-window custom interactive NodeViews are delegated (NOT clobbered!)
      expect(mountEl.querySelectorAll('.yesson-toggle-caret').length).toBeGreaterThan(0);
      expect(mountEl.querySelectorAll('.yesson-callout-icon-btn').length).toBeGreaterThan(0);
      expect(mountEl.querySelectorAll('[data-code-portal-id]').length).toBeGreaterThan(0);
      expect(mountEl.querySelectorAll('[data-tabs-portal-id]').length).toBe(1);
      expect(mountEl.querySelectorAll('[data-html-portal-id]').length).toBe(1);
    } finally {
      editor.destroy();
    }
  });
});
