import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CreateHostBackupResponseSchema,
  HOST_BACKUP_ID_REGEX,
  HostBackupListResponseSchema,
  HostBackupSnapshotSummarySchema,
  HostNetworkDiagnosticsResponseSchema,
  HostStatusResponseSchema,
  HostUpdatesCheckResponseSchema,
  HostUpgradeStatusResponseSchema,
  PrepareHostUpgradeResponseSchema,
  RollbackHostUpgradeResponseSchema,
  type CreateHostBackupRequest,
  type CreateHostBackupResponse,
  type DeleteRcloneRemoteResponse,
  type GDriveConfigResponse,
  type GDriveTestResult,
  type HostBackupListResponse,
  type HostBackupSnapshotSummary,
  type HostDrConfigResponse,
  type HostDrScheduleConfig,
  type HostModeSwitchExecuteRequest,
  type HostModeSwitchExecuteResponse,
  type HostModeSwitchPlanRequest,
  type HostModeSwitchPlanResponse,
  type HostNetworkDiagnosticCheck,
  type HostNetworkDiagnosticsResponse,
  type HostNetworkInterfaceAddress,
  type HostRestoreDrillListResponse,
  type HostRestoreDrillReport,
  type HostStatusResponse,
  type HostUpdatesCheckResponse,
  type HostUpgradeStatusResponse,
  type HostingDeploymentMode,
  type LanTlsStatus,
  type PrepareHostUpgradeRequest,
  type PrepareHostUpgradeResponse,
  type RcloneRemoteSummary,
  type RcloneRemoteTestResponse,
  type RollbackHostUpgradeRequest,
  type RollbackHostUpgradeResponse,
  type RunRestoreDrillRequest,
  type ServiceStatus,
  type StartStorageMigrationRequest,
  type StorageCutoverRequest,
  type StorageCutoverResponse,
  type StorageMigrationJob,
  type StorageMigrationListResponse,
  type TestGDriveConnectivityRequest,
  type UpdateHostDrScheduleRequest,
  type UpsertGDriveConfigRequest,
  type UpsertRcloneRemoteRequest,
} from '@yesson/contracts';
import type { BlobStore } from '@yesson/storage';
import { type Kysely, sql } from 'kysely';
import type { ServerConfig } from '../../config.js';
import { checkPostgresHealth } from '../../db/client.js';
import type { Database } from '../../db/types.js';
import { checkValkeyHealth } from '../../valkey.js';
import { HttpError } from '../blocks/errors.js';
import { createCryptoKeyring, type CryptoKeyring } from '../security/crypto-keyring.js';
import { assertEgressDomainAllowed } from '../security/http-hardening.js';
import type { InstanceSecurityConfigService } from '../security/instance-config-service.js';
import { isLoopbackHostname, isLoopbackOrUnixSocketHost } from '../security/local-only-guard.js';
import { fileExistsAsync, sha256FileAsync } from './dr-executors.js';
import {
  HostDrManager,
  type HostRestoreDrillExecutor,
  type RcloneRemoteTester,
} from './dr-manager.js';
import { HostGDriveManager, type GDriveConnectivityTester } from './gdrive-manager.js';
import type { HostAdminAuthContext } from './guard.js';
import { HostModeSwitcher } from './mode-switcher.js';
import {
  HostStorageMigrationManager,
  type HostStorageBlobStoreFactory,
} from './storage-migration.js';

const UPGRADE_STATE_FILENAME = 'host-upgrade-state.json';
const BACKUP_MANIFEST_FILENAME = 'backup-manifest.json';
const BACKUP_CHECKSUMS_FILENAME = 'SHA256SUMS.txt';
const BACKUP_PAYLOAD_FILENAME = 'snapshot-metadata.json';

const SUPPORTED_LAN_TLS_PATHS = [
  'caddy_local_ca',
  'custom_tls_cert',
  'tailscale_wireguard',
] as const;

const TRACKED_BACKUP_TABLES = [
  'workspace',
  'block',
  'yjs_doc',
  'collection',
  'blob_asset',
  'permission_rule',
] as const;

interface StoredBackupManifest {
  id: string;
  kind: 'full' | 'pre_upgrade' | 'bootstrap_metadata';
  label: string | null;
  created_at: string;
  app_version: string;
  database_included: boolean;
  blobs_included: boolean;
  payload_sha256: string;
  size_bytes: number;
  table_counts?: Record<string, number>;
}

interface StoredUpgradeState {
  current_version: string;
  target_version: string | null;
  phase: 'idle' | 'backup_created' | 'applying' | 'verified' | 'rolled_back' | 'failed';
  pre_upgrade_backup_id: string | null;
  last_updated_at: string | null;
  last_health_check_ok: boolean | null;
  error_message: string | null;
}

export type HostBackupExecutor = (params: {
  snapshotId: string;
  snapshotDir: string;
  request: CreateHostBackupRequest;
  bootstrapMode: boolean;
}) => Promise<{
  databaseIncluded: boolean;
  blobsIncluded: boolean;
  tableCounts?: Record<string, number>;
  extraSizeBytes?: number;
}>;

export type HostRollbackExecutor = (params: {
  backupId: string;
  snapshotDir: string;
  manifestSha256: string;
  reason?: string;
}) => Promise<void>;

