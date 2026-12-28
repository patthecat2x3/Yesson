import type { ServerProfile } from './server-config';

export interface DesktopConfig {
  activeServerUrl: string | null;
  activeWsUrl: string | null;
  profiles: ServerProfile[];
  quickSearchShortcut: string;
  quickCaptureShortcut: string;
  closeToTray: boolean;
  nativeNotifications: boolean;
  onboardingCompleted: boolean;
}

export interface ServerProbeResult {
  ok: boolean;
  normalizedUrl: string;
  latencyMs: number;
  version: string | null;
  healthStatus: string | null;
  error: string | null;
}

export const DEFAULT_DESKTOP_CONFIG: DesktopConfig = {
  activeServerUrl: null,
  activeWsUrl: null,
  profiles: [],
  quickSearchShortcut: 'CmdOrControl+Shift+Space',
  quickCaptureShortcut: 'CmdOrControl+Shift+K',
  closeToTray: true,
  nativeNotifications: true,
  onboardingCompleted: false,
};

interface TauriGlobal {
  core?: {
    invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  event?: {
    listen: <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;
  };
}

function getTauriGlobal(): TauriGlobal | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    __TAURI__?: TauriGlobal;
    __TAURI_INTERNALS__?: {
      invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
    };
  };
  if (win.__TAURI__?.core?.invoke) {
    return win.__TAURI__;
  }
  if (win.__TAURI_INTERNALS__?.invoke) {
    return {
      core: { invoke: win.__TAURI_INTERNALS__.invoke },
      ...(win.__TAURI__?.event ? { event: win.__TAURI__.event } : {}),
    };
  }
  return null;
}

/**
 * Returns true only when running inside the Tauri v2 Desktop WebView.
 * Always returns false in standard browsers and Playwright web E2E tests.
 */
export function isDesktopApp(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    __TAURI__?: unknown;
    __TAURI_INTERNALS__?: unknown;
  };
  return Boolean(win.__TAURI_INTERNALS__ || win.__TAURI__);
}

export async function invokeDesktop<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T | null> {
  const tauri = getTauriGlobal();
  if (!tauri?.core?.invoke) return null;
  return tauri.core.invoke<T>(cmd, args);
}

export async function listenDesktopEvent<T>(
  eventName: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  const tauri = getTauriGlobal();
  if (!tauri?.event?.listen) {
    return () => {};
  }
  return tauri.event.listen<T>(eventName, (ev) => {
    handler(ev.payload);
  });
}

export async function desktopGetConfig(): Promise<DesktopConfig> {
  const cfg = await invokeDesktop<DesktopConfig>('desktop_get_config');
  return cfg ?? { ...DEFAULT_DESKTOP_CONFIG };
}

export async function desktopSaveConfig(config: DesktopConfig): Promise<DesktopConfig> {
  const saved = await invokeDesktop<DesktopConfig>('desktop_save_config', { config });
  return saved ?? config;
}

export async function desktopUpdateShortcuts(
  quickSearchShortcut: string,
  quickCaptureShortcut: string,
): Promise<DesktopConfig> {
  const updated = await invokeDesktop<DesktopConfig>('desktop_update_shortcuts', {
    quickSearchShortcut,
    quickCaptureShortcut,
  });
  if (!updated) {
    return {
      ...DEFAULT_DESKTOP_CONFIG,
      quickSearchShortcut,
      quickCaptureShortcut,
    };
  }
  return updated;
}

