import {
  isUuidV7,
  SECURITY_CONTROL_DEFINITIONS,
  SECURITY_CONTROL_KEYS,
  SECURITY_PRESET_BASELINES,
  SECURITY_PRESET_METADATA,
  SECURITY_PRESET_NETWORK_RANK,
  type CreateScimTokenResponse,
  type CreateSsoProviderRequest,
  type EffectiveSecurityPolicy,
  type InstanceSecurityConfigSnapshot,
  type ParseSamlMetadataResponse,
  type ResolvedSecurityControl,
  type ResolvedSecurityProfile,
  type ScimTokenListResponse,
  type ScimTokenSummary,
  type SecurityControlCategory,
  type SecurityControlDefinition,
  type SecurityControlKey,
  type SecurityControlOverrides,
  type SecurityControlValue,
  type SecurityExposureWarning,
  type SecurityPolicySource,
  type SecurityPreset,
  type SecurityToggleKey,
  type SsoDiscoverRequest,
  type SsoDiscoverResponse,
  type SsoInitiateResponse,
  type SsoProvider,
  type SsoProviderListResponse,
  type TeamspaceSecurityPolicy,
  type UpdateInstanceSecurityConfigRequest,
  type UpdateSsoProviderRequest,
  type UpdateWorkspaceSecurityPolicyRequest,
  type WorkspaceSecurityPolicy,
} from '@yesson/contracts';
import { apiFetch } from './api-fetch';
import { getApiBaseUrl } from './server-config';

export type SecurityUiCategoryId =
  | 'auth_mfa_sso_scim'
  | 'network_tls_cors_ip_egress'
  | 'access_sharing_sandboxing'
  | 'crypto_signed_urls_logs'
  | 'rate_limits_audit';

export interface SecurityUiCategoryDefinition {
  id: SecurityUiCategoryId;
  label: string;
  shortLabel: string;
  description: string;
  contractCategories: readonly SecurityControlCategory[];
  hostManagedNote?: string;
}

export interface SecurityPresetMeasures {
  label: string;
  dropdownLabel: string;
  tagline: string;
  recommendedFor: string;
  measures: readonly string[];
}

export const SECURITY_PRESET_MEASURES: Readonly<Record<SecurityPreset, SecurityPresetMeasures>> = {
  local_only: {
    label: 'Local-only',
    dropdownLabel: 'Local-only',
    tagline: 'Accessible only on this device with no network access.',
    recommendedFor: 'Personal notes on one computer',
    measures: [
      'Stays on this computer — external network connections are blocked',
      'Public web links and external remote APIs are turned off',
      'No cloud sync or remote sign-in required',
    ],
  },
  low: {
    label: 'Low',
    dropdownLabel: 'Low',
    tagline: 'Relaxed sign-in and sharing for a trusted private network.',
    recommendedFor: 'Home network or trusted small group',
    measures: [
      'Account sign-in required with long stay-signed-in sessions (14d idle)',
      'Two-factor authentication (2FA) is optional',
      'Public page links, external guests, and exports are allowed',
      'Basic protection against unsafe outbound web requests',
    ],
  },
  medium: {
    label: 'Medium',
    dropdownLabel: 'Medium (Recommended)',
    tagline: 'Balanced everyday security for self-hosted teams.',
    recommendedFor: 'Most self-hosted teams and personal servers',
    measures: [
      'Encrypted HTTPS connections and strict browser request protection',
      'Two-factor authentication (2FA) required for workspace admins',
      'Sessions expire after 7 days of inactivity (30 days max)',
      'Short-lived download links for uploaded files (15 minutes)',
      'Public links, guests, and exports stay available unless turned off',
    ],
  },
  high: {
    label: 'High',
    dropdownLabel: 'High',
    tagline: 'Strict access controls for sensitive organizations.',
    recommendedFor: 'Companies and sensitive team workspaces',
    measures: [
      'Two-factor authentication (2FA) required for every member',
      'Shorter sessions (24 hours idle, 7 days max)',
      'Public web links and external guest invites are disabled',
      'Outbound connections restricted to approved domains only',
      'Isolated file hosting, verified email domains, and extended audit history',
    ],
  },
  extreme: {
    label: 'Extreme',
    dropdownLabel: 'Extreme',
    tagline: 'Maximum lockdown for regulated environments.',
    recommendedFor: 'Regulated or high-security deployments',
    measures: [
      'Two-factor authentication (2FA) required for everyone; 4-hour idle timeout',
      'Public links, guests, exports, and cross-workspace copies are disabled',
      'All outbound network requests are blocked by default',
      'External APIs and custom HTML embeds are turned off',
      'Strictest rate limits and immutable long-term audit logs',
    ],
  },
};

