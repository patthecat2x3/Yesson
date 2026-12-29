import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { PermissionLevelSchema } from './permissions.js';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const IntegrationKindSchema = z
  .enum(['internal', 'public_oauth'])
  .openapi('IntegrationKind');
export type IntegrationKind = z.infer<typeof IntegrationKindSchema>;

export const UserInfoCapabilitySchema = z
  .enum(['none', 'no_email', 'with_email'])
  .openapi('UserInfoCapability');
export type UserInfoCapability = z.infer<typeof UserInfoCapabilitySchema>;

export const INTEGRATION_SCOPES = [
  'read_content',
  'insert_content',
  'update_content',
  'read_comments',
  'insert_comments',
  'read_retrieval',
  'read_user_info_no_email',
  'read_user_info_with_email',
] as const;

export const IntegrationScopeSchema = z.enum(INTEGRATION_SCOPES).openapi('IntegrationScope');
export type IntegrationScope = z.infer<typeof IntegrationScopeSchema>;

/**
 * Default read-only scopes for new external Web-AI OAuth 2.1 apps (MS-20).
 * Write scopes (`insert_content`, `update_content`, `insert_comments`) require explicit opt-in.
 */
export const OAUTH_READ_ONLY_DEFAULT_SCOPES = [
  'read_content',
  'read_comments',
  'read_retrieval',
] as const satisfies readonly IntegrationScope[];

export const WRITE_INTEGRATION_SCOPES = [
  'insert_content',
  'update_content',
  'insert_comments',
] as const satisfies readonly IntegrationScope[];

export const IntegrationCapabilitiesSchema = z
  .object({
    read_content: z.boolean().default(true),
    insert_content: z.boolean().default(true),
    update_content: z.boolean().default(true),
    read_comments: z.boolean().default(false),
    insert_comments: z.boolean().default(false),
    read_retrieval: z.boolean().default(true),
    read_user_info: UserInfoCapabilitySchema.default('none'),
  })
  .openapi('IntegrationCapabilities');
export type IntegrationCapabilities = z.infer<typeof IntegrationCapabilitiesSchema>;

export const DEFAULT_INTEGRATION_CAPABILITIES: IntegrationCapabilities = {
  read_content: true,
  insert_content: true,
  update_content: true,
  read_comments: false,
  insert_comments: false,
  read_retrieval: true,
  read_user_info: 'none',
};

export const DEFAULT_OAUTH_READ_ONLY_CAPABILITIES: IntegrationCapabilities = {
  read_content: true,
  insert_content: false,
  update_content: false,
  read_comments: true,
  insert_comments: false,
  read_retrieval: true,
  read_user_info: 'none',
};

export function capabilitiesToScopes(cap: IntegrationCapabilities): IntegrationScope[] {
  const scopes: IntegrationScope[] = [];
  if (cap.read_content) scopes.push('read_content');
  if (cap.insert_content) scopes.push('insert_content');
  if (cap.update_content) scopes.push('update_content');
  if (cap.read_comments) scopes.push('read_comments');
  if (cap.insert_comments) scopes.push('insert_comments');
  if (cap.read_retrieval) scopes.push('read_retrieval');
  if (cap.read_user_info === 'no_email') scopes.push('read_user_info_no_email');
  if (cap.read_user_info === 'with_email') scopes.push('read_user_info_with_email');
  return scopes;
}

export function scopesToCapabilities(
  scopes: readonly string[],
  fallback?: IntegrationCapabilities,
): IntegrationCapabilities {
  const set = new Set(scopes);
  const readUserInfo: UserInfoCapability = set.has('read_user_info_with_email')
    ? 'with_email'
    : set.has('read_user_info_no_email')
      ? 'no_email'
      : 'none';
  if (scopes.length === 0 && fallback) {
    return { ...fallback };
  }
  return {
    read_content: set.has('read_content'),
    insert_content: set.has('insert_content'),
    update_content: set.has('update_content'),
    read_comments: set.has('read_comments'),
    insert_comments: set.has('insert_comments'),
    read_retrieval: set.has('read_retrieval'),
    read_user_info: readUserInfo,
  };
}

