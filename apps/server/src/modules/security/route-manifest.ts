import {
  REALTIME_ROOM_KINDS,
  type RealtimeRoomKind,
  type RouteSecurityClassification,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';

export type SecurityClassification = RouteSecurityClassification;

export type HttpMethod =
  'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS' | 'QUERY' | 'TRACE';

export interface RegisteredHttpRoute {
  method: HttpMethod;
  url: string;
}

export interface HttpRouteManifestEntry {
  method: HttpMethod;
  url: string;
  classification: SecurityClassification;
  description: string;
  /**
   * Required for all non-`public_unauthenticated` routes; must match a live negative
   * unauthorized/IDOR test recorded by `security-route-inventory.test.ts`.
   */
  negativeTestId?: string;
  /**
   * Mandatory justification whenever `classification === 'public_unauthenticated'`.
   */
  publicJustification?: string;
}

export interface WsRoomManifestEntry {
  roomKind: RealtimeRoomKind;
  prefix: `${RealtimeRoomKind}:`;
  classification: SecurityClassification;
  description: string;
  negativeTestId: string;
}

export interface McpToolManifestEntry {
  toolName: string;
  classification: SecurityClassification;
  description: string;
  negativeTestId: string;
}

export interface RuntimeSecurityInventoryAudit {
  unregisteredRoutes: string[];
  staleManifestRoutes: string[];
  unjustifiedPublicRoutes: string[];
  unregisteredWsRooms: string[];
  staleWsRooms: string[];
  unregisteredMcpTools: string[];
  staleMcpTools: string[];
  missingNegativeTests: string[];
}

declare module 'fastify' {
  interface FastifyInstance {
    registeredRoutes: RegisteredHttpRoute[];
  }
}

export function routeKey(method: string, url: string): string {
  return `${method.toUpperCase()} ${url}`;
}

export function defaultHttpNegativeTestId(method: HttpMethod, url: string): string {
  return `http:${method}:${url}`;
}

/**
 * Hooks Fastify's `onRoute` lifecycle event so 100% of routes mounted on `app`
 * (including encapsulated plugins like media and Scalar API Reference) are captured
 * dynamically at startup for runtime security inventory verification.
 */
export function attachRuntimeRouteRegistry(app: FastifyInstance): RegisteredHttpRoute[] {
  const routes: RegisteredHttpRoute[] = [];
  const seen = new Set<string>();

  if (!app.hasDecorator('registeredRoutes')) {
    app.decorate('registeredRoutes', routes);
  }

  app.addHook('onRoute', (routeOptions) => {
    const methods = Array.isArray(routeOptions.method)
      ? routeOptions.method
      : [routeOptions.method];
    const url = routeOptions.url;

    for (const rawMethod of methods) {
      const method = String(rawMethod).toUpperCase() as HttpMethod;
      // Fastify automatically registers a companion HEAD route for every GET route
      // (with identical handler/hooks) and @fastify/cors handles OPTIONS preflight.
      if (method === 'HEAD' || method === 'OPTIONS') {
        continue;
      }
      const key = routeKey(method, url);
      if (!seen.has(key)) {
        seen.add(key);
        routes.push({ method, url });
      }
    }
  });

  return routes;
}

function pub(
  method: HttpMethod,
  url: string,
  description: string,
  publicJustification: string,
  negativeTestId?: string,
): HttpRouteManifestEntry {
  return {
    method,
    url,
    classification: 'public_unauthenticated',
    description,
    publicJustification,
    ...(negativeTestId ? { negativeTestId } : {}),
  };
}

function secured(
  method: HttpMethod,
  url: string,
  classification: Exclude<SecurityClassification, 'public_unauthenticated'>,
  description: string,
  negativeTestId?: string,
): HttpRouteManifestEntry {
  return {
    method,
    url,
    classification,
    description,
    negativeTestId: negativeTestId ?? defaultHttpNegativeTestId(method, url),
  };
}

function prefixedSecured(
  prefixes: readonly string[],
  routes: ReadonlyArray<
    readonly [HttpMethod, string, Exclude<SecurityClassification, 'public_unauthenticated'>, string]
  >,
): HttpRouteManifestEntry[] {
  const out: HttpRouteManifestEntry[] = [];
  for (const prefix of prefixes) {
    for (const [method, suffix, classification, description] of routes) {
      out.push(secured(method, `${prefix}${suffix}`, classification, description));
    }
  }
  return out;
}

function prefixedPub(
  prefixes: readonly string[],
  routes: ReadonlyArray<readonly [HttpMethod, string, string, string, string?]>,
): HttpRouteManifestEntry[] {
  const out: HttpRouteManifestEntry[] = [];
  for (const prefix of prefixes) {
    for (const [method, suffix, description, justification, negId] of routes) {
      out.push(pub(method, `${prefix}${suffix}`, description, justification, negId));
    }
  }
  return out;
}

const WS_PREFIXES = ['/api/workspaces', '/internal/workspaces'] as const;
const DB_PREFIXES = ['/api/databases', '/internal/databases'] as const;
const TS_PREFIXES = ['/api/teamspaces', '/internal/teamspaces'] as const;
const PERM_PREFIXES = ['/api/permissions', '/internal/permissions'] as const;
const PAGE_API_INTERNAL_PREFIXES = ['/api/pages', '/internal/pages'] as const;
const PAGE_API_DIRECT_PREFIXES = ['/api/pages', '/pages'] as const;
const PUBLIC_DATA_PREFIXES = ['/api/public', '/public-data'] as const;
const FORM_PREFIXES = ['/api/forms', '/internal/forms'] as const;
const EXPORT_PREFIXES = ['/api/export', '/export'] as const;
const TEMPLATE_PREFIXES = ['/api/templates', '/internal/templates'] as const;
const HOME_PREFIXES = ['/api/home', '/internal/home'] as const;
const CALLBACK_METHODS: readonly HttpMethod[] = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'QUERY',
  'TRACE',
];