export function getSecurityPresetMeasures(preset: SecurityPreset): SecurityPresetMeasures {
  return SECURITY_PRESET_MEASURES[preset];
}

export const SECURITY_UI_CATEGORIES: readonly SecurityUiCategoryDefinition[] = [
  {
    id: 'auth_mfa_sso_scim',
    label: 'Auth, MFA, SSO & SCIM',
    shortLabel: 'Auth & SSO',
    description:
      'Authentication requirements, MFA enforcement, session lifetimes, verified email domains, SAML 2.0 / OIDC SSO, and SCIM 2.0 provisioning.',
    contractCategories: ['auth_mfa_sso', 'session_ttls'],
  },
  {
    id: 'network_tls_cors_ip_egress',
    label: 'Network, TLS, CORS, IP & Egress',
    shortLabel: 'Network & Egress',
    description:
      'Loopback transport guard, HTTPS/TLS & HSTS, CORS allowlists, CSRF double-submit protection, IP CIDR allowlists, outbound SSRF egress, and external API/MCP surfaces.',
    contractCategories: ['network_egress'],
    hostManagedNote:
      'Network, TLS, CORS, IP, and egress controls are host-scoped and read-only in workspace settings when enforced by Host Config or instance environment.',
  },
  {
    id: 'access_sharing_sandboxing',
    label: 'Access, Sharing & Sandboxing',
    shortLabel: 'Access & Sharing',
    description:
      'Public page sharing, guest invitations, workspace exports, cross-workspace duplication, custom HTML sandboxes, and upload magic-byte verification.',
    contractCategories: ['sharing_sandboxing'],
  },
  {
    id: 'crypto_signed_urls_logs',
    label: 'Crypto, Signed URLs & Log Hygiene',
    shortLabel: 'Crypto & Logs',
    description:
      'Isolated usercontent origin, HMAC-signed blob URL lifetimes, and dedicated encryption keyring enforcement.',
    contractCategories: ['crypto_signed_urls'],
  },
  {
    id: 'rate_limits_audit',
    label: 'Rate Limits & Audit',
    shortLabel: 'Limits & Audit',
    description:
      'Public API and authentication rate limits, minimum audit retention windows, and immutable append-only audit logging.',
    contractCategories: ['rate_limits_audit'],
  },
] as const;

export const LEGACY_TOGGLE_TEST_IDS: Readonly<Partial<Record<SecurityControlKey, string>>> = {
  enforce_sso: 'security-toggle-enforce-sso',
  owner_break_glass_enabled: 'security-toggle-owner-break-glass',
  disable_public_page_sharing: 'security-toggle-disable-public-sharing',
  disable_guest_invites: 'security-toggle-disable-guest-invites',
  disable_export: 'security-toggle-disable-export',
  disable_duplicate_to_other_workspaces: 'security-toggle-disable-duplicate-other-workspaces',
};

export interface PolicySourceBadge {
  label: 'Host Config' | 'Preset' | 'Workspace' | 'Teamspace';
  tone: 'host' | 'preset' | 'workspace' | 'teamspace';
}

export function formatPolicySourceBadge(source: SecurityPolicySource): PolicySourceBadge {
  switch (source) {
    case 'instance_config':
    case 'instance_env':
      return { label: 'Host Config', tone: 'host' };
    case 'workspace':
      return { label: 'Workspace', tone: 'workspace' };
    case 'teamspace':
      return { label: 'Teamspace', tone: 'teamspace' };
    case 'preset':
    case 'default':
    default:
      return { label: 'Preset', tone: 'preset' };
  }
}

