import type {
  HostBackupSnapshotSummary,
  HostNetworkDiagnosticsResponse,
  HostStatusResponse,
  HostUpgradeStatusResponse,
} from '@yesson/contracts';
import { Button, computeRovingIndex, useToast } from '@yesson/ui';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  CheckCircle2,
  Cloud,
  HardDrive,
  KeyRound,
  Laptop,
  Lock,
  Moon,
  Server,
  Shield,
  ShieldCheck,
  Sun,
  Wifi,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  type DesktopHostStatusSnapshot,
  hostGetStatus,
  isDesktopApp,
} from '../../lib/desktop-bridge';
import {
  createHostBackup,
  fetchHostBackups,
  fetchHostNetworkDiagnostics,
  fetchHostStatus,
  fetchHostUpgradeStatus,
  type HostPortalAuthConfig,
  HostingApiError,
  loadOfflineLocalProfile,
  type OfflineLocalProfileConfig,
  prepareHostUpgrade,
  probeWorkspaceCookieIsolation,
  rollbackHostUpgrade,
  saveOfflineLocalProfile,
  verifyServerHealth,
} from '../../lib/hosting';
import { getServerRootUrl } from '../../lib/server-config';
import { CloudPresetsPanel } from './CloudPresetsPanel';
import { DrAndModeSwitchPanel } from './DrAndModeSwitchPanel';
import { GoogleDriveWizardPanel } from './GoogleDriveWizardPanel';
import { HostHealthUpgradeConsole } from './HostHealthUpgradeConsole';
import { LocalLanHostPanel } from './LocalLanHostPanel';
import { NasBundlePanel } from './NasBundlePanel';
import { OfflineModePanel } from './OfflineModePanel';
import { StorageMigrationWizard } from './StorageMigrationWizard';

export type HostingPortalTab =
  | 'console'
  | 'storage_migration'
  | 'dr_and_switch'
  | 'gdrive'
  | 'offline'
  | 'local_lan'
  | 'nas_server'
  | 'cloud_presets';

export interface HostingPortalViewProps {
  resolvedTheme: 'light' | 'dark';
  onToggleTheme: () => void;
  onExitPortal: () => void;
  activeWorkspaceId?: string;
}

const PORTAL_TABS: ReadonlyArray<{
  id: HostingPortalTab;
  label: string;
  shortLabel: string;
}> = [
  { id: 'console', label: 'Health, Backup & Upgrade', shortLabel: 'Health & Upgrade' },
  { id: 'storage_migration', label: 'Storage Migration', shortLabel: 'Storage' },
  { id: 'dr_and_switch', label: 'DR, rclone & Mode Switch', shortLabel: 'DR & Switch' },
  { id: 'gdrive', label: 'Google Drive (Tier-2/3)', shortLabel: 'Google Drive' },
  { id: 'offline', label: 'Mode 1: Offline (Local-Only)', shortLabel: 'Offline' },
  { id: 'local_lan', label: 'Mode 2: Host Right Here (LAN)', shortLabel: 'Local / LAN' },
  { id: 'nas_server', label: 'Mode 3: Own NAS / Server', shortLabel: 'NAS / Docker' },
  { id: 'cloud_presets', label: 'Mode 4: Cloud, VPS & Tunnels', shortLabel: 'VPS / PaaS' },
];

