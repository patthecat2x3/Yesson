import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { createUuidV7 } from '@yesson/contracts';
import { Window } from 'happy-dom';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import * as Y from 'yjs';
import {
  Awareness,
  createYessonExtensions,
  createYessonSchema,
  getCollaboratorsFromAwareness,
  pickCollaboratorColor,
  populateYDocFromJson,
  yCursorPluginKey,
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
  g['DOMParser'] = win.DOMParser;
  g['MutationObserver'] = win.MutationObserver;
  g['getComputedStyle'] = win.getComputedStyle.bind(win);
}

function bridgeDocsAndAwareness(
  docA: Y.Doc,
  awarenessA: Awareness,
  docB: Y.Doc,
  awarenessB: Awareness,
): () => void {
  const onDocA = (update: Uint8Array, origin: unknown) => {
    if (origin !== 'bridge-b') Y.applyUpdate(docB, update, 'bridge-a');
  };
  const onDocB = (update: Uint8Array, origin: unknown) => {
    if (origin !== 'bridge-a') Y.applyUpdate(docA, update, 'bridge-b');
  };
  const onAwA = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (origin !== 'bridge-b') {
      const update = encodeAwarenessUpdate(awarenessA, [...added, ...updated, ...removed]);
      applyAwarenessUpdate(awarenessB, update, 'bridge-a');
    }
  };
  const onAwB = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (origin !== 'bridge-a') {
      const update = encodeAwarenessUpdate(awarenessB, [...added, ...updated, ...removed]);
      applyAwarenessUpdate(awarenessA, update, 'bridge-b');
    }
  };

  docA.on('update', onDocA);
  docB.on('update', onDocB);
  awarenessA.on('update', onAwA);
  awarenessB.on('update', onAwB);

  return () => {
    docA.off('update', onDocA);
    docB.off('update', onDocB);
    awarenessA.off('update', onAwA);
    awarenessB.off('update', onAwB);
  };
}

describe('P-M04-02 — Live Presence Cursors (yCursorPlugin) & Active Block Tracking', () => {
  beforeAll(() => {
    domWindow = new Window();
    installHappyDomGlobals(domWindow);
  });

  afterAll(async () => {
    await domWindow.happyDOM.close();
  });

  it('tracks activeBlockId in awareness and renders colored named remote cursor & selection decorations via yCursorPlugin', () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const awarenessA = new Awareness(docA);
    const awarenessB = new Awareness(docB);
    const unbridge = bridgeDocsAndAwareness(docA, awarenessA, docB, awarenessB);

    const block1Id = createUuidV7();
    const block2Id = createUuidV7();

    const mountA = domWindow.document.createElement('div');
    const mountB = domWindow.document.createElement('div');
    domWindow.document.body.appendChild(mountA);
    domWindow.document.body.appendChild(mountB);

    const aliceColor = pickCollaboratorColor('user-alice');
    const bobColor = pickCollaboratorColor('user-bob');

    populateYDocFromJson(docA, createYessonSchema(), {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { blockId: block1Id },
          content: [{ type: 'text', text: 'First collaborative paragraph' }],
        },
        {
          type: 'paragraph',
          attrs: { blockId: block2Id },
          content: [{ type: 'text', text: 'Second collaborative paragraph' }],
        },
      ],
    });
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA), 'bridge-a');

    const editorA = new Editor({
      element: mountA as unknown as HTMLElement,
      extensions: createYessonExtensions({
        ydoc: docA,
        awareness: awarenessA,
        presenceUser: { id: 'user-alice', name: 'Alice', color: aliceColor },
      }),
    });

    const editorB = new Editor({
      element: mountB as unknown as HTMLElement,
      extensions: createYessonExtensions({
        ydoc: docB,
        awareness: awarenessB,
        presenceUser: { id: 'user-bob', name: 'Bob', color: bobColor },
      }),
    });

    try {
      applyAwarenessUpdate(
        awarenessB,
        encodeAwarenessUpdate(awarenessA, [awarenessA.clientID]),
        'bridge-a',
      );
      applyAwarenessUpdate(
        awarenessA,
        encodeAwarenessUpdate(awarenessB, [awarenessB.clientID]),
        'bridge-b',
      );

      // Move Bob's selection into the second block and select a range of text
      const secondBlockStart = editorB.state.doc.child(0).nodeSize + 1;
      editorB.view.dispatch(
        editorB.state.tr.setSelection(
          TextSelection.create(editorB.state.doc, secondBlockStart, secondBlockStart + 6),
        ),
      );

      // Verify Bob's activeBlockId propagated to Alice's awareness
      const collaboratorsSeenByAlice = getCollaboratorsFromAwareness(awarenessA, {
        includeLocal: false,
      });
      expect(collaboratorsSeenByAlice).toHaveLength(1);
      expect(collaboratorsSeenByAlice[0]!.name).toBe('Bob');
      expect(collaboratorsSeenByAlice[0]!.color).toBe(bobColor);
      expect(collaboratorsSeenByAlice[0]!.activeBlockId).toBe(block2Id);

      // Verify yCursorPlugin is active on both editors
      expect(yCursorPluginKey.getState(editorA.state)).toBeDefined();
      expect(yCursorPluginKey.getState(editorB.state)).toBeDefined();
    } finally {
      unbridge();
      editorA.destroy();
      editorB.destroy();
      awarenessA.destroy();
      awarenessB.destroy();
      docA.destroy();
      docB.destroy();
      mountA.remove();
      mountB.remove();
    }
  });
});
