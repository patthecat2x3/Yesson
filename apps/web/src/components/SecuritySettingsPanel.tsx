import {
  isUuidV7,
  type AllowedEmailDomain,
  type SecurityToggleKey,
  type SsoPreset,
  type SsoProtocol,
  type SsoProvider,
  type ScimTokenSummary,
  type WorkspaceSecurityPolicy,
} from '@yesson/contracts';
import { Button, Switch } from '@yesson/ui';
import { Check, Copy, Globe, KeyRound, Lock, Plus, RefreshCw, Shield, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createDefaultWorkspaceSecurityPolicy,
  createScimToken,
  createSsoProvider,
  deleteSsoProvider,
  getWorkspaceSecurityPolicy,
  listScimTokens,
  listSsoProviders,
  parseSamlMetadata,
  revokeScimToken,
  updateSsoProvider,
  updateWorkspaceSecurityPolicy,
} from '../lib/security';

export interface SecuritySettingsPanelProps {
  workspaceId: string;
  actorId?: string | undefined;
  initialPolicy?: WorkspaceSecurityPolicy | undefined;
  onPolicyUpdated?: ((policy: WorkspaceSecurityPolicy) => void) | undefined;
}

const SECURITY_TOGGLE_ITEMS: ReadonlyArray<{
  key: SecurityToggleKey;
  label: string;
  description: string;
  testId: string;
}> = [
  {
    key: 'disable_public_page_sharing',
    label: 'Disable public page sharing',
    description:
      'Blocks creating or viewing "Anyone with link" public page rules across this workspace.',
    testId: 'security-toggle-disable-public-sharing',
  },
  {
    key: 'disable_guest_invites',
    label: 'Disable guest invites',
    description: 'Prevents inviting external guests by email to pages in this workspace.',
    testId: 'security-toggle-disable-guest-invites',
  },
  {
    key: 'disable_export',
    label: 'Disable export',
    description:
      'Blocks Markdown, HTML, CSV, and workspace mirror exports across UI and server APIs.',
    testId: 'security-toggle-disable-export',
  },
  {
    key: 'disable_duplicate_to_other_workspaces',
    label: 'Disable duplicate to other workspaces',
    description: 'Prevents duplicating pages from this workspace into any other workspace.',
    testId: 'security-toggle-disable-duplicate-other-workspaces',
  },
];

const OIDC_PRESET_LABELS: Record<SsoPreset, string> = {
  google_workspace: 'Google Workspace',
  authentik: 'Authentik',
  keycloak: 'Keycloak',
  custom: 'Custom OIDC',
};

