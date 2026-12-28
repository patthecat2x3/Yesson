import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  HostModeSwitchExecuteResponseSchema,
  HostModeSwitchPlanResponseSchema,
  type CreateHostBackupRequest,
  type CreateHostBackupResponse,
  type HostBackupSnapshotSummary,
  type HostModeSwitchExecuteRequest,
  type HostModeSwitchExecuteResponse,
  type HostModeSwitchPlanRequest,
  type HostModeSwitchPlanResponse,
  type HostModeSwitchStep,
  type HostSwitchMode,
  type StorageDriver,
} from '@yesson/contracts';
import { redactBlobStoreUri } from '@yesson/storage';
import type { ServerConfig } from '../../config.js';
import { HttpError } from '../blocks/errors.js';
import type { HostStorageMigrationManager } from './storage-migration.js';

const MODE_SWITCH_STATE_FILENAME = 'host-mode-switch-state.json';

interface StoredModeSwitchState {
  last_switch_at: string;
  source_mode: HostSwitchMode;
  target_mode: HostSwitchMode;
  verified_backup_id: string;
  verified_manifest_sha256: string;
  target_origin: string;
}

export interface HostModeSwitcherOptions {
  statePath?: string | undefined;
  now?: (() => Date) | undefined;
}

function defaultOriginForMode(mode: HostSwitchMode, port: number): string {
  switch (mode) {
    case 'offline_local_only':
      return `http://127.0.0.1:${port}`;
    case 'local_lan':
      return `https://yesson.local`;
    case 'nas_server':
      return `https://yesson.nas.local`;
    case 'cloud_vps':
      return `https://notes.example.com`;
  }
}

function defaultStorageDriverForMode(mode: HostSwitchMode, current: StorageDriver): StorageDriver {
  if (mode === 'offline_local_only' || mode === 'local_lan') {
    return 'local-fs';
  }
  return current === 'gdrive' ? 'gdrive' : 's3';
}

function buildSecurityChanges(source: HostSwitchMode, target: HostSwitchMode): string[] {
  const changes: string[] = [];
  if (source === 'offline_local_only' && target !== 'offline_local_only') {
    changes.push(
      'Disable YESSON_LOCAL_ONLY (false) and switch HOST bind from 127.0.0.1 to 0.0.0.0',
    );
    changes.push('Enforce REQUIRE_AUTH=true with high-entropy AUTH_SECRET (>= 32 bytes)');
    changes.push(
      'Terminate HTTPS (Caddy local CA / Let’s Encrypt / Tailscale) so mobile PWAs, Passkeys, and Secure cookies work',
    );
  }
  if (target === 'nas_server' || target === 'cloud_vps') {
    changes.push(
      'Configure isolated USERCONTENT_ORIGIN (e.g. usercontent.<domain>) for uploaded media',
    );
    changes.push('Set TRUST_PROXY=1 behind Caddy/Nginx and configure CORS_ALLOWED_ORIGINS');
    changes.push(
      'Keep /host-admin/* protected by HOST_ADMIN_TOKEN (>= 32 bytes) or HOST_ADMIN_LOOPBACK_ONLY=true',
    );
  }
  if (target === 'offline_local_only') {
    changes.push('Enable YESSON_LOCAL_ONLY=true and bind strictly to HOST=127.0.0.1');
    changes.push(
      'Disable external /v1/* public API, Publish to Web, and remote MCP HTTP listeners',
    );
  }
  if (changes.length === 0) {
    changes.push(`Re-verify TLS origin, AUTH_BASE_URL, and HOST_ADMIN_TOKEN for ${target}`);
  }
  return changes;
}

function buildModeSwitchEnvTemplate(params: {
  targetMode: HostSwitchMode;
  targetOrigin: string;
  storageDriver: StorageDriver;
  redactedStorageUri: string | null;
}): string {
  const isOffline = params.targetMode === 'offline_local_only';
  const lines = [
    `# Yesson target environment for ${params.targetMode}`,
    `HOST=${isOffline ? '127.0.0.1' : '0.0.0.0'}`,
    'PORT=3001',
    `YESSON_LOCAL_ONLY=${isOffline ? 'true' : 'false'}`,
    `REQUIRE_AUTH=${isOffline ? 'false' : 'true'}`,
    `AUTH_BASE_URL=${params.targetOrigin}`,
    `BLOB_STORE_DRIVER=${params.storageDriver}`,
    'AUTH_SECRET=[GENERATE_32_BYTE_SECRET]',
    'HOST_ADMIN_TOKEN=[GENERATE_32_BYTE_SECRET]',
  ];
  if (!isOffline) {
    lines.push('TRUST_PROXY=1');
    lines.push(`CORS_ALLOWED_ORIGINS=${params.targetOrigin}`);
    if (params.targetMode === 'nas_server' || params.targetMode === 'cloud_vps') {
      lines.push('HOST_ADMIN_LOOPBACK_ONLY=true');
      lines.push('USERCONTENT_ORIGIN=https://usercontent.your-domain.example');
    }
  }
  if (params.redactedStorageUri) {
    lines.push(`# Verified storage target: ${params.redactedStorageUri}`);
  }
  return lines.join('\n');
}

