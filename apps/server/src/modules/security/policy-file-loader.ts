import fs from 'node:fs';
import path from 'node:path';
import {
  isPolicyLocalOnly,
  parseSecurityPolicyDocument,
  validateSecurityPolicyWithRuntime,
  type InstanceSecurityConfigFile,
  type SecurityControlOverrides,
  type SecurityPolicyValidationIssue,
  type SecurityPreset,
} from '@yesson/contracts';
import { compareControlStrictness } from './policy-precedence.js';

export interface LoadSecurityPolicyFileOptions {
  runtimeHost?: string | undefined;
  nodeEnv?: string | undefined;
}

export interface LoadedSecurityPolicyFile {
  filePath: string;
  format: 'yaml' | 'json';
  policy: InstanceSecurityConfigFile;
  localOnly: boolean;
  effectiveHost: string;
}

export interface PolicyFileValidationResult {
  valid: boolean;
  file: string;
  format?: 'yaml' | 'json';
  preset?: SecurityPreset;
  local_only?: boolean;
  effective_host?: string;
  override_count?: number;
  policy?: InstanceSecurityConfigFile;
  errors?: SecurityPolicyValidationIssue[];
}

function readPolicyFileText(resolvedPath: string): string {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolvedPath);
  } catch (err) {
    throw new Error(
      `Failed to read YESSON_SECURITY_POLICY_FILE "${resolvedPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!stat.isFile()) {
    throw new Error(
      `Failed to read YESSON_SECURITY_POLICY_FILE "${resolvedPath}": path is not a regular file`,
    );
  }
  try {
    return fs.readFileSync(resolvedPath, 'utf8');
  } catch (err) {
    throw new Error(
      `Failed to read YESSON_SECURITY_POLICY_FILE "${resolvedPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * Loads and strictly validates a declarative YAML or JSON host security policy file.
 * Fails closed (throws) on missing files, malformed YAML/JSON, duplicate YAML keys,
 * unknown keys, invalid CIDRs/origins/domains, or invalid `local_only` + public host combinations.
 */
export function loadSecurityPolicyFile(
  filePath: string,
  options: LoadSecurityPolicyFileOptions = {},
): LoadedSecurityPolicyFile {
  const resolved = path.resolve(filePath);
  const rawText = readPolicyFileText(resolved);

  const parsed = parseSecurityPolicyDocument(rawText, { filePath: resolved });
  if (!parsed.ok) {
    if (parsed.errorKind === 'syntax') {
      throw new Error(
        `Invalid ${parsed.format.toUpperCase()} in YESSON_SECURITY_POLICY_FILE "${resolved}": ${parsed.message}`,
      );
    }
    throw new Error(
      `Invalid schema in YESSON_SECURITY_POLICY_FILE "${resolved}": ${parsed.message}`,
    );
  }

  const runtimeIssues = validateSecurityPolicyWithRuntime(parsed.policy, {
    ...(options.runtimeHost !== undefined ? { runtimeHost: options.runtimeHost } : {}),
    ...(options.nodeEnv !== undefined ? { nodeEnv: options.nodeEnv } : {}),
  });
  if (runtimeIssues.length > 0) {
    throw new Error(
      `Invalid schema in YESSON_SECURITY_POLICY_FILE "${resolved}": ${runtimeIssues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join('; ')}`,
    );
  }

  const localOnly = isPolicyLocalOnly(parsed.policy);
  const effectiveHost =
    options.runtimeHost?.trim() ||
    parsed.policy.host ||
    parsed.policy.network?.host ||
    (localOnly ? '127.0.0.1' : '0.0.0.0');

  return {
    filePath: resolved,
    format: parsed.format,
    policy: parsed.policy,
    localOnly,
    effectiveHost,
  };
}

/**
 * Non-throwing validator used by `yesson security validate-policy --file <path>`.
 */
export function validateSecurityPolicyFile(
  filePath: string,
  options: LoadSecurityPolicyFileOptions = {},
): PolicyFileValidationResult {
  const resolved = path.resolve(filePath);
  let rawText: string;
  try {
    rawText = readPolicyFileText(resolved);
  } catch (err) {
    return {
      valid: false,
      file: resolved,
      errors: [
        {
          path: '',
          message: err instanceof Error ? err.message : String(err),
        },
      ],
    };
  }

  const parsed = parseSecurityPolicyDocument(rawText, { filePath: resolved });
  if (!parsed.ok) {
    return {
      valid: false,
      file: resolved,
      format: parsed.format,
      errors: parsed.issues,
    };
  }

  const runtimeIssues = validateSecurityPolicyWithRuntime(parsed.policy, {
    ...(options.runtimeHost !== undefined ? { runtimeHost: options.runtimeHost } : {}),
    ...(options.nodeEnv !== undefined ? { nodeEnv: options.nodeEnv } : {}),
  });
  if (runtimeIssues.length > 0) {
    return {
      valid: false,
      file: resolved,
      format: parsed.format,
      errors: runtimeIssues,
    };
  }

  const localOnly = isPolicyLocalOnly(parsed.policy);
  const effectiveHost =
    options.runtimeHost?.trim() ||
    parsed.policy.host ||
    parsed.policy.network?.host ||
    (localOnly ? '127.0.0.1' : '0.0.0.0');
  const overrides = extractPolicyFileControlOverrides(parsed.policy);

  return {
    valid: true,
    file: resolved,
    format: parsed.format,
    preset: localOnly ? 'local_only' : (parsed.policy.preset ?? 'medium'),
    local_only: localOnly,
    effective_host: effectiveHost,
    override_count: Object.keys(overrides).length,
    policy: parsed.policy,
  };
}

function tightenOverride<K extends keyof SecurityControlOverrides>(
  target: SecurityControlOverrides,
  key: K,
  value: NonNullable<SecurityControlOverrides[K]>,
): void {
  const existing = target[key];
  if (existing === undefined) {
    target[key] = value;
    return;
  }
  if (compareControlStrictness(key, value, existing) > 0) {
    target[key] = value;
  }
}

/**
 * Extracts effective `instance_config` control overrides from a validated policy file,
 * combining explicit `controls` with derived host controls from `network`, `rate_limits`,
 * and `local_only` under strict tightening-only precedence.
 */
export function extractPolicyFileControlOverrides(
  policy: InstanceSecurityConfigFile,
): SecurityControlOverrides {
  const overrides: SecurityControlOverrides = {
    ...(policy.controls ?? {}),
  };

  const net = policy.network;
  if (net) {
    if (net.auth_base_url && net.auth_base_url.trim().toLowerCase().startsWith('https://')) {
      tightenOverride(overrides, 'require_https_tls', true);
      tightenOverride(overrides, 'require_secure_cookies', true);
    }
    if (net.cors_allowed_origins && net.cors_allowed_origins.length > 0) {
      tightenOverride(overrides, 'strict_cors_allowlist', true);
    }
    if (net.ip_allowlist && net.ip_allowlist.length > 0) {
      tightenOverride(overrides, 'ip_allowlist_required', true);
    }
    if (net.egress_allowed_domains && net.egress_allowed_domains.length > 0) {
      tightenOverride(overrides, 'egress_policy_mode', 'domain_allowlist');
    }
    if (net.usercontent_origin) {
      tightenOverride(overrides, 'require_usercontent_origin', true);
    }
    if (net.hsts_max_age_seconds !== undefined) {
      tightenOverride(overrides, 'hsts_max_age_seconds', net.hsts_max_age_seconds);
    }
    if (net.csrf_double_submit_required !== undefined) {
      tightenOverride(overrides, 'csrf_double_submit_required', net.csrf_double_submit_required);
    }
  }

  const rl = policy.rate_limits;
  if (rl) {
    if (rl.auth_per_minute !== undefined) {
      tightenOverride(overrides, 'auth_rate_limit_per_minute', rl.auth_per_minute);
    }
    if (rl.public_api_per_minute !== undefined) {
      tightenOverride(overrides, 'public_api_rate_limit_per_minute', rl.public_api_per_minute);
    }
  }

  if (isPolicyLocalOnly(policy)) {
    tightenOverride(overrides, 'local_only_loopback_enforced', true);
    tightenOverride(overrides, 'disable_public_api', true);
    tightenOverride(overrides, 'disable_remote_mcp_http', true);
    tightenOverride(overrides, 'disable_public_page_sharing', true);
  }

  return overrides;
}
