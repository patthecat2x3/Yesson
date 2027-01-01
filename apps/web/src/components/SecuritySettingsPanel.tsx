import {
  isUuidV7,
  SECURITY_CONTROL_DEFINITIONS,
  SECURITY_CONTROL_KEYS,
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
import {
  AdvancedDisclosure,
  Badge,
  Button,
  Callout,
  HelpTip,
  Input,
  Popover,
  Select,
  SettingRow,
  SettingSection,
  Switch,
} from '@yesson/ui';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Globe,
  HelpCircle,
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
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatDateTime } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';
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
  getSecurityPresetMeasures,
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
  isLocalOnlyMode?: boolean | undefined;
  isConnectedToServer?: boolean | undefined;
  onConnectServer?: (() => void) | undefined;
}

const OIDC_PRESET_LABELS: Record<SsoPreset, string> = {
  google_workspace: 'Google Workspace',
  authentik: 'Authentik',
  keycloak: 'Keycloak',
  custom: 'Custom OIDC',
};

const ENUM_CONTROL_OPTIONS: Readonly<
  Partial<Record<SecurityControlKey, ReadonlyArray<{ value: string; label: MessageKey }>>>
> = {
  mfa_enforcement: [
    { value: 'optional', label: 'security.optional' },
    { value: 'admins', label: 'security.adminsOnly' },
    { value: 'all', label: 'security.allUsers' },
  ],
  egress_policy_mode: [
    { value: 'ssrf_blocklist', label: 'security.blockUnsafePrivateAddresses' },
    { value: 'domain_allowlist', label: 'security.approvedDomainsOnly' },
    { value: 'deny_all', label: 'security.blockAllOutboundRequests' },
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

/** Keys surfaced directly in the calm simple layer so everyday admins don't need to dig. */
const SIMPLE_LAYER_KEYS = new Set<SecurityControlKey>([
  'mfa_enforcement',
  'enforce_sso',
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
  isLocalOnlyMode = false,
  isConnectedToServer,
  onConnectServer,
}: SecuritySettingsPanelProps) {
  const { formatPrefs, t, tSource } = useI18n();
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

  // Preset `?` popup state
  const [presetHelpOpen, setPresetHelpOpen] = useState(false);
  const [showCompareLevels, setShowCompareLevels] = useState(false);
  const presetHelpAnchorRef = useRef<HTMLButtonElement | null>(null);
  const presetHelpPopoverId = useId();

  // Collapsible Advanced 31-control matrix state
  const [advancedOpen, setAdvancedOpen] = useState(false);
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

  const isLiveWorkspace =
    isConnectedToServer !== undefined
      ? isConnectedToServer && isUuidV7(workspaceId)
      : !isLocalOnlyMode && isUuidV7(workspaceId);
  const isReadOnlyLocalMode = isLocalOnlyMode && !isLiveWorkspace;

  const sourceProfile: ResolvedSecurityProfile = useMemo(() => {
    if (isReadOnlyLocalMode) {
      return resolveClientSecurityProfile({
        ...createDefaultWorkspaceSecurityPolicy(workspaceId),
        security_preset: 'local_only',
      });
    }
    if (isLiveWorkspace && serverProfile) {
      return serverProfile;
    }
    return resolveClientSecurityProfile(policy);
  }, [isReadOnlyLocalMode, isLiveWorkspace, serverProfile, policy, workspaceId]);

  const profile = useMemo<ResolvedSecurityProfile>(
    () => ({
      ...sourceProfile,
      controls: Object.fromEntries(
        Object.entries(sourceProfile.controls).map(([key, ctrl]) => [
          key,
          { ...ctrl, label: tSource(ctrl.label), description: tSource(ctrl.description) },
        ]),
      ),
      warnings: sourceProfile.warnings.map((w) => ({
        ...w,
        title: tSource(w.title),
        message: tSource(w.message),
      })),
    }),
    [sourceProfile, tSource],
  );

  const copyValue = (label: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedText(label);
    window.setTimeout(() => setCopiedText(null), 1600);
  };

  const refresh = useCallback(async () => {
    if (!isLiveWorkspace) {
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
      setError(err instanceof Error ? err.message : t('security.failedToLoadSecuritySettings'));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, actorId, isLiveWorkspace, t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const applyPolicyPatch = async (patch: UpdateWorkspaceSecurityPolicyRequest) => {
    if (isReadOnlyLocalMode) return;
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
      setError(err instanceof Error ? err.message : t('security.failedToSaveSecurityPolicy'));
      await refresh();
    }
  };

  const handleSelectPreset = async (nextPreset: SecurityPreset) => {
    if (isReadOnlyLocalMode || switchingPreset || profile.active_preset === nextPreset) return;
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
      setError(err instanceof Error ? err.message : t('security.failedToSwitchProtectionLevel'));
    } finally {
      setSwitchingPreset(false);
    }
  };

  const handleResetToPreset = async () => {
    if (isReadOnlyLocalMode || resettingPreset || profile.custom_override_count === 0) return;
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
      setError(err instanceof Error ? err.message : t('security.failedToResetSecurityOverrides'));
    } finally {
      setResettingPreset(false);
    }
  };

  const handleUpdateControlValue = async (
    ctrl: ResolvedSecurityControl,
    nextValue: SecurityControlValue,
  ) => {
    if (isReadOnlyLocalMode || ctrl.lockedByHigherLayer) return;
    const strictnessVsPreset = compareClientControlStrictness(
      ctrl.key,
      nextValue,
      ctrl.presetValue,
    );
    if (strictnessVsPreset < 0) {
      setError(
        t('security.cannotRelaxLabelBelowTheLabel2', {
          label: ctrl.label,
          label2: tSource(SECURITY_PRESET_METADATA[profile.active_preset].label),
        }),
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
      setError(err instanceof Error ? err.message : t('security.invalidSamlMetadataXml'));
    }
  };

  const handleCreateSso = async () => {
    if (!ssoName.trim()) {
      setError(t('security.ssoProviderNameIsRequired'));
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
      setError(err instanceof Error ? err.message : t('security.failedToCreateSsoProvider'));
    } finally {
      setSubmittingSso(false);
    }
  };

  const handleCreateScimToken = async () => {
    if (!scimTokenName.trim()) {
      setError(t('security.scimTokenNameIsRequired'));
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
      setError(err instanceof Error ? err.message : t('security.failedToCreateScimToken'));
    } finally {
      setSubmittingScim(false);
    }
  };

  const handleAddDomain = async () => {
    const cleaned = domainInput.trim().toLowerCase().replace(/^@/, '');
    if (!cleaned || !cleaned.includes('.')) {
      setError(t('security.enterAValidEmailDomainE'));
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
  const activePresetLabel = tSource(SECURITY_PRESET_METADATA[profile.active_preset].label);
  const activePresetMeasures = getSecurityPresetMeasures(profile.active_preset);
  const presetSourceBadge = formatPolicySourceBadge(profile.preset_source);
  const localOnlyAvailability = getPresetAvailability('local_only', profile, instanceConfig);

  const presetSelectOptions = useMemo(
    () =>
      SECURITY_PRESET_LIST.map((presetId) => {
        const measures = getSecurityPresetMeasures(presetId);
        const availability = getPresetAvailability(presetId, profile, instanceConfig);
        return {
          value: presetId,
          label: tSource(measures.dropdownLabel),
          description:
            tSource(availability.enabled ? measures.tagline : (availability.reason ?? '')) ||
            undefined,
          disabled: !availability.enabled || switchingPreset,
        };
      }),
    [profile, instanceConfig, switchingPreset, tSource],
  );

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

  const isBooleanControlLockedByPreset = (ctrl: ResolvedSecurityControl): boolean => {
    const def = SECURITY_CONTROL_DEFINITIONS[ctrl.key];
    return (
      typeof ctrl.effectiveValue === 'boolean' &&
      !ctrl.deviatesFromPreset &&
      ((def.tightening === 'true_stricter' && ctrl.presetValue === true) ||
        (def.tightening === 'false_stricter' && ctrl.presetValue === false))
    );
  };

  const renderSimpleControlSwitch = (
    key: SecurityControlKey,
    label: string,
    description: string,
  ) => {
    const ctrl = profile.controls[key];
    if (!ctrl || typeof ctrl.effectiveValue !== 'boolean') return null;
    const testId = LEGACY_TOGGLE_TEST_IDS[key] ?? `security-simple-${key}`;
    const isSaving = savingControlKey === key;
    const lockedByPreset = isBooleanControlLockedByPreset(ctrl);
    const missingProvider = key === 'enforce_sso' && !hasEnabledProvider && !ctrl.effectiveValue;
    const disabled =
      isReadOnlyLocalMode ||
      ctrl.lockedByHigherLayer ||
      isSaving ||
      lockedByPreset ||
      missingProvider;

    return (
      <SettingRow
        key={key}
        title={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span>{label}</span>
            {ctrl.deviatesFromPreset && <Badge variant="warn">{t('common.custom')}</Badge>}
            {lockedByPreset && !ctrl.lockedByHigherLayer && (
              <Badge variant="neutral">
                {t('security.includedInLabel', { label: activePresetLabel })}
              </Badge>
            )}
          </span>
        }
        description={description}
        control={
          <Switch
            data-testid={testId}
            checked={ctrl.effectiveValue}
            disabled={disabled}
            onCheckedChange={(checked) => void handleUpdateControlValue(ctrl, checked)}
            ariaLabel={label}
          />
        }
      />
    );
  };

  const renderAdvancedControlRow = (ctrl: ResolvedSecurityControl) => {
    const badge = formatPolicySourceBadge(ctrl.source);
    const badgeStyles = getSourceBadgeStyles(badge.tone);
    const testId = SIMPLE_LAYER_KEYS.has(ctrl.key)
      ? `security-control-input-${ctrl.key}`
      : (LEGACY_TOGGLE_TEST_IDS[ctrl.key] ?? `security-control-input-${ctrl.key}`);
    const isSaving = savingControlKey === ctrl.key;
    const enumOptions = ENUM_CONTROL_OPTIONS[ctrl.key];
    const isBooleanAtStrictestPresetFloor = isBooleanControlLockedByPreset(ctrl);
    const isEnforceSsoMissingProvider =
      ctrl.key === 'enforce_sso' && !hasEnabledProvider && !ctrl.effectiveValue;

    const isInputDisabled =
      isReadOnlyLocalMode ||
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
              {tSource(badge.label)}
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
                {t('security.customOverride')}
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
              >
                <Lock size={10} />
                {t('common.readOnly')}
              </span>
            )}
            {!ctrl.lockedByHigherLayer && isBooleanAtStrictestPresetFloor && (
              <span
                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px]"
                style={{
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text-muted)',
                }}
              >
                {t('security.includedInLabel', { label: activePresetLabel })}
              </span>
            )}
          </div>
          <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {ctrl.description}
            {typeof ctrl.effectiveValue === 'number' && (
              <span className="ml-1.5 font-mono text-[10px]">
                {t('security.activeKeyDefaultKey2', {
                  key: formatControlValueHint(ctrl.key, ctrl.effectiveValue),
                  key2: formatControlValueHint(ctrl.key, ctrl.presetValue),
                })}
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
            <Select
              data-testid={testId}
              ariaLabel={ctrl.label}
              value={String(ctrl.effectiveValue)}
              disabled={isReadOnlyLocalMode || ctrl.lockedByHigherLayer || isSaving}
              onValueChange={(val) => void handleUpdateControlValue(ctrl, val)}
              className="h-7 min-w-[140px] text-[11px]"
              options={enumOptions.map((opt) => {
                const isLooserThanPreset =
                  compareClientControlStrictness(ctrl.key, opt.value, ctrl.presetValue) < 0;
                return {
                  value: opt.value,
                  label: `${t(opt.label)}${isLooserThanPreset ? t('security.belowLevel') : ''}`,
                  disabled: isLooserThanPreset,
                };
              })}
            />
          ) : (
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                data-testid={testId}
                aria-label={ctrl.label}
                disabled={isReadOnlyLocalMode || ctrl.lockedByHigherLayer || isSaving}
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
              {!isReadOnlyLocalMode &&
                !ctrl.lockedByHigherLayer &&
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
                    {t('security.apply')}
                  </Button>
                )}
            </div>
          )}
        </div>
      </div>
    );
  };

  const mfaCtrl = profile.controls['mfa_enforcement'];

  return (
    <div data-testid="security-settings-panel" className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <p className="text-xs leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('security.chooseAProtectionLevelAndManage')}
          </p>
          <HelpTip
            content={t('security.stricterRulesSetByYourServer')}
            side="bottom"
            ariaLabel={t('security.aboutSecurityPolicyPriority')}
          />
        </div>
        {!isReadOnlyLocalMode && (
          <Button size="sm" variant="secondary" onClick={() => void refresh()} disabled={loading}>
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            {t('common.refresh')}
          </Button>
        )}
      </div>

      {/* Local-Only Mode Notice */}
      {isReadOnlyLocalMode && (
        <Callout
          variant="info"
          title={t('security.workingInLocalOnlyMode')}
          data-testid="security-local-only-notice"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{t('security.yourNotesStayOnThisDevice')}</span>
            {onConnectServer && (
              <Button size="sm" variant="secondary" onClick={onConnectServer}>
                {t('common.connectServer')}
              </Button>
            )}
          </div>
        </Callout>
      )}

      {/* Quick pointers to Personal Account Security & Per-Teamspace Overrides */}
      {onNavigateTab && !isReadOnlyLocalMode && (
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
                  {t('security.personal2faPasskeysAndSessions')}
                </div>
                <div
                  className="text-[10.5px] truncate"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('security.accountProfile')}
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
                  {t('security.perTeamspaceAccessRules')}
                </div>
                <div
                  className="text-[10.5px] truncate"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('security.adminTeamspaces')}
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
        <Callout variant="critical" data-testid="security-settings-error">
          {error}
        </Callout>
      )}

      {/* Protection Level Dropdown + `?` Measures Popup */}
      <SettingSection
        data-testid="security-preset-selector"
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{t('security.protectionLevel')}</span>
            <span
              data-testid="security-active-preset-badge"
              className="inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold"
              style={getSourceBadgeStyles(isReadOnlyLocalMode ? 'preset' : presetSourceBadge.tone)}
            >
              {activePresetLabel} ·{' '}
              {isReadOnlyLocalMode ? t('security.thisDevice') : tSource(presetSourceBadge.label)}
            </span>
            {profile.custom_override_count > 0 && !isReadOnlyLocalMode && (
              <span
                data-testid="security-custom-overrides-badge"
                className="inline-flex items-center rounded border px-2 py-0.5 text-[10px] font-semibold"
                style={{
                  borderColor: 'var(--yesson-status-warn-border)',
                  backgroundColor: 'var(--yesson-status-warn-bg)',
                  color: 'var(--yesson-status-warn-fg)',
                }}
              >
                {t('security.customCountCount', {
                  count: profile.custom_override_count,
                  label: activePresetLabel,
                })}
              </span>
            )}
          </span>
        }
        action={
          !isReadOnlyLocalMode ? (
            <Button
              size="sm"
              variant="secondary"
              data-testid="security-reset-preset-btn"
              disabled={profile.custom_override_count === 0 || resettingPreset}
              onClick={() => void handleResetToPreset()}
            >
              <RotateCcw size={12} className={resettingPreset ? 'animate-spin' : ''} />
              {t('security.resetToLabel', { label: activePresetLabel })}
            </Button>
          ) : undefined
        }
      >
        <SettingRow
          title={t('security.securityPreset')}
          description={tSource(activePresetMeasures.tagline)}
          control={
            <div className="flex items-center gap-1.5">
              <Select
                data-testid="security-preset-select"
                ariaLabel={t('security.securityProtectionLevel')}
                size="md"
                value={profile.active_preset}
                disabled={isReadOnlyLocalMode || switchingPreset}
                onValueChange={(val) => void handleSelectPreset(val as SecurityPreset)}
                className="min-w-[200px]"
                options={presetSelectOptions}
              />
              <button
                ref={presetHelpAnchorRef}
                type="button"
                data-testid="security-preset-help-btn"
                aria-label={t('security.viewIncludedSecurityMeasures')}
                aria-haspopup="dialog"
                aria-expanded={presetHelpOpen}
                aria-controls={presetHelpOpen ? presetHelpPopoverId : undefined}
                onClick={() => {
                  setPresetHelpOpen((prev) => !prev);
                  setShowCompareLevels(false);
                }}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--yesson-radius-sm,6px)] border transition-colors yesson-hover cursor-pointer"
                style={{
                  borderColor: 'var(--yesson-control-border, var(--yesson-border))',
                  color: presetHelpOpen ? 'var(--yesson-text)' : 'var(--yesson-text-muted)',
                  backgroundColor: presetHelpOpen ? 'var(--yesson-bg-hover)' : 'transparent',
                }}
              >
                <HelpCircle size={15} />
              </button>
            </div>
          }
        >
          {!isReadOnlyLocalMode &&
            !localOnlyAvailability.enabled &&
            localOnlyAvailability.reason && (
              <p
                data-testid="security-preset-local-only-reason"
                className="text-[11px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('security.localOnlyOptionDisabledReason', {
                  reason: tSource(localOnlyAvailability.reason),
                })}
              </p>
            )}
        </SettingRow>
      </SettingSection>

      {/* `?` Popover showing exact included measures for the selected preset (+ optional comparison) */}
      {presetHelpOpen && (
        <Popover
          id={presetHelpPopoverId}
          open={presetHelpOpen}
          onOpenChange={setPresetHelpOpen}
          anchorRef={presetHelpAnchorRef}
          side="bottom"
          align="end"
          sideOffset={6}
          data-testid="security-preset-help-popover"
          ariaLabel={t('security.labelSecurityMeasures', {
            label: tSource(activePresetMeasures.label),
          })}
          className="w-[340px] max-w-[calc(100vw-24px)] p-3.5 space-y-2.5 text-xs overflow-y-auto"
        >
          <div className="space-y-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold">
                {tSource(activePresetMeasures.dropdownLabel)}
              </span>
              <Badge variant="neutral">{t('security.includedMeasures')}</Badge>
            </div>
            <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('security.bestForRecommendedFor', {
                recommendedFor: tSource(activePresetMeasures.recommendedFor),
              })}
            </div>
          </div>

          <ul className="space-y-1.5">
            {activePresetMeasures.measures.map((item) => (
              <li key={item} className="flex items-start gap-2 text-[11.5px] leading-snug">
                <Check
                  size={12}
                  className="mt-0.5 shrink-0"
                  style={{ color: 'var(--yesson-status-ok-fg)' }}
                />
                <span>{tSource(item)}</span>
              </li>
            ))}
          </ul>

          <div
            className="border-t pt-2"
            style={{ borderColor: 'var(--yesson-border-subtle, var(--yesson-border))' }}
          >
            <button
              type="button"
              data-testid="security-preset-compare-btn"
              onClick={() => setShowCompareLevels((prev) => !prev)}
              className="text-[11px] font-medium cursor-pointer hover:underline"
              style={{ color: 'var(--yesson-accent)' }}
            >
              {showCompareLevels
                ? t('security.hideLevelComparison')
                : t('security.compareAll5Levels')}
            </button>

            {showCompareLevels && (
              <div
                data-testid="security-preset-compare-list"
                className="mt-2 space-y-2 border-t pt-2"
                style={{ borderColor: 'var(--yesson-border-subtle, var(--yesson-border))' }}
              >
                {SECURITY_PRESET_LIST.map((presetId) => {
                  const m = getSecurityPresetMeasures(presetId);
                  const isCurrent = presetId === profile.active_preset;
                  return (
                    <div key={presetId} className="space-y-0.5 text-[11px]">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <span>{tSource(m.dropdownLabel)}</span>
                        {isCurrent && <Badge variant="accent">{t('security.current')}</Badge>}
                      </div>
                      <div style={{ color: 'var(--yesson-text-muted)' }}>{tSource(m.tagline)}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Popover>
      )}

      {/* Live Misconfiguration & Exposure Warning Banner */}
      {!isReadOnlyLocalMode && profile.warnings.length > 0 && (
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
              <span>{t('security.securityNoticesCount', { count: profile.warnings.length })}</span>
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
                          [{t(`security.severity.${w.severity}`)}]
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
                        setAdvancedOpen(true);
                        setActiveCategory('all');
                        setSearchQuery(tSource(targetDef.label));
                      }}
                    >
                      {t('security.inspectControl')}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Calm Simple Default Layer: Everyday Sharing & Access */}
      {!isReadOnlyLocalMode && (
        <SettingSection
          title={t('security.sharingAndAccess')}
          description={t('security.commonWorkspaceRulesForTwoFactor')}
        >
          {mfaCtrl && (
            <SettingRow
              title={
                <span className="inline-flex items-center gap-1.5">
                  <span>{t('security.twoFactorAuthentication2fa')}</span>
                  <HelpTip
                    content={t('security.requiresMembersToConfirmSignIn')}
                    ariaLabel={t('security.aboutTwoFactorAuthentication')}
                  />
                </span>
              }
              description={t('security.chooseWhoMustVerifySignIn')}
              control={
                <Select
                  data-testid="security-simple-mfa"
                  ariaLabel={t('security.twoFactorAuthenticationRequirement')}
                  size="md"
                  value={String(mfaCtrl.effectiveValue)}
                  disabled={mfaCtrl.lockedByHigherLayer || savingControlKey === 'mfa_enforcement'}
                  onValueChange={(val) => void handleUpdateControlValue(mfaCtrl, val)}
                  className="min-w-[155px]"
                  options={(ENUM_CONTROL_OPTIONS.mfa_enforcement ?? []).map((opt) => {
                    const isLooser =
                      compareClientControlStrictness(
                        'mfa_enforcement',
                        opt.value,
                        mfaCtrl.presetValue,
                      ) < 0;
                    return {
                      value: opt.value,
                      label: `${t(opt.label)}${isLooser ? t('security.belowLevel') : ''}`,
                      disabled: isLooser,
                    };
                  })}
                />
              }
            />
          )}
          {renderSimpleControlSwitch(
            'disable_public_page_sharing',
            t('security.disablePublicWebLinks'),
            t('security.preventMembersFromPublishingPagesTo'),
          )}
          {renderSimpleControlSwitch(
            'disable_guest_invites',
            t('security.disableExternalGuestInvites'),
            t('security.blockInvitingOutsideCollaboratorsByEmail'),
          )}
          {renderSimpleControlSwitch(
            'disable_export',
            t('security.disableWorkspaceAndPageExports'),
            t('security.preventDownloadingMarkdownHtmlCsvOr'),
          )}
          {renderSimpleControlSwitch(
            'disable_duplicate_to_other_workspaces',
            t('security.disableCopyingToOtherWorkspaces'),
            t('security.keepPagesAndDatabasesInsideThis'),
          )}
        </SettingSection>
      )}

      {/* Sign-in, Domains, SSO & SCIM */}
      {!isReadOnlyLocalMode && (
        <SettingSection
          title={t('security.signInAndSingleSignOn')}
          description={t('security.connectYourTeamIdentityProviderOr')}
          action={
            <Button
              size="sm"
              variant="secondary"
              data-testid="security-add-sso-btn"
              onClick={() => setShowAddSso((v) => !v)}
            >
              <Plus size={12} />
              {showAddSso ? t('common.cancel') : t('security.addSsoProvider')}
            </Button>
          }
        >
          {renderSimpleControlSwitch(
            'enforce_sso',
            t('security.requireSingleSignOnSso'),
            hasEnabledProvider
              ? t('security.membersMustSignInThroughAn')
              : t('security.addAndEnableAnSsoProvider'),
          )}

          {showAddSso && (
            <div className="py-3">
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
                    OIDC
                  </button>
                  {protocol === 'oidc' && (
                    <Select
                      data-testid="sso-oidc-preset"
                      ariaLabel={t('security.oidcProviderPreset')}
                      value={ssoPreset}
                      onValueChange={(val) => {
                        const nextPreset = val as SsoPreset;
                        setSsoPreset(nextPreset);
                        if (nextPreset === 'google_workspace' && !oidcIssuerUrl) {
                          setOidcIssuerUrl('https://accounts.google.com');
                        }
                      }}
                      className="h-7 min-w-[160px] text-[11px]"
                      options={Object.entries(OIDC_PRESET_LABELS).map(([k, label]) => ({
                        value: k,
                        label: tSource(label),
                      }))}
                    />
                  )}
                </div>

                <Input
                  type="text"
                  data-testid="sso-provider-name-input"
                  value={ssoName}
                  onChange={(e) => setSsoName(e.target.value)}
                  placeholder={
                    protocol === 'saml' ? 'Okta / Authentik SAML' : 'Keycloak / Google OIDC'
                  }
                />

                {protocol === 'saml' ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-medium">
                        {t('security.identityProviderMetadataXmlOptional')}
                      </label>
                      <Button
                        size="sm"
                        variant="secondary"
                        data-testid="sso-parse-metadata-btn"
                        onClick={() => void handleParseSamlXml()}
                      >
                        {t('security.parseXml')}
                      </Button>
                    </div>
                    <textarea
                      rows={3}
                      data-testid="sso-saml-metadata-input"
                      value={samlMetadataXml}
                      onChange={(e) => setSamlMetadataXml(e.target.value)}
                      placeholder={t('security.pasteEntityDescriptorMetadataXml')}
                      className="w-full rounded-md border bg-transparent px-2.5 py-1.5 font-mono text-[11px] outline-none"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    />
                    <Input
                      type="text"
                      data-testid="sso-saml-entity-id-input"
                      value={samlEntityId}
                      onChange={(e) => setSamlEntityId(e.target.value)}
                      placeholder={t('security.entityIdEGHttpsIdp')}
                    />
                    <Input
                      type="url"
                      data-testid="sso-saml-sso-url-input"
                      value={samlSsoUrl}
                      onChange={(e) => setSamlSsoUrl(e.target.value)}
                      placeholder={t('security.singleSignOnUrl')}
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
                    <Input
                      type="url"
                      data-testid="sso-oidc-issuer-input"
                      value={oidcIssuerUrl}
                      onChange={(e) => setOidcIssuerUrl(e.target.value)}
                      placeholder={t('security.issuerUrlEGHttpsAccounts')}
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Input
                        type="text"
                        data-testid="sso-oidc-client-id-input"
                        value={oidcClientId}
                        onChange={(e) => setOidcClientId(e.target.value)}
                        placeholder={t('security.clientId')}
                      />
                      <Input
                        type="password"
                        data-testid="sso-oidc-client-secret-input"
                        value={oidcClientSecret}
                        onChange={(e) => setOidcClientSecret(e.target.value)}
                        placeholder={t('security.clientSecretOptionalForPkce')}
                      />
                    </div>
                    <Input
                      type="text"
                      value={oidcScopes}
                      onChange={(e) => setOidcScopes(e.target.value)}
                      placeholder="openid email profile"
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
                    {t('security.saveProvider')}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {providers.length > 0 && (
            <div className="py-3 space-y-2">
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
                      <Badge variant="neutral">
                        {prov.protocol === 'saml'
                          ? 'SAML 2.0'
                          : tSource(OIDC_PRESET_LABELS[prov.preset])}
                      </Badge>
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
                        ariaLabel={t('security.enableName', { name: prov.name })}
                      />
                      <button
                        type="button"
                        className="rounded p-1 opacity-70 hover:opacity-100 yesson-hover cursor-pointer"
                        aria-label={t('security.deleteName', { name: prov.name })}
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
                            {t('security.acsUrlSpAcsUrl', { sp_acs_url: prov.sp_acs_url })}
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
                            {t('common.copy')}
                          </button>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono">
                            {t('security.spMetadataSpMetadataUrl', {
                              sp_metadata_url: prov.sp_metadata_url,
                            })}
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
                            {t('common.copy')}
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono">
                          {t('security.callbackUrlOidcCallbackUrl', {
                            oidc_callback_url: prov.oidc_callback_url,
                          })}
                        </span>
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] yesson-hover cursor-pointer"
                          style={{ borderColor: 'var(--yesson-border)' }}
                          onClick={() => copyValue(`cb-${prov.id}`, prov.oidc_callback_url)}
                        >
                          {copiedText === `cb-${prov.id}` ? (
                            <Check size={10} />
                          ) : (
                            <Copy size={10} />
                          )}
                          {t('common.copy')}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Allowed Email Domains */}
          <SettingRow
            title={
              <span className="inline-flex items-center gap-1.5">
                <Globe size={13} className="opacity-70" />
                <span>{t('security.allowedEmailDomains')}</span>
              </span>
            }
            description={t('security.peopleSigningUpWithAMatching')}
            align="start"
          >
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="text"
                  data-testid="security-domain-input"
                  value={domainInput}
                  onChange={(e) => setDomainInput(e.target.value)}
                  placeholder="acme.com"
                  className="flex-1 min-w-[160px]"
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
                    ariaLabel={t('security.enableDomainAutoJoin')}
                  />
                  {t('security.autoJoin')}
                </label>
                <Button
                  size="md"
                  variant="secondary"
                  data-testid="security-domain-add-btn"
                  onClick={() => void handleAddDomain()}
                >
                  <Plus size={12} />
                  {t('security.addDomain')}
                </Button>
              </div>

              {policy.allowed_email_domains.length > 0 && (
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
                        <Badge variant="neutral">
                          {d.auto_join ? t('security.autoJoin') : t('security.verifiedDomain')}
                        </Badge>
                      </div>
                      <button
                        type="button"
                        className="rounded p-1 opacity-70 hover:opacity-100 yesson-hover cursor-pointer"
                        aria-label={t('security.removeDomain', { domain: d.domain })}
                        onClick={() => void handleRemoveDomain(d.domain)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </SettingRow>
        </SettingSection>
      )}

      {/* Collapsible Directory Sync (SCIM) */}
      {!isReadOnlyLocalMode && (
        <AdvancedDisclosure
          label={t('security.directorySyncScim')}
          description={t('security.automatedUserProvisioningFromOktaEntra')}
          count={scimTokens.length > 0 ? scimTokens.length : undefined}
          data-testid="security-scim-disclosure"
        >
          <div
            className="rounded-lg border p-3.5 space-y-3"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span
                className="flex items-center gap-1.5 font-mono truncate"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <KeyRound size={12} className="shrink-0" />
                {scimBaseUrl}
              </span>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] yesson-hover cursor-pointer shrink-0"
                style={{ borderColor: 'var(--yesson-border)' }}
                onClick={() => copyValue('scim-url', scimBaseUrl)}
              >
                {copiedText === 'scim-url' ? <Check size={11} /> : <Copy size={11} />}
                {t('security.copyUrl')}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <Input
                type="text"
                data-testid="scim-token-name-input"
                value={scimTokenName}
                onChange={(e) => setScimTokenName(e.target.value)}
                placeholder={t('security.tokenLabelEGOktaScim')}
                className="flex-1"
              />
              <Button
                size="md"
                variant="primary"
                data-testid="scim-token-create-btn"
                disabled={submittingScim}
                onClick={() => void handleCreateScimToken()}
              >
                {t('security.generateToken')}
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
                <div className="font-semibold">{t('security.copyYourScimBearerTokenNow')}</div>
                <div className="flex items-center justify-between gap-2">
                  <code className="truncate font-mono">{revealedScimToken}</code>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded border px-2 py-0.5 yesson-hover cursor-pointer shrink-0"
                    style={{ borderColor: 'var(--yesson-border)' }}
                    onClick={() => copyValue('scim-token', revealedScimToken)}
                  >
                    {copiedText === 'scim-token' ? <Check size={11} /> : <Copy size={11} />}
                    {t('common.copy')}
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
                      <div className="text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        {tok.revoked_at
                          ? t('security.revoked')
                          : tok.last_used_at
                            ? t('security.lastUsedLastUsedAt', {
                                last_used_at: formatDateTime(tok.last_used_at, formatPrefs, 'full'),
                              })
                            : t('security.neverUsed')}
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
                        {t('common.revoke')}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </AdvancedDisclosure>
      )}

      {/* Collapsible Full 31-Control Granular Security Matrix */}
      <AdvancedDisclosure
        label={t('security.advancedSecurityControls')}
        description={t('security.networkTlsCorsSessionsRateLimits')}
        count={SECURITY_CONTROL_KEYS.length}
        open={advancedOpen}
        onOpenChange={setAdvancedOpen}
        data-testid="security-advanced-controls"
      >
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
              aria-label={t('security.searchSecurityControls')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('security.searchControls2faSsoTlsCors')}
              className="w-full rounded-md border bg-transparent pl-8 pr-8 py-1.5 text-[12px] outline-none focus:border-[#2383e2]"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                data-testid="security-controls-search-clear"
                aria-label={t('security.clearSecuritySearch')}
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
              {t('security.allAll', { all: categoryMatchCounts.all })}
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
                  {tSource(cat.shortLabel)} ({categoryMatchCounts[cat.id]})
                </button>
              );
            })}
          </div>
        </section>

        {/* Categorized Security Controls */}
        {filteredControls.length === 0 ? (
          <div
            data-testid="security-controls-empty"
            className="rounded-lg border p-6 text-center text-[12px]"
            style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-text-muted)' }}
          >
            {t('security.noSecurityControlsMatchSearchQuery', { searchQuery })}
          </div>
        ) : (
          <div className="space-y-4">
            {SECURITY_UI_CATEGORIES.map((cat) => {
              if (activeCategory !== 'all' && activeCategory !== cat.id) return null;
              const catKeys = getControlsForUiCategory(cat.id);
              const visibleControls = catKeys
                .map((key) => filteredControls.find((c) => c.key === key))
                .filter((c): c is ResolvedSecurityControl => Boolean(c));

              if (visibleControls.length === 0) return null;

              return (
                <section
                  key={cat.id}
                  data-testid={`security-category-section-${cat.id}`}
                  className="space-y-2"
                >
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold">
                    <Shield size={13} className="opacity-75" />
                    <span>{tSource(cat.label)}</span>
                    <HelpTip
                      content={tSource(cat.description)}
                      ariaLabel={t('security.aboutLabel', { label: tSource(cat.label) })}
                    />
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
                      <span>{tSource(cat.hostManagedNote)}</span>
                    </div>
                  )}

                  <div
                    className="divide-y divide-[var(--yesson-border)] rounded-lg border"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    {visibleControls.map((ctrl) => renderAdvancedControlRow(ctrl))}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </AdvancedDisclosure>
    </div>
  );
}
