import type { PropertyOptionColor } from '@yesson/contracts';
import { DropdownMenu, DropdownMenuItem } from '@yesson/ui';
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
  type ClientPropertyDef,
  type EvaluatedRow,
  OPTION_COLOR_CLASSES,
} from '../types';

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
            title="Drag to reorder"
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
            <span className="truncate text-sm font-medium">{evalRow.row.title || 'Untitled'}</span>
          )}

          {!isEditing && (
            <button
              type="button"
              aria-label="Edit title"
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
            <button
              type="button"
              data-testid={`list-add-subitem-btn-${evalRow.row.id}`}
              title="Add sub-item"
              onClick={(e) => {
                e.stopPropagation();
                onAddSubItem(evalRow.row.id);
              }}
              className="rounded p-0.5 opacity-0 transition yesson-hover group-hover/listrow:opacity-100 cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <Plus className="h-3 w-3" />
            </button>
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
            aria-label="Row actions"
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

  return (
    <div data-testid="db-list-view" className="overflow-x-auto">
      {groupedBuckets ? (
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
                    {bucket.label}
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
                      <span>New</span>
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
          No matching pages.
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
          <span>New</span>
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
            Open in peek
          </DropdownMenuItem>
          {onDuplicateRow && (
            <DropdownMenuItem
              icon={<Copy className="h-3.5 w-3.5" />}
              onClick={() => {
                onDuplicateRow(rowMenuId);
                setRowMenuId(null);
              }}
            >
              Duplicate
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
              Delete
            </DropdownMenuItem>
          )}
        </DropdownMenu>
      )}
    </div>
  );
}
