import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const PUBLIC_SLUG_RESERVED = new Set([
  'api',
  'public',
  'public-data',
  'auth',
  'oauth',
  'scim',
  'v1',
  'docs',
  'health',
  'internal',
  'graph',
  'settings',
  'admin',
  'pages',
  'workspaces',
  'export',
  'import',
  'login',
  'logout',
  'signup',
]);

export const PublishSlugSchema = z
  .string()
  .trim()
  .min(3, 'Slug must be at least 3 characters')
  .max(80, 'Slug must be at most 80 characters')
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'Slug must contain only lowercase letters, digits, and single hyphens',
  )
  .refine((slug) => !PUBLIC_SLUG_RESERVED.has(slug), {
    message: 'Slug uses a reserved path name',
  })
  .openapi('PublishSlug');
export type PublishSlug = z.infer<typeof PublishSlugSchema>;

export const PublicPageHeaderConfigSchema = z
  .object({
    show_icon: z.boolean().default(true),
    show_breadcrumbs: z.boolean().default(true),
    show_search: z.boolean().default(true),
  })
  .openapi('PublicPageHeaderConfig');
export type PublicPageHeaderConfig = z.infer<typeof PublicPageHeaderConfigSchema>;

export const PublishedPageSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    block_id: uuidV7Schema,
    page_title: z.string().optional(),
    slug: PublishSlugSchema,
    public_url: z.string(),
    is_published: z.boolean(),
    include_subpages: z.boolean(),
    allow_editing: z.boolean(),
    allow_comments: z.boolean(),
    allow_duplicate_as_template: z.boolean(),
    allow_search_indexing: z.boolean(),
    expires_at: z.string().datetime().nullable(),
    header_config: PublicPageHeaderConfigSchema,
    published_by: uuidV7Schema.nullable(),
    published_at: z.string().datetime(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('PublishedPage');
export type PublishedPage = z.infer<typeof PublishedPageSchema>;

export const PublishPageRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    slug: PublishSlugSchema.optional(),
    is_published: z.boolean().optional(),
    include_subpages: z.boolean().optional(),
    allow_editing: z.boolean().optional(),
    allow_comments: z.boolean().optional(),
    allow_duplicate_as_template: z.boolean().optional(),
    allow_search_indexing: z.boolean().optional(),
    expires_at: z.string().datetime().nullable().optional(),
    header_config: PublicPageHeaderConfigSchema.partial().optional(),
    actor_id: uuidV7Schema.optional(),
  })
  .openapi('PublishPageRequest');
export type PublishPageRequest = z.infer<typeof PublishPageRequestSchema>;

export const UpdatePublishedPageRequestSchema = PublishPageRequestSchema.openapi(
  'UpdatePublishedPageRequest',
);
export type UpdatePublishedPageRequest = z.infer<typeof UpdatePublishedPageRequestSchema>;

export const PublicBreadcrumbItemSchema = z
  .object({
    id: uuidV7Schema,
    title: z.string(),
    icon: z.string().nullable().optional(),
  })
  .openapi('PublicBreadcrumbItem');
export type PublicBreadcrumbItem = z.infer<typeof PublicBreadcrumbItemSchema>;

export const PublicSubpageSummarySchema = z
  .object({
    id: uuidV7Schema,
    title: z.string(),
    icon: z.string().nullable().optional(),
    updated_at: z.string().datetime(),
  })
  .openapi('PublicSubpageSummary');
export type PublicSubpageSummary = z.infer<typeof PublicSubpageSummarySchema>;

export const PublicPageViewerCapabilitiesSchema = z
  .object({
    can_edit: z.boolean(),
    can_comment: z.boolean(),
    can_duplicate: z.boolean(),
  })
  .openapi('PublicPageViewerCapabilities');
export type PublicPageViewerCapabilities = z.infer<typeof PublicPageViewerCapabilitiesSchema>;

