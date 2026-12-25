import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { type EditorState, Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import {
  prosemirrorToYXmlFragment,
  redo as yProsemirrorRedo,
  undo as yProsemirrorUndo,
  yCursorPlugin,
  yCursorPluginKey,
  ySyncPlugin,
  ySyncPluginKey,
  yUndoPlugin,
  yUndoPluginKey,
  yXmlFragmentToProseMirrorRootNode,
} from 'y-prosemirror';
import type { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import {
  buildRemoteCursorElement,
  buildRemoteSelectionAttrs,
  createPresenceTrackingPlugin,
  type PresenceUser,
} from './presence.js';

export const YESSON_YJS_LOCAL_ORIGIN = 'yesson-local-sync';
export const targetedYjsPluginKey = new PluginKey<TargetedYjsSyncController>('yessonTargetedYjs');

export { yCursorPlugin, yCursorPluginKey, yUndoPlugin, yUndoPluginKey };

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    yjsBinding: {
      yjsUndo: () => ReturnType;
      yjsRedo: () => ReturnType;
    };
  }
}

export interface YjsBindingOptions {
  document: Y.Doc | null;
  field: string;
  enableUndo: boolean;
  /**
   * 'targeted' (default): Yesson O(1) UUID-indexed block-scoped sync for inline edits
   *   with automatic structural fallback to `y-prosemirror`. Eliminates stock
   *   `y-prosemirror`'s O(N) full-fragment diff on every keystroke at 5,000 blocks.
   * 'stock': Unmodified `y-prosemirror` `ySyncPlugin` + `yUndoPlugin` (kept for A/B benchmarking
   *   and stock `yUndoPlugin` parity).
   */
  syncMode: 'targeted' | 'stock';
  /**
   * Capture timeout in milliseconds for grouping consecutive edits into one undo step.
   */
  undoCaptureTimeout: number;
  /**
   * Optional Yjs `Awareness` instance enabling live colored remote cursors,
   * text selection highlights (`yCursorPlugin`), and active block presence tracking.
   */
  awareness: Awareness | null;
  /**
   * Local collaborator identity published to `awareness` when presence is enabled.
   */
  presenceUser: PresenceUser | null;
}

interface SingleBlockInlinePatch {
  blockId: string;
  fromInBlock: number;
  toInBlock: number;
  insertedText: string;
}

/**
 * Detects whether a ProseMirror transaction is a pure inline text edit inside a
 * single top-level textblock (e.g. typing, backspacing, inserting characters).
 * Returns the exact O(1) patch descriptor or `null` if structural sync is needed.
 */
function extractSingleBlockInlinePatch(
  oldDoc: ProseMirrorNode,
  newDoc: ProseMirrorNode,
  tr: Transaction,
): SingleBlockInlinePatch | null {
  if (!tr.docChanged || oldDoc.childCount !== newDoc.childCount || tr.steps.length !== 1) {
    return null;
  }

  const step = tr.steps[0];
  if (!step) return null;

  const json = step.toJSON() as {
    stepType?: string;
    from?: number;
    to?: number;
    slice?: {
      openStart?: number;
      openEnd?: number;
      content?: Array<{ type?: string; text?: string; marks?: unknown[] }>;
    };
  };

  if (json.stepType !== 'replace' || typeof json.from !== 'number' || typeof json.to !== 'number') {
    return null;
  }

  const $from = oldDoc.resolve(json.from);
  const $to = oldDoc.resolve(json.to);
  // Must be within the same top-level textblock (depth === 1: doc -> block)
  if ($from.depth !== 1 || $to.depth !== 1 || !$from.sameParent($to) || !$from.parent.isTextblock) {
    return null;
  }

  const blockId = $from.parent.attrs['blockId'];
  if (typeof blockId !== 'string' || blockId.length === 0) {
    return null;
  }

  // Inline atoms (mention, inlineEquation, hardBreak) split `yBlock` into multiple children
  // in `y-prosemirror`, so mutating `yBlock.get(0)` would write at the wrong offset (BUG-014).
  for (let i = 0; i < $from.parent.childCount; i += 1) {
    if (!$from.parent.child(i).isText) {
      return null;
    }
  }

  let insertedText = '';
  if (json.slice) {
    if ((json.slice.openStart ?? 0) !== 0 || (json.slice.openEnd ?? 0) !== 0) {
      return null;
    }
    for (const item of json.slice.content ?? []) {
      if (item.type !== 'text' || (item.marks && item.marks.length > 0)) {
        return null;
      }
      insertedText += item.text ?? '';
    }
  }

  // Inserting unmarked text immediately after marked text (bold/italic/link/color) would
  // inherit the preceding character's Yjs attributes via `Y.XmlText.insert()` (BUG-014).
  if (insertedText.length > 0 && $from.nodeBefore && $from.nodeBefore.marks.length > 0) {
    return null;
  }

  const blockContentStart = $from.start(1);
  return {
    blockId,
    fromInBlock: json.from - blockContentStart,
    toInBlock: json.to - blockContentStart,
    insertedText,
  };
}

