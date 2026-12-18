import {
  type ColumnDef,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { PropertyOptionColor, SummaryCalculation } from '@yesson/contracts';
import { ChevronDown, ChevronRight, Plus, Sigma } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { WorkspacePerson } from '../../../types/inbox';
import { buildSubItemTree, type FlattenedHierarchyRow } from '../hierarchy';
import { PropertyEditor } from '../PropertyEditor';
import { computeColumnCalculation } from '../query-client';
import {
  CALCULATION_LABELS,
  type ClientCollection,
  type ClientCollectionView,
  type ClientPropertyDef,
  type EvaluatedRow,
} from '../types';

export interface TableViewProps {
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  visibleProperties: readonly ClientPropertyDef[];
  people: readonly WorkspacePerson[];
  onUpdateRow: (
    rowId: string,
    patch: { title?: string; properties?: Record<string, unknown> },
  ) => void;
  onAddRow: () => void;
  onAddSubItem?: ((parentRowId: string) => void) | undefined;
  onAddPropertyQuick: () => void;
  onAddSelectOption: (
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string } | null;
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onOpenRow: (rowId: string) => void;
  onEditFormula: (property: ClientPropertyDef) => void;
}

function getCalculationsForProperty(prop: ClientPropertyDef): Array<SummaryCalculation | 'none'> {
  const base: Array<SummaryCalculation | 'none'> = [
    'none',
    'count_all',
    'count_values',
    'count_unique',
    'count_empty',
    'count_not_empty',
    'percent_empty',
    'percent_not_empty',
  ];
  if (prop.type === 'number' || prop.type === 'formula') {
    return [...base, 'sum', 'average', 'median', 'min', 'max', 'range'];
  }
  if (prop.type === 'checkbox') {
    return [...base, 'checked', 'unchecked', 'percent_checked'];
  }
  if (prop.type === 'date' || prop.type === 'created_time' || prop.type === 'last_edited_time') {
    return [...base, 'earliest_date', 'latest_date', 'date_range'];
  }
  return base;
}

export function TableView({
  collection,
  allCollections,
  view,
  rows,
  visibleProperties,
  people,
  onUpdateRow,
  onAddRow,
  onAddSubItem,
  onAddPropertyQuick,
  onAddSelectOption,
  onUpdateView,
  onOpenRow,
  onEditFormula,
}: TableViewProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [focusedCell, setFocusedCell] = useState<{ row: number; col: number } | null>(null);
  const [draggingColId, setDraggingColId] = useState<string | null>(null);
  const [collapsedParentIds, setCollapsedParentIds] = useState<Set<string>>(() => new Set());

  const subItemsEnabled = Boolean(collection.subItemsConfig?.enabled);

  const hierarchyRows = useMemo<FlattenedHierarchyRow[]>(() => {
    const expanded = new Set<string>();
    for (const er of rows) {
      if (!collapsedParentIds.has(er.row.id)) expanded.add(er.row.id);
    }
    return buildSubItemTree(rows, collection.subItemsConfig, expanded);
  }, [collapsedParentIds, collection.subItemsConfig, rows]);

  const toggleSubItemExpand = (rowId: string) => {
    setCollapsedParentIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };

  const columns = useMemo<ColumnDef<FlattenedHierarchyRow>[]>(() => {
    return visibleProperties.map((prop) => {
      const savedWidth = view.settings.columnWidths[prop.id];
      const defaultWidth = prop.isPrimary ? 260 : prop.type === 'checkbox' ? 90 : 160;
      return {
        id: prop.id,
        header: prop.name,
        size: savedWidth ?? defaultWidth,
        minSize: 80,
        maxSize: 600,
      };
    });
  }, [view.settings.columnWidths, visibleProperties]);

  const table = useReactTable({
    data: hierarchyRows,
    columns,
    getCoreRowModel: getCoreRowModel(),
    columnResizeMode: 'onChange',
  });

  const tableRows = table.getRowModel().rows;
  const rowHeight = view.settings.wrapCells ? 52 : 36;

  const rowVirtualizer = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
  });

  const virtualItems = rowVirtualizer.getVirtualItems();
  const totalHeight = rowVirtualizer.getTotalSize();

  const handleResizeStart = (propId: string, initialWidth: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const onMove = (ev: MouseEvent) => {
      const nextWidth = Math.max(80, Math.min(600, initialWidth + (ev.clientX - startX)));
      onUpdateView((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          columnWidths: { ...prev.settings.columnWidths, [propId]: Math.round(nextWidth) },
        },
      }));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleDropColumn = (targetPropId: string) => {
    if (!draggingColId || draggingColId === targetPropId) return;
    const ids = visibleProperties.map((p) => p.id);
    const fromIdx = ids.indexOf(draggingColId);
    const toIdx = ids.indexOf(targetPropId);
    if (fromIdx === -1 || toIdx === -1) return;
    const next = [...ids];
    const [moved] = next.splice(fromIdx, 1);
    if (moved) next.splice(toIdx, 0, moved);
    onUpdateView((prev) => ({
      ...prev,
      settings: { ...prev.settings, columnOrder: next },
    }));
    setDraggingColId(null);
  };

  const handleCellKeyDown = (e: React.KeyboardEvent<HTMLDivElement>, rIdx: number, cIdx: number) => {
    // Only navigate when not typing inside an input
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    ) {
      return;
    }
    const maxRow = tableRows.length - 1;
    const maxCol = visibleProperties.length - 1;
    const curRow = focusedCell?.row ?? rIdx;
    const curCol = focusedCell?.col ?? cIdx;
    let next: { row: number; col: number } | null = null;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      next = { row: Math.min(maxRow, curRow + 1), col: curCol };
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      next = { row: Math.max(0, curRow - 1), col: curCol };
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      next = { row: curRow, col: Math.min(maxCol, curCol + 1) };
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      next = { row: curRow, col: Math.max(0, curCol - 1) };
    }
    if (next) {
      setFocusedCell(next);
      const targetEl = scrollContainerRef.current?.querySelector<HTMLElement>(
        `[data-testid="table-cell-${next.row}-${next.col}"]`,
      );
      targetEl?.focus();
    }
  };

  const totalTableWidth =
    visibleProperties.reduce((acc, p) => {
      const w = view.settings.columnWidths[p.id] ?? (p.isPrimary ? 240 : p.type === 'checkbox' ? 90 : 160);
      return acc + w;
    }, 0) + 44;

  return (
    <div data-testid="db-table-view" className="flex flex-col">
      <div
        ref={scrollContainerRef}
        data-testid="db-table-scroll-container"
        className="max-h-[520px] overflow-auto"
      >
        <div style={{ minWidth: totalTableWidth }}>
          {/* Sticky Header Row */}
          <div className="sticky top-0 z-20 flex border-b border-neutral-200 bg-neutral-50 text-xs font-medium text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
            {visibleProperties.map((prop, colIdx) => {
              const width =
                view.settings.columnWidths[prop.id] ??
                (prop.isPrimary ? 240 : prop.type === 'checkbox' ? 90 : 160);
              const isStickyTitle = prop.isPrimary || colIdx === 0;
              return (
                <div
                  key={prop.id}
                  draggable={!prop.isPrimary}
                  onDragStart={() => setDraggingColId(prop.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDropColumn(prop.id)}
                  data-testid={`table-header-${prop.id}`}
                  style={{ width, minWidth: width, maxWidth: width }}
                  className={`relative flex shrink-0 items-center justify-between border-r border-neutral-200 px-2.5 py-2 select-none dark:border-neutral-800 ${
                    isStickyTitle
                      ? 'sticky left-0 z-30 bg-neutral-50 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)] dark:bg-neutral-900'
                      : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (prop.type === 'formula') onEditFormula(prop);
                    }}
                    className="flex min-w-0 items-center gap-1 truncate text-left hover:text-neutral-900 dark:hover:text-neutral-100"
                  >
                    {prop.type === 'formula' && <Sigma className="h-3 w-3 shrink-0 text-purple-500" />}
                    <span className="truncate">{prop.name}</span>
                  </button>
                  <div
                    data-testid={`col-resize-${prop.id}`}
                    onMouseDown={(e) => handleResizeStart(prop.id, width, e)}
                    title="Drag to resize column"
                    className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-blue-500/60"
                  />
                </div>
              );
            })}
            {!collection.isLocked && (
              <button
                type="button"
                data-testid="table-add-property-btn"
                onClick={onAddPropertyQuick}
                title="Add property"
                className="flex w-11 shrink-0 items-center justify-center text-neutral-400 hover:bg-neutral-100 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Virtualized Rows Container */}
          {tableRows.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-neutral-400">
              No matching rows. Click &ldquo;+ New&rdquo; to add a row or adjust your filters.
            </div>
          ) : (
            <div style={{ height: totalHeight, position: 'relative' }}>
              {virtualItems.map((virtualRow) => {
                const row = tableRows[virtualRow.index]!;
                const hRow = row.original;
                const evalRow = hRow.evalRow;
                return (
                  <div
                    key={evalRow.row.id}
                    data-testid={`table-row-${evalRow.row.id}`}
                    data-row-index={virtualRow.index}
                    data-depth={hRow.depth}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${virtualRow.start}px)`,
                      minHeight: rowHeight,
                    }}
                    className="group/row flex border-b border-neutral-100 bg-white hover:bg-neutral-50/80 dark:border-neutral-800/80 dark:bg-neutral-950 dark:hover:bg-neutral-900/60"
                  >
                    {row.getVisibleCells().map((cell, colIdx) => {
                      const prop = visibleProperties[colIdx]!;
                      const width =
                        view.settings.columnWidths[prop.id] ??
                        (prop.isPrimary ? 260 : prop.type === 'checkbox' ? 90 : 160);
                      const isStickyTitle = prop.isPrimary || colIdx === 0;
                      const isFocused =
                        focusedCell?.row === virtualRow.index && focusedCell?.col === colIdx;
                      return (
                        <div
                          key={cell.id}
                          tabIndex={0}
                          data-testid={`table-cell-${virtualRow.index}-${colIdx}`}
                          data-focused={isFocused ? 'true' : 'false'}
                          onFocus={() => setFocusedCell({ row: virtualRow.index, col: colIdx })}
                          onClick={() => setFocusedCell({ row: virtualRow.index, col: colIdx })}
                          onKeyDown={(e) => handleCellKeyDown(e, virtualRow.index, colIdx)}
                          style={{ width, minWidth: width, maxWidth: width }}
                          className={`flex shrink-0 items-center border-r border-neutral-100 px-2.5 py-1.5 outline-none dark:border-neutral-800/80 ${
                            isStickyTitle
                              ? 'sticky left-0 z-10 bg-white shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)] dark:bg-neutral-950'
                              : ''
                          } ${isFocused ? 'ring-2 ring-inset ring-blue-500/70' : ''}`}
                        >
                          {isStickyTitle && subItemsEnabled && (
                            <div
                              style={{ paddingLeft: hRow.depth * 20 }}
                              className="mr-1 flex shrink-0 items-center gap-0.5"
                            >
                              {hRow.hasChildren ? (
                                <button
                                  type="button"
                                  data-testid={`subitem-toggle-${evalRow.row.id}`}
                                  aria-label={hRow.isExpanded ? 'Collapse sub-items' : 'Expand sub-items'}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleSubItemExpand(evalRow.row.id);
                                  }}
                                  className="rounded p-0.5 text-neutral-400 hover:bg-neutral-200 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                                >
                                  {hRow.isExpanded ? (
                                    <ChevronDown className="h-3 w-3" />
                                  ) : (
                                    <ChevronRight className="h-3 w-3" />
                                  )}
                                </button>
                              ) : (
                                <span className="inline-block w-4" />
                              )}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            {prop && (
                              <PropertyEditor
                                collection={collection}
                                allCollections={allCollections}
                                evalRow={evalRow}
                                property={prop}
                                people={people}
                                wrap={view.settings.wrapCells}
                                onUpdateRow={(patch) => onUpdateRow(evalRow.row.id, patch)}
                                onAddSelectOption={onAddSelectOption}
                                onOpenRow={
                                  prop.isPrimary ? () => onOpenRow(evalRow.row.id) : undefined
                                }
                                onEditFormula={onEditFormula}
                              />
                            )}
                          </div>
                          {isStickyTitle && subItemsEnabled && onAddSubItem && (
                            <button
                              type="button"
                              data-testid={`add-subitem-btn-${evalRow.row.id}`}
                              title="Add sub-item"
                              onClick={(e) => {
                                e.stopPropagation();
                                setCollapsedParentIds((prev) => {
                                  if (!prev.has(evalRow.row.id)) return prev;
                                  const next = new Set(prev);
                                  next.delete(evalRow.row.id);
                                  return next;
                                });
                                onAddSubItem(evalRow.row.id);
                              }}
                              className="ml-1 shrink-0 rounded p-0.5 text-neutral-400 opacity-0 transition hover:bg-neutral-200 hover:text-neutral-800 group-hover/row:opacity-100 focus:opacity-100 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                    <div className="w-11 shrink-0" />
                  </div>
                );
              })}
            </div>
          )}

          {/* Inline + New Row Button */}
          <button
            type="button"
            data-testid="table-new-row-btn"
            onClick={onAddRow}
            className="flex w-full items-center gap-1.5 border-b border-neutral-100 px-3 py-2 text-left text-xs text-neutral-500 hover:bg-neutral-50 hover:text-neutral-800 dark:border-neutral-800/80 dark:hover:bg-neutral-900 dark:hover:text-neutral-200"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New</span>
          </button>

          {/* Footer Calculation Row */}
          <div
            data-testid="table-footer-calculations"
            className="flex border-t border-neutral-200 bg-neutral-50/70 text-[11px] text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900/70"
          >
            {visibleProperties.map((prop, colIdx) => {
              const width =
                view.settings.columnWidths[prop.id] ??
                (prop.isPrimary ? 240 : prop.type === 'checkbox' ? 90 : 160);
              const isStickyTitle = prop.isPrimary || colIdx === 0;
              const activeCalc = view.settings.columnCalculations[prop.id] ?? 'none';
              const calcResult = computeColumnCalculation(rows, prop, activeCalc);
              const options = getCalculationsForProperty(prop);

              return (
                <div
                  key={prop.id}
                  style={{ width, minWidth: width, maxWidth: width }}
                  className={`flex shrink-0 items-center justify-between gap-1 border-r border-neutral-200/70 px-2 py-1.5 dark:border-neutral-800 ${
                    isStickyTitle ? 'sticky left-0 z-10 bg-neutral-50 dark:bg-neutral-900' : ''
                  }`}
                >
                  <select
                    data-testid={`footer-calc-select-${prop.id}`}
                    aria-label={`Calculation for ${prop.name}`}
                    value={activeCalc}
                    onChange={(e) =>
                      onUpdateView((prev) => ({
                        ...prev,
                        settings: {
                          ...prev.settings,
                          columnCalculations: {
                            ...prev.settings.columnCalculations,
                            [prop.id]: e.target.value as SummaryCalculation | 'none',
                          },
                        },
                      }))
                    }
                    className="max-w-[92px] cursor-pointer truncate bg-transparent text-[11px] text-neutral-500 hover:text-neutral-900 focus:outline-none dark:hover:text-neutral-100"
                  >
                    {options.map((opt) => (
                      <option key={opt} value={opt} className="bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100">
                        {opt === 'none' ? 'Calculate' : CALCULATION_LABELS[opt]}
                      </option>
                    ))}
                  </select>
                  {activeCalc !== 'none' && (
                    <span
                      data-testid={`footer-calc-value-${prop.id}`}
                      className="font-mono text-xs font-semibold text-neutral-800 dark:text-neutral-100"
                    >
                      {String(calcResult ?? '')}
                    </span>
                  )}
                </div>
              );
            })}
            <div className="w-11 shrink-0" />
          </div>
        </div>
      </div>
    </div>
  );
}
