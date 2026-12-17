import type { CollectionViewType, PropertyType } from '@yesson/contracts';
import { Database, Link2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { WorkspacePerson } from '../../types/inbox';
import { DatabaseToolbar } from './DatabaseToolbar';
import { FilterModal } from './FilterModal';
import { FormulaEditorPopover } from './FormulaEditorPopover';
import {
  evaluateCollectionRows,
  evaluateFilterTree,
  sortEvaluatedRows,
} from './query-client';
import { useDatabaseStore } from './store';
import type { ClientPropertyDef, DatabasePeekPreference } from './types';
import { BoardView } from './views/BoardView';
import { ListView } from './views/ListView';
import { TableView } from './views/TableView';

export interface DatabaseViewContainerProps {
  collectionId: string;
  mode: 'full-page' | 'inline' | 'linked';
  linkedBlockId?: string | null;
  people: readonly WorkspacePerson[];
  onSelectLinkedSource?: (collectionId: string, title: string) => void;
  onOpenRowPage?:
    | ((
        collectionId: string,
        rowId: string,
        rowTitle: string,
        peekPreference: DatabasePeekPreference,
      ) => void)
    | undefined;
}

export function DatabaseViewContainer({
  collectionId,
  mode,
  linkedBlockId = null,
  people,
  onSelectLinkedSource,
  onOpenRowPage,
}: DatabaseViewContainerProps) {
  const store = useDatabaseStore();
  const isLinked = mode === 'linked';

  // Ensure inline collections exist if created via raw slash command
  useEffect(() => {
    if (collectionId && !isLinked && !store.getCollection(collectionId)) {
      store.ensureCollection({ id: collectionId, title: 'Untitled Database', isInline: mode === 'inline' });
    }
  }, [collectionId, isLinked, mode, store]);

  const collection = collectionId ? store.getCollection(collectionId) : undefined;
  const views = useMemo(
    () => (collection ? store.getViews(collection.id, isLinked ? linkedBlockId : null) : []),
    [collection, isLinked, linkedBlockId, store],
  );

  const [activeViewId, setActiveViewId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [formulaEditPropId, setFormulaEditPropId] = useState<string | null>(null);

  const activeView = useMemo(() => {
    if (views.length === 0) return null;
    return views.find((v) => v.id === activeViewId) ?? views[0]!;
  }, [activeViewId, views]);

  const evaluatedRows = useMemo(() => {
    if (!collection) return [];
    return evaluateCollectionRows(collection, store.collections);
  }, [collection, store.collections]);

  const filteredAndSortedRows = useMemo(() => {
    if (!collection || !activeView) return [];
    const q = searchQuery.trim().toLowerCase();
    const filtered = evaluatedRows.filter((er) => {
      if (q && !er.row.title.toLowerCase().includes(q)) return false;
      return evaluateFilterTree(er, activeView.filter, collection.properties);
    });
    const sorted = sortEvaluatedRows(filtered, activeView.sorts, collection.properties);
    const limit = activeView.settings.loadLimit;
    return limit === 'all' ? sorted : sorted.slice(0, limit);
  }, [activeView, collection, evaluatedRows, searchQuery]);

  const visibleProperties = useMemo<ClientPropertyDef[]>(() => {
    if (!collection || !activeView) return [];
    const hidden = new Set(activeView.settings.hiddenProperties);
    const order = activeView.settings.columnOrder;
    const ordered = (() => {
      if (order.length === 0) return collection.properties;
      const byId = new Map(collection.properties.map((p) => [p.id, p]));
      const out: ClientPropertyDef[] = [];
      for (const id of order) {
        const p = byId.get(id);
        if (p) {
          out.push(p);
          byId.delete(id);
        }
      }
      for (const p of byId.values()) out.push(p);
      return out;
    })();
    return ordered.filter((p) => p.isPrimary || !hidden.has(p.id));
  }, [activeView, collection]);

  // Linked database source picker when no collection is bound yet
  if (isLinked && !collection) {
    return (
      <div
        data-testid="linked-db-source-picker"
        className="my-3 rounded-xl border border-dashed border-neutral-300 bg-neutral-50/70 p-4 dark:border-neutral-700 dark:bg-neutral-900/50"
      >
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <Link2 className="h-4 w-4 text-blue-500" />
          <span>Select data source for linked view</span>
        </div>
        <p className="mb-3 text-xs text-neutral-500">
          Choose an existing database to embed a live, independently filtered view here.
        </p>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {store.collectionList.map((col) => (
            <button
              key={col.id}
              type="button"
              data-testid={`pick-linked-source-${col.id}`}
              onClick={() => onSelectLinkedSource?.(col.id, col.title)}
              className="flex items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-left text-xs font-medium hover:border-blue-500 hover:bg-blue-50/40 dark:border-neutral-700 dark:bg-neutral-900 dark:hover:border-blue-500"
            >
              <Database className="h-3.5 w-3.5 text-neutral-500" />
              <span className="truncate">{col.title}</span>
              <span className="ml-auto text-[11px] text-neutral-400">
                {col.rows.length} rows
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (!collection || !activeView) {
    return null;
  }

  const scopeLinkedId = isLinked ? linkedBlockId : null;
  const formulaEditProp = formulaEditPropId
    ? collection.properties.find((p) => p.id === formulaEditPropId) ?? null
    : null;

  const handleOpenRow = (rowId: string) => {
    const row = collection.rows.find((r) => r.id === rowId);
    if (!row) return;
    onOpenRowPage?.(collection.id, row.id, row.title || 'Untitled', activeView.settings.openPagesIn);
  };

  return (
    <div
      data-testid={
        mode === 'linked'
          ? `linked-database-view-${collection.id}`
          : mode === 'inline'
            ? `inline-database-view-${collection.id}`
            : `fullpage-database-view-${collection.id}`
      }
      data-db-mode={mode}
      data-collection-id={collection.id}
      className={
        mode === 'full-page'
          ? 'flex h-full flex-col bg-white dark:bg-neutral-950'
          : 'my-3 overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-xs dark:border-neutral-800 dark:bg-neutral-950'
      }
    >
      <DatabaseToolbar
        collection={collection}
        views={views}
        activeView={activeView}
        isLinked={isLinked}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onSelectView={(id) => setActiveViewId(id)}
        onCreateView={(type: CollectionViewType, name: string) => {
          const created = store.createView(collection.id, { type, name }, scopeLinkedId);
          if (created) setActiveViewId(created.id);
        }}
        onRenameView={(viewId, name) =>
          store.updateView(collection.id, viewId, (v) => ({ ...v, name }), scopeLinkedId)
        }
        onDuplicateView={(viewId) => {
          const copy = store.duplicateView(collection.id, viewId, scopeLinkedId);
          if (copy) setActiveViewId(copy.id);
        }}
        onDeleteView={(viewId) => store.deleteView(collection.id, viewId, scopeLinkedId)}
        onReorderViews={(fromIdx, toIdx) =>
          store.reorderViews(collection.id, fromIdx, toIdx, scopeLinkedId)
        }
        onUpdateView={(updater) =>
          store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
        }
        onOpenAdvancedFilter={() => setFilterModalOpen(true)}
        onAddRow={() => store.addRow(collection.id, { title: '' })}
        onAddProperty={(name: string, type: PropertyType) =>
          store.addProperty(collection.id, { name, type })
        }
        onToggleLock={() =>
          store.updateCollection(collection.id, { isLocked: !collection.isLocked })
        }
        onRenameCollection={
          mode !== 'linked'
            ? (title) => store.updateCollection(collection.id, { title })
            : undefined
        }
      />

      {/* Active View Body */}
      {activeView.type === 'board' ? (
        <BoardView
          collection={collection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          onUpdateRow={(rowId, patch) => store.updateRow(collection.id, rowId, patch)}
          onAddRow={(initialProps) =>
            store.addRow(collection.id, { title: '', properties: initialProps ?? {} })
          }
          onAddSelectOption={(propId, name, color) =>
            store.addSelectOption(collection.id, propId, name, color)
          }
          onOpenRow={handleOpenRow}
          onEditFormula={(prop) => setFormulaEditPropId(prop.id)}
        />
      ) : activeView.type === 'list' ? (
        <ListView
          collection={collection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          onUpdateRow={(rowId, patch) => store.updateRow(collection.id, rowId, patch)}
          onAddRow={() => store.addRow(collection.id, { title: '' })}
          onAddSelectOption={(propId, name, color) =>
            store.addSelectOption(collection.id, propId, name, color)
          }
          onOpenRow={handleOpenRow}
          onEditFormula={(prop) => setFormulaEditPropId(prop.id)}
        />
      ) : (
        <TableView
          collection={collection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          onUpdateRow={(rowId, patch) => store.updateRow(collection.id, rowId, patch)}
          onAddRow={() => store.addRow(collection.id, { title: '' })}
          onAddPropertyQuick={() => {
            store.addProperty(collection.id, {
              name: `Property ${collection.properties.length + 1}`,
              type: 'text',
            });
          }}
          onAddSelectOption={(propId, name, color) =>
            store.addSelectOption(collection.id, propId, name, color)
          }
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onOpenRow={handleOpenRow}
          onEditFormula={(prop) => setFormulaEditPropId(prop.id)}
        />
      )}

      {/* Advanced Nested AND/OR Filter Modal */}
      {filterModalOpen && (
        <FilterModal
          filter={activeView.filter}
          properties={collection.properties}
          onApply={(nextFilter) =>
            store.updateView(
              collection.id,
              activeView.id,
              (prev) => ({ ...prev, filter: nextFilter }),
              scopeLinkedId,
            )
          }
          onClose={() => setFilterModalOpen(false)}
        />
      )}

      {/* Formula 2.0 Editor Popover */}
      {formulaEditProp && (
        <FormulaEditorPopover
          property={formulaEditProp}
          properties={collection.properties}
          sampleRow={collection.rows[0] ?? null}
          onSave={(expression) =>
            store.updateProperty(collection.id, formulaEditProp.id, {
              config: { expression },
            })
          }
          onClose={() => setFormulaEditPropId(null)}
        />
      )}
    </div>
  );
}
