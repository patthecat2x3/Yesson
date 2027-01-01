import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode, Schema } from '@tiptap/pm/model';
import {
  type EditorState,
  Plugin,
  PluginKey,
  TextSelection,
  type Transaction,
} from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import {
  prosemirrorToYXmlFragment,
  redo as yProsemirrorRedo,
  undo as yProsemirrorUndo,
  updateYFragment,
  yCursorPlugin,
  yCursorPluginKey,
  ySyncPlugin,
  ySyncPluginKey,
  yUndoPlugin,
  yUndoPluginKey,
  yXmlFragmentToProseMirrorFragment,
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
export const YESSON_YJS_INITIAL_SEED_ORIGIN = 'yesson-initial-seed';
export const YESSON_YJS_RESTORE_ORIGIN = 'yesson-snapshot-restore';
export const targetedYjsPluginKey = new PluginKey<TargetedYjsSyncController>('yessonTargetedYjs');

export { yCursorPlugin, yCursorPluginKey, yUndoPlugin, yUndoPluginKey };

/**
 * Seals the active Yjs undo capture group so a subsequent snapshot restore becomes
 * its own single-step `Ctrl+Z` undo entry without merging into prior typing.
 */
export function stopYjsUndoCapturing(state: EditorState): void {
  const targeted = targetedYjsPluginKey.getState(state);
  if (targeted?.undoManager) {
    targeted.undoManager.stopCapturing();
    return;
  }
  const stock = yUndoPluginKey.getState(state) as { undoManager?: Y.UndoManager } | undefined;
  stock?.undoManager?.stopCapturing();
}

interface CachedHydratedYDoc {
  field: string;
  schema: Schema;
  doc: ProseMirrorNode;
  valid: boolean;
}

const hydratedYDocCache = new WeakMap<Y.Doc, CachedHydratedYDoc>();
const hydratedYDocInvalidationBound = new WeakSet<Y.Doc>();

function ensureHydratedCacheInvalidation(ydoc: Y.Doc): void {
  if (hydratedYDocInvalidationBound.has(ydoc)) return;
  hydratedYDocInvalidationBound.add(ydoc);
  ydoc.on('update', (_update: Uint8Array, origin: unknown) => {
    if (origin === YESSON_YJS_LOCAL_ORIGIN || origin === YESSON_YJS_INITIAL_SEED_ORIGIN) {
      return;
    }
    const cached = hydratedYDocCache.get(ydoc);
    if (cached) {
      cached.valid = false;
    }
  });
}

export function getCachedHydratedProseMirrorDoc(
  ydoc: Y.Doc,
  field: string,
  schema: Schema,
): ProseMirrorNode | null {
  const cached = hydratedYDocCache.get(ydoc);
  if (!cached || !cached.valid || cached.field !== field || cached.schema !== schema) {
    return null;
  }
  return cached.doc;
}

export function setCachedHydratedProseMirrorDoc(
  ydoc: Y.Doc,
  field: string,
  schema: Schema,
  doc: ProseMirrorNode,
): void {
  ensureHydratedCacheInvalidation(ydoc);
  hydratedYDocCache.set(ydoc, {
    field,
    schema,
    doc,
    valid: true,
  });
}

export function invalidateCachedHydratedProseMirrorDoc(ydoc: Y.Doc): void {
  const cached = hydratedYDocCache.get(ydoc);
  if (cached) {
    cached.valid = false;
  }
}

function createFreshBindingMeta() {
  return {
    mapping: new Map(),
    isOMark: new Map(),
  };
}

function populateAttachedYXmlElement(yEl: Y.XmlElement, node: ProseMirrorNode): void {
  updateYFragment(
    { transact: (fn: () => void) => fn() },
    yEl as unknown as Y.XmlFragment,
    node,
    createFreshBindingMeta(),
  );
}

function yXmlElementToProseMirrorNode(yEl: Y.XmlElement, schema: Schema): ProseMirrorNode | null {
  const fragment = yXmlFragmentToProseMirrorFragment(
    { toArray: () => [yEl] } as unknown as Y.XmlFragment,
    schema,
  );
  return fragment.childCount > 0 ? fragment.child(0) : null;
}

function getFragmentChildAt(fragment: Y.XmlFragment, index: number): Y.XmlElement | null {
  if (index < 0 || index >= fragment.length) return null;
  const child = fragment.get(index);
  return child instanceof Y.XmlElement ? child : null;
}

function resolveChildByPath(root: Y.XmlElement, childPath: readonly number[]): Y.XmlElement | null {
  let curr: Y.XmlElement = root;
  for (let i = 0; i < childPath.length; i += 1) {
    const idx = childPath[i]!;
    if (idx < 0 || idx >= curr.length) return null;
    const next = curr.get(idx);
    if (!(next instanceof Y.XmlElement)) return null;
    curr = next;
  }
  return curr;
}

function resolvePmNodeByPath(
  doc: ProseMirrorNode,
  topIndex: number,
  childPath: readonly number[],
): ProseMirrorNode | null {
  if (topIndex < 0 || topIndex >= doc.childCount) return null;
  let curr = doc.child(topIndex);
  for (let i = 0; i < childPath.length; i += 1) {
    const idx = childPath[i]!;
    if (idx < 0 || idx >= curr.childCount) return null;
    curr = curr.child(idx);
  }
  return curr;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    yjsBinding: {
      yjsUndo: () => ReturnType;
      yjsRedo: () => ReturnType;
      rebindYjsDocument: (nextYdoc: Y.Doc, options?: { deferEmptySeed?: boolean }) => ReturnType;
    };
  }
}

