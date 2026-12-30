import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { ServiceStatusSchema } from './routes.js';
import { SecurityPresetSchema } from './security.js';

extendZodWithOpenApi(z);

// ---------------------------------------------------------------------------
// Hosting Control Plane Enums & Constants (ADR-0009 / MS-16)
// ---------------------------------------------------------------------------

export const HOST_BACKUP_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

export const HostingDeploymentModeSchema = z
  .enum(['offline_local_only', 'local_lan', 'nas_server', 'cloud_vps', 'bootstrap'])
  .openapi('HostingDeploymentMode');

export type HostingDeploymentMode = z.infer<typeof HostingDeploymentModeSchema>;

export const LocalDatabaseEngineSchema = z
  .enum(['postgres_17_sidecar', 'external_postgres'])
  .openapi('LocalDatabaseEngine');

export type LocalDatabaseEngine = z.infer<typeof LocalDatabaseEngineSchema>;

export const HostAdminAuthMethodSchema = z
  .enum(['host_token', 'local_ipc'])
  .openapi('HostAdminAuthMethod');

export type HostAdminAuthMethod = z.infer<typeof HostAdminAuthMethodSchema>;

export const LanTlsPathSchema = z
  .enum(['caddy_local_ca', 'custom_tls_cert', 'tailscale_wireguard'])
  .openapi('LanTlsPath');

export type LanTlsPath = z.infer<typeof LanTlsPathSchema>;

export const LanTlsStatusSchema = z
  .enum(['https_verified', 'loopback_secure_origin', 'insecure_lan_http', 'unconfigured'])
  .openapi('LanTlsStatus');

export type LanTlsStatus = z.infer<typeof LanTlsStatusSchema>;

export const HostDiagnosticSeveritySchema = z
  .enum(['pass', 'warn', 'fail'])
  .openapi('HostDiagnosticSeverity');

export type HostDiagnosticSeverity = z.infer<typeof HostDiagnosticSeveritySchema>;

export const HostBackupKindSchema = z
  .enum(['full', 'pre_upgrade', 'bootstrap_metadata'])
  .openapi('HostBackupKind');

export type HostBackupKind = z.infer<typeof HostBackupKindSchema>;

export const HostUpgradePhaseSchema = z
  .enum(['idle', 'backup_created', 'applying', 'verified', 'rolled_back', 'failed'])
  .openapi('HostUpgradePhase');

export type HostUpgradePhase = z.infer<typeof HostUpgradePhaseSchema>;

// ---------------------------------------------------------------------------
// 1. Host Status (`GET /host-admin/status`)
// ---------------------------------------------------------------------------

export const HostDiskUsageSchema = z
  .object({
    path: z.string().min(1),
    exists: z.boolean(),
    free_bytes: z.number().int().nonnegative().nullable(),
    total_bytes: z.number().int().nonnegative().nullable(),
    available_percent: z.number().min(0).max(100).nullable(),
  })
  .openapi('HostDiskUsage');

export type HostDiskUsage = z.infer<typeof HostDiskUsageSchema>;

export const HostEngineStatusSchema = z
  .object({
    dialect: z.literal('postgresql'),
    local_engine: LocalDatabaseEngineSchema,
    postgres_status: ServiceStatusSchema,
    postgres_version: z.string().nullable(),
    valkey_status: ServiceStatusSchema,
    storage_status: ServiceStatusSchema,
  })
  .openapi('HostEngineStatus');

export type HostEngineStatus = z.infer<typeof HostEngineStatusSchema>;

export const HostServerInfoSchema = z
  .object({
    version: z.string().min(1),
    api_version: z.string().min(1),
    node_version: z.string().min(1),
    pid: z.number().int().positive(),
    uptime_seconds: z.number().nonnegative(),
    host: z.string().min(1),
    port: z.number().int().min(0).max(65535),
    auth_base_url: z.string().min(1),
    storage_driver: z.enum(['local-fs', 's3', 'gdrive']),
    data_dir: z.string().min(1),
    blob_dir: z.string().min(1),
    backup_root: z.string().min(1),
    require_auth: z.boolean(),
    local_only_active: z.boolean(),
    active_security_preset: SecurityPresetSchema,
  })
  .openapi('HostServerInfo');

export type HostServerInfo = z.infer<typeof HostServerInfoSchema>;

export const HostTrustBoundaryPostureSchema = z
  .object({
    auth_method: HostAdminAuthMethodSchema,
    token_configured: z.boolean(),
    loopback_only_enforced: z.boolean(),
    loopback_ipc_enabled: z.boolean(),
    workspace_cookies_accepted: z.literal(false),
  })
  .openapi('HostTrustBoundaryPosture');

export type HostTrustBoundaryPosture = z.infer<typeof HostTrustBoundaryPostureSchema>;

export const HostStatusResponseSchema = z
  .object({
    mode: HostingDeploymentModeSchema,
    bootstrap_mode: z.boolean(),
    timestamp: z.string().datetime(),
    engine: HostEngineStatusSchema,
    server: HostServerInfoSchema,
    disk: HostDiskUsageSchema,
    trust_boundary: HostTrustBoundaryPostureSchema,
  })
  .openapi('HostStatusResponse');

