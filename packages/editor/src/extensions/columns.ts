import { mergeAttributes, Node } from '@tiptap/core';
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createUuidV7 } from '@yesson/contracts';
import { findTopLevelBlockById } from './drag-handle.js';

export type ColumnSplitSide = 'left' | 'right';

export interface ColumnAttributes {
  width: number;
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
 * Individual column inside a `columnList`, storing percentage `width` (SDD-01 §2.4).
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
            style: `flex: 0 0 ${safeWidth}%; max-width: ${safeWidth}%;`,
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
 * columns with percentage width ratios and responsive mobile stacking (SDD-01 §2.4).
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
          const uniqueSources = new Set(sourceBlockIds);
          if (uniqueSources.size === 0 || uniqueSources.has(targetBlockId)) {
            return false;
          }

          const columnListType = state.schema.nodes['columnList'];
          const columnType = state.schema.nodes['column'];
          if (!columnListType || !columnType) return false;

          const target = findTopLevelBlockById(state, targetBlockId);
          if (!target) return false;

          const movingLocations: Array<{ pos: number; size: number; node: ProseMirrorNode }> = [];
          let pos = 0;
          for (let i = 0; i < state.doc.childCount; i += 1) {
            const child = state.doc.child(i);
            const id = child.attrs['blockId'] as string | undefined;
            if (id && uniqueSources.has(id)) {
              movingLocations.push({ pos, size: child.nodeSize, node: child });
            }
            pos += child.nodeSize;
          }
          if (movingLocations.length === 0) return false;

          const targetNode = state.doc.child(target.index);
          const draggedNodes = movingLocations.map((m) => m.node);

          // Build the resulting ColumnList node:
          // - If target is already a columnList, append/prepend a new column and rebalance widths.
          // - Otherwise wrap target + dragged block(s) into a fresh 2-column ColumnList.
          let replacement: ProseMirrorNode;
          if (targetNode.type.name === 'columnList') {
            const existingCols: ProseMirrorNode[] = [];
            targetNode.forEach((col) => existingCols.push(col));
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
            replacement = columnListType.create({ ...targetNode.attrs }, orderedCols);
          } else {
            const leftCol = columnType.create(
              { blockId: createUuidV7(), width: 50 },
              side === 'left' ? Fragment.fromArray(draggedNodes) : Fragment.from(targetNode),
            );
            const rightCol = columnType.create(
              { blockId: createUuidV7(), width: 50 },
              side === 'left' ? Fragment.from(targetNode) : Fragment.fromArray(draggedNodes),
            );
            replacement = columnListType.create({ blockId: createUuidV7() }, [leftCol, rightCol]);
          }

          if (dispatch) {
            const tr = state.tr;
            // Remove dragged blocks from back to front first
            for (let i = movingLocations.length - 1; i >= 0; i -= 1) {
              const loc = movingLocations[i]!;
              tr.delete(loc.pos, loc.pos + loc.size);
            }
            const mappedTargetFrom = tr.mapping.map(target.pos);
            const mappedTargetTo = tr.mapping.map(target.pos + target.size);
            tr.replaceWith(mappedTargetFrom, mappedTargetTo, replacement);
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
