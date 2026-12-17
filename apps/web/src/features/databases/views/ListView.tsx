import type { PropertyOptionColor } from '@yesson/contracts';
import { FileText, Plus } from 'lucide-react';
import type { WorkspacePerson } from '../../../types/inbox';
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
  onAddSelectOption,
  onOpenRow,
  onEditFormula,
}: ListViewProps) {
  const rightProperties = visibleProperties.filter((p) => !p.isPrimary);

  return (
    <div data-testid="db-list-view" className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
      {rows.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-neutral-400">
          No matching pages.
        </div>
      ) : (
        rows.map((evalRow) => (
          <div
            key={evalRow.row.id}
            data-testid={`list-row-${evalRow.row.id}`}
            onClick={() => onOpenRow(evalRow.row.id)}
            className="flex cursor-pointer items-center justify-between gap-4 px-3 py-2 hover:bg-neutral-50 dark:hover:bg-neutral-900/70"
          >
            {/* Left: Icon + Title */}
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {evalRow.row.icon ? (
                <span className="shrink-0 text-sm">{evalRow.row.icon}</span>
              ) : (
                <FileText className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
              )}
              <span className="truncate text-sm font-medium">
                {evalRow.row.title || 'Untitled'}
              </span>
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
