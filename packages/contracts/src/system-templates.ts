import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { PropertyOptionColorSchema, StatusGroupKeySchema } from './database-properties.js';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

// ---------------------------------------------------------------------------
// Tasks Database & Wiki Verification Hooks Configuration (MS-06 Part 4)
// ---------------------------------------------------------------------------

export const TasksDatabaseConfigSchema = z
  .object({
    enabled: z.boolean(),
    assignee_property_id: uuidV7Schema,
    status_property_id: uuidV7Schema,
    due_date_property_id: uuidV7Schema.nullable().optional().default(null),
  })
  .openapi('TasksDatabaseConfig');
export type TasksDatabaseConfig = z.infer<typeof TasksDatabaseConfigSchema>;

export const WikiConfigSchema = z
  .object({
    enabled: z.boolean(),
    owner_property_id: uuidV7Schema.nullable().optional().default(null),
    verification_property_id: uuidV7Schema.nullable().optional().default(null),
    verified_until_property_id: uuidV7Schema.nullable().optional().default(null),
  })
  .openapi('WikiConfig');
export type WikiConfig = z.infer<typeof WikiConfigSchema>;

export const UpdateTasksConfigRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    assignee_property_id: uuidV7Schema,
    status_property_id: uuidV7Schema,
    due_date_property_id: uuidV7Schema.nullable().optional().default(null),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateTasksConfigRequest');
export type UpdateTasksConfigRequest = z.infer<typeof UpdateTasksConfigRequestSchema>;

// ---------------------------------------------------------------------------
// Built-In Free Starter System Templates (Zero Paid Marketplace, Zero AI — R1)
// ---------------------------------------------------------------------------

export const SystemTemplateIdSchema = z
  .enum([
    'projects_and_tasks',
    'wiki_docs',
    'meeting_notes',
    'issue_tracker',
    'sprints',
  ])
  .openapi('SystemTemplateId');
export type SystemTemplateId = z.infer<typeof SystemTemplateIdSchema>;

export const SystemTemplateCategorySchema = z
  .enum(['projects', 'docs', 'meetings', 'engineering'])
  .openapi('SystemTemplateCategory');
export type SystemTemplateCategory = z.infer<typeof SystemTemplateCategorySchema>;

export const SystemTemplateCatalogItemSchema = z
  .object({
    id: SystemTemplateIdSchema,
    name: z.string().min(1).max(120),
    icon: z.string().min(1).max(16),
    category: SystemTemplateCategorySchema,
    description: z.string().min(1).max(400),
    highlights: z.array(z.string().min(1).max(80)).min(1),
    creates_tasks_database: z.boolean(),
    is_free: z.literal(true),
  })
  .openapi('SystemTemplateCatalogItem');
export type SystemTemplateCatalogItem = z.infer<typeof SystemTemplateCatalogItemSchema>;

export const SystemTemplateCatalogResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(SystemTemplateCatalogItemSchema),
  })
  .openapi('SystemTemplateCatalogResponse');
export type SystemTemplateCatalogResponse = z.infer<typeof SystemTemplateCatalogResponseSchema>;

export const InstallSystemTemplateRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    template_id: SystemTemplateIdSchema,
    parent_id: uuidV7Schema.nullable().optional(),
    teamspace_id: uuidV7Schema.nullable().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('InstallSystemTemplateRequest');
export type InstallSystemTemplateRequest = z.infer<typeof InstallSystemTemplateRequestSchema>;

export const InstallSystemTemplateResponseSchema = z
  .object({
    template_id: SystemTemplateIdSchema,
    root_page_id: uuidV7Schema,
    root_title: z.string(),
    created_page_ids: z.array(uuidV7Schema),
    created_collection_ids: z.array(uuidV7Schema),
    tasks_collection_ids: z.array(uuidV7Schema),
  })
  .openapi('InstallSystemTemplateResponse');
export type InstallSystemTemplateResponse = z.infer<typeof InstallSystemTemplateResponseSchema>;

// ---------------------------------------------------------------------------
// Home "My Tasks" Rollup Across Marked Task Databases
// ---------------------------------------------------------------------------

export const MyTaskItemSchema = z
  .object({
    row_id: uuidV7Schema,
    collection_id: uuidV7Schema,
    collection_title: z.string(),
    collection_icon: z.string().nullable(),
    title: z.string(),
    status_property_id: uuidV7Schema,
    status_option_id: z.string().nullable(),
    status_name: z.string().nullable(),
    status_group: StatusGroupKeySchema.nullable(),
    status_color: PropertyOptionColorSchema.nullable(),
    due_date_property_id: uuidV7Schema.nullable(),
    due_date: z.string().nullable(),
    is_overdue: z.boolean(),
    assignee_property_id: uuidV7Schema,
    assignee_ids: z.array(z.string()),
    updated_at: z.string().datetime(),
  })
  .openapi('MyTaskItem');
export type MyTaskItem = z.infer<typeof MyTaskItemSchema>;

export const ConnectedTaskDatabaseSchema = z
  .object({
    collection_id: uuidV7Schema,
    block_id: uuidV7Schema,
    title: z.string(),
    icon: z.string().nullable(),
    assignee_property_id: uuidV7Schema,
    status_property_id: uuidV7Schema,
    due_date_property_id: uuidV7Schema.nullable(),
    task_count: z.number().int().nonnegative(),
  })
  .openapi('ConnectedTaskDatabase');
export type ConnectedTaskDatabase = z.infer<typeof ConnectedTaskDatabaseSchema>;

export const MyTasksResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(MyTaskItemSchema),
    connected_databases: z.array(ConnectedTaskDatabaseSchema),
    total: z.number().int().nonnegative(),
  })
  .openapi('MyTasksResponse');
export type MyTasksResponse = z.infer<typeof MyTasksResponseSchema>;
