import { mergeAttributes, Node } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createUuidV7 } from '@yesson/contracts';
import type { NotionBackgroundColor, NotionColorHue } from './notion-color.js';

export interface SimpleTableAttributes {
  hasHeaderRow: boolean;
  hasHeaderColumn: boolean;
  fitToWidth: boolean;
}

export interface SimpleTableCellAttributes {
  backgroundColor: NotionBackgroundColor | null;
  textColor: NotionColorHue | null;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    simpleTable: {
      insertSimpleTable: (options?: { rows?: number; cols?: number }) => ReturnType;
      toggleTableHeaderRow: (tablePos: number) => ReturnType;
      toggleTableHeaderColumn: (tablePos: number) => ReturnType;
      toggleTableFitToWidth: (tablePos: number) => ReturnType;
      addTableRow: (tablePos: number, atIndex?: number) => ReturnType;
      deleteTableRow: (tablePos: number, rowIndex: number) => ReturnType;
      reorderTableRow: (tablePos: number, fromIndex: number, toIndex: number) => ReturnType;
      addTableColumn: (tablePos: number, atIndex?: number) => ReturnType;
      deleteTableColumn: (tablePos: number, colIndex: number) => ReturnType;
      reorderTableColumn: (tablePos: number, fromIndex: number, toIndex: number) => ReturnType;
      setTableCellColor: (
        cellPos: number,
        options: { backgroundColor?: NotionBackgroundColor | null; textColor?: NotionColorHue | null },
      ) => ReturnType;
    };
  }
}

export const SimpleTableCellNode = Node.create({
  name: 'simpleTableCell',
  content: 'block+',
  isolating: true,
  defining: true,

  addAttributes() {
    return {
      backgroundColor: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-cell-bg'),
        renderHTML: (attrs: Record<string, unknown>) => {
          const val = attrs['backgroundColor'];
          if (typeof val !== 'string' || val === 'default_background' || val.length === 0) {
            return {};
          }
          return { 'data-cell-bg': val, 'data-bg-color': val };
        },
      },
      textColor: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-cell-color'),
        renderHTML: (attrs: Record<string, unknown>) => {
          const val = attrs['textColor'];
          if (typeof val !== 'string' || val === 'default' || val.length === 0) {
            return {};
          }
          return { 'data-cell-color': val, 'data-text-color': val };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: 'td[data-type="simple-table-cell"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'td',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'simple-table-cell',
        class: 'yesson-table-cell',
      }),
      0,
    ];
  },
});

export const SimpleTableRowNode = Node.create({
  name: 'simpleTableRow',
  content: 'simpleTableCell+',
  defining: true,

  parseHTML() {
    return [{ tag: 'tr[data-type="simple-table-row"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'tr',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'simple-table-row',
        class: 'yesson-table-row',
      }),
      0,
    ];
  },
});

function createEmptyCell(schema: ProseMirrorNode['type']['schema']): ProseMirrorNode {
  const cellType = schema.nodes['simpleTableCell']!;
  const paraType = schema.nodes['paragraph']!;
  return cellType.create({ blockId: createUuidV7() }, [
    paraType.create({ blockId: createUuidV7() }),
  ]);
}

/**
 * Notion-parity Simple Table block (SDD-01 §2.4):
 * Header row & header column toggles, add/delete/reorder rows & columns,
 * per-cell tint colors, and fit-to-page-width toggle.
 */