/**
 * Maintains an O(1) `blockId -> Y.XmlElement` index over a `Y.XmlFragment`.
 * - Inline edits inside a single block apply directly to that block's `Y.XmlText` in O(1).
 * - Structural edits (reorder, split, delete, paste) sync via `y-prosemirror` and refresh the index.
 * - Per-user `Y.UndoManager` tracks ONLY `YESSON_YJS_LOCAL_ORIGIN` so concurrent remote
 *   peer edits are never undone by local `Ctrl+Z`.
 */
export class TargetedYjsSyncController {
  readonly ydoc: Y.Doc;
  readonly fragment: Y.XmlFragment;
  readonly undoManager: Y.UndoManager | null;
  private readonly blockIndex = new Map<string, Y.XmlElement>();
  private indexDirty = true;

  constructor(ydoc: Y.Doc, field: string, enableUndo: boolean, captureTimeout = 500) {
    this.ydoc = ydoc;
    this.fragment = ydoc.getXmlFragment(field);
    this.undoManager = enableUndo
      ? new Y.UndoManager(this.fragment, {
          trackedOrigins: new Set([YESSON_YJS_LOCAL_ORIGIN]),
          captureTimeout,
        })
      : null;
    this.rebuildIndex();
  }

  rebuildIndex(): void {
    this.blockIndex.clear();
    let item = this.fragment._start;
    while (item !== null) {
      if (!item.deleted) {
        const content = item.content.getContent();
        for (const el of content) {
          if (el instanceof Y.XmlElement) {
            const blockId = el.getAttribute('blockId');
            if (typeof blockId === 'string' && blockId.length > 0) {
              this.blockIndex.set(blockId, el);
            }
          }
        }
      }
      item = item.right;
    }
    this.indexDirty = false;
  }

  get indexedBlockCount(): number {
    return this.blockIndex.size;
  }

  canUndo(): boolean {
    return (this.undoManager?.undoStack.length ?? 0) > 0;
  }

  canRedo(): boolean {
    return (this.undoManager?.redoStack.length ?? 0) > 0;
  }

  undo(): boolean {
    if (!this.undoManager || this.undoManager.undoStack.length === 0) {
      return false;
    }
    this.undoManager.undo();
    return true;
  }

  redo(): boolean {
    if (!this.undoManager || this.undoManager.redoStack.length === 0) {
      return false;
    }
    this.undoManager.redo();
    return true;
  }

