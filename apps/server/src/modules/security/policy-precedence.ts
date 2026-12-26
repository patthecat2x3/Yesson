import {
  SECURITY_CONTROL_DEFINITIONS,
  SECURITY_CONTROL_KEYS,
  SECURITY_PRESET_BASELINES,
  SECURITY_PRESET_NETWORK_RANK,
  type ResolvedSecurityControl,
  type SecurityControlKey,
  type SecurityControlOverrides,
  type SecurityControlValue,
  type SecurityExposureWarning,
  type SecurityPolicySource,
  type SecurityPreset,
  type TeamspaceSecurityPolicy,
} from '@yesson/contracts';
import { isLoopbackHostname } from './local-only-guard.js';

const LOCAL_ONLY_ARCHITECTURAL_INVARIANTS = new Set<SecurityControlKey>([
  'local_only_loopback_enforced',
  'disable_public_api',
  'disable_remote_mcp_http',
  'disable_public_page_sharing',
]);

/**
 * Compares strictness of two values for a given security control.
 * Returns `1` if `candidate` is strictly stricter than `current`,
 * `-1` if `candidate` is strictly looser than `current`,
 * `0` if equal.
 */
export function compareControlStrictness(
  key: SecurityControlKey,
  candidate: SecurityControlValue,
  current: SecurityControlValue,
): -1 | 0 | 1 {
  if (candidate === current) return 0;
  const def = SECURITY_CONTROL_DEFINITIONS[key];

  switch (def.tightening) {
    case 'true_stricter': {
      const a = candidate === true ? 1 : 0;
      const b = current === true ? 1 : 0;
      return a > b ? 1 : a < b ? -1 : 0;
    }
    case 'false_stricter': {
      const a = candidate === false ? 1 : 0;
      const b = current === false ? 1 : 0;
      return a > b ? 1 : a < b ? -1 : 0;
    }
    case 'lower_stricter': {
      const a = Number(candidate);
      const b = Number(current);
      return a < b ? 1 : a > b ? -1 : 0;
    }
    case 'higher_stricter': {
      const a = Number(candidate);
      const b = Number(current);
      return a > b ? 1 : a < b ? -1 : 0;
    }
    case 'enum_rank': {
      const ranks = def.enumRank ?? {};
      const a = ranks[String(candidate)] ?? 0;
      const b = ranks[String(current)] ?? 0;
      return a > b ? 1 : a < b ? -1 : 0;
    }
  }
}

export function isPresetAtLeastAsStrict(candidate: SecurityPreset, floor: SecurityPreset): boolean {
  if (floor === 'local_only') {
    return candidate === 'local_only';
  }
  if (candidate === 'local_only') {
    // local_only is a dedicated host loopback profile, not a looser network tier
    return false;
  }
  return SECURITY_PRESET_NETWORK_RANK[candidate] >= SECURITY_PRESET_NETWORK_RANK[floor];
}

export function isPresetStrictlyStricter(
  candidate: SecurityPreset,
  current: SecurityPreset,
): boolean {
  if (candidate === current) return false;
  if (candidate === 'local_only' || current === 'local_only') return false;
  return SECURITY_PRESET_NETWORK_RANK[candidate] > SECURITY_PRESET_NETWORK_RANK[current];
}

export interface ResolveActivePresetInput {
  instanceConfigPreset?: SecurityPreset | null | undefined;
  instanceConfigLocalOnly?: boolean | undefined;
  instanceEnvPreset?: SecurityPreset | null | undefined;
  instanceEnvLocalOnly?: boolean | undefined;
  workspacePreset?: SecurityPreset | null | undefined;
}

export interface ResolvedActivePreset {
  activePreset: SecurityPreset;
  presetSource: SecurityPolicySource;
  presetLockedByHost: boolean;
  hostFloorPreset: SecurityPreset | null;
  localOnlyActive: boolean;
}

