import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SecurityPresetSchema, type SecurityPreset } from '@yesson/contracts';
import { parseEncryptionKeysEnv } from './modules/security/crypto-keyring.js';
import {
  type TrustProxyConfig,
  normalizeDomainPattern,
  normalizeOrigin,
  parseCidrListEnv,
  parseCidrRule,
  parseDomainListEnv,
  parseOriginAllowlistEnv,
  parseTrustProxyEnv,
} from './modules/security/http-hardening.js';
import { loadSecurityPolicyFile } from './modules/security/policy-file-loader.js';
import {
  assertLocalOnlyBootSafe,
  isLoopbackOrUnixSocketHost,
} from './modules/security/local-only-guard.js';

export const LEGACY_DEV_AUTH_SECRET =
  'yesson-dev-auth-secret-please-override-in-production-32bytes';

export const TEST_FALLBACK_AUTH_SECRET = 'yesson-test-only-auth-secret-minimum-32-bytes-len';

const MIN_AUTH_SECRET_BYTES = 32;
const DEFAULT_SESSION_IDLE_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const DEFAULT_SESSION_ABSOLUTE_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const DEFAULT_BLOB_SIGNED_URL_TTL_SECONDS = 900; // 15 minutes
const DEFAULT_HSTS_MAX_AGE_SECONDS = 31_536_000; // 1 year

export interface ServerConfig {
  nodeEnv: string;
  host: string;
  port: number;
  logLevel: string;
  version: string;
  apiVersion: string;
  databaseUrl?: string | undefined;
  autoMigrate: boolean;
  autoMigrateBackup: boolean;
  valkeyUrl?: string | undefined;
  valkeyPrefix: string;
  enablePgBoss: boolean;
  enableHocuspocus: boolean;
  hocuspocusPort: number;
  storageDriver: 'local-fs' | 's3' | 'gdrive';
  blobStoreLocalDir: string;
  blobStoreS3Endpoint?: string;
  blobStoreS3Region: string;
  blobStoreS3Bucket: string;
  blobStoreS3AccessKeyId?: string;
  blobStoreS3SecretAccessKey?: string;
  blobStoreS3ForcePathStyle: boolean;
  blobStoreGdriveFolderId: string;
  blobStoreGdriveAccessToken?: string;
  blobStoreGdriveClientId?: string;
  blobStoreGdriveClientSecret?: string;
  blobStoreGdriveRefreshToken?: string;
  blobStoreGdriveTokenUrl?: string;
  blobStoreGdriveApiBaseUrl?: string;
  blobStoreGdriveUploadBaseUrl?: string;
  localOnly: boolean;
  securityPreset?: SecurityPreset;
  securityPolicyFile?: string;
  explicitEnvKeys: ReadonlySet<string>;
  localDataDir: string;
  backupRoot: string;
  serveWebDist: boolean;
  webDistDir: string;
  hostAdminToken?: string | undefined;
  hostAdminAllowLoopback: boolean;
  hostAdminLoopbackOnly: boolean;
  authSecret: string;
  authBaseUrl: string;
  authTrustedOrigins: string[];
  corsAllowedOrigins: string[];
  allowNativeClients: boolean;
  trustProxy: TrustProxyConfig;
  ipAllowlist: string[];
  ipDenylist: string[];
  egressAllowedDomains: string[];
  egressDeniedDomains: string[];
  csrfRequireDoubleSubmit: boolean;
  hstsMaxAgeSeconds: number;
  usercontentOrigin?: string;
  blobSignedUrlTtlSeconds: number;
  encryptionKeys: Record<string, Buffer>;
  encryptionActiveKid: string;
  sessionIdleTtlSeconds: number;
  sessionAbsoluteTtlSeconds: number;
  webauthnRpId: string;
  webauthnRpName: string;
  bootstrapToken?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  requireAuth: boolean;
  allowActorSpoofing: boolean;
  smtpHost?: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser?: string;
  smtpPass?: string;
  smtpFrom: string;
  exportMirrorEnabled: boolean;
  exportMirrorWorkspaceId?: string;
  exportMirrorOutDir?: string;
  exportMirrorSchedule: string;
  publicApiRateLimitMax: number;
  publicApiRateLimitWindowMs: number;
  authRateLimitMax: number;
  authRateLimitWindowMs: number;
  internalApiRateLimitMax: number;
  internalApiRateLimitWindowMs: number;
  searchRateLimitMax: number;
  searchRateLimitWindowMs: number;
  uploadsRateLimitMax: number;
  uploadsRateLimitWindowMs: number;
  publicFormRateLimitMax: number;
  publicFormRateLimitWindowMs: number;
  wsUpgradeRateLimitMax: number;
  wsUpgradeRateLimitWindowMs: number;
  authLockoutThreshold: number;
  authLockoutBaseSeconds: number;
  authLockoutMaxSeconds: number;
}

