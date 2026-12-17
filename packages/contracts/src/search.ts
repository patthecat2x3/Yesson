import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { IconCoverSchema } from './blocks.js';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const SearchSortSchema = z
  .enum(['relevance', 'edited_desc', 'edited_asc', 'created_desc', 'created_asc'])
  .openapi('SearchSort');

export type SearchSort = z.infer<typeof SearchSortSchema>;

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
    sort: SearchSortSchema.optional().default('relevance'),
    limit: z.number().int().min(1).max(100).optional().default(20),
    offset: z.number().int().min(0).max(10000).optional().default(0),
  })
  .openapi('SearchQuery');

export type SearchQuery = z.infer<typeof SearchQuerySchema>;

export const SearchMatchSourceSchema = z
  .enum(['title', 'content', 'both'])
  .openapi('SearchMatchSource');

export type SearchMatchSource = z.infer<typeof SearchMatchSourceSchema>;

export const SearchResultItemSchema = z
  .object({
    page_id: uuidV7Schema,
    block_uuid: uuidV7Schema.nullable(),
    title: z.string(),
    snippet: z.string(),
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
    query: z.string(),
    engine: z.string().min(1),
  })
  .openapi('SearchResponse');

export type SearchResponse = z.infer<typeof SearchResponseSchema>;
