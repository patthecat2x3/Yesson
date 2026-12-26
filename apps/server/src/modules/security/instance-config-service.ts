import fs from 'node:fs';
import path from 'node:path';
import {
  InstanceSecurityConfigFileSchema,
  SecurityControlOverridesSchema,
  type InstanceSecurityConfigFile,
  type InstanceSecurityConfigSnapshot,
  type SecurityControlOverrides,
  type SecurityPreset,
  type UpdateInstanceSecurityConfigRequest,
} from '@yesson/contracts';
import type { ServerConfig } from '../../config.js';
import { HttpError } from '../blocks/errors.js';
import { isLoopbackOrUnixSocketHost } from './local-only-guard.js';
import {
  type LiveExposureRuntimeContext,
  type ResolvedActivePreset,
  evaluateLiveExposureWarnings,
  isPresetAtLeastAsStrict,
  resolveActivePreset,
  resolveSecurityPolicyMatrix,
} from './policy-precedence.js';

export function loadInstanceSecurityPolicyFile(filePath: string): InstanceSecurityConfigFile {
  const resolved = path.resolve(filePath);
  let rawText: string;
  try {
    rawText = fs.readFileSync(resolved, 'utf8');
  } catch (err) {
    throw new Error(
      `Failed to read YESSON_SECURITY_POLICY_FILE "${resolved}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Invalid JSON in YESSON_SECURITY_POLICY_FILE "${resolved}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const parsed = InstanceSecurityConfigFileSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new Error(
      `Invalid schema in YESSON_SECURITY_POLICY_FILE "${resolved}": ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  }
  return parsed.data;
}

export function extractInstanceEnvOverrides(config: ServerConfig): {
  preset: SecurityPreset | null;
  localOnly: boolean;
  overrides: SecurityControlOverrides;
} {
  const explicit = config.explicitEnvKeys;
  const overrides: SecurityControlOverrides = {};

  const preset: SecurityPreset | null = config.securityPreset ?? null;
  const localOnly = config.localOnly || preset === 'local_only';

  if (explicit.has('REQUIRE_AUTH') || config.nodeEnv === 'production') {
    overrides.require_auth = config.requireAuth;
  }
  if (explicit.has('SESSION_IDLE_TTL_SECONDS')) {
    overrides.session_idle_ttl_seconds = config.sessionIdleTtlSeconds;
  }
  if (explicit.has('SESSION_ABSOLUTE_TTL_SECONDS')) {
    overrides.session_absolute_ttl_seconds = config.sessionAbsoluteTtlSeconds;
  }
  if (explicit.has('AUTH_BASE_URL')) {
    const isHttps = config.authBaseUrl.trim().toLowerCase().startsWith('https://');
    if (isHttps) {
      overrides.require_https_tls = true;
      overrides.require_secure_cookies = true;
    }
  }
  if (explicit.has('HSTS_MAX_AGE_SECONDS')) {
    overrides.hsts_max_age_seconds = config.hstsMaxAgeSeconds;
  }
  if (explicit.has('CORS_ALLOWED_ORIGINS') && config.corsAllowedOrigins.length > 0) {
    overrides.strict_cors_allowlist = true;
  }
  if (explicit.has('CSRF_PROTECTION')) {
    overrides.csrf_double_submit_required = config.csrfRequireDoubleSubmit;
  }
  if (explicit.has('IP_ALLOWLIST') && config.ipAllowlist.length > 0) {
    overrides.ip_allowlist_required = true;
  }
  if (explicit.has('EGRESS_ALLOWED_DOMAINS') && config.egressAllowedDomains.length > 0) {
    overrides.egress_policy_mode = 'domain_allowlist';
  }
  if (explicit.has('USERCONTENT_ORIGIN') && Boolean(config.usercontentOrigin)) {
    overrides.require_usercontent_origin = true;
  }
  if (explicit.has('BLOB_SIGNED_URL_TTL_SECONDS')) {
    overrides.blob_signed_url_ttl_seconds = config.blobSignedUrlTtlSeconds;
  }
  if (explicit.has('ENCRYPTION_KEYS') && Object.keys(config.encryptionKeys).length > 0) {
    overrides.require_external_encryption_keyring = true;
  }
  if (explicit.has('PUBLIC_API_RATE_LIMIT_MAX')) {
    const perMinute = Math.max(
      1,
      Math.round(
        (config.publicApiRateLimitMax * 60_000) /
          Math.max(1_000, config.publicApiRateLimitWindowMs),
      ),
    );
    overrides.public_api_rate_limit_per_minute = Math.min(10_000, perMinute);
  }
  if (localOnly) {
    overrides.local_only_loopback_enforced = true;
    overrides.disable_public_api = true;
    overrides.disable_remote_mcp_http = true;
    overrides.disable_public_page_sharing = true;
  }

  return { preset, localOnly, overrides };
}

export interface InstanceSecurityConfigServiceOptions {
  /** Optional explicit initial instance config (e.g., from policy file or tests). */
  initialConfig?: InstanceSecurityConfigFile | undefined;
  /** Whether the initial config is immutable (e.g., loaded from YESSON_SECURITY_POLICY_FILE). */
  lockedByPolicyFile?: boolean | undefined;
  /** Persist mutable host-admin updates to `<localDataDir>/instance-security-config.json`. */
  persistToDisk?: boolean | undefined;
  /** Override persistence file path (defaults to `<localDataDir>/instance-security-config.json`). */
  persistFilePath?: string | undefined;
}

export class InstanceSecurityConfigService {
  private readonly envLayer: {
    preset: SecurityPreset | null;
    localOnly: boolean;
    overrides: SecurityControlOverrides;
  };
  private readonly policyFileConfig: InstanceSecurityConfigFile | null;
  private readonly persistToDisk: boolean;
  private readonly persistFilePath: string;
  private mutableConfig: InstanceSecurityConfigFile;

  constructor(
    private readonly serverConfig: ServerConfig,
    options: InstanceSecurityConfigServiceOptions = {},
  ) {
    this.envLayer = extractInstanceEnvOverrides(serverConfig);
    this.persistToDisk = options.persistToDisk ?? serverConfig.nodeEnv !== 'test';
    this.persistFilePath =
      options.persistFilePath ??
      path.join(serverConfig.localDataDir, 'instance-security-config.json');

    let fileCfg: InstanceSecurityConfigFile | null = null;
    if (serverConfig.securityPolicyFile) {
      fileCfg = loadInstanceSecurityPolicyFile(serverConfig.securityPolicyFile);
    } else if (options.initialConfig && options.lockedByPolicyFile) {
      fileCfg = InstanceSecurityConfigFileSchema.parse(options.initialConfig);
    }
    this.policyFileConfig = fileCfg;

    if (options.initialConfig && !options.lockedByPolicyFile) {
      this.mutableConfig = InstanceSecurityConfigFileSchema.parse(options.initialConfig);
    } else if (this.persistToDisk && fs.existsSync(this.persistFilePath)) {
      this.mutableConfig = this.readPersistedMutableConfig();
    } else {
      this.mutableConfig = {};
    }
  }

  private readPersistedMutableConfig(): InstanceSecurityConfigFile {
    try {
      const raw = fs.readFileSync(this.persistFilePath, 'utf8');
      const parsed = InstanceSecurityConfigFileSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : {};
    } catch {
      return {};
    }
  }

  private writePersistedMutableConfig(): void {
    if (!this.persistToDisk) return;
    const dir = path.dirname(this.persistFilePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmpPath = `${this.persistFilePath}.tmp.${process.pid}`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(this.mutableConfig, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    try {
      fs.chmodSync(tmpPath, 0o600);
    } catch {
      // Best-effort chmod on Windows
    }
    fs.renameSync(tmpPath, this.persistFilePath);
  }

  getServerHost(): string {
    return this.serverConfig.host;
  }

  isHostBoundLoopback(): boolean {
    return isLoopbackOrUnixSocketHost(this.serverConfig.host);
  }

  isLockedByPolicyFile(): boolean {
    return this.policyFileConfig !== null;
  }

  getInstanceConfigLayer(): {
    preset: SecurityPreset | null;
    localOnly: boolean;
    overrides: SecurityControlOverrides;
  } {
    const fileControls = this.policyFileConfig?.controls ?? {};
    const mutableControls = this.mutableConfig.controls ?? {};
    const mergedControls: SecurityControlOverrides = {
      ...mutableControls,
      ...fileControls,
    };

    const preset = this.policyFileConfig?.preset ?? this.mutableConfig.preset ?? null;
    const localOnly =
      this.policyFileConfig?.local_only === true ||
      this.policyFileConfig?.preset === 'local_only' ||
      this.mutableConfig.local_only === true ||
      this.mutableConfig.preset === 'local_only';

    return {
      preset,
      localOnly,
      overrides: mergedControls,
    };
  }

  getInstanceEnvLayer(): {
    preset: SecurityPreset | null;
    localOnly: boolean;
    overrides: SecurityControlOverrides;
  } {
    return this.envLayer;
  }

  resolveHostPreset(workspacePreset?: SecurityPreset | null): ResolvedActivePreset {
    const cfg = this.getInstanceConfigLayer();
    return resolveActivePreset({
      instanceConfigPreset: cfg.preset,
      instanceConfigLocalOnly: cfg.localOnly,
      instanceEnvPreset: this.envLayer.preset,
      instanceEnvLocalOnly: this.envLayer.localOnly,
      workspacePreset,
    });
  }

  isLocalOnlyActive(): boolean {
    return this.resolveHostPreset().localOnlyActive;
  }

  buildRuntimeContext(params: {
    activePreset: SecurityPreset;
    localOnlyActive: boolean;
    isRemoteSession: boolean;
  }): LiveExposureRuntimeContext {
    return {
      nodeEnv: this.serverConfig.nodeEnv,
      host: this.serverConfig.host,
      authBaseUrl: this.serverConfig.authBaseUrl,
      requireAuth: this.serverConfig.requireAuth,
      csrfRequireDoubleSubmit: this.serverConfig.csrfRequireDoubleSubmit,
      usercontentOrigin: this.serverConfig.usercontentOrigin,
      hasExternalEncryptionKeys: Object.keys(this.serverConfig.encryptionKeys).length > 0,
      hasIpAllowlist: this.serverConfig.ipAllowlist.length > 0,
      hasEgressAllowlist: this.serverConfig.egressAllowedDomains.length > 0,
      localOnlyActive: params.localOnlyActive,
      activePreset: params.activePreset,
      isRemoteSession: params.isRemoteSession,
    };
  }

  getSnapshot(options: { isRemoteSession?: boolean } = {}): InstanceSecurityConfigSnapshot {
    const isRemoteSession = Boolean(options.isRemoteSession);
    const cfg = this.getInstanceConfigLayer();
    const presetResolution = this.resolveHostPreset();
    const matrix = resolveSecurityPolicyMatrix({
      presetResolution,
      instanceConfigOverrides: cfg.overrides,
      instanceConfigLockedByFile: this.isLockedByPolicyFile(),
      instanceEnvOverrides: this.envLayer.overrides,
      perspective: 'instance',
    });

    const warnings = evaluateLiveExposureWarnings(
      matrix.controls,
      this.buildRuntimeContext({
        activePreset: presetResolution.activePreset,
        localOnlyActive: presetResolution.localOnlyActive,
        isRemoteSession,
      }),
    );

    return {
      active_preset: presetResolution.activePreset,
      preset_source: presetResolution.presetSource,
      preset_locked_by_file: Boolean(
        this.policyFileConfig?.preset || this.policyFileConfig?.local_only,
      ),
      preset_locked_by_env: Boolean(this.envLayer.preset || this.envLayer.localOnly),
      local_only_active: presetResolution.localOnlyActive,
      host_bound_loopback: this.isHostBoundLoopback(),
      is_remote_session: isRemoteSession,
      custom_override_count: matrix.customOverrideCount,
      instance_config_overrides: cfg.overrides,
      instance_env_overrides: this.envLayer.overrides,
      controls: matrix.controls,
      warnings,
    };
  }

  /**
   * Updates mutable host/instance security configuration.
   * Enforces:
   * - HTTP `403` whenever attempting to enable `local_only` from a remote session
   *   or when the server is bound to a non-loopback `HOST`.
   * - HTTP `403` when attempting to loosen a read-only policy file or env preset lock.
   */
  updateInstanceConfig(
    input: UpdateInstanceSecurityConfigRequest,
    context: { isRemoteSession: boolean; actorId: string | null },
  ): InstanceSecurityConfigSnapshot {
    const wantsLocalOnly = input.preset === 'local_only' || input.local_only === true;

    if (wantsLocalOnly) {
      if (context.isRemoteSession) {
        throw new HttpError(
          403,
          'forbidden',
          'Switching to local_only security mode is forbidden from a remote session',
          { reason: 'local_only_remote_session_forbidden' },
        );
      }
      if (!this.isHostBoundLoopback()) {
        throw new HttpError(
          403,
          'forbidden',
          `Cannot enable local_only mode while server HOST "${this.serverConfig.host}" is non-loopback`,
          { reason: 'local_only_non_loopback_host' },
        );
      }
    }

    // Check read-only policy file / env preset locks
    const filePreset =
      this.policyFileConfig?.local_only === true
        ? 'local_only'
        : (this.policyFileConfig?.preset ?? null);
    const envPreset = this.envLayer.localOnly ? 'local_only' : this.envLayer.preset;

    if (input.preset !== undefined) {
      if (filePreset && !isPresetAtLeastAsStrict(input.preset, filePreset)) {
        throw new HttpError(
          403,
          'forbidden',
          `Cannot loosen security preset below read-only instance policy file preset "${filePreset}"`,
          { reason: 'preset_locked_by_higher_layer', locked_by: 'instance_config' },
        );
      }
      if (envPreset && !isPresetAtLeastAsStrict(input.preset, envPreset)) {
        throw new HttpError(
          403,
          'forbidden',
          `Cannot loosen security preset below host environment preset "${envPreset}"`,
          { reason: 'preset_locked_by_higher_layer', locked_by: 'instance_env' },
        );
      }
    }

    if (input.local_only === false && (filePreset === 'local_only' || envPreset === 'local_only')) {
      throw new HttpError(
        403,
        'forbidden',
        'Cannot disable local_only mode when locked by host policy file or environment',
        {
          reason: 'preset_locked_by_higher_layer',
          locked_by: filePreset === 'local_only' ? 'instance_config' : 'instance_env',
        },
      );
    }

    const nextConfig: InstanceSecurityConfigFile = { ...this.mutableConfig };

    if (input.preset !== undefined) {
      nextConfig.preset = input.preset;
      nextConfig.local_only = input.preset === 'local_only';
    }
    if (input.local_only !== undefined) {
      nextConfig.local_only = input.local_only;
      if (input.local_only) {
        nextConfig.preset = 'local_only';
      } else if (nextConfig.preset === 'local_only') {
        nextConfig.preset = 'medium';
      }
    }

    if (input.reset_overrides === true) {
      delete nextConfig.controls;
    }

    if (input.controls !== undefined) {
      const validated = SecurityControlOverridesSchema.parse(input.controls);
      nextConfig.controls = {
        ...(nextConfig.controls ?? {}),
        ...validated,
      };
    }

    this.mutableConfig = nextConfig;
    this.writePersistedMutableConfig();

    return this.getSnapshot({ isRemoteSession: context.isRemoteSession });
  }
}
