import type { CollectionViewType, EffectiveSecurityPolicy, PropertyType } from '@yesson/contracts';
import { useToast } from '@yesson/ui';
import { Database, Link2, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatTime } from '../../lib/i18n/formatters';
import { useI18n } from '../../lib/i18n/I18nProvider';
import { useDatabaseRealtime } from '../../lib/realtime';
import { areTestHooksEnabled } from '../../lib/test-hooks';
import type { ClientPermissionLevel } from '../../types/collaboration';
import type { WorkspacePerson } from '../../types/inbox';
import { AutomationsModal } from './AutomationsModal';
import { rowMatchesSearchQuery } from './blob-upload';
import { DatabaseToolbar } from './DatabaseToolbar';
import { buildClientCsvExport, triggerCsvDownload } from './csv-client';
import { CsvImportModal, CsvMergeModal } from './CsvWorkflowModals';
import { FilterModal } from './FilterModal';
import { FormulaEditorPopover } from './FormulaEditorPopover';
import { isDatabaseOfflineReadOnly, shouldPersistDatabaseSliceCache } from './offline-lock';
import { PageLayoutBuilderModal } from './PageLayoutBuilderModal';
import { evaluateCollectionRows, evaluateFilterTree, sortEvaluatedRows } from './query-client';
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
  isOffline?: boolean | undefined;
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
  isOffline = false,
  activePeekRowId = null,
  onClosePeek,
  onExpandFullPage,
  onSelectLinkedSource,
  onOpenRowPage,
  onOpenImportedDatabase,
  securityPolicy,
}: DatabaseViewContainerProps) {
  const { formatPrefs, t } = useI18n();
  const store = useDatabaseStore();
  const { isServerConnected, loadCollectionAutomations } = store;
  const isDbOfflineLocked = isDatabaseOfflineReadOnly(isOffline, isServerConnected);
  const canPersistSliceCache = shouldPersistDatabaseSliceCache(isOffline, isServerConnected);
  const { pushToast } = useToast();
  const isLinked = mode === 'linked';

  const blockIfOffline = useCallback((): boolean => {
    if (!isDbOfflineLocked) return false;
    pushToast({
      message: t('databases.readOnlyOfflineReconnectToEdit'),
    });
    return true;
  }, [isDbOfflineLocked, pushToast, t]);

  // Ensure inline collections exist if created via raw slash command
  useEffect(() => {
    if (collectionId && !isLinked && !store.getCollection(collectionId)) {
      store.ensureCollection({
        id: collectionId,
        title: 'Untitled Database',
        isInline: mode === 'inline',
      });
    }
  }, [collectionId, isLinked, mode, store]);

  const collection = collectionId ? store.getCollection(collectionId) : undefined;

  // Live database room subscription so open Table/Board/Calendar/List/Gallery/Timeline views update in real time
  useDatabaseRealtime({
    workspaceId,
    collectionId,
    isOnline: !isOffline && isServerConnected,
    onEvent: store.applyRemoteDatabaseEvent,
  });
  const views = useMemo(
    () => (collection ? store.getViews(collection.id, isLinked ? linkedBlockId : null) : []),
    [collection, isLinked, linkedBlockId, store],
  );

  const [activeViewId, setActiveViewId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');

  // Reset per-collection search filter when navigating between databases (BUG-019)
  useEffect(() => {
    setSearchQuery('');
  }, [collectionId]);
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
  const [pendingFocusRow, setPendingFocusRow] = useState<{
    rowId: string;
    nonce: number;
  } | null>(null);
  const [automationsOpen, setAutomationsOpen] = useState(false);

  useEffect(() => {
    if (!automationsOpen || !collection?.id || !isServerConnected) return;
    void loadCollectionAutomations(collection.id).catch(() => undefined);
  }, [automationsOpen, collection?.id, isServerConnected, loadCollectionAutomations]);

  // Expose scale-test hook strictly in DEV / test-hooks mode (BUG-042)
  useEffect(() => {
    if (!collection || !areTestHooksEnabled()) return;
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

  // Cache recently viewed database slice in IndexedDB whenever online or in local-only mode
  const { cacheCollectionSlice, activeWorkspaceId: storeWorkspaceId } = store;
  useEffect(() => {
    if (!collection || !canPersistSliceCache) return;
    const timer = window.setTimeout(() => {
      cacheCollectionSlice(workspaceId || storeWorkspaceId, collection.id, activeView?.id ?? null);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [
    activeView?.id,
    cacheCollectionSlice,
    canPersistSliceCache,
    collection,
    storeWorkspaceId,
    workspaceId,
  ]);

  const effectiveCollection = useMemo(() => {
    if (!collection) return undefined;
    return isDbOfflineLocked ? { ...collection, isLocked: true } : collection;
  }, [collection, isDbOfflineLocked]);

  const cachedAtIso = collection ? store.cachedAtByCollection[collection.id] : undefined;

  // Cache evaluated rows by (rows, properties, referenced relation target collections) so
  // switching view tabs or toggling groupBy/sorts never re-runs Formula 2.0 / rollups over 2k+ rows (PERF-005).
  const evalCacheRef = useRef<{
    collectionId: string;
    rows: unknown;
    properties: unknown;
    targetSnapshots: Array<{ id: string; rows: unknown; properties: unknown }>;
    result: ReturnType<typeof evaluateCollectionRows>;
  } | null>(null);

  const evaluatedRows = useMemo(() => {
    if (!collection) return [];
    const targetSnapshots: Array<{ id: string; rows: unknown; properties: unknown }> = [];
    for (const prop of collection.properties) {
      if (prop.type === 'relation') {
        const targetId = String(prop.config['target_collection_id'] ?? '');
        const targetCol = targetId ? store.collections[targetId] : undefined;
        if (targetCol) {
          targetSnapshots.push({
            id: targetId,
            rows: targetCol.rows,
            properties: targetCol.properties,
          });
        }
      }
    }
    const prev = evalCacheRef.current;
    if (
      prev &&
      prev.collectionId === collection.id &&
      prev.rows === collection.rows &&
      prev.properties === collection.properties &&
      prev.targetSnapshots.length === targetSnapshots.length &&
      prev.targetSnapshots.every(
        (t, idx) =>
          t.id === targetSnapshots[idx]!.id &&
          t.rows === targetSnapshots[idx]!.rows &&
          t.properties === targetSnapshots[idx]!.properties,
      )
    ) {
      return prev.result;
    }
    const nextResult = evaluateCollectionRows(collection, store.collections);
    evalCacheRef.current = {
      collectionId: collection.id,
      rows: collection.rows,
      properties: collection.properties,
      targetSnapshots,
      result: nextResult,
    };
    return nextResult;
  }, [collection, store.collections]);

  const activeHiddenProperties = activeView?.settings.hiddenProperties;
  const activeColumnOrder = activeView?.settings.columnOrder;
  const collectionProperties = collection?.properties;

  const visibleProperties = useMemo<ClientPropertyDef[]>(() => {
    if (!collectionProperties || !activeHiddenProperties || !activeColumnOrder) return [];
    const hidden = new Set(activeHiddenProperties);
    const order = activeColumnOrder;
    const ordered = (() => {
      if (order.length === 0) return collectionProperties;
      const byId = new Map(collectionProperties.map((p) => [p.id, p]));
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
  }, [activeColumnOrder, activeHiddenProperties, collectionProperties]);

  const activeFilter = activeView?.filter ?? null;
  const activeSorts = activeView?.sorts;
  const activeLoadLimit = activeView?.settings.loadLimit ?? 'all';
  const trimmedSearchQuery = searchQuery.trim();
  const collectionsRef = useRef(store.collections);
  collectionsRef.current = store.collections;
  const collectionRef = useRef(collection);
  collectionRef.current = collection;

  const filteredAndSortedRows = useMemo(() => {
    if (!collectionProperties || !activeSorts) return [];
    const col = collectionRef.current;
    const needsFilter = Boolean(trimmedSearchQuery) || activeFilter !== null;
    const filtered = needsFilter
      ? evaluatedRows.filter((er) => {
          if (
            trimmedSearchQuery &&
            col &&
            !rowMatchesSearchQuery(
              er,
              trimmedSearchQuery,
              visibleProperties,
              col,
              collectionsRef.current,
              people,
              formatPrefs,
            )
          ) {
            return false;
          }
          return evaluateFilterTree(er, activeFilter, collectionProperties);
        })
      : evaluatedRows;
    const sorted =
      activeSorts.length > 0
        ? sortEvaluatedRows(filtered, activeSorts, collectionProperties)
        : filtered;
    return activeLoadLimit === 'all' ? sorted : sorted.slice(0, activeLoadLimit);
  }, [
    activeFilter,
    activeLoadLimit,
    activeSorts,
    collectionProperties,
    evaluatedRows,
    formatPrefs,
    people,
    trimmedSearchQuery,
    visibleProperties,
  ]);

  // Linked database source picker when no collection is bound yet
  if (isLinked && !collection) {
    return (
      <div
        data-testid="linked-db-source-picker"
        className="my-3 rounded-xl border border-dashed p-4"
        style={{
          borderColor: 'var(--yesson-border-strong)',
          backgroundColor: 'var(--yesson-bg-subtle)',
          color: 'var(--yesson-text)',
        }}
      >
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <Link2 className="h-4 w-4" style={{ color: 'var(--yesson-accent)' }} />
          <span>{t('databases.selectDataSourceForLinkedView')}</span>
        </div>
        <p className="mb-3 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
          {t('databases.chooseAnExistingDatabaseToEmbed')}
        </p>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {store.collectionList.map((col) => (
            <button
              key={col.id}
              type="button"
              data-testid={`pick-linked-source-${col.id}`}
              onClick={() => onSelectLinkedSource?.(col.id, col.title)}
              className="flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium yesson-hover cursor-pointer transition-colors"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg)',
                color: 'var(--yesson-text)',
              }}
            >
              <Database className="h-3.5 w-3.5 opacity-70" />
              <span className="truncate">{col.title}</span>
              <span className="ml-auto text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('databases.countRows', { count: col.rows.length })}
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (!collection || !effectiveCollection || !activeView) {
    return null;
  }

  const scopeLinkedId = isLinked ? linkedBlockId : null;
  const formulaEditProp = formulaEditTarget
    ? (collection.properties.find((p) => p.id === formulaEditTarget.propertyId) ?? null)
    : null;

  const handleOpenRow = (rowId: string) => {
    const row = collection.rows.find((r) => r.id === rowId);
    if (!row) return;
    onOpenRowPage?.(
      collection.id,
      row.id,
      row.title || t('common.untitled'),
      activeView.settings.openPagesIn,
    );
  };

  const handleOpenRelatedRow = (targetCollectionId: string, rowId: string, title: string) => {
    onOpenRowPage?.(
      targetCollectionId,
      rowId,
      title || t('common.untitled'),
      activeView.settings.openPagesIn,
    );
  };

  const guardedUpdateRow = (
    targetColId: string,
    rowId: string,
    patch: Parameters<typeof store.updateRow>[2],
  ) => {
    if (blockIfOffline()) return;
    store.updateRow(targetColId, rowId, patch);
  };

  const guardedAddRow = (targetColId: string, input: Parameters<typeof store.addRow>[1]) => {
    if (blockIfOffline()) return null;
    return store.addRow(targetColId, input);
  };

  const guardedDuplicateRow = (targetColId: string, rowId: string) => {
    if (blockIfOffline()) return null;
    return store.duplicateRow(targetColId, rowId);
  };

  const guardedDeleteRow = (targetColId: string, rowId: string) => {
    if (blockIfOffline()) return;
    store.deleteRow(targetColId, rowId);
  };

  const guardedDeleteRows = (targetColId: string, rowIds: readonly string[]) => {
    if (blockIfOffline()) return;
    store.deleteRows(targetColId, rowIds);
  };

  const guardedReorderRows = (targetColId: string, fromId: string, toId: string) => {
    if (blockIfOffline()) return;
    store.reorderRows(targetColId, fromId, toId);
  };

  const guardedAddSubItem = (targetColId: string, parentRowId: string) => {
    if (blockIfOffline()) return null;
    return store.addSubItem(targetColId, parentRowId);
  };

  const guardedAddProperty = (
    targetColId: string,
    input: Parameters<typeof store.addProperty>[1],
  ) => {
    if (blockIfOffline()) return null;
    return store.addProperty(targetColId, input);
  };

  const guardedAddSelectOption = (
    targetColId: string,
    propId: string,
    name: string,
    color?: Parameters<typeof store.addSelectOption>[3],
  ) => {
    if (blockIfOffline()) return null;
    return store.addSelectOption(targetColId, propId, name, color);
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
      data-offline-readonly={isDbOfflineLocked ? 'true' : 'false'}
      className={mode === 'full-page' ? 'flex h-full min-h-0 flex-col' : 'my-4 flex flex-col'}
      style={{
        backgroundColor: 'var(--yesson-bg)',
        color: 'var(--yesson-text)',
      }}
    >
      {isDbOfflineLocked && (
        <div
          data-testid="db-offline-readonly-banner"
          role="status"
          className="mb-2 flex items-center justify-between gap-2 rounded-[7px] border px-3 py-1.5 text-xs"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-yellow)',
            color: 'var(--yesson-color-yellow)',
          }}
        >
          <span className="flex items-center gap-2">
            <WifiOff className="h-3.5 w-3.5 shrink-0" />
            <span>
              <strong>{t('databases.offlineReadOnlyDatabaseSnapshot')}</strong>{' '}
              {t('databases.browsingFilteringSortingAndSearchingWork')}
            </span>
          </span>
          {cachedAtIso && (
            <span className="shrink-0 text-[11px] opacity-75">
              {t('databases.cachedCachedAtIso', {
                cachedAtIso: formatTime(cachedAtIso, formatPrefs),
              })}
            </span>
          )}
        </div>
      )}

      <DatabaseToolbar
        collection={effectiveCollection}
        allCollections={store.collections}
        views={views}
        activeView={activeView}
        mode={mode}
        isLinked={isLinked}
        isOffline={isDbOfflineLocked}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onSelectView={(id) => setActiveViewId(id)}
        onCreateView={(type: CollectionViewType, name: string) => {
          if (blockIfOffline()) return;
          const created = store.createView(collection.id, { type, name }, scopeLinkedId);
          if (created) setActiveViewId(created.id);
        }}
        onRenameView={(viewId, name) => {
          if (blockIfOffline()) return;
          store.updateView(collection.id, viewId, (v) => ({ ...v, name }), scopeLinkedId);
        }}
        onDuplicateView={(viewId) => {
          if (blockIfOffline()) return;
          const copy = store.duplicateView(collection.id, viewId, scopeLinkedId);
          if (copy) setActiveViewId(copy.id);
        }}
        onDeleteView={(viewId) => {
          if (blockIfOffline()) return;
          store.deleteView(collection.id, viewId, scopeLinkedId);
        }}
        onReorderViews={(fromIdx, toIdx) => {
          if (blockIfOffline()) return;
          store.reorderViews(collection.id, fromIdx, toIdx, scopeLinkedId);
        }}
        onUpdateView={(updater) =>
          store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
        }
        onOpenAdvancedFilter={() => setFilterModalOpen(true)}
        onAddRow={() => {
          if (blockIfOffline()) return;
          const created = store.addRow(collection.id, {
            title: '',
            viewId: activeView.id,
            linkedBlockId: scopeLinkedId,
          });
          if (created) {
            setPendingFocusRow({ rowId: created.id, nonce: Date.now() });
          }
        }}
        onAddRowFromTemplate={(templateId) => {
          if (blockIfOffline()) return;
          const created = store.addRow(collection.id, {
            templateId,
            viewId: activeView.id,
            linkedBlockId: scopeLinkedId,
          });
          if (created) {
            onOpenRowPage?.(
              collection.id,
              created.id,
              created.title || t('common.untitled'),
              activeView.settings.openPagesIn,
            );
          }
        }}
        onOpenNewTemplate={() => {
          if (blockIfOffline()) return;
          setTemplateModalState({ mode: 'create' });
        }}
        onEditTemplate={(templateId) => {
          if (blockIfOffline()) return;
          setTemplateModalState({ mode: 'edit', templateId });
        }}
        onDuplicateTemplate={(templateId) => {
          if (blockIfOffline()) return;
          store.duplicateTemplate(collection.id, templateId);
        }}
        onDeleteTemplate={(templateId) => {
          if (blockIfOffline()) return;
          store.deleteTemplate(collection.id, templateId);
        }}
        onSetDefaultTemplate={(templateId, scope) => {
          if (blockIfOffline()) return;
          store.setDefaultTemplate(
            collection.id,
            templateId,
            scope === 'view' ? { viewId: activeView.id, linkedBlockId: scopeLinkedId } : undefined,
          );
        }}
        onAddProperty={(name: string, type: PropertyType) => {
          if (blockIfOffline()) return;
          store.addProperty(collection.id, { name, type });
        }}
        onUpdateProperty={(propertyId, patch) => {
          if (blockIfOffline()) return;
          store.updateProperty(collection.id, propertyId, patch);
        }}
        onDuplicateProperty={(propertyId) => {
          if (blockIfOffline()) return;
          store.duplicateProperty(collection.id, propertyId);
        }}
        onDeleteProperty={(propertyId) => {
          if (blockIfOffline()) return;
          store.deleteProperty(collection.id, propertyId);
        }}
        onAddSelectOption={(propertyId, name, color) => {
          if (blockIfOffline()) return;
          store.addSelectOption(collection.id, propertyId, name, color);
        }}
        onUpdateSelectOption={(propertyId, optionId, patch) => {
          if (blockIfOffline()) return;
          store.updateSelectOption(collection.id, propertyId, optionId, patch);
        }}
        onDeleteSelectOption={(propertyId, optionId) => {
          if (blockIfOffline()) return;
          store.deleteSelectOption(collection.id, propertyId, optionId);
        }}
        onEditFormula={(prop, anchorEl) => {
          if (blockIfOffline()) return;
          setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null });
        }}
        onToggleLock={() => {
          if (blockIfOffline()) return;
          store.updateCollection(collection.id, { isLocked: !collection.isLocked });
        }}
        onToggleSubItems={() => {
          if (blockIfOffline()) return;
          if (collection.subItemsConfig?.enabled) {
            store.disableSubItems(collection.id);
          } else {
            store.enableSubItems(collection.id);
          }
        }}
        onToggleDependencies={() => {
          if (blockIfOffline()) return;
          if (collection.dependenciesConfig?.enabled) {
            store.disableDependencies(collection.id);
          } else {
            store.enableDependencies(collection.id);
          }
        }}
        onChangeDependencyShiftMode={(shiftMode) => {
          if (blockIfOffline()) return;
          store.updateDependenciesConfig(collection.id, { shift_mode: shiftMode });
        }}
        onOpenPageLayoutBuilder={() => {
          if (blockIfOffline()) return;
          setLayoutBuilderOpen(true);
        }}
        onOpenAutomations={() => {
          if (blockIfOffline()) return;
          setAutomationsOpen(true);
        }}
        onToggleTasksDatabase={() => {
          if (blockIfOffline()) return;
          if (collection.tasksConfig?.enabled) {
            store.disableTasksDatabase(collection.id);
          } else {
            store.enableTasksDatabase(collection.id);
          }
        }}
        onRenameCollection={
          mode !== 'linked' && !isDbOfflineLocked
            ? (title) => store.updateCollection(collection.id, { title })
            : undefined
        }
        onExpandFullPage={
          mode !== 'full-page' && onExpandFullPage
            ? () => onExpandFullPage(collection.id)
            : undefined
        }
        onCreateNewDataSource={() => {
          if (blockIfOffline()) return;
          const created = store.createCollection({ title: 'New Database', isInline: false });
          onOpenImportedDatabase?.(created.id, created.title);
        }}
        onOpenCsvImport={() => {
          if (blockIfOffline()) return;
          setCsvImportOpen(true);
        }}
        onOpenCsvMerge={
          !isLinked
            ? () => {
                if (blockIfOffline()) return;
                setCsvMergeOpen(true);
              }
            : undefined
        }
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
          if (areTestHooksEnabled()) {
            (
              window as unknown as {
                __yessonLastCsvExport?: { filename: string; csv: string; rowCount: number };
              }
            ).__yessonLastCsvExport = result;
          }
          triggerCsvDownload(result.filename, result.csv);
        }}
      />

      {/* Active View Body */}
      {activeView.type === 'board' ? (
        <BoardView
          collection={effectiveCollection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          startOfWeek={startOfWeek}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          onUpdateRow={(rowId, patch) => guardedUpdateRow(collection.id, rowId, patch)}
          onAddRow={(initialProps) =>
            guardedAddRow(collection.id, {
              title: '',
              properties: initialProps ?? {},
              viewId: activeView.id,
              linkedBlockId: scopeLinkedId,
            })
          }
          onDuplicateRow={(rowId) => guardedDuplicateRow(collection.id, rowId)}
          onDeleteRow={(rowId) => guardedDeleteRow(collection.id, rowId)}
          onReorderRows={(fromId, toId) => guardedReorderRows(collection.id, fromId, toId)}
          onAddSelectOption={(propId, name, color) =>
            guardedAddSelectOption(collection.id, propId, name, color)
          }
          onReorderSelectOptions={(propId, fromIdx, toIdx) => {
            if (blockIfOffline()) return;
            store.reorderSelectOptions(collection.id, propId, fromIdx, toIdx);
          }}
          onOpenRow={handleOpenRow}
          onOpenRelatedRow={handleOpenRelatedRow}
          onEditFormula={(prop, anchorEl) => {
            if (blockIfOffline()) return;
            setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null });
          }}
        />
      ) : activeView.type === 'list' ? (
        <ListView
          collection={effectiveCollection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          startOfWeek={startOfWeek}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          pendingFocusRow={pendingFocusRow}
          onConsumePendingFocusRow={() => setPendingFocusRow(null)}
          onUpdateRow={(rowId, patch) => guardedUpdateRow(collection.id, rowId, patch)}
          onAddRow={(initialProps) =>
            guardedAddRow(collection.id, {
              title: '',
              properties: initialProps ?? {},
              viewId: activeView.id,
              linkedBlockId: scopeLinkedId,
            })
          }
          onDuplicateRow={(rowId) => guardedDuplicateRow(collection.id, rowId)}
          onDeleteRow={(rowId) => guardedDeleteRow(collection.id, rowId)}
          onReorderRows={(fromId, toId) => guardedReorderRows(collection.id, fromId, toId)}
          onAddSubItem={(parentRowId) => guardedAddSubItem(collection.id, parentRowId)}
          onAddSelectOption={(propId, name, color) =>
            guardedAddSelectOption(collection.id, propId, name, color)
          }
          onOpenRow={handleOpenRow}
          onOpenRelatedRow={handleOpenRelatedRow}
          onEditFormula={(prop, anchorEl) => {
            if (blockIfOffline()) return;
            setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null });
          }}
        />
      ) : activeView.type === 'gallery' ? (
        <GalleryView
          collection={effectiveCollection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          startOfWeek={startOfWeek}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          onUpdateRow={(rowId, patch) => guardedUpdateRow(collection.id, rowId, patch)}
          onAddRow={(initialProps) =>
            guardedAddRow(collection.id, {
              title: '',
              properties: initialProps ?? {},
              viewId: activeView.id,
              linkedBlockId: scopeLinkedId,
            })
          }
          onDuplicateRow={(rowId) => guardedDuplicateRow(collection.id, rowId)}
          onDeleteRow={(rowId) => guardedDeleteRow(collection.id, rowId)}
          onAddSelectOption={(propId, name, color) =>
            guardedAddSelectOption(collection.id, propId, name, color)
          }
          onOpenRow={handleOpenRow}
          onOpenRelatedRow={handleOpenRelatedRow}
          onEditFormula={(prop, anchorEl) => {
            if (blockIfOffline()) return;
            setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null });
          }}
        />
      ) : activeView.type === 'calendar' ? (
        <CalendarView
          collection={effectiveCollection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          startOfWeek={startOfWeek}
          onUpdateRow={(rowId, patch) => guardedUpdateRow(collection.id, rowId, patch)}
          onAddRow={(initialProps) =>
            guardedAddRow(collection.id, {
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
          collection={effectiveCollection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          onUpdateRow={(rowId, patch) => guardedUpdateRow(collection.id, rowId, patch)}
          onAddRow={(initialProps) =>
            guardedAddRow(collection.id, {
              title: '',
              properties: initialProps ?? {},
              viewId: activeView.id,
              linkedBlockId: scopeLinkedId,
            })
          }
          onAddSubItem={(parentRowId) => guardedAddSubItem(collection.id, parentRowId)}
          onAddSelectOption={(propId, name, color) =>
            guardedAddSelectOption(collection.id, propId, name, color)
          }
          onUpdateShiftMode={(shiftMode) => {
            if (blockIfOffline()) return;
            store.updateDependenciesConfig(collection.id, { shift_mode: shiftMode });
          }}
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onOpenRow={handleOpenRow}
          onEditFormula={(prop, anchorEl) => {
            if (blockIfOffline()) return;
            setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null });
          }}
        />
      ) : activeView.type === 'chart' ? (
        <ChartView
          collection={effectiveCollection}
          view={activeView}
          rows={filteredAndSortedRows}
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onOpenRow={handleOpenRow}
        />
      ) : activeView.type === 'feed' ? (
        <FeedView
          collection={effectiveCollection}
          allCollections={store.collections}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          people={people}
          startOfWeek={startOfWeek}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          onUpdateRow={(rowId, patch) => guardedUpdateRow(collection.id, rowId, patch)}
          onAddRow={(initial) =>
            guardedAddRow(collection.id, {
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
          onDuplicateRow={(rowId) => guardedDuplicateRow(collection.id, rowId)}
          onDeleteRow={(rowId) => guardedDeleteRow(collection.id, rowId)}
          onAddSelectOption={(propId, name, color) =>
            guardedAddSelectOption(collection.id, propId, name, color)
          }
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onOpenRow={handleOpenRow}
          onOpenRelatedRow={handleOpenRelatedRow}
          onEditFormula={(prop, anchorEl) => {
            if (blockIfOffline()) return;
            setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null });
          }}
        />
      ) : activeView.type === 'map' ? (
        <MapView
          collection={effectiveCollection}
          view={activeView}
          rows={filteredAndSortedRows}
          onAddPlaceProperty={() => {
            const created = guardedAddProperty(collection.id, { name: 'Location', type: 'place' });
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
          collection={effectiveCollection}
          view={activeView}
          workspaceId={workspaceId}
          apiBaseUrl={apiBaseUrl}
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onAddProperty={(name, type) => guardedAddProperty(collection.id, { name, type })}
          onSubmitFormRow={({ title, properties }) => {
            guardedAddRow(collection.id, {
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
          collection={effectiveCollection}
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
          onUpdateRow={(targetColId, rowId, patch) => guardedUpdateRow(targetColId, rowId, patch)}
          onAddRow={(targetColId, initialProps) =>
            guardedAddRow(targetColId, {
              title: '',
              properties: initialProps ?? {},
              viewId: targetColId === collection.id ? activeView.id : null,
              linkedBlockId: targetColId === collection.id ? scopeLinkedId : null,
            })
          }
          onDuplicateRow={(targetColId, rowId) => guardedDuplicateRow(targetColId, rowId)}
          onDeleteRow={(targetColId, rowId) => guardedDeleteRow(targetColId, rowId)}
          onReorderRows={(targetColId, fromId, toId) =>
            guardedReorderRows(targetColId, fromId, toId)
          }
          onAddPropertyQuick={(targetColId) => {
            const target = store.getCollection(targetColId);
            if (!target) return;
            guardedAddProperty(targetColId, {
              name: `Property ${target.properties.length + 1}`,
              type: 'text',
            });
          }}
          onAddProperty={(targetColId, name, type, insertAtIndex) =>
            guardedAddProperty(targetColId, {
              name,
              type,
              ...(insertAtIndex !== undefined ? { insertAtIndex } : {}),
            })
          }
          onAddSelectOption={(targetColId, propId, name, color) =>
            guardedAddSelectOption(targetColId, propId, name, color)
          }
          onReorderSelectOptions={(targetColId, propId, fromIdx, toIdx) => {
            if (blockIfOffline()) return;
            store.reorderSelectOptions(targetColId, propId, fromIdx, toIdx);
          }}
          onOpenRow={handleOpenRow}
          onOpenRelatedRow={handleOpenRelatedRow}
          onEditFormula={(prop, anchorEl) => {
            if (blockIfOffline()) return;
            setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null });
          }}
        />
      ) : activeView.type === 'custom' ? (
        <CustomView
          collection={effectiveCollection}
          view={activeView}
          rows={filteredAndSortedRows}
          visibleProperties={visibleProperties}
          permissionLevel={isDbOfflineLocked ? 'can_view' : permissionLevel}
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onUpdateRow={(rowId, patch) => guardedUpdateRow(collection.id, rowId, patch)}
          onOpenRow={(rowId) => {
            const row = collection.rows.find((r) => r.id === rowId);
            if (!row) return;
            onOpenRowPage?.(collection.id, row.id, row.title || t('common.untitled'), 'side');
          }}
        />
      ) : (
        <TableView
          collection={effectiveCollection}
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
          pendingFocusRow={pendingFocusRow}
          onConsumePendingFocusRow={() => setPendingFocusRow(null)}
          onUpdateRow={(rowId, patch) => guardedUpdateRow(collection.id, rowId, patch)}
          onAddRow={(initialProps) =>
            guardedAddRow(collection.id, {
              title: '',
              properties: initialProps ?? {},
              viewId: activeView.id,
              linkedBlockId: scopeLinkedId,
            })
          }
          onDuplicateRow={(rowId) => guardedDuplicateRow(collection.id, rowId)}
          onDeleteRow={(rowId) => guardedDeleteRow(collection.id, rowId)}
          onDeleteRows={(rowIds) => guardedDeleteRows(collection.id, rowIds)}
          onReorderRows={(fromId, toId) => guardedReorderRows(collection.id, fromId, toId)}
          onAddSubItem={(parentRowId) => guardedAddSubItem(collection.id, parentRowId)}
          onAddPropertyQuick={() => {
            guardedAddProperty(collection.id, {
              name: `Property ${collection.properties.length + 1}`,
              type: 'text',
            });
          }}
          onAddProperty={(name, type, insertAtIndex) =>
            guardedAddProperty(collection.id, {
              name,
              type,
              ...(insertAtIndex !== undefined ? { insertAtIndex } : {}),
            })
          }
          onUpdateProperty={(propId, patch) => {
            if (blockIfOffline()) return;
            store.updateProperty(collection.id, propId, patch);
          }}
          onDuplicateProperty={(propId) => {
            if (blockIfOffline()) return;
            store.duplicateProperty(collection.id, propId);
          }}
          onDeleteProperty={(propId) => {
            if (blockIfOffline()) return;
            store.deleteProperty(collection.id, propId);
          }}
          onAddSelectOption={(propId, name, color) =>
            guardedAddSelectOption(collection.id, propId, name, color)
          }
          onUpdateSelectOption={(propId, optId, patch) => {
            if (blockIfOffline()) return;
            store.updateSelectOption(collection.id, propId, optId, patch);
          }}
          onDeleteSelectOption={(propId, optId) => {
            if (blockIfOffline()) return;
            store.deleteSelectOption(collection.id, propId, optId);
          }}
          onUpdateView={(updater) =>
            store.updateView(collection.id, activeView.id, updater, scopeLinkedId)
          }
          onOpenRow={handleOpenRow}
          onOpenRelatedRow={handleOpenRelatedRow}
          onEditFormula={(prop, anchorEl) => {
            if (blockIfOffline()) return;
            setFormulaEditTarget({ propertyId: prop.id, anchorEl: anchorEl ?? null });
          }}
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

      {/* Database Automations & Run Logs Modal (P-M06-03, BUG-026) */}
      {automationsOpen && (
        <AutomationsModal
          collection={collection}
          allCollections={store.collectionList}
          onClose={() => setAutomationsOpen(false)}
          onRefresh={() => store.loadCollectionAutomations(collection.id)}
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