export function HostingPortalView({
  resolvedTheme,
  onToggleTheme,
  onExitPortal,
  activeWorkspaceId = 'default-workspace',
}: HostingPortalViewProps) {
  const idPrefix = useId();
  const { pushToast } = useToast();
  const isDesktop = isDesktopApp();
  const tabRefs = useRef<Record<HostingPortalTab, HTMLButtonElement | null>>({
    console: null,
    storage_migration: null,
    dr_and_switch: null,
    gdrive: null,
    offline: null,
    local_lan: null,
    nas_server: null,
    cloud_presets: null,
  });

  const [activeTab, setActiveTab] = useState<HostingPortalTab>('console');
  const [authChannel, setAuthChannel] = useState<'host_token' | 'local_ipc'>('host_token');
  const [tokenInput, setTokenInput] = useState('');
  const [activeAuth, setActiveAuth] = useState<HostPortalAuthConfig>({ mode: 'none' });
  const [serverBaseOverride, setServerBaseOverride] = useState<string>(() => getServerRootUrl());

  const [hostStatus, setHostStatus] = useState<HostStatusResponse | null>(null);
  const [networkDiagnostics, setNetworkDiagnostics] =
    useState<HostNetworkDiagnosticsResponse | null>(null);
  const [backups, setBackups] = useState<HostBackupSnapshotSummary[]>([]);
  const [backupRoot, setBackupRoot] = useState<string | null>(null);
  const [upgradeStatus, setUpgradeStatus] = useState<HostUpgradeStatusResponse | null>(null);
  const [desktopHostStatus, setDesktopHostStatus] = useState<DesktopHostStatusSnapshot | null>(
    null,
  );

  const [loading, setLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);

  const [offlineConfig, setOfflineConfig] = useState<OfflineLocalProfileConfig>(() =>
    loadOfflineLocalProfile(),
  );

  const handleUpdateOfflineConfig = useCallback((next: OfflineLocalProfileConfig) => {
    setOfflineConfig(next);
    saveOfflineLocalProfile(next);
  }, []);

  const loadControlPlaneData = useCallback(async (auth: HostPortalAuthConfig, baseUrl: string) => {
    if (auth.mode === 'none') return;
    setLoading(true);
    setAuthError(null);
    try {
      const effectiveBase = baseUrl.trim() || null;
      const [statusRes, diagRes, backupsRes, upgradeRes] = await Promise.all([
        fetchHostStatus(auth, effectiveBase),
        fetchHostNetworkDiagnostics(auth, effectiveBase),
        fetchHostBackups(auth, effectiveBase),
        fetchHostUpgradeStatus(auth, effectiveBase),
      ]);
      setHostStatus(statusRes);
      setNetworkDiagnostics(diagRes);
      setBackups(backupsRes.results);
      setBackupRoot(backupsRes.backup_root);
      setUpgradeStatus(upgradeRes);
      setConnected(true);
    } catch (err) {
      setConnected(false);
      if (err instanceof HostingApiError) {
        setAuthError(`HTTP ${err.status}: ${err.message}`);
      } else {
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Unable to reach /host-admin/* control plane. Bootstrap tools remain available below.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, []);

  // Hydrate desktop Rust host_manager status automatically (works in bootstrap mode with server/DB stopped)
  useEffect(() => {
    if (!isDesktop) return;
    let cancelled = false;
    void hostGetStatus()
      .then((snap) => {
        if (!cancelled && snap) {
          setDesktopHostStatus(snap);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isDesktop]);

  const handleConnectSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const nextAuth: HostPortalAuthConfig =
      authChannel === 'local_ipc'
        ? { mode: 'local_ipc' }
        : { mode: 'host_token', token: tokenInput.trim() };

    if (nextAuth.mode === 'host_token' && nextAuth.token.length === 0) {
      setAuthError('Enter your HOST_ADMIN_TOKEN or switch to Local IPC (Loopback) mode.');
      return;
    }

    setActiveAuth(nextAuth);
    await loadControlPlaneData(nextAuth, serverBaseOverride);
  };

  const handleDisconnect = () => {
    setActiveAuth({ mode: 'none' });
    setTokenInput('');
    setConnected(false);
    setHostStatus(null);
    setNetworkDiagnostics(null);
    setBackups([]);
    setBackupRoot(null);
    setUpgradeStatus(null);
    setAuthError(null);
  };

  const handleRefreshAll = useCallback(async () => {
    await loadControlPlaneData(activeAuth, serverBaseOverride);
  }, [activeAuth, serverBaseOverride, loadControlPlaneData]);

  const handleCreateBackup = useCallback(
    async (payload: { label?: string; include_blobs: boolean }) => {
      const created = await createHostBackup(
        activeAuth,
        {
          kind: 'full',
          ...(payload.label ? { label: payload.label } : {}),
          include_blobs: payload.include_blobs,
        },
        serverBaseOverride.trim() || null,
      );
      pushToast({ message: `Verified backup "${created.snapshot.id}" created` });
      await loadControlPlaneData(activeAuth, serverBaseOverride);
    },
    [activeAuth, serverBaseOverride, pushToast, loadControlPlaneData],
  );

  const handlePrepareUpgrade = useCallback(
    async (targetVersion: string) => {
      const prepared = await prepareHostUpgrade(
        activeAuth,
        { target_version: targetVersion },
        serverBaseOverride.trim() || null,
      );
      pushToast({
        message: `Pre-upgrade snapshot "${prepared.pre_upgrade_backup.id}" verified`,
      });
      await loadControlPlaneData(activeAuth, serverBaseOverride);
    },
    [activeAuth, serverBaseOverride, pushToast, loadControlPlaneData],
  );

  const handleRollbackToBackup = useCallback(
    async (backupId: string, reason: string) => {
      const res = await rollbackHostUpgrade(
        activeAuth,
        { backup_id: backupId, reason },
        serverBaseOverride.trim() || null,
      );
      pushToast({
        message: `Rolled back to verified snapshot "${res.rolled_back_to_backup_id}"`,
      });
      await loadControlPlaneData(activeAuth, serverBaseOverride);
    },
    [activeAuth, serverBaseOverride, pushToast, loadControlPlaneData],
  );

  const handleVerifyHealth = useCallback(async () => {
    return verifyServerHealth(serverBaseOverride.trim() || null);
  }, [serverBaseOverride]);

  const handleProbeWorkspaceIsolation = useCallback(async () => {
    return probeWorkspaceCookieIsolation(serverBaseOverride.trim() || null);
  }, [serverBaseOverride]);

  const isBootstrapMode = Boolean(
    hostStatus?.bootstrap_mode || desktopHostStatus?.bootstrapMode || !connected,
  );

  const defaultNasTestUrl =
    serverBaseOverride.trim() ||
    (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3001');

  const renderTabIcon = (tabId: HostingPortalTab) => {
    switch (tabId) {
      case 'console':
        return <Activity size={14} aria-hidden="true" />;
      case 'storage_migration':
        return <ArrowRightLeft size={14} aria-hidden="true" />;
      case 'dr_and_switch':
        return <ShieldCheck size={14} aria-hidden="true" />;
      case 'gdrive':
        return <HardDrive size={14} aria-hidden="true" />;
      case 'offline':
        return <Laptop size={14} aria-hidden="true" />;
      case 'local_lan':
        return <Wifi size={14} aria-hidden="true" />;
      case 'nas_server':
        return <Server size={14} aria-hidden="true" />;
      case 'cloud_presets':
        return <Cloud size={14} aria-hidden="true" />;
    }
  };

  return (
    <div
      data-testid="hosting-portal-view"
      data-theme={resolvedTheme}
      data-bootstrap-mode={isBootstrapMode ? 'true' : 'false'}
      className="flex min-h-screen w-screen flex-col overflow-y-auto"
      style={{
        backgroundColor: 'var(--yesson-bg)',
        color: 'var(--yesson-text)',
      }}
    >
      {/* Top Bar */}
      <header
        className="sticky top-0 z-20 border-b px-4 py-3 sm:px-6"
        style={{
          backgroundColor: 'var(--yesson-bg-subtle)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              data-testid="hosting-portal-back-btn"
              onClick={onExitPortal}
              className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium yesson-hover cursor-pointer"
              style={{
                borderColor: 'var(--yesson-control-border)',
                color: 'var(--yesson-text)',
              }}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span>Workspace</span>
            </button>

            <div className="flex items-center gap-2">
              <span
                className="flex h-7 w-7 items-center justify-center rounded-md border"
                style={{
                  backgroundColor: 'var(--yesson-bg-elevated)',
                  borderColor: 'var(--yesson-border)',
                }}
                aria-hidden="true"
              >
                <Shield size={15} />
              </span>
              <div>
                <h1 className="text-sm font-semibold leading-tight">Yesson Hosting Portal</h1>
                <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  Machine-Level Control Plane · Strictly Separate from Workspace Settings
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              data-testid="hosting-trust-boundary-badge"
              className="hidden sm:inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-elevated)',
              }}
            >
              <Lock size={11} aria-hidden="true" />
              Host-Admin Boundary (`/host-admin/*`)
            </span>

            <button
              type="button"
              data-testid="hosting-theme-toggle"
              aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme`}
              onClick={onToggleTheme}
              className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium yesson-hover cursor-pointer"
              style={{
                borderColor: 'var(--yesson-control-border)',
                color: 'var(--yesson-text)',
              }}
            >
              {resolvedTheme === 'dark' ? (
                <Sun size={14} aria-hidden="true" />
              ) : (
                <Moon size={14} aria-hidden="true" />
              )}
              <span>{resolvedTheme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 space-y-5 px-4 py-5 sm:px-6">
        {/* Bootstrap Mode Banner */}
        {isBootstrapMode && (
          <div
            data-testid="hosting-bootstrap-banner"
            role="status"
            className="flex flex-wrap items-start justify-between gap-3 rounded-lg border px-4 py-3 text-xs"
            style={{
              backgroundColor: 'var(--yesson-bg-elevated)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              <div className="space-y-0.5">
                <p className="font-semibold">
                  {hostStatus?.bootstrap_mode
                    ? 'Bootstrap Mode Active — PostgreSQL is stopped or unconfigured'
                    : 'Standalone Bootstrap Access — Host Control Plane Ready'}
                </p>
                <p style={{ color: 'var(--yesson-text-muted)' }}>
                  {hostStatus?.bootstrap_mode
                    ? 'You can still inspect disk/network diagnostics, create bootstrap metadata backups, generate NAS Docker bundles, or configure Local-Only mode without a running database.'
                    : 'This portal runs independently of Workspace Auth and PostgreSQL. Authenticate below with HOST_ADMIN_TOKEN or Local IPC to manage a live host, or use the Offline, Local/LAN, and NAS wizards immediately.'}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Host-Admin Control-Plane Authentication Bar */}
        <section
          aria-label="Host control plane authentication"
          data-testid="hosting-auth-bar"
          className="rounded-lg border p-4 space-y-3"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound size={15} aria-hidden="true" />
              <h2 className="text-xs font-semibold">
                Host Control-Plane Connection (Workspace Cookies Never Sent)
              </h2>
            </div>
            {connected && hostStatus && (
              <span
                data-testid="hosting-connected-pill"
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                }}
              >
                <CheckCircle2 size={12} aria-hidden="true" />
                Connected via {hostStatus.trust_boundary.auth_method} (
                {hostStatus.bootstrap_mode ? 'bootstrap' : hostStatus.mode})
              </span>
            )}
          </div>

          <form
            onSubmit={(e) => void handleConnectSubmit(e)}
            className="grid gap-2.5 md:grid-cols-[180px_1fr_1fr_auto]"
          >
            <div>
              <label
                htmlFor={`${idPrefix}-auth-channel`}
                className="mb-1 block text-[11px] font-medium"
              >
                Auth Method
              </label>
              <select
                id={`${idPrefix}-auth-channel`}
                data-testid="hosting-auth-channel-select"
                value={authChannel}
                onChange={(e) => setAuthChannel(e.target.value as 'host_token' | 'local_ipc')}
                className="w-full rounded-md border px-2.5 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-control-border)',
                  color: 'var(--yesson-text)',
                }}
              >
                <option value="host_token">HOST_ADMIN_TOKEN</option>
                <option value="local_ipc">Local IPC (Loopback)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-server-origin`}
                className="mb-1 block text-[11px] font-medium"
              >
                Host Origin (Blank = Current Origin)
              </label>
              <input
                id={`${idPrefix}-server-origin`}
                data-testid="hosting-server-origin-input"
                type="text"
                value={serverBaseOverride}
                onChange={(e) => setServerBaseOverride(e.target.value)}
                placeholder="http://127.0.0.1:3001"
                className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-control-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-host-token`}
                className="mb-1 block text-[11px] font-medium"
              >
                {authChannel === 'host_token'
                  ? 'HOST_ADMIN_TOKEN (Memory-Only, Never Stored in URL)'
                  : 'Local Loopback IPC Header (`X-Yesson-Host-Ipc: 1`)'}
              </label>
              <input
                id={`${idPrefix}-host-token`}
                data-testid="hosting-token-input"
                type="password"
                autoComplete="off"
                disabled={authChannel === 'local_ipc'}
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder={
                  authChannel === 'host_token'
                    ? 'Paste >= 32-byte HOST_ADMIN_TOKEN'
                    : 'Direct loopback IPC (no token needed)'
                }
                className="w-full rounded-md border px-2.5 py-2 text-xs font-mono disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-control-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>

            <div className="flex items-end gap-2">
              <Button
                type="submit"
                variant="primary"
                data-testid="hosting-connect-btn"
                disabled={loading}
              >
                {loading ? 'Connecting…' : connected ? 'Reconnect' : 'Connect'}
              </Button>
              {connected && (
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="hosting-disconnect-btn"
                  onClick={handleDisconnect}
                >
                  Lock
                </Button>
              )}
            </div>
          </form>

          {authError && (
            <div
              data-testid="hosting-auth-error"
              role="alert"
              className="flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
              style={{
                borderColor: 'var(--yesson-danger)',
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-danger)',
              }}
            >
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{authError}</span>
            </div>
          )}
        </section>

        {/* Primary 4-Mode Tab Strip */}
        <nav aria-label="Hosting Portal modes">
          <div
            role="tablist"
            aria-label="Hosting Portal sections"
            className="flex flex-wrap gap-2 border-b pb-3"
            style={{ borderColor: 'var(--yesson-border)' }}
            onKeyDown={(e) => {
              const currentIdx = PORTAL_TABS.findIndex((t) => t.id === activeTab);
              const nextIdx = computeRovingIndex(
                currentIdx,
                PORTAL_TABS.length,
                e.key,
                'horizontal',
              );
              if (nextIdx !== null) {
                e.preventDefault();
                const nextTab = PORTAL_TABS[nextIdx]!;
                setActiveTab(nextTab.id);
                tabRefs.current[nextTab.id]?.focus();
              }
            }}
          >
            {PORTAL_TABS.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  ref={(el) => {
                    tabRefs.current[t.id] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  data-testid={`hosting-tab-${t.id}`}
                  onClick={() => setActiveTab(t.id)}
                  className="inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-medium cursor-pointer transition-colors"
                  style={{
                    backgroundColor: active
                      ? 'var(--yesson-accent-bg)'
                      : 'var(--yesson-bg-elevated)',
                    color: active ? 'var(--yesson-accent-fg)' : 'var(--yesson-text)',
                    borderColor: active
                      ? 'var(--yesson-accent-bg)'
                      : 'var(--yesson-control-border)',
                  }}
                >
                  {renderTabIcon(t.id)}
                  <span className="hidden sm:inline">{t.label}</span>
                  <span className="sm:hidden">{t.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Active Panel */}
        <div role="tabpanel">
          {activeTab === 'console' && (
            <HostHealthUpgradeConsole
              hostStatus={hostStatus}
              networkDiagnostics={networkDiagnostics}
              backups={backups}
              backupRoot={backupRoot}
              upgradeStatus={upgradeStatus}
              canCallHostAdmin={activeAuth.mode !== 'none'}
              loading={loading}
              onRefreshAll={handleRefreshAll}
              onCreateBackup={handleCreateBackup}
              onPrepareUpgrade={handlePrepareUpgrade}
              onVerifyHealth={handleVerifyHealth}
              onRollbackToBackup={handleRollbackToBackup}
              onProbeWorkspaceIsolation={handleProbeWorkspaceIsolation}
            />
          )}

          {activeTab === 'storage_migration' && (
            <StorageMigrationWizard
              auth={activeAuth}
              serverBaseUrl={serverBaseOverride}
              canCallHostAdmin={activeAuth.mode !== 'none'}
              onStorageSwitched={handleRefreshAll}
              onNotify={(message) => pushToast({ message })}
            />
          )}

          {activeTab === 'dr_and_switch' && (
            <DrAndModeSwitchPanel
              auth={activeAuth}
              serverBaseUrl={serverBaseOverride}
              canCallHostAdmin={activeAuth.mode !== 'none'}
              backups={backups}
              activeWorkspaceId={activeWorkspaceId}
              onRefreshBackups={handleRefreshAll}
              onCreateQuickBackup={async (label) => {
                await handleCreateBackup({ label, include_blobs: true });
              }}
              onNotify={(message) => pushToast({ message })}
            />
          )}

          {activeTab === 'gdrive' && (
            <GoogleDriveWizardPanel
              auth={activeAuth}
              serverBaseUrl={serverBaseOverride}
              canCallHostAdmin={activeAuth.mode !== 'none'}
              onNotify={(message) => pushToast({ message })}
            />
          )}

          {activeTab === 'offline' && (
            <OfflineModePanel
              isDesktop={isDesktop}
              workspaceId={activeWorkspaceId}
              hostStatus={hostStatus}
              desktopHostStatus={desktopHostStatus}
              offlineConfig={offlineConfig}
              onUpdateOfflineConfig={handleUpdateOfflineConfig}
              onRunBackupNow={async (label) => {
                await handleCreateBackup({ label, include_blobs: true });
              }}
              onDesktopStatusChanged={setDesktopHostStatus}
              onNotify={(message) => pushToast({ message })}
              canCallHostAdmin={activeAuth.mode !== 'none'}
            />
          )}

          {activeTab === 'local_lan' && (
            <LocalLanHostPanel
              isDesktop={isDesktop}
              networkDiagnostics={networkDiagnostics}
              desktopHostStatus={desktopHostStatus}
              onDesktopStatusChanged={setDesktopHostStatus}
              onNotify={(message) => pushToast({ message })}
            />
          )}

          {activeTab === 'nas_server' && (
            <NasBundlePanel
              defaultTestUrl={defaultNasTestUrl}
              onNotify={(message) => pushToast({ message })}
            />
          )}

          {activeTab === 'cloud_presets' && (
            <CloudPresetsPanel onNotify={(message) => pushToast({ message })} />
          )}
        </div>
      </main>
    </div>
  );
}
