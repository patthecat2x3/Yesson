import { mergeAttributes, Node } from '@tiptap/core';
import { Fragment, type Node as ProseMirrorNode, type Schema } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { createUuidV7 } from '@yesson/contracts';
import { findBlockLocationInDoc } from './drag-handle.js';

export type ColumnSplitSide = 'left' | 'right';

export interface ColumnAttributes {
  width: number;
}

/**
 * Checks whether a block at `ancestorPos..ancestorPos+ancestorSize` contains `targetPos`.
 */
export function rangeContainsPos(
  ancestorPos: number,
  ancestorSize: number,
  targetPos: number,
): boolean {
  return targetPos >= ancestorPos && targetPos < ancestorPos + ancestorSize;
}

/**
 * Removes a block (top-level or nested inside columns/toggles/callouts/quotes/nestedChildren)
 * from `tr.doc` while preserving schema invariants and automatically unwrapping a `columnList`
 * whenever removing a block leaves only 1 remaining column (2026 Notion auto-unwrap parity).
 *
 * Returns the removed `ProseMirrorNode` (including its `nestedBlock` wrapper if it was the
 * parent block of a `nestedBlock`), or `null` if not found.
 */
export function removeBlockByIdWithCleanup(
  tr: Transaction,
  blockId: string,
  schema: Schema,
): ProseMirrorNode | null {
  const loc = findBlockLocationInDoc(tr.doc, blockId);
  if (!loc) return null;

  let removePos = loc.pos;
  let removeSize = loc.size;
  let removedNode = loc.node;

  // If the block is the primary parent of a nestedBlock, move/delete the entire nestedBlock unit
  const $initial = tr.doc.resolve(loc.pos);
  if (
    $initial.depth >= 1 &&
    $initial.parent.type.name === 'nestedBlock' &&
    $initial.index() === 0
  ) {
    removePos = $initial.before($initial.depth);
    removeSize = $initial.parent.nodeSize;
    removedNode = $initial.parent;
  }

  const $pos = tr.doc.resolve(removePos);
  const parent = $pos.parent;
  const parentDepth = $pos.depth;
  const paragraphType = schema.nodes['paragraph'];

  if (parent.childCount > 1) {
    tr.delete(removePos, removePos + removeSize);
    return removedNode;
  }

  // Removing the ONLY child of `parent`: handle container cleanup cleanly
  if (parentDepth === 0) {
    // Document root: keep at least one empty paragraph
    if (paragraphType) {
      tr.replaceWith(0, tr.doc.content.size, paragraphType.create({ blockId: createUuidV7() }));
    } else {
      tr.delete(removePos, removePos + removeSize);
    }
    return removedNode;
  }

  if (parent.type.name === 'column' && parentDepth >= 2) {
    const colListDepth = parentDepth - 1;
    const colList = $pos.node(colListDepth);
    if (colList.type.name === 'columnList') {
      const colListPos = $pos.before(colListDepth);
      const colIdx = $pos.index(colListDepth);
      const remainingCols: ProseMirrorNode[] = [];
      for (let i = 0; i < colList.childCount; i += 1) {
        if (i !== colIdx) {
          remainingCols.push(colList.child(i));
        }
      }

      if (remainingCols.length <= 1) {
        // Auto-unwrap the single remaining column back into parent flow
        const unwrapped = remainingCols[0] ? remainingCols[0].content : Fragment.empty;
        if (unwrapped.size > 0) {
          tr.replaceWith(colListPos, colListPos + colList.nodeSize, unwrapped);
        } else if (paragraphType) {
          tr.replaceWith(
            colListPos,
            colListPos + colList.nodeSize,
            paragraphType.create({ blockId: createUuidV7() }),
          );
        }
      } else {
        const eqWidth = Number((100 / remainingCols.length).toFixed(2));
        const resized = remainingCols.map((col) =>
          col.type.create({ ...col.attrs, width: eqWidth }, col.content),
        );
        tr.replaceWith(
          colListPos,
          colListPos + colList.nodeSize,
          colList.type.create(colList.attrs, resized),
        );
      }
      return removedNode;
    }
  }

  if (parent.type.name === 'nestedChildren' && parentDepth >= 2) {
    const nbDepth = parentDepth - 1;
    const nbNode = $pos.node(nbDepth);
    if (nbNode.type.name === 'nestedBlock' && nbNode.firstChild) {
      const nbPos = $pos.before(nbDepth);
      tr.replaceWith(nbPos, nbPos + nbNode.nodeSize, nbNode.firstChild);
      return removedNode;
    }
  }

  // Other `block+` containers (toggle, toggleHeading, callout, blockquote, syncedBlock, listItem, taskItem)
  if (paragraphType) {
    tr.replaceWith(
      removePos,
      removePos + removeSize,
      paragraphType.create({ blockId: createUuidV7() }),
    );
  }
  return removedNode;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    columns: {
      insertColumns: (count?: number) => ReturnType;
      splitBlockIntoColumns: (
        sourceBlockIds: readonly string[],
        targetBlockId: string,
        side: ColumnSplitSide,
      ) => ReturnType;
      setColumnWidths: (columnListPos: number, widths: readonly number[]) => ReturnType;
      removeColumnAt: (columnListPos: number, columnIndex: number) => ReturnType;
    };
  }
}

