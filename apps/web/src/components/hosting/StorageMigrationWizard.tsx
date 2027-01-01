import type {
  HostStorageActiveConfig,
  StorageCutoverResponse,
  StorageDriver,
  StorageMigrationJob,
  StorageTargetConfig,
} from '@yesson/contracts';
import { Button, HelpTip, Select, Switch } from '@yesson/ui';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Copy,
  HardDrive,
  Lock,
  Play,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  cutoverStorageDriver,
  fetchStorageMigrationJob,
  fetchStorageMigrations,
  formatBytes,
  type HostPortalAuthConfig,
  HostingApiError,
  startStorageMigration,
} from '../../lib/hosting';

export interface StorageMigrationWizardProps {
  auth: HostPortalAuthConfig;
  serverBaseUrl: string;
  canCallHostAdmin: boolean;
  onStorageSwitched: () => Promise<void>;
  onNotify: (message: string) => void;
}

export function StorageMigrationWizard({
  auth,
  serverBaseUrl,
  canCallHostAdmin,
  onStorageSwitched,
  onNotify,
}: StorageMigrationWizardProps) {
  const idPrefix = useId();
  const pollTimerRef = useRef<number | null>(null);
  const effectiveBase = serverBaseUrl.trim() || null;

  const [activeStorage, setActiveStorage] = useState<HostStorageActiveConfig | null>(null);
  const [jobs, setJobs] = useState<StorageMigrationJob[]>([]);
  const [selectedJob, setSelectedJob] = useState<StorageMigrationJob | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [cuttingOver, setCuttingOver] = useState(false);
  const [cutoverResult, setCutoverResult] = useState<StorageCutoverResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Destination driver form fields
  const [destDriver, setDestDriver] = useState<StorageDriver>('s3');
  const [localRootDir, setLocalRootDir] = useState('');
  const [s3Bucket, setS3Bucket] = useState('yesson-blobs');
  const [s3Region, setS3Region] = useState('us-east-1');
  const [s3Endpoint, setS3Endpoint] = useState('http://127.0.0.1:8333');
  const [s3AccessKeyId, setS3AccessKeyId] = useState('');
  const [s3SecretAccessKey, setS3SecretAccessKey] = useState('');
  const [s3ForcePathStyle, setS3ForcePathStyle] = useState(true);
  const [gdriveFolderId, setGdriveFolderId] = useState('');
  const [gdriveAccessToken, setGdriveAccessToken] = useState('');
  const [prefix, setPrefix] = useState('blobs/sha256/');
  const [concurrency, setConcurrency] = useState(4);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => stopPolling, [stopPolling]);

  const loadMigrations = useCallback(async () => {
    if (!canCallHostAdmin) return;
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetchStorageMigrations(auth, effectiveBase);
      setActiveStorage(res.active_storage);
      setJobs(res.results);
      if (res.results.length > 0 && !selectedJob) {
        setSelectedJob(res.results[0]!);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load storage migration status',
      );
    } finally {
      setLoading(false);
    }
  }, [auth, canCallHostAdmin, effectiveBase, selectedJob]);

  useEffect(() => {
    if (canCallHostAdmin) {
      void loadMigrations();
    }
  }, [canCallHostAdmin, loadMigrations]);

  const buildDestinationTarget = (): StorageTargetConfig | null => {
    if (destDriver === 'local-fs') {
      if (!localRootDir.trim()) {
        setErrorMessage('Enter a destination local directory path for local-fs.');
        return null;
      }
      return { driver: 'local-fs', root_dir: localRootDir.trim() };
    }
    if (destDriver === 's3') {
      if (!s3Bucket.trim()) {
        setErrorMessage('Enter a destination S3 bucket name.');
        return null;
      }
      return {
        driver: 's3',
        bucket: s3Bucket.trim(),
        region: s3Region.trim() || 'us-east-1',
        force_path_style: s3ForcePathStyle,
        ...(s3Endpoint.trim() ? { endpoint: s3Endpoint.trim() } : {}),
        ...(s3AccessKeyId.trim() ? { access_key_id: s3AccessKeyId.trim() } : {}),
        ...(s3SecretAccessKey ? { secret_access_key: s3SecretAccessKey } : {}),
      };
    }
    if (!gdriveFolderId.trim()) {
      setErrorMessage('Enter a destination Google Drive folder ID.');
      return null;
    }
    return {
      driver: 'gdrive',
      folder_id: gdriveFolderId.trim(),
      ...(gdriveAccessToken.trim() ? { access_token: gdriveAccessToken.trim() } : {}),
    };
  };

  const pollJobUntilDone = useCallback(
    async (jobId: string) => {
      try {
        const latest = await fetchStorageMigrationJob(auth, jobId, effectiveBase);
        setSelectedJob(latest);
        setJobs((prev) => {
          const exists = prev.some((j) => j.id === latest.id);
          return exists ? prev.map((j) => (j.id === latest.id ? latest : j)) : [latest, ...prev];
        });

        if (latest.status === 'running') {
          pollTimerRef.current = window.setTimeout(() => {
            void pollJobUntilDone(jobId);
          }, 250);
          return;
        }

        setRunning(false);
        if (latest.failed > 0) {
          onNotify(
            `Migration "${latest.id}" finished with ${latest.failed} failure(s); cutover locked.`,
          );
        } else if (latest.dry_run) {
          onNotify(
            `Dry-run scan complete: ${latest.total_scanned} blob(s) scanned (${latest.migrated} to transfer).`,
          );
        } else {
          onNotify(
            `Verified migration complete: ${latest.verified}/${latest.total_scanned} blobs passed SHA-256 readback.`,
          );
        }
      } catch (err) {
        setRunning(false);
        setErrorMessage(
          err instanceof Error ? err.message : 'Failed polling migration job progress',
        );
      }
    },
    [auth, effectiveBase, onNotify],
  );

  const handleRunMigration = async (dryRun: boolean) => {
    setErrorMessage(null);
    setCutoverResult(null);
    const destination = buildDestinationTarget();
    if (!destination) return;

    stopPolling();
    setRunning(true);
    try {
      const started = await startStorageMigration(
        auth,
        {
          destination,
          prefix: prefix.trim() || 'blobs/sha256/',
          dry_run: dryRun,
          verify: true,
          concurrency,
          async: !dryRun,
        },
        effectiveBase,
      );
      setSelectedJob(started);
      setJobs((prev) => [started, ...prev.filter((j) => j.id !== started.id)]);

      if (started.status === 'running') {
        pollTimerRef.current = window.setTimeout(() => {
          void pollJobUntilDone(started.id);
        }, 200);
      } else {
        setRunning(false);
        if (started.dry_run) {
          onNotify(
            `Dry-run scan complete: ${started.total_scanned} scanned (${started.migrated} to transfer, ${started.skipped} already present).`,
          );
        }
      }
    } catch (err) {
      setRunning(false);
      setErrorMessage(
        err instanceof HostingApiError
          ? `HTTP ${err.status}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Storage migration failed to start',
      );
    }
  };

  const handleCutover = async () => {
    if (!selectedJob) return;
    setErrorMessage(null);
    setCuttingOver(true);
    try {
      const switched = await cutoverStorageDriver(
        auth,
        {
          job_id: selectedJob.id,
          confirm_driver: selectedJob.destination_driver,
        },
        effectiveBase,
      );
      setCutoverResult(switched);
      setActiveStorage(switched.active_storage);
      onNotify(
        `Active storage driver switched: ${switched.previous_driver} -> ${switched.active_storage.driver}`,
      );
      await onStorageSwitched();
    } catch (err) {
      setErrorMessage(
        err instanceof HostingApiError
          ? `Cutover refused (HTTP ${err.status}): ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Storage driver cutover refused',
      );
    } finally {
      setCuttingOver(false);
    }
  };

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`${label} copied to clipboard`);
    } catch {
      onNotify(`Copy ${label} manually from the box`);
    }
  };

  return (
    <div data-testid="storage-migration-wizard" className="space-y-5">
      {/* Header & Active Driver Summary */}
      <section
        className="rounded-lg border p-4 space-y-3"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <ArrowRightLeft size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold">Active Storage &amp; Status</h2>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
                Move attachments between local disk, S3-compatible storage, and Google Drive with
                dry-run scanning and automatic SHA-256 verification.
              </p>
            </div>
          </div>

          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="storage-refresh-btn"
            disabled={!canCallHostAdmin || loading}
            onClick={() => void loadMigrations()}
            className="shrink-0"
          >
            <RefreshCw size={13} aria-hidden="true" />
            <span>{loading ? 'Refreshing…' : 'Refresh'}</span>
          </Button>
        </div>

        {!canCallHostAdmin ? (
          <div
            data-testid="storage-auth-required-notice"
            className="rounded-md border px-3 py-2.5 text-xs"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            Connect with your host admin token or Local IPC above to scan and migrate files on this
            host.
          </div>
        ) : (
          <div
            data-testid="storage-active-driver-card"
            className="grid gap-3 rounded-md border p-3 text-xs sm:grid-cols-3"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div>
              <div
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                Active Storage Driver
              </div>
              <div
                data-testid="storage-active-driver-value"
                className="mt-0.5 font-mono font-semibold"
              >
                {activeStorage?.driver ?? 'local-fs'}
              </div>
            </div>
            <div className="sm:col-span-2">
              <div
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                Active Storage Location
              </div>
              <div className="mt-0.5 truncate font-mono">
                {activeStorage?.redacted_uri ?? 'Connect to inspect'}
              </div>
            </div>
          </div>
        )}
      </section>

      {errorMessage && (
        <div
          data-testid="storage-migration-error"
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

      {/* Step 1: Configure Destination Target */}
      <section
        className="rounded-lg border p-4 space-y-4"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex items-center gap-2">
          <HardDrive size={15} aria-hidden="true" />
          <h3 className="text-xs font-semibold">Step 1 · Select Destination Storage Provider</h3>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label
              htmlFor={`${idPrefix}-dest-driver`}
              className="mb-1 block text-[11px] font-medium"
            >
              Destination Driver
            </label>
            <Select
              id={`${idPrefix}-dest-driver`}
              size="md"
              fullWidth
              data-testid="storage-dest-driver-select"
              value={destDriver}
              onValueChange={(val) => setDestDriver(val as StorageDriver)}
              options={[
                { value: 's3', label: 'S3 / SeaweedFS / R2 / Backblaze B2' },
                { value: 'local-fs', label: 'Local Filesystem' },
                { value: 'gdrive', label: 'Google Drive' },
              ]}
            />
          </div>

          <div>
            <label htmlFor={`${idPrefix}-prefix`} className="mb-1 block text-[11px] font-medium">
              Blob Prefix
            </label>
            <input
              id={`${idPrefix}-prefix`}
              data-testid="storage-prefix-input"
              type="text"
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              className="h-8 w-full rounded-md border px-2.5 text-xs font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-concurrency`}
              className="mb-1 block text-[11px] font-medium"
            >
              Stream Concurrency (1–16)
            </label>
            <input
              id={`${idPrefix}-concurrency`}
              data-testid="storage-concurrency-input"
              type="number"
              min={1}
              max={16}
              value={concurrency}
              onChange={(e) =>
                setConcurrency(Math.max(1, Math.min(16, Number(e.target.value) || 4)))
              }
              className="h-8 w-full rounded-md border px-2.5 text-xs font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>
        </div>

        {destDriver === 'local-fs' && (
          <div>
            <label htmlFor={`${idPrefix}-local-dir`} className="mb-1 block text-[11px] font-medium">
              Destination Local Directory Path
            </label>
            <input
              id={`${idPrefix}-local-dir`}
              data-testid="storage-local-dir-input"
              type="text"
              value={localRootDir}
              onChange={(e) => setLocalRootDir(e.target.value)}
              placeholder="/data/yesson-blobs-v2"
              className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>
        )}

        {destDriver === 's3' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`${idPrefix}-s3-bucket`}
                className="mb-1 block text-[11px] font-medium"
              >
                S3 Bucket Name
              </label>
              <input
                id={`${idPrefix}-s3-bucket`}
                data-testid="storage-s3-bucket-input"
                type="text"
                value={s3Bucket}
                onChange={(e) => setS3Bucket(e.target.value)}
                placeholder="yesson-blobs"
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
                htmlFor={`${idPrefix}-s3-endpoint`}
                className="mb-1 block text-[11px] font-medium"
              >
                S3 Endpoint URL (SeaweedFS / R2 / MinIO / Custom)
              </label>
              <input
                id={`${idPrefix}-s3-endpoint`}
                data-testid="storage-s3-endpoint-input"
                type="url"
                value={s3Endpoint}
                onChange={(e) => setS3Endpoint(e.target.value)}
                placeholder="http://127.0.0.1:8333"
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
                htmlFor={`${idPrefix}-s3-region`}
                className="mb-1 block text-[11px] font-medium"
              >
                S3 Region
              </label>
              <input
                id={`${idPrefix}-s3-region`}
                data-testid="storage-s3-region-input"
                type="text"
                value={s3Region}
                onChange={(e) => setS3Region(e.target.value)}
                placeholder="us-east-1"
                className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>

            <div className="flex items-end pb-1">
              <div className="flex items-center gap-2">
                <Switch
                  id={`${idPrefix}-s3-path-style`}
                  checked={s3ForcePathStyle}
                  onCheckedChange={setS3ForcePathStyle}
                  ariaLabel="Force Path-Style URLs"
                />
                <label htmlFor={`${idPrefix}-s3-path-style`} className="text-xs cursor-pointer">
                  Force Path-Style URLs (recommended for SeaweedFS / Garage / local S3)
                </label>
              </div>
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-s3-ak`}
                className="mb-1 flex items-center gap-1 text-[11px] font-medium"
              >
                <span>Access Key ID</span>
                <HelpTip
                  content="Stored encrypted at rest and never written to server logs."
                  ariaLabel="About Access Key ID security"
                />
              </label>
              <input
                id={`${idPrefix}-s3-ak`}
                data-testid="storage-s3-access-key-input"
                type="password"
                autoComplete="off"
                value={s3AccessKeyId}
                onChange={(e) => setS3AccessKeyId(e.target.value)}
                placeholder="Optional if set via env"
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
                htmlFor={`${idPrefix}-s3-sk`}
                className="mb-1 flex items-center gap-1 text-[11px] font-medium"
              >
                <span>Secret Access Key</span>
                <HelpTip
                  content="Stored encrypted at rest and never written to server logs."
                  ariaLabel="About Secret Access Key security"
                />
              </label>
              <input
                id={`${idPrefix}-s3-sk`}
                data-testid="storage-s3-secret-key-input"
                type="password"
                autoComplete="off"
                value={s3SecretAccessKey}
                onChange={(e) => setS3SecretAccessKey(e.target.value)}
                placeholder="Optional if set via env"
                className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>
          </div>
        )}

        {destDriver === 'gdrive' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`${idPrefix}-gd-folder`}
                className="mb-1 block text-[11px] font-medium"
              >
                Google Drive Folder ID
              </label>
              <input
                id={`${idPrefix}-gd-folder`}
                data-testid="storage-gdrive-folder-input"
                type="text"
                value={gdriveFolderId}
                onChange={(e) => setGdriveFolderId(e.target.value)}
                placeholder="1A2b3C4d5E..."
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
                htmlFor={`${idPrefix}-gd-token`}
                className="mb-1 flex items-center gap-1 text-[11px] font-medium"
              >
                <span>OAuth Access Token</span>
                <HelpTip
                  content="Stored encrypted at rest and redacted from all logs and responses."
                  ariaLabel="About OAuth token security"
                />
              </label>
              <input
                id={`${idPrefix}-gd-token`}
                data-testid="storage-gdrive-token-input"
                type="password"
                autoComplete="off"
                value={gdriveAccessToken}
                onChange={(e) => setGdriveAccessToken(e.target.value)}
                placeholder="ya29...."
                className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            size="md"
            variant="secondary"
            data-testid="storage-dry-run-btn"
            disabled={!canCallHostAdmin || running}
            onClick={() => void handleRunMigration(true)}
          >
            <ScanSearch size={14} aria-hidden="true" />
            <span>Dry-run scan</span>
          </Button>

          <Button
            type="button"
            size="md"
            variant="primary"
            data-testid="storage-start-migration-btn"
            disabled={!canCallHostAdmin || running}
            onClick={() => void handleRunMigration(false)}
          >
            <Play size={14} aria-hidden="true" />
            <span>{running ? 'Migrating & verifying…' : 'Run verified migration'}</span>
          </Button>

          <span
            className="inline-flex items-center gap-1.5 text-xs"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <ShieldCheck size={13} aria-hidden="true" />
            <span>Every transferred file is verified automatically</span>
            <HelpTip
              content="Checks every file's SHA-256 checksum on readback before unlocking storage cutover."
              ariaLabel="About transfer verification"
            />
          </span>
        </div>
      </section>

      {/* Step 2/3 Live Progress & Verification Report */}
      {selectedJob && (
        <section
          data-testid="storage-migration-job-panel"
          className="rounded-lg border p-4 space-y-4"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold">
                Migration Job · <span className="font-mono">{selectedJob.id}</span>
              </h3>
              <p className="text-[11px] font-mono" style={{ color: 'var(--yesson-text-muted)' }}>
                {selectedJob.source_uri_redacted} → {selectedJob.destination_uri_redacted}
              </p>
            </div>
            <span
              data-testid="storage-job-status-badge"
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
              style={{
                borderColor:
                  selectedJob.failed > 0 ? 'var(--yesson-danger)' : 'var(--yesson-border)',
                color: selectedJob.failed > 0 ? 'var(--yesson-danger)' : 'var(--yesson-text)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              {selectedJob.dry_run
                ? 'Dry-Run Scan'
                : selectedJob.status === 'running'
                  ? 'Running…'
                  : selectedJob.failed > 0
                    ? `Failed (${selectedJob.failed})`
                    : 'Verified Complete'}
            </span>
          </div>

          {/* Progress Bar */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span>
                Progress: {selectedJob.processed_count} / {selectedJob.total_scanned} blob(s)
              </span>
              <span data-testid="storage-job-percent" className="font-mono font-semibold">
                {selectedJob.percent}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Storage migration progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={selectedJob.percent}
              className="h-2.5 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
            >
              <div
                className="h-full w-full origin-left transition-transform duration-200"
                style={{
                  transform: `scaleX(${Math.min(100, Math.max(0, selectedJob.percent)) / 100})`,
                  backgroundColor:
                    selectedJob.failed > 0 ? 'var(--yesson-danger)' : 'var(--yesson-accent-bg)',
                }}
              />
            </div>
          </div>

          {/* Metrics Grid */}
          <div className="grid gap-2.5 text-xs grid-cols-2 sm:grid-cols-3">
            <div
              className="rounded-md border p-2.5"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div className="text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Scanned
              </div>
              <div data-testid="storage-metric-scanned" className="font-mono font-semibold">
                {selectedJob.total_scanned}
              </div>
            </div>
            <div
              className="rounded-md border p-2.5"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div className="text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                {selectedJob.dry_run ? 'Would Transfer' : 'Migrated'}
              </div>
              <div data-testid="storage-metric-migrated" className="font-mono font-semibold">
                {selectedJob.migrated}
              </div>
            </div>
            <div
              className="rounded-md border p-2.5"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div className="text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Skipped
              </div>
              <div data-testid="storage-metric-skipped" className="font-mono font-semibold">
                {selectedJob.skipped}
              </div>
            </div>
            <div
              className="rounded-md border p-2.5"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div className="text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                SHA-256 Verified
              </div>
              <div data-testid="storage-metric-verified" className="font-mono font-semibold">
                {selectedJob.verified}
              </div>
            </div>
            <div
              className="rounded-md border p-2.5"
              style={{
                borderColor:
                  selectedJob.failed > 0 ? 'var(--yesson-danger)' : 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div className="text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Failed
              </div>
              <div
                data-testid="storage-metric-failed"
                className="font-mono font-semibold"
                style={{
                  color: selectedJob.failed > 0 ? 'var(--yesson-danger)' : 'var(--yesson-text)',
                }}
              >
                {selectedJob.failed}
              </div>
            </div>
            <div
              className="rounded-md border p-2.5"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div className="text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Bytes
              </div>
              <div data-testid="storage-metric-bytes" className="font-mono font-semibold">
                {formatBytes(selectedJob.bytes_transferred)}
              </div>
            </div>
          </div>

          {/* Failure Diagnostics */}
          {selectedJob.failures.length > 0 && (
            <div
              data-testid="storage-migration-failures"
              role="alert"
              className="rounded-md border p-3 space-y-1.5 text-xs"
              style={{
                borderColor: 'var(--yesson-danger)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div
                className="flex items-center gap-1.5 font-semibold"
                style={{ color: 'var(--yesson-danger)' }}
              >
                <ShieldAlert size={14} aria-hidden="true" />
                <span>
                  Checksum / Transfer Failures ({selectedJob.failures.length}) — Active Driver
                  Cutover Hard-Locked
                </span>
              </div>
              <ul className="space-y-1 font-mono text-[11px]">
                {selectedJob.failures.slice(0, 10).map((f, idx) => (
                  <li key={`${f.key}-${idx}`}>
                    <strong>{f.key}</strong>: {f.error}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Step 4: Hard Cutover Lock & Active Driver Switch */}
          <div
            data-testid="storage-cutover-section"
            className="rounded-md border p-3.5 space-y-2.5"
            style={{
              borderColor: selectedJob.cutover_eligible
                ? 'var(--yesson-border)'
                : 'var(--yesson-danger)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold">
                {selectedJob.cutover_eligible ? (
                  <Unlock size={14} aria-hidden="true" />
                ) : (
                  <Lock size={14} aria-hidden="true" />
                )}
                <span>Step 4 · Active Storage Driver Cutover Lock</span>
              </div>
              <span
                data-testid="storage-cutover-lock-state"
                className="rounded-full border px-2 py-0.5 text-[11px] font-medium"
                style={{
                  borderColor: selectedJob.cutover_eligible
                    ? 'var(--yesson-border)'
                    : 'var(--yesson-danger)',
                  color: selectedJob.cutover_eligible
                    ? 'var(--yesson-text)'
                    : 'var(--yesson-danger)',
                }}
              >
                {selectedJob.cutover_eligible ? 'Unlocked (SHA-256 Verified)' : 'Cutover Locked'}
              </span>
            </div>

            {selectedJob.cutover_block_reason ? (
              <p
                data-testid="storage-cutover-locked-banner"
                className="text-xs"
                style={{ color: 'var(--yesson-danger)' }}
              >
                {selectedJob.cutover_block_reason}
              </p>
            ) : (
              <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                100% of scanned blobs ({selectedJob.verified}/{selectedJob.total_scanned}) passed
                SHA-256 readback verification with 0 failures. You may safely switch the active
                driver to <strong className="font-mono">{selectedJob.destination_driver}</strong>.
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="primary"
                data-testid="storage-cutover-btn"
                disabled={!selectedJob.cutover_eligible || cuttingOver || running}
                onClick={() => void handleCutover()}
              >
                <CheckCircle2 size={14} aria-hidden="true" />
                <span>
                  {cuttingOver
                    ? 'Switching Active Driver…'
                    : `Cutover Active Driver to ${selectedJob.destination_driver}`}
                </span>
              </Button>
            </div>
          </div>

          {/* Cutover Confirmation */}
          {cutoverResult && (
            <div
              data-testid="storage-cutover-success"
              role="status"
              className="rounded-md border p-3.5 space-y-2 text-xs"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>
                    Active Storage Switched: {cutoverResult.previous_driver} →{' '}
                    {cutoverResult.active_storage.driver} ({cutoverResult.verified_blob_count}{' '}
                    verified blobs)
                  </span>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    void copyText('Redacted storage .env', cutoverResult.env_snippet_redacted)
                  }
                >
                  <Copy size={12} aria-hidden="true" />
                  <span>Copy Redacted .env</span>
                </Button>
              </div>
              <pre
                className="overflow-x-auto rounded border p-2.5 text-[11px] font-mono"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border)',
                }}
              >
                {cutoverResult.env_snippet_redacted}
              </pre>
            </div>
          )}
        </section>
      )}

      {/* Historical Jobs List */}
      {jobs.length > 0 && (
        <section
          className="rounded-lg border p-4 space-y-2.5"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <h3 className="text-xs font-semibold">Recent Migration Jobs</h3>
          <div className="overflow-x-auto">
            <table
              data-testid="storage-jobs-table"
              className="w-full border-collapse text-left text-xs"
            >
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--yesson-border)' }}>
                  <th className="py-1.5 pr-3 font-medium">Job ID</th>
                  <th className="py-1.5 pr-3 font-medium">Route</th>
                  <th className="py-1.5 pr-3 font-medium">Mode</th>
                  <th className="py-1.5 pr-3 font-medium">Verified / Failed</th>
                  <th className="py-1.5 pr-3 font-medium">Cutover</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr
                    key={j.id}
                    className="border-b cursor-pointer yesson-hover"
                    style={{ borderColor: 'var(--yesson-border)' }}
                    onClick={() => setSelectedJob(j)}
                  >
                    <td className="py-1.5 pr-3 font-mono text-[11px]">{j.id}</td>
                    <td className="py-1.5 pr-3 font-mono text-[11px]">
                      {j.source_driver} → {j.destination_driver}
                    </td>
                    <td className="py-1.5 pr-3 text-[11px]">
                      {j.dry_run ? 'Dry-run' : 'Verified live'}
                    </td>
                    <td className="py-1.5 pr-3 font-mono text-[11px]">
                      {j.verified}/{j.total_scanned} · {j.failed} failed
                    </td>
                    <td className="py-1.5 pr-3 text-[11px]">
                      {j.cutover_eligible ? 'Eligible' : 'Locked'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
