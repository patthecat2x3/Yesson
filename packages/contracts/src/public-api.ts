import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);

// ---------------------------------------------------------------------------
// Notion-Compatible Public REST API (/v1/*) Contracts (MS-08 Part 1)
// ---------------------------------------------------------------------------

export const NOTION_API_VERSIONS = [
  '2022-06-28',
  '2025-09-03',
  '2026-03-11',
  '2026-12-01',
] as const;
export const NotionApiVersionSchema = z.enum(NOTION_API_VERSIONS).openapi('NotionApiVersion');
export type NotionApiVersion = z.infer<typeof NotionApiVersionSchema>;
export const DEFAULT_NOTION_API_VERSION: NotionApiVersion = '2026-12-01';

export const NOTION_ERROR_CODES = [
  'invalid_json',
  'invalid_request_url',
  'invalid_request',
  'validation_error',
  'missing_version',
  'unauthorized',
  'restricted_resource',
  'object_not_found',
  'conflict_error',
  'rate_limited',
  'internal_server_error',
  'bad_gateway',
  'service_unavailable',
  'gateway_timeout',
  'database_connection_unavailable',
] as const;

export const NotionErrorCodeSchema = z.enum(NOTION_ERROR_CODES).openapi('NotionErrorCode');
export type NotionErrorCode = z.infer<typeof NotionErrorCodeSchema>;

export const NotionErrorEnvelopeSchema = z
  .object({
    object: z.literal('error'),
    status: z.number().int().min(400).max(599),
    code: NotionErrorCodeSchema,
    message: z.string(),
    request_id: z.string().optional(),
  })
  .openapi('NotionErrorEnvelope');
export type NotionErrorEnvelope = z.infer<typeof NotionErrorEnvelopeSchema>;

export const NOTION_COLORS = [
  'default',
  'gray',
  'brown',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'red',
  'gray_background',
  'brown_background',
  'orange_background',
  'yellow_background',
  'green_background',
  'blue_background',
  'purple_background',
  'pink_background',
  'red_background',
] as const;

export const NotionColorSchema = z.enum(NOTION_COLORS).openapi('NotionColor');
export type NotionColor = z.infer<typeof NotionColorSchema>;

export const NotionAnnotationsSchema = z
  .object({
    bold: z.boolean().default(false),
    italic: z.boolean().default(false),
    strikethrough: z.boolean().default(false),
    underline: z.boolean().default(false),
    code: z.boolean().default(false),
    color: NotionColorSchema.default('default'),
  })
  .openapi('NotionAnnotations');
export type NotionAnnotations = z.infer<typeof NotionAnnotationsSchema>;

export const NotionPartialUserSchema = z
  .object({
    object: z.literal('user'),
    id: z.string(),
  })
  .openapi('NotionPartialUser');
export type NotionPartialUser = z.infer<typeof NotionPartialUserSchema>;

export const NotionUserSchema = z
  .object({
    object: z.literal('user'),
    id: z.string(),
    type: z.enum(['person', 'bot']),
    name: z.string().nullable(),
    avatar_url: z.string().nullable(),
    person: z
      .object({
        email: z.string().optional(),
      })
      .optional(),
    bot: z
      .object({
        owner: z.union([
          z.object({ type: z.literal('workspace'), workspace: z.literal(true) }),
          z.object({ type: z.literal('user'), user: NotionPartialUserSchema }),
        ]),
        workspace_id: z.string().optional(),
        workspace_name: z.string().nullable().optional(),
      })
      .optional(),
  })
  .openapi('NotionUser');
export type NotionUser = z.infer<typeof NotionUserSchema>;

export const NotionDateObjectSchema = z
  .object({
    start: z.string(),
    end: z.string().nullable().optional(),
    time_zone: z.string().nullable().optional(),
  })
  .openapi('NotionDateObject');
export type NotionDateObject = z.infer<typeof NotionDateObjectSchema>;