export interface HostingControlPlaneServiceOptions {
  /** Override backup directory root (defaults to `config.backupRoot`). */
  backupRoot?: string | undefined;
  /** Override upgrade state file path (defaults to `<config.localDataDir>/host-upgrade-state.json`). */
  upgradeStatePath?: string | undefined;
  /** Optional custom backup executor (e.g. invoking `pg_dump` or `infra/scripts/backup.*`). */
  backupExecutor?: HostBackupExecutor | undefined;
  /** Optional custom rollback executor (e.g. invoking `pg_restore` or `host_manager.rs`). */
  rollbackExecutor?: HostRollbackExecutor | undefined;
  /** Injectable CryptoKeyring for encrypting Tier-3 rclone & storage credentials at rest. */
  keyring?: CryptoKeyring | undefined;
  /** Injectable BlobStore factory for storage migration tests (local-fs/s3/gdrive). */
  blobStoreFactory?: HostStorageBlobStoreFactory | undefined;
  /** Injectable Tier-3 rclone remote connectivity tester. */
  rcloneRemoteTester?: RcloneRemoteTester | undefined;
  /** Injectable 5-gate restore drill executor (e.g. Docker clean-container pg_restore). */
  restoreDrillExecutor?: HostRestoreDrillExecutor | undefined;
  /** Injectable Google Drive connectivity & quota tester (or fetch impl). */
  gdriveConnectivityTester?: GDriveConnectivityTester | undefined;
  gdriveFetchFn?: typeof fetch | undefined;
  /** Injectable fetch & feed URL for `GET /host-admin/updates/check` (GitHub Releases). */
  updatesFetchFn?: typeof fetch | undefined;
  updatesFeedUrl?: string | undefined;
  /** Injectable network interface reader for deterministic tests. */
  networkInterfacesProvider?: (() => NodeJS.Dict<os.NetworkInterfaceInfo[]>) | undefined;
  /** Injectable clock for deterministic tests. */
  now?: (() => Date) | undefined;
}

const DEFAULT_GITHUB_LATEST_RELEASE_URL =
  'https://api.github.com/repos/patthecat2x3/Yesson/releases/latest';

function parseSemverTriplet(raw: string): [number, number, number] | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(cleaned);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareSemverTriplets(a: [number, number, number], b: [number, number, number]): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

function sha256Hex(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function isWildcardBindHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return (
    normalized === '0.0.0.0' || normalized === '::' || normalized === '[::]' || normalized === '*'
  );
}

function formatSnapshotTimestamp(date: Date): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    '-',
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
    '-',
    pad(date.getUTCMilliseconds(), 3),
  ].join('');
}

async function readDiskUsage(targetPath: string): Promise<{
  path: string;
  exists: boolean;
  free_bytes: number | null;
  total_bytes: number | null;
  available_percent: number | null;
}> {
  const resolved = path.resolve(targetPath);
  const exists = fs.existsSync(resolved);

  let probeDir = resolved;
  while (!fs.existsSync(probeDir)) {
    const parent = path.dirname(probeDir);
    if (parent === probeDir) break;
    probeDir = parent;
  }

  try {
    const stats = await fs.promises.statfs(probeDir);
    const bsize = Number(stats.bsize);
    const freeBytes = Math.max(0, Math.floor(Number(stats.bavail) * bsize));
    const totalBytes = Math.max(0, Math.floor(Number(stats.blocks) * bsize));
    const availablePercent =
      totalBytes > 0 ? Number(Math.min(100, (freeBytes / totalBytes) * 100).toFixed(2)) : null;

    return {
      path: resolved,
      exists,
      free_bytes: freeBytes,
      total_bytes: totalBytes,
      available_percent: availablePercent,
    };
  } catch {
    return {
      path: resolved,
      exists,
      free_bytes: null,
      total_bytes: null,
      available_percent: null,
    };
  }
}

function collectLanAddresses(
  provider: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>,
): HostNetworkInterfaceAddress[] {
  const ifaces = provider();
  const out: HostNetworkInterfaceAddress[] = [];
  for (const [ifaceName, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.internal) continue;
      if (info.family !== 'IPv4' && info.family !== 'IPv6') continue;
      // Skip IPv6 link-local fe80:: addresses for cleaner LAN display
      if (info.family === 'IPv6' && info.address.toLowerCase().startsWith('fe80:')) continue;
      out.push({
        interface_name: ifaceName,
        family: info.family,
        address: info.address,
        cidr: info.cidr ?? null,
      });
    }
  }
  return out.sort((a, b) => {
    if (a.family !== b.family) return a.family === 'IPv4' ? -1 : 1;
    return a.address.localeCompare(b.address);
  });
}

function resolveSnapshotPath(backupRoot: string, backupId: string): string {
  if (!HOST_BACKUP_ID_REGEX.test(backupId) || backupId.includes('..')) {
    throw new HttpError(400, 'validation_error', `Invalid backup snapshot id "${backupId}"`);
  }
  const rootResolved = path.resolve(backupRoot);
  const candidate = path.resolve(rootResolved, backupId);
  if (!candidate.startsWith(`${rootResolved}${path.sep}`)) {
    throw new HttpError(
      400,
      'validation_error',
      `Backup snapshot id "${backupId}" escapes backup root`,
    );
  }
  return candidate;
}

export class HostingControlPlaneService {
  private readonly backupRoot: string;
  private readonly upgradeStatePath: string;
  private readonly nowFn: () => Date;
  private readonly networkInterfacesProvider: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>;
  private readonly keyring: CryptoKeyring;
  private readonly storageMigrationManager: HostStorageMigrationManager;
  private readonly drManager: HostDrManager;
  private readonly gdriveManager: HostGDriveManager;
  private readonly modeSwitcher: HostModeSwitcher;

  constructor(
    private readonly config: ServerConfig,
    private readonly instanceConfigService: InstanceSecurityConfigService,
    private readonly db: Kysely<Database> | null,
    private readonly blobStore: BlobStore | null,
    private readonly options: HostingControlPlaneServiceOptions = {},
  ) {
    this.backupRoot = path.resolve(options.backupRoot ?? config.backupRoot);
    this.upgradeStatePath = path.resolve(
      options.upgradeStatePath ?? path.join(config.localDataDir, UPGRADE_STATE_FILENAME),
    );
    this.nowFn = options.now ?? (() => new Date());
    this.networkInterfacesProvider = options.networkInterfacesProvider ?? os.networkInterfaces;
    this.keyring =
      options.keyring ??
      createCryptoKeyring({
        authSecret: config.authSecret,
        encryptionKeys: config.encryptionKeys,
        activeKid: config.encryptionActiveKid,
      });
    this.storageMigrationManager = new HostStorageMigrationManager(
      config,
      this.keyring,
      blobStore,
      {
        blobStoreFactory: options.blobStoreFactory,
        now: this.nowFn,
      },
    );
    this.drManager = new HostDrManager(config, this.keyring, db, blobStore, {
      rcloneRemoteTester: options.rcloneRemoteTester,
      restoreDrillExecutor: options.restoreDrillExecutor,
      now: this.nowFn,
    });
    this.gdriveManager = new HostGDriveManager(config, this.keyring, this.drManager, {
      connectivityTester: options.gdriveConnectivityTester,
      fetchFn: options.gdriveFetchFn,
      now: this.nowFn,
    });
    this.modeSwitcher = new HostModeSwitcher(config, this.storageMigrationManager, {
      now: this.nowFn,
    });
  }

