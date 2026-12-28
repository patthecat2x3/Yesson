import { describe, expect, it, vi } from 'vitest';
import {
  buildFirewallChecklist,
  buildHostAdminHeaders,
  buildLanConnectUrls,
  buildLanHttpsGuide,
  buildObsidianMirrorCliCommand,
  createDefaultNasBundleConfig,
  cutoverStorageDriver,
  fetchHostStatus,
  formatBytes,
  formatUptime,
  generateNasDeploymentBundle,
  type HostingApiError,
  probeWorkspaceCookieIsolation,
  renderLanQrSvg,
  runRestoreDrill,
  startStorageMigration,
  suggestNextReleaseVersion,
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
});