// Strictly excludes Notion AI `agent` mentions per R1
export const NotionMentionSchema = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('user'), user: z.record(z.string(), z.unknown()) }),
    z.object({ type: z.literal('page'), page: z.object({ id: z.string() }) }),
    z.object({ type: z.literal('database'), database: z.object({ id: z.string() }) }),
    z.object({ type: z.literal('date'), date: NotionDateObjectSchema }),
    z.object({ type: z.literal('link_preview'), link_preview: z.object({ url: z.string() }) }),
    z.object({ type: z.literal('link_mention'), link_mention: z.record(z.string(), z.unknown()) }),
    z.object({ type: z.literal('custom_emoji'), custom_emoji: z.record(z.string(), z.unknown()) }),
  ])
  .openapi('NotionMention');
export type NotionMention = z.infer<typeof NotionMentionSchema>;

export const NotionRichTextInputSchema = z
  .object({
    type: z.enum(['text', 'mention', 'equation']).optional(),
    text: z
      .object({
        content: z.string().max(2000),
        link: z
          .object({ url: z.string().max(2000) })
          .nullable()
          .optional(),
      })
      .optional(),
    mention: NotionMentionSchema.optional(),
    equation: z
      .object({
        expression: z.string().max(1000),
      })
      .optional(),
    annotations: NotionAnnotationsSchema.partial().optional(),
    plain_text: z.string().max(2000).optional(),
    href: z.string().max(2000).nullable().optional(),
  })
  .openapi('NotionRichTextInput');
export type NotionRichTextInput = z.infer<typeof NotionRichTextInputSchema>;

export const NotionRichTextSchema = z
  .object({
    type: z.enum(['text', 'mention', 'equation']),
    text: z
      .object({
        content: z.string(),
        link: z.object({ url: z.string() }).nullable(),
      })
      .optional(),
    mention: NotionMentionSchema.optional(),
    equation: z.object({ expression: z.string() }).optional(),
    annotations: NotionAnnotationsSchema,
    plain_text: z.string(),
    href: z.string().nullable(),
  })
  .openapi('NotionRichText');
export type NotionRichText = z.infer<typeof NotionRichTextSchema>;

export const NotionIconSchema = z
  .union([
    z.object({ type: z.literal('emoji'), emoji: z.string() }),
    z.object({ type: z.literal('external'), external: z.object({ url: z.string() }) }),
    z.object({
      type: z.literal('file'),
      file: z.object({ url: z.string(), expiry_time: z.string().optional() }),
    }),
  ])
  .nullable()
  .openapi('NotionIcon');
export type NotionIcon = z.infer<typeof NotionIconSchema>;

export const NotionCoverSchema = z
  .union([
    z.object({ type: z.literal('external'), external: z.object({ url: z.string() }) }),
    z.object({
      type: z.literal('file'),
      file: z.object({ url: z.string(), expiry_time: z.string().optional() }),
    }),
  ])
  .nullable()
  .openapi('NotionCover');
export type NotionCover = z.infer<typeof NotionCoverSchema>;

export const NotionParentSchema = z
  .union([
    z.object({ type: z.literal('page_id'), page_id: z.string() }),
    z.object({ type: z.literal('database_id'), database_id: z.string() }),
    z.object({
      type: z.literal('data_source_id'),
      data_source_id: z.string(),
      database_id: z.string().optional(),
    }),
    z.object({ type: z.literal('block_id'), block_id: z.string() }),
    z.object({ type: z.literal('workspace'), workspace: z.literal(true) }),
  ])
  .openapi('NotionParent');
export type NotionParent = z.infer<typeof NotionParentSchema>;

export const NotionPageSchema = z
  .object({
    object: z.literal('page'),
    id: z.string(),
    created_time: z.string(),
    last_edited_time: z.string(),
    created_by: NotionPartialUserSchema,
    last_edited_by: NotionPartialUserSchema,
    cover: NotionCoverSchema,
    icon: NotionIconSchema,
    parent: NotionParentSchema,
    archived: z.boolean().optional(),
    in_trash: z.boolean(),
    is_locked: z.boolean().optional(),
    properties: z.record(z.string(), z.unknown()),
    url: z.string(),
    public_url: z.string().nullable().optional(),
  })
  .openapi('NotionPage');
export type NotionPage = z.infer<typeof NotionPageSchema>;

export const NotionBlockSchema = z
  .object({
    object: z.literal('block'),
    id: z.string(),
    parent: NotionParentSchema,
    created_time: z.string(),
    last_edited_time: z.string(),
    created_by: NotionPartialUserSchema,
    last_edited_by: NotionPartialUserSchema,
    has_children: z.boolean(),
    archived: z.boolean().optional(),
    in_trash: z.boolean(),
    type: z.string(),
  })
  .passthrough()
  .openapi('NotionBlock');
