import { describe, expect, it, vi } from 'vitest';
import {
  buildFirewallChecklist,
  buildHostAdminHeaders,
  buildLanConnectUrls,
  buildLanHttpsGuide,
  buildObsidianMirrorCliCommand,
  createDefaultNasBundleConfig,
  cutoverStorageDriver,
  fetchGDriveConfig,
  fetchHostStatus,
  formatBytes,
  formatUptime,
  generateNasDeploymentBundle,
  type HostingApiError,
  probeWorkspaceCookieIsolation,
  renderLanQrSvg,
  runRestoreDrill,
  saveGDriveConfig,
  startStorageMigration,
  suggestNextReleaseVersion,
  testGDriveConnectivity,
} from './hosting';

describe('P-M16-03: Hosting Portal Client, QR, Guides & NAS Bundle Generator', () => {
  it('builds strict host-admin headers and sends credentials: omit (never workspace cookies or query tokens)', async () => {
    expect(buildHostAdminHeaders({ mode: 'host_token', token: '  secret-token  ' })).toEqual({
      'X-Host-Admin-Token': 'secret-token',
    });
    expect(buildHostAdminHeaders({ mode: 'local_ipc' })).toEqual({
      'X-Yesson-Host-Ipc': '1',
    });
    expect(buildHostAdminHeaders({ mode: 'none' })).toEqual({});

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          mode: 'bootstrap',
          bootstrap_mode: true,
          timestamp: '2026-12-28T12:00:00.000Z',
          engine: {
            dialect: 'postgresql',
            local_engine: 'postgres_17_sidecar',
            postgres_status: 'unconfigured',
            postgres_version: null,
            valkey_status: 'unconfigured',
            storage_status: 'up',
          },
          server: {
            version: '0.1.0',
            api_version: '2026-03-11',
            node_version: 'v22.0.0',
            pid: 1234,
            uptime_seconds: 42,
            host: '127.0.0.1',
            port: 3001,
            auth_base_url: 'http://127.0.0.1:3001',
            storage_driver: 'local-fs',
            data_dir: '/var/lib/yesson',
            blob_dir: '/var/lib/yesson/blobs',
            backup_root: '/var/lib/yesson/backups',
            require_auth: true,
            local_only_active: false,
            active_security_preset: 'medium',
          },
          disk: {
            path: '/var/lib/yesson',
            exists: true,
            free_bytes: 50_000_000_000,
            total_bytes: 100_000_000_000,
            available_percent: 50,
          },
          trust_boundary: {
            auth_method: 'host_token',
            token_configured: true,
            loopback_only_enforced: true,
            loopback_ipc_enabled: false,
            workspace_cookies_accepted: false,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const status = await fetchHostStatus(
      { mode: 'host_token', token: '0123456789abcdef0123456789abcdef' },
      'http://127.0.0.1:3001',
      mockFetch as unknown as typeof fetch,
    );

    expect(status.bootstrap_mode).toBe(true);
    expect(status.trust_boundary.workspace_cookies_accepted).toBe(false);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe('http://127.0.0.1:3001/host-admin/status');
    expect(calledUrl).not.toContain('token');
    expect(init.credentials).toBe('omit');
    expect((init.headers as Record<string, string>)['X-Host-Admin-Token']).toBe(
      '0123456789abcdef0123456789abcdef',
    );
  });

  it('verifies workspace cookie isolation returns isolated=true on HTTP 403 and fails on HTTP 200', async () => {
    const fetch403 = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          details: { reason: 'host_admin_workspace_cookie_forbidden' },
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const okProbe = await probeWorkspaceCookieIsolation(
      'http://127.0.0.1:3001',
      fetch403 as unknown as typeof fetch,
    );
    expect(okProbe.isolated).toBe(true);
    expect(okProbe.httpStatus).toBe(403);
    expect(okProbe.reason).toBe('host_admin_workspace_cookie_forbidden');

    const fetch200 = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    const brokenProbe = await probeWorkspaceCookieIsolation(
      'http://127.0.0.1:3001',
      fetch200 as unknown as typeof fetch,
    );
    expect(brokenProbe.isolated).toBe(false);
    expect(brokenProbe.httpStatus).toBe(200);
  });

  it('generates hardened NAS Docker Compose, .env, Caddyfile, SeaweedFS & Garage bundles with strong random secrets', () => {
    const base = createDefaultNasBundleConfig();
    expect(base.secrets.authSecret).toMatch(/^[0-9a-f]{64}$/);
    expect(base.secrets.hostAdminToken).toMatch(/^[0-9a-f]{64}$/);

    // SeaweedFS + Valkey + MCP + ACME
    const seaweedBundle = generateNasDeploymentBundle({
      ...base,
      domain: 'notes.home.arpa',
      usercontentDomain: 'usercontent.notes.home.arpa',
      tlsMode: 'acme',
      acmeEmail: 'admin@example.com',
      objectStorage: 'seaweedfs',
      enableMcp: true,
      enableValkey: true,
      securityPreset: 'high',
    });
    expect(seaweedBundle.warnings).toEqual([]);
    expect(seaweedBundle.garageToml).toBeNull();
    expect(seaweedBundle.envFile).toContain('BLOB_STORE_DRIVER=s3');
    expect(seaweedBundle.envFile).toContain('BLOB_STORE_S3_ENDPOINT=http://seaweedfs:8333');
    expect(seaweedBundle.envFile).toContain('VALKEY_URL=redis://valkey:6379');
    expect(seaweedBundle.envFile).toContain('YESSON_TLS_DIRECTIVE=admin@example.com');
    expect(seaweedBundle.dockerComposeYml).toContain('read_only: true');
    expect(seaweedBundle.dockerComposeYml).toContain('no-new-privileges:true');
    expect(seaweedBundle.dockerComposeYml).toContain('postgres:17-alpine');
    expect(seaweedBundle.caddyfile).toContain('usercontent.notes.home.arpa');
    expect(seaweedBundle.caddyfile).toContain('header_up -Cookie');
    expect(seaweedBundle.commands.up).toBe(
      'docker compose -f docker-compose.prod.yml --profile mcp --profile valkey --profile seaweedfs up -d',
    );

    // Garage profile emits garage.toml & warns if usercontent matches primary domain
    const garageBundle = generateNasDeploymentBundle({
      ...base,
      domain: 'nas.local',
      usercontentDomain: 'nas.local',
      objectStorage: 'garage',
    });
    expect(garageBundle.garageToml).not.toBeNull();
    expect(garageBundle.garageToml).toContain('s3_region = "garage"');
    expect(garageBundle.garageToml).toContain(base.secrets.garageRpcSecret);
    expect(garageBundle.envFile).toContain('BLOB_STORE_S3_ENDPOINT=http://garage:3900');
    expect(garageBundle.warnings.length).toBeGreaterThan(0);
    expect(garageBundle.commands.up).toContain('--profile garage');
  });

  it('builds LAN URLs, scannable QR SVG, firewall checklists, HTTPS-on-LAN guides, and Obsidian mirror commands', () => {
    const urls = buildLanConnectUrls({
      lanIps: ['192.168.1.42'],
      port: 3001,
      tlsPath: 'caddy_local_ca',
    });
    expect(urls).toEqual(['https://192.168.1.42']);

    const svg = renderLanQrSvg(urls[0]!);
    expect(svg).not.toBeNull();
    expect(svg).toContain('<svg');
    expect(svg).toContain('role="img"');

    const fw = buildFirewallChecklist(3001, 443);
    expect(fw.map((item) => item.os)).toEqual(['Windows', 'macOS', 'Linux']);
    expect(fw[0]?.command).toContain('443,3001');

    const caddyGuide = buildLanHttpsGuide('caddy_local_ca', { lanIp: '192.168.1.42' });
    const certGuide = buildLanHttpsGuide('custom_tls_cert', { certPath: '/certs/a.crt' });
    const tsGuide = buildLanHttpsGuide('tailscale_wireguard', { port: 3001 });
    expect(caddyGuide.snippet).toContain('tls internal');
    expect(certGuide.snippet).toContain('/certs/a.crt');
    expect(tsGuide.snippet).toContain('tailscale serve --bg --https=443 http://127.0.0.1:3001');

    expect(buildObsidianMirrorCliCommand('ws-123', '~/Vault')).toBe(
      'yesson export mirror --workspace ws-123 --out "~/Vault"',
    );
    expect(formatBytes(1024 * 1024 * 5)).toBe('5.0 MiB');
    expect(formatUptime(3665)).toBe('1h 1m');
    expect(suggestNextReleaseVersion('0.1.0')).toBe('0.1.1');
  });

  it('calls P-M17-02 storage migration, cutover lock, and 5-gate restore drill endpoints with credentials: omit', async () => {
    const tokenAuth = {
      mode: 'host_token' as const,
      token: '0123456789abcdef0123456789abcdef',
    };

    const migFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'mig-20261228-120000-abc123',
          status: 'completed',
          source_driver: 'local-fs',
          destination_driver: 's3',
          source_uri_redacted: 'local-fs:///data/blobs',
          destination_uri_redacted: 's3://yesson-blobs?region=us-east-1',
          prefix: 'blobs/sha256/',
          dry_run: false,
          verify: true,
          total_scanned: 2,
          processed_count: 2,
          migrated: 2,
          skipped: 0,
          verified: 2,
          failed: 0,
          bytes_transferred: 1024,
          percent: 100,
          duration_ms: 15,
          started_at: '2026-12-28T12:00:00.000Z',
          completed_at: '2026-12-28T12:00:01.000Z',
          cutover_eligible: true,
          cutover_block_reason: null,
          failures: [],
          recent_events: [],
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const job = await startStorageMigration(
      tokenAuth,
      {
        destination: {
          driver: 's3',
          bucket: 'yesson-blobs',
          region: 'us-east-1',
          force_path_style: true,
        },
        prefix: 'blobs/sha256/',
        dry_run: false,
        verify: true,
        concurrency: 4,
        async: false,
      },
      'http://127.0.0.1:3001',
      migFetch as unknown as typeof fetch,
    );
    expect(job.cutover_eligible).toBe(true);
    expect((migFetch.mock.calls[0]?.[1] as RequestInit).credentials).toBe('omit');

    // Cutover conflict (409) raises HostingApiError with status=409
    const conflictFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: 'conflict',
          message: 'Cutover locked: 1 blob(s) failed SHA-256 verification.',
          details: { reason: 'migration_verification_failed', failed: 1 },
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    await expect(
      cutoverStorageDriver(
        tokenAuth,
        { job_id: 'mig-corrupt-1', confirm_driver: 's3' },
        'http://127.0.0.1:3001',
        conflictFetch as unknown as typeof fetch,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'conflict' } satisfies Partial<HostingApiError>);

    // 5-gate restore drill response parsing
    const drillFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'drill-20261228-120000-aa11bb',
          snapshot_id: '20261228-120000-000-full-abc123',
          status: 'pass',
          started_at: '2026-12-28T12:00:00.000Z',
          completed_at: '2026-12-28T12:00:01.000Z',
          duration_ms: 42,
          verified_blobs: 3,
          gates: [
            { id: 'dump_checksum', label: '1', status: 'pass', detail: 'ok', duration_ms: 5 },
            { id: 'pg_restore', label: '2', status: 'pass', detail: 'ok', duration_ms: 10 },
            { id: 'row_counts_match', label: '3', status: 'pass', detail: 'ok', duration_ms: 8 },
            { id: 'blob_integrity', label: '4', status: 'pass', detail: 'ok', duration_ms: 12 },
            { id: 'yesson_health_check', label: '5', status: 'pass', detail: 'ok', duration_ms: 7 },
          ],
          errors: [],
          summary: 'RESTORE DRILL PASS',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const drill = await runRestoreDrill(
      tokenAuth,
      {},
      'http://127.0.0.1:3001',
      drillFetch as unknown as typeof fetch,
    );
    expect(drill.status).toBe('pass');
    expect(drill.gates).toHaveLength(5);
  });

  it('calls P-M17-03 Google Drive Tier-2/3 config & live quota test endpoints with credentials: omit', async () => {
    const tokenAuth = {
      mode: 'host_token' as const,
      token: '0123456789abcdef0123456789abcdef',
    };

    const gdriveConfigPayload = {
      configured: true,
      mode: 'byo_oauth',
      tier2_enabled: true,
      tier3_rclone_enabled: true,
      folder_id: 'folder-abc',
      oauth_client_id: 'client-123.apps.googleusercontent.com',
      oauth_token_url: null,
      api_base_url: null,
      upload_base_url: null,
      rclone_s3_endpoint: 'http://127.0.0.1:8080',
      rclone_s3_bucket: 'yesson-blobs',
      rclone_remote_name: 'gdrive',
      backup_target_path: 'yesson-backups',
      obsidian_mirror_enabled: true,
      obsidian_mirror_path: 'yesson-obsidian-mirror',
      encrypt_with_crypt: true,
      has_secrets: true,
      secret_keys_configured: ['client_secret', 'crypt_password', 'refresh_token'],
      dr_remote_id: 'rc-gdrive-123abc',
      zero_casa_attestation: 'Option A Zero-CASA GA ($0 CASA).',
      last_test: null,
      snippets: {
        env_snippet_redacted: 'BLOB_STORE_DRIVER=gdrive\nBLOB_STORE_GDRIVE_FOLDER_ID=folder-abc',
        rclone_serve_s3_command: 'rclone serve s3 gdrive:yesson-blobs --addr 127.0.0.1:8080',
        rclone_crypt_config_redacted: '[gdrive-crypt]\ntype = crypt',
        backup_and_mirror_command:
          'RCLONE_REMOTE="gdrive-crypt:yesson-backups" ./infra/scripts/backup.sh',
        storage_migrate_command:
          'pnpm yesson storage migrate --from local-fs:///blobs --to "gdrive://folder-abc" --verify',
      },
      updated_at: '2026-12-28T14:00:00.000Z',
    };

    const getFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(gdriveConfigPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const loaded = await fetchGDriveConfig(
      tokenAuth,
      'http://127.0.0.1:3001',
      getFetch as unknown as typeof fetch,
    );
    expect(loaded.configured).toBe(true);
    expect(loaded.secret_keys_configured).toContain('refresh_token');
    expect((getFetch.mock.calls[0]?.[1] as RequestInit).credentials).toBe('omit');

    const saveFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(gdriveConfigPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const saved = await saveGDriveConfig(
      tokenAuth,
      {
        mode: 'byo_oauth',
        tier2_enabled: true,
        tier3_rclone_enabled: true,
        folder_id: 'folder-abc',
        oauth_client_id: 'client-123.apps.googleusercontent.com',
        rclone_s3_bucket: 'yesson-blobs',
        rclone_remote_name: 'gdrive',
        backup_target_path: 'yesson-backups',
        obsidian_mirror_enabled: true,
        obsidian_mirror_path: 'yesson-obsidian-mirror',
        encrypt_with_crypt: true,
        sync_dr_remote: true,
      },
      'http://127.0.0.1:3001',
      saveFetch as unknown as typeof fetch,
    );
    expect(saved.dr_remote_id).toBe('rc-gdrive-123abc');

    const testFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          mode: 'byo_oauth',
          checked_at: '2026-12-28T14:01:00.000Z',
          latency_ms: 42,
          account_email: 'owner@example.com',
          folder_id: 'folder-abc',
          folder_name: 'Yesson Blobs',
          folder_writable: true,
          quota: {
            limit_bytes: 15 * 1024 ** 3,
            usage_bytes: 3 * 1024 ** 3,
            usage_in_drive_bytes: 2 * 1024 ** 3,
            usage_in_drive_trash_bytes: 1024 ** 2,
            free_bytes: 12 * 1024 ** 3,
            used_percent: 20,
          },
          detail: 'Connected to Google Drive (owner@example.com)',
          zero_casa_verified: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const probe = await testGDriveConnectivity(
      tokenAuth,
      {},
      'http://127.0.0.1:3001',
      testFetch as unknown as typeof fetch,
    );
    expect(probe.ok).toBe(true);
    expect(probe.zero_casa_verified).toBe(true);
    expect(probe.quota?.used_percent).toBe(20);
  });
});
