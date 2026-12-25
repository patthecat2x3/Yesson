import type {
  AutomationRule,
  AutomationRunLog,
  ButtonAction,
  ButtonPropertyConfig,
  ChartAggregationFn,
  ChartColorPalette,
  ChartDateBucket,
  ChartSortBy,
  ChartType,
  CollectionViewType,
  CustomViewConfig,
  DashboardViewConfig,
  DatabaseFilter,
  DatabaseGroupBy,
  DatabaseSort,
  DependenciesConfig,
  DependencyShiftMode,
  FilterCondition,
  FilterOperator,
  FormQuestion,
  NumberPropertyConfig,
  PageLayoutConfig,
  PropertyOptionColor,
  PropertyType,
  SelectOption,
  StatusGroup,
  StatusPropertyConfig,
  SubItemsConfig,
  SummaryCalculation,
  TasksDatabaseConfig,
  TemplateRecurrence,
  WikiConfig,
} from '@yesson/contracts';
import type { FormulaValue } from '@yesson/formula';
import type { JSONContent } from '@yesson/editor';

export type DatabasePeekPreference = 'side' | 'center' | 'full';
export type DatabaseLoadLimit = 10 | 25 | 50 | 100 | 'all';
export type BoardCardPreview = 'none' | 'page_cover' | 'page_content' | 'files';
export type BoardCardSize = 'small' | 'medium' | 'large';
export type CalendarMode = 'month' | 'week';
export type TimelineScale = 'hours' | 'day' | 'week' | 'biweek' | 'month' | 'quarter' | 'year';
export type RowPropertyVisibility = 'always_show' | 'hide_when_empty' | 'always_hide';

/** Clean dependency edge contract for MS-06 Gantt dependency arrows */
export interface TimelineDependencyEdge {
  id: string;
  fromRowId: string;
  toRowId: string;
  type: 'finish_to_start' | 'start_to_start' | 'finish_to_finish' | 'start_to_finish';
}

export interface ChartViewSettings {
  chartType: ChartType;
  xPropertyId: string | null;
  yPropertyId: string | null;
  aggregation: ChartAggregationFn;
  groupByPropertyId: string | null;
  dateBucket: ChartDateBucket;
  sortBy: ChartSortBy;
  palette: ChartColorPalette;
  showAxisLabels: boolean;
  showDataLabels: boolean;
  showLegend: boolean;
  omitZeroValues: boolean;
  xAxisLabel: string;
  yAxisLabel: string;
}

export interface FeedViewSettings {
  showAuthor: boolean;
  showTimestamps: boolean;
  showSnippet: boolean;
  snippetLines: 2 | 3 | 5;
}

export interface MapViewSettings {
  placePropertyId: string | null;
  clusterMarkers: boolean;
  showLabels: boolean;
}

export type FormQuestionDisplay = 'short_text' | 'long_text' | 'dropdown' | 'radio';

export interface ConditionalColorRule {
  id: string;
  propertyId: string;
  operator: FilterOperator;
  value?: unknown;
  color: PropertyOptionColor;
}

export interface DatePropertyValue {
  start: string;
  end?: string | null;
  includeTime?: boolean;
  format?: 'full' | 'mdy' | 'dmy' | 'ymd' | 'relative';
  timezone?: string;
  remind?: 'none' | 'at_time' | '1d' | '2d' | '1w';
}

export interface FormViewSettings {
  title: string;
  description: string;
  confirmationMessage: string;
  isPublic: boolean;
  acceptResponses: boolean;
  shareSlug: string;
  questions: FormQuestion[];
  cover?: string | null;
  icon?: string | null;
  questionDisplay?: Record<string, FormQuestionDisplay>;
}

export const DEFAULT_CHART_VIEW_SETTINGS: ChartViewSettings = {
  chartType: 'vertical_bar',
  xPropertyId: null,
  yPropertyId: null,
  aggregation: 'count',
  groupByPropertyId: null,
  dateBucket: 'month',
  sortBy: 'x_asc',
  palette: 'colorful',
  showAxisLabels: true,
  showDataLabels: false,
  showLegend: true,
  omitZeroValues: false,
  xAxisLabel: '',
  yAxisLabel: '',
};

export const DEFAULT_FEED_VIEW_SETTINGS: FeedViewSettings = {
  showAuthor: true,
  showTimestamps: true,
  showSnippet: true,
  snippetLines: 3,
};

export const DEFAULT_MAP_VIEW_SETTINGS: MapViewSettings = {
  placePropertyId: null,
  clusterMarkers: true,
  showLabels: true,
};

