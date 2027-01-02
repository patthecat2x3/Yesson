import { useVirtualizer } from '@tanstack/react-virtual';
import type { PropertyOptionColor } from '@yesson/contracts';
import { DropdownMenu, DropdownMenuItem } from '@yesson/ui';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useResponsiveViewport } from '../../../hooks/useResponsiveViewport';
import { useI18n } from '../../../lib/i18n/I18nProvider';
import type { WorkspacePerson } from '../../../types/inbox';
import { PropertyEditor } from '../PropertyEditor';
import { computeColumnCalculation, groupEvaluatedRows } from '../query-client';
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

export interface BoardViewProps {
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  visibleProperties: readonly ClientPropertyDef[];
  people: readonly WorkspacePerson[];
  startOfWeek?: 'monday' | 'sunday';
  workspaceId?: string;
  apiBaseUrl?: string;
  onUpdateRow: (
    rowId: string,
    patch: { title?: string; properties?: Record<string, unknown> },
  ) => void;
  onAddRow: (initialProperties?: Record<string, unknown>) => void;
  onDuplicateRow?: ((rowId: string) => void) | undefined;
  onDeleteRow?: ((rowId: string) => void) | undefined;
  onReorderRows?: ((fromRowId: string, toRowId: string) => void) | undefined;
  onAddSelectOption: (
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string } | null;
  onReorderSelectOptions?:
    ((propertyId: string, fromIndex: number, toIndex: number) => void) | undefined;
  onOpenRow: (rowId: string) => void;
  onOpenRelatedRow?: ((collectionId: string, rowId: string, title: string) => void) | undefined;
  onEditFormula: (property: ClientPropertyDef, anchorEl?: HTMLElement | null) => void;
}

const BOARD_COLUMN_VIRTUAL_THRESHOLD = 25;