export function getUiCategoryForControl(
  def: Pick<SecurityControlDefinition, 'category'>,
): SecurityUiCategoryId {
  const match = SECURITY_UI_CATEGORIES.find((cat) => cat.contractCategories.includes(def.category));
  return match ? match.id : 'auth_mfa_sso_scim';
}

export function getControlsForUiCategory(
  categoryId: SecurityUiCategoryId,
): readonly SecurityControlKey[] {
  const cat = SECURITY_UI_CATEGORIES.find((c) => c.id === categoryId);
  if (!cat) return [];
  return SECURITY_CONTROL_KEYS.filter((key) =>
    cat.contractCategories.includes(SECURITY_CONTROL_DEFINITIONS[key].category),
  );
}

export interface PresetAvailability {
  enabled: boolean;
  reason: string | null;
}

export function getLocalOnlyAvailability(
  profile: ResolvedSecurityProfile,
  instanceConfig: InstanceSecurityConfigSnapshot | null,
): PresetAvailability {
  if (profile.is_remote_session || instanceConfig?.is_remote_session) {
    return {
      enabled: false,
      reason:
        'Unavailable from a remote session — Local-only requires a direct loopback connection (127.0.0.1 / ::1).',
    };
  }
  if (instanceConfig && !instanceConfig.host_bound_loopback) {
    return {
      enabled: false,
      reason:
        'Unavailable while server HOST is bound to a non-loopback network interface. Bind HOST to 127.0.0.1 or ::1 first.',
    };
  }
  if (
    !profile.local_only_active &&
    (instanceConfig?.preset_locked_by_file ||
      instanceConfig?.preset_locked_by_env ||
      profile.preset_locked_by_host)
  ) {
    return {
      enabled: false,
      reason:
        'Locked by Host Config — update the host policy file or environment variables to enable Local-only.',
    };
  }
  if (!instanceConfig && !profile.local_only_active && isUuidV7(profile.workspace_id)) {
    return {
      enabled: false,
      reason:
        'Requires instance owner privileges and host loopback binding to enable Local-only mode.',
    };
  }
  return { enabled: true, reason: null };
}

export function getPresetAvailability(
  preset: SecurityPreset,
  profile: ResolvedSecurityProfile,
  instanceConfig: InstanceSecurityConfigSnapshot | null,
): PresetAvailability {
  if (preset === 'local_only') {
    return getLocalOnlyAvailability(profile, instanceConfig);
  }

  if (profile.local_only_active) {
    if (instanceConfig?.preset_locked_by_file || instanceConfig?.preset_locked_by_env) {
      return {
        enabled: false,
        reason: 'Local-only mode is locked by Host Config policy file or environment.',
      };
    }
    if (!instanceConfig && isUuidV7(profile.workspace_id)) {
      return {
        enabled: false,
        reason: 'Requires instance owner privileges to switch out of Local-only mode.',
      };
    }
    return { enabled: true, reason: null };
  }

  if (profile.preset_locked_by_host) {
    const hostFloor =
      instanceConfig &&
      (instanceConfig.preset_locked_by_file || instanceConfig.preset_locked_by_env)
        ? instanceConfig.active_preset
        : profile.preset_source === 'instance_config' || profile.preset_source === 'instance_env'
          ? profile.active_preset
          : null;
    if (
      hostFloor &&
      hostFloor !== 'local_only' &&
      SECURITY_PRESET_NETWORK_RANK[preset] < SECURITY_PRESET_NETWORK_RANK[hostFloor]
    ) {
      return {
        enabled: false,
        reason: `Cannot loosen below Host Config floor (${SECURITY_PRESET_METADATA[hostFloor].label}).`,
      };
    }
  }

  return { enabled: true, reason: null };
}

