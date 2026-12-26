import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { WorkspaceSchema } from './blocks.js';
import { AuthSessionInfoSchema, UserSchema, WorkspaceMemberSchema } from './identity.js';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

// ---------------------------------------------------------------------------
// Domain Controls & Workspace / Teamspace Security Toggles (MS-09 Part 1)
// ---------------------------------------------------------------------------

export const DOMAIN_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export const AllowedEmailDomainSchema = z
  .object({
    domain: z
      .string()
      .trim()
      .toLowerCase()
      .min(3)
      .max(253)
      .regex(DOMAIN_REGEX, 'Must be a valid lowercase domain name (e.g. acme.com)'),
    auto_join: z.boolean().default(true),
    default_role: z.enum(['member']).default('member'),
    verified: z.boolean().default(true),
    verification_token: z.string().max(128).optional(),
    verified_at: z.string().datetime().nullable().optional(),
  })
  .openapi('AllowedEmailDomain');

export type AllowedEmailDomain = z.infer<typeof AllowedEmailDomainSchema>;

export const SecurityToggleKeySchema = z
  .enum([
    'disable_public_page_sharing',
    'disable_guest_invites',
    'disable_export',
    'disable_duplicate_to_other_workspaces',
  ])
  .openapi('SecurityToggleKey');

export type SecurityToggleKey = z.infer<typeof SecurityToggleKeySchema>;

export const SecurityPolicySourceSchema = z
  .enum(['workspace', 'teamspace', 'default'])
  .openapi('SecurityPolicySource');

export type SecurityPolicySource = z.infer<typeof SecurityPolicySourceSchema>;

export const TeamspaceSecurityPolicySchema = z
  .object({
    disable_public_page_sharing: z.boolean().nullable().optional(),
    disable_guest_invites: z.boolean().nullable().optional(),
    disable_export: z.boolean().nullable().optional(),
    disable_duplicate_to_other_workspaces: z.boolean().nullable().optional(),
  })
  .openapi('TeamspaceSecurityPolicy');

export type TeamspaceSecurityPolicy = z.infer<typeof TeamspaceSecurityPolicySchema>;

export const WorkspaceSecurityPolicySchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    enforce_sso: z.boolean(),
    owner_break_glass_enabled: z.boolean(),
    allowed_email_domains: z.array(AllowedEmailDomainSchema),
    disable_public_page_sharing: z.boolean(),
    disable_guest_invites: z.boolean(),
    disable_export: z.boolean(),
    disable_duplicate_to_other_workspaces: z.boolean(),
    updated_by: uuidV7Schema.nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('WorkspaceSecurityPolicy');

export type WorkspaceSecurityPolicy = z.infer<typeof WorkspaceSecurityPolicySchema>;

