import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { parse as parseYaml } from 'yaml';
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
  .enum(['instance_config', 'instance_env', 'preset', 'workspace', 'teamspace', 'default'])
  .openapi('SecurityPolicySource');

export type SecurityPolicySource = z.infer<typeof SecurityPolicySourceSchema>;

// ---------------------------------------------------------------------------
// 5-Tier Security Presets & Declarative Control Baseline Matrix (MS-14 Part 2)
// ---------------------------------------------------------------------------

export const SecurityPresetSchema = z
  .enum(['local_only', 'low', 'medium', 'high', 'extreme'])
  .openapi('SecurityPreset');

export type SecurityPreset = z.infer<typeof SecurityPresetSchema>;

export const SECURITY_PRESET_LIST: readonly SecurityPreset[] = [
  'local_only',
  'low',
  'medium',
  'high',
  'extreme',
] as const;

export const SECURITY_PRESET_NETWORK_RANK: Readonly<
  Record<Exclude<SecurityPreset, 'local_only'>, number>
> = {
  low: 1,
  medium: 2,
  high: 3,
  extreme: 4,
};

export interface SecurityPresetMetadata {
  id: SecurityPreset;
  label: string;
  description: string;
  requiresLoopbackHost: boolean;
  recommendedFor: string;
}

export const SECURITY_PRESET_METADATA: Readonly<Record<SecurityPreset, SecurityPresetMetadata>> = {
  local_only: {
    id: 'local_only',
    label: 'Local-only',
    description:
      'Architecture-enforced loopback-only mode (127.0.0.1 / ::1 / Unix socket). Rejects proxy headers and non-loopback origins; disables /v1/*, remote MCP HTTP, and Publish-to-Web.',
    requiresLoopbackHost: true,
    recommendedFor: 'Single-user personal desktop or air-gapped local workstation',
  },
  low: {
    id: 'low',
    label: 'Low',
    description:
      'Baseline authenticated home/LAN profile with long session TTLs, optional MFA, public sharing/guests enabled, and SSRF egress protection.',
    requiresLoopbackHost: false,
    recommendedFor: 'Private home LAN or trusted small family/dev server',
  },
  medium: {
    id: 'medium',
    label: 'Medium',
    description:
      'Recommended self-hosted team default: HTTPS/HSTS, 7d idle / 30d absolute sessions, admin MFA, strict CORS/CSRF, and 15m signed blob URLs.',
    requiresLoopbackHost: false,
    recommendedFor: 'Standard internet-exposed self-hosted teams',
  },
  high: {
    id: 'high',
    label: 'High',
    description:
      'Hardened organizational posture: MFA for all users, 24h idle / 7d absolute sessions, verified domains, isolated usercontent origin, external keyring, domain-allowlisted egress, and disabled public sharing/guests.',
    requiresLoopbackHost: false,
    recommendedFor: 'Security-sensitive organizations and regulated teams',
  },
  extreme: {
    id: 'extreme',
    label: 'Extreme',
    description:
      'Maximum lockdown: mandatory SSO + all-user MFA, 4h idle / 24h absolute sessions, IP allowlist required, deny-all outbound egress, disabled /v1/*, remote MCP HTTP, exports, custom HTML sandboxes, and 2-year audit retention.',
    requiresLoopbackHost: false,
    recommendedFor: 'Zero-trust enterprise, defense, or air-gapped institutional deployments',
  },
};

export const SecurityControlCategorySchema = z
  .enum([
    'auth_mfa_sso',
    'session_ttls',
    'network_egress',
    'sharing_sandboxing',
    'crypto_signed_urls',
    'rate_limits_audit',
  ])
  .openapi('SecurityControlCategory');

export type SecurityControlCategory = z.infer<typeof SecurityControlCategorySchema>;

export const MfaEnforcementSchema = z.enum(['optional', 'admins', 'all']).openapi('MfaEnforcement');

export type MfaEnforcement = z.infer<typeof MfaEnforcementSchema>;

export const MFA_ENFORCEMENT_RANK: Readonly<Record<MfaEnforcement, number>> = {
  optional: 0,
  admins: 1,
  all: 2,
};

export const EgressPolicyModeSchema = z
  .enum(['ssrf_blocklist', 'domain_allowlist', 'deny_all'])
  .openapi('EgressPolicyMode');

export type EgressPolicyMode = z.infer<typeof EgressPolicyModeSchema>;

export const EGRESS_POLICY_MODE_RANK: Readonly<Record<EgressPolicyMode, number>> = {
  ssrf_blocklist: 0,
  domain_allowlist: 1,
  deny_all: 2,
};

export const SecurityControlScopeSchema = z
  .enum(['instance', 'workspace', 'teamspace'])
  .openapi('SecurityControlScope');

export type SecurityControlScope = z.infer<typeof SecurityControlScopeSchema>;

export const SecurityControlTighteningDirectionSchema = z
  .enum(['true_stricter', 'false_stricter', 'lower_stricter', 'higher_stricter', 'enum_rank'])
  .openapi('SecurityControlTighteningDirection');

export type SecurityControlTighteningDirection = z.infer<
  typeof SecurityControlTighteningDirectionSchema
>;

