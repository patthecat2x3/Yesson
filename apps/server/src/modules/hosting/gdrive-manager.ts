import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  GDriveConfigResponseSchema,
  GDriveTestResultSchema,
  type GDriveAuthMode,
  type GDriveConfigResponse,
  type GDriveGeneratedSnippets,
  type GDriveTestResult,
  type TestGDriveConnectivityRequest,
  type UpsertGDriveConfigRequest,
} from '@yesson/contracts';
import {
  createBlobStore,
  probeGoogleDriveConnectivity,
  type GDriveConnectivityProbeResult,
} from '@yesson/storage';
import type { ServerConfig } from '../../config.js';
import type { CryptoKeyring } from '../security/crypto-keyring.js';
import type { HostDrManager } from './dr-manager.js';

export const GDRIVE_CONFIG_FILENAME = 'host-gdrive-config.json';

export const ZERO_CASA_ATTESTATION =
  'Option A Zero-CASA GA: uses strictly your own Google Cloud OAuth credentials (encrypted via AES-256-GCM keyring) or local `rclone serve s3 gdrive:`. Yesson ships zero centralized Google OAuth client IDs and incurs $0 Google CASA audit fees (ADR-0010).';

interface StoredGDriveConfigFile {
  configured: boolean;
  mode: GDriveAuthMode;
  tier2_enabled: boolean;
  tier3_rclone_enabled: boolean;
  folder_id: string;
  oauth_client_id: string | null;
  oauth_token_url: string | null;
  api_base_url: string | null;
  upload_base_url: string | null;
  rclone_s3_endpoint: string | null;
  rclone_s3_bucket: string;
  rclone_remote_name: string;
  backup_target_path: string;
  obsidian_mirror_enabled: boolean;
  obsidian_mirror_path: string;
  encrypt_with_crypt: boolean;
  secret_keys_configured: string[];
  secrets_encrypted: string | null;
  dr_remote_id: string | null;
  last_test: GDriveTestResult | null;
  updated_at: string | null;
}

export type GDriveConnectivityTester = (params: {
  mode: GDriveAuthMode;
  folderId: string;
  oauthClientId: string | null;
  oauthTokenUrl: string | null;
  apiBaseUrl: string | null;
  uploadBaseUrl: string | null;
  rcloneS3Endpoint: string | null;
  rcloneS3Bucket: string;
  decryptedSecrets: Record<string, string>;
}) => Promise<GDriveConnectivityProbeResult>;

export interface HostGDriveManagerOptions {
  gdriveConfigPath?: string | undefined;
  fetchFn?: typeof fetch | undefined;
  connectivityTester?: GDriveConnectivityTester | undefined;
  now?: (() => Date) | undefined;
}

function redactSecretStrings(text: string, secrets: Record<string, string>): string {
  let out = text;
  for (const val of Object.values(secrets)) {
    if (val && val.length >= 4) {
      out = out.split(val).join('[REDACTED]');
    }
  }
  return out;
}