function countBlobsInSnapshot(snapshotDir: string): number {
  const blobsDir = path.join(snapshotDir, 'blobs');
  if (!fs.existsSync(blobsDir)) return 0;
  let count = 0;
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && !entry.name.endsWith('.meta.json')) {
        count += 1;
      }
    }
  };
  walk(blobsDir);
  return count;
}

export class HostModeSwitcher {
  private readonly statePath: string;
  private readonly nowFn: () => Date;

  constructor(
    private readonly config: ServerConfig,
    private readonly storageMigrationManager: HostStorageMigrationManager,
    private readonly options: HostModeSwitcherOptions = {},
  ) {
    this.statePath = path.resolve(
      options.statePath ?? path.join(config.localDataDir, MODE_SWITCH_STATE_FILENAME),
    );
    this.nowFn = options.now ?? (() => new Date());
  }

  private async persistState(state: StoredModeSwitchState): Promise<void> {
    await fs.promises.mkdir(path.dirname(this.statePath), { recursive: true, mode: 0o700 });
    const tmpPath = `${this.statePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    await fs.promises.writeFile(tmpPath, `${JSON.stringify(state, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.promises.rename(tmpPath, this.statePath);
  }

  async planModeSwitch(
    request: HostModeSwitchPlanRequest,
    helpers: {
      createBackup: (req: CreateHostBackupRequest) => Promise<CreateHostBackupResponse>;
      resolveSnapshotDir: (backupId: string) => string;
      readVerifiedSnapshot: (
        snapshotDir: string,
        backupId: string,
      ) => HostBackupSnapshotSummary | null;
    },
  ): Promise<HostModeSwitchPlanResponse> {
    const now = this.nowFn();
    let transferSnapshot: HostBackupSnapshotSummary;

    if (request.existing_backup_id) {
      const dir = helpers.resolveSnapshotDir(request.existing_backup_id);
      const existing = helpers.readVerifiedSnapshot(dir, request.existing_backup_id);
      if (!existing) {
        throw new HttpError(
          404,
          'not_found',
          `Referenced transfer snapshot "${request.existing_backup_id}" not found`,
        );
      }
      transferSnapshot = existing;
    } else {
      const created = await helpers.createBackup({
        kind: 'full',
        label: `mode-switch-${request.source_mode}-to-${request.target_mode}`,
        include_blobs: request.include_blobs,
      });
      transferSnapshot = created.snapshot;
    }

    const activeDriver = this.storageMigrationManager.getActiveStorageDriver();
    const targetDriver =
      request.target_storage_driver ??
      defaultStorageDriverForMode(request.target_mode, activeDriver);
    const targetOrigin =
      request.target_origin ?? defaultOriginForMode(request.target_mode, this.config.port);
    const redactedStorageUri = request.target_storage_uri
      ? redactBlobStoreUri(request.target_storage_uri)
      : null;

    let migrationVerified: boolean | null = null;
    let blockReason: string | null = null;

    if (!transferSnapshot.verified) {
      blockReason = `Transfer snapshot "${transferSnapshot.id}" failed SHA-256 verification.`;
    }

    if (request.migration_job_id) {
      const job = this.storageMigrationManager.getMigrationJob(request.migration_job_id);
      migrationVerified = job.cutover_eligible && job.failed === 0;
      if (!migrationVerified && !blockReason) {
        blockReason =
          job.cutover_block_reason ??
          `Linked storage migration job "${job.id}" failed verification (${job.failed} failure(s)).`;
      }
    }

    const securityChanges = buildSecurityChanges(request.source_mode, request.target_mode);
    const envTemplateRedacted = buildModeSwitchEnvTemplate({
      targetMode: request.target_mode,
      targetOrigin,
      storageDriver: targetDriver,
      redactedStorageUri,
    });

    const steps: HostModeSwitchStep[] = [
      {
        id: 'verified_snapshot',
        title: '1. Verified PostgreSQL & Blob Snapshot',
        status: transferSnapshot.verified ? 'completed' : 'blocked',
        detail: transferSnapshot.verified
          ? `Snapshot "${transferSnapshot.id}" created and verified (SHA-256 ${transferSnapshot.manifest_sha256.slice(0, 12)}…, ${transferSnapshot.size_bytes} bytes).`
          : `Snapshot "${transferSnapshot.id}" failed SHA-256 verification.`,
      },
      {
        id: 'blob_transfer',
        title: '2. Transfer & Verify Content-Addressed Blobs',
        status:
          migrationVerified === true
            ? 'completed'
            : migrationVerified === false
              ? 'blocked'
              : 'ready',
        detail:
          migrationVerified === true
            ? `Linked storage migration "${request.migration_job_id}" verified 100% of blobs with SHA-256 readback.`
            : migrationVerified === false
              ? `Linked storage migration "${request.migration_job_id}" has verification failures and must succeed before cutover.`
              : `Blobs are bundled inside snapshot "${transferSnapshot.id}" and ready to transfer to ${targetDriver}.`,
        ...(redactedStorageUri
          ? {
              command: `pnpm yesson storage migrate --from local-fs://${this.config.blobStoreLocalDir} --to ${redactedStorageUri} --verify`,
            }
          : {}),
      },
      {
        id: 'security_posture',
        title: '3. Apply Target Security & TLS Posture',
        status: 'action_required',
        detail: securityChanges[0] ?? 'Update target .env and TLS proxy configuration.',
      },
      {
        id: 'restore_and_health',
        title: '4. Restore Dump on Target Host & Verify /health',
        status: 'ready',
        detail: `Restore snapshot "${transferSnapshot.id}" on target host and confirm HTTP 200 on ${targetOrigin}/health before retiring the old host.`,
        command: `pwsh infra/scripts/restore-drill.ps1 -BackupDir "<backup-root>/${transferSnapshot.id}"`,
      },
    ];

    const planId = `msw-${crypto.randomBytes(4).toString('hex')}`;
    return HostModeSwitchPlanResponseSchema.parse({
      plan_id: planId,
      created_at: now.toISOString(),
      source_mode: request.source_mode,
      target_mode: request.target_mode,
      target_origin: targetOrigin,
      target_storage_driver: targetDriver,
      target_storage_uri_redacted: redactedStorageUri,
      transfer_snapshot: transferSnapshot,
      migration_job_id: request.migration_job_id ?? null,
      migration_verified: migrationVerified,
      security_changes: securityChanges,
      steps,
      env_template_redacted: envTemplateRedacted,
      ready_to_execute: blockReason === null,
      block_reason: blockReason,
    });
  }

  async executeModeSwitch(
    request: HostModeSwitchExecuteRequest,
    helpers: {
      resolveSnapshotDir: (backupId: string) => string;
      readVerifiedSnapshot: (
        snapshotDir: string,
        backupId: string,
      ) => HostBackupSnapshotSummary | null;
    },
  ): Promise<HostModeSwitchExecuteResponse> {
    const snapshotDir = helpers.resolveSnapshotDir(request.backup_id);
    if (!fs.existsSync(snapshotDir)) {
      throw new HttpError(
        404,
        'not_found',
        `Transfer backup snapshot "${request.backup_id}" not found`,
      );
    }

    const summary = helpers.readVerifiedSnapshot(snapshotDir, request.backup_id);
    if (!summary) {
      throw new HttpError(
        404,
        'not_found',
        `Transfer backup snapshot "${request.backup_id}" is missing a valid manifest`,
      );
    }

    if (!summary.verified) {
      throw new HttpError(
        409,
        'conflict',
        `Transfer backup snapshot "${request.backup_id}" failed SHA-256 verification; mode switch aborted`,
        { reason: 'mode_switch_snapshot_corrupt', backup_id: request.backup_id },
      );
    }

    if (request.migration_job_id) {
      const job = this.storageMigrationManager.getMigrationJob(request.migration_job_id);
      if (!job.cutover_eligible || job.failed > 0) {
        throw new HttpError(
          409,
          'conflict',
          job.cutover_block_reason ??
            `Linked storage migration "${job.id}" failed SHA-256 verification; mode switch aborted`,
          { reason: 'mode_switch_migration_failed', job_id: job.id, failed: job.failed },
        );
      }
    }

    const targetOrigin =
      request.target_origin ?? defaultOriginForMode(request.target_mode, this.config.port);
    const verifiedBlobCount = countBlobsInSnapshot(snapshotDir);
    const switchedAt = this.nowFn().toISOString();

    await this.persistState({
      last_switch_at: switchedAt,
      source_mode: request.source_mode,
      target_mode: request.target_mode,
      verified_backup_id: summary.id,
      verified_manifest_sha256: summary.manifest_sha256,
      target_origin: targetOrigin,
    });

    return HostModeSwitchExecuteResponseSchema.parse({
      switched_at: switchedAt,
      source_mode: request.source_mode,
      target_mode: request.target_mode,
      verified_backup_id: summary.id,
      verified_manifest_sha256: summary.manifest_sha256,
      verified_blob_count: verifiedBlobCount,
      target_origin: targetOrigin,
      post_switch_health_url: '/health',
      rollback_backup_id: summary.id,
      next_actions: [
        `Start target Yesson host (${request.target_mode}) with the verified snapshot "${summary.id}".`,
        `Confirm HTTP 200 on ${targetOrigin}/health (postgres=up, storage=up).`,
        `Keep rollback snapshot "${summary.id}" (SHA-256 ${summary.manifest_sha256.slice(0, 12)}…) until sign-in & workspace reads are verified.`,
      ],
    });
  }
}
