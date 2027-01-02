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
    avatar_url: z.string().nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('User');

export type User = z.infer<typeof UserSchema>;

const INTERNAL_AVATAR_PATH_PATTERN =
  /^\/(?:internal\/blobs|api\/media)\/[\w-][\w.-]*(?:\/[\w-][\w.-]*)*(?:\?[\w=&%.~+-]*)?$/;

/**
 * True for avatar locations that are safe to store and render for other users: absolute
 * `http(s)` URLs without embedded credentials, or a media path on this server. Path segments
 * cannot start with a dot, so `..` can never point an avatar at another endpoint.
 */
export function isSafeAvatarUrl(value: string): boolean {
  if (INTERNAL_AVATAR_PATH_PATTERN.test(value)) return true;
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.hostname.length > 0 &&
      parsed.username === '' &&
      parsed.password === ''
    );
  } catch {
    return false;
  }
}

export const UpdateCurrentUserProfileRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    avatar_url: z
      .string()
      .trim()
      .max(2048)
      .refine(isSafeAvatarUrl, {
        message: 'avatar_url must be an http(s) URL or an uploaded media path',
      })
      .nullable()
      .optional(),
  })
  .refine((body) => body.name !== undefined || body.avatar_url !== undefined, {
    message: 'Provide name or avatar_url',
  })
  .openapi('UpdateCurrentUserProfileRequest');

export type UpdateCurrentUserProfileRequest = z.infer<typeof UpdateCurrentUserProfileRequestSchema>;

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
    last_activity_at: z.string().datetime().optional(),
    absolute_expires_at: z.string().datetime().optional(),
    mfa_verified_at: z.string().datetime().nullable().optional(),
  })
  .openapi('AuthSessionInfo');

export type AuthSessionInfo = z.infer<typeof AuthSessionInfoSchema>;

export const AuthSessionResponseSchema = z
  .object({
    user: UserSchema,
    session: AuthSessionInfoSchema,
    token: z.string().min(1).optional(),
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

/** Adds an existing account to the workspace by email instead of by user ID. */
export const InviteWorkspaceMemberRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    email: z.string().trim().email().max(320),
    role: WorkspaceRoleSchema.optional().default('member'),
  })
  .openapi('InviteWorkspaceMemberRequest');

export type InviteWorkspaceMemberRequest = z.infer<typeof InviteWorkspaceMemberRequestSchema>;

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

export const TeamspaceMemberRoleSchema = z.enum(['owner', 'member']).openapi('TeamspaceMemberRole');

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

// ---------------------------------------------------------------------------
// Session Management & MFA (TOTP, Recovery Codes, WebAuthn/Passkeys) — P-M13-02
// ---------------------------------------------------------------------------

export const SessionSummarySchema = z
  .object({
    id: z.string().min(1),
    user_id: uuidV7Schema,
    created_at: z.string().datetime(),
    last_activity_at: z.string().datetime(),
    expires_at: z.string().datetime(),
    absolute_expires_at: z.string().datetime(),
    ip_address: z.string().nullable(),
    user_agent: z.string().nullable(),
    mfa_verified_at: z.string().datetime().nullable(),
    is_current: z.boolean(),
  })
  .openapi('SessionSummary');

export type SessionSummary = z.infer<typeof SessionSummarySchema>;

export const ListSessionsResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(SessionSummarySchema),
  })
  .openapi('ListSessionsResponse');

export type ListSessionsResponse = z.infer<typeof ListSessionsResponseSchema>;

export const RevokeSessionResponseSchema = z
  .object({
    revoked: z.literal(true),
    session_id: z.string().min(1),
  })
  .openapi('RevokeSessionResponse');

export type RevokeSessionResponse = z.infer<typeof RevokeSessionResponseSchema>;

export const RevokeAllSessionsRequestSchema = z
  .object({
    except_current: z.boolean().optional().default(true),
  })
  .openapi('RevokeAllSessionsRequest');

export type RevokeAllSessionsRequest = z.infer<typeof RevokeAllSessionsRequestSchema>;

export const RevokeAllSessionsResponseSchema = z
  .object({
    revoked_count: z.number().int().nonnegative(),
    except_current: z.boolean(),
  })
  .openapi('RevokeAllSessionsResponse');

export type RevokeAllSessionsResponse = z.infer<typeof RevokeAllSessionsResponseSchema>;

export const MfaStatusResponseSchema = z
  .object({
    totp_enabled: z.boolean(),
    totp_pending: z.boolean(),
    passkey_count: z.number().int().nonnegative(),
    recovery_codes_remaining: z.number().int().nonnegative(),
    mfa_enrolled: z.boolean(),
    session_mfa_verified: z.boolean(),
    session_mfa_verified_at: z.string().datetime().nullable(),
  })
  .openapi('MfaStatusResponse');