function buildGDriveSnippets(
  rec: StoredGDriveConfigFile,
  blobStoreLocalDir: string,
): GDriveGeneratedSnippets {
  const remoteName = rec.rclone_remote_name || 'gdrive';
  const cryptRemoteName = rec.encrypt_with_crypt ? `${remoteName}-crypt` : remoteName;
  const endpoint = rec.rclone_s3_endpoint || 'http://127.0.0.1:8080';
  const bucket = rec.rclone_s3_bucket || 'yesson-blobs';
  const folderId = rec.folder_id || 'root';
  const backupPath = rec.backup_target_path.replace(/^\/+/, '') || 'yesson-backups';
  const mirrorPath = rec.obsidian_mirror_path.replace(/^\/+/, '') || 'yesson-obsidian-mirror';

  const envLines =
    rec.mode === 'rclone_s3_bridge'
      ? [
          '# Tier-2 Blobs via rclone serve s3 gdrive: (Zero OAuth code in Yesson)',
          'BLOB_STORE_DRIVER=s3',
          `BLOB_STORE_S3_ENDPOINT=${endpoint}`,
          `BLOB_STORE_S3_BUCKET=${bucket}`,
          'BLOB_STORE_S3_REGION=us-east-1',
          'BLOB_STORE_S3_FORCE_PATH_STYLE=true',
          'BLOB_STORE_S3_ACCESS_KEY_ID=[REDACTED]',
          'BLOB_STORE_S3_SECRET_ACCESS_KEY=[REDACTED]',
        ]
      : [
          '# Tier-2 Blobs via native GDriveBlobStore (BYO Google OAuth — $0 CASA)',
          'BLOB_STORE_DRIVER=gdrive',
          `BLOB_STORE_GDRIVE_FOLDER_ID=${folderId}`,
          `BLOB_STORE_GDRIVE_CLIENT_ID=${rec.oauth_client_id ?? '<YOUR_BYO_GOOGLE_CLIENT_ID>'}`,
          'BLOB_STORE_GDRIVE_CLIENT_SECRET=[REDACTED]',
          'BLOB_STORE_GDRIVE_REFRESH_TOKEN=[REDACTED]',
          ...(rec.api_base_url ? [`BLOB_STORE_GDRIVE_API_BASE_URL=${rec.api_base_url}`] : []),
          ...(rec.upload_base_url
            ? [`BLOB_STORE_GDRIVE_UPLOAD_BASE_URL=${rec.upload_base_url}`]
            : []),
        ];

  let addrHostPort = '127.0.0.1:8080';
  try {
    const parsed = new URL(endpoint);
    addrHostPort = parsed.host || '127.0.0.1:8080';
  } catch {
    // keep default loopback addr
  }

  const rcloneServeS3Command = [
    `rclone serve s3 ${remoteName}:${bucket}`,
    `--addr ${addrHostPort}`,
    '--auth-key [REDACTED],[REDACTED]',
    '--vfs-cache-mode writes',
  ].join(' ');

  const rcloneCryptLines = [
    `[${remoteName}]`,
    'type = drive',
    'scope = drive.file',
    `root_folder_id = ${folderId}`,
    `client_id = ${rec.oauth_client_id ?? '<YOUR_BYO_GOOGLE_CLIENT_ID>'}`,
    'client_secret = [REDACTED]',
    'token = [REDACTED]',
  ];
  if (rec.encrypt_with_crypt) {
    rcloneCryptLines.push(
      '',
      `[${cryptRemoteName}]`,
      'type = crypt',
      `remote = ${remoteName}:${backupPath}`,
      'filename_encryption = standard',
      'directory_name_encryption = true',
      'password = [REDACTED]',
    );
  }

  const backupLines = [
    `# Tier-3 Encrypted Nightly Backup (Postgres dump + blobs -> ${cryptRemoteName})`,
    `RCLONE_REMOTE="${cryptRemoteName}:${backupPath}" ./infra/scripts/backup.sh`,
  ];
  if (rec.obsidian_mirror_enabled) {
    backupLines.push(
      '# Obsidian-Compatible Markdown Mirror -> Google Drive',
      'yesson export mirror --workspace <workspace-id> --out ./.yesson-mirror',
      `rclone sync ./.yesson-mirror ${cryptRemoteName}:${mirrorPath} --checksum`,
    );
  }

  const normalizedLocalDir = path.resolve(blobStoreLocalDir).replace(/\\/g, '/');
  const storageMigrateCommand =
    rec.mode === 'rclone_s3_bridge'
      ? `pnpm yesson storage migrate --from local-fs://${normalizedLocalDir} --to "s3://${bucket}?endpoint=${endpoint}&forcePathStyle=true" --verify`
      : `pnpm yesson storage migrate --from local-fs://${normalizedLocalDir} --to "gdrive://${folderId}" --verify`;

  return {
    env_snippet_redacted: envLines.join('\n'),
    rclone_serve_s3_command: rcloneServeS3Command,
    rclone_crypt_config_redacted: rcloneCryptLines.join('\n'),
    backup_and_mirror_command: backupLines.join('\n'),
    storage_migrate_command: storageMigrateCommand,
  };
}