export const SecurityProfileControlsSchema = z
  .object({
    // Auth / MFA / SSO / SCIM
    require_auth: z.boolean(),
    mfa_enforcement: MfaEnforcementSchema,
    enforce_sso: z.boolean(),
    owner_break_glass_enabled: z.boolean(),
    require_verified_email_domains: z.boolean(),
    allow_password_signup: z.boolean(),
    // Session TTLs & Cookie Security
    session_idle_ttl_seconds: z.number().int().min(300).max(31_536_000),
    session_absolute_ttl_seconds: z.number().int().min(300).max(31_536_000),
    require_secure_cookies: z.boolean(),
    // Network / TLS / CORS / IP / Egress / External Surfaces
    local_only_loopback_enforced: z.boolean(),
    require_https_tls: z.boolean(),
    hsts_max_age_seconds: z.number().int().min(0).max(63_072_000),
    strict_cors_allowlist: z.boolean(),
    csrf_double_submit_required: z.boolean(),
    ip_allowlist_required: z.boolean(),
    egress_policy_mode: EgressPolicyModeSchema,
    disable_public_api: z.boolean(),
    disable_remote_mcp_http: z.boolean(),
    // Sharing / Guests / Exports / Sandboxing
    disable_public_page_sharing: z.boolean(),
    disable_guest_invites: z.boolean(),
    disable_export: z.boolean(),
    disable_duplicate_to_other_workspaces: z.boolean(),
    disable_custom_html_sandbox: z.boolean(),
    strict_upload_magic_bytes: z.boolean(),
    // Crypto / Signed URLs
    require_usercontent_origin: z.boolean(),
    blob_signed_url_ttl_seconds: z.number().int().min(30).max(86_400),
    require_external_encryption_keyring: z.boolean(),
    // Rate Limits & Audit Retention
    public_api_rate_limit_per_minute: z.number().int().min(1).max(10_000),
    auth_rate_limit_per_minute: z.number().int().min(1).max(1_000),
    audit_retention_min_days: z.number().int().min(0).max(3_650),
    require_audit_log_immutability: z.boolean(),
  })
  .strict()
  .openapi('SecurityProfileControls');

export type SecurityProfileControls = z.infer<typeof SecurityProfileControlsSchema>;

export const SECURITY_CONTROL_KEYS = [
  'require_auth',
  'mfa_enforcement',
  'enforce_sso',
  'owner_break_glass_enabled',
  'require_verified_email_domains',
  'allow_password_signup',
  'session_idle_ttl_seconds',
  'session_absolute_ttl_seconds',
  'require_secure_cookies',
  'local_only_loopback_enforced',
  'require_https_tls',
  'hsts_max_age_seconds',
  'strict_cors_allowlist',
  'csrf_double_submit_required',
  'ip_allowlist_required',
  'egress_policy_mode',
  'disable_public_api',
  'disable_remote_mcp_http',
  'disable_public_page_sharing',
  'disable_guest_invites',
  'disable_export',
  'disable_duplicate_to_other_workspaces',
  'disable_custom_html_sandbox',
  'strict_upload_magic_bytes',
  'require_usercontent_origin',
  'blob_signed_url_ttl_seconds',
  'require_external_encryption_keyring',
  'public_api_rate_limit_per_minute',
  'auth_rate_limit_per_minute',
  'audit_retention_min_days',
  'require_audit_log_immutability',
] as const;

export const SecurityControlKeySchema = z.enum(SECURITY_CONTROL_KEYS).openapi('SecurityControlKey');

export type SecurityControlKey = z.infer<typeof SecurityControlKeySchema>;

export const SecurityControlOverridesSchema = SecurityProfileControlsSchema.partial()
  .strict()
  .openapi('SecurityControlOverrides');

export type SecurityControlOverrides = z.infer<typeof SecurityControlOverridesSchema>;

export interface SecurityControlDefinition {
  key: SecurityControlKey;
  category: SecurityControlCategory;
  label: string;
  description: string;
  scope: SecurityControlScope;
  tightening: SecurityControlTighteningDirection;
  enumRank?: Readonly<Record<string, number>>;
}

export const SECURITY_CONTROL_DEFINITIONS: Readonly<
  Record<SecurityControlKey, SecurityControlDefinition>
