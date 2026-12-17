import {
  type CollectionViewType,
  createDefaultStatusConfig,
  createUuidV7,
  type PropertyOptionColor,
  type PropertyType,
  type SelectOption,
} from '@yesson/contracts';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientDatabaseRow,
  type ClientPropertyDef,
  DEFAULT_VIEW_SETTINGS,
  getSelectOptions,
} from './types';

function makeDefaultCollection(options: {
  id?: string;
  title?: string;
  isInline?: boolean;
}): ClientCollection {
  const id = options.id ?? createUuidV7();
  const titlePropId = createUuidV7();
  const statusPropId = createUuidV7();
  const priorityPropId = createUuidV7();
  const tagsPropId = createUuidV7();
  const pointsPropId = createUuidV7();
  const dueDatePropId = createUuidV7();
  const donePropId = createUuidV7();
  const assigneePropId = createUuidV7();
  const formulaPropId = createUuidV7();

  const statusConfig = createDefaultStatusConfig();
  const optNotStarted = statusConfig.options[0]!.id;
  const optInProgress = statusConfig.options[1]!.id;
  const optDone = statusConfig.options[2]!.id;

  const optHigh = createUuidV7();
  const optMed = createUuidV7();
  const optLow = createUuidV7();

  const tagFrontend = createUuidV7();
  const tagBackend = createUuidV7();
  const tagDesign = createUuidV7();

  const now = new Date().toISOString();

  const properties: ClientPropertyDef[] = [
    {
      id: titlePropId,
      name: 'Name',
      type: 'title',
      config: {},
      isPrimary: true,
      isVisible: true,
    },
    {
      id: statusPropId,
      name: 'Status',
      type: 'status',
      config: statusConfig as unknown as Record<string, unknown>,
      isPrimary: false,
      isVisible: true,
    },
    {
      id: priorityPropId,
      name: 'Priority',
      type: 'select',
      config: {
        options: [
          { id: optHigh, name: 'High', color: 'red' },
          { id: optMed, name: 'Medium', color: 'yellow' },
          { id: optLow, name: 'Low', color: 'blue' },
        ] satisfies SelectOption[],
      },
      isPrimary: false,
      isVisible: true,
    },
    {
      id: tagsPropId,
      name: 'Tags',
      type: 'multi_select',
      config: {
        options: [
          { id: tagFrontend, name: 'Frontend', color: 'purple' },
          { id: tagBackend, name: 'Backend', color: 'green' },
          { id: tagDesign, name: 'Design', color: 'pink' },
        ] satisfies SelectOption[],
      },
      isPrimary: false,
      isVisible: true,
    },
    {
      id: pointsPropId,
      name: 'Points',
      type: 'number',
      config: { format: 'number', display: 'plain' },
      isPrimary: false,
      isVisible: true,
    },
    {
      id: dueDatePropId,
      name: 'Due Date',
      type: 'date',
      config: {},
      isPrimary: false,
      isVisible: true,
    },
    {
      id: donePropId,
      name: 'Done',
      type: 'checkbox',
      config: {},
      isPrimary: false,
      isVisible: true,
    },
    {
      id: assigneePropId,
      name: 'Assignee',
      type: 'person',
      config: {},
      isPrimary: false,
      isVisible: true,
    },
    {
      id: formulaPropId,
      name: 'Score',
      type: 'formula',
      config: { expression: 'prop("Points") * 10' },
      isPrimary: false,
      isVisible: true,
    },
  ];

  const rows: ClientDatabaseRow[] = [
    {
      id: createUuidV7(),
      collectionId: id,
      title: 'Design system tokens',
      icon: '🎨',
      cover: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
      contentSnippet: 'Audit light and dark mode palette variables across all views.',
      properties: {
        [statusPropId]: optNotStarted,
        [priorityPropId]: optHigh,
        [tagsPropId]: [tagDesign, tagFrontend],
        [pointsPropId]: 5,
        [dueDatePropId]: { start: '2026-12-20' },
        [donePropId]: false,
        [assigneePropId]: ['person-alex'],
      },
      uniqueIdNumber: 1,
      createdBy: 'person-alex',
      updatedBy: 'person-alex',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: createUuidV7(),
      collectionId: id,
      title: 'Virtualized table engine',
      icon: '⚡',
      cover: 'linear-gradient(135deg, #0ea5e9 0%, #10b981 100%)',
      contentSnippet: 'Wire TanStack Table + Virtual for smooth 100k-row scrolling.',
      properties: {
        [statusPropId]: optInProgress,
        [priorityPropId]: optHigh,
        [tagsPropId]: [tagFrontend],
        [pointsPropId]: 8,
        [dueDatePropId]: { start: '2026-12-22' },
        [donePropId]: false,
        [assigneePropId]: ['person-linh'],
      },
      uniqueIdNumber: 2,
      createdBy: 'person-linh',
      updatedBy: 'person-linh',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: createUuidV7(),
      collectionId: id,
      title: 'Formula 2.0 integration',
      icon: '🧮',
      cover: null,
      contentSnippet: 'Connect Formula 2.0 parser & evaluator with live diagnostics.',
      properties: {
        [statusPropId]: optDone,
        [priorityPropId]: optLow,
        [tagsPropId]: [tagBackend],
        [pointsPropId]: 3,
        [dueDatePropId]: { start: '2026-12-18' },
        [donePropId]: true,
        [assigneePropId]: ['person-alex'],
      },
      uniqueIdNumber: 3,
      createdBy: 'person-alex',
      updatedBy: 'person-alex',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const defaultViews: ClientCollectionView[] = [
    {
      id: createUuidV7(),
      name: 'Table',
      type: 'table',
      filter: null,
      sorts: [],
      groupBy: null,
      subGroupBy: null,
      settings: {
        ...DEFAULT_VIEW_SETTINGS,
        columnCalculations: { [pointsPropId]: 'sum' },
        listProperties: [statusPropId, priorityPropId, pointsPropId],
      },
    },
    {
      id: createUuidV7(),
      name: 'Board',
      type: 'board',
      filter: null,
      sorts: [],
      groupBy: {
        property_id: statusPropId,
        direction: 'ascending',
        hide_empty: false,
        date_granularity: 'month',
        status_by: 'option',
      },
      subGroupBy: null,
      settings: {
        ...DEFAULT_VIEW_SETTINGS,
        boardColumnCalculation: 'count_all',
        listProperties: [priorityPropId, pointsPropId],
      },
    },
    {
      id: createUuidV7(),
      name: 'List',
      type: 'list',
      filter: null,
      sorts: [],
      groupBy: null,
      subGroupBy: null,
      settings: {
        ...DEFAULT_VIEW_SETTINGS,
        listProperties: [statusPropId, priorityPropId, pointsPropId],
      },
    },
  ];

  return {
    id,
    title: options.title ?? 'Untitled Database',
    description: '',
    icon: '▦',
    isInline: options.isInline ?? false,
    isLocked: false,
    uniqueIdPrefix: 'YES',
    uniqueIdSeq: rows.length,
    properties,
    views: defaultViews,
    rows,
    linkedViews: {},
  };
}

function cloneViewForLinkedBlock(
  source: ClientCollectionView,
  nameSuffix = '',
): ClientCollectionView {
  return {
    ...source,
    id: createUuidV7(),
    name: nameSuffix ? `${source.name}${nameSuffix}` : source.name,
    filter: source.filter ? (JSON.parse(JSON.stringify(source.filter)) as ClientCollectionView['filter']) : null,
    sorts: [...source.sorts],
    groupBy: source.groupBy ? { ...source.groupBy } : null,
    subGroupBy: source.subGroupBy ? { ...source.subGroupBy } : null,
    settings: {
      ...source.settings,
      columnWidths: { ...source.settings.columnWidths },
      columnOrder: [...source.settings.columnOrder],
      hiddenProperties: [...source.settings.hiddenProperties],
      columnCalculations: { ...source.settings.columnCalculations },
      listProperties: [...source.settings.listProperties],
    },
  };
}

export interface DatabaseStoreContextValue {
  collections: Record<string, ClientCollection>;
  collectionList: ClientCollection[];
  getCollection: (collectionId: string) => ClientCollection | undefined;
  ensureCollection: (options: { id: string; title?: string; isInline?: boolean }) => ClientCollection;
  createCollection: (options?: { id?: string; title?: string; isInline?: boolean }) => ClientCollection;
  updateCollection: (
    collectionId: string,
    patch: Partial<Pick<ClientCollection, 'title' | 'description' | 'icon' | 'isLocked'>>,
  ) => void;

  // Row CRUD
  addRow: (
    collectionId: string,
    initial?: { title?: string; properties?: Record<string, unknown> },
  ) => ClientDatabaseRow | null;
  updateRow: (
    collectionId: string,
    rowId: string,
    patch: { title?: string; icon?: string | null; cover?: string | null; properties?: Record<string, unknown> },
  ) => void;
  deleteRow: (collectionId: string, rowId: string) => void;

  // Property CRUD
  addProperty: (
    collectionId: string,
    input: { name: string; type: PropertyType; config?: Record<string, unknown> },
  ) => ClientPropertyDef | null;
  updateProperty: (
    collectionId: string,
    propertyId: string,
    patch: Partial<Pick<ClientPropertyDef, 'name' | 'config' | 'isVisible'>>,
  ) => void;
  deleteProperty: (collectionId: string, propertyId: string) => void;
  addSelectOption: (
    collectionId: string,
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => SelectOption | null;

  // View CRUD (scoped by optional linkedBlockId so linked views keep independent tabs/filters/sorts)
  getViews: (collectionId: string, linkedBlockId?: string | null) => ClientCollectionView[];
  createView: (
    collectionId: string,
    input: { name: string; type: CollectionViewType },
    linkedBlockId?: string | null,
  ) => ClientCollectionView | null;
  updateView: (
    collectionId: string,
    viewId: string,
    updater: (prev: ClientCollectionView) => ClientCollectionView,
    linkedBlockId?: string | null,
  ) => void;
  duplicateView: (
    collectionId: string,
    viewId: string,
    linkedBlockId?: string | null,
  ) => ClientCollectionView | null;
  deleteView: (collectionId: string, viewId: string, linkedBlockId?: string | null) => void;
  reorderViews: (
    collectionId: string,
    fromIndex: number,
    toIndex: number,
    linkedBlockId?: string | null,
  ) => void;
}

const DatabaseStoreContext = createContext<DatabaseStoreContextValue | null>(null);

export function DatabaseStoreProvider({ children }: { children: ReactNode }) {
  const [collections, setCollections] = useState<Record<string, ClientCollection>>(() => {
    const sample = makeDefaultCollection({
      id: 'col-tasks-demo',
      title: 'Product Tasks',
      isInline: false,
    });
    return { [sample.id]: sample };
  });

  const getCollection = useCallback(
    (collectionId: string) => collections[collectionId],
    [collections],
  );

  const createCollection = useCallback(
    (options: { id?: string; title?: string; isInline?: boolean } = {}) => {
      const col = makeDefaultCollection(options);
      setCollections((prev) => ({ ...prev, [col.id]: col }));
      return col;
    },
    [],
  );

  const ensureCollection = useCallback(
    (options: { id: string; title?: string; isInline?: boolean }) => {
      const existing = collections[options.id];
      if (existing) return existing;
      const col = makeDefaultCollection(options);
      setCollections((prev) => (prev[options.id] ? prev : { ...prev, [col.id]: col }));
      return col;
    },
    [collections],
  );

  const updateCollection = useCallback(
    (
      collectionId: string,
      patch: Partial<Pick<ClientCollection, 'title' | 'description' | 'icon' | 'isLocked'>>,
    ) => {
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col) return prev;
        return { ...prev, [collectionId]: { ...col, ...patch } };
      });
    },
    [],
  );

  const addRow = useCallback(
    (
      collectionId: string,
      initial?: { title?: string; properties?: Record<string, unknown> },
    ): ClientDatabaseRow | null => {
      let created: ClientDatabaseRow | null = null;
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col) return prev;
        const nextSeq = col.uniqueIdSeq + 1;
        const now = new Date().toISOString();
        const row: ClientDatabaseRow = {
          id: createUuidV7(),
          collectionId,
          title: initial?.title ?? '',
          icon: null,
          cover: null,
          contentSnippet: '',
          properties: { ...(initial?.properties ?? {}) },
          uniqueIdNumber: nextSeq,
          createdBy: 'person-alex',
          updatedBy: 'person-alex',
          createdAt: now,
          updatedAt: now,
        };
        created = row;
        return {
          ...prev,
          [collectionId]: {
            ...col,
            uniqueIdSeq: nextSeq,
            rows: [...col.rows, row],
          },
        };
      });
      return created;
    },
    [],
  );

  const updateRow = useCallback(
    (
      collectionId: string,
      rowId: string,
      patch: {
        title?: string;
        icon?: string | null;
        cover?: string | null;
        properties?: Record<string, unknown>;
      },
    ) => {
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col) return prev;
        const now = new Date().toISOString();
        return {
          ...prev,
          [collectionId]: {
            ...col,
            rows: col.rows.map((r) => {
              if (r.id !== rowId) return r;
              return {
                ...r,
                ...(patch.title !== undefined ? { title: patch.title } : {}),
                ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
                ...(patch.cover !== undefined ? { cover: patch.cover } : {}),
                properties: patch.properties
                  ? { ...r.properties, ...patch.properties }
                  : r.properties,
                updatedAt: now,
              };
            }),
          },
        };
      });
    },
    [],
  );

  const deleteRow = useCallback((collectionId: string, rowId: string) => {
    setCollections((prev) => {
      const col = prev[collectionId];
      if (!col) return prev;
      return {
        ...prev,
        [collectionId]: {
          ...col,
          rows: col.rows.filter((r) => r.id !== rowId),
        },
      };
    });
  }, []);

  const addProperty = useCallback(
    (
      collectionId: string,
      input: { name: string; type: PropertyType; config?: Record<string, unknown> },
    ): ClientPropertyDef | null => {
      let created: ClientPropertyDef | null = null;
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col || col.isLocked) return prev;
        let config = input.config ?? {};
        if (input.type === 'status' && !config['groups']) {
          config = createDefaultStatusConfig() as unknown as Record<string, unknown>;
        } else if ((input.type === 'select' || input.type === 'multi_select') && !config['options']) {
          config = { options: [] };
        } else if (input.type === 'number' && !config['format']) {
          config = { format: 'number', display: 'plain' };
        } else if (input.type === 'formula' && !config['expression']) {
          config = { expression: '' };
        }
        const prop: ClientPropertyDef = {
          id: createUuidV7(),
          name: input.name.trim() || 'Property',
          type: input.type,
          config,
          isPrimary: false,
          isVisible: true,
        };
        created = prop;
        return {
          ...prev,
          [collectionId]: {
            ...col,
            properties: [...col.properties, prop],
          },
        };
      });
      return created;
    },
    [],
  );

  const updateProperty = useCallback(
    (
      collectionId: string,
      propertyId: string,
      patch: Partial<Pick<ClientPropertyDef, 'name' | 'config' | 'isVisible'>>,
    ) => {
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col || col.isLocked) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...col,
            properties: col.properties.map((p) =>
              p.id === propertyId
                ? {
                    ...p,
                    ...patch,
                    config: patch.config ? { ...p.config, ...patch.config } : p.config,
                  }
                : p,
            ),
          },
        };
      });
    },
    [],
  );

  const deleteProperty = useCallback((collectionId: string, propertyId: string) => {
    setCollections((prev) => {
      const col = prev[collectionId];
      if (!col || col.isLocked) return prev;
      const target = col.properties.find((p) => p.id === propertyId);
      if (!target || target.isPrimary) return prev;
      return {
        ...prev,
        [collectionId]: {
          ...col,
          properties: col.properties.filter((p) => p.id !== propertyId),
        },
      };
    });
  }, []);

  const addSelectOption = useCallback(
    (
      collectionId: string,
      propertyId: string,
      name: string,
      color: PropertyOptionColor = 'blue',
    ): SelectOption | null => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const newOpt: SelectOption = { id: createUuidV7(), name: trimmed, color };
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...col,
            properties: col.properties.map((p) => {
              if (p.id !== propertyId) return p;
              const existing = getSelectOptions(p);
              if (existing.some((o) => o.name.toLowerCase() === trimmed.toLowerCase())) return p;
              return {
                ...p,
                config: { ...p.config, options: [...existing, newOpt] },
              };
            }),
          },
        };
      });
      return newOpt;
    },
    [],
  );

  const getViews = useCallback(
    (collectionId: string, linkedBlockId?: string | null): ClientCollectionView[] => {
      const col = collections[collectionId];
      if (!col) return [];
      if (linkedBlockId) {
        return col.linkedViews[linkedBlockId] ?? col.views;
      }
      return col.views;
    },
    [collections],
  );

  const mutateViewList = useCallback(
    (
      collectionId: string,
      linkedBlockId: string | null | undefined,
      fn: (views: ClientCollectionView[], col: ClientCollection) => ClientCollectionView[],
    ) => {
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col) return prev;
        if (linkedBlockId) {
          const base =
            col.linkedViews[linkedBlockId] ?? col.views.map((v) => cloneViewForLinkedBlock(v));
          const next = fn(base, col);
          return {
            ...prev,
            [collectionId]: {
              ...col,
              linkedViews: { ...col.linkedViews, [linkedBlockId]: next },
            },
          };
        }
        return {
          ...prev,
          [collectionId]: {
            ...col,
            views: fn(col.views, col),
          },
        };
      });
    },
    [],
  );

  const createView = useCallback(
    (
      collectionId: string,
      input: { name: string; type: CollectionViewType },
      linkedBlockId?: string | null,
    ): ClientCollectionView | null => {
      let created: ClientCollectionView | null = null;
      mutateViewList(collectionId, linkedBlockId, (views, col) => {
        const defaultGroupProp =
          col.properties.find((p) => p.type === 'status') ??
          col.properties.find((p) => p.type === 'select') ??
          null;
        const view: ClientCollectionView = {
          id: createUuidV7(),
          name: input.name.trim() || input.type[0]!.toUpperCase() + input.type.slice(1),
          type: input.type,
          filter: null,
          sorts: [],
          groupBy:
            input.type === 'board' && defaultGroupProp
              ? {
                  property_id: defaultGroupProp.id,
                  direction: 'ascending',
                  hide_empty: false,
                  date_granularity: 'month',
                  status_by: 'option',
                }
              : null,
          subGroupBy: null,
          settings: {
            ...DEFAULT_VIEW_SETTINGS,
            listProperties: col.properties
              .filter((p) => !p.isPrimary)
              .slice(0, 3)
              .map((p) => p.id),
          },
        };
        created = view;
        return [...views, view];
      });
      return created;
    },
    [mutateViewList],
  );

  const updateView = useCallback(
    (
      collectionId: string,
      viewId: string,
      updater: (prev: ClientCollectionView) => ClientCollectionView,
      linkedBlockId?: string | null,
    ) => {
      mutateViewList(collectionId, linkedBlockId, (views) =>
        views.map((v) => (v.id === viewId ? updater(v) : v)),
      );
    },
    [mutateViewList],
  );

  const duplicateView = useCallback(
    (
      collectionId: string,
      viewId: string,
      linkedBlockId?: string | null,
    ): ClientCollectionView | null => {
      let created: ClientCollectionView | null = null;
      mutateViewList(collectionId, linkedBlockId, (views) => {
        const idx = views.findIndex((v) => v.id === viewId);
        if (idx === -1) return views;
        const copy = cloneViewForLinkedBlock(views[idx]!, ' (Copy)');
        created = copy;
        const next = [...views];
        next.splice(idx + 1, 0, copy);
        return next;
      });
      return created;
    },
    [mutateViewList],
  );

  const deleteView = useCallback(
    (collectionId: string, viewId: string, linkedBlockId?: string | null) => {
      mutateViewList(collectionId, linkedBlockId, (views) => {
        if (views.length <= 1) return views;
        return views.filter((v) => v.id !== viewId);
      });
    },
    [mutateViewList],
  );

  const reorderViews = useCallback(
    (
      collectionId: string,
      fromIndex: number,
      toIndex: number,
      linkedBlockId?: string | null,
    ) => {
      mutateViewList(collectionId, linkedBlockId, (views) => {
        if (
          fromIndex < 0 ||
          toIndex < 0 ||
          fromIndex >= views.length ||
          toIndex >= views.length ||
          fromIndex === toIndex
        ) {
          return views;
        }
        const next = [...views];
        const [moved] = next.splice(fromIndex, 1);
        if (moved) next.splice(toIndex, 0, moved);
        return next;
      });
    },
    [mutateViewList],
  );

  const collectionList = useMemo(() => Object.values(collections), [collections]);

  const value = useMemo<DatabaseStoreContextValue>(
    () => ({
      collections,
      collectionList,
      getCollection,
      ensureCollection,
      createCollection,
      updateCollection,
      addRow,
      updateRow,
      deleteRow,
      addProperty,
      updateProperty,
      deleteProperty,
      addSelectOption,
      getViews,
      createView,
      updateView,
      duplicateView,
      deleteView,
      reorderViews,
    }),
    [
      collections,
      collectionList,
      getCollection,
      ensureCollection,
      createCollection,
      updateCollection,
      addRow,
      updateRow,
      deleteRow,
      addProperty,
      updateProperty,
      deleteProperty,
      addSelectOption,
      getViews,
      createView,
      updateView,
      duplicateView,
      deleteView,
      reorderViews,
    ],
  );

  return <DatabaseStoreContext.Provider value={value}>{children}</DatabaseStoreContext.Provider>;
}

export function useDatabaseStore(): DatabaseStoreContextValue {
  const ctx = useContext(DatabaseStoreContext);
  if (!ctx) {
    throw new Error('useDatabaseStore must be used inside DatabaseStoreProvider');
  }
  return ctx;
}
