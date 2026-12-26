import { describe, expect, it } from 'vitest';
import {
  AllowedEmailDomainSchema,
  CreateSsoProviderRequestSchema,
  InstanceSecurityConfigFileSchema,
  SECURITY_CONTROL_DEFINITIONS,
  SECURITY_CONTROL_KEYS,
  SECURITY_PRESET_BASELINES,
  SECURITY_PRESET_LIST,
  ScimGroupSchema,
  ScimPatchRequestSchema,
  ScimUserSchema,
  SecurityPolicySourceSchema,
  SecurityPresetSchema,
  SecurityProfileControlsSchema,
  UpdateWorkspaceSecurityPolicyRequestSchema,
  buildOpenApiDocument,
  isLoopbackOrUnixSocketHostValue,
  isValidPolicyCidr,
  parseSecurityPolicyDocument,
  validateSecurityPolicyWithRuntime,
} from './index.js';

describe('@yesson/contracts security, SSO & SCIM schemas (P-M09-01)', () => {
  it('validates allowed email domains and rejects invalid domains', () => {
    const valid = AllowedEmailDomainSchema.parse({ domain: 'ACME.COM', auto_join: true });
    expect(valid.domain).toBe('acme.com');
    expect(valid.default_role).toBe('member');

    expect(AllowedEmailDomainSchema.safeParse({ domain: 'not-a-domain' }).success).toBe(false);
    expect(AllowedEmailDomainSchema.safeParse({ domain: 'user@acme.com' }).success).toBe(false);
  });

  it('validates SAML and OIDC provider payloads and workspace security policy updates', () => {
    const saml = CreateSsoProviderRequestSchema.parse({
      protocol: 'saml',
      name: 'Authentik SAML',
      saml_idp_entity_id: 'https://idp.acme.test/metadata',
      saml_sso_url: 'https://idp.acme.test/sso',
    });
    expect(saml.protocol).toBe('saml');
    expect(saml.saml_want_assertions_signed).toBe(true);

    const oidc = CreateSsoProviderRequestSchema.parse({
      protocol: 'oidc',
      preset: 'keycloak',
      name: 'Keycloak OIDC',
      oidc_issuer_url: 'https://sso.acme.test/realms/main',
      oidc_client_id: 'yesson-web',
    });
    expect(oidc.preset).toBe('keycloak');
    expect(oidc.oidc_scopes).toBe('openid email profile');

    const policy = UpdateWorkspaceSecurityPolicyRequestSchema.parse({
      enforce_sso: true,
      owner_break_glass_enabled: true,
      disable_public_page_sharing: true,
      disable_guest_invites: true,
      disable_export: true,
      disable_duplicate_to_other_workspaces: true,
      allowed_email_domains: [{ domain: 'acme.test', auto_join: true }],
    });
    expect(policy.enforce_sso).toBe(true);
    expect(policy.allowed_email_domains).toHaveLength(1);
  });

  it('validates SCIM 2.0 User, Group, and PatchOp payloads', () => {
    const user = ScimUserSchema.parse({
      userName: 'alice@acme.test',
      displayName: 'Alice Example',
      active: true,
    });
    expect(user.active).toBe(true);

    const group = ScimGroupSchema.parse({
      displayName: 'Engineering',
      members: [{ value: '01950000-0000-7000-8000-000000000001' }],
    });
    expect(group.members).toHaveLength(1);

    const patch = ScimPatchRequestSchema.parse({
      Operations: [{ op: 'Replace', path: 'active', value: false }],
    });
    expect(patch.Operations[0]?.op).toBe('replace');
  });

  it('exposes SSO, SCIM 2.0, and Security Policy endpoints in OpenAPI 3.1 spec', () => {
    const doc = buildOpenApiDocument();
    const paths = doc.paths as Record<string, unknown>;
    expect(paths['/api/workspaces/{workspaceId}/security/policy']).toBeDefined();
    expect(paths['/api/workspaces/{workspaceId}/sso/providers']).toBeDefined();
    expect(paths['/api/auth/sso/saml/{providerId}/acs']).toBeDefined();
    expect(paths['/api/auth/sso/oidc/{providerId}/callback']).toBeDefined();
    expect(paths['/scim/v2/Users']).toBeDefined();
    expect(paths['/scim/v2/Groups']).toBeDefined();

    const components = doc.components as { securitySchemes?: Record<string, unknown> };
    expect(components.securitySchemes?.['scimBearerAuth']).toBeDefined();
    expect(paths['/api/workspaces/{workspaceId}/security/profile']).toBeDefined();
    expect(paths['/api/workspaces/{workspaceId}/security/profile/reset']).toBeDefined();
    expect(paths['/api/security/instance-config']).toBeDefined();
  });

  it('validates 6-source precedence enum, 5-tier security presets, and complete declarative baseline matrix (P-M14-02)', () => {
    expect(SecurityPolicySourceSchema.options).toEqual([
      'instance_config',
      'instance_env',
      'preset',
      'workspace',
      'teamspace',
      'default',
    ]);

    expect(SecurityPresetSchema.options).toEqual([
      'local_only',
      'low',
      'medium',
      'high',
      'extreme',
    ]);

    expect(SECURITY_PRESET_LIST).toEqual(['local_only', 'low', 'medium', 'high', 'extreme']);

    for (const preset of SECURITY_PRESET_LIST) {
      const parsed = SecurityProfileControlsSchema.parse(SECURITY_PRESET_BASELINES[preset]);
      expect(Object.keys(parsed).sort()).toEqual([...SECURITY_CONTROL_KEYS].sort());
    }

    // Verify local_only architectural invariants in baseline matrix
    expect(SECURITY_PRESET_BASELINES.local_only.local_only_loopback_enforced).toBe(true);
    expect(SECURITY_PRESET_BASELINES.local_only.disable_public_api).toBe(true);
    expect(SECURITY_PRESET_BASELINES.local_only.disable_remote_mcp_http).toBe(true);
    expect(SECURITY_PRESET_BASELINES.local_only.disable_public_page_sharing).toBe(true);

    // Every control key has a metadata definition
    for (const key of SECURITY_CONTROL_KEYS) {
      expect(SECURITY_CONTROL_DEFINITIONS[key]).toBeDefined();
    }
  });

  it('strictly validates YAML/JSON host Policy-as-Code documents and fails closed on unknown keys, invalid CIDRs, and local_only + public host combos (P-M15-02)', () => {
    // CIDR helper sanity
    expect(isValidPolicyCidr('10.0.0.0/8')).toBe(true);
    expect(isValidPolicyCidr('192.168.1.5')).toBe(true);
    expect(isValidPolicyCidr('2001:db8::/32')).toBe(true);
    expect(isValidPolicyCidr('::1/128')).toBe(true);
    expect(isValidPolicyCidr('::ffff:127.0.0.1/128')).toBe(true);
    expect(isValidPolicyCidr('999.0.0.1/24')).toBe(false);
    expect(isValidPolicyCidr('10.0.0.0/33')).toBe(false);
    expect(isValidPolicyCidr('2001:db8::/129')).toBe(false);
    expect(isValidPolicyCidr('10.0.0.0/-1')).toBe(false);
    expect(isValidPolicyCidr('not-a-cidr')).toBe(false);

    expect(isLoopbackOrUnixSocketHostValue('127.0.0.1')).toBe(true);
    expect(isLoopbackOrUnixSocketHostValue('::1')).toBe(true);
    expect(isLoopbackOrUnixSocketHostValue('/run/yesson.sock')).toBe(true);
    expect(isLoopbackOrUnixSocketHostValue('0.0.0.0')).toBe(false);
    expect(isLoopbackOrUnixSocketHostValue('127.0.0.1.evil.com')).toBe(false);

    // Valid YAML enterprise policy
    const validYaml = `
version: 1
preset: high
host: 0.0.0.0
network:
  auth_base_url: https://notes.acme.com
  cors_allowed_origins:
    - https://notes.acme.com
  trust_proxy:
    - loopback
    - 10.0.0.0/8
  ip_allowlist:
    - 10.0.0.0/8
    - 2001:db8::/32
  ip_denylist:
    - 203.0.113.0/24
  egress_allowed_domains:
    - api.acme.com
    - "*.trusted.example"
  usercontent_origin: https://usercontent.acme.com
  hsts_max_age_seconds: 63072000
  csrf_double_submit_required: true
rate_limits:
  auth_per_minute: 10
  public_api_per_minute: 60
controls:
  mfa_enforcement: all
  session_idle_ttl_seconds: 3600
  session_absolute_ttl_seconds: 86400
  disable_export: true
`;
    const okYaml = parseSecurityPolicyDocument(validYaml, { filePath: 'policy.yaml' });
    expect(okYaml.ok).toBe(true);
    if (okYaml.ok) {
      expect(okYaml.format).toBe('yaml');
      expect(okYaml.policy.preset).toBe('high');
      expect(okYaml.policy.network?.ip_allowlist).toEqual(['10.0.0.0/8', '2001:db8::/32']);
      expect(validateSecurityPolicyWithRuntime(okYaml.policy, { nodeEnv: 'production' })).toEqual(
        [],
      );
    }

    // Reject unknown keys at root, network, rate_limits, and controls
    expect(InstanceSecurityConfigFileSchema.safeParse({ unknown_top: true }).success).toBe(false);
    expect(
      InstanceSecurityConfigFileSchema.safeParse({ network: { unknown_net: true } }).success,
    ).toBe(false);
    expect(
      InstanceSecurityConfigFileSchema.safeParse({ rate_limits: { unknown_rl: 5 } }).success,
    ).toBe(false);
    expect(
      InstanceSecurityConfigFileSchema.safeParse({ controls: { unknown_ctrl: true } }).success,
    ).toBe(false);

    // Reject duplicate keys in YAML
    const dupYaml = parseSecurityPolicyDocument('preset: high\npreset: low\n', {
      filePath: 'dup.yaml',
    });
    expect(dupYaml.ok).toBe(false);

    // Reject invalid CIDRs & wildcard CORS origins
    expect(
      InstanceSecurityConfigFileSchema.safeParse({
        network: { ip_allowlist: ['10.0.0.0/33'] },
      }).success,
    ).toBe(false);
    expect(
      InstanceSecurityConfigFileSchema.safeParse({
        network: { ip_denylist: ['2001:db8::/129'] },
      }).success,
    ).toBe(false);
    expect(
      InstanceSecurityConfigFileSchema.safeParse({
        network: { cors_allowed_origins: ['*'] },
      }).success,
    ).toBe(false);

    // Reject invalid local_only + public host / proxy / origin / loosened invariant combinations
    expect(
      InstanceSecurityConfigFileSchema.safeParse({
        preset: 'local_only',
        host: '0.0.0.0',
      }).success,
    ).toBe(false);
    expect(
      InstanceSecurityConfigFileSchema.safeParse({
        local_only: true,
        network: { host: '192.168.1.20' },
      }).success,
    ).toBe(false);
    expect(
      InstanceSecurityConfigFileSchema.safeParse({
        local_only: true,
        network: { auth_base_url: 'https://notes.acme.com' },
      }).success,
    ).toBe(false);
    expect(
      InstanceSecurityConfigFileSchema.safeParse({
        local_only: true,
        network: { trust_proxy: true },
      }).success,
    ).toBe(false);
    expect(
      InstanceSecurityConfigFileSchema.safeParse({
        local_only: true,
        network: { cors_allowed_origins: ['https://notes.acme.com'] },
      }).success,
    ).toBe(false);
    expect(
      InstanceSecurityConfigFileSchema.safeParse({
        preset: 'local_only',
        controls: { disable_public_api: false },
      }).success,
    ).toBe(false);

    // Reject idle TTL > absolute TTL
    expect(
      InstanceSecurityConfigFileSchema.safeParse({
        controls: { session_idle_ttl_seconds: 86_400, session_absolute_ttl_seconds: 3_600 },
      }).success,
    ).toBe(false);
  });
});
