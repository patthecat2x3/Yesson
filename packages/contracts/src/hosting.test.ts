import { describe, expect, it } from 'vitest';
import {
  CreateHostBackupRequestSchema,
  GDriveConfigResponseSchema,
  HostModeSwitchPlanRequestSchema,
  HostStatusResponseSchema,
  PrepareHostUpgradeRequestSchema,
  RollbackHostUpgradeRequestSchema,
  StartStorageMigrationRequestSchema,
  UpsertGDriveConfigRequestSchema,
  UpsertRcloneRemoteRequestSchema,
  buildOpenApiDocument,
} from './index.js';

describe('@yesson/contracts hosting control plane', () => {
  it('validates host status, backup, and upgrade request/response schemas', () => {
    const status = HostStatusResponseSchema.parse({
      mode: 'offline_local_only',
      bootstrap_mode: false,
      timestamp: new Date().toISOString(),
      engine: {
        dialect: 'postgresql',
        local_engine: 'postgres_17_sidecar',
        postgres_status: 'up',
        postgres_version: 'PostgreSQL 17.12',
        valkey_status: 'unconfigured',
        storage_status: 'up',
      },
      server: {
        version: '0.1.0',
        api_version: '2026-01-01',
        node_version: process.version,
        pid: process.pid,
        uptime_seconds: 1.25,
        host: '127.0.0.1',
        port: 3001,
        auth_base_url: 'http://127.0.0.1:3001',
        storage_driver: 'local-fs',
        data_dir: '/data',
        blob_dir: '/data/blobs',
        backup_root: '/data/backups',
        require_auth: true,
        local_only_active: true,
        active_security_preset: 'local_only',
      },
      disk: {
        path: '/data',
        exists: true,
        free_bytes: 1024,
        total_bytes: 4096,
        available_percent: 25,
      },
      trust_boundary: {
        auth_method: 'host_token',
        token_configured: true,
        loopback_only_enforced: true,
        loopback_ipc_enabled: false,
        workspace_cookies_accepted: false,
      },
    });
    expect(status.trust_boundary.workspace_cookies_accepted).toBe(false);

    expect(CreateHostBackupRequestSchema.parse({})).toEqual({
      kind: 'full',
      include_blobs: true,
    });
    expect(PrepareHostUpgradeRequestSchema.parse({ target_version: '0.2.0' })).toEqual({
      target_version: '0.2.0',
    });

    // Reject path traversal in rollback backup_id
    expect(RollbackHostUpgradeRequestSchema.safeParse({ backup_id: '../etc/passwd' }).success).toBe(
      false,
    );
    expect(
      RollbackHostUpgradeRequestSchema.safeParse({ backup_id: '20261227-120000-pre-upgrade' })
        .success,
    ).toBe(true);
  });

  it('enforces mandatory SHA-256 --verify on live storage migrations and validates DR / mode-switch schemas', () => {
    // Reject live migration with verify: false
    const badLive = StartStorageMigrationRequestSchema.safeParse({
      destination: { driver: 's3', bucket: 'yesson-blobs' },
      dry_run: false,
      verify: false,
    });
    expect(badLive.success).toBe(false);

    // Allow dry-run scan
    const okDry = StartStorageMigrationRequestSchema.parse({
      destination: { driver: 's3', bucket: 'yesson-blobs' },
      dry_run: true,
    });
    expect(okDry.verify).toBe(true);
    expect(okDry.dry_run).toBe(true);

    // Reject same source & target host mode
    expect(
      HostModeSwitchPlanRequestSchema.safeParse({
        source_mode: 'offline_local_only',
        target_mode: 'offline_local_only',
      }).success,
    ).toBe(false);

    // Validate rclone remote input
    const remote = UpsertRcloneRemoteRequestSchema.parse({
      name: 'offsite-r2',
      type: 'r2',
      target_path: 'yesson/prod',
      bucket: 'yesson-dr',
      secrets: { secret_access_key: 'super-secret' },
    });
    expect(remote.encrypt_with_crypt).toBe(true);

    // Validate Google Drive Tier-2/3 GA config input (BYO OAuth & rclone S3 bridge)
    const gdriveOAuth = UpsertGDriveConfigRequestSchema.parse({
      mode: 'byo_oauth',
      folder_id: 'folder-abc123',
      oauth_client_id: '12345.apps.googleusercontent.com',
      secrets: {
        client_secret: 'byo-client-secret',
        refresh_token: 'byo-refresh-token',
        crypt_password: 'rclone-crypt-password',
      },
    });
    expect(gdriveOAuth.tier2_enabled).toBe(true);
    expect(gdriveOAuth.tier3_rclone_enabled).toBe(true);
    expect(gdriveOAuth.encrypt_with_crypt).toBe(true);
    expect(gdriveOAuth.obsidian_mirror_enabled).toBe(true);

    const gdriveS3 = UpsertGDriveConfigRequestSchema.parse({
      mode: 'rclone_s3_bridge',
      rclone_s3_endpoint: 'http://127.0.0.1:8080',
      rclone_s3_bucket: 'yesson-blobs',
    });
    expect(gdriveS3.mode).toBe('rclone_s3_bridge');
    expect(GDriveConfigResponseSchema).toBeDefined();
  });

  it('registers all /host-admin/* endpoints and hostAdminBearerAuth in OpenAPI 3.1', () => {
    const doc = buildOpenApiDocument({ version: '0.1.0' });
    expect(doc.paths?.['/host-admin/status']?.get).toBeDefined();
    expect(doc.paths?.['/host-admin/diagnostics/network']?.get).toBeDefined();
    expect(doc.paths?.['/host-admin/backups']?.get).toBeDefined();
    expect(doc.paths?.['/host-admin/backups']?.post).toBeDefined();
    expect(doc.paths?.['/host-admin/upgrade/status']?.get).toBeDefined();
    expect(doc.paths?.['/host-admin/upgrade/prepare']?.post).toBeDefined();
    expect(doc.paths?.['/host-admin/upgrade/rollback']?.post).toBeDefined();
    expect(doc.paths?.['/host-admin/storage/migrations']?.get).toBeDefined();
    expect(doc.paths?.['/host-admin/storage/migrations']?.post).toBeDefined();
    expect(doc.paths?.['/host-admin/storage/migrations/{jobId}']?.get).toBeDefined();
    expect(doc.paths?.['/host-admin/storage/cutover']?.post).toBeDefined();
    expect(doc.paths?.['/host-admin/dr/config']?.get).toBeDefined();
    expect(doc.paths?.['/host-admin/dr/config']?.put).toBeDefined();
    expect(doc.paths?.['/host-admin/dr/remotes']?.post).toBeDefined();
    expect(doc.paths?.['/host-admin/dr/remotes/{remoteId}']?.delete).toBeDefined();
    expect(doc.paths?.['/host-admin/dr/remotes/{remoteId}/test']?.post).toBeDefined();
    expect(doc.paths?.['/host-admin/dr/restore-drills']?.get).toBeDefined();
    expect(doc.paths?.['/host-admin/dr/restore-drill']?.post).toBeDefined();
    expect(doc.paths?.['/host-admin/mode-switch/plan']?.post).toBeDefined();
    expect(doc.paths?.['/host-admin/mode-switch/execute']?.post).toBeDefined();
    expect(doc.paths?.['/host-admin/gdrive/config']?.get).toBeDefined();
    expect(doc.paths?.['/host-admin/gdrive/config']?.put).toBeDefined();
    expect(doc.paths?.['/host-admin/gdrive/test']?.post).toBeDefined();
  });
});
