import type {
  CollectionViewType,
  EffectiveSecurityPolicy,
  PropertyType,
} from '@yesson/contracts';
import { Database, Link2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useDatabaseRealtime } from '../../lib/realtime';
import type { ClientPermissionLevel } from '../../types/collaboration';
import type { WorkspacePerson } from '../../types/inbox';
import { AutomationsModal } from './AutomationsModal';
import { rowMatchesSearchQuery } from './blob-upload';
import { DatabaseToolbar } from './DatabaseToolbar';
import { buildClientCsvExport, triggerCsvDownload } from './csv-client';
import { CsvImportModal, CsvMergeModal } from './CsvWorkflowModals';
import { FilterModal } from './FilterModal';
import { FormulaEditorPopover } from './FormulaEditorPopover';
import { PageLayoutBuilderModal } from './PageLayoutBuilderModal';
import {
  evaluateCollectionRows,
  evaluateFilterTree,
  sortEvaluatedRows,
} from './query-client';
import { useDatabaseStore } from './store';
import { TemplateEditorModal } from './TemplateEditorModal';
import type { ClientPropertyDef, DatabasePeekPreference } from './types';
import { BoardView } from './views/BoardView';
import { CalendarView } from './views/CalendarView';
import { ChartView } from './views/ChartView';
import { CustomView } from './views/CustomView';
import { DashboardView } from './views/DashboardView';
import { FeedView } from './views/FeedView';
import { FormView } from './views/FormView';
import { GalleryView } from './views/GalleryView';
import { ListView } from './views/ListView';
import { MapView } from './views/MapView';
import { TableView } from './views/TableView';
import { TimelineView } from './views/TimelineView';

export interface DatabaseViewContainerProps {
  workspaceId?: string;
  apiBaseUrl?: string;
  collectionId: string;
  mode: 'full-page' | 'inline' | 'linked';
  linkedBlockId?: string | null;
  people: readonly WorkspacePerson[];
  startOfWeek?: 'monday' | 'sunday';
  permissionLevel?: ClientPermissionLevel;
  activePeekRowId?: string | null;
  onClosePeek?: (() => void) | undefined;
  onExpandFullPage?: ((collectionId: string) => void) | undefined;
  onSelectLinkedSource?: (collectionId: string, title: string) => void;
  onOpenRowPage?:
    | ((
        collectionId: string,
        rowId: string,
        rowTitle: string,
        peekPreference: DatabasePeekPreference,
      ) => void)
    | undefined;
  onOpenImportedDatabase?: ((collectionId: string, title: string) => void) | undefined;
  securityPolicy?: EffectiveSecurityPolicy | undefined;
}