export async function desktopTestServer(rawUrl: string): Promise<ServerProbeResult> {
  const res = await invokeDesktop<ServerProbeResult>('desktop_test_server', { rawUrl });
  if (res) return res;

  // Browser fallback probe when running outside Tauri
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  const started = Date.now();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        ok: false,
        normalizedUrl: trimmed,
        latencyMs: 0,
        version: null,
        healthStatus: null,
        error: 'Enter a valid http:// or https:// self-hosted server URL',
      };
    }
    const base = parsed.toString().replace(/\/+$/, '');
    const response = await fetch(`${base}/health`);
    const latencyMs = Math.max(1, Date.now() - started);
    if (!response.ok) {
      return {
        ok: false,
        normalizedUrl: base,
        latencyMs,
        version: null,
        healthStatus: null,
        error: `Server returned HTTP ${response.status}`,
      };
    }
    const body = (await response.json().catch(() => ({}))) as {
      status?: string;
      version?: string;
    };
    return {
      ok: true,
      normalizedUrl: base,
      latencyMs,
      version: typeof body.version === 'string' ? body.version : null,
      healthStatus: typeof body.status === 'string' ? body.status : null,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      normalizedUrl: trimmed,
      latencyMs: Math.max(0, Date.now() - started),
      version: null,
      healthStatus: null,
      error: err instanceof Error ? err.message : 'Connection failed',
    };
  }
}

export async function desktopSendNotification(input: {
  title: string;
  body: string;
}): Promise<void> {
  await invokeDesktop<void>('desktop_send_notification', {
    title: input.title,
    body: input.body,
  });
}

export async function desktopTakePendingDeepLink(): Promise<string | null> {
  return invokeDesktop<string | null>('desktop_take_pending_deep_link');
}

export async function desktopShowMainWindow(): Promise<void> {
  await invokeDesktop<void>('desktop_show_main_window');
}

// ---------------------------------------------------------------------------
// Local-Host Lifecycle Controller IPC Bridge (ADR-0009 / MS-16)
// ---------------------------------------------------------------------------

export type DesktopHostLifecycleState =
  'bootstrap' | 'stopped' | 'starting' | 'running' | 'degraded' | 'stopping' | 'crashed';

export type DesktopHostBindMode = 'local_only' | 'lan';

export type DesktopHostLanTlsMode =
  'none' | 'caddy_local_ca' | 'custom_tls_cert' | 'tailscale_wireguard';

export type DesktopHostLanHttpsStatus =
  'https_verified' | 'loopback_secure_origin' | 'insecure_lan_http' | 'unconfigured';

export type DesktopHostLogLevel = 'debug' | 'info' | 'warn' | 'error';

export type DesktopHostLogComponent = 'supervisor' | 'postgres' | 'server' | 'bootstrap';

export interface DesktopHostLogEntry {
  seq: number;
  timestampMs: number;
  level: DesktopHostLogLevel;
  component: DesktopHostLogComponent;
  message: string;
  redacted: boolean;
}

export interface DesktopHostPortAllocation {
  serverPort: number;
  hocuspocusPort: number;
  postgresPort: number;
  reallocated: string[];
}

export interface DesktopHostManagedProcessStatus {
  name: string;
  running: boolean;
  pid: number | null;
  restartCount: number;
  lastExitCode: number | null;
  lastError: string | null;
}

export interface DesktopHostLanStatusSummary {
  bindMode: DesktopHostBindMode;
  bindHost: string;
  requireAuth: boolean;
  lanTlsMode: DesktopHostLanTlsMode;
  httpsStatus: DesktopHostLanHttpsStatus;
  pwaAndWebauthnReady: boolean;
  primaryUrl: string;
  lanIpv4Addresses: string[];
  lanUrls: string[];
  supportedLanTlsPaths: string[];
  warnings: string[];
}

export interface DesktopHostConfig {
  dataDir: string;
  bindMode: DesktopHostBindMode;
  requireAuth: boolean;
  securityPreset: string;
  preferredServerPort: number;
  preferredHocuspocusPort: number;
  preferredPostgresPort: number;
  lanTlsMode: DesktopHostLanTlsMode;
  publicHttpsUrl: string | null;
  usercontentOrigin: string | null;
  customTlsCertPath: string | null;
  customTlsKeyPath: string | null;
  autoStartOnLaunch: boolean;
  crashRecovery: {
    enabled: boolean;
    maxRestartAttempts: number;
    crashWindowSecs: number;
    baseBackoffMs: number;
    maxBackoffMs: number;
    pollIntervalMs: number;
  };
  binaries: {
    postgresBin: string | null;
    postgresArgs: string[];
    pgCtlBin: string | null;
    initdbBin: string | null;
    serverBin: string | null;
    serverArgs: string[];
    webDistDir: string | null;
    workingDir: string | null;
  };
}