export type HostStatusResponse = z.infer<typeof HostStatusResponseSchema>;

// ---------------------------------------------------------------------------
// 2. Bind & LAN HTTPS / TLS Diagnostics (`GET /host-admin/diagnostics/network`)
// ---------------------------------------------------------------------------

export const HostNetworkInterfaceAddressSchema = z
  .object({
    interface_name: z.string().min(1),
    family: z.enum(['IPv4', 'IPv6']),
    address: z.string().min(1),
    cidr: z.string().nullable(),
  })
  .openapi('HostNetworkInterfaceAddress');

export type HostNetworkInterfaceAddress = z.infer<typeof HostNetworkInterfaceAddressSchema>;

export const HostNetworkDiagnosticCheckSchema = z
  .object({
    id: z.string().min(1),
    status: HostDiagnosticSeveritySchema,
    title: z.string().min(1),
    detail: z.string().min(1),
    remediation: z.string().optional(),
  })
  .openapi('HostNetworkDiagnosticCheck');

export type HostNetworkDiagnosticCheck = z.infer<typeof HostNetworkDiagnosticCheckSchema>;

export const HostNetworkDiagnosticsResponseSchema = z
  .object({
    timestamp: z.string().datetime(),
    bind_host: z.string().min(1),
    bind_port: z.number().int().min(0).max(65535),
    is_loopback_bind: z.boolean(),
    is_wildcard_bind: z.boolean(),
    lan_addresses: z.array(HostNetworkInterfaceAddressSchema),
    auth_base_url: z.string().min(1),
    usercontent_origin: z.string().nullable(),
    trust_proxy_configured: z.boolean(),
    require_auth: z.boolean(),
    local_only_active: z.boolean(),
    tls_status: LanTlsStatusSchema,
    pwa_and_webauthn_ready: z.boolean(),
    supported_lan_tls_paths: z.array(LanTlsPathSchema),
    checks: z.array(HostNetworkDiagnosticCheckSchema),
  })
  .openapi('HostNetworkDiagnosticsResponse');

export type HostNetworkDiagnosticsResponse = z.infer<typeof HostNetworkDiagnosticsResponseSchema>;

// ---------------------------------------------------------------------------
// 3. Host Backup Snapshots (`GET/POST /host-admin/backups`)
// ---------------------------------------------------------------------------

export const HostBackupSnapshotSummarySchema = z
  .object({
    id: z.string().regex(HOST_BACKUP_ID_REGEX, 'Invalid backup snapshot identifier'),
    kind: HostBackupKindSchema,
    label: z.string().max(120).nullable(),
    created_at: z.string().datetime(),
    app_version: z.string().min(1),
    database_included: z.boolean(),
    blobs_included: z.boolean(),
    manifest_sha256: z.string().regex(/^[a-f0-9]{64}$/),
    size_bytes: z.number().int().nonnegative(),
    verified: z.boolean(),
    table_counts: z.record(z.string(), z.number().int().nonnegative()).optional(),
  })
  .openapi('HostBackupSnapshotSummary');

export type HostBackupSnapshotSummary = z.infer<typeof HostBackupSnapshotSummarySchema>;

export const HostBackupListResponseSchema = z
  .object({
    object: z.literal('list'),
    backup_root: z.string().min(1),
    results: z.array(HostBackupSnapshotSummarySchema),
  })
  .openapi('HostBackupListResponse');

export type HostBackupListResponse = z.infer<typeof HostBackupListResponseSchema>;

export const CreateHostBackupRequestSchema = z
  .object({
    kind: HostBackupKindSchema.default('full'),
    label: z.string().trim().min(1).max(120).optional(),
    include_blobs: z.boolean().default(true),
  })
  .strict()
  .openapi('CreateHostBackupRequest');

export type CreateHostBackupRequest = z.infer<typeof CreateHostBackupRequestSchema>;

export const CreateHostBackupResponseSchema = z
  .object({
    snapshot: HostBackupSnapshotSummarySchema,
    bootstrap_mode: z.boolean(),
  })
  .openapi('CreateHostBackupResponse');

export type CreateHostBackupResponse = z.infer<typeof CreateHostBackupResponseSchema>;

// ---------------------------------------------------------------------------
// 4. Safe Upgrade & 1-Click Rollback (`GET/POST /host-admin/upgrade/*`)
// ---------------------------------------------------------------------------

export const HostUpgradeStatusResponseSchema = z
  .object({
    current_version: z.string().min(1),
    target_version: z.string().nullable(),
    phase: HostUpgradePhaseSchema,
    pre_upgrade_backup_id: z.string().nullable(),
    last_updated_at: z.string().datetime().nullable(),
    last_health_check_ok: z.boolean().nullable(),
    rollback_available: z.boolean(),
    error_message: z.string().nullable(),
  })
  .openapi('HostUpgradeStatusResponse');

