import type {
  HostBackupSnapshotSummary,
  HostNetworkDiagnosticsResponse,
  HostStatusResponse,
  HostUpgradeStatusResponse,
} from '@yesson/contracts';
import { Badge, Button, CodeBlock, Input, Switch } from '@yesson/ui';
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
import { APP_VERSION } from '../../lib/app-version';
import {
  formatBytes,
  formatUptime,
  type HealthVerificationResult,
  suggestNextReleaseVersion,
  type WorkspaceIsolationProbeResult,
} from '../../lib/hosting';
import { useI18n } from '../../lib/i18n/I18nProvider';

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
  const { t, tSource } = useI18n();
  const variant =
    tone === 'ok' ? 'ok' : tone === 'warn' ? 'warn' : tone === 'fail' ? 'critical' : 'neutral';
  const normalizedLabel = label
    ? tSource(label.charAt(0).toUpperCase() + label.slice(1))
    : t('hosting.unknown');
  return (
    <Badge variant={variant} dot>
      {normalizedLabel}
    </Badge>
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
  const { t, tSource } = useI18n();
  const idPrefix = useId();
  const currentVersion =
    upgradeStatus?.current_version ?? hostStatus?.server.version ?? APP_VERSION;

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
      setActionError(
        err instanceof Error ? err.message : t('hosting.failedToCreateBackupSnapshot'),
      );
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleCheckUpdates = () => {
    const suggested = suggestNextReleaseVersion(currentVersion);
    setTargetVersion(suggested);
    setUpdateCheckNote(
      t('hosting.currentHostRunsVCurrentVersionTarget', { currentVersion, suggested }),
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
      setActionError(
        err instanceof Error ? err.message : t('hosting.failedToCreatePreUpgradeSnapshot'),
      );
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
      setLastRollbackSummary(t('hosting.rolledBackToSha256Verified', { backupId }));
      setUpgradeAppliedStep(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t('hosting.rollbackFailed'));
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
          <h3 className="text-[15px] font-semibold">{t('hosting.systemStatusAndUpdates')}</h3>
          <p className="text-[12.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('hosting.inspectMachineHealthCreateVerifiedBackups')}
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          data-testid="host-console-refresh-btn"
          disabled={loading || !canCallHostAdmin}
          onClick={() => void onRefreshAll()}
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          {t('common.refresh')}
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

      {/* 4 Live Posture Cards (2-col spacious grid inside 840px Hosting pane) */}
      <div className="grid gap-4 sm:grid-cols-2">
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
              {t('hosting.servicesAndEngine')}
            </h3>
            <StatusPill
              label={
                hostStatus
                  ? hostStatus.bootstrap_mode
                    ? t('hosting.bootstrap')
                    : t('hosting.online')
                  : t('hosting.disconnected')
              }
              tone={hostStatus ? (hostStatus.bootstrap_mode ? 'warn' : pgTone) : 'neutral'}
            />
          </div>
          <dl className="space-y-1 text-xs">
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>PostgreSQL</dt>
              <dd data-testid="host-pg-status" className="font-mono font-medium">
                {tSource(hostStatus?.engine.postgres_status ?? 'offline')}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>Valkey</dt>
              <dd className="font-mono">
                {tSource(hostStatus?.engine.valkey_status ?? 'unconfigured')}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>{t('hosting.blobStore')}</dt>
              <dd className="font-mono">
                {hostStatus
                  ? `${hostStatus.server.storage_driver} (${hostStatus.engine.storage_status})`
                  : tSource('unknown')}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>{t('hosting.uptime')}</dt>
              <dd className="font-mono">
                {tSource(formatUptime(hostStatus?.server.uptime_seconds))}
              </dd>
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
              {t('hosting.diskAndStorage')}
            </h3>
            <StatusPill
              label={
                diskPct !== null
                  ? t('hosting.diskPctFree', { diskPct: diskPct.toFixed(0) })
                  : t('hosting.unknown')
              }
              tone={diskTone}
            />
          </div>
          <dl className="space-y-1 text-xs">
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>{t('hosting.free')}</dt>
              <dd className="font-mono font-medium">
                {tSource(formatBytes(hostStatus?.disk.free_bytes))}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>{t('hosting.total')}</dt>
              <dd className="font-mono">{tSource(formatBytes(hostStatus?.disk.total_bytes))}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="shrink-0" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('hosting.dataDirectory')}
              </dt>
              <dd
                className="truncate text-right font-mono text-[11px]"
                title={hostStatus?.disk.path ?? ''}
              >
                {hostStatus?.disk.path ?? t('settings.notConnected')}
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
              {t('hosting.tlsAndNetwork')}
            </h3>
            <StatusPill label={networkDiagnostics?.tls_status ?? 'unverified'} tone={tlsTone} />
          </div>
          <dl className="space-y-1 text-xs">
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>{t('hosting.bind')}</dt>
              <dd className="font-mono">
                {networkDiagnostics
                  ? `${networkDiagnostics.bind_host}:${networkDiagnostics.bind_port}`
                  : hostStatus
                    ? `${hostStatus.server.host}:${hostStatus.server.port}`
                    : t('hosting.nA')}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>{t('hosting.pwaPasskeys')}</dt>
              <dd className="font-mono">
                {networkDiagnostics
                  ? networkDiagnostics.pwa_and_webauthn_ready
                    ? t('hosting.ready')
                    : t('hosting.httpsNeeded')
                  : t('hosting.nA')}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt style={{ color: 'var(--yesson-text-muted)' }}>{t('hosting.usercontent')}</dt>
              <dd className="truncate font-mono text-[11px]">
                {networkDiagnostics?.usercontent_origin
                  ? t('hosting.isolated')
                  : t('hosting.sameOrigin')}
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
              {t('hosting.securityPosture')}
            </h3>
            <StatusPill
              label={hostStatus?.server.active_security_preset ?? t('hosting.protected')}
              tone={hostStatus ? 'ok' : 'neutral'}
            />
          </div>
          <dl className="space-y-1.5 text-xs">
            <div className="flex justify-between gap-3">
              <dt className="shrink-0" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('hosting.authRequired')}
              </dt>
              <dd className="font-mono">
                {hostStatus
                  ? hostStatus.server.require_auth
                    ? t('hosting.yes')
                    : t('hosting.loopbackOnly')
                  : t('hosting.nA')}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="shrink-0" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('hosting.controlAuth')}
              </dt>
              <dd className="truncate font-mono">
                {hostStatus?.trust_boundary.auth_method ?? t('hosting.unauthenticated')}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="shrink-0" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('hosting.workspaceCookies')}
              </dt>
              <dd className="font-mono font-medium">{t('hosting.rejected403')}</dd>
            </div>
          </dl>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-testid="verify-workspace-isolation-btn"
            disabled={probingIsolation}
            onClick={() => void handleRunIsolationProbe()}
            className="w-full"
          >
            {probingIsolation ? t('hosting.verifying') : t('hosting.verifyAdminIsolation')}
          </Button>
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
            {t('hosting.liveNetworkAndPostureChecks')}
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
                  <span className="font-semibold">{tSource(chk.title)}</span>
                  <StatusPill
                    label={chk.status.toUpperCase()}
                    tone={chk.status === 'pass' ? 'ok' : chk.status === 'warn' ? 'warn' : 'fail'}
                  />
                </div>
                <p className="text-[11.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {tSource(chk.detail)}
                </p>
                {chk.remediation && (
                  <p className="text-[11px] font-medium">
                    {t('hosting.remediationRemediation', { remediation: tSource(chk.remediation) })}
                  </p>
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
              {t('hosting.safeUpgradeAndRollback')}
            </h3>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('hosting.aVerifiedPreUpgradeSnapshotIs')}
            </p>
          </div>
          <Badge variant="neutral" data-testid="host-upgrade-phase-badge">
            {t('hosting.statusValueVCurrentVersion', {
              value:
                (
                  {
                    idle: t('hosting.ready'),
                    backup_created: t('hosting.backupCreated'),
                    applying: t('hosting.applyingUpgrade'),
                    verified: t('wiki.verified'),
                    rolled_back: t('hosting.rolledBack'),
                    failed: t('common.failed'),
                  } as Record<string, string>
                )[upgradeStatus?.phase ?? 'idle'] ?? t('hosting.ready'),
              currentVersion,
            })}
          </Badge>
        </div>

        {/* 4-Step Pipeline Grid (2-col spacious layout with uniform bottom-aligned CTAs) */}
        <div className="grid gap-3 md:grid-cols-2">
          {/* Step 1: Pre-Upgrade Snapshot */}
          <div
            className="flex flex-col justify-between gap-3 rounded-[var(--yesson-radius-sm,6px)] border p-4"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div className="space-y-2.5">
              <div className="text-xs font-semibold">{t('hosting.1PreUpgradeSnapshot')}</div>
              <div>
                <label
                  htmlFor={`${idPrefix}-target-version`}
                  className="mb-1 block text-xs"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('hosting.targetReleaseVersion')}
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    id={`${idPrefix}-target-version`}
                    inputSize="md"
                    data-testid="upgrade-target-version-input"
                    type="text"
                    value={targetVersion}
                    onChange={(e) => setTargetVersion(e.target.value)}
                    className="font-mono"
                  />
                  <Button
                    type="button"
                    size="md"
                    variant="secondary"
                    data-testid="upgrade-check-updates-btn"
                    onClick={handleCheckUpdates}
                  >
                    {t('hosting.check')}
                  </Button>
                </div>
              </div>
              {updateCheckNote && (
                <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                  {updateCheckNote}
                </p>
              )}
            </div>
            <Button
              type="button"
              size="md"
              variant="primary"
              data-testid="upgrade-prepare-snapshot-btn"
              disabled={!canCallHostAdmin || preparingUpgrade}
              onClick={() => void handlePrepareUpgradeClick()}
              className="w-full"
            >
              {preparingUpgrade ? t('hosting.creatingSnapshot2') : t('hosting.createSnapshot')}
            </Button>
          </div>

          {/* Step 2: Apply Update */}
          <div
            className="flex flex-col justify-between gap-3 rounded-[var(--yesson-radius-sm,6px)] border p-4"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div className="space-y-2.5">
              <div className="text-xs font-semibold">{t('hosting.2ApplyTargetRelease')}</div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
                {hasPreparedSnapshot
                  ? t('hosting.snapshotPreUpgradeBackupIdVerifiedApplyVTarget', {
                      preUpgradeBackupId: preUpgradeBackupId ?? '',
                      target_version: upgradeStatus?.target_version ?? targetVersion,
                    })
                  : t('hosting.lockedUntilStep1CreatesA')}
              </p>
              <CodeBlock
                copyLabel={t('common.copy')}
                copiedLabel={t('common.copied')}
                label={t('hosting.dockerUpdateCommand')}
                code={`APP_VERSION=${upgradeStatus?.target_version ?? targetVersion} docker compose -f infra/docker-compose.prod.yml up -d`}
              />
            </div>
            <Button
              type="button"
              size="md"
              variant="secondary"
              data-testid="upgrade-mark-applied-btn"
              disabled={!hasPreparedSnapshot}
              onClick={() => setUpgradeAppliedStep(true)}
              className="w-full"
            >
              {upgradeAppliedStep
                ? t('hosting.releaseAppliedVerifyNext')
                : t('hosting.markUpdateApplied')}
            </Button>
          </div>

          {/* Step 3: Verify /health */}
          <div
            className="flex flex-col justify-between gap-3 rounded-[var(--yesson-radius-sm,6px)] border p-4"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div className="space-y-2.5">
              <div className="text-xs font-semibold">{t('hosting.3VerifyServerHealth')}</div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('hosting.confirmHttp200OkPostgreSQLAnd')}
              </p>
              {healthResult && (
                <div
                  data-testid="upgrade-health-result"
                  className="rounded-[var(--yesson-radius-xs,4px)] border px-2.5 py-1.5 text-xs"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: healthResult.ok ? 'var(--yesson-border)' : 'var(--yesson-danger)',
                    color: healthResult.ok ? 'var(--yesson-text)' : 'var(--yesson-danger)',
                  }}
                >
                  {healthResult.ok
                    ? t('hosting.passHttpHttpStatusLatencyMsMsPg', {
                        httpStatus: String(healthResult.httpStatus),
                        latencyMs: healthResult.latencyMs,
                        postgres: healthResult.postgres ?? 'ok',
                      })
                    : t('hosting.failError', { error: healthResult.error ?? '' })}
                </div>
              )}
            </div>
            <Button
              type="button"
              size="md"
              variant="secondary"
              data-testid="upgrade-verify-health-btn"
              disabled={verifyingHealth}
              onClick={() => void handleVerifyHealthClick()}
              className="w-full"
            >
              <HeartPulse size={13} aria-hidden="true" />
              <span>{verifyingHealth ? t('hosting.verifying') : t('hosting.verifyHealth')}</span>
            </Button>
          </div>

          {/* Step 4: Verified Rollback */}
          <div
            className="flex flex-col justify-between gap-3 rounded-[var(--yesson-radius-sm,6px)] border p-4"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div className="space-y-2.5">
              <div className="text-xs font-semibold">{t('hosting.4VerifiedRollback')}</div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
                {preUpgradeBackupId
                  ? t('hosting.targetSnapshotPreUpgradeBackupId', { preUpgradeBackupId })
                  : t('hosting.selectAnyVerifiedSnapshotBelowOr')}
              </p>
            </div>
            <Button
              type="button"
              size="md"
              variant="destructive"
              data-testid="upgrade-rollback-btn"
              disabled={!canCallHostAdmin || !preUpgradeBackupId || rollingBackId !== null}
              onClick={() => {
                if (preUpgradeBackupId) {
                  void handleRollbackClick(preUpgradeBackupId, 'Hosting Portal rollback drill');
                }
              }}
              className="w-full"
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>{rollingBackId ? t('hosting.rollingBack') : t('hosting.rollback')}</span>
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
              {t('hosting.hostBackupSnapshotsSha256Verified')}
            </h3>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('hosting.root')}{' '}
              <code>
                {backupRoot ?? hostStatus?.server.backup_root ?? t('settings.notConnected')}
              </code>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1">
            <label htmlFor={`${idPrefix}-backup-label`} className="mb-1 block text-xs font-medium">
              {t('hosting.snapshotLabelOptional')}
            </label>
            <input
              id={`${idPrefix}-backup-label`}
              data-testid="host-backup-label-input"
              type="text"
              value={backupLabel}
              onChange={(e) => setBackupLabel(e.target.value)}
              placeholder={t('hosting.eGBeforeNasMigration')}
              className="w-full rounded-md border px-2.5 py-2 text-xs"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>

          <div className="flex items-center gap-2 pb-1.5">
            <Switch
              checked={includeBlobs}
              onCheckedChange={setIncludeBlobs}
              ariaLabel={t('hosting.includeUploadedBlobsInBackupSnapshot')}
              data-testid="host-backup-include-blobs-switch"
            />
            <span className="text-xs">{t('hosting.includeBlobs')}</span>
          </div>

          <Button
            type="button"
            variant="primary"
            data-testid="host-create-backup-btn"
            disabled={!canCallHostAdmin || creatingBackup}
            onClick={() => void handleCreateBackupSubmit()}
          >
            {creatingBackup ? t('hosting.creatingSnapshot') : t('hosting.createVerifiedBackup')}
          </Button>
        </div>

        {backups.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
            {canCallHostAdmin
              ? t('hosting.noBackupSnapshotsFoundYetCreate')
              : t('hosting.authenticateWithHostAdminTokenOr')}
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
                  <th className="py-2 pr-3 font-medium">{t('hosting.snapshotId')}</th>
                  <th className="py-2 pr-3 font-medium">{t('hosting.kind')}</th>
                  <th className="py-2 pr-3 font-medium">{t('hosting.label')}</th>
                  <th className="py-2 pr-3 font-medium">{t('hosting.integrity')}</th>
                  <th className="py-2 pr-3 font-medium">{t('hosting.size')}</th>
                  <th className="py-2 text-right font-medium">{t('search.action')}</th>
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
                            {t('hosting.tampered')}
                          </>
                        )}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px]">
                      {tSource(formatBytes(snap.size_bytes))}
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
                        {t('nav.restore')}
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
