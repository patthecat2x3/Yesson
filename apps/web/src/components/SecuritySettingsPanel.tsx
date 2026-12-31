import {
  isUuidV7,
  SECURITY_CONTROL_DEFINITIONS,
  SECURITY_PRESET_BASELINES,
  SECURITY_PRESET_LIST,
  SECURITY_PRESET_METADATA,
  type AllowedEmailDomain,
  type InstanceSecurityConfigSnapshot,
  type ResolvedSecurityControl,
  type ResolvedSecurityProfile,
  type ScimTokenSummary,
  type SecurityControlKey,
  type SecurityControlOverrides,
  type SecurityControlValue,
  type SecurityExposureWarningSeverity,
  type SecurityPreset,
  type SsoPreset,
  type SsoProtocol,
  type SsoProvider,
  type UpdateWorkspaceSecurityPolicyRequest,
  type WorkspaceSecurityPolicy,
} from '@yesson/contracts';
import { Button, Switch } from '@yesson/ui';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Globe,
  Info,
  KeyRound,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  compareClientControlStrictness,
  createDefaultWorkspaceSecurityPolicy,
  createScimToken,
  createSsoProvider,
  deleteSsoProvider,
  filterSecurityControls,
  formatPolicySourceBadge,
  getControlsForUiCategory,
  getInstanceSecurityConfig,
  getPresetAvailability,
  getSecurityProfile,
  getWorkspaceSecurityPolicy,
  LEGACY_TOGGLE_TEST_IDS,
  listScimTokens,
  listSsoProviders,
  parseSamlMetadata,
  resetSecurityProfileOverrides,
  resolveClientSecurityProfile,
  revokeScimToken,
  SECURITY_UI_CATEGORIES,
  updateInstanceSecurityConfig,
  updateSsoProvider,
  updateWorkspaceSecurityPolicy,
  type PolicySourceBadge,
  type SecurityUiCategoryId,
} from '../lib/security';

export interface SecuritySettingsPanelProps {
  workspaceId: string;
  actorId?: string | undefined;
  initialPolicy?: WorkspaceSecurityPolicy | undefined;
  onPolicyUpdated?: ((policy: WorkspaceSecurityPolicy) => void) | undefined;
  onNavigateTab?: ((tab: 'profile' | 'teamspaces') => void) | undefined;
}

const OIDC_PRESET_LABELS: Record<SsoPreset, string> = {
  google_workspace: 'Google Workspace',
  authentik: 'Authentik',
  keycloak: 'Keycloak',
  custom: 'Custom OIDC',
};

const ENUM_CONTROL_OPTIONS: Readonly<
  Partial<Record<SecurityControlKey, ReadonlyArray<{ value: string; label: string }>>>
> = {
  mfa_enforcement: [
    { value: 'optional', label: 'Optional' },
    { value: 'admins', label: 'Admins only' },
    { value: 'all', label: 'All users' },
  ],
  egress_policy_mode: [
    { value: 'ssrf_blocklist', label: 'SSRF blocklist' },
    { value: 'domain_allowlist', label: 'Domain allowlist' },
    { value: 'deny_all', label: 'Deny all outbound' },
  ],
};

const LEGACY_BOOLEAN_COLUMNS = new Set<SecurityControlKey>([
  'enforce_sso',
  'owner_break_glass_enabled',
  'disable_public_page_sharing',
  'disable_guest_invites',
  'disable_export',
  'disable_duplicate_to_other_workspaces',
]);

function formatControlValueHint(key: SecurityControlKey, value: SecurityControlValue): string {
  if (typeof value !== 'number') return String(value);
  if (key.endsWith('_seconds')) {
    if (value === 0) return '0s';
    if (value % 86_400 === 0) return `${value / 86_400}d`;
    if (value % 3_600 === 0) return `${value / 3_600}h`;
    if (value % 60 === 0) return `${value / 60}m`;
    return `${value}s`;
  }
  if (key.endsWith('_days')) return `${value}d`;
  if (key.endsWith('_per_minute')) return `${value}/min`;
  return String(value);
}

function getSourceBadgeStyles(tone: PolicySourceBadge['tone']): {
  backgroundColor: string;
  color: string;
  borderColor: string;
} {
  switch (tone) {
    case 'host':
      return {
        backgroundColor: 'var(--yesson-badge-host-bg)',
        color: 'var(--yesson-badge-host-fg)',
        borderColor: 'var(--yesson-badge-host-border)',
      };
    case 'workspace':
      return {
        backgroundColor: 'var(--yesson-badge-workspace-bg)',
        color: 'var(--yesson-badge-workspace-fg)',
        borderColor: 'var(--yesson-badge-workspace-border)',
      };
    case 'teamspace':
      return {
        backgroundColor: 'var(--yesson-badge-teamspace-bg)',
        color: 'var(--yesson-badge-teamspace-fg)',
        borderColor: 'var(--yesson-badge-teamspace-border)',
      };
    case 'preset':
    default:
      return {
        backgroundColor: 'var(--yesson-bg-subtle)',
        color: 'var(--yesson-text-muted)',
        borderColor: 'var(--yesson-border)',
      };
  }
}

