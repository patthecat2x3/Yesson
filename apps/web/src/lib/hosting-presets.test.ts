import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GHCR_SERVER_REPO,
  DEFAULT_STABLE_VERSION,
  createDefaultDockerVpsConfig,
  createDefaultPaasConfig,
  createDefaultTunnelConfig,
  formatPdfDegradedTooltip,
  generateDockerVpsPreset,
  generatePaasPreset,
  generateTunnelPreset,
  getAlwaysOnEasyInstallCommands,
} from './hosting-presets';

describe('P-M17-01: Cloud VPS, Persistent-Volume PaaS & Zero-Port-Forward Tunnel Preset Generators', () => {
  it('generates hardened Ubuntu/Debian Docker VPS configs with Caddy Let’s Encrypt HTTPS & 1-command bootstrap', () => {
    const base = createDefaultDockerVpsConfig();
    expect(base.secrets.authSecret).toMatch(/^[0-9a-f]{64}$/);
    expect(base.secrets.hostAdminToken).toMatch(/^[0-9a-f]{64}$/);
    expect(base.secrets.postgresPassword).toMatch(/^[0-9a-f]{48}$/);

    // Hetzner + External S3 + Valkey + MCP + Swap
    const hetzner = generateDockerVpsPreset({
      ...base,
      provider: 'hetzner',
      domain: 'docs.acme.org',
      usercontentDomain: 'usercontent.docs.acme.org',
      acmeEmail: 'ops@acme.org',
      blobStorage: 'external_s3',
      externalS3Endpoint: 'https://r2.acme.org',
      externalS3Region: 'auto',
      externalS3Bucket: 'acme-yesson-blobs',
      enableValkey: true,
      enableMcp: true,
      ramTierMb: 2048,
      installSwap: true,
      sshPort: 2222,
      securityPreset: 'high',
    });

    expect(hetzner.pdfExportSupported).toBe(true);
    expect(hetzner.warnings).toEqual([]);
    expect(hetzner.files.map((f) => f.filename)).toEqual([
      'bootstrap.sh',
      'docker-compose.prod.yml',
      '.env',
      'Caddyfile',
    ]);
    expect(hetzner.bootstrapScript).toContain('#!/usr/bin/env bash');
    expect(hetzner.bootstrapScript).toContain('set -euo pipefail');
    expect(hetzner.bootstrapScript).toContain('ufw allow 2222/tcp');
    expect(hetzner.bootstrapScript).toContain('ufw allow 443/tcp');
    expect(hetzner.bootstrapScript).toContain('/swapfile');
    expect(hetzner.bootstrapScript).toContain('chmod 600 "${INSTALL_DIR}/.env"');
    expect(hetzner.bootstrapScript).toContain('https://docs.acme.org/health');
    expect(hetzner.bootstrapScript).toContain('--profile mcp --profile valkey');
    expect(hetzner.dockerComposeYml).toContain('postgres:17-alpine');
    expect(hetzner.dockerComposeYml).toContain('caddy:2.9-alpine');
    expect(hetzner.dockerComposeYml).toContain('read_only: true');
    expect(hetzner.dockerComposeYml).toContain('no-new-privileges:true');
    expect(hetzner.envFile).toContain('BLOB_STORE_DRIVER=s3');
    expect(hetzner.envFile).toContain('BLOB_STORE_S3_ENDPOINT=https://r2.acme.org');
    expect(hetzner.envFile).toContain('VALKEY_URL=redis://valkey:6379');
    expect(hetzner.envFile).toContain('YESSON_TLS_DIRECTIVE=ops@acme.org');
    expect(hetzner.caddyfile).toContain('{$YESSON_DOMAIN:docs.acme.org}');
    expect(hetzner.caddyfile).toContain('{$YESSON_USERCONTENT_DOMAIN:usercontent.docs.acme.org}');
    expect(hetzner.caddyfile).toContain('header_up -Cookie');
    expect(hetzner.dnsRecords).toHaveLength(2);

    // Oracle Always-Free ARM64 + 512 MiB low-RAM warning + iptables note
    const oracleLowRam = generateDockerVpsPreset({
      ...base,
      provider: 'oracle_arm',
      ramTierMb: 512,
      domain: 'arm.example.org',
      usercontentDomain: 'arm.example.org',
      acmeEmail: 'invalid-email',
    });
    expect(oracleLowRam.pdfExportSupported).toBe(false);
    expect(oracleLowRam.bootstrapScript).toContain('iptables -C INPUT -p tcp --dport 443');
    expect(oracleLowRam.warnings.some((w) => w.includes('1024 MiB'))).toBe(true);
    expect(oracleLowRam.warnings.some((w) => w.includes('Oracle Cloud'))).toBe(true);
    expect(oracleLowRam.warnings.some((w) => w.includes('USERCONTENT_ORIGIN'))).toBe(true);
    expect(oracleLowRam.warnings.some((w) => w.includes('ACME'))).toBe(true);
  });

  it('generates valid Persistent-Volume PaaS templates for Coolify, Railway, Fly.io, and Render', () => {
    const base = createDefaultPaasConfig();

    // 1. Coolify (Volume + Valkey)
    const coolify = generatePaasPreset({
      ...base,
      platform: 'coolify',
      domain: 'wiki.coolify.example.com',
      usercontentDomain: 'usercontent.wiki.coolify.example.com',
      blobStorage: 'volume',
      enableValkey: true,
      memoryMb: 2048,
    });
    expect(coolify.pdfExportSupported).toBe(true);
    expect(coolify.files.map((f) => f.filename)).toEqual([
      'docker-compose.coolify.yml',
      '.env.coolify',
    ]);
    expect(coolify.files[0]!.content).toContain('postgres:17-alpine');
    expect(coolify.files[0]!.content).toContain('valkey/valkey:8-alpine');
    expect(coolify.files[0]!.content).toContain('yesson_server_data:/var/lib/yesson');
    expect(coolify.files[0]!.content).toContain(
      'SERVICE_FQDN_YESSON_3001: https://wiki.coolify.example.com',
    );
    expect(coolify.files[1]!.content).toContain(`AUTH_SECRET=${base.secrets.authSecret}`);

    // 2. Railway (Postgres ref + External S3 + 512 MiB warning)
    const railway = generatePaasPreset({
      ...base,
      platform: 'railway',
      domain: 'notes.up.railway.app',
      usercontentDomain: 'blobs.notes.example.com',
      blobStorage: 's3',
      s3Endpoint: 'https://s3.us-west-004.backblazeb2.com',
      s3Region: 'us-west-004',
      s3Bucket: 'yesson-b2',
      memoryMb: 512,
    });
    expect(railway.pdfExportSupported).toBe(false);
    expect(railway.warnings.some((w) => w.includes('512 MiB'))).toBe(true);
    expect(railway.files.map((f) => f.filename)).toEqual(['railway.toml', 'railway.env']);
    expect(railway.files[0]!.content).toContain(
      'dockerfilePath = "infra/docker/Dockerfile.server"',
    );
    expect(railway.files[0]!.content).toContain('healthcheckPath = "/health"');
    expect(railway.files[1]!.content).toContain('DATABASE_URL=${{Postgres.DATABASE_URL}}');
    expect(railway.files[1]!.content).toContain('BLOB_STORE_DRIVER=s3');
    expect(railway.files[1]!.content).toContain('BLOB_STORE_S3_BUCKET=yesson-b2');

    // 3. Fly.io (Persistent Volume + always-on Machines for Yjs WS)
    const fly = generatePaasPreset({
      ...base,
      platform: 'fly',
      appName: 'Acme Yesson!',
      region: 'fra',
      blobStorage: 'volume',
      volumeSizeGb: 25,
      memoryMb: 1024,
    });
    expect(fly.pdfExportSupported).toBe(true);
    expect(fly.files.map((f) => f.filename)).toEqual(['fly.toml', 'fly-secrets.sh']);
    expect(fly.files[0]!.content).toContain('app = "acme-yesson"');
    expect(fly.files[0]!.content).toContain('primary_region = "fra"');
    expect(fly.files[0]!.content).toContain('auto_stop_machines = "off"');
    expect(fly.files[0]!.content).toContain('destination = "/var/lib/yesson"');
    expect(fly.files[0]!.content).toContain('initial_size = "25gb"');
    expect(fly.files[0]!.content).toContain('path = "/health"');
    expect(fly.files[1]!.content).toContain('fly postgres attach "acme-yesson-db"');
    expect(fly.files[1]!.content).toContain('fly volumes create yesson_data');

    // 4. Render Blueprint (`render.yaml`) with Postgres 17 + Persistent Disk
    const render = generatePaasPreset({
      ...base,
      platform: 'render',
      appName: 'yesson-render',
      region: 'oregon',
      blobStorage: 'volume',
      volumeSizeGb: 15,
      memoryMb: 1024,
    });
    expect(render.files.map((f) => f.filename)).toEqual(['render.yaml', '.env.render.example']);
    expect(render.files[0]!.content).toContain('postgresMajorVersion: "17"');
    expect(render.files[0]!.content).toContain('mountPath: /var/lib/yesson');
    expect(render.files[0]!.content).toContain('sizeGB: 15');
    expect(render.files[0]!.content).toContain('property: connectionString');
    expect(render.files[0]!.content).toContain('generateValue: true');
  });

  it('generates Home PC + Zero-Port-Forward configs for Cloudflare Tunnel and Tailscale Funnel/Serve', () => {
    const base = createDefaultTunnelConfig();

    // Cloudflare Tunnel
    const cf = generateTunnelPreset({
      ...base,
      provider: 'cloudflare_tunnel',
      domain: 'home.example.com',
      usercontentDomain: 'usercontent.home.example.com',
      tunnelName: 'my-home-pc',
      lockHostAdminToLoopback: true,
    });
    expect(cf.files.map((f) => f.filename)).toEqual([
      'docker-compose.tunnel.yml',
      'cloudflared-config.yml',
      '.env.tunnel',
    ]);
    expect(cf.files[0]!.content).toContain('cloudflare/cloudflared:latest');
    expect(cf.files[0]!.content).toContain("'127.0.0.1:3001:3001'");
    expect(cf.files[0]!.content).not.toContain('80:80');
    expect(cf.files[0]!.content).not.toContain('443:443');
    expect(cf.files[1]!.content).toContain('hostname: home.example.com');
    expect(cf.files[1]!.content).toContain('service: http://yesson-server:1234');
    expect(cf.files[1]!.content).toContain('hostname: usercontent.home.example.com');
    expect(cf.files[2]!.content).toContain('HOST_ADMIN_LOOPBACK_ONLY=true');
    expect(cf.files[2]!.content).toContain('CLOUDFLARE_TUNNEL_TOKEN=');

    // Tailscale Funnel (Public HTTPS)
    const tsFunnel = generateTunnelPreset({
      ...base,
      provider: 'tailscale_funnel',
      domain: 'desktop-box.tail9a8b.ts.net',
      tailscaleMode: 'funnel_public',
      lockHostAdminToLoopback: true,
    });
    expect(tsFunnel.files.map((f) => f.filename)).toEqual([
      'tailscale-setup.sh',
      'tailscale-setup.ps1',
      '.env.tunnel',
      'docker-compose.tunnel.yml',
    ]);
    expect(tsFunnel.files[0]!.content).toContain(
      'tailscale funnel --bg --https=443 --set-path=/ws http://127.0.0.1:1234',
    );
    expect(tsFunnel.files[0]!.content).toContain(
      'tailscale funnel --bg --https=443 http://127.0.0.1:3001',
    );
    expect(tsFunnel.files[1]!.content).toContain('tailscale funnel --bg --https=443');
    expect(tsFunnel.files[2]!.content).toContain('HOST=127.0.0.1');
    expect(tsFunnel.files[2]!.content).toContain('HOST_ADMIN_LOOPBACK_ONLY=true');
    expect(tsFunnel.warnings.some((w) => w.includes('Tailscale Funnel'))).toBe(true);

    // Tailscale Serve (Private Tailnet Only)
    const tsServe = generateTunnelPreset({
      ...base,
      provider: 'tailscale_funnel',
      domain: 'desktop-box.tail9a8b.ts.net',
      tailscaleMode: 'serve_tailnet',
    });
    expect(tsServe.files[0]!.content).toContain('tailscale serve --bg --https=443');
    expect(tsServe.warnings).toEqual([]);
  });

  it('formats actionable PDF degraded tooltips cleanly', () => {
    expect(formatPdfDegradedTooltip(null)).toContain('Markdown, HTML, and CSV');
    expect(formatPdfDegradedTooltip('   ')).toContain('1 GiB RAM');
    expect(formatPdfDegradedTooltip('Host memory (512 MiB) is below 1024 MiB for Chromium.')).toBe(
      'Host memory (512 MiB) is below 1024 MiB for Chromium.',
    );
  });

  it('pins GHCR stable images, enables AUTO_MIGRATE & ALLOW_NATIVE_CLIENTS, and exposes 1-command Easy Installers (P-M20B-02)', () => {
    const base = createDefaultDockerVpsConfig();
    expect(base.appVersion).toBe(DEFAULT_STABLE_VERSION);
    const generated = generateDockerVpsPreset(base);
    expect(generated.dockerComposeYml).toContain(
      `${DEFAULT_GHCR_SERVER_REPO}:\${YESSON_VERSION:-v${DEFAULT_STABLE_VERSION}}`,
    );
    expect(generated.dockerComposeYml).toContain('AUTO_MIGRATE: ${AUTO_MIGRATE:-true}');
    expect(generated.dockerComposeYml).toContain(
      'AUTO_MIGRATE_BACKUP: ${AUTO_MIGRATE_BACKUP:-true}',
    );
    expect(generated.dockerComposeYml).toContain(
      'ALLOW_NATIVE_CLIENTS: ${ALLOW_NATIVE_CLIENTS:-true}',
    );
    expect(generated.dockerComposeYml).toContain('CORS_ALLOWED_ORIGINS: ${CORS_ALLOWED_ORIGINS:-}');
    expect(generated.dockerComposeYml).toContain('start_period: 60s');

    const cmds = getAlwaysOnEasyInstallCommands('2.1.0');
    expect(cmds.tag).toBe('v2.1.0');
    expect(cmds.linuxOneLiner).toContain('install-server.sh');
    expect(cmds.windowsOneLiner).toContain('install-server.ps1');
    expect(cmds.updateCommandLinux).toBe('sudo yesson-update');
  });
});
