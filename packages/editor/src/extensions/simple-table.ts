import { mergeAttributes, Node } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { createUuidV7 } from '@yesson/contracts';
import type { NotionBackgroundColor, NotionColorHue } from './notion-color.js';

export interface SimpleTableAttributes {
  hasHeaderRow: boolean;
  hasHeaderColumn: boolean;
  fitToWidth: boolean;
  colWidths: number[];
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
      duplicateTableRow: (tablePos: number, rowIndex: number) => ReturnType;
      clearTableRow: (tablePos: number, rowIndex: number) => ReturnType;
      reorderTableRow: (tablePos: number, fromIndex: number, toIndex: number) => ReturnType;
      setTableRowColor: (
        tablePos: number,
        rowIndex: number,
        options: {
          backgroundColor?: NotionBackgroundColor | null;
          textColor?: NotionColorHue | null;
        },
      ) => ReturnType;
      addTableColumn: (tablePos: number, atIndex?: number) => ReturnType;
      deleteTableColumn: (tablePos: number, colIndex: number) => ReturnType;
      duplicateTableColumn: (tablePos: number, colIndex: number) => ReturnType;
      clearTableColumn: (tablePos: number, colIndex: number) => ReturnType;
      reorderTableColumn: (tablePos: number, fromIndex: number, toIndex: number) => ReturnType;
      setTableColumnColor: (
        tablePos: number,
        colIndex: number,
        options: {
          backgroundColor?: NotionBackgroundColor | null;
          textColor?: NotionColorHue | null;
        },
      ) => ReturnType;
      setTableColumnWidth: (tablePos: number, colIndex: number, widthPx: number) => ReturnType;
      setTableCellColor: (
        cellPos: number,
        options: {
          backgroundColor?: NotionBackgroundColor | null;
          textColor?: NotionColorHue | null;
        },
      ) => ReturnType;
    };
  }
}

function parseColWidths(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((v) => Number(v))
      .filter((v) => Number.isFinite(v) && v >= 60 && v <= 1200)
      .map((v) => Math.round(v));
  } catch {
    return [];
  }
}

