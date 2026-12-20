import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { Window } from 'happy-dom';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blockVirtualizeKey,
  createYessonExtensions,
  seedSyntheticDocument,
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
      editor.commands.setContent(seedSyntheticDocument(500), { emitUpdate: false });
      const virtState = blockVirtualizeKey.getState(editor.state);
      expect(virtState?.enabled).toBe(true);
      const virtCount = mountEl.querySelectorAll('[data-yesson-virt="true"]').length;
      expect(virtCount).toBe(500 - 121);
      expect(
        mountEl.querySelectorAll('[data-yesson-virt="true"][contenteditable="false"]').length,
      ).toBe(virtCount);
      expect(virtState?.topSpacerPx).toBeGreaterThan(0);

      // Jump selection to block 250 -> window shifts to middle, block 0 and block 499 virtualized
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
      expect(editor.view.dom.children[0]?.getAttribute('data-yesson-virt')).toBe('true');
      expect(editor.view.dom.children[499]?.getAttribute('data-yesson-virt')).toBe('true');
      expect(editor.view.dom.children[250]?.getAttribute('data-yesson-virt')).toBeNull();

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
      expect(editor.view.dom.children.length).toBe(20);
    } finally {
      editor.destroy();
    }
  });
});