export function resolveActivePreset(input: ResolveActivePresetInput): ResolvedActivePreset {
  // 1. Architecture-enforced local_only takes top transport priority
  if (input.instanceConfigLocalOnly || input.instanceConfigPreset === 'local_only') {
    return {
      activePreset: 'local_only',
      presetSource: 'instance_config',
      presetLockedByHost: true,
      hostFloorPreset: 'local_only',
      localOnlyActive: true,
    };
  }
  if (input.instanceEnvLocalOnly || input.instanceEnvPreset === 'local_only') {
    return {
      activePreset: 'local_only',
      presetSource: 'instance_env',
      presetLockedByHost: true,
      hostFloorPreset: 'local_only',
      localOnlyActive: true,
    };
  }

  // 2. Resolve host preset floor (`instance_config` > `instance_env`, tightening-only between them)
  let hostPreset: SecurityPreset | null = null;
  let hostSource: SecurityPolicySource = 'default';

  const cfgPreset = input.instanceConfigPreset ?? null;
  const envPreset = input.instanceEnvPreset ?? null;

  if (cfgPreset && envPreset) {
    if (isPresetStrictlyStricter(envPreset, cfgPreset)) {
      hostPreset = envPreset;
      hostSource = 'instance_env';
    } else {
      hostPreset = cfgPreset;
      hostSource = 'instance_config';
    }
  } else if (cfgPreset) {
    hostPreset = cfgPreset;
    hostSource = 'instance_config';
  } else if (envPreset) {
    hostPreset = envPreset;
    hostSource = 'instance_env';
  }

  // 3. Apply workspace preset if provided (can only tighten above host floor; cannot enter local_only)
  const wsPreset =
    input.workspacePreset && input.workspacePreset !== 'local_only' ? input.workspacePreset : null;

  if (hostPreset) {
    if (wsPreset && isPresetStrictlyStricter(wsPreset, hostPreset)) {
      return {
        activePreset: wsPreset,
        presetSource: 'workspace',
        presetLockedByHost: true,
        hostFloorPreset: hostPreset,
        localOnlyActive: false,
      };
    }
    return {
      activePreset: hostPreset,
      presetSource: hostSource,
      presetLockedByHost: true,
      hostFloorPreset: hostPreset,
      localOnlyActive: false,
    };
  }

  if (wsPreset) {
    return {
      activePreset: wsPreset,
      presetSource: 'workspace',
      presetLockedByHost: false,
      hostFloorPreset: null,
      localOnlyActive: false,
    };
  }

  return {
    activePreset: 'medium',
    presetSource: 'default',
    presetLockedByHost: false,
    hostFloorPreset: null,
    localOnlyActive: false,
  };
}

export interface ResolveSecurityPolicyMatrixInput {
  presetResolution: ResolvedActivePreset;
  instanceConfigOverrides?: SecurityControlOverrides | undefined;
  instanceConfigLockedByFile?: boolean | undefined;
  instanceEnvOverrides?: SecurityControlOverrides | undefined;
  workspaceOverrides?: SecurityControlOverrides | undefined;
  teamspaceOverrides?: TeamspaceSecurityPolicy | null | undefined;
  perspective: 'instance' | 'workspace' | 'teamspace';
}

export interface ResolvedSecurityPolicyMatrixResult {
  controls: Record<SecurityControlKey, ResolvedSecurityControl>;
  customOverrideCount: number;
}

/**
 * Resolves all 31 security controls under strict tightening-only precedence:
 * `instance_config` > `instance_env` > `preset` > `workspace` > `teamspace` > `default`.
 *
 * Lower layers may tighten any control within their scope and can NEVER loosen
 * a control locked by a higher layer.
 */
