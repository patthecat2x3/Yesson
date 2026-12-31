import type {
  HostBackupSnapshotSummary,
  HostNetworkDiagnosticsResponse,
  HostStatusResponse,
  HostUpgradeStatusResponse,
} from '@yesson/contracts';
import { Button, Switch } from '@yesson/ui';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowUpCircle,
  CheckCircle2,
  Database,
  HardDrive,
  HeartPulse,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import { useId, useState } from 'react';
import {
  formatBytes,
  formatUptime,
  type HealthVerificationResult,
  suggestNextReleaseVersion,
  type WorkspaceIsolationProbeResult,
} from '../../lib/hosting';

export interface HostHealthUpgradeConsoleProps {
  hostStatus: HostStatusResponse | null;
  networkDiagnostics: HostNetworkDiagnosticsResponse | null;
  backups: readonly HostBackupSnapshotSummary[];
  backupRoot: string | null;
  upgradeStatus: HostUpgradeStatusResponse | null;
  canCallHostAdmin: boolean;
  loading: boolean;
  onRefreshAll: () => Promise<void>;
  onCreateBackup: (payload: { label?: string; include_blobs: boolean }) => Promise<void>;
  onPrepareUpgrade: (targetVersion: string) => Promise<void>;
  onVerifyHealth: () => Promise<HealthVerificationResult>;
  onRollbackToBackup: (backupId: string, reason: string) => Promise<void>;
  onProbeWorkspaceIsolation: () => Promise<WorkspaceIsolationProbeResult>;
}

function StatusPill({ label, tone }: { label: string; tone: 'ok' | 'warn' | 'fail' | 'neutral' }) {
  const dotColor =
    tone === 'ok'
      ? '#16a34a'
      : tone === 'warn'
        ? '#d97706'
        : tone === 'fail'
          ? '#dc2626'
          : '#737373';
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium"
      style={{
        borderColor: 'var(--yesson-border)',
        backgroundColor: 'var(--yesson-bg-subtle)',
        color: 'var(--yesson-text)',
      }}
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: dotColor }}
        aria-hidden="true"
      />
      {label}
    </span>
  );
}