export const DEFAULT_FORM_VIEW_SETTINGS: FormViewSettings = {
  title: 'Untitled Form',
  description: '',
  confirmationMessage: 'Thanks! Your response has been recorded.',
  isPublic: true,
  acceptResponses: true,
  shareSlug: '',
  questions: [],
};

export type DashboardViewSettings = DashboardViewConfig;
export type CustomViewSettings = CustomViewConfig;

export const DEFAULT_DASHBOARD_VIEW_SETTINGS: DashboardViewSettings = {
  widgets: [],
  shared_filter: null,
  show_filter_bar: true,
};

export const DEFAULT_CUSTOM_VIEW_SETTINGS: CustomViewSettings = {
  html: '',
  allowWrites: false,
  height: 480,
  editorMode: 'preview',
  templateId: 'status_matrix',
  templateLabel: 'Status Matrix',
};

export interface DatabaseViewSettings {
  openPagesIn: DatabasePeekPreference;
  loadLimit: DatabaseLoadLimit;
  wrapCells: boolean;
  columnWrap?: Record<string, boolean>;
  frozenColumnCount?: number;
  showVerticalLines?: boolean;
  showPageIcon?: boolean;
  colorColumns?: boolean;
  conditionalColors?: ConditionalColorRule[];
  calendarShowWeekends?: boolean;
  columnWidths: Record<string, number>;
  columnOrder: string[];
  hiddenProperties: string[];
  columnCalculations: Record<string, SummaryCalculation | 'none'>;
  cardPreview: BoardCardPreview;
  cardSize: BoardCardSize;
  fitImage: boolean;
  boardColumnCalculation: SummaryCalculation | 'none';
  boardCalculationPropertyId: string | null;
  listProperties: string[];
  calendarDatePropertyId: string | null;
  calendarMode: CalendarMode;
  timelineDatePropertyId: string | null;
  timelineScale: TimelineScale;
  timelineShowTable: boolean;
  chart: ChartViewSettings;
  feed: FeedViewSettings;
  map: MapViewSettings;
  form: FormViewSettings;
  dashboard?: DashboardViewSettings;
  custom?: CustomViewSettings;
}

export const DEFAULT_VIEW_SETTINGS: DatabaseViewSettings = {
  openPagesIn: 'side',
  loadLimit: 50,
  wrapCells: false,
  columnWidths: {},
  columnOrder: [],
  hiddenProperties: [],
  columnCalculations: {},
  cardPreview: 'none',
  cardSize: 'medium',
  fitImage: false,
  boardColumnCalculation: 'count_all',
  boardCalculationPropertyId: null,
  listProperties: [],
  calendarDatePropertyId: null,
  calendarMode: 'month',
  timelineDatePropertyId: null,
  timelineScale: 'month',
  timelineShowTable: true,
  chart: DEFAULT_CHART_VIEW_SETTINGS,
  feed: DEFAULT_FEED_VIEW_SETTINGS,
  map: DEFAULT_MAP_VIEW_SETTINGS,
  form: DEFAULT_FORM_VIEW_SETTINGS,
  dashboard: DEFAULT_DASHBOARD_VIEW_SETTINGS,
  custom: DEFAULT_CUSTOM_VIEW_SETTINGS,
};

export interface ClientPropertyDef {
  id: string;
  name: string;
  type: PropertyType;
  config: Record<string, unknown>;
  isPrimary: boolean;
  isVisible: boolean;
}

export interface ClientCollectionView {
  id: string;
  name: string;
  type: CollectionViewType;
  filter: DatabaseFilter | null;
  sorts: DatabaseSort[];
  groupBy: DatabaseGroupBy | null;
  subGroupBy: DatabaseGroupBy | null;
  defaultTemplateId: string | null;
  settings: DatabaseViewSettings;
}

