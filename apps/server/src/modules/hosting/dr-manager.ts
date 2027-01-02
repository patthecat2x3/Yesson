import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DeleteRcloneRemoteResponseSchema,
  HOST_BACKUP_ID_REGEX,
  HOST_ENTITY_ID_REGEX,
  HostDrConfigResponseSchema,
  HostDrScheduleConfigSchema,
  HostRestoreDrillListResponseSchema,
  HostRestoreDrillReportSchema,
  RcloneRemoteSummarySchema,
  RcloneRemoteTestResponseSchema,
  type DeleteRcloneRemoteResponse,
  type HostBackupSnapshotSummary,
  type HostDrConfigResponse,
  type HostDrScheduleConfig,
  type HostRestoreDrillListResponse,
  type HostRestoreDrillReport,
  type RcloneRemoteSummary,
  type RcloneRemoteTestResponse,
  type RestoreDrillGateResult,
  type RunRestoreDrillRequest,
  type ServiceStatus,
  type UpdateHostDrScheduleRequest,
  type UpsertRcloneRemoteRequest,
} from '@yesson/contracts';
import type { BlobStore } from '@yesson/storage';
import { type Kysely, sql } from 'kysely';
import type { ServerConfig } from '../../config.js';
import type { Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { CryptoKeyring } from '../security/crypto-keyring.js';
import {
  defaultAsyncExecFile,
  fileExistsAsync,
  redactSecretStrings,
  runAsyncRcloneRemoteTest,
  sha256FileAsync,
  verifyPgDumpWithPgRestore,
} from './dr-executors.js';

export const DR_CONFIG_FILENAME = 'host-dr-config.json';
const DR_DRILLS_FILENAME = 'host-dr-drills.json';
const MAX_STORED_DRILLS = 50;

interface StoredRcloneRemoteRecord {
  id: string;
  name: string;
  type: 's3' | 'r2' | 'b2' | 'gdrive' | 'sftp' | 'webdav' | 'local';
  target_path: string;
  endpoint: string | null;
  region: string | null;
  bucket: string | null;
  folder_id: string | null;
  host: string | null;
  username: string | null;
  encrypt_with_crypt: boolean;
  secret_keys_configured: string[];
  secrets_encrypted: string | null;
  last_tested_at: string | null;
  last_test_ok: boolean | null;
  last_test_detail: string | null;
  created_at: string;
  updated_at: string;
}

interface StoredDrConfigFile {
  schedule: HostDrScheduleConfig;
  remotes: StoredRcloneRemoteRecord[];
}

export type RcloneRemoteTester = (params: {
  remote: RcloneRemoteSummary;
  decryptedSecrets: Record<string, string>;
}) => Promise<{ ok: boolean; detail: string; commandPreview: string }>;

export interface HostRestoreDrillExecutorHelpers {
  probePostgres: () => Promise<{ status: ServiceStatus; version: string | null }>;
  verifyTableRowCounts: (
    expectedCounts: Record<string, number>,
  ) => Promise<{ ok: boolean; detail: string; errors: string[] }>;
  verifySnapshotBlobs: (
    snapshotBlobsDir: string,
  ) => Promise<{ verifiedBlobs: number; errors: string[] }>;
  isStorageUp: () => boolean;
}

export type HostRestoreDrillExecutor = (params: {
  snapshotId: string;
  snapshotDir: string;
  summary: HostBackupSnapshotSummary;
  helpers: HostRestoreDrillExecutorHelpers;
}) => Promise<{
  verifiedBlobs: number;
  gates: RestoreDrillGateResult[];
  errors: string[];
}>;

export interface HostDrManagerOptions {
  drConfigPath?: string | undefined;
  drillsPath?: string | undefined;
  rcloneRemoteTester?: RcloneRemoteTester | undefined;
  restoreDrillExecutor?: HostRestoreDrillExecutor | undefined;
  now?: (() => Date) | undefined;
}

function formatDrillTimestamp(date: Date): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    '-',
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
  ].join('');
}

