import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { type EditorState, Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface DragHandleState {
  activeBlockId: string | null;
  activeBlockPos: number | null;
}

export const dragHandlePluginKey = new PluginKey<DragHandleState>('yessonDragHandle');

export type BlockMovePlacement = 'before' | 'after';

export interface TopLevelBlockLocation {
  blockId: string;
  pos: number;
  size: number;
  index: number;
}

export interface AnyBlockLocation {
  blockId: string;
  pos: number;
  size: number;
  node: ProseMirrorNode;
}

/**
 * Locates a top-level block in the ProseMirror document by its stable UUIDv7 `blockId`.
 */
export function findTopLevelBlockById(
  state: EditorState,
  blockId: string,
): TopLevelBlockLocation | null {
  let pos = 0;
  for (let i = 0; i < state.doc.childCount; i += 1) {
    const child = state.doc.child(i);
    if (child.attrs['blockId'] === blockId) {
      return { blockId, pos, size: child.nodeSize, index: i };
    }
    pos += child.nodeSize;
  }
  return null;
}

/**
 * Locates any block (top-level or nested inside columns/toggles/callouts/quotes/nestedChildren)
 * in a ProseMirror document by its stable UUIDv7 `blockId`.
 */
export function findBlockLocationInDoc(
  doc: ProseMirrorNode,
  blockId: string,
): AnyBlockLocation | null {
  let found: AnyBlockLocation | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.attrs['blockId'] === blockId) {
      found = { blockId, pos, size: node.nodeSize, node };
      return false;
    }
    return true;
  });
  return found;
}

/**
 * Reorders a top-level block before or after a target block in a single atomic
 * ProseMirror transaction while preserving its stable UUIDv7 `blockId`.
 */
export function createMoveBlockTransaction(
  state: EditorState,
  sourceBlockId: string,
  targetBlockId: string,
  placement: BlockMovePlacement = 'before',
): Transaction | null {
  if (sourceBlockId === targetBlockId) {
    return null;
  }
  const source = findTopLevelBlockById(state, sourceBlockId);
  const target = findTopLevelBlockById(state, targetBlockId);
  if (!source || !target) {
    return null;
  }

  const movingNode = state.doc.child(source.index);
  const tr = state.tr;

  // Delete source first, then map target insertion point across the deletion
  tr.delete(source.pos, source.pos + source.size);
  const rawInsertPos = placement === 'before' ? target.pos : target.pos + target.size;
  const mappedInsertPos = tr.mapping.map(rawInsertPos);
  tr.insert(mappedInsertPos, movingNode);

  return tr;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    dragHandle: {
      setActiveDragBlock: (blockId: string | null) => ReturnType;
      moveBlockById: (
        sourceBlockId: string,
        targetBlockId: string,
        placement?: BlockMovePlacement,
      ) => ReturnType;
    };
  }
}

/**
 * Notion-style 6-dot block drag handle plugin + atomic UUID-preserving reorder command.
 * Renders a lightweight decoration ONLY for the currently active block (O(1) per transaction)
 * recursively across top-level and nested blocks.
 */
export const DragHandleExtension = Extension.create({
  name: 'dragHandle',

  addCommands() {
    return {
      setActiveDragBlock:
        (blockId) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            dispatch(tr.setMeta(dragHandlePluginKey, { activeBlockId: blockId }));
          }
          return true;
        },
      moveBlockById:
        (sourceBlockId, targetBlockId, placement = 'before') =>
        ({ state, dispatch }) => {
          const moveTr = createMoveBlockTransaction(state, sourceBlockId, targetBlockId, placement);
          if (!moveTr) {
            return false;
          }
          if (dispatch) {
            dispatch(moveTr);
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<DragHandleState>({
        key: dragHandlePluginKey,
        state: {
          init: (): DragHandleState => ({
            activeBlockId: null,
            activeBlockPos: null,
          }),
          apply(tr, prev, _oldState, newState): DragHandleState {
            const meta = tr.getMeta(dragHandlePluginKey) as
              | { activeBlockId?: string | null }
              | undefined;
            const nextId = meta !== undefined ? (meta.activeBlockId ?? null) : prev.activeBlockId;
            if (!nextId) {
              return { activeBlockId: null, activeBlockPos: null };
            }
            if (!tr.docChanged && meta === undefined) {
              return prev;
            }
            const loc = findBlockLocationInDoc(newState.doc, nextId);
            return loc
              ? { activeBlockId: loc.blockId, activeBlockPos: loc.pos }
              : { activeBlockId: null, activeBlockPos: null };
          },
        },
        props: {
          decorations(state) {
            const pluginState = dragHandlePluginKey.getState(state);
            if (!pluginState?.activeBlockId || pluginState.activeBlockPos === null) {
              return DecorationSet.empty;
            }
            const node = state.doc.nodeAt(pluginState.activeBlockPos);
            if (!node) {
              return DecorationSet.empty;
            }
            const deco = Decoration.node(
              pluginState.activeBlockPos,
              pluginState.activeBlockPos + node.nodeSize,
              {
                'data-drag-handle-active': 'true',
              },
            );
            return DecorationSet.create(state.doc, [deco]);
          },
        },
      }),
    ];
  },
});