  private async probePostgres(): Promise<{ status: ServiceStatus; version: string | null }> {
    if (!this.db) {
      return { status: 'unconfigured', version: null };
    }
    const healthy = await checkPostgresHealth(this.db).catch(() => false);
    if (!healthy) {
      return { status: 'down', version: null };
    }
    try {
      const res = await sql<{ v: string }>`SELECT version() AS v`.execute(this.db);
      const raw = res.rows[0]?.v ?? null;
      const shortVersion = raw ? (raw.split(',')[0]?.trim() ?? raw) : null;
      return { status: 'up', version: shortVersion };
    } catch {
      return { status: 'up', version: null };
    }
  }

  private inferDeploymentMode(params: {
    bootstrapMode: boolean;
    localOnlyActive: boolean;
    isLoopbackBind: boolean;
  }): HostingDeploymentMode {
    if (params.bootstrapMode) {
      return 'bootstrap';
    }
    if (params.localOnlyActive || params.isLoopbackBind) {
      return 'offline_local_only';
    }
    const baseUrl = this.config.authBaseUrl.toLowerCase();
    if (
      baseUrl.startsWith('https://') &&
      !baseUrl.includes('.local') &&
      !baseUrl.includes('localhost')
    ) {
      return this.config.storageDriver === 's3' ? 'nas_server' : 'cloud_vps';
    }
    return 'local_lan';
  }

  async getHostStatus(authContext: HostAdminAuthContext): Promise<HostStatusResponse> {
    const [pgProbe, valkeyStatus, disk] = await Promise.all([
      this.probePostgres(),
      this.config.valkeyUrl
        ? checkValkeyHealth(this.config.valkeyUrl)
            .then((ok): ServiceStatus => (ok ? 'up' : 'down'))
            .catch((): ServiceStatus => 'down')
        : Promise.resolve<ServiceStatus>('unconfigured'),
      readDiskUsage(this.config.localDataDir),
    ]);

    const storageStatus: ServiceStatus = this.blobStore ? 'up' : 'down';
    const bootstrapMode = pgProbe.status !== 'up';
    const presetResolution = this.instanceConfigService.resolveHostPreset();
    const isLoopbackBind = isLoopbackOrUnixSocketHost(this.config.host);

    const localEngine =
      this.config.databaseUrl &&
      (this.config.databaseUrl.includes('127.0.0.1') ||
        this.config.databaseUrl.includes('localhost'))
        ? 'postgres_17_sidecar'
        : 'external_postgres';

    return HostStatusResponseSchema.parse({
      mode: this.inferDeploymentMode({
        bootstrapMode,
        localOnlyActive: presetResolution.localOnlyActive,
        isLoopbackBind,
      }),
      bootstrap_mode: bootstrapMode,
      timestamp: this.nowFn().toISOString(),
      engine: {
        dialect: 'postgresql',
        local_engine: localEngine,
        postgres_status: pgProbe.status,
        postgres_version: pgProbe.version,
        valkey_status: valkeyStatus,
        storage_status: storageStatus,
      },
      server: {
        version: this.config.version,
        api_version: this.config.apiVersion,
        node_version: process.version,
        pid: process.pid,
        uptime_seconds: Number(process.uptime().toFixed(2)),
        host: this.config.host,
        port: this.config.port,
        auth_base_url: this.config.authBaseUrl,
        storage_driver: this.storageMigrationManager.getActiveStorageDriver(),
        data_dir: this.config.localDataDir,
        blob_dir: this.config.blobStoreLocalDir,
        backup_root: this.backupRoot,
        require_auth: this.config.requireAuth,
        local_only_active: presetResolution.localOnlyActive,
        active_security_preset: presetResolution.activePreset,
      },
      disk,
      trust_boundary: {
        auth_method: authContext.authMethod,
        token_configured: Boolean(this.config.hostAdminToken),
        loopback_only_enforced:
          this.config.hostAdminLoopbackOnly || presetResolution.localOnlyActive,
        loopback_ipc_enabled: this.config.hostAdminAllowLoopback,
        workspace_cookies_accepted: false,
      },
    });
  }