export function filterSecurityControls(
  controls: Readonly<Record<string, ResolvedSecurityControl>>,
  query: string,
  categoryId: SecurityUiCategoryId | 'all' = 'all',
): ResolvedSecurityControl[] {
  const normalized = query.trim().toLowerCase();
  const result: ResolvedSecurityControl[] = [];

  for (const key of SECURITY_CONTROL_KEYS) {
    const ctrl = controls[key];
    if (!ctrl) continue;
    const uiCategory = getUiCategoryForControl(ctrl);
    if (categoryId !== 'all' && uiCategory !== categoryId) continue;

    if (normalized.length > 0) {
      const catMeta = SECURITY_UI_CATEGORIES.find((c) => c.id === uiCategory);
      const badge = formatPolicySourceBadge(ctrl.source);
      const haystack = [
        ctrl.key,
        ctrl.label,
        ctrl.description,
        catMeta?.label ?? '',
        badge.label,
        ctrl.lockedByHigherLayer ? 'host locked read-only' : '',
        String(ctrl.effectiveValue),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(normalized)) continue;
    }

    result.push(ctrl);
  }

  return result;
}

export function compareClientControlStrictness(
  key: SecurityControlKey,
  candidate: SecurityControlValue,
  current: SecurityControlValue,
): -1 | 0 | 1 {
  if (candidate === current) return 0;
  const def = SECURITY_CONTROL_DEFINITIONS[key];
  switch (def.tightening) {
    case 'true_stricter':
      return candidate === true ? 1 : -1;
    case 'false_stricter':
      return candidate === false ? 1 : -1;
    case 'lower_stricter':
      return Number(candidate) < Number(current) ? 1 : -1;
    case 'higher_stricter':
      return Number(candidate) > Number(current) ? 1 : -1;
    case 'enum_rank': {
      const ranks = def.enumRank ?? {};
      const a = ranks[String(candidate)] ?? 0;
      const b = ranks[String(current)] ?? 0;
      return a > b ? 1 : a < b ? -1 : 0;
    }
  }
}