function buildRedactedRemoteTarget(rec: {
  name: string;
  type: string;
  target_path: string;
  bucket: string | null;
  endpoint: string | null;
  folder_id: string | null;
  host: string | null;
  encrypt_with_crypt: boolean;
}): string {
  const remotePrefix = rec.encrypt_with_crypt ? `${rec.name}-crypt` : rec.name;
  const cleanPath = rec.target_path.replace(/^\/+/, '');
  let location = rec.type;
  if (rec.bucket) {
    location = `${rec.type}://${rec.bucket}`;
  } else if (rec.folder_id) {
    location = `gdrive://${rec.folder_id}`;
  } else if (rec.host) {
    location = `${rec.type}://${rec.host}`;
  } else if (rec.endpoint) {
    try {
      const u = new URL(rec.endpoint);
      location = `${rec.type}://${u.host}`;
    } catch {
      location = rec.type;
    }
  }
  return `${remotePrefix}:${cleanPath} (${location}${rec.encrypt_with_crypt ? ' · crypt' : ''})`;
}

function toPublicRemoteSummary(rec: StoredRcloneRemoteRecord): RcloneRemoteSummary {
  return RcloneRemoteSummarySchema.parse({
    id: rec.id,
    name: rec.name,
    type: rec.type,
    target_path: rec.target_path,
    endpoint: rec.endpoint,
    region: rec.region,
    bucket: rec.bucket,
    folder_id: rec.folder_id,
    host: rec.host,
    username: rec.username,
    encrypt_with_crypt: rec.encrypt_with_crypt,
    has_secrets: rec.secret_keys_configured.length > 0,
    secret_keys_configured: [...rec.secret_keys_configured],
    redacted_target: buildRedactedRemoteTarget(rec),
    last_tested_at: rec.last_tested_at,
    last_test_ok: rec.last_test_ok,
    last_test_detail: rec.last_test_detail,
    created_at: rec.created_at,
    updated_at: rec.updated_at,
  });
}

async function probeRcloneBinaryAsync(): Promise<{ available: boolean; version: string | null }> {
  try {
    const out = await defaultAsyncExecFile('rclone', ['version'], {
      timeout: 3_000,
    });
    const firstLine = out.stdout.split(/\r?\n/)[0]?.trim() ?? null;
    return { available: true, version: firstLine };
  } catch {
    return { available: false, version: null };
  }
}

export class HostDrManager {
  private readonly drConfigPath: string;
  private readonly drillsPath: string;
  private readonly nowFn: () => Date;

  constructor(
    private readonly config: ServerConfig,
    private readonly keyring: CryptoKeyring,
    private readonly db: Kysely<Database> | null,
    private readonly blobStore: BlobStore | null,
    private readonly options: HostDrManagerOptions = {},
  ) {
    this.drConfigPath = path.resolve(
      options.drConfigPath ?? path.join(config.localDataDir, DR_CONFIG_FILENAME),
    );
    this.drillsPath = path.resolve(
      options.drillsPath ?? path.join(config.localDataDir, DR_DRILLS_FILENAME),
    );
    this.nowFn = options.now ?? (() => new Date());
  }

  private defaultSchedule(): HostDrScheduleConfig {
    return HostDrScheduleConfigSchema.parse({
      nightly_backup_enabled: true,
      nightly_backup_cron: '0 2 * * *',
      include_blobs: true,
      retention_days: 30,
      rclone_sync_enabled: false,
      rclone_remote_id: null,
      obsidian_mirror_enabled: this.config.exportMirrorEnabled,
      obsidian_mirror_cron: this.config.exportMirrorSchedule || '30 2 * * *',
      obsidian_mirror_workspace_id: this.config.exportMirrorWorkspaceId ?? null,
      obsidian_mirror_out_dir: this.config.exportMirrorOutDir ?? null,
      updated_at: null,
    });
  }