function getHighestWarningSeverity(
  severities: readonly SecurityExposureWarningSeverity[],
): SecurityExposureWarningSeverity {
  if (severities.includes('critical')) return 'critical';
  if (severities.includes('warning')) return 'warning';
  return 'info';
}

function getWarningContainerStyles(severity: SecurityExposureWarningSeverity): {
  borderColor: string;
  backgroundColor: string;
  color: string;
} {
  switch (severity) {
    case 'critical':
      return {
        borderColor: 'var(--yesson-status-critical-border)',
        backgroundColor: 'var(--yesson-status-critical-bg)',
        color: 'var(--yesson-status-critical-fg)',
      };
    case 'warning':
      return {
        borderColor: 'var(--yesson-status-warn-border)',
        backgroundColor: 'var(--yesson-status-warn-bg)',
        color: 'var(--yesson-status-warn-fg)',
      };
    case 'info':
    default:
      return {
        borderColor: 'var(--yesson-status-info-border)',
        backgroundColor: 'var(--yesson-status-info-bg)',
        color: 'var(--yesson-status-info-fg)',
      };
  }
}

export function SecuritySettingsPanel({
  workspaceId,
  actorId,
  initialPolicy,
  onPolicyUpdated,
  onNavigateTab,
}: SecuritySettingsPanelProps) {
  const [policy, setPolicy] = useState<WorkspaceSecurityPolicy>(
    () => initialPolicy ?? createDefaultWorkspaceSecurityPolicy(workspaceId),
  );
  const [serverProfile, setServerProfile] = useState<ResolvedSecurityProfile | null>(null);
  const [instanceConfig, setInstanceConfig] = useState<InstanceSecurityConfigSnapshot | null>(null);
  const [providers, setProviders] = useState<SsoProvider[]>([]);
  const [scimTokens, setScimTokens] = useState<ScimTokenSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [switchingPreset, setSwitchingPreset] = useState(false);
  const [resettingPreset, setResettingPreset] = useState(false);
  const [savingControlKey, setSavingControlKey] = useState<SecurityControlKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  // Search & category filter state (default 'all' so all 5 categories are immediately visible)
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<SecurityUiCategoryId | 'all'>('all');
  const [numericDrafts, setNumericDrafts] = useState<Partial<Record<SecurityControlKey, string>>>(
    {},
  );

  const onPolicyUpdatedRef = useRef(onPolicyUpdated);
  onPolicyUpdatedRef.current = onPolicyUpdated;

  // Add SSO provider state
  const [showAddSso, setShowAddSso] = useState(false);
  const [protocol, setProtocol] = useState<SsoProtocol>('saml');
  const [ssoPreset, setSsoPreset] = useState<SsoPreset>('custom');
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

  const isLiveWorkspace = isUuidV7(workspaceId);

  const profile: ResolvedSecurityProfile = useMemo(() => {
    if (isLiveWorkspace && serverProfile) {
      return serverProfile;
    }
    return resolveClientSecurityProfile(policy);
  }, [isLiveWorkspace, serverProfile, policy]);

  const copyValue = (label: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedText(label);
    window.setTimeout(() => setCopiedText(null), 1600);
  };

  const refresh = useCallback(async () => {
    if (!isUuidV7(workspaceId)) {
      setServerProfile(null);
      setInstanceConfig(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [pol, prof, instCfg, provs, toks] = await Promise.all([
        getWorkspaceSecurityPolicy(workspaceId, actorId),
        getSecurityProfile(workspaceId, null, actorId),
        getInstanceSecurityConfig(actorId).catch(() => null),
        listSsoProviders(workspaceId, actorId),
        listScimTokens(workspaceId, actorId),
      ]);
      setPolicy(pol);
      setServerProfile(prof);
      setInstanceConfig(instCfg);
      onPolicyUpdatedRef.current?.(pol);
      setProviders(provs);
      setScimTokens(toks);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load security settings');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, actorId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const applyPolicyPatch = async (patch: UpdateWorkspaceSecurityPolicyRequest) => {
    setError(null);
    const nextOverrides: SecurityControlOverrides = patch.reset_overrides
      ? { ...(patch.control_overrides ?? {}) }
      : patch.control_overrides !== undefined
        ? { ...(policy.control_overrides ?? {}), ...patch.control_overrides }
        : { ...(policy.control_overrides ?? {}) };

    const optimistic: WorkspaceSecurityPolicy = {
      ...policy,
      ...(patch.security_preset !== undefined ? { security_preset: patch.security_preset } : {}),
      control_overrides: nextOverrides,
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

    if (!isLiveWorkspace) {
      return;
    }

    try {
      const saved = await updateWorkspaceSecurityPolicy(workspaceId, patch, actorId);
      setPolicy(saved);
      onPolicyUpdatedRef.current?.(saved);
      const freshProfile = await getSecurityProfile(workspaceId, null, actorId);
      setServerProfile(freshProfile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save security policy');
      await refresh();
    }
  };

  const handleSelectPreset = async (nextPreset: SecurityPreset) => {
    if (switchingPreset || profile.active_preset === nextPreset) return;
    const avail = getPresetAvailability(nextPreset, profile, instanceConfig);
    if (!avail.enabled) return;

    setSwitchingPreset(true);
    setError(null);
    try {
      if (!isLiveWorkspace) {
        await applyPolicyPatch({ security_preset: nextPreset });
        return;
      }

      if (nextPreset === 'local_only') {
        await updateInstanceSecurityConfig({ preset: 'local_only', local_only: true }, actorId);
        await refresh();
        return;
      }

      if (profile.local_only_active) {
        await updateInstanceSecurityConfig({ preset: nextPreset, local_only: false }, actorId);
      }

      const saved = await updateWorkspaceSecurityPolicy(
        workspaceId,
        { security_preset: nextPreset },
        actorId,
      );
      setPolicy(saved);
      onPolicyUpdatedRef.current?.(saved);
      const [freshProfile, freshInst] = await Promise.all([
        getSecurityProfile(workspaceId, null, actorId),
        getInstanceSecurityConfig(actorId).catch(() => instanceConfig),
      ]);
      setServerProfile(freshProfile);
      setInstanceConfig(freshInst);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch security preset');
    } finally {
      setSwitchingPreset(false);
    }
  };

  const handleResetToPreset = async () => {
    if (resettingPreset || profile.custom_override_count === 0) return;
    setResettingPreset(true);
    setError(null);
    try {
      if (!isLiveWorkspace) {
        const baseline = SECURITY_PRESET_BASELINES[profile.active_preset];
        await applyPolicyPatch({
          reset_overrides: true,
          control_overrides: {},
          enforce_sso: baseline.enforce_sso,
          owner_break_glass_enabled: baseline.owner_break_glass_enabled,
          disable_public_page_sharing: baseline.disable_public_page_sharing,
          disable_guest_invites: baseline.disable_guest_invites,
          disable_export: baseline.disable_export,
          disable_duplicate_to_other_workspaces: baseline.disable_duplicate_to_other_workspaces,
        });
        setNumericDrafts({});
        return;
      }

      const saved = await resetSecurityProfileOverrides(workspaceId, actorId);
      setPolicy(saved);
      onPolicyUpdatedRef.current?.(saved);
      setNumericDrafts({});
      const freshProfile = await getSecurityProfile(workspaceId, null, actorId);
      setServerProfile(freshProfile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset security overrides');
    } finally {
      setResettingPreset(false);
    }
  };

  const handleUpdateControlValue = async (
    ctrl: ResolvedSecurityControl,
    nextValue: SecurityControlValue,
  ) => {
    if (ctrl.lockedByHigherLayer) return;
    const strictnessVsPreset = compareClientControlStrictness(
      ctrl.key,
      nextValue,
      ctrl.presetValue,
    );
    if (strictnessVsPreset < 0) {
      setError(
        `Cannot loosen "${ctrl.label}" below the ${SECURITY_PRESET_METADATA[profile.active_preset].label} preset baseline. Switch to a lower preset first.`,
      );
      return;
    }

    setSavingControlKey(ctrl.key);
    try {
      const nextOverrides: Record<string, unknown> = { ...(policy.control_overrides ?? {}) };
      if (nextValue === ctrl.presetValue) {
        delete nextOverrides[ctrl.key];
      } else {
        nextOverrides[ctrl.key] = nextValue;
      }

      const patch: UpdateWorkspaceSecurityPolicyRequest = {
        reset_overrides: true,
        control_overrides: nextOverrides as SecurityControlOverrides,
      };

      if (LEGACY_BOOLEAN_COLUMNS.has(ctrl.key) && typeof nextValue === 'boolean') {
        if (ctrl.key === 'enforce_sso') patch.enforce_sso = nextValue;
        else if (ctrl.key === 'owner_break_glass_enabled')
          patch.owner_break_glass_enabled = nextValue;
        else if (ctrl.key === 'disable_public_page_sharing')
          patch.disable_public_page_sharing = nextValue;
        else if (ctrl.key === 'disable_guest_invites') patch.disable_guest_invites = nextValue;
        else if (ctrl.key === 'disable_export') patch.disable_export = nextValue;
        else if (ctrl.key === 'disable_duplicate_to_other_workspaces')
          patch.disable_duplicate_to_other_workspaces = nextValue;
      }

      await applyPolicyPatch(patch);
    } finally {
      setSavingControlKey(null);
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
              preset: ssoPreset,
              name: ssoName.trim(),
              enabled: true,
              oidc_issuer_url:
                oidcIssuerUrl.trim() ||
                (ssoPreset === 'google_workspace' ? 'https://accounts.google.com' : null),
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
  const activePresetMeta = SECURITY_PRESET_METADATA[profile.active_preset];
  const presetSourceBadge = formatPolicySourceBadge(profile.preset_source);

  const filteredControls = useMemo(
    () => filterSecurityControls(profile.controls, searchQuery, activeCategory),
    [profile.controls, searchQuery, activeCategory],
  );

  const categoryMatchCounts = useMemo(() => {
    const counts: Record<SecurityUiCategoryId | 'all', number> = {
      all: filterSecurityControls(profile.controls, searchQuery, 'all').length,
      auth_mfa_sso_scim: 0,
      network_tls_cors_ip_egress: 0,
      access_sharing_sandboxing: 0,
      crypto_signed_urls_logs: 0,
      rate_limits_audit: 0,
    };
    for (const cat of SECURITY_UI_CATEGORIES) {
      counts[cat.id] = filterSecurityControls(profile.controls, searchQuery, cat.id).length;
    }
    return counts;
  }, [profile.controls, searchQuery]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const showAuthSubPanels =
    (activeCategory === 'all' || activeCategory === 'auth_mfa_sso_scim') &&
    (normalizedQuery.length === 0 ||
      'sso saml oidc scim domain email provisioning identity provider'
        .split(' ')
        .some((term) => term.includes(normalizedQuery) || normalizedQuery.includes(term)));

  const renderControlRow = (ctrl: ResolvedSecurityControl) => {
    const def = SECURITY_CONTROL_DEFINITIONS[ctrl.key];
    const badge = formatPolicySourceBadge(ctrl.source);
    const badgeStyles = getSourceBadgeStyles(badge.tone);
    const testId = LEGACY_TOGGLE_TEST_IDS[ctrl.key] ?? `security-control-input-${ctrl.key}`;
    const isSaving = savingControlKey === ctrl.key;
    const enumOptions = ENUM_CONTROL_OPTIONS[ctrl.key];

    const isBooleanAtStrictestPresetFloor =
      typeof ctrl.effectiveValue === 'boolean' &&
      !ctrl.deviatesFromPreset &&
      ((def.tightening === 'true_stricter' && ctrl.presetValue === true) ||
        (def.tightening === 'false_stricter' && ctrl.presetValue === false));

    const isEnforceSsoMissingProvider =
      ctrl.key === 'enforce_sso' && !hasEnabledProvider && !ctrl.effectiveValue;

    const isInputDisabled =
      ctrl.lockedByHigherLayer ||
      isSaving ||
      isBooleanAtStrictestPresetFloor ||
      isEnforceSsoMissingProvider;

    return (
      <div
        key={ctrl.key}
        data-testid={`security-control-row-${ctrl.key}`}
        className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-[12px]">{ctrl.label}</span>
            <span
              data-testid={`security-control-source-${ctrl.key}`}
              className="inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium"
              style={badgeStyles}
            >
              {badge.label}
            </span>
            {ctrl.deviatesFromPreset && (
              <span
                data-testid={`security-control-override-${ctrl.key}`}
                className="inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium"
                style={{
                  borderColor: 'var(--yesson-status-warn-border)',
                  backgroundColor: 'var(--yesson-status-warn-bg)',
                  color: 'var(--yesson-status-warn-fg)',
                }}
              >
                Custom override
              </span>
            )}
            {ctrl.lockedByHigherLayer && (
              <span
                data-testid={`security-control-locked-${ctrl.key}`}
                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                  color: 'var(--yesson-text-muted)',
                }}
                title="Managed by host configuration and read-only in workspace settings"
              >
                <Lock size={10} />
                Read-only
              </span>
            )}
            {!ctrl.lockedByHigherLayer && isBooleanAtStrictestPresetFloor && (
              <span
                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px]"
                style={{
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text-muted)',
                }}
                title={`Enforced by ${activePresetMeta.label} preset floor (tightening-only)`}
              >
                Preset floor
              </span>
            )}
          </div>
          <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {ctrl.description}
            {typeof ctrl.effectiveValue === 'number' && (
              <span className="ml-1.5 font-mono text-[10px]">
                (Effective: {formatControlValueHint(ctrl.key, ctrl.effectiveValue)} · Preset:{' '}
                {formatControlValueHint(ctrl.key, ctrl.presetValue)})
              </span>
            )}
          </div>
        </div>

        <div className="shrink-0 flex items-center gap-2">
          {typeof ctrl.effectiveValue === 'boolean' ? (
            <Switch
              data-testid={testId}
              checked={ctrl.effectiveValue}
              disabled={isInputDisabled}
              onCheckedChange={(checked) => void handleUpdateControlValue(ctrl, checked)}
              ariaLabel={ctrl.label}
            />
          ) : enumOptions ? (
            <select
              data-testid={testId}
              aria-label={ctrl.label}
              value={String(ctrl.effectiveValue)}
              disabled={ctrl.lockedByHigherLayer || isSaving}
              onChange={(e) => void handleUpdateControlValue(ctrl, e.target.value)}
              className="rounded-md border bg-transparent px-2 py-1 text-[11px] outline-none disabled:opacity-60 disabled:cursor-not-allowed"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              {enumOptions.map((opt) => {
                const isLooserThanPreset =
                  compareClientControlStrictness(ctrl.key, opt.value, ctrl.presetValue) < 0;
                return (
                  <option key={opt.value} value={opt.value} disabled={isLooserThanPreset}>
                    {opt.label}
                    {isLooserThanPreset ? ' (below preset)' : ''}
                  </option>
                );
              })}
            </select>
          ) : (
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                data-testid={testId}
                aria-label={ctrl.label}
                disabled={ctrl.lockedByHigherLayer || isSaving}
                value={numericDrafts[ctrl.key] ?? String(ctrl.effectiveValue)}
                onChange={(e) =>
                  setNumericDrafts((prev) => ({ ...prev, [ctrl.key]: e.target.value }))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const parsed = Number(numericDrafts[ctrl.key] ?? ctrl.effectiveValue);
                    if (Number.isFinite(parsed)) {
                      void handleUpdateControlValue(ctrl, Math.round(parsed));
                    }
                  }
                }}
                className="w-24 rounded-md border bg-transparent px-2 py-1 font-mono text-[11px] outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
              {!ctrl.lockedByHigherLayer &&
                numericDrafts[ctrl.key] !== undefined &&
                numericDrafts[ctrl.key] !== String(ctrl.effectiveValue) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    data-testid={`security-control-apply-${ctrl.key}`}
                    disabled={isSaving}
                    onClick={() => {
                      const parsed = Number(numericDrafts[ctrl.key]);
                      if (Number.isFinite(parsed)) {
                        void handleUpdateControlValue(ctrl, Math.round(parsed)).then(() => {
                          setNumericDrafts((prev) => {
                            const next = { ...prev };
                            delete next[ctrl.key];
                            return next;
                          });
                        });
                      }
                    }}
                  >
                    Apply
                  </Button>
                )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div data-testid="security-settings-panel" className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <p className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
          Manage 5-tier security presets, tightening-only workspace policies, SAML 2.0 &amp; OIDC
          Single Sign-On, SCIM 2.0 provisioning, and host-enforced network controls.
        </p>
        <Button size="sm" variant="secondary" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          Refresh
        </Button>
      </div>

      {/* Quick pointers to Personal Account Security & Per-Teamspace Overrides */}
      {onNavigateTab && (
        <div data-testid="security-related-links" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            data-testid="security-goto-profile-btn"
            onClick={() => onNavigateTab('profile')}
            className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors yesson-hover cursor-pointer"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <User size={13} className="shrink-0 opacity-80" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-[11.5px] font-medium truncate">
                  Personal MFA, Passkeys &amp; Sessions
                </div>
                <div
                  className="text-[10.5px] truncate"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  Account → Profile
                </div>
              </div>
            </div>
            <ArrowRight
              size={12}
              className="shrink-0"
              style={{ color: 'var(--yesson-text-muted)' }}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            data-testid="security-goto-teamspaces-btn"
            onClick={() => onNavigateTab('teamspaces')}
            className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors yesson-hover cursor-pointer"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Layers size={13} className="shrink-0 opacity-80" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-[11.5px] font-medium truncate">
                  Per-Teamspace Security Overrides
                </div>
                <div
                  className="text-[10.5px] truncate"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  Admin → Teamspaces
                </div>
              </div>
            </div>
            <ArrowRight
              size={12}
              className="shrink-0"
              style={{ color: 'var(--yesson-text-muted)' }}
              aria-hidden="true"
            />
          </button>
        </div>
      )}

      {/* Live Error Banner */}
      {error && (
        <div
          data-testid="security-settings-error"
          role="alert"
          className="rounded-lg border px-3 py-2 text-[11px]"
          style={{
            borderColor: 'var(--yesson-danger)',
            color: 'var(--yesson-danger)',
          }}
        >
          {error}
        </div>
      )}

      {/* Live Misconfiguration & Exposure Warning Banner */}
      {profile.warnings.length > 0 && (
        <section
          data-testid="security-exposure-banner"
          role="status"
          aria-live="polite"
          className="rounded-lg border p-3.5 space-y-2.5"
          style={getWarningContainerStyles(
            getHighestWarningSeverity(profile.warnings.map((w) => w.severity)),
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold">
              <ShieldAlert size={15} />
              <span>Exposure &amp; Misconfiguration Warnings ({profile.warnings.length})</span>
            </div>
          </div>
          <div className="space-y-2">
            {profile.warnings.map((w) => {
              const Icon =
                w.severity === 'critical'
                  ? AlertCircle
                  : w.severity === 'warning'
                    ? AlertTriangle
                    : Info;
              return (
                <div
                  key={w.code}
                  data-testid={`security-warning-${w.code}`}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-md border px-2.5 py-2 text-[11px]"
                  style={{
                    borderColor: 'currentColor',
                    backgroundColor: 'var(--yesson-status-row-bg)',
                  }}
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <Icon size={14} className="mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-semibold">
                        <span className="uppercase text-[10px] tracking-wide mr-1.5">
                          [{w.severity}]
                        </span>
                        {w.title}
                      </div>
                      <div className="opacity-90">{w.message}</div>
                    </div>
                  </div>
                  {w.control_key && (
                    <button
                      type="button"
                      data-testid={`security-warning-locate-${w.code}`}
                      className="rounded border px-2 py-0.5 text-[10px] font-medium cursor-pointer shrink-0"
                      style={{ borderColor: 'currentColor' }}
                      onClick={() => {
                        const targetDef = SECURITY_CONTROL_DEFINITIONS[w.control_key!];
                        setActiveCategory('all');
                        setSearchQuery(targetDef.label);
                      }}
                    >
                      Inspect control
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Top-Level 5-Tier Security Preset Selector */}
      <section data-testid="security-preset-selector" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold">
              <ShieldCheck size={14} />
              <span>Security Profile Preset</span>
            </div>
            <span
              data-testid="security-active-preset-badge"
              className="inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold"
              style={getSourceBadgeStyles(presetSourceBadge.tone)}
            >
              {activePresetMeta.label} · {presetSourceBadge.label}
            </span>
            {profile.custom_override_count > 0 && (
              <span
                data-testid="security-custom-overrides-badge"
                className="inline-flex items-center rounded border px-2 py-0.5 text-[10px] font-semibold"
                style={{
                  borderColor: 'var(--yesson-status-warn-border)',
                  backgroundColor: 'var(--yesson-status-warn-bg)',
                  color: 'var(--yesson-status-warn-fg)',
                }}
              >
                Custom ({profile.custom_override_count}{' '}
                {profile.custom_override_count === 1 ? 'override' : 'overrides'} from{' '}
                {activePresetMeta.label})
              </span>
            )}
          </div>

          <Button
            size="sm"
            variant="secondary"
            data-testid="security-reset-preset-btn"
            disabled={profile.custom_override_count === 0 || resettingPreset}
            onClick={() => void handleResetToPreset()}
          >
            <RotateCcw size={12} className={resettingPreset ? 'animate-spin' : ''} />
            Reset to {activePresetMeta.label}
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          {SECURITY_PRESET_LIST.map((presetId) => {
            const meta = SECURITY_PRESET_METADATA[presetId];
            const isActive = profile.active_preset === presetId;
            const availability = getPresetAvailability(presetId, profile, instanceConfig);
            const isDisabled = !availability.enabled || switchingPreset;

            return (
              <button
                key={presetId}
                type="button"
                data-testid={`security-preset-card-${presetId}`}
                aria-pressed={isActive}
                disabled={isDisabled}
                onClick={() => void handleSelectPreset(presetId)}
                className={`text-left rounded-lg border p-2.5 space-y-1 transition-colors ${
                  isDisabled ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer yesson-hover'
                }`}
                style={{
                  borderColor: isActive ? 'var(--yesson-accent)' : 'var(--yesson-border)',
                  backgroundColor: isActive ? 'var(--yesson-accent-subtle)' : 'transparent',
                }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-semibold text-[12px]">{meta.label}</span>
                  {isActive ? (
                    <Check size={13} style={{ color: 'var(--yesson-accent)' }} />
                  ) : !availability.enabled ? (
                    <Lock size={12} style={{ color: 'var(--yesson-text-muted)' }} />
                  ) : null}
                </div>
                <p
                  className="text-[10px] leading-snug line-clamp-3"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {meta.description}
                </p>
                {!availability.enabled && availability.reason && (
                  <p
                    data-testid={
                      presetId === 'local_only'
                        ? 'security-preset-local-only-reason'
                        : `security-preset-disabled-reason-${presetId}`
                    }
                    className="text-[10px] font-medium pt-1"
                    style={{ color: 'var(--yesson-status-warn-fg)' }}
                  >
                    {availability.reason}
                  </p>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Search & Category Filter Toolbar */}
      <section data-testid="security-controls-toolbar" className="space-y-2.5">
        <div className="relative flex items-center">
          <Search
            size={13}
            className="absolute left-2.5 pointer-events-none"
            style={{ color: 'var(--yesson-text-muted)' }}
          />
          <input
            type="text"
            data-testid="security-controls-search"
            aria-label="Search security controls"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search controls, MFA, SSO, TLS, CORS, IP, egress, signed URLs, rate limits, audit..."
            className="w-full rounded-md border bg-transparent pl-8 pr-8 py-1.5 text-[12px] outline-none focus:border-[#2383e2]"
            style={{ borderColor: 'var(--yesson-border)' }}
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              data-testid="security-controls-search-clear"
              aria-label="Clear security search"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 rounded p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X size={13} />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="security-category-tab-all"
            aria-pressed={activeCategory === 'all'}
            onClick={() => setActiveCategory('all')}
            className="rounded-md border px-2.5 py-1 text-[11px] font-medium cursor-pointer"
            style={{
              borderColor:
                activeCategory === 'all' ? 'var(--yesson-accent)' : 'var(--yesson-border)',
              backgroundColor:
                activeCategory === 'all' ? 'var(--yesson-accent-subtle)' : 'transparent',
              color: activeCategory === 'all' ? 'var(--yesson-accent)' : 'inherit',
            }}
          >
            All ({categoryMatchCounts.all})
          </button>
          {SECURITY_UI_CATEGORIES.map((cat) => {
            const isSelected = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                data-testid={`security-category-tab-${cat.id}`}
                aria-pressed={isSelected}
                onClick={() => setActiveCategory(cat.id)}
                className="rounded-md border px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                style={{
                  borderColor: isSelected ? 'var(--yesson-accent)' : 'var(--yesson-border)',
                  backgroundColor: isSelected ? 'var(--yesson-accent-subtle)' : 'transparent',
                  color: isSelected ? 'var(--yesson-accent)' : 'inherit',
                }}
              >
                {cat.shortLabel} ({categoryMatchCounts[cat.id]})
              </button>
            );
          })}
        </div>
      </section>

      {/* Categorized Security Controls */}
      {filteredControls.length === 0 && !showAuthSubPanels ? (
        <div
          data-testid="security-controls-empty"
          className="rounded-lg border p-6 text-center text-[12px]"
          style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-text-muted)' }}
        >
          No security controls match &ldquo;{searchQuery}&rdquo;.
        </div>
      ) : (
        <div className="space-y-5">
          {SECURITY_UI_CATEGORIES.map((cat) => {
            if (activeCategory !== 'all' && activeCategory !== cat.id) return null;
            const catKeys = getControlsForUiCategory(cat.id);
            const visibleControls = catKeys
              .map((key) => filteredControls.find((c) => c.key === key))
              .filter((c): c is ResolvedSecurityControl => Boolean(c));

            const includeAuthSubPanelsHere = cat.id === 'auth_mfa_sso_scim' && showAuthSubPanels;
            if (visibleControls.length === 0 && !includeAuthSubPanelsHere) return null;

            return (
              <section
                key={cat.id}
                data-testid={`security-category-section-${cat.id}`}
                className="space-y-2.5"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold">
                    <Shield size={14} />
                    <span>{cat.label}</span>
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    {cat.description}
                  </p>
                </div>

                {cat.hostManagedNote && (
                  <div
                    data-testid={`security-category-host-note-${cat.id}`}
                    className="flex items-center gap-2 rounded-md border px-3 py-2 text-[11px]"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg-subtle)',
                      color: 'var(--yesson-text-muted)',
                    }}
                  >
                    <Lock size={12} className="shrink-0" />
                    <span>{cat.hostManagedNote}</span>
                  </div>
                )}

                {visibleControls.length > 0 && (
                  <div
                    className="divide-y divide-[var(--yesson-border)] rounded-lg border"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    {visibleControls.map((ctrl) => renderControlRow(ctrl))}
                  </div>
                )}

                {/* Embedded Auth/SSO/SCIM/Domain management panels inside Auth category */}
                {includeAuthSubPanelsHere && (
                  <div className="space-y-4 pt-1">
                    {/* Allowed Email Domains */}
                    <div className="space-y-2">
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
                          <div
                            className="text-[11px]"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            No allowed email domains configured yet. Users signing up with a
                            matching domain automatically join this workspace as members.
                          </div>
                        ) : (
                          <div
                            className="divide-y divide-[var(--yesson-border)] rounded-md border"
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
                    </div>

                    {/* SAML 2.0 & Generic OIDC SSO */}
                    <div className="space-y-2">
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
                              className="rounded-md border px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                              style={
                                protocol === 'saml'
                                  ? {
                                      borderColor: 'var(--yesson-accent)',
                                      backgroundColor: 'var(--yesson-accent-subtle)',
                                      color: 'var(--yesson-accent)',
                                    }
                                  : { borderColor: 'var(--yesson-border)' }
                              }
                              onClick={() => {
                                setProtocol('saml');
                                setSsoPreset('custom');
                              }}
                            >
                              SAML 2.0
                            </button>
                            <button
                              type="button"
                              data-testid="sso-protocol-oidc"
                              className="rounded-md border px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                              style={
                                protocol === 'oidc'
                                  ? {
                                      borderColor: 'var(--yesson-accent)',
                                      backgroundColor: 'var(--yesson-accent-subtle)',
                                      color: 'var(--yesson-accent)',
                                    }
                                  : { borderColor: 'var(--yesson-border)' }
                              }
                              onClick={() => setProtocol('oidc')}
                            >
                              Generic OIDC
                            </button>
                            {protocol === 'oidc' && (
                              <select
                                data-testid="sso-oidc-preset"
                                value={ssoPreset}
                                onChange={(e) => {
                                  const nextPreset = e.target.value as SsoPreset;
                                  setSsoPreset(nextPreset);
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
                            placeholder={
                              protocol === 'saml'
                                ? 'Okta / Authentik SAML'
                                : 'Keycloak / Google OIDC'
                            }
                            className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-[12px] outline-none"
                            style={{ borderColor: 'var(--yesson-border)' }}
                          />

                          {protocol === 'saml' ? (
                            <div className="space-y-2">
                              <div className="flex items-center justify-between">
                                <label className="text-[11px] font-medium">
                                  IdP Metadata XML (optional)
                                </label>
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
                                    {prov.protocol === 'saml'
                                      ? 'SAML 2.0'
                                      : OIDC_PRESET_LABELS[prov.preset]}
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
                                      setProviders((prev) =>
                                        prev.map((p) => (p.id === prov.id ? updated : p)),
                                      );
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
                                      <span className="truncate font-mono">
                                        ACS URL: {prov.sp_acs_url}
                                      </span>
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
                                        onClick={() =>
                                          copyValue(`meta-${prov.id}`, prov.sp_metadata_url)
                                        }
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
                                      onClick={() =>
                                        copyValue(`cb-${prov.id}`, prov.oidc_callback_url)
                                      }
                                    >
                                      {copiedText === `cb-${prov.id}` ? (
                                        <Check size={10} />
                                      ) : (
                                        <Copy size={10} />
                                      )}
                                      Copy
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* SCIM 2.0 Provisioning */}
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5 text-[12px] font-semibold">
                        <KeyRound size={14} />
                        <span>SCIM 2.0 Provisioning</span>
                      </div>
                      <div
                        className="rounded-lg border p-3.5 space-y-3"
                        style={{ borderColor: 'var(--yesson-border)' }}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span
                            className="font-mono truncate"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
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
                            <div className="font-semibold">
                              Copy your SCIM Bearer token now (shown once):
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <code className="truncate font-mono">{revealedScimToken}</code>
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 rounded border px-2 py-0.5 yesson-hover cursor-pointer shrink-0"
                                style={{ borderColor: 'var(--yesson-border)' }}
                                onClick={() => copyValue('scim-token', revealedScimToken)}
                              >
                                {copiedText === 'scim-token' ? (
                                  <Check size={11} />
                                ) : (
                                  <Copy size={11} />
                                )}
                                Copy
                              </button>
                            </div>
                          </div>
                        )}

                        {scimTokens.length > 0 && (
                          <div
                            className="divide-y divide-[var(--yesson-border)] rounded-md border"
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
                                  <div
                                    className="text-[10px]"
                                    style={{ color: 'var(--yesson-text-muted)' }}
                                  >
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
                                      const revoked = await revokeScimToken(
                                        workspaceId,
                                        tok.id,
                                        actorId,
                                      );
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
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