export const HTTP_ROUTE_MANIFEST: readonly HttpRouteManifestEntry[] = [
  // ---------------------------------------------------------------------------
  // 1. Public Unauthenticated Routes (each requires explicit publicJustification)
  // ---------------------------------------------------------------------------
  pub(
    'GET',
    '/health',
    'Service liveness and dependency health probe',
    'Infrastructure health check',
  ),
  pub('GET', '/v1/meta', 'Server metadata and capabilities', 'Public version/capability discovery'),
  pub('GET', '/openapi.json', 'OpenAPI 3.1 contract document', 'Public API schema discovery'),
  pub('GET', '/docs/api', 'Scalar API documentation root', 'Public interactive API docs UI'),
  pub('GET', '/docs/api/', 'Scalar API documentation index', 'Public interactive API docs UI'),
  pub(
    'GET',
    '/docs/api/js/scalar.js',
    'Scalar API documentation JS bundle',
    'Public interactive API docs static asset',
  ),

  // Authentication, SSO, OAuth token exchange & First-Admin Bootstrap
  pub(
    'GET',
    '/api/auth/bootstrap/status',
    'Check whether instance requires First-Admin Bootstrap',
    'Pre-login UI needs non-sensitive bootstrap boolean to render FirstRunBootstrapView',
  ),
  pub(
    'POST',
    '/api/auth/bootstrap',
    'One-time instance First-Admin Bootstrap',
    'Pre-login initial owner setup; permanently locks with HTTP 409 once an owner exists',
    'http:POST:/api/auth/bootstrap:locked-409',
  ),
  pub(
    'POST',
    '/api/auth/sign-up/email',
    'Email/password account registration',
    'Unauthenticated users must be able to create an account',
  ),
  pub(
    'POST',
    '/api/auth/sign-in/email',
    'Email/password login (enforces workspace SSO policy)',
    'Unauthenticated users must be able to sign in',
  ),
  pub('POST', '/api/auth/sign-out', 'Terminate active session', 'Safe session logout endpoint'),
  pub(
    'GET',
    '/api/auth/session',
    'Inspect current authenticated session',
    'Returns null session when unauthenticated so web client can route to login',
  ),
  pub(
    'GET',
    '/api/auth/csrf',
    'Issue or refresh signed double-submit CSRF cookie and token',
    'Pre-mutation CSRF token bootstrap endpoint required by browser/SPA clients',
  ),
  pub(
    'POST',
    '/api/auth/password-reset/request',
    'Request password reset email',
    'Unauthenticated account recovery initiation',
  ),
  pub(
    'POST',
    '/api/auth/password-reset/confirm',
    'Complete password reset using token',
    'Authenticates via single-use reset token',
  ),
  pub(
    'POST',
    '/api/auth/oauth/google',
    'Initiate Google OIDC sign-in',
    'Unauthenticated OAuth login initiation',
  ),
  ...CALLBACK_METHODS.map((method) =>
    pub(
      method,
      '/api/auth/callback/*',
      'Better Auth OIDC callback passthrough',
      'IdP redirect callback verified by Better Auth state/PKCE',
    ),
  ),
  pub(
    'POST',
    '/api/auth/sso/discover',
    'Discover enabled SAML/OIDC SSO providers by email or workspace',
    'Pre-login SSO discovery for AuthGateView',
  ),
  pub(
    'GET',
    '/api/auth/sso/:providerId/initiate',
    'Initiate SAML/OIDC SSO redirect flow',
    'Pre-login SSO initiation',
  ),
  pub(
    'POST',
    '/api/auth/sso/:providerId/initiate',
    'Initiate SAML/OIDC SSO flow (JSON)',
    'Pre-login SSO initiation',
  ),
  pub(
    'GET',
    '/api/auth/sso/saml/:providerId/metadata',
    'SAML 2.0 Service Provider metadata XML',
    'Public SAML SP metadata consumed by customer IdPs',
  ),
  pub(
    'POST',
    '/api/auth/sso/saml/:providerId/acs',
    'SAML 2.0 Assertion Consumer Service',
    'IdP POST callback authenticated via XML-DSig certificate signature + replay guard',
  ),
  pub(
    'GET',
    '/api/auth/sso/oidc/:providerId/callback',
    'OIDC Authorization Code callback',
    'IdP redirect callback authenticated via PKCE S256, state, nonce & JWKS signature',
  ),
  pub(
    'GET',
    '/.well-known/oauth-authorization-server',
    'RFC 8414 OAuth 2.1 Authorization Server Metadata',
    'Public OAuth 2.1 discovery metadata required by RFC 8414 / RFC 9728 Remote MCP & OpenAPI clients',
  ),
  pub(
    'POST',
    '/oauth/token',
    'OAuth 2.1 token exchange and refresh',
    'Authenticated via OAuth client credentials + PKCE code_verifier / refresh token',
  ),
  pub(
    'POST',
    '/oauth/revoke',
    'OAuth 2.1 token revocation',
    'Authenticated via OAuth client credentials',
  ),

  // Publish to Web public read/search/comment & Public Forms
  pub(
    'GET',
    '/public/:slug',
    'Public published page HTML document',
    'Intentional Publish-to-Web public surface; returns 404 for unpublished/restricted pages',
    'http:GET:/public/:slug:unpublished-404',
  ),
  ...prefixedPub(PUBLIC_DATA_PREFIXES, [
    [
      'GET',
      '/:slug',
      'Public published page JSON snapshot',
      'Intentional Publish-to-Web public surface; returns 404 for unpublished/restricted pages',
    ],
    [
      'GET',
      '/:slug/search',
      'Search within published subtree',
      'Scoped strictly to published pages; excludes unpublished and restricted blocks',
    ],
    [
      'POST',
      '/:slug/comments',
      'Post comment on published page when allow_comments=true',
      'Public comment surface explicitly gated by publish.allow_comments and workspace policy',
    ],
  ]),
  ...prefixedPub(FORM_PREFIXES, [
    [
      'GET',
      '/:identifier',
      'Load public or internal Form View metadata',
      'Public forms serve anonymous visitors; internal forms enforce workspace ACL inside handler',
    ],
    [
      'POST',
      '/:identifier/submit',
      'Submit public or internal Form View response',
      'Rate-limited public form submission; internal forms enforce workspace ACL inside handler',
    ],
  ]),

  // Logged-in mutations on published pages (require authenticated actor + ACL)
  ...prefixedSecured(PUBLIC_DATA_PREFIXES, [
    ['PUT', '/:slug/content', 'workspace_acl', 'Edit published page content (logged-in only)'],
    [
      'POST',
      '/:slug/duplicate',
      'workspace_acl',
      'Duplicate published page as template into target workspace',
    ],
  ]),

  // Authenticated Session Management & MFA (TOTP, Recovery Codes, WebAuthn/Passkeys) — P-M13-02
  secured('GET', '/api/auth/sessions', 'workspace_acl', 'List active sessions for current user'),
  secured(
    'POST',
    '/api/auth/sessions/:id/revoke',
    'workspace_acl',
    'Revoke a single active session owned by current user',
  ),
  secured(
    'POST',
    '/api/auth/sessions/revoke-all',
    'workspace_acl',
    'Revoke all sessions for current user (optionally keeping current session)',
  ),
  secured(
    'GET',
    '/api/auth/mfa/status',
    'workspace_acl',
    'Read MFA enrollment & verification status',
  ),
  secured('POST', '/api/auth/mfa/totp/enroll', 'workspace_acl', 'Start RFC 6238 TOTP enrollment'),
  secured(
    'POST',
    '/api/auth/mfa/totp/verify',
    'workspace_acl',
    'Verify TOTP code to enable TOTP or complete step-up MFA',
  ),
  secured(
    'POST',
    '/api/auth/mfa/totp/disable',
    'workspace_acl',
    'Disable TOTP authenticator after code verification',
  ),
  secured(
    'POST',
    '/api/auth/mfa/recovery-codes/regenerate',
    'workspace_acl',
    'Regenerate 10 single-use recovery codes after TOTP verification',
  ),
  secured(
    'POST',
    '/api/auth/mfa/recovery-codes/verify',
    'workspace_acl',
    'Verify and consume a single-use recovery code for MFA step-up',
  ),
  secured(
    'POST',
    '/api/auth/mfa/passkeys/register/options',
    'workspace_acl',
    'Generate WebAuthn passkey registration challenge options',
  ),
  secured(
    'POST',
    '/api/auth/mfa/passkeys/register/verify',
    'workspace_acl',
    'Verify WebAuthn registration attestation and persist passkey',
  ),
  secured(
    'GET',
    '/api/auth/mfa/passkeys',
    'workspace_acl',
    'List passkeys registered by current user',
  ),
  secured(
    'DELETE',
    '/api/auth/mfa/passkeys/:id',
    'workspace_acl',
    'Delete a passkey owned by current user',
  ),
  secured(
    'POST',
    '/api/auth/mfa/passkeys/authenticate/options',
    'workspace_acl',
    'Generate WebAuthn passkey authentication challenge options',
  ),
  secured(
    'POST',
    '/api/auth/mfa/passkeys/authenticate/verify',
    'workspace_acl',
    'Verify WebAuthn passkey assertion and mark session MFA-verified',
  ),

  // ---------------------------------------------------------------------------
  // 2. Workspaces, Admin Security, SSO, SCIM Tokens, Audit, Analytics & Retention
  // ---------------------------------------------------------------------------
  ...prefixedSecured(WS_PREFIXES, [
    ['GET', '', 'workspace_acl', 'List workspaces accessible to caller'],
    ['POST', '', 'workspace_acl', 'Create workspace (requires Better Auth session)'],
    ['GET', '/:workspaceId', 'workspace_acl', 'Get workspace metadata'],
    ['PATCH', '/:workspaceId', 'workspace_admin', 'Update workspace metadata'],
    // Members, Groups, Guest Invites
    ['GET', '/:workspaceId/members', 'workspace_acl', 'List workspace members'],
    ['POST', '/:workspaceId/members', 'workspace_admin', 'Add workspace member'],
    ['PATCH', '/:workspaceId/members/:userId', 'workspace_admin', 'Update workspace member role'],
    ['DELETE', '/:workspaceId/members/:userId', 'workspace_admin', 'Remove workspace member'],
    ['GET', '/:workspaceId/groups', 'workspace_acl', 'List workspace groups'],
    ['POST', '/:workspaceId/groups', 'workspace_admin', 'Create workspace group'],
    ['PATCH', '/:workspaceId/groups/:groupId', 'workspace_admin', 'Update workspace group'],
    ['DELETE', '/:workspaceId/groups/:groupId', 'workspace_admin', 'Delete workspace group'],
    ['GET', '/:workspaceId/groups/:groupId/members', 'workspace_acl', 'List group members'],
    ['POST', '/:workspaceId/groups/:groupId/members', 'workspace_admin', 'Add group member'],
    [
      'DELETE',
      '/:workspaceId/groups/:groupId/members/:userId',
      'workspace_admin',
      'Remove group member',
    ],
    ['GET', '/:workspaceId/guest-invites', 'workspace_acl', 'List guest invites (ACL-filtered)'],
    ['POST', '/:workspaceId/guest-invites', 'workspace_acl', 'Create guest invite (share ACL)'],
    [
      'DELETE',
      '/:workspaceId/guest-invites/:inviteId',
      'workspace_acl',
      'Revoke guest invite (share ACL)',
    ],
    // Security policy, SSO providers, SCIM tokens & First-Admin Bootstrap
    ['GET', '/:workspaceId/security/policy', 'workspace_admin', 'Read workspace security policy'],
    ['PUT', '/:workspaceId/security/policy', 'workspace_admin', 'Update workspace security policy'],
    [
      'GET',
      '/:workspaceId/security/effective-policy',
      'workspace_acl',
      'Read effective workspace/teamspace policy',
    ],
    [
      'GET',
      '/:workspaceId/security/profile',
      'workspace_admin',
      'Read resolved 5-tier tightening-only security profile matrix and warnings',
    ],
    [
      'POST',
      '/:workspaceId/security/profile/reset',
      'workspace_admin',
      'Reset workspace custom security overrides to active preset baseline',
    ],
    [
      'POST',
      '/:workspaceId/security/bootstrap-admin',
      'workspace_admin',
      'Explicit one-time First-Admin Bootstrap for 0-member workspace',
    ],
    ['GET', '/:workspaceId/sso/providers', 'workspace_admin', 'List workspace SSO providers'],
    ['POST', '/:workspaceId/sso/providers', 'workspace_admin', 'Create workspace SSO provider'],
    [
      'PATCH',
      '/:workspaceId/sso/providers/:providerId',
      'workspace_admin',
      'Update workspace SSO provider',
    ],
    [
      'DELETE',
      '/:workspaceId/sso/providers/:providerId',
      'workspace_admin',
      'Delete workspace SSO provider',
    ],
    [
      'POST',
      '/:workspaceId/sso/saml/parse-metadata',
      'workspace_admin',
      'Parse SAML IdP metadata XML',
    ],
    ['GET', '/:workspaceId/scim/tokens', 'workspace_admin', 'List SCIM 2.0 bearer tokens'],
    ['POST', '/:workspaceId/scim/tokens', 'workspace_admin', 'Create SCIM 2.0 bearer token'],
    [
      'DELETE',
      '/:workspaceId/scim/tokens/:tokenId',
      'workspace_admin',
      'Revoke SCIM 2.0 bearer token',
    ],
    // Governance: Audit Log, Analytics, Retention, Wiki Expiry
    ['GET', '/:workspaceId/analytics', 'workspace_admin', 'Read workspace content analytics'],
    ['GET', '/:workspaceId/audit-log', 'workspace_admin', 'Query immutable workspace audit log'],
    ['GET', '/:workspaceId/audit-log/export', 'workspace_admin', 'Export workspace audit log'],
    ['POST', '/:workspaceId/audit-log/process', 'workspace_admin', 'Drain audit log outbox worker'],
    [
      'GET',
      '/:workspaceId/audit/verify',
      'workspace_admin',
      'Verify SHA-256 hash-chain integrity of workspace audit log',
    ],
    ['GET', '/:workspaceId/retention', 'workspace_admin', 'Read workspace trash retention policy'],
    [
      'PUT',
      '/:workspaceId/retention',
      'workspace_admin',
      'Update workspace trash retention policy',
    ],
    [
      'POST',
      '/:workspaceId/retention/purge-now',
      'workspace_admin',
      'Run immediate trash retention purge',
    ],
    [
      'POST',
      '/:workspaceId/wiki/process-expirations',
      'workspace_admin',
      'Process expired wiki verifications',
    ],
  ]),
  secured(
    'GET',
    '/internal/workspaces/:workspaceId/pages',
    'workspace_acl',
    'List workspace pages (ACL-filtered)',
  ),
  secured(
    'GET',
    '/api/workspaces/:workspaceId/published-pages',
    'workspace_acl',
    'List published pages in workspace',
  ),
  secured(
    'GET',
    '/workspaces/:workspaceId/published-pages',
    'workspace_acl',
    'List published pages in workspace (direct alias)',
  ),
  // MS-19: Opt-In Mandatory-ACL RAG Infrastructure (ADR-0012 — Zero Embedded AI UI)
  secured(
    'GET',
    '/api/workspaces/:workspaceId/rag/config',
    'workspace_admin',
    'Read workspace RAG provider configuration (redacted; default-OFF)',
  ),
  secured(
    'PUT',
    '/api/workspaces/:workspaceId/rag/config',
    'workspace_admin',
    'Update workspace RAG provider configuration and egress guardrails',
  ),
  secured(
    'POST',
    '/api/workspaces/:workspaceId/rag/retrieve',
    'workspace_acl',
    'Execute mandatory-ACL hybrid RRF retrieval returning cited chunks',
  ),
  secured(
    'GET',
    '/api/workspaces/:workspaceId/rag/backfill',
    'workspace_admin',
    'List crash-resumable workspace RAG backfill jobs',
  ),
  secured(
    'POST',
    '/api/workspaces/:workspaceId/rag/backfill',
    'workspace_admin',
    'Start a crash-resumable, rate-throttled RAG embedding backfill job',
  ),
  secured(
    'PATCH',
    '/api/workspaces/:workspaceId/rag/backfill/:jobId',
    'workspace_admin',
    'Pause, resume, or cancel a workspace RAG backfill job',
  ),
  secured(
    'GET',
    '/api/workspaces/:workspaceId/rag/chunks',
    'workspace_admin',
    'List and search indexed workspace RAG chunks for admin inspection',
  ),
  secured(
    'PATCH',
    '/api/workspaces/:workspaceId/rag/chunks/:chunkId',
    'workspace_admin',
    'Manually edit a workspace RAG chunk, recalculate content hash, and optionally re-embed',
  ),
  secured(
    'DELETE',
    '/api/workspaces/:workspaceId/rag/chunks/:chunkId',
    'workspace_admin',
    'Delete an indexed workspace RAG chunk',
  ),
  secured(
    'GET',
    '/api/security/instance-config',
    'host_admin',
    'Inspect host/instance security preset, locks, and live exposure warnings',
  ),
  secured(
    'PUT',
    '/api/security/instance-config',
    'host_admin',
    'Update host/instance security preset or overrides (forbids remote local_only toggle)',
  ),
  // Machine-level Host Control Plane (`/host-admin/*` — ADR-0009 / MS-16)
  secured(
    'GET',
    '/host-admin/status',
    'host_admin',
    'Inspect host runtime status, engine health, disk usage, and control-plane posture',
  ),
  secured(
    'GET',
    '/host-admin/diagnostics/network',
    'host_admin',
    'Inspect bind address, LAN interfaces, TLS posture, and LAN HTTPS readiness',
  ),
  secured(
    'GET',
    '/host-admin/backups',
    'host_admin',
    'List verified host backup snapshots under BACKUP_ROOT',
  ),
  secured(
    'POST',
    '/host-admin/backups',
    'host_admin',
    'Create a SHA-256 verified host backup snapshot',
  ),
  secured(
    'GET',
    '/host-admin/upgrade/status',
    'host_admin',
    'Read host upgrade and rollback state',
  ),
  secured(
    'GET',
    '/host-admin/updates/check',
    'host_admin',
    'Check GitHub Releases latest stable tag (zero outbound calls in Local-only mode)',
  ),
  secured(
    'POST',
    '/host-admin/upgrade/prepare',
    'host_admin',
    'Create mandatory pre-upgrade backup snapshot and prepare safe upgrade plan',
  ),
  secured(
    'POST',
    '/host-admin/upgrade/rollback',
    'host_admin',
    'Verify snapshot manifest integrity and execute 1-click rollback',
  ),
  // MS-17 Part 2: Storage Migration, rclone DR, 5-Gate Restore Drill & Mode Switcher
  secured(
    'GET',
    '/host-admin/storage/migrations',
    'host_admin',
    'List storage migration jobs and active BlobStore driver summary',
  ),
  secured(
    'POST',
    '/host-admin/storage/migrations',
    'host_admin',
    'Run dry-run scan or mandatory SHA-256 verified BlobStore migration',
  ),
  secured(
    'GET',
    '/host-admin/storage/migrations/:jobId',
    'host_admin',
    'Poll live progress and failure diagnostics for a storage migration job',
  ),
  secured(
    'POST',
    '/host-admin/storage/cutover',
    'host_admin',
    'Switch active BlobStore driver after mandatory SHA-256 verification (locked if failed > 0)',
  ),
  secured(
    'GET',
    '/host-admin/dr/config',
    'host_admin',
    'Read Tier-3 rclone remotes (redacted), backup/mirror schedule, and recent drills',
  ),
  secured(
    'PUT',
    '/host-admin/dr/config',
    'host_admin',
    'Update nightly backup and Obsidian export mirror schedule configuration',
  ),
  secured(
    'POST',
    '/host-admin/dr/remotes',
    'host_admin',
    'Create or update an encrypted Tier-3 rclone remote',
  ),
  secured(
    'DELETE',
    '/host-admin/dr/remotes/:remoteId',
    'host_admin',
    'Delete a configured Tier-3 rclone remote',
  ),
  secured(
    'POST',
    '/host-admin/dr/remotes/:remoteId/test',
    'host_admin',
    'Validate and test connectivity to a configured Tier-3 rclone remote',
  ),
  secured(
    'GET',
    '/host-admin/dr/restore-drills',
    'host_admin',
    'List historical 5-gate disaster recovery restore drill reports',
  ),
  secured(
    'POST',
    '/host-admin/dr/restore-drill',
    'host_admin',
    'Trigger an on-demand 5-gate disaster recovery restore drill on a backup snapshot',
  ),
  secured(
    'POST',
    '/host-admin/mode-switch/plan',
    'host_admin',
    'Generate a verified Offline -> Local Host -> NAS/VPS mode-switch plan',
  ),
  secured(
    'POST',
    '/host-admin/mode-switch/execute',
    'host_admin',
    'Verify snapshot + migration integrity and execute guided host mode switch',
  ),
  // MS-17 Part 3: Google Drive Tier-2/3 Production GA (ADR-0010 Option A — Zero CASA)
  secured(
    'GET',
    '/host-admin/gdrive/config',
    'host_admin',
    'Read Google Drive Tier-2/3 configuration (redacted) and zero-CASA snippets',
  ),
  secured(
    'PUT',
    '/host-admin/gdrive/config',
    'host_admin',
    'Save Google Drive Tier-2/3 configuration with keyring-encrypted BYO OAuth or rclone S3 secrets',
  ),
  secured(
    'POST',
    '/host-admin/gdrive/test',
    'host_admin',
    'Run live Google Drive connectivity, folder writeability, and storage quota test',
  ),
  secured('GET', '/api/users/:userId', 'workspace_acl', 'Read user profile'),
  secured('PATCH', '/api/users/me', 'workspace_acl', 'Update own display name and avatar'),
  secured('PATCH', '/internal/users/me', 'workspace_acl', 'Update own display name and avatar'),
  secured('POST', '/api/guest-invites/accept', 'workspace_acl', 'Accept guest invite'),
  secured('POST', '/internal/guest-invites/accept', 'workspace_acl', 'Accept guest invite'),

  // ---------------------------------------------------------------------------
  // 3. Blocks, Pages, Snapshots, Synced Blocks, Media & Unfurl
  // ---------------------------------------------------------------------------
  secured('POST', '/internal/pages', 'workspace_acl', 'Create page/block'),
  secured('GET', '/internal/pages/:id', 'workspace_acl', 'Read page metadata'),
  secured('PATCH', '/internal/pages/:id', 'workspace_acl', 'Update page metadata'),
  secured('GET', '/internal/pages/:id/children', 'workspace_acl', 'List child pages'),
  secured('POST', '/internal/pages/:id/duplicate', 'workspace_acl', 'Duplicate page'),
  secured('GET', '/internal/pages/:id/snapshots', 'workspace_acl', 'List page snapshots'),
  secured('POST', '/internal/pages/:id/snapshots', 'workspace_acl', 'Create page snapshot'),
  secured('GET', '/internal/pages/:id/snapshots/:snapshotId', 'workspace_acl', 'Get snapshot'),
  secured(
    'POST',
    '/internal/pages/:id/snapshots/:snapshotId/restore',
    'workspace_acl',
    'Restore page snapshot',
  ),
  secured('POST', '/internal/blocks/:id/move', 'workspace_acl', 'Move/reorder block'),
  secured('POST', '/internal/blocks/:id/trash', 'workspace_acl', 'Soft-delete block to trash'),
  secured('POST', '/internal/blocks/:id/restore', 'workspace_acl', 'Restore block from trash'),
  secured('DELETE', '/internal/blocks/:id', 'workspace_acl', 'Permanently delete block'),
  secured('GET', '/internal/blocks/:id/backlinks', 'workspace_acl', 'Get block backlinks'),
  secured('GET', '/internal/synced-blocks/:syncGroupId', 'workspace_acl', 'Read synced block'),
  secured('PUT', '/internal/synced-blocks/:syncGroupId', 'workspace_acl', 'Update synced block'),
  secured(
    'POST',
    '/internal/synced-blocks/:syncGroupId/unsync-all',
    'workspace_acl',
    'Unsync all instances of synced block group',
  ),
  secured('POST', '/internal/blobs', 'workspace_acl', 'Upload workspace/page blob asset'),
  secured(
    'GET',
    '/internal/blobs/:id',
    'workspace_acl',
    'Serve blob asset (workspace/page read ACL or signed token)',
  ),
  secured('POST', '/internal/unfurl', 'workspace_acl', 'Unfurl external URL (authenticated)'),
  secured('GET', '/internal/unfurl', 'workspace_acl', 'Unfurl external URL GET (authenticated)'),

  // Page Verification, Analytics, Publish, Export PDF, Comments, Updates, Share, Connections
  ...prefixedSecured(PAGE_API_INTERNAL_PREFIXES, [
    ['GET', '/:id/verification', 'workspace_acl', 'Read page wiki verification'],
    ['PUT', '/:id/verification', 'workspace_acl', 'Set page wiki verification'],
    ['DELETE', '/:id/verification', 'workspace_acl', 'Remove page wiki verification'],
    ['POST', '/:id/views', 'workspace_acl', 'Record page analytics view'],
    ['GET', '/:id/analytics', 'workspace_acl', 'Read page analytics'],
    [
      'PUT',
      '/:id/analytics/viewer-preference',
      'workspace_acl',
      'Update opt-in page viewer history preference',
    ],
  ]),
  ...prefixedSecured(PAGE_API_DIRECT_PREFIXES, [
    ['GET', '/:id/publish', 'workspace_acl', 'Get page publish settings'],
    ['PUT', '/:id/publish', 'workspace_acl', 'Publish or update public page settings'],
    ['DELETE', '/:id/publish', 'workspace_acl', 'Unpublish page'],
    ['POST', '/:id/export/pdf', 'workspace_acl', 'Export single page to PDF'],
  ]),
  secured('GET', '/api/pages/:id/backlinks', 'workspace_acl', 'Get page backlinks'),
  secured('GET', '/api/pages/:id/share', 'workspace_acl', 'Get page share snapshot'),
  secured(
    'PUT',
    '/api/pages/:id/share/general-access',
    'workspace_acl',
    'Update page general access',
  ),
  secured('POST', '/api/pages/:id/share/invite', 'workspace_acl', 'Invite user/group/guest'),
  secured('GET', '/api/pages/:pageId/comments', 'workspace_acl', 'List page comments'),
  secured('POST', '/api/pages/:pageId/comments', 'workspace_acl', 'Create comment thread'),
  secured('POST', '/api/comments/:threadId/replies', 'workspace_acl', 'Reply to comment thread'),
  secured('PATCH', '/api/comments/:threadId/status', 'workspace_acl', 'Resolve/reopen thread'),
  secured('PATCH', '/api/comments/messages/:messageId', 'workspace_acl', 'Edit comment message'),
  secured('DELETE', '/api/comments/messages/:messageId', 'workspace_acl', 'Delete comment message'),
  secured(
    'POST',
    '/api/comments/messages/:messageId/reactions',
    'workspace_acl',
    'Toggle comment reaction',
  ),
  secured('GET', '/api/pages/:pageId/updates', 'workspace_acl', 'List page updates feed'),
  secured('PUT', '/api/pages/:pageId/follow', 'workspace_acl', 'Toggle page follow status'),
  secured(
    'POST',
    '/api/pages/:pageId/suggestions/events',
    'workspace_acl',
    'Record suggestion event',
  ),

  // ---------------------------------------------------------------------------
  // 4. Permissions, Teamspaces, Search, Graph, Inbox, Reminders, Templates & Home
  // ---------------------------------------------------------------------------
  ...prefixedSecured(PERM_PREFIXES, [
    ['GET', '/rules', 'workspace_acl', 'List permission rules on block'],
    ['POST', '/rules', 'workspace_acl', 'Upsert permission rule on block'],
    ['DELETE', '/rules/:ruleId', 'workspace_acl', 'Delete permission rule'],
    ['GET', '/effective', 'workspace_acl', 'Evaluate effective block permission'],
    ['PATCH', '/blocks/:blockId/restrict-access', 'workspace_acl', 'Toggle restrict_access'],
  ]),
  ...prefixedSecured(TS_PREFIXES, [
    ['GET', '', 'workspace_acl', 'List workspace teamspaces'],
    ['POST', '', 'workspace_acl', 'Create teamspace'],
    ['GET', '/:id', 'workspace_acl', 'Get teamspace details'],
    ['PATCH', '/:id', 'workspace_acl', 'Update teamspace settings'],
    ['POST', '/:id/archive', 'workspace_acl', 'Archive teamspace'],
    ['POST', '/:id/restore', 'workspace_acl', 'Restore teamspace'],
    ['POST', '/:id/join', 'workspace_acl', 'Join open teamspace'],
    ['POST', '/:id/leave', 'workspace_acl', 'Leave teamspace'],
    ['GET', '/:teamspaceId/members', 'workspace_acl', 'List teamspace members'],
    ['POST', '/:teamspaceId/members', 'workspace_acl', 'Add teamspace member'],
    ['PATCH', '/:teamspaceId/members/:userId', 'workspace_acl', 'Update teamspace member role'],
    ['DELETE', '/:teamspaceId/members/:userId', 'workspace_acl', 'Remove teamspace member'],
  ]),
  secured('GET', '/internal/search', 'workspace_acl', 'Search workspace blocks (GET)'),
  secured('POST', '/internal/search', 'workspace_acl', 'Search workspace blocks (POST)'),
  secured('GET', '/api/graph', 'workspace_acl', 'Query workspace knowledge graph'),
  secured('GET', '/internal/graph', 'workspace_acl', 'Query workspace knowledge graph (internal)'),
  secured('GET', '/internal/reminders', 'workspace_acl', 'List reminders'),
  secured('POST', '/internal/reminders', 'workspace_acl', 'Create reminder'),
  secured('PATCH', '/internal/reminders/:id', 'workspace_acl', 'Update reminder'),
  secured('DELETE', '/internal/reminders/:id', 'workspace_acl', 'Delete reminder'),
  secured('POST', '/internal/reminders/process-due', 'workspace_admin', 'Process due reminders'),
  secured('GET', '/internal/inbox', 'workspace_acl', 'List inbox notifications'),
  secured(
    'GET',
    '/api/notifications/preferences',
    'workspace_acl',
    'Read own notification preferences',
  ),
  secured(
    'PATCH',
    '/api/notifications/preferences',
    'workspace_acl',
    'Update own notification preferences',
  ),
  secured(
    'GET',
    '/api/workspaces/:workspaceId/translation/config',
    'workspace_acl',
    'Read workspace translation settings (API key masked; default-OFF)',
  ),
  secured(
    'PUT',
    '/api/workspaces/:workspaceId/translation/config',
    'workspace_admin',
    'Update workspace translation settings and encrypted provider API key',
  ),
  secured(
    'POST',
    '/api/workspaces/:workspaceId/translation/test',
    'workspace_admin',
    'Test a translation provider with a fixed sample sentence',
  ),
  secured(
    'POST',
    '/api/workspaces/:workspaceId/translation/translate',
    'workspace_acl',
    'Translate text from a readable page through the configured provider',
  ),
  secured('GET', '/api/workspaces/:workspaceId/emojis', 'workspace_acl', 'List custom emoji'),
  secured('POST', '/api/workspaces/:workspaceId/emojis', 'workspace_acl', 'Add a custom emoji'),
  secured(
    'DELETE',
    '/api/workspaces/:workspaceId/emojis/:emojiId',
    'workspace_acl',
    'Delete a custom emoji',
  ),
  secured('POST', '/internal/inbox', 'workspace_acl', 'Create inbox notification'),
  secured('PATCH', '/internal/inbox/:id', 'workspace_acl', 'Update inbox notification'),
  secured(
    'POST',
    '/internal/inbox/mark-all-read',
    'workspace_acl',
    'Mark inbox notifications read',
  ),
  secured(
    'POST',
    '/internal/notifications/process',
    'workspace_admin',
    'Process pending outbox notifications',
  ),
  secured(
    'POST',
    '/internal/notifications/send-digests',
    'workspace_admin',
    'Send pending email digests',
  ),
  ...prefixedSecured(TEMPLATE_PREFIXES, [
    ['GET', '/system', 'workspace_acl', 'List built-in starter system templates'],
    ['POST', '/system/install', 'workspace_acl', 'Install built-in starter template'],
  ]),
  ...prefixedSecured(HOME_PREFIXES, [
    ['GET', '/my-tasks', 'workspace_acl', 'List ACL-filtered My Tasks rollup'],
  ]),

  // ---------------------------------------------------------------------------
  // 5. Databases, Views, Templates, CSV, Charts, Sub-Items, Dependencies & Automations
  // ---------------------------------------------------------------------------
  ...prefixedSecured(DB_PREFIXES, [
    ['POST', '', 'workspace_acl', 'Create database collection'],
    ['GET', '', 'workspace_acl', 'List workspace databases'],
    ['GET', '/:id', 'workspace_acl', 'Get database schema and views'],
    ['PATCH', '/:id', 'workspace_acl', 'Update database metadata/lock'],
    ['DELETE', '/:id', 'workspace_acl', 'Delete database'],
    ['POST', '/:id/properties', 'workspace_acl', 'Create database property'],
    ['PATCH', '/:id/properties/:propertyId', 'workspace_acl', 'Update database property'],
    [
      'POST',
      '/:id/properties/:propertyId/change-type',
      'workspace_acl',
      'Migrate database property type',
    ],
    ['DELETE', '/:id/properties/:propertyId', 'workspace_acl', 'Delete database property'],
    ['POST', '/:id/rows', 'workspace_acl', 'Create database row'],
    ['GET', '/:id/rows', 'workspace_acl', 'List database rows'],
    ['GET', '/:id/rows/:rowId', 'workspace_acl', 'Get database row'],
    ['PATCH', '/:id/rows/:rowId', 'workspace_acl', 'Update database row'],
    ['DELETE', '/:id/rows/:rowId', 'workspace_acl', 'Delete database row'],
    ['POST', '/:id/views', 'workspace_acl', 'Create database view'],
    ['PATCH', '/:id/views/:viewId', 'workspace_acl', 'Update database view'],
    ['DELETE', '/:id/views/:viewId', 'workspace_acl', 'Delete database view'],
    ['GET', '/:id/templates', 'workspace_acl', 'List database templates'],
    ['POST', '/:id/templates', 'workspace_acl', 'Create database template'],
    ['PATCH', '/:id/templates/:templateId', 'workspace_acl', 'Update database template'],
    ['DELETE', '/:id/templates/:templateId', 'workspace_acl', 'Delete database template'],
    ['POST', '/:id/rows/:rowId/apply-template', 'workspace_acl', 'Apply template to row'],
    ['POST', '/:id/query', 'workspace_acl', 'Execute indexed database query'],
    ['POST', '/import/csv/preview', 'workspace_acl', 'Preview CSV import mapping'],
    ['POST', '/import/csv', 'workspace_acl', 'Import CSV as new database'],
    ['POST', '/:id/merge/csv', 'workspace_acl', 'Merge CSV rows into database'],
    ['POST', '/:id/export/csv', 'workspace_acl', 'Export database view/full CSV (POST)'],
    ['GET', '/:id/export/csv', 'workspace_acl', 'Export database view/full CSV (GET)'],
    ['POST', '/:id/chart', 'workspace_acl', 'Compute database chart aggregation'],
    ['POST', '/:id/sub-items', 'workspace_acl', 'Enable database sub-items'],
    ['POST', '/:id/dependencies', 'workspace_acl', 'Enable database dependencies'],
    ['PATCH', '/:id/dependencies', 'workspace_acl', 'Update database dependency shift mode'],
    ['PUT', '/:id/page-layout', 'workspace_acl', 'Save customizable row page layout'],
    [
      'PUT',
      '/:id/templates/:templateId/recurrence',
      'workspace_acl',
      'Configure recurring template',
    ],
    ['PUT', '/:id/tasks-config', 'workspace_acl', 'Configure Tasks database settings'],
    ['DELETE', '/:id/tasks-config', 'workspace_acl', 'Remove Tasks database settings'],
  ]),
  secured('GET', '/api/databases/:id/automations', 'workspace_acl', 'List database automations'),
  secured('POST', '/api/databases/:id/automations', 'workspace_acl', 'Create database automation'),
  secured(
    'PATCH',
    '/api/databases/:id/automations/:ruleId',
    'workspace_acl',
    'Update database automation',
  ),
  secured(
    'DELETE',
    '/api/databases/:id/automations/:ruleId',
    'workspace_acl',
    'Delete database automation',
  ),
  secured(
    'GET',
    '/api/databases/:id/automations/runs',
    'workspace_acl',
    'List database automation run logs',
  ),
  secured('POST', '/api/automations/process', 'workspace_acl', 'Process pending automation events'),
  secured(
    'POST',
    '/api/databases/:id/rows/:rowId/buttons/:propertyId/run',
    'workspace_acl',
    'Execute database button property',
  ),
  secured('POST', '/api/buttons/execute', 'workspace_acl', 'Execute page button block'),

  // ---------------------------------------------------------------------------
  // 6. Portability, Bulk Exports, Integrations, OAuth Authorize & Webhooks
  // ---------------------------------------------------------------------------
  secured('POST', '/api/import/notion/api', 'workspace_acl', 'Start Notion API import job'),
  secured('POST', '/api/import/notion/zip', 'workspace_acl', 'Start Notion ZIP import job'),
  secured('GET', '/api/import/jobs', 'workspace_acl', 'List workspace import jobs'),
  secured('GET', '/api/import/jobs/:id', 'workspace_acl', 'Get import job status'),
  secured('POST', '/api/import/jobs/:id/resume', 'workspace_acl', 'Resume import job'),
  secured('GET', '/api/import/jobs/:id/report', 'workspace_acl', 'Download import parity report'),
  secured('POST', '/api/import/markdown', 'workspace_acl', 'Import Markdown/Obsidian vault'),
  secured('POST', '/api/import/html', 'workspace_acl', 'Import standalone HTML'),
  secured('POST', '/api/export/mirror', 'workspace_admin', 'Run Obsidian export mirror'),
  ...prefixedSecured(EXPORT_PREFIXES, [
    ['POST', '/jobs', 'workspace_acl', 'Create bulk workspace/subtree export job'],
    ['GET', '/jobs', 'workspace_acl', 'List bulk export jobs'],
    ['GET', '/jobs/:id', 'workspace_acl', 'Get bulk export job'],
    ['GET', '/jobs/:id/download', 'workspace_acl', 'Download bulk export archive'],
  ]),
  secured('GET', '/api/integrations', 'workspace_acl', 'List workspace integrations'),
  secured('POST', '/api/integrations', 'workspace_admin', 'Create workspace integration'),
  secured('GET', '/api/integrations/:id', 'workspace_acl', 'Get integration details'),
  secured('PATCH', '/api/integrations/:id', 'workspace_admin', 'Update integration'),
  secured('DELETE', '/api/integrations/:id', 'workspace_admin', 'Delete integration'),
  secured(
    'POST',
    '/api/integrations/:id/rotate-secret',
    'workspace_admin',
    'Rotate integration key',
  ),
  secured('DELETE', '/api/integrations/grants/:grantId', 'workspace_admin', 'Revoke OAuth grant'),
  secured(
    'GET',
    '/api/pages/:id/connections',
    'workspace_acl',
    'List page integration connections',
  ),
  secured('POST', '/api/pages/:id/connections', 'workspace_acl', 'Connect integration to page'),
  secured(
    'DELETE',
    '/api/pages/:id/connections/:appId',
    'workspace_acl',
    'Disconnect integration from page',
  ),
  secured('POST', '/oauth/authorize', 'workspace_acl', 'OAuth 2.1 user authorization consent'),
  secured(
    'GET',
    '/api/integrations/:appId/webhooks',
    'workspace_admin',
    'List integration webhook subscriptions',
  ),
  secured(
    'POST',
    '/api/integrations/:appId/webhooks',
    'workspace_admin',
    'Create integration webhook subscription',
  ),
  secured(
    'PATCH',
    '/api/integrations/:appId/webhooks/:webhookId',
    'workspace_admin',
    'Update integration webhook subscription',
  ),
  secured(
    'DELETE',
    '/api/integrations/:appId/webhooks/:webhookId',
    'workspace_admin',
    'Delete integration webhook subscription',
  ),
  secured(
    'POST',
    '/api/integrations/:appId/webhooks/:webhookId/rotate-secret',
    'workspace_admin',
    'Rotate webhook HMAC secret',
  ),
  secured(
    'GET',
    '/api/integrations/:appId/webhooks/:webhookId/deliveries',
    'workspace_admin',
    'List webhook delivery logs',
  ),
  secured(
    'POST',
    '/api/integrations/:appId/webhooks/:webhookId/deliveries/:deliveryId/redeliver',
    'workspace_admin',
    'Redeliver failed webhook event',
  ),
  secured('POST', '/api/webhooks/process', 'workspace_admin', 'Process pending outbound webhooks'),

  // ---------------------------------------------------------------------------
  // 7. Notion-Compatible Public REST API (/v1/* — Bot Bearer Token + Bot ACL)
  // ---------------------------------------------------------------------------
  secured('GET', '/v1/users/me', 'bot_acl', 'Retrieve authenticated bot user'),
  secured('GET', '/v1/users', 'bot_acl', 'List workspace users (bot capability-checked)'),
  secured('GET', '/v1/users/:user_id', 'bot_acl', 'Retrieve workspace user'),
  secured('POST', '/v1/search', 'bot_acl', 'Search bot-connected pages and databases'),
  secured('POST', '/v1/pages', 'bot_acl', 'Create page under bot-connected parent'),
  secured('GET', '/v1/pages/:page_id', 'bot_acl', 'Retrieve bot-connected page'),
  secured('PATCH', '/v1/pages/:page_id', 'bot_acl', 'Update bot-connected page'),
  secured('DELETE', '/v1/pages/:page_id', 'bot_acl', 'Trash bot-connected page'),
  secured('POST', '/v1/pages/:page_id/move', 'bot_acl', 'Move bot-connected page'),
  secured(
    'GET',
    '/v1/pages/:page_id/properties/:property_id',
    'bot_acl',
    'Retrieve page property item',
  ),
  secured('GET', '/v1/pages/:page_id/backlinks', 'bot_acl', 'List bot-ACL-filtered page backlinks'),
  secured('GET', '/v1/graph/neighbors', 'bot_acl', 'Get bot-ACL-filtered graph neighbors'),
  secured('GET', '/v1/blocks/:block_id', 'bot_acl', 'Retrieve bot-connected block'),
  secured('PATCH', '/v1/blocks/:block_id', 'bot_acl', 'Update bot-connected block'),
  secured('DELETE', '/v1/blocks/:block_id', 'bot_acl', 'Delete bot-connected block'),
  secured('GET', '/v1/blocks/:block_id/children', 'bot_acl', 'List block children'),
  secured('PATCH', '/v1/blocks/:block_id/children', 'bot_acl', 'Append block children'),
  secured('POST', '/v1/databases', 'bot_acl', 'Create database under bot-connected parent'),
  secured('GET', '/v1/databases/:database_id', 'bot_acl', 'Retrieve bot-connected database'),
  secured('PATCH', '/v1/databases/:database_id', 'bot_acl', 'Update bot-connected database'),
  secured('POST', '/v1/databases/:database_id/query', 'bot_acl', 'Query bot-connected database'),
  secured('GET', '/v1/data_sources/:data_source_id', 'bot_acl', 'Retrieve data source'),
  secured('PATCH', '/v1/data_sources/:data_source_id', 'bot_acl', 'Update data source'),
  secured('POST', '/v1/data_sources/:data_source_id/query', 'bot_acl', 'Query data source'),
  secured(
    'GET',
    '/v1/data_sources/:data_source_id/templates',
    'bot_acl',
    'List data source templates',
  ),
  secured('GET', '/v1/comments', 'bot_acl', 'List comments on bot-connected block'),
  secured('POST', '/v1/comments', 'bot_acl', 'Create comment on bot-connected page/thread'),
  // MS-20 Part 1: Progressive OpenAPI 3.1 Retrieval Endpoints (`/v1/retrieval/*`)
  secured(
    'POST',
    '/v1/retrieval/search',
    'bot_acl',
    'Bot-ACL hybrid/lexical retrieval search returning cited chunks and provenance',
  ),
  secured(
    'GET',
    '/v1/retrieval/pages/:id/outline',
    'bot_acl',
    'Bot-ACL compact page outline (headings, properties, block counts, token estimate)',
  ),
  secured(
    'GET',
    '/v1/retrieval/blocks/:id/window',
    'bot_acl',
    'Bot-ACL bounded surrounding block window with token ceiling',
  ),
  secured(
    'GET',
    '/v1/retrieval/graph',
    'bot_acl',
    'Bot-ACL 1..3 hop knowledge graph neighborhood with backlinks and relations',
  ),

  // ---------------------------------------------------------------------------
  // 8. SCIM 2.0 Provisioning API (/scim/v2/* — Workspace SCIM Bearer Token)
  // ---------------------------------------------------------------------------
  secured(
    'GET',
    '/scim/v2/ServiceProviderConfig',
    'scim_bearer',
    'SCIM 2.0 ServiceProviderConfig discovery',
  ),
  secured('GET', '/scim/v2/ResourceTypes', 'scim_bearer', 'SCIM 2.0 ResourceTypes discovery'),
  secured('GET', '/scim/v2/Schemas', 'scim_bearer', 'SCIM 2.0 Schemas discovery'),
  secured('GET', '/scim/v2/Users', 'scim_bearer', 'SCIM 2.0 list workspace users'),
  secured('POST', '/scim/v2/Users', 'scim_bearer', 'SCIM 2.0 provision workspace user'),
  secured('GET', '/scim/v2/Users/:id', 'scim_bearer', 'SCIM 2.0 retrieve workspace user'),
  secured('PUT', '/scim/v2/Users/:id', 'scim_bearer', 'SCIM 2.0 replace workspace user'),
  secured('PATCH', '/scim/v2/Users/:id', 'scim_bearer', 'SCIM 2.0 patch/deactivate user'),
  secured('DELETE', '/scim/v2/Users/:id', 'scim_bearer', 'SCIM 2.0 deprovision user'),
  secured('GET', '/scim/v2/Groups', 'scim_bearer', 'SCIM 2.0 list workspace groups'),
  secured('POST', '/scim/v2/Groups', 'scim_bearer', 'SCIM 2.0 create workspace group'),
  secured('GET', '/scim/v2/Groups/:id', 'scim_bearer', 'SCIM 2.0 retrieve workspace group'),
  secured('PUT', '/scim/v2/Groups/:id', 'scim_bearer', 'SCIM 2.0 replace workspace group'),
  secured('PATCH', '/scim/v2/Groups/:id', 'scim_bearer', 'SCIM 2.0 patch group membership'),
  secured('DELETE', '/scim/v2/Groups/:id', 'scim_bearer', 'SCIM 2.0 delete workspace group'),
];