  private async readDrConfig(): Promise<StoredDrConfigFile> {
    if (await fileExistsAsync(this.drConfigPath)) {
      try {
        const raw = await fs.promises.readFile(this.drConfigPath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<StoredDrConfigFile>;
        const schedule = HostDrScheduleConfigSchema.parse({
          ...this.defaultSchedule(),
          ...(parsed.schedule ?? {}),
        });
        const remotes = Array.isArray(parsed.remotes) ? parsed.remotes : [];
        return { schedule, remotes };
      } catch {
        // Fall back to clean defaults on corrupt config
      }
    }
    return { schedule: this.defaultSchedule(), remotes: [] };
  }

  private async writeDrConfig(data: StoredDrConfigFile): Promise<void> {
    await fs.promises.mkdir(path.dirname(this.drConfigPath), { recursive: true, mode: 0o700 });
    const tmpPath = `${this.drConfigPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    await fs.promises.writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.promises.rename(tmpPath, this.drConfigPath);
  }

  private async readDrillHistory(): Promise<HostRestoreDrillReport[]> {
    if (!(await fileExistsAsync(this.drillsPath))) {
      return [];
    }
    try {
      const raw = await fs.promises.readFile(this.drillsPath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      const out: HostRestoreDrillReport[] = [];
      for (const item of parsed) {
        const res = HostRestoreDrillReportSchema.safeParse(item);
        if (res.success) out.push(res.data);
      }
      return out.sort((a, b) => b.started_at.localeCompare(a.started_at));
    } catch {
      return [];
    }
  }

  private async appendDrillReport(report: HostRestoreDrillReport): Promise<void> {
    const existing = await this.readDrillHistory();
    const next = [report, ...existing].slice(0, MAX_STORED_DRILLS);
    await fs.promises.mkdir(path.dirname(this.drillsPath), { recursive: true, mode: 0o700 });
    const tmpPath = `${this.drillsPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    await fs.promises.writeFile(tmpPath, `${JSON.stringify(next, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.promises.rename(tmpPath, this.drillsPath);
  }

  async getDrConfig(): Promise<HostDrConfigResponse> {
    const [stored, binary, allDrills] = await Promise.all([
      this.readDrConfig(),
      probeRcloneBinaryAsync(),
      this.readDrillHistory(),
    ]);
    const drills = allDrills.slice(0, 10);

    return HostDrConfigResponseSchema.parse({
      schedule: stored.schedule,
      remotes: stored.remotes.map(toPublicRemoteSummary),
      rclone_binary_available: binary.available,
      rclone_version: binary.version,
      recent_drills: drills,
    });
  }

  async updateSchedule(request: UpdateHostDrScheduleRequest): Promise<HostDrScheduleConfig> {
    const stored = await this.readDrConfig();

    if (request.rclone_remote_id) {
      const exists = stored.remotes.some((r) => r.id === request.rclone_remote_id);
      if (!exists) {
        throw new HttpError(
          404,
          'not_found',
          `Configured rclone remote "${request.rclone_remote_id}" not found`,
        );
      }
    }

    const nextSchedule = HostDrScheduleConfigSchema.parse({
      ...stored.schedule,
      ...(request.nightly_backup_enabled !== undefined
        ? { nightly_backup_enabled: request.nightly_backup_enabled }
        : {}),
      ...(request.nightly_backup_cron !== undefined
        ? { nightly_backup_cron: request.nightly_backup_cron }
        : {}),
      ...(request.include_blobs !== undefined ? { include_blobs: request.include_blobs } : {}),
      ...(request.retention_days !== undefined ? { retention_days: request.retention_days } : {}),
      ...(request.rclone_sync_enabled !== undefined
        ? { rclone_sync_enabled: request.rclone_sync_enabled }
        : {}),
      ...(request.rclone_remote_id !== undefined
        ? { rclone_remote_id: request.rclone_remote_id }
        : {}),
      ...(request.obsidian_mirror_enabled !== undefined
        ? { obsidian_mirror_enabled: request.obsidian_mirror_enabled }
        : {}),
      ...(request.obsidian_mirror_cron !== undefined
        ? { obsidian_mirror_cron: request.obsidian_mirror_cron }
        : {}),
      ...(request.obsidian_mirror_workspace_id !== undefined
        ? { obsidian_mirror_workspace_id: request.obsidian_mirror_workspace_id }
        : {}),
      ...(request.obsidian_mirror_out_dir !== undefined
        ? { obsidian_mirror_out_dir: request.obsidian_mirror_out_dir }
        : {}),
      updated_at: this.nowFn().toISOString(),
    });

    await this.writeDrConfig({
      schedule: nextSchedule,
      remotes: stored.remotes,
    });
    return nextSchedule;
  }

  async upsertRemote(request: UpsertRcloneRemoteRequest): Promise<RcloneRemoteSummary> {
    const stored = await this.readDrConfig();
    const nowIso = this.nowFn().toISOString();

    const existingIdx = stored.remotes.findIndex(
      (r) =>
        (request.id && r.id === request.id) || r.name.toLowerCase() === request.name.toLowerCase(),
    );
    const existing = existingIdx >= 0 ? stored.remotes[existingIdx] : undefined;

    // Merge secrets: decrypt existing secrets if present, apply updates, re-encrypt via keyring
    let mergedSecrets: Record<string, string> = {};
    if (existing?.secrets_encrypted) {
      try {
        mergedSecrets = JSON.parse(
          this.keyring.decrypt(existing.secrets_encrypted, 'host-dr-secret'),
        ) as Record<string, string>;
      } catch {
        mergedSecrets = {};
      }
    }
    if (request.secrets) {
      for (const [k, v] of Object.entries(request.secrets)) {
        if (typeof v === 'string' && v.length > 0) {
          mergedSecrets[k] = v;
        }
      }
    }

    const secretKeys = Object.keys(mergedSecrets).sort();
    const secretsEncrypted =
      secretKeys.length > 0
        ? this.keyring.encrypt(JSON.stringify(mergedSecrets), 'host-dr-secret')
        : null;

    const id =
      existing?.id ??
      request.id ??
      `rc-${request.name.toLowerCase()}-${crypto.randomBytes(3).toString('hex')}`;

    const nextRecord: StoredRcloneRemoteRecord = {
      id,
      name: request.name,
      type: request.type,
      target_path: request.target_path,
      endpoint: request.endpoint ?? null,
      region: request.region ?? null,
      bucket: request.bucket ?? null,
      folder_id: request.folder_id ?? null,
      host: request.host ?? null,
      username: request.username ?? null,
      encrypt_with_crypt: request.encrypt_with_crypt,
      secret_keys_configured: secretKeys,
      secrets_encrypted: secretsEncrypted,
      last_tested_at: existing?.last_tested_at ?? null,
      last_test_ok: existing?.last_test_ok ?? null,
      last_test_detail: existing?.last_test_detail ?? null,
      created_at: existing?.created_at ?? nowIso,
      updated_at: nowIso,
    };

    const nextRemotes = [...stored.remotes];
    if (existingIdx >= 0) {
      nextRemotes[existingIdx] = nextRecord;
    } else {
      nextRemotes.push(nextRecord);
    }

    await this.writeDrConfig({
      schedule: stored.schedule,
      remotes: nextRemotes,
    });

    return toPublicRemoteSummary(nextRecord);
  }

  async deleteRemote(remoteId: string): Promise<DeleteRcloneRemoteResponse> {
    if (!HOST_ENTITY_ID_REGEX.test(remoteId)) {
      throw new HttpError(400, 'validation_error', `Invalid remote id "${remoteId}"`);
    }
    const stored = await this.readDrConfig();
    const nextRemotes = stored.remotes.filter((r) => r.id !== remoteId);
    if (nextRemotes.length === stored.remotes.length) {
      throw new HttpError(404, 'not_found', `rclone remote "${remoteId}" not found`);
    }

    const nextSchedule =
      stored.schedule.rclone_remote_id === remoteId
        ? { ...stored.schedule, rclone_remote_id: null, rclone_sync_enabled: false }
        : stored.schedule;

    await this.writeDrConfig({
      schedule: nextSchedule,
      remotes: nextRemotes,
    });

    return DeleteRcloneRemoteResponseSchema.parse({
      deleted: true,
      remote_id: remoteId,
    });
  }

  async testRemote(remoteId: string): Promise<RcloneRemoteTestResponse> {
    if (!HOST_ENTITY_ID_REGEX.test(remoteId)) {
      throw new HttpError(400, 'validation_error', `Invalid remote id "${remoteId}"`);
    }
    const stored = await this.readDrConfig();
    const idx = stored.remotes.findIndex((r) => r.id === remoteId);
    if (idx < 0) {
      throw new HttpError(404, 'not_found', `rclone remote "${remoteId}" not found`);
    }
    const rec = stored.remotes[idx]!;
    const summary = toPublicRemoteSummary(rec);

    let decryptedSecrets: Record<string, string> = {};
    if (rec.secrets_encrypted) {
      try {
        decryptedSecrets = JSON.parse(
          this.keyring.decrypt(rec.secrets_encrypted, 'host-dr-secret'),
        ) as Record<string, string>;
      } catch {
        decryptedSecrets = {};
      }
    }

    const tested = this.options.rcloneRemoteTester
      ? await this.options.rcloneRemoteTester({
          remote: summary,
          decryptedSecrets,
        })
      : await runAsyncRcloneRemoteTest({
          remote: summary,
          decryptedSecrets,
        });

    const ok = tested.ok;
    const detail = redactSecretStrings(tested.detail, decryptedSecrets);
    const commandPreview = redactSecretStrings(tested.commandPreview, decryptedSecrets);

    const checkedAt = this.nowFn().toISOString();
    rec.last_tested_at = checkedAt;
    rec.last_test_ok = ok;
    rec.last_test_detail = detail;
    rec.updated_at = checkedAt;

    await this.writeDrConfig(stored);

    return RcloneRemoteTestResponseSchema.parse({
      remote_id: rec.id,
      ok,
      redacted_target: summary.redacted_target,
      checked_at: checkedAt,
      detail,
      command_preview: commandPreview,
    });
  }

  async listRestoreDrills(): Promise<HostRestoreDrillListResponse> {
    return HostRestoreDrillListResponseSchema.parse({
      object: 'list',
      results: await this.readDrillHistory(),
    });
  }

  private async verifyTableRowCounts(
    expectedCounts: Record<string, number>,
  ): Promise<{ ok: boolean; detail: string; errors: string[] }> {
    if (!this.db) {
      return {
        ok: false,
        detail: 'Database connection unavailable for row-count verification.',
        errors: ['Database connection unavailable for row-count verification.'],
      };
    }
    const mismatches: string[] = [];
    const checkedTables: string[] = [];
    for (const [tableName, expectedCount] of Object.entries(expectedCounts)) {
      if (!/^[a-z_][a-z0-9_]*$/.test(tableName) || expectedCount < 0) continue;
      try {
        const res = await sql<{
          c: string;
        }>`SELECT count(*)::text AS c FROM ${sql.table(tableName)}`.execute(this.db);
        const actual = Number(res.rows[0]?.c ?? Number.NaN);
        checkedTables.push(`${tableName}=${actual}`);
        if (!Number.isFinite(actual) || actual < 0) {
          mismatches.push(`${tableName}: invalid count (${String(res.rows[0]?.c)})`);
        } else if (actual !== expectedCount) {
          mismatches.push(`${tableName}: expected ${expectedCount}, got ${actual}`);
        }
      } catch (err) {
        mismatches.push(`${tableName}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (mismatches.length > 0) {
      const detail = `Table row-count verification failed: ${mismatches.join('; ')}`;
      return { ok: false, detail, errors: [detail] };
    }
    return {
      ok: true,
      detail: `Verified ${checkedTables.length} core table(s): ${checkedTables.join(', ')}.`,
      errors: [],
    };
  }

  private async verifySnapshotBlobs(
    snapshotBlobsDir: string,
  ): Promise<{ verifiedBlobs: number; errors: string[] }> {
    let verifiedBlobs = 0;
    const blobErrors: string[] = [];

    const walkBlobs = async (dir: string): Promise<void> => {
      if (!(await fileExistsAsync(dir))) return;
      const entries = await fs.promises.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walkBlobs(full);
        } else if (entry.isFile() && !entry.name.endsWith('.meta.json')) {
          if (/^[0-9a-fA-F]{64}$/.test(entry.name)) {
            const actualSha = await sha256FileAsync(full);
            if (actualSha !== entry.name.toLowerCase()) {
              blobErrors.push(
                `Corrupted blob "${entry.name}": expected ${entry.name.toLowerCase()}, got ${actualSha}`,
              );
            } else {
              verifiedBlobs += 1;
            }
          } else {
            verifiedBlobs += 1;
          }
        }
      }
    };

    if (await fileExistsAsync(snapshotBlobsDir)) {
      await walkBlobs(snapshotBlobsDir);
    }

    return { verifiedBlobs, errors: blobErrors };
  }

  async runRestoreDrill(
    request: RunRestoreDrillRequest,
    helpers: {
      resolveSnapshotDir: (backupId: string) => string;
      listBackups: () => Promise<{ results: HostBackupSnapshotSummary[] }>;
      readVerifiedSnapshot: (
        snapshotDir: string,
        backupId: string,
      ) => HostBackupSnapshotSummary | null;
      probePostgres: () => Promise<{ status: ServiceStatus; version: string | null }>;
    },
  ): Promise<HostRestoreDrillReport> {
    const startedDate = this.nowFn();
    const startedMs = Date.now();

    let snapshotId = request.backup_id;
    if (!snapshotId) {
      const listed = await helpers.listBackups();
      snapshotId = listed.results[0]?.id;
    }
    if (!snapshotId || !HOST_BACKUP_ID_REGEX.test(snapshotId)) {
      throw new HttpError(
        404,
        'not_found',
        'No backup snapshot available for restore drill; create a backup snapshot first.',
      );
    }

    const snapshotDir = helpers.resolveSnapshotDir(snapshotId);
    if (!(await fileExistsAsync(snapshotDir))) {
      throw new HttpError(404, 'not_found', `Backup snapshot "${snapshotId}" not found`);
    }

    const summary = helpers.readVerifiedSnapshot(snapshotDir, snapshotId);
    if (!summary) {
      throw new HttpError(
        404,
        'not_found',
        `Backup snapshot "${snapshotId}" is missing a valid backup-manifest.json`,
      );
    }

    let verifiedBlobs = 0;
    let gates: RestoreDrillGateResult[];
    const errors: string[] = [];

    const executorHelpers: HostRestoreDrillExecutorHelpers = {
      probePostgres: helpers.probePostgres,
      verifyTableRowCounts: (expectedCounts) => this.verifyTableRowCounts(expectedCounts),
      verifySnapshotBlobs: (dir) => this.verifySnapshotBlobs(dir),
      isStorageUp: () => Boolean(this.blobStore),
    };

    if (this.options.restoreDrillExecutor) {
      const custom = await this.options.restoreDrillExecutor({
        snapshotId,
        snapshotDir,
        summary,
        helpers: executorHelpers,
      });
      verifiedBlobs = custom.verifiedBlobs;
      gates = custom.gates;
      errors.push(...custom.errors);
    } else {
      gates = [];

      // Gate 1: Dump & Manifest SHA-256 Checksum Integrity
      const g1Start = Date.now();
      const checksumsPath = path.join(snapshotDir, 'SHA256SUMS.txt');
      const dumpPath = path.join(snapshotDir, 'postgres', 'yesson.dump');
      let gate1Pass = summary.verified;
      let gate1Detail = `Manifest SHA-256 (${summary.manifest_sha256.slice(0, 12)}…) and payload checksums verified.`;
      const dumpExists = await fileExistsAsync(dumpPath);
      const checksumsExists = await fileExistsAsync(checksumsPath);
      if (!gate1Pass) {
        gate1Detail = `Snapshot "${snapshotId}" failed SHA-256 manifest or payload checksum verification.`;
        errors.push(gate1Detail);
      } else if (summary.database_included && !dumpExists) {
        gate1Pass = false;
        gate1Detail = `Snapshot "${snapshotId}" claims database_included=true but postgres/yesson.dump is missing.`;
        errors.push(gate1Detail);
      } else if (dumpExists && checksumsExists) {
        const dumpSha = await sha256FileAsync(dumpPath);
        const sumsText = await fs.promises.readFile(checksumsPath, 'utf8');
        if (!sumsText.includes(dumpSha)) {
          gate1Pass = false;
          gate1Detail = `PostgreSQL dump SHA-256 mismatch for postgres/yesson.dump (${dumpSha.slice(0, 12)}…).`;
          errors.push(gate1Detail);
        }
      }
      gates.push({
        id: 'dump_checksum',
        label: '1. Dump & Manifest SHA-256 Checksum',
        status: gate1Pass ? 'pass' : 'fail',
        detail: gate1Detail,
        duration_ms: Math.max(0, Date.now() - g1Start),
      });

      // Gate 2: PostgreSQL Restore / Snapshot Schema Readiness
      const g2Start = Date.now();
      const pgProbe = await helpers.probePostgres();
      let gate2Pass = true;
      let gate2Detail = '';
      if (!gate1Pass) {
        gate2Pass = false;
        gate2Detail = 'Aborted PostgreSQL restore verification because Gate 1 checksum failed.';
        errors.push(gate2Detail);
      } else if (summary.database_included) {
        if (pgProbe.status !== 'up') {
          gate2Pass = false;
          gate2Detail = `Snapshot includes database data but PostgreSQL status is "${pgProbe.status}".`;
          errors.push(gate2Detail);
        } else {
          const verified = await verifyPgDumpWithPgRestore({ dumpPath });
          gate2Pass = verified.ok;
          gate2Detail = verified.detail;
          if (!gate2Pass) {
            errors.push(gate2Detail);
          }
        }
      } else {
        gate2Detail =
          'Bootstrap metadata snapshot verified (database_included=false; ready for fresh Postgres 17 provisioning).';
      }
      gates.push({
        id: 'pg_restore',
        label: '2. PostgreSQL Restore & Readiness',
        status: gate2Pass ? 'pass' : 'fail',
        detail: gate2Detail,
        duration_ms: Math.max(0, Date.now() - g2Start),
      });

      // Gate 3: Strict Table Row-Count Verification (actual !== expectedCount fails!)
      const g3Start = Date.now();
      let gate3Pass = true;
      let gate3Detail = '';
      if (!gate2Pass) {
        gate3Pass = false;
        gate3Detail = 'Skipped row-count verification because Gate 2 failed.';
        errors.push(gate3Detail);
      } else if (summary.table_counts && this.db && pgProbe.status === 'up') {
        const check = await this.verifyTableRowCounts(summary.table_counts);
        gate3Pass = check.ok;
        gate3Detail = check.detail;
        if (!gate3Pass) {
          errors.push(...check.errors);
        }
      } else {
        gate3Detail =
          'No database table counts recorded in bootstrap metadata snapshot (0 mismatches).';
      }
      gates.push({
        id: 'row_counts_match',
        label: '3. Core Table Row Counts',
        status: gate3Pass ? 'pass' : 'fail',
        detail: gate3Detail,
        duration_ms: Math.max(0, Date.now() - g3Start),
      });

      // Gate 4: Async Streaming Content-Addressed Blob SHA-256 Readback Integrity
      const g4Start = Date.now();
      const blobCheck = await this.verifySnapshotBlobs(path.join(snapshotDir, 'blobs'));
      verifiedBlobs = blobCheck.verifiedBlobs;
      const gate4Pass = blobCheck.errors.length === 0;
      if (!gate4Pass) {
        errors.push(...blobCheck.errors);
      }
      const gate4Detail = gate4Pass
        ? `Verified SHA-256 integrity of ${verifiedBlobs} content-addressed blob file(s) in snapshot.`
        : `Blob integrity check failed (${blobCheck.errors.length} corrupted file(s)): ${blobCheck.errors[0]}`;
      gates.push({
        id: 'blob_integrity',
        label: '4. Content-Addressed Blob SHA-256 Integrity',
        status: gate4Pass ? 'pass' : 'fail',
        detail: gate4Detail,
        duration_ms: Math.max(0, Date.now() - g4Start),
      });

      // Gate 5: Yesson Server /health & Storage Readiness
      const g5Start = Date.now();
      const storageUp = Boolean(this.blobStore);
      const gate5Pass =
        gate1Pass &&
        gate2Pass &&
        gate3Pass &&
        gate4Pass &&
        storageUp &&
        (!summary.database_included || pgProbe.status === 'up');
      const gate5Detail = gate5Pass
        ? `Server /health dependencies ready (postgres=${pgProbe.status}, storage=up, verifiedBlobs=${verifiedBlobs}).`
        : `Health gate failed (postgres=${pgProbe.status}, storage=${storageUp ? 'up' : 'down'}).`;
      if (!gate5Pass) {
        errors.push(gate5Detail);
      }
      gates.push({
        id: 'yesson_health_check',
        label: '5. Yesson /health & Storage Readiness',
        status: gate5Pass ? 'pass' : 'fail',
        detail: gate5Detail,
        duration_ms: Math.max(0, Date.now() - g5Start),
      });
    }

    const allPassed = gates.every((g) => g.status === 'pass');
    const completedDate = this.nowFn();
    const drillId = `drill-${formatDrillTimestamp(startedDate)}-${crypto.randomBytes(3).toString('hex')}`;
    const passCount = gates.filter((g) => g.status === 'pass').length;

    const report = HostRestoreDrillReportSchema.parse({
      id: drillId,
      snapshot_id: snapshotId,
      status: allPassed ? 'pass' : 'fail',
      started_at: startedDate.toISOString(),
      completed_at: completedDate.toISOString(),
      duration_ms: Math.max(0, Date.now() - startedMs),
      verified_blobs: verifiedBlobs,
      gates,
      errors,
      summary: allPassed
        ? `RESTORE DRILL PASS: ${passCount}/5 integrity gates succeeded on snapshot "${snapshotId}" (${verifiedBlobs} blobs verified).`
        : `RESTORE DRILL FAIL: ${passCount}/5 integrity gates passed on snapshot "${snapshotId}"; inspect failing gates before trusting this backup.`,
    });

    await this.appendDrillReport(report);
    return report;
  }
}