export type MfaStatusResponse = z.infer<typeof MfaStatusResponseSchema>;

export const TotpEnrollResponseSchema = z
  .object({
    factor_id: uuidV7Schema,
    secret: z.string().min(16),
    otpauth_uri: z.string().min(1),
  })
  .openapi('TotpEnrollResponse');

export type TotpEnrollResponse = z.infer<typeof TotpEnrollResponseSchema>;

export const TotpCodeRequestSchema = z
  .object({
    code: z.string().trim().min(6).max(32),
  })
  .openapi('TotpCodeRequest');

export type TotpCodeRequest = z.infer<typeof TotpCodeRequestSchema>;

export const TotpVerifyResponseSchema = z
  .object({
    verified: z.literal(true),
    enabled: z.literal(true),
    mfa_verified_at: z.string().datetime(),
    recovery_codes: z.array(z.string()).optional(),
    token: z.string().min(1).optional(),
  })
  .openapi('TotpVerifyResponse');

export type TotpVerifyResponse = z.infer<typeof TotpVerifyResponseSchema>;

export const TotpDisableResponseSchema = z
  .object({
    disabled: z.literal(true),
  })
  .openapi('TotpDisableResponse');

export type TotpDisableResponse = z.infer<typeof TotpDisableResponseSchema>;

export const RecoveryCodesResponseSchema = z
  .object({
    recovery_codes: z.array(z.string().min(8)).min(1),
  })
  .openapi('RecoveryCodesResponse');

export type RecoveryCodesResponse = z.infer<typeof RecoveryCodesResponseSchema>;

export const RecoveryCodeVerifyRequestSchema = z
  .object({
    code: z.string().trim().min(6).max(64),
  })
  .openapi('RecoveryCodeVerifyRequest');

export type RecoveryCodeVerifyRequest = z.infer<typeof RecoveryCodeVerifyRequestSchema>;

export const RecoveryCodeVerifyResponseSchema = z
  .object({
    verified: z.literal(true),
    recovery_codes_remaining: z.number().int().nonnegative(),
    mfa_verified_at: z.string().datetime(),
    token: z.string().min(1).optional(),
  })
  .openapi('RecoveryCodeVerifyResponse');

export type RecoveryCodeVerifyResponse = z.infer<typeof RecoveryCodeVerifyResponseSchema>;

export const PasskeySummarySchema = z
  .object({
    id: uuidV7Schema,
    credential_id: z.string().min(1),
    label: z.string().min(1).max(120),
    device_type: z.string().min(1),
    backed_up: z.boolean(),
    transports: z.array(z.string()),
    last_used_at: z.string().datetime().nullable(),
    created_at: z.string().datetime(),
  })
  .openapi('PasskeySummary');

export type PasskeySummary = z.infer<typeof PasskeySummarySchema>;

export const PasskeyListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(PasskeySummarySchema),
  })
  .openapi('PasskeyListResponse');

export type PasskeyListResponse = z.infer<typeof PasskeyListResponseSchema>;

export const PasskeyChallengeOptionsResponseSchema = z
  .object({
    challenge_id: uuidV7Schema,
    options: z.record(z.string(), z.unknown()),
  })
  .openapi('PasskeyChallengeOptionsResponse');

export type PasskeyChallengeOptionsResponse = z.infer<typeof PasskeyChallengeOptionsResponseSchema>;

export const PasskeyRegisterVerifyRequestSchema = z
  .object({
    challenge_id: uuidV7Schema,
    label: z.string().trim().min(1).max(120).optional().default('Passkey'),
    response: z.record(z.string(), z.unknown()),
  })
  .openapi('PasskeyRegisterVerifyRequest');

export type PasskeyRegisterVerifyRequest = z.infer<typeof PasskeyRegisterVerifyRequestSchema>;

export const PasskeyAuthVerifyRequestSchema = z
  .object({
    challenge_id: uuidV7Schema,
    response: z.record(z.string(), z.unknown()),
  })
  .openapi('PasskeyAuthVerifyRequest');

export type PasskeyAuthVerifyRequest = z.infer<typeof PasskeyAuthVerifyRequestSchema>;

export const PasskeyAuthVerifyResponseSchema = z
  .object({
    verified: z.literal(true),
    credential_id: z.string().min(1),
    mfa_verified_at: z.string().datetime(),
    token: z.string().min(1).optional(),
  })
  .openapi('PasskeyAuthVerifyResponse');

export type PasskeyAuthVerifyResponse = z.infer<typeof PasskeyAuthVerifyResponseSchema>;

export const DeletePasskeyResponseSchema = z
  .object({
    deleted: z.literal(true),
    id: uuidV7Schema,
  })
  .openapi('DeletePasskeyResponse');

export type DeletePasskeyResponse = z.infer<typeof DeletePasskeyResponseSchema>;