> = {
  require_auth: {
    key: 'require_auth',
    category: 'auth_mfa_sso',
    label: 'Require authentication',
    description: 'Require authenticated sessions for all non-public workspace routes.',
    scope: 'instance',
    tightening: 'true_stricter',
  },
  mfa_enforcement: {
    key: 'mfa_enforcement',
    category: 'auth_mfa_sso',
    label: 'MFA enforcement',
    description: 'Require TOTP or WebAuthn passkey MFA for optional, admins, or all users.',
    scope: 'workspace',
    tightening: 'enum_rank',
    enumRank: MFA_ENFORCEMENT_RANK,
  },
  enforce_sso: {
    key: 'enforce_sso',
    category: 'auth_mfa_sso',
    label: 'Enforce SAML/OIDC SSO',
    description: 'Require workspace members to authenticate via configured SAML 2.0 or OIDC IdP.',
    scope: 'workspace',
    tightening: 'true_stricter',
  },
  owner_break_glass_enabled: {
    key: 'owner_break_glass_enabled',
    category: 'auth_mfa_sso',
    label: 'Owner break-glass login',
    description: 'Allow workspace owners emergency password sign-in when SSO is enforced.',
    scope: 'workspace',
    tightening: 'false_stricter',
  },
  require_verified_email_domains: {
    key: 'require_verified_email_domains',
    category: 'auth_mfa_sso',
    label: 'Require verified email domains',
    description: 'Restrict auto-join and new memberships to verified workspace email domains.',
    scope: 'workspace',
    tightening: 'true_stricter',
  },
  allow_password_signup: {
    key: 'allow_password_signup',
    category: 'auth_mfa_sso',
    label: 'Allow self-service password sign-up',
    description: 'Permit creating new accounts via email/password outside invitations or SSO.',
    scope: 'instance',
    tightening: 'false_stricter',
  },
  session_idle_ttl_seconds: {
    key: 'session_idle_ttl_seconds',
    category: 'session_ttls',
    label: 'Session idle timeout (seconds)',
    description: 'Maximum inactivity duration before an authenticated session expires.',
    scope: 'workspace',
    tightening: 'lower_stricter',
  },
  session_absolute_ttl_seconds: {
    key: 'session_absolute_ttl_seconds',
    category: 'session_ttls',
    label: 'Session absolute lifetime (seconds)',
    description: 'Hard upper bound on session lifetime regardless of activity.',
    scope: 'workspace',
    tightening: 'lower_stricter',
  },
  require_secure_cookies: {
    key: 'require_secure_cookies',
    category: 'session_ttls',
    label: 'Require Secure session cookies',
    description: 'Emit __Secure- prefixed cookies with the Secure flag over HTTPS.',
    scope: 'instance',
    tightening: 'true_stricter',
  },
  local_only_loopback_enforced: {
    key: 'local_only_loopback_enforced',
    category: 'network_egress',
    label: 'Loopback-only transport guard',
    description:
      'Bind strictly to loopback (127.0.0.1 / ::1 / Unix socket) and reject proxy or non-loopback requests.',
    scope: 'instance',
    tightening: 'true_stricter',
  },
  require_https_tls: {
    key: 'require_https_tls',
    category: 'network_egress',
    label: 'Require HTTPS / TLS origin',
    description: 'Require AUTH_BASE_URL to use HTTPS for all non-loopback deployments.',
    scope: 'instance',
    tightening: 'true_stricter',
  },
  hsts_max_age_seconds: {
    key: 'hsts_max_age_seconds',
    category: 'network_egress',
    label: 'HSTS max-age (seconds)',
    description: 'Strict-Transport-Security max-age emitted on HTTPS responses.',
    scope: 'instance',
    tightening: 'higher_stricter',
  },
  strict_cors_allowlist: {
    key: 'strict_cors_allowlist',
    category: 'network_egress',
    label: 'Strict CORS allowlist',
    description: 'Enforce explicit origin allowlist without wildcard credentials.',
    scope: 'instance',
    tightening: 'true_stricter',
  },
  csrf_double_submit_required: {
    key: 'csrf_double_submit_required',
    category: 'network_egress',
    label: 'CSRF double-submit protection',
    description: 'Require Sec-Fetch-Site, Origin, and signed X-CSRF-Token on cookie mutations.',
    scope: 'instance',
    tightening: 'true_stricter',
  },
  ip_allowlist_required: {
    key: 'ip_allowlist_required',
    category: 'network_egress',
    label: 'IP CIDR allowlist required',
    description: 'Restrict server access to explicitly configured IP_ALLOWLIST CIDR ranges.',
    scope: 'instance',
    tightening: 'true_stricter',
  },
  egress_policy_mode: {
    key: 'egress_policy_mode',
    category: 'network_egress',
    label: 'Outbound SSRF / egress mode',
    description: 'Controls outbound HTTP fetches (unfurl, webhooks, automations, OIDC, importers).',
    scope: 'instance',
    tightening: 'enum_rank',
    enumRank: EGRESS_POLICY_MODE_RANK,
  },
  disable_public_api: {
    key: 'disable_public_api',
    category: 'network_egress',
    label: 'Disable Public REST API (/v1/*)',
    description: 'Disable external Notion-compatible /v1/* REST integration endpoints.',
    scope: 'instance',
    tightening: 'true_stricter',
  },
  disable_remote_mcp_http: {
    key: 'disable_remote_mcp_http',
    category: 'network_egress',
    label: 'Disable remote MCP HTTP transport',
    description: 'Refuse remote Streamable HTTP MCP transport (local stdio remains available).',
    scope: 'instance',
    tightening: 'true_stricter',
  },
  disable_public_page_sharing: {
    key: 'disable_public_page_sharing',
    category: 'sharing_sandboxing',
    label: 'Disable public page sharing & Publish-to-Web',
    description: 'Block creating or viewing public links and published web pages.',
    scope: 'teamspace',
    tightening: 'true_stricter',
  },
  disable_guest_invites: {
    key: 'disable_guest_invites',
    category: 'sharing_sandboxing',
    label: 'Disable guest invites',
    description: 'Prevent inviting external guests by email to pages.',
    scope: 'teamspace',
    tightening: 'true_stricter',
  },
  disable_export: {
    key: 'disable_export',
    category: 'sharing_sandboxing',
    label: 'Disable exports',
    description: 'Block Markdown, HTML, CSV, PDF, and bulk workspace/subtree exports.',
    scope: 'teamspace',
    tightening: 'true_stricter',
  },
  disable_duplicate_to_other_workspaces: {
    key: 'disable_duplicate_to_other_workspaces',
    category: 'sharing_sandboxing',
    label: 'Disable cross-workspace duplication',
    description: 'Prevent duplicating pages from this workspace into other workspaces.',
    scope: 'teamspace',
    tightening: 'true_stricter',
  },
  disable_custom_html_sandbox: {
    key: 'disable_custom_html_sandbox',
    category: 'sharing_sandboxing',
    label: 'Disable custom HTML blocks & Custom Views',
    description: 'Disable sandboxed /html blocks and Custom View iframes.',
    scope: 'workspace',
    tightening: 'true_stricter',
  },
  strict_upload_magic_bytes: {
    key: 'strict_upload_magic_bytes',
    category: 'sharing_sandboxing',
    label: 'Strict upload magic-byte verification',
    description: 'Reject disguised HTML, SVG, XML, and executable payloads via byte sniffing.',
    scope: 'instance',
    tightening: 'true_stricter',
  },
  require_usercontent_origin: {
    key: 'require_usercontent_origin',
    category: 'crypto_signed_urls',
    label: 'Require isolated usercontent origin',
    description: 'Serve user-uploaded blobs from an isolated USERCONTENT_ORIGIN domain.',
    scope: 'instance',
    tightening: 'true_stricter',
  },
  blob_signed_url_ttl_seconds: {
    key: 'blob_signed_url_ttl_seconds',
    category: 'crypto_signed_urls',
    label: 'Signed blob URL TTL (seconds)',
    description: 'Maximum expiration lifetime for HMAC-signed blob access URLs.',
    scope: 'instance',
    tightening: 'lower_stricter',
  },
  require_external_encryption_keyring: {
    key: 'require_external_encryption_keyring',
    category: 'crypto_signed_urls',
    label: 'Require dedicated ENCRYPTION_KEYS keyring',
    description:
      'Require dedicated ENCRYPTION_KEYS separated from AUTH_SECRET for secrets at rest.',
    scope: 'instance',
    tightening: 'true_stricter',
  },
  public_api_rate_limit_per_minute: {
    key: 'public_api_rate_limit_per_minute',
    category: 'rate_limits_audit',
    label: 'Public API rate limit (req/min)',
    description: 'Maximum requests per minute per token on /v1/* integration endpoints.',
    scope: 'workspace',
    tightening: 'lower_stricter',
  },
  auth_rate_limit_per_minute: {
    key: 'auth_rate_limit_per_minute',
    category: 'rate_limits_audit',
    label: 'Auth rate limit (req/min)',
    description: 'Maximum authentication attempts per minute per client.',
    scope: 'instance',
    tightening: 'lower_stricter',
  },
  audit_retention_min_days: {
    key: 'audit_retention_min_days',
    category: 'rate_limits_audit',
    label: 'Minimum audit log retention (days)',
    description: 'Minimum number of days immutable audit events must be retained.',
    scope: 'workspace',
    tightening: 'higher_stricter',
  },
  require_audit_log_immutability: {
    key: 'require_audit_log_immutability',
    category: 'rate_limits_audit',
    label: 'Require immutable audit log',
    description: 'Enforce append-only database audit logging for security and governance events.',
    scope: 'instance',
    tightening: 'true_stricter',
  },
};

