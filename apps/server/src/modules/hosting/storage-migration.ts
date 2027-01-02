import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  HOST_ENTITY_ID_REGEX,
  HostStorageActiveConfigSchema,
  StorageCutoverResponseSchema,
  StorageMigrationJobSchema,
  StorageMigrationListResponseSchema,
  type HostStorageActiveConfig,
  type StartStorageMigrationRequest,
  type StorageCutoverRequest,
  type StorageCutoverResponse,
  type StorageDriver,
  type StorageMigrationEvent,
  type StorageMigrationFailure,
  type StorageMigrationJob,
  type StorageMigrationListResponse,
  type StorageTargetConfig,
} from '@yesson/contracts';
import { createBlobStore, migrateBlobs, redactBlobStoreUri, type BlobStore } from '@yesson/storage';
import type { ServerConfig } from '../../config.js';
import { HttpError } from '../blocks/errors.js';
import type { CryptoKeyring } from '../security/crypto-keyring.js';

export const ACTIVE_STORAGE_CONFIG_FILENAME = 'host-storage-config.json';
const MAX_STORED_JOBS = 40;
const MAX_RECENT_EVENTS = 50;

interface StoredActiveStorageFile {
  driver: StorageDriver;
  redacted_uri: string;
  has_secrets: boolean;
  updated_at: string;
  cutover_from_job_id: string | null;
  env_snippet_redacted: string;
  target_public: Record<string, unknown>;
  secrets_encrypted: string | null;
}

interface InternalMigrationRecord {
  job: StorageMigrationJob;
  destinationTarget: StorageTargetConfig;
  sourceTarget: StorageTargetConfig;
  processedKeys: Set<string>;
}

export type HostStorageBlobStoreFactory = (target: StorageTargetConfig) => BlobStore;

export interface HostStorageMigrationManagerOptions {
  storageConfigPath?: string | undefined;
  blobStoreFactory?: HostStorageBlobStoreFactory | undefined;
  now?: (() => Date) | undefined;
}

