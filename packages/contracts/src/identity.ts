import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { PermissionLevelSchema } from './permissions.js';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const WorkspaceRoleSchema = z
  .enum(['workspace_owner', 'membership_admin', 'member', 'guest'])
  .openapi('WorkspaceRole');

export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

export const UserSchema = z
  .object({
    id: uuidV7Schema,
    email: z.string().email(),
    email_verified: z.boolean(),
    name: z.string().min(1).max(200),
    avatar_url: z.string().url().nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('User');

export type User = z.infer<typeof UserSchema>;

export const SignUpEmailRequestSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(8).max(256),
    name: z.string().trim().min(1).max(200),
    avatar_url: z.string().url().nullable().optional(),
  })
  .openapi('SignUpEmailRequest');

export type SignUpEmailRequest = z.infer<typeof SignUpEmailRequestSchema>;

export const SignInEmailRequestSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(1).max(256),
    workspace_id: uuidV7Schema.optional(),
    break_glass: z.boolean().optional(),
  })
  .openapi('SignInEmailRequest');

export type SignInEmailRequest = z.infer<typeof SignInEmailRequestSchema>;

export const PasswordResetRequestSchema = z
  .object({
    email: z.string().trim().email().max(320),
    redirect_to: z.string().url().optional(),
  })
  .openapi('PasswordResetRequest');

export type PasswordResetRequest = z.infer<typeof PasswordResetRequestSchema>;

export const PasswordResetConfirmRequestSchema = z
  .object({
    token: z.string().min(1).max(512),
    new_password: z.string().min(8).max(256),
  })
  .openapi('PasswordResetConfirmRequest');

export type PasswordResetConfirmRequest = z.infer<typeof PasswordResetConfirmRequestSchema>;

export const GoogleOidcSignInRequestSchema = z
  .object({
    callback_url: z.string().url().optional(),
    error_callback_url: z.string().url().optional(),
  })
  .openapi('GoogleOidcSignInRequest');

export type GoogleOidcSignInRequest = z.infer<typeof GoogleOidcSignInRequestSchema>;

export const AuthSessionInfoSchema = z
  .object({
    id: z.string().min(1),
    user_id: uuidV7Schema,
    expires_at: z.string().datetime(),
  })
  .openapi('AuthSessionInfo');

export type AuthSessionInfo = z.infer<typeof AuthSessionInfoSchema>;

export const AuthSessionResponseSchema = z
  .object({
    user: UserSchema,
    session: AuthSessionInfoSchema,
  })
  .openapi('AuthSessionResponse');

export type AuthSessionResponse = z.infer<typeof AuthSessionResponseSchema>;

export const WorkspaceMemberStatusSchema = z
  .enum(['active', 'suspended'])
  .openapi('WorkspaceMemberStatus');

export type WorkspaceMemberStatus = z.infer<typeof WorkspaceMemberStatusSchema>;

export const WorkspaceMemberSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    user_id: uuidV7Schema,
    role: WorkspaceRoleSchema,
    status: WorkspaceMemberStatusSchema.default('active'),
    scim_managed: z.boolean().default(false),
    external_id: z.string().nullable().default(null),
    invited_by: uuidV7Schema.nullable(),
    joined_at: z.string().datetime(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
    user: UserSchema.optional(),
  })
  .openapi('WorkspaceMember');

export type WorkspaceMember = z.infer<typeof WorkspaceMemberSchema>;

export const AddWorkspaceMemberRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    user_id: uuidV7Schema,
    role: WorkspaceRoleSchema.optional().default('member'),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('AddWorkspaceMemberRequest');

export type AddWorkspaceMemberRequest = z.infer<typeof AddWorkspaceMemberRequestSchema>;

export const UpdateWorkspaceMemberRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    role: WorkspaceRoleSchema,
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateWorkspaceMemberRequest');

export type UpdateWorkspaceMemberRequest = z.infer<typeof UpdateWorkspaceMemberRequestSchema>;

export const WorkspaceMemberListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(WorkspaceMemberSchema),
  })
  .openapi('WorkspaceMemberListResponse');

export type WorkspaceMemberListResponse = z.infer<typeof WorkspaceMemberListResponseSchema>;

export const WorkspaceGroupSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    name: z.string().min(1).max(200),
    description: z.string().max(1000),
    icon: z.string().min(1).max(64),
    created_by: uuidV7Schema.nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
    member_ids: z.array(uuidV7Schema).optional(),
  })
  .openapi('WorkspaceGroup');

