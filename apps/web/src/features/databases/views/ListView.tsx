import { useVirtualizer } from '@tanstack/react-virtual';
import type { PropertyOptionColor } from '@yesson/contracts';
import { DropdownMenu, DropdownMenuItem, Tooltip } from '@yesson/ui';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  GripVertical,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { WorkspacePerson } from '../../../types/inbox';
import { buildSubItemTree } from '../hierarchy';
import { PropertyEditor } from '../PropertyEditor';
import { groupEvaluatedRows } from '../query-client';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientGroupBucket,
  type ClientPropertyDef,
  type EvaluatedRow,
  OPTION_COLOR_CLASSES,
} from '../types';
import { useI18n } from '../../../lib/i18n/I18nProvider';
import { groupLabel } from './group-label';

const LIST_VIRTUAL_THRESHOLD = 60;

type ListVirtualItem =
  | { kind: 'group-header'; bucket: ClientGroupBucket; collapsed: boolean }
  | { kind: 'group-add'; bucket: ClientGroupBucket }
  | {
      kind: 'row';
      evalRow: EvaluatedRow;
      depth: number;
      hasChildren: boolean;
      isExpanded: boolean;
    };

function VirtualizedListItems({
  items,
  renderItem,
}: {
  items: readonly ListVirtualItem[];
  renderItem: (item: ListVirtualItem) => React.ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (items[index]?.kind === 'row' ? 40 : 34),
    overscan: 8,
    initialRect: { width: 900, height: 600 },
  });

  return (
    <div
      ref={scrollRef}
      data-testid="list-virtual-scroll-container"
      className="max-h-[600px] overflow-y-auto"
    >
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((vItem) => {
          const item = items[vItem.index];
          if (!item) return null;
          return (
            <div
              key={vItem.key}
              data-index={vItem.index}
              ref={virtualizer.measureElement}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${vItem.start}px)`,
              }}
            >
              {renderItem(item)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface ListViewProps {
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  visibleProperties: readonly ClientPropertyDef[];
  people: readonly WorkspacePerson[];
  startOfWeek?: 'monday' | 'sunday';
  workspaceId?: string;
  apiBaseUrl?: string;
  pendingFocusRow?: { rowId: string; nonce: number } | null;
  onConsumePendingFocusRow?: (() => void) | undefined;
  onUpdateRow: (
    rowId: string,
    patch: { title?: string; properties?: Record<string, unknown> },
  ) => void;
  onAddRow: (initialProps?: Record<string, unknown>) => void;
  onDuplicateRow?: ((rowId: string) => void) | undefined;
  onDeleteRow?: ((rowId: string) => void) | undefined;
  onReorderRows?: ((fromRowId: string, toRowId: string) => void) | undefined;
  onAddSubItem?: ((parentRowId: string) => void) | undefined;
  onAddSelectOption: (
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string } | null;
  onOpenRow: (rowId: string) => void;
  onOpenRelatedRow?: ((collectionId: string, rowId: string, title: string) => void) | undefined;
  onEditFormula: (property: ClientPropertyDef, anchorEl?: HTMLElement | null) => void;
}

export function ListView({
  collection,
  allCollections,
  view,
  rows,
  visibleProperties,
  people,
  startOfWeek = 'monday',
  workspaceId = '',
  apiBaseUrl = '',
  pendingFocusRow = null,
  onConsumePendingFocusRow,
  onUpdateRow,
  onAddRow,
  onDuplicateRow,
  onDeleteRow,
  onReorderRows,
  onAddSubItem,
  onAddSelectOption,
  onOpenRow,
  onOpenRelatedRow,
  onEditFormula,
}: ListViewProps) {
  const { t } = useI18n();
  const rightProperties = visibleProperties.filter((p) => !p.isPrimary);
  const [collapsedParentIds, setCollapsedParentIds] = useState<Set<string>>(() => new Set());
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [draggingRowId, setDraggingRowId] = useState<string | null>(null);
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [rowMenuId, setRowMenuId] = useState<string | null>(null);
  const rowMenuRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const subItemsEnabled = Boolean(collection.subItemsConfig?.enabled);

  useEffect(() => {
    if (!pendingFocusRow) return;
    const matched = rows.find((er) => er.row.id === pendingFocusRow.rowId);
    if (!matched) return;
    setTitleDraft(matched.row.title);
    setEditingRowId(matched.row.id);
    onConsumePendingFocusRow?.();
  }, [pendingFocusRow, rows, onConsumePendingFocusRow]);

  const hierarchyRows = useMemo(() => {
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

  const flatVirtualItems = useMemo<ListVirtualItem[]>(() => {
    if (groupedBuckets) {
      const list: ListVirtualItem[] = [];
      for (const bucket of groupedBuckets) {
        const collapsed = Boolean(collapsedGroups[bucket.key]);
        list.push({ kind: 'group-header', bucket, collapsed });
        if (!collapsed) {
          for (const er of bucket.rows) {
            list.push({
              kind: 'row',
              evalRow: er,
              depth: 0,
              hasChildren: false,
              isExpanded: false,
            });
          }
          list.push({ kind: 'group-add', bucket });
        }
      }
      return list;
    }
    return hierarchyRows.map(({ evalRow, depth, hasChildren, isExpanded }) => ({
      kind: 'row' as const,
      evalRow,
      depth,
      hasChildren,
      isExpanded,
    }));
  }, [groupedBuckets, collapsedGroups, hierarchyRows]);

  const shouldVirtualize = flatVirtualItems.length > LIST_VIRTUAL_THRESHOLD;

  const toggleSubItemExpand = (rowId: string) => {
    setCollapsedParentIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };

  const renderRow = (
    evalRow: EvaluatedRow,
    depth: number,
    hasChildren: boolean,
    isExpanded: boolean,
  ) => {
    const isEditing = editingRowId === evalRow.row.id;
    return (
      <div
        key={evalRow.row.id}
        data-testid={`list-row-${evalRow.row.id}`}
        data-depth={depth}
        onDragOver={(e) => {
          if (draggingRowId && draggingRowId !== evalRow.row.id) e.preventDefault();
        }}
        onDrop={(e) => {
          if (draggingRowId && draggingRowId !== evalRow.row.id) {
            e.preventDefault();
            onReorderRows?.(draggingRowId, evalRow.row.id);
            setDraggingRowId(null);
          }
        }}
        onClick={() => {
          if (!isEditing) onOpenRow(evalRow.row.id);
        }}
        className="group/listrow flex cursor-pointer items-center justify-between gap-4 border-b px-2 py-2 transition-colors yesson-hover"
        style={{ borderColor: 'var(--yesson-border-subtle)', color: 'var(--yesson-text)' }}
      >
        <div
          style={{ paddingLeft: subItemsEnabled ? depth * 20 : 0 }}
          className="flex min-w-[220px] flex-1 items-center gap-1.5"
        >
          <span
            draggable={!collection.isLocked}
            onClick={(e) => e.stopPropagation()}
            onDragStart={() => setDraggingRowId(evalRow.row.id)}
            onDragEnd={() => setDraggingRowId(null)}
            title={t('databases.dragToReorder')}
            className="cursor-grab opacity-0 transition-opacity group-hover/listrow:opacity-60 hover:opacity-100"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <GripVertical className="h-3.5 w-3.5" />
          </span>

          {subItemsEnabled &&
            (hasChildren ? (
              <button
                type="button"
                data-testid={`list-subitem-toggle-${evalRow.row.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSubItemExpand(evalRow.row.id);
                }}
                className="rounded p-0.5 yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {isExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>
            ) : (
              <span className="inline-block w-4 shrink-0" />
            ))}

          {evalRow.row.icon ? (
            <span className="shrink-0 text-sm">{evalRow.row.icon}</span>
          ) : (
            <FileText
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--yesson-text-muted)' }}
            />
          )}

          {isEditing ? (
            <input
              autoFocus
              value={titleDraft}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => {
                onUpdateRow(evalRow.row.id, { title: titleDraft });
                setEditingRowId(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  onUpdateRow(evalRow.row.id, { title: titleDraft });
                  setEditingRowId(null);
                } else if (e.key === 'Escape') {
                  setEditingRowId(null);
                }
              }}
              className="h-6 flex-1 rounded border px-1.5 text-sm font-medium focus:outline-none"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-accent)',
                color: 'var(--yesson-text)',
              }}
            />
          ) : (
            <span className="truncate text-sm font-medium">
              {evalRow.row.title || t('common.untitled')}
            </span>
          )}

          {!isEditing && (
            <button
              type="button"
              aria-label={t('databases.editTitle')}
              onClick={(e) => {
                e.stopPropagation();
                setTitleDraft(evalRow.row.title);
                setEditingRowId(evalRow.row.id);
              }}
              className="rounded p-0.5 opacity-0 transition-opacity yesson-hover group-hover/listrow:opacity-100 cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <Pencil className="h-3 w-3" />
            </button>
          )}

          {subItemsEnabled && onAddSubItem && (
            <Tooltip content={t('databases.addSubItem')} side="top">
              <button
                type="button"
                data-testid={`list-add-subitem-btn-${evalRow.row.id}`}
                aria-label={t('databases.addSubItem')}
                onClick={(e) => {
                  e.stopPropagation();
                  onAddSubItem(evalRow.row.id);
                }}
                className="rounded p-0.5 opacity-0 transition yesson-hover group-hover/listrow:opacity-100 cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <Plus className="h-3 w-3" />
              </button>
            </Tooltip>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3" onClick={(e) => e.stopPropagation()}>
          {rightProperties.map((prop) => (
            <div key={prop.id} className="max-w-[140px]">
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
                onUpdateRow={(patch) => onUpdateRow(evalRow.row.id, patch)}
                onAddSelectOption={onAddSelectOption}
                onOpenRelatedRow={onOpenRelatedRow}
                onEditFormula={onEditFormula}
              />
            </div>
          ))}
          <button
            ref={(el) => {
              rowMenuRefs.current[evalRow.row.id] = el;
            }}
            type="button"
            aria-label={t('databases.rowActions')}
            onClick={() =>
              setRowMenuId((prev) => (prev === evalRow.row.id ? null : evalRow.row.id))
            }
            className="rounded p-1 opacity-0 transition-opacity yesson-hover group-hover/listrow:opacity-100 focus:opacity-100 cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  };

  const renderVirtualItem = (item: ListVirtualItem) => {
    if (item.kind === 'group-header') {
      const { bucket, collapsed } = item;
      const cls = OPTION_COLOR_CLASSES[bucket.color];
      return (
        <div
          className="flex items-center gap-2 border-b px-2 py-1.5 text-xs font-medium"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <button
            type="button"
            onClick={() => setCollapsedGroups((prev) => ({ ...prev, [bucket.key]: !collapsed }))}
            className="rounded p-0.5 yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {collapsed ? (
              <ChevronRight className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 ${cls.bg} ${cls.text}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${cls.dot}`} />
            {groupLabel(bucket, t)}
          </span>
          <span className="font-mono text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {bucket.rows.length}
          </span>
        </div>
      );
    }
    if (item.kind === 'group-add') {
      return (
        <button
          type="button"
          onClick={() =>
            onAddRow(view.groupBy ? { [view.groupBy.property_id]: item.bucket.value } : undefined)
          }
          className="flex w-full items-center gap-1.5 px-4 py-1.5 text-left text-xs yesson-hover cursor-pointer"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t('databases.new')}</span>
        </button>
      );
    }
    return renderRow(item.evalRow, item.depth, item.hasChildren, item.isExpanded);
  };

  return (
    <div data-testid="db-list-view" className="overflow-x-auto">
      {shouldVirtualize ? (
        <VirtualizedListItems items={flatVirtualItems} renderItem={renderVirtualItem} />
      ) : groupedBuckets ? (
        <div>
          {groupedBuckets.map((bucket) => {
            const collapsed = Boolean(collapsedGroups[bucket.key]);
            const cls = OPTION_COLOR_CLASSES[bucket.color];
            return (
              <div key={bucket.key} className="mb-2">
                <div
                  className="flex items-center gap-2 border-b px-2 py-1.5 text-xs font-medium"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedGroups((prev) => ({ ...prev, [bucket.key]: !collapsed }))
                    }
                    className="rounded p-0.5 yesson-hover cursor-pointer"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {collapsed ? (
                      <ChevronRight className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 ${cls.bg} ${cls.text}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${cls.dot}`} />
                    {groupLabel(bucket, t)}
                  </span>
                  <span
                    className="font-mono text-[11px]"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {bucket.rows.length}
                  </span>
                </div>
                {!collapsed && (
                  <>
                    {bucket.rows.map((er) => renderRow(er, 0, false, false))}
                    <button
                      type="button"
                      onClick={() =>
                        onAddRow(
                          view.groupBy ? { [view.groupBy.property_id]: bucket.value } : undefined,
                        )
                      }
                      className="flex w-full items-center gap-1.5 px-4 py-1.5 text-left text-xs yesson-hover cursor-pointer"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t('databases.new')}</span>
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      ) : hierarchyRows.length === 0 ? (
        <div
          className="px-4 py-8 text-center text-xs"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          {t('databases.noMatchingPages')}
        </div>
      ) : (
        hierarchyRows.map(({ evalRow, depth, hasChildren, isExpanded }) =>
          renderRow(evalRow, depth, hasChildren, isExpanded),
        )
      )}

      {!groupedBuckets && (
        <button
          type="button"
          data-testid="list-new-row-btn"
          onClick={() => onAddRow()}
          className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-xs transition-colors yesson-hover cursor-pointer"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t('databases.new')}</span>
        </button>
      )}

      {rowMenuId && (
        <DropdownMenu
          open={true}
          onOpenChange={(next) => {
            if (!next) setRowMenuId(null);
          }}
          anchorRef={{ current: rowMenuRefs.current[rowMenuId] ?? null }}
          align="end"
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
    </div>
  );
}
