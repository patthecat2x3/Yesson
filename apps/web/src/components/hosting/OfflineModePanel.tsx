import type { HostStatusResponse } from '@yesson/contracts';
import { Button, HelpTip, Select, Switch } from '@yesson/ui';
import {
  CheckCircle2,
  Copy,
  FolderOpen,
  HardDrive,
  Laptop,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import { useId, useState } from 'react';
import {
  type DesktopDataDirValidationResult,
  type DesktopHostStatusSnapshot,
  hostPickDataDir,
  hostSetDataDir,
  hostSwitchBindMode,
} from '../../lib/desktop-bridge';
import {
  buildObsidianMirrorCliCommand,
  type LocalBackupSchedule,
  type ObsidianMirrorSchedule,
  type OfflineLocalProfileConfig,
} from '../../lib/hosting';
import { formatDateTime } from '../../lib/i18n/formatters';
import { useI18n } from '../../lib/i18n/I18nProvider';

export interface OfflineModePanelProps {
  isDesktop: boolean;
  workspaceId: string;
  hostStatus: HostStatusResponse | null;
  desktopHostStatus: DesktopHostStatusSnapshot | null;
  offlineConfig: OfflineLocalProfileConfig;
  onUpdateOfflineConfig: (next: OfflineLocalProfileConfig) => void;
  onRunBackupNow: (label: string) => Promise<void>;
  onDesktopStatusChanged?: (snapshot: DesktopHostStatusSnapshot) => void;
  onNotify: (message: string) => void;
  canCallHostAdmin: boolean;
}

export function OfflineModePanel({
  isDesktop,
  workspaceId,
  hostStatus,
  desktopHostStatus,
  offlineConfig,
  onUpdateOfflineConfig,
  onRunBackupNow,
  onDesktopStatusChanged,
  onNotify,
  canCallHostAdmin,
}: OfflineModePanelProps) {
  const { formatPrefs, t } = useI18n();
  const idPrefix = useId();
  const [applyingProfile, setApplyingProfile] = useState(false);
  const [runningBackup, setRunningBackup] = useState(false);
  const [runningMirror, setRunningMirror] = useState(false);
  const [dirValidation, setDirValidation] = useState<DesktopDataDirValidationResult | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<{ ok: boolean; message: string } | null>(
    null,
  );

  const effectiveLoopbackActive = Boolean(
    offlineConfig.localOnlyEnabled &&
    (desktopHostStatus
      ? desktopHostStatus.bindMode === 'local_only'
      : hostStatus
        ? hostStatus.server.local_only_active ||
          hostStatus.server.host === '127.0.0.1' ||
          hostStatus.server.host === 'localhost'
        : true),
  );

  const mirrorCli = buildObsidianMirrorCliCommand(workspaceId, offlineConfig.obsidianMirrorPath);

  const handleActivateLocalOnly = async () => {
    setApplyingProfile(true);
    setStatusFeedback(null);
    try {
      if (isDesktop) {
        const updated = await hostSwitchBindMode({
          bindMode: 'local_only',
          requireAuth: false,
          restartIfRunning: true,
        });
        if (updated) {
          onDesktopStatusChanged?.(updated);
        }
      }
      onUpdateOfflineConfig({
        ...offlineConfig,
        localOnlyEnabled: true,
      });
      setStatusFeedback({
        ok: true,
        message: t('hosting.localOnlyLoopbackProfileActivated127'),
      });
      onNotify(t('hosting.localOnlyLoopbackProfileActivated'));
    } catch (err) {
      setStatusFeedback({
        ok: false,
        message: err instanceof Error ? err.message : t('hosting.failedToActivateLocalOnlyProfile'),
      });
    } finally {
      setApplyingProfile(false);
    }
  };

  const handlePickDataDir = async () => {
    if (!isDesktop) return;
    const picked = await hostPickDataDir(true);
    if (!picked || picked.cancelled) return;
    if (picked.validation) {
      setDirValidation(picked.validation);
    }
    if (picked.selectedPath) {
      onUpdateOfflineConfig({ ...offlineConfig, dataDir: picked.selectedPath });
      onNotify(t('hosting.dataDirectorySetToSelectedPath', { selectedPath: picked.selectedPath }));
    } else if (picked.error) {
      setStatusFeedback({ ok: false, message: picked.error });
    }
  };

  const handleValidateDataDir = async () => {
    if (!isDesktop) {
      onNotify(t('hosting.localDataDirectoryPathSaved'));
      return;
    }
    const validation = await hostSetDataDir(offlineConfig.dataDir);
    if (validation) {
      setDirValidation(validation);
      if (validation.valid) {
        onUpdateOfflineConfig({ ...offlineConfig, dataDir: validation.normalizedPath });
        onNotify(t('hosting.dataDirectoryValidatedAndSaved'));
      }
    }
  };

  const handleRunLocalBackupNow = async () => {
    setRunningBackup(true);
    setStatusFeedback(null);
    try {
      if (canCallHostAdmin) {
        await onRunBackupNow('local-only-scheduled');
      }
      const nowIso = new Date().toISOString();
      onUpdateOfflineConfig({ ...offlineConfig, lastLocalBackupAt: nowIso });
      setStatusFeedback({
        ok: true,
        message: canCallHostAdmin
          ? t('hosting.verifiedLocalBackupSnapshotCreatedVia')
          : t('hosting.localOnlyOfflineBackupCheckpointRecorded'),
      });
    } catch (err) {
      setStatusFeedback({
        ok: false,
        message: err instanceof Error ? err.message : t('hosting.backupFailed'),
      });
    } finally {
      setRunningBackup(false);
    }
  };

  const handleRunObsidianMirror = async () => {
    setRunningMirror(true);
    setStatusFeedback(null);
    try {
      const nowIso = new Date().toISOString();
      onUpdateOfflineConfig({ ...offlineConfig, lastObsidianMirrorAt: nowIso });
      setStatusFeedback({
        ok: true,
        message: t('hosting.obsidianMirrorConfigurationSavedForObsidianMirrorPath', {
          obsidianMirrorPath: offlineConfig.obsidianMirrorPath,
        }),
      });
      onNotify(t('hosting.obsidianMirrorScheduleUpdated'));
    } finally {
      setRunningMirror(false);
    }
  };

  const handleCopyCommand = async (text: string, label: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      onNotify(t('hosting.labelCopied', { label }));
    } catch {
      onNotify(t('hosting.unableToCopyLabel', { label }));
    }
  };

  return (
    <div data-testid="hosting-mode-offline-panel" className="space-y-5">
      {/* Mode 1 Hero Card */}
      <section
        className="rounded-lg border p-5"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Laptop size={18} aria-hidden="true" />
              <h2 className="text-sm font-semibold">{t('hosting.offlineModeLocalOnly')}</h2>
              <span
                data-testid="offline-profile-status-badge"
                className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                  color: 'var(--yesson-text)',
                }}
              >
                <ShieldCheck size={12} aria-hidden="true" />
                {effectiveLoopbackActive
                  ? t('hosting.localOnly127001')
                  : t('hosting.networkedHostActive')}
              </span>
            </div>
            <p className="text-sm" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('hosting.singleDevicePersistenceWithZeroExternal')}
              <code>127.0.0.1</code> {t('hosting.onlyPublicApiRemoteMcpAnd')}
            </p>
          </div>

          <Button
            type="button"
            variant="primary"
            data-testid="offline-activate-local-only-btn"
            disabled={applyingProfile}
            onClick={() => void handleActivateLocalOnly()}
          >
            {applyingProfile ? t('hosting.activating') : t('hosting.activateLocalOnlyProfile')}
          </Button>
        </div>

        {statusFeedback && (
          <div
            data-testid="offline-profile-feedback"
            role="status"
            className="mt-4 flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
            style={{
              borderColor: statusFeedback.ok ? 'var(--yesson-border)' : 'var(--yesson-danger)',
              backgroundColor: 'var(--yesson-bg-subtle)',
              color: statusFeedback.ok ? 'var(--yesson-text)' : 'var(--yesson-danger)',
            }}
          >
            {statusFeedback.ok ? (
              <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            )}
            <span>{statusFeedback.message}</span>
          </div>
        )}

        {/* Data Directory */}
        <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto]">
          <div>
            <label
              htmlFor={`${idPrefix}-data-dir`}
              className="mb-1 flex items-center gap-1.5 text-xs font-medium"
              style={{ color: 'var(--yesson-text)' }}
            >
              <span>{t('hosting.localDataFolder')}</span>
              <HelpTip
                content={t('hosting.folderWhereYessonStoresItsLocal')}
                ariaLabel={t('hosting.aboutLocalDataFolder')}
              />
            </label>
            <input
              id={`${idPrefix}-data-dir`}
              data-testid="offline-data-dir-input"
              type="text"
              value={offlineConfig.dataDir}
              onChange={(e) => onUpdateOfflineConfig({ ...offlineConfig, dataDir: e.target.value })}
              className="w-full rounded-md border px-3 py-2 text-xs font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
              placeholder="~/.yesson/data"
            />
          </div>
          <div className="flex items-end gap-2">
            {isDesktop && (
              <Button
                type="button"
                variant="secondary"
                data-testid="offline-pick-data-dir-btn"
                onClick={() => void handlePickDataDir()}
              >
                <FolderOpen size={14} className="mr-1.5" aria-hidden="true" />
                {t('hosting.chooseFolder')}
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              data-testid="offline-save-data-dir-btn"
              onClick={() => void handleValidateDataDir()}
            >
              {t('hosting.savePath')}
            </Button>
          </div>
        </div>

        {dirValidation && dirValidation.warnings.length > 0 && (
          <div
            className="mt-3 rounded-md border px-3 py-2 text-xs"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
              color: 'var(--yesson-text)',
            }}
          >
            <p className="font-medium">{t('hosting.dataDirectoryWarnings')}</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {dirValidation.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Two-Column Cards: Scheduled Local Backup & Obsidian Mirror */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Scheduled Local Backup */}
        <section
          className="rounded-lg border p-5 space-y-4"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <HardDrive size={15} aria-hidden="true" />
                {t('hosting.scheduledLocalBackup')}
              </h3>
              <p className="mt-1 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('hosting.automaticSha256VerifiedLocalSnapshots')}
              </p>
            </div>
            <Switch
              checked={offlineConfig.backupEnabled}
              onCheckedChange={(checked) =>
                onUpdateOfflineConfig({ ...offlineConfig, backupEnabled: checked })
              }
              ariaLabel={t('hosting.enableScheduledLocalBackup')}
              data-testid="offline-backup-enabled-switch"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`${idPrefix}-backup-schedule`}
                className="mb-1 block text-xs font-medium"
              >
                {t('hosting.backupSchedule')}
              </label>
              <Select
                id={`${idPrefix}-backup-schedule`}
                data-testid="offline-backup-schedule-select"
                value={offlineConfig.backupSchedule}
                onValueChange={(val) =>
                  onUpdateOfflineConfig({
                    ...offlineConfig,
                    backupSchedule: val as LocalBackupSchedule,
                  })
                }
                options={[
                  { value: 'daily', label: t('hosting.dailyRecommended') },
                  { value: 'weekly', label: t('hosting.weekly') },
                  { value: 'manual', label: t('hosting.manualOnly') },
                ]}
              />
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-backup-retention`}
                className="mb-1 block text-xs font-medium"
              >
                {t('hosting.keepSnapshots')}
              </label>
              <input
                id={`${idPrefix}-backup-retention`}
                data-testid="offline-backup-retention-input"
                type="number"
                min={1}
                max={365}
                value={offlineConfig.backupRetentionCount}
                onChange={(e) => {
                  const val = Math.min(365, Math.max(1, Number(e.target.value) || 14));
                  onUpdateOfflineConfig({ ...offlineConfig, backupRetentionCount: val });
                }}
                className="w-full rounded-md border px-2.5 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('hosting.lastLocalBackup')}{' '}
              <strong style={{ color: 'var(--yesson-text)' }}>
                {offlineConfig.lastLocalBackupAt
                  ? formatDateTime(offlineConfig.lastLocalBackupAt, formatPrefs, 'full')
                  : t('hosting.notRunYet')}
              </strong>
            </span>
            <Button
              type="button"
              variant="secondary"
              data-testid="offline-run-backup-now-btn"
              disabled={runningBackup}
              onClick={() => void handleRunLocalBackupNow()}
            >
              <RefreshCw
                size={13}
                className={`mr-1.5 ${runningBackup ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {runningBackup ? t('common.creating') : t('hosting.runLocalBackupNow')}
            </Button>
          </div>
        </section>

        {/* Obsidian-Compatible Mirror */}
        <section
          className="rounded-lg border p-5 space-y-4"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">
                {t('hosting.obsidianCompatibleExportMirror')}
              </h3>
              <p className="mt-1 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('hosting.atomicMarkdownYamlFrontmatter')} <code>[[wikilinks]]</code>{' '}
                {t('hosting.databaseCsvEscapeHatchOpenDirectly')}
              </p>
            </div>
            <Switch
              checked={offlineConfig.obsidianMirrorEnabled}
              onCheckedChange={(checked) =>
                onUpdateOfflineConfig({ ...offlineConfig, obsidianMirrorEnabled: checked })
              }
              ariaLabel={t('hosting.enableObsidianMirrorExport')}
              data-testid="offline-mirror-enabled-switch"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
            <div>
              <label htmlFor={`${idPrefix}-mirror-path`} className="mb-1 block text-xs font-medium">
                {t('hosting.mirrorVaultDirectory')}
              </label>
              <input
                id={`${idPrefix}-mirror-path`}
                data-testid="offline-mirror-path-input"
                type="text"
                value={offlineConfig.obsidianMirrorPath}
                onChange={(e) =>
                  onUpdateOfflineConfig({ ...offlineConfig, obsidianMirrorPath: e.target.value })
                }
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
                htmlFor={`${idPrefix}-mirror-schedule`}
                className="mb-1 block text-xs font-medium"
              >
                {t('hosting.cadence')}
              </label>
              <Select
                id={`${idPrefix}-mirror-schedule`}
                data-testid="offline-mirror-schedule-select"
                value={offlineConfig.obsidianMirrorSchedule}
                onValueChange={(val) =>
                  onUpdateOfflineConfig({
                    ...offlineConfig,
                    obsidianMirrorSchedule: val as ObsidianMirrorSchedule,
                  })
                }
                options={[
                  { value: 'nightly', label: t('hosting.nightly0200') },
                  { value: 'hourly', label: t('hosting.hourly') },
                  { value: 'manual', label: t('hosting.manualOnly') },
                ]}
              />
            </div>
          </div>

          <div
            className="rounded-md border p-2.5"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div className="mb-1 flex items-center justify-between gap-2">
              <span
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('hosting.cliCommandAtomicSwapMirror')}
              </span>
              <button
                type="button"
                data-testid="offline-copy-mirror-cli-btn"
                onClick={() => void handleCopyCommand(mirrorCli, t('hosting.mirrorCliCommand'))}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text)' }}
              >
                <Copy size={11} aria-hidden="true" />
                {t('common.copy')}
              </button>
            </div>
            <pre
              data-testid="offline-mirror-cli-preview"
              className="overflow-x-auto text-[11px] font-mono whitespace-pre-wrap break-all"
            >
              {mirrorCli}
            </pre>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('hosting.lastMirrorSync')}{' '}
              <strong style={{ color: 'var(--yesson-text)' }}>
                {offlineConfig.lastObsidianMirrorAt
                  ? formatDateTime(offlineConfig.lastObsidianMirrorAt, formatPrefs, 'full')
                  : t('hosting.notSyncedYet')}
              </strong>
            </span>
            <Button
              type="button"
              variant="secondary"
              data-testid="offline-run-mirror-now-btn"
              disabled={runningMirror}
              onClick={() => void handleRunObsidianMirror()}
            >
              {t('hosting.saveAndSyncMirror')}
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