export const UpdateWorkspaceSecurityPolicyRequestSchema = z
  .object({
    enforce_sso: z.boolean().optional(),
    owner_break_glass_enabled: z.boolean().optional(),
    allowed_email_domains: z.array(AllowedEmailDomainSchema).max(200).optional(),
    disable_public_page_sharing: z.boolean().optional(),
    disable_guest_invites: z.boolean().optional(),
    disable_export: z.boolean().optional(),
    disable_duplicate_to_other_workspaces: z.boolean().optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateWorkspaceSecurityPolicyRequest');

export type UpdateWorkspaceSecurityPolicyRequest = z.infer<
  typeof UpdateWorkspaceSecurityPolicyRequestSchema
>;

export const EffectiveSecurityPolicySchema = z
  .object({
    workspace_id: uuidV7Schema,
    teamspace_id: uuidV7Schema.nullable(),
    enforce_sso: z.boolean(),
    owner_break_glass_enabled: z.boolean(),
    disable_public_page_sharing: z.boolean(),
    disable_guest_invites: z.boolean(),
    disable_export: z.boolean(),
    disable_duplicate_to_other_workspaces: z.boolean(),
    sources: z.object({
      disable_public_page_sharing: SecurityPolicySourceSchema,
      disable_guest_invites: SecurityPolicySourceSchema,
      disable_export: SecurityPolicySourceSchema,
      disable_duplicate_to_other_workspaces: SecurityPolicySourceSchema,
    }),
  })
  .openapi('EffectiveSecurityPolicy');

export type EffectiveSecurityPolicy = z.infer<typeof EffectiveSecurityPolicySchema>;

// ---------------------------------------------------------------------------
// SAML 2.0 & Generic OIDC SSO (MS-09 Part 1)
// ---------------------------------------------------------------------------

export const SsoProtocolSchema = z.enum(['saml', 'oidc']).openapi('SsoProtocol');
export type SsoProtocol = z.infer<typeof SsoProtocolSchema>;

export const SsoPresetSchema = z
  .enum(['custom', 'google_workspace', 'authentik', 'keycloak'])
  .openapi('SsoPreset');
export type SsoPreset = z.infer<typeof SsoPresetSchema>;

export const SsoDefaultRoleSchema = z.enum(['member', 'guest']).openapi('SsoDefaultRole');
export type SsoDefaultRole = z.infer<typeof SsoDefaultRoleSchema>;

export const SsoProviderSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    protocol: SsoProtocolSchema,
    preset: SsoPresetSchema,
    name: z.string().min(1).max(200),
    enabled: z.boolean(),
    // SAML 2.0 fields
    saml_idp_entity_id: z.string().nullable(),
    saml_sso_url: z.string().nullable(),
    saml_idp_certificate_pem: z.string().nullable(),
    saml_metadata_xml: z.string().nullable(),
    saml_sp_entity_id: z.string().nullable(),
    saml_name_id_format: z.string().nullable(),
    saml_want_assertions_signed: z.boolean(),
    saml_clock_skew_seconds: z.number().int().min(0).max(600),
    // OIDC fields (client_secret is never returned in plaintext)
    oidc_issuer_url: z.string().nullable(),
    oidc_client_id: z.string().nullable(),
    oidc_client_secret_prefix: z.string().nullable(),
    oidc_has_client_secret: z.boolean(),
    oidc_authorization_endpoint: z.string().nullable(),
    oidc_token_endpoint: z.string().nullable(),
    oidc_userinfo_endpoint: z.string().nullable(),
    oidc_jwks_uri: z.string().nullable(),
    oidc_scopes: z.string(),
    // Provisioning
    jit_provisioning: z.boolean(),
    default_role: SsoDefaultRoleSchema,
    // Computed callback / SP URLs
    sp_acs_url: z.string().url(),
    sp_metadata_url: z.string().url(),
    oidc_callback_url: z.string().url(),
    created_by: uuidV7Schema.nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('SsoProvider');

export type SsoProvider = z.infer<typeof SsoProviderSchema>;

export const SsoProviderListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(SsoProviderSchema),
  })
  .openapi('SsoProviderListResponse');

export type SsoProviderListResponse = z.infer<typeof SsoProviderListResponseSchema>;

