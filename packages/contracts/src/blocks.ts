import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const WorkspaceSchema = z
  .object({
    id: uuidV7Schema,
    slug: z.string().min(1).max(120),
    name: z.string().min(1).max(200),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('Workspace');

export type Workspace = z.infer<typeof WorkspaceSchema>;

export const CreateWorkspaceRequestSchema = z
  .object({
    slug: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase alphanumeric with hyphens'),
    name: z.string().min(1).max(200),
  })
  .openapi('CreateWorkspaceRequest');

export type CreateWorkspaceRequest = z.infer<typeof CreateWorkspaceRequestSchema>;

export const UpdateWorkspaceRequestSchema = z
  .object({
    slug: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase alphanumeric with hyphens')
      .optional(),
    name: z.string().min(1).max(200).optional(),
  })
  .openapi('UpdateWorkspaceRequest');

export type UpdateWorkspaceRequest = z.infer<typeof UpdateWorkspaceRequestSchema>;

export const WorkspaceListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(WorkspaceSchema),
  })
  .openapi('WorkspaceListResponse');

export type WorkspaceListResponse = z.infer<typeof WorkspaceListResponseSchema>;

export const BlockTypeSchema = z
  .enum(['page', 'database', 'row', 'block_ref'])
  .openapi('BlockType');

export type BlockType = z.infer<typeof BlockTypeSchema>;

export const IconCoverSchema = z
  .object({
    icon: z
      .object({
        type: z.enum(['emoji', 'lucide', 'url']),
        value: z.string().min(1).max(2048),
        color: z.string().max(64).optional(),
      })
      .nullable()
      .optional(),
    cover: z
      .object({
        type: z.enum(['color', 'gradient', 'gallery', 'url']),
        value: z.string().min(1).max(2048),
        position: z.number().min(0).max(100).optional(),
      })
      .nullable()
      .optional(),
  })
  .passthrough()
  .openapi('IconCover');

export type IconCover = z.infer<typeof IconCoverSchema>;

export const PageSettingsSchema = z
  .object({
    font: z.enum(['default', 'serif', 'mono']).optional(),
    full_width: z.boolean().optional(),
    small_text: z.boolean().optional(),
    show_toc: z.boolean().optional(),
    show_page_discussions: z.boolean().optional(),
    inline_comments_mode: z.enum(['expanded', 'minimal', 'off']).optional(),
    show_backlinks: z.boolean().optional(),
    backlinks_mode: z.enum(['expanded', 'popover', 'off']).optional(),
    is_favorite: z.boolean().optional(),
  })
  .passthrough()
  .openapi('PageSettings');

export type PageSettings = z.infer<typeof PageSettingsSchema>;

