import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { IconCoverSchema, PageSettingsSchema } from './blocks.js';
import {
  DependenciesConfigSchema,
  PageLayoutConfigSchema,
  SubItemsConfigSchema,
  TemplateRecurrenceSchema,
} from './database-advanced.js';
import { PropertyTypeSchema } from './database-properties.js';
import { TasksDatabaseConfigSchema, WikiConfigSchema } from './system-templates.js';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

// ---------------------------------------------------------------------------
// Core Database Entities
// ---------------------------------------------------------------------------

export const CollectionViewTypeSchema = z
  .enum([
    'table',
    'board',
    'list',
    'gallery',
    'calendar',
    'timeline',
    'chart',
    'feed',
    'map',
    'form',
    'dashboard',
    'custom',
  ])
  .openapi('CollectionViewType');
export type CollectionViewType = z.infer<typeof CollectionViewTypeSchema>;

export const PropertyDefSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    collection_id: uuidV7Schema,
    name: z.string().min(1).max(200),
    type: PropertyTypeSchema,
    config: z.record(z.string(), z.unknown()),
    sort_key: z.string().min(1),
    is_primary: z.boolean(),
    is_visible: z.boolean(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('PropertyDef');
export type PropertyDef = z.infer<typeof PropertyDefSchema>;

export const CollectionViewSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    collection_id: uuidV7Schema,
    name: z.string().min(1).max(200),
    type: CollectionViewTypeSchema,
    sort_key: z.string().min(1),
    filter: z.record(z.string(), z.unknown()),
    sorts: z.array(z.unknown()),
    group_by: z.record(z.string(), z.unknown()).nullable(),
    sub_group_by: z.record(z.string(), z.unknown()).nullable(),
    properties_config: z.array(z.unknown()),
    view_settings: z.record(z.string(), z.unknown()),
    default_template_id: uuidV7Schema.nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('CollectionView');
export type CollectionView = z.infer<typeof CollectionViewSchema>;

export const CollectionTemplateSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    collection_id: uuidV7Schema,
    block_id: uuidV7Schema,
    name: z.string().min(1).max(200),
    default_properties: z.record(z.string(), z.unknown()),
    is_default: z.boolean(),
    recurrence: TemplateRecurrenceSchema.nullable().optional().default(null),
    sort_key: z.string().min(1),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('CollectionTemplate');
export type CollectionTemplate = z.infer<typeof CollectionTemplateSchema>;

export const CollectionSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    block_id: uuidV7Schema,
    parent_id: uuidV7Schema.nullable(),
    teamspace_id: uuidV7Schema.nullable(),
    title: z.string(),
    description: z.string(),
    icon_cover: IconCoverSchema,
    is_inline: z.boolean(),
    is_locked: z.boolean(),
    default_template_id: uuidV7Schema.nullable(),
    sub_items_config: SubItemsConfigSchema.nullable().optional().default(null),
    dependencies_config: DependenciesConfigSchema.nullable().optional().default(null),
    page_layout: PageLayoutConfigSchema.nullable().optional().default(null),
    tasks_config: TasksDatabaseConfigSchema.nullable().optional().default(null),
    wiki_config: WikiConfigSchema.nullable().optional().default(null),
    created_by: uuidV7Schema.nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('Collection');
export type Collection = z.infer<typeof CollectionSchema>;

export const CollectionDetailSchema = CollectionSchema.extend({
  properties: z.array(PropertyDefSchema),
  views: z.array(CollectionViewSchema),
  templates: z.array(CollectionTemplateSchema),
}).openapi('CollectionDetail');
export type CollectionDetail = z.infer<typeof CollectionDetailSchema>;

export const CollectionListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(CollectionSchema),
  })
  .openapi('CollectionListResponse');
export type CollectionListResponse = z.infer<typeof CollectionListResponseSchema>;

export const DatabaseRowSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    collection_id: uuidV7Schema,
    parent_id: uuidV7Schema,
    teamspace_id: uuidV7Schema.nullable(),
    type: z.literal('row'),
    title: z.string(),
    icon_cover: IconCoverSchema,
    page_settings: PageSettingsSchema,
    properties: z.record(z.string(), z.unknown()),
    sort_key: z.string().min(1),
    is_locked: z.boolean(),
    archived_at: z.string().datetime().nullable(),
    deleted_at: z.string().datetime().nullable(),
    created_by: uuidV7Schema.nullable(),
    updated_by: uuidV7Schema.nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('DatabaseRow');
export type DatabaseRow = z.infer<typeof DatabaseRowSchema>;

export const DatabaseRowListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(DatabaseRowSchema),
    total: z.number().int().nonnegative(),
  })
  .openapi('DatabaseRowListResponse');
export type DatabaseRowListResponse = z.infer<typeof DatabaseRowListResponseSchema>;