export function resolveClientSecurityProfile(
  workspacePolicy: WorkspaceSecurityPolicy,
  options: {
    teamspaceId?: string | null;
    teamspacePolicy?: TeamspaceSecurityPolicy | null;
    isRemoteSession?: boolean;
  } = {},
): ResolvedSecurityProfile {
  const activePreset: SecurityPreset = workspacePolicy.security_preset ?? 'medium';
  const localOnlyActive = activePreset === 'local_only';
  const baseline = SECURITY_PRESET_BASELINES[activePreset];
  const presetSource: SecurityPolicySource = workspacePolicy.security_preset
    ? 'workspace'
    : 'default';

  const mergedOverrides: SecurityControlOverrides = {
    ...(workspacePolicy.control_overrides ?? {}),
  };
  if (workspacePolicy.enforce_sso) mergedOverrides.enforce_sso = true;
  if (!workspacePolicy.owner_break_glass_enabled) mergedOverrides.owner_break_glass_enabled = false;
  if (workspacePolicy.disable_public_page_sharing)
    mergedOverrides.disable_public_page_sharing = true;
  if (workspacePolicy.disable_guest_invites) mergedOverrides.disable_guest_invites = true;
  if (workspacePolicy.disable_export) mergedOverrides.disable_export = true;
  if (workspacePolicy.disable_duplicate_to_other_workspaces) {
    mergedOverrides.disable_duplicate_to_other_workspaces = true;
  }

  const controls: Record<string, ResolvedSecurityControl> = {};
  let customOverrideCount = 0;

  for (const key of SECURITY_CONTROL_KEYS) {
    const def = SECURITY_CONTROL_DEFINITIONS[key];
    const presetValue = baseline[key] as SecurityControlValue;
    let effectiveValue: SecurityControlValue = presetValue;
    let source: SecurityPolicySource =
      def.scope === 'instance'
        ? 'instance_config'
        : presetSource === 'default'
          ? 'default'
          : 'preset';

    const wsVal = mergedOverrides[key] as SecurityControlValue | undefined;
    if (def.scope !== 'instance' && wsVal !== undefined) {
      if (compareClientControlStrictness(key, wsVal, effectiveValue) > 0) {
        effectiveValue = wsVal;
        source = 'workspace';
      }
    }

    if (options.teamspacePolicy && def.scope === 'teamspace') {
      const tsRaw = (options.teamspacePolicy as Record<string, boolean | null | undefined>)[key];
      if (
        typeof tsRaw === 'boolean' &&
        compareClientControlStrictness(key, tsRaw, effectiveValue) > 0
      ) {
        effectiveValue = tsRaw;
        source = 'teamspace';
      }
    }

    const lockedByHigherLayer = def.scope === 'instance';
    const lockedBySource: SecurityPolicySource | null = lockedByHigherLayer ? source : null;
    const deviatesFromPreset = effectiveValue !== presetValue;
    if (deviatesFromPreset) {
      customOverrideCount += 1;
    }

    controls[key] = {
      key,
      category: def.category,
      label: def.label,
      description: def.description,
      scope: def.scope,
      effectiveValue,
      presetValue,
      source,
      lockedByHigherLayer,
      lockedBySource,
      deviatesFromPreset,
    };
  }

  const warnings: SecurityExposureWarning[] = [];
  const isRemote = options.isRemoteSession ?? false;

  if (!localOnlyActive && controls['mfa_enforcement']?.effectiveValue === 'optional') {
    warnings.push({
      code: 'mfa_disabled_for_admins',
      severity: 'warning',
      category: 'auth_mfa_sso',
      title: 'MFA is not enforced for workspace administrators',
      message:
        'Set MFA enforcement to at least "admins" (Medium preset or higher) to protect administrative accounts.',
      control_key: 'mfa_enforcement',
    });
  }
  if (
    !localOnlyActive &&
    Number(controls['session_idle_ttl_seconds']?.effectiveValue ?? 0) > 7 * 24 * 60 * 60
  ) {
    warnings.push({
      code: 'long_session_ttl',
      severity: 'warning',
      category: 'session_ttls',
      title: 'Long session idle timeout configured',
      message:
        'Session idle timeout exceeds 7 days. Shorter idle timeouts reduce stolen-session exposure.',
      control_key: 'session_idle_ttl_seconds',
    });
  }
  if (!localOnlyActive && isRemote) {
    warnings.push({
      code: 'local_only_remote_toggle_blocked',
      severity: 'info',
      category: 'network_egress',
      title: 'Local-only preset unavailable from remote session',
      message:
        'Switching to Local-only mode is forbidden over remote connections or non-loopback host bindings.',
      control_key: 'local_only_loopback_enforced',
    });
  }

  return {
    workspace_id: workspacePolicy.workspace_id,
    teamspace_id: options.teamspaceId ?? null,
    active_preset: activePreset,
    preset_source: presetSource,
    preset_locked_by_host: false,
    local_only_active: localOnlyActive,
    is_remote_session: isRemote,
    custom_override_count: customOverrideCount,
    controls,
    warnings,
  };
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { message?: string };
      if (typeof data.message === 'string' && data.message.trim().length > 0) {
        message = data.message;
      }
    } catch {
      // ignore non-JSON body
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

function actorHeaders(actorId?: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (actorId) {
    headers['x-actor-id'] = actorId;
  }
  return headers;
}

export function createDefaultWorkspaceSecurityPolicy(workspaceId: string): WorkspaceSecurityPolicy {
  const now = new Date().toISOString();
  return {
    id: workspaceId,
    workspace_id: workspaceId,
    security_preset: 'medium',
    control_overrides: {},
    enforce_sso: false,
    owner_break_glass_enabled: true,
    allowed_email_domains: [],
    disable_public_page_sharing: false,
    disable_guest_invites: false,
    disable_export: false,
    disable_duplicate_to_other_workspaces: false,
    updated_by: null,
    created_at: now,
    updated_at: now,
  };
}

export function resolveClientEffectiveSecurityPolicy(
  workspacePolicy: WorkspaceSecurityPolicy,
  teamspaceId: string | null = null,
  teamspacePolicy?: TeamspaceSecurityPolicy | null,
): EffectiveSecurityPolicy {
  const resolveFlag = (
    key: SecurityToggleKey,
  ): { enabled: boolean; source: SecurityPolicySource } => {
    if (workspacePolicy[key]) {
      return { enabled: true, source: 'workspace' };
    }
    if (teamspacePolicy?.[key] === true) {
      return { enabled: true, source: 'teamspace' };
    }
    return { enabled: false, source: 'default' };
  };

  const pub = resolveFlag('disable_public_page_sharing');
  const guest = resolveFlag('disable_guest_invites');
  const exp = resolveFlag('disable_export');
  const dup = resolveFlag('disable_duplicate_to_other_workspaces');

  return {
    workspace_id: workspacePolicy.workspace_id,
    teamspace_id: teamspaceId,
    enforce_sso: workspacePolicy.enforce_sso,
    owner_break_glass_enabled: workspacePolicy.owner_break_glass_enabled,
    disable_public_page_sharing: pub.enabled,
    disable_guest_invites: guest.enabled,
    disable_export: exp.enabled,
    disable_duplicate_to_other_workspaces: dup.enabled,
    sources: {
      disable_public_page_sharing: pub.source,
      disable_guest_invites: guest.source,
      disable_export: exp.source,
      disable_duplicate_to_other_workspaces: dup.source,
    },
  };
}

export async function getWorkspaceSecurityPolicy(
  workspaceId: string,
  actorId?: string,
): Promise<WorkspaceSecurityPolicy> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/security/policy`, {
    credentials: 'include',
    headers: actorHeaders(actorId),
  });
  return parseJsonOrThrow<WorkspaceSecurityPolicy>(res);
}

export async function updateWorkspaceSecurityPolicy(
  workspaceId: string,
  patch: UpdateWorkspaceSecurityPolicyRequest,
  actorId?: string,
): Promise<WorkspaceSecurityPolicy> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/security/policy`, {
    method: 'PUT',
    credentials: 'include',
    headers: actorHeaders(actorId),
    body: JSON.stringify(patch),
  });
  return parseJsonOrThrow<WorkspaceSecurityPolicy>(res);
}

