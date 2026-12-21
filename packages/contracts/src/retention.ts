import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const WorkspaceRetentionPolicySchema = z
  .object({
    id: uuidV7Schema.nullable(),
    workspace_id: uuidV7Schema,
    trash_retention_days: z.number().int().min(1).max(3650).nullable(),
    auto_purge_enabled: z.boolean(),
    last_purge_at: z.string().datetime().nullable(),
    last_purge_count: z.number().int().nonnegative(),
    updated_by: uuidV7Schema.nullable(),
    created_at: z.string().datetime().nullable(),
    updated_at: z.string().datetime().nullable(),
  })
  .openapi('WorkspaceRetentionPolicy');

export type WorkspaceRetentionPolicy = z.infer<typeof WorkspaceRetentionPolicySchema>;

export const UpdateWorkspaceRetentionPolicyRequestSchema = z
  .object({
    trash_retention_days: z.number().int().min(1).max(3650).nullable().optional(),
    auto_purge_enabled: z.boolean().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (
      val.auto_purge_enabled === true &&
      (val.trash_retention_days === null || val.trash_retention_days === undefined)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['trash_retention_days'],
        message: 'trash_retention_days (>= 1) is required when auto_purge_enabled is true',
      });
    }
  })
  .openapi('UpdateWorkspaceRetentionPolicyRequest');

export type UpdateWorkspaceRetentionPolicyRequest = z.infer<
  typeof UpdateWorkspaceRetentionPolicyRequestSchema
>;

export const RunTrashRetentionPurgeResponseSchema = z
  .object({
    purged_blocks: z.number().int().nonnegative(),
    workspaces_scanned: z.number().int().nonnegative(),
    cutoff_iso: z.string().datetime().nullable(),
  })
  .openapi('RunTrashRetentionPurgeResponse');

export type RunTrashRetentionPurgeResponse = z.infer<typeof RunTrashRetentionPurgeResponseSchema>;