export const IntegrationTokenSummarySchema = z
  .object({
    id: uuidV7Schema,
    token_type: z.enum(['internal_secret', 'oauth_access', 'oauth_refresh']),
    token_prefix: z.string(),
    scopes: z.array(z.string()),
    expires_at: z.string().datetime().nullable(),
    revoked_at: z.string().datetime().nullable(),
    last_used_at: z.string().datetime().nullable(),
    created_at: z.string().datetime(),
  })
  .openapi('IntegrationTokenSummary');
export type IntegrationTokenSummary = z.infer<typeof IntegrationTokenSummarySchema>;

export const OAuthClientSummarySchema = z
  .object({
    id: uuidV7Schema,
    client_id: z.string(),
    client_secret_prefix: z.string(),
    redirect_uris: z.array(z.string()),
    require_pkce: z.boolean(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('OAuthClientSummary');
export type OAuthClientSummary = z.infer<typeof OAuthClientSummarySchema>;

export const OAuthGrantSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    oauth_client_id: uuidV7Schema,
    integration_app_id: uuidV7Schema,
    authorized_by_user_id: uuidV7Schema,
    scopes: z.array(z.string()),
    selected_page_ids: z.array(uuidV7Schema),
    revoked_at: z.string().datetime().nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('OAuthGrant');
export type OAuthGrant = z.infer<typeof OAuthGrantSchema>;

export const IntegrationAppSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    bot_user_id: uuidV7Schema,
    name: z.string(),
    description: z.string(),
    icon_url: z.string().nullable(),
    kind: IntegrationKindSchema,
    capabilities: IntegrationCapabilitiesSchema,
    is_active: z.boolean(),
    created_by: uuidV7Schema.nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
    oauth_client: OAuthClientSummarySchema.nullable().optional(),
    active_tokens: z.array(IntegrationTokenSummarySchema).optional(),
    active_grants: z.array(OAuthGrantSchema).optional(),
  })
  .openapi('IntegrationApp');
export type IntegrationApp = z.infer<typeof IntegrationAppSchema>;

export const IntegrationListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(IntegrationAppSchema),
  })
  .openapi('IntegrationListResponse');
export type IntegrationListResponse = z.infer<typeof IntegrationListResponseSchema>;

export const RedirectUriSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine(
    (uri) => {
      try {
        const parsed = new URL(uri);
        if (parsed.protocol === 'https:') return true;
        if (
          parsed.protocol === 'http:' &&
          (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
        ) {
          return true;
        }
        return false;
      } catch {
        return false;
      }
    },
    { message: 'Redirect URI must be https:// or http://localhost' },
  );

export const CreateIntegrationRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    name: z.string().trim().min(1).max(120),
    description: z.string().max(1000).optional().default(''),
    icon_url: z.string().url().max(2048).nullable().optional(),
    kind: IntegrationKindSchema.optional().default('internal'),
    capabilities: IntegrationCapabilitiesSchema.optional(),
    redirect_uris: z.array(RedirectUriSchema).max(20).optional().default([]),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.kind === 'public_oauth' && val.redirect_uris.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['redirect_uris'],
        message: 'Public OAuth integrations require at least one redirect_uri',
      });
    }
  })
  .openapi('CreateIntegrationRequest');
export type CreateIntegrationRequest = z.infer<typeof CreateIntegrationRequestSchema>;

export const CreateIntegrationResponseSchema = z
  .object({
    integration: IntegrationAppSchema,
    secret: z.string().nullable(),
    client_secret: z.string().nullable(),
  })
  .openapi('CreateIntegrationResponse');
export type CreateIntegrationResponse = z.infer<typeof CreateIntegrationResponseSchema>;

export const UpdateIntegrationRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().max(1000).optional(),
    icon_url: z.string().url().max(2048).nullable().optional(),
    capabilities: IntegrationCapabilitiesSchema.optional(),
    is_active: z.boolean().optional(),
    redirect_uris: z.array(RedirectUriSchema).max(20).optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateIntegrationRequest');
export type UpdateIntegrationRequest = z.infer<typeof UpdateIntegrationRequestSchema>;

export const RotateIntegrationSecretResponseSchema = z
  .object({
    integration_app_id: uuidV7Schema,
    secret: z.string(),
    token: IntegrationTokenSummarySchema.optional(),
    client_secret_prefix: z.string().optional(),
  })
  .openapi('RotateIntegrationSecretResponse');
export type RotateIntegrationSecretResponse = z.infer<typeof RotateIntegrationSecretResponseSchema>;