export const SimpleTableNode = Node.create({
  name: 'simpleTable',
  group: 'block',
  content: 'simpleTableRow+',
  defining: true,

  addAttributes() {
    return {
      hasHeaderRow: {
        default: true,
        parseHTML: (el) => el.getAttribute('data-header-row') !== 'false',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-header-row': String(Boolean(attrs['hasHeaderRow'] ?? true)),
        }),
      },
      hasHeaderColumn: {
        default: false,
        parseHTML: (el) => el.getAttribute('data-header-col') === 'true',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-header-col': String(Boolean(attrs['hasHeaderColumn'] ?? false)),
        }),
      },
      fitToWidth: {
        default: true,
        parseHTML: (el) => el.getAttribute('data-fit-width') !== 'false',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-fit-width': String(Boolean(attrs['fitToWidth'] ?? true)),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'table[data-type="simple-table"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'table',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'simple-table',
        class: 'yesson-simple-table',
      }),
      ['tbody', 0],
    ];
  },

  addCommands() {
    return {
      insertSimpleTable:
        (options = {}) =>
        ({ commands }) => {
          const rows = Math.max(1, Math.min(20, options.rows ?? 3));
          const cols = Math.max(1, Math.min(12, options.cols ?? 3));
          const rowNodes = Array.from({ length: rows }, () => ({
            type: 'simpleTableRow',
            attrs: { blockId: createUuidV7() },
            content: Array.from({ length: cols }, () => ({
              type: 'simpleTableCell',
              attrs: { blockId: createUuidV7() },
              content: [{ type: 'paragraph', attrs: { blockId: createUuidV7() } }],
            })),
          }));
          return commands.insertContent({
            type: 'simpleTable',
            attrs: {
              blockId: createUuidV7(),
              hasHeaderRow: true,
              hasHeaderColumn: false,
              fitToWidth: true,
            },
            content: rowNodes,
          });
        },

      toggleTableHeaderRow:
        (tablePos) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(tablePos);
          if (!node || node.type.name !== 'simpleTable') return false;
          if (dispatch) {
            dispatch(
              state.tr.setNodeMarkup(tablePos, undefined, {
                ...node.attrs,
                hasHeaderRow: !node.attrs['hasHeaderRow'],
              }),
            );
          }
          return true;
        },

      toggleTableHeaderColumn:
        (tablePos) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(tablePos);
          if (!node || node.type.name !== 'simpleTable') return false;
          if (dispatch) {
            dispatch(
              state.tr.setNodeMarkup(tablePos, undefined, {
                ...node.attrs,
                hasHeaderColumn: !node.attrs['hasHeaderColumn'],
              }),
            );
          }
          return true;
        },

      toggleTableFitToWidth:
        (tablePos) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(tablePos);
          if (!node || node.type.name !== 'simpleTable') return false;
          if (dispatch) {
            dispatch(
              state.tr.setNodeMarkup(tablePos, undefined, {
                ...node.attrs,
                fitToWidth: !node.attrs['fitToWidth'],
              }),
            );
          }
          return true;
        },

      addTableRow:
        (tablePos, atIndex) =>
        ({ state, dispatch }) => {
          const tableNode = state.doc.nodeAt(tablePos);
          if (!tableNode || tableNode.type.name !== 'simpleTable') return false;
          const colCount = tableNode.firstChild?.childCount ?? 2;
          const rowType = state.schema.nodes['simpleTableRow']!;
          const newCells = Array.from({ length: colCount }, () => createEmptyCell(state.schema));
          const newRow = rowType.create({ blockId: createUuidV7() }, newCells);

          const rows: ProseMirrorNode[] = [];
          tableNode.forEach((r) => rows.push(r));
          const insertIdx =
            atIndex !== undefined ? Math.max(0, Math.min(rows.length, atIndex)) : rows.length;
          rows.splice(insertIdx, 0, newRow);

          if (dispatch) {
            const nextTable = tableNode.type.create(tableNode.attrs, rows);
            dispatch(state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable));
          }
          return true;
        },

      deleteTableRow:
        (tablePos, rowIndex) =>
        ({ state, dispatch }) => {
          const tableNode = state.doc.nodeAt(tablePos);
          if (!tableNode || tableNode.type.name !== 'simpleTable') return false;
          if (tableNode.childCount <= 1 || rowIndex < 0 || rowIndex >= tableNode.childCount) {
            return false;
          }
          const rows: ProseMirrorNode[] = [];
          for (let i = 0; i < tableNode.childCount; i += 1) {
            if (i !== rowIndex) rows.push(tableNode.child(i));
          }
          if (dispatch) {
            const nextTable = tableNode.type.create(tableNode.attrs, rows);
            dispatch(state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable));
          }
          return true;
        },

      reorderTableRow:
        (tablePos, fromIndex, toIndex) =>
        ({ state, dispatch }) => {
          const tableNode = state.doc.nodeAt(tablePos);
          if (!tableNode || tableNode.type.name !== 'simpleTable') return false;
          if (
            fromIndex === toIndex ||
            fromIndex < 0 ||
            toIndex < 0 ||
            fromIndex >= tableNode.childCount ||
            toIndex >= tableNode.childCount
          ) {
            return false;
          }
          const rows: ProseMirrorNode[] = [];
          tableNode.forEach((r) => rows.push(r));
          const [moved] = rows.splice(fromIndex, 1);
          if (!moved) return false;
          rows.splice(toIndex, 0, moved);
          if (dispatch) {
            const nextTable = tableNode.type.create(tableNode.attrs, rows);
            dispatch(state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable));
          }
          return true;
        },

      addTableColumn:
        (tablePos, atIndex) =>
        ({ state, dispatch }) => {
          const tableNode = state.doc.nodeAt(tablePos);
          if (!tableNode || tableNode.type.name !== 'simpleTable') return false;
          const rows: ProseMirrorNode[] = [];
          tableNode.forEach((row) => {
            const cells: ProseMirrorNode[] = [];
            row.forEach((c) => cells.push(c));
            const insertIdx =
              atIndex !== undefined ? Math.max(0, Math.min(cells.length, atIndex)) : cells.length;
            cells.splice(insertIdx, 0, createEmptyCell(state.schema));
            rows.push(row.type.create(row.attrs, cells));
          });
          if (dispatch) {
            const nextTable = tableNode.type.create(tableNode.attrs, rows);
            dispatch(state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable));
          }
          return true;
        },

      deleteTableColumn:
        (tablePos, colIndex) =>
        ({ state, dispatch }) => {
          const tableNode = state.doc.nodeAt(tablePos);
          if (!tableNode || tableNode.type.name !== 'simpleTable') return false;
          const colCount = tableNode.firstChild?.childCount ?? 0;
          if (colCount <= 1 || colIndex < 0 || colIndex >= colCount) return false;

          const rows: ProseMirrorNode[] = [];
          tableNode.forEach((row) => {
            const cells: ProseMirrorNode[] = [];
            for (let i = 0; i < row.childCount; i += 1) {
              if (i !== colIndex) cells.push(row.child(i));
            }
            rows.push(row.type.create(row.attrs, cells));
          });
          if (dispatch) {
            const nextTable = tableNode.type.create(tableNode.attrs, rows);
            dispatch(state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable));
          }
          return true;
        },

      reorderTableColumn:
        (tablePos, fromIndex, toIndex) =>
        ({ state, dispatch }) => {
          const tableNode = state.doc.nodeAt(tablePos);
          if (!tableNode || tableNode.type.name !== 'simpleTable') return false;
          const colCount = tableNode.firstChild?.childCount ?? 0;
          if (
            fromIndex === toIndex ||
            fromIndex < 0 ||
            toIndex < 0 ||
            fromIndex >= colCount ||
            toIndex >= colCount
          ) {
            return false;
          }
          const rows: ProseMirrorNode[] = [];
          tableNode.forEach((row) => {
            const cells: ProseMirrorNode[] = [];
            row.forEach((c) => cells.push(c));
            const [moved] = cells.splice(fromIndex, 1);
            if (moved) {
              cells.splice(toIndex, 0, moved);
            }
            rows.push(row.type.create(row.attrs, cells));
          });
          if (dispatch) {
            const nextTable = tableNode.type.create(tableNode.attrs, rows);
            dispatch(state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable));
          }
          return true;
        },

      setTableCellColor:
        (cellPos, options) =>
        ({ state, dispatch }) => {
          const cell = state.doc.nodeAt(cellPos);
          if (!cell || cell.type.name !== 'simpleTableCell') return false;
          const nextAttrs: Record<string, unknown> = { ...cell.attrs };
          if (options.backgroundColor !== undefined) {
            nextAttrs['backgroundColor'] =
              options.backgroundColor === 'default_background' ? null : options.backgroundColor;
          }
          if (options.textColor !== undefined) {
            nextAttrs['textColor'] = options.textColor === 'default' ? null : options.textColor;
          }
          if (dispatch) {
            dispatch(state.tr.setNodeMarkup(cellPos, undefined, nextAttrs));
          }
          return true;
        },
    };
  },
});
