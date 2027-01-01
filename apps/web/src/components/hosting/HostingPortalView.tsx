import type {
  HostBackupSnapshotSummary,
  HostNetworkDiagnosticsResponse,
  HostStatusResponse,
  HostUpgradeStatusResponse,
} from '@yesson/contracts';
import { Button, computeRovingIndex, Select, Tooltip, useToast } from '@yesson/ui';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  HardDrive,
  HelpCircle,
  KeyRound,
  Laptop,
  Moon,
  Server,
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
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { MessageKey } from '../../lib/i18n/types';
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
  initialTab?: HostingPortalTab;
}

interface PortalTabDef {
  id: HostingPortalTab;
  group: 'manage' | 'setup';
  label: MessageKey;
  shortLabel: MessageKey;
  description: MessageKey;
}

const PORTAL_TABS: ReadonlyArray<PortalTabDef> = [
  {
    id: 'console',
    group: 'manage',
    label: 'hosting.healthAndUpdates',
    shortLabel: 'hosting.health',
    description: 'hosting.checkHostStatusCreateBackupsAnd',
  },
  {
    id: 'dr_and_switch',
    group: 'manage',
    label: 'hosting.backupsAndRecovery',
    shortLabel: 'hosting.backups',
    description: 'hosting.configureScheduledBackupsRestoreDrillsAnd',
  },
  {
    id: 'storage_migration',
    group: 'manage',
    label: 'hosting.storageMigration',
    shortLabel: 'common.storage',
    description: 'hosting.moveAttachmentsBetweenLocalDiskS3',
  },
  {
    id: 'gdrive',
    group: 'manage',
    label: 'hosting.googleDrive',
    shortLabel: 'hosting.drive',
    description: 'hosting.connectGoogleDriveForOffSite',
  },
  {
    id: 'offline',
    group: 'setup',
    label: 'hosting.thisDevice',
    shortLabel: 'common.local',
    description: 'hosting.runCompletelyOfflineOnThisComputer',
  },
  {
    id: 'local_lan',
    group: 'setup',
    label: 'hosting.homeLan',
    shortLabel: 'hosting.lan',
    description: 'hosting.hostFromThisMachineAndShare',
  },
  {
    id: 'nas_server',
    group: 'setup',
    label: 'hosting.nasAndDocker',
    shortLabel: 'hosting.nas',
    description: 'hosting.generateAReadyToRunDocker',
  },
  {
    id: 'cloud_presets',
    group: 'setup',
    label: 'hosting.cloudAndVps',
    shortLabel: 'hosting.cloud',
    description: 'hosting.deployToAVpsPaaSPlatform',
  },
];

const MANAGE_TABS = PORTAL_TABS.filter((t) => t.group === 'manage');
const SETUP_TABS = PORTAL_TABS.filter((t) => t.group === 'setup');