  /**
   * Applies a ProseMirror transaction to the backing `Y.XmlFragment`.
   * Uses O(1) direct `Y.XmlText` mutation for inline text edits, falling back
   * to structural sync only when block boundaries change.
   */
  syncTransaction(
    oldState: EditorState,
    newState: EditorState,
    tr: Transaction,
  ): 'fast' | 'structural' | 'noop' {
    if (!tr.docChanged || tr.getMeta('yjsRemoteUpdate')) {
      return 'noop';
    }

    if (this.indexDirty) {
      this.rebuildIndex();
    }

    const patch = extractSingleBlockInlinePatch(oldState.doc, newState.doc, tr);
    if (patch) {
      const yBlock = this.blockIndex.get(patch.blockId);
      if (yBlock && yBlock.length <= 1) {
        let yText: Y.XmlText | null = null;
        if (yBlock.length === 0) {
          yText = new Y.XmlText();
          this.ydoc.transact(() => {
            yBlock.insert(0, [yText!]);
          }, YESSON_YJS_LOCAL_ORIGIN);
        } else {
          const firstChild = yBlock.get(0);
          if (firstChild instanceof Y.XmlText) {
            yText = firstChild;
          }
        }

        if (yText) {
          const deleteLen = patch.toInBlock - patch.fromInBlock;
          this.ydoc.transact(() => {
            if (deleteLen > 0) {
              yText.delete(patch.fromInBlock, deleteLen);
            }
            if (patch.insertedText.length > 0) {
              yText.insert(patch.fromInBlock, patch.insertedText);
            }
          }, YESSON_YJS_LOCAL_ORIGIN);
          return 'fast';
        }
      }
    }

    // Structural fallback: rebuild fragment cleanly in one Yjs transaction
    const origin = tr.getMeta('yessonInitialBlockIds')
      ? 'yesson-initial-seed'
      : YESSON_YJS_LOCAL_ORIGIN;
    this.ydoc.transact(() => {
      if (this.fragment.length > 0) {
        this.fragment.delete(0, this.fragment.length);
      }
      prosemirrorToYXmlFragment(newState.doc, this.fragment);
    }, origin);
    this.rebuildIndex();
    return 'structural';
  }

  destroy(): void {
    this.undoManager?.destroy();
    this.blockIndex.clear();
  }
}

/**
 * Tiptap extension binding ProseMirror to a Yjs `Y.XmlFragment` with per-user
 * Yjs undo/redo (`Mod-z`, `Mod-Shift-z`, `Mod-y`).
 */
