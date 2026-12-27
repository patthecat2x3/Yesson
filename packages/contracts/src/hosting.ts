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