export const SECURITY_PRESET_BASELINES: Readonly<Record<SecurityPreset, SecurityProfileControls>> =
  {
    local_only: {
      require_auth: false,
      mfa_enforcement: 'optional',
      enforce_sso: false,
      owner_break_glass_enabled: true,
      require_verified_email_domains: false,
      allow_password_signup: true,
      session_idle_ttl_seconds: 30 * 24 * 60 * 60, // 30 days
      session_absolute_ttl_seconds: 90 * 24 * 60 * 60, // 90 days
      require_secure_cookies: false,
      local_only_loopback_enforced: true,
      require_https_tls: false,
      hsts_max_age_seconds: 0,
      strict_cors_allowlist: true,
      csrf_double_submit_required: true,
      ip_allowlist_required: true,
      egress_policy_mode: 'deny_all',
      disable_public_api: true,
      disable_remote_mcp_http: true,
      disable_public_page_sharing: true,
      disable_guest_invites: true,
      disable_export: false,
      disable_duplicate_to_other_workspaces: true,
      disable_custom_html_sandbox: false,
      strict_upload_magic_bytes: true,
      require_usercontent_origin: false,
      blob_signed_url_ttl_seconds: 3_600, // 60m
      require_external_encryption_keyring: false,
      public_api_rate_limit_per_minute: 60,
      auth_rate_limit_per_minute: 60,
      audit_retention_min_days: 0,
      require_audit_log_immutability: false,
    },
    low: {
      require_auth: true,
      mfa_enforcement: 'optional',
      enforce_sso: false,
      owner_break_glass_enabled: true,
      require_verified_email_domains: false,
      allow_password_signup: true,
      session_idle_ttl_seconds: 14 * 24 * 60 * 60, // 14 days
      session_absolute_ttl_seconds: 60 * 24 * 60 * 60, // 60 days
      require_secure_cookies: false,
      local_only_loopback_enforced: false,
      require_https_tls: false,
      hsts_max_age_seconds: 0,
      strict_cors_allowlist: true,
      csrf_double_submit_required: true,
      ip_allowlist_required: false,
      egress_policy_mode: 'ssrf_blocklist',
      disable_public_api: false,
      disable_remote_mcp_http: false,
      disable_public_page_sharing: false,
      disable_guest_invites: false,
      disable_export: false,
      disable_duplicate_to_other_workspaces: false,
      disable_custom_html_sandbox: false,
      strict_upload_magic_bytes: true,
      require_usercontent_origin: false,
      blob_signed_url_ttl_seconds: 1_800, // 30m
      require_external_encryption_keyring: false,
      public_api_rate_limit_per_minute: 300,
      auth_rate_limit_per_minute: 60,
      audit_retention_min_days: 30,
      require_audit_log_immutability: true,
    },
    medium: {
      require_auth: true,
      mfa_enforcement: 'admins',
      enforce_sso: false,
      owner_break_glass_enabled: true,
      require_verified_email_domains: false,
      allow_password_signup: true,
      session_idle_ttl_seconds: 7 * 24 * 60 * 60, // 7 days
      session_absolute_ttl_seconds: 30 * 24 * 60 * 60, // 30 days
      require_secure_cookies: true,
      local_only_loopback_enforced: false,
      require_https_tls: true,
      hsts_max_age_seconds: 31_536_000, // 1 year
      strict_cors_allowlist: true,
      csrf_double_submit_required: true,
      ip_allowlist_required: false,
      egress_policy_mode: 'ssrf_blocklist',
      disable_public_api: false,
      disable_remote_mcp_http: false,
      disable_public_page_sharing: false,
      disable_guest_invites: false,
      disable_export: false,
      disable_duplicate_to_other_workspaces: false,
      disable_custom_html_sandbox: false,
      strict_upload_magic_bytes: true,
      require_usercontent_origin: false,
      blob_signed_url_ttl_seconds: 900, // 15m
      require_external_encryption_keyring: false,
      public_api_rate_limit_per_minute: 180,
      auth_rate_limit_per_minute: 30,
      audit_retention_min_days: 90,
      require_audit_log_immutability: true,
    },
    high: {
      require_auth: true,
      mfa_enforcement: 'all',
      enforce_sso: false,
      owner_break_glass_enabled: true,
      require_verified_email_domains: true,
      allow_password_signup: false,
      session_idle_ttl_seconds: 24 * 60 * 60, // 24 hours
      session_absolute_ttl_seconds: 7 * 24 * 60 * 60, // 7 days
      require_secure_cookies: true,
      local_only_loopback_enforced: false,
      require_https_tls: true,
      hsts_max_age_seconds: 31_536_000, // 1 year
      strict_cors_allowlist: true,
      csrf_double_submit_required: true,
      ip_allowlist_required: false,
      egress_policy_mode: 'domain_allowlist',
      disable_public_api: false,
      disable_remote_mcp_http: false,
      disable_public_page_sharing: true,
      disable_guest_invites: true,
      disable_export: false,
      disable_duplicate_to_other_workspaces: true,
      disable_custom_html_sandbox: false,
      strict_upload_magic_bytes: true,
      require_usercontent_origin: true,
      blob_signed_url_ttl_seconds: 300, // 5m
      require_external_encryption_keyring: true,
      public_api_rate_limit_per_minute: 90,
      auth_rate_limit_per_minute: 15,
      audit_retention_min_days: 365,
      require_audit_log_immutability: true,
    },
    extreme: {
      require_auth: true,
      mfa_enforcement: 'all',
      enforce_sso: true,
      owner_break_glass_enabled: false,
      require_verified_email_domains: true,
      allow_password_signup: false,
      session_idle_ttl_seconds: 4 * 60 * 60, // 4 hours
      session_absolute_ttl_seconds: 24 * 60 * 60, // 24 hours
      require_secure_cookies: true,
      local_only_loopback_enforced: false,
      require_https_tls: true,
      hsts_max_age_seconds: 63_072_000, // 2 years
      strict_cors_allowlist: true,
      csrf_double_submit_required: true,
      ip_allowlist_required: true,
      egress_policy_mode: 'deny_all',
      disable_public_api: true,
      disable_remote_mcp_http: true,
      disable_public_page_sharing: true,
      disable_guest_invites: true,
      disable_export: true,
      disable_duplicate_to_other_workspaces: true,
      disable_custom_html_sandbox: true,
      strict_upload_magic_bytes: true,
      require_usercontent_origin: true,
      blob_signed_url_ttl_seconds: 120, // 2m
      require_external_encryption_keyring: true,
      public_api_rate_limit_per_minute: 30,
      auth_rate_limit_per_minute: 5,
      audit_retention_min_days: 730,
      require_audit_log_immutability: true,
    },
  };