export async function getEffectiveSecurityPolicy(
  workspaceId: string,
  teamspaceId?: string | null,
  actorId?: string,
): Promise<EffectiveSecurityPolicy> {
  const qs = teamspaceId ? `?teamspace_id=${encodeURIComponent(teamspaceId)}` : '';
  const res = await apiFetch(
    `${getApiBaseUrl()}/workspaces/${workspaceId}/security/effective-policy${qs}`,
    {
      credentials: 'include',
      headers: actorHeaders(actorId),
    },
  );
  return parseJsonOrThrow<EffectiveSecurityPolicy>(res);
}

export async function listSsoProviders(
  workspaceId: string,
  actorId?: string,
): Promise<SsoProvider[]> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/sso/providers`, {
    credentials: 'include',
    headers: actorHeaders(actorId),
  });
  const data = await parseJsonOrThrow<SsoProviderListResponse>(res);
  return data.results;
}

export async function createSsoProvider(
  workspaceId: string,
  input: CreateSsoProviderRequest,
  actorId?: string,
): Promise<SsoProvider> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/sso/providers`, {
    method: 'POST',
    credentials: 'include',
    headers: actorHeaders(actorId),
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<SsoProvider>(res);
}

export async function updateSsoProvider(
  workspaceId: string,
  providerId: string,
  patch: UpdateSsoProviderRequest,
  actorId?: string,
): Promise<SsoProvider> {
  const res = await apiFetch(
    `${getApiBaseUrl()}/workspaces/${workspaceId}/sso/providers/${providerId}`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: actorHeaders(actorId),
      body: JSON.stringify(patch),
    },
  );
  return parseJsonOrThrow<SsoProvider>(res);
}

export async function deleteSsoProvider(
  workspaceId: string,
  providerId: string,
  actorId?: string,
): Promise<void> {
  const res = await apiFetch(
    `${getApiBaseUrl()}/workspaces/${workspaceId}/sso/providers/${providerId}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers: actorHeaders(actorId),
    },
  );
  await parseJsonOrThrow<{ deleted: true }>(res);
}

export async function parseSamlMetadata(
  workspaceId: string,
  metadataXml: string,
  actorId?: string,
): Promise<ParseSamlMetadataResponse> {
  const res = await apiFetch(
    `${getApiBaseUrl()}/workspaces/${workspaceId}/sso/saml/parse-metadata`,
    {
      method: 'POST',
      credentials: 'include',
      headers: actorHeaders(actorId),
      body: JSON.stringify({ metadata_xml: metadataXml }),
    },
  );
  return parseJsonOrThrow<ParseSamlMetadataResponse>(res);
}

export async function listScimTokens(
  workspaceId: string,
  actorId?: string,
): Promise<ScimTokenSummary[]> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/scim/tokens`, {
    credentials: 'include',
    headers: actorHeaders(actorId),
  });
  const data = await parseJsonOrThrow<ScimTokenListResponse>(res);
  return data.results;
}