function cloneCellWithFreshIds(cell: ProseMirrorNode): ProseMirrorNode {
  const children: ProseMirrorNode[] = [];
  cell.forEach((child) => {
    const nextAttrs =
      'blockId' in child.attrs ? { ...child.attrs, blockId: createUuidV7() } : child.attrs;
    children.push(child.type.create(nextAttrs, child.content, child.marks));
  });
  return cell.type.create({ ...cell.attrs, blockId: createUuidV7() }, children, cell.marks);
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

function getCellTextPos(
  tablePos: number,
  tableNode: ProseMirrorNode,
  rowIndex: number,
  colIndex: number,
): number | null {
  if (rowIndex < 0 || rowIndex >= tableNode.childCount) return null;
  let pos = tablePos + 1;
  for (let r = 0; r < tableNode.childCount; r += 1) {
    const row = tableNode.child(r);
    if (r === rowIndex) {
      if (colIndex < 0 || colIndex >= row.childCount) return null;
      let cellPos = pos + 1;
      for (let c = 0; c < row.childCount; c += 1) {
        const cell = row.child(c);
        if (c === colIndex) {
          // Focus inside first textblock of the cell
          return cellPos + 2;
        }
        cellPos += cell.nodeSize;
      }
      return null;
    }
    pos += row.nodeSize;
  }
  return null;
}

/**
 * Notion-parity Simple Table block (SDD-01 §2.4, P-M07-03):
 * - Full `Tab` / `Shift+Tab` keyboard cell navigation (auto-adds row on `Tab` from last cell)
 * - Interactive NodeView with portal overlay for hover bottom `+` row bar, hover right `+`
 *   column bar, per-row/per-column `⋮⋮` pill menus, and hover column width resize.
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
      colWidths: {
        default: [] as number[],
        parseHTML: (el) => parseColWidths(el.getAttribute('data-col-widths')),
        renderHTML: (attrs: Record<string, unknown>) => {
          const widths = Array.isArray(attrs['colWidths']) ? attrs['colWidths'] : [];
          return widths.length > 0 ? { 'data-col-widths': JSON.stringify(widths) } : {};
        },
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

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      dom.className = 'yesson-simple-table-wrap';
      const fallbackPortalId = `table:${String(node.attrs['blockId'] || createUuidV7())}`;
      dom.setAttribute('data-table-portal-id', fallbackPortalId);

      const scrollWrap = document.createElement('div');
      scrollWrap.className = 'yesson-simple-table-scroll';

      const table = document.createElement('table');
      table.setAttribute('data-type', 'simple-table');
      table.className = 'yesson-simple-table';

      const colgroup = document.createElement('colgroup');
      const tbody = document.createElement('tbody');

      table.appendChild(colgroup);
      table.appendChild(tbody);
      scrollWrap.appendChild(table);

      const overlay = document.createElement('div');
      overlay.className = 'yesson-simple-table-overlay';
      overlay.contentEditable = 'false';

      dom.appendChild(scrollWrap);
      dom.appendChild(overlay);

      let lastColSignature = '';

      const syncDom = (n: ProseMirrorNode) => {
        const blockId = n.attrs['blockId'] as string | null | undefined;
        if (blockId) {
          dom.setAttribute('data-block-id', blockId);
          dom.setAttribute('data-table-portal-id', `table:${blockId}`);
        }
        const headerRow = Boolean(n.attrs['hasHeaderRow'] ?? true);
        const headerCol = Boolean(n.attrs['hasHeaderColumn'] ?? false);
        const fitToWidth = Boolean(n.attrs['fitToWidth'] ?? true);
        const colWidths = Array.isArray(n.attrs['colWidths'])
          ? (n.attrs['colWidths'] as number[])
          : [];

        table.setAttribute('data-header-row', String(headerRow));
        table.setAttribute('data-header-col', String(headerCol));
        table.setAttribute('data-fit-width', String(fitToWidth));
        if (colWidths.length > 0) {
          table.setAttribute('data-col-widths', JSON.stringify(colWidths));
        } else {
          table.removeAttribute('data-col-widths');
        }

        const colCount = n.firstChild?.childCount ?? 0;
        const sig = `${colCount}:${colWidths.join(',')}:${fitToWidth}`;
        if (sig !== lastColSignature) {
          lastColSignature = sig;
          colgroup.innerHTML = '';
          for (let c = 0; c < colCount; c += 1) {
            const colEl = document.createElement('col');
            const w = colWidths[c];
            if (typeof w === 'number' && Number.isFinite(w) && w >= 60) {
              colEl.style.width = `${Math.round(w)}px`;
            }
            colgroup.appendChild(colEl);
          }
        }
      };

      syncDom(node);

      return {
        dom,
        contentDOM: tbody,
        update(updatedNode) {
          if (updatedNode.type.name !== 'simpleTable') return false;
          syncDom(updatedNode);
          return true;
        },
        ignoreMutation(mutation) {
          if (mutation.target === overlay || overlay.contains(mutation.target)) {
            return true;
          }
          if (mutation.target === colgroup || colgroup.contains(mutation.target)) {
            return true;
          }
          if (
            mutation.type === 'attributes' &&
            (mutation.target === dom || mutation.target === table)
          ) {
            return true;
          }
          return false;
        },
      };
    };
  },

  addKeyboardShortcuts() {
    const navigateCell = (direction: 1 | -1): boolean => {
      const { state, view } = this.editor;
      const { $from } = state.selection;
      if ($from.parent.type.name === 'codeBlock') {
        return false;
      }
      let cellDepth = -1;
      let rowDepth = -1;
      let tableDepth = -1;
      for (let d = $from.depth; d >= 1; d -= 1) {
        const name = $from.node(d).type.name;
        if (name === 'simpleTableCell' && cellDepth === -1) cellDepth = d;
        else if (name === 'simpleTableRow' && rowDepth === -1) rowDepth = d;
        else if (name === 'simpleTable' && tableDepth === -1) {
          tableDepth = d;
          break;
        }
      }
      if (cellDepth === -1 || rowDepth === -1 || tableDepth === -1) {
        return false;
      }

      const tableNode = $from.node(tableDepth);
      const tablePos = $from.before(tableDepth);
      const rowIndex = $from.index(tableDepth);
      const colIndex = $from.index(rowDepth);
      const rowCount = tableNode.childCount;
      const colCount = tableNode.child(rowIndex).childCount;

      let nextRow = rowIndex;
      let nextCol = colIndex + direction;
      if (nextCol >= colCount) {
        nextCol = 0;
        nextRow += 1;
      } else if (nextCol < 0) {
        nextRow -= 1;
        if (nextRow >= 0) {
          nextCol = tableNode.child(nextRow).childCount - 1;
        }
      }

      if (nextRow >= rowCount) {
        // Auto-add a new row when pressing Tab in the last cell of the last row
        const added = this.editor.commands.addTableRow(tablePos);
        if (!added) return true;
        const updatedTable = this.editor.state.doc.nodeAt(tablePos);
        if (updatedTable && updatedTable.type.name === 'simpleTable') {
          const targetPos = getCellTextPos(tablePos, updatedTable, rowCount, 0);
          if (targetPos !== null) {
            const tr = this.editor.state.tr.setSelection(
              TextSelection.create(
                this.editor.state.doc,
                Math.min(targetPos, this.editor.state.doc.content.size),
              ),
            );
            this.editor.view.dispatch(tr.scrollIntoView());
          }
        }
        return true;
      }

      if (nextRow < 0) {
        // Stay cleanly at start of first cell
        return true;
      }

      const targetPos = getCellTextPos(tablePos, tableNode, nextRow, nextCol);
      if (targetPos !== null) {
        const tr = state.tr.setSelection(
          TextSelection.create(state.doc, Math.min(targetPos, state.doc.content.size)),
        );
        view.dispatch(tr.scrollIntoView());
      }
      return true;
    };

    return {
      Tab: () => navigateCell(1),
      'Shift-Tab': () => navigateCell(-1),
    };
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
              colWidths: [],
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

      duplicateTableRow:
        (tablePos, rowIndex) =>
        ({ state, dispatch }) => {
          const tableNode = state.doc.nodeAt(tablePos);
          if (!tableNode || tableNode.type.name !== 'simpleTable') return false;
          if (rowIndex < 0 || rowIndex >= tableNode.childCount) return false;
          const sourceRow = tableNode.child(rowIndex);
          const clonedCells: ProseMirrorNode[] = [];
          sourceRow.forEach((cell) => clonedCells.push(cloneCellWithFreshIds(cell)));
          const duplicatedRow = sourceRow.type.create({ blockId: createUuidV7() }, clonedCells);

          const rows: ProseMirrorNode[] = [];
          tableNode.forEach((r) => rows.push(r));
          rows.splice(rowIndex + 1, 0, duplicatedRow);

          if (dispatch) {
            const nextTable = tableNode.type.create(tableNode.attrs, rows);
            dispatch(state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable));
          }
          return true;
        },

      clearTableRow:
        (tablePos, rowIndex) =>
        ({ state, dispatch }) => {
          const tableNode = state.doc.nodeAt(tablePos);
          if (!tableNode || tableNode.type.name !== 'simpleTable') return false;
          if (rowIndex < 0 || rowIndex >= tableNode.childCount) return false;

          const rows: ProseMirrorNode[] = [];
          for (let i = 0; i < tableNode.childCount; i += 1) {
            const row = tableNode.child(i);
            if (i === rowIndex) {
              const clearedCells = Array.from({ length: row.childCount }, (_, cIdx) => {
                const existingCell = row.child(cIdx);
                const paraType = state.schema.nodes['paragraph']!;
                return existingCell.type.create(existingCell.attrs, [
                  paraType.create({ blockId: createUuidV7() }),
                ]);
              });
              rows.push(row.type.create(row.attrs, clearedCells));
            } else {
              rows.push(row);
            }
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

      setTableRowColor:
        (tablePos, rowIndex, options) =>
        ({ state, dispatch }) => {
          const tableNode = state.doc.nodeAt(tablePos);
          if (!tableNode || tableNode.type.name !== 'simpleTable') return false;
          if (rowIndex < 0 || rowIndex >= tableNode.childCount) return false;
          const rows: ProseMirrorNode[] = [];
          for (let i = 0; i < tableNode.childCount; i += 1) {
            const row = tableNode.child(i);
            if (i === rowIndex) {
              const nextCells: ProseMirrorNode[] = [];
              row.forEach((cell) => {
                const nextAttrs: Record<string, unknown> = { ...cell.attrs };
                if (options.backgroundColor !== undefined) {
                  nextAttrs['backgroundColor'] =
                    options.backgroundColor === 'default_background'
                      ? null
                      : options.backgroundColor;
                }
                if (options.textColor !== undefined) {
                  nextAttrs['textColor'] =
                    options.textColor === 'default' ? null : options.textColor;
                }
                nextCells.push(cell.type.create(nextAttrs, cell.content, cell.marks));
              });
              rows.push(row.type.create(row.attrs, nextCells));
            } else {
              rows.push(row);
            }
          }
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
          const existingWidths = Array.isArray(tableNode.attrs['colWidths'])
            ? [...(tableNode.attrs['colWidths'] as number[])]
            : [];
          const colCount = tableNode.firstChild?.childCount ?? 0;
          const insertIdx =
            atIndex !== undefined ? Math.max(0, Math.min(colCount, atIndex)) : colCount;
          if (existingWidths.length > 0) {
            existingWidths.splice(insertIdx, 0, 180);
          }

          const rows: ProseMirrorNode[] = [];
          tableNode.forEach((row) => {
            const cells: ProseMirrorNode[] = [];
            row.forEach((c) => cells.push(c));
            cells.splice(insertIdx, 0, createEmptyCell(state.schema));
            rows.push(row.type.create(row.attrs, cells));
          });
          if (dispatch) {
            const nextTable = tableNode.type.create(
              { ...tableNode.attrs, colWidths: existingWidths },
              rows,
            );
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

          const existingWidths = Array.isArray(tableNode.attrs['colWidths'])
            ? [...(tableNode.attrs['colWidths'] as number[])]
            : [];
          if (colIndex < existingWidths.length) {
            existingWidths.splice(colIndex, 1);
          }

          const rows: ProseMirrorNode[] = [];
          tableNode.forEach((row) => {
            const cells: ProseMirrorNode[] = [];
            for (let i = 0; i < row.childCount; i += 1) {
              if (i !== colIndex) cells.push(row.child(i));
            }
            rows.push(row.type.create(row.attrs, cells));
          });
          if (dispatch) {
            const nextTable = tableNode.type.create(
              { ...tableNode.attrs, colWidths: existingWidths },
              rows,
            );
            dispatch(state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable));
          }
          return true;
        },

      duplicateTableColumn:
        (tablePos, colIndex) =>
        ({ state, dispatch }) => {
          const tableNode = state.doc.nodeAt(tablePos);
          if (!tableNode || tableNode.type.name !== 'simpleTable') return false;
          const colCount = tableNode.firstChild?.childCount ?? 0;
          if (colIndex < 0 || colIndex >= colCount) return false;

          const existingWidths = Array.isArray(tableNode.attrs['colWidths'])
            ? [...(tableNode.attrs['colWidths'] as number[])]
            : [];
          if (colIndex < existingWidths.length) {
            existingWidths.splice(colIndex + 1, 0, existingWidths[colIndex]!);
          }

          const rows: ProseMirrorNode[] = [];
          tableNode.forEach((row) => {
            const cells: ProseMirrorNode[] = [];
            row.forEach((c) => cells.push(c));
            const targetCell = cells[colIndex];
            if (targetCell) {
              cells.splice(colIndex + 1, 0, cloneCellWithFreshIds(targetCell));
            }
            rows.push(row.type.create(row.attrs, cells));
          });
          if (dispatch) {
            const nextTable = tableNode.type.create(
              { ...tableNode.attrs, colWidths: existingWidths },
              rows,
            );
            dispatch(state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable));
          }
          return true;
        },

      clearTableColumn:
        (tablePos, colIndex) =>
        ({ state, dispatch }) => {
          const tableNode = state.doc.nodeAt(tablePos);
          if (!tableNode || tableNode.type.name !== 'simpleTable') return false;
          const colCount = tableNode.firstChild?.childCount ?? 0;
          if (colIndex < 0 || colIndex >= colCount) return false;
          const paraType = state.schema.nodes['paragraph']!;

          const rows: ProseMirrorNode[] = [];
          tableNode.forEach((row) => {
            const cells: ProseMirrorNode[] = [];
            for (let i = 0; i < row.childCount; i += 1) {
              const cell = row.child(i);
              if (i === colIndex) {
                cells.push(
                  cell.type.create(cell.attrs, [paraType.create({ blockId: createUuidV7() })]),
                );
              } else {
                cells.push(cell);
              }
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
          const existingWidths = Array.isArray(tableNode.attrs['colWidths'])
            ? [...(tableNode.attrs['colWidths'] as number[])]
            : [];
          if (existingWidths.length >= colCount) {
            const [movedW] = existingWidths.splice(fromIndex, 1);
            if (movedW !== undefined) existingWidths.splice(toIndex, 0, movedW);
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
            const nextTable = tableNode.type.create(
              { ...tableNode.attrs, colWidths: existingWidths },
              rows,
            );
            dispatch(state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable));
          }
          return true;
        },

      setTableColumnColor:
        (tablePos, colIndex, options) =>
        ({ state, dispatch }) => {
          const tableNode = state.doc.nodeAt(tablePos);
          if (!tableNode || tableNode.type.name !== 'simpleTable') return false;
          const colCount = tableNode.firstChild?.childCount ?? 0;
          if (colIndex < 0 || colIndex >= colCount) return false;

          const rows: ProseMirrorNode[] = [];
          tableNode.forEach((row) => {
            const cells: ProseMirrorNode[] = [];
            for (let i = 0; i < row.childCount; i += 1) {
              const cell = row.child(i);
              if (i === colIndex) {
                const nextAttrs: Record<string, unknown> = { ...cell.attrs };
                if (options.backgroundColor !== undefined) {
                  nextAttrs['backgroundColor'] =
                    options.backgroundColor === 'default_background'
                      ? null
                      : options.backgroundColor;
                }
                if (options.textColor !== undefined) {
                  nextAttrs['textColor'] =
                    options.textColor === 'default' ? null : options.textColor;
                }
                cells.push(cell.type.create(nextAttrs, cell.content, cell.marks));
              } else {
                cells.push(cell);
              }
            }
            rows.push(row.type.create(row.attrs, cells));
          });
          if (dispatch) {
            const nextTable = tableNode.type.create(tableNode.attrs, rows);
            dispatch(state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable));
          }
          return true;
        },

      setTableColumnWidth:
        (tablePos, colIndex, widthPx) =>
        ({ state, dispatch }) => {
          const tableNode = state.doc.nodeAt(tablePos);
          if (!tableNode || tableNode.type.name !== 'simpleTable') return false;
          const colCount = tableNode.firstChild?.childCount ?? 0;
          if (colIndex < 0 || colIndex >= colCount) return false;
          const clamped = Math.max(80, Math.min(800, Math.round(widthPx)));
          const existing = Array.isArray(tableNode.attrs['colWidths'])
            ? [...(tableNode.attrs['colWidths'] as number[])]
            : [];
          while (existing.length < colCount) {
            existing.push(180);
          }
          existing[colIndex] = clamped;
          if (dispatch) {
            dispatch(
              state.tr.setNodeMarkup(tablePos, undefined, {
                ...tableNode.attrs,
                colWidths: existing,
                fitToWidth: false,
              }),
            );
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
