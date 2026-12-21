import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { TeamspaceSecurityPolicySchema } from './security.js';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const TeamspaceVisibilitySchema = z
  .enum(['open', 'closed', 'private'])
  .openapi('TeamspaceVisibility');

export type TeamspaceVisibility = z.infer<typeof TeamspaceVisibilitySchema>;

export const TeamspaceSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    name: z.string().min(1).max(200),
    icon: z.string().min(1).max(64),
    description: z.string().max(1000),
    visibility: TeamspaceVisibilitySchema,
    is_default: z.boolean(),
    security_policy: TeamspaceSecurityPolicySchema.optional().default({}),
    archived_at: z.string().datetime().nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('Teamspace');

export type Teamspace = z.infer<typeof TeamspaceSchema>;

export const CreateTeamspaceRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    name: z.string().trim().min(1).max(200),
    icon: z.string().trim().min(1).max(64).optional().default('🏛️'),
    description: z.string().max(1000).optional().default(''),
    visibility: TeamspaceVisibilitySchema.optional().default('open'),
    is_default: z.boolean().optional().default(false),
    security_policy: TeamspaceSecurityPolicySchema.optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CreateTeamspaceRequest');

export type CreateTeamspaceRequest = z.infer<typeof CreateTeamspaceRequestSchema>;

export const UpdateTeamspaceRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    name: z.string().trim().min(1).max(200).optional(),
    icon: z.string().trim().min(1).max(64).optional(),
    description: z.string().max(1000).optional(),
    visibility: TeamspaceVisibilitySchema.optional(),
    is_default: z.boolean().optional(),
    security_policy: TeamspaceSecurityPolicySchema.optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateTeamspaceRequest');

export type UpdateTeamspaceRequest = z.infer<typeof UpdateTeamspaceRequestSchema>;

export const TeamspaceMutationWorkspaceBodySchema = z
  .object({
    workspace_id: uuidV7Schema,
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('TeamspaceMutationWorkspaceBody');

export type TeamspaceMutationWorkspaceBody = z.infer<typeof TeamspaceMutationWorkspaceBodySchema>;

export const TeamspaceListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(TeamspaceSchema),
  })
  .openapi('TeamspaceListResponse');

export type TeamspaceListResponse = z.infer<typeof TeamspaceListResponseSchema>;