export function DatabaseViewContainer({
  workspaceId = '',
  apiBaseUrl = '',
  collectionId,
  mode,
  linkedBlockId = null,
  people,
  startOfWeek = 'monday',
  permissionLevel = 'full_access',
  activePeekRowId = null,
  onClosePeek,
  onExpandFullPage,
  onSelectLinkedSource,
  onOpenRowPage,
  onOpenImportedDatabase,
  securityPolicy,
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

  // Live database room subscription so open Table/Board/Calendar/List/Gallery/Timeline views update in real time
  useDatabaseRealtime({
    workspaceId,
    collectionId,
    onEvent: store.applyRemoteDatabaseEvent,
  });
  const views = useMemo(
    () => (collection ? store.getViews(collection.id, isLinked ? linkedBlockId : null) : []),
    [collection, isLinked, linkedBlockId, store],
  );

  const [activeViewId, setActiveViewId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [formulaEditTarget, setFormulaEditTarget] = useState<{
    propertyId: string;
    anchorEl: HTMLElement | null;
  } | null>(null);
  const [templateModalState, setTemplateModalState] = useState<
    null | { mode: 'create' } | { mode: 'edit'; templateId: string }
  >(null);
  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const [csvMergeOpen, setCsvMergeOpen] = useState(false);
  const [layoutBuilderOpen, setLayoutBuilderOpen] = useState(false);
  const [automationsOpen, setAutomationsOpen] = useState(false);

  // Expose scale-test hook for automated 100k-row Table virtualization E2E verification
  useEffect(() => {
    if (!collection) return;
    const win = window as unknown as {
      __yessonSeedRows?: (count: number) => number;
      __yessonLastCsvExport?: { filename: string; csv: string; rowCount: number };
    };
    win.__yessonSeedRows = (count: number) => store.seedRowsForScaleTest(collection.id, count);
    return () => {
      delete win.__yessonSeedRows;
    };
  }, [collection, store]);

  const activeView = useMemo(() => {
    if (views.length === 0) return null;
    return views.find((v) => v.id === activeViewId) ?? views[0]!;
  }, [activeViewId, views]);

  const evaluatedRows = useMemo(() => {
    if (!collection) return [];
    return evaluateCollectionRows(collection, store.collections);
  }, [collection, store.collections]);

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

  const filteredAndSortedRows = useMemo(() => {
    if (!collection || !activeView) return [];
    const filtered = evaluatedRows.filter((er) => {
      if (
        searchQuery.trim() &&
        !rowMatchesSearchQuery(er, searchQuery, visibleProperties, collection, store.collections, people)
      ) {
        return false;
      }
      return evaluateFilterTree(er, activeView.filter, collection.properties);
    });
    const sorted = sortEvaluatedRows(filtered, activeView.sorts, collection.properties);
    const limit = activeView.settings.loadLimit;
    return limit === 'all' ? sorted : sorted.slice(0, limit);
  }, [activeView, collection, evaluatedRows, people, searchQuery, store.collections, visibleProperties]);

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
  const formulaEditProp = formulaEditTarget
    ? collection.properties.find((p) => p.id === formulaEditTarget.propertyId) ?? null
    : null;

  const handleOpenRow = (rowId: string) => {
    const row = collection.rows.find((r) => r.id === rowId);
    if (!row) return;
    onOpenRowPage?.(collection.id, row.id, row.title || 'Untitled', activeView.settings.openPagesIn);
  };

  const handleOpenRelatedRow = (targetCollectionId: string, rowId: string, title: string) => {
    onOpenRowPage?.(targetCollectionId, rowId, title || 'Untitled', activeView.settings.openPagesIn);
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
          ? 'flex h-full min-h-0 flex-col'
          : 'my-4 flex flex-col'
      }
      style={{
        backgroundColor: 'var(--yesson-bg)',
        color: 'var(--yesson-text)',
      }}
    >
      <DatabaseToolbar
        collection={collection}
        allCollections={store.collections}
        views={views}
        activeView={activeView}
        mode={mode}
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
        onAddRow={() =>
          store.addRow(collection.id, {
            title: '',
            viewId: activeView.id,
            linkedBlockId: scopeLinkedId,
          })
        }
        onAddRowFromTemplate={(templateId) => {
          const created = store.addRow(collection.id, {
            templateId,
            viewId: activeView.id,
            linkedBlockId: scopeLinkedId,
          });
          if (created) {
            onOpenRowPage?.(
              collection.id,
              created.id,
              created.title || 'Untitled',
              activeView.settings.openPagesIn,
            );
          }
        }}
        onOpenNewTemplate={() => setTemplateModalState({ mode: 'create' })}
        onEditTemplate={(templateId) => setTemplateModalState({ mode: 'edit', templateId })}
        onDuplicateTemplate={(templateId) => store.duplicateTemplate(collection.id, templateId)}
        onDeleteTemplate={(templateId) => store.deleteTemplate(collection.id, templateId)}
        onSetDefaultTemplate={(templateId, scope) =>
          store.setDefaultTemplate(
            collection.id,
            templateId,
            scope === 'view' ? { viewId: activeView.id, linkedBlockId: scopeLinkedId } : undefined,
          )
        }
        onAddProperty={(name: string, type: PropertyType) =>
          store.addProperty(collection.id, { name, type })
        }
        onUpdateProperty={(propertyId, patch) =>
          store.updateProperty(collection.id, propertyId, patch)
        }
        onDuplicateProperty={(propertyId) => store.duplicateProperty(collection.id, propertyId)}
        onDeleteProperty={(propertyId) => store.deleteProperty(collection.id, propertyId)}
        onAddSelectOption={(propertyId, name, color) =>
          store.addSelectOption(collection.id, propertyId, name, color)
        }
        onUpdateSelectOption={(propertyId, optionId, patch) =>
          store.updateSelectOption(collection.id, propertyId, optionId, patch)
        }
        onDeleteSelectOption={(propertyId, optionId) =>
          store.deleteSelectOption(collection.id, propertyId, optionId)
        }
        onEditFormula={(prop, anchorEl) =>
          setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null })
        }
        onToggleLock={() =>
          store.updateCollection(collection.id, { isLocked: !collection.isLocked })
        }
        onToggleSubItems={() => {
          if (collection.subItemsConfig?.enabled) {
            store.disableSubItems(collection.id);
          } else {
            store.enableSubItems(collection.id);
          }
        }}
        onToggleDependencies={() => {
          if (collection.dependenciesConfig?.enabled) {
            store.disableDependencies(collection.id);
          } else {
            store.enableDependencies(collection.id);
          }
        }}
        onChangeDependencyShiftMode={(shiftMode) =>
          store.updateDependenciesConfig(collection.id, { shift_mode: shiftMode })
        }
        onOpenPageLayoutBuilder={() => setLayoutBuilderOpen(true)}
        onOpenAutomations={() => setAutomationsOpen(true)}
        onToggleTasksDatabase={() => {
          if (collection.tasksConfig?.enabled) {
            store.disableTasksDatabase(collection.id);
          } else {
            store.enableTasksDatabase(collection.id);
          }
        }}
        onRenameCollection={
          mode !== 'linked'
            ? (title) => store.updateCollection(collection.id, { title })
            : undefined
        }
        onExpandFullPage={
          mode !== 'full-page' && onExpandFullPage
            ? () => onExpandFullPage(collection.id)
            : undefined
        }
        onCreateNewDataSource={() => {
          const created = store.createCollection({ title: 'New Database', isInline: false });
          onOpenImportedDatabase?.(created.id, created.title);
        }}
        onOpenCsvImport={() => setCsvImportOpen(true)}
        onOpenCsvMerge={!isLinked ? () => setCsvMergeOpen(true) : undefined}
        exportDisabled={Boolean(securityPolicy?.disable_export)}
        onExportCsv={(scope) => {
          if (securityPolicy?.disable_export) {
            return;
          }
          const result = buildClientCsvExport({
            collection,
            allCollections: store.collections,
            view: activeView,
            viewRows: filteredAndSortedRows,
            visibleProperties,
            people,
            scope,
          });
          (
            window as unknown as {
              __yessonLastCsvExport?: { filename: string; csv: string; rowCount: number };
            }
          ).__yessonLastCsvExport = result;
          triggerCsvDownload(result.filename, result.csv);
        }}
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
          startOfWeek={startOfWeek}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          onUpdateRow={(rowId, patch) => store.updateRow(collection.id, rowId, patch)}
          onAddRow={(initialProps) =>
            store.addRow(collection.id, {
              title: '',
              properties: initialProps ?? {},
              viewId: activeView.id,
              linkedBlockId: scopeLinkedId,
            })
          }
          onDuplicateRow={(rowId) => store.duplicateRow(collection.id, rowId)}
          onDeleteRow={(rowId) => store.deleteRow(collection.id, rowId)}
          onReorderRows={(fromId, toId) => store.reorderRows(collection.id, fromId, toId)}
          onAddSelectOption={(propId, name, color) =>
            store.addSelectOption(collection.id, propId, name, color)
          }
          onReorderSelectOptions={(propId, fromIdx, toIdx) =>
            store.reorderSelectOptions(collection.id, propId, fromIdx, toIdx)
          }
          onOpenRow={handleOpenRow}
          onOpenRelatedRow={handleOpenRelatedRow}
          onEditFormula={(prop, anchorEl) =>
            setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null })
          }
        />
      ) : activeView.type === 'list' ? (
        <ListView
          collection={collection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          startOfWeek={startOfWeek}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          onUpdateRow={(rowId, patch) => store.updateRow(collection.id, rowId, patch)}
          onAddRow={(initialProps) =>
            store.addRow(collection.id, {
              title: '',
              properties: initialProps ?? {},
              viewId: activeView.id,
              linkedBlockId: scopeLinkedId,
            })
          }
          onDuplicateRow={(rowId) => store.duplicateRow(collection.id, rowId)}
          onDeleteRow={(rowId) => store.deleteRow(collection.id, rowId)}
          onReorderRows={(fromId, toId) => store.reorderRows(collection.id, fromId, toId)}
          onAddSubItem={(parentRowId) => store.addSubItem(collection.id, parentRowId)}
          onAddSelectOption={(propId, name, color) =>
            store.addSelectOption(collection.id, propId, name, color)
          }
          onOpenRow={handleOpenRow}
          onOpenRelatedRow={handleOpenRelatedRow}
          onEditFormula={(prop, anchorEl) =>
            setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null })
          }
        />
      ) : activeView.type === 'gallery' ? (
        <GalleryView
          collection={collection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          startOfWeek={startOfWeek}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          onUpdateRow={(rowId, patch) => store.updateRow(collection.id, rowId, patch)}
          onAddRow={(initialProps) =>
            store.addRow(collection.id, {
              title: '',
              properties: initialProps ?? {},
              viewId: activeView.id,
              linkedBlockId: scopeLinkedId,
            })
          }
          onDuplicateRow={(rowId) => store.duplicateRow(collection.id, rowId)}
          onDeleteRow={(rowId) => store.deleteRow(collection.id, rowId)}
          onAddSelectOption={(propId, name, color) =>
            store.addSelectOption(collection.id, propId, name, color)
          }
          onOpenRow={handleOpenRow}
          onOpenRelatedRow={handleOpenRelatedRow}
          onEditFormula={(prop, anchorEl) =>
            setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null })
          }
        />
      ) : activeView.type === 'calendar' ? (
        <CalendarView
          collection={collection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          startOfWeek={startOfWeek}
          onUpdateRow={(rowId, patch) => store.updateRow(collection.id, rowId, patch)}
          onAddRow={(initialProps) =>
            store.addRow(collection.id, {
              title: '',
              properties: initialProps ?? {},
              viewId: activeView.id,
              linkedBlockId: scopeLinkedId,
            })
          }
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onOpenRow={handleOpenRow}
        />
      ) : activeView.type === 'timeline' ? (
        <TimelineView
          collection={collection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          onUpdateRow={(rowId, patch) => store.updateRow(collection.id, rowId, patch)}
          onAddRow={(initialProps) =>
            store.addRow(collection.id, {
              title: '',
              properties: initialProps ?? {},
              viewId: activeView.id,
              linkedBlockId: scopeLinkedId,
            })
          }
          onAddSubItem={(parentRowId) => store.addSubItem(collection.id, parentRowId)}
          onAddSelectOption={(propId, name, color) =>
            store.addSelectOption(collection.id, propId, name, color)
          }
          onUpdateShiftMode={(shiftMode) =>
            store.updateDependenciesConfig(collection.id, { shift_mode: shiftMode })
          }
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onOpenRow={handleOpenRow}
          onEditFormula={(prop, anchorEl) =>
            setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null })
          }
        />
      ) : activeView.type === 'chart' ? (
        <ChartView
          collection={collection}
          view={activeView}
          rows={filteredAndSortedRows}
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onOpenRow={handleOpenRow}
        />
      ) : activeView.type === 'feed' ? (
        <FeedView
          collection={collection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          startOfWeek={startOfWeek}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          onUpdateRow={(rowId, patch) => store.updateRow(collection.id, rowId, patch)}
          onAddRow={(initial) =>
            store.addRow(collection.id, {
              title: initial.title,
              ...(initial.contentSnippet !== undefined
                ? { contentSnippet: initial.contentSnippet }
                : {}),
              ...(initial.initialBodyBlocks !== undefined
                ? { initialBodyBlocks: initial.initialBodyBlocks }
                : {}),
              viewId: activeView.id,
              linkedBlockId: scopeLinkedId,
            })
          }
          onDuplicateRow={(rowId) => store.duplicateRow(collection.id, rowId)}
          onDeleteRow={(rowId) => store.deleteRow(collection.id, rowId)}
          onAddSelectOption={(propId, name, color) =>
            store.addSelectOption(collection.id, propId, name, color)
          }
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onOpenRow={handleOpenRow}
          onOpenRelatedRow={handleOpenRelatedRow}
          onEditFormula={(prop, anchorEl) =>
            setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null })
          }
        />
      ) : activeView.type === 'map' ? (
        <MapView
          collection={collection}
          view={activeView}
          rows={filteredAndSortedRows}
          onAddPlaceProperty={() => {
            const created = store.addProperty(collection.id, { name: 'Location', type: 'place' });
            if (created) {
              store.updateView(
                collection.id,
                activeView.id,
                (prev) => ({
                  ...prev,
                  settings: {
                    ...prev.settings,
                    map: {
                      ...prev.settings.map,
                      placePropertyId: created.id,
                    },
                  },
                }),
                scopeLinkedId,
              );
            }
          }}
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onOpenRow={handleOpenRow}
        />
      ) : activeView.type === 'form' ? (
        <FormView
          collection={collection}
          view={activeView}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onAddProperty={(name, type) => store.addProperty(collection.id, { name, type })}
          onSubmitFormRow={({ title, properties }) => {
            store.addRow(collection.id, {
              title,
              properties,
              viewId: activeView.id,
              linkedBlockId: scopeLinkedId,
            });
          }}
          onOpenFormUrl={(shareSlug) => {
            window.dispatchEvent(
              new CustomEvent('yesson:open-standalone-form', { detail: { shareSlug } }),
            );
          }}
        />
      ) : activeView.type === 'dashboard' ? (
        <DashboardView
          collection={collection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          startOfWeek={startOfWeek}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          activePeekRowId={activePeekRowId}
          onClosePeek={onClosePeek}
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onUpdateRow={(targetColId, rowId, patch) => store.updateRow(targetColId, rowId, patch)}
          onAddRow={(targetColId, initialProps) =>
            store.addRow(targetColId, {
              title: '',
              properties: initialProps ?? {},
              viewId: targetColId === collection.id ? activeView.id : null,
              linkedBlockId: targetColId === collection.id ? scopeLinkedId : null,
            })
          }
          onDuplicateRow={(targetColId, rowId) => store.duplicateRow(targetColId, rowId)}
          onDeleteRow={(targetColId, rowId) => store.deleteRow(targetColId, rowId)}
          onReorderRows={(targetColId, fromId, toId) => store.reorderRows(targetColId, fromId, toId)}
          onAddPropertyQuick={(targetColId) => {
            const target = store.getCollection(targetColId);
            if (!target) return;
            store.addProperty(targetColId, {
              name: `Property ${target.properties.length + 1}`,
              type: 'text',
            });
          }}
          onAddProperty={(targetColId, name, type, insertAtIndex) =>
            store.addProperty(targetColId, {
              name,
              type,
              ...(insertAtIndex !== undefined ? { insertAtIndex } : {}),
            })
          }
          onAddSelectOption={(targetColId, propId, name, color) =>
            store.addSelectOption(targetColId, propId, name, color)
          }
          onReorderSelectOptions={(targetColId, propId, fromIdx, toIdx) =>
            store.reorderSelectOptions(targetColId, propId, fromIdx, toIdx)
          }
          onOpenRow={handleOpenRow}
          onOpenRelatedRow={handleOpenRelatedRow}
          onEditFormula={(prop, anchorEl) =>
            setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null })
          }
        />
      ) : activeView.type === 'custom' ? (
        <CustomView
          collection={collection}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          permissionLevel={permissionLevel}
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onUpdateRow={(rowId, patch) => store.updateRow(collection.id, rowId, patch)}
          onOpenRow={(rowId) => {
            const row = collection.rows.find((r) => r.id === rowId);
            if (!row) return;
            onOpenRowPage?.(collection.id, row.id, row.title || 'Untitled', 'side');
          }}
        />
      ) : (
        <TableView
          collection={collection}
          allCollections={store.collections}
          view={activeView}
          mode={mode}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          startOfWeek={startOfWeek}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          activePeekRowId={activePeekRowId}
          onClosePeek={onClosePeek}
          onUpdateRow={(rowId, patch) => store.updateRow(collection.id, rowId, patch)}
          onAddRow={(initialProps) =>
            store.addRow(collection.id, {
              title: '',
              properties: initialProps ?? {},
              viewId: activeView.id,
              linkedBlockId: scopeLinkedId,
            })
          }
          onDuplicateRow={(rowId) => store.duplicateRow(collection.id, rowId)}
          onDeleteRow={(rowId) => store.deleteRow(collection.id, rowId)}
          onDeleteRows={(rowIds) => store.deleteRows(collection.id, rowIds)}
          onReorderRows={(fromId, toId) => store.reorderRows(collection.id, fromId, toId)}
          onAddSubItem={(parentRowId) => store.addSubItem(collection.id, parentRowId)}
          onAddPropertyQuick={() => {
            store.addProperty(collection.id, {
              name: `Property ${collection.properties.length + 1}`,
              type: 'text',
            });
          }}
          onAddProperty={(name, type, insertAtIndex) =>
            store.addProperty(collection.id, {
              name,
              type,
              ...(insertAtIndex !== undefined ? { insertAtIndex } : {}),
            })
          }
          onUpdateProperty={(propId, patch) => store.updateProperty(collection.id, propId, patch)}
          onDuplicateProperty={(propId) => store.duplicateProperty(collection.id, propId)}
          onDeleteProperty={(propId) => store.deleteProperty(collection.id, propId)}
          onAddSelectOption={(propId, name, color) =>
            store.addSelectOption(collection.id, propId, name, color)
          }
          onUpdateSelectOption={(propId, optId, patch) =>
            store.updateSelectOption(collection.id, propId, optId, patch)
          }
          onDeleteSelectOption={(propId, optId) =>
            store.deleteSelectOption(collection.id, propId, optId)
          }
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onOpenRow={handleOpenRow}
          onOpenRelatedRow={handleOpenRelatedRow}
          onEditFormula={(prop, anchorEl) =>
            setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null })
          }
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
          anchorEl={formulaEditTarget?.anchorEl ?? null}
          onSave={(expression) =>
            store.updateProperty(collection.id, formulaEditProp.id, {
              config: { expression },
            })
          }
          onClose={() => setFormulaEditTarget(null)}
        />
      )}

      {/* Database Template Create / Edit Modal */}
      {templateModalState && (
        <TemplateEditorModal
          collection={collection}
          allCollections={store.collections}
          people={people}
          template={
            templateModalState.mode === 'edit'
              ? (collection.templates.find((t) => t.id === templateModalState.templateId) ?? null)
              : null
          }
          isDefaultForCollection={
            templateModalState.mode === 'edit' &&
            collection.defaultTemplateId === templateModalState.templateId
          }
          onAddSelectOption={(propId, name, color) =>
            store.addSelectOption(collection.id, propId, name, color)
          }
          onSave={({
            name,
            icon,
            defaultProperties,
            bodyBlocks,
            setAsCollectionDefault,
            recurrence,
          }) => {
            if (templateModalState.mode === 'edit') {
              store.updateTemplate(collection.id, templateModalState.templateId, {
                name,
                icon,
                defaultProperties,
                bodyBlocks,
                recurrence,
              });
              if (setAsCollectionDefault) {
                store.setDefaultTemplate(collection.id, templateModalState.templateId);
              } else if (collection.defaultTemplateId === templateModalState.templateId) {
                store.setDefaultTemplate(collection.id, null);
              }
            } else {
              const created = store.createTemplate(collection.id, {
                name,
                icon,
                defaultProperties,
                bodyBlocks,
                recurrence,
              });
              if (created && setAsCollectionDefault) {
                store.setDefaultTemplate(collection.id, created.id);
              }
            }
          }}
          onClose={() => setTemplateModalState(null)}
        />
      )}

      {/* Customizable Row Page Layout Builder Modal (P-M06-02) */}
      {layoutBuilderOpen && (
        <PageLayoutBuilderModal
          collection={collection}
          onSave={(layout) => store.updatePageLayout(collection.id, layout)}
          onClose={() => setLayoutBuilderOpen(false)}
        />
      )}

      {/* Database Automations & Run Logs Modal (P-M06-03) */}
      {automationsOpen && (
        <AutomationsModal
          collection={collection}
          allCollections={store.collectionList}
          onClose={() => setAutomationsOpen(false)}
          onCreateRule={(input) => store.addAutomationRule(collection.id, input)}
          onUpdateRule={(ruleId, patch) => store.updateAutomationRule(collection.id, ruleId, patch)}
          onDeleteRule={(ruleId) => store.deleteAutomationRule(collection.id, ruleId)}
        />
      )}

      {/* CSV Import Modal */}
      {csvImportOpen && (
        <CsvImportModal
          onClose={() => setCsvImportOpen(false)}
          onImport={({ title, csv, columns }) => {
            const res = store.importCsvCollection({ title, csv, columns, isInline: false });
            setCsvImportOpen(false);
            if (res) {
              if (onOpenImportedDatabase) {
                onOpenImportedDatabase(res.collection.id, res.collection.title);
              } else {
                window.dispatchEvent(
                  new CustomEvent('yesson:open-imported-database', {
                    detail: { collectionId: res.collection.id, title: res.collection.title },
                  }),
                );
              }
            }
          }}
        />
      )}

      {/* CSV Merge Modal */}
      {csvMergeOpen && (
        <CsvMergeModal
          collection={collection}
          onClose={() => setCsvMergeOpen(false)}
          onMerge={({ csv, columnMappings }) => {
            store.mergeCsvIntoCollection(collection.id, { csv, columnMappings });
            setCsvMergeOpen(false);
          }}
        />
      )}
    </div>
  );
}