export type HostUpgradeStatusResponse = z.infer<typeof HostUpgradeStatusResponseSchema>;

export const PrepareHostUpgradeRequestSchema = z
  .object({
    target_version: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9._+-]+$/, 'Target version contains invalid characters'),
    label: z.string().trim().min(1).max(120).optional(),
  })
  .strict()
  .openapi('PrepareHostUpgradeRequest');

export type PrepareHostUpgradeRequest = z.infer<typeof PrepareHostUpgradeRequestSchema>;

export const PrepareHostUpgradeResponseSchema = z
  .object({
    upgrade: HostUpgradeStatusResponseSchema,
    pre_upgrade_backup: HostBackupSnapshotSummarySchema,
    health_check_url: z.literal('/health'),
    rollback_ready: z.literal(true),
  })
  .openapi('PrepareHostUpgradeResponse');

export type PrepareHostUpgradeResponse = z.infer<typeof PrepareHostUpgradeResponseSchema>;

export const RollbackHostUpgradeRequestSchema = z
  .object({
    backup_id: z
      .string()
      .trim()
      .regex(HOST_BACKUP_ID_REGEX, 'backup_id must be a safe snapshot identifier'),
    reason: z.string().trim().min(1).max(240).optional(),
  })
  .strict()
  .openapi('RollbackHostUpgradeRequest');

export type RollbackHostUpgradeRequest = z.infer<typeof RollbackHostUpgradeRequestSchema>;

export const RollbackHostUpgradeResponseSchema = z
  .object({
    rolled_back_to_backup_id: z.string().regex(HOST_BACKUP_ID_REGEX),
    verified_manifest_sha256: z.string().regex(/^[a-f0-9]{64}$/),
    upgrade: HostUpgradeStatusResponseSchema,
  })
  .openapi('RollbackHostUpgradeResponse');

export type RollbackHostUpgradeResponse = z.infer<typeof RollbackHostUpgradeResponseSchema>;

// ---------------------------------------------------------------------------
// 5. Visual Storage Migration Wizard (`local-fs` <-> `s3` <-> `gdrive`)
//    (`GET/POST /host-admin/storage/migrations`, `POST /host-admin/storage/cutover`)
// ---------------------------------------------------------------------------

export const HOST_ENTITY_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

export const StorageDriverSchema = z.enum(['local-fs', 's3', 'gdrive']).openapi('StorageDriver');

export type StorageDriver = z.infer<typeof StorageDriverSchema>;

export const StorageTargetConfigSchema = z
  .discriminatedUnion('driver', [
    z.object({
      driver: z.literal('local-fs'),
      root_dir: z.string().trim().min(1).max(512),
    }),
    z.object({
      driver: z.literal('s3'),
      bucket: z
        .string()
        .trim()
        .min(1)
        .max(128)
        .regex(/^[a-zA-Z0-9._-]+$/, 'S3 bucket contains invalid characters'),
      region: z.string().trim().min(1).max(64).default('us-east-1'),
      endpoint: z.string().trim().url().max(512).optional(),
      access_key_id: z.string().trim().min(1).max(256).optional(),
      secret_access_key: z.string().min(1).max(512).optional(),
      force_path_style: z.boolean().default(true),
    }),
    z.object({
      driver: z.literal('gdrive'),
      folder_id: z.string().trim().min(1).max(256),
      access_token: z.string().min(1).max(4096).optional(),
      oauth_client_id: z.string().trim().min(1).max(256).optional(),
      oauth_client_secret: z.string().min(1).max(512).optional(),
      oauth_refresh_token: z.string().min(1).max(4096).optional(),
      oauth_token_url: z.string().trim().url().max(512).optional(),
      api_base_url: z.string().trim().url().max(512).optional(),
      upload_base_url: z.string().trim().url().max(512).optional(),
    }),
  ])
  .openapi('StorageTargetConfig');

export type StorageTargetConfig = z.infer<typeof StorageTargetConfigSchema>;

export const HostStorageActiveConfigSchema = z
  .object({
    driver: StorageDriverSchema,
    redacted_uri: z.string().min(1),
    has_secrets: z.boolean(),
    updated_at: z.string().datetime().nullable(),
    cutover_from_job_id: z.string().regex(HOST_ENTITY_ID_REGEX).nullable(),
    env_snippet_redacted: z.string().min(1),
  })
  .openapi('HostStorageActiveConfig');

export type HostStorageActiveConfig = z.infer<typeof HostStorageActiveConfigSchema>;

export const StartStorageMigrationRequestSchema = z
  .object({
    source: StorageTargetConfigSchema.optional(),
    destination: StorageTargetConfigSchema,
    prefix: z.string().trim().min(1).max(256).default('blobs/sha256/'),
    dry_run: z.boolean().default(false),
    verify: z.boolean().default(true),
    concurrency: z.number().int().min(1).max(16).default(4),
    async: z.boolean().default(false),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (!val.dry_run && !val.verify) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['verify'],
        message:
          'Mandatory SHA-256 readback verification (verify: true) is required for live storage migrations',
      });
    }
  })
  .openapi('StartStorageMigrationRequest');

