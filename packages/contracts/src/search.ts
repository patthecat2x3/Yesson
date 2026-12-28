import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { IconCoverSchema } from './blocks.js';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const SearchSortSchema = z
  .enum(['relevance', 'edited_desc', 'edited_asc', 'created_desc', 'created_asc'])
  .openapi('SearchSort');

export type SearchSort = z.infer<typeof SearchSortSchema>;

export const SearchBlockTypeSchema = z.enum(['page', 'database', 'row']).openapi('SearchBlockType');

export type SearchBlockType = z.infer<typeof SearchBlockTypeSchema>;

export const SearchPropertyFilterValueSchema = z.union([z.string(), z.number(), z.boolean()]);

export type SearchPropertyFilterValue = z.infer<typeof SearchPropertyFilterValueSchema>;

export const SearchPropertyFilterSchema = z
  .object({
    property_id: z.string().trim().min(1).max(128),
    value: SearchPropertyFilterValueSchema.optional(),
    values: z.array(SearchPropertyFilterValueSchema).min(1).max(50).optional(),
  })
  .refine((v) => v.value !== undefined || (v.values !== undefined && v.values.length > 0), {
    message: 'Either value or values must be provided',
  })
  .openapi('SearchPropertyFilter');

export type SearchPropertyFilter = z.infer<typeof SearchPropertyFilterSchema>;

export const SearchQuerySchema = z
  .object({
    workspace_id: uuidV7Schema,
    query: z.string().max(500).optional().default(''),
    title_only: z.boolean().optional().default(false),
    created_by: uuidV7Schema.nullable().optional(),
    in_page_id: uuidV7Schema.nullable().optional(),
    teamspace_id: uuidV7Schema.nullable().optional(),
    date_from: z.string().datetime().nullable().optional(),
    date_to: z.string().datetime().nullable().optional(),
    block_types: z.array(SearchBlockTypeSchema).max(10).optional(),
    tags: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    property_filters: z.array(SearchPropertyFilterSchema).max(10).optional(),
    fuzzy: z.boolean().optional(),
    sort: SearchSortSchema.optional().default('relevance'),
    limit: z.number().int().min(1).max(100).optional().default(20),
    offset: z.number().int().min(0).max(10000).optional().default(0),
    search_cursor: z.string().min(1).max(512).nullable().optional(),
  })
  .openapi('SearchQuery');

export type SearchQuery = z.infer<typeof SearchQuerySchema>;
export type SearchQueryInput = z.input<typeof SearchQuerySchema>;

export const SearchMatchSourceSchema = z
  .enum(['title', 'content', 'both'])
  .openapi('SearchMatchSource');

export type SearchMatchSource = z.infer<typeof SearchMatchSourceSchema>;

export const SearchResultItemSchema = z
  .object({
    page_id: uuidV7Schema,
    block_uuid: uuidV7Schema.nullable(),
    block_type: z.string().optional(),
    title: z.string(),
    snippet: z.string(),
    snippet_html: z.string().optional(),
    icon_cover: IconCoverSchema,
    parent_id: uuidV7Schema.nullable(),
    teamspace_id: uuidV7Schema.nullable(),
    created_by: uuidV7Schema.nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
    score: z.number(),
    match_source: SearchMatchSourceSchema,
    breadcrumb_titles: z.array(z.string()),
  })
  .openapi('SearchResultItem');

export type SearchResultItem = z.infer<typeof SearchResultItemSchema>;

export const SearchResponseSchema = z
  .object({
    items: z.array(SearchResultItemSchema),
    total: z.number().int().nonnegative(),
    total_is_estimate: z.boolean().optional().default(false),
    next_cursor: z.string().nullable().optional().default(null),
    has_more: z.boolean().optional().default(false),
    used_fuzzy_fallback: z.boolean().optional(),
    query: z.string(),
    engine: z.string().min(1),
  })
  .openapi('SearchResponse');

export type SearchResponse = z.infer<typeof SearchResponseSchema>;
export type SearchResponseInput = z.input<typeof SearchResponseSchema>;