export const CreateSsoProviderRequestSchema = z
  .object({
    protocol: SsoProtocolSchema,
    preset: SsoPresetSchema.optional().default('custom'),
    name: z.string().trim().min(1).max(200),
    enabled: z.boolean().optional().default(true),
    // SAML 2.0
    saml_metadata_xml: z.string().max(500_000).nullable().optional(),
    saml_idp_entity_id: z.string().trim().max(2048).nullable().optional(),
    saml_sso_url: z.string().trim().url().max(2048).nullable().optional(),
    saml_idp_certificate_pem: z.string().max(64_000).nullable().optional(),
    saml_sp_entity_id: z.string().trim().max(2048).nullable().optional(),
    saml_name_id_format: z.string().trim().max(512).nullable().optional(),
    saml_want_assertions_signed: z.boolean().optional().default(true),
    saml_clock_skew_seconds: z.number().int().min(0).max(600).optional().default(120),
    // OIDC
    oidc_issuer_url: z.string().trim().url().max(2048).nullable().optional(),
    oidc_client_id: z.string().trim().min(1).max(512).nullable().optional(),
    oidc_client_secret: z.string().min(1).max(2048).nullable().optional(),
    oidc_authorization_endpoint: z.string().trim().url().max(2048).nullable().optional(),
    oidc_token_endpoint: z.string().trim().url().max(2048).nullable().optional(),
    oidc_userinfo_endpoint: z.string().trim().url().max(2048).nullable().optional(),
    oidc_jwks_uri: z.string().trim().url().max(2048).nullable().optional(),
    oidc_scopes: z.string().trim().min(1).max(512).optional().default('openid email profile'),
    // Provisioning
    jit_provisioning: z.boolean().optional().default(true),
    default_role: SsoDefaultRoleSchema.optional().default('member'),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CreateSsoProviderRequest');

export type CreateSsoProviderRequest = z.infer<typeof CreateSsoProviderRequestSchema>;

export const UpdateSsoProviderRequestSchema = z
  .object({
    preset: SsoPresetSchema.optional(),
    name: z.string().trim().min(1).max(200).optional(),
    enabled: z.boolean().optional(),
    saml_metadata_xml: z.string().max(500_000).nullable().optional(),
    saml_idp_entity_id: z.string().trim().max(2048).nullable().optional(),
    saml_sso_url: z.string().trim().url().max(2048).nullable().optional(),
    saml_idp_certificate_pem: z.string().max(64_000).nullable().optional(),
    saml_sp_entity_id: z.string().trim().max(2048).nullable().optional(),
    saml_name_id_format: z.string().trim().max(512).nullable().optional(),
    saml_want_assertions_signed: z.boolean().optional(),
    saml_clock_skew_seconds: z.number().int().min(0).max(600).optional(),
    oidc_issuer_url: z.string().trim().url().max(2048).nullable().optional(),
    oidc_client_id: z.string().trim().min(1).max(512).nullable().optional(),
    oidc_client_secret: z.string().min(1).max(2048).nullable().optional(),
    oidc_authorization_endpoint: z.string().trim().url().max(2048).nullable().optional(),
    oidc_token_endpoint: z.string().trim().url().max(2048).nullable().optional(),
    oidc_userinfo_endpoint: z.string().trim().url().max(2048).nullable().optional(),
    oidc_jwks_uri: z.string().trim().url().max(2048).nullable().optional(),
    oidc_scopes: z.string().trim().min(1).max(512).optional(),
    jit_provisioning: z.boolean().optional(),
    default_role: SsoDefaultRoleSchema.optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateSsoProviderRequest');

export type UpdateSsoProviderRequest = z.infer<typeof UpdateSsoProviderRequestSchema>;

export const ParseSamlMetadataRequestSchema = z
  .object({
    metadata_xml: z.string().min(1).max(500_000),
  })
  .openapi('ParseSamlMetadataRequest');

export type ParseSamlMetadataRequest = z.infer<typeof ParseSamlMetadataRequestSchema>;

export const ParseSamlMetadataResponseSchema = z
  .object({
    idp_entity_id: z.string(),
    sso_url: z.string().url(),
    certificate_pem: z.string(),
    certificate_subject: z.string(),
    certificate_valid_to: z.string(),
    name_id_format: z.string().nullable(),
  })
  .openapi('ParseSamlMetadataResponse');

export type ParseSamlMetadataResponse = z.infer<typeof ParseSamlMetadataResponseSchema>;

export const SsoDiscoverRequestSchema = z
  .object({
    email: z.string().trim().email().max(320).optional(),
    workspace_id: uuidV7Schema.optional(),
  })
  .refine((v) => Boolean(v.email || v.workspace_id), {
    message: 'Either email or workspace_id is required',
  })
  .openapi('SsoDiscoverRequest');

export type SsoDiscoverRequest = z.infer<typeof SsoDiscoverRequestSchema>;

export const SsoDiscoverProviderSummarySchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    name: z.string(),
    protocol: SsoProtocolSchema,
    preset: SsoPresetSchema,
    initiate_url: z.string(),
  })
  .openapi('SsoDiscoverProviderSummary');

export const SsoDiscoverResponseSchema = z
  .object({
    sso_enforced: z.boolean(),
    owner_break_glass_enabled: z.boolean(),
    providers: z.array(SsoDiscoverProviderSummarySchema),
  })
  .openapi('SsoDiscoverResponse');

export type SsoDiscoverResponse = z.infer<typeof SsoDiscoverResponseSchema>;

export const SsoInitiateRequestSchema = z
  .object({
    redirect_to: z.string().max(2048).optional(),
  })
  .openapi('SsoInitiateRequest');

export type SsoInitiateRequest = z.infer<typeof SsoInitiateRequestSchema>;

export const SsoInitiateResponseSchema = z
  .object({
    provider_id: uuidV7Schema,
    protocol: SsoProtocolSchema,
    redirect_url: z.string().url(),
    state: z.string().min(1),
    request_id: z.string().nullable(),
  })
  .openapi('SsoInitiateResponse');

export type SsoInitiateResponse = z.infer<typeof SsoInitiateResponseSchema>;

// ---------------------------------------------------------------------------
// SCIM 2.0 Provisioning Tokens & RFC 7643/7644 Schemas (MS-09 Part 1)
// ---------------------------------------------------------------------------

export const ScimTokenSummarySchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    name: z.string().min(1).max(200),
    token_prefix: z.string(),
    created_by: uuidV7Schema.nullable(),
    last_used_at: z.string().datetime().nullable(),
    revoked_at: z.string().datetime().nullable(),
    created_at: z.string().datetime(),
  })
  .openapi('ScimTokenSummary');

