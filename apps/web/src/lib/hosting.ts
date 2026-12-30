import {
  CreateHostBackupResponseSchema,
  DeleteRcloneRemoteResponseSchema,
  GDriveConfigResponseSchema,
  GDriveTestResultSchema,
  HostBackupListResponseSchema,
  HostDrConfigResponseSchema,
  HostDrScheduleConfigSchema,
  HostModeSwitchExecuteResponseSchema,
  HostModeSwitchPlanResponseSchema,
  HostNetworkDiagnosticsResponseSchema,
  HostRestoreDrillListResponseSchema,
  HostRestoreDrillReportSchema,
  HostStatusResponseSchema,
  HostUpdatesCheckResponseSchema,
  HostUpgradeStatusResponseSchema,
  PrepareHostUpgradeResponseSchema,
  RcloneRemoteSummarySchema,
  RcloneRemoteTestResponseSchema,
  RollbackHostUpgradeResponseSchema,
  StorageCutoverResponseSchema,
  StorageMigrationJobSchema,
  StorageMigrationListResponseSchema,
  type CreateHostBackupRequest,
  type CreateHostBackupResponse,
  type DeleteRcloneRemoteResponse,
  type GDriveConfigResponse,
  type GDriveTestResult,
  type HostBackupListResponse,
  type HostDrConfigResponse,
  type HostDrScheduleConfig,
  type HostModeSwitchExecuteRequest,
  type HostModeSwitchExecuteResponse,
  type HostModeSwitchPlanRequest,
  type HostModeSwitchPlanResponse,
  type HostNetworkDiagnosticsResponse,
  type HostRestoreDrillListResponse,
  type HostRestoreDrillReport,
  type HostStatusResponse,
  type HostUpdatesCheckResponse,
  type HostUpgradeStatusResponse,
  type LanTlsPath,
  type PrepareHostUpgradeRequest,
  type PrepareHostUpgradeResponse,
  type RcloneRemoteSummary,
  type RcloneRemoteTestResponse,
  type RollbackHostUpgradeRequest,
  type RollbackHostUpgradeResponse,
  type RunRestoreDrillRequest,
  type SecurityPreset,
  type StartStorageMigrationRequest,
  type StorageCutoverRequest,
  type StorageCutoverResponse,
  type StorageMigrationJob,
  type StorageMigrationListResponse,
  type TestGDriveConnectivityRequest,
  type UpdateHostDrScheduleRequest,
  type UpsertGDriveConfigRequest,
  type UpsertRcloneRemoteRequest,
} from '@yesson/contracts';
import { desktopTestServer, type ServerProbeResult } from './desktop-bridge';
import { renderQrSvg } from './qr-svg';
import { getServerRootUrl, normalizeServerUrl } from './server-config';

// ---------------------------------------------------------------------------
// Host Control-Plane HTTP Client (`/host-admin/*`)
// Strictly uses `credentials: 'omit'` so workspace cookies are NEVER sent.
// ---------------------------------------------------------------------------

export type HostPortalAuthConfig =
  { mode: 'host_token'; token: string } | { mode: 'local_ipc' } | { mode: 'none' };

export class HostingApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'HostingApiError';
    this.status = status;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

export function buildHostAdminHeaders(
  auth: HostPortalAuthConfig,
  extraHeaders?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = {
    ...(extraHeaders ?? {}),
  };
  if (auth.mode === 'host_token' && auth.token.trim().length > 0) {
    headers['X-Host-Admin-Token'] = auth.token.trim();
  } else if (auth.mode === 'local_ipc') {
    headers['X-Yesson-Host-Ipc'] = '1';
  }
  return headers;
}

function resolveHostBaseUrl(overrideBaseUrl?: string | null): string {
  if (overrideBaseUrl && overrideBaseUrl.trim().length > 0) {
    return normalizeServerUrl(overrideBaseUrl);
  }
  return getServerRootUrl();
}

async function hostAdminRequest<T>(
  path: string,
  auth: HostPortalAuthConfig,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: unknown;
    baseUrl?: string | null | undefined;
    fetchImpl?: typeof fetch | undefined;
    parse: (raw: unknown) => T;
  },
): Promise<T> {
  const base = resolveHostBaseUrl(options.baseUrl);
  const url = `${base}${path}`;
  const method = options.method ?? 'GET';
  const hasBody = options.body !== undefined;
  const headers = buildHostAdminHeaders(
    auth,
    hasBody ? { 'Content-Type': 'application/json' } : undefined,
  );
  const fetchFn = options.fetchImpl ?? fetch;

  const res = await fetchFn(url, {
    method,
    credentials: 'omit',
    headers,
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  });

  if (!res.ok) {
    let code = 'request_failed';
    let message = `Host admin request failed (HTTP ${res.status})`;
    let details: Record<string, unknown> | undefined;
    try {
      const errBody = (await res.json()) as {
        code?: string;
        message?: string;
        details?: Record<string, unknown>;
      };
      if (typeof errBody.code === 'string') code = errBody.code;
      if (typeof errBody.message === 'string') message = errBody.message;
      if (errBody.details && typeof errBody.details === 'object') details = errBody.details;
    } catch {
      // Ignore non-JSON error bodies
    }
    throw new HostingApiError(res.status, code, message, details);
  }

  const raw = (await res.json()) as unknown;
  return options.parse(raw);
}

