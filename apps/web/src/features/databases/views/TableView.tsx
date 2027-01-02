import { useVirtualizer } from '@tanstack/react-virtual';
import type { PropertyOptionColor, PropertyType, SummaryCalculation } from '@yesson/contracts';
import { Checkbox, DropdownMenu, DropdownMenuItem, Popover, Tooltip } from '@yesson/ui';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  GripVertical,
  MoreHorizontal,
  Plus,
  Sigma,
  Trash2,
  X,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useResponsiveViewport } from '../../../hooks/useResponsiveViewport';
import { useI18n } from '../../../lib/i18n/I18nProvider';
import type { WorkspacePerson } from '../../../types/inbox';
import { AddPropertyPopover } from '../AddPropertyPopover';
import { buildSubItemTree, type FlattenedHierarchyRow } from '../hierarchy';
import { PropertyEditor } from '../PropertyEditor';
import { PropertyMenuPopover } from '../PropertyMenuPopover';
import { computeColumnCalculation, evaluateFilterTree, groupEvaluatedRows } from '../query-client';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientGroupBucket,
  type ClientPropertyDef,
  type EvaluatedRow,
  getSelectOptions,
  OPTION_COLOR_CLASSES,
} from '../types';
import { groupLabel } from './group-label';

export interface TableViewProps {
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  view: ClientCollectionView;
  mode?: 'full-page' | 'inline' | 'linked';
  rows: readonly EvaluatedRow[];
  visibleProperties: readonly ClientPropertyDef[];
  people: readonly WorkspacePerson[];
  startOfWeek?: 'monday' | 'sunday';
  workspaceId?: string;
  apiBaseUrl?: string;
  activePeekRowId?: string | null;
  onClosePeek?: (() => void) | undefined;
  pendingFocusRow?: { rowId: string; nonce: number } | null;
  onConsumePendingFocusRow?: (() => void) | undefined;
  onUpdateRow: (
    rowId: string,
    patch: { title?: string; properties?: Record<string, unknown> },
  ) => void;
  onAddRow: (initialProps?: Record<string, unknown>) => void;
  onDuplicateRow?: ((rowId: string) => void) | undefined;
  onDeleteRow?: ((rowId: string) => void) | undefined;
  onDeleteRows?: ((rowIds: readonly string[]) => void) | undefined;
  onReorderRows?: ((fromRowId: string, toRowId: string) => void) | undefined;
  onAddSubItem?: ((parentRowId: string) => void) | undefined;
  onAddPropertyQuick: () => void;
  onAddProperty?: ((name: string, type: PropertyType, insertAtIndex?: number) => void) | undefined;
  onUpdateProperty?:
    | ((
        propertyId: string,
        patch: Partial<Pick<ClientPropertyDef, 'name' | 'type' | 'config' | 'isVisible'>>,
      ) => void)
    | undefined;
  onDuplicateProperty?: ((propertyId: string) => void) | undefined;
  onDeleteProperty?: ((propertyId: string) => void) | undefined;
  onAddSelectOption: (
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string } | null;
  onUpdateSelectOption?:
    | ((
        propertyId: string,
        optionId: string,
        patch: { name?: string; color?: PropertyOptionColor },
      ) => void)
    | undefined;
  onDeleteSelectOption?: ((propertyId: string, optionId: string) => void) | undefined;
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onOpenRow: (rowId: string) => void;
  onOpenRelatedRow?: ((collectionId: string, rowId: string, title: string) => void) | undefined;
  onEditFormula: (property: ClientPropertyDef, anchorEl?: HTMLElement | null) => void;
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

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

const GUTTER_WIDTH = 44;
const ROW_CHECK_ICON = (
  <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <path
      d="M2.25 6.25L4.75 8.75L9.75 3.25"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
const ROW_CB_ACTIVE_STYLE = {
  backgroundColor: 'var(--yesson-accent-bg, var(--yesson-accent))',
  borderColor: 'var(--yesson-accent-bg, var(--yesson-accent))',
  color: 'var(--yesson-accent-fg, #ffffff)',
} as const;
const ROW_CB_INACTIVE_STYLE = {
  backgroundColor: 'var(--yesson-bg)',
  borderColor: 'var(--yesson-control-border, var(--yesson-border-strong))',
  color: 'var(--yesson-accent-fg, #ffffff)',
} as const;
const GRIP_ICON = <GripVertical className="h-3.5 w-3.5" />;
const MORE_ICON = <MoreHorizontal className="h-3.5 w-3.5" />;
const CHEVRON_DOWN_SM = <ChevronDown className="h-3 w-3" />;
const CHEVRON_RIGHT_SM = <ChevronRight className="h-3 w-3" />;
const PLUS_SM = <Plus className="h-3 w-3" />;

interface TableDataRowProps {
  evalRow: EvaluatedRow;
  rowIndex: number;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
  isSelected: boolean;
  tintBg: string | undefined;
  rowHeight: number;
  translateY: number | null;
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  visibleProperties: readonly ClientPropertyDef[];
  colWidths: Readonly<Record<string, number>>;
  stickyLefts: Readonly<Record<string, number>>;
  frozenCount: number;
  showVerticalLines: boolean;
  subItemsEnabled: boolean;
  columnWrap: Readonly<Record<string, boolean>> | undefined;
  wrapCells: boolean;
  people: readonly WorkspacePerson[];
  startOfWeek: 'monday' | 'sunday';
  workspaceId: string;
  apiBaseUrl: string;
  isPeekOpen: boolean;
  focusedCol: number | null;
  editRequestCol: number | null;
  editRequestNonce: number;
  editRequestInitialChar: string | undefined;
  onClosePeek?: (() => void) | undefined;
  onUpdateRow: (
    rowId: string,
    patch: { title?: string; properties?: Record<string, unknown> },
  ) => void;
  onAddSelectOption: (
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string } | null;
  onOpenRow: (rowId: string) => void;
  onOpenRelatedRow?: ((collectionId: string, rowId: string, title: string) => void) | undefined;
  onEditFormula: (property: ClientPropertyDef, anchorEl?: HTMLElement | null) => void;
  onToggleSelectRow: (rowId: string) => void;
  onToggleSubItemExpand: (rowId: string) => void;
  onAddSubItemClick: (rowId: string) => void;
  hasOnAddSubItem: boolean;
  onFocusCell: (row: number, col: number) => void;
  onCellKeyDown: (e: React.KeyboardEvent<HTMLDivElement>, rIdx: number, cIdx: number) => void;
  onStartDragRow: (rowId: string) => void;
  onEndDragRow: () => void;
  onDropOnRow: (targetRowId: string) => void;
  onRegisterRowMenuRef: (rowId: string, el: HTMLButtonElement | null) => void;
  onToggleRowMenu: (rowId: string) => void;
  draggingRowId: string | null;
}

const TableDataRow = memo(function TableDataRow({
  evalRow,
  rowIndex,
  depth,
  hasChildren,
  isExpanded,
  isSelected,
  tintBg,
  rowHeight,
  translateY,
  collection,
  allCollections,
  visibleProperties,
  colWidths,
  stickyLefts,
  frozenCount,
  showVerticalLines,
  subItemsEnabled,
  columnWrap,
  wrapCells,
  people,
  startOfWeek,
  workspaceId,
  apiBaseUrl,
  isPeekOpen,
  focusedCol,
  editRequestCol,
  editRequestNonce,
  editRequestInitialChar,
  onClosePeek,
  onUpdateRow,
  onAddSelectOption,
  onOpenRow,
  onOpenRelatedRow,
  onEditFormula,
  onToggleSelectRow,
  onToggleSubItemExpand,
  onAddSubItemClick,
  hasOnAddSubItem,
  onFocusCell,
  onCellKeyDown,
  onStartDragRow,
  onEndDragRow,
  onDropOnRow,
  onRegisterRowMenuRef,
  onToggleRowMenu,
  draggingRowId,
}: TableDataRowProps) {
  const { t } = useI18n();
  const rowId = evalRow.row.id;
  const rowBg = isSelected ? 'var(--yesson-accent-subtle)' : (tintBg ?? 'var(--yesson-bg)');

  const handleUpdateThisRow = useCallback(
    (patch: { title?: string; properties?: Record<string, unknown> }) => onUpdateRow(rowId, patch),
    [onUpdateRow, rowId],
  );
  const handleOpenThisRow = useCallback(() => onOpenRow(rowId), [onOpenRow, rowId]);
  const handleToggleSelectThisRow = useCallback(
    () => onToggleSelectRow(rowId),
    [onToggleSelectRow, rowId],
  );

  return (
    <div
      data-testid={`table-row-${rowId}`}
      data-row-index={rowIndex}
      data-depth={depth}
      onDragOver={(e) => {
        if (draggingRowId && draggingRowId !== rowId) e.preventDefault();
      }}
      onDrop={(e) => {
        if (draggingRowId && draggingRowId !== rowId) {
          e.preventDefault();
          onDropOnRow(rowId);
        }
      }}
      style={{
        ...(wrapCells ? { minHeight: rowHeight } : { height: rowHeight }),
        backgroundColor: rowBg,
        borderColor: 'var(--yesson-border-subtle)',
        ...(translateY !== null
          ? {
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${translateY}px)`,
            }
          : undefined),
      }}
      className="group/row flex border-b yesson-hover"
    >
      {/* Left Gutter: Hover Checkbox + Drag Handle */}
      <div
        style={{
          width: GUTTER_WIDTH,
          minWidth: GUTTER_WIDTH,
          backgroundColor: rowBg,
          borderColor: 'var(--yesson-border-subtle)',
        }}
        className="sticky left-0 z-10 flex shrink-0 items-center justify-center gap-0.5 px-1"
      >
        <span
          draggable={!collection.isLocked}
          onDragStart={() => onStartDragRow(rowId)}
          onDragEnd={onEndDragRow}
          title={t('databases.dragToReorder')}
          className="cursor-grab opacity-0 transition-opacity group-hover/row:opacity-60 hover:opacity-100 active:cursor-grabbing"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          {GRIP_ICON}
        </span>
        <button
          type="button"
          role="checkbox"
          aria-checked={isSelected}
          data-testid={`table-select-row-${rowId}`}
          aria-label={t('databases.selectTitle', { title: evalRow.row.title || 'row' })}
          onClick={handleToggleSelectThisRow}
          style={isSelected ? ROW_CB_ACTIVE_STYLE : ROW_CB_INACTIVE_STYLE}
          className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border cursor-pointer ${
            isSelected ? 'opacity-100' : 'opacity-0 group-hover/row:opacity-100 focus:opacity-100'
          }`}
        >
          {isSelected ? ROW_CHECK_ICON : null}
        </button>
      </div>

      {visibleProperties.map((prop, colIdx) => {
        const width = colWidths[prop.id] ?? 160;
        const isSticky = colIdx < frozenCount;
        const isFocused = focusedCol === colIdx;
        const cellWrapped = columnWrap?.[prop.id] ?? wrapCells;
        const cellActivation =
          editRequestCol === colIdx
            ? {
                nonce: editRequestNonce,
                ...(editRequestInitialChar !== undefined
                  ? { initialChar: editRequestInitialChar }
                  : {}),
              }
            : null;

        return (
          <div
            key={prop.id}
            tabIndex={0}
            data-testid={`table-cell-${rowIndex}-${colIdx}`}
            data-focused={isFocused ? 'true' : 'false'}
            onFocus={() => onFocusCell(rowIndex, colIdx)}
            onClick={() => onFocusCell(rowIndex, colIdx)}
            onKeyDown={(e) => onCellKeyDown(e, rowIndex, colIdx)}
            style={{
              width,
              minWidth: width,
              maxWidth: width,
              borderColor: showVerticalLines ? 'var(--yesson-border-subtle)' : 'transparent',
              ...(isSticky
                ? {
                    position: 'sticky',
                    left: stickyLefts[prop.id] ?? GUTTER_WIDTH,
                    zIndex: 10,
                    backgroundColor: rowBg,
                  }
                : {}),
            }}
            className={`flex shrink-0 items-center border-r px-2.5 py-1.5 outline-none ${
              !cellWrapped && prop.type === 'multi_select' ? 'overflow-clip' : ''
            } ${isFocused ? 'ring-2 ring-inset ring-[#2383e2]/70' : ''}`}
          >
            {(prop.isPrimary || colIdx === 0) && subItemsEnabled && (
              <div
                style={{ paddingLeft: depth * 20 }}
                className="mr-1 flex shrink-0 items-center gap-0.5"
              >
                {hasChildren ? (
                  <button
                    type="button"
                    data-testid={`subitem-toggle-${rowId}`}
                    aria-label={
                      isExpanded ? t('databases.collapseSubItems') : t('databases.expandSubItems')
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSubItemExpand(rowId);
                    }}
                    className="rounded p-0.5 yesson-hover cursor-pointer"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {isExpanded ? CHEVRON_DOWN_SM : CHEVRON_RIGHT_SM}
                  </button>
                ) : (
                  <span className="inline-block w-4" />
                )}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <PropertyEditor
                collection={collection}
                allCollections={allCollections}
                evalRow={evalRow}
                property={prop}
                people={people}
                wrap={cellWrapped}
                startOfWeek={startOfWeek}
                workspaceId={workspaceId}
                apiBaseUrl={apiBaseUrl}
                isPeekOpen={isPeekOpen}
                onClosePeek={onClosePeek}
                activateEditRequest={cellActivation}
                onUpdateRow={handleUpdateThisRow}
                onAddSelectOption={onAddSelectOption}
                onOpenRow={prop.isPrimary ? handleOpenThisRow : undefined}
                onOpenRelatedRow={onOpenRelatedRow}
                onEditFormula={onEditFormula}
              />
            </div>
            {(prop.isPrimary || colIdx === 0) && subItemsEnabled && hasOnAddSubItem && (
              <Tooltip content={t('databases.addSubItem')} side="top">
                <button
                  type="button"
                  data-testid={`add-subitem-btn-${rowId}`}
                  aria-label={t('databases.addSubItem')}
                  onClick={(e) => {
                    e.stopPropagation();
                    onAddSubItemClick(rowId);
                  }}
                  className="ml-1 shrink-0 rounded p-0.5 opacity-0 transition yesson-hover group-hover/row:opacity-100 focus:opacity-100 cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {PLUS_SM}
                </button>
              </Tooltip>
            )}
          </div>
        );
      })}

      {/* Trailing row hover actions */}
      <div className="flex w-11 shrink-0 items-center justify-center">
        <button
          type="button"
          aria-label={t('databases.rowActions')}
          onClick={(e) => {
            e.stopPropagation();
            onRegisterRowMenuRef(rowId, e.currentTarget);
            onToggleRowMenu(rowId);
          }}
          className="rounded p-1 opacity-0 yesson-hover group-hover/row:opacity-100 focus:opacity-100 cursor-pointer"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          {MORE_ICON}
        </button>
      </div>
    </div>
  );
});

interface TableVirtualRowsProps {
  hierarchyRows: readonly FlattenedHierarchyRow[];
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  rowHeight: number;
  scrollToIndexRef: React.MutableRefObject<((index: number) => void) | null>;
  renderDataRow: (
    evalRow: EvaluatedRow,
    rowIndex: number,
    depth: number,
    hasChildren: boolean,
    isExpanded: boolean,
    translateY: number | null,
    reactKey?: string,
  ) => React.ReactNode;
}

const VIRTUAL_OVERSCAN = 4;

function TableVirtualRows({
  hierarchyRows,
  scrollContainerRef,
  rowHeight,
  scrollToIndexRef,
  renderDataRow,
}: TableVirtualRowsProps) {
  const [viewport, setViewport] = useState<{ scrollTop: number; height: number }>({
    scrollTop: 0,
    height: 560,
  });
  const rangeRef = useRef<{ start: number; poolSize: number }>({ start: 0, poolSize: 26 });

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const syncViewport = () => {
      const nextHeight = el.clientHeight || 560;
      const nextScrollTop = el.scrollTop;
      const nextStart = Math.max(0, Math.floor(nextScrollTop / rowHeight) - VIRTUAL_OVERSCAN);
      const nextPoolSize = Math.max(
        8,
        Math.ceil(nextHeight / rowHeight) + VIRTUAL_OVERSCAN * 2 + 2,
      );
      if (nextStart !== rangeRef.current.start || nextPoolSize !== rangeRef.current.poolSize) {
        rangeRef.current = { start: nextStart, poolSize: nextPoolSize };
        setViewport({ scrollTop: nextScrollTop, height: nextHeight });
      }
    };

    syncViewport();
    el.addEventListener('scroll', syncViewport, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncViewport) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', syncViewport);
      ro?.disconnect();
    };
  }, [scrollContainerRef, rowHeight]);

  scrollToIndexRef.current = (index: number) => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const targetTop = index * rowHeight;
    const targetBottom = targetTop + rowHeight;
    if (targetTop < el.scrollTop) {
      el.scrollTop = targetTop;
    } else if (targetBottom > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.max(0, targetBottom - el.clientHeight);
    }
  };

  const totalCount = hierarchyRows.length;
  const totalHeight = totalCount * rowHeight;
  const poolSize = Math.max(8, Math.ceil(viewport.height / rowHeight) + VIRTUAL_OVERSCAN * 2 + 2);
  const maxStart = Math.max(0, totalCount - poolSize);
  const startIndex = Math.max(
    0,
    Math.min(maxStart, Math.floor(viewport.scrollTop / rowHeight) - VIRTUAL_OVERSCAN),
  );
  const endIndex = Math.min(totalCount - 1, startIndex + poolSize - 1);
  const rem = startIndex % poolSize;

  // Fixed-order DOM slot pool: scrolling by 1 row updates only 1 slot in-place (0 DOM mounts/unmounts/moves)
  const slots: React.ReactNode[] = [];
  const activeSlotCount = Math.min(poolSize, totalCount);
  for (let slot = 0; slot < activeSlotCount; slot += 1) {
    const offset = (slot - rem + poolSize) % poolSize;
    const rowIndex = startIndex + offset;
    if (rowIndex > endIndex || rowIndex >= totalCount) continue;
    const hRow = hierarchyRows[rowIndex];
    if (!hRow) continue;
    slots.push(
      renderDataRow(
        hRow.evalRow,
        rowIndex,
        hRow.depth,
        hRow.hasChildren,
        hRow.isExpanded,
        rowIndex * rowHeight,
        `slot-${slot}`,
      ),
    );
  }

  return <div style={{ height: totalHeight, position: 'relative' }}>{slots}</div>;
}

type GroupedTableFlatItem =
  | { kind: 'group'; bucket: ClientGroupBucket; isCollapsed: boolean }
  | { kind: 'row'; evalRow: EvaluatedRow; rowIndex: number };

const GROUP_HEADER_HEIGHT = 34;

interface GroupedTableVirtualRowsProps {
  groupedBuckets: readonly ClientGroupBucket[];
  collapsedGroups: Readonly<Record<string, boolean>>;
  onToggleGroup: (key: string) => void;
  onAddRowInBucket: (bucket: ClientGroupBucket) => void;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  rowHeight: number;
  renderDataRow: (
    evalRow: EvaluatedRow,
    rowIndex: number,
    depth: number,
    hasChildren: boolean,
    isExpanded: boolean,
    translateY: number | null,
    reactKey?: string,
  ) => React.ReactNode;
}

function GroupedTableVirtualRows({
  groupedBuckets,
  collapsedGroups,
  onToggleGroup,
  onAddRowInBucket,
  scrollContainerRef,
  rowHeight,
  renderDataRow,
}: GroupedTableVirtualRowsProps) {
  const { t } = useI18n();
  const flatItems = useMemo<GroupedTableFlatItem[]>(() => {
    const items: GroupedTableFlatItem[] = [];
    for (const bucket of groupedBuckets) {
      const isCollapsed = Boolean(collapsedGroups[bucket.key]);
      items.push({ kind: 'group', bucket, isCollapsed });
      if (!isCollapsed) {
        for (let idx = 0; idx < bucket.rows.length; idx += 1) {
          items.push({ kind: 'row', evalRow: bucket.rows[idx]!, rowIndex: idx });
        }
      }
    }
    return items;
  }, [groupedBuckets, collapsedGroups]);

  const virtualizer = useVirtualizer({
    count: flatItems.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: (index) => (flatItems[index]?.kind === 'group' ? GROUP_HEADER_HEIGHT : rowHeight),
    overscan: VIRTUAL_OVERSCAN,
    initialRect: { width: 1000, height: 560 },
  });

  if (flatItems.length === 0) {
    return (
      <div className="px-4 py-8 text-center text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
        {t('databases.noMatchingRowsClickNewTo')}
      </div>
    );
  }

  return (
    <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
      {virtualizer.getVirtualItems().map((vItem) => {
        const item = flatItems[vItem.index];
        if (!item) return null;
        if (item.kind === 'group') {
          const { bucket, isCollapsed } = item;
          const colorCls = OPTION_COLOR_CLASSES[bucket.color];
          return (
            <div
              key={`grp-${bucket.key}`}
              data-testid={`table-group-${slugify(bucket.label)}`}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: GROUP_HEADER_HEIGHT,
                transform: `translateY(${vItem.start}px)`,
                backgroundColor: 'var(--yesson-bg-subtle)',
                borderColor: 'var(--yesson-border)',
              }}
              className="flex items-center gap-2 border-b px-3 text-xs font-medium"
            >
              <button
                type="button"
                onClick={() => onToggleGroup(bucket.key)}
                className="rounded p-0.5 yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {isCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 ${colorCls.bg} ${colorCls.text}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${colorCls.dot}`} />
                {groupLabel(bucket, t)}
              </span>
              <span className="font-mono text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                {bucket.rows.length}
              </span>
              <button
                type="button"
                onClick={() => onAddRowInBucket(bucket)}
                className="ml-1 rounded px-1.5 py-0.5 text-[11px] yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('databases.new2')}
              </button>
            </div>
          );
        }
        return renderDataRow(
          item.evalRow,
          item.rowIndex,
          0,
          false,
          false,
          vItem.start,
          `grow-${item.evalRow.row.id}`,
        );
      })}
    </div>
  );
}