export const PublicPageViewResponseSchema = z
  .object({
    publish: z.object({
      slug: PublishSlugSchema,
      root_block_id: uuidV7Schema,
      include_subpages: z.boolean(),
      allow_editing: z.boolean(),
      allow_comments: z.boolean(),
      allow_duplicate_as_template: z.boolean(),
      allow_search_indexing: z.boolean(),
      expires_at: z.string().datetime().nullable(),
      header_config: PublicPageHeaderConfigSchema,
    }),
    page: z.object({
      id: uuidV7Schema,
      title: z.string(),
      icon_cover: z.record(z.string(), z.unknown()),
      page_settings: z.record(z.string(), z.unknown()),
      html: z.string(),
      updated_at: z.string().datetime(),
    }),
    breadcrumbs: z.array(PublicBreadcrumbItemSchema),
    children: z.array(PublicSubpageSummarySchema),
    robots_meta: z.enum(['index, follow', 'noindex, nofollow']),
    viewer_capabilities: PublicPageViewerCapabilitiesSchema,
  })
  .openapi('PublicPageViewResponse');
export type PublicPageViewResponse = z.infer<typeof PublicPageViewResponseSchema>;

export const PublicSubtreeSearchQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(200),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .openapi('PublicSubtreeSearchQuery');
export type PublicSubtreeSearchQuery = z.infer<typeof PublicSubtreeSearchQuerySchema>;

export const PublicSubtreeSearchHitSchema = z
  .object({
    block_id: uuidV7Schema,
    title: z.string(),
    snippet: z.string(),
    breadcrumb_titles: z.array(z.string()),
  })
  .openapi('PublicSubtreeSearchHit');
export type PublicSubtreeSearchHit = z.infer<typeof PublicSubtreeSearchHitSchema>;

export const PublicSubtreeSearchResponseSchema = z
  .object({
    slug: PublishSlugSchema,
    query: z.string(),
    total: z.number().int().nonnegative(),
    hits: z.array(PublicSubtreeSearchHitSchema),
  })
  .openapi('PublicSubtreeSearchResponse');
export type PublicSubtreeSearchResponse = z.infer<typeof PublicSubtreeSearchResponseSchema>;

export const DuplicatePublicPageRequestSchema = z
  .object({
    target_workspace_id: uuidV7Schema,
    target_parent_id: uuidV7Schema.nullable().optional(),
    actor_id: uuidV7Schema.optional(),
  })
  .openapi('DuplicatePublicPageRequest');
export type DuplicatePublicPageRequest = z.infer<typeof DuplicatePublicPageRequestSchema>;

export const DuplicatePublicPageResponseSchema = z
  .object({
    root_block_id: uuidV7Schema,
    target_workspace_id: uuidV7Schema,
    cloned_block_count: z.number().int().positive(),
    cloned_block_ids: z.array(uuidV7Schema),
  })
  .openapi('DuplicatePublicPageResponse');
export type DuplicatePublicPageResponse = z.infer<typeof DuplicatePublicPageResponseSchema>;

export const PublishedPageListResponseSchema = z
  .object({
    items: z.array(PublishedPageSchema),
  })
  .openapi('PublishedPageListResponse');
export type PublishedPageListResponse = z.infer<typeof PublishedPageListResponseSchema>;

export const EditPublicPageContentRequestSchema = z
  .object({
    page_id: uuidV7Schema.optional(),
    title: z.string().min(1).max(500).optional(),
    markdown: z.string().optional(),
    actor_id: uuidV7Schema.optional(),
  })
  .openapi('EditPublicPageContentRequest');
export type EditPublicPageContentRequest = z.infer<typeof EditPublicPageContentRequestSchema>;

export const PublicCommentRequestSchema = z
  .object({
    page_id: uuidV7Schema.optional(),
    body: z.string().trim().min(1).max(10_000),
    actor_id: uuidV7Schema.optional(),
  })
  .openapi('PublicCommentRequest');
export type PublicCommentRequest = z.infer<typeof PublicCommentRequestSchema>;