  getNetworkDiagnostics(): HostNetworkDiagnosticsResponse {
    const isLoopbackBind = isLoopbackOrUnixSocketHost(this.config.host);
    const isWildcardBind = isWildcardBindHost(this.config.host);
    const localOnlyActive = this.instanceConfigService.isLocalOnlyActive();
    const lanAddresses = collectLanAddresses(this.networkInterfacesProvider);

    let parsedBaseUrl: URL | null = null;
    try {
      parsedBaseUrl = new URL(this.config.authBaseUrl);
    } catch {
      parsedBaseUrl = null;
    }

    const baseIsHttps = parsedBaseUrl?.protocol === 'https:';
    const baseIsLoopback = parsedBaseUrl ? isLoopbackHostname(parsedBaseUrl.hostname) : false;

    let tlsStatus: LanTlsStatus;
    if (!parsedBaseUrl) {
      tlsStatus = 'unconfigured';
    } else if (baseIsHttps) {
      tlsStatus = 'https_verified';
    } else if (baseIsLoopback && isLoopbackBind) {
      tlsStatus = 'loopback_secure_origin';
    } else {
      tlsStatus = 'insecure_lan_http';
    }

    const pwaAndWebauthnReady =
      tlsStatus === 'https_verified' || tlsStatus === 'loopback_secure_origin';

    const checks: HostNetworkDiagnosticCheck[] = [];

    // Check 1: LAN/Network bind requires REQUIRE_AUTH=true (MS-14 invariant)
    if (!isLoopbackBind && !this.config.requireAuth) {
      checks.push({
        id: 'bind_auth_invariant',
        status: 'fail',
        title: 'Network bind without authentication',
        detail: `Server is bound to "${this.config.host}" with REQUIRE_AUTH=false.`,
        remediation: 'Enable REQUIRE_AUTH=true immediately before exposing Yesson on LAN or WAN.',
      });
    } else {
      checks.push({
        id: 'bind_auth_invariant',
        status: 'pass',
        title: 'Bind & authentication posture',
        detail: isLoopbackBind
          ? `Server is bound strictly to loopback (${this.config.host}).`
          : `Server is bound to ${this.config.host}:${this.config.port} with REQUIRE_AUTH=true.`,
      });
    }

    // Check 2: HTTPS-on-LAN readiness (ADR-0009)
    if (tlsStatus === 'https_verified') {
      checks.push({
        id: 'lan_https_origin',
        status: 'pass',
        title: 'HTTPS origin configured',
        detail: `AUTH_BASE_URL (${this.config.authBaseUrl}) uses HTTPS, enabling Service Workers, WebAuthn/Passkeys, and Secure session cookies.`,
      });
    } else if (tlsStatus === 'loopback_secure_origin') {
      checks.push({
        id: 'lan_https_origin',
        status: 'pass',
        title: 'Loopback secure context',
        detail: `Loopback origin (${this.config.authBaseUrl}) is treated as a secure context by browsers on this machine.`,
      });
    } else {
      checks.push({
        id: 'lan_https_origin',
        status: isLoopbackBind ? 'warn' : 'fail',
        title: 'Plain HTTP on LAN breaks mobile PWAs & Passkeys',
        detail: `AUTH_BASE_URL (${this.config.authBaseUrl}) uses plain http:// on a non-loopback interface; mobile Service Workers, WebAuthn/Passkeys, and Secure cookies require HTTPS.`,
        remediation:
          'Configure Caddy local CA, upload a custom TLS certificate, or serve over Tailscale/WireGuard HTTPS (ADR-0009).',
      });
    }

    // Check 3: Isolated usercontent origin
    if (this.config.usercontentOrigin) {
      let sameOrigin = false;
      try {
        sameOrigin =
          parsedBaseUrl !== null &&
          new URL(this.config.usercontentOrigin).origin === parsedBaseUrl.origin;
      } catch {
        sameOrigin = false;
      }
      checks.push({
        id: 'usercontent_origin_isolation',
        status: sameOrigin ? 'warn' : 'pass',
        title: 'Isolated usercontent origin',
        detail: sameOrigin
          ? `USERCONTENT_ORIGIN (${this.config.usercontentOrigin}) matches AUTH_BASE_URL; use a distinct origin for defense-in-depth blob isolation.`
          : `USERCONTENT_ORIGIN is isolated at ${this.config.usercontentOrigin}.`,
      });
    } else {
      checks.push({
        id: 'usercontent_origin_isolation',
        status: isLoopbackBind ? 'pass' : 'warn',
        title: 'Isolated usercontent origin not configured',
        detail:
          'USERCONTENT_ORIGIN is unset; uploaded files are served from the primary origin with sandbox CSP headers.',
        remediation: 'Set USERCONTENT_ORIGIN (e.g. https://usercontent.your-domain) in production.',
      });
    }

    // Check 4: Trust Proxy alignment
    if (this.config.trustProxy === true) {
      checks.push({
        id: 'trust_proxy_alignment',
        status: 'warn',
        title: 'Permissive TRUST_PROXY=true',
        detail:
          'TRUST_PROXY=true trusts arbitrary X-Forwarded-For headers from any peer; prefer a hop count (e.g. 1) or explicit proxy CIDR.',
        remediation: 'Set TRUST_PROXY=1 or TRUST_PROXY=loopback behind Caddy/Nginx.',
      });
    } else {
      checks.push({
        id: 'trust_proxy_alignment',
        status: 'pass',
        title: 'Reverse-proxy header trust',
        detail:
          this.config.trustProxy === false
            ? 'TRUST_PROXY is disabled (direct client socket IPs used).'
            : `TRUST_PROXY is scoped to "${String(this.config.trustProxy)}".`,
      });
    }

    // Check 5: Host-admin control plane posture
    if (!this.config.hostAdminToken && !isLoopbackBind) {
      checks.push({
        id: 'host_admin_token_posture',
        status: 'warn',
        title: 'HOST_ADMIN_TOKEN not configured on network-bound host',
        detail:
          'No HOST_ADMIN_TOKEN is set; /host-admin/* fails closed until HOST_ADMIN_TOKEN (>= 32 bytes) or local IPC is configured.',
        remediation: 'Generate a >= 32-byte random HOST_ADMIN_TOKEN in your host environment.',
      });
    } else {
      checks.push({
        id: 'host_admin_token_posture',
        status: 'pass',
        title: 'Host control-plane boundary',
        detail: this.config.hostAdminToken
          ? 'HOST_ADMIN_TOKEN is configured and workspace cookies are strictly rejected (403).'
          : 'Host control plane is restricted to loopback/local IPC only (workspace cookies rejected 403).',
      });
    }

    return HostNetworkDiagnosticsResponseSchema.parse({
      timestamp: this.nowFn().toISOString(),
      bind_host: this.config.host,
      bind_port: this.config.port,
      is_loopback_bind: isLoopbackBind,
      is_wildcard_bind: isWildcardBind,
      lan_addresses: lanAddresses,
      auth_base_url: this.config.authBaseUrl,
      usercontent_origin: this.config.usercontentOrigin ?? null,
      trust_proxy_configured: this.config.trustProxy !== false,
      require_auth: this.config.requireAuth,
      local_only_active: localOnlyActive,
      tls_status: tlsStatus,
      pwa_and_webauthn_ready: pwaAndWebauthnReady,
      supported_lan_tls_paths: [...SUPPORTED_LAN_TLS_PATHS],
      checks,
    });
  }