export function isLoopbackHost(host: string): boolean {
  return isLoopbackOrUnixSocketHost(host);
}

function loadOrCreateLocalOnlyAuthSecret(localDataDir: string): string {
  const secretPath = path.join(localDataDir, '.auth-secret');
  fs.mkdirSync(localDataDir, { recursive: true, mode: 0o700 });

  if (fs.existsSync(secretPath)) {
    const existing = fs.readFileSync(secretPath, 'utf8').trim();
    if (
      Buffer.byteLength(existing, 'utf8') >= MIN_AUTH_SECRET_BYTES &&
      existing !== LEGACY_DEV_AUTH_SECRET
    ) {
      return existing;
    }
  }

  const generated = crypto.randomBytes(32).toString('base64url');
  try {
    fs.writeFileSync(secretPath, `${generated}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    try {
      fs.chmodSync(secretPath, 0o600);
    } catch {
      // Best-effort chmod on platforms (such as Windows) without POSIX mode bits.
    }
    return generated;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') {
      const existing = fs.readFileSync(secretPath, 'utf8').trim();
      if (Buffer.byteLength(existing, 'utf8') >= MIN_AUTH_SECRET_BYTES) {
        return existing;
      }
    }
    throw err;
  }
}

function resolveAuthSecret(params: {
  rawSecret: string | undefined;
  nodeEnv: string;
  host: string;
  localOnly: boolean;
  securityPreset?: SecurityPreset;
  securityPolicyFile?: string;
  explicitEnvKeys: ReadonlySet<string>;
  localDataDir: string;
}): string {
  const { rawSecret, nodeEnv, host, localOnly, localDataDir } = params;

  if (rawSecret !== undefined && rawSecret.length > 0) {
    if (Buffer.byteLength(rawSecret, 'utf8') < MIN_AUTH_SECRET_BYTES) {
      throw new Error(
        `AUTH_SECRET must be at least ${MIN_AUTH_SECRET_BYTES} bytes (fail-closed startup policy)`,
      );
    }
    if (rawSecret === LEGACY_DEV_AUTH_SECRET && nodeEnv !== 'test') {
      throw new Error(
        'AUTH_SECRET must not match the legacy development placeholder secret (set a high-entropy secret >= 32 bytes)',
      );
    }
    return rawSecret;
  }

  if (nodeEnv === 'test') {
    return TEST_FALLBACK_AUTH_SECRET;
  }

  if (localOnly || (nodeEnv !== 'production' && isLoopbackHost(host))) {
    return loadOrCreateLocalOnlyAuthSecret(localDataDir);
  }

  throw new Error(
    'AUTH_SECRET is required on startup (>= 32 bytes). Set AUTH_SECRET, or run in explicit local-only loopback mode (YESSON_LOCAL_ONLY=true with loopback HOST).',
  );
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer (received "${raw}")`);
  }
  return parsed;
}

