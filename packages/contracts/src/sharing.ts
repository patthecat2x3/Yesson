import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  EffectivePermissionCapabilitiesSchema,
  EffectivePermissionLevelSchema,
  PermissionLevelSchema,
} from './permissions.js';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

/**
 * Share Menu contracts (`SDD-04` §2.3).
 *
 * General Access mirrors Notion's selector:
 * - `private`     — only explicitly invited people/groups/guests.
 * - `workspace`   — "Anyone in workspace" at `level` (never applies to guests).
 * - `public_link` — "Anyone with the link" at `level` (includes anonymous readers).
 */
export const GeneralAccessModeSchema = z
  .enum(['private', 'workspace', 'public_link'])
  .openapi('GeneralAccessMode');

export type GeneralAccessMode = z.infer<typeof GeneralAccessModeSchema>;

/** Where the effective general access value comes from. */
export const ShareAccessSourceSchema = z
  .enum(['explicit', 'inherited', 'implicit'])
  .openapi('ShareAccessSource');

export type ShareAccessSource = z.infer<typeof ShareAccessSourceSchema>;

export const ShareGeneralAccessSchema = z
  .object({
    mode: GeneralAccessModeSchema,
    level: PermissionLevelSchema.nullable(),
    source: ShareAccessSourceSchema,
    /** Block that defines the inherited value (`null` for explicit/implicit). */
    inherited_from_block_id: uuidV7Schema.nullable(),
    /** Title of that block — redacted to `null` when the actor cannot read it (zero-leak). */
    inherited_from_title: z.string().nullable(),
  })
  .openapi('ShareGeneralAccess');

export type ShareGeneralAccess = z.infer<typeof ShareGeneralAccessSchema>;

export const ShareSubjectTypeSchema = z
  .enum(['user', 'guest', 'group', 'teamspace'])
  .openapi('ShareSubjectType');

export type ShareSubjectType = z.infer<typeof ShareSubjectTypeSchema>;

export const ShareEntrySchema = z
  .object({
    rule_id: uuidV7Schema,
    subject_type: ShareSubjectTypeSchema,
    subject_id: uuidV7Schema,
    display_name: z.string(),
    email: z.string().nullable(),
    level: PermissionLevelSchema,
    inherited: z.boolean(),
    source_block_id: uuidV7Schema,
    /** Redacted to `null` when the actor cannot read the source block (zero-leak). */
    source_block_title: z.string().nullable(),
  })
  .openapi('ShareEntry');

export type ShareEntry = z.infer<typeof ShareEntrySchema>;

export const SharePendingInviteSchema = z
  .object({
    id: uuidV7Schema,
    email: z.string().email(),
    level: PermissionLevelSchema,
    created_at: z.string().datetime(),
  })
  .openapi('SharePendingInvite');

export type SharePendingInvite = z.infer<typeof SharePendingInviteSchema>;

export const ShareSnapshotSchema = z
  .object({
    workspace_id: uuidV7Schema,
    block_id: uuidV7Schema,
    title: z.string(),
    parent_id: uuidV7Schema.nullable(),
    is_top_level: z.boolean(),
    restrict_access: z.boolean(),
    actor_level: EffectivePermissionLevelSchema,
    capabilities: EffectivePermissionCapabilitiesSchema,
    general_access: ShareGeneralAccessSchema,
    entries: z.array(ShareEntrySchema),
    /** Pending guest invites (only visible to actors with `share` capability). */
    pending_invites: z.array(SharePendingInviteSchema),
  })
  .openapi('ShareSnapshot');

export type ShareSnapshot = z.infer<typeof ShareSnapshotSchema>;

export const UpdateGeneralAccessRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    mode: GeneralAccessModeSchema,
    level: PermissionLevelSchema.optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.mode !== 'private' && !val.level) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['level'],
        message: `level is required when mode is "${val.mode}"`,
      });
    }
  })
  .openapi('UpdateGeneralAccessRequest');

export type UpdateGeneralAccessRequest = z.infer<typeof UpdateGeneralAccessRequestSchema>;

export const ShareInviteRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    email: z.string().trim().email().max(320).optional(),
    group_id: uuidV7Schema.optional(),
    level: PermissionLevelSchema,
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (!!val.email === !!val.group_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Provide exactly one of email or group_id',
      });
    }
  })
  .openapi('ShareInviteRequest');

export type ShareInviteRequest = z.infer<typeof ShareInviteRequestSchema>;

export const ShareInviteResultSchema = z
  .object({
    /** `rule` when an existing member/guest/group was granted access, `guest_invite` for new external guests. */
    kind: z.enum(['rule', 'guest_invite']),
    subject_type: z.enum(['user', 'guest', 'group']),
    rule_id: uuidV7Schema.nullable(),
    invite_id: uuidV7Schema.nullable(),
    invite_token: z.string().nullable(),
    snapshot: ShareSnapshotSchema,
  })
  .openapi('ShareInviteResult');

export type ShareInviteResult = z.infer<typeof ShareInviteResultSchema>;