export type StartStorageMigrationRequest = z.infer<typeof StartStorageMigrationRequestSchema>;

export const StorageMigrationJobStatusSchema = z
  .enum(['running', 'completed', 'failed'])
  .openapi('StorageMigrationJobStatus');

export type StorageMigrationJobStatus = z.infer<typeof StorageMigrationJobStatusSchema>;

export const StorageMigrationFailureSchema = z
  .object({
    key: z.string().min(1),
    error: z.string().min(1),
  })
  .openapi('StorageMigrationFailure');

export type StorageMigrationFailure = z.infer<typeof StorageMigrationFailureSchema>;

export const StorageMigrationEventSchema = z
  .object({
    key: z.string().min(1),
    action: z.enum(['migrated', 'skipped', 'verified', 'failed']),
    bytes: z.number().int().nonnegative().optional(),
    error: z.string().optional(),
    timestamp: z.string().datetime(),
  })
  .openapi('StorageMigrationEvent');

export type StorageMigrationEvent = z.infer<typeof StorageMigrationEventSchema>;

export const StorageMigrationJobSchema = z
  .object({
    id: z.string().regex(HOST_ENTITY_ID_REGEX),
    status: StorageMigrationJobStatusSchema,
    source_driver: StorageDriverSchema,
    destination_driver: StorageDriverSchema,
    source_uri_redacted: z.string().min(1),
    destination_uri_redacted: z.string().min(1),
    prefix: z.string().min(1),
    dry_run: z.boolean(),
    verify: z.boolean(),
    total_scanned: z.number().int().nonnegative(),
    processed_count: z.number().int().nonnegative(),
    migrated: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    verified: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    bytes_transferred: z.number().int().nonnegative(),
    percent: z.number().min(0).max(100),
    duration_ms: z.number().int().nonnegative(),
    started_at: z.string().datetime(),
    completed_at: z.string().datetime().nullable(),
    cutover_eligible: z.boolean(),
    cutover_block_reason: z.string().nullable(),
    failures: z.array(StorageMigrationFailureSchema),
    recent_events: z.array(StorageMigrationEventSchema),
  })
  .openapi('StorageMigrationJob');

export type StorageMigrationJob = z.infer<typeof StorageMigrationJobSchema>;

export const StorageMigrationListResponseSchema = z
  .object({
    object: z.literal('list'),
    active_storage: HostStorageActiveConfigSchema,
    results: z.array(StorageMigrationJobSchema),
  })
  .openapi('StorageMigrationListResponse');

export type StorageMigrationListResponse = z.infer<typeof StorageMigrationListResponseSchema>;

export const StorageCutoverRequestSchema = z
  .object({
    job_id: z.string().trim().regex(HOST_ENTITY_ID_REGEX, 'Invalid migration job identifier'),
    confirm_driver: StorageDriverSchema,
  })
  .strict()
  .openapi('StorageCutoverRequest');

export type StorageCutoverRequest = z.infer<typeof StorageCutoverRequestSchema>;

export const StorageCutoverResponseSchema = z
  .object({
    switched: z.literal(true),
    previous_driver: StorageDriverSchema,
    active_storage: HostStorageActiveConfigSchema,
    verified_job_id: z.string().regex(HOST_ENTITY_ID_REGEX),
    verified_blob_count: z.number().int().nonnegative(),
    restart_required: z.boolean(),
    env_snippet_redacted: z.string().min(1),
  })
  .openapi('StorageCutoverResponse');

export type StorageCutoverResponse = z.infer<typeof StorageCutoverResponseSchema>;

// ---------------------------------------------------------------------------
// 6. Tier-3 `rclone` Remotes, Backup/Mirror Schedule & 5-Gate Restore Drill
//    (`GET/PUT /host-admin/dr/config`, `POST/DELETE /host-admin/dr/remotes/*`,
//     `GET/POST /host-admin/dr/restore-drill*`)
// ---------------------------------------------------------------------------

export const CRON_5_FIELD_REGEX = /^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)$/;

export const RcloneRemoteTypeSchema = z
  .enum(['s3', 'r2', 'b2', 'gdrive', 'sftp', 'webdav', 'local'])
  .openapi('RcloneRemoteType');

export type RcloneRemoteType = z.infer<typeof RcloneRemoteTypeSchema>;

export const RcloneRemoteSecretsInputSchema = z
  .object({
    access_key_id: z.string().min(1).max(256).optional(),
    secret_access_key: z.string().min(1).max(512).optional(),
    password: z.string().min(1).max(512).optional(),
    token: z.string().min(1).max(4096).optional(),
    client_secret: z.string().min(1).max(512).optional(),
    crypt_password: z.string().min(1).max(512).optional(),
  })
  .strict()
  .openapi('RcloneRemoteSecretsInput');

export type RcloneRemoteSecretsInput = z.infer<typeof RcloneRemoteSecretsInputSchema>;