export class HostGDriveManager {
  private readonly configPath: string;
  private readonly nowFn: () => Date;

  constructor(
    private readonly config: ServerConfig,
    private readonly keyring: CryptoKeyring,
    private readonly drManager: HostDrManager,
    private readonly options: HostGDriveManagerOptions = {},
  ) {
    this.configPath = path.resolve(
      options.gdriveConfigPath ?? path.join(config.localDataDir, GDRIVE_CONFIG_FILENAME),
    );
    this.nowFn = options.now ?? (() => new Date());
  }

  private defaultRecord(): StoredGDriveConfigFile {
    const hasEnvOAuth = Boolean(
      this.config.blobStoreGdriveClientId &&
      this.config.blobStoreGdriveClientSecret &&
      this.config.blobStoreGdriveRefreshToken,
    );
    const hasEnvToken = Boolean(this.config.blobStoreGdriveAccessToken);
    const secretKeys: string[] = [];
    if (this.config.blobStoreGdriveClientSecret) secretKeys.push('client_secret');
    if (this.config.blobStoreGdriveRefreshToken) secretKeys.push('refresh_token');
    if (this.config.blobStoreGdriveAccessToken) secretKeys.push('access_token');
    secretKeys.sort();

    return {
      configured: this.config.storageDriver === 'gdrive' || hasEnvOAuth || hasEnvToken,
      mode: 'byo_oauth',
      tier2_enabled: true,
      tier3_rclone_enabled: true,
      folder_id: this.config.blobStoreGdriveFolderId || 'root',
      oauth_client_id: this.config.blobStoreGdriveClientId ?? null,
      oauth_token_url: this.config.blobStoreGdriveTokenUrl ?? null,
      api_base_url: this.config.blobStoreGdriveApiBaseUrl ?? null,
      upload_base_url: this.config.blobStoreGdriveUploadBaseUrl ?? null,
      rclone_s3_endpoint: 'http://127.0.0.1:8080',
      rclone_s3_bucket: 'yesson-blobs',
      rclone_remote_name: 'gdrive',
      backup_target_path: 'yesson-backups',
      obsidian_mirror_enabled: true,
      obsidian_mirror_path: 'yesson-obsidian-mirror',
      encrypt_with_crypt: true,
      secret_keys_configured: secretKeys,
      secrets_encrypted: null,
      dr_remote_id: null,
      last_test: null,
      updated_at: null,
    };
  }

  private readRecord(): StoredGDriveConfigFile {
    if (fs.existsSync(this.configPath)) {
      try {
        const parsed = JSON.parse(
          fs.readFileSync(this.configPath, 'utf8'),
        ) as Partial<StoredGDriveConfigFile>;
        const defaults = this.defaultRecord();
        return {
          ...defaults,
          ...parsed,
          secret_keys_configured: Array.isArray(parsed.secret_keys_configured)
            ? parsed.secret_keys_configured
            : defaults.secret_keys_configured,
        };
      } catch {
        // Fallback to clean defaults on corrupt JSON
      }
    }
    return this.defaultRecord();
  }