function BoardColumnCards({
  rows,
  estimatedCardHeight,
  renderCard,
}: {
  rows: readonly EvaluatedRow[];
  estimatedCardHeight: number;
  renderCard: (evalRow: EvaluatedRow) => React.ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const shouldVirtualize = rows.length > BOARD_COLUMN_VIRTUAL_THRESHOLD;
  const virtualizer = useVirtualizer({
    count: shouldVirtualize ? rows.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimatedCardHeight,
    overscan: 4,
    initialRect: { width: 260, height: 560 },
  });

  if (!shouldVirtualize) {
    return <div className="space-y-2">{rows.map(renderCard)}</div>;
  }

  return (
    <div
      ref={scrollRef}
      data-testid="board-column-virtual-scroll"
      className="max-h-[560px] overflow-y-auto pr-0.5"
    >
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((vItem) => {
          const er = rows[vItem.index];
          if (!er) return null;
          return (
            <div
              key={er.row.id}
              data-index={vItem.index}
              ref={virtualizer.measureElement}
              className="pb-2"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${vItem.start}px)`,
              }}
            >
              {renderCard(er)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function BoardView({
  collection,
  allCollections,
  view,
  rows,
  visibleProperties,
  people,
  startOfWeek = 'monday',
  workspaceId = '',
  apiBaseUrl = '',
  onUpdateRow,
  onAddRow,
  onDuplicateRow,
  onDeleteRow,
  onReorderRows,
  onAddSelectOption,
  onReorderSelectOptions,
  onOpenRow,
  onOpenRelatedRow,
  onEditFormula,
}: BoardViewProps) {
  const { t } = useI18n();
  const [draggedRowId, setDraggedRowId] = useState<string | null>(null);
  const [draggedColKey, setDraggedColKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const [collapsedSwimlanes, setCollapsedSwimlanes] = useState<Record<string, boolean>>({});
  const [collapsedCols, setCollapsedCols] = useState<Record<string, boolean>>({});
  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [editingTitleRowId, setEditingTitleRowId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [cardMenuRowId, setCardMenuRowId] = useState<string | null>(null);
  const cardMenuRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const viewport = useResponsiveViewport();

  const fallbackGroupProp =
    collection.properties.find((p) => p.type === 'status') ??
    collection.properties.find((p) => p.type === 'select') ??
    collection.properties[0];

  const effectiveGroupBy = useMemo(
    () =>
      view.groupBy ??
      (fallbackGroupProp
        ? {
            property_id: fallbackGroupProp.id,
            direction: 'ascending' as const,
            hide_empty: false,
            date_granularity: 'month' as const,
            status_by: 'option' as const,
          }
        : null),
    [view.groupBy, fallbackGroupProp],
  );

  const groupProp = effectiveGroupBy
    ? (collection.properties.find((p) => p.id === effectiveGroupBy.property_id) ?? null)
    : null;

  const columns = useMemo(
    () => groupEvaluatedRows(rows, effectiveGroupBy, null, collection.properties),
    [rows, effectiveGroupBy, collection.properties],
  );
  const swimlanes = useMemo(
    () =>
      view.subGroupBy
        ? groupEvaluatedRows(rows, view.subGroupBy, null, collection.properties)
        : null,
    [rows, view.subGroupBy, collection.properties],
  );

  // O(N) memoized swimlane matrix instead of O(N^2) filter inside render
  const swimlaneMatrix = useMemo(() => {
    const matrix = new Map<string, EvaluatedRow[]>();
    if (!swimlanes) return matrix;
    const rowToSwimlane = new Map<string, string>();
    for (const lane of swimlanes) {
      for (const er of lane.rows) rowToSwimlane.set(er.row.id, lane.key);
    }
    for (const col of columns) {
      for (const er of col.rows) {
        const laneKey = rowToSwimlane.get(er.row.id);
        if (!laneKey) continue;
        const k = `${laneKey}::${col.key}`;
        const list = matrix.get(k);
        if (list) list.push(er);
        else matrix.set(k, [er]);
      }
    }
    return matrix;
  }, [columns, swimlanes]);

  const cardWidthClass =
    view.settings.cardSize === 'small'
      ? 'w-56'
      : view.settings.cardSize === 'large'
        ? 'w-80'
        : 'w-68';

  const calcProp =
    collection.properties.find((p) => p.id === view.settings.boardCalculationPropertyId) ??
    collection.properties.find((p) => p.type === 'number') ??
    collection.properties[0];

  const cardProperties = visibleProperties.filter(
    (p) => !p.isPrimary && p.id !== effectiveGroupBy?.property_id,
  );

  const handleDropOnColumn = (
    targetCol: ClientGroupBucket,
    targetSubGroup?: ClientGroupBucket,
    transferRowId?: string,
  ) => {
    if (draggedColKey && groupProp && onReorderSelectOptions) {
      const opts = getSelectOptions(groupProp);
      const fromIdx = opts.findIndex((o) => o.id === draggedColKey);
      const toIdx = opts.findIndex((o) => o.id === targetCol.key);
      if (fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
        onReorderSelectOptions(groupProp.id, fromIdx, toIdx);
      }
      setDraggedColKey(null);
      setDragOverKey(null);
      return;
    }

    const resolvedRowId = draggedRowId || transferRowId || null;
    if (!resolvedRowId || !effectiveGroupBy) return;
    const patchProps: Record<string, unknown> = {
      [effectiveGroupBy.property_id]: targetCol.value,
    };
    if (view.subGroupBy && targetSubGroup) {
      patchProps[view.subGroupBy.property_id] = targetSubGroup.value;
    }
    onUpdateRow(resolvedRowId, { properties: patchProps });
    setDraggedRowId(null);
    setDragOverKey(null);
  };

  const renderCard = (evalRow: EvaluatedRow) => {
    const { row } = evalRow;
    const filesProp = collection.properties.find((p) => p.type === 'files');
    const firstFile =
      filesProp && Array.isArray(row.properties[filesProp.id])
        ? (row.properties[filesProp.id] as Array<{ name?: string; url?: string }>)[0]
        : null;
    const isEditingTitle = editingTitleRowId === row.id;

    return (
      <div
        key={row.id}
        draggable={!isEditingTitle}
        data-testid={`board-card-${row.id}`}
        onDragStart={(e) => {
          e.stopPropagation();
          setDraggedRowId(row.id);
          e.dataTransfer.setData('text/plain', row.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(e) => {
          if (draggedRowId && draggedRowId !== row.id) {
            e.preventDefault();
          }
        }}
        onDrop={(e) => {
          if (draggedRowId && draggedRowId !== row.id) {
            e.preventDefault();
            onReorderRows?.(draggedRowId, row.id);
          }
        }}
        onDragEnd={() => {
          setDraggedRowId(null);
          setDragOverKey(null);
        }}
        onClick={() => {
          if (!isEditingTitle) onOpenRow(row.id);
        }}
        className="group/card relative cursor-grab rounded-[8px] border p-2.5 shadow-2xs transition hover:shadow-xs active:cursor-grabbing"
        style={{
          backgroundColor: 'var(--yesson-bg)',
          borderColor: 'var(--yesson-border)',
          color: 'var(--yesson-text)',
        }}
      >
        {/* Hover Edit / ··· Card Controls */}
        <div
          className="absolute right-1.5 top-1.5 z-10 hidden items-center gap-0.5 rounded-[5px] border p-0.5 group-hover/card:flex"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            aria-label={t('databases.renameCard')}
            onClick={() => {
              setTitleDraft(row.title);
              setEditingTitleRowId(row.id);
            }}
            className="rounded p-1 yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <Pencil className="h-3 w-3" />
          </button>
          <button
            ref={(el) => {
              cardMenuRefs.current[row.id] = el;
            }}
            type="button"
            aria-label={t('databases.cardActions')}
            onClick={() => setCardMenuRowId((prev) => (prev === row.id ? null : row.id))}
            className="rounded p-1 yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <MoreHorizontal className="h-3 w-3" />
          </button>
        </div>

        {/* Card Preview */}
        {view.settings.cardPreview === 'page_cover' && row.cover && (
          <div
            data-testid={`board-card-cover-${row.id}`}
            className="mb-2 h-20 w-full rounded-[6px]"
            style={{ background: row.cover }}
          />
        )}
        {view.settings.cardPreview === 'page_content' && row.contentSnippet && (
          <div
            data-testid={`board-card-content-${row.id}`}
            className="mb-2 line-clamp-3 rounded p-2 text-[11px]"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            {row.contentSnippet}
          </div>
        )}
        {view.settings.cardPreview === 'files' && firstFile && (
          <div
            className="mb-2 truncate rounded px-2 py-1 text-[11px]"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            📎 {firstFile.name ?? firstFile.url}
          </div>
        )}

        {/* Title */}
        <div className="mb-1.5 flex items-center gap-1.5 pr-10 text-sm font-medium">
          {row.icon && <span>{row.icon}</span>}
          {isEditingTitle ? (
            <input
              autoFocus
              value={titleDraft}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => {
                onUpdateRow(row.id, { title: titleDraft });
                setEditingTitleRowId(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  onUpdateRow(row.id, { title: titleDraft });
                  setEditingTitleRowId(null);
                } else if (e.key === 'Escape') {
                  setEditingTitleRowId(null);
                }
              }}
              className="w-full rounded border px-1 py-0.5 text-sm focus:outline-none"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-accent)',
                color: 'var(--yesson-text)',
              }}
            />
          ) : (
            <span className="truncate">{row.title || t('common.untitled')}</span>
          )}
        </div>

        {/* All Visible Card Properties (removed .slice(0, 4) cap!) */}
        {cardProperties.length > 0 && (
          <div className="space-y-1" onClick={(e) => e.stopPropagation()}>
            {cardProperties.map((prop) => (
              <div key={prop.id} className="flex items-center justify-between gap-2 text-xs">
                <span
                  className="shrink-0 text-[10px]"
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
                    onUpdateRow={(patch) => onUpdateRow(row.id, patch)}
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

  const canAddGroup =
    !collection.isLocked &&
    Boolean(groupProp && (groupProp.type === 'select' || groupProp.type === 'status'));

  const renderColumnList = (
    colBuckets: readonly ClientGroupBucket[],
    swimlane?: ClientGroupBucket,
  ) => (
    <div
      data-testid="board-columns-container"
      data-layout={viewport.isMobile ? 'stacked' : 'kanban'}
      className={
        viewport.isMobile
          ? 'flex flex-col gap-3 p-2.5'
          : 'flex items-start gap-3 overflow-x-auto p-3'
      }
    >
      {colBuckets.map((col) => {
        const dropKey = swimlane ? `${swimlane.key}::${col.key}` : col.key;
        const colorCls = OPTION_COLOR_CLASSES[col.color];
        const colRows = swimlane ? (swimlaneMatrix.get(dropKey) ?? []) : col.rows;
        const summaryVal =
          calcProp && view.settings.boardColumnCalculation !== 'none'
            ? computeColumnCalculation(colRows, calcProp, view.settings.boardColumnCalculation)
            : null;
        const isCollapsed = Boolean(collapsedCols[col.key]);
        const slug = col.label.toLowerCase().replace(/[^a-z0-9]+/g, '-');

        if (isCollapsed) {
          return (
            <button
              key={dropKey}
              type="button"
              data-testid={`board-column-${slug}`}
              onClick={() => setCollapsedCols((prev) => ({ ...prev, [col.key]: false }))}
              className={
                viewport.isMobile
                  ? 'flex w-full items-center justify-between gap-2 rounded-[10px] border px-3 py-2.5 transition-colors yesson-hover cursor-pointer'
                  : 'flex w-10 shrink-0 flex-col items-center gap-2 rounded-[10px] border py-3 transition-colors yesson-hover cursor-pointer'
              }
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor:
                  view.settings.colorColumns && col.color !== 'default'
                    ? `var(--yesson-bg-${col.color})`
                    : 'var(--yesson-bg-subtle)',
              }}
              title={t('databases.expandLabel', { label: groupLabel(col, t) })}
            >
              <ChevronRight className="h-3.5 w-3.5" style={{ color: 'var(--yesson-text-muted)' }} />
              <span
                className={
                  viewport.isMobile
                    ? 'flex-1 text-left text-xs font-medium'
                    : 'text-xs font-medium [writing-mode:vertical-rl] rotate-180'
                }
                style={{ color: 'var(--yesson-text)' }}
              >
                {groupLabel(col, t)}
              </span>
              <span className="font-mono text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                {colRows.length}
              </span>
            </button>
          );
        }

        const colTint =
          view.settings.colorColumns && col.color !== 'default'
            ? `var(--yesson-bg-${col.color})`
            : 'var(--yesson-bg-subtle)';

        return (
          <div
            key={dropKey}
            data-testid={`board-column-${slug}`}
            data-group-key={col.key}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverKey(dropKey);
            }}
            onDragLeave={() => {
              if (dragOverKey === dropKey) setDragOverKey(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleDropOnColumn(col, swimlane, e.dataTransfer.getData('text/plain'));
            }}
            className={`${viewport.isMobile ? 'w-full' : `${cardWidthClass} shrink-0`} rounded-[10px] border p-2 transition-colors`}
            style={{
              borderColor:
                dragOverKey === dropKey ? 'var(--yesson-accent)' : 'var(--yesson-border)',
              backgroundColor: dragOverKey === dropKey ? 'var(--yesson-accent-subtle)' : colTint,
            }}
          >
            {/* Column Header (draggable to reorder columns) */}
            <div
              draggable={!collection.isLocked && Boolean(onReorderSelectOptions)}
              onDragStart={() => setDraggedColKey(col.key)}
              onDragEnd={() => setDraggedColKey(null)}
              className="mb-2 flex cursor-grab items-center justify-between gap-2 px-1 active:cursor-grabbing"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <button
                  type="button"
                  aria-label={t('databases.collapseLabel', { label: groupLabel(col, t) })}
                  onClick={() => setCollapsedCols((prev) => ({ ...prev, [col.key]: true }))}
                  className="rounded p-0.5 yesson-hover cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  <ChevronDown className="h-3 w-3" />
                </button>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${colorCls.bg} ${colorCls.text}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${colorCls.dot}`} />
                  {groupLabel(col, t)}
                </span>
              </div>
              {summaryVal !== null && (
                <span
                  data-testid={`board-col-summary-${slug}`}
                  className="font-mono text-xs"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {String(summaryVal)}
                </span>
              )}
            </div>

            {/* Cards (virtualized per column above threshold so 2k+ rows never freeze) */}
            <BoardColumnCards
              rows={colRows}
              estimatedCardHeight={
                (view.settings.cardPreview !== 'none' ? 100 : 0) + 46 + cardProperties.length * 24
              }
              renderCard={renderCard}
            />

            {/* Inline + New inside Column */}
            <button
              type="button"
              data-testid={`board-add-card-${slug}`}
              onClick={() => {
                const props: Record<string, unknown> = {};
                if (effectiveGroupBy) props[effectiveGroupBy.property_id] = col.value;
                if (view.subGroupBy && swimlane)
                  props[view.subGroupBy.property_id] = swimlane.value;
                onAddRow(props);
              }}
              className="mt-2 flex w-full items-center gap-1 rounded-[6px] px-2 py-1.5 text-xs transition-colors yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t('databases.new')}</span>
            </button>
          </div>
        );
      })}

      {/* + Add a group button */}
      {canAddGroup && !swimlane && (
        <div className={viewport.isMobile ? 'w-full' : 'w-56 shrink-0'}>
          {addingGroup ? (
            <div
              className="rounded-[10px] border p-2 space-y-1.5"
              style={{
                backgroundColor: 'var(--yesson-bg-elevated)',
                borderColor: 'var(--yesson-border)',
              }}
            >
              <input
                autoFocus
                data-testid="board-add-group-input"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder={t('databases.groupName')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newGroupName.trim() && groupProp) {
                    onAddSelectOption(groupProp.id, newGroupName.trim(), 'blue');
                    setNewGroupName('');
                    setAddingGroup(false);
                  } else if (e.key === 'Escape') {
                    setAddingGroup(false);
                  }
                }}
                className="h-7 w-full rounded-[6px] border px-2 text-xs focus:outline-none"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-accent)',
                  color: 'var(--yesson-text)',
                }}
              />
              <div className="flex justify-end gap-1">
                <button
                  type="button"
                  onClick={() => setAddingGroup(false)}
                  className="rounded px-2 py-1 text-xs yesson-hover cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (newGroupName.trim() && groupProp) {
                      onAddSelectOption(groupProp.id, newGroupName.trim(), 'blue');
                    }
                    setNewGroupName('');
                    setAddingGroup(false);
                  }}
                  className="rounded px-2 py-1 text-xs font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--yesson-accent-bg)',
                    color: 'var(--yesson-accent-fg)',
                  }}
                >
                  {t('home.add')}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              data-testid="board-add-group-btn"
              onClick={() => setAddingGroup(true)}
              className="flex w-full items-center gap-1.5 rounded-[10px] border border-dashed px-3 py-2 text-xs font-medium yesson-hover cursor-pointer"
              style={{
                borderColor: 'var(--yesson-border-strong)',
                color: 'var(--yesson-text-muted)',
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              {t('databases.addAGroup')}
            </button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div data-testid="db-board-view" className="min-h-[260px]">
      {swimlanes ? (
        <div
          className="divide-y divide-[var(--yesson-border)]"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          {swimlanes.map((lane) => {
            const collapsed = Boolean(collapsedSwimlanes[lane.key]);
            const laneColor = OPTION_COLOR_CLASSES[lane.color];
            return (
              <div
                key={lane.key}
                data-testid={`board-swimlane-${lane.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedSwimlanes((prev) => ({ ...prev, [lane.key]: !collapsed }))
                  }
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold yesson-hover cursor-pointer"
                  style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
                >
                  {collapsed ? (
                    <ChevronRight className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                  <span className={`rounded px-2 py-0.5 ${laneColor.bg} ${laneColor.text}`}>
                    {groupLabel(lane, t)}
                  </span>
                  <span className="font-mono" style={{ color: 'var(--yesson-text-muted)' }}>
                    {lane.rows.length}
                  </span>
                </button>
                {!collapsed && renderColumnList(columns, lane)}
              </div>
            );
          })}
        </div>
      ) : (
        renderColumnList(columns)
      )}

      {/* Card ··· Action Menu */}
      {cardMenuRowId && (
        <DropdownMenu
          open={true}
          onOpenChange={(next) => {
            if (!next) setCardMenuRowId(null);
          }}
          anchorRef={{ current: cardMenuRefs.current[cardMenuRowId] ?? null }}
          align="end"
          data-testid="board-card-action-menu"
        >
          <DropdownMenuItem
            onClick={() => {
              onOpenRow(cardMenuRowId);
              setCardMenuRowId(null);
            }}
          >
            {t('databases.openInPeek')}
          </DropdownMenuItem>
          {onDuplicateRow && (
            <DropdownMenuItem
              icon={<Copy className="h-3.5 w-3.5" />}
              onClick={() => {
                onDuplicateRow(cardMenuRowId);
                setCardMenuRowId(null);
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
                onDeleteRow(cardMenuRowId);
                setCardMenuRowId(null);
              }}
            >
              {t('databases.delete')}
            </DropdownMenuItem>
          )}
        </DropdownMenu>
      )}
    </div>
  );
}