export interface DesktopHostStatusSnapshot {
  state: DesktopHostLifecycleState;
  bootstrapMode: boolean;
  bindMode: DesktopHostBindMode;
  bindHost: string;
  dataDir: string;
  requireAuth: boolean;
  securityPreset: string;
  ports: DesktopHostPortAllocation;
  postgres: DesktopHostManagedProcessStatus;
  server: DesktopHostManagedProcessStatus;
  lanStatus: DesktopHostLanStatusSummary;
  totalRestarts: number;
  lastCrashReason: string | null;
  logCount: number;
  latestLogSeq: number;
}

export interface DesktopDataDirValidationResult {
  valid: boolean;
  normalizedPath: string;
  exists: boolean;
  writable: boolean;
  isNetworkShare: boolean;
  isCloudSyncFolder: boolean;
  warnings: string[];
  error: string | null;
}

export interface DesktopDataDirPickResult {
  selectedPath: string | null;
  cancelled: boolean;
  validation: DesktopDataDirValidationResult | null;
  error: string | null;
}

export interface DesktopSwitchBindModeRequest {
  bindMode: DesktopHostBindMode;
  requireAuth?: boolean;
  lanTlsMode?: DesktopHostLanTlsMode;
  publicHttpsUrl?: string;
  customTlsCertPath?: string;
  customTlsKeyPath?: string;
  restartIfRunning?: boolean;
}

export async function hostGetStatus(): Promise<DesktopHostStatusSnapshot | null> {
  return invokeDesktop<DesktopHostStatusSnapshot>('host_get_status');
}

export async function hostGetConfig(): Promise<DesktopHostConfig | null> {
  return invokeDesktop<DesktopHostConfig>('host_get_config');
}

export async function hostSaveConfig(config: DesktopHostConfig): Promise<DesktopHostConfig | null> {
  return invokeDesktop<DesktopHostConfig>('host_save_config', { config });
}

export async function hostStart(): Promise<DesktopHostStatusSnapshot | null> {
  return invokeDesktop<DesktopHostStatusSnapshot>('host_start');
}

export async function hostStop(): Promise<DesktopHostStatusSnapshot | null> {
  return invokeDesktop<DesktopHostStatusSnapshot>('host_stop');
}

export async function hostRestart(): Promise<DesktopHostStatusSnapshot | null> {
  return invokeDesktop<DesktopHostStatusSnapshot>('host_restart');
}

export async function hostSwitchBindMode(
  request: DesktopSwitchBindModeRequest,
): Promise<DesktopHostStatusSnapshot | null> {
  return invokeDesktop<DesktopHostStatusSnapshot>('host_switch_bind_mode', { request });
}

export async function hostAllocatePorts(): Promise<DesktopHostPortAllocation | null> {
  return invokeDesktop<DesktopHostPortAllocation>('host_allocate_ports');
}

export async function hostSetDataDir(path: string): Promise<DesktopDataDirValidationResult | null> {
  return invokeDesktop<DesktopDataDirValidationResult>('host_set_data_dir', { path });
}

export async function hostPickDataDir(
  applySelection = false,
): Promise<DesktopDataDirPickResult | null> {
  return invokeDesktop<DesktopDataDirPickResult>('host_pick_data_dir', { applySelection });
}

export async function hostGetLogs(options?: {
  sinceSeq?: number;
  limit?: number;
  component?: DesktopHostLogComponent;
}): Promise<DesktopHostLogEntry[]> {
  const logs = await invokeDesktop<DesktopHostLogEntry[]>('host_get_logs', {
    sinceSeq: options?.sinceSeq ?? null,
    limit: options?.limit ?? null,
    component: options?.component ?? null,
  });
  return logs ?? [];
}

export async function hostClearLogs(): Promise<void> {
  await invokeDesktop<void>('host_clear_logs');
}

export async function hostGetLanStatus(): Promise<DesktopHostLanStatusSummary | null> {
  return invokeDesktop<DesktopHostLanStatusSummary>('host_get_lan_status');
}