export type ScimTokenSummary = z.infer<typeof ScimTokenSummarySchema>;

export const ScimTokenListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(ScimTokenSummarySchema),
  })
  .openapi('ScimTokenListResponse');

export type ScimTokenListResponse = z.infer<typeof ScimTokenListResponseSchema>;

export const CreateScimTokenRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CreateScimTokenRequest');

export type CreateScimTokenRequest = z.infer<typeof CreateScimTokenRequestSchema>;

export const CreateScimTokenResponseSchema = z
  .object({
    token: ScimTokenSummarySchema,
    bearer_token: z.string().min(1),
  })
  .openapi('CreateScimTokenResponse');

export type CreateScimTokenResponse = z.infer<typeof CreateScimTokenResponseSchema>;

export const SCIM_USER_SCHEMA_URN = 'urn:ietf:params:scim:schemas:core:2.0:User';
export const SCIM_GROUP_SCHEMA_URN = 'urn:ietf:params:scim:schemas:core:2.0:Group';
export const SCIM_LIST_RESPONSE_URN = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
export const SCIM_PATCH_OP_URN = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
export const SCIM_ERROR_URN = 'urn:ietf:params:scim:api:messages:2.0:Error';

export const ScimMetaSchema = z
  .object({
    resourceType: z.string(),
    created: z.string().datetime().optional(),
    lastModified: z.string().datetime().optional(),
    location: z.string().optional(),
  })
  .openapi('ScimMeta');

export const ScimEmailSchema = z
  .object({
    value: z.string().email(),
    type: z.string().optional(),
    primary: z.boolean().optional(),
  })
  .openapi('ScimEmail');

export const ScimNameSchema = z
  .object({
    formatted: z.string().optional(),
    familyName: z.string().optional(),
    givenName: z.string().optional(),
  })
  .openapi('ScimName');

export const ScimUserGroupRefSchema = z
  .object({
    value: z.string(),
    display: z.string().optional(),
    $ref: z.string().optional(),
  })
  .openapi('ScimUserGroupRef');

export const ScimUserSchema = z
  .object({
    schemas: z.array(z.string()).default([SCIM_USER_SCHEMA_URN]),
    id: z.string().optional(),
    externalId: z.string().nullable().optional(),
    userName: z.string().trim().min(1).max(320),
    displayName: z.string().max(200).optional(),
    name: ScimNameSchema.optional(),
    emails: z.array(ScimEmailSchema).optional(),
    active: z.boolean().optional().default(true),
    groups: z.array(ScimUserGroupRefSchema).optional(),
    meta: ScimMetaSchema.optional(),
  })
  .openapi('ScimUser');

export type ScimUser = z.infer<typeof ScimUserSchema>;

export const ScimGroupMemberSchema = z
  .object({
    value: z.string().min(1),
    display: z.string().optional(),
    $ref: z.string().optional(),
  })
  .openapi('ScimGroupMember');