export function SecuritySettingsPanel({
  workspaceId,
  actorId,
  initialPolicy,
  onPolicyUpdated,
}: SecuritySettingsPanelProps) {
  const [policy, setPolicy] = useState<WorkspaceSecurityPolicy>(
    () => initialPolicy ?? createDefaultWorkspaceSecurityPolicy(workspaceId),
  );
  const [providers, setProviders] = useState<SsoProvider[]>([]);
  const [scimTokens, setScimTokens] = useState<ScimTokenSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const onPolicyUpdatedRef = useRef(onPolicyUpdated);
  onPolicyUpdatedRef.current = onPolicyUpdated;

  // Add SSO provider state
  const [showAddSso, setShowAddSso] = useState(false);
  const [protocol, setProtocol] = useState<SsoProtocol>('saml');
  const [preset, setPreset] = useState<SsoPreset>('custom');
  const [ssoName, setSsoName] = useState('');
  const [samlMetadataXml, setSamlMetadataXml] = useState('');
  const [samlEntityId, setSamlEntityId] = useState('');
  const [samlSsoUrl, setSamlSsoUrl] = useState('');
  const [samlCertPem, setSamlCertPem] = useState('');
  const [oidcIssuerUrl, setOidcIssuerUrl] = useState('');
  const [oidcClientId, setOidcClientId] = useState('');
  const [oidcClientSecret, setOidcClientSecret] = useState('');
  const [oidcScopes, setOidcScopes] = useState('openid email profile');
  const [submittingSso, setSubmittingSso] = useState(false);

  // SCIM token creation state
  const [scimTokenName, setScimTokenName] = useState('');
  const [revealedScimToken, setRevealedScimToken] = useState<string | null>(null);
  const [submittingScim, setSubmittingScim] = useState(false);

  // Domain control state
  const [domainInput, setDomainInput] = useState('');
  const [domainAutoJoin, setDomainAutoJoin] = useState(true);

  const scimBaseUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/scim/v2` : '/scim/v2';

  const copyValue = (label: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedText(label);
    window.setTimeout(() => setCopiedText(null), 1600);
  };

  const refresh = useCallback(async () => {
    if (!isUuidV7(workspaceId)) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [pol, provs, toks] = await Promise.all([
        getWorkspaceSecurityPolicy(workspaceId, actorId),
        listSsoProviders(workspaceId, actorId),
        listScimTokens(workspaceId, actorId),
      ]);
      setPolicy(pol);
      onPolicyUpdatedRef.current?.(pol);
      setProviders(provs);
      setScimTokens(toks);
    } catch (err) {
      // Allow local/offline usage while surfacing server errors cleanly
      setError(err instanceof Error ? err.message : 'Failed to load security settings');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, actorId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const applyPolicyPatch = async (patch: Parameters<typeof updateWorkspaceSecurityPolicy>[1]) => {
    setError(null);
    const optimistic: WorkspaceSecurityPolicy = {
      ...policy,
      ...(patch.enforce_sso !== undefined ? { enforce_sso: patch.enforce_sso } : {}),
      ...(patch.owner_break_glass_enabled !== undefined
        ? { owner_break_glass_enabled: patch.owner_break_glass_enabled }
        : {}),
      ...(patch.allowed_email_domains !== undefined
        ? { allowed_email_domains: patch.allowed_email_domains }
        : {}),
      ...(patch.disable_public_page_sharing !== undefined
        ? { disable_public_page_sharing: patch.disable_public_page_sharing }
        : {}),
      ...(patch.disable_guest_invites !== undefined
        ? { disable_guest_invites: patch.disable_guest_invites }
        : {}),
      ...(patch.disable_export !== undefined ? { disable_export: patch.disable_export } : {}),
      ...(patch.disable_duplicate_to_other_workspaces !== undefined
        ? {
            disable_duplicate_to_other_workspaces: patch.disable_duplicate_to_other_workspaces,
          }
        : {}),
      updated_at: new Date().toISOString(),
    };
    setPolicy(optimistic);
    onPolicyUpdatedRef.current?.(optimistic);

    if (!isUuidV7(workspaceId)) {
      return;
    }

    try {
      const saved = await updateWorkspaceSecurityPolicy(workspaceId, patch, actorId);
      setPolicy(saved);
      onPolicyUpdatedRef.current?.(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save security policy');
    }
  };

  const handleParseSamlXml = async () => {
    if (!samlMetadataXml.trim()) return;
    setError(null);
    try {
      const parsed = await parseSamlMetadata(workspaceId, samlMetadataXml, actorId);
      setSamlEntityId(parsed.idp_entity_id);
      setSamlSsoUrl(parsed.sso_url);
      setSamlCertPem(parsed.certificate_pem);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid SAML metadata XML');
    }
  };

  const handleCreateSso = async () => {
    if (!ssoName.trim()) {
      setError('SSO provider name is required.');
      return;
    }
    setSubmittingSso(true);
    setError(null);
    try {
      const created = await createSsoProvider(
        workspaceId,
        protocol === 'saml'
          ? {
              protocol: 'saml',
              preset: 'custom',
              name: ssoName.trim(),
              enabled: true,
              saml_metadata_xml: samlMetadataXml.trim() || null,
              saml_idp_entity_id: samlEntityId.trim() || null,
              saml_sso_url: samlSsoUrl.trim() || null,
              saml_idp_certificate_pem: samlCertPem.trim() || null,
              saml_want_assertions_signed: true,
              saml_clock_skew_seconds: 120,
              oidc_scopes: 'openid email profile',
              jit_provisioning: true,
              default_role: 'member',
            }
          : {
              protocol: 'oidc',
              preset,
              name: ssoName.trim(),
              enabled: true,
              oidc_issuer_url:
                oidcIssuerUrl.trim() ||
                (preset === 'google_workspace' ? 'https://accounts.google.com' : null),
              oidc_client_id: oidcClientId.trim() || null,
              oidc_client_secret: oidcClientSecret.trim() || null,
              oidc_scopes: oidcScopes.trim() || 'openid email profile',
              saml_want_assertions_signed: true,
              saml_clock_skew_seconds: 120,
              jit_provisioning: true,
              default_role: 'member',
            },
        actorId,
      );
      setProviders((prev) => [...prev, created]);
      setShowAddSso(false);
      setSsoName('');
      setSamlMetadataXml('');
      setSamlEntityId('');
      setSamlSsoUrl('');
      setSamlCertPem('');
      setOidcIssuerUrl('');
      setOidcClientId('');
      setOidcClientSecret('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create SSO provider');
    } finally {
      setSubmittingSso(false);
    }
  };

  const handleCreateScimToken = async () => {
    if (!scimTokenName.trim()) {
      setError('SCIM token name is required.');
      return;
    }
    setSubmittingScim(true);
    setError(null);
    try {
      const created = await createScimToken(workspaceId, scimTokenName.trim(), actorId);
      setScimTokens((prev) => [created.token, ...prev]);
      setRevealedScimToken(created.bearer_token);
      setScimTokenName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create SCIM token');
    } finally {
      setSubmittingScim(false);
    }
  };

  const handleAddDomain = async () => {
    const cleaned = domainInput.trim().toLowerCase().replace(/^@/, '');
    if (!cleaned || !cleaned.includes('.')) {
      setError('Enter a valid email domain (e.g. acme.com).');
      return;
    }
    const next: AllowedEmailDomain[] = [
      ...policy.allowed_email_domains.filter((d) => d.domain !== cleaned),
      {
        domain: cleaned,
        auto_join: domainAutoJoin,
        default_role: 'member',
        verified: true,
      },
    ];
    setDomainInput('');
    await applyPolicyPatch({ allowed_email_domains: next });
  };

  const handleRemoveDomain = async (domain: string) => {
    const next = policy.allowed_email_domains.filter((d) => d.domain !== domain);
    await applyPolicyPatch({ allowed_email_domains: next });
  };

  const hasEnabledProvider = providers.some((p) => p.enabled);

  return (
    <div data-testid="security-settings-panel" className="space-y-6">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
          Configure SAML 2.0 &amp; OIDC Single Sign-On, SCIM 2.0 user/group provisioning, allowed
          email domains, and server-enforced workspace security policies. All security controls are
          unlocked with zero plan gates.
        </p>
        <Button size="sm" variant="secondary" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          Refresh
        </Button>
      </div>

      {error && (
        <div
          data-testid="security-settings-error"
          className="rounded-lg border px-3 py-2 text-[11px]"
          style={{
            borderColor: 'var(--yesson-danger)',
            color: 'var(--yesson-danger)',
          }}
        >
          {error}
        </div>
      )}

      {/* 1. Workspace Security Toggles */}
      <section className="space-y-2.5">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold">
          <Shield size={14} />
          <span>Workspace security toggles</span>
        </div>
        <div className="divide-y rounded-lg border" style={{ borderColor: 'var(--yesson-border)' }}>
          {SECURITY_TOGGLE_ITEMS.map((item) => (
            <div key={item.key} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="font-medium text-[12px]">{item.label}</div>
                <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {item.description}
                </div>
              </div>
              <Switch
                data-testid={item.testId}
                checked={policy[item.key]}
                onCheckedChange={(checked) => void applyPolicyPatch({ [item.key]: checked })}
                ariaLabel={item.label}
              />
            </div>
          ))}
        </div>
      </section>

      {/* 2. Domain Controls */}
      <section className="space-y-2.5">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold">
          <Globe size={14} />
          <span>Allowed email domains &amp; auto-join</span>
        </div>
        <div
          className="rounded-lg border p-3.5 space-y-3"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              data-testid="security-domain-input"
              value={domainInput}
              onChange={(e) => setDomainInput(e.target.value)}
              placeholder="acme.com"
              className="flex-1 min-w-[160px] rounded-md border bg-transparent px-2.5 py-1.5 text-[12px] outline-none focus:border-[#2383e2]"
              style={{ borderColor: 'var(--yesson-border)' }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleAddDomain();
                }
              }}
            />
            <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
              <Switch
                checked={domainAutoJoin}
                onCheckedChange={setDomainAutoJoin}
                ariaLabel="Enable domain auto-join"
              />
              Auto-join
            </label>
            <Button
              size="sm"
              variant="primary"
              data-testid="security-domain-add-btn"
              onClick={() => void handleAddDomain()}
            >
              <Plus size={12} />
              Add domain
            </Button>
          </div>

          {policy.allowed_email_domains.length === 0 ? (
            <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              No allowed email domains configured yet. Users signing up with a matching domain
              automatically join this workspace as members.
            </div>
          ) : (
            <div
              className="divide-y rounded-md border"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              {policy.allowed_email_domains.map((d) => (
                <div
                  key={d.domain}
                  data-testid={`security-domain-row-${d.domain}`}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-[12px]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono font-medium">@{d.domain}</span>
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px]"
                      style={{
                        backgroundColor: 'var(--yesson-bg-subtle)',
                        color: 'var(--yesson-text-muted)',
                      }}
                    >
                      {d.auto_join ? 'Auto-join enabled' : 'Domain verified'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="rounded p-1 opacity-70 hover:opacity-100 yesson-hover cursor-pointer"
                    aria-label={`Remove ${d.domain}`}
                    onClick={() => void handleRemoveDomain(d.domain)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 3. SAML 2.0 & Generic OIDC SSO */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold">
            <Lock size={14} />
            <span>Single Sign-On (SAML 2.0 &amp; OIDC)</span>
          </div>
          <Button
            size="sm"
            variant="secondary"
            data-testid="security-add-sso-btn"
            onClick={() => setShowAddSso((v) => !v)}
          >
            <Plus size={12} />
            {showAddSso ? 'Cancel' : 'Add SSO provider'}
          </Button>
        </div>

        {/* Enforce SSO + Owner break-glass */}
        <div className="divide-y rounded-lg border" style={{ borderColor: 'var(--yesson-border)' }}>
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="font-medium text-[12px]">Enforce SSO</div>
              <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Require all workspace members to authenticate through an enabled SAML or OIDC
                identity provider.
              </div>
            </div>
            <Switch
              data-testid="security-toggle-enforce-sso"
              checked={policy.enforce_sso}
              disabled={!hasEnabledProvider && !policy.enforce_sso}
              onCheckedChange={(checked) => void applyPolicyPatch({ enforce_sso: checked })}
              ariaLabel="Enforce SSO"
            />
          </div>
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="font-medium text-[12px]">Owner break-glass recovery</div>
              <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Allow Workspace Owners to sign in with email &amp; password break-glass recovery if
                your identity provider is unavailable.
              </div>
            </div>
            <Switch
              data-testid="security-toggle-owner-break-glass"
              checked={policy.owner_break_glass_enabled}
              onCheckedChange={(checked) =>
                void applyPolicyPatch({ owner_break_glass_enabled: checked })
              }
              ariaLabel="Owner break-glass recovery"
            />
          </div>
        </div>

        {showAddSso && (
          <div
            data-testid="security-sso-create-form"
            className="rounded-lg border p-3.5 space-y-3"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="sso-protocol-saml"
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                  protocol === 'saml' ? 'border-[#2383e2] text-[#2383e2]' : ''
                }`}
                style={protocol !== 'saml' ? { borderColor: 'var(--yesson-border)' } : undefined}
                onClick={() => {
                  setProtocol('saml');
                  setPreset('custom');
                }}
              >
                SAML 2.0
              </button>
              <button
                type="button"
                data-testid="sso-protocol-oidc"
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                  protocol === 'oidc' ? 'border-[#2383e2] text-[#2383e2]' : ''
                }`}
                style={protocol !== 'oidc' ? { borderColor: 'var(--yesson-border)' } : undefined}
                onClick={() => setProtocol('oidc')}
              >
                Generic OIDC
              </button>
              {protocol === 'oidc' && (
                <select
                  data-testid="sso-oidc-preset"
                  value={preset}
                  onChange={(e) => {
                    const nextPreset = e.target.value as SsoPreset;
                    setPreset(nextPreset);
                    if (nextPreset === 'google_workspace' && !oidcIssuerUrl) {
                      setOidcIssuerUrl('https://accounts.google.com');
                    }
                  }}
                  className="rounded-md border bg-transparent px-2 py-1 text-[11px]"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  {Object.entries(OIDC_PRESET_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <input
              type="text"
              data-testid="sso-provider-name-input"
              value={ssoName}
              onChange={(e) => setSsoName(e.target.value)}
              placeholder={protocol === 'saml' ? 'Okta / Authentik SAML' : 'Keycloak / Google OIDC'}
              className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-[12px] outline-none"
              style={{ borderColor: 'var(--yesson-border)' }}
            />

            {protocol === 'saml' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-medium">IdP Metadata XML (optional)</label>
                  <Button
                    size="sm"
                    variant="secondary"
                    data-testid="sso-parse-metadata-btn"
                    onClick={() => void handleParseSamlXml()}
                  >
                    Parse XML
                  </Button>
                </div>
                <textarea
                  rows={3}
                  data-testid="sso-saml-metadata-input"
                  value={samlMetadataXml}
                  onChange={(e) => setSamlMetadataXml(e.target.value)}
                  placeholder="Paste <EntityDescriptor ...> IdP metadata XML"
                  className="w-full rounded-md border bg-transparent px-2.5 py-1.5 font-mono text-[11px] outline-none"
                  style={{ borderColor: 'var(--yesson-border)' }}
                />
                <input
                  type="text"
                  data-testid="sso-saml-entity-id-input"
                  value={samlEntityId}
                  onChange={(e) => setSamlEntityId(e.target.value)}
                  placeholder="IdP Entity ID (e.g. https://idp.example.com/metadata)"
                  className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-[12px] outline-none"
                  style={{ borderColor: 'var(--yesson-border)' }}
                />
                <input
                  type="url"
                  data-testid="sso-saml-sso-url-input"
                  value={samlSsoUrl}
                  onChange={(e) => setSamlSsoUrl(e.target.value)}
                  placeholder="IdP Single Sign-On URL"
                  className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-[12px] outline-none"
                  style={{ borderColor: 'var(--yesson-border)' }}
                />
                <textarea
                  rows={3}
                  data-testid="sso-saml-cert-input"
                  value={samlCertPem}
                  onChange={(e) => setSamlCertPem(e.target.value)}
                  placeholder="-----BEGIN CERTIFICATE----- ..."
                  className="w-full rounded-md border bg-transparent px-2.5 py-1.5 font-mono text-[11px] outline-none"
                  style={{ borderColor: 'var(--yesson-border)' }}
                />
              </div>
            ) : (
              <div className="space-y-2">
                <input
                  type="url"
                  data-testid="sso-oidc-issuer-input"
                  value={oidcIssuerUrl}
                  onChange={(e) => setOidcIssuerUrl(e.target.value)}
                  placeholder="Issuer URL (e.g. https://accounts.google.com or https://keycloak.example.com/realms/main)"
                  className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-[12px] outline-none"
                  style={{ borderColor: 'var(--yesson-border)' }}
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    data-testid="sso-oidc-client-id-input"
                    value={oidcClientId}
                    onChange={(e) => setOidcClientId(e.target.value)}
                    placeholder="Client ID"
                    className="rounded-md border bg-transparent px-2.5 py-1.5 text-[12px] outline-none"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  />
                  <input
                    type="password"
                    data-testid="sso-oidc-client-secret-input"
                    value={oidcClientSecret}
                    onChange={(e) => setOidcClientSecret(e.target.value)}
                    placeholder="Client Secret (optional for PKCE)"
                    className="rounded-md border bg-transparent px-2.5 py-1.5 text-[12px] outline-none"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  />
                </div>
                <input
                  type="text"
                  value={oidcScopes}
                  onChange={(e) => setOidcScopes(e.target.value)}
                  placeholder="openid email profile"
                  className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-[12px] outline-none"
                  style={{ borderColor: 'var(--yesson-border)' }}
                />
              </div>
            )}

            <div className="flex justify-end">
              <Button
                size="sm"
                variant="primary"
                data-testid="sso-provider-save-btn"
                disabled={submittingSso}
                onClick={() => void handleCreateSso()}
              >
                Save provider
              </Button>
            </div>
          </div>
        )}

        {providers.length > 0 && (
          <div className="space-y-2">
            {providers.map((prov) => (
              <div
                key={prov.id}
                data-testid={`sso-provider-card-${prov.id}`}
                className="rounded-lg border p-3 space-y-2 text-[12px]"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold truncate">{prov.name}</span>
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px] uppercase font-medium"
                      style={{
                        backgroundColor: 'var(--yesson-bg-subtle)',
                        color: 'var(--yesson-text-muted)',
                      }}
                    >
                      {prov.protocol === 'saml' ? 'SAML 2.0' : OIDC_PRESET_LABELS[prov.preset]}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={prov.enabled}
                      onCheckedChange={async (checked) => {
                        const updated = await updateSsoProvider(
                          workspaceId,
                          prov.id,
                          { enabled: checked },
                          actorId,
                        );
                        setProviders((prev) => prev.map((p) => (p.id === prov.id ? updated : p)));
                      }}
                      ariaLabel={`Enable ${prov.name}`}
                    />
                    <button
                      type="button"
                      className="rounded p-1 opacity-70 hover:opacity-100 yesson-hover cursor-pointer"
                      aria-label={`Delete ${prov.name}`}
                      onClick={async () => {
                        await deleteSsoProvider(workspaceId, prov.id, actorId);
                        setProviders((prev) => prev.filter((p) => p.id !== prov.id));
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
                <div
                  className="grid gap-1 text-[11px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {prov.protocol === 'saml' ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono">ACS URL: {prov.sp_acs_url}</span>
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] yesson-hover cursor-pointer"
                          style={{ borderColor: 'var(--yesson-border)' }}
                          onClick={() => copyValue(`acs-${prov.id}`, prov.sp_acs_url)}
                        >
                          {copiedText === `acs-${prov.id}` ? (
                            <Check size={10} />
                          ) : (
                            <Copy size={10} />
                          )}
                          Copy
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono">
                          SP Metadata: {prov.sp_metadata_url}
                        </span>
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] yesson-hover cursor-pointer"
                          style={{ borderColor: 'var(--yesson-border)' }}
                          onClick={() => copyValue(`meta-${prov.id}`, prov.sp_metadata_url)}
                        >
                          {copiedText === `meta-${prov.id}` ? (
                            <Check size={10} />
                          ) : (
                            <Copy size={10} />
                          )}
                          Copy
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono">
                        Callback URL: {prov.oidc_callback_url}
                      </span>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] yesson-hover cursor-pointer"
                        style={{ borderColor: 'var(--yesson-border)' }}
                        onClick={() => copyValue(`cb-${prov.id}`, prov.oidc_callback_url)}
                      >
                        {copiedText === `cb-${prov.id}` ? <Check size={10} /> : <Copy size={10} />}
                        Copy
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 4. SCIM 2.0 Provisioning */}
      <section className="space-y-2.5">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold">
          <KeyRound size={14} />
          <span>SCIM 2.0 Provisioning</span>
        </div>
        <div
          className="rounded-lg border p-3.5 space-y-3"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-mono truncate" style={{ color: 'var(--yesson-text-muted)' }}>
              SCIM 2.0 Base URL: {scimBaseUrl}
            </span>
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] yesson-hover cursor-pointer shrink-0"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => copyValue('scim-url', scimBaseUrl)}
            >
              {copiedText === 'scim-url' ? <Check size={11} /> : <Copy size={11} />}
              Copy URL
            </button>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              data-testid="scim-token-name-input"
              value={scimTokenName}
              onChange={(e) => setScimTokenName(e.target.value)}
              placeholder="Token label (e.g. Okta / Authentik SCIM)"
              className="flex-1 rounded-md border bg-transparent px-2.5 py-1.5 text-[12px] outline-none"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
            <Button
              size="sm"
              variant="primary"
              data-testid="scim-token-create-btn"
              disabled={submittingScim}
              onClick={() => void handleCreateScimToken()}
            >
              Generate token
            </Button>
          </div>

          {revealedScimToken && (
            <div
              data-testid="scim-token-revealed"
              className="rounded-md border p-2.5 space-y-1.5 text-[11px]"
              style={{
                borderColor: 'var(--yesson-accent)',
                backgroundColor: 'var(--yesson-accent-subtle)',
              }}
            >
              <div className="font-semibold">Copy your SCIM Bearer token now (shown once):</div>
              <div className="flex items-center justify-between gap-2">
                <code className="truncate font-mono">{revealedScimToken}</code>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded border px-2 py-0.5 yesson-hover cursor-pointer shrink-0"
                  style={{ borderColor: 'var(--yesson-border)' }}
                  onClick={() => copyValue('scim-token', revealedScimToken)}
                >
                  {copiedText === 'scim-token' ? <Check size={11} /> : <Copy size={11} />}
                  Copy
                </button>
              </div>
            </div>
          )}

          {scimTokens.length > 0 && (
            <div
              className="divide-y rounded-md border"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              {scimTokens.map((tok) => (
                <div
                  key={tok.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-[12px]"
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      {tok.name}{' '}
                      <span
                        className="font-mono text-[11px]"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        ({tok.token_prefix}...)
                      </span>
                    </div>
                    <div className="text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                      {tok.revoked_at
                        ? 'Revoked'
                        : tok.last_used_at
                          ? `Last used ${new Date(tok.last_used_at).toLocaleString()}`
                          : 'Never used'}
                    </div>
                  </div>
                  {!tok.revoked_at && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        const revoked = await revokeScimToken(workspaceId, tok.id, actorId);
                        setScimTokens((prev) =>
                          prev.map((item) => (item.id === tok.id ? revoked : item)),
                        );
                      }}
                    >
                      Revoke
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