export function resolveSecurityPolicyMatrix(
  input: ResolveSecurityPolicyMatrixInput,
): ResolvedSecurityPolicyMatrixResult {
  const {
    presetResolution,
    instanceConfigOverrides = {},
    instanceConfigLockedByFile = false,
    instanceEnvOverrides = {},
    workspaceOverrides = {},
    teamspaceOverrides = null,
    perspective,
  } = input;

  const { activePreset, presetSource, presetLockedByHost, localOnlyActive } = presetResolution;
  const baseline = SECURITY_PRESET_BASELINES[activePreset];
  const baselineSource: SecurityPolicySource = presetSource === 'default' ? 'default' : 'preset';

  const controls = {} as Record<SecurityControlKey, ResolvedSecurityControl>;
  let customOverrideCount = 0;

  for (const key of SECURITY_CONTROL_KEYS) {
    const def = SECURITY_CONTROL_DEFINITIONS[key];
    const presetValue = baseline[key] as SecurityControlValue;

    // 1. Start at preset/default baseline
    let hostVal: SecurityControlValue = presetValue;
    let hostSource: SecurityPolicySource = baselineSource;

    // 2. Apply host layers (`instance_config` > `instance_env`)
    const cfgVal = instanceConfigOverrides[key] as SecurityControlValue | undefined;
    const envVal = instanceEnvOverrides[key] as SecurityControlValue | undefined;

    if (cfgVal !== undefined && envVal !== undefined) {
      // Strict tightening-only: instance_env may tighten instance_config, never loosen it
      if (compareControlStrictness(key, envVal, cfgVal) > 0) {
        hostVal = envVal;
        hostSource = 'instance_env';
      } else {
        hostVal = cfgVal;
        hostSource = 'instance_config';
      }
    } else if (cfgVal !== undefined) {
      hostVal = cfgVal;
      hostSource = 'instance_config';
    } else if (envVal !== undefined) {
      hostVal = envVal;
      hostSource = 'instance_env';
    }

    // 3. Enforce architecture-level local_only invariants (cannot be loosened by any override)
    if (localOnlyActive && LOCAL_ONLY_ARCHITECTURAL_INVARIANTS.has(key) && hostVal !== true) {
      hostVal = true;
      hostSource =
        presetSource === 'instance_config' || presetSource === 'instance_env'
          ? presetSource
          : 'preset';
    }

    // 4. Apply workspace layer (strict tightening-only; host-scoped controls cannot be modified)
    let afterWsVal: SecurityControlValue = hostVal;
    let afterWsSource: SecurityPolicySource = hostSource;
    let wsAttemptedLoosen = false;

    const wsVal = workspaceOverrides[key] as SecurityControlValue | undefined;
    if (perspective !== 'instance' && def.scope !== 'instance' && wsVal !== undefined) {
      const cmp = compareControlStrictness(key, wsVal, hostVal);
      if (cmp > 0) {
        afterWsVal = wsVal;
        afterWsSource = 'workspace';
      } else if (cmp < 0) {
        wsAttemptedLoosen = true;
      }
    }

    // 5. Apply teamspace layer (strict tightening-only on teamspace-scoped controls)
    let finalVal: SecurityControlValue = afterWsVal;
    let finalSource: SecurityPolicySource = afterWsSource;
    let tsAttemptedLoosen = false;

    if (perspective === 'teamspace' && def.scope === 'teamspace' && teamspaceOverrides) {
      const tsRaw = (teamspaceOverrides as Record<string, boolean | null | undefined>)[key];
      if (typeof tsRaw === 'boolean') {
        const cmp = compareControlStrictness(key, tsRaw, afterWsVal);
        if (cmp > 0) {
          finalVal = tsRaw;
          finalSource = 'teamspace';
        } else if (cmp < 0) {
          tsAttemptedLoosen = true;
        }
      }
    }

    // 6. Compute lockedByHigherLayer & lockedBySource from current perspective
    let lockedByHigherLayer = false;
    let lockedBySource: SecurityPolicySource | null = null;

    if (perspective === 'instance') {
      if (
        (finalSource === 'instance_config' && instanceConfigLockedByFile) ||
        finalSource === 'instance_env' ||
        (localOnlyActive && LOCAL_ONLY_ARCHITECTURAL_INVARIANTS.has(key))
      ) {
        lockedByHigherLayer = true;
        lockedBySource = finalSource;
      }
    } else if (perspective === 'workspace') {
      if (def.scope === 'instance') {
        lockedByHigherLayer = true;
        lockedBySource = finalSource;
      } else if (
        finalSource === 'instance_config' ||
        finalSource === 'instance_env' ||
        (finalSource === 'preset' && (presetLockedByHost || wsAttemptedLoosen)) ||
        (localOnlyActive && LOCAL_ONLY_ARCHITECTURAL_INVARIANTS.has(key))
      ) {
        lockedByHigherLayer = true;
        lockedBySource = finalSource;
      }
    } else {
      // perspective === 'teamspace'
      if (def.scope !== 'teamspace') {
        lockedByHigherLayer = true;
        lockedBySource = finalSource;
      } else if (
        finalSource === 'workspace' ||
        finalSource === 'instance_config' ||
        finalSource === 'instance_env' ||
        (finalSource === 'preset' && (presetLockedByHost || tsAttemptedLoosen)) ||
        (localOnlyActive && LOCAL_ONLY_ARCHITECTURAL_INVARIANTS.has(key))
      ) {
        lockedByHigherLayer = true;
        lockedBySource = finalSource;
      }
    }

    const deviatesFromPreset = finalVal !== presetValue;
    if (deviatesFromPreset) {
      customOverrideCount += 1;
    }

    controls[key] = {
      key,
      category: def.category,
      label: def.label,
      description: def.description,
      scope: def.scope,
      effectiveValue: finalVal,
      presetValue,
      source: finalSource,
      lockedByHigherLayer,
      lockedBySource,
      deviatesFromPreset,
    };
  }

  return { controls, customOverrideCount };
}