export async function fetchHostStatus(
  auth: HostPortalAuthConfig,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<HostStatusResponse> {
  return hostAdminRequest('/host-admin/status', auth, {
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => HostStatusResponseSchema.parse(raw),
  });
}

export async function fetchHostNetworkDiagnostics(
  auth: HostPortalAuthConfig,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<HostNetworkDiagnosticsResponse> {
  return hostAdminRequest('/host-admin/diagnostics/network', auth, {
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => HostNetworkDiagnosticsResponseSchema.parse(raw),
  });
}

export async function fetchHostBackups(
  auth: HostPortalAuthConfig,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<HostBackupListResponse> {
  return hostAdminRequest('/host-admin/backups', auth, {
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => HostBackupListResponseSchema.parse(raw),
  });
}

export async function createHostBackup(
  auth: HostPortalAuthConfig,
  payload: Partial<CreateHostBackupRequest> = {},
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<CreateHostBackupResponse> {
  return hostAdminRequest('/host-admin/backups', auth, {
    method: 'POST',
    body: {
      kind: payload.kind ?? 'full',
      ...(payload.label?.trim() ? { label: payload.label.trim() } : {}),
      include_blobs: payload.include_blobs ?? true,
    },
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => CreateHostBackupResponseSchema.parse(raw),
  });
}

export async function fetchHostUpgradeStatus(
  auth: HostPortalAuthConfig,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<HostUpgradeStatusResponse> {
  return hostAdminRequest('/host-admin/upgrade/status', auth, {
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => HostUpgradeStatusResponseSchema.parse(raw),
  });
}

export async function fetchHostUpdatesCheck(
  auth: HostPortalAuthConfig,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<HostUpdatesCheckResponse> {
  return hostAdminRequest('/host-admin/updates/check', auth, {
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => HostUpdatesCheckResponseSchema.parse(raw),
  });
}

export async function prepareHostUpgrade(
  auth: HostPortalAuthConfig,
  payload: PrepareHostUpgradeRequest,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<PrepareHostUpgradeResponse> {
  return hostAdminRequest('/host-admin/upgrade/prepare', auth, {
    method: 'POST',
    body: payload,
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => PrepareHostUpgradeResponseSchema.parse(raw),
  });
}

export async function rollbackHostUpgrade(
  auth: HostPortalAuthConfig,
  payload: RollbackHostUpgradeRequest,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<RollbackHostUpgradeResponse> {
  return hostAdminRequest('/host-admin/upgrade/rollback', auth, {
    method: 'POST',
    body: payload,
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => RollbackHostUpgradeResponseSchema.parse(raw),
  });
}

// ---------------------------------------------------------------------------
// MS-17 Part 2: Storage Migration, rclone DR, 5-Gate Restore Drill & Mode Switch
// ---------------------------------------------------------------------------

export async function fetchStorageMigrations(
  auth: HostPortalAuthConfig,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<StorageMigrationListResponse> {
  return hostAdminRequest('/host-admin/storage/migrations', auth, {
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => StorageMigrationListResponseSchema.parse(raw),
  });
}

export async function startStorageMigration(
  auth: HostPortalAuthConfig,
  payload: StartStorageMigrationRequest,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<StorageMigrationJob> {
  return hostAdminRequest('/host-admin/storage/migrations', auth, {
    method: 'POST',
    body: payload,
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => StorageMigrationJobSchema.parse(raw),
  });
}

export async function fetchStorageMigrationJob(
  auth: HostPortalAuthConfig,
  jobId: string,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<StorageMigrationJob> {
  return hostAdminRequest(`/host-admin/storage/migrations/${encodeURIComponent(jobId)}`, auth, {
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => StorageMigrationJobSchema.parse(raw),
  });
}

export async function cutoverStorageDriver(
  auth: HostPortalAuthConfig,
  payload: StorageCutoverRequest,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<StorageCutoverResponse> {
  return hostAdminRequest('/host-admin/storage/cutover', auth, {
    method: 'POST',
    body: payload,
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => StorageCutoverResponseSchema.parse(raw),
  });
}

export async function fetchHostDrConfig(
  auth: HostPortalAuthConfig,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<HostDrConfigResponse> {
  return hostAdminRequest('/host-admin/dr/config', auth, {
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => HostDrConfigResponseSchema.parse(raw),
  });
}

export async function updateHostDrSchedule(
  auth: HostPortalAuthConfig,
  payload: UpdateHostDrScheduleRequest,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<HostDrScheduleConfig> {
  return hostAdminRequest('/host-admin/dr/config', auth, {
    method: 'PUT',
    body: payload,
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => HostDrScheduleConfigSchema.parse(raw),
  });
}

export async function upsertRcloneRemote(
  auth: HostPortalAuthConfig,
  payload: UpsertRcloneRemoteRequest,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<RcloneRemoteSummary> {
  return hostAdminRequest('/host-admin/dr/remotes', auth, {
    method: 'POST',
    body: payload,
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => RcloneRemoteSummarySchema.parse(raw),
  });
}

export async function deleteRcloneRemote(
  auth: HostPortalAuthConfig,
  remoteId: string,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<DeleteRcloneRemoteResponse> {
  return hostAdminRequest(`/host-admin/dr/remotes/${encodeURIComponent(remoteId)}`, auth, {
    method: 'DELETE',
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => DeleteRcloneRemoteResponseSchema.parse(raw),
  });
}

export async function testRcloneRemote(
  auth: HostPortalAuthConfig,
  remoteId: string,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<RcloneRemoteTestResponse> {
  return hostAdminRequest(`/host-admin/dr/remotes/${encodeURIComponent(remoteId)}/test`, auth, {
    method: 'POST',
    body: {},
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => RcloneRemoteTestResponseSchema.parse(raw),
  });
}

export async function fetchRestoreDrills(
  auth: HostPortalAuthConfig,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<HostRestoreDrillListResponse> {
  return hostAdminRequest('/host-admin/dr/restore-drills', auth, {
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => HostRestoreDrillListResponseSchema.parse(raw),
  });
}

export async function runRestoreDrill(
  auth: HostPortalAuthConfig,
  payload: RunRestoreDrillRequest = {},
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<HostRestoreDrillReport> {
  return hostAdminRequest('/host-admin/dr/restore-drill', auth, {
    method: 'POST',
    body: payload,
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => HostRestoreDrillReportSchema.parse(raw),
  });
}

export async function planHostModeSwitch(
  auth: HostPortalAuthConfig,
  payload: HostModeSwitchPlanRequest,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<HostModeSwitchPlanResponse> {
  return hostAdminRequest('/host-admin/mode-switch/plan', auth, {
    method: 'POST',
    body: payload,
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => HostModeSwitchPlanResponseSchema.parse(raw),
  });
}

export async function executeHostModeSwitch(
  auth: HostPortalAuthConfig,
  payload: HostModeSwitchExecuteRequest,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<HostModeSwitchExecuteResponse> {
  return hostAdminRequest('/host-admin/mode-switch/execute', auth, {
    method: 'POST',
    body: payload,
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => HostModeSwitchExecuteResponseSchema.parse(raw),
  });
}

// ---------------------------------------------------------------------------
// MS-17 Part 3: Google Drive Tier-2/3 Production GA (ADR-0010 Option A)
// ---------------------------------------------------------------------------

export async function fetchGDriveConfig(
  auth: HostPortalAuthConfig,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<GDriveConfigResponse> {
  return hostAdminRequest('/host-admin/gdrive/config', auth, {
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => GDriveConfigResponseSchema.parse(raw),
  });
}

export async function saveGDriveConfig(
  auth: HostPortalAuthConfig,
  payload: UpsertGDriveConfigRequest,
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<GDriveConfigResponse> {
  return hostAdminRequest('/host-admin/gdrive/config', auth, {
    method: 'PUT',
    body: payload,
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => GDriveConfigResponseSchema.parse(raw),
  });
}

export async function testGDriveConnectivity(
  auth: HostPortalAuthConfig,
  payload: TestGDriveConnectivityRequest = {},
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<GDriveTestResult> {
  return hostAdminRequest('/host-admin/gdrive/test', auth, {
    method: 'POST',
    body: payload,
    baseUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    parse: (raw) => GDriveTestResultSchema.parse(raw),
  });
}

export interface WorkspaceIsolationProbeResult {
  isolated: boolean;
  httpStatus: number;
  reason: string | null;
  detail: string;
}

/**
 * Verifies the ADR-0009 trust boundary by calling `GET /host-admin/status` WITH browser
 * workspace cookies (`credentials: 'include'`) and WITHOUT any host-admin token.
 * Must receive HTTP 403 (`host_admin_workspace_cookie_forbidden`) when signed into a workspace,
 * or HTTP 401 when anonymous — NEVER HTTP 200.
 */
export async function probeWorkspaceCookieIsolation(
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<WorkspaceIsolationProbeResult> {
  const base = resolveHostBaseUrl(baseUrl);
  const fetchFn = fetchImpl ?? fetch;
  try {
    const res = await fetchFn(`${base}/host-admin/status`, {
      method: 'GET',
      credentials: 'include',
    });
    let reason: string | null = null;
    try {
      const body = (await res.json()) as { details?: { reason?: string } };
      if (typeof body.details?.reason === 'string') {
        reason = body.details.reason;
      }
    } catch {
      // Ignore non-JSON body
    }

    if (res.status === 403) {
      return {
        isolated: true,
        httpStatus: 403,
        reason,
        detail:
          'Workspace session cookies were rejected with HTTP 403 Forbidden (trust boundary intact).',
      };
    }
    if (res.status === 401) {
      return {
        isolated: true,
        httpStatus: 401,
        reason,
        detail:
          'Unauthenticated browser request was rejected with HTTP 401 Unauthorized (fail-closed intact).',
      };
    }
    return {
      isolated: false,
      httpStatus: res.status,
      reason,
      detail: `Unexpected HTTP ${res.status} response without host-admin credentials.`,
    };
  } catch (err) {
    return {
      isolated: true,
      httpStatus: 0,
      reason: 'server_unreachable',
      detail:
        err instanceof Error
          ? `Server unreachable (${err.message}); control plane remains fail-closed.`
          : 'Server unreachable; control plane remains fail-closed.',
    };
  }
}

export interface HealthVerificationResult {
  ok: boolean;
  httpStatus: number;
  latencyMs: number;
  status: string | null;
  version: string | null;
  postgres: string | null;
  valkey: string | null;
  storage: string | null;
  error: string | null;
}

export async function verifyServerHealth(
  baseUrl?: string | null,
  fetchImpl?: typeof fetch,
): Promise<HealthVerificationResult> {
  const base = resolveHostBaseUrl(baseUrl);
  const fetchFn = fetchImpl ?? fetch;
  const started = Date.now();
  try {
    const res = await fetchFn(`${base}/health`, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
    });
    const latencyMs = Math.max(1, Date.now() - started);
    const body = (await res.json().catch(() => ({}))) as {
      status?: string;
      version?: string;
      checks?: { postgres?: string; valkey?: string; storage?: string };
      services?: { postgres?: string; valkey?: string; storage?: string };
    };
    const svc = body.checks ?? body.services;
    const isHealthy = res.ok && body.status === 'ok';
    return {
      ok: isHealthy,
      httpStatus: res.status,
      latencyMs,
      status: typeof body.status === 'string' ? body.status : null,
      version: typeof body.version === 'string' ? body.version : null,
      postgres: typeof svc?.postgres === 'string' ? svc.postgres : null,
      valkey: typeof svc?.valkey === 'string' ? svc.valkey : null,
      storage: typeof svc?.storage === 'string' ? svc.storage : null,
      error: isHealthy
        ? null
        : `Health check returned HTTP ${res.status} (${body.status ?? 'unknown'})`,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: 0,
      latencyMs: Math.max(1, Date.now() - started),
      status: null,
      version: null,
      postgres: null,
      valkey: null,
      storage: null,
      error: err instanceof Error ? err.message : 'Unable to reach /health endpoint',
    };
  }
}

export interface HostConnectionTestResult extends ServerProbeResult {
  isHttps: boolean;
  isLoopback: boolean;
  pwaAndWebauthnReady: boolean;
  services: {
    postgres: string | null;
    valkey: string | null;
    storage: string | null;
  };
  hints: string[];
}

export async function testHostConnection(
  rawUrl: string,
  fetchImpl?: typeof fetch,
): Promise<HostConnectionTestResult> {
  let normalized: string;
  let parsed: URL;
  try {
    normalized = normalizeServerUrl(rawUrl);
    parsed = new URL(normalized);
  } catch (err) {
    return {
      ok: false,
      normalizedUrl: rawUrl.trim(),
      latencyMs: 0,
      version: null,
      healthStatus: null,
      error: err instanceof Error ? err.message : 'Invalid server URL',
      isHttps: false,
      isLoopback: false,
      pwaAndWebauthnReady: false,
      services: { postgres: null, valkey: null, storage: null },
      hints: ['Enter a full URL such as https://yesson.home.arpa or http://127.0.0.1:3001.'],
    };
  }

  const isHttps = parsed.protocol === 'https:';
  const host = parsed.hostname.toLowerCase();
  const isLoopback =
    host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  const pwaAndWebauthnReady = isHttps || isLoopback;
  const hints: string[] = [];

  if (!pwaAndWebauthnReady) {
    hints.push(
      'Plain http:// on a LAN/NAS address disables mobile PWA offline caching and WebAuthn Passkeys. Switch to Caddy Local CA, a custom TLS cert, or Tailscale HTTPS.',
    );
  }

  // Prefer native Tauri probe if available and no custom fetch mock was passed
  if (!fetchImpl && typeof window !== 'undefined') {
    const win = window as unknown as { __TAURI__?: unknown; __TAURI_INTERNALS__?: unknown };
    if (win.__TAURI__ || win.__TAURI_INTERNALS__) {
      const probe = await desktopTestServer(normalized);
      if (!probe.ok) {
        hints.push(
          'Verify Caddy and yesson-server containers are healthy (`docker compose ps`) and port 443/80 is allowed by your NAS firewall.',
        );
      }
      return {
        ...probe,
        isHttps,
        isLoopback,
        pwaAndWebauthnReady,
        services: { postgres: null, valkey: null, storage: null },
        hints,
      };
    }
  }

  const health = await verifyServerHealth(normalized, fetchImpl);
  if (!health.ok) {
    hints.push(
      'Confirm `docker compose -f docker-compose.prod.yml ps` shows healthy containers, DNS resolves to your NAS IP, and TLS certificates are trusted on this device.',
    );
  } else if (health.postgres && health.postgres !== 'up') {
    hints.push(`PostgreSQL status reported "${health.postgres}". Check Postgres container logs.`);
  }

  return {
    ok: health.ok,
    normalizedUrl: normalized,
    latencyMs: health.latencyMs,
    version: health.version,
    healthStatus: health.status,
    error: health.error,
    isHttps,
    isLoopback,
    pwaAndWebauthnReady,
    services: {
      postgres: health.postgres,
      valkey: health.valkey,
      storage: health.storage,
    },
    hints,
  };
}

// ---------------------------------------------------------------------------
// Mode 1: Entirely Offline (Local-Only) Profile & Obsidian Mirror
// ---------------------------------------------------------------------------

export type LocalBackupSchedule = 'daily' | 'weekly' | 'manual';
export type ObsidianMirrorSchedule = 'nightly' | 'hourly' | 'manual';

export interface OfflineLocalProfileConfig {
  localOnlyEnabled: boolean;
  dataDir: string;
  backupEnabled: boolean;
  backupSchedule: LocalBackupSchedule;
  backupRetentionCount: number;
  obsidianMirrorEnabled: boolean;
  obsidianMirrorPath: string;
  obsidianMirrorSchedule: ObsidianMirrorSchedule;
  lastLocalBackupAt: string | null;
  lastObsidianMirrorAt: string | null;
}

const OFFLINE_PROFILE_STORAGE_KEY = 'yesson.hosting.offlineProfile.v1';

export const DEFAULT_OFFLINE_LOCAL_PROFILE: OfflineLocalProfileConfig = {
  localOnlyEnabled: true,
  dataDir: '~/.yesson/data',
  backupEnabled: true,
  backupSchedule: 'daily',
  backupRetentionCount: 14,
  obsidianMirrorEnabled: true,
  obsidianMirrorPath: '~/Documents/Yesson-Obsidian-Mirror',
  obsidianMirrorSchedule: 'nightly',
  lastLocalBackupAt: null,
  lastObsidianMirrorAt: null,
};

export function loadOfflineLocalProfile(): OfflineLocalProfileConfig {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_OFFLINE_LOCAL_PROFILE };
    }
    const raw = window.localStorage.getItem(OFFLINE_PROFILE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_OFFLINE_LOCAL_PROFILE };
    const parsed = JSON.parse(raw) as Partial<OfflineLocalProfileConfig>;
    return {
      localOnlyEnabled: parsed.localOnlyEnabled ?? DEFAULT_OFFLINE_LOCAL_PROFILE.localOnlyEnabled,
      dataDir:
        typeof parsed.dataDir === 'string' && parsed.dataDir.trim().length > 0
          ? parsed.dataDir
          : DEFAULT_OFFLINE_LOCAL_PROFILE.dataDir,
      backupEnabled: parsed.backupEnabled ?? DEFAULT_OFFLINE_LOCAL_PROFILE.backupEnabled,
      backupSchedule:
        parsed.backupSchedule === 'daily' ||
        parsed.backupSchedule === 'weekly' ||
        parsed.backupSchedule === 'manual'
          ? parsed.backupSchedule
          : DEFAULT_OFFLINE_LOCAL_PROFILE.backupSchedule,
      backupRetentionCount:
        typeof parsed.backupRetentionCount === 'number' &&
        parsed.backupRetentionCount >= 1 &&
        parsed.backupRetentionCount <= 365
          ? Math.floor(parsed.backupRetentionCount)
          : DEFAULT_OFFLINE_LOCAL_PROFILE.backupRetentionCount,
      obsidianMirrorEnabled:
        parsed.obsidianMirrorEnabled ?? DEFAULT_OFFLINE_LOCAL_PROFILE.obsidianMirrorEnabled,
      obsidianMirrorPath:
        typeof parsed.obsidianMirrorPath === 'string' && parsed.obsidianMirrorPath.trim().length > 0
          ? parsed.obsidianMirrorPath
          : DEFAULT_OFFLINE_LOCAL_PROFILE.obsidianMirrorPath,
      obsidianMirrorSchedule:
        parsed.obsidianMirrorSchedule === 'nightly' ||
        parsed.obsidianMirrorSchedule === 'hourly' ||
        parsed.obsidianMirrorSchedule === 'manual'
          ? parsed.obsidianMirrorSchedule
          : DEFAULT_OFFLINE_LOCAL_PROFILE.obsidianMirrorSchedule,
      lastLocalBackupAt:
        typeof parsed.lastLocalBackupAt === 'string' ? parsed.lastLocalBackupAt : null,
      lastObsidianMirrorAt:
        typeof parsed.lastObsidianMirrorAt === 'string' ? parsed.lastObsidianMirrorAt : null,
    };
  } catch {
    return { ...DEFAULT_OFFLINE_LOCAL_PROFILE };
  }
}

export function saveOfflineLocalProfile(config: OfflineLocalProfileConfig): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(OFFLINE_PROFILE_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage errors
  }
}

export function buildObsidianMirrorCliCommand(workspaceId: string, mirrorPath: string): string {
  const safeWs = workspaceId.trim() || 'default-workspace';
  const safePath = mirrorPath.trim() || '~/Documents/Yesson-Obsidian-Mirror';
  return `yesson export mirror --workspace ${safeWs} --out "${safePath}"`;
}

// ---------------------------------------------------------------------------
// Mode 2: "Host Right Here" (Local / LAN Host) Helpers, QR & HTTPS-on-LAN
// ---------------------------------------------------------------------------

export interface FirewallChecklistItem {
  id: string;
  os: 'Windows' | 'macOS' | 'Linux';
  title: string;
  description: string;
  command: string;
}

export function buildLanConnectUrls(params: {
  lanIps: readonly string[];
  port: number;
  tlsPath: LanTlsPath | 'none';
  publicHttpsUrl?: string | null;
}): string[] {
  const urls: string[] = [];
  if (params.publicHttpsUrl && params.publicHttpsUrl.trim().length > 0) {
    try {
      urls.push(normalizeServerUrl(params.publicHttpsUrl));
    } catch {
      // ignore invalid custom URL
    }
  }
  const scheme = params.tlsPath === 'none' ? 'http' : 'https';
  for (const rawIp of params.lanIps) {
    const ip = rawIp.trim();
    if (!ip) continue;
    const isIpv6 = ip.includes(':');
    const hostPart = isIpv6 ? `[${ip}]` : ip;
    const defaultPort = scheme === 'https' ? 443 : 80;
    const effectivePort = scheme === 'https' && params.port === 3001 ? 443 : params.port;
    const suffix = effectivePort === defaultPort ? '' : `:${effectivePort}`;
    const candidate = `${scheme}://${hostPart}${suffix}`;
    if (!urls.includes(candidate)) {
      urls.push(candidate);
    }
  }
  return urls;
}

export function renderLanQrSvg(url: string): string | null {
  if (!url.trim()) return null;
  return renderQrSvg(url.trim(), {
    pixelSize: 184,
    label: `LAN connection QR code for ${url.trim()}`,
  });
}

export function buildFirewallChecklist(port: number, httpsPort = 443): FirewallChecklistItem[] {
  const safePort = Number.isInteger(port) && port > 0 && port <= 65535 ? port : 3001;
  const safeHttps =
    Number.isInteger(httpsPort) && httpsPort > 0 && httpsPort <= 65535 ? httpsPort : 443;
  return [
    {
      id: 'fw-windows',
      os: 'Windows',
      title: `Allow Private LAN inbound TCP ${safeHttps} & ${safePort}`,
      description: 'Open Windows Defender Firewall for Private networks only (never Public Wi-Fi).',
      command: `New-NetFirewallRule -DisplayName "Yesson Local Host" -Direction Inbound -Protocol TCP -LocalPort ${safeHttps},${safePort} -Profile Private -Action Allow`,
    },
    {
      id: 'fw-macos',
      os: 'macOS',
      title: 'Allow Yesson Desktop in macOS Application Firewall',
      description:
        'Accept the macOS incoming-connections prompt or allow the app bundle explicitly in System Settings → Network → Firewall.',
      command:
        'sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add /Applications/Yesson.app --unblockapp /Applications/Yesson.app',
    },
    {
      id: 'fw-linux',
      os: 'Linux',
      title: `Allow LAN subnet on TCP ${safeHttps} & ${safePort} via UFW`,
      description: 'Restrict inbound access to your private RFC1918 LAN CIDR.',
      command: `sudo ufw allow from 192.168.0.0/16 to any port ${safeHttps},${safePort} proto tcp comment "Yesson LAN"`,
    },
  ];
}

export interface LanHttpsGuideContent {
  id: LanTlsPath;
  title: string;
  badge: string;
  summary: string;
  steps: string[];
  snippetLabel: string;
  snippet: string;
}

export function buildLanHttpsGuide(
  tlsPath: LanTlsPath,
  options: {
    lanIp?: string;
    domain?: string;
    port?: number;
    certPath?: string;
    keyPath?: string;
  } = {},
): LanHttpsGuideContent {
  const lanIp = options.lanIp?.trim() || '192.168.1.42';
  const domain = options.domain?.trim() || 'yesson.local';
  const port = options.port ?? 3001;
  const certPath = options.certPath?.trim() || '/etc/caddy/certs/server.crt';
  const keyPath = options.keyPath?.trim() || '/etc/caddy/certs/server.key';

  if (tlsPath === 'caddy_local_ca') {
    return {
      id: 'caddy_local_ca',
      title: 'Caddy Local CA (Recommended for Home / Office LAN)',
      badge: 'Zero External Accounts',
      summary:
        'Caddy mints locally trusted HTTPS certificates for your LAN hostname and IP so phones and laptops get full PWA offline mode, Passkeys, and Secure cookies.',
      steps: [
        `Start Caddy with \`tls internal\` targeting your local host (${lanIp}:${port}).`,
        'Run `caddy trust` on the host machine to trust the Caddy Local Root CA.',
        'Export Caddy `root.crt` (from Caddy data directory `pki/authorities/local/root.crt`) and install it on iOS (Settings → Profile + Certificate Trust Settings) or Android (Settings → Security → CA certificate).',
        `Open https://${domain} (or https://${lanIp}) on LAN devices and verify the padlock icon.`,
      ],
      snippetLabel: 'Caddyfile (LAN Local CA)',
      snippet: `${domain}, ${lanIp} {\n  tls internal\n  reverse_proxy 127.0.0.1:${port}\n}`,
    };
  }

  if (tlsPath === 'custom_tls_cert') {
    return {
      id: 'custom_tls_cert',
      title: 'Custom TLS Certificate (Internal PKI / mkcert / Wildcard)',
      badge: 'Enterprise & Homelab PKI',
      summary:
        'Provide your own PEM certificate and private key signed by your organization CA or `mkcert` for seamless zero-warning HTTPS across managed devices.',
      steps: [
        `Place your fullchain certificate at \`${certPath}\` and private key at \`${keyPath}\` (chmod 600).`,
        'Set `YESSON_TLS_DIRECTIVE` in `.env` (or configure the paths in the Desktop Host Controller).',
        'Include both your primary hostname and `usercontent.<domain>` as Subject Alternative Names (SANs).',
        'Restart Caddy or the local host and confirm `/host-admin/diagnostics/network` reports `https_verified`.',
      ],
      snippetLabel: '.env / Caddyfile Directive',
      snippet: `YESSON_TLS_DIRECTIVE="${certPath} ${keyPath}"\nAUTH_BASE_URL=https://${domain}\nUSERCONTENT_ORIGIN=https://usercontent.${domain}`,
    };
  }

  return {
    id: 'tailscale_wireguard',
    title: 'Tailscale / WireGuard HTTPS (Zero Port Forwarding)',
    badge: 'Automatic MagicDNS TLS',
    summary:
      'Serve Yesson over your private encrypted mesh network with automatic Let’s Encrypt HTTPS certificates via Tailscale MagicDNS — zero router port forwarding and zero CA installs on phones.',
    steps: [
      'Install Tailscale on this host machine and your phones/laptops, and enable MagicDNS + HTTPS Certificates in the Tailscale admin console.',
      `Keep Yesson bound strictly to 127.0.0.1:${port} and run the Tailscale Serve command below.`,
      'Set `AUTH_BASE_URL` to your `https://<machine>.<tailnet>.ts.net` origin so Passkeys and Secure cookies match.',
      'Connect from any device on your tailnet over native trusted HTTPS.',
    ],
    snippetLabel: 'Tailscale Serve Command',
    snippet: `tailscale serve --bg --https=443 http://127.0.0.1:${port}\ntailscale serve status`,
  };
}

// ---------------------------------------------------------------------------
// Mode 3: Own NAS / Internal Server Interactive Docker Bundle Generator
// ---------------------------------------------------------------------------

export type NasTlsMode = 'internal' | 'acme' | 'custom_cert';
export type NasObjectStorageProfile = 'local-fs' | 'seaweedfs' | 'garage';

export interface NasBundleConfig {
  domain: string;
  usercontentDomain: string;
  tlsMode: NasTlsMode;
  acmeEmail: string;
  customCertPath: string;
  customKeyPath: string;
  httpPort: number;
  httpsPort: number;
  securityPreset: Exclude<SecurityPreset, 'local_only'>;
  enableMcp: boolean;
  enableValkey: boolean;
  objectStorage: NasObjectStorageProfile;
  postgresUser: string;
  postgresDb: string;
  appVersion: string;
  secrets: {
    authSecret: string;
    hostAdminToken: string;
    postgresPassword: string;
    s3AccessKey: string;
    s3SecretKey: string;
    garageRpcSecret: string;
  };
}

export interface GeneratedNasBundle {
  envFile: string;
  dockerComposeYml: string;
  caddyfile: string;
  garageToml: string | null;
  commands: {
    up: string;
    logs: string;
    backup: string;
    upgrade: string;
  };
  warnings: string[];
}

export function generateRandomHex(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function createDefaultNasBundleConfig(): NasBundleConfig {
  return {
    domain: 'yesson.home.arpa',
    usercontentDomain: 'usercontent.yesson.home.arpa',
    tlsMode: 'internal',
    acmeEmail: '',
    customCertPath: '/etc/caddy/certs/server.crt',
    customKeyPath: '/etc/caddy/certs/server.key',
    httpPort: 80,
    httpsPort: 443,
    securityPreset: 'medium',
    enableMcp: false,
    enableValkey: false,
    objectStorage: 'local-fs',
    postgresUser: 'yesson',
    postgresDb: 'yesson',
    appVersion: '0.1.0',
    secrets: {
      authSecret: generateRandomHex(32),
      hostAdminToken: generateRandomHex(32),
      postgresPassword: generateRandomHex(24),
      s3AccessKey: `yesson_${generateRandomHex(10)}`,
      s3SecretKey: generateRandomHex(32),
      garageRpcSecret: generateRandomHex(32),
    },
  };
}

function sanitizeHostValue(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/[^a-z0-9.-]/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
}

export function generateNasDeploymentBundle(config: NasBundleConfig): GeneratedNasBundle {
  const domain = sanitizeHostValue(config.domain, 'yesson.home.arpa');
  const usercontentDomain = sanitizeHostValue(config.usercontentDomain, `usercontent.${domain}`);
  const pgUser = config.postgresUser.trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'yesson';
  const pgDb = config.postgresDb.trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'yesson';
  const httpPort =
    Number.isInteger(config.httpPort) && config.httpPort >= 1 && config.httpPort <= 65535
      ? config.httpPort
      : 80;
  const httpsPort =
    Number.isInteger(config.httpsPort) && config.httpsPort >= 1 && config.httpsPort <= 65535
      ? config.httpsPort
      : 443;

  const warnings: string[] = [];
  if (usercontentDomain === domain) {
    warnings.push(
      'USERCONTENT_DOMAIN should differ from YESSON_DOMAIN (e.g. usercontent.' +
        domain +
        ') to preserve origin isolation for user uploads.',
    );
  }
  if (config.tlsMode === 'acme' && !config.acmeEmail.includes('@')) {
    warnings.push(
      'Provide a valid email address for Let’s Encrypt ACME certificate renewal alerts.',
    );
  }

  const tlsDirective =
    config.tlsMode === 'acme'
      ? config.acmeEmail.trim() || 'admin@example.com'
      : config.tlsMode === 'custom_cert'
        ? `${config.customCertPath.trim() || '/etc/caddy/certs/server.crt'} ${config.customKeyPath.trim() || '/etc/caddy/certs/server.key'}`
        : 'internal';

  const blobDriver = config.objectStorage === 'local-fs' ? 'local-fs' : 's3';
  const s3Endpoint =
    config.objectStorage === 'garage' ? 'http://garage:3900' : 'http://seaweedfs:8333';
  const s3Region = config.objectStorage === 'garage' ? 'garage' : 'us-east-1';

  const envLines: string[] = [
    '# Yesson NAS / Internal Server Production Configuration (Generated by Hosting Portal)',
    '# Keep this file chmod 600 and NEVER commit it to version control.',
    '',
    `APP_VERSION=${config.appVersion.trim() || '0.1.0'}`,
    `YESSON_DOMAIN=${domain}`,
    `YESSON_USERCONTENT_DOMAIN=${usercontentDomain}`,
    `YESSON_TLS_DIRECTIVE=${tlsDirective}`,
    `YESSON_HTTP_PORT=${httpPort}`,
    `YESSON_HTTPS_PORT=${httpsPort}`,
    `YESSON_SECURITY_PRESET=${config.securityPreset}`,
    `CORS_ALLOWED_ORIGINS=https://${domain}`,
    `TRUST_PROXY=1`,
    '',
    '# Cryptographic & Control-Plane Secrets (32-byte random)',
    `AUTH_SECRET=${config.secrets.authSecret}`,
    `HOST_ADMIN_TOKEN=${config.secrets.hostAdminToken}`,
    'HOST_ADMIN_ALLOW_LOOPBACK=false',
    'HOST_ADMIN_LOOPBACK_ONLY=false',
    '',
    '# PostgreSQL 17',
    `POSTGRES_USER=${pgUser}`,
    `POSTGRES_PASSWORD=${config.secrets.postgresPassword}`,
    `POSTGRES_DB=${pgDb}`,
    '',
    '# Optional Cache (Valkey 8)',
    `VALKEY_URL=${config.enableValkey ? 'redis://valkey:6379' : ''}`,
    '',
    '# Blob Storage',
    `BLOB_STORE_DRIVER=${blobDriver}`,
  ];

  if (blobDriver === 's3') {
    envLines.push(
      `BLOB_STORE_S3_ENDPOINT=${s3Endpoint}`,
      `BLOB_STORE_S3_REGION=${s3Region}`,
      'BLOB_STORE_S3_BUCKET=yesson-blobs',
      `BLOB_STORE_S3_ACCESS_KEY_ID=${config.secrets.s3AccessKey}`,
      `BLOB_STORE_S3_SECRET_ACCESS_KEY=${config.secrets.s3SecretKey}`,
      'BLOB_STORE_S3_FORCE_PATH_STYLE=true',
    );
  }

  if (config.enableMcp) {
    envLines.push(
      '',
      '# Streamable HTTP MCP Server (--profile mcp)',
      `MCP_ALLOWED_ORIGINS=https://${domain}`,
      `MCP_ALLOWED_HOSTS=${domain},yesson-mcp:3002`,
    );
  }

  const activeProfiles: string[] = [];
  if (config.enableMcp) activeProfiles.push('mcp');
  if (config.enableValkey) activeProfiles.push('valkey');
  if (config.objectStorage === 'seaweedfs') activeProfiles.push('seaweedfs');
  if (config.objectStorage === 'garage') activeProfiles.push('garage');

  const profileFlags = activeProfiles.map((p) => `--profile ${p}`).join(' ');
  const composePrefix = `docker compose -f docker-compose.prod.yml${profileFlags ? ` ${profileFlags}` : ''}`;

  const garageServiceBlock = `
  garage:
    image: dxflrs/garage:v1.0.1
    profiles:
      - garage
    restart: unless-stopped
    volumes:
      - ./garage.toml:/etc/garage.toml:ro
      - yesson_garage_meta:/var/lib/garage/meta
      - yesson_garage_data:/var/lib/garage/data
    healthcheck:
      test: ['CMD', '/garage', 'status']
      interval: 15s
      timeout: 5s
      retries: 8
      start_period: 10s
    networks:
      - yesson_internal`;

  const dockerComposeYml = `# Yesson Hardened NAS / Internal Server Compose Stack (ADR-0009 / MS-16)
# Generated for: https://${domain} (isolated blobs: https://${usercontentDomain})
name: yesson-prod

services:
  postgres:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: \${POSTGRES_USER:-${pgUser}}
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}
      POSTGRES_DB: \${POSTGRES_DB:-${pgDb}}
    volumes:
      - yesson_postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U \${POSTGRES_USER:-${pgUser}} -d \${POSTGRES_DB:-${pgDb}}']
      interval: 5s
      timeout: 5s
      retries: 12
      start_period: 10s
    networks:
      - yesson_internal

  yesson-server:
    image: \${YESSON_SERVER_IMAGE:-yesson-server:\${APP_VERSION:-0.1.0}}
    restart: unless-stopped
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp:rw,noexec,nosuid,size=256m
    depends_on:
      postgres:
        condition: service_healthy
    environment:
      NODE_ENV: production
      HOST: 0.0.0.0
      PORT: '3001'
      APP_VERSION: \${APP_VERSION:-0.1.0}
      SERVE_WEB_DIST: 'true'
      WEB_DIST_DIR: /app/web-dist
      DATABASE_URL: postgres://\${POSTGRES_USER:-${pgUser}}:\${POSTGRES_PASSWORD}@postgres:5432/\${POSTGRES_DB:-${pgDb}}
      VALKEY_URL: \${VALKEY_URL:-}
      ENABLE_PG_BOSS: 'true'
      ENABLE_HOCUSPOCUS: 'true'
      HOCUSPOCUS_PORT: '1234'
      REQUIRE_AUTH: 'true'
      AUTH_SECRET: \${AUTH_SECRET:?AUTH_SECRET is required}
      HOST_ADMIN_TOKEN: \${HOST_ADMIN_TOKEN:?HOST_ADMIN_TOKEN is required}
      HOST_ADMIN_ALLOW_LOOPBACK: 'false'
      HOST_ADMIN_LOOPBACK_ONLY: 'false'
      AUTH_BASE_URL: https://\${YESSON_DOMAIN:-${domain}}
      USERCONTENT_ORIGIN: https://\${YESSON_USERCONTENT_DOMAIN:-${usercontentDomain}}
      CORS_ALLOWED_ORIGINS: \${CORS_ALLOWED_ORIGINS:-https://${domain}}
      TRUST_PROXY: \${TRUST_PROXY:-1}
      YESSON_SECURITY_PRESET: \${YESSON_SECURITY_PRESET:-${config.securityPreset}}
      YESSON_DATA_DIR: /var/lib/yesson
      BLOB_STORE_DRIVER: \${BLOB_STORE_DRIVER:-${blobDriver}}
      BLOB_STORE_LOCAL_DIR: /var/lib/yesson/blobs
      BACKUP_ROOT: /var/lib/yesson/backups
      BLOB_STORE_S3_ENDPOINT: \${BLOB_STORE_S3_ENDPOINT:-${s3Endpoint}}
      BLOB_STORE_S3_REGION: \${BLOB_STORE_S3_REGION:-${s3Region}}
      BLOB_STORE_S3_BUCKET: \${BLOB_STORE_S3_BUCKET:-yesson-blobs}
      BLOB_STORE_S3_ACCESS_KEY_ID: \${BLOB_STORE_S3_ACCESS_KEY_ID:-}
      BLOB_STORE_S3_SECRET_ACCESS_KEY: \${BLOB_STORE_S3_SECRET_ACCESS_KEY:-}
      BLOB_STORE_S3_FORCE_PATH_STYLE: 'true'
    volumes:
      - yesson_server_data:/var/lib/yesson
    healthcheck:
      test:
        [
          'CMD',
          'node',
          '-e',
          "fetch('http://127.0.0.1:3001/health').then(async (r) => { if (!r.ok) process.exit(1); const b = await r.json(); process.exit(b && b.status === 'ok' ? 0 : 1); }).catch(() => process.exit(1));",
        ]
      interval: 15s
      timeout: 5s
      retries: 5
      start_period: 20s
    networks:
      - yesson_internal

  yesson-mcp:
    image: \${YESSON_MCP_IMAGE:-yesson-mcp:\${APP_VERSION:-0.1.0}}
    profiles:
      - mcp
    restart: unless-stopped
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp:rw,noexec,nosuid,size=64m
    depends_on:
      yesson-server:
        condition: service_healthy
    environment:
      NODE_ENV: production
      MCP_HOST: 0.0.0.0
      MCP_PORT: '3002'
      YESSON_API_URL: http://yesson-server:3001
      MCP_ALLOWED_ORIGINS: \${MCP_ALLOWED_ORIGINS:-https://${domain}}
      MCP_ALLOWED_HOSTS: \${MCP_ALLOWED_HOSTS:-${domain},yesson-mcp:3002}
    networks:
      - yesson_internal

  valkey:
    image: valkey/valkey:8-alpine
    profiles:
      - valkey
    restart: unless-stopped
    command: ['valkey-server', '--appendonly', 'yes']
    volumes:
      - yesson_valkey_data:/data
    healthcheck:
      test: ['CMD', 'valkey-cli', 'ping']
      interval: 5s
      timeout: 3s
      retries: 10
    networks:
      - yesson_internal

  seaweedfs:
    image: chrislusf/seaweedfs:latest
    profiles:
      - seaweedfs
    restart: unless-stopped
    command: ['server', '-dir=/data', '-s3', '-s3.port=8333', '-master.volumeSizeLimitMB=1024']
    volumes:
      - yesson_seaweedfs_data:/data
    healthcheck:
      test: ['CMD-SHELL', 'wget -qO- http://127.0.0.1:9333/cluster/status >/dev/null 2>&1 || exit 1']
      interval: 10s
      timeout: 5s
      retries: 10
    networks:
      - yesson_internal${garageServiceBlock}

  caddy:
    image: caddy:2.9-alpine
    restart: unless-stopped
    depends_on:
      yesson-server:
        condition: service_healthy
    ports:
      - '\${YESSON_HTTP_PORT:-${httpPort}}:80'
      - '\${YESSON_HTTPS_PORT:-${httpsPort}}:443'
      - '\${YESSON_HTTPS_PORT:-${httpsPort}}:443/udp'
    environment:
      YESSON_DOMAIN: \${YESSON_DOMAIN:-${domain}}
      YESSON_USERCONTENT_DOMAIN: \${YESSON_USERCONTENT_DOMAIN:-${usercontentDomain}}
      YESSON_TLS_DIRECTIVE: \${YESSON_TLS_DIRECTIVE:-${tlsDirective}}
      YESSON_MCP_UPSTREAM: yesson-mcp:3002
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro${config.tlsMode === 'custom_cert' ? '\n      - ./certs:/etc/caddy/certs:ro' : ''}
      - yesson_caddy_data:/data
      - yesson_caddy_config:/config
    networks:
      - yesson_internal

networks:
  yesson_internal:
    driver: bridge

volumes:
  yesson_postgres_data:
  yesson_server_data:
  yesson_valkey_data:
  yesson_seaweedfs_data:
  yesson_garage_meta:
  yesson_garage_data:
  yesson_caddy_data:
  yesson_caddy_config:
`;

  const caddyfile = `# Yesson NAS / Internal Server Caddyfile (ADR-0009 / MS-16)
{$YESSON_DOMAIN:${domain}} {
	tls {$YESSON_TLS_DIRECTIVE:${tlsDirective}}
	encode zstd gzip

	handle_path /ws* {
		reverse_proxy yesson-server:1234
	}

	@mcp path /mcp /mcp/* /.well-known/oauth-protected-resource /.well-known/oauth-protected-resource/*
	handle @mcp {
		reverse_proxy {$YESSON_MCP_UPSTREAM:yesson-mcp:3002}
	}

	handle {
		reverse_proxy yesson-server:3001
	}
}

# Isolated user-uploaded content origin (zero cookies, strict sandbox CSP)
{$YESSON_USERCONTENT_DOMAIN:${usercontentDomain}} {
	tls {$YESSON_TLS_DIRECTIVE:${tlsDirective}}

	header {
		Content-Security-Policy "default-src 'none'; sandbox"
		X-Content-Type-Options "nosniff"
		X-Frame-Options "DENY"
		Referrer-Policy "no-referrer"
		Cross-Origin-Resource-Policy "cross-origin"
		-Server
	}

	@allowed_blob {
		method GET HEAD
		path /internal/blobs/*
	}

	handle @allowed_blob {
		reverse_proxy yesson-server:3001 {
			header_up -Cookie
		}
	}

	handle {
		respond "Not Found" 404
	}
}
`;

  const garageToml =
    config.objectStorage === 'garage'
      ? `# Garage S3-Compatible Single-Node NAS Configuration (AGPL-3.0 / OSI)
metadata_dir = "/var/lib/garage/meta"
data_dir = "/var/lib/garage/data"
db_engine = "sqlite"
replication_factor = 1

rpc_bind_addr = "[::]:3901"
rpc_public_addr = "127.0.0.1:3901"
rpc_secret = "${config.secrets.garageRpcSecret}"

[s3_api]
s3_region = "garage"
api_bind_addr = "[::]:3900"
root_domain = ".s3.garage.localhost"
`
      : null;

  return {
    envFile: `${envLines.join('\n')}\n`,
    dockerComposeYml,
    caddyfile,
    garageToml,
    commands: {
      up: `${composePrefix} up -d`,
      logs: `${composePrefix} logs -f yesson-server caddy`,
      backup: `${composePrefix} exec -T postgres pg_dump -U ${pgUser} -Fc ${pgDb} > yesson-backup.dump`,
      upgrade: `${composePrefix} pull && ${composePrefix} up -d`,
    },
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Formatting & File Download Helpers
// ---------------------------------------------------------------------------

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return 'Unknown';
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let val = bytes / 1024;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
}

export function formatUptime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return 'Offline';
  }
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function suggestNextReleaseVersion(currentVersion: string): string {
  const match = currentVersion.trim().match(/^(\d+)\.(\d+)\.(\d+)(.*)$/);
  if (!match) return '0.2.0';
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  return `${major}.${minor}.${patch + 1}`;
}

export function downloadTextFile(
  filename: string,
  content: string,
  mime = 'text/plain;charset=utf-8',
): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export * from './hosting-presets';
