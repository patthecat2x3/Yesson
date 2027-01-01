import type {
  HostBackupSnapshotSummary,
  HostDrConfigResponse,
  HostModeSwitchExecuteResponse,
  HostModeSwitchPlanResponse,
  HostRestoreDrillReport,
  HostSwitchMode,
  RcloneRemoteTestResponse,
  RcloneRemoteType,
  StorageDriver,
} from '@yesson/contracts';
import { Button, HelpTip, Select, Switch } from '@yesson/ui';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  CloudUpload,
  Copy,
  Download,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import {
  deleteRcloneRemote,
  downloadTextFile,
  executeHostModeSwitch,
  fetchHostDrConfig,
  type HostPortalAuthConfig,
  HostingApiError,
  planHostModeSwitch,
  runRestoreDrill,
  testRcloneRemote,
  updateHostDrSchedule,
  upsertRcloneRemote,
} from '../../lib/hosting';
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { MessageKey } from '../../lib/i18n/types';

export interface DrAndModeSwitchPanelProps {
  auth: HostPortalAuthConfig;
  serverBaseUrl: string;
  canCallHostAdmin: boolean;
  backups: readonly HostBackupSnapshotSummary[];
  activeWorkspaceId: string;
  onRefreshBackups: () => Promise<void>;
  onCreateQuickBackup: (label: string) => Promise<void>;
  onNotify: (message: string) => void;
}

const MODE_LABELS: Record<HostSwitchMode, MessageKey> = {
  offline_local_only: 'hosting.mode1OfflineLocalOnly',
  local_lan: 'hosting.mode2LocalHostLan',
  nas_server: 'hosting.mode3OwnNasDockerServer',
  cloud_vps: 'hosting.mode4CloudVpsPaaS',
};