// ---------------------------------------------------------------------------
// Collection CRUD Requests
// ---------------------------------------------------------------------------

export const InitialPropertyInputSchema = z
  .object({
    id: uuidV7Schema.optional(),
    name: z.string().trim().min(1).max(200),
    type: PropertyTypeSchema.refine((t) => t !== 'title', {
      message:
        'Initial properties cannot add a second title property (primary title is created automatically)',
    }),
    config: z.record(z.string(), z.unknown()).optional(),
    is_visible: z.boolean().optional(),
  })
  .openapi('InitialPropertyInput');
export type InitialPropertyInput = z.infer<typeof InitialPropertyInputSchema>;

export const CreateCollectionRequestSchema = z
  .object({
    id: uuidV7Schema.optional(),
    block_id: uuidV7Schema.optional(),
    title_property_id: uuidV7Schema.optional(),
    workspace_id: uuidV7Schema,
    parent_id: uuidV7Schema.nullable().optional(),
    teamspace_id: uuidV7Schema.nullable().optional(),
    title: z.string().max(500).optional().default('Untitled Database'),
    description: z.string().max(2000).optional().default(''),
    icon_cover: IconCoverSchema.optional().default({}),
    is_inline: z.boolean().optional().default(false),
    title_property_name: z.string().trim().min(1).max(200).optional().default('Name'),
    properties: z.array(InitialPropertyInputSchema).optional().default([]),
    default_view_name: z.string().trim().min(1).max(200).optional().default('Table'),
    default_view_type: CollectionViewTypeSchema.optional().default('table'),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CreateCollectionRequest');
export type CreateCollectionRequest = z.infer<typeof CreateCollectionRequestSchema>;

export const UpdateCollectionRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    title: z.string().max(500).optional(),
    description: z.string().max(2000).optional(),
    icon_cover: IconCoverSchema.optional(),
    is_inline: z.boolean().optional(),
    is_locked: z.boolean().optional(),
    default_template_id: uuidV7Schema.nullable().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateCollectionRequest');
export type UpdateCollectionRequest = z.infer<typeof UpdateCollectionRequestSchema>;

export const DatabaseWorkspaceBodySchema = z
  .object({
    workspace_id: uuidV7Schema,
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('DatabaseWorkspaceBody');
export type DatabaseWorkspaceBody = z.infer<typeof DatabaseWorkspaceBodySchema>;

// ---------------------------------------------------------------------------
// Property CRUD Requests
// ---------------------------------------------------------------------------

export const AddPropertyRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    name: z.string().trim().min(1).max(200),
    type: PropertyTypeSchema.refine((t) => t !== 'title', {
      message: 'A collection already has a single primary title property',
    }),
    config: z.record(z.string(), z.unknown()).optional(),
    is_visible: z.boolean().optional().default(true),
    before_property_id: uuidV7Schema.nullable().optional(),
    after_property_id: uuidV7Schema.nullable().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('AddPropertyRequest');
export type AddPropertyRequest = z.infer<typeof AddPropertyRequestSchema>;

export const UpdatePropertyRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    name: z.string().trim().min(1).max(200).optional(),
    config: z.record(z.string(), z.unknown()).optional(),
    is_visible: z.boolean().optional(),
    before_property_id: uuidV7Schema.nullable().optional(),
    after_property_id: uuidV7Schema.nullable().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdatePropertyRequest');
export type UpdatePropertyRequest = z.infer<typeof UpdatePropertyRequestSchema>;

export const ChangePropertyTypeRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    type: PropertyTypeSchema.refine((t) => t !== 'title', {
      message: 'Cannot change another property into a title property',
    }),
    config: z.record(z.string(), z.unknown()).optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('ChangePropertyTypeRequest');
export type ChangePropertyTypeRequest = z.infer<typeof ChangePropertyTypeRequestSchema>;

export const ChangePropertyTypeResponseSchema = z
  .object({
    property: PropertyDefSchema,
    migrated_rows: z.number().int().nonnegative(),
  })
  .openapi('ChangePropertyTypeResponse');
export type ChangePropertyTypeResponse = z.infer<typeof ChangePropertyTypeResponseSchema>;

export const DeleteDatabaseResourceResponseSchema = z
  .object({
    deleted: z.literal(true),
    id: uuidV7Schema,
  })
  .openapi('DeleteDatabaseResourceResponse');
export type DeleteDatabaseResourceResponse = z.infer<typeof DeleteDatabaseResourceResponseSchema>;

// ---------------------------------------------------------------------------
// Row CRUD Requests
// ---------------------------------------------------------------------------

export const CreateDatabaseRowRequestSchema = z
  .object({
    id: uuidV7Schema.optional(),
    workspace_id: uuidV7Schema,
    title: z.string().max(1000).optional(),
    icon_cover: IconCoverSchema.optional().default({}),
    page_settings: PageSettingsSchema.optional().default({}),
    /** Map keyed by stable `property_id` (or property name if resolved) */
    properties: z.record(z.string(), z.unknown()).optional().default({}),
    /** Explicit template to instantiate, or omit to use view/collection default */
    template_id: uuidV7Schema.nullable().optional(),
    /** Optional view ID whose `default_template_id` overrides collection default */
    view_id: uuidV7Schema.nullable().optional(),
    /** When true, skip default template resolution and create a blank row */
    skip_default_template: z.boolean().optional().default(false),
    before_row_id: uuidV7Schema.nullable().optional(),
    after_row_id: uuidV7Schema.nullable().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CreateDatabaseRowRequest');
export type CreateDatabaseRowRequest = z.infer<typeof CreateDatabaseRowRequestSchema>;

export const UpdateDatabaseRowRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    title: z.string().max(1000).optional(),
    icon_cover: IconCoverSchema.optional(),
    page_settings: PageSettingsSchema.optional(),
    is_locked: z.boolean().optional(),
    properties: z.record(z.string(), z.unknown()).optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateDatabaseRowRequest');
export type UpdateDatabaseRowRequest = z.infer<typeof UpdateDatabaseRowRequestSchema>;

// ---------------------------------------------------------------------------
// View CRUD Requests
// ---------------------------------------------------------------------------

export const CreateCollectionViewRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    name: z.string().trim().min(1).max(200),
    type: CollectionViewTypeSchema.default('table'),
    filter: z.record(z.string(), z.unknown()).optional().default({}),
    sorts: z.array(z.unknown()).optional().default([]),
    group_by: z.record(z.string(), z.unknown()).nullable().optional().default(null),
    sub_group_by: z.record(z.string(), z.unknown()).nullable().optional().default(null),
    properties_config: z.array(z.unknown()).optional().default([]),
    view_settings: z.record(z.string(), z.unknown()).optional().default({}),
    default_template_id: uuidV7Schema.nullable().optional().default(null),
    before_view_id: uuidV7Schema.nullable().optional(),
    after_view_id: uuidV7Schema.nullable().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CreateCollectionViewRequest');
export type CreateCollectionViewRequest = z.infer<typeof CreateCollectionViewRequestSchema>;

export const UpdateCollectionViewRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    name: z.string().trim().min(1).max(200).optional(),
    type: CollectionViewTypeSchema.optional(),
    filter: z.record(z.string(), z.unknown()).optional(),
    sorts: z.array(z.unknown()).optional(),
    group_by: z.record(z.string(), z.unknown()).nullable().optional(),
    sub_group_by: z.record(z.string(), z.unknown()).nullable().optional(),
    properties_config: z.array(z.unknown()).optional(),
    view_settings: z.record(z.string(), z.unknown()).optional(),
    default_template_id: uuidV7Schema.nullable().optional(),
    before_view_id: uuidV7Schema.nullable().optional(),
    after_view_id: uuidV7Schema.nullable().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateCollectionViewRequest');
export type UpdateCollectionViewRequest = z.infer<typeof UpdateCollectionViewRequestSchema>;

// ---------------------------------------------------------------------------
// Database Template CRUD Requests (P-M03-05)
// ---------------------------------------------------------------------------

export const CollectionTemplateListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(CollectionTemplateSchema),
  })
  .openapi('CollectionTemplateListResponse');
export type CollectionTemplateListResponse = z.infer<typeof CollectionTemplateListResponseSchema>;

export const CreateCollectionTemplateRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    name: z.string().trim().min(1).max(200),
    icon_cover: IconCoverSchema.optional().default({}),
    default_properties: z.record(z.string(), z.unknown()).optional().default({}),
    is_default: z.boolean().optional().default(false),
    recurrence: TemplateRecurrenceSchema.nullable().optional(),
    view_id: uuidV7Schema.nullable().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CreateCollectionTemplateRequest');
export type CreateCollectionTemplateRequest = z.infer<typeof CreateCollectionTemplateRequestSchema>;

export const UpdateCollectionTemplateRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    name: z.string().trim().min(1).max(200).optional(),
    icon_cover: IconCoverSchema.optional(),
    default_properties: z.record(z.string(), z.unknown()).optional(),
    is_default: z.boolean().optional(),
    recurrence: TemplateRecurrenceSchema.nullable().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateCollectionTemplateRequest');
export type UpdateCollectionTemplateRequest = z.infer<typeof UpdateCollectionTemplateRequestSchema>;

export const ApplyTemplateToRowRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    template_id: uuidV7Schema,
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('ApplyTemplateToRowRequest');
export type ApplyTemplateToRowRequest = z.infer<typeof ApplyTemplateToRowRequestSchema>;