function formatJobTimestamp(date: Date): string {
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

export function buildRedactedStorageUri(target: StorageTargetConfig): string {
  if (target.driver === 'local-fs') {
    return `local-fs://${path.resolve(target.root_dir)}`;
  }
  if (target.driver === 's3') {
    const params = new URLSearchParams();
    if (target.endpoint) params.set('endpoint', target.endpoint);
    params.set('region', target.region || 'us-east-1');
    params.set('forcePathStyle', String(target.force_path_style ?? true));
    if (target.access_key_id) params.set('accessKeyId', '***');
    if (target.secret_access_key) params.set('secretAccessKey', '***');
    return redactBlobStoreUri(`s3://${encodeURIComponent(target.bucket)}?${params.toString()}`);
  }
  const params = new URLSearchParams();
  if (target.api_base_url) params.set('apiBaseUrl', target.api_base_url);
  if (target.upload_base_url) params.set('uploadBaseUrl', target.upload_base_url);
  if (target.oauth_client_id) params.set('clientId', target.oauth_client_id);
  if (target.oauth_client_secret) params.set('clientSecret', '***');
  if (target.oauth_refresh_token) params.set('refreshToken', '***');
  if (target.access_token) params.set('accessToken', '***');
  const qs = params.toString();
  return redactBlobStoreUri(
    `gdrive://${encodeURIComponent(target.folder_id)}${qs ? `?${qs}` : ''}`,
  );
}

export function buildRedactedStorageEnvSnippet(target: StorageTargetConfig): string {
  if (target.driver === 'local-fs') {
    return [
      'BLOB_STORE_DRIVER=local-fs',
      `BLOB_STORE_LOCAL_DIR=${path.resolve(target.root_dir)}`,
    ].join('\n');
  }
  if (target.driver === 's3') {
    const lines = [
      'BLOB_STORE_DRIVER=s3',
      `BLOB_STORE_S3_BUCKET=${target.bucket}`,
      `BLOB_STORE_S3_REGION=${target.region || 'us-east-1'}`,
      `BLOB_STORE_S3_FORCE_PATH_STYLE=${String(target.force_path_style ?? true)}`,
    ];
    if (target.endpoint) {
      lines.push(`BLOB_STORE_S3_ENDPOINT=${target.endpoint}`);
    }
    if (target.access_key_id) {
      lines.push('BLOB_STORE_S3_ACCESS_KEY_ID=[REDACTED]');
    }
    if (target.secret_access_key) {
      lines.push('BLOB_STORE_S3_SECRET_ACCESS_KEY=[REDACTED]');
    }
    return lines.join('\n');
  }
  const lines = ['BLOB_STORE_DRIVER=gdrive', `BLOB_STORE_GDRIVE_FOLDER_ID=${target.folder_id}`];
  if (target.oauth_client_id) {
    lines.push(`BLOB_STORE_GDRIVE_CLIENT_ID=${target.oauth_client_id}`);
  }
  if (target.oauth_client_secret) {
    lines.push('BLOB_STORE_GDRIVE_CLIENT_SECRET=[REDACTED]');
  }
  if (target.oauth_refresh_token) {
    lines.push('BLOB_STORE_GDRIVE_REFRESH_TOKEN=[REDACTED]');
  }
  if (target.oauth_token_url) {
    lines.push(`BLOB_STORE_GDRIVE_TOKEN_URL=${target.oauth_token_url}`);
  }
  if (target.api_base_url) {
    lines.push(`BLOB_STORE_GDRIVE_API_BASE_URL=${target.api_base_url}`);
  }
  if (target.upload_base_url) {
    lines.push(`BLOB_STORE_GDRIVE_UPLOAD_BASE_URL=${target.upload_base_url}`);
  }
  if (target.access_token) {
    lines.push('BLOB_STORE_GDRIVE_ACCESS_TOKEN=[REDACTED]');
  }
  return lines.join('\n');
}

function extractTargetSecrets(target: StorageTargetConfig): Record<string, string> {
  if (target.driver === 's3') {
    const secrets: Record<string, string> = {};
    if (target.access_key_id) secrets['access_key_id'] = target.access_key_id;
    if (target.secret_access_key) secrets['secret_access_key'] = target.secret_access_key;
    return secrets;
  }
  if (target.driver === 'gdrive') {
    const secrets: Record<string, string> = {};
    if (target.access_token) secrets['access_token'] = target.access_token;
    if (target.oauth_client_secret) secrets['oauth_client_secret'] = target.oauth_client_secret;
    if (target.oauth_refresh_token) secrets['oauth_refresh_token'] = target.oauth_refresh_token;
    return secrets;
  }
  return {};
}

function stripTargetSecrets(target: StorageTargetConfig): Record<string, unknown> {
  if (target.driver === 'local-fs') {
    return { driver: 'local-fs', root_dir: path.resolve(target.root_dir) };
  }
  if (target.driver === 's3') {
    return {
      driver: 's3',
      bucket: target.bucket,
      region: target.region || 'us-east-1',
      ...(target.endpoint ? { endpoint: target.endpoint } : {}),
      force_path_style: target.force_path_style ?? true,
    };
  }
  return {
    driver: 'gdrive',
    folder_id: target.folder_id,
    ...(target.oauth_client_id ? { oauth_client_id: target.oauth_client_id } : {}),
    ...(target.oauth_token_url ? { oauth_token_url: target.oauth_token_url } : {}),
    ...(target.api_base_url ? { api_base_url: target.api_base_url } : {}),
    ...(target.upload_base_url ? { upload_base_url: target.upload_base_url } : {}),
  };
}

function sanitizeErrorMessage(raw: string, targets: readonly StorageTargetConfig[]): string {
  let out = raw;
  for (const target of targets) {
    const secrets = extractTargetSecrets(target);
    for (const secretVal of Object.values(secrets)) {
      if (secretVal && secretVal.length >= 4) {
        out = out.split(secretVal).join('[REDACTED]');
      }
    }
  }
  return out;
}

function evaluateCutoverEligibility(job: {
  status: 'running' | 'completed' | 'failed';
  dry_run: boolean;
  verify: boolean;
  failed: number;
  verified: number;
  total_scanned: number;
}): { eligible: boolean; reason: string | null } {
  if (job.status === 'running') {
    return { eligible: false, reason: 'Migration is still running.' };
  }
  if (job.dry_run) {
    return {
      eligible: false,
      reason:
        'Dry-run scan cannot be used for driver cutover; run a live --verify migration first.',
    };
  }
  if (!job.verify) {
    return {
      eligible: false,
      reason: 'Mandatory SHA-256 readback verification (--verify) is required before cutover.',
    };
  }
  if (job.failed > 0 || job.status === 'failed') {
    return {
      eligible: false,
      reason: `Cutover locked: ${job.failed} blob(s) failed transfer or SHA-256 readback verification.`,
    };
  }
  if (job.verified < job.total_scanned) {
    return {
      eligible: false,
      reason: `Cutover locked: only ${job.verified}/${job.total_scanned} blobs completed SHA-256 readback verification.`,
    };
  }
  return { eligible: true, reason: null };
}

export class HostStorageMigrationManager {
  private readonly storageConfigPath: string;
  private readonly nowFn: () => Date;
  private readonly jobs = new Map<string, InternalMigrationRecord>();
  private readonly jobOrder: string[] = [];
  private activeTarget: StorageTargetConfig;
  private activeSummary: HostStorageActiveConfig;

  constructor(
    private readonly config: ServerConfig,
    private readonly keyring: CryptoKeyring,
    private readonly activeBlobStore: BlobStore | null,
    private readonly options: HostStorageMigrationManagerOptions = {},
  ) {
    this.storageConfigPath = path.resolve(
      options.storageConfigPath ?? path.join(config.localDataDir, ACTIVE_STORAGE_CONFIG_FILENAME),
    );
    this.nowFn = options.now ?? (() => new Date());

    const persisted = this.loadPersistedActiveConfig();
    if (persisted) {
      this.activeTarget = persisted.target;
      this.activeSummary = persisted.summary;
    } else {
      this.activeTarget = this.buildDefaultTargetFromServerConfig();
      const secrets = extractTargetSecrets(this.activeTarget);
      this.activeSummary = HostStorageActiveConfigSchema.parse({
        driver: this.activeTarget.driver,
        redacted_uri: buildRedactedStorageUri(this.activeTarget),
        has_secrets: Object.keys(secrets).length > 0,
        updated_at: null,
        cutover_from_job_id: null,
        env_snippet_redacted: buildRedactedStorageEnvSnippet(this.activeTarget),
      });
    }
  }

  private buildDefaultTargetFromServerConfig(): StorageTargetConfig {
    if (this.config.storageDriver === 's3') {
      return {
        driver: 's3',
        bucket: this.config.blobStoreS3Bucket,
        region: this.config.blobStoreS3Region,
        force_path_style: this.config.blobStoreS3ForcePathStyle,
        ...(this.config.blobStoreS3Endpoint ? { endpoint: this.config.blobStoreS3Endpoint } : {}),
        ...(this.config.blobStoreS3AccessKeyId
          ? { access_key_id: this.config.blobStoreS3AccessKeyId }
          : {}),
        ...(this.config.blobStoreS3SecretAccessKey
          ? { secret_access_key: this.config.blobStoreS3SecretAccessKey }
          : {}),
      };
    }
    if (this.config.storageDriver === 'gdrive') {
      return {
        driver: 'gdrive',
        folder_id: this.config.blobStoreGdriveFolderId,
        ...(this.config.blobStoreGdriveAccessToken
          ? { access_token: this.config.blobStoreGdriveAccessToken }
          : {}),
        ...(this.config.blobStoreGdriveClientId
          ? { oauth_client_id: this.config.blobStoreGdriveClientId }
          : {}),
        ...(this.config.blobStoreGdriveClientSecret
          ? { oauth_client_secret: this.config.blobStoreGdriveClientSecret }
          : {}),
        ...(this.config.blobStoreGdriveRefreshToken
          ? { oauth_refresh_token: this.config.blobStoreGdriveRefreshToken }
          : {}),
        ...(this.config.blobStoreGdriveTokenUrl
          ? { oauth_token_url: this.config.blobStoreGdriveTokenUrl }
          : {}),
        ...(this.config.blobStoreGdriveApiBaseUrl
          ? { api_base_url: this.config.blobStoreGdriveApiBaseUrl }
          : {}),
        ...(this.config.blobStoreGdriveUploadBaseUrl
          ? { upload_base_url: this.config.blobStoreGdriveUploadBaseUrl }
          : {}),
      };
    }
    return {
      driver: 'local-fs',
      root_dir: this.config.blobStoreLocalDir,
    };
  }

  private loadPersistedActiveConfig(): {
    target: StorageTargetConfig;
    summary: HostStorageActiveConfig;
  } | null {
    if (!fs.existsSync(this.storageConfigPath)) {
      return null;
    }
    try {
      const raw = JSON.parse(
        fs.readFileSync(this.storageConfigPath, 'utf8'),
      ) as Partial<StoredActiveStorageFile>;
      if (
        (raw.driver !== 'local-fs' && raw.driver !== 's3' && raw.driver !== 'gdrive') ||
        typeof raw.redacted_uri !== 'string' ||
        typeof raw.env_snippet_redacted !== 'string'
      ) {
        return null;
      }

      let decryptedSecrets: Record<string, string> = {};
      if (typeof raw.secrets_encrypted === 'string' && raw.secrets_encrypted.length > 0) {
        try {
          decryptedSecrets = JSON.parse(
            this.keyring.decrypt(raw.secrets_encrypted, 'host-storage-secret'),
          ) as Record<string, string>;
        } catch {
          decryptedSecrets = {};
        }
      }

      const pub = (raw.target_public ?? {}) as Record<string, unknown>;
      let target: StorageTargetConfig;
      if (raw.driver === 'local-fs') {
        target = {
          driver: 'local-fs',
          root_dir:
            typeof pub['root_dir'] === 'string' ? pub['root_dir'] : this.config.blobStoreLocalDir,
        };
      } else if (raw.driver === 's3') {
        target = {
          driver: 's3',
          bucket: typeof pub['bucket'] === 'string' ? pub['bucket'] : this.config.blobStoreS3Bucket,
          region: typeof pub['region'] === 'string' ? pub['region'] : this.config.blobStoreS3Region,
          force_path_style:
            typeof pub['force_path_style'] === 'boolean' ? pub['force_path_style'] : true,
          ...(typeof pub['endpoint'] === 'string' ? { endpoint: pub['endpoint'] } : {}),
          ...(decryptedSecrets['access_key_id']
            ? { access_key_id: decryptedSecrets['access_key_id'] }
            : {}),
          ...(decryptedSecrets['secret_access_key']
            ? { secret_access_key: decryptedSecrets['secret_access_key'] }
            : {}),
        };
      } else {
        target = {
          driver: 'gdrive',
          folder_id:
            typeof pub['folder_id'] === 'string'
              ? pub['folder_id']
              : this.config.blobStoreGdriveFolderId,
          ...(typeof pub['oauth_client_id'] === 'string'
            ? { oauth_client_id: pub['oauth_client_id'] }
            : {}),
          ...(typeof pub['oauth_token_url'] === 'string'
            ? { oauth_token_url: pub['oauth_token_url'] }
            : {}),
          ...(typeof pub['api_base_url'] === 'string' ? { api_base_url: pub['api_base_url'] } : {}),
          ...(typeof pub['upload_base_url'] === 'string'
            ? { upload_base_url: pub['upload_base_url'] }
            : {}),
          ...(decryptedSecrets['access_token']
            ? { access_token: decryptedSecrets['access_token'] }
            : {}),
          ...(decryptedSecrets['oauth_client_secret']
            ? { oauth_client_secret: decryptedSecrets['oauth_client_secret'] }
            : {}),
          ...(decryptedSecrets['oauth_refresh_token']
            ? { oauth_refresh_token: decryptedSecrets['oauth_refresh_token'] }
            : {}),
        };
      }

      const summary = HostStorageActiveConfigSchema.parse({
        driver: raw.driver,
        redacted_uri: raw.redacted_uri,
        has_secrets: Boolean(raw.has_secrets),
        updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : null,
        cutover_from_job_id:
          typeof raw.cutover_from_job_id === 'string' ? raw.cutover_from_job_id : null,
        env_snippet_redacted: raw.env_snippet_redacted,
      });

      return { target, summary };
    } catch {
      return null;
    }
  }

  private async persistActiveConfig(
    target: StorageTargetConfig,
    summary: HostStorageActiveConfig,
  ): Promise<void> {
    const secrets = extractTargetSecrets(target);
    const hasSecrets = Object.keys(secrets).length > 0;
    const secretsEncrypted = hasSecrets
      ? this.keyring.encrypt(JSON.stringify(secrets), 'host-storage-secret')
      : null;

    const payload: StoredActiveStorageFile = {
      driver: summary.driver,
      redacted_uri: summary.redacted_uri,
      has_secrets: hasSecrets,
      updated_at: summary.updated_at ?? this.nowFn().toISOString(),
      cutover_from_job_id: summary.cutover_from_job_id,
      env_snippet_redacted: summary.env_snippet_redacted,
      target_public: stripTargetSecrets(target),
      secrets_encrypted: secretsEncrypted,
    };

    await fs.promises.mkdir(path.dirname(this.storageConfigPath), {
      recursive: true,
      mode: 0o700,
    });
    const tmpPath = `${this.storageConfigPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    await fs.promises.writeFile(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.promises.rename(tmpPath, this.storageConfigPath);
  }

  getActiveStorageConfig(): HostStorageActiveConfig {
    return this.activeSummary;
  }

  getActiveStorageDriver(): StorageDriver {
    return this.activeSummary.driver;
  }

  private instantiateBlobStore(target: StorageTargetConfig, useActiveIfSame: boolean): BlobStore {
    if (this.options.blobStoreFactory) {
      return this.options.blobStoreFactory(target);
    }
    if (
      useActiveIfSame &&
      this.activeBlobStore &&
      buildRedactedStorageUri(target) === buildRedactedStorageUri(this.activeTarget) &&
      target.driver === this.activeTarget.driver
    ) {
      return this.activeBlobStore;
    }
    if (target.driver === 'local-fs') {
      return createBlobStore({
        driver: 'local-fs',
        rootDir: path.resolve(target.root_dir),
      });
    }
    if (target.driver === 's3') {
      return createBlobStore({
        driver: 's3',
        bucket: target.bucket,
        region: target.region || 'us-east-1',
        forcePathStyle: target.force_path_style ?? true,
        ...(target.endpoint ? { endpoint: target.endpoint } : {}),
        ...(target.access_key_id ? { accessKeyId: target.access_key_id } : {}),
        ...(target.secret_access_key ? { secretAccessKey: target.secret_access_key } : {}),
      });
    }
    return createBlobStore({
      driver: 'gdrive',
      folderId: target.folder_id,
      ...(target.access_token ? { accessToken: target.access_token } : {}),
      ...(target.oauth_client_id && target.oauth_client_secret && target.oauth_refresh_token
        ? {
            oauth: {
              clientId: target.oauth_client_id,
              clientSecret: target.oauth_client_secret,
              refreshToken: target.oauth_refresh_token,
              ...(target.oauth_token_url ? { tokenUrl: target.oauth_token_url } : {}),
            },
          }
        : {}),
      ...(target.api_base_url ? { apiBaseUrl: target.api_base_url } : {}),
      ...(target.upload_base_url ? { uploadBaseUrl: target.upload_base_url } : {}),
    });
  }

  private cloneJob(job: StorageMigrationJob): StorageMigrationJob {
    return StorageMigrationJobSchema.parse({
      ...job,
      failures: job.failures.map((f) => ({ ...f })),
      recent_events: job.recent_events.map((e) => ({ ...e })),
    });
  }

  listMigrations(): StorageMigrationListResponse {
    const results: StorageMigrationJob[] = [];
    for (let i = this.jobOrder.length - 1; i >= 0; i -= 1) {
      const id = this.jobOrder[i];
      if (!id) continue;
      const rec = this.jobs.get(id);
      if (rec) {
        results.push(this.cloneJob(rec.job));
      }
    }
    return StorageMigrationListResponseSchema.parse({
      object: 'list',
      active_storage: this.activeSummary,
      results,
    });
  }

  getMigrationJob(jobId: string): StorageMigrationJob {
    if (!HOST_ENTITY_ID_REGEX.test(jobId)) {
      throw new HttpError(400, 'validation_error', `Invalid migration job id "${jobId}"`);
    }
    const rec = this.jobs.get(jobId);
    if (!rec) {
      throw new HttpError(404, 'not_found', `Storage migration job "${jobId}" not found`);
    }
    return this.cloneJob(rec.job);
  }

  async startMigration(request: StartStorageMigrationRequest): Promise<StorageMigrationJob> {
    if (!request.dry_run && !request.verify) {
      throw new HttpError(
        400,
        'validation_error',
        'Mandatory SHA-256 readback verification (verify: true) is required for live storage migrations',
      );
    }

    const sourceTarget = request.source ?? this.activeTarget;
    const destinationTarget = request.destination;
    const sourceUriRedacted = buildRedactedStorageUri(sourceTarget);
    const destinationUriRedacted = buildRedactedStorageUri(destinationTarget);

    if (sourceUriRedacted === destinationUriRedacted) {
      throw new HttpError(
        400,
        'validation_error',
        'Destination storage target must differ from the source storage target',
      );
    }

    const now = this.nowFn();
    const jobId = `mig-${formatJobTimestamp(now)}-${crypto.randomBytes(3).toString('hex')}`;
    const initialJob: StorageMigrationJob = {
      id: jobId,
      status: 'running',
      source_driver: sourceTarget.driver,
      destination_driver: destinationTarget.driver,
      source_uri_redacted: sourceUriRedacted,
      destination_uri_redacted: destinationUriRedacted,
      prefix: request.prefix,
      dry_run: request.dry_run,
      verify: request.verify,
      total_scanned: 0,
      processed_count: 0,
      migrated: 0,
      skipped: 0,
      verified: 0,
      failed: 0,
      bytes_transferred: 0,
      percent: 0,
      duration_ms: 0,
      started_at: now.toISOString(),
      completed_at: null,
      cutover_eligible: false,
      cutover_block_reason: 'Migration is still running.',
      failures: [],
      recent_events: [],
    };

    const record: InternalMigrationRecord = {
      job: initialJob,
      sourceTarget,
      destinationTarget,
      processedKeys: new Set<string>(),
    };
    this.jobs.set(jobId, record);
    this.jobOrder.push(jobId);
    while (this.jobOrder.length > MAX_STORED_JOBS) {
      const oldest = this.jobOrder.shift();
      if (oldest) this.jobs.delete(oldest);
    }

    const executePromise = this.executeMigrationJob(record, request);
    if (request.async) {
      void executePromise;
      return this.cloneJob(record.job);
    }

    await executePromise;
    return this.cloneJob(record.job);
  }

  private async executeMigrationJob(
    record: InternalMigrationRecord,
    request: StartStorageMigrationRequest,
  ): Promise<void> {
    const startedMs = Date.now();
    const job = record.job;
    const targets = [record.sourceTarget, record.destinationTarget] as const;

    try {
      const fromStore = this.instantiateBlobStore(record.sourceTarget, !request.source);
      const toStore = this.instantiateBlobStore(record.destinationTarget, false);

      const result = await migrateBlobs({
        from: fromStore,
        to: toStore,
        prefix: request.prefix,
        dryRun: request.dry_run,
        verify: request.verify,
        concurrency: request.concurrency,
        onScanComplete: ({ totalKeys }) => {
          job.total_scanned = totalKeys;
          if (totalKeys === 0) {
            job.percent = 100;
          }
        },
        onProgress: (ev) => {
          const safeErr = ev.error ? sanitizeErrorMessage(ev.error, targets) : undefined;
          if (ev.action === 'migrated') {
            job.migrated += 1;
            job.bytes_transferred += ev.bytes ?? 0;
            record.processedKeys.add(ev.key);
          } else if (ev.action === 'skipped') {
            job.skipped += 1;
            record.processedKeys.add(ev.key);
          } else if (ev.action === 'verified') {
            job.verified += 1;
            record.processedKeys.add(ev.key);
          } else if (ev.action === 'failed') {
            job.failed += 1;
            record.processedKeys.add(ev.key);
            job.failures.push({
              key: ev.key,
              error: safeErr ?? 'Unknown blob transfer error',
            });
          }

          job.processed_count = record.processedKeys.size;
          job.percent =
            job.total_scanned > 0
              ? Math.min(100, Math.round((job.processed_count / job.total_scanned) * 100))
              : 100;
          job.duration_ms = Math.max(0, Date.now() - startedMs);

          const eventEntry: StorageMigrationEvent = {
            key: ev.key,
            action: ev.action,
            ...(ev.bytes !== undefined ? { bytes: ev.bytes } : {}),
            ...(safeErr !== undefined ? { error: safeErr } : {}),
            timestamp: this.nowFn().toISOString(),
          };
          job.recent_events.push(eventEntry);
          if (job.recent_events.length > MAX_RECENT_EVENTS) {
            job.recent_events.shift();
          }
        },
      });

      const sanitizedFailures: StorageMigrationFailure[] = result.failures.map((f) => ({
        key: f.key,
        error: sanitizeErrorMessage(f.error, targets),
      }));

      job.total_scanned = result.totalScanned;
      job.processed_count = result.totalScanned;
      job.migrated = result.migrated;
      job.skipped = result.skipped;
      job.verified = result.verified;
      job.failed = result.failed;
      job.bytes_transferred = result.bytesTransferred;
      job.percent = 100;
      job.duration_ms = Math.max(0, result.durationMs);
      job.completed_at = this.nowFn().toISOString();
      job.failures = sanitizedFailures;
      job.status = result.failed > 0 ? 'failed' : 'completed';

      const eligibility = evaluateCutoverEligibility(job);
      job.cutover_eligible = eligibility.eligible;
      job.cutover_block_reason = eligibility.reason;
    } catch (err) {
      const message = sanitizeErrorMessage(
        err instanceof Error ? err.message : String(err),
        targets,
      );
      job.status = 'failed';
      job.failed = Math.max(1, job.failed);
      job.percent = 100;
      job.duration_ms = Math.max(0, Date.now() - startedMs);
      job.completed_at = this.nowFn().toISOString();
      job.failures.push({ key: '*', error: message });
      job.cutover_eligible = false;
      job.cutover_block_reason = `Cutover locked: migration aborted (${message}).`;
    }
  }

  /**
   * Hard cutover lock: refuses switching the active BlobStore driver whenever
   * `failed > 0`, `dry_run === true`, `verify !== true`, or fewer than 100% of
   * scanned blobs passed SHA-256 readback verification.
   */
  async cutoverStorageDriver(request: StorageCutoverRequest): Promise<StorageCutoverResponse> {
    const rec = this.jobs.get(request.job_id);
    if (!rec) {
      throw new HttpError(404, 'not_found', `Storage migration job "${request.job_id}" not found`);
    }
    const job = rec.job;

    if (request.confirm_driver !== job.destination_driver) {
      throw new HttpError(
        400,
        'validation_error',
        `confirm_driver ("${request.confirm_driver}") must match job destination_driver ("${job.destination_driver}")`,
      );
    }

    const eligibility = evaluateCutoverEligibility(job);
    if (!eligibility.eligible) {
      throw new HttpError(
        409,
        'conflict',
        eligibility.reason ?? 'Storage driver cutover blocked by verification lock',
        {
          reason: job.failed > 0 ? 'migration_verification_failed' : 'migration_cutover_blocked',
          job_id: job.id,
          failed: job.failed,
          verified: job.verified,
          total_scanned: job.total_scanned,
          dry_run: job.dry_run,
          verify: job.verify,
        },
      );
    }

    const previousDriver = this.activeSummary.driver;
    const nowIso = this.nowFn().toISOString();
    const envSnippetRedacted = buildRedactedStorageEnvSnippet(rec.destinationTarget);
    const secrets = extractTargetSecrets(rec.destinationTarget);

    const nextSummary = HostStorageActiveConfigSchema.parse({
      driver: rec.destinationTarget.driver,
      redacted_uri: buildRedactedStorageUri(rec.destinationTarget),
      has_secrets: Object.keys(secrets).length > 0,
      updated_at: nowIso,
      cutover_from_job_id: job.id,
      env_snippet_redacted: envSnippetRedacted,
    });

    await this.persistActiveConfig(rec.destinationTarget, nextSummary);
    this.activeTarget = rec.destinationTarget;
    this.activeSummary = nextSummary;

    return StorageCutoverResponseSchema.parse({
      switched: true,
      previous_driver: previousDriver,
      active_storage: nextSummary,
      verified_job_id: job.id,
      verified_blob_count: job.verified,
      restart_required: true,
      env_snippet_redacted: envSnippetRedacted,
    });
  }
}
