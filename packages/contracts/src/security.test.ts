import { describe, expect, it } from 'vitest';
import {
  AllowedEmailDomainSchema,
  CreateSsoProviderRequestSchema,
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
});