export async function createScimToken(
  workspaceId: string,
  name: string,
  actorId?: string,
): Promise<CreateScimTokenResponse> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/scim/tokens`, {
    method: 'POST',
    credentials: 'include',
    headers: actorHeaders(actorId),
    body: JSON.stringify({ name }),
  });
  return parseJsonOrThrow<CreateScimTokenResponse>(res);
}

export async function revokeScimToken(
  workspaceId: string,
  tokenId: string,
  actorId?: string,
): Promise<ScimTokenSummary> {
  const res = await apiFetch(
    `${getApiBaseUrl()}/workspaces/${workspaceId}/scim/tokens/${tokenId}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers: actorHeaders(actorId),
    },
  );
  return parseJsonOrThrow<ScimTokenSummary>(res);
}

export async function updateTeamspaceSecurityPolicy(
  workspaceId: string,
  teamspaceId: string,
  securityPolicy: TeamspaceSecurityPolicy,
  actorId?: string,
): Promise<void> {
  const res = await apiFetch(`${getApiBaseUrl()}/teamspaces/${teamspaceId}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: actorHeaders(actorId),
    body: JSON.stringify({
      workspace_id: workspaceId,
      security_policy: securityPolicy,
    }),
  });
  await parseJsonOrThrow<unknown>(res);
}

export async function discoverSso(input: SsoDiscoverRequest): Promise<SsoDiscoverResponse> {
  const res = await apiFetch(`${getApiBaseUrl()}/auth/sso/discover`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<SsoDiscoverResponse>(res);
}

export async function initiateSso(
  providerId: string,
  redirectTo?: string,
): Promise<SsoInitiateResponse> {
  const res = await apiFetch(`${getApiBaseUrl()}/auth/sso/${providerId}/initiate`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(redirectTo ? { redirect_to: redirectTo } : {}),
  });
  return parseJsonOrThrow<SsoInitiateResponse>(res);
}

export async function getSecurityProfile(
  workspaceId: string,
  teamspaceId?: string | null,
  actorId?: string,
): Promise<ResolvedSecurityProfile> {
  const qs = teamspaceId ? `?teamspace_id=${encodeURIComponent(teamspaceId)}` : '';
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/security/profile${qs}`, {
    credentials: 'include',
    headers: actorHeaders(actorId),
  });
  return parseJsonOrThrow<ResolvedSecurityProfile>(res);
}

export async function resetSecurityProfileOverrides(
  workspaceId: string,
  actorId?: string,
): Promise<WorkspaceSecurityPolicy> {
  const res = await apiFetch(
    `${getApiBaseUrl()}/workspaces/${workspaceId}/security/profile/reset`,
    {
      method: 'POST',
      credentials: 'include',
      headers: actorHeaders(actorId),
      body: JSON.stringify({}),
    },
  );
  return parseJsonOrThrow<WorkspaceSecurityPolicy>(res);
}

export async function getInstanceSecurityConfig(
  actorId?: string,
): Promise<InstanceSecurityConfigSnapshot | null> {
  const res = await apiFetch(`${getApiBaseUrl()}/security/instance-config`, {
    credentials: 'include',
    headers: actorHeaders(actorId),
  });
  if (res.status === 403 || res.status === 404 || res.status === 503) {
    return null;
  }
  return parseJsonOrThrow<InstanceSecurityConfigSnapshot>(res);
}

export async function updateInstanceSecurityConfig(
  patch: UpdateInstanceSecurityConfigRequest,
  actorId?: string,
): Promise<InstanceSecurityConfigSnapshot> {
  const res = await apiFetch(`${getApiBaseUrl()}/security/instance-config`, {
    method: 'PUT',
    credentials: 'include',
    headers: actorHeaders(actorId),
    body: JSON.stringify(patch),
  });
  return parseJsonOrThrow<InstanceSecurityConfigSnapshot>(res);
}