export const ScimGroupSchema = z
  .object({
    schemas: z.array(z.string()).default([SCIM_GROUP_SCHEMA_URN]),
    id: z.string().optional(),
    externalId: z.string().nullable().optional(),
    displayName: z.string().trim().min(1).max(200),
    members: z.array(ScimGroupMemberSchema).optional().default([]),
    meta: ScimMetaSchema.optional(),
  })
  .openapi('ScimGroup');

export type ScimGroup = z.infer<typeof ScimGroupSchema>;

export const ScimPatchOperationSchema = z
  .object({
    op: z
      .string()
      .transform((s) => s.toLowerCase())
      .pipe(z.enum(['add', 'remove', 'replace'])),
    path: z.string().optional(),
    value: z.unknown().optional(),
  })
  .openapi('ScimPatchOperation');

export const ScimPatchRequestSchema = z
  .object({
    schemas: z.array(z.string()).optional(),
    Operations: z.array(ScimPatchOperationSchema).min(1),
  })
  .openapi('ScimPatchRequest');

export type ScimPatchRequest = z.infer<typeof ScimPatchRequestSchema>;

export const ScimListResponseSchema = z
  .object({
    schemas: z.array(z.string()),
    totalResults: z.number().int().nonnegative(),
    startIndex: z.number().int().positive(),
    itemsPerPage: z.number().int().nonnegative(),
    Resources: z.array(z.unknown()),
  })
  .openapi('ScimListResponse');

export type ScimListResponse = z.infer<typeof ScimListResponseSchema>;

export const ScimErrorSchema = z
  .object({
    schemas: z.array(z.string()),
    detail: z.string(),
    status: z.string(),
    scimType: z.string().optional(),
  })
  .openapi('ScimError');

export type ScimError = z.infer<typeof ScimErrorSchema>;

// ---------------------------------------------------------------------------
// Runtime Route/WS/MCP Security Classifications & First-Admin Bootstrap (MS-13)
// ---------------------------------------------------------------------------

export const RouteSecurityClassificationSchema = z
  .enum([
    'public_unauthenticated',
    'workspace_acl',
    'workspace_admin',
    'host_admin',
    'bot_acl',
    'scim_bearer',
  ])
  .openapi('RouteSecurityClassification');

export type RouteSecurityClassification = z.infer<typeof RouteSecurityClassificationSchema>;

export const BootstrapStatusResponseSchema = z
  .object({
    bootstrapped: z.boolean(),
    needs_bootstrap: z.boolean(),
    bootstrap_token_required: z.boolean(),
  })
  .openapi('BootstrapStatusResponse');

export type BootstrapStatusResponse = z.infer<typeof BootstrapStatusResponseSchema>;

export const InstanceBootstrapRequestSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(8).max(256),
    name: z.string().trim().min(1).max(200),
    workspace_name: z.string().trim().min(1).max(200).default('My Workspace'),
    workspace_slug: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase alphanumeric with hyphens')
      .optional(),
    bootstrap_token: z.string().min(1).max(512).optional(),
  })
  .openapi('InstanceBootstrapRequest');

export type InstanceBootstrapRequest = z.infer<typeof InstanceBootstrapRequestSchema>;

export const InstanceBootstrapResponseSchema = z
  .object({
    user: UserSchema,
    session: AuthSessionInfoSchema,
    workspace: WorkspaceSchema,
    member: WorkspaceMemberSchema,
  })
  .openapi('InstanceBootstrapResponse');

export type InstanceBootstrapResponse = z.infer<typeof InstanceBootstrapResponseSchema>;

export const WorkspaceBootstrapAdminRequestSchema = z
  .object({
    bootstrap_token: z.string().min(1).max(512).optional(),
  })
  .openapi('WorkspaceBootstrapAdminRequest');

export type WorkspaceBootstrapAdminRequest = z.infer<typeof WorkspaceBootstrapAdminRequestSchema>;

export const WorkspaceBootstrapAdminResponseSchema = z
  .object({
    workspace_id: uuidV7Schema,
    user_id: uuidV7Schema,
    role: z.literal('workspace_owner'),
    bootstrapped_at: z.string().datetime(),
  })
  .openapi('WorkspaceBootstrapAdminResponse');

export type WorkspaceBootstrapAdminResponse = z.infer<typeof WorkspaceBootstrapAdminResponseSchema>;