export type WorkspaceGroup = z.infer<typeof WorkspaceGroupSchema>;

export const CreateWorkspaceGroupRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    name: z.string().trim().min(1).max(200),
    description: z.string().max(1000).optional().default(''),
    icon: z.string().trim().min(1).max(64).optional().default('👥'),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CreateWorkspaceGroupRequest');

export type CreateWorkspaceGroupRequest = z.infer<typeof CreateWorkspaceGroupRequestSchema>;

export const UpdateWorkspaceGroupRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(1000).optional(),
    icon: z.string().trim().min(1).max(64).optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateWorkspaceGroupRequest');

export type UpdateWorkspaceGroupRequest = z.infer<typeof UpdateWorkspaceGroupRequestSchema>;

export const WorkspaceGroupListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(WorkspaceGroupSchema),
  })
  .openapi('WorkspaceGroupListResponse');

export type WorkspaceGroupListResponse = z.infer<typeof WorkspaceGroupListResponseSchema>;

export const WorkspaceGroupMemberSchema = z
  .object({
    workspace_id: uuidV7Schema,
    group_id: uuidV7Schema,
    user_id: uuidV7Schema,
    added_by: uuidV7Schema.nullable(),
    created_at: z.string().datetime(),
  })
  .openapi('WorkspaceGroupMember');

export type WorkspaceGroupMember = z.infer<typeof WorkspaceGroupMemberSchema>;

export const AddWorkspaceGroupMemberRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    user_id: uuidV7Schema,
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('AddWorkspaceGroupMemberRequest');

export type AddWorkspaceGroupMemberRequest = z.infer<typeof AddWorkspaceGroupMemberRequestSchema>;

export const WorkspaceGroupMemberListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(WorkspaceGroupMemberSchema),
  })
  .openapi('WorkspaceGroupMemberListResponse');

export type WorkspaceGroupMemberListResponse = z.infer<
  typeof WorkspaceGroupMemberListResponseSchema
>;

export const GuestInviteStatusSchema = z
  .enum(['pending', 'accepted', 'revoked', 'expired'])
  .openapi('GuestInviteStatus');

export type GuestInviteStatus = z.infer<typeof GuestInviteStatusSchema>;

export const GuestInviteSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    email: z.string().email(),
    block_id: uuidV7Schema,
    permission_level: PermissionLevelSchema,
    token: z.string().min(1),
    status: GuestInviteStatusSchema,
    invited_by: uuidV7Schema.nullable(),
    accepted_by_user_id: uuidV7Schema.nullable(),
    expires_at: z.string().datetime().nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('GuestInvite');

export type GuestInvite = z.infer<typeof GuestInviteSchema>;

export const CreateGuestInviteRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    email: z.string().trim().email().max(320),
    block_id: uuidV7Schema,
    permission_level: PermissionLevelSchema.optional().default('can_view'),
    expires_in_days: z.number().int().min(1).max(365).optional().default(30),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CreateGuestInviteRequest');

export type CreateGuestInviteRequest = z.infer<typeof CreateGuestInviteRequestSchema>;

export const AcceptGuestInviteRequestSchema = z
  .object({
    token: z.string().min(1).max(512),
    user_id: uuidV7Schema.optional(),
  })
  .openapi('AcceptGuestInviteRequest');

export type AcceptGuestInviteRequest = z.infer<typeof AcceptGuestInviteRequestSchema>;

export const GuestInviteListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(GuestInviteSchema),
  })
  .openapi('GuestInviteListResponse');

export type GuestInviteListResponse = z.infer<typeof GuestInviteListResponseSchema>;

export const TeamspaceMemberRoleSchema = z
  .enum(['owner', 'member'])
  .openapi('TeamspaceMemberRole');

export type TeamspaceMemberRole = z.infer<typeof TeamspaceMemberRoleSchema>;

export const TeamspaceMemberSchema = z
  .object({
    workspace_id: uuidV7Schema,
    teamspace_id: uuidV7Schema,
    user_id: uuidV7Schema,
    role: TeamspaceMemberRoleSchema,
    created_at: z.string().datetime(),
  })
  .openapi('TeamspaceMember');

export type TeamspaceMember = z.infer<typeof TeamspaceMemberSchema>;

export const AddTeamspaceMemberRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    user_id: uuidV7Schema,
    role: TeamspaceMemberRoleSchema.optional().default('member'),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('AddTeamspaceMemberRequest');

export type AddTeamspaceMemberRequest = z.infer<typeof AddTeamspaceMemberRequestSchema>;