export const SecurityControlValueSchema = z.union([z.boolean(), z.number(), z.string()]);
export type SecurityControlValue = z.infer<typeof SecurityControlValueSchema>;

export const ResolvedSecurityControlSchema = z
  .object({
    key: SecurityControlKeySchema,
    category: SecurityControlCategorySchema,
    label: z.string(),
    description: z.string(),
    scope: SecurityControlScopeSchema,
    effectiveValue: SecurityControlValueSchema,
    presetValue: SecurityControlValueSchema,
    source: SecurityPolicySourceSchema,
    lockedByHigherLayer: z.boolean(),
    lockedBySource: SecurityPolicySourceSchema.nullable(),
    deviatesFromPreset: z.boolean(),
  })
  .openapi('ResolvedSecurityControl');

export type ResolvedSecurityControl = z.infer<typeof ResolvedSecurityControlSchema>;

export const SecurityExposureWarningSeveritySchema = z
  .enum(['info', 'warning', 'critical'])
  .openapi('SecurityExposureWarningSeverity');

export type SecurityExposureWarningSeverity = z.infer<typeof SecurityExposureWarningSeveritySchema>;

export const SecurityExposureWarningSchema = z
  .object({
    code: z.string().min(1),
    severity: SecurityExposureWarningSeveritySchema,
    category: SecurityControlCategorySchema,
    title: z.string().min(1),
    message: z.string().min(1),
    control_key: SecurityControlKeySchema.nullable().optional(),
  })
  .openapi('SecurityExposureWarning');

export type SecurityExposureWarning = z.infer<typeof SecurityExposureWarningSchema>;

export const ResolvedSecurityProfileSchema = z
  .object({
    workspace_id: uuidV7Schema,
    teamspace_id: uuidV7Schema.nullable(),
    active_preset: SecurityPresetSchema,
    preset_source: SecurityPolicySourceSchema,
    preset_locked_by_host: z.boolean(),
    local_only_active: z.boolean(),
    is_remote_session: z.boolean(),
    custom_override_count: z.number().int().nonnegative(),
    controls: z.record(z.string(), ResolvedSecurityControlSchema),
    warnings: z.array(SecurityExposureWarningSchema),
  })
  .openapi('ResolvedSecurityProfile');

export type ResolvedSecurityProfile = z.infer<typeof ResolvedSecurityProfileSchema>;

// ---------------------------------------------------------------------------
// Declarative Host Policy-as-Code Helpers & Strict Schema (MS-15 Part 2)
// ---------------------------------------------------------------------------

const POLICY_TRUST_PROXY_KEYWORDS = new Set(['loopback', 'linklocal', 'uniquelocal']);
const POLICY_TAURI_ORIGINS = new Set([
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
]);

function parsePolicyIpv4ToBigInt(ip: string): bigint | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = (value << 8n) | BigInt(octet);
  }
  return value;
}