  private readVerifiedSnapshotFromDir(
    snapshotDir: string,
    snapshotId: string,
  ): HostBackupSnapshotSummary | null {
    const manifestPath = path.join(snapshotDir, BACKUP_MANIFEST_FILENAME);
    if (!fs.existsSync(manifestPath)) {
      return null;
    }

    try {
      const rawManifest = fs.readFileSync(manifestPath, 'utf8');
      const manifestSha = sha256Hex(rawManifest);
      const parsed = JSON.parse(rawManifest) as Partial<StoredBackupManifest>;
      if (
        typeof parsed.id !== 'string' ||
        !HOST_BACKUP_ID_REGEX.test(parsed.id) ||
        parsed.id !== snapshotId ||
        typeof parsed.created_at !== 'string' ||
        typeof parsed.app_version !== 'string'
      ) {
        return null;
      }

      // Verify payload checksum if present
      let verified = true;
      const payloadPath = path.join(snapshotDir, BACKUP_PAYLOAD_FILENAME);
      if (typeof parsed.payload_sha256 === 'string' && fs.existsSync(payloadPath)) {
        const actualPayloadSha = sha256Hex(fs.readFileSync(payloadPath));
        verified = actualPayloadSha === parsed.payload_sha256;
      }

      const checksumsPath = path.join(snapshotDir, BACKUP_CHECKSUMS_FILENAME);
      if (verified && fs.existsSync(checksumsPath)) {
        const checksumsText = fs.readFileSync(checksumsPath, 'utf8');
        const expectedLine = `${manifestSha}  ${BACKUP_MANIFEST_FILENAME}`;
        if (!checksumsText.includes(expectedLine)) {
          verified = false;
        }
      }

      return HostBackupSnapshotSummarySchema.parse({
        id: parsed.id,
        kind:
          parsed.kind === 'pre_upgrade' || parsed.kind === 'bootstrap_metadata'
            ? parsed.kind
            : 'full',
        label: typeof parsed.label === 'string' ? parsed.label : null,
        created_at: parsed.created_at,
        app_version: parsed.app_version,
        database_included: Boolean(parsed.database_included),
        blobs_included: Boolean(parsed.blobs_included),
        manifest_sha256: manifestSha,
        size_bytes:
          typeof parsed.size_bytes === 'number' && parsed.size_bytes >= 0 ? parsed.size_bytes : 0,
        verified,
        ...(parsed.table_counts ? { table_counts: parsed.table_counts } : {}),
      });
    } catch {
      return null;
    }
  }

  async listBackups(): Promise<HostBackupListResponse> {
    const results: HostBackupSnapshotSummary[] = [];

    if (fs.existsSync(this.backupRoot)) {
      const entries = await fs.promises.readdir(this.backupRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (!HOST_BACKUP_ID_REGEX.test(entry.name)) continue;
        const summary = this.readVerifiedSnapshotFromDir(
          path.join(this.backupRoot, entry.name),
          entry.name,
        );
        if (summary) {
          results.push(summary);
        }
      }
    }

    results.sort((a, b) => b.created_at.localeCompare(a.created_at));

    return HostBackupListResponseSchema.parse({
      object: 'list',
      backup_root: this.backupRoot,
      results,
    });
  }

  private async collectLiveTableCounts(): Promise<Record<string, number> | undefined> {
    if (!this.db) return undefined;
    const counts: Record<string, number> = {};
    for (const tableName of TRACKED_BACKUP_TABLES) {
      try {
        const res = await sql<{
          c: string;
        }>`SELECT count(*)::text AS c FROM ${sql.table(tableName)}`.execute(this.db);
        counts[tableName] = Number(res.rows[0]?.c ?? 0);
      } catch {
        // Table may not exist yet in an unmigrated DB
      }
    }
    return counts;
  }

