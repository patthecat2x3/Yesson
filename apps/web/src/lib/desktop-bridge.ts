import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { type ServerProfile, setConfiguredServerOrigin } from './server-config';

export interface DesktopConfig {
  activeServerUrl: string | null;
  activeWsUrl: string | null;
  profiles: ServerProfile[];
  quickSearchShortcut: string;
  quickCaptureShortcut: string;
  closeToTray: boolean;
  nativeNotifications: boolean;
  onboardingCompleted: boolean;
  autoCheckUpdates: boolean;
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
  autoCheckUpdates: true,
};

/**
 * Returns true when running inside ANY Tauri v2 native WebView (Windows, macOS, Linux, Android, iOS).
 * Uses `@tauri-apps/api/core` (`isTauri`) so `withGlobalTauri: false` is enforced.
 * Always returns false in standard browsers and Playwright web E2E tests.
 */
export function isNativeTauriApp(): boolean {
  if (typeof window === 'undefined') return false;
  return isTauri();
}

/**
 * Returns true only when running inside the Tauri v2 Android APK WebView.
 */
export function isAndroidTauri(userAgentOverride?: string): boolean {
  if (!isNativeTauriApp()) return false;
  const nav =
    typeof window !== 'undefined'
      ? (window.navigator as Navigator & { userAgentData?: { platform?: string } })
      : undefined;
  const ua = userAgentOverride ?? nav?.userAgent ?? '';
  if (/Android/i.test(ua)) return true;
  if (
    userAgentOverride === undefined &&
    nav?.userAgentData?.platform?.toLowerCase() === 'android'
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true only when running inside a Tauri v2 Desktop WebView (Windows / macOS / Linux).
 * Excludes Android and iOS mobile WebViews so mobile never mounts DesktopTabBar or local Postgres controls.
 */
export function isDesktopTauri(userAgentOverride?: string): boolean {
  if (!isNativeTauriApp()) return false;
  if (isAndroidTauri(userAgentOverride)) return false;
  const ua =
    userAgentOverride ?? (typeof window !== 'undefined' ? (window.navigator?.userAgent ?? '') : '');
  if (/iPhone|iPad|iPod/i.test(ua)) return false;
  return true;
}

/**
 * Backwards-compatible alias for `isDesktopTauri()`.
 */
export function isDesktopApp(): boolean {
  return isDesktopTauri();
}

export async function invokeDesktop<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T | null> {
  if (!isNativeTauriApp()) return null;
  return invoke<T>(cmd, args);
}

async function invokeDesktopOnly<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T | null> {
  if (!isDesktopTauri()) return null;
  return invoke<T>(cmd, args);
}

export async function listenDesktopEvent<T>(
  eventName: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  if (!isNativeTauriApp()) {
    return () => {};
  }
  return listen<T>(eventName, (ev) => {
    handler(ev.payload);
  });
}

let nativeConfigHydrationPromise: Promise<DesktopConfig> | null = null;

/**
 * Awaits `desktop_get_config` once on native Tauri startup and applies the persisted
 * server origin BEFORE `useAuthSession` probes `/health` (eliminates the cold-start boot race).
 */
export async function ensureNativeConfigHydrated(): Promise<DesktopConfig> {
  if (!isNativeTauriApp()) {
    return { ...DEFAULT_DESKTOP_CONFIG };
  }
  if (!nativeConfigHydrationPromise) {
    nativeConfigHydrationPromise = (async () => {
      try {
        const cfg = await desktopGetConfig();
        setConfiguredServerOrigin(cfg.activeServerUrl, cfg.activeWsUrl);
        return cfg;
      } catch {
        return { ...DEFAULT_DESKTOP_CONFIG };
      }
    })();
  }
  return nativeConfigHydrationPromise;
}

/** Reset cached native config hydration promise (for tests or after saving new config). */
export function resetNativeConfigHydrationCache(): void {
  nativeConfigHydrationPromise = null;
}

export async function desktopGetConfig(): Promise<DesktopConfig> {
  const cfg = await invokeDesktop<Partial<DesktopConfig>>('desktop_get_config');
  if (!cfg) return { ...DEFAULT_DESKTOP_CONFIG };
  return {
    ...DEFAULT_DESKTOP_CONFIG,
    ...cfg,
    autoCheckUpdates: cfg.autoCheckUpdates ?? true,
  };
}

export async function desktopSaveConfig(config: DesktopConfig): Promise<DesktopConfig> {
  const normalized: DesktopConfig = {
    ...DEFAULT_DESKTOP_CONFIG,
    ...config,
    autoCheckUpdates: config.autoCheckUpdates ?? true,
  };
  const saved = await invokeDesktop<Partial<DesktopConfig>>('desktop_save_config', {
    config: normalized,
  });
  const resolved: DesktopConfig = saved
    ? {
        ...DEFAULT_DESKTOP_CONFIG,
        ...saved,
        autoCheckUpdates: saved.autoCheckUpdates ?? normalized.autoCheckUpdates,
      }
    : normalized;
  nativeConfigHydrationPromise = Promise.resolve(resolved);
  return resolved;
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
// Cross-Platform In-App Updater Bridge (ADR-0016 §5 / MS-20B)
// Windows Desktop 1-click updater + Android signed GitHub Release APK check.
// Enabled by default (including Local-only mode) with explicit Settings opt-out for air-gapped use.
// ---------------------------------------------------------------------------

export type AppPlatform = 'windows' | 'macos' | 'linux' | 'android' | 'web';

export interface AppPlatformInfo {
  platform: AppPlatform;
  version: string;
  canAutoUpdate: boolean;
}

export interface AppReleaseUpdateInfo {
  updateAvailable: boolean;
  currentVersion: string;
  latestVersion: string | null;
  releaseNotes: string | null;
  downloadUrl: string | null;
  sha256: string | null;
  disabledReason?: string | null;
}

export type DesktopUpdateStage =
  'checking' | 'downloading' | 'installing' | 'restarting' | 'up_to_date' | 'error';

export interface DesktopUpdateProgress {
  stage: DesktopUpdateStage;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  version: string | null;
  message: string | null;
}

export const LOCAL_ONLY_UPDATE_DISABLED_REASON =
  'Update checks are disabled in Settings (About & Updates).';

const ALLOWED_RELEASE_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

export function isSafeReleaseDownloadUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || rawUrl.trim().length === 0) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_RELEASE_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export async function appGetPlatformInfo(): Promise<AppPlatformInfo> {
  const info = await invokeDesktop<AppPlatformInfo>('app_get_platform_info');
  if (info) return info;
  return {
    platform: isAndroidTauri() ? 'android' : 'web',
    version: '0.1.0',
    canAutoUpdate: false,
  };
}

export async function appCheckReleaseUpdate(options?: {
  localOnly?: boolean;
  currentVersion?: string;
}): Promise<AppReleaseUpdateInfo> {
  const fallbackVersion = options?.currentVersion ?? '0.1.0';
  if (options?.localOnly) {
    return {
      updateAvailable: false,
      currentVersion: fallbackVersion,
      latestVersion: null,
      releaseNotes: null,
      downloadUrl: null,
      sha256: null,
      disabledReason: LOCAL_ONLY_UPDATE_DISABLED_REASON,
    };
  }
  const ipcArgs = options?.localOnly !== undefined ? { localOnly: options.localOnly } : {};
  const res = await invokeDesktop<AppReleaseUpdateInfo>('app_check_release_update', ipcArgs);
  return (
    res ?? {
      updateAvailable: false,
      currentVersion: fallbackVersion,
      latestVersion: null,
      releaseNotes: null,
      downloadUrl: null,
      sha256: null,
      disabledReason: null,
    }
  );
}

export async function desktopCheckUpdate(options?: {
  localOnly?: boolean;
  currentVersion?: string;
}): Promise<AppReleaseUpdateInfo> {
  const fallbackVersion = options?.currentVersion ?? '0.1.0';
  if (options?.localOnly) {
    return {
      updateAvailable: false,
      currentVersion: fallbackVersion,
      latestVersion: null,
      releaseNotes: null,
      downloadUrl: null,
      sha256: null,
      disabledReason: LOCAL_ONLY_UPDATE_DISABLED_REASON,
    };
  }
  const ipcArgs = options?.localOnly !== undefined ? { localOnly: options.localOnly } : {};
  const res = await invokeDesktopOnly<AppReleaseUpdateInfo>('desktop_check_update', ipcArgs);
  return (
    res ?? {
      updateAvailable: false,
      currentVersion: fallbackVersion,
      latestVersion: null,
      releaseNotes: null,
      downloadUrl: null,
      sha256: null,
      disabledReason: null,
    }
  );
}

export async function desktopInstallUpdate(options?: { localOnly?: boolean }): Promise<boolean> {
  if (options?.localOnly) {
    throw new Error(LOCAL_ONLY_UPDATE_DISABLED_REASON);
  }
  const ipcArgs = options?.localOnly !== undefined ? { localOnly: options.localOnly } : {};
  const installed = await invokeDesktopOnly<boolean>('desktop_install_update', ipcArgs);
  return Boolean(installed);
}

export async function listenDesktopUpdateProgress(
  handler: (progress: DesktopUpdateProgress) => void,
): Promise<() => void> {
  if (!isDesktopTauri()) {
    return () => {};
  }
  return listenDesktopEvent<DesktopUpdateProgress>('yesson://update-progress', handler);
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

export interface DesktopLocalDbInfo {
  running: boolean;
  state: DesktopHostLifecycleState;
  bindMode: DesktopHostBindMode;
  postgresHost: string;
  postgresPort: number;
  databaseName: string;
  postgresUser: string;
  serverUrl: string;
  dataDir: string;
  postgresDataDir: string;
  postgresBinaryFound: boolean;
  serverBinaryFound: boolean;
  pgvectorBundled: boolean;
  runtimeStaged: boolean;
  mcpStdioConfigJson: string;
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
  return invokeDesktopOnly<DesktopHostStatusSnapshot>('host_get_status');
}

export async function hostGetConfig(): Promise<DesktopHostConfig | null> {
  return invokeDesktopOnly<DesktopHostConfig>('host_get_config');
}

export async function hostSaveConfig(config: DesktopHostConfig): Promise<DesktopHostConfig | null> {
  return invokeDesktopOnly<DesktopHostConfig>('host_save_config', { config });
}

export async function hostStart(): Promise<DesktopHostStatusSnapshot | null> {
  return invokeDesktopOnly<DesktopHostStatusSnapshot>('host_start');
}

export async function hostStop(): Promise<DesktopHostStatusSnapshot | null> {
  return invokeDesktopOnly<DesktopHostStatusSnapshot>('host_stop');
}

export async function hostRestart(): Promise<DesktopHostStatusSnapshot | null> {
  return invokeDesktopOnly<DesktopHostStatusSnapshot>('host_restart');
}

export async function hostSwitchBindMode(
  request: DesktopSwitchBindModeRequest,
): Promise<DesktopHostStatusSnapshot | null> {
  return invokeDesktopOnly<DesktopHostStatusSnapshot>('host_switch_bind_mode', { request });
}

export async function hostAllocatePorts(): Promise<DesktopHostPortAllocation | null> {
  return invokeDesktopOnly<DesktopHostPortAllocation>('host_allocate_ports');
}

export async function hostSetDataDir(path: string): Promise<DesktopDataDirValidationResult | null> {
  return invokeDesktopOnly<DesktopDataDirValidationResult>('host_set_data_dir', { path });
}

export async function hostPickDataDir(
  applySelection = false,
): Promise<DesktopDataDirPickResult | null> {
  return invokeDesktopOnly<DesktopDataDirPickResult>('host_pick_data_dir', { applySelection });
}

export async function hostGetLogs(options?: {
  sinceSeq?: number;
  limit?: number;
  component?: DesktopHostLogComponent;
}): Promise<DesktopHostLogEntry[]> {
  const logs = await invokeDesktopOnly<DesktopHostLogEntry[]>('host_get_logs', {
    sinceSeq: options?.sinceSeq ?? null,
    limit: options?.limit ?? null,
    component: options?.component ?? null,
  });
  return logs ?? [];
}

export async function hostClearLogs(): Promise<void> {
  await invokeDesktopOnly<void>('host_clear_logs');
}

export async function hostGetLanStatus(): Promise<DesktopHostLanStatusSummary | null> {
  return invokeDesktopOnly<DesktopHostLanStatusSummary>('host_get_lan_status');
}

export async function hostGetLocalDbInfo(): Promise<DesktopLocalDbInfo | null> {
  return invokeDesktopOnly<DesktopLocalDbInfo>('host_get_local_db_info');
}

export async function hostOpenDataDir(): Promise<string | null> {
  return invokeDesktopOnly<string>('host_open_data_dir');
}

export async function desktopWindowMinimize(): Promise<void> {
  if (!isDesktopTauri()) return;
  try {
    await getCurrentWindow().minimize();
  } catch {
    // Ignore when running outside a desktop window
  }
}

export async function desktopWindowToggleMaximize(): Promise<boolean> {
  if (!isDesktopTauri()) return false;
  try {
    const win = getCurrentWindow();
    await win.toggleMaximize();
    return await win.isMaximized();
  } catch {
    return false;
  }
}

export async function desktopWindowClose(): Promise<void> {
  if (!isDesktopTauri()) return;
  try {
    await getCurrentWindow().close();
  } catch {
    // Ignore when running outside a desktop window
  }
}

export async function desktopWindowIsMaximized(): Promise<boolean> {
  if (!isDesktopTauri()) return false;
  try {
    return await getCurrentWindow().isMaximized();
  } catch {
    return false;
  }
}

export async function desktopWindowStartDragging(): Promise<void> {
  if (!isDesktopTauri()) return;
  try {
    await getCurrentWindow().startDragging();
  } catch {
    // Ignore when running outside a desktop window
  }
}

export async function listenDesktopWindowResized(
  handler: (isMaximized: boolean) => void,
): Promise<() => void> {
  if (!isDesktopTauri()) return () => {};
  try {
    const win = getCurrentWindow();
    const unlisten = await win.onResized(() => {
      void win
        .isMaximized()
        .then(handler)
        .catch(() => {});
    });
    return unlisten;
  } catch {
    return () => {};
  }
}
