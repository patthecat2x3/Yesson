import {
  type AutomationAction,
  type AutomationRule,
  type AutomationRunLog,
  type AutomationStepResult,
  type AutomationTrigger,
  type ButtonAction,
  ButtonPropertyConfigSchema,
  type CollectionViewType,
  type CsvImportColumnMapping,
  type CsvMergeColumnMapping,
  type DatabaseRoomEvent,
  type DependenciesConfig,
  type DependencyGraphRow,
  type DependencyShiftMode,
  type PageLayoutConfig,
  PROTECTED_CSV_MERGE_TYPES,
  READ_ONLY_PROPERTY_TYPES,
  type SubItemsConfig,
  type SystemTemplateId,
  type TasksDatabaseConfig,
  type TemplateRecurrence,
  computeDependencyDateShifts,
  createDefaultStatusConfig,
  createUuidV7,
  inferCsvSchema,
  isUuidV7,
  parseCsv,
  parseCsvCellForProperty,
  planCsvMerge,
  type PropertyOptionColor,
  type PropertyType,
  type SelectOption,
  SelectPropertyConfigSchema,
} from '@yesson/contracts';
import type { JSONContent } from '@yesson/editor';
import { useLocalizedToast } from '../../hooks/useLocalizedToast';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  createAutomationRule as apiCreateAutomationRule,
  deleteAutomationRule as apiDeleteAutomationRule,
  executeButtonBlock as apiExecuteButtonBlock,
  listAutomationRules as apiListAutomationRules,
  listAutomationRunLogs as apiListAutomationRunLogs,
  runDatabaseButtonProperty as apiRunDatabaseButtonProperty,
  updateAutomationRule as apiUpdateAutomationRule,
} from '../../lib/automations-api';
import { loadAllCachedDatabaseSlices, saveDatabaseSliceCache } from '../../lib/offline-cache';
import { areTestHooksEnabled } from '../../lib/test-hooks';
import {
  DEFAULT_LOCAL_WORKSPACE_ID,
  serverDatabaseRowToClient,
  type WorkspaceDataAdapter,
} from '../../lib/workspace-adapter';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientDatabaseRow,
  type ClientDatabaseTemplate,
  type ClientPropertyDef,
  type DatabasePeekPreference,
  DEFAULT_CHART_VIEW_SETTINGS,
  DEFAULT_CUSTOM_VIEW_SETTINGS,
  DEFAULT_DASHBOARD_VIEW_SETTINGS,
  DEFAULT_FEED_VIEW_SETTINGS,
  DEFAULT_FORM_VIEW_SETTINGS,
  DEFAULT_MAP_VIEW_SETTINGS,
  DEFAULT_VIEW_SETTINGS,
  getSelectOptions,
  type RowPropertyVisibility,
} from './types';
import { getCustomViewTemplate } from './views/custom-view-bridge';
import { buildDefaultDashboardWidgets } from './views/DashboardView';
import { stampClientDynamicMentions } from './hierarchy';
import {
  autoDetectTasksConfig,
  buildClientSystemTemplateInstall,
  type ClientTemplateInstallBundle,
} from './system-templates';

function extractSnippetFromBlocks(blocks: readonly JSONContent[] | undefined): string {
  if (!blocks || blocks.length === 0) return '';
  const parts: string[] = [];
  const walk = (node: JSONContent) => {
    if (typeof node.text === 'string') parts.push(node.text);
    if (Array.isArray(node.content)) {
      for (const child of node.content) walk(child);
    }
  };
  for (const b of blocks) walk(b);
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 180);
}

function makeDefaultCollection(options: {
  id?: string;
  title?: string;
  isInline?: boolean;
  initialViewType?: CollectionViewType;
  emptyRows?: boolean;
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

  const seedDemoFixtureRows = !options.emptyRows && areTestHooksEnabled();
  const rows: ClientDatabaseRow[] = seedDemoFixtureRows
    ? [
        {
          id: createUuidV7(),
          collectionId: id,
          title: 'Design system tokens',
          icon: '🎨',
          cover: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
          coverPosition: 50,
          contentSnippet: 'Audit light and dark mode palette variables across all views.',
          properties: {
            [statusPropId]: optNotStarted,
            [priorityPropId]: optHigh,
            [tagsPropId]: [tagDesign, tagFrontend],
            [pointsPropId]: 5,
            [dueDatePropId]: { start: '2026-12-20', end: '2026-12-23' },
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
          coverPosition: 50,
          contentSnippet: 'Wire TanStack Table + Virtual for smooth 100k-row scrolling.',
          properties: {
            [statusPropId]: optInProgress,
            [priorityPropId]: optHigh,
            [tagsPropId]: [tagFrontend],
            [pointsPropId]: 8,
            [dueDatePropId]: { start: '2026-12-22', end: '2026-12-26' },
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
          coverPosition: 50,
          contentSnippet: 'Connect Formula 2.0 parser & evaluator with live diagnostics.',
          properties: {
            [statusPropId]: optDone,
            [priorityPropId]: optLow,
            [tagsPropId]: [tagBackend],
            [pointsPropId]: 3,
            [dueDatePropId]: { start: '2026-12-18', end: '2026-12-20' },
            [donePropId]: true,
            [assigneePropId]: ['person-alex'],
          },
          uniqueIdNumber: 3,
          createdBy: 'person-alex',
          updatedBy: 'person-alex',
          createdAt: now,
          updatedAt: now,
        },
      ]
    : options.emptyRows
      ? []
      : [1, 2, 3].map((seq) => ({
          id: createUuidV7(),
          collectionId: id,
          title: '',
          icon: null,
          cover: null,
          coverPosition: 50,
          contentSnippet: '',
          properties: {},
          uniqueIdNumber: seq,
          createdBy: 'local-user',
          updatedBy: 'local-user',
          createdAt: now,
          updatedAt: now,
        }));

  const defaultViews: ClientCollectionView[] = [
    {
      id: createUuidV7(),
      name: 'Table',
      type: 'table',
      filter: null,
      sorts: [],
      groupBy: null,
      subGroupBy: null,
      defaultTemplateId: null,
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
      defaultTemplateId: null,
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
      defaultTemplateId: null,
      settings: {
        ...DEFAULT_VIEW_SETTINGS,
        listProperties: [statusPropId, priorityPropId, pointsPropId],
      },
    },
    {
      id: createUuidV7(),
      name: 'Gallery',
      type: 'gallery',
      filter: null,
      sorts: [],
      groupBy: null,
      subGroupBy: null,
      defaultTemplateId: null,
      settings: {
        ...DEFAULT_VIEW_SETTINGS,
        cardPreview: 'page_cover',
        cardSize: 'medium',
        fitImage: false,
        listProperties: [statusPropId, priorityPropId, pointsPropId],
      },
    },
    {
      id: createUuidV7(),
      name: 'Calendar',
      type: 'calendar',
      filter: null,
      sorts: [],
      groupBy: null,
      subGroupBy: null,
      defaultTemplateId: null,
      settings: {
        ...DEFAULT_VIEW_SETTINGS,
        calendarDatePropertyId: dueDatePropId,
        calendarMode: 'month',
        listProperties: [statusPropId, priorityPropId],
      },
    },
    {
      id: createUuidV7(),
      name: 'Timeline',
      type: 'timeline',
      filter: null,
      sorts: [],
      groupBy: null,
      subGroupBy: null,
      defaultTemplateId: null,
      settings: {
        ...DEFAULT_VIEW_SETTINGS,
        timelineDatePropertyId: dueDatePropId,
        timelineScale: 'day',
        timelineShowTable: true,
        listProperties: [statusPropId, priorityPropId],
      },
    },
  ];

  // If caller requested a specific initial view (e.g. /board view, /chart view), place it first!
  if (options.initialViewType && options.initialViewType !== 'table') {
    const reqType = options.initialViewType;
    const existingIdx = defaultViews.findIndex((v) => v.type === reqType);
    if (existingIdx > 0) {
      const [found] = defaultViews.splice(existingIdx, 1);
      if (found) defaultViews.unshift(found);
    } else if (existingIdx === -1) {
      const niceName = `${reqType.charAt(0).toUpperCase()}${reqType.slice(1)}`;
      defaultViews.unshift({
        id: createUuidV7(),
        name: niceName,
        type: reqType,
        filter: null,
        sorts: [],
        groupBy: null,
        subGroupBy: null,
        defaultTemplateId: null,
        settings: {
          ...DEFAULT_VIEW_SETTINGS,
          ...(reqType === 'chart'
            ? { chart: { ...DEFAULT_CHART_VIEW_SETTINGS, xPropertyId: statusPropId } }
            : {}),
          ...(reqType === 'feed' ? { feed: { ...DEFAULT_FEED_VIEW_SETTINGS } } : {}),
          ...(reqType === 'map' ? { map: { ...DEFAULT_MAP_VIEW_SETTINGS } } : {}),
          ...(reqType === 'form'
            ? {
                form: {
                  ...DEFAULT_FORM_VIEW_SETTINGS,
                  shareSlug: `form-${createUuidV7().slice(0, 8)}`,
                  title: options.title ?? 'Intake Form',
                  questions: [
                    {
                      id: createUuidV7(),
                      property_id: titlePropId,
                      label: 'Name',
                      required: true,
                      help_text: '',
                      hidden: false,
                      order: 0,
                    },
                    {
                      id: createUuidV7(),
                      property_id: statusPropId,
                      label: 'Status',
                      required: false,
                      help_text: '',
                      hidden: false,
                      order: 1,
                    },
                    {
                      id: createUuidV7(),
                      property_id: dueDatePropId,
                      label: 'Due Date',
                      required: false,
                      help_text: '',
                      hidden: false,
                      order: 2,
                    },
                  ],
                },
              }
            : {}),
          ...(reqType === 'dashboard'
            ? {
                dashboard: {
                  ...DEFAULT_DASHBOARD_VIEW_SETTINGS,
                  widgets: [
                    {
                      id: createUuidV7(),
                      kind: 'kpi' as const,
                      title: 'Total Items',
                      colSpan: 4,
                      rowSpan: 1,
                      kpi: {
                        aggregation: 'count' as const,
                        property_id: null,
                        filter: null,
                        accent_color: 'blue' as const,
                        prefix: '',
                        suffix: '',
                      },
                    },
                    {
                      id: createUuidV7(),
                      kind: 'chart' as const,
                      title: 'By Status',
                      colSpan: 8,
                      rowSpan: 2,
                      chart: {
                        chart_type: 'vertical_bar' as const,
                        x_property_id: statusPropId,
                        y_property_id: pointsPropId,
                        aggregation: 'count' as const,
                        group_by_property_id: null,
                        date_bucket: 'month' as const,
                        sort_by: 'x_asc' as const,
                        palette: 'colorful' as const,
                        show_legend: true,
                        show_data_labels: false,
                        omit_zero_values: false,
                        filter: null,
                      },
                    },
                    {
                      id: createUuidV7(),
                      kind: 'linked_view' as const,
                      title: `${options.title ?? 'Database'} — Live Slice`,
                      colSpan: 12,
                      rowSpan: 2,
                      linked_view: {
                        source_collection_id: null,
                        view_type: 'table' as const,
                        filter: null,
                        limit: 10,
                      },
                    },
                  ],
                },
              }
            : {}),
          ...(reqType === 'custom'
            ? {
                custom: {
                  ...DEFAULT_CUSTOM_VIEW_SETTINGS,
                  html: getCustomViewTemplate('status_matrix').html,
                  templateId: 'status_matrix' as const,
                  templateLabel: 'Status Matrix',
                  allowWrites: false,
                },
              }
            : {}),
        },
      });
    }
  }

  const sampleTemplates: ClientDatabaseTemplate[] = [
    {
      id: createUuidV7(),
      collectionId: id,
      name: 'Bug Report',
      icon: '🐛',
      cover: 'linear-gradient(135deg, #ef4444 0%, #f97316 100%)',
      defaultProperties: {
        [statusPropId]: optNotStarted,
        [priorityPropId]: optHigh,
        [tagsPropId]: [tagBackend],
        [pointsPropId]: 3,
      },
      bodyBlocks: [
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'Steps to Reproduce' }],
        },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Describe the exact steps to trigger this issue.' }],
        },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'Expected vs Actual Behavior' }],
        },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Expected: ... / Actual: ...' }],
        },
      ],
      createdAt: now,
      updatedAt: now,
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
    uniqueIdSeq: options.emptyRows ? 0 : rows.length,
    properties,
    views: defaultViews,
    rows: options.emptyRows ? [] : rows,
    templates: sampleTemplates,
    defaultTemplateId: null,
    subItemsConfig: null,
    dependenciesConfig: null,
    pageLayout: null,
    rowPropertyVisibility: {},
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
    filter: source.filter
      ? (JSON.parse(JSON.stringify(source.filter)) as ClientCollectionView['filter'])
      : null,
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
  ensureCollection: (options: {
    id: string;
    title?: string;
    isInline?: boolean;
  }) => ClientCollection;
  createCollection: (options?: {
    id?: string;
    title?: string;
    isInline?: boolean;
    initialViewType?: CollectionViewType;
    emptyRows?: boolean;
  }) => ClientCollection;
  updateCollection: (
    collectionId: string,
    patch: Partial<Pick<ClientCollection, 'title' | 'description' | 'icon' | 'isLocked'>>,
  ) => void;

  // Row CRUD
  addRow: (
    collectionId: string,
    initial?: {
      title?: string;
      icon?: string | null;
      cover?: string | null;
      contentSnippet?: string;
      initialBodyBlocks?: JSONContent[];
      properties?: Record<string, unknown>;
      templateId?: string | null;
      viewId?: string | null;
      linkedBlockId?: string | null;
      skipDefaultTemplate?: boolean;
    },
  ) => ClientDatabaseRow | null;
  updateRow: (
    collectionId: string,
    rowId: string,
    patch: {
      title?: string;
      icon?: string | null;
      cover?: string | null;
      coverPosition?: number;
      contentSnippet?: string;
      properties?: Record<string, unknown>;
    },
  ) => void;
  deleteRow: (collectionId: string, rowId: string) => void;
  deleteRows: (collectionId: string, rowIds: readonly string[]) => void;
  duplicateRow: (collectionId: string, rowId: string) => ClientDatabaseRow | null;
  reorderRows: (collectionId: string, fromRowId: string, toRowId: string) => void;
  setRowPropertyVisibility: (
    collectionId: string,
    propertyId: string,
    visibility: RowPropertyVisibility,
  ) => void;

  // Template CRUD & Instantiation (P-M03-05 + P-M06-02 Recurring)
  createTemplate: (
    collectionId: string,
    input: {
      name: string;
      icon?: string | null;
      cover?: string | null;
      defaultProperties?: Record<string, unknown>;
      bodyBlocks?: JSONContent[];
      recurrence?: TemplateRecurrence | null;
    },
  ) => ClientDatabaseTemplate | null;
  updateTemplate: (
    collectionId: string,
    templateId: string,
    patch: Partial<
      Pick<
        ClientDatabaseTemplate,
        'name' | 'icon' | 'cover' | 'defaultProperties' | 'bodyBlocks' | 'recurrence'
      >
    >,
  ) => void;
  updateTemplateRecurrence: (
    collectionId: string,
    templateId: string,
    recurrence: TemplateRecurrence | null,
  ) => void;

  // Sub-Items, Dependencies & Page Layouts (P-M06-02)
  enableSubItems: (collectionId: string) => SubItemsConfig | null;
  disableSubItems: (collectionId: string) => void;
  addSubItem: (
    collectionId: string,
    parentRowId: string,
    title?: string,
  ) => ClientDatabaseRow | null;
  enableDependencies: (
    collectionId: string,
    shiftMode?: DependencyShiftMode,
  ) => DependenciesConfig | null;
  disableDependencies: (collectionId: string) => void;
  updateDependenciesConfig: (
    collectionId: string,
    patch: Partial<Pick<DependenciesConfig, 'shift_mode' | 'date_property_id' | 'enabled'>>,
  ) => void;
  updatePageLayout: (collectionId: string, layout: PageLayoutConfig | null) => void;

  // Automations & Button Properties (P-M06-03, BUG-026)
  loadCollectionAutomations: (collectionId: string) => Promise<void>;
  refreshCollectionRows: (collectionId: string) => Promise<void>;
  addAutomationRule: (
    collectionId: string,
    input: {
      name: string;
      description?: string;
      enabled?: boolean;
      trigger: AutomationTrigger;
      actions: AutomationAction[];
    },
  ) => Promise<AutomationRule | null>;
  updateAutomationRule: (
    collectionId: string,
    ruleId: string,
    patch: Partial<
      Pick<AutomationRule, 'name' | 'description' | 'enabled' | 'trigger' | 'actions'>
    >,
  ) => Promise<AutomationRule | null>;
  deleteAutomationRule: (collectionId: string, ruleId: string) => Promise<void>;
  runButtonProperty: (
    collectionId: string,
    rowId: string,
    propertyId: string,
  ) => Promise<{
    status: 'succeeded' | 'failed';
    createdPageIds: string[];
    editedRowIds: string[];
    openPageId: string | null;
    openPagePeek: DatabasePeekPreference | null;
    openPageCollectionId: string | null;
    openPageTitle: string | null;
    message: string;
  }>;
  executeButtonBlockActions: (
    actions: readonly ButtonAction[],
    context: { pageId?: string | null; collectionId?: string | null },
  ) => Promise<{
    status: 'succeeded' | 'failed';
    createdPageIds: string[];
    editedRowIds: string[];
    openPageId: string | null;
    openPagePeek: DatabasePeekPreference | null;
    message: string;
  }>;
  executeClientButtonActions: (
    actions: readonly ButtonAction[],
    context: { collectionId?: string | null; rowId?: string | null },
  ) => {
    status: 'succeeded' | 'failed';
    createdPageIds: string[];
    editedRowIds: string[];
    openPageId: string | null;
    openPagePeek: DatabasePeekPreference | null;
    message: string;
  };
  duplicateTemplate: (collectionId: string, templateId: string) => ClientDatabaseTemplate | null;
  deleteTemplate: (collectionId: string, templateId: string) => void;
  setDefaultTemplate: (
    collectionId: string,
    templateId: string | null,
    scope?: { viewId?: string | null; linkedBlockId?: string | null },
  ) => void;
  applyTemplateToRow: (
    collectionId: string,
    rowId: string,
    templateId: string,
  ) => ClientDatabaseTemplate | null;

  // Property CRUD
  addProperty: (
    collectionId: string,
    input: {
      name: string;
      type: PropertyType;
      config?: Record<string, unknown>;
      insertAtIndex?: number;
    },
  ) => ClientPropertyDef | null;
  updateProperty: (
    collectionId: string,
    propertyId: string,
    patch: Partial<Pick<ClientPropertyDef, 'name' | 'type' | 'config' | 'isVisible'>>,
  ) => void;
  duplicateProperty: (collectionId: string, propertyId: string) => ClientPropertyDef | null;
  reorderProperties: (collectionId: string, fromIndex: number, toIndex: number) => void;
  deleteProperty: (collectionId: string, propertyId: string) => void;
  addSelectOption: (
    collectionId: string,
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => SelectOption | null;
  updateSelectOption: (
    collectionId: string,
    propertyId: string,
    optionId: string,
    patch: { name?: string; color?: PropertyOptionColor },
  ) => void;
  deleteSelectOption: (collectionId: string, propertyId: string, optionId: string) => void;
  reorderSelectOptions: (
    collectionId: string,
    propertyId: string,
    fromIndex: number,
    toIndex: number,
  ) => void;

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

  // CSV Workflows (P-M03-06)
  importCsvCollection: (input: {
    title: string;
    csv: string;
    columns?: CsvImportColumnMapping[];
    isInline?: boolean;
  }) => { collection: ClientCollection; importedRows: number; createdProperties: number } | null;
  mergeCsvIntoCollection: (
    collectionId: string,
    input: { csv: string; columnMappings?: CsvMergeColumnMapping[] },
  ) => {
    mergedRows: number;
    matchedColumns: number;
    createdProperties: number;
    skippedColumns: number;
  } | null;
  seedRowsForScaleTest: (collectionId: string, count: number) => number;
  applyRemoteDatabaseEvent: (event: DatabaseRoomEvent) => void;
  // System Templates & Home My Tasks (P-M06-04)
  enableTasksDatabase: (
    collectionId: string,
    config?: Partial<TasksDatabaseConfig>,
  ) => TasksDatabaseConfig | null;
  disableTasksDatabase: (collectionId: string) => void;
  installSystemTemplate: (
    templateId: SystemTemplateId,
    actorName?: string,
  ) => ClientTemplateInstallBundle;
  // Offline Read-Only Database View Cache (P-M10-02)
  cachedAtByCollection: Readonly<Record<string, string>>;
  cacheCollectionSlice: (
    workspaceId: string,
    collectionId: string,
    activeViewId?: string | null,
  ) => void;
  // Full-Stack Server Persistence Bridge (P-M12-02)
  activeWorkspaceId: string;
  isServerConnected: boolean;
  setServerSyncContext: (
    ctx: { workspaceId: string; adapter: WorkspaceDataAdapter } | null,
  ) => void;
  hydrateServerCollections: (
    serverCollections: readonly ClientCollection[],
    options?: { replaceWorkspace?: boolean },
  ) => void;
  upsertServerCollection: (collection: ClientCollection) => void;
  registerPendingCollection: (collectionId: string, promise: Promise<unknown>) => void;
}

