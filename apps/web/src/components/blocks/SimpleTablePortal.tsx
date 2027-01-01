import { type Editor, NOTION_COLOR_PALETTE, type NotionBackgroundColor } from '@yesson/editor';
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  Tooltip,
} from '@yesson/ui';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CopyPlus,
  Eraser,
  GripHorizontal,
  GripVertical,
  Maximize2,
  Palette,
  Plus,
  Table2,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { findBlockPosById, useBlockPortalHosts } from './useBlockPortals';
import { useI18n } from '../../lib/i18n/I18nProvider';

interface SingleTableOverlayProps {
  editor: Editor;
  blockId: string;
  wrapEl: HTMLElement;
  overlaySlot: HTMLElement;
}

interface RowColMetrics {
  rows: Array<{ top: number; height: number }>;
  cols: Array<{ left: number; width: number }>;
  tableHeight: number;
  tableWidth: number;
}

function SingleTableOverlay({ editor, blockId, wrapEl, overlaySlot }: SingleTableOverlayProps) {
  const { t } = useI18n();
  const [hoveredRow, setHoveredRow] = useState<number | null>(null);
  const [hoveredCol, setHoveredCol] = useState<number | null>(null);
  const [rowMenuIdx, setRowMenuIdx] = useState<number | null>(null);
  const [colMenuIdx, setColMenuIdx] = useState<number | null>(null);
  const [metrics, setMetrics] = useState<RowColMetrics>({
    rows: [],
    cols: [],
    tableHeight: 0,
    tableWidth: 0,
  });

  const rowAnchorRef = useRef<HTMLButtonElement | null>(null);
  const colAnchorRef = useRef<HTMLButtonElement | null>(null);
  const rafMeasureRef = useRef<number | null>(null);

  const loc = findBlockPosById(editor, 'simpleTable', blockId);
  const rowCount = loc?.node.childCount ?? 0;
  const colCount = loc?.node.firstChild?.childCount ?? 0;
  const hasHeaderRow = Boolean(loc?.node.attrs['hasHeaderRow'] ?? true);
  const hasHeaderCol = Boolean(loc?.node.attrs['hasHeaderColumn'] ?? false);
  const fitToWidth = Boolean(loc?.node.attrs['fitToWidth'] ?? true);

  const measureGeometry = useCallback(() => {
    const tableEl = wrapEl.querySelector<HTMLTableElement>('table[data-type="simple-table"]');
    if (!tableEl) return;
    const wrapRect = wrapEl.getBoundingClientRect();
    const tableRect = tableEl.getBoundingClientRect();
    const trEls = Array.from(tableEl.querySelectorAll<HTMLTableRowElement>(':scope > tbody > tr'));
    const rows = trEls.map((tr) => {
      const r = tr.getBoundingClientRect();
      return { top: r.top - wrapRect.top, height: r.height };
    });
    const firstRowCells = trEls[0]
      ? Array.from(trEls[0].querySelectorAll<HTMLTableCellElement>(':scope > td'))
      : [];
    const cols = firstRowCells.map((td) => {
      const r = td.getBoundingClientRect();
      return { left: r.left - wrapRect.left, width: r.width };
    });
    setMetrics({
      rows,
      cols,
      tableHeight: tableRect.height,
      tableWidth: tableRect.width,
    });
  }, [wrapEl]);

  useEffect(() => {
    measureGeometry();

    const onMouseMove = (e: MouseEvent) => {
      if (rafMeasureRef.current !== null) return;
      rafMeasureRef.current = requestAnimationFrame(() => {
        rafMeasureRef.current = null;
        const target = e.target as HTMLElement | null;
        const cell = target?.closest<HTMLTableCellElement>('td[data-type="simple-table-cell"]');
        if (cell && wrapEl.contains(cell)) {
          const tr = cell.parentElement as HTMLTableRowElement | null;
          if (tr && tr.parentElement) {
            const rIdx = Array.prototype.indexOf.call(tr.parentElement.children, tr);
            const cIdx = Array.prototype.indexOf.call(tr.children, cell);
            setHoveredRow(rIdx >= 0 ? rIdx : null);
            setHoveredCol(cIdx >= 0 ? cIdx : null);
            measureGeometry();
          }
        }
      });
    };

    const onMouseLeave = () => {
      if (rowMenuIdx === null) setHoveredRow(null);
      if (colMenuIdx === null) setHoveredCol(null);
    };

    wrapEl.addEventListener('mousemove', onMouseMove, { passive: true });
    wrapEl.addEventListener('mouseleave', onMouseLeave);
    return () => {
      wrapEl.removeEventListener('mousemove', onMouseMove);
      wrapEl.removeEventListener('mouseleave', onMouseLeave);
      if (rafMeasureRef.current !== null) cancelAnimationFrame(rafMeasureRef.current);
    };
  }, [wrapEl, rowCount, colCount, rowMenuIdx, colMenuIdx, measureGeometry]);

  if (!loc) return null;

  const getLatestPos = () => findBlockPosById(editor, 'simpleTable', blockId)?.pos ?? null;

  const handleDragAddRows = (e: React.PointerEvent<HTMLButtonElement>) => {
    const startY = e.clientY;
    let moved = false;
    let deltaStep = 0;

    const onMove = (ev: PointerEvent) => {
      const dy = ev.clientY - startY;
      if (Math.abs(dy) > 18) moved = true;
      const steps = Math.trunc(dy / 34);
      if (steps !== deltaStep) {
        const diff = steps - deltaStep;
        deltaStep = steps;
        const pos = getLatestPos();
        if (pos === null) return;
        if (diff > 0) {
          for (let i = 0; i < diff; i += 1) editor.commands.addTableRow(pos);
        } else if (diff < 0) {
          const latest = findBlockPosById(editor, 'simpleTable', blockId);
          if (latest && latest.node.childCount > 1) {
            editor.commands.deleteTableRow(pos, latest.node.childCount - 1);
          }
        }
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (!moved) {
        const pos = getLatestPos();
        if (pos !== null) editor.commands.addTableRow(pos);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleDragAddCols = (e: React.PointerEvent<HTMLButtonElement>) => {
    const startX = e.clientX;
    let moved = false;
    let deltaStep = 0;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (Math.abs(dx) > 24) moved = true;
      const steps = Math.trunc(dx / 90);
      if (steps !== deltaStep) {
        const diff = steps - deltaStep;
        deltaStep = steps;
        const pos = getLatestPos();
        if (pos === null) return;
        if (diff > 0) {
          for (let i = 0; i < diff; i += 1) editor.commands.addTableColumn(pos);
        } else if (diff < 0) {
          const latest = findBlockPosById(editor, 'simpleTable', blockId);
          const cc = latest?.node.firstChild?.childCount ?? 0;
          if (latest && cc > 1) {
            editor.commands.deleteTableColumn(pos, cc - 1);
          }
        }
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (!moved) {
        const pos = getLatestPos();
        if (pos !== null) editor.commands.addTableColumn(pos);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleColumnResize = (
    colIdx: number,
    startWidth: number,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    let rafId: number | null = null;
    let latestWidth = startWidth;

    const onMove = (ev: PointerEvent) => {
      latestWidth = Math.max(80, Math.min(800, Math.round(startWidth + (ev.clientX - startX))));
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const cols = wrapEl.querySelectorAll<HTMLTableColElement>(
          'table[data-type="simple-table"] > colgroup > col',
        );
        const colEl = cols[colIdx];
        if (colEl) colEl.style.width = `${latestWidth}px`;
      });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (rafId !== null) cancelAnimationFrame(rafId);
      const pos = getLatestPos();
      if (pos !== null) {
        editor.commands.setTableColumnWidth(pos, colIdx, latestWidth);
      }
      measureGeometry();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const activeRowIdx = rowMenuIdx ?? hoveredRow;
  const activeColIdx = colMenuIdx ?? hoveredCol;
  const activeRowMetric = activeRowIdx !== null ? metrics.rows[activeRowIdx] : undefined;
  const activeColMetric = activeColIdx !== null ? metrics.cols[activeColIdx] : undefined;

  return createPortal(
    <>
      {/* Hover-only bottom + row bar (click or drag) */}
      <Tooltip asChild content={t('editor.clickToAddRowDragTo')} side="bottom">
        <button
          type="button"
          data-testid="table-add-row"
          aria-label={t('editor.clickToAddRowDragTo')}
          onPointerDown={handleDragAddRows}
          className="yesson-table-add-row-bar"
        >
          <Plus className="h-3 w-3" />
        </button>
      </Tooltip>

      {/* Hover-only right + column bar (click or drag) */}
      <Tooltip asChild content={t('editor.clickToAddColumnDragTo')} side="right">
        <button
          type="button"
          data-testid="table-add-col"
          aria-label={t('editor.clickToAddColumnDragTo')}
          onPointerDown={handleDragAddCols}
          className="yesson-table-add-col-bar"
        >
          <Plus className="h-3 w-3" />
        </button>
      </Tooltip>

      {/* Hover-only per-row ⋮⋮ pill handle */}
      {activeRowIdx !== null && activeRowMetric && (
        <button
          ref={rowAnchorRef}
          type="button"
          data-testid={`table-row-handle-${activeRowIdx}`}
          aria-label={t('editor.rowActiveRowIdxOptions', { activeRowIdx: activeRowIdx + 1 })}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setColMenuIdx(null);
            setRowMenuIdx((prev) => (prev === activeRowIdx ? null : activeRowIdx));
          }}
          className="yesson-table-row-handle"
          style={{
            top: `${activeRowMetric.top + activeRowMetric.height / 2 - 11}px`,
          }}
        >
          <GripVertical className="h-3 w-3" />
        </button>
      )}

      {/* Hover-only per-column ⋮⋮ pill handle */}
      {activeColIdx !== null && activeColMetric && (
        <button
          ref={colAnchorRef}
          type="button"
          data-testid={`table-col-handle-${activeColIdx}`}
          aria-label={t('editor.columnActiveColIdxOptions', { activeColIdx: activeColIdx + 1 })}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setRowMenuIdx(null);
            setColMenuIdx((prev) => (prev === activeColIdx ? null : activeColIdx));
          }}
          className="yesson-table-col-handle"
          style={{
            left: `${activeColMetric.left + activeColMetric.width / 2 - 11}px`,
          }}
        >
          <GripHorizontal className="h-3 w-3" />
        </button>
      )}

      {/* Hover-only column width resize handles */}
      {metrics.cols.map((col, idx) => (
        <div
          key={`col-resize-${idx}`}
          data-testid={`table-col-resize-${idx}`}
          onPointerDown={(e) => handleColumnResize(idx, col.width, e)}
          className="yesson-table-col-resize"
          style={{
            left: `${col.left + col.width - 3}px`,
            height: `${Math.max(24, metrics.tableHeight)}px`,
          }}
        />
      ))}

      {/* Row Contextual Menu */}
      <DropdownMenu
        open={rowMenuIdx !== null}
        onOpenChange={(open) => {
          if (!open) setRowMenuIdx(null);
        }}
        anchorRef={rowAnchorRef}
        side="left"
        align="start"
        data-testid="table-row-menu"
        ariaLabel={t('editor.tableRowMenu')}
      >
        <DropdownMenuLabel>
          {t('editor.rowRowMenuIdx', { rowMenuIdx: (rowMenuIdx ?? 0) + 1 })}
        </DropdownMenuLabel>
        <DropdownMenuItem
          data-testid="table-toggle-header-row"
          active={hasHeaderRow}
          icon={<Table2 className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null) editor.commands.toggleTableHeaderRow(pos);
            setRowMenuIdx(null);
          }}
        >
          {t('editor.headerRowValue', { value: hasHeaderRow ? '✓' : '' })}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          icon={<ArrowUp className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null && rowMenuIdx !== null) editor.commands.addTableRow(pos, rowMenuIdx);
            setRowMenuIdx(null);
          }}
        >
          {t('editor.insertAbove')}
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<ArrowDown className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null && rowMenuIdx !== null)
              editor.commands.addTableRow(pos, rowMenuIdx + 1);
            setRowMenuIdx(null);
          }}
        >
          {t('editor.insertBelow')}
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<CopyPlus className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null && rowMenuIdx !== null)
              editor.commands.duplicateTableRow(pos, rowMenuIdx);
            setRowMenuIdx(null);
          }}
        >
          {t('common.duplicate')}
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<Eraser className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null && rowMenuIdx !== null) editor.commands.clearTableRow(pos, rowMenuIdx);
            setRowMenuIdx(null);
          }}
        >
          {t('editor.clearContents')}
        </DropdownMenuItem>
        <DropdownMenuSub label={t('editor.color')} icon={<Palette className="h-3.5 w-3.5" />}>
          {NOTION_COLOR_PALETTE.map((entry) => (
            <DropdownMenuItem
              key={entry.backgroundKey}
              onClick={() => {
                const pos = getLatestPos();
                if (pos !== null && rowMenuIdx !== null) {
                  editor.commands.setTableRowColor(pos, rowMenuIdx, {
                    backgroundColor: entry.backgroundKey as NotionBackgroundColor,
                  });
                }
                setRowMenuIdx(null);
              }}
            >
              <span
                className="h-3.5 w-3.5 rounded border"
                style={{
                  backgroundColor: entry.lightBg,
                  borderColor: 'var(--yesson-border)',
                }}
              />
              <span>{entry.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={rowMenuIdx === null || rowMenuIdx <= 0}
          icon={<ArrowUp className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null && rowMenuIdx !== null) {
              editor.commands.reorderTableRow(pos, rowMenuIdx, rowMenuIdx - 1);
            }
            setRowMenuIdx(null);
          }}
        >
          {t('editor.moveUp')}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={rowMenuIdx === null || rowMenuIdx >= rowCount - 1}
          icon={<ArrowDown className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null && rowMenuIdx !== null) {
              editor.commands.reorderTableRow(pos, rowMenuIdx, rowMenuIdx + 1);
            }
            setRowMenuIdx(null);
          }}
        >
          {t('editor.moveDown')}
        </DropdownMenuItem>
        <DropdownMenuItem
          destructive
          disabled={rowCount <= 1}
          icon={<Trash2 className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null && rowMenuIdx !== null)
              editor.commands.deleteTableRow(pos, rowMenuIdx);
            setRowMenuIdx(null);
          }}
        >
          {t('editor.deleteRow')}
        </DropdownMenuItem>
      </DropdownMenu>

      {/* Column Contextual Menu */}
      <DropdownMenu
        open={colMenuIdx !== null}
        onOpenChange={(open) => {
          if (!open) setColMenuIdx(null);
        }}
        anchorRef={colAnchorRef}
        side="bottom"
        align="center"
        data-testid="table-col-menu"
        ariaLabel={t('editor.tableColumnMenu')}
      >
        <DropdownMenuLabel>
          {t('editor.columnColMenuIdx', { colMenuIdx: (colMenuIdx ?? 0) + 1 })}
        </DropdownMenuLabel>
        <DropdownMenuItem
          data-testid="table-toggle-header-col"
          active={hasHeaderCol}
          icon={<Table2 className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null) editor.commands.toggleTableHeaderColumn(pos);
            setColMenuIdx(null);
          }}
        >
          {t('editor.headerColumnValue', { value: hasHeaderCol ? '✓' : '' })}
        </DropdownMenuItem>
        <DropdownMenuItem
          active={fitToWidth}
          icon={<Maximize2 className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null) editor.commands.toggleTableFitToWidth(pos);
            setColMenuIdx(null);
          }}
        >
          {t('editor.fitPageWidthValue', { value: fitToWidth ? '✓' : '' })}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          icon={<ArrowLeft className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null && colMenuIdx !== null)
              editor.commands.addTableColumn(pos, colMenuIdx);
            setColMenuIdx(null);
          }}
        >
          {t('databases.insertLeft')}
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<ArrowRight className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null && colMenuIdx !== null)
              editor.commands.addTableColumn(pos, colMenuIdx + 1);
            setColMenuIdx(null);
          }}
        >
          {t('databases.insertRight')}
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<CopyPlus className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null && colMenuIdx !== null)
              editor.commands.duplicateTableColumn(pos, colMenuIdx);
            setColMenuIdx(null);
          }}
        >
          {t('common.duplicate')}
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<Eraser className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null && colMenuIdx !== null)
              editor.commands.clearTableColumn(pos, colMenuIdx);
            setColMenuIdx(null);
          }}
        >
          {t('editor.clearContents')}
        </DropdownMenuItem>
        <DropdownMenuSub label={t('editor.color')} icon={<Palette className="h-3.5 w-3.5" />}>
          {NOTION_COLOR_PALETTE.map((entry) => (
            <DropdownMenuItem
              key={entry.backgroundKey}
              onClick={() => {
                const pos = getLatestPos();
                if (pos !== null && colMenuIdx !== null) {
                  editor.commands.setTableColumnColor(pos, colMenuIdx, {
                    backgroundColor: entry.backgroundKey as NotionBackgroundColor,
                  });
                }
                setColMenuIdx(null);
              }}
            >
              <span
                className="h-3.5 w-3.5 rounded border"
                style={{
                  backgroundColor: entry.lightBg,
                  borderColor: 'var(--yesson-border)',
                }}
              />
              <span>{entry.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={colMenuIdx === null || colMenuIdx <= 0}
          icon={<ArrowLeft className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null && colMenuIdx !== null) {
              editor.commands.reorderTableColumn(pos, colMenuIdx, colMenuIdx - 1);
            }
            setColMenuIdx(null);
          }}
        >
          {t('editor.moveLeft')}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={colMenuIdx === null || colMenuIdx >= colCount - 1}
          icon={<ArrowRight className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null && colMenuIdx !== null) {
              editor.commands.reorderTableColumn(pos, colMenuIdx, colMenuIdx + 1);
            }
            setColMenuIdx(null);
          }}
        >
          {t('editor.moveRight')}
        </DropdownMenuItem>
        <DropdownMenuItem
          destructive
          disabled={colCount <= 1}
          icon={<Trash2 className="h-3.5 w-3.5" />}
          onClick={() => {
            const pos = getLatestPos();
            if (pos !== null && colMenuIdx !== null)
              editor.commands.deleteTableColumn(pos, colMenuIdx);
            setColMenuIdx(null);
          }}
        >
          {t('editor.deleteColumn')}
        </DropdownMenuItem>
      </DropdownMenu>
    </>,
    overlaySlot,
    `table-overlay-${blockId}`,
  );
}

export interface SimpleTablePortalsProps {
  editor: Editor;
}

export function SimpleTablePortals({ editor }: SimpleTablePortalsProps) {
  const { hosts } = useBlockPortalHosts(
    editor,
    'data-table-portal-id',
    '.yesson-simple-table-overlay',
  );

  return (
    <>
      {hosts.map((host) => (
        <SingleTableOverlay
          key={host.portalId}
          editor={editor}
          blockId={host.blockId}
          wrapEl={host.element}
          overlaySlot={host.target}
        />
      ))}
    </>
  );
}