export function HostingPortalView({
  resolvedTheme,
  onToggleTheme,
  onExitPortal,
  activeWorkspaceId = 'default-workspace',
  initialTab = 'console',
}: HostingPortalViewProps) {
  const { t } = useI18n();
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

  const [activeTab, setActiveTab] = useState<HostingPortalTab>(initialTab);
  const [authExpandedOnSetup, setAuthExpandedOnSetup] = useState(false);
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

  const loadControlPlaneData = useCallback(
    async (auth: HostPortalAuthConfig, baseUrl: string) => {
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
            err instanceof Error ? err.message : t('hosting.unableToReachHostAdminEndpoint'),
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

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
      setAuthError(t('hosting.enterYourHostAdminTokenOr'));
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
      pushToast({ message: t('hosting.verifiedBackupIdCreated', { id: created.snapshot.id }) });
      await loadControlPlaneData(activeAuth, serverBaseOverride);
    },
    [activeAuth, serverBaseOverride, pushToast, loadControlPlaneData, t],
  );

  const handlePrepareUpgrade = useCallback(
    async (targetVersion: string) => {
      const prepared = await prepareHostUpgrade(
        activeAuth,
        { target_version: targetVersion },
        serverBaseOverride.trim() || null,
      );
      pushToast({
        message: t('hosting.preUpgradeSnapshotIdVerified', { id: prepared.pre_upgrade_backup.id }),
      });
      await loadControlPlaneData(activeAuth, serverBaseOverride);
    },
    [activeAuth, serverBaseOverride, pushToast, loadControlPlaneData, t],
  );

  const handleRollbackToBackup = useCallback(
    async (backupId: string, reason: string) => {
      const res = await rollbackHostUpgrade(
        activeAuth,
        { backup_id: backupId, reason },
        serverBaseOverride.trim() || null,
      );
      pushToast({
        message: t('hosting.rolledBackToVerifiedSnapshotRolled', {
          rolled_back_to_backup_id: res.rolled_back_to_backup_id,
        }),
      });
      await loadControlPlaneData(activeAuth, serverBaseOverride);
    },
    [activeAuth, serverBaseOverride, pushToast, loadControlPlaneData, t],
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

  const activeTabDef = PORTAL_TABS.find((t) => t.id === activeTab) ?? PORTAL_TABS[0]!;
  const isManageTab = activeTabDef.group === 'manage';
  const showAuthForm = isManageTab || authExpandedOnSetup;

  const renderTabIcon = (tabId: HostingPortalTab) => {
    switch (tabId) {
      case 'console':
        return <Activity size={15} className="shrink-0 opacity-75" aria-hidden="true" />;
      case 'storage_migration':
        return <ArrowRightLeft size={15} className="shrink-0 opacity-75" aria-hidden="true" />;
      case 'dr_and_switch':
        return <ShieldCheck size={15} className="shrink-0 opacity-75" aria-hidden="true" />;
      case 'gdrive':
        return <HardDrive size={15} className="shrink-0 opacity-75" aria-hidden="true" />;
      case 'offline':
        return <Laptop size={15} className="shrink-0 opacity-75" aria-hidden="true" />;
      case 'local_lan':
        return <Wifi size={15} className="shrink-0 opacity-75" aria-hidden="true" />;
      case 'nas_server':
        return <Server size={15} className="shrink-0 opacity-75" aria-hidden="true" />;
      case 'cloud_presets':
        return <Cloud size={15} className="shrink-0 opacity-75" aria-hidden="true" />;
    }
  };

  const renderNavButton = (tab: PortalTabDef) => {
    const active = activeTab === tab.id;
    return (
      <button
        key={tab.id}
        ref={(el) => {
          tabRefs.current[tab.id] = el;
        }}
        type="button"
        role="tab"
        aria-selected={active}
        tabIndex={active ? 0 : -1}
        data-testid={`hosting-tab-${tab.id}`}
        onClick={() => setActiveTab(tab.id)}
        className={`flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
          active ? 'font-medium' : 'opacity-80 hover:opacity-100 yesson-hover'
        }`}
        style={{
          backgroundColor: active ? 'var(--yesson-bg-active)' : 'transparent',
          color: 'var(--yesson-text)',
        }}
      >
        {renderTabIcon(tab.id)}
        <span className="truncate">{t(tab.label)}</span>
      </button>
    );
  };

  return (
    <div
      data-testid="hosting-portal-view"
      data-theme={resolvedTheme}
      data-bootstrap-mode={isBootstrapMode ? 'true' : 'false'}
      className="flex h-screen w-screen flex-col overflow-hidden"
      style={{
        backgroundColor: 'var(--yesson-bg)',
        color: 'var(--yesson-text)',
      }}
    >
      {/* Clean 48px Top Header */}
      <header
        className="flex h-12 shrink-0 items-center justify-between border-b px-4 sm:px-5"
        style={{
          backgroundColor: 'var(--yesson-bg)',
          borderColor: 'var(--yesson-border-subtle)',
        }}
      >
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="hosting-portal-back-btn"
            onClick={onExitPortal}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>{t('common.workspace')}</span>
          </Button>
          <span
            aria-hidden="true"
            className="h-4 w-px"
            style={{ backgroundColor: 'var(--yesson-border)' }}
          />
          <div className="flex items-center gap-2">
            <h1 className="text-[14px] font-semibold">{t('hosting.hostingAndSetup')}</h1>
            <Tooltip content={t('hosting.hostControlsRunSeparatelyFromWorkspace')} asChild>
              <button
                type="button"
                data-testid="hosting-trust-boundary-badge"
                aria-label={t('hosting.aboutHostControlSeparation')}
                className="inline-flex h-5 w-5 items-center justify-center rounded-full opacity-55 hover:opacity-100 yesson-hover cursor-pointer"
              >
                <HelpCircle size={13.5} />
              </button>
            </Tooltip>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {connected && hostStatus && (
            <span
              data-testid="hosting-connected-pill"
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium"
              style={{
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-text-muted)',
              }}
            >
              <CheckCircle2
                size={12}
                style={{ color: 'var(--yesson-status-ok-dot)' }}
                aria-hidden="true"
              />
              {t('hosting.connectedAuthMethodValue', {
                auth_method: hostStatus.trust_boundary.auth_method,
                value: hostStatus.bootstrap_mode ? 'bootstrap' : hostStatus.mode,
              })}
            </span>
          )}

          <Tooltip
            content={t(
              resolvedTheme === 'dark' ? 'common.switchToLightTheme' : 'common.switchToDarkTheme',
            )}
            asChild
          >
            <button
              type="button"
              data-testid="hosting-theme-toggle"
              aria-label={t(
                resolvedTheme === 'dark' ? 'common.switchToLightTheme' : 'common.switchToDarkTheme',
              )}
              onClick={onToggleTheme}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] px-2.5 text-[12.5px] opacity-75 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
            >
              {resolvedTheme === 'dark' ? (
                <Sun size={14} aria-hidden="true" />
              ) : (
                <Moon size={14} aria-hidden="true" />
              )}
              <span>{resolvedTheme === 'dark' ? t('common.light') : t('common.dark')}</span>
            </button>
          </Tooltip>
        </div>
      </header>

      {/* Two-Pane Body: Calm Sidebar + Spacious Content */}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row overflow-hidden">
        {/* Left Navigation Sidebar */}
        <nav
          aria-label={t('hosting.hostingPortalModes')}
          className="shrink-0 border-b md:border-b-0 md:border-r md:w-[232px] overflow-x-auto md:overflow-y-auto px-3 py-3"
          style={{
            backgroundColor: 'var(--yesson-bg-subtle)',
            borderColor: 'var(--yesson-border-subtle)',
          }}
        >
          <div
            role="tablist"
            aria-label={t('hosting.hostingPortalSections')}
            className="flex md:flex-col gap-1 md:gap-4"
            onKeyDown={(e) => {
              const currentIdx = PORTAL_TABS.findIndex((t) => t.id === activeTab);
              const nextIdx = computeRovingIndex(currentIdx, PORTAL_TABS.length, e.key, 'vertical');
              if (nextIdx !== null) {
                e.preventDefault();
                const nextTab = PORTAL_TABS[nextIdx]!;
                setActiveTab(nextTab.id);
                tabRefs.current[nextTab.id]?.focus();
              }
            }}
          >
            <div className="flex md:flex-col gap-0.5">
              <div
                className="hidden md:block px-2.5 pb-1 text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('hosting.manageHost')}
              </div>
              {MANAGE_TABS.map(renderNavButton)}
            </div>

            <div className="flex md:flex-col gap-0.5">
              <div
                className="hidden md:block px-2.5 pb-1 text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('hosting.setupGuides')}
              </div>
              {SETUP_TABS.map(renderNavButton)}
            </div>
          </div>
        </nav>

        {/* Right Scrollable Main Pane */}
        <main className="min-h-0 flex-1 overflow-y-auto px-5 py-6 sm:px-9">
          <div className="mx-auto w-full max-w-[840px] space-y-6">
            {/* Section Title & Quiet Bootstrap Status */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[20px] font-semibold tracking-tight">
                  {t(activeTabDef.label)}
                </h2>
                {isBootstrapMode && (
                  <div
                    data-testid="hosting-bootstrap-banner"
                    role="status"
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px]"
                    style={{
                      backgroundColor: 'var(--yesson-bg-subtle)',
                      color: 'var(--yesson-text-muted)',
                    }}
                  >
                    <AlertTriangle size={12.5} className="shrink-0 opacity-75" aria-hidden="true" />
                    <span>
                      {hostStatus?.bootstrap_mode
                        ? t('hosting.bootstrapModeDatabaseStopped')
                        : t('hosting.standaloneMode')}
                    </span>
                    <Tooltip
                      content={
                        hostStatus?.bootstrap_mode
                          ? t('hosting.postgreSQLIsStoppedOrUnconfiguredYou')
                          : t('hosting.runningIndependentlyOfWorkspaceSignIn')
                      }
                      asChild
                    >
                      <button
                        type="button"
                        aria-label={t('hosting.aboutStandaloneBootstrapMode')}
                        className="inline-flex h-4 w-4 items-center justify-center rounded-full opacity-60 hover:opacity-100 cursor-pointer"
                      >
                        <HelpCircle size={12} />
                      </button>
                    </Tooltip>
                  </div>
                )}
              </div>
              <p className="text-[13px]" style={{ color: 'var(--yesson-text-muted)' }}>
                {t(activeTabDef.description)}
              </p>
            </div>

            {/* Quiet Host Connection Strip (always available on Manage tabs; collapsed on Setup tabs) */}
            {!isManageTab && !authExpandedOnSetup ? (
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => setAuthExpandedOnSetup(true)}
                  className="inline-flex items-center gap-1.5 rounded-[7px] px-2 py-1 text-[12.5px] font-medium yesson-hover cursor-pointer transition-colors"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  <ChevronRight size={13.5} />
                  <KeyRound size={13} />
                  <span>
                    {connected
                      ? t('hosting.connectedToHostAdmin')
                      : t('hosting.connectToAnExistingServerHost')}
                  </span>
                </button>
              </div>
            ) : null}

            {showAuthForm && (
              <section
                aria-label={t('hosting.hostConnection')}
                data-testid="hosting-auth-bar"
                className="rounded-[10px] p-4 space-y-3"
                style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <KeyRound size={14} className="opacity-75" aria-hidden="true" />
                    <span className="text-[13px] font-medium">{t('hosting.hostConnection')}</span>
                    <Tooltip content={t('hosting.usesYourHostAdminTokenOr')} asChild>
                      <button
                        type="button"
                        aria-label={t('hosting.aboutHostAuthentication')}
                        className="inline-flex h-5 w-5 items-center justify-center rounded-full opacity-55 hover:opacity-100 yesson-hover cursor-pointer"
                      >
                        <HelpCircle size={12.5} />
                      </button>
                    </Tooltip>
                  </div>
                  {!isManageTab && (
                    <button
                      type="button"
                      onClick={() => setAuthExpandedOnSetup(false)}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] opacity-70 hover:opacity-100 yesson-hover cursor-pointer"
                    >
                      <ChevronDown size={13} />
                      {t('hosting.hide')}
                    </button>
                  )}
                </div>

                <form
                  onSubmit={(e) => void handleConnectSubmit(e)}
                  className="grid gap-2.5 md:grid-cols-[160px_1fr_1fr_auto]"
                >
                  <div>
                    <label
                      htmlFor={`${idPrefix}-auth-channel`}
                      className="mb-1 block text-[11.5px] font-medium"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {t('hosting.method')}
                    </label>
                    <Select
                      id={`${idPrefix}-auth-channel`}
                      size="md"
                      fullWidth
                      data-testid="hosting-auth-channel-select"
                      value={authChannel}
                      onValueChange={(val) => setAuthChannel(val as 'host_token' | 'local_ipc')}
                      options={[
                        { value: 'host_token', label: t('hosting.adminToken') },
                        { value: 'local_ipc', label: t('hosting.localIpc') },
                      ]}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={`${idPrefix}-server-origin`}
                      className="mb-1 block text-[11.5px] font-medium"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {t('hosting.serverUrl')}
                    </label>
                    <div
                      className="yesson-input-shell flex h-8 items-center rounded-[7px] border px-2.5"
                      style={{
                        backgroundColor: 'var(--yesson-bg)',
                        borderColor: 'var(--yesson-border)',
                      }}
                    >
                      <input
                        id={`${idPrefix}-server-origin`}
                        data-testid="hosting-server-origin-input"
                        type="text"
                        value={serverBaseOverride}
                        onChange={(e) => setServerBaseOverride(e.target.value)}
                        placeholder="http://127.0.0.1:3001"
                        className="w-full bg-transparent font-mono text-[12px] outline-none placeholder:opacity-45"
                        style={{ color: 'var(--yesson-text)' }}
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor={`${idPrefix}-host-token`}
                      className="mb-1 block text-[11.5px] font-medium"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {authChannel === 'host_token'
                        ? t('hosting.adminToken')
                        : t('hosting.loopbackIpc')}
                    </label>
                    <div
                      className="yesson-input-shell flex h-8 items-center rounded-[7px] border px-2.5"
                      style={{
                        backgroundColor: 'var(--yesson-bg)',
                        borderColor: 'var(--yesson-border)',
                      }}
                    >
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
                            ? t('hosting.pasteHostAdminToken')
                            : t('hosting.noTokenRequiredOnLoopback')
                        }
                        className="w-full bg-transparent font-mono text-[12px] outline-none placeholder:opacity-45 disabled:opacity-55"
                        style={{ color: 'var(--yesson-text)' }}
                      />
                    </div>
                  </div>

                  <div className="flex items-end gap-1.5">
                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      data-testid="hosting-connect-btn"
                      disabled={loading}
                    >
                      {loading
                        ? t('hosting.connecting')
                        : connected
                          ? t('hosting.reconnect')
                          : t('common.connect')}
                    </Button>
                    {connected && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="md"
                        data-testid="hosting-disconnect-btn"
                        onClick={handleDisconnect}
                      >
                        {t('hosting.lock')}
                      </Button>
                    )}
                  </div>
                </form>

                {authError && (
                  <div
                    data-testid="hosting-auth-error"
                    role="alert"
                    className="flex items-start gap-2 rounded-[7px] px-3 py-2 text-[12px]"
                    style={{
                      backgroundColor: 'var(--yesson-status-critical-bg)',
                      color: 'var(--yesson-status-critical-fg)',
                    }}
                  >
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{authError}</span>
                  </div>
                )}
              </section>
            )}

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
          </div>
        </main>
      </div>
    </div>
  );
}
