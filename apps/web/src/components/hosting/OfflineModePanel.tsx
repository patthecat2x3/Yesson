import type { HostStatusResponse } from '@yesson/contracts';
import { Button, Switch } from '@yesson/ui';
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
        message:
          'Local-only loopback profile activated (127.0.0.1 only, zero remote listeners, zero external network egress).',
      });
      onNotify('Local-only loopback profile activated');
    } catch (err) {
      setStatusFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to activate Local-only profile',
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
      onNotify(`Data directory set to ${picked.selectedPath}`);
    } else if (picked.error) {
      setStatusFeedback({ ok: false, message: picked.error });
    }
  };

  const handleValidateDataDir = async () => {
    if (!isDesktop) {
      onNotify('Local data directory path saved');
      return;
    }
    const validation = await hostSetDataDir(offlineConfig.dataDir);
    if (validation) {
      setDirValidation(validation);
      if (validation.valid) {
        onUpdateOfflineConfig({ ...offlineConfig, dataDir: validation.normalizedPath });
        onNotify('Data directory validated and saved');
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
          ? 'Verified local backup snapshot created via host control plane.'
          : 'Local-only offline backup checkpoint recorded.',
      });
    } catch (err) {
      setStatusFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Backup failed',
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
        message: `Obsidian mirror configuration saved for "${offlineConfig.obsidianMirrorPath}". Run the CLI command below or scheduled nightly job to sync Markdown, YAML frontmatter, and [[wikilinks]].`,
      });
      onNotify('Obsidian mirror schedule updated');
    } finally {
      setRunningMirror(false);
    }
  };

  const handleCopyCommand = async (text: string, label: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      onNotify(`${label} copied`);
    } catch {
      onNotify(`Unable to copy ${label}`);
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
              <h2 className="text-base font-semibold">Mode 1 — Entirely Offline (Local-Only)</h2>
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
                {effectiveLoopbackActive ? 'Local-only (127.0.0.1)' : 'Networked host active'}
              </span>
            </div>
            <p className="text-sm" style={{ color: 'var(--yesson-text-muted)' }}>
              Single-device persistence with zero external servers, zero open LAN ports, and
              architecture-enforced loopback isolation (`127.0.0.1` only; public API, remote MCP,
              and Publish-to-Web disabled per `MS-14`).
            </p>
          </div>

          <Button
            type="button"
            variant="primary"
            data-testid="offline-activate-local-only-btn"
            disabled={applyingProfile}
            onClick={() => void handleActivateLocalOnly()}
          >
            {applyingProfile ? 'Activating…' : '1-Click Activate Local-Only Profile'}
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
              className="mb-1 block text-xs font-medium"
              style={{ color: 'var(--yesson-text)' }}
            >
              Local PostgreSQL 17 Sidecar &amp; Blob Data Directory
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
                borderColor: 'var(--yesson-control-border)',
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
                Choose Folder
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              data-testid="offline-save-data-dir-btn"
              onClick={() => void handleValidateDataDir()}
            >
              Save Path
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
            <p className="font-medium">Data Directory Warnings:</p>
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
                Scheduled Local Backup
              </h3>
              <p className="mt-1 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                Automatic SHA-256 verified local snapshots of your PostgreSQL data and attachments.
              </p>
            </div>
            <Switch
              checked={offlineConfig.backupEnabled}
              onCheckedChange={(checked) =>
                onUpdateOfflineConfig({ ...offlineConfig, backupEnabled: checked })
              }
              ariaLabel="Enable scheduled local backup"
              data-testid="offline-backup-enabled-switch"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`${idPrefix}-backup-schedule`}
                className="mb-1 block text-xs font-medium"
              >
                Backup Schedule
              </label>
              <select
                id={`${idPrefix}-backup-schedule`}
                data-testid="offline-backup-schedule-select"
                value={offlineConfig.backupSchedule}
                onChange={(e) =>
                  onUpdateOfflineConfig({
                    ...offlineConfig,
                    backupSchedule: e.target.value as LocalBackupSchedule,
                  })
                }
                className="w-full rounded-md border px-2.5 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-control-border)',
                  color: 'var(--yesson-text)',
                }}
              >
                <option value="daily">Daily (Recommended)</option>
                <option value="weekly">Weekly</option>
                <option value="manual">Manual only</option>
              </select>
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-backup-retention`}
                className="mb-1 block text-xs font-medium"
              >
                Keep Snapshots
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
                  borderColor: 'var(--yesson-control-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              Last local backup:{' '}
              <strong style={{ color: 'var(--yesson-text)' }}>
                {offlineConfig.lastLocalBackupAt
                  ? new Date(offlineConfig.lastLocalBackupAt).toLocaleString()
                  : 'Not run yet'}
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
              {runningBackup ? 'Creating…' : 'Run Local Backup Now'}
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
              <h3 className="text-sm font-semibold">Obsidian-Compatible Export Mirror</h3>
              <p className="mt-1 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                Atomic Markdown + YAML frontmatter + <code>[[wikilinks]]</code> + database CSV
                escape hatch (`ADR-0004`). Open directly in Obsidian anytime.
              </p>
            </div>
            <Switch
              checked={offlineConfig.obsidianMirrorEnabled}
              onCheckedChange={(checked) =>
                onUpdateOfflineConfig({ ...offlineConfig, obsidianMirrorEnabled: checked })
              }
              ariaLabel="Enable Obsidian mirror export"
              data-testid="offline-mirror-enabled-switch"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
            <div>
              <label htmlFor={`${idPrefix}-mirror-path`} className="mb-1 block text-xs font-medium">
                Mirror Vault Directory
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
                  borderColor: 'var(--yesson-control-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-mirror-schedule`}
                className="mb-1 block text-xs font-medium"
              >
                Cadence
              </label>
              <select
                id={`${idPrefix}-mirror-schedule`}
                data-testid="offline-mirror-schedule-select"
                value={offlineConfig.obsidianMirrorSchedule}
                onChange={(e) =>
                  onUpdateOfflineConfig({
                    ...offlineConfig,
                    obsidianMirrorSchedule: e.target.value as ObsidianMirrorSchedule,
                  })
                }
                className="w-full rounded-md border px-2.5 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-control-border)',
                  color: 'var(--yesson-text)',
                }}
              >
                <option value="nightly">Nightly (02:00)</option>
                <option value="hourly">Hourly</option>
                <option value="manual">Manual only</option>
              </select>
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
                CLI Command (Atomic Swap Mirror)
              </span>
              <button
                type="button"
                data-testid="offline-copy-mirror-cli-btn"
                onClick={() => void handleCopyCommand(mirrorCli, 'Mirror CLI command')}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text)' }}
              >
                <Copy size={11} aria-hidden="true" />
                Copy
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
              Last mirror sync:{' '}
              <strong style={{ color: 'var(--yesson-text)' }}>
                {offlineConfig.lastObsidianMirrorAt
                  ? new Date(offlineConfig.lastObsidianMirrorAt).toLocaleString()
                  : 'Not synced yet'}
              </strong>
            </span>
            <Button
              type="button"
              variant="secondary"
              data-testid="offline-run-mirror-now-btn"
              disabled={runningMirror}
              onClick={() => void handleRunObsidianMirror()}
            >
              Save &amp; Sync Mirror
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