export const UpsertRcloneRemoteRequestSchema = z
  .object({
    id: z.string().trim().regex(HOST_ENTITY_ID_REGEX).optional(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/, 'Remote name must be alphanumeric with - or _'),
    type: RcloneRemoteTypeSchema,
    target_path: z.string().trim().min(1).max(256),
    endpoint: z.string().trim().url().max(512).optional(),
    region: z.string().trim().min(1).max(64).optional(),
    bucket: z.string().trim().min(1).max(128).optional(),
    folder_id: z.string().trim().min(1).max(256).optional(),
    host: z.string().trim().min(1).max(256).optional(),
    username: z.string().trim().min(1).max(128).optional(),
    encrypt_with_crypt: z.boolean().default(true),
    secrets: RcloneRemoteSecretsInputSchema.optional(),
  })
  .strict()
  .openapi('UpsertRcloneRemoteRequest');

export type UpsertRcloneRemoteRequest = z.infer<typeof UpsertRcloneRemoteRequestSchema>;

export const RcloneRemoteSummarySchema = z
  .object({
    id: z.string().regex(HOST_ENTITY_ID_REGEX),
    name: z.string().min(1).max(64),
    type: RcloneRemoteTypeSchema,
    target_path: z.string().min(1),
    endpoint: z.string().nullable(),
    region: z.string().nullable(),
    bucket: z.string().nullable(),
    folder_id: z.string().nullable(),
    host: z.string().nullable(),
    username: z.string().nullable(),
    encrypt_with_crypt: z.boolean(),
    has_secrets: z.boolean(),
    secret_keys_configured: z.array(z.string()),
    redacted_target: z.string().min(1),
    last_tested_at: z.string().datetime().nullable(),
    last_test_ok: z.boolean().nullable(),
    last_test_detail: z.string().nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('RcloneRemoteSummary');

export type RcloneRemoteSummary = z.infer<typeof RcloneRemoteSummarySchema>;

export const RcloneRemoteTestResponseSchema = z
  .object({
    remote_id: z.string().regex(HOST_ENTITY_ID_REGEX),
    ok: z.boolean(),
    redacted_target: z.string().min(1),
    checked_at: z.string().datetime(),
    detail: z.string().min(1),
    command_preview: z.string().min(1),
  })
  .openapi('RcloneRemoteTestResponse');

export type RcloneRemoteTestResponse = z.infer<typeof RcloneRemoteTestResponseSchema>;

export const HostDrScheduleConfigSchema = z
  .object({
    nightly_backup_enabled: z.boolean().default(true),
    nightly_backup_cron: z
      .string()
      .trim()
      .regex(CRON_5_FIELD_REGEX, 'Expected a standard 5-field cron expression (e.g. "0 2 * * *")')
      .default('0 2 * * *'),
    include_blobs: z.boolean().default(true),
    retention_days: z.number().int().min(1).max(3650).default(30),
    rclone_sync_enabled: z.boolean().default(false),
    rclone_remote_id: z.string().regex(HOST_ENTITY_ID_REGEX).nullable().default(null),
    obsidian_mirror_enabled: z.boolean().default(false),
    obsidian_mirror_cron: z
      .string()
      .trim()
      .regex(CRON_5_FIELD_REGEX, 'Expected a standard 5-field cron expression (e.g. "30 2 * * *")')
      .default('30 2 * * *'),
    obsidian_mirror_workspace_id: z.string().trim().max(128).nullable().default(null),
    obsidian_mirror_out_dir: z.string().trim().max(512).nullable().default(null),
    updated_at: z.string().datetime().nullable().optional(),
  })
  .openapi('HostDrScheduleConfig');

export type HostDrScheduleConfig = z.infer<typeof HostDrScheduleConfigSchema>;

export const UpdateHostDrScheduleRequestSchema = z
  .object({
    nightly_backup_enabled: z.boolean().optional(),
    nightly_backup_cron: z
      .string()
      .trim()
      .regex(CRON_5_FIELD_REGEX, 'Expected a standard 5-field cron expression')
      .optional(),
    include_blobs: z.boolean().optional(),
    retention_days: z.number().int().min(1).max(3650).optional(),
    rclone_sync_enabled: z.boolean().optional(),
    rclone_remote_id: z.string().regex(HOST_ENTITY_ID_REGEX).nullable().optional(),
    obsidian_mirror_enabled: z.boolean().optional(),
    obsidian_mirror_cron: z
      .string()
      .trim()
      .regex(CRON_5_FIELD_REGEX, 'Expected a standard 5-field cron expression')
      .optional(),
    obsidian_mirror_workspace_id: z.string().trim().max(128).nullable().optional(),
    obsidian_mirror_out_dir: z.string().trim().max(512).nullable().optional(),
  })
  .strict()
  .openapi('UpdateHostDrScheduleRequest');

export type UpdateHostDrScheduleRequest = z.infer<typeof UpdateHostDrScheduleRequestSchema>;

export const RestoreDrillGateIdSchema = z
  .enum([
    'dump_checksum',
    'pg_restore',
    'row_counts_match',
    'blob_integrity',
    'yesson_health_check',
  ])
  .openapi('RestoreDrillGateId');

export type RestoreDrillGateId = z.infer<typeof RestoreDrillGateIdSchema>;

export const RestoreDrillGateResultSchema = z
  .object({
    id: RestoreDrillGateIdSchema,
    label: z.string().min(1),
    status: z.enum(['pass', 'fail']),
    detail: z.string().min(1),
    duration_ms: z.number().int().nonnegative(),
  })
  .openapi('RestoreDrillGateResult');

export type RestoreDrillGateResult = z.infer<typeof RestoreDrillGateResultSchema>;

export const RunRestoreDrillRequestSchema = z
  .object({
    backup_id: z
      .string()
      .trim()
      .regex(HOST_BACKUP_ID_REGEX, 'backup_id must be a safe snapshot identifier')
      .optional(),
  })
  .strict()
  .openapi('RunRestoreDrillRequest');

export type RunRestoreDrillRequest = z.infer<typeof RunRestoreDrillRequestSchema>;

export const HostRestoreDrillReportSchema = z
  .object({
    id: z.string().regex(HOST_ENTITY_ID_REGEX),
    snapshot_id: z.string().regex(HOST_BACKUP_ID_REGEX),
    status: z.enum(['pass', 'fail']),
    started_at: z.string().datetime(),
    completed_at: z.string().datetime(),
    duration_ms: z.number().int().nonnegative(),
    verified_blobs: z.number().int().nonnegative(),
    gates: z.array(RestoreDrillGateResultSchema).length(5),
    errors: z.array(z.string()),
    summary: z.string().min(1),
  })
  .openapi('HostRestoreDrillReport');

export type HostRestoreDrillReport = z.infer<typeof HostRestoreDrillReportSchema>;

export const HostRestoreDrillListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(HostRestoreDrillReportSchema),
  })
  .openapi('HostRestoreDrillListResponse');

