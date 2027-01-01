import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  PropertyOptionColorSchema,
  PropertyTypeSchema,
  SelectOptionSchema,
} from './database-properties.js';
import { DatabaseFilterSchema } from './database-query.js';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

// ---------------------------------------------------------------------------
// Chart View Contracts (P-M06-01) — Unlimited Charts (R1)
// ---------------------------------------------------------------------------

export const ChartTypeSchema = z
  .enum(['vertical_bar', 'horizontal_bar', 'line', 'donut'])
  .openapi('ChartType');
export type ChartType = z.infer<typeof ChartTypeSchema>;

export const ChartAggregationFnSchema = z
  .enum(['count', 'sum', 'avg', 'min', 'max'])
  .openapi('ChartAggregationFn');
export type ChartAggregationFn = z.infer<typeof ChartAggregationFnSchema>;

export const ChartDateBucketSchema = z
  .enum(['day', 'week', 'month', 'quarter', 'year'])
  .openapi('ChartDateBucket');
export type ChartDateBucket = z.infer<typeof ChartDateBucketSchema>;

export const ChartSortBySchema = z
  .enum(['x_asc', 'x_desc', 'y_asc', 'y_desc'])
  .openapi('ChartSortBy');
export type ChartSortBy = z.infer<typeof ChartSortBySchema>;

export const ChartColorPaletteSchema = z
  .enum(['default', 'colorful', 'ocean', 'sunset', 'forest', 'monochrome'])
  .openapi('ChartColorPalette');
export type ChartColorPalette = z.infer<typeof ChartColorPaletteSchema>;

export const ChartAggregateRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    view_id: uuidV7Schema.optional(),
    filter: DatabaseFilterSchema.nullable().optional(),
    /** Property ID or name for X-axis / Donut slices */
    x_property_id: z.string().min(1).max(200),
    /** Property ID or name for Y-axis numeric aggregation (optional when aggregation === 'count') */
    y_property_id: z.string().min(1).max(200).nullable().optional(),
    aggregation: ChartAggregationFnSchema.default('count'),
    /** Optional second property for stacked bar / multi-line series */
    group_by_property_id: z.string().min(1).max(200).nullable().optional(),
    /** Date bucketing granularity when X-axis is a date/timestamp property */
    date_bucket: ChartDateBucketSchema.optional().default('month'),
    sort_by: ChartSortBySchema.optional().default('x_asc'),
    omit_zero_values: z.boolean().optional().default(false),
    timezone: z.string().min(1).max(100).optional().default('UTC'),
    actor_id: uuidV7Schema.nullable().optional(),
    now: z.string().datetime().optional(),
  })
  .openapi('ChartAggregateRequest');
export type ChartAggregateRequest = z.infer<typeof ChartAggregateRequestSchema>;

export const ChartSeriesDefSchema = z
  .object({
    key: z.string(),
    label: z.string(),
    color: z.string().optional(),
  })
  .openapi('ChartSeriesDef');
export type ChartSeriesDef = z.infer<typeof ChartSeriesDefSchema>;

export const ChartBucketSchema = z
  .object({
    key: z.string(),
    label: z.string(),
    /** Total aggregated value for this X bucket across all series */
    total: z.number(),
    /** Raw row count contributing to this X bucket */
    count: z.number().int().nonnegative(),
    /** Per-series aggregated values keyed by series.key */
    values: z.record(z.string(), z.number()),
  })
  .openapi('ChartBucket');
export type ChartBucket = z.infer<typeof ChartBucketSchema>;

export const ChartAggregateResponseSchema = z
  .object({
    buckets: z.array(ChartBucketSchema),
    series: z.array(ChartSeriesDefSchema),
    total_rows: z.number().int().nonnegative(),
    aggregation: ChartAggregationFnSchema,
    x_property_id: z.string(),
    y_property_id: z.string().nullable(),
    group_by_property_id: z.string().nullable(),
    query_ms: z.number().nonnegative(),
  })
  .openapi('ChartAggregateResponse');
export type ChartAggregateResponse = z.infer<typeof ChartAggregateResponseSchema>;

// ---------------------------------------------------------------------------
// Form View Contracts (P-M06-01) — Unlimited Forms (R1)
// ---------------------------------------------------------------------------

export const FormQuestionSchema = z
  .object({
    id: z.string().min(1).max(128),
    property_id: z.string().min(1).max(200),
    label: z.string().trim().min(1).max(300),
    help_text: z.string().max(1000).optional().default(''),
    required: z.boolean().optional().default(false),
    hidden: z.boolean().optional().default(false),
    order: z.number().int().nonnegative().optional().default(0),
  })
  .openapi('FormQuestion');