export type NotionBlock = z.infer<typeof NotionBlockSchema>;

export const NotionDatabaseSchema = z
  .object({
    object: z.literal('database'),
    id: z.string(),
    created_time: z.string(),
    last_edited_time: z.string(),
    created_by: NotionPartialUserSchema,
    last_edited_by: NotionPartialUserSchema,
    title: z.array(NotionRichTextSchema),
    description: z.array(NotionRichTextSchema),
    icon: NotionIconSchema,
    cover: NotionCoverSchema,
    properties: z.record(z.string(), z.unknown()),
    data_sources: z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
        }),
      )
      .optional(),
    parent: NotionParentSchema,
    url: z.string(),
    archived: z.boolean().optional(),
    in_trash: z.boolean(),
    is_inline: z.boolean(),
    public_url: z.string().nullable().optional(),
  })
  .openapi('NotionDatabase');
export type NotionDatabase = z.infer<typeof NotionDatabaseSchema>;

export const NotionDataSourceSchema = z
  .object({
    object: z.literal('data_source'),
    id: z.string(),
    created_time: z.string(),
    last_edited_time: z.string(),
    created_by: NotionPartialUserSchema,
    last_edited_by: NotionPartialUserSchema,
    title: z.array(NotionRichTextSchema),
    description: z.array(NotionRichTextSchema),
    icon: NotionIconSchema,
    properties: z.record(z.string(), z.unknown()),
    parent: NotionParentSchema,
    database_parent: NotionParentSchema.optional(),
    archived: z.boolean().optional(),
    in_trash: z.boolean(),
    url: z.string(),
  })
  .openapi('NotionDataSource');
export type NotionDataSource = z.infer<typeof NotionDataSourceSchema>;

export const NotionCommentSchema = z
  .object({
    object: z.literal('comment'),
    id: z.string(),
    parent: NotionParentSchema,
    discussion_id: z.string(),
    created_time: z.string(),
    last_edited_time: z.string(),
    created_by: NotionPartialUserSchema,
    rich_text: z.array(NotionRichTextSchema),
  })
  .openapi('NotionComment');
export type NotionComment = z.infer<typeof NotionCommentSchema>;

export const NotionListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(z.unknown()),
    next_cursor: z.string().nullable(),
    has_more: z.boolean(),
    type: z.string(),
    request_id: z.string().optional(),
  })
  .passthrough()
  .openapi('NotionListResponse');
export type NotionListResponse = z.infer<typeof NotionListResponseSchema>;

// ---------------------------------------------------------------------------
// Public API Request Payloads
// ---------------------------------------------------------------------------

export const NotionCreatePageRequestSchema = z
  .object({
    parent: z.union([
      z.object({ type: z.literal('page_id').optional(), page_id: z.string() }),
      z.object({ type: z.literal('database_id').optional(), database_id: z.string() }),
      z.object({ type: z.literal('data_source_id').optional(), data_source_id: z.string() }),
      z.object({ type: z.literal('workspace').optional(), workspace: z.literal(true) }),
    ]),
    properties: z.record(z.string(), z.unknown()).optional().default({}),
    children: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
    icon: NotionIconSchema.optional(),
    cover: NotionCoverSchema.optional(),
  })
  .openapi('NotionCreatePageRequest');
export type NotionCreatePageRequest = z.infer<typeof NotionCreatePageRequestSchema>;

export const NotionUpdatePageRequestSchema = z
  .object({
    properties: z.record(z.string(), z.unknown()).optional(),
    in_trash: z.boolean().optional(),
    archived: z.boolean().optional(),
    is_locked: z.boolean().optional(),
    icon: NotionIconSchema.optional(),
    cover: NotionCoverSchema.optional(),
  })
  .openapi('NotionUpdatePageRequest');
export type NotionUpdatePageRequest = z.infer<typeof NotionUpdatePageRequestSchema>;

export const NotionMovePageRequestSchema = z
  .object({
    parent: z.union([
      z.object({ type: z.literal('page_id').optional(), page_id: z.string() }),
      z.object({ type: z.literal('database_id').optional(), database_id: z.string() }),
      z.object({ type: z.literal('data_source_id').optional(), data_source_id: z.string() }),
      z.object({ type: z.literal('workspace').optional(), workspace: z.literal(true) }),
    ]),
  })
  .openapi('NotionMovePageRequest');