export interface ClientDatabaseTemplate {
  id: string;
  collectionId: string;
  name: string;
  icon: string | null;
  cover: string | null;
  defaultProperties: Record<string, unknown>;
  bodyBlocks: JSONContent[];
  recurrence?: TemplateRecurrence | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClientDatabaseRow {
  id: string;
  collectionId: string;
  title: string;
  icon: string | null;
  cover: string | null;
  /** Vertical focal point 0–100% for cover reposition in Gallery & Row Page */
  coverPosition: number;
  contentSnippet: string;
  properties: Record<string, unknown>;
  /** Initial ProseMirror/Tiptap body blocks from template instantiation */
  initialBodyBlocks?: JSONContent[];
  uniqueIdNumber: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ClientCollection {
  id: string;
  title: string;
  description: string;
  icon: string;
  isInline: boolean;
  isLocked: boolean;
  uniqueIdPrefix: string;
  uniqueIdSeq: number;
  properties: ClientPropertyDef[];
  views: ClientCollectionView[];
  rows: ClientDatabaseRow[];
  templates: ClientDatabaseTemplate[];
  defaultTemplateId: string | null;
  subItemsConfig?: SubItemsConfig | null;
  dependenciesConfig?: DependenciesConfig | null;
  pageLayout?: PageLayoutConfig | null;
  tasksConfig?: TasksDatabaseConfig | null;
  wikiConfig?: WikiConfig | null;
  automations?: AutomationRule[];
  automationRunLogs?: AutomationRunLog[];
  rowPropertyVisibility: Record<string, RowPropertyVisibility>;
  /** Independent view lists keyed by `linkedBlockId` for `/linked view of database` blocks */
  linkedViews: Record<string, ClientCollectionView[]>;
}

export type {
  AutomationRule,
  AutomationRunLog,
  ButtonAction,
  ButtonPropertyConfig,
  DependenciesConfig,
  DependencyShiftMode,
  PageLayoutConfig,
  SubItemsConfig,
  TasksDatabaseConfig,
  TemplateRecurrence,
  WikiConfig,
};

export interface EvaluatedRow {
  row: ClientDatabaseRow;
  /** Computed values for formula & rollup properties keyed by propertyId */
  computed: Record<string, FormulaValue | unknown>;
}

export interface ClientGroupBucket {
  key: string;
  label: string;
  color: PropertyOptionColor;
  value: unknown;
  rows: EvaluatedRow[];
  subGroups?: ClientGroupBucket[];
}

export const OPTION_COLOR_CLASSES: Record<
  PropertyOptionColor,
  { bg: string; text: string; dot: string; border: string }
> = {
  default: {
    bg: 'bg-neutral-500/15',
    text: 'text-neutral-700 dark:text-neutral-200',
    dot: 'bg-neutral-400',
    border: 'border-neutral-400/30',
  },
  gray: {
    bg: 'bg-zinc-500/15',
    text: 'text-zinc-700 dark:text-zinc-200',
    dot: 'bg-zinc-400',
    border: 'border-zinc-400/30',
  },
  brown: {
    bg: 'bg-amber-800/15',
    text: 'text-amber-900 dark:text-amber-200',
    dot: 'bg-amber-700',
    border: 'border-amber-700/30',
  },
  orange: {
    bg: 'bg-orange-500/15',
    text: 'text-orange-700 dark:text-orange-300',
    dot: 'bg-orange-500',
    border: 'border-orange-500/30',
  },
  yellow: {
    bg: 'bg-yellow-500/15',
    text: 'text-yellow-700 dark:text-yellow-300',
    dot: 'bg-yellow-500',
    border: 'border-yellow-500/30',
  },
  green: {
    bg: 'bg-emerald-500/15',
    text: 'text-emerald-700 dark:text-emerald-300',
    dot: 'bg-emerald-500',
    border: 'border-emerald-500/30',
  },
  blue: {
    bg: 'bg-blue-500/15',
    text: 'text-blue-700 dark:text-blue-300',
    dot: 'bg-blue-500',
    border: 'border-blue-500/30',
  },
  purple: {
    bg: 'bg-purple-500/15',
    text: 'text-purple-700 dark:text-purple-300',
    dot: 'bg-purple-500',
    border: 'border-purple-500/30',
  },
  pink: {
    bg: 'bg-pink-500/15',
    text: 'text-pink-700 dark:text-pink-300',
    dot: 'bg-pink-500',
    border: 'border-pink-500/30',
  },
  red: {
    bg: 'bg-red-500/15',
    text: 'text-red-700 dark:text-red-300',
    dot: 'bg-red-500',
    border: 'border-red-500/30',
  },
};

export const PROPERTY_TYPE_LABELS: Record<PropertyType, string> = {
  title: 'Title',
  text: 'Text',
  number: 'Number',
  select: 'Select',
  multi_select: 'Multi-select',
  status: 'Status',
  date: 'Date',
  person: 'Person',
  files: 'Files & media',
  checkbox: 'Checkbox',
  url: 'URL',
  email: 'Email',
  phone: 'Phone',
  created_time: 'Created time',
  created_by: 'Created by',
  last_edited_time: 'Last edited time',
  last_edited_by: 'Last edited by',
  unique_id: 'ID',
  place: 'Place',
  relation: 'Relation',
  rollup: 'Rollup',
  formula: 'Formula',
  button: 'Button',
};

export const CALCULATION_LABELS: Record<SummaryCalculation | 'none', string> = {
  none: 'None',
  count_all: 'Count all',
  count_values: 'Count values',
  count_unique: 'Count unique',
  count_empty: 'Count empty',
  count_not_empty: 'Count not empty',
  percent_empty: 'Percent empty',
  percent_not_empty: 'Percent not empty',
  sum: 'Sum',
  average: 'Average',
  median: 'Median',
  min: 'Min',
  max: 'Max',
  range: 'Range',
  earliest_date: 'Earliest date',
  latest_date: 'Latest date',
  date_range: 'Date range',
  checked: 'Checked',
  unchecked: 'Unchecked',
  percent_checked: 'Percent checked',
};

export const FILTER_OPERATOR_LABELS: Record<FilterOperator, string> = {
  is_empty: 'Is empty',
  is_not_empty: 'Is not empty',
  equals: 'Is',
  does_not_equal: 'Is not',
  contains: 'Contains',
  does_not_contain: 'Does not contain',
  starts_with: 'Starts with',
  ends_with: 'Ends with',
  greater_than: '>',
  less_than: '<',
  greater_than_or_equal_to: '>=',
  less_than_or_equal_to: '<=',
  status_group_equals: 'Group is',
  status_group_does_not_equal: 'Group is not',
  before: 'Before',
  after: 'After',
  on_or_before: 'On or before',
  on_or_after: 'On or after',
  today: 'Today',
  tomorrow: 'Tomorrow',
  yesterday: 'Yesterday',
  past_week: 'Past week',
  past_month: 'Past month',
  past_year: 'Past year',
  next_week: 'Next week',
  next_month: 'Next month',
  next_year: 'Next year',
  this_week: 'This week',
  this_month: 'This month',
  this_year: 'This year',
  relative: 'Relative',
};

export function getOperatorsForPropertyType(type: PropertyType): FilterOperator[] {
  switch (type) {
    case 'number':
    case 'unique_id':
      return [
        'equals',
        'does_not_equal',
        'greater_than',
        'less_than',
        'greater_than_or_equal_to',
        'less_than_or_equal_to',
        'is_empty',
        'is_not_empty',
      ];
    case 'checkbox':
      return ['equals', 'does_not_equal'];
    case 'status':
      return [
        'equals',
        'does_not_equal',
        'status_group_equals',
        'status_group_does_not_equal',
        'is_empty',
        'is_not_empty',
      ];
    case 'select':
    case 'person':
      return ['equals', 'does_not_equal', 'is_empty', 'is_not_empty'];
    case 'multi_select':
    case 'relation':
      return ['contains', 'does_not_contain', 'is_empty', 'is_not_empty'];
    case 'date':
    case 'created_time':
    case 'last_edited_time':
      return [
        'equals',
        'before',
        'after',
        'on_or_before',
        'on_or_after',
        'today',
        'tomorrow',
        'yesterday',
        'past_week',
        'next_week',
        'this_month',
        'is_empty',
        'is_not_empty',
      ];
    case 'formula':
    case 'rollup':
      return [
        'equals',
        'does_not_equal',
        'contains',
        'does_not_contain',
        'greater_than',
        'less_than',
        'greater_than_or_equal_to',
        'less_than_or_equal_to',
        'is_empty',
        'is_not_empty',
      ];
    default:
      return [
        'equals',
        'does_not_equal',
        'contains',
        'does_not_contain',
        'starts_with',
        'ends_with',
        'is_empty',
        'is_not_empty',
      ];
  }
}

export function getSelectOptions(prop: ClientPropertyDef): SelectOption[] {
  const raw = prop.config['options'];
  if (!Array.isArray(raw)) return [];
  return raw as SelectOption[];
}

export function getStatusConfig(prop: ClientPropertyDef): StatusPropertyConfig | null {
  if (prop.type !== 'status') return null;
  const options = getSelectOptions(prop);
  const groups = Array.isArray(prop.config['groups'])
    ? (prop.config['groups'] as StatusGroup[])
    : [];
  if (options.length === 0 || groups.length === 0) return null;
  return { options, groups };
}

export function getNumberConfig(prop: ClientPropertyDef): NumberPropertyConfig {
  const cfg = prop.config as Partial<NumberPropertyConfig>;
  return {
    format: cfg.format ?? 'number',
    currency_code: cfg.currency_code,
    display: cfg.display ?? 'plain',
    bar_color: cfg.bar_color ?? 'green',
    divide_by: cfg.divide_by ?? 100,
    show_number: cfg.show_number ?? true,
  };
}

export function isFilterCondition(f: DatabaseFilter): f is FilterCondition {
  return 'property_id' in f && 'operator' in f;
}

export function isAndFilter(f: DatabaseFilter): f is { and: DatabaseFilter[] } {
  return 'and' in f && Array.isArray(f.and);
}

export function isOrFilter(f: DatabaseFilter): f is { or: DatabaseFilter[] } {
  return 'or' in f && Array.isArray(f.or);
}