export const BlockSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    teamspace_id: uuidV7Schema.nullable(),
    parent_id: uuidV7Schema.nullable(),
    type: BlockTypeSchema,
    title: z.string(),
    icon_cover: IconCoverSchema,
    page_settings: PageSettingsSchema,
    properties: z.record(z.string(), z.unknown()),
    sort_key: z.string().min(1),
    is_locked: z.boolean(),
    restrict_access: z.boolean(),
    archived_at: z.string().datetime().nullable(),
    deleted_at: z.string().datetime().nullable(),
    created_by: uuidV7Schema.nullable().optional(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('Block');

export type Block = z.infer<typeof BlockSchema>;

export const CreatePageRequestSchema = z
  .object({
    id: uuidV7Schema.optional(),
    workspace_id: uuidV7Schema,
    parent_id: uuidV7Schema.nullable().optional(),
    teamspace_id: uuidV7Schema.nullable().optional(),
    type: BlockTypeSchema.optional().default('page'),
    title: z.string().max(1000).optional().default(''),
    icon_cover: IconCoverSchema.optional().default({}),
    page_settings: PageSettingsSchema.optional().default({}),
    before_block_id: uuidV7Schema.nullable().optional(),
    after_block_id: uuidV7Schema.nullable().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CreatePageRequest');

export type CreatePageRequest = z.infer<typeof CreatePageRequestSchema>;

export const UpdatePageRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    title: z.string().max(1000).optional(),
    icon_cover: IconCoverSchema.optional(),
    page_settings: PageSettingsSchema.optional(),
    is_locked: z.boolean().optional(),
    restrict_access: z.boolean().optional(),
    archived_at: z.string().datetime().nullable().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdatePageRequest');

export type UpdatePageRequest = z.infer<typeof UpdatePageRequestSchema>;

export const MoveBlockRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    parent_id: uuidV7Schema.nullable(),
    teamspace_id: uuidV7Schema.nullable().optional(),
    before_block_id: uuidV7Schema.nullable().optional(),
    after_block_id: uuidV7Schema.nullable().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('MoveBlockRequest');

export type MoveBlockRequest = z.infer<typeof MoveBlockRequestSchema>;

export const BlockMutationWorkspaceBodySchema = z
  .object({
    workspace_id: uuidV7Schema,
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('BlockMutationWorkspaceBody');

export type BlockMutationWorkspaceBody = z.infer<typeof BlockMutationWorkspaceBodySchema>;

export const BlockListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(BlockSchema),
  })
  .openapi('BlockListResponse');

export type BlockListResponse = z.infer<typeof BlockListResponseSchema>;

export const PermanentDeleteResponseSchema = z
  .object({
    deleted: z.literal(true),
    id: uuidV7Schema,
  })
  .openapi('PermanentDeleteResponse');

export type PermanentDeleteResponse = z.infer<typeof PermanentDeleteResponseSchema>;

export const LinkKindSchema = z
  .enum(['wikilink', 'mention', 'relation', 'synced_block', 'embed'])
  .openapi('LinkKind');

export type LinkKind = z.infer<typeof LinkKindSchema>;

export const LinkSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    source_block_id: uuidV7Schema,
    source_inner_block_id: uuidV7Schema.nullable(),
    target_block_id: uuidV7Schema,
    kind: LinkKindSchema,
    created_at: z.string().datetime(),
  })
  .openapi('Link');

export type Link = z.infer<typeof LinkSchema>;

export const BlockProjectionSchema = z
  .object({
    workspace_id: uuidV7Schema,
    page_block_id: uuidV7Schema,
    block_uuid: uuidV7Schema,
    block_type: z.string().min(1),
    position: z.number().int().nonnegative(),
    plain_text: z.string(),
    updated_at: z.string().datetime(),
  })
  .openapi('BlockProjection');

export type BlockProjection = z.infer<typeof BlockProjectionSchema>;

export const SyncedBlockStateSchema = z
  .object({
    sync_group_id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    state_base64: z.string(),
    unsynced: z.boolean(),
    updated_at: z.string().datetime(),
  })
  .openapi('SyncedBlockState');

export type SyncedBlockState = z.infer<typeof SyncedBlockStateSchema>;

export const UpsertSyncedBlockRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    state_base64: z.string().min(1),
  })
  .openapi('UpsertSyncedBlockRequest');

export type UpsertSyncedBlockRequest = z.infer<typeof UpsertSyncedBlockRequestSchema>;

export const UnsyncAllResponseSchema = z
  .object({
    sync_group_id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    unsynced: z.literal(true),
  })
  .openapi('UnsyncAllResponse');

export type UnsyncAllResponse = z.infer<typeof UnsyncAllResponseSchema>;

export const DuplicatePageRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    target_workspace_id: uuidV7Schema.optional(),
    parent_id: uuidV7Schema.nullable().optional(),
    title: z.string().max(1000).optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('DuplicatePageRequest');

export type DuplicatePageRequest = z.infer<typeof DuplicatePageRequestSchema>;

export const PageSnapshotSummarySchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    block_id: uuidV7Schema,
    title: z.string(),
    label: z.string().max(200).nullable().optional(),
    state_vector_version: z.number().int().nonnegative(),
    actor_id: uuidV7Schema.nullable(),
    byte_size: z.number().int().nonnegative(),
    created_at: z.string().datetime(),
  })
  .openapi('PageSnapshotSummary');

export type PageSnapshotSummary = z.infer<typeof PageSnapshotSummarySchema>;

export const PageSnapshotDetailSchema = PageSnapshotSummarySchema.extend({
  yjs_state_base64: z.string(),
}).openapi('PageSnapshotDetail');

export type PageSnapshotDetail = z.infer<typeof PageSnapshotDetailSchema>;

export const PageSnapshotListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(PageSnapshotSummarySchema),
  })
  .openapi('PageSnapshotListResponse');

export type PageSnapshotListResponse = z.infer<typeof PageSnapshotListResponseSchema>;

export const CreateSnapshotRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    title: z.string().max(1000).optional(),
    label: z.string().max(200).nullable().optional(),
    yjs_state_base64: z.string().max(14_000_000).optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CreateSnapshotRequest');

export type CreateSnapshotRequest = z.infer<typeof CreateSnapshotRequestSchema>;

export const RestoreSnapshotRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('RestoreSnapshotRequest');

export type RestoreSnapshotRequest = z.infer<typeof RestoreSnapshotRequestSchema>;

export const RestoreSnapshotResponseSchema = z
  .object({
    restored: z.literal(true),
    snapshot_id: uuidV7Schema,
    block_id: uuidV7Schema,
    new_version: z.number().int().nonnegative(),
    pre_restore_snapshot_id: uuidV7Schema.nullable(),
  })
  .openapi('RestoreSnapshotResponse');

export type RestoreSnapshotResponse = z.infer<typeof RestoreSnapshotResponseSchema>;
