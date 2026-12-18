import type { PropertyOptionColor } from '@yesson/contracts';
import { ChevronDown, ChevronRight, FileText, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { WorkspacePerson } from '../../../types/inbox';
import { buildSubItemTree } from '../hierarchy';
import { PropertyEditor } from '../PropertyEditor';
import type {
  ClientCollection,
  ClientCollectionView,
  ClientPropertyDef,
  EvaluatedRow,
} from '../types';

export interface ListViewProps {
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
  onAddSelectOption: (
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string } | null;
  onOpenRow: (rowId: string) => void;
  onEditFormula: (property: ClientPropertyDef) => void;
}

export function ListView({
  collection,
  allCollections,
  rows,
  visibleProperties,
  people,
  onUpdateRow,
  onAddRow,
  onAddSubItem,
  onAddSelectOption,
  onOpenRow,
  onEditFormula,
}: ListViewProps) {
  const rightProperties = visibleProperties.filter((p) => !p.isPrimary);
  const [collapsedParentIds, setCollapsedParentIds] = useState<Set<string>>(() => new Set());
  const subItemsEnabled = Boolean(collection.subItemsConfig?.enabled);

  const hierarchyRows = useMemo(() => {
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

  return (
    <div data-testid="db-list-view" className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
      {hierarchyRows.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-neutral-400">
          No matching pages.
        </div>
      ) : (
        hierarchyRows.map(({ evalRow, depth, hasChildren, isExpanded }) => (
          <div
            key={evalRow.row.id}
            data-testid={`list-row-${evalRow.row.id}`}
            data-depth={depth}
            onClick={() => onOpenRow(evalRow.row.id)}
            className="group/listrow flex cursor-pointer items-center justify-between gap-4 px-3 py-2 hover:bg-neutral-50 dark:hover:bg-neutral-900/70"
          >
            {/* Left: Indentation + Expand Chevron + Icon + Title */}
            <div
              style={{ paddingLeft: subItemsEnabled ? depth * 20 : 0 }}
              className="flex min-w-0 flex-1 items-center gap-1.5"
            >
              {subItemsEnabled &&
                (hasChildren ? (
                  <button
                    type="button"
                    data-testid={`list-subitem-toggle-${evalRow.row.id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSubItemExpand(evalRow.row.id);
                    }}
                    className="rounded p-0.5 text-neutral-400 hover:bg-neutral-200 hover:text-neutral-700 dark:hover:bg-neutral-800"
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
                <FileText className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
              )}
              <span className="truncate text-sm font-medium">
                {evalRow.row.title || 'Untitled'}
              </span>
              {subItemsEnabled && onAddSubItem && (
                <button
                  type="button"
                  data-testid={`list-add-subitem-btn-${evalRow.row.id}`}
                  title="Add sub-item"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAddSubItem(evalRow.row.id);
                  }}
                  className="ml-1 rounded p-0.5 text-neutral-400 opacity-0 transition hover:bg-neutral-200 hover:text-neutral-800 group-hover/listrow:opacity-100 dark:hover:bg-neutral-800"
                >
                  <Plus className="h-3 w-3" />
                </button>
              )}
            </div>

            {/* Right-aligned visible properties */}
            <div
              className="flex shrink-0 items-center gap-3"
              onClick={(e) => e.stopPropagation()}
            >
              {rightProperties.map((prop) => (
                <div key={prop.id} className="max-w-[140px]">
                  <PropertyEditor
                    collection={collection}
                    allCollections={allCollections}
                    evalRow={evalRow}
                    property={prop}
                    people={people}
                    compact
                    onUpdateRow={(patch) => onUpdateRow(evalRow.row.id, patch)}
                    onAddSelectOption={onAddSelectOption}
                    onEditFormula={onEditFormula}
                  />
                </div>
              ))}
            </div>
          </div>
        ))
      )}

      <button
        type="button"
        data-testid="list-new-row-btn"
        onClick={onAddRow}
        className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-xs text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900 dark:hover:bg-neutral-900 dark:hover:text-neutral-100"
      >
        <Plus className="h-3.5 w-3.5" />
        <span>New</span>
      </button>
    </div>
  );
}
