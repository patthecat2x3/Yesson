import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { PropertyTypeSchema, SelectOptionSchema } from './database-properties.js';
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
    values: z.record(z.number()),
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
      .regex(/^[a-zA-Z0-9_-]{3,80}$/, 'share_slug must be 3-80 alphanumeric, dash, or underscore characters')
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
    answers: z.record(z.unknown()),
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
