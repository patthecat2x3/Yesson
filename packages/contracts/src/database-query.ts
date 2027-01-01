import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { ROLLUP_FUNCTIONS } from './database-properties.js';
import { DatabaseRowSchema } from './databases.js';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

// ---------------------------------------------------------------------------
// Filter Operators & Nested AND/OR Filter Trees
// ---------------------------------------------------------------------------

export const FILTER_OPERATORS = [
  // Universal
  'is_empty',
  'is_not_empty',
  // Equality & text
  'equals',
  'does_not_equal',
  'contains',
  'does_not_contain',
  'starts_with',
  'ends_with',
  // Numeric / Unique ID
  'greater_than',
  'less_than',
  'greater_than_or_equal_to',
  'less_than_or_equal_to',
  // Status group
  'status_group_equals',
  'status_group_does_not_equal',
  // Date absolute
  'before',
  'after',
  'on_or_before',
  'on_or_after',
  // Date relative (Notion parity)
  'today',
  'tomorrow',
  'yesterday',
  'past_week',
  'past_month',
  'past_year',
  'next_week',
  'next_month',
  'next_year',
  'this_week',
  'this_month',
  'this_year',
  'relative',
] as const;

export const FilterOperatorSchema = z.enum(FILTER_OPERATORS).openapi('FilterOperator');
export type FilterOperator = z.infer<typeof FilterOperatorSchema>;

export const RelativeDateValueSchema = z
  .object({
    direction: z.enum(['past', 'next', 'this']),
    unit: z.enum(['day', 'week', 'month', 'year']),
    value: z.number().int().min(1).max(10_000).optional().default(1),
  })
  .openapi('RelativeDateValue');
export type RelativeDateValue = z.infer<typeof RelativeDateValueSchema>;

export const FilterConditionSchema = z
  .object({
    property_id: z.string().min(1).max(200),
    operator: FilterOperatorSchema,
    value: z.unknown().optional(),
  })
  .openapi('FilterCondition');
export type FilterCondition = z.infer<typeof FilterConditionSchema>;

export type DatabaseFilter = FilterCondition | { and: DatabaseFilter[] } | { or: DatabaseFilter[] };

export const DatabaseFilterSchema: z.ZodType<DatabaseFilter> = z
  .lazy(() =>
    z.union([
      z.object({ and: z.array(DatabaseFilterSchema).min(1) }),
      z.object({ or: z.array(DatabaseFilterSchema).min(1) }),
      FilterConditionSchema,
    ]),
  )
  .openapi('DatabaseFilter', {
    type: 'object',
    description: 'Recursive nested AND/OR filter tree or leaf FilterCondition',
  });

// ---------------------------------------------------------------------------
// Sorts, Grouping & Column Summary Calculations
// ---------------------------------------------------------------------------

export const SortDirectionSchema = z.enum(['ascending', 'descending']).openapi('SortDirection');
export type SortDirection = z.infer<typeof SortDirectionSchema>;

export const DatabaseSortSchema = z
  .object({
    property_id: z.string().min(1).max(200),
    direction: SortDirectionSchema.default('ascending'),
    nulls: z.enum(['first', 'last']).optional(),
  })
  .openapi('DatabaseSort');
export type DatabaseSort = z.infer<typeof DatabaseSortSchema>;

export const DateGroupGranularitySchema = z
  .enum(['day', 'week', 'month', 'year', 'relative'])
  .openapi('DateGroupGranularity');
export type DateGroupGranularity = z.infer<typeof DateGroupGranularitySchema>;

export const DatabaseGroupBySchema = z
  .object({
    property_id: z.string().min(1).max(200),
    direction: SortDirectionSchema.default('ascending'),
    hide_empty: z.boolean().optional().default(false),
    date_granularity: DateGroupGranularitySchema.optional().default('month'),
    status_by: z.enum(['option', 'group']).optional().default('option'),
  })
  .openapi('DatabaseGroupBy');
export type DatabaseGroupBy = z.infer<typeof DatabaseGroupBySchema>;

export const SUMMARY_CALCULATIONS = ROLLUP_FUNCTIONS.filter(
  (fn) => fn !== 'show_original' && fn !== 'show_unique',
) as unknown as readonly [
  'count_all',
  'count_values',
  'count_unique',
  'count_empty',
  'count_not_empty',
  'percent_empty',
  'percent_not_empty',
  'sum',
  'average',
  'median',
  'min',
  'max',
  'range',
  'earliest_date',
  'latest_date',
  'date_range',
  'checked',
  'unchecked',
  'percent_checked',
];

export const SummaryCalculationSchema = z
  .enum([
    'count_all',
    'count_values',
    'count_unique',
    'count_empty',
    'count_not_empty',
    'percent_empty',
    'percent_not_empty',
    'sum',
    'average',
    'median',
    'min',
    'max',
    'range',
    'earliest_date',
    'latest_date',
    'date_range',
    'checked',
    'unchecked',
    'percent_checked',
  ])
  .openapi('SummaryCalculation');
export type SummaryCalculation = z.infer<typeof SummaryCalculationSchema>;

// ---------------------------------------------------------------------------
// Query Request & Response
// ---------------------------------------------------------------------------

export const DatabaseQueryRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    view_id: uuidV7Schema.optional(),
    filter: DatabaseFilterSchema.nullable().optional(),
    sorts: z.array(DatabaseSortSchema).max(10).optional(),
    group_by: DatabaseGroupBySchema.nullable().optional(),
    sub_group_by: DatabaseGroupBySchema.nullable().optional(),
    aggregations: z.record(z.string(), SummaryCalculationSchema).optional(),
    cursor: z.string().max(4096).nullable().optional(),
    page_size: z.number().int().min(1).max(1000).optional().default(100),
    include_total: z.boolean().optional().default(true),
    actor_id: uuidV7Schema.nullable().optional(),
    timezone: z.string().min(1).max(100).optional().default('UTC'),
    /** Optional reference ISO timestamp for deterministic relative-date evaluation */
    now: z.string().datetime().optional(),
  })
  .openapi('DatabaseQueryRequest');
export type DatabaseQueryRequest = z.infer<typeof DatabaseQueryRequestSchema>;

export interface QueryGroupBucket {
  key: string;
  label: string;
  value?: unknown;
  count: number;
  row_ids: string[];
  sub_groups?: QueryGroupBucket[] | undefined;
}

export const QueryGroupBucketSchema: z.ZodType<QueryGroupBucket> = z
  .lazy(() =>
    z.object({
      key: z.string(),
      label: z.string(),
      value: z.unknown(),
      count: z.number().int().nonnegative(),
      row_ids: z.array(uuidV7Schema),
      sub_groups: z.array(QueryGroupBucketSchema).optional(),
    }),
  )
  .openapi('QueryGroupBucket', {
    type: 'object',
    description: 'Group or nested sub-group bucket with matched row IDs and count',
  });

export const DatabaseQueryResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(DatabaseRowSchema),
    next_cursor: z.string().nullable(),
    has_more: z.boolean(),
    total: z.number().int().nonnegative().nullable(),
    groups: z.array(QueryGroupBucketSchema).optional(),
    aggregations: z.record(z.string(), z.unknown()).optional(),
    query_ms: z.number().nonnegative(),
  })
  .openapi('DatabaseQueryResponse');
export type DatabaseQueryResponse = z.infer<typeof DatabaseQueryResponseSchema>;