/**
 * Individual column inside a `columnList`, storing percentage `width` (SDD-01 §2.4, SDD-06 §4).
 * Uses proportional `flex: <width> 1 0%` so Notion's 48px gap never causes horizontal overflow.
 */
export const ColumnNode = Node.create({
  name: 'column',
  content: 'block+',
  isolating: true,
  defining: true,

  addAttributes() {
    return {
      width: {
        default: 50,
        parseHTML: (element) => {
          const raw = Number(element.getAttribute('data-column-width'));
          return Number.isFinite(raw) && raw > 0 ? raw : 50;
        },
        renderHTML: (attributes: Record<string, unknown>) => {
          const width = Number(attributes['width'] ?? 50);
          const safeWidth = Number.isFinite(width) && width > 5 ? Number(width.toFixed(2)) : 50;
          return {
            'data-column-width': String(safeWidth),
            style: `flex: ${safeWidth} 1 0%; min-width: 0;`,
          };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="column"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'column',
        class: 'yesson-column',
      }),
      0,
    ];
  },
});

/**
 * Multi-Column Layout container (`div[data-type="column-list"]`) supporting 2..N resizable
 * columns with percentage width ratios, recursive DnD splitting, auto-unwrap, and mobile stacking.
 */
export const ColumnListNode = Node.create({
  name: 'columnList',
  group: 'block',
  content: 'column{2,}',
  defining: true,

  parseHTML() {
    return [{ tag: 'div[data-type="column-list"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'column-list',
        class: 'yesson-column-list',
      }),
      0,
    ];
  },

  addCommands() {
    return {
      insertColumns:
        (count = 2) =>
        ({ commands }) => {
          const colCount = Math.max(2, Math.min(6, Math.floor(count)));
          const width = Number((100 / colCount).toFixed(2));
          const columns = Array.from({ length: colCount }, () => ({
            type: 'column',
            attrs: { blockId: createUuidV7(), width },
            content: [{ type: 'paragraph', attrs: { blockId: createUuidV7() } }],
          }));
          return commands.insertContent({
            type: 'columnList',
            attrs: { blockId: createUuidV7() },
            content: columns,
          });
        },

      splitBlockIntoColumns:
        (sourceBlockIds, targetBlockId, side) =>
        ({ state, dispatch }) => {
          const uniqueSources = Array.from(new Set(sourceBlockIds)).filter(
            (id) => id !== targetBlockId,
          );
          if (uniqueSources.length === 0) {
            return false;
          }

          const columnListType = state.schema.nodes['columnList'];
          const columnType = state.schema.nodes['column'];
          if (!columnListType || !columnType) return false;

          const initialTarget = findBlockLocationInDoc(state.doc, targetBlockId);
          if (!initialTarget) return false;

          // Validate that no source block is an ancestor of the target block
          const validSources: string[] = [];
          for (const srcId of uniqueSources) {
            const srcLoc = findBlockLocationInDoc(state.doc, srcId);
            if (!srcLoc) continue;
            if (rangeContainsPos(srcLoc.pos, srcLoc.size, initialTarget.pos)) {
              return false;
            }
            validSources.push(srcId);
          }
          if (validSources.length === 0) return false;

          const tr = state.tr;
          const draggedNodes: ProseMirrorNode[] = [];
          for (const srcId of validSources) {
            const removed = removeBlockByIdWithCleanup(tr, srcId, state.schema);
            if (removed) {
              draggedNodes.push(removed);
            }
          }
          if (draggedNodes.length === 0) return false;

          // Re-locate target cleanly on the updated transaction doc
          const targetLoc = findBlockLocationInDoc(tr.doc, targetBlockId);
          if (!targetLoc) return false;

          const $target = tr.doc.resolve(targetLoc.pos);
          const targetNode = targetLoc.node;

          // Case 1: Target is itself a `columnList` -> append/prepend a new column
          if (targetNode.type.name === 'columnList') {
            const existingCols: ProseMirrorNode[] = [];
            targetNode.forEach((col) => existingCols.push(col));
            if (existingCols.length >= 6) return false;
            const newCount = existingCols.length + 1;
            const eqWidth = Number((100 / newCount).toFixed(2));
            const newCol = columnType.create(
              { blockId: createUuidV7(), width: eqWidth },
              Fragment.fromArray(draggedNodes),
            );
            const resizedExisting = existingCols.map((col) =>
              col.type.create({ ...col.attrs, width: eqWidth }, col.content),
            );
            const orderedCols =
              side === 'left' ? [newCol, ...resizedExisting] : [...resizedExisting, newCol];
            const replacement = columnListType.create({ ...targetNode.attrs }, orderedCols);
            tr.replaceWith(targetLoc.pos, targetLoc.pos + targetLoc.size, replacement);
            if (dispatch) dispatch(tr.scrollIntoView());
            return true;
          }

          // Case 2: Target is inside an existing `column` -> insert a new adjacent column into its `columnList`
          for (let d = $target.depth; d >= 1; d -= 1) {
            if ($target.node(d).type.name === 'column' && d >= 2) {
              const colListDepth = d - 1;
              const colList = $target.node(colListDepth);
              if (colList.type.name === 'columnList') {
                if (colList.childCount >= 6) return false;
                const colIdx = $target.index(colListDepth);
                const colListPos = $target.before(colListDepth);
                const existingCols: ProseMirrorNode[] = [];
                colList.forEach((col) => existingCols.push(col));
                const newCount = existingCols.length + 1;
                const eqWidth = Number((100 / newCount).toFixed(2));
                const resizedExisting = existingCols.map((col) =>
                  col.type.create({ ...col.attrs, width: eqWidth }, col.content),
                );
                const newCol = columnType.create(
                  { blockId: createUuidV7(), width: eqWidth },
                  Fragment.fromArray(draggedNodes),
                );
                const insertColIdx = side === 'left' ? colIdx : colIdx + 1;
                resizedExisting.splice(insertColIdx, 0, newCol);
                const replacement = columnListType.create({ ...colList.attrs }, resizedExisting);
                tr.replaceWith(colListPos, colListPos + colList.nodeSize, replacement);
                if (dispatch) dispatch(tr.scrollIntoView());
                return true;
              }
            }
          }

          // Case 3: Target is a normal block -> wrap target + dragged blocks into a fresh 2-column row
          let wrapPos = targetLoc.pos;
          let wrapSize = targetLoc.size;
          let wrapNode = targetNode;
          if (
            $target.depth >= 1 &&
            $target.parent.type.name === 'nestedBlock' &&
            $target.index() === 0
          ) {
            wrapPos = $target.before($target.depth);
            wrapSize = $target.parent.nodeSize;
            wrapNode = $target.parent;
          }

          const leftCol = columnType.create(
            { blockId: createUuidV7(), width: 50 },
            side === 'left' ? Fragment.fromArray(draggedNodes) : Fragment.from(wrapNode),
          );
          const rightCol = columnType.create(
            { blockId: createUuidV7(), width: 50 },
            side === 'left' ? Fragment.from(wrapNode) : Fragment.fromArray(draggedNodes),
          );
          const replacement = columnListType.create({ blockId: createUuidV7() }, [
            leftCol,
            rightCol,
          ]);

          tr.replaceWith(wrapPos, wrapPos + wrapSize, replacement);
          if (dispatch) {
            dispatch(tr.scrollIntoView());
          }
          return true;
        },

      setColumnWidths:
        (columnListPos, widths) =>
        ({ state, dispatch }) => {
          const listNode = state.doc.nodeAt(columnListPos);
          if (!listNode || listNode.type.name !== 'columnList') return false;
          if (widths.length !== listNode.childCount) return false;

          const tr = state.tr;
          let offset = columnListPos + 1;
          for (let i = 0; i < listNode.childCount; i += 1) {
            const col = listNode.child(i);
            const nextWidth = Math.max(15, Math.min(85, Number(widths[i]!.toFixed(2))));
            tr.setNodeMarkup(offset, undefined, { ...col.attrs, width: nextWidth });
            offset += col.nodeSize;
          }
          if (dispatch) {
            dispatch(tr);
          }
          return true;
        },

      removeColumnAt:
        (columnListPos, columnIndex) =>
        ({ state, dispatch }) => {
          const listNode = state.doc.nodeAt(columnListPos);
          if (!listNode || listNode.type.name !== 'columnList') return false;
          if (columnIndex < 0 || columnIndex >= listNode.childCount) return false;

          const remaining: ProseMirrorNode[] = [];
          for (let i = 0; i < listNode.childCount; i += 1) {
            if (i !== columnIndex) {
              remaining.push(listNode.child(i));
            }
          }

          if (dispatch) {
            const tr = state.tr;
            if (remaining.length <= 1) {
              // Unwrap single remaining column back into normal top-level blocks
              const unwrapped = remaining[0] ? remaining[0].content : Fragment.empty;
              tr.replaceWith(columnListPos, columnListPos + listNode.nodeSize, unwrapped);
            } else {
              const eqWidth = Number((100 / remaining.length).toFixed(2));
              const resized = remaining.map((col) =>
                col.type.create({ ...col.attrs, width: eqWidth }, col.content),
              );
              const nextList = listNode.type.create(listNode.attrs, resized);
              tr.replaceWith(columnListPos, columnListPos + listNode.nodeSize, nextList);
            }
            dispatch(tr.scrollIntoView());
          }
          return true;
        },
    };
  },
});