export type HostRestoreDrillListResponse = z.infer<typeof HostRestoreDrillListResponseSchema>;

export const HostDrConfigResponseSchema = z
  .object({
    schedule: HostDrScheduleConfigSchema,
    remotes: z.array(RcloneRemoteSummarySchema),
    rclone_binary_available: z.boolean(),
    rclone_version: z.string().nullable(),
    recent_drills: z.array(HostRestoreDrillReportSchema),
  })
  .openapi('HostDrConfigResponse');

export type HostDrConfigResponse = z.infer<typeof HostDrConfigResponseSchema>;

export const DeleteRcloneRemoteResponseSchema = z
  .object({
    deleted: z.literal(true),
    remote_id: z.string().regex(HOST_ENTITY_ID_REGEX),
  })
  .openapi('DeleteRcloneRemoteResponse');

export type DeleteRcloneRemoteResponse = z.infer<typeof DeleteRcloneRemoteResponseSchema>;

// ---------------------------------------------------------------------------
// 7. Guided Host Mode Switcher (`Offline -> Local Host -> NAS/VPS`)
//    (`POST /host-admin/mode-switch/plan`, `POST /host-admin/mode-switch/execute`)
// ---------------------------------------------------------------------------

export const HostSwitchModeSchema = z
  .enum(['offline_local_only', 'local_lan', 'nas_server', 'cloud_vps'])
  .openapi('HostSwitchMode');

export type HostSwitchMode = z.infer<typeof HostSwitchModeSchema>;

export const HostModeSwitchStepSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    status: z.enum(['completed', 'ready', 'action_required', 'blocked']),
    detail: z.string().min(1),
    command: z.string().optional(),
  })
  .openapi('HostModeSwitchStep');

export type HostModeSwitchStep = z.infer<typeof HostModeSwitchStepSchema>;

export const HostModeSwitchPlanRequestSchema = z
  .object({
    source_mode: HostSwitchModeSchema,
    target_mode: HostSwitchModeSchema,
    target_origin: z.string().trim().url().max(256).optional(),
    target_storage_driver: StorageDriverSchema.optional(),
    target_storage_uri: z.string().trim().min(1).max(512).optional(),
    include_blobs: z.boolean().default(true),
    create_verified_snapshot: z.boolean().default(true),
    existing_backup_id: z.string().trim().regex(HOST_BACKUP_ID_REGEX).optional(),
    migration_job_id: z.string().trim().regex(HOST_ENTITY_ID_REGEX).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.source_mode === val.target_mode) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['target_mode'],
        message: 'Target host mode must differ from source host mode',
      });
    }
  })
  .openapi('HostModeSwitchPlanRequest');

export type HostModeSwitchPlanRequest = z.infer<typeof HostModeSwitchPlanRequestSchema>;