export type NotionMovePageRequest = z.infer<typeof NotionMovePageRequestSchema>;

export const NotionAppendBlockChildrenRequestSchema = z
  .object({
    children: z.array(z.record(z.string(), z.unknown())).min(1).max(100),
    after: z.string().optional(),
  })
  .openapi('NotionAppendBlockChildrenRequest');
export type NotionAppendBlockChildrenRequest = z.infer<
  typeof NotionAppendBlockChildrenRequestSchema
>;

export const NotionCreateDatabaseRequestSchema = z
  .object({
    parent: z.union([
      z.object({ type: z.literal('page_id').optional(), page_id: z.string() }),
      z.object({ type: z.literal('workspace').optional(), workspace: z.literal(true) }),
    ]),
    title: z.array(NotionRichTextInputSchema).max(100).optional().default([]),
    description: z.array(NotionRichTextInputSchema).max(100).optional(),
    properties: z.record(z.string(), z.record(z.string(), z.unknown())).optional().default({}),
    initial_data_source: z
      .object({
        properties: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
      })
      .optional(),
    icon: NotionIconSchema.optional(),
    cover: NotionCoverSchema.optional(),
    is_inline: z.boolean().optional().default(false),
  })
  .openapi('NotionCreateDatabaseRequest');
export type NotionCreateDatabaseRequest = z.infer<typeof NotionCreateDatabaseRequestSchema>;

export const NotionUpdateDatabaseRequestSchema = z
  .object({
    title: z.array(NotionRichTextInputSchema).max(100).optional(),
    description: z.array(NotionRichTextInputSchema).max(100).optional(),
    properties: z.record(z.string(), z.record(z.string(), z.unknown()).nullable()).optional(),
    icon: NotionIconSchema.optional(),
    cover: NotionCoverSchema.optional(),
    is_inline: z.boolean().optional(),
    is_locked: z.boolean().optional(),
    in_trash: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .openapi('NotionUpdateDatabaseRequest');
export type NotionUpdateDatabaseRequest = z.infer<typeof NotionUpdateDatabaseRequestSchema>;

export const NotionQueryDatabaseRequestSchema = z
  .object({
    filter: z.record(z.string(), z.unknown()).optional(),
    sorts: z.array(z.record(z.string(), z.unknown())).max(10).optional(),
    start_cursor: z.string().max(4096).optional(),
    page_size: z.coerce.number().int().min(1).max(100).optional().default(100),
    filter_properties: z.array(z.string()).optional(),
    archived: z.boolean().optional(),
    in_trash: z.boolean().optional(),
  })
  .openapi('NotionQueryDatabaseRequest');
export type NotionQueryDatabaseRequest = z.infer<typeof NotionQueryDatabaseRequestSchema>;

export const NotionSearchRequestSchema = z
  .object({
    query: z.string().max(500).optional().default(''),
    filter: z
      .object({
        property: z.literal('object'),
        value: z.enum(['page', 'database', 'data_source']),
      })
      .optional(),
    sort: z
      .object({
        direction: z.enum(['ascending', 'descending']),
        timestamp: z.literal('last_edited_time'),
      })
      .optional(),
    start_cursor: z.string().max(4096).optional(),
    page_size: z.coerce.number().int().min(1).max(100).optional().default(100),
    filter_properties: z.array(z.string()).optional(),
  })
  .openapi('NotionSearchRequest');
export type NotionSearchRequest = z.infer<typeof NotionSearchRequestSchema>;

export const NotionCreateCommentRequestSchema = z
  .object({
    parent: z
      .object({
        type: z.literal('page_id').optional(),
        page_id: z.string(),
      })
      .optional(),
    discussion_id: z.string().optional(),
    rich_text: z.array(NotionRichTextInputSchema).min(1).max(100),
  })
  .refine((val) => Boolean(val.parent?.page_id || val.discussion_id), {
    message: 'Either parent.page_id or discussion_id is required',
  })
  .openapi('NotionCreateCommentRequest');
export type NotionCreateCommentRequest = z.infer<typeof NotionCreateCommentRequestSchema>;