export function DrAndModeSwitchPanel({
  auth,
  serverBaseUrl,
  canCallHostAdmin,
  backups,
  activeWorkspaceId,
  onRefreshBackups,
  onCreateQuickBackup,
  onNotify,
}: DrAndModeSwitchPanelProps) {
  const { t, tSource } = useI18n();
  const idPrefix = useId();
  const effectiveBase = serverBaseUrl.trim() || null;

  const [drConfig, setDrConfig] = useState<HostDrConfigResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Tier-3 rclone Remote Form
  const [remoteName, setRemoteName] = useState('offsite-r2');
  const [remoteType, setRemoteType] = useState<RcloneRemoteType>('r2');
  const [remoteTargetPath, setRemoteTargetPath] = useState('yesson-backups/prod');
  const [remoteBucket, setRemoteBucket] = useState('yesson-dr-backups');
  const [remoteEndpoint, setRemoteEndpoint] = useState('https://account.r2.cloudflarestorage.com');
  const [remoteRegion, setRemoteRegion] = useState('auto');
  const [remoteFolderId, setRemoteFolderId] = useState('');
  const [remoteHost, setRemoteHost] = useState('');
  const [remoteUsername, setRemoteUsername] = useState('');
  const [remoteCrypt, setRemoteCrypt] = useState(true);
  const [secretAccessKeyId, setSecretAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [secretCryptPassword, setSecretCryptPassword] = useState('');
  const [savingRemote, setSavingRemote] = useState(false);
  const [testingRemoteId, setTestingRemoteId] = useState<string | null>(null);
  const [lastRemoteTest, setLastRemoteTest] = useState<RcloneRemoteTestResponse | null>(null);

  // Backup & Obsidian Export Mirror Schedule Form
  const [nightlyEnabled, setNightlyEnabled] = useState(true);
  const [nightlyCron, setNightlyCron] = useState('0 2 * * *');
  const [includeBlobs, setIncludeBlobs] = useState(true);
  const [retentionDays, setRetentionDays] = useState(30);
  const [rcloneSyncEnabled, setRcloneSyncEnabled] = useState(false);
  const [selectedRcloneRemoteId, setSelectedRcloneRemoteId] = useState<string>('');
  const [obsidianMirrorEnabled, setObsidianMirrorEnabled] = useState(true);
  const [obsidianMirrorCron, setObsidianMirrorCron] = useState('30 2 * * *');
  const [obsidianMirrorWorkspaceId, setObsidianMirrorWorkspaceId] = useState(activeWorkspaceId);
  const [obsidianMirrorOutDir, setObsidianMirrorOutDir] = useState(
    './.yesson-data/obsidian-mirror',
  );
  const [savingSchedule, setSavingSchedule] = useState(false);

  // 5-Gate Restore Drill Runner
  const [drillBackupId, setDrillBackupId] = useState<string>('');
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [runningDrill, setRunningDrill] = useState(false);
  const [latestDrill, setLatestDrill] = useState<HostRestoreDrillReport | null>(null);

  // Guided Host Mode Switcher (Offline -> Local Host -> NAS/VPS)
  const [sourceMode, setSourceMode] = useState<HostSwitchMode>('offline_local_only');
  const [targetMode, setTargetMode] = useState<HostSwitchMode>('local_lan');
  const [targetOrigin, setTargetOrigin] = useState('https://yesson.local');
  const [targetStorageDriver, setTargetStorageDriver] = useState<StorageDriver>('local-fs');
  const [switchIncludeBlobs, setSwitchIncludeBlobs] = useState(true);
  const [planningSwitch, setPlanningSwitch] = useState(false);
  const [executingSwitch, setExecutingSwitch] = useState(false);
  const [switchPlan, setSwitchPlan] = useState<HostModeSwitchPlanResponse | null>(null);
  const [switchResult, setSwitchResult] = useState<HostModeSwitchExecuteResponse | null>(null);

  const hydrateFromConfig = useCallback((cfg: HostDrConfigResponse) => {
    setDrConfig(cfg);
    setNightlyEnabled(cfg.schedule.nightly_backup_enabled);
    setNightlyCron(cfg.schedule.nightly_backup_cron);
    setIncludeBlobs(cfg.schedule.include_blobs);
    setRetentionDays(cfg.schedule.retention_days);
    setRcloneSyncEnabled(cfg.schedule.rclone_sync_enabled);
    setSelectedRcloneRemoteId(cfg.schedule.rclone_remote_id ?? '');
    setObsidianMirrorEnabled(cfg.schedule.obsidian_mirror_enabled);
    setObsidianMirrorCron(cfg.schedule.obsidian_mirror_cron);
    if (cfg.schedule.obsidian_mirror_workspace_id) {
      setObsidianMirrorWorkspaceId(cfg.schedule.obsidian_mirror_workspace_id);
    }
    if (cfg.schedule.obsidian_mirror_out_dir) {
      setObsidianMirrorOutDir(cfg.schedule.obsidian_mirror_out_dir);
    }
    if (cfg.recent_drills.length > 0) {
      setLatestDrill(cfg.recent_drills[0]!);
    }
  }, []);

  const loadDrConfig = useCallback(async () => {
    if (!canCallHostAdmin) return;
    setLoading(true);
    setErrorMessage(null);
    try {
      const cfg = await fetchHostDrConfig(auth, effectiveBase);
      hydrateFromConfig(cfg);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : t('hosting.unableToLoadDrConfiguration'),
      );
    } finally {
      setLoading(false);
    }
  }, [auth, canCallHostAdmin, effectiveBase, hydrateFromConfig, t]);

  useEffect(() => {
    if (canCallHostAdmin) {
      void loadDrConfig();
    }
  }, [canCallHostAdmin, loadDrConfig]);

  const handleSaveRemote = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSavingRemote(true);
    try {
      const secrets: Record<string, string> = {};
      if (secretAccessKeyId.trim()) secrets['access_key_id'] = secretAccessKeyId.trim();
      if (secretAccessKey) secrets['secret_access_key'] = secretAccessKey;
      if (secretCryptPassword) secrets['crypt_password'] = secretCryptPassword;

      const saved = await upsertRcloneRemote(
        auth,
        {
          name: remoteName.trim(),
          type: remoteType,
          target_path: remoteTargetPath.trim(),
          ...(remoteBucket.trim() ? { bucket: remoteBucket.trim() } : {}),
          ...(remoteEndpoint.trim() ? { endpoint: remoteEndpoint.trim() } : {}),
          ...(remoteRegion.trim() ? { region: remoteRegion.trim() } : {}),
          ...(remoteFolderId.trim() ? { folder_id: remoteFolderId.trim() } : {}),
          ...(remoteHost.trim() ? { host: remoteHost.trim() } : {}),
          ...(remoteUsername.trim() ? { username: remoteUsername.trim() } : {}),
          encrypt_with_crypt: remoteCrypt,
          ...(Object.keys(secrets).length > 0 ? { secrets } : {}),
        },
        effectiveBase,
      );
      // Clear secret inputs from browser memory immediately after saving
      setSecretAccessKeyId('');
      setSecretAccessKey('');
      setSecretCryptPassword('');
      onNotify(t('hosting.tier3RcloneRemoteNameSaved', { name: saved.name }));
      await loadDrConfig();
    } catch (err) {
      setErrorMessage(
        err instanceof HostingApiError
          ? `HTTP ${err.status}: ${err.message}`
          : err instanceof Error
            ? err.message
            : t('hosting.failedToSaveRcloneRemote'),
      );
    } finally {
      setSavingRemote(false);
    }
  };

  const handleDeleteRemote = async (remoteId: string) => {
    setErrorMessage(null);
    try {
      await deleteRcloneRemote(auth, remoteId, effectiveBase);
      onNotify(t('hosting.removedRcloneRemoteRemoteId', { remoteId }));
      await loadDrConfig();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t('hosting.failedToDeleteRcloneRemote'));
    }
  };

  const handleTestRemote = async (remoteId: string) => {
    setErrorMessage(null);
    setTestingRemoteId(remoteId);
    try {
      const res = await testRcloneRemote(auth, remoteId, effectiveBase);
      setLastRemoteTest(res);
      onNotify(
        res.ok
          ? t('hosting.remoteTestPassedRedactedTarget', { redacted_target: res.redacted_target })
          : t('hosting.remoteTestFailedDetail', { detail: res.detail }),
      );
      await loadDrConfig();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : t('hosting.remoteConnectivityTestFailed'),
      );
    } finally {
      setTestingRemoteId(null);
    }
  };

  const handleSaveSchedule = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSavingSchedule(true);
    try {
      await updateHostDrSchedule(
        auth,
        {
          nightly_backup_enabled: nightlyEnabled,
          nightly_backup_cron: nightlyCron.trim(),
          include_blobs: includeBlobs,
          retention_days: retentionDays,
          rclone_sync_enabled: rcloneSyncEnabled,
          rclone_remote_id: selectedRcloneRemoteId || null,
          obsidian_mirror_enabled: obsidianMirrorEnabled,
          obsidian_mirror_cron: obsidianMirrorCron.trim(),
          obsidian_mirror_workspace_id: obsidianMirrorWorkspaceId.trim() || null,
          obsidian_mirror_out_dir: obsidianMirrorOutDir.trim() || null,
        },
        effectiveBase,
      );
      onNotify(t('hosting.nightlyBackupAndObsidianExportMirror'));
      await loadDrConfig();
    } catch (err) {
      setErrorMessage(
        err instanceof HostingApiError
          ? `HTTP ${err.status}: ${err.message}`
          : err instanceof Error
            ? err.message
            : t('hosting.failedToSaveDrSchedule'),
      );
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleQuickBackupClick = async () => {
    setErrorMessage(null);
    setCreatingBackup(true);
    try {
      await onCreateQuickBackup('pre-drill-snapshot');
    } catch (err) {
      setErrorMessage(
        err instanceof HostingApiError
          ? t('hosting.backupFailedHttpStatusMessage', {
              status: String(err.status),
              message: err.message,
            })
          : err instanceof Error
            ? err.message
            : t('hosting.failedToCreateBackupSnapshot'),
      );
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleRunRestoreDrill = async () => {
    setErrorMessage(null);
    setRunningDrill(true);
    try {
      const report = await runRestoreDrill(
        auth,
        drillBackupId ? { backup_id: drillBackupId } : {},
        effectiveBase,
      );
      setLatestDrill(report);
      onNotify(report.summary);
      await loadDrConfig();
    } catch (err) {
      setErrorMessage(
        err instanceof HostingApiError
          ? `HTTP ${err.status}: ${err.message}`
          : err instanceof Error
            ? err.message
            : t('hosting.restoreDrillFailedToExecute'),
      );
    } finally {
      setRunningDrill(false);
    }
  };

  const handlePlanModeSwitch = async () => {
    setErrorMessage(null);
    setSwitchResult(null);
    setPlanningSwitch(true);
    try {
      const plan = await planHostModeSwitch(
        auth,
        {
          source_mode: sourceMode,
          target_mode: targetMode,
          ...(targetOrigin.trim() ? { target_origin: targetOrigin.trim() } : {}),
          target_storage_driver: targetStorageDriver,
          include_blobs: switchIncludeBlobs,
          create_verified_snapshot: true,
        },
        effectiveBase,
      );
      setSwitchPlan(plan);
      await onRefreshBackups();
      onNotify(
        t('hosting.verifiedTransferPlanPlanIdReady', {
          plan_id: plan.plan_id,
          id: plan.transfer_snapshot.id,
        }),
      );
    } catch (err) {
      setErrorMessage(
        err instanceof HostingApiError
          ? `HTTP ${err.status}: ${err.message}`
          : err instanceof Error
            ? err.message
            : t('hosting.failedToPlanHostModeSwitch'),
      );
    } finally {
      setPlanningSwitch(false);
    }
  };

  const handleExecuteModeSwitch = async () => {
    if (!switchPlan) return;
    setErrorMessage(null);
    setExecutingSwitch(true);
    try {
      const res = await executeHostModeSwitch(
        auth,
        {
          backup_id: switchPlan.transfer_snapshot.id,
          source_mode: switchPlan.source_mode,
          target_mode: switchPlan.target_mode,
          target_origin: switchPlan.target_origin,
          ...(switchPlan.migration_job_id ? { migration_job_id: switchPlan.migration_job_id } : {}),
        },
        effectiveBase,
      );
      setSwitchResult(res);
      onNotify(
        t('hosting.hostModeSwitchVerifiedSourceMode', {
          source_mode: res.source_mode,
          target_mode: res.target_mode,
        }),
      );
    } catch (err) {
      setErrorMessage(
        err instanceof HostingApiError
          ? t('hosting.modeSwitchRefusedHttpStatusMessage', {
              status: String(err.status),
              message: err.message,
            })
          : err instanceof Error
            ? err.message
            : t('hosting.hostModeSwitchExecutionFailed'),
      );
    } finally {
      setExecutingSwitch(false);
    }
  };

  const handleTargetModeChange = (next: HostSwitchMode) => {
    setTargetMode(next);
    if (next === 'offline_local_only') {
      setTargetOrigin('http://127.0.0.1:3001');
      setTargetStorageDriver('local-fs');
    } else if (next === 'local_lan') {
      setTargetOrigin('https://yesson.local');
      setTargetStorageDriver('local-fs');
    } else if (next === 'nas_server') {
      setTargetOrigin('https://yesson.nas.local');
      setTargetStorageDriver('s3');
    } else {
      setTargetOrigin('https://notes.example.com');
      setTargetStorageDriver('s3');
    }
  };

  return (
    <div data-testid="dr-and-mode-switch-panel" className="space-y-5">
      {errorMessage && (
        <div
          data-testid="dr-panel-error"
          role="alert"
          className="flex items-start gap-2 rounded-md border px-3 py-2.5 text-xs"
          style={{
            borderColor: 'var(--yesson-danger)',
            backgroundColor: 'var(--yesson-bg-elevated)',
            color: 'var(--yesson-danger)',
          }}
        >
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {!canCallHostAdmin && (
        <div
          className="rounded-md border px-3 py-2.5 text-xs"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text-muted)',
          }}
        >
          {t('hosting.connectWithYourHostAdminToken')}
        </div>
      )}

      {/* Section A: Off-Site rclone Remote Configurator */}
      <section
        data-testid="dr-rclone-section"
        className="rounded-lg border p-4 space-y-4"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CloudUpload size={16} aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold">{t('hosting.offSiteBackupRemotesRclone')}</h2>
              <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('hosting.credentialsAreEncryptedAtRestAnd')}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={!canCallHostAdmin || loading}
            onClick={() => void loadDrConfig()}
          >
            <RefreshCw size={13} aria-hidden="true" />
            <span>{t('common.refresh')}</span>
          </Button>
        </div>

        <form onSubmit={(e) => void handleSaveRemote(e)} className="grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor={`${idPrefix}-rc-name`} className="mb-1 block text-[11px] font-medium">
              {t('hosting.remoteName')}
            </label>
            <input
              id={`${idPrefix}-rc-name`}
              data-testid="dr-remote-name-input"
              type="text"
              required
              value={remoteName}
              onChange={(e) => setRemoteName(e.target.value)}
              placeholder="offsite-r2"
              className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>

          <div>
            <label htmlFor={`${idPrefix}-rc-type`} className="mb-1 block text-[11px] font-medium">
              {t('hosting.providerType')}
            </label>
            <Select
              id={`${idPrefix}-rc-type`}
              data-testid="dr-remote-type-select"
              value={remoteType}
              onValueChange={(val) => setRemoteType(val as RcloneRemoteType)}
              options={[
                { value: 'r2', label: 'Cloudflare R2' },
                { value: 'b2', label: 'Backblaze B2' },
                { value: 's3', label: t('hosting.s3Compatible') },
                { value: 'gdrive', label: t('hosting.googleDrive') },
                { value: 'sftp', label: 'SFTP / NAS' },
                { value: 'webdav', label: 'WebDAV' },
                { value: 'local', label: t('hosting.localMountedDrive') },
              ]}
            />
          </div>

          <div>
            <label htmlFor={`${idPrefix}-rc-path`} className="mb-1 block text-[11px] font-medium">
              {t('hosting.targetPath')}
            </label>
            <input
              id={`${idPrefix}-rc-path`}
              data-testid="dr-remote-path-input"
              type="text"
              required
              value={remoteTargetPath}
              onChange={(e) => setRemoteTargetPath(e.target.value)}
              placeholder="yesson-backups/prod"
              className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>

          {(remoteType === 's3' || remoteType === 'r2' || remoteType === 'b2') && (
            <>
              <div>
                <label
                  htmlFor={`${idPrefix}-rc-bucket`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  {t('hosting.bucket')}
                </label>
                <input
                  id={`${idPrefix}-rc-bucket`}
                  data-testid="dr-remote-bucket-input"
                  type="text"
                  value={remoteBucket}
                  onChange={(e) => setRemoteBucket(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-rc-endpoint`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  {t('common.endpointUrl')}
                </label>
                <input
                  id={`${idPrefix}-rc-endpoint`}
                  data-testid="dr-remote-endpoint-input"
                  type="url"
                  value={remoteEndpoint}
                  onChange={(e) => setRemoteEndpoint(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-rc-region`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  {t('hosting.region')}
                </label>
                <input
                  id={`${idPrefix}-rc-region`}
                  type="text"
                  value={remoteRegion}
                  onChange={(e) => setRemoteRegion(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
            </>
          )}

          {remoteType === 'gdrive' && (
            <div className="sm:col-span-3">
              <label
                htmlFor={`${idPrefix}-rc-folder`}
                className="mb-1 block text-[11px] font-medium"
              >
                {t('hosting.googleDriveRootFolderId')}
              </label>
              <input
                id={`${idPrefix}-rc-folder`}
                type="text"
                value={remoteFolderId}
                onChange={(e) => setRemoteFolderId(e.target.value)}
                className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>
          )}

          {(remoteType === 'sftp' || remoteType === 'webdav') && (
            <>
              <div>
                <label
                  htmlFor={`${idPrefix}-rc-host`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  {t('hosting.host')}
                </label>
                <input
                  id={`${idPrefix}-rc-host`}
                  type="text"
                  value={remoteHost}
                  onChange={(e) => setRemoteHost(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-rc-user`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  {t('hosting.username')}
                </label>
                <input
                  id={`${idPrefix}-rc-user`}
                  type="text"
                  value={remoteUsername}
                  onChange={(e) => setRemoteUsername(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
            </>
          )}

          {/* Secret Inputs */}
          <div>
            <label htmlFor={`${idPrefix}-rc-ak`} className="mb-1 block text-[11px] font-medium">
              {t('hosting.accessKeyIdRedacted')}
            </label>
            <input
              id={`${idPrefix}-rc-ak`}
              data-testid="dr-remote-access-key-input"
              type="password"
              autoComplete="off"
              value={secretAccessKeyId}
              onChange={(e) => setSecretAccessKeyId(e.target.value)}
              placeholder={t('hosting.encryptedViaKeyring')}
              className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>

          <div>
            <label htmlFor={`${idPrefix}-rc-sk`} className="mb-1 block text-[11px] font-medium">
              {t('hosting.secretKeyPasswordRedacted')}
            </label>
            <input
              id={`${idPrefix}-rc-sk`}
              data-testid="dr-remote-secret-key-input"
              type="password"
              autoComplete="off"
              value={secretAccessKey}
              onChange={(e) => setSecretAccessKey(e.target.value)}
              placeholder={t('hosting.encryptedViaKeyring')}
              className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-rc-crypt-pw`}
              className="mb-1 block text-[11px] font-medium"
            >
              {t('hosting.rcloneCryptPassphraseRedacted')}
            </label>
            <input
              id={`${idPrefix}-rc-crypt-pw`}
              data-testid="dr-remote-crypt-pass-input"
              type="password"
              autoComplete="off"
              value={secretCryptPassword}
              onChange={(e) => setSecretCryptPassword(e.target.value)}
              placeholder={t('hosting.clientSideBackupEncryptionKey')}
              className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>

          <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <Switch
                id={`${idPrefix}-rc-crypt`}
                checked={remoteCrypt}
                onCheckedChange={setRemoteCrypt}
                ariaLabel={t('hosting.wrapRemoteWithZeroKnowledgeRclone')}
              />
              <label htmlFor={`${idPrefix}-rc-crypt`} className="text-xs cursor-pointer">
                {t('hosting.wrapRemoteWithZeroKnowledgeRclone')}
              </label>
            </div>
            <Button
              type="submit"
              variant="primary"
              data-testid="dr-save-remote-btn"
              disabled={!canCallHostAdmin || savingRemote}
            >
              <Plus size={14} aria-hidden="true" />
              <span>{savingRemote ? t('automations.saving') : t('hosting.saveTier3Remote')}</span>
            </Button>
          </div>
        </form>

        {/* Configured Remotes List */}
        {drConfig && drConfig.remotes.length > 0 && (
          <div data-testid="dr-remotes-list" className="space-y-2 pt-1">
            {drConfig.remotes.map((remote) => (
              <div
                key={remote.id}
                data-testid={`dr-remote-row-${remote.name}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-xs"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                }}
              >
                <div className="space-y-0.5">
                  <div className="font-mono font-semibold">{remote.redacted_target}</div>
                  <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    {t('hosting.secretsEncryptedAndRedactedValueValue2', {
                      value: remote.has_secrets ? remote.secret_keys_configured.join(', ') : 'none',
                      value2: remote.last_test_detail ? ` · ${remote.last_test_detail}` : '',
                    })}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    data-testid={`dr-test-remote-${remote.name}`}
                    disabled={testingRemoteId === remote.id}
                    onClick={() => void handleTestRemote(remote.id)}
                  >
                    <span>
                      {testingRemoteId === remote.id
                        ? t('hosting.testing')
                        : t('hosting.testRemote')}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    aria-label={t('hosting.deleteRemoteName', { name: remote.name })}
                    onClick={() => void handleDeleteRemote(remote.id)}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {lastRemoteTest && (
          <div
            data-testid="dr-remote-test-result"
            role="status"
            className="rounded-md border p-3 text-xs space-y-1"
            style={{
              borderColor: lastRemoteTest.ok ? 'var(--yesson-border)' : 'var(--yesson-danger)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="font-semibold">
              {lastRemoteTest.ok ? t('hosting.remoteValidated') : t('hosting.remoteCheckFailed')} ·{' '}
              {lastRemoteTest.redacted_target}
            </div>
            <p>{lastRemoteTest.detail}</p>
            <code className="block text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {lastRemoteTest.command_preview}
            </code>
          </div>
        )}
      </section>

      {/* Section B: Nightly Backups & Obsidian Export Mirror Schedule */}
      <section
        data-testid="dr-schedule-section"
        className="rounded-lg border p-4 space-y-4"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex items-center gap-2">
          <CalendarClock size={16} aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold">
              {t('hosting.nightlyBackupsAndObsidianExportMirror')}
            </h2>
            <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('hosting.automatesCompressedPostgreSQLBackupsAttachmentSnapshots')}
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleSaveSchedule(e)} className="grid gap-3 sm:grid-cols-2">
          <div
            className="space-y-3 rounded-md border p-3"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="flex items-center gap-2">
              <Switch
                id={`${idPrefix}-nightly-enabled`}
                checked={nightlyEnabled}
                onCheckedChange={setNightlyEnabled}
                ariaLabel={t('hosting.enableNightlyHostBackups')}
              />
              <label
                htmlFor={`${idPrefix}-nightly-enabled`}
                className="text-xs font-medium cursor-pointer"
              >
                {t('hosting.enableNightlyHostBackups')}
              </label>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <label
                  htmlFor={`${idPrefix}-nightly-cron`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  {t('hosting.backupCronUtc')}
                </label>
                <input
                  id={`${idPrefix}-nightly-cron`}
                  data-testid="dr-nightly-cron-input"
                  type="text"
                  value={nightlyCron}
                  onChange={(e) => setNightlyCron(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-1.5 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-retention`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  {t('hosting.retentionDays')}
                </label>
                <input
                  id={`${idPrefix}-retention`}
                  data-testid="dr-retention-days-input"
                  type="number"
                  min={1}
                  max={3650}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(Math.max(1, Number(e.target.value) || 30))}
                  className="w-full rounded-md border px-2.5 py-1.5 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                id={`${idPrefix}-include-blobs`}
                checked={includeBlobs}
                onCheckedChange={setIncludeBlobs}
                ariaLabel={t('hosting.includeContentAddressedBlobsInNightly')}
              />
              <label htmlFor={`${idPrefix}-include-blobs`} className="text-xs cursor-pointer">
                {t('hosting.includeContentAddressedBlobsInNightly')}
              </label>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                id={`${idPrefix}-rclone-sync`}
                checked={rcloneSyncEnabled}
                onCheckedChange={setRcloneSyncEnabled}
                ariaLabel={t('hosting.syncSnapshotsOffSiteViaRclone')}
              />
              <label htmlFor={`${idPrefix}-rclone-sync`} className="text-xs cursor-pointer">
                {t('hosting.syncSnapshotsOffSiteViaRclone')}
              </label>
            </div>
            <div>
              <label
                htmlFor={`${idPrefix}-sync-remote`}
                className="mb-1 block text-[11px] font-medium"
              >
                {t('hosting.targetRcloneRemote')}
              </label>
              <Select
                id={`${idPrefix}-sync-remote`}
                data-testid="dr-sync-remote-select"
                value={selectedRcloneRemoteId}
                onValueChange={setSelectedRcloneRemoteId}
                options={[
                  { value: '', label: t('hosting.noneLocalBackupsOnly') },
                  ...(drConfig?.remotes ?? []).map((r) => ({
                    value: r.id,
                    label: `${r.name} (${r.type})`,
                  })),
                ]}
              />
            </div>
          </div>

          <div
            className="space-y-3 rounded-md border p-3"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="flex items-center gap-2">
              <Switch
                id={`${idPrefix}-mirror-enabled`}
                checked={obsidianMirrorEnabled}
                onCheckedChange={setObsidianMirrorEnabled}
                ariaLabel={t('hosting.enableNightlyObsidianMarkdownExportMirror')}
              />
              <label
                htmlFor={`${idPrefix}-mirror-enabled`}
                className="text-xs font-medium cursor-pointer"
              >
                {t('hosting.enableNightlyObsidianMarkdownExportMirror')}
              </label>
            </div>
            <div>
              <label
                htmlFor={`${idPrefix}-mirror-cron`}
                className="mb-1 block text-[11px] font-medium"
              >
                {t('hosting.mirrorCronUtc')}
              </label>
              <input
                id={`${idPrefix}-mirror-cron`}
                data-testid="dr-mirror-cron-input"
                type="text"
                value={obsidianMirrorCron}
                onChange={(e) => setObsidianMirrorCron(e.target.value)}
                className="w-full rounded-md border px-2.5 py-1.5 text-xs font-mono"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>
            <div>
              <label
                htmlFor={`${idPrefix}-mirror-ws`}
                className="mb-1 block text-[11px] font-medium"
              >
                {t('hosting.workspaceId')}
              </label>
              <input
                id={`${idPrefix}-mirror-ws`}
                data-testid="dr-mirror-workspace-input"
                type="text"
                value={obsidianMirrorWorkspaceId}
                onChange={(e) => setObsidianMirrorWorkspaceId(e.target.value)}
                className="w-full rounded-md border px-2.5 py-1.5 text-xs font-mono"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>
            <div>
              <label
                htmlFor={`${idPrefix}-mirror-dir`}
                className="mb-1 block text-[11px] font-medium"
              >
                {t('hosting.mirrorOutputDirectory')}
              </label>
              <input
                id={`${idPrefix}-mirror-dir`}
                data-testid="dr-mirror-dir-input"
                type="text"
                value={obsidianMirrorOutDir}
                onChange={(e) => setObsidianMirrorOutDir(e.target.value)}
                className="w-full rounded-md border px-2.5 py-1.5 text-xs font-mono"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>
          </div>

          <div className="sm:col-span-2 flex justify-end">
            <Button
              type="submit"
              variant="primary"
              data-testid="dr-save-schedule-btn"
              disabled={!canCallHostAdmin || savingSchedule}
            >
              <span>
                {savingSchedule
                  ? t('hosting.savingSchedule')
                  : t('hosting.saveBackupAndMirrorSchedule')}
              </span>
            </Button>
          </div>
        </form>
      </section>

      {/* Section C: On-Demand 5-Gate Restore Drill Runner */}
      <section
        data-testid="dr-restore-drill-section"
        className="rounded-lg border p-4 space-y-4"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} aria-hidden="true" />
            <div>
              <div className="flex items-center gap-1.5">
                <h2 className="text-sm font-semibold">{t('hosting.testBackupRestore')}</h2>
                <HelpTip
                  title={t('hosting.automatedRestoreVerificationChecks')}
                  items={[
                    t('hosting.backupFileIntegrityChecksum'),
                    t('hosting.databaseArchiveStructureCheck'),
                    t('hosting.coreTableRowCountsMatch'),
                    t('hosting.uploadedAttachmentsIntegrity'),
                    t('hosting.serverHealthReadinessCheck'),
                  ]}
                  ariaLabel={t('hosting.aboutBackupRestoreVerification')}
                />
              </div>
              <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('hosting.verifyThatYourLatestBackupCan')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              data-testid="dr-quick-backup-btn"
              disabled={!canCallHostAdmin || creatingBackup}
              onClick={() => void handleQuickBackupClick()}
            >
              <span>
                {creatingBackup ? t('hosting.creatingSnapshot') : t('hosting.createSnapshotNow')}
              </span>
            </Button>
            <Button
              type="button"
              variant="primary"
              data-testid="dr-run-drill-btn"
              disabled={!canCallHostAdmin || runningDrill}
              onClick={() => void handleRunRestoreDrill()}
            >
              <Play size={14} aria-hidden="true" />
              <span>
                {runningDrill ? t('hosting.runningRestoreTest') : t('hosting.testBackupRestore')}
              </span>
            </Button>
          </div>
        </div>

        <div className="max-w-md">
          <label htmlFor={`${idPrefix}-drill-snap`} className="mb-1 block text-[11px] font-medium">
            {t('hosting.targetBackupSnapshot')}
          </label>
          <Select
            id={`${idPrefix}-drill-snap`}
            data-testid="dr-drill-snapshot-select"
            value={drillBackupId}
            onValueChange={setDrillBackupId}
            options={[
              {
                value: '',
                label: backups[0]
                  ? t('hosting.latestVerifiedSnapshotIdValue', {
                      id: backups[0].id,
                      value: backups[0].verified ? 'SHA-256 OK' : t('hosting.invalid'),
                    })
                  : t('hosting.latestVerifiedSnapshotNoneYet'),
              },
              ...backups.map((b) => ({
                value: b.id,
                label: `${b.id} (${b.verified ? 'SHA-256 OK' : t('hosting.invalid')})`,
              })),
            ]}
          />
        </div>

        {latestDrill && (
          <div
            data-testid="dr-latest-drill-report"
            className="rounded-md border p-3.5 space-y-3"
            style={{
              borderColor:
                latestDrill.status === 'pass' ? 'var(--yesson-border)' : 'var(--yesson-danger)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-semibold">{latestDrill.summary}</div>
              <span
                data-testid="dr-drill-status-pill"
                className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase"
                style={{
                  borderColor:
                    latestDrill.status === 'pass' ? 'var(--yesson-border)' : 'var(--yesson-danger)',
                  color:
                    latestDrill.status === 'pass' ? 'var(--yesson-text)' : 'var(--yesson-danger)',
                }}
              >
                {latestDrill.status === 'pass' ? (
                  <CheckCircle2 size={12} aria-hidden="true" />
                ) : (
                  <XCircle size={12} aria-hidden="true" />
                )}
                {t('hosting.statusVerifiedBlobsBlobsDurationMs', {
                  status: latestDrill.status,
                  verified_blobs: latestDrill.verified_blobs,
                  duration_ms: latestDrill.duration_ms,
                })}
              </span>
            </div>

            <div className="grid gap-2">
              {latestDrill.gates.map((gate) => (
                <div
                  key={gate.id}
                  data-testid={`dr-drill-gate-${gate.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2 text-xs"
                  style={{
                    borderColor:
                      gate.status === 'pass' ? 'var(--yesson-border)' : 'var(--yesson-danger)',
                    backgroundColor: 'var(--yesson-bg)',
                  }}
                >
                  <div>
                    <div className="font-medium">{tSource(gate.label)}</div>
                    <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                      {gate.detail}
                    </div>
                  </div>
                  <span className="font-mono text-[11px] font-semibold uppercase">
                    {gate.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Section D: Guided Host Mode Switcher (Offline -> Local Host -> NAS/VPS) */}
      <section
        data-testid="host-mode-switcher-section"
        className="rounded-lg border p-4 space-y-4"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex items-center gap-2">
          <ArrowRight size={16} aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold">
              {t('hosting.guidedHostModeSwitcherOfflineLocal')}
            </h2>
            <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('hosting.createsASha256VerifiedDatabase')}
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`${idPrefix}-src-mode`} className="mb-1 block text-[11px] font-medium">
              {t('hosting.currentHostMode')}
            </label>
            <Select
              id={`${idPrefix}-src-mode`}
              data-testid="mode-switch-source-select"
              value={sourceMode}
              onValueChange={(val) => setSourceMode(val as HostSwitchMode)}
              options={(Object.keys(MODE_LABELS) as HostSwitchMode[]).map((m) => ({
                value: m,
                label: t(MODE_LABELS[m]),
              }))}
            />
          </div>

          <div>
            <label htmlFor={`${idPrefix}-dst-mode`} className="mb-1 block text-[11px] font-medium">
              {t('hosting.targetHostMode')}
            </label>
            <Select
              id={`${idPrefix}-dst-mode`}
              data-testid="mode-switch-target-select"
              value={targetMode}
              onValueChange={(val) => handleTargetModeChange(val as HostSwitchMode)}
              options={(Object.keys(MODE_LABELS) as HostSwitchMode[]).map((m) => ({
                value: m,
                label: t(MODE_LABELS[m]),
              }))}
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-dst-origin`}
              className="mb-1 block text-[11px] font-medium"
            >
              {t('hosting.targetOriginUrl')}
            </label>
            <input
              id={`${idPrefix}-dst-origin`}
              data-testid="mode-switch-origin-input"
              type="url"
              value={targetOrigin}
              onChange={(e) => setTargetOrigin(e.target.value)}
              className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>

          <div>
            <label htmlFor={`${idPrefix}-dst-drv`} className="mb-1 block text-[11px] font-medium">
              {t('hosting.targetBlobStore')}
            </label>
            <Select
              id={`${idPrefix}-dst-drv`}
              data-testid="mode-switch-storage-select"
              value={targetStorageDriver}
              onValueChange={(val) => setTargetStorageDriver(val as StorageDriver)}
              options={[
                { value: 'local-fs', label: t('hosting.localFilesystemLocalFs') },
                { value: 's3', label: t('hosting.s3CompatibleS3') },
                { value: 'gdrive', label: 'Google Drive (gdrive)' },
              ]}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Switch
              id={`${idPrefix}-switch-blobs`}
              checked={switchIncludeBlobs}
              onCheckedChange={setSwitchIncludeBlobs}
              ariaLabel={t('hosting.bundleContentAddressedBlobsIntoVerified')}
            />
            <label htmlFor={`${idPrefix}-switch-blobs`} className="text-xs cursor-pointer">
              {t('hosting.bundleContentAddressedBlobsIntoVerified')}
            </label>
          </div>
          <Button
            type="button"
            variant="primary"
            data-testid="mode-switch-plan-btn"
            disabled={!canCallHostAdmin || planningSwitch || sourceMode === targetMode}
            onClick={() => void handlePlanModeSwitch()}
          >
            <span>
              {planningSwitch
                ? t('hosting.buildingTransferSnapshot')
                : t('hosting.generateVerifiedTransferPlan')}
            </span>
          </Button>
        </div>

        {switchPlan && (
          <div
            data-testid="mode-switch-plan-result"
            className="rounded-md border p-3.5 space-y-3 text-xs"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold">
                {t('hosting.plan')} <span className="font-mono">{switchPlan.plan_id}</span>{' '}
                {t('hosting.snapshot')}{' '}
                <span className="font-mono">{switchPlan.transfer_snapshot.id}</span>
              </div>
              <span className="font-mono text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                SHA-256: {switchPlan.transfer_snapshot.manifest_sha256.slice(0, 16)}…
              </span>
            </div>

            <div className="space-y-1.5">
              {switchPlan.steps.map((step) => (
                <div
                  key={step.id}
                  className="rounded border px-3 py-2"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 font-medium">
                    <span>{tSource(step.title)}</span>
                    <span className="text-[10px] uppercase font-mono">{step.status}</span>
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    {step.detail}
                  </p>
                  {step.command && (
                    <code className="mt-1 block text-[11px] font-mono">{step.command}</code>
                  )}
                </div>
              ))}
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-medium">
                  {t('hosting.targetEnvironmentTemplateRedacted')}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      void navigator.clipboard.writeText(switchPlan.env_template_redacted);
                      onNotify(t('hosting.targetEnvTemplateCopied'));
                    }}
                  >
                    <Copy size={12} aria-hidden="true" />
                    <span>{t('common.copy')}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      downloadTextFile(
                        `yesson-${switchPlan.target_mode}.env`,
                        switchPlan.env_template_redacted,
                      )
                    }
                  >
                    <Download size={12} aria-hidden="true" />
                    <span>{t('hosting.downloadEnv')}</span>
                  </Button>
                </div>
              </div>
              <pre
                className="overflow-x-auto rounded border p-2.5 text-[11px] font-mono"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border)',
                }}
              >
                {switchPlan.env_template_redacted}
              </pre>
            </div>

            <div className="flex justify-end">
              <Button
                type="button"
                variant="primary"
                data-testid="mode-switch-execute-btn"
                disabled={!switchPlan.ready_to_execute || executingSwitch}
                onClick={() => void handleExecuteModeSwitch()}
              >
                <CheckCircle2 size={14} aria-hidden="true" />
                <span>
                  {executingSwitch
                    ? t('hosting.verifyingAndRecordingSwitch')
                    : t('hosting.executeVerifiedModeSwitch')}
                </span>
              </Button>
            </div>
          </div>
        )}

        {switchResult && (
          <div
            data-testid="mode-switch-complete-banner"
            role="status"
            className="rounded-md border p-3.5 space-y-1.5 text-xs"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex items-center gap-1.5 font-semibold">
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>
                {t('hosting.modeSwitchVerifiedSourceModeTarget', {
                  source_mode: switchResult.source_mode,
                  target_mode: switchResult.target_mode,
                  verified_blob_count: switchResult.verified_blob_count,
                })}
              </span>
            </div>
            <p className="font-mono text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('hosting.rollbackSnapshotRollbackBackupIdManifest', {
                rollback_backup_id: switchResult.rollback_backup_id,
                verified_manifest_sha256: switchResult.verified_manifest_sha256.slice(0, 16),
              })}
            </p>
            <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
              {switchResult.next_actions.map((act, i) => (
                <li key={i}>{act}</li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