  async createBackup(request: CreateHostBackupRequest): Promise<CreateHostBackupResponse> {
    const now = this.nowFn();
    const pgProbe = await this.probePostgres();
    const bootstrapMode = pgProbe.status !== 'up';

    if (!this.options.backupExecutor && !bootstrapMode) {
      throw new HttpError(
        501,
        'service_unavailable',
        'Database backup executor (pg_dump) is not configured on this server; refusing to fabricate a verified database backup.',
        { reason: 'backup_executor_unavailable', database_included: false },
      );
    }

    const suffix = crypto.randomBytes(3).toString('hex');
    const kindTag = request.kind.replace(/_/g, '-');
    const snapshotId = `${formatSnapshotTimestamp(now)}-${kindTag}-${suffix}`;
    const snapshotDir = resolveSnapshotPath(this.backupRoot, snapshotId);

    await fs.promises.mkdir(snapshotDir, { recursive: true, mode: 0o700 });

    let databaseIncluded = false;
    let blobsIncluded = false;
    let tableCounts: Record<string, number> | undefined;
    let extraSizeBytes = 0;

    try {
      if (this.options.backupExecutor) {
        const execResult = await this.options.backupExecutor({
          snapshotId,
          snapshotDir,
          request,
          bootstrapMode,
        });
        databaseIncluded = execResult.databaseIncluded;
        blobsIncluded = execResult.blobsIncluded;
        tableCounts = execResult.tableCounts;
        extraSizeBytes = execResult.extraSizeBytes ?? 0;
        if (databaseIncluded && !tableCounts && !bootstrapMode) {
          tableCounts = await this.collectLiveTableCounts();
        }
      } else {
        // Bootstrap mode (PostgreSQL stopped/unconfigured): never fabricate database_included=true
        databaseIncluded = false;
        if (request.include_blobs && (await fileExistsAsync(this.config.blobStoreLocalDir))) {
          const destBlobsDir = path.join(snapshotDir, 'blobs');
          const copiedBytes = await this.copyDirectoryFiles(
            this.config.blobStoreLocalDir,
            destBlobsDir,
          );
          blobsIncluded = true;
          extraSizeBytes += copiedBytes;
        } else {
          blobsIncluded = false;
        }
      }
    } catch (err) {
      await fs.promises.rm(snapshotDir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }

    const payloadObj = {
      snapshot_id: snapshotId,
      created_at: now.toISOString(),
      app_version: this.config.version,
      bootstrap_mode: bootstrapMode,
      postgres_status: pgProbe.status,
      postgres_version: pgProbe.version,
      storage_driver: this.config.storageDriver,
      host: this.config.host,
      port: this.config.port,
      local_only_active: this.instanceConfigService.isLocalOnlyActive(),
      ...(tableCounts ? { table_counts: tableCounts } : {}),
    };
    const payloadText = `${JSON.stringify(payloadObj, null, 2)}\n`;
    const payloadPath = path.join(snapshotDir, BACKUP_PAYLOAD_FILENAME);
    await fs.promises.writeFile(payloadPath, payloadText, { encoding: 'utf8', mode: 0o600 });
    const payloadSha = sha256Hex(payloadText);

    const manifestObj: StoredBackupManifest = {
      id: snapshotId,
      kind: bootstrapMode && request.kind === 'full' ? 'bootstrap_metadata' : request.kind,
      label: request.label ?? null,
      created_at: now.toISOString(),
      app_version: this.config.version,
      database_included: databaseIncluded,
      blobs_included: blobsIncluded,
      payload_sha256: payloadSha,
      size_bytes: Buffer.byteLength(payloadText, 'utf8') + Math.max(0, Math.floor(extraSizeBytes)),
      ...(tableCounts ? { table_counts: tableCounts } : {}),
    };

    const manifestText = `${JSON.stringify(manifestObj, null, 2)}\n`;
    const manifestPath = path.join(snapshotDir, BACKUP_MANIFEST_FILENAME);
    await fs.promises.writeFile(manifestPath, manifestText, { encoding: 'utf8', mode: 0o600 });
    const manifestSha = sha256Hex(manifestText);

    const checksumLines = [
      `${payloadSha}  ${BACKUP_PAYLOAD_FILENAME}`,
      `${manifestSha}  ${BACKUP_MANIFEST_FILENAME}`,
    ];
    const dumpPath = path.join(snapshotDir, 'postgres', 'yesson.dump');
    if (await fileExistsAsync(dumpPath)) {
      const dumpSha = await sha256FileAsync(dumpPath);
      checksumLines.push(`${dumpSha}  postgres/yesson.dump`);
    }
    const checksumsText = `${checksumLines.join('\n')}\n`;
    await fs.promises.writeFile(path.join(snapshotDir, BACKUP_CHECKSUMS_FILENAME), checksumsText, {
      encoding: 'utf8',
      mode: 0o600,
    });

    const snapshot = HostBackupSnapshotSummarySchema.parse({
      id: manifestObj.id,
      kind: manifestObj.kind,
      label: manifestObj.label,
      created_at: manifestObj.created_at,
      app_version: manifestObj.app_version,
      database_included: manifestObj.database_included,
      blobs_included: manifestObj.blobs_included,
      manifest_sha256: manifestSha,
      size_bytes: manifestObj.size_bytes + Buffer.byteLength(manifestText, 'utf8'),
      verified: true,
      ...(tableCounts ? { table_counts: tableCounts } : {}),
    });

    return CreateHostBackupResponseSchema.parse({
      snapshot,
      bootstrap_mode: bootstrapMode,
    });
  }

  private readUpgradeState(): StoredUpgradeState {
    if (fs.existsSync(this.upgradeStatePath)) {
      try {
        const raw = fs.readFileSync(this.upgradeStatePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<StoredUpgradeState>;
        return {
          current_version: this.config.version,
          target_version: typeof parsed.target_version === 'string' ? parsed.target_version : null,
          phase:
            parsed.phase === 'backup_created' ||
            parsed.phase === 'applying' ||
            parsed.phase === 'verified' ||
            parsed.phase === 'rolled_back' ||
            parsed.phase === 'failed'
              ? parsed.phase
              : 'idle',
          pre_upgrade_backup_id:
            typeof parsed.pre_upgrade_backup_id === 'string' ? parsed.pre_upgrade_backup_id : null,
          last_updated_at:
            typeof parsed.last_updated_at === 'string' ? parsed.last_updated_at : null,
          last_health_check_ok:
            typeof parsed.last_health_check_ok === 'boolean' ? parsed.last_health_check_ok : null,
          error_message: typeof parsed.error_message === 'string' ? parsed.error_message : null,
        };
      } catch {
        // Fall through to clean default state
      }
    }

    return {
      current_version: this.config.version,
      target_version: null,
      phase: 'idle',
      pre_upgrade_backup_id: null,
      last_updated_at: null,
      last_health_check_ok: null,
      error_message: null,
    };
  }

  private async persistUpgradeState(state: StoredUpgradeState): Promise<void> {
    const dir = path.dirname(this.upgradeStatePath);
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const tmpPath = `${this.upgradeStatePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    await fs.promises.writeFile(tmpPath, `${JSON.stringify(state, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.promises.rename(tmpPath, this.upgradeStatePath);
  }

  async getUpgradeStatus(): Promise<HostUpgradeStatusResponse> {
    const state = this.readUpgradeState();
    const backups = await this.listBackups();
    const rollbackAvailable = backups.results.some((b) => b.verified);

    return HostUpgradeStatusResponseSchema.parse({
      ...state,
      rollback_available: rollbackAvailable,
    });
  }

  /**
   * Enforces ADR-0009's mandatory pre-upgrade backup snapshot invariant before any
   * self-hosted upgrade may proceed.
   */
  async prepareUpgrade(request: PrepareHostUpgradeRequest): Promise<PrepareHostUpgradeResponse> {
    const backupRes = await this.createBackup({
      kind: 'pre_upgrade',
      label: request.label ?? `pre-upgrade-${this.config.version}-to-${request.target_version}`,
      include_blobs: true,
    });

    const nextState: StoredUpgradeState = {
      current_version: this.config.version,
      target_version: request.target_version,
      phase: 'backup_created',
      pre_upgrade_backup_id: backupRes.snapshot.id,
      last_updated_at: this.nowFn().toISOString(),
      last_health_check_ok: !backupRes.bootstrap_mode,
      error_message: null,
    };
    await this.persistUpgradeState(nextState);

    return PrepareHostUpgradeResponseSchema.parse({
      upgrade: {
        ...nextState,
        rollback_available: true,
      },
      pre_upgrade_backup: backupRes.snapshot,
      health_check_url: '/health',
      rollback_ready: true,
    });
  }

  /**
   * Verifies snapshot existence and SHA-256 manifest integrity before executing
   * a 1-click rollback (preventing path traversal and corrupt snapshot restores).
   */
  async rollbackUpgrade(request: RollbackHostUpgradeRequest): Promise<RollbackHostUpgradeResponse> {
    const snapshotDir = resolveSnapshotPath(this.backupRoot, request.backup_id);
    if (!fs.existsSync(snapshotDir)) {
      throw new HttpError(404, 'not_found', `Backup snapshot "${request.backup_id}" not found`);
    }

    const summary = this.readVerifiedSnapshotFromDir(snapshotDir, request.backup_id);
    if (!summary) {
      throw new HttpError(
        404,
        'not_found',
        `Backup snapshot "${request.backup_id}" is missing a valid manifest`,
      );
    }
    if (!summary.verified) {
      throw new HttpError(
        409,
        'conflict',
        `Backup snapshot "${request.backup_id}" failed SHA-256 integrity verification; rollback aborted`,
        { reason: 'backup_checksum_mismatch', backup_id: request.backup_id },
      );
    }

    if (!this.options.rollbackExecutor) {
      throw new HttpError(
        501,
        'service_unavailable',
        'Host rollback executor (pg_restore) is not configured on this server; refusing to report rolled_back without executing a restore.',
        { reason: 'rollback_executor_unavailable' },
      );
    }

    await this.options.rollbackExecutor({
      backupId: summary.id,
      snapshotDir,
      manifestSha256: summary.manifest_sha256,
      ...(request.reason ? { reason: request.reason } : {}),
    });

    const pgProbe = await this.probePostgres();
    const nextState: StoredUpgradeState = {
      current_version: this.config.version,
      target_version: null,
      phase: 'rolled_back',
      pre_upgrade_backup_id: summary.id,
      last_updated_at: this.nowFn().toISOString(),
      last_health_check_ok: pgProbe.status === 'up',
      error_message: null,
    };
    await this.persistUpgradeState(nextState);

    return RollbackHostUpgradeResponseSchema.parse({
      rolled_back_to_backup_id: summary.id,
      verified_manifest_sha256: summary.manifest_sha256,
      upgrade: {
        ...nextState,
        rollback_available: true,
      },
    });
  }

  private async copyDirectoryFiles(srcDir: string, destDir: string): Promise<number> {
    let copiedBytes = 0;
    const entries = await fs.promises.readdir(srcDir, { withFileTypes: true });
    if (entries.length === 0) return 0;
    await fs.promises.mkdir(destDir, { recursive: true, mode: 0o700 });
    for (const entry of entries) {
      const srcPath = path.join(srcDir, entry.name);
      const dstPath = path.join(destDir, entry.name);
      if (entry.isDirectory()) {
        copiedBytes += await this.copyDirectoryFiles(srcPath, dstPath);
      } else if (entry.isFile()) {
        const stat = await fs.promises.stat(srcPath);
        await fs.promises.copyFile(srcPath, dstPath);
        copiedBytes += stat.size;
      }
    }
    return copiedBytes;
  }

  // -------------------------------------------------------------------------
  // MS-17 Part 2: Storage Migration, rclone DR, 5-Gate Restore Drill & Mode Switch
  // -------------------------------------------------------------------------

  listStorageMigrations(): StorageMigrationListResponse {
    return this.storageMigrationManager.listMigrations();
  }

  getStorageMigrationJob(jobId: string): StorageMigrationJob {
    return this.storageMigrationManager.getMigrationJob(jobId);
  }

  async startStorageMigration(request: StartStorageMigrationRequest): Promise<StorageMigrationJob> {
    return this.storageMigrationManager.startMigration(request);
  }

  async cutoverStorageDriver(request: StorageCutoverRequest): Promise<StorageCutoverResponse> {
    return this.storageMigrationManager.cutoverStorageDriver(request);
  }

  async getDrConfig(): Promise<HostDrConfigResponse> {
    return this.drManager.getDrConfig();
  }

  async updateDrSchedule(request: UpdateHostDrScheduleRequest): Promise<HostDrScheduleConfig> {
    return this.drManager.updateSchedule(request);
  }

  async upsertRcloneRemote(request: UpsertRcloneRemoteRequest): Promise<RcloneRemoteSummary> {
    return this.drManager.upsertRemote(request);
  }

  async deleteRcloneRemote(remoteId: string): Promise<DeleteRcloneRemoteResponse> {
    return this.drManager.deleteRemote(remoteId);
  }

  async testRcloneRemote(remoteId: string): Promise<RcloneRemoteTestResponse> {
    return this.drManager.testRemote(remoteId);
  }

  async listRestoreDrills(): Promise<HostRestoreDrillListResponse> {
    return this.drManager.listRestoreDrills();
  }

  async runRestoreDrill(request: RunRestoreDrillRequest): Promise<HostRestoreDrillReport> {
    return this.drManager.runRestoreDrill(request, {
      resolveSnapshotDir: (backupId) => resolveSnapshotPath(this.backupRoot, backupId),
      listBackups: () => this.listBackups(),
      readVerifiedSnapshot: (dir, id) => this.readVerifiedSnapshotFromDir(dir, id),
      probePostgres: () => this.probePostgres(),
    });
  }

  async planHostModeSwitch(
    request: HostModeSwitchPlanRequest,
  ): Promise<HostModeSwitchPlanResponse> {
    return this.modeSwitcher.planModeSwitch(request, {
      createBackup: (req) => this.createBackup(req),
      resolveSnapshotDir: (backupId) => resolveSnapshotPath(this.backupRoot, backupId),
      readVerifiedSnapshot: (dir, id) => this.readVerifiedSnapshotFromDir(dir, id),
    });
  }

  async executeHostModeSwitch(
    request: HostModeSwitchExecuteRequest,
  ): Promise<HostModeSwitchExecuteResponse> {
    return this.modeSwitcher.executeModeSwitch(request, {
      resolveSnapshotDir: (backupId) => resolveSnapshotPath(this.backupRoot, backupId),
      readVerifiedSnapshot: (dir, id) => this.readVerifiedSnapshotFromDir(dir, id),
    });
  }

  // -------------------------------------------------------------------------
  // MS-17 Part 3: Google Drive Tier-2/3 Production GA (Option A — Zero CASA)
  // -------------------------------------------------------------------------

  getGDriveConfig(): GDriveConfigResponse {
    return this.gdriveManager.getConfig();
  }

  async upsertGDriveConfig(request: UpsertGDriveConfigRequest): Promise<GDriveConfigResponse> {
    return this.gdriveManager.upsertConfig(request);
  }

  async testGDriveConnectivity(
    request: TestGDriveConnectivityRequest = {},
  ): Promise<GDriveTestResult> {
    return this.gdriveManager.testConnectivity(request);
  }

  // -------------------------------------------------------------------------
  // MS-20B: Stable Release Update Checker (`GET /host-admin/updates/check` — ADR-0016)
  // Zero outbound network calls in `Local-only` mode or when blocked by egress policy.
  // -------------------------------------------------------------------------

  async checkForUpdates(): Promise<HostUpdatesCheckResponse> {
    const checkedAt = this.nowFn().toISOString();
    const currentVersion = this.config.version.replace(/^v/i, '');

    if (this.instanceConfigService.isLocalOnlyActive()) {
      return HostUpdatesCheckResponseSchema.parse({
        status: 'disabled_local_only',
        current_version: currentVersion,
        latest_version: null,
        latest_tag: null,
        update_available: false,
        release_url: null,
        release_notes: null,
        published_at: null,
        checked_at: checkedAt,
        outbound_disabled_reason:
          'Outbound update checks are disabled while local_only security mode is active.',
        error: null,
      });
    }

    const feedUrl = this.options.updatesFeedUrl ?? DEFAULT_GITHUB_LATEST_RELEASE_URL;
    const egressPolicy =
      this.config.egressAllowedDomains.length > 0 || this.config.egressDeniedDomains.length > 0
        ? {
            allowedDomains: this.config.egressAllowedDomains,
            deniedDomains: this.config.egressDeniedDomains,
          }
        : undefined;

    if (egressPolicy) {
      try {
        const parsedFeed = new URL(feedUrl);
        assertEgressDomainAllowed(parsedFeed.hostname, egressPolicy);
      } catch (err) {
        return HostUpdatesCheckResponseSchema.parse({
          status: 'unavailable',
          current_version: currentVersion,
          latest_version: null,
          latest_tag: null,
          update_available: false,
          release_url: null,
          release_notes: null,
          published_at: null,
          checked_at: checkedAt,
          outbound_disabled_reason:
            err instanceof Error ? err.message : 'Blocked by outbound egress policy.',
          error: null,
        });
      }
    }

    const fetchFn = this.options.updatesFetchFn ?? fetch;
    try {
      const res = await fetchFn(feedUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Yesson-Server/${currentVersion}`,
        },
        signal: AbortSignal.timeout(8_000),
      });

      if (!res.ok) {
        return HostUpdatesCheckResponseSchema.parse({
          status: 'unavailable',
          current_version: currentVersion,
          latest_version: null,
          latest_tag: null,
          update_available: false,
          release_url: null,
          release_notes: null,
          published_at: null,
          checked_at: checkedAt,
          outbound_disabled_reason: null,
          error: `GitHub Releases returned HTTP ${res.status}`,
        });
      }

      const payload = (await res.json()) as {
        tag_name?: unknown;
        html_url?: unknown;
        body?: unknown;
        published_at?: unknown;
        draft?: unknown;
        prerelease?: unknown;
      };

      const rawTag = typeof payload.tag_name === 'string' ? payload.tag_name.trim() : '';
      if (!rawTag || payload.draft === true || payload.prerelease === true) {
        return HostUpdatesCheckResponseSchema.parse({
          status: 'unavailable',
          current_version: currentVersion,
          latest_version: null,
          latest_tag: null,
          update_available: false,
          release_url: null,
          release_notes: null,
          published_at: null,
          checked_at: checkedAt,
          outbound_disabled_reason: null,
          error: 'No stable release tag found in release feed',
        });
      }

      const latestVersion = rawTag.replace(/^v/i, '');
      const currentTriplet = parseSemverTriplet(currentVersion);
      const latestTriplet = parseSemverTriplet(latestVersion);
      const updateAvailable =
        currentTriplet !== null && latestTriplet !== null
          ? compareSemverTriplets(latestTriplet, currentTriplet) > 0
          : latestVersion !== currentVersion;

      const publishedAt =
        typeof payload.published_at === 'string' && !Number.isNaN(Date.parse(payload.published_at))
          ? new Date(payload.published_at).toISOString()
          : null;

      return HostUpdatesCheckResponseSchema.parse({
        status: updateAvailable ? 'update_available' : 'up_to_date',
        current_version: currentVersion,
        latest_version: latestVersion,
        latest_tag: rawTag,
        update_available: updateAvailable,
        release_url: typeof payload.html_url === 'string' ? payload.html_url : null,
        release_notes: typeof payload.body === 'string' ? payload.body.slice(0, 4000) : null,
        published_at: publishedAt,
        checked_at: checkedAt,
        outbound_disabled_reason: null,
        error: null,
      });
    } catch (err) {
      return HostUpdatesCheckResponseSchema.parse({
        status: 'unavailable',
        current_version: currentVersion,
        latest_version: null,
        latest_tag: null,
        update_available: false,
        release_url: null,
        release_notes: null,
        published_at: null,
        checked_at: checkedAt,
        outbound_disabled_reason: null,
        error: err instanceof Error ? err.message : 'Failed to reach GitHub Releases API',
      });
    }
  }
}