function parseTrustedOrigins(raw: string | undefined): string[] {
  if (!raw || raw.trim() === '') {
    return [];
  }
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function deriveRpIdFromBaseUrl(authBaseUrl: string): string {
  try {
    return new URL(authBaseUrl).hostname;
  } catch {
    return 'localhost';
  }
}

function parseUsercontentOrigin(raw: string | undefined): string | undefined {
  if (!raw || raw.trim() === '') {
    return undefined;
  }
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`USERCONTENT_ORIGIN must be a valid http(s) origin (received "${raw}")`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`USERCONTENT_ORIGIN must use http: or https: (received "${raw}")`);
  }
  return parsed.origin;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const explicitEnvKeys = new Set<string>();
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined && v.trim() !== '') {
      explicitEnvKeys.add(k);
    }
  }

  const rawDriver = env['BLOB_STORE_DRIVER'];
  const storageDriver: 'local-fs' | 's3' | 'gdrive' =
    rawDriver === 's3' ? 's3' : rawDriver === 'gdrive' ? 'gdrive' : 'local-fs';

  const nodeEnv = env['NODE_ENV'] ?? 'development';
  const rawPreset = env['YESSON_SECURITY_PRESET']?.trim();
  let securityPreset: SecurityPreset | undefined;
  if (rawPreset && rawPreset.length > 0) {
    const parsedPreset = SecurityPresetSchema.safeParse(rawPreset);
    if (!parsedPreset.success) {
      throw new Error(
        `Invalid YESSON_SECURITY_PRESET "${rawPreset}". Expected one of: local_only, low, medium, high, extreme.`,
      );
    }
    securityPreset = parsedPreset.data;
  }

  const rawHost = env['HOST']?.trim();
  const rawPolicyFile = env['YESSON_SECURITY_POLICY_FILE']?.trim();
  const securityPolicyFile =
    rawPolicyFile && rawPolicyFile.length > 0 ? path.resolve(rawPolicyFile) : undefined;
  const loadedPolicyFile = securityPolicyFile
    ? loadSecurityPolicyFile(securityPolicyFile, {
        ...(rawHost && rawHost.length > 0 ? { runtimeHost: rawHost } : {}),
        nodeEnv,
      }).policy
    : null;

  const localOnly =
    env['YESSON_LOCAL_ONLY'] === 'true' ||
    securityPreset === 'local_only' ||
    loadedPolicyFile?.local_only === true ||
    loadedPolicyFile?.preset === 'local_only' ||
    loadedPolicyFile?.controls?.local_only_loopback_enforced === true;

  const policyHost = loadedPolicyFile?.host ?? loadedPolicyFile?.network?.host;
  const host =
    rawHost && rawHost.length > 0 ? rawHost : policyHost || (localOnly ? '127.0.0.1' : '0.0.0.0');
  assertLocalOnlyBootSafe(host, localOnly);

  const port = Number(env['PORT'] ?? '3001');
  const blobStoreLocalDir = path.resolve(env['BLOB_STORE_LOCAL_DIR'] ?? './.yesson-data/blobs');
  const localDataDir = path.resolve(
    env['YESSON_DATA_DIR'] ?? env['DATA_DIR'] ?? path.dirname(blobStoreLocalDir),
  );
  const backupRoot = path.resolve(env['BACKUP_ROOT'] ?? path.join(localDataDir, 'backups'));
  const serveWebDist = env['SERVE_WEB_DIST'] === 'true';
  const defaultWebDistDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../web/dist',
  );
  const webDistDir = path.resolve(
    env['WEB_DIST_DIR']?.trim() ||
      (fs.existsSync(path.resolve(process.cwd(), 'web-dist/index.html'))
        ? path.resolve(process.cwd(), 'web-dist')
        : defaultWebDistDir),
  );

  const rawHostAdminToken = env['HOST_ADMIN_TOKEN']?.trim();
  if (
    rawHostAdminToken !== undefined &&
    rawHostAdminToken.length > 0 &&
    Buffer.byteLength(rawHostAdminToken, 'utf8') < MIN_AUTH_SECRET_BYTES
  ) {
    throw new Error(
      `HOST_ADMIN_TOKEN must be at least ${MIN_AUTH_SECRET_BYTES} bytes (fail-closed startup policy)`,
    );
  }
  const hostAdminAllowLoopback = env['HOST_ADMIN_ALLOW_LOOPBACK'] === 'true';
  const hostAdminLoopbackOnly = env['HOST_ADMIN_LOOPBACK_ONLY'] === 'true' || localOnly;

  // Fail-closed auth default: REQUIRE_AUTH defaults to `true` unless explicitly set to `'false'`.
  // Policy file `controls.require_auth: true` tightens above env; `false` is forbidden in production
  // unless architecture-enforced `local_only` mode is active on a strictly loopback host.
  const isLocalOnlyLoopback = localOnly && isLoopbackOrUnixSocketHost(host);
  const policyRequireAuth = loadedPolicyFile?.controls?.require_auth;
  const requireAuth = policyRequireAuth === true ? true : env['REQUIRE_AUTH'] !== 'false';
  if (
    nodeEnv === 'production' &&
    ((!requireAuth && !isLocalOnlyLoopback) || policyRequireAuth === false)
  ) {
    throw new Error('REQUIRE_AUTH=false is forbidden when NODE_ENV=production');
  }

  // Actor spoofing (`x-actor-id`, body/query `actor_id`, WS `actor:`) is strictly test-only.
  const allowActorSpoofing = nodeEnv === 'test' && !requireAuth;

  const authSecret = resolveAuthSecret({
    rawSecret: env['AUTH_SECRET'],
    nodeEnv,
    host,
    localOnly,
    ...(securityPreset ? { securityPreset } : {}),
    ...(securityPolicyFile ? { securityPolicyFile } : {}),
    explicitEnvKeys,
    localDataDir,
  });

  const policyNet = loadedPolicyFile?.network;
  const policyRl = loadedPolicyFile?.rate_limits;
  const policyControls = loadedPolicyFile?.controls;

  const authBaseUrl =
    env['AUTH_BASE_URL'] ?? policyNet?.auth_base_url ?? `http://localhost:${port}`;
  const encryptionKeys = parseEncryptionKeysEnv(env['ENCRYPTION_KEYS']);
  const configuredKids = Object.keys(encryptionKeys);
  const encryptionActiveKid =
    env['ENCRYPTION_ACTIVE_KID']?.trim() ||
    (configuredKids.length > 0 ? configuredKids[0]! : 'default');

  if (encryptionActiveKid !== 'default' && !encryptionKeys[encryptionActiveKid]) {
    throw new Error(
      `ENCRYPTION_ACTIVE_KID "${encryptionActiveKid}" is not present in ENCRYPTION_KEYS`,
    );
  }

  const envSessionIdleTtlSeconds = parsePositiveInt(
    env['SESSION_IDLE_TTL_SECONDS'],
    DEFAULT_SESSION_IDLE_TTL_SECONDS,
    'SESSION_IDLE_TTL_SECONDS',
  );
  const sessionIdleTtlSeconds =
    policyControls?.session_idle_ttl_seconds !== undefined
      ? Math.min(policyControls.session_idle_ttl_seconds, envSessionIdleTtlSeconds)
      : envSessionIdleTtlSeconds;

  const envSessionAbsoluteTtlSeconds = parsePositiveInt(
    env['SESSION_ABSOLUTE_TTL_SECONDS'],
    DEFAULT_SESSION_ABSOLUTE_TTL_SECONDS,
    'SESSION_ABSOLUTE_TTL_SECONDS',
  );
  const sessionAbsoluteTtlSeconds =
    policyControls?.session_absolute_ttl_seconds !== undefined
      ? Math.min(policyControls.session_absolute_ttl_seconds, envSessionAbsoluteTtlSeconds)
      : envSessionAbsoluteTtlSeconds;

  const envBlobSignedUrlTtlSeconds = parsePositiveInt(
    env['BLOB_SIGNED_URL_TTL_SECONDS'],
    DEFAULT_BLOB_SIGNED_URL_TTL_SECONDS,
    'BLOB_SIGNED_URL_TTL_SECONDS',
  );
  const blobSignedUrlTtlSeconds =
    policyControls?.blob_signed_url_ttl_seconds !== undefined
      ? Math.min(policyControls.blob_signed_url_ttl_seconds, envBlobSignedUrlTtlSeconds)
      : envBlobSignedUrlTtlSeconds;

  const envHstsMaxAgeSeconds = parsePositiveInt(
    env['HSTS_MAX_AGE_SECONDS'],
    DEFAULT_HSTS_MAX_AGE_SECONDS,
    'HSTS_MAX_AGE_SECONDS',
  );
  const policyHsts =
    policyNet?.hsts_max_age_seconds ?? policyControls?.hsts_max_age_seconds ?? undefined;
  const hstsMaxAgeSeconds =
    policyHsts !== undefined ? Math.max(policyHsts, envHstsMaxAgeSeconds) : envHstsMaxAgeSeconds;

  const envCorsOrigins = parseOriginAllowlistEnv(env['CORS_ALLOWED_ORIGINS']);
  const policyCorsOrigins = policyNet?.cors_allowed_origins
    ? Array.from(new Set(policyNet.cors_allowed_origins.map((o) => normalizeOrigin(o))))
    : [];
  const corsAllowedOrigins = policyCorsOrigins.length > 0 ? policyCorsOrigins : envCorsOrigins;
  const allowNativeClients = env['ALLOW_NATIVE_CLIENTS'] !== 'false';

  const trustProxy: TrustProxyConfig = localOnly
    ? false
    : policyNet?.trust_proxy !== undefined
      ? policyNet.trust_proxy
      : parseTrustProxyEnv(env['TRUST_PROXY']);

  const envIpAllowlist = parseCidrListEnv(env['IP_ALLOWLIST']);
  const policyIpAllowlist = policyNet?.ip_allowlist ?? [];
  for (const cidr of policyIpAllowlist) {
    parseCidrRule(cidr);
  }
  const ipAllowlist = policyIpAllowlist.length > 0 ? [...policyIpAllowlist] : envIpAllowlist;

  const envIpDenylist = parseCidrListEnv(env['IP_DENYLIST']);
  const policyIpDenylist = policyNet?.ip_denylist ?? [];
  for (const cidr of policyIpDenylist) {
    parseCidrRule(cidr);
  }
  const ipDenylist = Array.from(new Set([...policyIpDenylist, ...envIpDenylist]));

  const envEgressAllowed = parseDomainListEnv(env['EGRESS_ALLOWED_DOMAINS']);
  const policyEgressAllowed = (policyNet?.egress_allowed_domains ?? []).map(normalizeDomainPattern);
  const egressAllowedDomains =
    policyEgressAllowed.length > 0 ? Array.from(new Set(policyEgressAllowed)) : envEgressAllowed;

  const envEgressDenied = parseDomainListEnv(env['EGRESS_DENIED_DOMAINS']);
  const policyEgressDenied = (policyNet?.egress_denied_domains ?? []).map(normalizeDomainPattern);
  const egressDeniedDomains = Array.from(new Set([...policyEgressDenied, ...envEgressDenied]));

  const envCsrfRequireDoubleSubmit =
    env['CSRF_PROTECTION'] !== undefined ? env['CSRF_PROTECTION'] !== 'false' : nodeEnv !== 'test';
  const policyCsrfRequireDoubleSubmit =
    policyNet?.csrf_double_submit_required ?? policyControls?.csrf_double_submit_required;
  const csrfRequireDoubleSubmit =
    policyCsrfRequireDoubleSubmit === true
      ? true
      : policyCsrfRequireDoubleSubmit === false && env['CSRF_PROTECTION'] === undefined
        ? false
        : envCsrfRequireDoubleSubmit;

  const usercontentOrigin = parseUsercontentOrigin(
    policyNet?.usercontent_origin ?? env['USERCONTENT_ORIGIN'],
  );

  const tightenLimit = (envVal: number, policyVal: number | undefined): number =>
    policyVal !== undefined ? Math.min(envVal, policyVal) : envVal;

  const envPublicApiRateLimitMax = Number(env['PUBLIC_API_RATE_LIMIT_MAX'] ?? '180');
  const envAuthRateLimitMax = parsePositiveInt(
    env['AUTH_RATE_LIMIT_MAX'],
    30,
    'AUTH_RATE_LIMIT_MAX',
  );
  const envInternalApiRateLimitMax = parsePositiveInt(
    env['INTERNAL_API_RATE_LIMIT_MAX'],
    600,
    'INTERNAL_API_RATE_LIMIT_MAX',
  );
  const envSearchRateLimitMax = parsePositiveInt(
    env['SEARCH_RATE_LIMIT_MAX'],
    120,
    'SEARCH_RATE_LIMIT_MAX',
  );
  const envUploadsRateLimitMax = parsePositiveInt(
    env['UPLOADS_RATE_LIMIT_MAX'],
    60,
    'UPLOADS_RATE_LIMIT_MAX',
  );
  const envPublicFormRateLimitMax = parsePositiveInt(
    env['PUBLIC_FORM_RATE_LIMIT_MAX'],
    20,
    'PUBLIC_FORM_RATE_LIMIT_MAX',
  );
  const envWsUpgradeRateLimitMax = parsePositiveInt(
    env['WS_UPGRADE_RATE_LIMIT_MAX'],
    120,
    'WS_UPGRADE_RATE_LIMIT_MAX',
  );

  const config: ServerConfig = {
    nodeEnv,
    host,
    port,
    logLevel: env['LOG_LEVEL'] ?? 'info',
    version: env['APP_VERSION'] ?? '0.1.0',
    apiVersion: '2026-01-01',
    autoMigrate: env['AUTO_MIGRATE'] === 'true',
    autoMigrateBackup: env['AUTO_MIGRATE_BACKUP'] !== 'false',
    enablePgBoss: env['ENABLE_PG_BOSS'] === 'true',
    enableHocuspocus: env['ENABLE_HOCUSPOCUS'] === 'true',
    hocuspocusPort: Number(env['HOCUSPOCUS_PORT'] ?? '1234'),
    valkeyPrefix: env['VALKEY_PREFIX'] ?? 'yesson:hp',
    storageDriver,
    blobStoreLocalDir,
    blobStoreS3Region: env['BLOB_STORE_S3_REGION'] ?? 'us-east-1',
    blobStoreS3Bucket: env['BLOB_STORE_S3_BUCKET'] ?? 'yesson-blobs',
    blobStoreS3ForcePathStyle: env['BLOB_STORE_S3_FORCE_PATH_STYLE'] !== 'false',
    blobStoreGdriveFolderId: env['BLOB_STORE_GDRIVE_FOLDER_ID'] ?? 'root',
    localOnly,
    ...(securityPreset ? { securityPreset } : {}),
    ...(securityPolicyFile ? { securityPolicyFile } : {}),
    explicitEnvKeys,
    localDataDir,
    backupRoot,
    serveWebDist,
    webDistDir,
    hostAdminAllowLoopback,
    hostAdminLoopbackOnly,
    authSecret,
    authBaseUrl,
    authTrustedOrigins: parseTrustedOrigins(env['AUTH_TRUSTED_ORIGINS']),
    corsAllowedOrigins,
    allowNativeClients,
    trustProxy,
    ipAllowlist,
    ipDenylist,
    egressAllowedDomains,
    egressDeniedDomains,
    csrfRequireDoubleSubmit,
    hstsMaxAgeSeconds,
    ...(usercontentOrigin ? { usercontentOrigin } : {}),
    blobSignedUrlTtlSeconds,
    encryptionKeys,
    encryptionActiveKid,
    sessionIdleTtlSeconds,
    sessionAbsoluteTtlSeconds,
    webauthnRpId: env['WEBAUTHN_RP_ID']?.trim() || deriveRpIdFromBaseUrl(authBaseUrl),
    webauthnRpName: env['WEBAUTHN_RP_NAME']?.trim() || 'Yesson',
    requireAuth,
    allowActorSpoofing,
    smtpPort: Number(env['SMTP_PORT'] ?? '587'),
    smtpSecure: env['SMTP_SECURE'] === 'true',
    smtpFrom: env['SMTP_FROM'] ?? 'noreply@yesson.local',
    exportMirrorEnabled: env['EXPORT_MIRROR_ENABLED'] === 'true',
    exportMirrorSchedule: env['EXPORT_MIRROR_SCHEDULE'] ?? '0 2 * * *',
    publicApiRateLimitMax: tightenLimit(
      envPublicApiRateLimitMax,
      policyRl?.public_api_per_minute ?? policyControls?.public_api_rate_limit_per_minute,
    ),
    publicApiRateLimitWindowMs: Number(env['PUBLIC_API_RATE_LIMIT_WINDOW_MS'] ?? '60000'),
    authRateLimitMax: tightenLimit(
      envAuthRateLimitMax,
      policyRl?.auth_per_minute ?? policyControls?.auth_rate_limit_per_minute,
    ),
    authRateLimitWindowMs: parsePositiveInt(
      env['AUTH_RATE_LIMIT_WINDOW_MS'],
      60_000,
      'AUTH_RATE_LIMIT_WINDOW_MS',
    ),
    internalApiRateLimitMax: tightenLimit(
      envInternalApiRateLimitMax,
      policyRl?.internal_api_per_minute,
    ),
    internalApiRateLimitWindowMs: parsePositiveInt(
      env['INTERNAL_API_RATE_LIMIT_WINDOW_MS'],
      60_000,
      'INTERNAL_API_RATE_LIMIT_WINDOW_MS',
    ),
    searchRateLimitMax: tightenLimit(envSearchRateLimitMax, policyRl?.search_per_minute),
    searchRateLimitWindowMs: parsePositiveInt(
      env['SEARCH_RATE_LIMIT_WINDOW_MS'],
      60_000,
      'SEARCH_RATE_LIMIT_WINDOW_MS',
    ),
    uploadsRateLimitMax: tightenLimit(envUploadsRateLimitMax, policyRl?.uploads_per_minute),
    uploadsRateLimitWindowMs: parsePositiveInt(
      env['UPLOADS_RATE_LIMIT_WINDOW_MS'],
      60_000,
      'UPLOADS_RATE_LIMIT_WINDOW_MS',
    ),
    publicFormRateLimitMax: tightenLimit(
      envPublicFormRateLimitMax,
      policyRl?.public_forms_per_minute,
    ),
    publicFormRateLimitWindowMs: parsePositiveInt(
      env['PUBLIC_FORM_RATE_LIMIT_WINDOW_MS'],
      60_000,
      'PUBLIC_FORM_RATE_LIMIT_WINDOW_MS',
    ),
    wsUpgradeRateLimitMax: tightenLimit(envWsUpgradeRateLimitMax, policyRl?.ws_upgrade_per_minute),
    wsUpgradeRateLimitWindowMs: parsePositiveInt(
      env['WS_UPGRADE_RATE_LIMIT_WINDOW_MS'],
      60_000,
      'WS_UPGRADE_RATE_LIMIT_WINDOW_MS',
    ),
    authLockoutThreshold: parsePositiveInt(
      env['AUTH_LOCKOUT_THRESHOLD'],
      5,
      'AUTH_LOCKOUT_THRESHOLD',
    ),
    authLockoutBaseSeconds: parsePositiveInt(
      env['AUTH_LOCKOUT_BASE_SECONDS'],
      60,
      'AUTH_LOCKOUT_BASE_SECONDS',
    ),
    authLockoutMaxSeconds: parsePositiveInt(
      env['AUTH_LOCKOUT_MAX_SECONDS'],
      3_600,
      'AUTH_LOCKOUT_MAX_SECONDS',
    ),
  };

  if (env['DATABASE_URL']) {
    config.databaseUrl = env['DATABASE_URL'];
  }
  if (env['VALKEY_URL']) {
    config.valkeyUrl = env['VALKEY_URL'];
  }
  if (env['BLOB_STORE_S3_ENDPOINT']) {
    config.blobStoreS3Endpoint = env['BLOB_STORE_S3_ENDPOINT'];
  }
  if (env['BLOB_STORE_S3_ACCESS_KEY_ID']) {
    config.blobStoreS3AccessKeyId = env['BLOB_STORE_S3_ACCESS_KEY_ID'];
  }
  if (env['BLOB_STORE_S3_SECRET_ACCESS_KEY']) {
    config.blobStoreS3SecretAccessKey = env['BLOB_STORE_S3_SECRET_ACCESS_KEY'];
  }
  if (env['BLOB_STORE_GDRIVE_ACCESS_TOKEN']) {
    config.blobStoreGdriveAccessToken = env['BLOB_STORE_GDRIVE_ACCESS_TOKEN'];
  }
  if (env['BLOB_STORE_GDRIVE_CLIENT_ID']) {
    config.blobStoreGdriveClientId = env['BLOB_STORE_GDRIVE_CLIENT_ID'];
  }
  if (env['BLOB_STORE_GDRIVE_CLIENT_SECRET']) {
    config.blobStoreGdriveClientSecret = env['BLOB_STORE_GDRIVE_CLIENT_SECRET'];
  }
  if (env['BLOB_STORE_GDRIVE_REFRESH_TOKEN']) {
    config.blobStoreGdriveRefreshToken = env['BLOB_STORE_GDRIVE_REFRESH_TOKEN'];
  }
  if (env['BLOB_STORE_GDRIVE_TOKEN_URL']) {
    config.blobStoreGdriveTokenUrl = env['BLOB_STORE_GDRIVE_TOKEN_URL'];
  }
  if (env['BLOB_STORE_GDRIVE_API_BASE_URL']) {
    config.blobStoreGdriveApiBaseUrl = env['BLOB_STORE_GDRIVE_API_BASE_URL'];
  }
  if (env['BLOB_STORE_GDRIVE_UPLOAD_BASE_URL']) {
    config.blobStoreGdriveUploadBaseUrl = env['BLOB_STORE_GDRIVE_UPLOAD_BASE_URL'];
  }
  if (rawHostAdminToken && rawHostAdminToken.length > 0) {
    config.hostAdminToken = rawHostAdminToken;
  }
  if (env['BOOTSTRAP_TOKEN'] && env['BOOTSTRAP_TOKEN'].trim().length > 0) {
    config.bootstrapToken = env['BOOTSTRAP_TOKEN'].trim();
  }
  if (env['GOOGLE_CLIENT_ID']) {
    config.googleClientId = env['GOOGLE_CLIENT_ID'];
  }
  if (env['GOOGLE_CLIENT_SECRET']) {
    config.googleClientSecret = env['GOOGLE_CLIENT_SECRET'];
  }
  if (env['SMTP_HOST']) {
    config.smtpHost = env['SMTP_HOST'];
  }
  if (env['SMTP_USER']) {
    config.smtpUser = env['SMTP_USER'];
  }
  if (env['SMTP_PASS']) {
    config.smtpPass = env['SMTP_PASS'];
  }
  if (env['EXPORT_MIRROR_WORKSPACE_ID']) {
    config.exportMirrorWorkspaceId = env['EXPORT_MIRROR_WORKSPACE_ID'];
  }
  if (env['EXPORT_MIRROR_OUT_DIR']) {
    config.exportMirrorOutDir = path.resolve(env['EXPORT_MIRROR_OUT_DIR']);
  }

  return config;
}