export type FormQuestion = z.infer<typeof FormQuestionSchema>;

export const FormViewConfigSchema = z
  .object({
    title: z.string().max(300).optional().default('Untitled Form'),
    description: z.string().max(2000).optional().default(''),
    confirmation_message: z
      .string()
      .max(1000)
      .optional()
      .default('Thanks! Your response has been recorded.'),
    is_public: z.boolean().optional().default(false),
    accept_responses: z.boolean().optional().default(true),
    share_slug: z
      .string()
      .regex(
        /^[a-zA-Z0-9_-]{3,80}$/,
        'share_slug must be 3-80 alphanumeric, dash, or underscore characters',
      )
      .optional(),
    questions: z.array(FormQuestionSchema).optional().default([]),
  })
  .openapi('FormViewConfig');
export type FormViewConfig = z.infer<typeof FormViewConfigSchema>;

export const PublicFormQuestionSchema = z
  .object({
    id: z.string(),
    property_id: z.string(),
    property_type: PropertyTypeSchema,
    label: z.string(),
    help_text: z.string(),
    required: z.boolean(),
    options: z.array(SelectOptionSchema).optional(),
  })
  .openapi('PublicFormQuestion');
export type PublicFormQuestion = z.infer<typeof PublicFormQuestionSchema>;

export const PublicFormMetaResponseSchema = z
  .object({
    view_id: uuidV7Schema,
    collection_id: uuidV7Schema,
    share_slug: z.string(),
    title: z.string(),
    description: z.string(),
    confirmation_message: z.string(),
    is_public: z.boolean(),
    accept_responses: z.boolean(),
    questions: z.array(PublicFormQuestionSchema),
  })
  .openapi('PublicFormMetaResponse');
export type PublicFormMetaResponse = z.infer<typeof PublicFormMetaResponseSchema>;

export const FormSubmitRequestSchema = z
  .object({
    /** Map of property_id (or question_id) -> submitted answer value */
    answers: z.record(z.string(), z.unknown()),
    submitter_name: z.string().trim().max(200).optional(),
    submitter_email: z.string().trim().email().max(320).optional(),
  })
  .openapi('FormSubmitRequest');
export type FormSubmitRequest = z.infer<typeof FormSubmitRequestSchema>;

export const FormSubmitResponseSchema = z
  .object({
    submitted: z.literal(true),
    row_id: uuidV7Schema,
    collection_id: uuidV7Schema,
    title: z.string(),
    confirmation_message: z.string(),
    submitted_at: z.string().datetime(),
  })
  .openapi('FormSubmitResponse');
export type FormSubmitResponse = z.infer<typeof FormSubmitResponseSchema>;

// ---------------------------------------------------------------------------
// Dashboard View Contracts (P-M07-05) — Unlocked Free (R1)
// ---------------------------------------------------------------------------

export const DashboardKpiAggregationSchema = z
  .enum(['count', 'sum', 'avg', 'min', 'max', 'percent_checked'])
  .openapi('DashboardKpiAggregation');
export type DashboardKpiAggregation = z.infer<typeof DashboardKpiAggregationSchema>;

export const DashboardWidgetKindSchema = z
  .enum(['kpi', 'chart', 'linked_view'])
  .openapi('DashboardWidgetKind');
export type DashboardWidgetKind = z.infer<typeof DashboardWidgetKindSchema>;

export const DashboardEmbeddedViewTypeSchema = z
  .enum(['table', 'board', 'list', 'calendar'])
  .openapi('DashboardEmbeddedViewType');
export type DashboardEmbeddedViewType = z.infer<typeof DashboardEmbeddedViewTypeSchema>;

export const DashboardKpiConfigSchema = z
  .object({
    aggregation: DashboardKpiAggregationSchema.default('count'),
    property_id: z.string().min(1).max(200).nullable().optional().default(null),
    filter: DatabaseFilterSchema.nullable().optional().default(null),
    accent_color: PropertyOptionColorSchema.optional().default('default'),
    prefix: z.string().max(32).optional().default(''),
    suffix: z.string().max(32).optional().default(''),
  })
  .strict()
  .openapi('DashboardKpiConfig');
export type DashboardKpiConfig = z.infer<typeof DashboardKpiConfigSchema>;