export const HostModeSwitchPlanResponseSchema = z
  .object({
    plan_id: z.string().regex(HOST_ENTITY_ID_REGEX),
    created_at: z.string().datetime(),
    source_mode: HostSwitchModeSchema,
    target_mode: HostSwitchModeSchema,
    target_origin: z.string().min(1),
    target_storage_driver: StorageDriverSchema,
    target_storage_uri_redacted: z.string().nullable(),
    transfer_snapshot: HostBackupSnapshotSummarySchema,
    migration_job_id: z.string().regex(HOST_ENTITY_ID_REGEX).nullable(),
    migration_verified: z.boolean().nullable(),
    security_changes: z.array(z.string()),
    steps: z.array(HostModeSwitchStepSchema),
    env_template_redacted: z.string().min(1),
    ready_to_execute: z.boolean(),
    block_reason: z.string().nullable(),
  })
  .openapi('HostModeSwitchPlanResponse');

export type HostModeSwitchPlanResponse = z.infer<typeof HostModeSwitchPlanResponseSchema>;

export const HostModeSwitchExecuteRequestSchema = z
  .object({
    backup_id: z
      .string()
      .trim()
      .regex(HOST_BACKUP_ID_REGEX, 'backup_id must be a safe snapshot identifier'),
    source_mode: HostSwitchModeSchema,
    target_mode: HostSwitchModeSchema,
    target_origin: z.string().trim().url().max(256).optional(),
    migration_job_id: z.string().trim().regex(HOST_ENTITY_ID_REGEX).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.source_mode === val.target_mode) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['target_mode'],
        message: 'Target host mode must differ from source host mode',
      });
    }
  })
  .openapi('HostModeSwitchExecuteRequest');

export type HostModeSwitchExecuteRequest = z.infer<typeof HostModeSwitchExecuteRequestSchema>;

export const HostModeSwitchExecuteResponseSchema = z
  .object({
    switched_at: z.string().datetime(),
    source_mode: HostSwitchModeSchema,
    target_mode: HostSwitchModeSchema,
    verified_backup_id: z.string().regex(HOST_BACKUP_ID_REGEX),
    verified_manifest_sha256: z.string().regex(/^[a-f0-9]{64}$/),
    verified_blob_count: z.number().int().nonnegative(),
    target_origin: z.string().min(1),
    post_switch_health_url: z.literal('/health'),
    rollback_backup_id: z.string().regex(HOST_BACKUP_ID_REGEX),
    next_actions: z.array(z.string()),
  })
  .openapi('HostModeSwitchExecuteResponse');

export type HostModeSwitchExecuteResponse = z.infer<typeof HostModeSwitchExecuteResponseSchema>;

// ---------------------------------------------------------------------------
// 8. Google Drive Tier-2/3 Production GA (ADR-0010 Option A — Zero CASA)
//    (`GET/PUT /host-admin/gdrive/config`, `POST /host-admin/gdrive/test`)
// ---------------------------------------------------------------------------

export const GDriveAuthModeSchema = z
  .enum(['byo_oauth', 'rclone_s3_bridge'])
  .openapi('GDriveAuthMode');

export type GDriveAuthMode = z.infer<typeof GDriveAuthModeSchema>;

export const GDriveConfigSecretsInputSchema = z
  .object({
    client_secret: z.string().min(1).max(512).optional(),
    refresh_token: z.string().min(1).max(4096).optional(),
    access_token: z.string().min(1).max(4096).optional(),
    rclone_s3_access_key_id: z.string().min(1).max(256).optional(),
    rclone_s3_secret_access_key: z.string().min(1).max(512).optional(),
    crypt_password: z.string().min(1).max(512).optional(),
  })
  .strict()
  .openapi('GDriveConfigSecretsInput');

export type GDriveConfigSecretsInput = z.infer<typeof GDriveConfigSecretsInputSchema>;

export const UpsertGDriveConfigRequestSchema = z
  .object({
    mode: GDriveAuthModeSchema,
    tier2_enabled: z.boolean().default(true),
    tier3_rclone_enabled: z.boolean().default(true),
    folder_id: z.string().trim().min(1).max(256).default('root'),
    oauth_client_id: z.string().trim().min(1).max(256).nullable().optional(),
    oauth_token_url: z.string().trim().url().max(512).nullable().optional(),
    api_base_url: z.string().trim().url().max(512).nullable().optional(),
    upload_base_url: z.string().trim().url().max(512).nullable().optional(),
    rclone_s3_endpoint: z.string().trim().url().max(512).nullable().optional(),
    rclone_s3_bucket: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(/^[a-zA-Z0-9._-]+$/, 'Bucket name contains invalid characters')
      .default('yesson-blobs'),
    rclone_remote_name: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/, 'Remote name must be alphanumeric with - or _')
      .default('gdrive'),
    backup_target_path: z.string().trim().min(1).max(256).default('yesson-backups'),
    obsidian_mirror_enabled: z.boolean().default(true),
    obsidian_mirror_path: z.string().trim().min(1).max(256).default('yesson-obsidian-mirror'),
    encrypt_with_crypt: z.boolean().default(true),
    sync_dr_remote: z.boolean().default(true),
    secrets: GDriveConfigSecretsInputSchema.optional(),
  })
  .strict()
  .openapi('UpsertGDriveConfigRequest');