export const WS_ROOM_MANIFEST: readonly WsRoomManifestEntry[] = [
  {
    roomKind: 'page',
    prefix: 'page:',
    classification: 'workspace_acl',
    description:
      'Page Yjs collaborative document room — authenticated via Hocuspocus onAuthenticate + PermissionsService (read/edit_content)',
    negativeTestId: 'ws:page:unauth-and-idor',
  },
  {
    roomKind: 'sync',
    prefix: 'sync:',
    classification: 'workspace_acl',
    description:
      'Synced Block Yjs sub-document room — authenticated via Hocuspocus onAuthenticate + PermissionsService (read/edit_content)',
    negativeTestId: 'ws:sync:unauth-and-idor',
  },
  {
    roomKind: 'db',
    prefix: 'db:',
    classification: 'workspace_acl',
    description:
      'Database live-event room — authenticated via Hocuspocus onAuthenticate + backing block read ACL, read-only for Yjs mutations',
    negativeTestId: 'ws:db:unauth-and-idor',
  },
];

export const MCP_TOOL_MANIFEST: readonly McpToolManifestEntry[] = [
  {
    toolName: 'search',
    classification: 'bot_acl',
    description: 'Search pages and databases connected to the integration bot',
    negativeTestId: 'mcp:search:bot-acl',
  },
  {
    toolName: 'get_page',
    classification: 'bot_acl',
    description: 'Retrieve a connected page as Markdown with ^block-id anchors',
    negativeTestId: 'mcp:get_page:bot-acl',
  },
  {
    toolName: 'create_page',
    classification: 'bot_acl',
    description: 'Create a page under a connected parent page or database',
    negativeTestId: 'mcp:create_page:bot-acl',
  },
  {
    toolName: 'update_blocks',
    classification: 'bot_acl',
    description: 'Update or delete blocks inside a connected page',
    negativeTestId: 'mcp:update_blocks:bot-acl',
  },
  {
    toolName: 'append_content',
    classification: 'bot_acl',
    description: 'Append Markdown blocks to a connected page or block',
    negativeTestId: 'mcp:append_content:bot-acl',
  },
  {
    toolName: 'query_database',
    classification: 'bot_acl',
    description: 'Query rows of a connected database',
    negativeTestId: 'mcp:query_database:bot-acl',
  },
  {
    toolName: 'create_row',
    classification: 'bot_acl',
    description: 'Create a new row page in a connected database',
    negativeTestId: 'mcp:create_row:bot-acl',
  },
  {
    toolName: 'update_row',
    classification: 'bot_acl',
    description: 'Update properties or trash state on a connected database row',
    negativeTestId: 'mcp:update_row:bot-acl',
  },
  {
    toolName: 'list_backlinks',
    classification: 'bot_acl',
    description: 'List bot-ACL-filtered backlinks for a connected page',
    negativeTestId: 'mcp:list_backlinks:bot-acl',
  },
  {
    toolName: 'get_graph_neighbors',
    classification: 'bot_acl',
    description: 'Fetch bot-ACL-filtered local link graph neighborhood',
    negativeTestId: 'mcp:get_graph_neighbors:bot-acl',
  },
  {
    toolName: 'add_comment',
    classification: 'bot_acl',
    description: 'Add a comment or reply on a connected page',
    negativeTestId: 'mcp:add_comment:bot-acl',
  },
  {
    toolName: 'list_comments',
    classification: 'bot_acl',
    description: 'List unresolved comments on a connected page or block',
    negativeTestId: 'mcp:list_comments:bot-acl',
  },
  // MS-20 Part 2: Token-budgeted progressive retrieval tools with untrusted-data envelopes
  {
    toolName: 'hybrid_search',
    classification: 'bot_acl',
    description:
      'Execute bot-ACL-enforced hybrid search returning cited chunks in an untrusted_workspace_data envelope',
    negativeTestId: 'mcp:hybrid_search:bot-acl',
  },
  {
    toolName: 'get_outline',
    classification: 'bot_acl',
    description:
      'Fetch compact page outline (title, properties, heading tree, block counts, estimated tokens) with bot ACL',
    negativeTestId: 'mcp:get_outline:bot-acl',
  },
  {
    toolName: 'get_blocks_window',
    classification: 'bot_acl',
    description:
      'Fetch bounded surrounding sibling, parent, and child blocks around a target ^block-id with bot ACL',
    negativeTestId: 'mcp:get_blocks_window:bot-acl',
  },
  {
    toolName: 'query_knowledge_graph',
    classification: 'bot_acl',
    description:
      'Combine matched pages with 1-2 hop bot-ACL-filtered backlinks and database relations',
    negativeTestId: 'mcp:query_knowledge_graph:bot-acl',
  },
];