export function TableView({
  collection,
  allCollections,
  view,
  mode = 'inline',
  rows,
  visibleProperties,
  people,
  startOfWeek = 'monday',
  workspaceId = '',
  apiBaseUrl = '',
  activePeekRowId = null,
  onClosePeek,
  pendingFocusRow = null,
  onConsumePendingFocusRow,
  onUpdateRow,
  onAddRow,
  onDuplicateRow,
  onDeleteRow,
  onDeleteRows,
  onReorderRows,
  onAddSubItem,
  onAddPropertyQuick,
  onAddProperty,
  onUpdateProperty,
  onDuplicateProperty,
  onDeleteProperty,
  onAddSelectOption,
  onUpdateSelectOption,
  onDeleteSelectOption,
  onUpdateView,
  onOpenRow,
  onOpenRelatedRow,
  onEditFormula,
}: TableViewProps) {
  const { t } = useI18n();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [focusedCell, setFocusedCell] = useState<{ row: number; col: number } | null>(null);
  const [cellEditRequest, setCellEditRequest] = useState<{
    row: number;
    rowId?: string;
    col: number;
    nonce: number;
    initialChar?: string;
  } | null>(null);
  const [draggingColId, setDraggingColId] = useState<string | null>(null);
  const [draggingRowId, setDraggingRowId] = useState<string | null>(null);
  const [resizingCol, setResizingCol] = useState<{ propId: string; width: number } | null>(null);
  const [collapsedParentIds, setCollapsedParentIds] = useState<Set<string>>(() => new Set());
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(() => new Set());
  const [openColMenuPropId, setOpenColMenuPropId] = useState<string | null>(null);
  const [addPropOpen, setAddPropOpen] = useState(false);
  const [insertAtIdx, setInsertAtIdx] = useState<number | undefined>(undefined);
  const [openCalcPropId, setOpenCalcPropId] = useState<string | null>(null);
  const [bulkStatusOpen, setBulkStatusOpen] = useState(false);
  const [rowMenuId, setRowMenuId] = useState<string | null>(null);

  const headerRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const addPropBtnRef = useRef<HTMLButtonElement | null>(null);
  const calcBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const bulkStatusRef = useRef<HTMLButtonElement | null>(null);
  const rowMenuRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const subItemsEnabled = Boolean(collection.subItemsConfig?.enabled);
  const showVerticalLines = view.settings.showVerticalLines !== false;
  const frozenCount = Math.max(1, view.settings.frozenColumnCount ?? 1);

  const colWidths = useMemo(() => {
    const map: Record<string, number> = {};
    for (const prop of visibleProperties) {
      map[prop.id] =
        resizingCol && resizingCol.propId === prop.id
          ? resizingCol.width
          : (view.settings.columnWidths[prop.id] ??
            (prop.isPrimary ? 260 : prop.type === 'checkbox' ? 90 : 160));
    }
    return map;
  }, [visibleProperties, resizingCol, view.settings.columnWidths]);

  // Unified width SSoT across header, body, and footer (fixes 240px vs 260px mismatch!)
  const getColWidth = (prop: ClientPropertyDef): number => colWidths[prop.id] ?? 160;

  // Precompute sticky left positions for frozen columns
  const stickyLefts = useMemo(() => {
    const map: Record<string, number> = {};
    let acc = GUTTER_WIDTH;
    for (let i = 0; i < visibleProperties.length; i++) {
      const p = visibleProperties[i]!;
      if (i < frozenCount) {
        map[p.id] = acc;
        acc +=
          resizingCol && resizingCol.propId === p.id
            ? resizingCol.width
            : (view.settings.columnWidths[p.id] ??
              (p.isPrimary ? 260 : p.type === 'checkbox' ? 90 : 160));
      }
    }
    return map;
  }, [visibleProperties, frozenCount, resizingCol, view.settings.columnWidths]);

  const hierarchyRows = useMemo<FlattenedHierarchyRow[]>(() => {
    const expanded = new Set<string>();
    for (const er of rows) {
      if (!collapsedParentIds.has(er.row.id)) expanded.add(er.row.id);
    }
    return buildSubItemTree(rows, collection.subItemsConfig, expanded);
  }, [collapsedParentIds, collection.subItemsConfig, rows]);

  const groupedBuckets = useMemo(() => {
    if (!view.groupBy) return null;
    return groupEvaluatedRows(rows, view.groupBy, null, collection.properties);
  }, [rows, view.groupBy, collection.properties]);

  const toggleSubItemExpand = useCallback((rowId: string) => {
    setCollapsedParentIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  }, []);

  const scrollToIndexRef = useRef<((index: number) => void) | null>(null);
  const rowHeight = view.settings.wrapCells ? 52 : 36;

  // Focus and activate title editing for a freshly created row (BUG-010)
  useEffect(() => {
    if (!pendingFocusRow) return;
    const titleColIdx = Math.max(
      0,
      visibleProperties.findIndex((p) => p.isPrimary || p.type === 'title'),
    );
    const flatIdx = hierarchyRows.findIndex((hr) => hr.evalRow.row.id === pendingFocusRow.rowId);
    const existsInRows = flatIdx >= 0 || rows.some((er) => er.row.id === pendingFocusRow.rowId);
    if (!existsInRows) return;

    if (flatIdx >= 0) {
      scrollToIndexRef.current?.(flatIdx);
      setFocusedCell({ row: flatIdx, col: titleColIdx });
    }
    setCellEditRequest({
      row: Math.max(0, flatIdx),
      rowId: pendingFocusRow.rowId,
      col: titleColIdx,
      nonce: pendingFocusRow.nonce,
    });
    onConsumePendingFocusRow?.();
  }, [pendingFocusRow, hierarchyRows, rows, visibleProperties, onConsumePendingFocusRow]);

  // Memoized footer calculations
  const footerCalcs = useMemo(() => {
    const result: Record<
      string,
      { calc: SummaryCalculation | 'none'; value: string | number | null }
    > = {};
    for (const prop of visibleProperties) {
      const calc = view.settings.columnCalculations[prop.id] ?? 'none';
      result[prop.id] = {
        calc,
        value: calc === 'none' ? null : computeColumnCalculation(rows, prop, calc),
      };
    }
    return result;
  }, [rows, visibleProperties, view.settings.columnCalculations]);

  // Conditional row tint lookup
  const getRowTintBg = (evalRow: EvaluatedRow): string | undefined => {
    const rules = view.settings.conditionalColors;
    if (!rules || rules.length === 0) return undefined;
    for (const rule of rules) {
      const matches = evaluateFilterTree(
        evalRow,
        { property_id: rule.propertyId, operator: rule.operator, value: rule.value },
        collection.properties,
      );
      if (matches) {
        return rule.color !== 'default' ? `var(--yesson-bg-${rule.color})` : undefined;
      }
    }
    return undefined;
  };

  // rAF-throttled column resize
  const handleResizeStart = (propId: string, initialWidth: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    let latestWidth = initialWidth;
    let rafId: number | null = null;

    const onMove = (ev: MouseEvent) => {
      latestWidth = Math.round(Math.max(80, Math.min(600, initialWidth + (ev.clientX - startX))));
      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          setResizingCol({ propId, width: latestWidth });
        });
      }
    };
    const onUp = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setResizingCol(null);
      onUpdateView((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          columnWidths: { ...prev.settings.columnWidths, [propId]: latestWidth },
        },
      }));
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

  const handleCellKeyDownRef = useRef(
    (_e: React.KeyboardEvent<HTMLDivElement>, _rIdx: number, _cIdx: number) => {},
  );
  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    rIdx: number,
    cIdx: number,
  ) => {
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    ) {
      return;
    }
    const maxRow = hierarchyRows.length - 1;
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
    } else if (e.key === 'Enter') {
      e.preventDefault();
      setCellEditRequest({ row: curRow, col: curCol, nonce: Date.now() });
      return;
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      setCellEditRequest({ row: curRow, col: curCol, nonce: Date.now(), initialChar: e.key });
      return;
    }
    if (next) {
      setFocusedCell(next);
      scrollToIndexRef.current?.(next.row);
      window.requestAnimationFrame(() => {
        const targetEl = scrollContainerRef.current?.querySelector<HTMLElement>(
          `[data-testid="table-cell-${next.row}-${next.col}"]`,
        );
        targetEl?.focus();
      });
    }
  };
  handleCellKeyDownRef.current = handleCellKeyDown;
  const stableCellKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>, rIdx: number, cIdx: number) =>
      handleCellKeyDownRef.current(e, rIdx, cIdx),
    [],
  );

  const totalTableWidth =
    GUTTER_WIDTH + visibleProperties.reduce((acc, p) => acc + getColWidth(p), 0) + 44;

  const allSelected = rows.length > 0 && selectedRowIds.size === rows.length;
  const statusProp =
    collection.properties.find((p) => p.type === 'status') ??
    collection.properties.find((p) => p.type === 'select') ??
    null;

  const toggleSelectRow = useCallback((rowId: string) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  }, []);

  const handleFocusCell = useCallback((row: number, col: number) => {
    setFocusedCell({ row, col });
  }, []);

  const handleAddSubItemClick = useCallback(
    (rowId: string) => {
      setCollapsedParentIds((prev) => {
        if (!prev.has(rowId)) return prev;
        const next = new Set(prev);
        next.delete(rowId);
        return next;
      });
      onAddSubItem?.(rowId);
    },
    [onAddSubItem],
  );

  const handleStartDragRow = useCallback((rowId: string) => setDraggingRowId(rowId), []);
  const handleEndDragRow = useCallback(() => setDraggingRowId(null), []);
  const draggingRowIdRef = useRef(draggingRowId);
  draggingRowIdRef.current = draggingRowId;
  const handleDropOnRow = useCallback(
    (targetRowId: string) => {
      if (draggingRowIdRef.current && draggingRowIdRef.current !== targetRowId) {
        onReorderRows?.(draggingRowIdRef.current, targetRowId);
        setDraggingRowId(null);
      }
    },
    [onReorderRows],
  );
  const handleRegisterRowMenuRef = useCallback((rowId: string, el: HTMLButtonElement | null) => {
    rowMenuRefs.current[rowId] = el;
  }, []);
  const handleToggleRowMenu = useCallback((rowId: string) => {
    setRowMenuId((prev) => (prev === rowId ? null : rowId));
  }, []);

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedRowIds(new Set());
    } else {
      setSelectedRowIds(new Set(rows.map((r) => r.row.id)));
    }
  };

  const openMenuProp = openColMenuPropId
    ? (visibleProperties.find((p) => p.id === openColMenuPropId) ?? null)
    : null;
  const openCalcProp = openCalcPropId
    ? (visibleProperties.find((p) => p.id === openCalcPropId) ?? null)
    : null;

  const viewport = useResponsiveViewport();
  const [forceDesktopGrid, setForceDesktopGrid] = useState(false);

  const renderStackedCard = (evalRow: EvaluatedRow, depth = 0) => {
    const rowId = evalRow.row.id;
    const primaryProp = visibleProperties.find((p) => p.isPrimary) ?? visibleProperties[0] ?? null;
    const secondaryProps = visibleProperties.filter((p) => p.id !== primaryProp?.id);

    return (
      <div
        key={rowId}
        data-testid={`table-row-${rowId}`}
        data-depth={depth}
        style={{
          marginLeft: depth > 0 ? Math.min(depth * 14, 42) : undefined,
          backgroundColor: 'var(--yesson-bg)',
          borderColor: 'var(--yesson-border)',
          color: 'var(--yesson-text)',
        }}
        className="rounded-[10px] border p-3 shadow-2xs"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onOpenRow(rowId)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[14px] font-semibold cursor-pointer"
          >
            {evalRow.row.icon && <span className="shrink-0">{evalRow.row.icon}</span>}
            <span className="truncate">{evalRow.row.title || t('common.untitled')}</span>
          </button>
          <button
            type="button"
            aria-label={t('databases.openRow')}
            onClick={() => onOpenRow(rowId)}
            className="shrink-0 rounded-[5px] border px-2 py-0.5 text-[11px] yesson-hover cursor-pointer"
            style={{
              borderColor: 'var(--yesson-border)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            {t('settings.open')}
          </button>
        </div>

        {secondaryProps.length > 0 && (
          <div
            className="space-y-1.5 border-t pt-2"
            style={{ borderColor: 'var(--yesson-border-subtle)' }}
          >
            {secondaryProps.map((prop) => (
              <div key={prop.id} className="flex items-center justify-between gap-3 text-xs">
                <span
                  className="w-28 shrink-0 truncate text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {prop.name}
                </span>
                <div className="min-w-0 flex-1">
                  <PropertyEditor
                    collection={collection}
                    allCollections={allCollections}
                    evalRow={evalRow}
                    property={prop}
                    people={people}
                    compact
                    startOfWeek={startOfWeek}
                    workspaceId={workspaceId}
                    apiBaseUrl={apiBaseUrl}
                    onUpdateRow={(patch) => onUpdateRow(rowId, patch)}
                    onAddSelectOption={onAddSelectOption}
                    onOpenRelatedRow={onOpenRelatedRow}
                    onEditFormula={onEditFormula}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  if (viewport.isMobile && !forceDesktopGrid) {
    return (
      <div
        data-testid="db-table-view"
        data-layout="stacked"
        className="relative flex flex-col gap-2.5 p-2.5"
      >
        <div
          className="flex items-center justify-between text-[11px]"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <span>{t('databases.countCount', { count: rows.length })}</span>
          <button
            type="button"
            data-testid="table-mobile-layout-toggle"
            onClick={() => setForceDesktopGrid(true)}
            className="rounded-[5px] border px-2 py-0.5 text-[11px] yesson-hover cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            {t('databases.tableGrid')}
          </button>
        </div>

        {groupedBuckets ? (
          <div className="space-y-3">
            {groupedBuckets.map((bucket) => {
              const isCollapsed = Boolean(collapsedGroups[bucket.key]);
              const colorCls = OPTION_COLOR_CLASSES[bucket.color];
              return (
                <div
                  key={bucket.key}
                  data-testid={`table-group-${slugify(bucket.label)}`}
                  className="space-y-2"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedGroups((prev) => ({ ...prev, [bucket.key]: !isCollapsed }))
                    }
                    className="flex w-full items-center gap-2 rounded-[8px] border px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                    style={{
                      backgroundColor: 'var(--yesson-bg-subtle)',
                      borderColor: 'var(--yesson-border)',
                    }}
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 ${colorCls.bg} ${colorCls.text}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${colorCls.dot}`} />
                      {groupLabel(bucket, t)}
                    </span>
                    <span
                      className="font-mono text-[11px]"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {bucket.rows.length}
                    </span>
                  </button>
                  {!isCollapsed && (
                    <div className="space-y-2">
                      {bucket.rows.map((er) => renderStackedCard(er, 0))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : hierarchyRows.length === 0 ? (
          <div
            className="rounded-[10px] border px-4 py-8 text-center text-xs"
            style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-text-muted)' }}
          >
            {t('databases.noMatchingRowsTapNewTo')}
          </div>
        ) : (
          <div data-testid="table-mobile-stack" className="flex flex-col gap-2">
            {hierarchyRows.slice(0, 100).map((hr) => renderStackedCard(hr.evalRow, hr.depth))}
          </div>
        )}

        <button
          type="button"
          data-testid="table-new-row-btn"
          onClick={() => onAddRow()}
          className="flex w-full items-center justify-center gap-1.5 rounded-[8px] border border-dashed px-3 py-2.5 text-xs font-medium transition-colors yesson-hover cursor-pointer"
          style={{
            borderColor: 'var(--yesson-border-strong)',
            color: 'var(--yesson-text-muted)',
          }}
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t('databases.new')}</span>
        </button>
      </div>
    );
  }

  const renderDataRow = (
    evalRow: EvaluatedRow,
    rowIndex: number,
    depth: number,
    hasChildren: boolean,
    isExpanded: boolean,
    translateY: number | null = null,
    reactKey?: string,
  ) => {
    const isRowFocused = focusedCell?.row === rowIndex;
    const isRowEditReq =
      cellEditRequest !== null &&
      (cellEditRequest.rowId
        ? cellEditRequest.rowId === evalRow.row.id
        : cellEditRequest.row === rowIndex);
    return (
      <TableDataRow
        key={reactKey ?? evalRow.row.id}
        evalRow={evalRow}
        rowIndex={rowIndex}
        depth={depth}
        hasChildren={hasChildren}
        isExpanded={isExpanded}
        isSelected={selectedRowIds.has(evalRow.row.id)}
        tintBg={getRowTintBg(evalRow)}
        rowHeight={rowHeight}
        translateY={translateY}
        collection={collection}
        allCollections={allCollections}
        visibleProperties={visibleProperties}
        colWidths={colWidths}
        stickyLefts={stickyLefts}
        frozenCount={frozenCount}
        showVerticalLines={showVerticalLines}
        subItemsEnabled={subItemsEnabled}
        columnWrap={view.settings.columnWrap}
        wrapCells={view.settings.wrapCells}
        people={people}
        startOfWeek={startOfWeek}
        workspaceId={workspaceId}
        apiBaseUrl={apiBaseUrl}
        isPeekOpen={activePeekRowId === evalRow.row.id}
        focusedCol={isRowFocused ? focusedCell!.col : null}
        editRequestCol={isRowEditReq ? cellEditRequest!.col : null}
        editRequestNonce={isRowEditReq ? cellEditRequest!.nonce : 0}
        editRequestInitialChar={isRowEditReq ? cellEditRequest!.initialChar : undefined}
        onClosePeek={onClosePeek}
        onUpdateRow={onUpdateRow}
        onAddSelectOption={onAddSelectOption}
        onOpenRow={onOpenRow}
        onOpenRelatedRow={onOpenRelatedRow}
        onEditFormula={onEditFormula}
        onToggleSelectRow={toggleSelectRow}
        onToggleSubItemExpand={toggleSubItemExpand}
        onAddSubItemClick={handleAddSubItemClick}
        hasOnAddSubItem={Boolean(onAddSubItem)}
        onFocusCell={handleFocusCell}
        onCellKeyDown={stableCellKeyDown}
        onStartDragRow={handleStartDragRow}
        onEndDragRow={handleEndDragRow}
        onDropOnRow={handleDropOnRow}
        onRegisterRowMenuRef={handleRegisterRowMenuRef}
        onToggleRowMenu={handleToggleRowMenu}
        draggingRowId={draggingRowId}
      />
    );
  };

  return (
    <div
      data-testid="db-table-view"
      data-layout="grid"
      className={
        mode === 'full-page' ? 'relative flex min-h-0 flex-1 flex-col' : 'relative flex flex-col'
      }
    >
      {viewport.isMobile && forceDesktopGrid && (
        <div
          className="flex items-center justify-end border-b px-2.5 py-1 text-[11px]"
          style={{ borderColor: 'var(--yesson-border-subtle)', color: 'var(--yesson-text-muted)' }}
        >
          <button
            type="button"
            data-testid="table-mobile-layout-toggle"
            onClick={() => setForceDesktopGrid(false)}
            className="rounded-[5px] border px-2 py-0.5 text-[11px] yesson-hover cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            {t('databases.stackedCards')}
          </button>
        </div>
      )}
      <div
        ref={scrollContainerRef}
        data-testid="db-table-scroll-container"
        style={{ contain: 'layout paint', willChange: 'scroll-position' }}
        className={
          mode === 'full-page' ? 'min-h-0 flex-1 overflow-auto' : 'max-h-[520px] overflow-auto'
        }
      >
        <div style={{ minWidth: totalTableWidth }}>
          {/* Sticky Header Row */}
          <div
            className="sticky top-0 z-20 flex border-b text-xs font-medium"
            style={{
              backgroundColor: 'var(--yesson-bg)',
              borderColor: 'var(--yesson-border)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            {/* Header Left Gutter (Select All) */}
            <div
              style={{
                width: GUTTER_WIDTH,
                minWidth: GUTTER_WIDTH,
                backgroundColor: 'var(--yesson-bg)',
              }}
              className="sticky left-0 z-30 flex shrink-0 items-center justify-center"
            >
              <Checkbox
                data-testid="table-select-all"
                ariaLabel={t('databases.selectAllRows')}
                checked={allSelected}
                onCheckedChange={() => toggleSelectAll()}
                className="opacity-60 hover:opacity-100"
              />
            </div>

            {visibleProperties.map((prop, colIdx) => {
              const width = getColWidth(prop);
              const isSticky = colIdx < frozenCount;
              return (
                <div
                  key={prop.id}
                  ref={(el) => {
                    headerRefs.current[prop.id] = el;
                  }}
                  draggable={!prop.isPrimary}
                  onDragStart={() => setDraggingColId(prop.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDropColumn(prop.id)}
                  data-testid={`table-header-${prop.id}`}
                  style={{
                    width,
                    minWidth: width,
                    maxWidth: width,
                    borderColor: showVerticalLines ? 'var(--yesson-border)' : 'transparent',
                    ...(isSticky
                      ? {
                          position: 'sticky',
                          left: stickyLefts[prop.id] ?? GUTTER_WIDTH,
                          zIndex: 30,
                          backgroundColor: 'var(--yesson-bg)',
                          boxShadow:
                            colIdx === frozenCount - 1
                              ? '2px 0 4px -2px rgba(0,0,0,0.08)'
                              : undefined,
                        }
                      : {}),
                  }}
                  className="relative flex shrink-0 items-center justify-between border-r px-2.5 py-2 select-none"
                >
                  <button
                    type="button"
                    data-testid={`table-header-btn-${slugify(prop.name)}`}
                    onClick={() =>
                      setOpenColMenuPropId((prev) => (prev === prop.id ? null : prop.id))
                    }
                    className="flex min-w-0 flex-1 items-center gap-1 truncate rounded px-0.5 text-left transition-colors yesson-hover cursor-pointer"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {prop.type === 'formula' && (
                      <Sigma
                        className="h-3 w-3 shrink-0"
                        style={{ color: 'var(--yesson-color-purple)' }}
                      />
                    )}
                    <span className="truncate">{prop.name}</span>
                  </button>
                  <div
                    data-testid={`col-resize-${prop.id}`}
                    onMouseDown={(e) => handleResizeStart(prop.id, width, e)}
                    title={t('databases.dragToResizeColumn')}
                    className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-[#2383e2]/60"
                  />
                </div>
              );
            })}

            {!collection.isLocked && (
              <button
                ref={addPropBtnRef}
                type="button"
                data-testid="table-add-property-btn"
                onClick={() => {
                  setInsertAtIdx(undefined);
                  if (onAddProperty) setAddPropOpen((v) => !v);
                  else onAddPropertyQuick();
                }}
                title={t('automations.addProperty')}
                className="flex w-11 shrink-0 items-center justify-center yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Column Header Menu Popover */}
          {openMenuProp && (
            <PropertyMenuPopover
              open={true}
              onOpenChange={(next) => {
                if (!next) setOpenColMenuPropId(null);
              }}
              anchorRef={{ current: headerRefs.current[openMenuProp.id] ?? null }}
              collection={collection}
              allCollections={allCollections}
              property={openMenuProp}
              isLocked={collection.isLocked}
              columnContext={{
                isWrapped: view.settings.columnWrap?.[openMenuProp.id] ?? view.settings.wrapCells,
                isFrozen:
                  visibleProperties.findIndex((p) => p.id === openMenuProp.id) < frozenCount &&
                  frozenCount > 1,
                calculation: view.settings.columnCalculations[openMenuProp.id] ?? 'none',
                onSort: (direction) =>
                  onUpdateView((prev) => ({
                    ...prev,
                    sorts: [
                      { property_id: openMenuProp.id, direction },
                      ...prev.sorts.filter((s) => s.property_id !== openMenuProp.id),
                    ],
                  })),
                onFilter: () =>
                  onUpdateView((prev) => ({
                    ...prev,
                    filter: prev.filter
                      ? {
                          and: [
                            prev.filter,
                            { property_id: openMenuProp.id, operator: 'is_not_empty' },
                          ],
                        }
                      : { property_id: openMenuProp.id, operator: 'is_not_empty' },
                  })),
                onGroup: () =>
                  onUpdateView((prev) => ({
                    ...prev,
                    groupBy: {
                      property_id: openMenuProp.id,
                      direction: 'ascending',
                      hide_empty: false,
                      date_granularity: 'month',
                      status_by: 'option',
                    },
                  })),
                onSetCalculation: (calc) =>
                  onUpdateView((prev) => ({
                    ...prev,
                    settings: {
                      ...prev.settings,
                      columnCalculations: {
                        ...prev.settings.columnCalculations,
                        [openMenuProp.id]: calc,
                      },
                    },
                  })),
                onToggleFreeze: () => {
                  const idx = visibleProperties.findIndex((p) => p.id === openMenuProp.id);
                  const targetCount = idx + 1;
                  onUpdateView((prev) => ({
                    ...prev,
                    settings: {
                      ...prev.settings,
                      frozenColumnCount:
                        prev.settings.frozenColumnCount === targetCount ? 1 : targetCount,
                    },
                  }));
                },
                onToggleWrap: () =>
                  onUpdateView((prev) => ({
                    ...prev,
                    settings: {
                      ...prev.settings,
                      columnWrap: {
                        ...(prev.settings.columnWrap ?? {}),
                        [openMenuProp.id]: !(
                          prev.settings.columnWrap?.[openMenuProp.id] ?? prev.settings.wrapCells
                        ),
                      },
                    },
                  })),
                onHideInView: () =>
                  onUpdateView((prev) => ({
                    ...prev,
                    settings: {
                      ...prev.settings,
                      hiddenProperties: [...prev.settings.hiddenProperties, openMenuProp.id],
                    },
                  })),
                onInsertLeft: () => {
                  const idx = collection.properties.findIndex((p) => p.id === openMenuProp.id);
                  setInsertAtIdx(Math.max(1, idx));
                  setAddPropOpen(true);
                },
                onInsertRight: () => {
                  const idx = collection.properties.findIndex((p) => p.id === openMenuProp.id);
                  setInsertAtIdx(idx + 1);
                  setAddPropOpen(true);
                },
              }}
              onUpdateProperty={(patch) => onUpdateProperty?.(openMenuProp.id, patch)}
              onDuplicateProperty={() => onDuplicateProperty?.(openMenuProp.id)}
              onDeleteProperty={() => onDeleteProperty?.(openMenuProp.id)}
              onAddSelectOption={(name, color) => onAddSelectOption(openMenuProp.id, name, color)}
              onUpdateSelectOption={(optId, patch) =>
                onUpdateSelectOption?.(openMenuProp.id, optId, patch)
              }
              onDeleteSelectOption={(optId) => onDeleteSelectOption?.(openMenuProp.id, optId)}
              onEditFormula={() => onEditFormula(openMenuProp, headerRefs.current[openMenuProp.id])}
            />
          )}

          {/* Add Property Popover */}
          {onAddProperty && addPropOpen && (
            <AddPropertyPopover
              open
              onOpenChange={setAddPropOpen}
              anchorRef={addPropBtnRef}
              onSelectType={(type, name) => onAddProperty(name, type, insertAtIdx)}
            />
          )}

          {/* Rows: Virtualized Grouped Sections OR Virtualized Flat/Hierarchy List */}
          {groupedBuckets ? (
            <GroupedTableVirtualRows
              groupedBuckets={groupedBuckets}
              collapsedGroups={collapsedGroups}
              onToggleGroup={(key) =>
                setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }))
              }
              onAddRowInBucket={(bucket) =>
                onAddRow(view.groupBy ? { [view.groupBy.property_id]: bucket.value } : undefined)
              }
              scrollContainerRef={scrollContainerRef}
              rowHeight={rowHeight}
              renderDataRow={renderDataRow}
            />
          ) : hierarchyRows.length === 0 ? (
            <div
              className="px-4 py-8 text-center text-xs"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('databases.noMatchingRowsClickNewTo')}
            </div>
          ) : (
            <TableVirtualRows
              hierarchyRows={hierarchyRows}
              scrollContainerRef={scrollContainerRef}
              rowHeight={rowHeight}
              scrollToIndexRef={scrollToIndexRef}
              renderDataRow={renderDataRow}
            />
          )}

          {/* Row Action Dropdown Menu */}
          {rowMenuId && (
            <DropdownMenu
              open={true}
              onOpenChange={(next) => {
                if (!next) setRowMenuId(null);
              }}
              anchorRef={{ current: rowMenuRefs.current[rowMenuId] ?? null }}
              align="end"
              data-testid="table-row-action-menu"
            >
              <DropdownMenuItem
                onClick={() => {
                  onOpenRow(rowMenuId);
                  setRowMenuId(null);
                }}
              >
                {t('databases.openInPeek')}
              </DropdownMenuItem>
              {onDuplicateRow && (
                <DropdownMenuItem
                  icon={<Copy className="h-3.5 w-3.5" />}
                  onClick={() => {
                    onDuplicateRow(rowMenuId);
                    setRowMenuId(null);
                  }}
                >
                  {t('common.duplicate')}
                </DropdownMenuItem>
              )}
              {onDeleteRow && (
                <DropdownMenuItem
                  destructive
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={() => {
                    onDeleteRow(rowMenuId);
                    setRowMenuId(null);
                  }}
                >
                  {t('databases.delete')}
                </DropdownMenuItem>
              )}
            </DropdownMenu>
          )}

          {/* Inline + New Row Button */}
          <button
            type="button"
            data-testid="table-new-row-btn"
            onClick={() => onAddRow()}
            className="flex w-full items-center gap-1.5 border-b px-3 py-2 text-left text-xs transition-colors yesson-hover cursor-pointer"
            style={{
              borderColor: 'var(--yesson-border-subtle)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t('databases.new')}</span>
          </button>

          {/* Memoized Hover Calculate ⌄ Footer Row */}
          <div
            data-testid="table-footer-calculations"
            className="group/footer flex text-[11px]"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <div style={{ width: GUTTER_WIDTH, minWidth: GUTTER_WIDTH }} className="shrink-0" />
            {visibleProperties.map((prop, colIdx) => {
              const width = getColWidth(prop);
              const isSticky = colIdx < frozenCount;
              const entry = footerCalcs[prop.id] ?? { calc: 'none' as const, value: null };
              const propSlug = slugify(prop.name);

              return (
                <div
                  key={prop.id}
                  style={{
                    width,
                    minWidth: width,
                    maxWidth: width,
                    ...(isSticky
                      ? {
                          position: 'sticky',
                          left: stickyLefts[prop.id] ?? GUTTER_WIDTH,
                          zIndex: 10,
                          backgroundColor: 'var(--yesson-bg)',
                        }
                      : {}),
                  }}
                  className="flex shrink-0 items-center justify-end gap-1.5 px-2.5 py-1.5"
                >
                  <button
                    ref={(el) => {
                      calcBtnRefs.current[prop.id] = el;
                    }}
                    type="button"
                    data-testid={`footer-calc-trigger-${propSlug}`}
                    onClick={() => setOpenCalcPropId((prev) => (prev === prop.id ? null : prop.id))}
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-opacity yesson-hover cursor-pointer ${
                      entry.calc !== 'none'
                        ? 'opacity-100'
                        : 'opacity-0 group-hover/footer:opacity-100 focus:opacity-100'
                    }`}
                  >
                    <span className="uppercase tracking-wide text-[10px]">
                      {entry.calc === 'none'
                        ? t('databases.calculate')
                        : t(`databases.calculation.${entry.calc}`)}
                    </span>
                    {entry.calc !== 'none' && (
                      <>
                        {' '}
                        <span
                          data-testid={`footer-calc-value-${prop.id}`}
                          className="font-mono text-xs font-semibold"
                          style={{ color: 'var(--yesson-text)' }}
                        >
                          {String(entry.value ?? '')}
                        </span>
                      </>
                    )}
                    <span className="sr-only"> ({prop.name})</span>
                    <ChevronDown className="h-3 w-3 opacity-60" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
            <div className="w-11 shrink-0" />
          </div>

          {/* Footer Calculate Portal Popover */}
          {openCalcProp && (
            <Popover
              open={true}
              onOpenChange={(next) => {
                if (!next) setOpenCalcPropId(null);
              }}
              anchorRef={{ current: calcBtnRefs.current[openCalcProp.id] ?? null }}
              side="top"
              align="end"
              data-testid="footer-calc-popover"
              className="w-[196px] p-1 max-h-64 overflow-y-auto"
            >
              {getCalculationsForProperty(openCalcProp).map((opt) => {
                const active =
                  (view.settings.columnCalculations[openCalcProp.id] ?? 'none') === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    data-testid={`footer-calc-opt-${opt}`}
                    onClick={() => {
                      onUpdateView((prev) => ({
                        ...prev,
                        settings: {
                          ...prev.settings,
                          columnCalculations: {
                            ...prev.settings.columnCalculations,
                            [openCalcProp.id]: opt,
                          },
                        },
                      }));
                      setOpenCalcPropId(null);
                    }}
                    className="flex w-full items-center justify-between rounded-[5px] px-2 py-1 text-xs yesson-hover cursor-pointer"
                    style={{
                      backgroundColor: active ? 'var(--yesson-bg-active)' : undefined,
                      color: 'var(--yesson-text)',
                    }}
                  >
                    <span>{t(`databases.calculation.${opt}`)}</span>
                    {active && <span style={{ color: 'var(--yesson-accent)' }}>✓</span>}
                  </button>
                );
              })}
            </Popover>
          )}
        </div>
      </div>

      {/* Floating Multi-Select Bulk Action Bar */}
      {selectedRowIds.size > 0 && (
        <div
          data-testid="table-bulk-bar"
          className="sticky bottom-3 z-30 mx-auto mt-2 inline-flex items-center gap-1 rounded-[10px] border px-2 py-1.5 text-xs"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border-strong)',
            boxShadow: 'var(--yesson-shadow-popover)',
            color: 'var(--yesson-text)',
          }}
        >
          <span className="px-2 font-medium" style={{ color: 'var(--yesson-accent)' }}>
            {t('databases.countSelected', { count: selectedRowIds.size })}
          </span>
          <div className="h-4 w-px" style={{ backgroundColor: 'var(--yesson-border)' }} />

          {statusProp && (
            <>
              <button
                ref={bulkStatusRef}
                type="button"
                data-testid="table-bulk-status-btn"
                onClick={() => setBulkStatusOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-[6px] px-2 py-1 yesson-hover cursor-pointer"
              >
                <span>{statusProp.name}</span>
                <ChevronDown className="h-3 w-3 opacity-60" />
              </button>
              {bulkStatusOpen && (
                <Popover
                  open
                  onOpenChange={setBulkStatusOpen}
                  anchorRef={bulkStatusRef}
                  side="top"
                  align="start"
                  className="w-[180px] p-1"
                >
                  {getSelectOptions(statusProp).map((opt) => {
                    const cls = OPTION_COLOR_CLASSES[opt.color];
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          for (const id of selectedRowIds) {
                            onUpdateRow(id, { properties: { [statusProp.id]: opt.id } });
                          }
                          setBulkStatusOpen(false);
                        }}
                        className="flex w-full items-center gap-1.5 rounded-[5px] px-2 py-1 text-xs yesson-hover cursor-pointer"
                      >
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${cls.bg} ${cls.text}`}
                        >
                          {opt.name}
                        </span>
                      </button>
                    );
                  })}
                </Popover>
              )}
            </>
          )}

          {onDuplicateRow && (
            <button
              type="button"
              data-testid="table-bulk-duplicate-btn"
              onClick={() => {
                for (const id of selectedRowIds) onDuplicateRow(id);
                setSelectedRowIds(new Set());
              }}
              className="inline-flex items-center gap-1 rounded-[6px] px-2 py-1 yesson-hover cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5 opacity-70" />
              {t('common.duplicate')}
            </button>
          )}

          {(onDeleteRows || onDeleteRow) && (
            <button
              type="button"
              data-testid="table-bulk-delete-btn"
              onClick={() => {
                const ids = Array.from(selectedRowIds);
                if (onDeleteRows) onDeleteRows(ids);
                else if (onDeleteRow) ids.forEach((id) => onDeleteRow(id));
                setSelectedRowIds(new Set());
              }}
              className="inline-flex items-center gap-1 rounded-[6px] px-2 py-1 yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-danger)' }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t('databases.delete')}
            </button>
          )}

          <button
            type="button"
            aria-label={t('databases.clearSelection')}
            onClick={() => setSelectedRowIds(new Set())}
            className="ml-1 rounded p-1 yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