export interface LiveExposureRuntimeContext {
  nodeEnv: string;
  host: string;
  authBaseUrl: string;
  requireAuth: boolean;
  csrfRequireDoubleSubmit: boolean;
  usercontentOrigin?: string | undefined;
  hasExternalEncryptionKeys: boolean;
  hasIpAllowlist: boolean;
  hasEgressAllowlist: boolean;
  localOnlyActive: boolean;
  activePreset: SecurityPreset;
  isRemoteSession: boolean;
}

/**
 * Evaluates live misconfiguration and exposure warnings by comparing effective
 * policy controls against active server runtime configuration.
 */
export function evaluateLiveExposureWarnings(
  controls: Record<SecurityControlKey, ResolvedSecurityControl>,
  ctx: LiveExposureRuntimeContext,
): SecurityExposureWarning[] {
  const warnings: SecurityExposureWarning[] = [];

  let authBaseIsHttps = false;
  let authBaseIsLoopback = false;
  try {
    const parsed = new URL(ctx.authBaseUrl);
    authBaseIsHttps = parsed.protocol === 'https:';
    authBaseIsLoopback = isLoopbackHostname(parsed.hostname);
  } catch {
    // treat unparseable URL as non-HTTPS
  }

  const hostIsLoopback = isLoopbackHostname(ctx.host);

  if (!ctx.localOnlyActive && !ctx.requireAuth) {
    warnings.push({
      code: 'auth_disabled',
      severity: 'critical',
      category: 'auth_mfa_sso',
      title: 'Authentication is disabled',
      message:
        'REQUIRE_AUTH is false outside local_only mode. Enable REQUIRE_AUTH=true before exposing this instance on any network.',
      control_key: 'require_auth',
    });
  }

  if (!ctx.localOnlyActive && !authBaseIsHttps && (!hostIsLoopback || !authBaseIsLoopback)) {
    warnings.push({
      code: 'http_without_tls',
      severity: 'critical',
      category: 'network_egress',
      title: 'TLS / HTTPS not configured on AUTH_BASE_URL',
      message:
        'AUTH_BASE_URL uses plain HTTP on a non-loopback deployment. Configure HTTPS with a reverse proxy so Secure cookies and HSTS are enforced.',
      control_key: 'require_https_tls',
    });
  }

  if (!ctx.csrfRequireDoubleSubmit && ctx.nodeEnv !== 'test') {
    warnings.push({
      code: 'csrf_disabled',
      severity: 'critical',
      category: 'network_egress',
      title: 'Double-submit CSRF protection is disabled',
      message:
        'CSRF_PROTECTION is disabled. Cookie-authenticated mutating routes require signed double-submit CSRF tokens in production.',
      control_key: 'csrf_double_submit_required',
    });
  }

  if (!ctx.localOnlyActive && controls.mfa_enforcement.effectiveValue === 'optional') {
    warnings.push({
      code: 'mfa_disabled_for_admins',
      severity: 'warning',
      category: 'auth_mfa_sso',
      title: 'MFA is not enforced for workspace administrators',
      message:
        'Set MFA enforcement to at least "admins" (Medium preset or higher) to protect administrative accounts against credential compromise.',
      control_key: 'mfa_enforcement',
    });
  }

  if (controls.require_usercontent_origin.effectiveValue === true && !ctx.usercontentOrigin) {
    warnings.push({
      code: 'missing_usercontent_origin',
      severity: 'warning',
      category: 'crypto_signed_urls',
      title: 'Isolated USERCONTENT_ORIGIN is not configured',
      message:
        'The active security profile expects uploaded blobs to be served from a dedicated USERCONTENT_ORIGIN domain to isolate untrusted files.',
      control_key: 'require_usercontent_origin',
    });
  }

  if (
    controls.require_external_encryption_keyring.effectiveValue === true &&
    !ctx.hasExternalEncryptionKeys
  ) {
    warnings.push({
      code: 'default_encryption_key_only',
      severity: 'warning',
      category: 'crypto_signed_urls',
      title: 'Dedicated ENCRYPTION_KEYS keyring is not configured',
      message:
        'Secrets at rest currently derive from AUTH_SECRET. Configure dedicated ENCRYPTION_KEYS for independent key rotation.',
      control_key: 'require_external_encryption_keyring',
    });
  }

  if (
    !ctx.localOnlyActive &&
    controls.ip_allowlist_required.effectiveValue === true &&
    !ctx.hasIpAllowlist
  ) {
    warnings.push({
      code: 'missing_ip_allowlist',
      severity: 'warning',
      category: 'network_egress',
      title: 'IP_ALLOWLIST is empty despite policy requirement',
      message:
        'The active profile requires IP CIDR allowlisting, but IP_ALLOWLIST is currently unset.',
      control_key: 'ip_allowlist_required',
    });
  }

  if (
    !ctx.localOnlyActive &&
    controls.egress_policy_mode.effectiveValue === 'domain_allowlist' &&
    !ctx.hasEgressAllowlist
  ) {
    warnings.push({
      code: 'missing_egress_allowlist',
      severity: 'warning',
      category: 'network_egress',
      title: 'EGRESS_ALLOWED_DOMAINS is empty',
      message:
        'Outbound egress policy is set to domain_allowlist, but no EGRESS_ALLOWED_DOMAINS have been configured.',
      control_key: 'egress_policy_mode',
    });
  }

  if (
    !ctx.localOnlyActive &&
    Number(controls.session_idle_ttl_seconds.effectiveValue) > 7 * 24 * 60 * 60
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

  if (!ctx.localOnlyActive && ctx.isRemoteSession) {
    warnings.push({
      code: 'local_only_remote_toggle_blocked',
      severity: 'info',
      category: 'network_egress',
      title: 'Local-only preset unavailable from remote session',
      message:
        'Switching to Local-only mode is forbidden over remote connections or non-loopback host bindings to prevent self-lockout and enforce loopback transport invariants.',
      control_key: 'local_only_loopback_enforced',
    });
  }

  return warnings;
}