export function auditRuntimeSecurityInventory(input: {
  routes: readonly RegisteredHttpRoute[];
  wsRoomKinds?: readonly RealtimeRoomKind[];
  mcpToolNames: readonly string[];
  executedNegativeTestIds: ReadonlySet<string>;
  httpManifest?: readonly HttpRouteManifestEntry[];
  wsManifest?: readonly WsRoomManifestEntry[];
  mcpManifest?: readonly McpToolManifestEntry[];
}): RuntimeSecurityInventoryAudit {
  const httpManifest = input.httpManifest ?? HTTP_ROUTE_MANIFEST;
  const wsManifest = input.wsManifest ?? WS_ROOM_MANIFEST;
  const mcpManifest = input.mcpManifest ?? MCP_TOOL_MANIFEST;
  const wsRoomKinds = input.wsRoomKinds ?? REALTIME_ROOM_KINDS;

  const httpManifestByKey = new Map<string, HttpRouteManifestEntry>();
  for (const entry of httpManifest) {
    httpManifestByKey.set(routeKey(entry.method, entry.url), entry);
  }

  const liveRouteKeys = new Set<string>();
  const unregisteredRoutes: string[] = [];
  for (const r of input.routes) {
    const key = routeKey(r.method, r.url);
    liveRouteKeys.add(key);
    if (!httpManifestByKey.has(key)) {
      unregisteredRoutes.push(key);
    }
  }

  const staleManifestRoutes: string[] = [];
  const unjustifiedPublicRoutes: string[] = [];
  const missingNegativeTests: string[] = [];

  for (const entry of httpManifest) {
    const key = routeKey(entry.method, entry.url);
    if (!liveRouteKeys.has(key)) {
      staleManifestRoutes.push(key);
    }
    if (entry.classification === 'public_unauthenticated') {
      if (!entry.publicJustification || entry.publicJustification.trim().length < 5) {
        unjustifiedPublicRoutes.push(key);
      }
      if (entry.negativeTestId && !input.executedNegativeTestIds.has(entry.negativeTestId)) {
        missingNegativeTests.push(`http:${key} (${entry.negativeTestId})`);
      }
    } else {
      if (!entry.negativeTestId || !input.executedNegativeTestIds.has(entry.negativeTestId)) {
        missingNegativeTests.push(`http:${key} (${entry.negativeTestId ?? 'MISSING_ID'})`);
      }
    }
  }

  const wsByKind = new Map<RealtimeRoomKind, WsRoomManifestEntry>();
  for (const entry of wsManifest) {
    wsByKind.set(entry.roomKind, entry);
  }

  const liveWsSet = new Set<RealtimeRoomKind>(wsRoomKinds);
  const unregisteredWsRooms: string[] = [];
  for (const kind of wsRoomKinds) {
    if (!wsByKind.has(kind)) {
      unregisteredWsRooms.push(`${kind}:`);
    }
  }
  const staleWsRooms: string[] = [];
  for (const entry of wsManifest) {
    if (!liveWsSet.has(entry.roomKind)) {
      staleWsRooms.push(entry.prefix);
    }
    if (!input.executedNegativeTestIds.has(entry.negativeTestId)) {
      missingNegativeTests.push(`ws:${entry.prefix} (${entry.negativeTestId})`);
    }
  }

  const mcpByTool = new Map<string, McpToolManifestEntry>();
  for (const entry of mcpManifest) {
    mcpByTool.set(entry.toolName, entry);
  }

  const liveMcpSet = new Set<string>(input.mcpToolNames);
  const unregisteredMcpTools: string[] = [];
  for (const name of input.mcpToolNames) {
    if (!mcpByTool.has(name)) {
      unregisteredMcpTools.push(name);
    }
  }
  const staleMcpTools: string[] = [];
  for (const entry of mcpManifest) {
    if (!liveMcpSet.has(entry.toolName)) {
      staleMcpTools.push(entry.toolName);
    }
    if (!input.executedNegativeTestIds.has(entry.negativeTestId)) {
      missingNegativeTests.push(`mcp:${entry.toolName} (${entry.negativeTestId})`);
    }
  }

  return {
    unregisteredRoutes: unregisteredRoutes.sort(),
    staleManifestRoutes: staleManifestRoutes.sort(),
    unjustifiedPublicRoutes: unjustifiedPublicRoutes.sort(),
    unregisteredWsRooms: unregisteredWsRooms.sort(),
    staleWsRooms: staleWsRooms.sort(),
    unregisteredMcpTools: unregisteredMcpTools.sort(),
    staleMcpTools: staleMcpTools.sort(),
    missingNegativeTests: missingNegativeTests.sort(),
  };
}