export const DashboardChartWidgetConfigSchema = z
  .object({
    chart_type: ChartTypeSchema.default('vertical_bar'),
    x_property_id: z.string().min(1).max(200).nullable().optional().default(null),
    y_property_id: z.string().min(1).max(200).nullable().optional().default(null),
    aggregation: ChartAggregationFnSchema.default('count'),
    group_by_property_id: z.string().min(1).max(200).nullable().optional().default(null),
    date_bucket: ChartDateBucketSchema.optional().default('month'),
    sort_by: ChartSortBySchema.optional().default('x_asc'),
    palette: ChartColorPaletteSchema.optional().default('colorful'),
    show_legend: z.boolean().optional().default(true),
    show_data_labels: z.boolean().optional().default(false),
    omit_zero_values: z.boolean().optional().default(false),
    filter: DatabaseFilterSchema.nullable().optional().default(null),
  })
  .strict()
  .openapi('DashboardChartWidgetConfig');
export type DashboardChartWidgetConfig = z.infer<typeof DashboardChartWidgetConfigSchema>;

export const DashboardLinkedViewConfigSchema = z
  .object({
    /** Target collection ID; null/omitted means the current database */
    source_collection_id: uuidV7Schema.nullable().optional().default(null),
    view_type: DashboardEmbeddedViewTypeSchema.default('table'),
    filter: DatabaseFilterSchema.nullable().optional().default(null),
    limit: z.number().int().min(1).max(100).optional().default(10),
  })
  .strict()
  .openapi('DashboardLinkedViewConfig');
export type DashboardLinkedViewConfig = z.infer<typeof DashboardLinkedViewConfigSchema>;

export const DashboardWidgetSchema = z
  .discriminatedUnion('kind', [
    z
      .object({
        id: z.string().min(1).max(128),
        kind: z.literal('kpi'),
        title: z.string().trim().min(1).max(200),
        colSpan: z.number().int().min(2).max(12).default(4),
        rowSpan: z.number().int().min(1).max(6).default(1),
        kpi: DashboardKpiConfigSchema,
      })
      .strict(),
    z
      .object({
        id: z.string().min(1).max(128),
        kind: z.literal('chart'),
        title: z.string().trim().min(1).max(200),
        colSpan: z.number().int().min(4).max(12).default(6),
        rowSpan: z.number().int().min(1).max(6).default(2),
        chart: DashboardChartWidgetConfigSchema,
      })
      .strict(),
    z
      .object({
        id: z.string().min(1).max(128),
        kind: z.literal('linked_view'),
        title: z.string().trim().min(1).max(200),
        colSpan: z.number().int().min(4).max(12).default(12),
        rowSpan: z.number().int().min(1).max(6).default(2),
        linked_view: DashboardLinkedViewConfigSchema,
      })
      .strict(),
  ])
  .openapi('DashboardWidget');
export type DashboardWidget = z.infer<typeof DashboardWidgetSchema>;

export const DashboardViewConfigSchema = z
  .object({
    widgets: z.array(DashboardWidgetSchema).max(48).default([]),
    shared_filter: DatabaseFilterSchema.nullable().optional().default(null),
    show_filter_bar: z.boolean().optional().default(true),
  })
  .strict()
  .openapi('DashboardViewConfig');
export type DashboardViewConfig = z.infer<typeof DashboardViewConfigSchema>;

// ---------------------------------------------------------------------------
// Custom View Contracts (P-M07-05) — Sandboxed HTML/CSS/JS + ACL Bridge (R1)
// ---------------------------------------------------------------------------

export const CustomViewTemplateIdSchema = z
  .enum(['blank', 'status_matrix', 'priority_scorecard', 'compact_asset_grid'])
  .openapi('CustomViewTemplateId');
export type CustomViewTemplateId = z.infer<typeof CustomViewTemplateIdSchema>;

export const CustomViewEditorModeSchema = z
  .enum(['preview', 'code', 'split'])
  .openapi('CustomViewEditorMode');
export type CustomViewEditorMode = z.infer<typeof CustomViewEditorModeSchema>;

export const CustomViewConfigSchema = z
  .object({
    html: z.string().max(200_000).default(''),
    /** Default false; even when true, writes remain strictly gated by caller's can_edit_content ACL & unlocked DB */
    allowWrites: z.boolean().default(false),
    height: z.number().int().min(200).max(1600).default(480),
    editorMode: CustomViewEditorModeSchema.optional().default('preview'),
    templateId: CustomViewTemplateIdSchema.optional().default('status_matrix'),
    templateLabel: z.string().max(120).optional().default('Status Matrix'),
  })
  .strict()
  .openapi('CustomViewConfig');
export type CustomViewConfig = z.infer<typeof CustomViewConfigSchema>;