function parsePolicyIpv6ToBigInt(ip: string): bigint | null {
  if (!ip || ip.includes('%') || /\s/.test(ip)) return null;
  let clean = ip.toLowerCase();
  if (clean.startsWith('[') && clean.endsWith(']')) {
    clean = clean.slice(1, -1);
  }
  if (!clean.includes(':')) return null;

  const lastColon = clean.lastIndexOf(':');
  if (lastColon !== -1 && clean.slice(lastColon + 1).includes('.')) {
    const v4 = parsePolicyIpv4ToBigInt(clean.slice(lastColon + 1));
    if (v4 === null) return null;
    const hi = Number((v4 >> 16n) & 0xffffn).toString(16);
    const lo = Number(v4 & 0xffffn).toString(16);
    clean = `${clean.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = clean.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (left.some((g) => g === '') || right.some((g) => g === '')) return null;

  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 1) return null;

  const groups = [...left, ...Array.from({ length: Math.max(0, missing) }, () => '0'), ...right];
  if (groups.length !== 8) return null;

  let value = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    value = (value << 16n) | BigInt(parseInt(g, 16));
  }
  return value;
}

export function isValidPolicyCidr(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;

  const slashIdx = trimmed.indexOf('/');
  if (slashIdx !== -1 && trimmed.indexOf('/', slashIdx + 1) !== -1) {
    return false;
  }

  const addrPart = slashIdx === -1 ? trimmed : trimmed.slice(0, slashIdx);
  const prefixPart = slashIdx === -1 ? null : trimmed.slice(slashIdx + 1);
  if (!addrPart) return false;
  if (prefixPart !== null && !/^(?:0|[1-9]\d{0,2})$/.test(prefixPart)) {
    return false;
  }

  const v4 = parsePolicyIpv4ToBigInt(addrPart);
  if (v4 !== null) {
    if (prefixPart === null) return true;
    const prefix = Number(prefixPart);
    return Number.isInteger(prefix) && prefix >= 0 && prefix <= 32;
  }

  const v6 = parsePolicyIpv6ToBigInt(addrPart);
  if (v6 !== null) {
    if (prefixPart === null) return true;
    const prefix = Number(prefixPart);
    return Number.isInteger(prefix) && prefix >= 0 && prefix <= 128;
  }

  return false;
}

export function isLoopbackHostnameValue(rawHostname: string | undefined | null): boolean {
  if (!rawHostname) return false;
  let normalized = rawHostname.trim().toLowerCase();
  if (!normalized || /\s/.test(normalized)) return false;
  if (normalized.startsWith('[') && normalized.endsWith(']')) {
    normalized = normalized.slice(1, -1);
  }
  if (normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1') {
    return true;
  }
  const v4 = parsePolicyIpv4ToBigInt(normalized);
  if (v4 !== null) {
    return v4 >> 24n === 127n;
  }
  const v6 = parsePolicyIpv6ToBigInt(normalized);
  if (v6 !== null) {
    if (v6 === 1n) return true;
    // ::ffff:127.0.0.0/104
    if (v6 >> 32n === 0xffffn) {
      const mappedV4 = v6 & 0xffffffffn;
      return mappedV4 >> 24n === 127n;
    }
  }
  return false;
}

export function isLoopbackOrUnixSocketHostValue(rawHost: string | undefined | null): boolean {
  if (!rawHost) return false;
  const trimmed = rawHost.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('unix:') ||
    trimmed.startsWith('\\\\.\\pipe\\')
  ) {
    return true;
  }
  return isLoopbackHostnameValue(trimmed);
}

export function isValidPolicyOrigin(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '*' || trimmed.toLowerCase() === 'null') return false;
  const lower = trimmed.toLowerCase();
  if (POLICY_TAURI_ORIGINS.has(lower)) return true;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  if ((parsed.pathname !== '/' && parsed.pathname !== '') || parsed.search || parsed.hash) {
    return false;
  }
  return true;
}

export function isLoopbackOriginValue(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (POLICY_TAURI_ORIGINS.has(lower)) return true;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  return isLoopbackHostnameValue(parsed.hostname);
}

export function isValidPolicyDomainPattern(raw: string): boolean {
  let cleaned = raw.trim().toLowerCase();
  let end = cleaned.length;
  while (end > 0 && cleaned.charCodeAt(end - 1) === 46) {
    end -= 1;
  }
  cleaned = end === cleaned.length ? cleaned : cleaned.slice(0, end);
  if (!cleaned) return false;
  if (/[\s/:?@#]/.test(cleaned)) return false;
  if (cleaned === '*') return true;
  const target = cleaned.startsWith('*.') ? cleaned.slice(2) : cleaned;
  if (!target || target.includes('*')) return false;
  return DOMAIN_REGEX.test(target) || target === 'localhost';
}

export function isValidPolicyTrustProxyEntry(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (POLICY_TRUST_PROXY_KEYWORDS.has(trimmed.toLowerCase())) return true;
  return isValidPolicyCidr(trimmed);
}

export const PolicyCidrSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(isValidPolicyCidr, {
    message:
      'Must be a valid IPv4 or IPv6 IP address or CIDR range (e.g. 10.0.0.0/8, 2001:db8::/32)',
  })
  .openapi('PolicyCidr');

export const PolicyOriginSchema = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .refine(isValidPolicyOrigin, {
    message:
      'Must be a valid http(s) origin (or tauri://localhost) without wildcard "*", path, or query',
  })
  .openapi('PolicyOrigin');

export const PolicyDomainPatternSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine(isValidPolicyDomainPattern, {
    message: 'Must be a valid domain pattern (e.g. api.example.com, *.acme.com, or *)',
  })
  .openapi('PolicyDomainPattern');

export const PolicyTrustProxyEntrySchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(isValidPolicyTrustProxyEntry, {
    message: 'Must be a valid CIDR range or trust-proxy keyword (loopback, linklocal, uniquelocal)',
  })
  .openapi('PolicyTrustProxyEntry');

export const PolicyTrustProxySchema = z
  .union([
    z.boolean(),
    z.number().int().min(1).max(64),
    PolicyTrustProxyEntrySchema,
    z.array(PolicyTrustProxyEntrySchema).min(1).max(128),
  ])
  .openapi('PolicyTrustProxy');

export const InstanceSecurityNetworkPolicySchema = z
  .object({
    host: z.string().trim().min(1).max(255).optional(),
    auth_base_url: z
      .string()
      .trim()
      .url()
      .refine((v) => v.startsWith('http://') || v.startsWith('https://'), {
        message: 'auth_base_url must use http:// or https://',
      })
      .optional(),
    cors_allowed_origins: z.array(PolicyOriginSchema).max(128).optional(),
    trust_proxy: PolicyTrustProxySchema.optional(),
    ip_allowlist: z.array(PolicyCidrSchema).max(256).optional(),
    ip_denylist: z.array(PolicyCidrSchema).max(256).optional(),
    egress_allowed_domains: z.array(PolicyDomainPatternSchema).max(256).optional(),
    egress_denied_domains: z.array(PolicyDomainPatternSchema).max(256).optional(),
    usercontent_origin: PolicyOriginSchema.optional(),
    hsts_max_age_seconds: z.number().int().min(0).max(63_072_000).optional(),
    csrf_double_submit_required: z.boolean().optional(),
  })
  .strict()
  .openapi('InstanceSecurityNetworkPolicy');

export type InstanceSecurityNetworkPolicy = z.infer<typeof InstanceSecurityNetworkPolicySchema>;

export const InstanceSecurityRateLimitsPolicySchema = z
  .object({
    auth_per_minute: z.number().int().min(1).max(1_000).optional(),
    public_api_per_minute: z.number().int().min(1).max(10_000).optional(),
    internal_api_per_minute: z.number().int().min(1).max(100_000).optional(),
    search_per_minute: z.number().int().min(1).max(10_000).optional(),
    uploads_per_minute: z.number().int().min(1).max(10_000).optional(),
    public_forms_per_minute: z.number().int().min(1).max(10_000).optional(),
    ws_upgrade_per_minute: z.number().int().min(1).max(10_000).optional(),
  })
  .strict()
  .openapi('InstanceSecurityRateLimitsPolicy');

export type InstanceSecurityRateLimitsPolicy = z.infer<
  typeof InstanceSecurityRateLimitsPolicySchema
>;

export const InstanceSecurityConfigFileSchema = z
  .object({
    version: z.literal(1).optional(),
    preset: SecurityPresetSchema.optional(),
    local_only: z.boolean().optional(),
    host: z.string().trim().min(1).max(255).optional(),
    network: InstanceSecurityNetworkPolicySchema.optional(),
    rate_limits: InstanceSecurityRateLimitsPolicySchema.optional(),
    controls: SecurityControlOverridesSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.local_only === false && data.preset === 'local_only') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['local_only'],
        message: 'local_only cannot be false when preset is "local_only"',
      });
    }

    if (
      data.host !== undefined &&
      data.network?.host !== undefined &&
      data.host.trim() !== data.network.host.trim()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['network', 'host'],
        message: `network.host ("${data.network.host}") conflicts with top-level host ("${data.host}")`,
      });
    }

    const effectiveLocalOnly =
      data.local_only === true ||
      data.preset === 'local_only' ||
      data.controls?.local_only_loopback_enforced === true;

    if (effectiveLocalOnly) {
      if (data.host !== undefined && !isLoopbackOrUnixSocketHostValue(data.host)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['host'],
          message: `local_only policy forbids non-loopback host "${data.host}". Bind strictly to 127.0.0.1, ::1, localhost, or a Unix socket.`,
        });
      }

      if (data.network?.host !== undefined && !isLoopbackOrUnixSocketHostValue(data.network.host)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['network', 'host'],
          message: `local_only policy forbids non-loopback network.host "${data.network.host}". Bind strictly to 127.0.0.1, ::1, localhost, or a Unix socket.`,
        });
      }

      if (data.network?.auth_base_url !== undefined) {
        try {
          const parsedUrl = new URL(data.network.auth_base_url);
          if (!isLoopbackHostnameValue(parsedUrl.hostname)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['network', 'auth_base_url'],
              message: `local_only policy forbids non-loopback auth_base_url "${data.network.auth_base_url}"`,
            });
          }
        } catch {
          // URL format issue already reported by url() check
        }
      }

      if (data.network?.trust_proxy !== undefined && data.network.trust_proxy !== false) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['network', 'trust_proxy'],
          message: 'local_only policy forbids enabling trust_proxy (proxy headers are rejected)',
        });
      }

      if (data.network?.cors_allowed_origins) {
        for (let i = 0; i < data.network.cors_allowed_origins.length; i += 1) {
          const origin = data.network.cors_allowed_origins[i]!;
          if (!isLoopbackOriginValue(origin)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['network', 'cors_allowed_origins', i],
              message: `local_only policy forbids non-loopback CORS origin "${origin}"`,
            });
          }
        }
      }

      const forbiddenLoosened: Array<keyof SecurityControlOverrides> = [
        'local_only_loopback_enforced',
        'disable_public_api',
        'disable_remote_mcp_http',
        'disable_public_page_sharing',
      ];
      for (const controlKey of forbiddenLoosened) {
        if (data.controls?.[controlKey] === false) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['controls', controlKey],
            message: `local_only policy forbids setting controls.${controlKey} to false`,
          });
        }
      }
    }

    if (
      data.controls?.session_idle_ttl_seconds !== undefined &&
      data.controls?.session_absolute_ttl_seconds !== undefined &&
      data.controls.session_idle_ttl_seconds > data.controls.session_absolute_ttl_seconds
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['controls', 'session_idle_ttl_seconds'],
        message:
          'controls.session_idle_ttl_seconds must not exceed controls.session_absolute_ttl_seconds',
      });
    }

    if (
      data.controls?.ip_allowlist_required === true &&
      data.network?.ip_allowlist !== undefined &&
      data.network.ip_allowlist.length === 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['network', 'ip_allowlist'],
        message:
          'network.ip_allowlist must not be empty when controls.ip_allowlist_required is true',
      });
    }
  })
  .openapi('InstanceSecurityConfigFile');

export type InstanceSecurityConfigFile = z.infer<typeof InstanceSecurityConfigFileSchema>;

export interface SecurityPolicyValidationIssue {
  path: string;
  message: string;
}

export type ParseSecurityPolicyDocumentResult =
  | {
      ok: true;
      format: 'yaml' | 'json';
      policy: InstanceSecurityConfigFile;
    }
  | {
      ok: false;
      format: 'yaml' | 'json';
      errorKind: 'syntax' | 'schema';
      message: string;
      issues: SecurityPolicyValidationIssue[];
    };

export function detectSecurityPolicyFormat(
  rawText: string,
  filePath?: string,
  formatHint: 'yaml' | 'json' | 'auto' = 'auto',
): 'yaml' | 'json' {
  if (formatHint === 'yaml' || formatHint === 'json') {
    return formatHint;
  }
  if (filePath) {
    const lower = filePath.trim().toLowerCase();
    if (lower.endsWith('.json')) return 'json';
    if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'yaml';
  }
  const trimmed = rawText.trimStart();
  return trimmed.startsWith('{') || trimmed.startsWith('[') ? 'json' : 'yaml';
}

export function parseSecurityPolicyDocument(
  rawText: string,
  options: { filePath?: string; format?: 'yaml' | 'json' | 'auto' } = {},
): ParseSecurityPolicyDocumentResult {
  const format = detectSecurityPolicyFormat(rawText, options.filePath, options.format ?? 'auto');
  if (rawText.trim().length === 0) {
    return {
      ok: false,
      format,
      errorKind: 'schema',
      message: 'Security policy document is empty',
      issues: [
        { path: '', message: 'Security policy document must be a non-empty YAML/JSON object' },
      ],
    };
  }

  let rawValue: unknown;
  try {
    if (format === 'json') {
      rawValue = JSON.parse(rawText) as unknown;
    } else {
      rawValue = parseYaml(rawText, { uniqueKeys: true, strict: true }) as unknown;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      format,
      errorKind: 'syntax',
      message: `Invalid ${format.toUpperCase()} syntax: ${msg}`,
      issues: [{ path: '', message: msg }],
    };
  }

  if (rawValue === null || typeof rawValue !== 'object' || Array.isArray(rawValue)) {
    return {
      ok: false,
      format,
      errorKind: 'schema',
      message: 'Security policy root must be a key-value object',
      issues: [{ path: '', message: 'Expected a YAML/JSON mapping object at root' }],
    };
  }

  const parsed = InstanceSecurityConfigFileSchema.safeParse(rawValue);
  if (!parsed.success) {
    const issues: SecurityPolicyValidationIssue[] = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    return {
      ok: false,
      format,
      errorKind: 'schema',
      message: issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join('; '),
      issues,
    };
  }

  return {
    ok: true,
    format,
    policy: parsed.data,
  };
}

export function isPolicyLocalOnly(policy: InstanceSecurityConfigFile): boolean {
  return (
    policy.local_only === true ||
    policy.preset === 'local_only' ||
    policy.controls?.local_only_loopback_enforced === true
  );
}

export function validateSecurityPolicyWithRuntime(
  policy: InstanceSecurityConfigFile,
  options: { runtimeHost?: string; nodeEnv?: string } = {},
): SecurityPolicyValidationIssue[] {
  const issues: SecurityPolicyValidationIssue[] = [];
  const localOnly = isPolicyLocalOnly(policy);
  const declaredHost = policy.host ?? policy.network?.host;
  const runtimeHost = options.runtimeHost?.trim() || undefined;
  const effectiveHost = runtimeHost ?? declaredHost ?? (localOnly ? '127.0.0.1' : '0.0.0.0');

  if (localOnly && !isLoopbackOrUnixSocketHostValue(effectiveHost)) {
    issues.push({
      path: runtimeHost ? 'HOST' : policy.host !== undefined ? 'host' : 'network.host',
      message: `Local-only mode refuses to boot on non-loopback HOST "${effectiveHost}". Bind strictly to 127.0.0.1, ::1, localhost, or a Unix socket.`,
    });
  }

  if (options.nodeEnv === 'production' && policy.controls?.require_auth === false) {
    issues.push({
      path: 'controls.require_auth',
      message: 'controls.require_auth=false is forbidden when NODE_ENV=production',
    });
  }

  return issues;
}

export const InstanceSecurityConfigSnapshotSchema = z
  .object({
    active_preset: SecurityPresetSchema,
    preset_source: SecurityPolicySourceSchema,
    preset_locked_by_file: z.boolean(),
    preset_locked_by_env: z.boolean(),
    local_only_active: z.boolean(),
    host_bound_loopback: z.boolean(),
    is_remote_session: z.boolean(),
    custom_override_count: z.number().int().nonnegative(),
    instance_config_overrides: SecurityControlOverridesSchema,
    instance_env_overrides: SecurityControlOverridesSchema,
    controls: z.record(z.string(), ResolvedSecurityControlSchema),
    warnings: z.array(SecurityExposureWarningSchema),
  })
  .openapi('InstanceSecurityConfigSnapshot');

export type InstanceSecurityConfigSnapshot = z.infer<typeof InstanceSecurityConfigSnapshotSchema>;

export const UpdateInstanceSecurityConfigRequestSchema = z
  .object({
    preset: SecurityPresetSchema.optional(),
    local_only: z.boolean().optional(),
    controls: SecurityControlOverridesSchema.optional(),
    reset_overrides: z.boolean().optional(),
  })
  .openapi('UpdateInstanceSecurityConfigRequest');

export type UpdateInstanceSecurityConfigRequest = z.infer<
  typeof UpdateInstanceSecurityConfigRequestSchema
>;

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
    security_preset: SecurityPresetSchema.nullable().optional(),
    control_overrides: SecurityControlOverridesSchema.optional(),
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
    security_preset: SecurityPresetSchema.nullable().optional(),
    control_overrides: SecurityControlOverridesSchema.optional(),
    reset_overrides: z.boolean().optional(),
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
    active_preset: SecurityPresetSchema.optional(),
    preset_source: SecurityPolicySourceSchema.optional(),
    preset_locked_by_host: z.boolean().optional(),
    local_only_active: z.boolean().optional(),
    is_remote_session: z.boolean().optional(),
    custom_override_count: z.number().int().nonnegative().optional(),
    controls: z.record(z.string(), ResolvedSecurityControlSchema).optional(),
    warnings: z.array(SecurityExposureWarningSchema).optional(),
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
    token: z.string().min(1).optional(),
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
