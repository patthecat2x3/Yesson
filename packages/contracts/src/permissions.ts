import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const PermissionLevelSchema = z
  .enum(['full_access', 'can_edit', 'can_edit_content', 'can_comment', 'can_view'])
  .openapi('PermissionLevel');

export type PermissionLevel = z.infer<typeof PermissionLevelSchema>;

export const EffectivePermissionLevelSchema = z
  .enum(['full_access', 'can_edit', 'can_edit_content', 'can_comment', 'can_view', 'none'])
  .openapi('EffectivePermissionLevel');

export type EffectivePermissionLevel = z.infer<typeof EffectivePermissionLevelSchema>;

export const PermissionSubjectTypeSchema = z
  .enum(['workspace', 'teamspace', 'group', 'user', 'guest', 'public_link'])
  .openapi('PermissionSubjectType');

export type PermissionSubjectType = z.infer<typeof PermissionSubjectTypeSchema>;

export const PermissionActionSchema = z
  .enum(['read', 'comment', 'edit_content', 'edit', 'share', 'delete'])
  .openapi('PermissionAction');

export type PermissionAction = z.infer<typeof PermissionActionSchema>;

export const PERMISSION_LEVEL_RANK: Record<EffectivePermissionLevel, number> = {
  none: 0,
  can_view: 1,
  can_comment: 2,
  can_edit_content: 3,
  can_edit: 4,
  full_access: 5,
};

export const PERMISSION_ACTION_MIN_RANK: Record<PermissionAction, number> = {
  read: 1,
  comment: 2,
  edit_content: 3,
  edit: 4,
  share: 5,
  delete: 5,
};

export function rankToEffectivePermissionLevel(rank: number): EffectivePermissionLevel {
  if (rank >= 5) return 'full_access';
  if (rank === 4) return 'can_edit';
  if (rank === 3) return 'can_edit_content';
  if (rank === 2) return 'can_comment';
  if (rank === 1) return 'can_view';
  return 'none';
}

export function levelSatisfiesAction(
  level: EffectivePermissionLevel,
  action: PermissionAction,
): boolean {
  return PERMISSION_LEVEL_RANK[level] >= PERMISSION_ACTION_MIN_RANK[action];
}

export const PermissionRuleSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    block_id: uuidV7Schema,
    subject_type: PermissionSubjectTypeSchema,
    subject_id: uuidV7Schema.nullable(),
    level: PermissionLevelSchema,
    created_by: uuidV7Schema.nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('PermissionRule');

export type PermissionRule = z.infer<typeof PermissionRuleSchema>;

export const UpsertPermissionRuleRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    block_id: uuidV7Schema,
    subject_type: PermissionSubjectTypeSchema,
    subject_id: uuidV7Schema.nullable().optional().default(null),
    level: PermissionLevelSchema,
    actor_id: uuidV7Schema.nullable().optional(),
    /**
     * Without rules, a page is open to its whole workspace or teamspace, and its first rule
     * closes it to everyone else. Set this to add someone without closing it.
     */
    keep_general_access: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    const needsSubjectId =
      val.subject_type === 'teamspace' ||
      val.subject_type === 'group' ||
      val.subject_type === 'user' ||
      val.subject_type === 'guest';
    if (needsSubjectId && !val.subject_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['subject_id'],
        message: `subject_id is required when subject_type is "${val.subject_type}"`,
      });
    }
    if (!needsSubjectId && val.subject_id !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['subject_id'],
        message: `subject_id must be null when subject_type is "${val.subject_type}"`,
      });
    }
  })
  .openapi('UpsertPermissionRuleRequest');

export type UpsertPermissionRuleRequest = z.infer<typeof UpsertPermissionRuleRequestSchema>;

export const PermissionRuleListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(PermissionRuleSchema),
  })
  .openapi('PermissionRuleListResponse');

export type PermissionRuleListResponse = z.infer<typeof PermissionRuleListResponseSchema>;

export const EffectivePermissionCapabilitiesSchema = z
  .object({
    can_read: z.boolean(),
    can_comment: z.boolean(),
    can_edit_content: z.boolean(),
    can_edit: z.boolean(),
    can_share: z.boolean(),
    can_delete: z.boolean(),
  })
  .openapi('EffectivePermissionCapabilities');

export type EffectivePermissionCapabilities = z.infer<typeof EffectivePermissionCapabilitiesSchema>;

export const EffectivePermissionResponseSchema = z
  .object({
    workspace_id: uuidV7Schema,
    block_id: uuidV7Schema,
    actor_id: uuidV7Schema.nullable(),
    level: EffectivePermissionLevelSchema,
    inherited_from_block_id: uuidV7Schema.nullable(),
    restrict_access_boundary_id: uuidV7Schema.nullable(),
    capabilities: EffectivePermissionCapabilitiesSchema,
  })
  .openapi('EffectivePermissionResponse');

export type EffectivePermissionResponse = z.infer<typeof EffectivePermissionResponseSchema>;

export const UpdateRestrictAccessRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    restrict_access: z.boolean(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateRestrictAccessRequest');

export type UpdateRestrictAccessRequest = z.infer<typeof UpdateRestrictAccessRequestSchema>;
