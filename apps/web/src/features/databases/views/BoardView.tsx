import type { PropertyOptionColor } from '@yesson/contracts';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { useState } from 'react';
import type { WorkspacePerson } from '../../../types/inbox';
import { PropertyEditor } from '../PropertyEditor';
import { computeColumnCalculation, groupEvaluatedRows } from '../query-client';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientGroupBucket,
  type ClientPropertyDef,
  type EvaluatedRow,
  OPTION_COLOR_CLASSES,
} from '../types';

export interface BoardViewProps {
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
  onAddRow: (initialProperties?: Record<string, unknown>) => void;
  onAddSelectOption: (
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string } | null;
  onOpenRow: (rowId: string) => void;
  onEditFormula: (property: ClientPropertyDef) => void;
}

export function BoardView({
  collection,
  allCollections,
  view,
  rows,
  visibleProperties,
  people,
  onUpdateRow,
  onAddRow,
  onAddSelectOption,
  onOpenRow,
  onEditFormula,
}: BoardViewProps) {
  const [draggedRowId, setDraggedRowId] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const [collapsedSwimlanes, setCollapsedSwimlanes] = useState<Record<string, boolean>>({});

  const fallbackGroupProp =
    collection.properties.find((p) => p.type === 'status') ??
    collection.properties.find((p) => p.type === 'select') ??
    collection.properties[0];

  const effectiveGroupBy = view.groupBy ?? (fallbackGroupProp
    ? {
        property_id: fallbackGroupProp.id,
        direction: 'ascending' as const,
        hide_empty: false,
        date_granularity: 'month' as const,
        status_by: 'option' as const,
      }
    : null);

  const columns = groupEvaluatedRows(rows, effectiveGroupBy, null, collection.properties);
  const swimlanes = view.subGroupBy
    ? groupEvaluatedRows(rows, view.subGroupBy, null, collection.properties)
    : null;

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

    return (
      <div
        key={row.id}
        draggable
        data-testid={`board-card-${row.id}`}
        onDragStart={(e) => {
          e.stopPropagation();
          setDraggedRowId(row.id);
          e.dataTransfer.setData('text/plain', row.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => {
          setDraggedRowId(null);
          setDragOverKey(null);
        }}
        onClick={() => onOpenRow(row.id)}
        className="group cursor-grab rounded-lg border border-neutral-200 bg-white p-2.5 shadow-xs transition hover:border-neutral-300 hover:shadow-sm active:cursor-grabbing dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-700"
      >
        {/* Card Preview */}
        {view.settings.cardPreview === 'page_cover' && row.cover && (
          <div
            data-testid={`board-card-cover-${row.id}`}
            className="mb-2 h-20 w-full rounded-md"
            style={{ background: row.cover }}
          />
        )}
        {view.settings.cardPreview === 'page_content' && row.contentSnippet && (
          <div
            data-testid={`board-card-content-${row.id}`}
            className="mb-2 line-clamp-3 rounded bg-neutral-50 p-2 text-[11px] text-neutral-500 dark:bg-neutral-950 dark:text-neutral-400"
          >
            {row.contentSnippet}
          </div>
        )}
        {view.settings.cardPreview === 'files' && firstFile && (
          <div className="mb-2 truncate rounded bg-neutral-100 px-2 py-1 text-[11px] text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
            📎 {firstFile.name ?? firstFile.url}
          </div>
        )}

        {/* Title */}
        <div className="mb-1.5 flex items-center gap-1.5 text-sm font-medium">
          {row.icon && <span>{row.icon}</span>}
          <span className="truncate">{row.title || 'Untitled'}</span>
        </div>

        {/* Card Visible Properties */}
        {cardProperties.length > 0 && (
          <div className="space-y-1" onClick={(e) => e.stopPropagation()}>
            {cardProperties.slice(0, 4).map((prop) => (
              <div key={prop.id} className="flex items-center justify-between gap-2 text-xs">
                <span className="shrink-0 text-[10px] text-neutral-400">{prop.name}</span>
                <div className="min-w-0 flex-1">
                  <PropertyEditor
                    collection={collection}
                    allCollections={allCollections}
                    evalRow={evalRow}
                    property={prop}
                    people={people}
                    compact
                    onUpdateRow={(patch) => onUpdateRow(row.id, patch)}
                    onAddSelectOption={onAddSelectOption}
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

  const renderColumnList = (
    colBuckets: readonly ClientGroupBucket[],
    swimlane?: ClientGroupBucket,
  ) => (
    <div className="flex items-start gap-3 overflow-x-auto p-3">
      {colBuckets.map((col) => {
        const dropKey = swimlane ? `${swimlane.key}::${col.key}` : col.key;
        const colorCls = OPTION_COLOR_CLASSES[col.color];
        const colRows = swimlane
          ? col.rows.filter((r) => swimlane.rows.some((sr) => sr.row.id === r.row.id))
          : col.rows;
        const summaryVal =
          calcProp && view.settings.boardColumnCalculation !== 'none'
            ? computeColumnCalculation(colRows, calcProp, view.settings.boardColumnCalculation)
            : null;

        return (
          <div
            key={dropKey}
            data-testid={`board-column-${col.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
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
            className={`${cardWidthClass} shrink-0 rounded-xl border p-2 transition-colors ${
              dragOverKey === dropKey
                ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/30'
                : 'border-neutral-200/80 bg-neutral-50/60 dark:border-neutral-800 dark:bg-neutral-900/40'
            }`}
          >
            {/* Column Header */}
            <div className="mb-2 flex items-center justify-between gap-2 px-1">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${colorCls.bg} ${colorCls.text}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${colorCls.dot}`} />
                {col.label}
              </span>
              {summaryVal !== null && (
                <span
                  data-testid={`board-col-summary-${col.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                  className="font-mono text-xs text-neutral-500"
                >
                  {String(summaryVal)}
                </span>
              )}
            </div>

            {/* Cards */}
            <div className="space-y-2">
              {colRows.map(renderCard)}
            </div>

            {/* Inline + New inside Column */}
            <button
              type="button"
              data-testid={`board-add-card-${col.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
              onClick={() => {
                const props: Record<string, unknown> = {};
                if (effectiveGroupBy) props[effectiveGroupBy.property_id] = col.value;
                if (view.subGroupBy && swimlane) props[view.subGroupBy.property_id] = swimlane.value;
                onAddRow(props);
              }}
              className="mt-2 flex w-full items-center gap-1 rounded-md px-2 py-1.5 text-xs text-neutral-500 hover:bg-neutral-200/60 hover:text-neutral-900 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New</span>
            </button>
          </div>
        );
      })}
    </div>
  );

  return (
    <div data-testid="db-board-view" className="min-h-[260px]">
      {swimlanes ? (
        <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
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
                  className="flex w-full items-center gap-2 bg-neutral-100/60 px-3 py-2 text-left text-xs font-semibold hover:bg-neutral-100 dark:bg-neutral-900/60 dark:hover:bg-neutral-900"
                >
                  {collapsed ? (
                    <ChevronRight className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                  <span className={`rounded px-2 py-0.5 ${laneColor.bg} ${laneColor.text}`}>
                    {lane.label}
                  </span>
                  <span className="font-mono text-neutral-400">{lane.rows.length}</span>
                </button>
                {!collapsed && renderColumnList(columns, lane)}
              </div>
            );
          })}
        </div>
      ) : (
        renderColumnList(columns)
      )}
    </div>
  );
}