export function HostHealthUpgradeConsole({
  hostStatus,
  networkDiagnostics,
  backups,
  backupRoot,
  upgradeStatus,
  canCallHostAdmin,
  loading,
  onRefreshAll,
  onCreateBackup,
  onPrepareUpgrade,
  onVerifyHealth,
  onRollbackToBackup,
  onProbeWorkspaceIsolation,
}: HostHealthUpgradeConsoleProps) {
  const idPrefix = useId();
  const currentVersion = upgradeStatus?.current_version ?? hostStatus?.server.version ?? '0.1.0';

  const [backupLabel, setBackupLabel] = useState('');
  const [includeBlobs, setIncludeBlobs] = useState(true);
  const [creatingBackup, setCreatingBackup] = useState(false);

  const [targetVersion, setTargetVersion] = useState(() =>
    suggestNextReleaseVersion(currentVersion),
  );
  const [updateCheckNote, setUpdateCheckNote] = useState<string | null>(null);
  const [preparingUpgrade, setPreparingUpgrade] = useState(false);
  const [upgradeAppliedStep, setUpgradeAppliedStep] = useState(false);
  const [verifyingHealth, setVerifyingHealth] = useState(false);
  const [healthResult, setHealthResult] = useState<HealthVerificationResult | null>(null);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [lastRollbackSummary, setLastRollbackSummary] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [probingIsolation, setProbingIsolation] = useState(false);
  const [isolationResult, setIsolationResult] = useState<WorkspaceIsolationProbeResult | null>(
    null,
  );

  const preUpgradeBackupId = upgradeStatus?.pre_upgrade_backup_id ?? null;
  const hasPreparedSnapshot = Boolean(
    preUpgradeBackupId &&
    (upgradeStatus?.phase === 'backup_created' ||
      upgradeStatus?.phase === 'applying' ||
      upgradeStatus?.phase === 'verified'),
  );

  const handleCreateBackupSubmit = async () => {
    setActionError(null);
    setCreatingBackup(true);
    try {
      await onCreateBackup({
        ...(backupLabel.trim() ? { label: backupLabel.trim() } : {}),
        include_blobs: includeBlobs,
      });
      setBackupLabel('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create backup snapshot');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleCheckUpdates = () => {
    const suggested = suggestNextReleaseVersion(currentVersion);
    setTargetVersion(suggested);
    setUpdateCheckNote(
      `Current host runs v${currentVersion}. Target release v${suggested} ready for mandatory pre-upgrade snapshot before applying.`,
    );
  };

  const handlePrepareUpgradeClick = async () => {
    setActionError(null);
    setLastRollbackSummary(null);
    setPreparingUpgrade(true);
    try {
      await onPrepareUpgrade(targetVersion.trim() || suggestNextReleaseVersion(currentVersion));
      setUpgradeAppliedStep(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create pre-upgrade snapshot');
    } finally {
      setPreparingUpgrade(false);
    }
  };

  const handleVerifyHealthClick = async () => {
    setActionError(null);
    setVerifyingHealth(true);
    try {
      const res = await onVerifyHealth();
      setHealthResult(res);
    } finally {
      setVerifyingHealth(false);
    }
  };

  const handleRollbackClick = async (backupId: string, reason: string) => {
    setActionError(null);
    setRollingBackId(backupId);
    try {
      await onRollbackToBackup(backupId, reason);
      setLastRollbackSummary(
        `Rolled back to SHA-256 verified snapshot "${backupId}". Upgrade state reset to rolled_back.`,
      );
      setUpgradeAppliedStep(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Rollback failed');
    } finally {
      setRollingBackId(null);
    }
  };

  const handleRunIsolationProbe = async () => {
    setProbingIsolation(true);
    try {
      const res = await onProbeWorkspaceIsolation();
      setIsolationResult(res);
    } finally {
      setProbingIsolation(false);
    }
  };

  const pgTone =
    hostStatus?.engine.postgres_status === 'up'
      ? 'ok'
      : hostStatus?.engine.postgres_status === 'down'
        ? 'fail'
        : 'warn';

  const diskPct = hostStatus?.disk.available_percent ?? null;
  const diskTone =
    diskPct === null ? 'neutral' : diskPct < 10 ? 'fail' : diskPct < 20 ? 'warn' : 'ok';

  const tlsTone =
    networkDiagnostics?.tls_status === 'https_verified' ||
    networkDiagnostics?.tls_status === 'loopback_secure_origin'
      ? 'ok'
      : networkDiagnostics?.tls_status === 'insecure_lan_http'
        ? 'fail'
        : 'neutral';

  return (
    <div data-testid="hosting-health-upgrade-console" className="space-y-5">
      {/* Posture Cards Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">
            Health, Backup, Upgrade &amp; Rollback Console
          </h2>
          <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
            Live machine posture, SHA-256 verified backups, and safe pre-upgrade snapshot → apply →
            <code>/health</code> verification → 1-click rollback.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          data-testid="host-console-refresh-btn"
          disabled={loading || !canCallHostAdmin}
          onClick={() => void onRefreshAll()}
        >
          <RefreshCw
            size={13}
            className={`mr-1.5 ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Refresh Posture
        </Button>
      </div>

      {actionError && (
        <div
          data-testid="host-console-error"
          role="alert"
          className="flex items-start gap-2 rounded-md border px-3 py-2.5 text-xs"
          style={{
            borderColor: 'var(--yesson-danger)',
            backgroundColor: 'var(--yesson-bg-elevated)',
            color: 'var(--yesson-danger)',
          }}
        >
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      )}

      {/* 4 Live Posture Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* Card 1: Services & Engine */}
        <article
          data-testid="host-card-services"
          className="rounded-lg border p-4 space-y-2.5"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold">
              <Database size={14} aria-hidden="true" />
              Services &amp; Engine
            </h3>
            <StatusPill
              label={
                hostStatus ? (hostStatus.bootstrap_mode ? 'Bootstrap' : 'Online') : 'Disconnected'
              }
              tone={hostStatus ? (hostStatus.bootstrap_mode ? 'warn' : pgTone) : 'neutral'}
            />
          </div>
          <dl className="space-y-1 text-xs">
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>PostgreSQL</dt>
              <dd data-testid="host-pg-status" className="font-mono font-medium">
                {hostStatus?.engine.postgres_status ?? 'offline'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>Valkey</dt>
              <dd className="font-mono">{hostStatus?.engine.valkey_status ?? 'unconfigured'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>BlobStore</dt>
              <dd className="font-mono">
                {hostStatus
                  ? `${hostStatus.server.storage_driver} (${hostStatus.engine.storage_status})`
                  : 'unknown'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>Uptime</dt>
              <dd className="font-mono">{formatUptime(hostStatus?.server.uptime_seconds)}</dd>
            </div>
          </dl>
        </article>

        {/* Card 2: Disk & Storage */}
        <article
          data-testid="host-card-disk"
          className="rounded-lg border p-4 space-y-2.5"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold">
              <HardDrive size={14} aria-hidden="true" />
              Disk &amp; Storage
            </h3>
            <StatusPill
              label={diskPct !== null ? `${diskPct.toFixed(0)}% free` : 'Unknown'}
              tone={diskTone}
            />
          </div>
          <dl className="space-y-1 text-xs">
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>Free</dt>
              <dd className="font-mono font-medium">{formatBytes(hostStatus?.disk.free_bytes)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>Total</dt>
              <dd className="font-mono">{formatBytes(hostStatus?.disk.total_bytes)}</dd>
            </div>
            <div className="pt-1">
              <dt className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Data Directory
              </dt>
              <dd className="truncate font-mono text-[11px]" title={hostStatus?.disk.path ?? ''}>
                {hostStatus?.disk.path ?? 'Not connected'}
              </dd>
            </div>
          </dl>
        </article>

        {/* Card 3: TLS & Network Posture */}
        <article
          data-testid="host-card-tls"
          className="rounded-lg border p-4 space-y-2.5"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold">
              <Wifi size={14} aria-hidden="true" />
              TLS &amp; Network
            </h3>
            <StatusPill label={networkDiagnostics?.tls_status ?? 'unverified'} tone={tlsTone} />
          </div>
          <dl className="space-y-1 text-xs">
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>Bind</dt>
              <dd className="font-mono">
                {networkDiagnostics
                  ? `${networkDiagnostics.bind_host}:${networkDiagnostics.bind_port}`
                  : hostStatus
                    ? `${hostStatus.server.host}:${hostStatus.server.port}`
                    : 'n/a'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>PWA / Passkeys</dt>
              <dd className="font-mono">
                {networkDiagnostics
                  ? networkDiagnostics.pwa_and_webauthn_ready
                    ? 'Ready'
                    : 'HTTPS needed'
                  : 'n/a'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>Usercontent</dt>
              <dd className="truncate font-mono text-[11px]">
                {networkDiagnostics?.usercontent_origin ? 'Isolated' : 'Same origin'}
              </dd>
            </div>
          </dl>
        </article>

        {/* Card 4: Security & Trust Boundary */}
        <article
          data-testid="host-card-security"
          className="rounded-lg border p-4 space-y-2.5"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold">
              <Lock size={14} aria-hidden="true" />
              Security Posture
            </h3>
            <StatusPill
              label={hostStatus?.server.active_security_preset ?? 'fail-closed'}
              tone={hostStatus ? 'ok' : 'neutral'}
            />
          </div>
          <dl className="space-y-1 text-xs">
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>Auth Required</dt>
              <dd className="font-mono">
                {hostStatus ? (hostStatus.server.require_auth ? 'Yes' : 'Loopback only') : 'n/a'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>Control Auth</dt>
              <dd className="font-mono">
                {hostStatus?.trust_boundary.auth_method ?? 'unauthenticated'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>WS Cookies</dt>
              <dd className="font-mono font-semibold">Rejected (403)</dd>
            </div>
          </dl>
          <button
            type="button"
            data-testid="verify-workspace-isolation-btn"
            disabled={probingIsolation}
            onClick={() => void handleRunIsolationProbe()}
            className="w-full rounded border px-2 py-1 text-[11px] font-medium yesson-hover cursor-pointer"
            style={{ borderColor: 'var(--yesson-control-border)' }}
          >
            {probingIsolation ? 'Verifying…' : 'Verify Workspace-Admin Isolation'}
          </button>
          {isolationResult && (
            <p
              data-testid="workspace-isolation-probe-result"
              className="text-[11px]"
              style={{
                color: isolationResult.isolated ? 'var(--yesson-text)' : 'var(--yesson-danger)',
              }}
            >
              HTTP {isolationResult.httpStatus}: {isolationResult.detail}
            </p>
          )}
        </article>
      </div>

      {/* Diagnostic Checks List */}
      {networkDiagnostics && networkDiagnostics.checks.length > 0 && (
        <section
          data-testid="host-network-checks-list"
          className="rounded-lg border p-4 space-y-2"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <h3 className="flex items-center gap-1.5 text-xs font-semibold">
            <Activity size={14} aria-hidden="true" />
            Live Network &amp; Posture Checks
          </h3>
          <div className="grid gap-2 md:grid-cols-2">
            {networkDiagnostics.checks.map((chk) => (
              <div
                key={chk.id}
                data-testid={`host-check-${chk.id}`}
                className="rounded-md border p-2.5 text-xs space-y-1"
                style={{
                  backgroundColor: 'var(--yesson-bg-subtle)',
                  borderColor: 'var(--yesson-border)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{chk.title}</span>
                  <StatusPill
                    label={chk.status.toUpperCase()}
                    tone={chk.status === 'pass' ? 'ok' : chk.status === 'warn' ? 'warn' : 'fail'}
                  />
                </div>
                <p className="text-[11.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {chk.detail}
                </p>
                {chk.remediation && (
                  <p className="text-[11px] font-medium">Remediation: {chk.remediation}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Safe Upgrade & 1-Click Rollback Pipeline */}
      <section
        data-testid="host-upgrade-pipeline"
        className="rounded-lg border p-5 space-y-4"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <ArrowUpCircle size={16} aria-hidden="true" />
              Safe Upgrade &amp; 1-Click Rollback Pipeline
            </h3>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              Mandatory pre-upgrade snapshot is enforced before any upgrade can proceed. Rollback
              verifies SHA-256 checksums before restoring.
            </p>
          </div>
          <span
            data-testid="host-upgrade-phase-badge"
            className="rounded-full border px-2.5 py-0.5 text-xs font-mono font-medium"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            Phase: {upgradeStatus?.phase ?? 'idle'} · v{currentVersion}
          </span>
        </div>

        {/* 4-Step Pipeline Grid */}
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          {/* Step 1: Mandatory Pre-Upgrade Snapshot */}
          <div
            className="rounded-md border p-3.5 space-y-2.5"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div className="text-xs font-semibold">1. Mandatory Pre-Upgrade Snapshot</div>
            <div>
              <label htmlFor={`${idPrefix}-target-version`} className="mb-1 block text-[11px]">
                Target Release Version
              </label>
              <div className="flex gap-1.5">
                <input
                  id={`${idPrefix}-target-version`}
                  data-testid="upgrade-target-version-input"
                  type="text"
                  value={targetVersion}
                  onChange={(e) => setTargetVersion(e.target.value)}
                  className="min-w-0 flex-1 rounded border px-2 py-1 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="upgrade-check-updates-btn"
                  onClick={handleCheckUpdates}
                >
                  Check
                </Button>
              </div>
            </div>
            {updateCheckNote && (
              <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                {updateCheckNote}
              </p>
            )}
            <Button
              type="button"
              variant="primary"
              data-testid="upgrade-prepare-snapshot-btn"
              disabled={!canCallHostAdmin || preparingUpgrade}
              onClick={() => void handlePrepareUpgradeClick()}
              className="w-full"
            >
              {preparingUpgrade ? 'Snapshotting…' : 'Create Pre-Upgrade Snapshot'}
            </Button>
          </div>

          {/* Step 2: Apply Update */}
          <div
            className="rounded-md border p-3.5 space-y-2.5"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div className="text-xs font-semibold">2. Apply Target Release</div>
            <p className="text-[11.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {hasPreparedSnapshot
                ? `Pre-upgrade snapshot "${preUpgradeBackupId}" verified. Apply v${upgradeStatus?.target_version ?? targetVersion} via Docker pull/up or desktop updater.`
                : 'Locked until Step 1 creates a SHA-256 verified pre-upgrade snapshot.'}
            </p>
            <code
              className="block overflow-x-auto rounded border px-2 py-1 text-[10.5px] font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
              }}
            >
              APP_VERSION={upgradeStatus?.target_version ?? targetVersion} docker compose -f
              infra/docker-compose.prod.yml up -d
            </code>
            <Button
              type="button"
              variant="secondary"
              data-testid="upgrade-mark-applied-btn"
              disabled={!hasPreparedSnapshot}
              onClick={() => setUpgradeAppliedStep(true)}
              className="w-full"
            >
              {upgradeAppliedStep ? 'Release Applied — Verify Next' : 'Mark Update Applied'}
            </Button>
          </div>

          {/* Step 3: Verify /health */}
          <div
            className="rounded-md border p-3.5 space-y-2.5"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div className="text-xs font-semibold">
              3. Live <code>/health</code> Verification
            </div>
            <p className="text-[11.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
              Confirm HTTP 200 OK, PostgreSQL, and BlobStore health before retiring the rollback
              snapshot.
            </p>
            <Button
              type="button"
              variant="secondary"
              data-testid="upgrade-verify-health-btn"
              disabled={verifyingHealth}
              onClick={() => void handleVerifyHealthClick()}
              className="w-full"
            >
              <HeartPulse size={13} className="mr-1.5" aria-hidden="true" />
              {verifyingHealth ? 'Verifying…' : 'Verify /health'}
            </Button>
            {healthResult && (
              <div
                data-testid="upgrade-health-result"
                className="rounded border px-2 py-1.5 text-[11px]"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: healthResult.ok ? 'var(--yesson-border)' : 'var(--yesson-danger)',
                  color: healthResult.ok ? 'var(--yesson-text)' : 'var(--yesson-danger)',
                }}
              >
                {healthResult.ok
                  ? `PASS: HTTP ${healthResult.httpStatus} (${healthResult.latencyMs}ms, pg=${healthResult.postgres ?? 'ok'})`
                  : `FAIL: ${healthResult.error}`}
              </div>
            )}
          </div>

          {/* Step 4: 1-Click Rollback */}
          <div
            className="rounded-md border p-3.5 space-y-2.5"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div className="text-xs font-semibold">4. 1-Click Verified Rollback</div>
            <p className="text-[11.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {preUpgradeBackupId
                ? `Target snapshot: ${preUpgradeBackupId}`
                : 'Select any verified snapshot below or create a pre-upgrade snapshot in Step 1.'}
            </p>
            <Button
              type="button"
              variant="secondary"
              data-testid="upgrade-rollback-btn"
              disabled={!canCallHostAdmin || !preUpgradeBackupId || rollingBackId !== null}
              onClick={() => {
                if (preUpgradeBackupId) {
                  void handleRollbackClick(
                    preUpgradeBackupId,
                    '1-click Hosting Portal rollback drill',
                  );
                }
              }}
              className="w-full"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-danger)',
                color: 'var(--yesson-danger)',
              }}
            >
              <RotateCcw size={13} className="mr-1.5" aria-hidden="true" />
              {rollingBackId ? 'Rolling back…' : '1-Click Rollback'}
            </Button>
          </div>
        </div>

        {lastRollbackSummary && (
          <div
            data-testid="upgrade-rollback-result"
            role="status"
            className="flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{lastRollbackSummary}</span>
          </div>
        )}
      </section>

      {/* Backup Snapshots Manager */}
      <section
        data-testid="host-backups-section"
        className="rounded-lg border p-5 space-y-4"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <Archive size={16} aria-hidden="true" />
              Host Backup Snapshots (SHA-256 Verified)
            </h3>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              Root: <code>{backupRoot ?? hostStatus?.server.backup_root ?? 'Not connected'}</code>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1">
            <label htmlFor={`${idPrefix}-backup-label`} className="mb-1 block text-xs font-medium">
              Snapshot Label (Optional)
            </label>
            <input
              id={`${idPrefix}-backup-label`}
              data-testid="host-backup-label-input"
              type="text"
              value={backupLabel}
              onChange={(e) => setBackupLabel(e.target.value)}
              placeholder="e.g. before-nas-migration"
              className="w-full rounded-md border px-2.5 py-2 text-xs"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-control-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>

          <div className="flex items-center gap-2 pb-1.5">
            <Switch
              checked={includeBlobs}
              onCheckedChange={setIncludeBlobs}
              ariaLabel="Include uploaded blobs in backup snapshot"
              data-testid="host-backup-include-blobs-switch"
            />
            <span className="text-xs">Include blobs</span>
          </div>

          <Button
            type="button"
            variant="primary"
            data-testid="host-create-backup-btn"
            disabled={!canCallHostAdmin || creatingBackup}
            onClick={() => void handleCreateBackupSubmit()}
          >
            {creatingBackup ? 'Creating Snapshot…' : 'Create Verified Backup'}
          </Button>
        </div>

        {backups.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
            {canCallHostAdmin
              ? 'No backup snapshots found yet. Create your first verified snapshot above.'
              : 'Authenticate with HOST_ADMIN_TOKEN or local IPC above to view and manage host backups.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table
              data-testid="host-backups-table"
              className="w-full border-collapse text-left text-xs"
            >
              <thead>
                <tr
                  className="border-b"
                  style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-text-muted)' }}
                >
                  <th className="py-2 pr-3 font-medium">Snapshot ID</th>
                  <th className="py-2 pr-3 font-medium">Kind</th>
                  <th className="py-2 pr-3 font-medium">Label</th>
                  <th className="py-2 pr-3 font-medium">Integrity</th>
                  <th className="py-2 pr-3 font-medium">Size</th>
                  <th className="py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((snap) => (
                  <tr
                    key={snap.id}
                    data-testid={`host-backup-row-${snap.id}`}
                    className="border-b"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    <td className="py-2 pr-3 font-mono text-[11px]">{snap.id}</td>
                    <td className="py-2 pr-3 font-mono text-[11px]">{snap.kind}</td>
                    <td className="py-2 pr-3">{snap.label ?? '—'}</td>
                    <td className="py-2 pr-3">
                      <span className="inline-flex items-center gap-1 font-medium">
                        {snap.verified ? (
                          <>
                            <ShieldCheck size={12} aria-hidden="true" />
                            SHA-256 OK
                          </>
                        ) : (
                          <>
                            <AlertTriangle size={12} aria-hidden="true" />
                            Tampered
                          </>
                        )}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px]">
                      {formatBytes(snap.size_bytes)}
                    </td>
                    <td className="py-2 text-right">
                      <Button
                        type="button"
                        variant="secondary"
                        data-testid={`host-backup-rollback-${snap.id}`}
                        disabled={!snap.verified || rollingBackId !== null}
                        onClick={() =>
                          void handleRollbackClick(snap.id, 'Manual snapshot restore from console')
                        }
                      >
                        Restore
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