export const PageConnectionSchema = z
  .object({
    integration_app_id: uuidV7Schema,
    bot_user_id: uuidV7Schema,
    name: z.string(),
    icon_url: z.string().nullable(),
    kind: IntegrationKindSchema,
    permission_rule_id: uuidV7Schema,
    level: PermissionLevelSchema,
    connected_at: z.string().datetime(),
  })
  .openapi('PageConnection');
export type PageConnection = z.infer<typeof PageConnectionSchema>;

export const PageConnectionsListResponseSchema = z
  .object({
    object: z.literal('list'),
    page_id: uuidV7Schema,
    results: z.array(PageConnectionSchema),
  })
  .openapi('PageConnectionsListResponse');
export type PageConnectionsListResponse = z.infer<typeof PageConnectionsListResponseSchema>;

export const ConnectPageIntegrationRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    integration_app_id: uuidV7Schema,
    level: PermissionLevelSchema.optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('ConnectPageIntegrationRequest');
export type ConnectPageIntegrationRequest = z.infer<typeof ConnectPageIntegrationRequestSchema>;

// ---------------------------------------------------------------------------
// OAuth 2.1 + PKCE Schemas
// ---------------------------------------------------------------------------

export const OAuthAuthorizeRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    client_id: z.string().min(1).max(200),
    redirect_uri: z.string().min(1).max(2048),
    response_type: z.literal('code').default('code'),
    code_challenge: z.string().min(43).max(128),
    code_challenge_method: z.literal('S256').default('S256'),
    state: z.string().max(1024).optional(),
    scope: z.string().max(1000).optional(),
    selected_page_ids: z.array(uuidV7Schema).max(500).optional().default([]),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('OAuthAuthorizeRequest');
export type OAuthAuthorizeRequest = z.infer<typeof OAuthAuthorizeRequestSchema>;

export const OAuthAuthorizeResponseSchema = z
  .object({
    code: z.string(),
    state: z.string().nullable(),
    redirect_uri: z.string(),
    expires_in: z.number().int().positive(),
  })
  .openapi('OAuthAuthorizeResponse');
export type OAuthAuthorizeResponse = z.infer<typeof OAuthAuthorizeResponseSchema>;

export const OAuthTokenAuthorizationCodeRequestSchema = z.object({
  grant_type: z.literal('authorization_code'),
  code: z.string().min(1).max(512),
  redirect_uri: z.string().min(1).max(2048),
  code_verifier: z.string().min(43).max(128),
  client_id: z.string().min(1).max(200).optional(),
  client_secret: z.string().min(1).max(512).optional(),
});

export const OAuthTokenRefreshRequestSchema = z.object({
  grant_type: z.literal('refresh_token'),
  refresh_token: z.string().min(1).max(512),
  client_id: z.string().min(1).max(200).optional(),
  client_secret: z.string().min(1).max(512).optional(),
});

export const OAuthTokenRequestSchema = z
  .discriminatedUnion('grant_type', [
    OAuthTokenAuthorizationCodeRequestSchema,
    OAuthTokenRefreshRequestSchema,
  ])
  .openapi('OAuthTokenRequest');
export type OAuthTokenRequest = z.infer<typeof OAuthTokenRequestSchema>;

export const OAuthTokenResponseSchema = z
  .object({
    access_token: z.string(),
    token_type: z.literal('bearer'),
    expires_in: z.number().int().positive(),
    refresh_token: z.string(),
    bot_id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    workspace_name: z.string(),
    workspace_icon: z.string().nullable(),
    owner: z.object({
      type: z.literal('user'),
      user: z.object({
        object: z.literal('user'),
        id: uuidV7Schema,
        name: z.string().nullable(),
        avatar_url: z.string().nullable(),
        type: z.literal('person'),
        person: z.object({
          email: z.string().optional(),
        }),
      }),
    }),
    duplicated_template_id: z.string().nullable(),
    request_id: z.string(),
  })
  .openapi('OAuthTokenResponse');
export type OAuthTokenResponse = z.infer<typeof OAuthTokenResponseSchema>;

export const OAuthRevokeRequestSchema = z
  .object({
    token: z.string().min(1).max(512),
    client_id: z.string().min(1).max(200).optional(),
    client_secret: z.string().min(1).max(512).optional(),
  })
  .openapi('OAuthRevokeRequest');
export type OAuthRevokeRequest = z.infer<typeof OAuthRevokeRequestSchema>;