export interface YjsBindingOptions {
  document: Y.Doc | null;
  field: string;
  enableUndo: boolean;
  /**
   * 'targeted' (default): Yesson O(1) UUID-indexed block/subtree-scoped incremental sync
   *   covering top-level blocks, nested blocks, marks, inline atoms, and structural diffs
   *   without ever deleting+reinserting the full `Y.XmlFragment` (PERF-002).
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
  topBlockId: string;
  topIndex: number;
  leafBlockId: string | null;
  childPath: number[];
  fromInBlock: number;
  toInBlock: number;
  insertedText: string;
}

interface ScopedSubtreeTarget {
  topBlockId: string;
  topIndex: number;
  targetBlockId: string | null;
  childPath: number[];
  newNode: ProseMirrorNode;
}

/**
 * Detects whether a ProseMirror transaction is a pure plain-text inline edit inside
 * a single textblock at ANY nesting depth (top-level paragraph/heading OR nested inside
 * lists, tables, callouts, toggles, quotes, columns, tabs, synced blocks).
 * Returns the exact O(1) patch descriptor or `null` if subtree/structural sync is needed.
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
  if ($from.depth < 1 || !$from.sameParent($to) || !$from.parent.isTextblock) {
    return null;
  }

  const topIndex = $from.index(0);
  const topBlockId = oldDoc.child(topIndex).attrs['blockId'];
  if (typeof topBlockId !== 'string' || topBlockId.length === 0) {
    return null;
  }

  // Inline atoms (mention, inlineEquation, hardBreak) split `yBlock` into multiple children
  // in `y-prosemirror`, so mutating `yBlock.get(0)` directly would write at the wrong offset (BUG-014).
  // Returning `null` routes cleanly to Tier-2 scoped single-block `updateYFragment` (NOT full-doc rebuild!).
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
  // Returning `null` routes cleanly to Tier-2 scoped single-block `updateYFragment`.
  if (insertedText.length > 0 && $from.nodeBefore && $from.nodeBefore.marks.length > 0) {
    return null;
  }

  const childPath: number[] = [];
  for (let d = 1; d < $from.depth; d += 1) {
    childPath.push($from.index(d));
  }

  const rawLeafId = $from.parent.attrs['blockId'];
  const leafBlockId = typeof rawLeafId === 'string' && rawLeafId.length > 0 ? rawLeafId : null;
  const blockContentStart = $from.start($from.depth);
  return {
    topBlockId,
    topIndex,
    leafBlockId,
    childPath,
    fromInBlock: json.from - blockContentStart,
    toInBlock: json.to - blockContentStart,
    insertedText,
  };
}

/**
 * Locates the deepest single unchanged-parent subtree containing a single-step transaction
 * (e.g., typing after bold text, typing next to an inline mention, toggling marks, or editing
 * inside a nested table cell / list item / callout / toggle) so Yjs diffs ONLY that single
 * element via `updateYFragment` instead of scanning the entire document.
 */
function extractScopedSubtreeTarget(
  oldDoc: ProseMirrorNode,
  newDoc: ProseMirrorNode,
  tr: Transaction,
): ScopedSubtreeTarget | null {
  if (!tr.docChanged || oldDoc.childCount !== newDoc.childCount || tr.steps.length !== 1) {
    return null;
  }
  const step = tr.steps[0] as unknown as { from?: number; to?: number; pos?: number } | undefined;
  if (!step) return null;

  let from: number | null = null;
  let to: number | null = null;
  if (typeof step.from === 'number' && typeof step.to === 'number') {
    from = step.from;
    to = step.to;
  } else if (typeof step.pos === 'number') {
    from = step.pos;
    to = step.pos;
  }
  if (from === null || to === null) return null;
  if (from < 0 || to > oldDoc.content.size || from > to) return null;

  const $from = oldDoc.resolve(from);
  const $to = oldDoc.resolve(to);
  if ($from.depth < 1 || $to.depth < 1) return null;

  const topIndex = $from.index(0);
  if ($to.index(0) !== topIndex) return null;

  // Ensure the step stayed strictly inside the single top-level block `topIndex`
  const topStart = $from.start(1);
  const topEnd = $from.end(1);
  if (from < topStart || to > topEnd) return null;

  const oldTop = oldDoc.child(topIndex);
  const newTop = newDoc.child(topIndex);
  if (oldTop.type !== newTop.type) return null;

  const topBlockId = oldTop.attrs['blockId'];
  if (typeof topBlockId !== 'string' || topBlockId.length === 0) return null;

  // Find deepest shared ancestor depth `sharedDepth` whose child-index path exists identically in `newDoc`
  const maxSharedDepth = Math.min($from.depth, $to.depth);
  let bestDepth = 1;
  let bestPath: number[] = [];
  let bestNewNode: ProseMirrorNode = newTop;

  let oldWalk = oldTop;
  let newWalk = newTop;
  const walkPath: number[] = [];

  for (let d = 1; d < maxSharedDepth; d += 1) {
    if ($from.node(d) !== $to.node(d)) break;
    if (oldWalk.childCount !== newWalk.childCount) break;
    const childIdx = $from.index(d);
    if (childIdx !== $to.index(d)) break;
    if (childIdx < 0 || childIdx >= oldWalk.childCount) break;
    const nextOld = oldWalk.child(childIdx);
    const nextNew = newWalk.child(childIdx);
    if (nextOld.type !== nextNew.type) break;
    walkPath.push(childIdx);
    oldWalk = nextOld;
    newWalk = nextNew;
    bestDepth = d + 1;
    bestPath = [...walkPath];
    bestNewNode = newWalk;
  }

  void bestDepth;
  const rawTargetId = bestNewNode.attrs['blockId'];
  const targetBlockId =
    typeof rawTargetId === 'string' && rawTargetId.length > 0 ? rawTargetId : null;

  return {
    topBlockId,
    topIndex,
    targetBlockId,
    childPath: bestPath,
    newNode: bestNewNode,
  };
}

/**
 * Maintains an O(1) `blockId -> Y.XmlElement` index (plus lazy nested-block cache) over a `Y.XmlFragment`.
 * - Tier 1 (`fast`): Plain inline text edits at ANY depth (top-level or nested) mutate the leaf `Y.XmlText` in O(1).
 * - Tier 2 (`fast`): Single-block / single-subtree edits with marks, inline atoms, or formatting diff ONLY that
 *   single `Y.XmlElement` via `updateYFragment` in O(block size), never touching sibling blocks.
 * - Tier 3 (`structural`): Multi-block edits (Enter split, Backspace merge, paste, drag reorder) diff ONLY the
 *   changed top-level slice via O(1) immutable ProseMirror pointer equality (`oldDoc.child(i) === newDoc.child(i)`),
 *   never calling `fragment.delete(0, fragment.length)` (PERF-002).
 * - Per-user `Y.UndoManager` tracks ONLY `YESSON_YJS_LOCAL_ORIGIN` so concurrent remote
 *   peer edits are never undone by local `Ctrl+Z`.
 */
export class TargetedYjsSyncController {
  readonly ydoc: Y.Doc;
  readonly field: string;
  readonly fragment: Y.XmlFragment;
  readonly undoManager: Y.UndoManager | null;
  /** @internal Attached by `YjsBindingExtension` plugin view to enable O(1) in-place page switching (PERF-003). */
  rebindHandler?:
    | ((view: EditorView, nextYdoc: Y.Doc, options?: { deferEmptySeed?: boolean }) => boolean)
    | undefined;
  private readonly blockIndex = new Map<string, Y.XmlElement>();
  private readonly nestedBlockIndex = new Map<string, Y.XmlElement>();
  private indexDirty = true;