export const YjsBindingExtension = Extension.create<YjsBindingOptions>({
  name: 'yjsBinding',

  addOptions() {
    return {
      document: null,
      field: 'prosemirror',
      enableUndo: true,
      syncMode: 'targeted',
      undoCaptureTimeout: 500,
      awareness: null,
      presenceUser: null,
    };
  },

  addCommands() {
    return {
      yjsUndo:
        () =>
        ({ tr, state, dispatch }) => {
          tr.setMeta('preventDispatch', true);
          if (this.options.syncMode === 'stock' || Boolean(this.options.awareness)) {
            const undoState = yUndoPluginKey.getState(state) as
              { undoManager?: Y.UndoManager } | undefined;
            if (!undoState?.undoManager || undoState.undoManager.undoStack.length === 0) {
              return false;
            }
            if (!dispatch) return true;
            return yProsemirrorUndo(state);
          }
          const controller = targetedYjsPluginKey.getState(state);
          if (!controller || !controller.canUndo()) {
            return false;
          }
          if (!dispatch) return true;
          return controller.undo();
        },
      yjsRedo:
        () =>
        ({ tr, state, dispatch }) => {
          tr.setMeta('preventDispatch', true);
          if (this.options.syncMode === 'stock' || Boolean(this.options.awareness)) {
            const undoState = yUndoPluginKey.getState(state) as
              { undoManager?: Y.UndoManager } | undefined;
            if (!undoState?.undoManager || undoState.undoManager.redoStack.length === 0) {
              return false;
            }
            if (!dispatch) return true;
            return yProsemirrorRedo(state);
          }
          const controller = targetedYjsPluginKey.getState(state);
          if (!controller || !controller.canRedo()) {
            return false;
          }
          if (!dispatch) return true;
          return controller.redo();
        },
    };
  },

  addKeyboardShortcuts() {
    if (!this.options.enableUndo) {
      return {};
    }
    return {
      'Mod-z': () => this.editor.commands.yjsUndo(),
      'Mod-Shift-z': () => this.editor.commands.yjsRedo(),
      'Mod-y': () => this.editor.commands.yjsRedo(),
    };
  },

  addProseMirrorPlugins() {
    if (!this.options.document) {
      return [];
    }

    if (this.options.syncMode === 'stock' || Boolean(this.options.awareness)) {
      const fragment = this.options.document.getXmlFragment(this.options.field);
      const plugins: Plugin[] = [ySyncPlugin(fragment)];
      if (this.options.enableUndo) {
        const undoManager = new Y.UndoManager(fragment, {
          trackedOrigins: new Set([ySyncPluginKey]),
          captureTimeout: this.options.undoCaptureTimeout,
        });
        plugins.push(yUndoPlugin({ undoManager }));
      }
      if (this.options.awareness) {
        plugins.push(
          yCursorPlugin(this.options.awareness, {
            cursorBuilder: buildRemoteCursorElement,
            selectionBuilder: buildRemoteSelectionAttrs,
          }),
        );
        plugins.push(
          createPresenceTrackingPlugin(this.options.awareness, this.options.presenceUser),
        );
      }
      return plugins;
    }

    const controller = new TargetedYjsSyncController(
      this.options.document,
      this.options.field,
      this.options.enableUndo,
      this.options.undoCaptureTimeout,
    );

    return [
      new Plugin<TargetedYjsSyncController>({
        key: targetedYjsPluginKey,
        state: {
          init: () => controller,
          apply(tr, pluginState, oldState, newState) {
            if (tr.docChanged && !tr.getMeta('yjsRemoteUpdate')) {
              pluginState.syncTransaction(oldState, newState, tr);
            }
            return pluginState;
          },
        },
        view(editorView) {
          // Hydrate initial editor content from Y.XmlFragment if populated,
          // or seed Y.XmlFragment from initial ProseMirror doc (non-undoable origin)
          if (controller.fragment.length > 0) {
            const hydrated = yXmlFragmentToProseMirrorRootNode(
              controller.fragment,
              editorView.state.schema,
            );
            const initTr = editorView.state.tr
              .replaceWith(0, editorView.state.doc.content.size, hydrated.content)
              .setMeta('yjsRemoteUpdate', true)
              .setMeta('addToHistory', false);
            editorView.dispatch(initTr);
            controller.rebuildIndex();
          } else if (editorView.state.doc.content.size > 0) {
            controller.ydoc.transact(() => {
              prosemirrorToYXmlFragment(editorView.state.doc, controller.fragment);
            }, 'yesson-initial-seed');
            controller.rebuildIndex();
          }

          const onRemoteChange = (
            _events: Y.YEvent<Y.AbstractType<unknown>>[],
            yTr: Y.Transaction,
          ) => {
            if (yTr.origin === YESSON_YJS_LOCAL_ORIGIN) {
              return;
            }
            controller.rebuildIndex();
            const hydrated = yXmlFragmentToProseMirrorRootNode(
              controller.fragment,
              editorView.state.schema,
            );
            const remoteTr = editorView.state.tr
              .replaceWith(0, editorView.state.doc.content.size, hydrated.content)
              .setMeta('yjsRemoteUpdate', true)
              .setMeta('addToHistory', false);
            editorView.dispatch(remoteTr);
          };

          controller.fragment.observeDeep(onRemoteChange);

          return {
            destroy() {
              controller.fragment.unobserveDeep(onRemoteChange);
              controller.destroy();
            },
          };
        },
      }),
    ];
  },
});