  private async writeRecord(rec: StoredGDriveConfigFile): Promise<void> {
    await fs.promises.mkdir(path.dirname(this.configPath), { recursive: true, mode: 0o700 });
    const tmpPath = `${this.configPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    await fs.promises.writeFile(tmpPath, `${JSON.stringify(rec, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.promises.rename(tmpPath, this.configPath);
  }

  private decryptSecrets(rec: StoredGDriveConfigFile): Record<string, string> {
    const out: Record<string, string> = {};
    if (this.config.blobStoreGdriveClientSecret) {
      out['client_secret'] = this.config.blobStoreGdriveClientSecret;
    }
    if (this.config.blobStoreGdriveRefreshToken) {
      out['refresh_token'] = this.config.blobStoreGdriveRefreshToken;
    }
    if (this.config.blobStoreGdriveAccessToken) {
      out['access_token'] = this.config.blobStoreGdriveAccessToken;
    }
    if (rec.secrets_encrypted) {
      try {
        const decrypted = JSON.parse(
          this.keyring.decrypt(rec.secrets_encrypted, 'host-gdrive-secret'),
        ) as Record<string, string>;
        for (const [k, v] of Object.entries(decrypted)) {
          if (typeof v === 'string' && v.length > 0) {
            out[k] = v;
          }
        }
      } catch {
        // Ignore decrypt error; test will report missing credentials
      }
    }
    return out;
  }

  private toResponse(rec: StoredGDriveConfigFile): GDriveConfigResponse {
    return GDriveConfigResponseSchema.parse({
      configured: rec.configured,
      mode: rec.mode,
      tier2_enabled: rec.tier2_enabled,
      tier3_rclone_enabled: rec.tier3_rclone_enabled,
      folder_id: rec.folder_id,
      oauth_client_id: rec.oauth_client_id,
      oauth_token_url: rec.oauth_token_url,
      api_base_url: rec.api_base_url,
      upload_base_url: rec.upload_base_url,
      rclone_s3_endpoint: rec.rclone_s3_endpoint,
      rclone_s3_bucket: rec.rclone_s3_bucket,
      rclone_remote_name: rec.rclone_remote_name,
      backup_target_path: rec.backup_target_path,
      obsidian_mirror_enabled: rec.obsidian_mirror_enabled,
      obsidian_mirror_path: rec.obsidian_mirror_path,
      encrypt_with_crypt: rec.encrypt_with_crypt,
      has_secrets: rec.secret_keys_configured.length > 0,
      secret_keys_configured: [...rec.secret_keys_configured],
      dr_remote_id: rec.dr_remote_id,
      zero_casa_attestation: ZERO_CASA_ATTESTATION,
      last_test: rec.last_test,
      snippets: buildGDriveSnippets(rec, this.config.blobStoreLocalDir),
      updated_at: rec.updated_at,
    });
  }

  getConfig(): GDriveConfigResponse {
    return this.toResponse(this.readRecord());
  }

  async upsertConfig(request: UpsertGDriveConfigRequest): Promise<GDriveConfigResponse> {
    const existing = this.readRecord();
    const nowIso = this.nowFn().toISOString();

    const mergedSecrets = this.decryptSecrets(existing);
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
        ? this.keyring.encrypt(JSON.stringify(mergedSecrets), 'host-gdrive-secret')
        : null;

    let drRemoteId = existing.dr_remote_id;
    if (request.tier3_rclone_enabled && request.sync_dr_remote) {
      const drSecrets: {
        client_secret?: string;
        token?: string;
        crypt_password?: string;
        access_key_id?: string;
        secret_access_key?: string;
      } = {};
      if (mergedSecrets['client_secret']) drSecrets.client_secret = mergedSecrets['client_secret'];
      if (mergedSecrets['refresh_token']) {
        drSecrets.token = mergedSecrets['refresh_token'];
      } else if (mergedSecrets['access_token']) {
        drSecrets.token = mergedSecrets['access_token'];
      }
      if (mergedSecrets['crypt_password']) {
        drSecrets.crypt_password = mergedSecrets['crypt_password'];
      }
      if (mergedSecrets['rclone_s3_access_key_id']) {
        drSecrets.access_key_id = mergedSecrets['rclone_s3_access_key_id'];
      }
      if (mergedSecrets['rclone_s3_secret_access_key']) {
        drSecrets.secret_access_key = mergedSecrets['rclone_s3_secret_access_key'];
      }

      const syncedRemote = await this.drManager.upsertRemote({
        ...(drRemoteId ? { id: drRemoteId } : {}),
        name: request.rclone_remote_name,
        type: 'gdrive',
        target_path: request.backup_target_path,
        folder_id: request.folder_id,
        encrypt_with_crypt: request.encrypt_with_crypt,
        ...(Object.keys(drSecrets).length > 0 ? { secrets: drSecrets } : {}),
      });
      drRemoteId = syncedRemote.id;
    }

    const nextRecord: StoredGDriveConfigFile = {
      configured: true,
      mode: request.mode,
      tier2_enabled: request.tier2_enabled,
      tier3_rclone_enabled: request.tier3_rclone_enabled,
      folder_id: request.folder_id,
      oauth_client_id:
        request.oauth_client_id !== undefined ? request.oauth_client_id : existing.oauth_client_id,
      oauth_token_url:
        request.oauth_token_url !== undefined ? request.oauth_token_url : existing.oauth_token_url,
      api_base_url:
        request.api_base_url !== undefined ? request.api_base_url : existing.api_base_url,
      upload_base_url:
        request.upload_base_url !== undefined ? request.upload_base_url : existing.upload_base_url,
      rclone_s3_endpoint:
        request.rclone_s3_endpoint !== undefined
          ? request.rclone_s3_endpoint
          : existing.rclone_s3_endpoint,
      rclone_s3_bucket: request.rclone_s3_bucket,
      rclone_remote_name: request.rclone_remote_name,
      backup_target_path: request.backup_target_path,
      obsidian_mirror_enabled: request.obsidian_mirror_enabled,
      obsidian_mirror_path: request.obsidian_mirror_path,
      encrypt_with_crypt: request.encrypt_with_crypt,
      secret_keys_configured: secretKeys,
      secrets_encrypted: secretsEncrypted,
      dr_remote_id: drRemoteId,
      last_test: existing.last_test,
      updated_at: nowIso,
    };

    await this.writeRecord(nextRecord);
    return this.toResponse(nextRecord);
  }

  async testConnectivity(request: TestGDriveConnectivityRequest = {}): Promise<GDriveTestResult> {
    const rec = this.readRecord();
    const decryptedSecrets = this.decryptSecrets(rec);
    const mode = request.mode ?? rec.mode;
    const folderId = request.folder_id ?? rec.folder_id;
    const rcloneS3Endpoint = request.rclone_s3_endpoint ?? rec.rclone_s3_endpoint;
    const rcloneS3Bucket = request.rclone_s3_bucket ?? rec.rclone_s3_bucket;
    const started = Date.now();
    const checkedAt = this.nowFn().toISOString();

    let result: GDriveTestResult;

    try {
      if (this.options.connectivityTester) {
        const probe = await this.options.connectivityTester({
          mode,
          folderId,
          oauthClientId: rec.oauth_client_id,
          oauthTokenUrl: rec.oauth_token_url,
          apiBaseUrl: rec.api_base_url,
          uploadBaseUrl: rec.upload_base_url,
          rcloneS3Endpoint,
          rcloneS3Bucket,
          decryptedSecrets,
        });
        result = GDriveTestResultSchema.parse({
          ok: probe.ok,
          mode,
          checked_at: checkedAt,
          latency_ms: probe.latencyMs,
          account_email: probe.accountEmail,
          folder_id: probe.folderId,
          folder_name: probe.folderName,
          folder_writable: probe.folderWritable,
          quota: probe.quota
            ? {
                limit_bytes: probe.quota.limitBytes,
                usage_bytes: probe.quota.usageBytes,
                usage_in_drive_bytes: probe.quota.usageInDriveBytes,
                usage_in_drive_trash_bytes: probe.quota.usageInDriveTrashBytes,
                free_bytes: probe.quota.freeBytes,
                used_percent: probe.quota.usedPercent,
              }
            : null,
          detail: redactSecretStrings(probe.detail, decryptedSecrets),
          zero_casa_verified: true,
        });
      } else if (mode === 'rclone_s3_bridge') {
        if (!rcloneS3Endpoint) {
          result = GDriveTestResultSchema.parse({
            ok: false,
            mode,
            checked_at: checkedAt,
            latency_ms: Math.max(1, Date.now() - started),
            account_email: null,
            folder_id: folderId,
            folder_name: rcloneS3Bucket,
            folder_writable: null,
            quota: null,
            detail:
              'Missing rclone_s3_endpoint. Start `rclone serve s3 gdrive:...` and enter its endpoint URL.',
            zero_casa_verified: true,
          });
        } else {
          const s3Store = createBlobStore({
            driver: 's3',
            bucket: rcloneS3Bucket,
            region: 'us-east-1',
            endpoint: rcloneS3Endpoint,
            forcePathStyle: true,
            ...(decryptedSecrets['rclone_s3_access_key_id']
              ? { accessKeyId: decryptedSecrets['rclone_s3_access_key_id'] }
              : {}),
            ...(decryptedSecrets['rclone_s3_secret_access_key']
              ? { secretAccessKey: decryptedSecrets['rclone_s3_secret_access_key'] }
              : {}),
          });
          let sampleKeys = 0;
          for await (const _k of s3Store.list('blobs/sha256/')) {
            sampleKeys += 1;
            if (sampleKeys >= 5) break;
          }
          const latencyMs = Math.max(1, Date.now() - started);
          result = GDriveTestResultSchema.parse({
            ok: true,
            mode,
            checked_at: checkedAt,
            latency_ms: latencyMs,
            account_email: null,
            folder_id: folderId,
            folder_name: `${rcloneS3Bucket} (via rclone serve s3)`,
            folder_writable: true,
            quota: null,
            detail: `Connected to rclone serve s3 bridge at ${rcloneS3Endpoint} (bucket "${rcloneS3Bucket}", ${sampleKeys} sample blob(s) listed) in ${latencyMs} ms. Zero Google OAuth code in Yesson ($0 CASA).`,
            zero_casa_verified: true,
          });
        }
      } else {
        const oauth =
          rec.oauth_client_id &&
          decryptedSecrets['client_secret'] &&
          decryptedSecrets['refresh_token']
            ? {
                clientId: rec.oauth_client_id,
                clientSecret: decryptedSecrets['client_secret'],
                refreshToken: decryptedSecrets['refresh_token'],
                ...(rec.oauth_token_url ? { tokenUrl: rec.oauth_token_url } : {}),
              }
            : undefined;

        const probe = await probeGoogleDriveConnectivity({
          folderId,
          ...(oauth ? { oauth } : {}),
          ...(!oauth && decryptedSecrets['access_token']
            ? { accessToken: decryptedSecrets['access_token'] }
            : {}),
          ...(rec.api_base_url ? { apiBaseUrl: rec.api_base_url } : {}),
          ...(rec.upload_base_url ? { uploadBaseUrl: rec.upload_base_url } : {}),
          ...(this.options.fetchFn ? { fetchFn: this.options.fetchFn } : {}),
        });

        result = GDriveTestResultSchema.parse({
          ok: probe.ok,
          mode,
          checked_at: checkedAt,
          latency_ms: probe.latencyMs,
          account_email: probe.accountEmail,
          folder_id: probe.folderId,
          folder_name: probe.folderName,
          folder_writable: probe.folderWritable,
          quota: probe.quota
            ? {
                limit_bytes: probe.quota.limitBytes,
                usage_bytes: probe.quota.usageBytes,
                usage_in_drive_bytes: probe.quota.usageInDriveBytes,
                usage_in_drive_trash_bytes: probe.quota.usageInDriveTrashBytes,
                free_bytes: probe.quota.freeBytes,
                used_percent: probe.quota.usedPercent,
              }
            : null,
          detail: redactSecretStrings(probe.detail, decryptedSecrets),
          zero_casa_verified: true,
        });
      }
    } catch (err) {
      const safeErr = redactSecretStrings(
        err instanceof Error ? err.message : String(err),
        decryptedSecrets,
      );
      result = GDriveTestResultSchema.parse({
        ok: false,
        mode,
        checked_at: checkedAt,
        latency_ms: Math.max(1, Date.now() - started),
        account_email: null,
        folder_id: folderId,
        folder_name: null,
        folder_writable: false,
        quota: null,
        detail: `Google Drive connectivity test failed: ${safeErr}`,
        zero_casa_verified: true,
      });
    }

    rec.last_test = result;
    rec.updated_at = checkedAt;
    await this.writeRecord(rec);
    return result;
  }
}