  constructor(
    ydoc: Y.Doc,
    field: string,
    enableUndo: boolean,
    captureTimeout = 500,
    buildIndexImmediately = true,
  ) {
    this.ydoc = ydoc;
    this.field = field;
    this.fragment = ydoc.getXmlFragment(field);
    this.undoManager = enableUndo
      ? new Y.UndoManager(this.fragment, {
          trackedOrigins: new Set([YESSON_YJS_LOCAL_ORIGIN, YESSON_YJS_RESTORE_ORIGIN]),
          captureTimeout,
        })
      : null;
    ensureHydratedCacheInvalidation(ydoc);
    if (buildIndexImmediately) {
      this.rebuildIndex();
    }
  }

  rebuildIndex(): void {
    this.blockIndex.clear();
    this.nestedBlockIndex.clear();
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

  private resolveTargetYElement(
    topBlockId: string,
    topIndex: number,
    targetBlockId: string | null,
    childPath: readonly number[],
  ): Y.XmlElement | null {
    if (childPath.length === 0) {
      const byId = this.blockIndex.get(topBlockId);
      if (byId) return byId;
      return getFragmentChildAt(this.fragment, topIndex);
    }

    if (targetBlockId) {
      const cachedNested = this.nestedBlockIndex.get(targetBlockId);
      if (cachedNested && cachedNested.doc === this.ydoc && cachedNested.parent !== null) {
        return cachedNested;
      }
    }

    const yTop = this.blockIndex.get(topBlockId) ?? getFragmentChildAt(this.fragment, topIndex);
    if (!yTop) return null;
    const resolved = resolveChildByPath(yTop, childPath);
    if (!resolved) return null;
    if (targetBlockId) {
      const yAttrId = resolved.getAttribute('blockId');
      if (yAttrId === targetBlockId) {
        this.nestedBlockIndex.set(targetBlockId, resolved);
      }
    }
    return resolved;
  }

  /**
   * Applies a ProseMirror transaction incrementally to the backing `Y.XmlFragment`.
   * - Tier 1: O(1) direct `Y.XmlText` mutation for plain inline edits at any nesting depth.
   * - Tier 2: O(block size) scoped `updateYFragment` on the single touched block/subtree for
   *   marked text, inline atoms, and formatting edits.
   * - Tier 3: Minimal top-level slice diff using immutable ProseMirror child pointer equality.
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

    const origin = tr.getMeta('yessonInitialBlockIds')
      ? YESSON_YJS_INITIAL_SEED_ORIGIN
      : YESSON_YJS_LOCAL_ORIGIN;

    // Tier 1: O(1) plain-text inline patch inside a top-level OR nested textblock
    const patch = extractSingleBlockInlinePatch(oldState.doc, newState.doc, tr);
    if (patch) {
      const yBlock = this.resolveTargetYElement(
        patch.topBlockId,
        patch.topIndex,
        patch.leafBlockId,
        patch.childPath,
      );
      if (yBlock && yBlock.length <= 1) {
        const expectedPm = resolvePmNodeByPath(newState.doc, patch.topIndex, patch.childPath);
        if (!expectedPm || yBlock.nodeName === expectedPm.type.name) {
          let yText: Y.XmlText | null = null;
          if (yBlock.length === 0) {
            yText = new Y.XmlText();
            this.ydoc.transact(() => {
              yBlock.insert(0, [yText!]);
            }, origin);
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
            }, origin);
            setCachedHydratedProseMirrorDoc(this.ydoc, this.field, newState.schema, newState.doc);
            return 'fast';
          }
        }
      }
    }

    // Tier 2: Scoped single-block / single-subtree incremental updateYFragment
    // (handles marks, inline atoms, formatting toggles, and nested edits without touching other blocks)
    const subtree = extractScopedSubtreeTarget(oldState.doc, newState.doc, tr);
    if (subtree) {
      const yTarget = this.resolveTargetYElement(
        subtree.topBlockId,
        subtree.topIndex,
        subtree.targetBlockId,
        subtree.childPath,
      );
      if (yTarget && yTarget.nodeName === subtree.newNode.type.name) {
        this.ydoc.transact(() => {
          updateYFragment(
            { transact: (fn: () => void) => fn() },
            yTarget as unknown as Y.XmlFragment,
            subtree.newNode,
            createFreshBindingMeta(),
          );
        }, origin);
        if (!subtree.newNode.isTextblock) {
          this.nestedBlockIndex.clear();
        }
        setCachedHydratedProseMirrorDoc(this.ydoc, this.field, newState.schema, newState.doc);
        return 'fast';
      }
    }

    // Tier 3: Minimal incremental top-level slice diff (never deletes untouched blocks!)
    const oldDoc = oldState.doc;
    const newDoc = newState.doc;

    if (this.fragment.length === 0) {
      this.ydoc.transact(() => {
        prosemirrorToYXmlFragment(newDoc, this.fragment);
      }, origin);
      this.rebuildIndex();
      setCachedHydratedProseMirrorDoc(this.ydoc, this.field, newState.schema, newDoc);
      return 'structural';
    }

    if (this.fragment.length === oldDoc.childCount) {
      const oldCount = oldDoc.childCount;
      const newCount = newDoc.childCount;
      const minCount = Math.min(oldCount, newCount);

      let left = 0;
      while (left < minCount && oldDoc.child(left) === newDoc.child(left)) {
        left += 1;
      }
      let right = 0;
      while (
        left + right < minCount &&
        oldDoc.child(oldCount - 1 - right) === newDoc.child(newCount - 1 - right)
      ) {
        right += 1;
      }

      const oldEnd = oldCount - right;
      const newEnd = newCount - right;

      if (left >= oldEnd && left >= newEnd) {
        setCachedHydratedProseMirrorDoc(this.ydoc, this.field, newState.schema, newDoc);
        return 'noop';
      }

      this.ydoc.transact(() => {
        let sliceLeft = left;
        let sliceRight = 0;

        // Patch matching leading blocks in-place (e.g., Enter splitting block `left` into `left` + `left+1`,
        // or in-place attribute/content edits on a single top-level block)
        while (sliceLeft < oldEnd && sliceLeft < newEnd) {
          const oldChild = oldDoc.child(sliceLeft);
          const newChild = newDoc.child(sliceLeft);
          const oldId = oldChild.attrs['blockId'] as string | undefined;
          const newId = newChild.attrs['blockId'] as string | undefined;
          const sameIdentity =
            oldChild.type.name === newChild.type.name &&
            ((typeof oldId === 'string' && oldId.length > 0 && oldId === newId) ||
              oldEnd - sliceLeft === newEnd - sliceLeft);
          if (!sameIdentity) break;
          const yChild =
            (typeof oldId === 'string' ? this.blockIndex.get(oldId) : undefined) ??
            getFragmentChildAt(this.fragment, sliceLeft);
          if (!yChild || yChild.nodeName !== newChild.type.name) break;
          updateYFragment(
            { transact: (fn: () => void) => fn() },
            yChild as unknown as Y.XmlFragment,
            newChild,
            createFreshBindingMeta(),
          );
          if (typeof oldId === 'string' && oldId !== newId) {
            this.blockIndex.delete(oldId);
          }
          if (typeof newId === 'string' && newId.length > 0) {
            this.blockIndex.set(newId, yChild);
          }
          sliceLeft += 1;
        }

        // Patch matching trailing blocks in-place
        while (sliceLeft < oldEnd - sliceRight && sliceLeft < newEnd - sliceRight) {
          const oldIdx = oldEnd - 1 - sliceRight;
          const newIdx = newEnd - 1 - sliceRight;
          const oldChild = oldDoc.child(oldIdx);
          const newChild = newDoc.child(newIdx);
          const oldId = oldChild.attrs['blockId'] as string | undefined;
          const newId = newChild.attrs['blockId'] as string | undefined;
          if (
            oldChild.type.name !== newChild.type.name ||
            typeof oldId !== 'string' ||
            oldId.length === 0 ||
            oldId !== newId
          ) {
            break;
          }
          const yChild = this.blockIndex.get(oldId) ?? getFragmentChildAt(this.fragment, oldIdx);
          if (!yChild || yChild.nodeName !== newChild.type.name) break;
          updateYFragment(
            { transact: (fn: () => void) => fn() },
            yChild as unknown as Y.XmlFragment,
            newChild,
            createFreshBindingMeta(),
          );
          sliceRight += 1;
        }

        const delCount = oldEnd - sliceRight - sliceLeft;
        const insCount = newEnd - sliceRight - sliceLeft;

        if (delCount > 0) {
          for (let i = 0; i < delCount; i += 1) {
            const removedId = oldDoc.child(sliceLeft + i).attrs['blockId'];
            if (typeof removedId === 'string' && removedId.length > 0) {
              this.blockIndex.delete(removedId);
            }
          }
          this.fragment.delete(sliceLeft, delCount);
        }

        if (insCount > 0) {
          const toInsert: Y.XmlElement[] = [];
          const insertedNodes: ProseMirrorNode[] = [];
          for (let i = 0; i < insCount; i += 1) {
            const newNode = newDoc.child(sliceLeft + i);
            const yEl = new Y.XmlElement(newNode.type.name);
            toInsert.push(yEl);
            insertedNodes.push(newNode);
            const newId = newNode.attrs['blockId'];
            if (typeof newId === 'string' && newId.length > 0) {
              this.blockIndex.set(newId, yEl);
            }
          }
          // Insert elements into the attached fragment FIRST so `updateYFragment` reads attached Yjs types
          this.fragment.insert(sliceLeft, toInsert);
          for (let i = 0; i < insCount; i += 1) {
            populateAttachedYXmlElement(toInsert[i]!, insertedNodes[i]!);
          }
        }
      }, origin);

      this.nestedBlockIndex.clear();
      setCachedHydratedProseMirrorDoc(this.ydoc, this.field, newState.schema, newDoc);
      return 'structural';
    }

    // Fallback when fragment length diverged externally: still use incremental `updateYFragment`
    // (never `fragment.delete(0, fragment.length)`!).
    this.ydoc.transact(() => {
      updateYFragment(
        { transact: (fn: () => void) => fn() },
        this.fragment,
        newDoc,
        createFreshBindingMeta(),
      );
    }, origin);
    this.rebuildIndex();
    setCachedHydratedProseMirrorDoc(this.ydoc, this.field, newState.schema, newDoc);
    return 'structural';
  }

  /**
   * Resolves top-level indices of specific `Y.XmlElement`s in a single linked-list walk
   * (stopping early as soon as all requested elements are located).
   */
  findTopLevelIndices(targets: ReadonlySet<Y.XmlElement>): Map<Y.XmlElement, number> {
    const found = new Map<Y.XmlElement, number>();
    if (targets.size === 0) return found;
    let idx = 0;
    let item = this.fragment._start;
    while (item !== null && found.size < targets.size) {
      if (!item.deleted) {
        const content = item.content.getContent();
        for (const el of content) {
          if (el instanceof Y.XmlElement && targets.has(el)) {
            found.set(el, idx);
            if (found.size === targets.size) break;
          }
          idx += 1;
        }
      }
      item = item.right;
    }
    return found;
  }

  destroy(): void {
    this.undoManager?.destroy();
    this.blockIndex.clear();
    this.nestedBlockIndex.clear();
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
      rebindYjsDocument:
        (nextYdoc: Y.Doc, options?: { deferEmptySeed?: boolean }) =>
        ({ tr, state, view, dispatch }) => {
          tr.setMeta('preventDispatch', true);
          if (this.options.syncMode === 'stock' || Boolean(this.options.awareness)) {
            return false;
          }
          const controller = targetedYjsPluginKey.getState(state);
          if (!controller || !controller.rebindHandler) {
            return false;
          }
          if (!dispatch) return true;
          return controller.rebindHandler(view, nextYdoc, options);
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
          trackedOrigins: new Set([ySyncPluginKey, YESSON_YJS_RESTORE_ORIGIN]),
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

    const field = this.options.field;
    const enableUndo = this.options.enableUndo;
    const undoCaptureTimeout = this.options.undoCaptureTimeout;

    const holder = {
      current: new TargetedYjsSyncController(
        this.options.document,
        field,
        enableUndo,
        undoCaptureTimeout,
      ),
    };

    return [
      new Plugin<TargetedYjsSyncController>({
        key: targetedYjsPluginKey,
        state: {
          init: () => holder.current,
          apply(tr, _pluginState, oldState, newState) {
            const active = holder.current;
            if (tr.docChanged && !tr.getMeta('yjsRemoteUpdate')) {
              active.syncTransaction(oldState, newState, tr);
            }
            return active;
          },
        },
        view(editorView) {
          const hydrateControllerIntoView = (
            controller: TargetedYjsSyncController,
            deferEmptySeed = false,
          ) => {
            const schema = editorView.state.schema;
            if (controller.fragment.length > 0) {
              const cachedDoc = getCachedHydratedProseMirrorDoc(
                controller.ydoc,
                controller.field,
                schema,
              );
              if (cachedDoc && editorView.state.doc === cachedDoc) {
                controller.rebuildIndex();
              } else {
                const hydrated =
                  cachedDoc ?? yXmlFragmentToProseMirrorRootNode(controller.fragment, schema);
                const initTr = editorView.state.tr
                  .replaceWith(0, editorView.state.doc.content.size, hydrated.content)
                  .setMeta('yjsRemoteUpdate', true)
                  .setMeta('yjsInitialHydrate', true)
                  .setMeta('yjsWarmHydrate', Boolean(cachedDoc))
                  .setMeta('addToHistory', false);
                try {
                  initTr.setSelection(TextSelection.atStart(initTr.doc));
                } catch {
                  // Keep default selection if document starts with non-text node
                }
                editorView.dispatch(initTr);
                setCachedHydratedProseMirrorDoc(
                  controller.ydoc,
                  controller.field,
                  schema,
                  editorView.state.doc,
                );
                if (controller.indexedBlockCount === 0) {
                  controller.rebuildIndex();
                }
              }
            } else if (!deferEmptySeed) {
              const emptyPara = schema.nodes['paragraph']?.createAndFill();
              if (emptyPara) {
                const resetTr = editorView.state.tr
                  .replaceWith(0, editorView.state.doc.content.size, emptyPara)
                  .setMeta('yjsRemoteUpdate', true)
                  .setMeta('yjsInitialHydrate', true)
                  .setMeta('addToHistory', false);
                try {
                  resetTr.setSelection(TextSelection.atStart(resetTr.doc));
                } catch {
                  // ignore
                }
                editorView.dispatch(resetTr);
              }
              if (editorView.state.doc.content.size > 0) {
                controller.ydoc.transact(() => {
                  prosemirrorToYXmlFragment(editorView.state.doc, controller.fragment);
                }, YESSON_YJS_INITIAL_SEED_ORIGIN);
                setCachedHydratedProseMirrorDoc(
                  controller.ydoc,
                  controller.field,
                  schema,
                  editorView.state.doc,
                );
                controller.rebuildIndex();
              }
            } else {
              // Deferred seed (waiting on IDB or remote sync): clear previous page's content cleanly
              const emptyPara = schema.nodes['paragraph']?.createAndFill();
              if (emptyPara) {
                const clearTr = editorView.state.tr
                  .replaceWith(0, editorView.state.doc.content.size, emptyPara)
                  .setMeta('yjsRemoteUpdate', true)
                  .setMeta('yjsInitialHydrate', true)
                  .setMeta('addToHistory', false);
                try {
                  clearTr.setSelection(TextSelection.atStart(clearTr.doc));
                } catch {
                  // ignore
                }
                editorView.dispatch(clearTr);
              }
            }
          };

          const onRemoteChange = (
            events: Y.YEvent<Y.AbstractType<unknown>>[],
            yTr: Y.Transaction,
          ) => {
            const controller = holder.current;
            if (
              yTr.origin === YESSON_YJS_LOCAL_ORIGIN ||
              yTr.origin === YESSON_YJS_INITIAL_SEED_ORIGIN
            ) {
              return;
            }

            const currentDoc = editorView.state.doc;
            const schema = editorView.state.schema;
            const hasRootFragmentEvent = events.some((e) => e.target === controller.fragment);

            // Fast incremental remote/undo patch: when only descendant block(s) mutated and
            // top-level child count matches, patch ONLY the dirty top-level blocks in ProseMirror.
            if (!hasRootFragmentEvent && controller.fragment.length === currentDoc.childCount) {
              const dirtyTopEls = new Set<Y.XmlElement>();
              for (const ev of events) {
                let cur: Y.AbstractType<unknown> | null = ev.target;
                while (cur && cur.parent !== controller.fragment) {
                  cur = cur.parent as Y.AbstractType<unknown> | null;
                }
                if (cur instanceof Y.XmlElement) {
                  dirtyTopEls.add(cur);
                }
              }

              if (dirtyTopEls.size > 0 && dirtyTopEls.size <= 32) {
                const indexMap = controller.findTopLevelIndices(dirtyTopEls);
                if (indexMap.size === dirtyTopEls.size) {
                  const entries = Array.from(indexMap.entries()).sort((a, b) => a[1] - b[1]);
                  const blockOffsets: Array<{
                    yEl: Y.XmlElement;
                    index: number;
                    pos: number;
                    oldNode: ProseMirrorNode;
                  }> = [];
                  let pos = 0;
                  let entryCursor = 0;
                  for (
                    let i = 0;
                    i < currentDoc.childCount && entryCursor < entries.length;
                    i += 1
                  ) {
                    const child = currentDoc.child(i);
                    const target = entries[entryCursor]!;
                    if (i === target[1]) {
                      blockOffsets.push({
                        yEl: target[0],
                        index: i,
                        pos,
                        oldNode: child,
                      });
                      entryCursor += 1;
                    }
                    pos += child.nodeSize;
                  }

                  if (blockOffsets.length === entries.length) {
                    let remoteTr = editorView.state.tr;
                    let allConverted = true;
                    for (let i = blockOffsets.length - 1; i >= 0; i -= 1) {
                      const item = blockOffsets[i]!;
                      const converted = yXmlElementToProseMirrorNode(item.yEl, schema);
                      if (!converted) {
                        allConverted = false;
                        break;
                      }
                      remoteTr = remoteTr.replaceWith(
                        item.pos,
                        item.pos + item.oldNode.nodeSize,
                        converted,
                      );
                    }

                    if (allConverted) {
                      const clampedPos = Math.min(
                        Math.max(1, editorView.state.selection.from),
                        Math.max(1, remoteTr.doc.content.size),
                      );
                      try {
                        remoteTr = remoteTr.setSelection(
                          TextSelection.near(remoteTr.doc.resolve(clampedPos)),
                        );
                      } catch {
                        // Keep default mapped selection if block is non-text
                      }
                      remoteTr.setMeta('yjsRemoteUpdate', true).setMeta('addToHistory', false);
                      editorView.dispatch(remoteTr);
                      setCachedHydratedProseMirrorDoc(
                        controller.ydoc,
                        controller.field,
                        schema,
                        editorView.state.doc,
                      );
                      return;
                    }
                  }
                }
              }
            }

            // Incremental root-level delta patch when top-level blocks were inserted/deleted
            // on an already-hydrated multi-block document (avoids full-doc `replaceWith`).
            const rootEvents = events.filter((e) => e.target === controller.fragment);
            if (rootEvents.length === 1 && currentDoc.childCount > 1) {
              const rootEv = rootEvents[0]!;
              const delta = rootEv.changes.delta as Array<{
                retain?: number;
                delete?: number;
                insert?: unknown[];
              }>;
              let expectedOldCount = 0;
              let simpleDelta = true;
              for (const op of delta) {
                if (typeof op.retain === 'number') expectedOldCount += op.retain;
                if (typeof op.delete === 'number') expectedOldCount += op.delete;
                if (op.insert && !Array.isArray(op.insert)) {
                  simpleDelta = false;
                  break;
                }
              }
              // Yjs delta may omit trailing retain; expectedOldCount <= currentDoc.childCount
              if (simpleDelta && expectedOldCount <= currentDoc.childCount) {
                const ops: Array<{
                  fromIdx: number;
                  delCount: number;
                  insNodes: ProseMirrorNode[];
                }> = [];
                let cursor = 0;
                let conversionOk = true;
                for (const op of delta) {
                  if (typeof op.retain === 'number') {
                    cursor += op.retain;
                  } else if (typeof op.delete === 'number') {
                    ops.push({ fromIdx: cursor, delCount: op.delete, insNodes: [] });
                    cursor += op.delete;
                  } else if (Array.isArray(op.insert)) {
                    const insNodes: ProseMirrorNode[] = [];
                    for (const item of op.insert) {
                      if (!(item instanceof Y.XmlElement)) {
                        conversionOk = false;
                        break;
                      }
                      const pmNode = yXmlElementToProseMirrorNode(item, schema);
                      if (!pmNode) {
                        conversionOk = false;
                        break;
                      }
                      insNodes.push(pmNode);
                    }
                    if (!conversionOk) break;
                    const prevOp = ops[ops.length - 1];
                    if (
                      prevOp &&
                      prevOp.fromIdx + prevOp.delCount === cursor &&
                      prevOp.insNodes.length === 0
                    ) {
                      prevOp.insNodes.push(...insNodes);
                    } else {
                      ops.push({ fromIdx: cursor, delCount: 0, insNodes });
                    }
                  }
                }

                if (conversionOk && ops.length > 0 && ops.length <= 16) {
                  const offsets = new Int32Array(currentDoc.childCount + 1);
                  let p = 0;
                  for (let i = 0; i < currentDoc.childCount; i += 1) {
                    offsets[i] = p;
                    p += currentDoc.child(i).nodeSize;
                  }
                  offsets[currentDoc.childCount] = p;

                  let remoteTr = editorView.state.tr;
                  for (let i = ops.length - 1; i >= 0; i -= 1) {
                    const op = ops[i]!;
                    const fromPos = offsets[op.fromIdx] ?? 0;
                    const toPos = offsets[op.fromIdx + op.delCount] ?? fromPos;
                    remoteTr = remoteTr.replaceWith(fromPos, toPos, op.insNodes);
                  }
                  remoteTr.setMeta('yjsRemoteUpdate', true).setMeta('addToHistory', false);
                  controller.rebuildIndex();
                  editorView.dispatch(remoteTr);
                  setCachedHydratedProseMirrorDoc(
                    controller.ydoc,
                    controller.field,
                    schema,
                    editorView.state.doc,
                  );
                  return;
                }
              }
            }

            // Full hydrate fallback (initial empty-doc remote/IDB sync or complex structural merge)
            controller.rebuildIndex();
            const hydrated = yXmlFragmentToProseMirrorRootNode(controller.fragment, schema);
            const remoteTr = editorView.state.tr
              .replaceWith(0, currentDoc.content.size, hydrated.content)
              .setMeta('yjsRemoteUpdate', true)
              .setMeta('addToHistory', false);
            editorView.dispatch(remoteTr);
            setCachedHydratedProseMirrorDoc(
              controller.ydoc,
              controller.field,
              schema,
              editorView.state.doc,
            );
          };

          const rebindHandler = (
            _view: EditorView,
            nextYdoc: Y.Doc,
            options?: { deferEmptySeed?: boolean },
          ): boolean => {
            if (holder.current.ydoc === nextYdoc) {
              return true;
            }
            // Persist current page's warm ProseMirror doc before swapping away
            if (holder.current.fragment.length > 0) {
              setCachedHydratedProseMirrorDoc(
                holder.current.ydoc,
                holder.current.field,
                editorView.state.schema,
                editorView.state.doc,
              );
            }
            holder.current.fragment.unobserveDeep(onRemoteChange);
            holder.current.destroy();

            const nextController = new TargetedYjsSyncController(
              nextYdoc,
              field,
              enableUndo,
              undoCaptureTimeout,
              false,
            );
            nextController.rebindHandler = rebindHandler;
            holder.current = nextController;
            nextController.fragment.observeDeep(onRemoteChange);
            hydrateControllerIntoView(nextController, options?.deferEmptySeed ?? false);
            return true;
          };

          holder.current.rebindHandler = rebindHandler;

          // Initial hydration on mount
          const initialController = holder.current;
          if (initialController.fragment.length > 0) {
            hydrateControllerIntoView(initialController, false);
          } else if (editorView.state.doc.content.size > 0) {
            initialController.ydoc.transact(() => {
              prosemirrorToYXmlFragment(editorView.state.doc, initialController.fragment);
            }, YESSON_YJS_INITIAL_SEED_ORIGIN);
            setCachedHydratedProseMirrorDoc(
              initialController.ydoc,
              initialController.field,
              editorView.state.schema,
              editorView.state.doc,
            );
            initialController.rebuildIndex();
          }

          initialController.fragment.observeDeep(onRemoteChange);

          return {
            destroy() {
              const active = holder.current;
              active.fragment.unobserveDeep(onRemoteChange);
              active.rebindHandler = undefined;
              active.destroy();
            },
          };
        },
      }),
    ];
  },
});