const DatabaseStoreContext = createContext<DatabaseStoreContextValue | null>(null);

export function DatabaseStoreProvider({ children }: { children: ReactNode }) {
  const { pushToast } = useLocalizedToast();
  const pushToastRef = useRef(pushToast);
  pushToastRef.current = pushToast;

  const notifyMutationError = (err: unknown, fallback: string) => {
    const msg =
      err instanceof Error && err.message.trim().length > 0
        ? `${fallback}: ${err.message}`
        : fallback;
    pushToastRef.current({ message: msg });
  };

  const [collections, setCollections] = useState<Record<string, ClientCollection>>(() => {
    const sample = makeDefaultCollection({
      id: 'col-tasks-demo',
      title: 'Product Tasks',
      isInline: false,
    });
    return { [sample.id]: sample };
  });
  const collectionsRef = useRef(collections);
  collectionsRef.current = collections;
  const cachedAtRef = useRef<Record<string, string>>({});
  const [cachedAtByCollection, setCachedAtByCollection] = useState<Record<string, string>>({});
  const syncCtxRef = useRef<{ workspaceId: string; adapter: WorkspaceDataAdapter } | null>(null);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(DEFAULT_LOCAL_WORKSPACE_ID);
  const [isServerConnected, setIsServerConnected] = useState<boolean>(false);
  const pendingRowsRef = useRef<Map<string, Promise<string | null>>>(new Map());
  const pendingCollectionsRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const resolvedRowIdsRef = useRef<Map<string, string>>(new Map());
  const inFlightRowPatchesRef = useRef<
    Map<string, { title?: string; properties?: Record<string, unknown> }>
  >(new Map());
  const pendingPropertiesRef = useRef<Map<string, Promise<string | null>>>(new Map());
  const resolvedPropertyIdsRef = useRef<Map<string, string>>(new Map());
  const pendingPropertyUpdatesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const inFlightPropertyPatchesRef = useRef<
    Map<string, { name?: string; config?: Record<string, unknown>; isVisible?: boolean }>
  >(new Map());

  const setServerSyncContext = useCallback(
    (ctx: { workspaceId: string; adapter: WorkspaceDataAdapter } | null) => {
      syncCtxRef.current = ctx;
      setActiveWorkspaceId(ctx?.workspaceId ?? DEFAULT_LOCAL_WORKSPACE_ID);
      setIsServerConnected(ctx?.adapter.mode === 'server-api');
    },
    [],
  );

  const hydrateServerCollections = useCallback(
    (
      serverCollections: readonly ClientCollection[],
      options: { replaceWorkspace?: boolean } = {},
    ) => {
      setCollections((prev) => {
        const next: Record<string, ClientCollection> = options.replaceWorkspace ? {} : { ...prev };
        if (options.replaceWorkspace && prev['col-tasks-demo']) {
          // Keep demo collection only if no server collections exist and in local mode
          if (syncCtxRef.current?.adapter.mode !== 'server-api') {
            next['col-tasks-demo'] = prev['col-tasks-demo'];
          }
        }
        for (const col of serverCollections) {
          next[col.id] = col;
        }
        return next;
      });
    },
    [],
  );

  const upsertServerCollection = useCallback((collection: ClientCollection) => {
    setCollections((prev) => ({ ...prev, [collection.id]: collection }));
  }, []);

  const registerPendingCollection = useCallback(
    (collectionId: string, promise: Promise<unknown>) => {
      const tracked = promise
        .catch(() => undefined)
        .finally(() => {
          pendingCollectionsRef.current.delete(collectionId);
        });
      pendingCollectionsRef.current.set(collectionId, tracked);
    },
    [],
  );

  // Hydrate recently viewed database view slices from IndexedDB for instant offline cold-boot browsing
  useEffect(() => {
    let cancelled = false;
    void loadAllCachedDatabaseSlices().then((slices) => {
      if (cancelled || slices.length === 0) return;
      setCollections((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const slice of slices) {
          if (slice.collection && slice.collectionId && !next[slice.collectionId]) {
            next[slice.collectionId] = slice.collection;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      setCachedAtByCollection((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const slice of slices) {
          if (!next[slice.collectionId]) {
            next[slice.collectionId] = slice.cachedAt;
            cachedAtRef.current[slice.collectionId] = slice.cachedAt;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const cacheCollectionSlice = useCallback(
    (workspaceId: string, collectionId: string, activeViewId: string | null = null) => {
      const col = collectionsRef.current[collectionId];
      if (!col) return;
      const targetWsId =
        workspaceId || syncCtxRef.current?.workspaceId || DEFAULT_LOCAL_WORKSPACE_ID;
      void saveDatabaseSliceCache(targetWsId, col, activeViewId).then((saved) => {
        const hadTimestamp = Boolean(cachedAtRef.current[collectionId]);
        cachedAtRef.current[collectionId] = saved.cachedAt;
        // Only trigger React state once per collection so periodic cache refreshes never re-render views
        if (!hadTimestamp) {
          setCachedAtByCollection((prev) =>
            prev[collectionId] ? prev : { ...prev, [collectionId]: saved.cachedAt },
          );
        }
      });
    },
    [],
  );

  const getCollection = useCallback(
    (collectionId: string) => collections[collectionId],
    [collections],
  );

  const createCollection = useCallback(
    (
      options: {
        id?: string;
        title?: string;
        isInline?: boolean;
        initialViewType?: CollectionViewType;
        emptyRows?: boolean;
      } = {},
    ) => {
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
      const sync = syncCtxRef.current;
      if (sync?.adapter.mode === 'server-api' && isUuidV7(collectionId)) {
        void sync.adapter
          .updateCollection(collectionId, {
            workspaceId: sync.workspaceId,
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.description !== undefined ? { description: patch.description } : {}),
            ...(patch.isLocked !== undefined ? { isLocked: patch.isLocked } : {}),
          })
          .catch(() => {
            // Keep optimistic local + IndexedDB state when temporarily offline
          });
      }
    },
    [],
  );

  const addRow = useCallback(
    (
      collectionId: string,
      initial?: {
        title?: string;
        icon?: string | null;
        cover?: string | null;
        contentSnippet?: string;
        initialBodyBlocks?: JSONContent[];
        properties?: Record<string, unknown>;
        templateId?: string | null;
        viewId?: string | null;
        linkedBlockId?: string | null;
        skipDefaultTemplate?: boolean;
      },
    ): ClientDatabaseRow | null => {
      const col = collectionsRef.current[collectionId];
      if (!col) return null;

      // Resolve template: explicit -> view default -> collection default
      let resolvedTemplate: ClientDatabaseTemplate | null = null;
      if (initial?.templateId) {
        resolvedTemplate = col.templates.find((t) => t.id === initial.templateId) ?? null;
      } else if (!initial?.skipDefaultTemplate) {
        let viewDefaultId: string | null = null;
        if (initial?.viewId) {
          const viewList = initial.linkedBlockId
            ? (col.linkedViews[initial.linkedBlockId] ?? col.views)
            : col.views;
          viewDefaultId = viewList.find((v) => v.id === initial.viewId)?.defaultTemplateId ?? null;
        }
        const defaultId = viewDefaultId ?? col.defaultTemplateId;
        if (defaultId) {
          resolvedTemplate = col.templates.find((t) => t.id === defaultId) ?? null;
        }
      }

      const nextSeq = col.uniqueIdSeq + 1;
      const now = new Date().toISOString();
      const stampedTemplate = resolvedTemplate
        ? stampClientDynamicMentions({
            title: resolvedTemplate.name,
            properties: resolvedTemplate.defaultProperties,
            bodyBlocks: resolvedTemplate.bodyBlocks,
            propertyDefs: col.properties,
            ...(resolvedTemplate.recurrence?.timezone
              ? { timezone: resolvedTemplate.recurrence.timezone }
              : {}),
          })
        : null;
      const bodyBlocks =
        initial?.initialBodyBlocks && initial.initialBodyBlocks.length > 0
          ? initial.initialBodyBlocks
          : stampedTemplate?.bodyBlocks;
      const row: ClientDatabaseRow = {
        id: createUuidV7(),
        collectionId,
        title:
          initial?.title !== undefined && initial.title !== ''
            ? initial.title
            : stampedTemplate
              ? stampedTemplate.title
              : (initial?.title ?? ''),
        icon: initial?.icon !== undefined ? initial.icon : (resolvedTemplate?.icon ?? null),
        cover: initial?.cover !== undefined ? initial.cover : (resolvedTemplate?.cover ?? null),
        coverPosition: 50,
        contentSnippet:
          initial?.contentSnippet !== undefined
            ? initial.contentSnippet
            : extractSnippetFromBlocks(bodyBlocks),
        properties: {
          ...(stampedTemplate?.properties ?? {}),
          ...(initial?.properties ?? {}),
        },
        ...(bodyBlocks && bodyBlocks.length > 0 ? { initialBodyBlocks: bodyBlocks } : {}),
        uniqueIdNumber: nextSeq,
        createdBy: 'person-alex',
        updatedBy: 'person-alex',
        createdAt: now,
        updatedAt: now,
      };

      setCollections((prev) => {
        const current = prev[collectionId];
        if (!current) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...current,
            uniqueIdSeq: Math.max(current.uniqueIdSeq + 1, nextSeq),
            rows: [...current.rows, row],
          },
        };
      });

      const sync = syncCtxRef.current;
      if (sync?.adapter.mode === 'server-api' && isUuidV7(collectionId)) {
        const stableRowId = row.id;
        const pendingCol = pendingCollectionsRef.current.get(collectionId) ?? Promise.resolve();
        const persistPromise = pendingCol
          .then(() =>
            sync.adapter.createDatabaseRow(collectionId, {
              id: stableRowId,
              workspaceId: sync.workspaceId,
              title: row.title,
              properties: row.properties,
            }),
          )
          .then((serverRow) => {
            resolvedRowIdsRef.current.set(stableRowId, serverRow.id);
            const queuedPatch = inFlightRowPatchesRef.current.get(stableRowId);
            inFlightRowPatchesRef.current.delete(stableRowId);
            if (queuedPatch) {
              const fallbackRow = serverDatabaseRowToClient(serverRow, row.uniqueIdNumber);
              void sync.adapter
                .updateDatabaseRow(collectionId, serverRow.id, {
                  workspaceId: sync.workspaceId,
                  ...(queuedPatch.title !== undefined ? { title: queuedPatch.title } : {}),
                  ...(queuedPatch.properties !== undefined
                    ? { properties: queuedPatch.properties }
                    : {}),
                })
                .catch((err: unknown) => {
                  setCollections((prev) => {
                    const current = prev[collectionId];
                    if (!current) return prev;
                    return {
                      ...prev,
                      [collectionId]: {
                        ...current,
                        rows: current.rows.map((r) =>
                          r.id === stableRowId || r.id === serverRow.id ? fallbackRow : r,
                        ),
                      },
                    };
                  });
                  notifyMutationError(err, 'Failed to save database row');
                });
            }
            return serverRow.id;
          })
          .catch((err: unknown) => {
            inFlightRowPatchesRef.current.delete(stableRowId);
            setCollections((prev) => {
              const current = prev[collectionId];
              if (!current) return prev;
              return {
                ...prev,
                [collectionId]: {
                  ...current,
                  rows: current.rows.filter((r) => r.id !== stableRowId),
                },
              };
            });
            notifyMutationError(err, 'Failed to create database row');
            return null;
          })
          .finally(() => {
            pendingRowsRef.current.delete(stableRowId);
          });
        pendingRowsRef.current.set(stableRowId, persistPromise);
      }

      return row;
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
        coverPosition?: number;
        contentSnippet?: string;
        properties?: Record<string, unknown>;
      },
    ) => {
      const prevCollection = collectionsRef.current[collectionId] ?? null;
      const prevRowsSnapshot = prevCollection?.rows ?? null;

      // Emit structured propertyDiff event for Notion-style Updates stream (zero overhead on scroll/render)
      if (patch.properties && prevCollection && typeof window !== 'undefined') {
        const existingRow = prevCollection.rows.find((r) => r.id === rowId);
        if (existingRow) {
          const resolveDisplayValue = (
            prop: ClientPropertyDef,
            rawVal: unknown,
          ): { text: string; color?: string } => {
            if (rawVal === null || rawVal === undefined || rawVal === '') {
              return { text: 'Empty' };
            }
            if (prop.type === 'select' || prop.type === 'status') {
              const cfg = prop.config as {
                options?: ReadonlyArray<{ id: string; name: string; color?: string }>;
              };
              const valStr = String(rawVal);
              const opt = cfg.options?.find((o) => o.id === valStr || o.name === valStr);
              if (opt) {
                return opt.color ? { text: opt.name, color: opt.color } : { text: opt.name };
              }
              return { text: valStr };
            }
            if (prop.type === 'multi_select' && Array.isArray(rawVal)) {
              const cfg = prop.config as {
                options?: ReadonlyArray<{ id: string; name: string; color?: string }>;
              };
              const labels: string[] = [];
              let firstColor: string | undefined;
              for (const id of rawVal) {
                const s = String(id);
                const opt = cfg.options?.find((o) => o.id === s || o.name === s);
                labels.push(opt ? opt.name : s);
                if (!firstColor && opt?.color) firstColor = opt.color;
              }
              const joined = labels.join(', ') || 'Empty';
              return firstColor ? { text: joined, color: firstColor } : { text: joined };
            }
            if (prop.type === 'checkbox') {
              return { text: rawVal ? 'Checked' : 'Unchecked', color: rawVal ? 'green' : 'gray' };
            }
            if (typeof rawVal === 'string' || typeof rawVal === 'number') {
              return { text: String(rawVal) };
            }
            if (typeof rawVal === 'object' && 'start' in rawVal) {
              const d = rawVal as { start?: unknown; end?: unknown };
              const start = typeof d.start === 'string' ? d.start : '';
              const end = typeof d.end === 'string' && d.end !== start ? ` -> ${d.end}` : '';
              return { text: start ? `${start}${end}` : 'Empty' };
            }
            return { text: JSON.stringify(rawVal) };
          };

          for (const [propId, nextRaw] of Object.entries(patch.properties)) {
            const propDef = prevCollection.properties.find((p) => p.id === propId);
            if (!propDef) continue;
            const prevRaw = existingRow.properties[propId];
            if (JSON.stringify(prevRaw) === JSON.stringify(nextRaw)) continue;
            const beforeInfo = resolveDisplayValue(propDef, prevRaw);
            const afterInfo = resolveDisplayValue(propDef, nextRaw);
            if (beforeInfo.text === afterInfo.text) continue;
            window.dispatchEvent(
              new CustomEvent('yesson:db-property-updated', {
                detail: {
                  collectionId,
                  rowId,
                  rowTitle: patch.title ?? existingRow.title ?? 'Untitled',
                  rowIcon: patch.icon ?? existingRow.icon ?? undefined,
                  propertyName: propDef.name,
                  before: beforeInfo.text,
                  after: afterInfo.text,
                  beforeColor: beforeInfo.color,
                  afterColor: afterInfo.color,
                },
              }),
            );
          }
        }
      }

      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col) return prev;
        const targetRow = col.rows.find((r) => r.id === rowId);
        if (!targetRow) return prev;

        const now = new Date().toISOString();
        const prevProps = targetRow.properties;
        const nextProps = patch.properties ? { ...prevProps, ...patch.properties } : prevProps;

        let updatedRows = col.rows.map((r) => {
          if (r.id !== rowId) return r;
          return {
            ...r,
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
            ...(patch.cover !== undefined ? { cover: patch.cover } : {}),
            ...(patch.coverPosition !== undefined
              ? { coverPosition: Math.max(0, Math.min(100, patch.coverPosition)) }
              : {}),
            ...(patch.contentSnippet !== undefined ? { contentSnippet: patch.contentSnippet } : {}),
            properties: nextProps,
            updatedAt: now,
          };
        });

        // Keep paired 2-way self-relations (Sub-Items & Dependencies) in sync
        if (patch.properties) {
          for (const [propId, rawVal] of Object.entries(patch.properties)) {
            const propDef = col.properties.find((p) => p.id === propId);
            if (!propDef || propDef.type !== 'relation') continue;
            const cfg = propDef.config as {
              target_collection_id?: string;
              relation_type?: string;
              synced_property_id?: string;
            };
            if (
              cfg.relation_type === 'dual_property' &&
              cfg.target_collection_id === collectionId &&
              cfg.synced_property_id
            ) {
              const reversePropId = cfg.synced_property_id;
              const prevIds = new Set(
                Array.isArray(prevProps[propId])
                  ? (prevProps[propId] as unknown[]).filter(
                      (x): x is string => typeof x === 'string',
                    )
                  : [],
              );
              const nextIds = new Set(
                Array.isArray(rawVal)
                  ? (rawVal as unknown[]).filter((x): x is string => typeof x === 'string')
                  : [],
              );
              updatedRows = updatedRows.map((r) => {
                if (r.id === rowId) return r;
                const currentRev = Array.isArray(r.properties[reversePropId])
                  ? (r.properties[reversePropId] as unknown[]).filter(
                      (x): x is string => typeof x === 'string',
                    )
                  : [];
                if (nextIds.has(r.id) && !currentRev.includes(rowId)) {
                  return {
                    ...r,
                    properties: { ...r.properties, [reversePropId]: [...currentRev, rowId] },
                    updatedAt: now,
                  };
                }
                if (prevIds.has(r.id) && !nextIds.has(r.id) && currentRev.includes(rowId)) {
                  return {
                    ...r,
                    properties: {
                      ...r.properties,
                      [reversePropId]: currentRev.filter((x) => x !== rowId),
                    },
                    updatedAt: now,
                  };
                }
                return r;
              });
            }
          }
        }

        // Auto-shift downstream Blocking -> Blocked by rows when dependency date changes
        const depCfg = col.dependenciesConfig;
        if (
          depCfg?.enabled &&
          depCfg.date_property_id &&
          depCfg.shift_mode !== 'do_not_shift' &&
          patch.properties &&
          depCfg.date_property_id in patch.properties
        ) {
          const datePropId = depCfg.date_property_id;
          const blockingPropId = depCfg.blocking_property_id;
          const extractRange = (val: unknown): { start: string; end?: string | null } | null => {
            if (typeof val === 'string' && val.trim()) {
              return { start: val.slice(0, 10), end: val.slice(0, 10) };
            }
            if (val && typeof val === 'object' && 'start' in val) {
              const obj = val as { start?: unknown; end?: unknown };
              if (typeof obj.start === 'string' && obj.start.trim()) {
                return {
                  start: obj.start.slice(0, 10),
                  end:
                    typeof obj.end === 'string' && obj.end.trim()
                      ? obj.end.slice(0, 10)
                      : obj.start.slice(0, 10),
                };
              }
            }
            return null;
          };

          const graphRows: DependencyGraphRow[] = updatedRows.map((r) => ({
            id: r.id,
            dateRange: extractRange(r.properties[datePropId]),
            blockingIds: Array.isArray(r.properties[blockingPropId])
              ? (r.properties[blockingPropId] as unknown[]).filter(
                  (x): x is string => typeof x === 'string',
                )
              : [],
          }));

          const shifts = computeDependencyDateShifts({
            changedRowId: rowId,
            previousRange: extractRange(prevProps[datePropId]),
            nextRange: extractRange(nextProps[datePropId]),
            shiftMode: depCfg.shift_mode,
            rows: graphRows,
          });

          if (shifts.length > 0) {
            const shiftMap = new Map(shifts.map((s) => [s.row_id, s]));
            updatedRows = updatedRows.map((r) => {
              const shift = shiftMap.get(r.id);
              if (!shift) return r;
              const existingDate = r.properties[datePropId];
              const base =
                existingDate && typeof existingDate === 'object' && !Array.isArray(existingDate)
                  ? { ...(existingDate as Record<string, unknown>) }
                  : {};
              return {
                ...r,
                properties: {
                  ...r.properties,
                  [datePropId]: { ...base, start: shift.next_start, end: shift.next_end },
                },
                updatedAt: now,
              };
            });
          }
        }

        return {
          ...prev,
          [collectionId]: {
            ...col,
            rows: updatedRows,
          },
        };
      });

      const sync = syncCtxRef.current;
      if (
        sync?.adapter.mode === 'server-api' &&
        isUuidV7(collectionId) &&
        (patch.title !== undefined || patch.properties !== undefined)
      ) {
        const pending = pendingRowsRef.current.get(rowId);
        if (pending) {
          const existing = inFlightRowPatchesRef.current.get(rowId) ?? {};
          inFlightRowPatchesRef.current.set(rowId, {
            ...(existing.title !== undefined ? { title: existing.title } : {}),
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(existing.properties || patch.properties
              ? { properties: { ...(existing.properties ?? {}), ...(patch.properties ?? {}) } }
              : {}),
          });
        } else {
          const serverRowId = resolvedRowIdsRef.current.get(rowId) ?? rowId;
          if (isUuidV7(serverRowId)) {
            void sync.adapter
              .updateDatabaseRow(collectionId, serverRowId, {
                workspaceId: sync.workspaceId,
                ...(patch.title !== undefined ? { title: patch.title } : {}),
                ...(patch.properties !== undefined ? { properties: patch.properties } : {}),
              })
              .catch((err: unknown) => {
                if (prevRowsSnapshot) {
                  setCollections((prev) => {
                    const current = prev[collectionId];
                    if (!current) return prev;
                    return {
                      ...prev,
                      [collectionId]: {
                        ...current,
                        rows: prevRowsSnapshot,
                      },
                    };
                  });
                }
                notifyMutationError(err, 'Failed to save database row');
              });
          }
        }
      }
    },
    [],
  );

  const deleteRow = useCallback((collectionId: string, rowId: string) => {
    const prevCol = collectionsRef.current[collectionId];
    const removedIdx = prevCol ? prevCol.rows.findIndex((r) => r.id === rowId) : -1;
    const removedRow = removedIdx >= 0 && prevCol ? prevCol.rows[removedIdx] : undefined;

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
    const sync = syncCtxRef.current;
    if (sync?.adapter.mode === 'server-api' && isUuidV7(collectionId)) {
      const pending = pendingRowsRef.current.get(rowId);
      const runDelete = (targetId: string | null) => {
        const resolved = targetId ?? resolvedRowIdsRef.current.get(rowId) ?? rowId;
        if (isUuidV7(resolved)) {
          void sync.adapter
            .deleteDatabaseRow(sync.workspaceId, collectionId, resolved)
            .catch((err: unknown) => {
              if (removedRow) {
                setCollections((prev) => {
                  const current = prev[collectionId];
                  if (!current || current.rows.some((r) => r.id === removedRow.id)) return prev;
                  const nextRows = [...current.rows];
                  const insertAt = Math.max(0, Math.min(removedIdx, nextRows.length));
                  nextRows.splice(insertAt, 0, removedRow);
                  return {
                    ...prev,
                    [collectionId]: { ...current, rows: nextRows },
                  };
                });
              }
              notifyMutationError(err, 'Failed to delete database row');
            });
        }
      };
      if (pending) {
        void pending.then(runDelete);
      } else {
        runDelete(null);
      }
    }
  }, []);

  const deleteRows = useCallback((collectionId: string, rowIds: readonly string[]) => {
    if (rowIds.length === 0) return;
    const idSet = new Set(rowIds);
    const prevCol = collectionsRef.current[collectionId];
    const removedRowsById = new Map<string, ClientDatabaseRow>();
    if (prevCol) {
      for (const r of prevCol.rows) {
        if (idSet.has(r.id)) removedRowsById.set(r.id, r);
      }
    }

    setCollections((prev) => {
      const col = prev[collectionId];
      if (!col) return prev;
      return {
        ...prev,
        [collectionId]: {
          ...col,
          rows: col.rows.filter((r) => !idSet.has(r.id)),
        },
      };
    });
    const sync = syncCtxRef.current;
    if (sync?.adapter.mode === 'server-api' && isUuidV7(collectionId)) {
      for (const rowId of rowIds) {
        const resolved = resolvedRowIdsRef.current.get(rowId) ?? rowId;
        if (isUuidV7(resolved)) {
          void sync.adapter
            .deleteDatabaseRow(sync.workspaceId, collectionId, resolved)
            .catch((err: unknown) => {
              const restored = removedRowsById.get(rowId);
              if (restored) {
                setCollections((prev) => {
                  const current = prev[collectionId];
                  if (!current || current.rows.some((r) => r.id === restored.id)) return prev;
                  return {
                    ...prev,
                    [collectionId]: { ...current, rows: [...current.rows, restored] },
                  };
                });
              }
              notifyMutationError(err, 'Failed to delete database row');
            });
        }
      }
    }
  }, []);

  const duplicateRow = useCallback(
    (collectionId: string, rowId: string): ClientDatabaseRow | null => {
      const col = collectionsRef.current[collectionId];
      if (!col) return null;
      const source = col.rows.find((r) => r.id === rowId);
      if (!source) return null;
      const now = new Date().toISOString();
      const nextSeq = col.uniqueIdSeq + 1;
      const clone: ClientDatabaseRow = {
        ...source,
        id: createUuidV7(),
        title: source.title ? `${source.title} (copy)` : 'Untitled (copy)',
        properties: JSON.parse(JSON.stringify(source.properties)) as Record<string, unknown>,
        ...(source.initialBodyBlocks
          ? {
              initialBodyBlocks: JSON.parse(
                JSON.stringify(source.initialBodyBlocks),
              ) as JSONContent[],
            }
          : {}),
        uniqueIdNumber: nextSeq,
        createdAt: now,
        updatedAt: now,
      };
      setCollections((prev) => {
        const current = prev[collectionId];
        if (!current) return prev;
        const idx = current.rows.findIndex((r) => r.id === rowId);
        const nextRows = [...current.rows];
        nextRows.splice(idx >= 0 ? idx + 1 : nextRows.length, 0, clone);
        return {
          ...prev,
          [collectionId]: {
            ...current,
            uniqueIdSeq: Math.max(current.uniqueIdSeq + 1, nextSeq),
            rows: nextRows,
          },
        };
      });
      return clone;
    },
    [],
  );

  const reorderRows = useCallback((collectionId: string, fromRowId: string, toRowId: string) => {
    if (fromRowId === toRowId) return;
    setCollections((prev) => {
      const col = prev[collectionId];
      if (!col) return prev;
      const fromIdx = col.rows.findIndex((r) => r.id === fromRowId);
      const toIdx = col.rows.findIndex((r) => r.id === toRowId);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return prev;
      const nextRows = [...col.rows];
      const [moved] = nextRows.splice(fromIdx, 1);
      if (!moved) return prev;
      nextRows.splice(toIdx, 0, moved);
      return {
        ...prev,
        [collectionId]: {
          ...col,
          rows: nextRows,
        },
      };
    });
  }, []);

  const setRowPropertyVisibility = useCallback(
    (collectionId: string, propertyId: string, visibility: RowPropertyVisibility) => {
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...col,
            rowPropertyVisibility: {
              ...col.rowPropertyVisibility,
              [propertyId]: visibility,
            },
          },
        };
      });
    },
    [],
  );

  const createTemplate = useCallback(
    (
      collectionId: string,
      input: {
        name: string;
        icon?: string | null;
        cover?: string | null;
        defaultProperties?: Record<string, unknown>;
        bodyBlocks?: JSONContent[];
        recurrence?: TemplateRecurrence | null;
      },
    ): ClientDatabaseTemplate | null => {
      const col = collectionsRef.current[collectionId];
      if (!col || col.isLocked) return null;
      const now = new Date().toISOString();
      const tmpl: ClientDatabaseTemplate = {
        id: createUuidV7(),
        collectionId,
        name: input.name.trim() || 'Untitled Template',
        icon: input.icon ?? '📋',
        cover: input.cover ?? null,
        defaultProperties: { ...(input.defaultProperties ?? {}) },
        bodyBlocks: input.bodyBlocks ? [...input.bodyBlocks] : [],
        recurrence: input.recurrence ?? null,
        createdAt: now,
        updatedAt: now,
      };
      setCollections((prev) => {
        const current = prev[collectionId];
        if (!current || current.isLocked) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...current,
            templates: [...current.templates, tmpl],
          },
        };
      });
      return tmpl;
    },
    [],
  );

  const updateTemplate = useCallback(
    (
      collectionId: string,
      templateId: string,
      patch: Partial<
        Pick<
          ClientDatabaseTemplate,
          'name' | 'icon' | 'cover' | 'defaultProperties' | 'bodyBlocks' | 'recurrence'
        >
      >,
    ) => {
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col || col.isLocked) return prev;
        const now = new Date().toISOString();
        return {
          ...prev,
          [collectionId]: {
            ...col,
            templates: col.templates.map((t) =>
              t.id === templateId ? { ...t, ...patch, updatedAt: now } : t,
            ),
          },
        };
      });
    },
    [],
  );

  const duplicateTemplate = useCallback(
    (collectionId: string, templateId: string): ClientDatabaseTemplate | null => {
      const col = collectionsRef.current[collectionId];
      const src = col?.templates.find((t) => t.id === templateId);
      if (!col || !src) return null;
      const now = new Date().toISOString();
      const copy: ClientDatabaseTemplate = {
        ...src,
        id: createUuidV7(),
        name: `${src.name} (Copy)`,
        defaultProperties: { ...src.defaultProperties },
        bodyBlocks: JSON.parse(JSON.stringify(src.bodyBlocks)) as JSONContent[],
        createdAt: now,
        updatedAt: now,
      };
      setCollections((prev) => {
        const current = prev[collectionId];
        if (!current) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...current,
            templates: [...current.templates, copy],
          },
        };
      });
      return copy;
    },
    [],
  );

  const deleteTemplate = useCallback((collectionId: string, templateId: string) => {
    setCollections((prev) => {
      const col = prev[collectionId];
      if (!col) return prev;
      const nextViews = col.views.map((v) =>
        v.defaultTemplateId === templateId ? { ...v, defaultTemplateId: null } : v,
      );
      const nextLinkedViews: Record<string, ClientCollectionView[]> = {};
      for (const [k, list] of Object.entries(col.linkedViews)) {
        nextLinkedViews[k] = list.map((v) =>
          v.defaultTemplateId === templateId ? { ...v, defaultTemplateId: null } : v,
        );
      }
      return {
        ...prev,
        [collectionId]: {
          ...col,
          defaultTemplateId: col.defaultTemplateId === templateId ? null : col.defaultTemplateId,
          views: nextViews,
          linkedViews: nextLinkedViews,
          templates: col.templates.filter((t) => t.id !== templateId),
        },
      };
    });
  }, []);

  const setDefaultTemplate = useCallback(
    (
      collectionId: string,
      templateId: string | null,
      scope?: { viewId?: string | null; linkedBlockId?: string | null },
    ) => {
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col) return prev;
        if (scope?.viewId) {
          if (scope.linkedBlockId) {
            const base =
              col.linkedViews[scope.linkedBlockId] ??
              col.views.map((v) => cloneViewForLinkedBlock(v));
            return {
              ...prev,
              [collectionId]: {
                ...col,
                linkedViews: {
                  ...col.linkedViews,
                  [scope.linkedBlockId]: base.map((v) =>
                    v.id === scope.viewId ? { ...v, defaultTemplateId: templateId } : v,
                  ),
                },
              },
            };
          }
          return {
            ...prev,
            [collectionId]: {
              ...col,
              views: col.views.map((v) =>
                v.id === scope.viewId ? { ...v, defaultTemplateId: templateId } : v,
              ),
            },
          };
        }
        return {
          ...prev,
          [collectionId]: {
            ...col,
            defaultTemplateId: templateId,
          },
        };
      });
    },
    [],
  );

  const applyTemplateToRow = useCallback(
    (collectionId: string, rowId: string, templateId: string): ClientDatabaseTemplate | null => {
      const col = collectionsRef.current[collectionId];
      const tmpl = col?.templates.find((t) => t.id === templateId) ?? null;
      if (!col || !tmpl) return null;
      const now = new Date().toISOString();
      const stamped = stampClientDynamicMentions({
        title: tmpl.name,
        properties: tmpl.defaultProperties,
        bodyBlocks: tmpl.bodyBlocks,
        propertyDefs: col.properties,
        ...(tmpl.recurrence?.timezone ? { timezone: tmpl.recurrence.timezone } : {}),
      });
      const snippet = extractSnippetFromBlocks(stamped.bodyBlocks);
      setCollections((prev) => {
        const current = prev[collectionId];
        if (!current) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...current,
            rows: current.rows.map((r) => {
              if (r.id !== rowId) return r;
              return {
                ...r,
                title: r.title || stamped.title,
                icon: r.icon ?? tmpl.icon,
                cover: r.cover ?? tmpl.cover,
                contentSnippet: r.contentSnippet || snippet,
                properties: { ...r.properties, ...stamped.properties },
                initialBodyBlocks: stamped.bodyBlocks,
                updatedAt: now,
              };
            }),
          },
        };
      });
      return tmpl;
    },
    [],
  );

  const addProperty = useCallback(
    (
      collectionId: string,
      input: {
        name: string;
        type: PropertyType;
        config?: Record<string, unknown>;
        insertAtIndex?: number;
      },
    ): ClientPropertyDef | null => {
      const existingCol = collectionsRef.current[collectionId];
      if (!existingCol || existingCol.isLocked) return null;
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
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col || col.isLocked) return prev;
        const nextProps = [...col.properties];
        if (
          typeof input.insertAtIndex === 'number' &&
          input.insertAtIndex >= 1 &&
          input.insertAtIndex <= nextProps.length
        ) {
          nextProps.splice(input.insertAtIndex, 0, prop);
        } else {
          nextProps.push(prop);
        }
        return {
          ...prev,
          [collectionId]: {
            ...col,
            properties: nextProps,
          },
        };
      });

      const sync = syncCtxRef.current;
      if (
        sync?.adapter.mode === 'server-api' &&
        isUuidV7(sync.workspaceId) &&
        isUuidV7(collectionId)
      ) {
        const pendingCol = pendingCollectionsRef.current.get(collectionId) ?? Promise.resolve();
        const createPromise = pendingCol
          .catch(() => undefined)
          .then(() =>
            sync.adapter.addDatabaseProperty(collectionId, {
              workspaceId: sync.workspaceId,
              name: prop.name,
              type: prop.type,
              config: prop.config,
            }),
          )
          .then(async (serverProp) => {
            resolvedPropertyIdsRef.current.set(prop.id, serverProp.id);
            const buffered = inFlightPropertyPatchesRef.current.get(prop.id);
            if (buffered) {
              inFlightPropertyPatchesRef.current.delete(prop.id);
              await sync.adapter.updateDatabaseProperty(collectionId, serverProp.id, {
                workspaceId: sync.workspaceId,
                ...(buffered.name !== undefined ? { name: buffered.name } : {}),
                ...(buffered.config !== undefined ? { config: buffered.config } : {}),
                ...(buffered.isVisible !== undefined ? { isVisible: buffered.isVisible } : {}),
              });
            }
            return serverProp.id;
          })
          .catch(() => null)
          .finally(() => {
            pendingPropertiesRef.current.delete(prop.id);
          });
        pendingPropertiesRef.current.set(prop.id, createPromise);
      }

      return prop;
    },
    [],
  );

  const updateProperty = useCallback(
    (
      collectionId: string,
      propertyId: string,
      patch: Partial<Pick<ClientPropertyDef, 'name' | 'type' | 'config' | 'isVisible'>>,
    ) => {
      const existingCol = collectionsRef.current[collectionId];
      const existingTarget = existingCol?.properties.find((p) => p.id === propertyId);
      const willChangeType = Boolean(
        existingTarget &&
        patch.type &&
        !existingTarget.isPrimary &&
        patch.type !== existingTarget.type,
      );
      const mergedConfig = existingTarget
        ? patch.config
          ? { ...existingTarget.config, ...patch.config }
          : { ...existingTarget.config }
        : patch.config;

      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col || col.isLocked) return prev;
        const target = col.properties.find((p) => p.id === propertyId);
        if (!target) return prev;
        const nextType = patch.type && !target.isPrimary ? patch.type : target.type;
        const typeChanged = nextType !== target.type;

        let nextConfig = patch.config
          ? { ...target.config, ...patch.config }
          : { ...target.config };
        if (typeChanged) {
          if (nextType === 'status' && !nextConfig['groups']) {
            const defaults = createDefaultStatusConfig();
            const existingOpts = getSelectOptions(target);
            nextConfig = {
              ...defaults,
              options: existingOpts.length > 0 ? existingOpts : defaults.options,
            } as unknown as Record<string, unknown>;
          } else if (
            (nextType === 'select' || nextType === 'multi_select') &&
            !nextConfig['options']
          ) {
            nextConfig = { options: getSelectOptions(target) };
          } else if (nextType === 'number' && !nextConfig['format']) {
            nextConfig = { format: 'number', display: 'plain' };
          } else if (nextType === 'formula' && !nextConfig['expression']) {
            nextConfig = { expression: '' };
          }
        }

        const nextRows = typeChanged
          ? col.rows.map((row) => {
              const raw = row.properties[propertyId];
              if (raw === undefined || raw === null) return row;
              let coerced: unknown = raw;
              if (nextType === 'multi_select' && typeof raw === 'string') {
                coerced = raw ? [raw] : [];
              } else if ((nextType === 'select' || nextType === 'status') && Array.isArray(raw)) {
                coerced = typeof raw[0] === 'string' ? raw[0] : null;
              } else if (nextType === 'number' && typeof raw === 'string') {
                const parsed = Number(raw);
                coerced = Number.isFinite(parsed) ? parsed : null;
              } else if (
                (nextType === 'text' ||
                  nextType === 'url' ||
                  nextType === 'email' ||
                  nextType === 'phone') &&
                typeof raw !== 'string'
              ) {
                coerced = typeof raw === 'number' || typeof raw === 'boolean' ? String(raw) : '';
              } else if (nextType === 'checkbox') {
                coerced = Boolean(raw);
              }
              return {
                ...row,
                properties: { ...row.properties, [propertyId]: coerced },
              };
            })
          : col.rows;

        return {
          ...prev,
          [collectionId]: {
            ...col,
            properties: col.properties.map((p) =>
              p.id === propertyId
                ? {
                    ...p,
                    ...(patch.name !== undefined ? { name: patch.name } : {}),
                    ...(patch.isVisible !== undefined ? { isVisible: patch.isVisible } : {}),
                    type: nextType,
                    config: nextConfig,
                  }
                : p,
            ),
            rows: nextRows,
          },
        };
      });

      const sync = syncCtxRef.current;
      if (
        existingTarget &&
        !existingCol?.isLocked &&
        sync?.adapter.mode === 'server-api' &&
        isUuidV7(sync.workspaceId) &&
        isUuidV7(collectionId)
      ) {
        const pendingCreate = pendingPropertiesRef.current.get(propertyId);
        if (pendingCreate && !willChangeType) {
          const prevBuffered = inFlightPropertyPatchesRef.current.get(propertyId) ?? {};
          inFlightPropertyPatchesRef.current.set(propertyId, {
            ...prevBuffered,
            ...(patch.name !== undefined ? { name: patch.name } : {}),
            ...(patch.config !== undefined && mergedConfig ? { config: mergedConfig } : {}),
            ...(patch.isVisible !== undefined ? { isVisible: patch.isVisible } : {}),
          });
        } else {
          const runUpdate = (pendingCreate ?? Promise.resolve(null))
            .catch(() => null)
            .then(async (createdId) => {
              const serverPropId =
                createdId ?? resolvedPropertyIdsRef.current.get(propertyId) ?? propertyId;
              if (!isUuidV7(serverPropId)) return;
              if (willChangeType && patch.type) {
                await sync.adapter.changeDatabasePropertyType(collectionId, serverPropId, {
                  workspaceId: sync.workspaceId,
                  type: patch.type,
                  ...(mergedConfig ? { config: mergedConfig } : {}),
                });
                if (patch.name !== undefined || patch.isVisible !== undefined) {
                  await sync.adapter.updateDatabaseProperty(collectionId, serverPropId, {
                    workspaceId: sync.workspaceId,
                    ...(patch.name !== undefined ? { name: patch.name } : {}),
                    ...(patch.isVisible !== undefined ? { isVisible: patch.isVisible } : {}),
                  });
                }
              } else {
                await sync.adapter.updateDatabaseProperty(collectionId, serverPropId, {
                  workspaceId: sync.workspaceId,
                  ...(patch.name !== undefined ? { name: patch.name } : {}),
                  ...(patch.config !== undefined && mergedConfig ? { config: mergedConfig } : {}),
                  ...(patch.isVisible !== undefined ? { isVisible: patch.isVisible } : {}),
                });
              }
            })
            .catch((err: unknown) => {
              if (existingCol) {
                setCollections((prev) => {
                  const current = prev[collectionId];
                  if (!current) return prev;
                  return {
                    ...prev,
                    [collectionId]: {
                      ...current,
                      properties: existingCol.properties,
                      rows: willChangeType ? existingCol.rows : current.rows,
                    },
                  };
                });
              }
              notifyMutationError(err, 'Failed to update database property');
            })
            .finally(() => {
              if (pendingPropertyUpdatesRef.current.get(propertyId) === runUpdate) {
                pendingPropertyUpdatesRef.current.delete(propertyId);
              }
            });
          pendingPropertyUpdatesRef.current.set(propertyId, runUpdate);
        }
      }
    },
    [],
  );

  const duplicateProperty = useCallback(
    (collectionId: string, propertyId: string): ClientPropertyDef | null => {
      const col = collectionsRef.current[collectionId];
      if (!col || col.isLocked) return null;
      const source = col.properties.find((p) => p.id === propertyId);
      if (!source || source.isPrimary) return null;
      const clone: ClientPropertyDef = {
        ...source,
        id: createUuidV7(),
        name: `${source.name} (copy)`,
        config: JSON.parse(JSON.stringify(source.config)) as Record<string, unknown>,
        isPrimary: false,
      };
      setCollections((prev) => {
        const current = prev[collectionId];
        if (!current || current.isLocked) return prev;
        const idx = current.properties.findIndex((p) => p.id === propertyId);
        const nextProps = [...current.properties];
        nextProps.splice(idx >= 0 ? idx + 1 : nextProps.length, 0, clone);
        return {
          ...prev,
          [collectionId]: {
            ...current,
            properties: nextProps,
            rows: current.rows.map((r) => ({
              ...r,
              properties: {
                ...r.properties,
                [clone.id]:
                  r.properties[propertyId] !== undefined
                    ? JSON.parse(JSON.stringify(r.properties[propertyId]))
                    : undefined,
              },
            })),
          },
        };
      });
      return clone;
    },
    [],
  );

  const reorderProperties = useCallback(
    (collectionId: string, fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex || fromIndex < 1 || toIndex < 1) return;
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col || col.isLocked) return prev;
        if (fromIndex >= col.properties.length || toIndex >= col.properties.length) return prev;
        const nextProps = [...col.properties];
        const [moved] = nextProps.splice(fromIndex, 1);
        if (!moved || moved.isPrimary) return prev;
        nextProps.splice(toIndex, 0, moved);
        return {
          ...prev,
          [collectionId]: {
            ...col,
            properties: nextProps,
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

    const sync = syncCtxRef.current;
    if (
      sync?.adapter.mode === 'server-api' &&
      isUuidV7(sync.workspaceId) &&
      isUuidV7(collectionId)
    ) {
      const pendingCreate = pendingPropertiesRef.current.get(propertyId) ?? Promise.resolve(null);
      void pendingCreate
        .catch(() => null)
        .then((createdId) => {
          const serverPropId =
            createdId ?? resolvedPropertyIdsRef.current.get(propertyId) ?? propertyId;
          if (!isUuidV7(serverPropId)) return;
          return sync.adapter.deleteDatabaseProperty(sync.workspaceId, collectionId, serverPropId);
        })
        .catch(() => undefined);
    }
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
              const nextConfig: Record<string, unknown> = {
                ...p.config,
                options: [...existing, newOpt],
              };
              if (p.type === 'status' && Array.isArray(p.config['groups'])) {
                const groups = p.config['groups'] as Array<{
                  id: string;
                  name: string;
                  option_ids: string[];
                }>;
                if (groups.length > 0) {
                  nextConfig['groups'] = groups.map((g, i) =>
                    i === 0 ? { ...g, option_ids: [...g.option_ids, newOpt.id] } : g,
                  );
                }
              }
              return {
                ...p,
                config: nextConfig,
              };
            }),
          },
        };
      });
      return newOpt;
    },
    [],
  );

  const updateSelectOption = useCallback(
    (
      collectionId: string,
      propertyId: string,
      optionId: string,
      patch: { name?: string; color?: PropertyOptionColor },
    ) => {
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col || col.isLocked) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...col,
            properties: col.properties.map((p) => {
              if (p.id !== propertyId) return p;
              const existing = getSelectOptions(p);
              return {
                ...p,
                config: {
                  ...p.config,
                  options: existing.map((o) =>
                    o.id === optionId
                      ? {
                          ...o,
                          ...(patch.name !== undefined && patch.name.trim()
                            ? { name: patch.name.trim() }
                            : {}),
                          ...(patch.color !== undefined ? { color: patch.color } : {}),
                        }
                      : o,
                  ),
                },
              };
            }),
          },
        };
      });
    },
    [],
  );

  const deleteSelectOption = useCallback(
    (collectionId: string, propertyId: string, optionId: string) => {
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col || col.isLocked) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...col,
            properties: col.properties.map((p) => {
              if (p.id !== propertyId) return p;
              const existing = getSelectOptions(p);
              const nextConfig: Record<string, unknown> = {
                ...p.config,
                options: existing.filter((o) => o.id !== optionId),
              };
              if (p.type === 'status' && Array.isArray(p.config['groups'])) {
                const groups = p.config['groups'] as Array<{
                  id: string;
                  name: string;
                  option_ids: string[];
                }>;
                nextConfig['groups'] = groups.map((g) => ({
                  ...g,
                  option_ids: g.option_ids.filter((id) => id !== optionId),
                }));
              }
              return { ...p, config: nextConfig };
            }),
            rows: col.rows.map((row) => {
              const raw = row.properties[propertyId];
              if (raw === optionId) {
                return { ...row, properties: { ...row.properties, [propertyId]: null } };
              }
              if (Array.isArray(raw) && raw.includes(optionId)) {
                return {
                  ...row,
                  properties: {
                    ...row.properties,
                    [propertyId]: raw.filter((v) => v !== optionId),
                  },
                };
              }
              return row;
            }),
          },
        };
      });
    },
    [],
  );

  const reorderSelectOptions = useCallback(
    (collectionId: string, propertyId: string, fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex) return;
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col || col.isLocked) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...col,
            properties: col.properties.map((p) => {
              if (p.id !== propertyId) return p;
              const opts = [...getSelectOptions(p)];
              if (
                fromIndex < 0 ||
                toIndex < 0 ||
                fromIndex >= opts.length ||
                toIndex >= opts.length
              ) {
                return p;
              }
              const [moved] = opts.splice(fromIndex, 1);
              if (!moved) return p;
              opts.splice(toIndex, 0, moved);
              return { ...p, config: { ...p.config, options: opts } };
            }),
          },
        };
      });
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
        if (!col || (!linkedBlockId && col.isLocked)) return prev;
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
      const newViewId = createUuidV7();
      const resolvedName = input.name.trim() || input.type[0]!.toUpperCase() + input.type.slice(1);
      let created: ClientCollectionView | null = null;
      mutateViewList(collectionId, linkedBlockId, (views, col) => {
        const defaultGroupProp =
          col.properties.find((p) => p.type === 'status') ??
          col.properties.find((p) => p.type === 'select') ??
          null;
        const defaultDateProp = col.properties.find((p) => p.type === 'date') ?? null;
        const defaultNumberProp = col.properties.find((p) => p.type === 'number') ?? null;
        const defaultPlaceProp = col.properties.find((p) => p.type === 'place') ?? null;
        const formSlug = `form-${newViewId.slice(-8)}`;
        const defaultFormQuestions = col.properties
          .filter((p) => !READ_ONLY_PROPERTY_TYPES.has(p.type))
          .map((p, idx) => ({
            id: `q-${p.id}`,
            property_id: p.id,
            label: p.name,
            help_text: '',
            required: p.isPrimary,
            hidden: false,
            order: idx,
          }));
        const view: ClientCollectionView = {
          id: newViewId,
          name: resolvedName,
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
          defaultTemplateId: null,
          settings: {
            ...DEFAULT_VIEW_SETTINGS,
            cardPreview:
              input.type === 'gallery' ? 'page_cover' : DEFAULT_VIEW_SETTINGS.cardPreview,
            calendarDatePropertyId: defaultDateProp?.id ?? null,
            timelineDatePropertyId: defaultDateProp?.id ?? null,
            timelineScale: 'day',
            listProperties: col.properties
              .filter((p) => !p.isPrimary)
              .slice(0, 3)
              .map((p) => p.id),
            chart: {
              ...DEFAULT_CHART_VIEW_SETTINGS,
              xPropertyId: defaultGroupProp?.id ?? col.properties[0]?.id ?? null,
              yPropertyId: defaultNumberProp?.id ?? null,
            },
            feed: { ...DEFAULT_FEED_VIEW_SETTINGS },
            map: {
              ...DEFAULT_MAP_VIEW_SETTINGS,
              placePropertyId: defaultPlaceProp?.id ?? null,
            },
            form: {
              ...DEFAULT_FORM_VIEW_SETTINGS,
              title: `${col.title} Form`,
              description: `Submit a new entry to ${col.title}.`,
              shareSlug: formSlug,
              questions: defaultFormQuestions,
            },
            dashboard: {
              ...DEFAULT_DASHBOARD_VIEW_SETTINGS,
              widgets: input.type === 'dashboard' ? buildDefaultDashboardWidgets(col) : [],
            },
            custom: {
              ...DEFAULT_CUSTOM_VIEW_SETTINGS,
              html: input.type === 'custom' ? getCustomViewTemplate('status_matrix').html : '',
              templateId: 'status_matrix',
              templateLabel: 'Status Matrix',
              allowWrites: false,
            },
          },
        };
        created = view;
        return [...views, view];
      });
      return (
        created ?? {
          id: newViewId,
          name: resolvedName,
          type: input.type,
          filter: null,
          sorts: [],
          groupBy: null,
          subGroupBy: null,
          defaultTemplateId: null,
          settings: DEFAULT_VIEW_SETTINGS,
        }
      );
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
      const copyId = createUuidV7();
      let created: ClientCollectionView | null = null;
      mutateViewList(collectionId, linkedBlockId, (views) => {
        const idx = views.findIndex((v) => v.id === viewId);
        if (idx === -1) return views;
        const copy = { ...cloneViewForLinkedBlock(views[idx]!, ' (Copy)'), id: copyId };
        created = copy;
        const next = [...views];
        next.splice(idx + 1, 0, copy);
        return next;
      });
      return (
        created ?? {
          id: copyId,
          name: 'Copy',
          type: 'table',
          filter: null,
          sorts: [],
          groupBy: null,
          subGroupBy: null,
          defaultTemplateId: null,
          settings: DEFAULT_VIEW_SETTINGS,
        }
      );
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
    (collectionId: string, fromIndex: number, toIndex: number, linkedBlockId?: string | null) => {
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

  const importCsvCollection = useCallback(
    (input: {
      title: string;
      csv: string;
      columns?: CsvImportColumnMapping[];
      isInline?: boolean;
    }) => {
      const parsed = parseCsv(input.csv);
      if (parsed.headers.length === 0) return null;

      const inferred = inferCsvSchema(parsed);
      const mappings: CsvImportColumnMapping[] =
        input.columns && input.columns.length > 0
          ? input.columns.filter((c) => !c.skip && c.source_index < parsed.headers.length)
          : inferred.map((col) => ({
              source_index: col.source_index,
              name: col.header,
              type: col.inferred_type,
              config: col.inferred_config,
              is_primary: col.is_primary,
              skip: false,
            }));

      if (mappings.length === 0) return null;

      const primaryCol = mappings.find((m) => m.is_primary || m.type === 'title') ?? mappings[0]!;
      const nonPrimaryCols = mappings.filter((m) => m !== primaryCol);

      const collectionId = createUuidV7();
      const now = new Date().toISOString();
      const titlePropId = createUuidV7();

      const properties: ClientPropertyDef[] = [
        {
          id: titlePropId,
          name: primaryCol.name.trim() || 'Name',
          type: 'title',
          config: {},
          isPrimary: true,
          isVisible: true,
        },
      ];

      const colMeta: Array<{
        source_index: number;
        prop: ClientPropertyDef;
        mutableOptions?: SelectOption[];
      }> = [];

      const usedNames = new Set<string>([properties[0]!.name.toLowerCase()]);

      for (const col of nonPrimaryCols) {
        const safeType: PropertyType =
          col.type === 'title' || PROTECTED_CSV_MERGE_TYPES.has(col.type) ? 'text' : col.type;
        const baseName = col.name.trim() || `Column ${col.source_index + 1}`;
        let finalName = baseName;
        let suffix = 2;
        while (usedNames.has(finalName.toLowerCase())) {
          finalName = `${baseName} (${suffix})`;
          suffix += 1;
        }
        usedNames.add(finalName.toLowerCase());

        const inferredCol = inferred[col.source_index];
        const config: Record<string, unknown> = col.config
          ? { ...col.config }
          : inferredCol?.inferred_type === safeType
            ? { ...inferredCol.inferred_config }
            : safeType === 'status'
              ? (createDefaultStatusConfig() as unknown as Record<string, unknown>)
              : safeType === 'number'
                ? { format: 'number', display: 'plain' }
                : safeType === 'select' || safeType === 'multi_select'
                  ? { options: [] }
                  : {};

        let mutableOptions: SelectOption[] | undefined;
        if (safeType === 'select' || safeType === 'multi_select') {
          const parsedCfg = SelectPropertyConfigSchema.safeParse(config);
          mutableOptions = parsedCfg.success ? [...parsedCfg.data.options] : [];
          for (const rawRow of parsed.rows) {
            parseCsvCellForProperty(
              rawRow[col.source_index] ?? '',
              safeType,
              { options: mutableOptions },
              mutableOptions,
            );
          }
          config['options'] = mutableOptions;
        }

        const prop: ClientPropertyDef = {
          id: createUuidV7(),
          name: finalName,
          type: safeType,
          config,
          isPrimary: false,
          isVisible: true,
        };
        properties.push(prop);
        colMeta.push({
          source_index: col.source_index,
          prop,
          ...(mutableOptions ? { mutableOptions } : {}),
        });
      }

      const rows: ClientDatabaseRow[] = parsed.rows.map((rawRow, idx) => {
        const rowProps: Record<string, unknown> = {};
        for (const meta of colMeta) {
          const coerced = parseCsvCellForProperty(
            rawRow[meta.source_index] ?? '',
            meta.prop.type,
            meta.prop.config,
            meta.mutableOptions,
          );
          if (coerced !== null && coerced !== undefined) {
            rowProps[meta.prop.id] = coerced;
          }
        }
        return {
          id: createUuidV7(),
          collectionId,
          title: (rawRow[primaryCol.source_index] ?? '').trim(),
          icon: '📄',
          cover: null,
          coverPosition: 50,
          contentSnippet: '',
          properties: rowProps,
          uniqueIdNumber: idx + 1,
          createdBy: 'person-alex',
          updatedBy: 'person-alex',
          createdAt: now,
          updatedAt: now,
        };
      });

      const tableView: ClientCollectionView = {
        id: createUuidV7(),
        name: 'Table',
        type: 'table',
        filter: null,
        sorts: [],
        groupBy: null,
        subGroupBy: null,
        defaultTemplateId: null,
        settings: { ...DEFAULT_VIEW_SETTINGS },
      };

      const newCol: ClientCollection = {
        id: collectionId,
        title: input.title.trim() || 'Imported CSV',
        description: '',
        icon: '📊',
        isInline: input.isInline ?? false,
        isLocked: false,
        defaultTemplateId: null,
        properties,
        rows,
        views: [tableView],
        linkedViews: {},
        templates: [],
        rowPropertyVisibility: {},
        uniqueIdPrefix: 'CSV',
        uniqueIdSeq: rows.length,
      };

      setCollections((prev) => ({ ...prev, [newCol.id]: newCol }));
      return {
        collection: newCol,
        importedRows: rows.length,
        createdProperties: colMeta.length,
      };
    },
    [],
  );

  const mergeCsvIntoCollection = useCallback(
    (collectionId: string, input: { csv: string; columnMappings?: CsvMergeColumnMapping[] }) => {
      const col = collectionsRef.current[collectionId];
      if (!col || col.isLocked) return null;

      const parsed = parseCsv(input.csv);
      if (parsed.headers.length === 0) return null;

      const autoPlan = planCsvMerge(
        parsed,
        col.properties.map((p) => ({
          id: p.id,
          name: p.name,
          type: p.type,
          is_primary: p.isPrimary,
          config: p.config,
        })),
      );

      const mappings: CsvMergeColumnMapping[] =
        input.columnMappings && input.columnMappings.length > 0
          ? input.columnMappings
          : autoPlan.map((c) => ({
              source_index: c.source_index,
              action: c.action,
              target_property_id: c.target_property_id,
              name: c.target_property_name ?? c.header,
              type: c.target_property_type,
              config: c.inferred_config,
            }));

      const nextProperties: ClientPropertyDef[] = col.properties.map((p) => ({
        ...p,
        config: { ...p.config },
      }));
      const propById = new Map(nextProperties.map((p) => [p.id, p]));
      const existingNames = new Set(nextProperties.map((p) => p.name.trim().toLowerCase()));

      let matchedColumns = 0;
      let createdProperties = 0;
      let skippedColumns = 0;
      let titleSourceIndex: number | null = null;

      const resolvedCols: Array<{
        source_index: number;
        prop: ClientPropertyDef;
        mutableOptions?: SelectOption[];
      }> = [];

      for (const m of mappings) {
        if (m.source_index >= parsed.headers.length || m.action === 'skip') {
          skippedColumns += 1;
          continue;
        }
        if (m.action === 'match') {
          const target = m.target_property_id ? propById.get(m.target_property_id) : undefined;
          if (!target || PROTECTED_CSV_MERGE_TYPES.has(target.type)) {
            skippedColumns += 1;
            continue;
          }
          matchedColumns += 1;
          if (target.isPrimary || target.type === 'title') {
            titleSourceIndex = m.source_index;
          } else if (target.type === 'select' || target.type === 'multi_select') {
            const parsedCfg = SelectPropertyConfigSchema.safeParse(target.config);
            const opts: SelectOption[] = parsedCfg.success ? [...parsedCfg.data.options] : [];
            for (const rawRow of parsed.rows) {
              parseCsvCellForProperty(
                rawRow[m.source_index] ?? '',
                target.type,
                { options: opts },
                opts,
              );
            }
            target.config = { ...target.config, options: opts };
            resolvedCols.push({ source_index: m.source_index, prop: target, mutableOptions: opts });
          } else {
            resolvedCols.push({ source_index: m.source_index, prop: target });
          }
          continue;
        }

        // create
        const rawType: PropertyType =
          m.type && m.type !== 'title' && !PROTECTED_CSV_MERGE_TYPES.has(m.type)
            ? m.type
            : (autoPlan[m.source_index]?.target_property_type ?? 'text');
        const safeType: PropertyType =
          rawType === 'title' || PROTECTED_CSV_MERGE_TYPES.has(rawType) ? 'text' : rawType;

        const baseName = (
          m.name ??
          parsed.headers[m.source_index] ??
          `Column ${m.source_index + 1}`
        ).trim();
        let finalName = baseName;
        let suffix = 2;
        while (existingNames.has(finalName.toLowerCase())) {
          finalName = `${baseName} (${suffix})`;
          suffix += 1;
        }
        existingNames.add(finalName.toLowerCase());

        const config: Record<string, unknown> = m.config
          ? { ...m.config }
          : autoPlan[m.source_index]?.inferred_config
            ? { ...autoPlan[m.source_index]!.inferred_config }
            : safeType === 'status'
              ? (createDefaultStatusConfig() as unknown as Record<string, unknown>)
              : safeType === 'number'
                ? { format: 'number', display: 'plain' }
                : safeType === 'select' || safeType === 'multi_select'
                  ? { options: [] }
                  : {};

        let mutableOptions: SelectOption[] | undefined;
        if (safeType === 'select' || safeType === 'multi_select') {
          const parsedCfg = SelectPropertyConfigSchema.safeParse(config);
          mutableOptions = parsedCfg.success ? [...parsedCfg.data.options] : [];
          for (const rawRow of parsed.rows) {
            parseCsvCellForProperty(
              rawRow[m.source_index] ?? '',
              safeType,
              { options: mutableOptions },
              mutableOptions,
            );
          }
          config['options'] = mutableOptions;
        }

        const newProp: ClientPropertyDef = {
          id: createUuidV7(),
          name: finalName,
          type: safeType,
          config,
          isPrimary: false,
          isVisible: true,
        };
        nextProperties.push(newProp);
        createdProperties += 1;
        resolvedCols.push({
          source_index: m.source_index,
          prop: newProp,
          ...(mutableOptions ? { mutableOptions } : {}),
        });
      }

      const now = new Date().toISOString();
      let seq = col.uniqueIdSeq;
      const appendedRows: ClientDatabaseRow[] = parsed.rows.map((rawRow) => {
        seq += 1;
        const rowProps: Record<string, unknown> = {};
        for (const rc of resolvedCols) {
          const coerced = parseCsvCellForProperty(
            rawRow[rc.source_index] ?? '',
            rc.prop.type,
            rc.prop.config,
            rc.mutableOptions,
          );
          if (coerced !== null && coerced !== undefined) {
            rowProps[rc.prop.id] = coerced;
          }
        }
        return {
          id: createUuidV7(),
          collectionId,
          title: titleSourceIndex !== null ? (rawRow[titleSourceIndex] ?? '').trim() : '',
          icon: '📄',
          cover: null,
          coverPosition: 50,
          contentSnippet: '',
          properties: rowProps,
          uniqueIdNumber: seq,
          createdBy: 'person-alex',
          updatedBy: 'person-alex',
          createdAt: now,
          updatedAt: now,
        };
      });

      setCollections((prev) => {
        const current = prev[collectionId];
        if (!current) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...current,
            properties: nextProperties,
            rows: [...current.rows, ...appendedRows],
            uniqueIdSeq: seq,
          },
        };
      });

      return {
        mergedRows: appendedRows.length,
        matchedColumns,
        createdProperties,
        skippedColumns,
      };
    },
    [],
  );

  const seedRowsForScaleTest = useCallback((collectionId: string, count: number): number => {
    const col = collectionsRef.current[collectionId];
    if (!col || count <= 0) return 0;

    const statusProp = col.properties.find((p) => p.type === 'status');
    const numberProp = col.properties.find((p) => p.type === 'number');
    const checkboxProp = col.properties.find((p) => p.type === 'checkbox');
    const statusOpts = statusProp ? getSelectOptions(statusProp) : [];
    const now = new Date().toISOString();

    const generated: ClientDatabaseRow[] = new Array(count);
    const baseSeq = col.uniqueIdSeq;
    for (let i = 0; i < count; i += 1) {
      const n = i + 1;
      const props: Record<string, unknown> = {};
      if (statusProp && statusOpts.length > 0) {
        props[statusProp.id] = statusOpts[i % statusOpts.length]!.id;
      }
      if (numberProp) {
        props[numberProp.id] = (n * 7) % 100;
      }
      if (checkboxProp) {
        props[checkboxProp.id] = i % 2 === 0;
      }
      generated[i] = {
        id: `scale-row-${n}`,
        collectionId,
        title: `Scale Row #${n}`,
        icon: '📄',
        cover: null,
        coverPosition: 50,
        contentSnippet: '',
        properties: props,
        uniqueIdNumber: baseSeq + n,
        createdBy: 'person-alex',
        updatedBy: 'person-alex',
        createdAt: now,
        updatedAt: now,
      };
    }

    setCollections((prev) => {
      const current = prev[collectionId];
      if (!current) return prev;
      return {
        ...prev,
        [collectionId]: {
          ...current,
          rows: generated,
          views: current.views.map((v) => ({
            ...v,
            settings: { ...v.settings, loadLimit: 'all' },
          })),
          uniqueIdSeq: baseSeq + count,
        },
      };
    });
    return count;
  }, []);

  const collectionList = useMemo(() => Object.values(collections), [collections]);

  const applyRemoteDatabaseEvent = useCallback((event: DatabaseRoomEvent) => {
    setCollections((prev) => {
      const col = prev[event.collection_id];
      if (!col) return prev;
      const payload = event.payload ?? {};

      if (event.type === 'collection.updated') {
        return {
          ...prev,
          [col.id]: {
            ...col,
            ...(typeof payload['title'] === 'string' ? { title: payload['title'] } : {}),
            ...(typeof payload['is_locked'] === 'boolean'
              ? { isLocked: payload['is_locked'] }
              : {}),
          },
        };
      }

      if (event.type === 'row.created' || event.type === 'row.updated') {
        const rawRow = payload['row'] as
          | {
              id?: string;
              title?: string;
              properties?: Record<string, unknown>;
              created_at?: string;
              updated_at?: string;
              created_by?: string | null;
              updated_by?: string | null;
            }
          | undefined;
        if (!rawRow?.id) return prev;
        const existingIdx = col.rows.findIndex((r) => r.id === rawRow.id);
        const nowIso = event.timestamp;
        if (existingIdx >= 0) {
          const existing = col.rows[existingIdx]!;
          const nextRow: ClientDatabaseRow = {
            ...existing,
            title: typeof rawRow.title === 'string' ? rawRow.title : existing.title,
            properties: rawRow.properties
              ? { ...existing.properties, ...rawRow.properties }
              : existing.properties,
            updatedAt: rawRow.updated_at ?? nowIso,
            updatedBy: rawRow.updated_by ?? existing.updatedBy,
          };
          const nextRows = [...col.rows];
          nextRows[existingIdx] = nextRow;
          return { ...prev, [col.id]: { ...col, rows: nextRows } };
        }
        const createdRow: ClientDatabaseRow = {
          id: rawRow.id,
          collectionId: col.id,
          title: typeof rawRow.title === 'string' ? rawRow.title : 'Untitled',
          icon: null,
          cover: null,
          coverPosition: 50,
          contentSnippet: '',
          uniqueIdNumber: col.rows.length + 1,
          properties: rawRow.properties ?? {},
          createdAt: rawRow.created_at ?? nowIso,
          updatedAt: rawRow.updated_at ?? nowIso,
          createdBy: rawRow.created_by ?? 'Collaborator',
          updatedBy: rawRow.updated_by ?? 'Collaborator',
        };
        return { ...prev, [col.id]: { ...col, rows: [...col.rows, createdRow] } };
      }

      if (event.type === 'row.deleted' && event.resource_id) {
        return {
          ...prev,
          [col.id]: {
            ...col,
            rows: col.rows.filter((r) => r.id !== event.resource_id),
          },
        };
      }

      if (event.type === 'property.created' || event.type === 'property.updated') {
        const rawProp = payload['property'] as
          | {
              id?: string;
              name?: string;
              type?: PropertyType;
              config?: Record<string, unknown>;
              is_primary?: boolean;
              is_visible?: boolean;
            }
          | undefined;
        if (!rawProp?.id) return prev;
        const existingIdx = col.properties.findIndex((p) => p.id === rawProp.id);
        if (existingIdx >= 0) {
          const existing = col.properties[existingIdx]!;
          const nextProp: ClientPropertyDef = {
            ...existing,
            name: typeof rawProp.name === 'string' ? rawProp.name : existing.name,
            type: rawProp.type ?? existing.type,
            config: rawProp.config ?? existing.config,
            isVisible:
              typeof rawProp.is_visible === 'boolean' ? rawProp.is_visible : existing.isVisible,
          };
          const nextProps = [...col.properties];
          nextProps[existingIdx] = nextProp;
          return { ...prev, [col.id]: { ...col, properties: nextProps } };
        }
        const createdProp: ClientPropertyDef = {
          id: rawProp.id,
          name: rawProp.name ?? 'Property',
          type: rawProp.type ?? 'text',
          config: rawProp.config ?? {},
          isPrimary: Boolean(rawProp.is_primary),
          isVisible: rawProp.is_visible ?? true,
        };
        return { ...prev, [col.id]: { ...col, properties: [...col.properties, createdProp] } };
      }

      if (event.type === 'property.deleted' && event.resource_id) {
        return {
          ...prev,
          [col.id]: {
            ...col,
            properties: col.properties.filter((p) => p.id !== event.resource_id),
          },
        };
      }

      if (event.type === 'view.created' || event.type === 'view.updated') {
        const rawView = payload['view'] as
          | {
              id?: string;
              name?: string;
              type?: CollectionViewType;
              filter?: ClientCollectionView['filter'];
              sorts?: ClientCollectionView['sorts'];
              group_by?: ClientCollectionView['groupBy'];
              sub_group_by?: ClientCollectionView['subGroupBy'];
            }
          | undefined;
        if (!rawView?.id) return prev;
        const existingIdx = col.views.findIndex((v) => v.id === rawView.id);
        if (existingIdx >= 0) {
          const existing = col.views[existingIdx]!;
          const nextView: ClientCollectionView = {
            ...existing,
            name: typeof rawView.name === 'string' ? rawView.name : existing.name,
            type: rawView.type ?? existing.type,
            ...(rawView.filter !== undefined ? { filter: rawView.filter } : {}),
            ...(rawView.sorts !== undefined ? { sorts: rawView.sorts } : {}),
            ...(rawView.group_by !== undefined ? { groupBy: rawView.group_by } : {}),
            ...(rawView.sub_group_by !== undefined ? { subGroupBy: rawView.sub_group_by } : {}),
          };
          const nextViews = [...col.views];
          nextViews[existingIdx] = nextView;
          return { ...prev, [col.id]: { ...col, views: nextViews } };
        }
        const createdView: ClientCollectionView = {
          id: rawView.id,
          name: rawView.name ?? 'View',
          type: rawView.type ?? 'table',
          filter: rawView.filter ?? null,
          sorts: rawView.sorts ?? [],
          groupBy: rawView.group_by ?? null,
          subGroupBy: rawView.sub_group_by ?? null,
          defaultTemplateId: null,
          settings: { ...DEFAULT_VIEW_SETTINGS },
        };
        return { ...prev, [col.id]: { ...col, views: [...col.views, createdView] } };
      }

      if (event.type === 'view.deleted' && event.resource_id) {
        return {
          ...prev,
          [col.id]: {
            ...col,
            views: col.views.filter((v) => v.id !== event.resource_id),
          },
        };
      }

      return prev;
    });
  }, []);

  const updateTemplateRecurrence = useCallback(
    (collectionId: string, templateId: string, recurrence: TemplateRecurrence | null) => {
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col || col.isLocked) return prev;
        const now = new Date().toISOString();
        return {
          ...prev,
          [collectionId]: {
            ...col,
            templates: col.templates.map((t) =>
              t.id === templateId ? { ...t, recurrence, updatedAt: now } : t,
            ),
          },
        };
      });
    },
    [],
  );

  const enableSubItems = useCallback((collectionId: string): SubItemsConfig | null => {
    const col = collectionsRef.current[collectionId];
    if (!col || col.isLocked) return null;

    if (
      col.subItemsConfig &&
      col.properties.some((p) => p.id === col.subItemsConfig!.parent_property_id) &&
      col.properties.some((p) => p.id === col.subItemsConfig!.sub_item_property_id)
    ) {
      const reenabled: SubItemsConfig = { ...col.subItemsConfig, enabled: true };
      setCollections((prev) => {
        const current = prev[collectionId];
        if (!current || current.isLocked) return prev;
        return { ...prev, [collectionId]: { ...current, subItemsConfig: reenabled } };
      });
      return reenabled;
    }

    const parentPropId = createUuidV7();
    const subItemPropId = createUuidV7();
    const parentProp: ClientPropertyDef = {
      id: parentPropId,
      name: 'Parent item',
      type: 'relation',
      config: {
        target_collection_id: collectionId,
        relation_type: 'dual_property',
        synced_property_id: subItemPropId,
        synced_property_name: 'Sub-item',
        limit: 1,
      },
      isPrimary: false,
      isVisible: true,
    };
    const subItemProp: ClientPropertyDef = {
      id: subItemPropId,
      name: 'Sub-item',
      type: 'relation',
      config: {
        target_collection_id: collectionId,
        relation_type: 'dual_property',
        synced_property_id: parentPropId,
        synced_property_name: 'Parent item',
        limit: null,
      },
      isPrimary: false,
      isVisible: true,
    };
    const cfg: SubItemsConfig = {
      enabled: true,
      parent_property_id: parentPropId,
      sub_item_property_id: subItemPropId,
    };

    setCollections((prev) => {
      const current = prev[collectionId];
      if (!current || current.isLocked) return prev;
      return {
        ...prev,
        [collectionId]: {
          ...current,
          properties: [...current.properties, parentProp, subItemProp],
          subItemsConfig: cfg,
        },
      };
    });
    return cfg;
  }, []);

  const disableSubItems = useCallback((collectionId: string) => {
    setCollections((prev) => {
      const col = prev[collectionId];
      if (!col || col.isLocked || !col.subItemsConfig) return prev;
      return {
        ...prev,
        [collectionId]: {
          ...col,
          subItemsConfig: { ...col.subItemsConfig, enabled: false },
        },
      };
    });
  }, []);

  const addSubItem = useCallback(
    (collectionId: string, parentRowId: string, title = ''): ClientDatabaseRow | null => {
      const col = collectionsRef.current[collectionId];
      if (!col || !col.subItemsConfig?.enabled) return null;
      const { parent_property_id, sub_item_property_id } = col.subItemsConfig;
      const now = new Date().toISOString();
      const childRow: ClientDatabaseRow = {
        id: createUuidV7(),
        collectionId,
        title,
        icon: null,
        cover: null,
        coverPosition: 50,
        contentSnippet: '',
        properties: { [parent_property_id]: [parentRowId] },
        uniqueIdNumber: col.uniqueIdSeq + 1,
        createdBy: 'person-alex',
        updatedBy: 'person-alex',
        createdAt: now,
        updatedAt: now,
      };
      setCollections((prev) => {
        const current = prev[collectionId];
        if (!current) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...current,
            uniqueIdSeq: current.uniqueIdSeq + 1,
            rows: [
              ...current.rows.map((r) => {
                if (r.id !== parentRowId) return r;
                const existing = Array.isArray(r.properties[sub_item_property_id])
                  ? (r.properties[sub_item_property_id] as string[])
                  : [];
                return {
                  ...r,
                  properties: {
                    ...r.properties,
                    [sub_item_property_id]: [...existing, childRow.id],
                  },
                  updatedAt: now,
                };
              }),
              childRow,
            ],
          },
        };
      });
      return childRow;
    },
    [],
  );

  const enableDependencies = useCallback(
    (
      collectionId: string,
      shiftMode: DependencyShiftMode = 'shift_only_when_overlapping',
    ): DependenciesConfig | null => {
      const col = collectionsRef.current[collectionId];
      if (!col || col.isLocked) return null;
      const defaultDateProp = col.properties.find((p) => p.type === 'date')?.id ?? null;

      if (
        col.dependenciesConfig &&
        col.properties.some((p) => p.id === col.dependenciesConfig!.blocking_property_id) &&
        col.properties.some((p) => p.id === col.dependenciesConfig!.blocked_by_property_id)
      ) {
        const reenabled: DependenciesConfig = {
          ...col.dependenciesConfig,
          enabled: true,
          date_property_id: col.dependenciesConfig.date_property_id ?? defaultDateProp,
          shift_mode: shiftMode,
        };
        setCollections((prev) => {
          const current = prev[collectionId];
          if (!current || current.isLocked) return prev;
          return { ...prev, [collectionId]: { ...current, dependenciesConfig: reenabled } };
        });
        return reenabled;
      }

      const blockingPropId = createUuidV7();
      const blockedByPropId = createUuidV7();
      const blockingProp: ClientPropertyDef = {
        id: blockingPropId,
        name: 'Blocking',
        type: 'relation',
        config: {
          target_collection_id: collectionId,
          relation_type: 'dual_property',
          synced_property_id: blockedByPropId,
          synced_property_name: 'Blocked by',
          limit: null,
        },
        isPrimary: false,
        isVisible: true,
      };
      const blockedByProp: ClientPropertyDef = {
        id: blockedByPropId,
        name: 'Blocked by',
        type: 'relation',
        config: {
          target_collection_id: collectionId,
          relation_type: 'dual_property',
          synced_property_id: blockingPropId,
          synced_property_name: 'Blocking',
          limit: null,
        },
        isPrimary: false,
        isVisible: true,
      };
      const cfg: DependenciesConfig = {
        enabled: true,
        blocking_property_id: blockingPropId,
        blocked_by_property_id: blockedByPropId,
        date_property_id: defaultDateProp,
        shift_mode: shiftMode,
      };

      setCollections((prev) => {
        const current = prev[collectionId];
        if (!current || current.isLocked) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...current,
            properties: [...current.properties, blockingProp, blockedByProp],
            dependenciesConfig: cfg,
          },
        };
      });
      return cfg;
    },
    [],
  );

  const disableDependencies = useCallback((collectionId: string) => {
    setCollections((prev) => {
      const col = prev[collectionId];
      if (!col || col.isLocked || !col.dependenciesConfig) return prev;
      return {
        ...prev,
        [collectionId]: {
          ...col,
          dependenciesConfig: { ...col.dependenciesConfig, enabled: false },
        },
      };
    });
  }, []);

  const updateDependenciesConfig = useCallback(
    (
      collectionId: string,
      patch: Partial<Pick<DependenciesConfig, 'shift_mode' | 'date_property_id' | 'enabled'>>,
    ) => {
      setCollections((prev) => {
        const col = prev[collectionId];
        if (!col || col.isLocked || !col.dependenciesConfig) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...col,
            dependenciesConfig: { ...col.dependenciesConfig, ...patch },
          },
        };
      });
    },
    [],
  );

  const updatePageLayout = useCallback((collectionId: string, layout: PageLayoutConfig | null) => {
    setCollections((prev) => {
      const col = prev[collectionId];
      if (!col || col.isLocked) return prev;
      const normalized: PageLayoutConfig | null = layout
        ? {
            ...layout,
            pinned_property_ids: layout.pinned_property_ids.slice(0, 4),
          }
        : null;
      return {
        ...prev,
        [collectionId]: {
          ...col,
          pageLayout: normalized,
        },
      };
    });
  }, []);

  const loadCollectionAutomations = useCallback(async (collectionId: string): Promise<void> => {
    const sync = syncCtxRef.current;
    if (
      !sync ||
      sync.adapter.mode !== 'server-api' ||
      !isUuidV7(sync.workspaceId) ||
      !isUuidV7(collectionId)
    ) {
      return;
    }
    const pendingCol = pendingCollectionsRef.current.get(collectionId);
    if (pendingCol) {
      await pendingCol.catch(() => undefined);
    }
    const [rules, logs] = await Promise.all([
      apiListAutomationRules(sync.workspaceId, collectionId, sync.adapter.actorId),
      apiListAutomationRunLogs(
        sync.workspaceId,
        collectionId,
        { limit: 100 },
        sync.adapter.actorId,
      ),
    ]);
    setCollections((prev) => {
      const cur = prev[collectionId];
      if (!cur) return prev;
      return {
        ...prev,
        [collectionId]: {
          ...cur,
          automations: rules,
          automationRunLogs: logs,
        },
      };
    });
  }, []);

  const refreshCollectionRows = useCallback(async (collectionId: string): Promise<void> => {
    const sync = syncCtxRef.current;
    if (
      !sync ||
      sync.adapter.mode !== 'server-api' ||
      !isUuidV7(sync.workspaceId) ||
      !isUuidV7(collectionId)
    ) {
      return;
    }
    try {
      const serverRows = await sync.adapter.listDatabaseRows(sync.workspaceId, collectionId);
      setCollections((prev) => {
        const cur = prev[collectionId];
        if (!cur) return prev;
        const existingById = new Map(cur.rows.map((r) => [r.id, r]));
        const nextRows = serverRows.map((dto, idx) => {
          const converted = serverDatabaseRowToClient(dto, idx + 1);
          const prevRow = existingById.get(dto.id);
          return prevRow
            ? {
                ...converted,
                contentSnippet: prevRow.contentSnippet,
                ...(prevRow.initialBodyBlocks
                  ? { initialBodyBlocks: prevRow.initialBodyBlocks }
                  : {}),
              }
            : converted;
        });
        return {
          ...prev,
          [collectionId]: {
            ...cur,
            rows: nextRows,
          },
        };
      });
    } catch {
      // Keep local rows on transient network failure
    }
  }, []);

  const addAutomationRule = useCallback(
    async (
      collectionId: string,
      input: {
        name: string;
        description?: string;
        enabled?: boolean;
        trigger: AutomationTrigger;
        actions: AutomationAction[];
      },
    ): Promise<AutomationRule | null> => {
      const col = collectionsRef.current[collectionId];
      if (!col || col.isLocked) return null;

      const sync = syncCtxRef.current;
      if (
        sync?.adapter.mode === 'server-api' &&
        isUuidV7(sync.workspaceId) &&
        isUuidV7(collectionId)
      ) {
        const pendingCol = pendingCollectionsRef.current.get(collectionId);
        if (pendingCol) {
          await pendingCol.catch(() => undefined);
        }
        const created = await apiCreateAutomationRule(
          sync.workspaceId,
          collectionId,
          {
            name: input.name.trim() || 'Untitled automation',
            description: input.description ?? '',
            enabled: input.enabled ?? true,
            trigger: input.trigger,
            actions: input.actions,
          },
          sync.adapter.actorId,
        );
        setCollections((prev) => {
          const cur = prev[collectionId];
          if (!cur || cur.isLocked) return prev;
          return {
            ...prev,
            [collectionId]: {
              ...cur,
              automations: [...(cur.automations ?? []).filter((r) => r.id !== created.id), created],
            },
          };
        });
        return created;
      }

      const now = new Date().toISOString();
      const rule: AutomationRule = {
        id: createUuidV7(),
        workspace_id:
          sync?.workspaceId && isUuidV7(sync.workspaceId) ? sync.workspaceId : createUuidV7(),
        collection_id: collectionId,
        name: input.name.trim() || 'Untitled automation',
        description: input.description ?? '',
        enabled: input.enabled ?? true,
        trigger: input.trigger,
        actions: input.actions,
        created_by: null,
        created_at: now,
        updated_at: now,
      };
      setCollections((prev) => {
        const cur = prev[collectionId];
        if (!cur || cur.isLocked) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...cur,
            automations: [...(cur.automations ?? []), rule],
          },
        };
      });
      return rule;
    },
    [],
  );

  const updateAutomationRule = useCallback(
    async (
      collectionId: string,
      ruleId: string,
      patch: Partial<
        Pick<AutomationRule, 'name' | 'description' | 'enabled' | 'trigger' | 'actions'>
      >,
    ): Promise<AutomationRule | null> => {
      const col = collectionsRef.current[collectionId];
      if (!col || col.isLocked) return null;

      const sync = syncCtxRef.current;
      if (
        sync?.adapter.mode === 'server-api' &&
        isUuidV7(sync.workspaceId) &&
        isUuidV7(collectionId) &&
        isUuidV7(ruleId)
      ) {
        const updated = await apiUpdateAutomationRule(
          sync.workspaceId,
          collectionId,
          ruleId,
          patch,
          sync.adapter.actorId,
        );
        setCollections((prev) => {
          const cur = prev[collectionId];
          if (!cur || cur.isLocked) return prev;
          return {
            ...prev,
            [collectionId]: {
              ...cur,
              automations: (cur.automations ?? []).map((r) => (r.id === ruleId ? updated : r)),
            },
          };
        });
        return updated;
      }

      let updatedLocal: AutomationRule | null = null;
      setCollections((prev) => {
        const cur = prev[collectionId];
        if (!cur || cur.isLocked) return prev;
        const now = new Date().toISOString();
        return {
          ...prev,
          [collectionId]: {
            ...cur,
            automations: (cur.automations ?? []).map((r) => {
              if (r.id !== ruleId) return r;
              updatedLocal = { ...r, ...patch, updated_at: now };
              return updatedLocal;
            }),
          },
        };
      });
      return updatedLocal;
    },
    [],
  );

  const deleteAutomationRule = useCallback(
    async (collectionId: string, ruleId: string): Promise<void> => {
      const col = collectionsRef.current[collectionId];
      if (!col || col.isLocked) return;

      const sync = syncCtxRef.current;
      if (
        sync?.adapter.mode === 'server-api' &&
        isUuidV7(sync.workspaceId) &&
        isUuidV7(collectionId) &&
        isUuidV7(ruleId)
      ) {
        await apiDeleteAutomationRule(sync.workspaceId, collectionId, ruleId, sync.adapter.actorId);
      }

      setCollections((prev) => {
        const cur = prev[collectionId];
        if (!cur || cur.isLocked) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...cur,
            automations: (cur.automations ?? []).filter((r) => r.id !== ruleId),
          },
        };
      });
    },
    [],
  );

  const executeClientButtonActions = useCallback(
    (
      actions: readonly ButtonAction[],
      context: { collectionId?: string | null; rowId?: string | null },
    ): {
      status: 'succeeded' | 'failed';
      createdPageIds: string[];
      editedRowIds: string[];
      openPageId: string | null;
      openPagePeek: DatabasePeekPreference | null;
      message: string;
    } => {
      const createdPageIds: string[] = [];
      const editedRowIds: string[] = [];
      let openPageId: string | null = null;
      let openPagePeek: DatabasePeekPreference | null = null;
      const steps: AutomationStepResult[] = [];
      const startedAt = new Date().toISOString();

      const resolveSpecValue = (
        spec:
          | { mode: 'static'; value?: unknown }
          | { mode: 'dynamic'; token: string }
          | { mode: 'formula'; expression: string },
        targetProp: ClientPropertyDef | undefined,
      ): unknown => {
        if (spec.mode === 'static') return spec.value;
        if (spec.mode === 'dynamic') {
          if (spec.token === 'now') {
            const iso = new Date().toISOString();
            return targetProp?.type === 'date' ? { start: iso, end: null } : iso;
          }
          if (spec.token === 'today') {
            const d = new Date().toISOString().slice(0, 10);
            return targetProp?.type === 'date' ? { start: d, end: null } : d;
          }
          return null;
        }
        return spec.expression;
      };

      for (let idx = 0; idx < actions.length; idx++) {
        const action = actions[idx]!;
        const t0 = Date.now();
        if (action.type === 'edit_property' && context.collectionId && context.rowId) {
          const col = collectionsRef.current[context.collectionId];
          if (col) {
            const propsPatch: Record<string, unknown> = {};
            let titlePatch: string | undefined;
            for (const a of action.assignments) {
              const def =
                col.properties.find((p) => p.id === a.property) ??
                col.properties.find((p) => p.name.toLowerCase() === a.property.toLowerCase());
              const val = resolveSpecValue(a.value, def);
              if (def?.isPrimary) {
                titlePatch = String(val ?? '');
              } else if (def) {
                propsPatch[def.id] = val;
              }
            }
            updateRow(context.collectionId, context.rowId, {
              ...(titlePatch !== undefined ? { title: titlePatch } : {}),
              properties: propsPatch,
            });
            if (!editedRowIds.includes(context.rowId)) {
              editedRowIds.push(context.rowId);
            }
            steps.push({
              index: idx,
              action_type: 'edit_property',
              status: 'succeeded',
              duration_ms: Date.now() - t0,
              summary: `Updated ${action.assignments.length} property(ies)`,
            });
          }
        } else if (action.type === 'add_page') {
          const targetColId = action.target_collection_id ?? context.collectionId;
          if (targetColId) {
            const col = collectionsRef.current[targetColId];
            const propsPatch: Record<string, unknown> = {};
            if (col) {
              for (const a of action.assignments ?? []) {
                const def =
                  col.properties.find((p) => p.id === a.property) ??
                  col.properties.find((p) => p.name.toLowerCase() === a.property.toLowerCase());
                if (def && !def.isPrimary) {
                  propsPatch[def.id] = resolveSpecValue(a.value, def);
                }
              }
            }
            const created = addRow(targetColId, {
              title: action.title ?? 'Untitled',
              ...(action.template_id ? { templateId: action.template_id } : {}),
              properties: propsPatch,
            });
            if (created) {
              createdPageIds.push(created.id);
            }
            steps.push({
              index: idx,
              action_type: 'add_page',
              status: 'succeeded',
              duration_ms: Date.now() - t0,
              summary: created ? `Created "${created.title}"` : 'Skipped',
            });
          }
        } else if (action.type === 'edit_pages') {
          const targetColId = action.target_collection_id ?? context.collectionId;
          const col = targetColId ? collectionsRef.current[targetColId] : undefined;
          if (targetColId && col) {
            const filterObj = (action.filter ?? null) as {
              property?: string;
              operator?: string;
              value?: unknown;
            } | null;
            const filterPropDef = filterObj?.property
              ? (col.properties.find((p) => p.id === filterObj.property) ??
                col.properties.find(
                  (p) => p.name.toLowerCase() === String(filterObj.property).toLowerCase(),
                ))
              : undefined;

            let count = 0;
            for (const row of col.rows) {
              if (filterObj?.property && filterObj.operator) {
                const rawVal = filterPropDef?.isPrimary
                  ? row.title
                  : row.properties[filterPropDef?.id ?? filterObj.property];
                const strVal = rawVal === null || rawVal === undefined ? '' : String(rawVal);
                const cmpVal =
                  filterObj.value === null || filterObj.value === undefined
                    ? ''
                    : String(filterObj.value);
                let matched = true;
                if (filterObj.operator === 'equals')
                  matched = strVal.toLowerCase() === cmpVal.toLowerCase();
                else if (filterObj.operator === 'not_equals')
                  matched = strVal.toLowerCase() !== cmpVal.toLowerCase();
                else if (filterObj.operator === 'contains')
                  matched = strVal.toLowerCase().includes(cmpVal.toLowerCase());
                else if (filterObj.operator === 'is_empty') matched = strVal.trim().length === 0;
                else if (filterObj.operator === 'is_not_empty') matched = strVal.trim().length > 0;
                if (!matched) continue;
              }

              const propsPatch: Record<string, unknown> = {};
              for (const a of action.assignments) {
                const def =
                  col.properties.find((p) => p.id === a.property) ??
                  col.properties.find((p) => p.name.toLowerCase() === a.property.toLowerCase());
                if (def && !def.isPrimary) {
                  propsPatch[def.id] = resolveSpecValue(a.value, def);
                }
              }
              updateRow(targetColId, row.id, { properties: propsPatch });
              if (!editedRowIds.includes(row.id)) {
                editedRowIds.push(row.id);
              }
              count++;
            }
            steps.push({
              index: idx,
              action_type: 'edit_pages',
              status: 'succeeded',
              duration_ms: Date.now() - t0,
              summary: `Updated ${count} page(s)`,
            });
          }
        } else if (action.type === 'open_page') {
          openPageId =
            action.target === 'new_page'
              ? (createdPageIds[createdPageIds.length - 1] ?? action.page_id ?? null)
              : (action.page_id ?? null);
          openPagePeek = action.peek ?? 'side';
          steps.push({
            index: idx,
            action_type: 'open_page',
            status: 'succeeded',
            duration_ms: Date.now() - t0,
            summary: openPageId ? `Open page ${openPageId}` : 'No page to open',
          });
        } else {
          steps.push({
            index: idx,
            action_type: action.type,
            status: 'succeeded',
            duration_ms: Date.now() - t0,
            summary: `Executed ${action.type}`,
          });
        }
      }

      if (context.collectionId) {
        const runLog: AutomationRunLog = {
          id: createUuidV7(),
          workspace_id: createUuidV7(),
          rule_id: null,
          collection_id: context.collectionId,
          trigger_event_seq: null,
          trigger_block_id: context.rowId ?? null,
          source: context.rowId ? 'button_property' : 'button_block',
          status: 'succeeded',
          chain_depth: 0,
          visited_pairs: [],
          steps,
          error_message: null,
          actor_id: null,
          started_at: startedAt,
          completed_at: new Date().toISOString(),
        };
        setCollections((prev) => {
          const cur = prev[context.collectionId!];
          if (!cur) return prev;
          return {
            ...prev,
            [context.collectionId!]: {
              ...cur,
              automationRunLogs: [runLog, ...(cur.automationRunLogs ?? [])].slice(0, 100),
            },
          };
        });
      }

      return {
        status: 'succeeded',
        createdPageIds,
        editedRowIds,
        openPageId,
        openPagePeek,
        message: `Ran ${steps.length} step(s)`,
      };
    },
    [addRow, updateRow],
  );

  const runButtonProperty = useCallback(
    async (collectionId: string, rowId: string, propertyId: string) => {
      const resolveOpenPageMeta = (
        openPageId: string | null,
      ): { openPageCollectionId: string | null; openPageTitle: string | null } => {
        if (!openPageId) return { openPageCollectionId: null, openPageTitle: null };
        for (const candidateCol of Object.values(collectionsRef.current)) {
          const matched = candidateCol.rows.find((r) => r.id === openPageId);
          if (matched) {
            return {
              openPageCollectionId: candidateCol.id,
              openPageTitle: matched.title || 'Untitled',
            };
          }
        }
        return { openPageCollectionId: null, openPageTitle: null };
      };

      const col = collectionsRef.current[collectionId];
      const prop = col?.properties.find((p) => p.id === propertyId && p.type === 'button');
      if (!col || !prop) {
        return {
          status: 'failed' as const,
          createdPageIds: [],
          editedRowIds: [],
          openPageId: null,
          openPagePeek: null,
          openPageCollectionId: null,
          openPageTitle: null,
          message: 'Button property not found',
        };
      }
      const parsed = ButtonPropertyConfigSchema.safeParse(prop.config ?? {});
      const actions = parsed.success ? parsed.data.actions : [];

      const sync = syncCtxRef.current;
      if (
        sync?.adapter.mode === 'server-api' &&
        isUuidV7(sync.workspaceId) &&
        isUuidV7(collectionId)
      ) {
        const pendingRow = pendingRowsRef.current.get(rowId);
        if (pendingRow) await pendingRow.catch(() => null);
        const pendingProp = pendingPropertiesRef.current.get(propertyId);
        if (pendingProp) await pendingProp.catch(() => null);
        const pendingPropPatch = pendingPropertyUpdatesRef.current.get(propertyId);
        if (pendingPropPatch) await pendingPropPatch.catch(() => undefined);

        const serverRowId = resolvedRowIdsRef.current.get(rowId) ?? rowId;
        const serverPropId = resolvedPropertyIdsRef.current.get(propertyId) ?? propertyId;

        if (isUuidV7(serverRowId) && isUuidV7(serverPropId)) {
          try {
            const res = await apiRunDatabaseButtonProperty(
              sync.workspaceId,
              collectionId,
              serverRowId,
              serverPropId,
              sync.adapter.actorId,
            );
            const affectedCols = new Set<string>([collectionId]);
            for (const act of actions) {
              if (
                (act.type === 'add_page' || act.type === 'edit_pages') &&
                act.target_collection_id &&
                isUuidV7(act.target_collection_id)
              ) {
                affectedCols.add(act.target_collection_id);
              }
            }
            const refreshedRowLists = await Promise.all(
              Array.from(affectedCols).map(async (cid) => {
                await refreshCollectionRows(cid);
                const freshRows = await sync.adapter
                  .listDatabaseRows(sync.workspaceId, cid)
                  .catch(() => []);
                return { cid, freshRows };
              }),
            );
            await loadCollectionAutomations(collectionId).catch(() => undefined);

            let openPageCollectionId: string | null = null;
            let openPageTitle: string | null = null;
            if (res.open_page_id) {
              for (const { cid, freshRows } of refreshedRowLists) {
                const match = freshRows.find((r) => r.id === res.open_page_id);
                if (match) {
                  openPageCollectionId = cid;
                  openPageTitle = match.title || 'Untitled';
                  break;
                }
              }
              if (!openPageCollectionId) {
                const fallbackMeta = resolveOpenPageMeta(res.open_page_id);
                openPageCollectionId = fallbackMeta.openPageCollectionId;
                openPageTitle = fallbackMeta.openPageTitle;
              }
            }
            return {
              status: res.status,
              createdPageIds: res.created_page_ids,
              editedRowIds: res.edited_row_ids,
              openPageId: res.open_page_id,
              openPagePeek: res.open_page_peek,
              openPageCollectionId,
              openPageTitle,
              message: res.error_message ?? `Ran ${res.steps.length} step(s)`,
            };
          } catch (err) {
            return {
              status: 'failed' as const,
              createdPageIds: [],
              editedRowIds: [],
              openPageId: null,
              openPagePeek: null,
              openPageCollectionId: null,
              openPageTitle: null,
              message: err instanceof Error ? err.message : 'Button execution failed',
            };
          }
        }
      }

      const localRes = executeClientButtonActions(actions, { collectionId, rowId });
      let localColId: string | null = null;
      let localTitle: string | null = null;
      if (localRes.openPageId) {
        const meta = resolveOpenPageMeta(localRes.openPageId);
        localColId = meta.openPageCollectionId;
        localTitle = meta.openPageTitle;
        if (!localColId && localRes.createdPageIds.includes(localRes.openPageId)) {
          const lastAdd = [...actions].reverse().find((a) => a.type === 'add_page');
          localColId =
            (lastAdd && lastAdd.type === 'add_page' ? lastAdd.target_collection_id : null) ??
            collectionId;
          localTitle =
            lastAdd && lastAdd.type === 'add_page' ? lastAdd.title || 'Untitled' : 'Untitled';
        }
      }
      return {
        ...localRes,
        openPageCollectionId: localColId,
        openPageTitle: localTitle,
      };
    },
    [executeClientButtonActions, loadCollectionAutomations, refreshCollectionRows],
  );

  const executeButtonBlockActions = useCallback(
    async (
      actions: readonly ButtonAction[],
      context: { pageId?: string | null; collectionId?: string | null },
    ) => {
      const sync = syncCtxRef.current;
      if (
        sync?.adapter.mode === 'server-api' &&
        isUuidV7(sync.workspaceId) &&
        context.pageId &&
        isUuidV7(context.pageId) &&
        actions.length > 0
      ) {
        try {
          const res = await apiExecuteButtonBlock(
            sync.workspaceId,
            context.pageId,
            actions,
            sync.adapter.actorId,
          );
          const affectedCols = new Set<string>();
          for (const act of actions) {
            if (
              (act.type === 'add_page' || act.type === 'edit_pages') &&
              act.target_collection_id &&
              isUuidV7(act.target_collection_id)
            ) {
              affectedCols.add(act.target_collection_id);
            }
          }
          if (affectedCols.size > 0) {
            await Promise.all(Array.from(affectedCols).map((cid) => refreshCollectionRows(cid)));
          }
          return {
            status: res.status,
            createdPageIds: res.created_page_ids,
            editedRowIds: res.edited_row_ids,
            openPageId: res.open_page_id,
            openPagePeek: res.open_page_peek,
            message: res.error_message ?? `Ran ${res.steps.length} step(s)`,
          };
        } catch (err) {
          return {
            status: 'failed' as const,
            createdPageIds: [],
            editedRowIds: [],
            openPageId: null,
            openPagePeek: null,
            message: err instanceof Error ? err.message : 'Button execution failed',
          };
        }
      }

      return executeClientButtonActions(actions, {
        collectionId: context.collectionId ?? null,
      });
    },
    [executeClientButtonActions, refreshCollectionRows],
  );

  const enableTasksDatabase = useCallback(
    (collectionId: string, config?: Partial<TasksDatabaseConfig>): TasksDatabaseConfig | null => {
      const col = collectionsRef.current[collectionId];
      if (!col || col.isLocked) return null;
      const detected = autoDetectTasksConfig(col);
      const assigneeId = config?.assignee_property_id ?? detected?.assignee_property_id;
      const statusId = config?.status_property_id ?? detected?.status_property_id;
      const dueDateId =
        config?.due_date_property_id !== undefined
          ? config.due_date_property_id
          : (detected?.due_date_property_id ?? null);
      if (!assigneeId || !statusId) return null;
      const nextConfig: TasksDatabaseConfig = {
        enabled: true,
        assignee_property_id: assigneeId,
        status_property_id: statusId,
        due_date_property_id: dueDateId,
      };
      setCollections((prev) => {
        const cur = prev[collectionId];
        if (!cur || cur.isLocked) return prev;
        return {
          ...prev,
          [collectionId]: {
            ...cur,
            tasksConfig: nextConfig,
          },
        };
      });
      return nextConfig;
    },
    [],
  );

  const disableTasksDatabase = useCallback((collectionId: string) => {
    setCollections((prev) => {
      const cur = prev[collectionId];
      if (!cur || cur.isLocked) return prev;
      return {
        ...prev,
        [collectionId]: {
          ...cur,
          tasksConfig: null,
        },
      };
    });
  }, []);

  const installSystemTemplate = useCallback(
    (templateId: SystemTemplateId, actorName = 'You'): ClientTemplateInstallBundle => {
      const bundle = buildClientSystemTemplateInstall(templateId, actorName);
      setCollections((prev) => {
        const next = { ...prev };
        for (const col of bundle.collections) {
          next[col.id] = col;
        }
        return next;
      });
      return bundle;
    },
    [],
  );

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
      deleteRows,
      duplicateRow,
      reorderRows,
      setRowPropertyVisibility,
      createTemplate,
      updateTemplate,
      updateTemplateRecurrence,
      duplicateTemplate,
      deleteTemplate,
      setDefaultTemplate,
      applyTemplateToRow,
      enableSubItems,
      disableSubItems,
      addSubItem,
      enableDependencies,
      disableDependencies,
      updateDependenciesConfig,
      updatePageLayout,
      loadCollectionAutomations,
      refreshCollectionRows,
      addAutomationRule,
      updateAutomationRule,
      deleteAutomationRule,
      runButtonProperty,
      executeButtonBlockActions,
      executeClientButtonActions,
      addProperty,
      updateProperty,
      duplicateProperty,
      reorderProperties,
      deleteProperty,
      addSelectOption,
      updateSelectOption,
      deleteSelectOption,
      reorderSelectOptions,
      getViews,
      createView,
      updateView,
      duplicateView,
      deleteView,
      reorderViews,
      importCsvCollection,
      mergeCsvIntoCollection,
      seedRowsForScaleTest,
      applyRemoteDatabaseEvent,
      enableTasksDatabase,
      disableTasksDatabase,
      installSystemTemplate,
      cachedAtByCollection,
      cacheCollectionSlice,
      activeWorkspaceId,
      isServerConnected,
      setServerSyncContext,
      hydrateServerCollections,
      upsertServerCollection,
      registerPendingCollection,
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
      deleteRows,
      duplicateRow,
      reorderRows,
      setRowPropertyVisibility,
      createTemplate,
      updateTemplate,
      updateTemplateRecurrence,
      duplicateTemplate,
      deleteTemplate,
      setDefaultTemplate,
      applyTemplateToRow,
      enableSubItems,
      disableSubItems,
      addSubItem,
      enableDependencies,
      disableDependencies,
      updateDependenciesConfig,
      updatePageLayout,
      loadCollectionAutomations,
      refreshCollectionRows,
      addAutomationRule,
      updateAutomationRule,
      deleteAutomationRule,
      runButtonProperty,
      executeButtonBlockActions,
      executeClientButtonActions,
      addProperty,
      updateProperty,
      duplicateProperty,
      reorderProperties,
      deleteProperty,
      addSelectOption,
      updateSelectOption,
      deleteSelectOption,
      reorderSelectOptions,
      getViews,
      createView,
      updateView,
      duplicateView,
      deleteView,
      reorderViews,
      importCsvCollection,
      mergeCsvIntoCollection,
      seedRowsForScaleTest,
      applyRemoteDatabaseEvent,
      enableTasksDatabase,
      disableTasksDatabase,
      installSystemTemplate,
      cachedAtByCollection,
      cacheCollectionSlice,
      activeWorkspaceId,
      isServerConnected,
      setServerSyncContext,
      hydrateServerCollections,
      upsertServerCollection,
      registerPendingCollection,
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