export type UpsertGDriveConfigRequest = z.infer<typeof UpsertGDriveConfigRequestSchema>;

export const GDriveQuotaInfoSchema = z
  .object({
    limit_bytes: z.number().int().nonnegative().nullable(),
    usage_bytes: z.number().int().nonnegative().nullable(),
    usage_in_drive_bytes: z.number().int().nonnegative().nullable(),
    usage_in_drive_trash_bytes: z.number().int().nonnegative().nullable(),
    free_bytes: z.number().int().nonnegative().nullable(),
    used_percent: z.number().min(0).max(100).nullable(),
  })
  .openapi('GDriveQuotaInfo');

export type GDriveQuotaInfo = z.infer<typeof GDriveQuotaInfoSchema>;

export const GDriveTestResultSchema = z
  .object({
    ok: z.boolean(),
    mode: GDriveAuthModeSchema,
    checked_at: z.string().datetime(),
    latency_ms: z.number().int().nonnegative(),
    account_email: z.string().nullable(),
    folder_id: z.string().nullable(),
    folder_name: z.string().nullable(),
    folder_writable: z.boolean().nullable(),
    quota: GDriveQuotaInfoSchema.nullable(),
    detail: z.string().min(1),
    zero_casa_verified: z.literal(true),
  })
  .openapi('GDriveTestResult');

export type GDriveTestResult = z.infer<typeof GDriveTestResultSchema>;

export const GDriveGeneratedSnippetsSchema = z
  .object({
    env_snippet_redacted: z.string().min(1),
    rclone_serve_s3_command: z.string().min(1),
    rclone_crypt_config_redacted: z.string().min(1),
    backup_and_mirror_command: z.string().min(1),
    storage_migrate_command: z.string().min(1),
  })
  .openapi('GDriveGeneratedSnippets');

export type GDriveGeneratedSnippets = z.infer<typeof GDriveGeneratedSnippetsSchema>;

export const GDriveConfigResponseSchema = z
  .object({
    configured: z.boolean(),
    mode: GDriveAuthModeSchema,
    tier2_enabled: z.boolean(),
    tier3_rclone_enabled: z.boolean(),
    folder_id: z.string().min(1),
    oauth_client_id: z.string().nullable(),
    oauth_token_url: z.string().nullable(),
    api_base_url: z.string().nullable(),
    upload_base_url: z.string().nullable(),
    rclone_s3_endpoint: z.string().nullable(),
    rclone_s3_bucket: z.string().min(1),
    rclone_remote_name: z.string().min(1),
    backup_target_path: z.string().min(1),
    obsidian_mirror_enabled: z.boolean(),
    obsidian_mirror_path: z.string().min(1),
    encrypt_with_crypt: z.boolean(),
    has_secrets: z.boolean(),
    secret_keys_configured: z.array(z.string()),
    dr_remote_id: z.string().regex(HOST_ENTITY_ID_REGEX).nullable(),
    zero_casa_attestation: z.string().min(1),
    last_test: GDriveTestResultSchema.nullable(),
    snippets: GDriveGeneratedSnippetsSchema,
    updated_at: z.string().datetime().nullable(),
  })
  .openapi('GDriveConfigResponse');

export type GDriveConfigResponse = z.infer<typeof GDriveConfigResponseSchema>;

export const TestGDriveConnectivityRequestSchema = z
  .object({
    mode: GDriveAuthModeSchema.optional(),
    folder_id: z.string().trim().min(1).max(256).optional(),
    rclone_s3_endpoint: z.string().trim().url().max(512).optional(),
    rclone_s3_bucket: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(/^[a-zA-Z0-9._-]+$/)
      .optional(),
  })
  .strict()
  .openapi('TestGDriveConnectivityRequest');

export type TestGDriveConnectivityRequest = z.infer<typeof TestGDriveConnectivityRequestSchema>;

// ---------------------------------------------------------------------------
// 9. Stable Release Update Checker (`GET /host-admin/updates/check` — ADR-0016)
// ---------------------------------------------------------------------------

export const HostUpdatesCheckStatusSchema = z
  .enum(['up_to_date', 'update_available', 'disabled_local_only', 'unavailable'])
  .openapi('HostUpdatesCheckStatus');

export type HostUpdatesCheckStatus = z.infer<typeof HostUpdatesCheckStatusSchema>;

export const HostUpdatesCheckResponseSchema = z
  .object({
    status: HostUpdatesCheckStatusSchema,
    current_version: z.string().min(1),
    latest_version: z.string().nullable(),
    latest_tag: z.string().nullable(),
    update_available: z.boolean(),
    release_url: z.string().nullable(),
    release_notes: z.string().nullable(),
    published_at: z.string().datetime().nullable(),
    checked_at: z.string().datetime(),
    outbound_disabled_reason: z.string().nullable(),
    error: z.string().nullable(),
  })
  .openapi('HostUpdatesCheckResponse');

export type HostUpdatesCheckResponse = z.infer<typeof HostUpdatesCheckResponseSchema>;
