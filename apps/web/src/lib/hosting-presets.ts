import type { SecurityPreset } from '@yesson/contracts';

function generatePresetHex(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export type HostingSecurityPreset = Exclude<SecurityPreset, 'local_only'>;

export interface PresetGeneratedFile {
  id: string;
  filename: string;
  language: 'bash' | 'powershell' | 'yaml' | 'toml' | 'env' | 'caddy';
  content: string;
}

function sanitizeDomain(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/[^a-z0-9.-]/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeSlug(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeEnvIdentifier(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
}

function clampPort(raw: number, fallback: number): number {
  return Number.isInteger(raw) && raw >= 1 && raw <= 65535 ? raw : fallback;
}

export const DEFAULT_STABLE_VERSION = '2.2.1';
export const DEFAULT_GHCR_SERVER_REPO = 'ghcr.io/patthecat2x3/yesson-server';
export const DEFAULT_GHCR_MCP_REPO = 'ghcr.io/patthecat2x3/yesson-mcp';

function normalizeReleaseTag(rawVersion: string): string {
  const cleaned = rawVersion.trim() || DEFAULT_STABLE_VERSION;
  return cleaned.startsWith('v') ? cleaned : `v${cleaned}`;
}

export function getAlwaysOnEasyInstallCommands(version = DEFAULT_STABLE_VERSION): {
  tag: string;
  linuxOneLiner: string;
  windowsOneLiner: string;
  updateCommandLinux: string;
} {
  const tag = normalizeReleaseTag(version);
  return {
    tag,
    linuxOneLiner:
      'curl -fsSL https://raw.githubusercontent.com/patthecat2x3/Yesson/main/infra/scripts/install-server.sh | sudo bash',
    windowsOneLiner:
      'irm https://raw.githubusercontent.com/patthecat2x3/Yesson/main/infra/scripts/install-server.ps1 | iex',
    updateCommandLinux: 'sudo yesson-update',
  };
}

// ---------------------------------------------------------------------------
// (a) Docker VPS Preset Generator (Ubuntu/Debian + Caddy Let's Encrypt + 1-Cmd Bootstrap)
// ---------------------------------------------------------------------------

export type DockerVpsProvider = 'hetzner' | 'digitalocean' | 'oracle_arm' | 'generic_ubuntu_debian';

export type VpsBlobStorageMode = 'local-fs' | 'seaweedfs' | 'external_s3';

export interface DockerVpsPresetConfig {
  provider: DockerVpsProvider;
  domain: string;
  usercontentDomain: string;
  acmeEmail: string;
  securityPreset: HostingSecurityPreset;
  blobStorage: VpsBlobStorageMode;
  externalS3Endpoint: string;
  externalS3Region: string;
  externalS3Bucket: string;
  enableValkey: boolean;
  enableMcp: boolean;
  ramTierMb: 512 | 1024 | 2048 | 4096;
  installSwap: boolean;
  sshPort: number;
  postgresUser: string;
  postgresDb: string;
  appVersion: string;
  secrets: {
    authSecret: string;
    hostAdminToken: string;
    postgresPassword: string;
    s3AccessKey: string;
    s3SecretKey: string;
  };
}

export interface GeneratedDockerVpsPreset {
  providerLabel: string;
  files: PresetGeneratedFile[];
  envFile: string;
  dockerComposeYml: string;
  caddyfile: string;
  bootstrapScript: string;
  oneCommandBootstrap: string;
  dnsRecords: Array<{ type: 'A' | 'AAAA'; host: string; value: string }>;
  warnings: string[];
  pdfExportSupported: boolean;
}

export const DOCKER_VPS_PROVIDER_META: Record<
  DockerVpsProvider,
  { label: string; archNote: string; recommendedPlan: string }
> = {
  hetzner: {
    label: 'Hetzner Cloud (Ubuntu 24.04)',
    archNote: 'x86_64 (CX22) or ARM64 (CAX11)',
    recommendedPlan: 'CX22 / CAX11 (4 GiB RAM, 40 GB NVMe, ~$4–5/mo)',
  },
  digitalocean: {
    label: 'DigitalOcean Droplet (Ubuntu 24.04)',
    archNote: 'x86_64 Basic Droplet',
    recommendedPlan: '2 GiB RAM / 50 GB SSD ($12/mo; 1 GiB minimum for PDF export)',
  },
  oracle_arm: {
    label: 'Oracle Cloud Always-Free ARM64 (Ubuntu 24.04)',
    archNote: 'ARM64 Ampere A1 (VM.Standard.A1.Flex)',
    recommendedPlan: '1–4 OCPU / 6–24 GiB RAM ($0/mo Always Free)',
  },
  generic_ubuntu_debian: {
    label: 'Generic Ubuntu 22.04/24.04 or Debian 12 VPS',
    archNote: 'x86_64 or ARM64 Docker Engine',
    recommendedPlan: '2+ GiB RAM, 20+ GB SSD, ports 80 & 443 open',
  },
};

export function createDefaultDockerVpsConfig(): DockerVpsPresetConfig {
  return {
    provider: 'hetzner',
    domain: 'notes.example.com',
    usercontentDomain: 'usercontent.notes.example.com',
    acmeEmail: 'ops@example.com',
    securityPreset: 'medium',
    blobStorage: 'local-fs',
    externalS3Endpoint: 'https://<account-id>.r2.cloudflarestorage.com',
    externalS3Region: 'auto',
    externalS3Bucket: 'yesson-blobs',
    enableValkey: false,
    enableMcp: false,
    ramTierMb: 2048,
    installSwap: true,
    sshPort: 22,
    postgresUser: 'yesson',
    postgresDb: 'yesson',
    appVersion: DEFAULT_STABLE_VERSION,
    secrets: {
      authSecret: generatePresetHex(32),
      hostAdminToken: generatePresetHex(32),
      postgresPassword: generatePresetHex(24),
      s3AccessKey: `yesson_${generatePresetHex(10)}`,
      s3SecretKey: generatePresetHex(32),
    },
  };
}

export function generateDockerVpsPreset(config: DockerVpsPresetConfig): GeneratedDockerVpsPreset {
  const domain = sanitizeDomain(config.domain, 'notes.example.com');
  const usercontentDomain = sanitizeDomain(config.usercontentDomain, `usercontent.${domain}`);
  const acmeEmail = config.acmeEmail.trim() || 'ops@example.com';
  const sshPort = clampPort(config.sshPort, 22);
  const pgUser = sanitizeEnvIdentifier(config.postgresUser, 'yesson');
  const pgDb = sanitizeEnvIdentifier(config.postgresDb, 'yesson');
  const appVersion = config.appVersion.trim() || DEFAULT_STABLE_VERSION;
  const releaseTag = normalizeReleaseTag(appVersion);
  const pdfExportSupported = config.ramTierMb >= 1024;

  const warnings: string[] = [];
  if (!config.acmeEmail.includes('@')) {
    warnings.push(
      'Enter a valid email address for Let’s Encrypt ACME certificate expiry notifications.',
    );
  }
  if (usercontentDomain === domain) {
    warnings.push(
      `Use a separate USERCONTENT_ORIGIN subdomain (e.g. usercontent.${domain}) to isolate user uploads from auth cookies.`,
    );
  }
  if (!pdfExportSupported) {
    warnings.push(
      `Selected RAM tier (${config.ramTierMb} MiB) is below 1024 MiB (1 GiB). Headless Chromium PDF export will gracefully degrade (HTTP 503 with guidance) while Markdown, HTML, and CSV exports stay 100% functional.`,
    );
  }
  if (config.provider === 'oracle_arm') {
    warnings.push(
      'Oracle Cloud requires opening TCP 80 and 443 in BOTH your VCN Security List (OCI Console) and host iptables (handled in bootstrap.sh).',
    );
  }

  const blobDriver = config.blobStorage === 'local-fs' ? 'local-fs' : 's3';
  const s3Endpoint =
    config.blobStorage === 'external_s3'
      ? config.externalS3Endpoint.trim() || 'https://<account-id>.r2.cloudflarestorage.com'
      : 'http://seaweedfs:8333';
  const s3Region =
    config.blobStorage === 'external_s3' ? config.externalS3Region.trim() || 'auto' : 'us-east-1';
  const s3Bucket =
    config.blobStorage === 'external_s3'
      ? config.externalS3Bucket.trim() || 'yesson-blobs'
      : 'yesson-blobs';

  const activeProfiles: string[] = [];
  if (config.enableMcp) activeProfiles.push('mcp');
  if (config.enableValkey) activeProfiles.push('valkey');
  if (config.blobStorage === 'seaweedfs') activeProfiles.push('seaweedfs');
  const profileFlags = activeProfiles.map((p) => `--profile ${p}`).join(' ');
  const composeCmd = `docker compose -f docker-compose.prod.yml${profileFlags ? ` ${profileFlags}` : ''}`;

  const envLines: string[] = [
    `# Yesson Docker VPS Production Environment (${DOCKER_VPS_PROVIDER_META[config.provider].label})`,
    '# Store at /opt/yesson/.env with chmod 600. NEVER commit to version control.',
    '',
    `YESSON_VERSION=${releaseTag}`,
    `APP_VERSION=${appVersion}`,
    `YESSON_DOMAIN=${domain}`,
    `YESSON_USERCONTENT_DOMAIN=${usercontentDomain}`,
    `YESSON_TLS_DIRECTIVE=${acmeEmail}`,
    'YESSON_HTTP_PORT=80',
    'YESSON_HTTPS_PORT=443',
    `YESSON_SECURITY_PRESET=${config.securityPreset}`,
    `YESSON_MEMORY_LIMIT_MB=${config.ramTierMb}`,
    'AUTO_MIGRATE=true',
    'AUTO_MIGRATE_BACKUP=true',
    'ALLOW_NATIVE_CLIENTS=true',
    'CORS_ALLOWED_ORIGINS=',
    'TRUST_PROXY=1',
    '',
    '# Cryptographic & Machine-Level Control-Plane Secrets',
    `AUTH_SECRET=${config.secrets.authSecret}`,
    `HOST_ADMIN_TOKEN=${config.secrets.hostAdminToken}`,
    'HOST_ADMIN_ALLOW_LOOPBACK=false',
    'HOST_ADMIN_LOOPBACK_ONLY=false',
    '',
    '# PostgreSQL 17 (Local SSD Volume)',
    `POSTGRES_USER=${pgUser}`,
    `POSTGRES_PASSWORD=${config.secrets.postgresPassword}`,
    `POSTGRES_DB=${pgDb}`,
    '',
    '# Optional Valkey 8',
    `VALKEY_URL=${config.enableValkey ? 'redis://valkey:6379' : ''}`,
    '',
    '# Blob Storage',
    `BLOB_STORE_DRIVER=${blobDriver}`,
  ];

  if (blobDriver === 's3') {
    envLines.push(
      `BLOB_STORE_S3_ENDPOINT=${s3Endpoint}`,
      `BLOB_STORE_S3_REGION=${s3Region}`,
      `BLOB_STORE_S3_BUCKET=${s3Bucket}`,
      `BLOB_STORE_S3_ACCESS_KEY_ID=${config.secrets.s3AccessKey}`,
      `BLOB_STORE_S3_SECRET_ACCESS_KEY=${config.secrets.s3SecretKey}`,
      `BLOB_STORE_S3_FORCE_PATH_STYLE=${config.blobStorage === 'seaweedfs' ? 'true' : 'false'}`,
    );
  }

  if (config.enableMcp) {
    envLines.push(
      '',
      '# Optional Streamable HTTP MCP (--profile mcp)',
      `MCP_ALLOWED_ORIGINS=https://${domain}`,
      `MCP_ALLOWED_HOSTS=${domain},yesson-mcp:3002`,
    );
  }

  const envFile = `${envLines.join('\n')}\n`;

  const serverMemLimit = `${Math.max(384, Math.floor(config.ramTierMb * 0.65))}m`;
  const pgMemLimit = `${Math.max(128, Math.floor(config.ramTierMb * 0.25))}m`;

  const dockerComposeYml = `# Yesson Docker VPS Production Stack (${DOCKER_VPS_PROVIDER_META[config.provider].label})
# Primary HTTPS: https://${domain} | Isolated Blobs: https://${usercontentDomain}
name: yesson-vps

services:
  postgres:
    image: postgres:17-alpine
    restart: unless-stopped
    mem_limit: ${pgMemLimit}
    environment:
      POSTGRES_USER: \${POSTGRES_USER:-${pgUser}}
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}
      POSTGRES_DB: \${POSTGRES_DB:-${pgDb}}
    volumes:
      - yesson_postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U \${POSTGRES_USER:-${pgUser}} -d \${POSTGRES_DB:-${pgDb}}']
      interval: 5s
      timeout: 5s
      retries: 12
      start_period: 10s
    networks:
      - yesson_internal

  yesson-server:
    image: \${YESSON_SERVER_IMAGE:-${DEFAULT_GHCR_SERVER_REPO}:\${YESSON_VERSION:-${releaseTag}}}
    restart: unless-stopped
    read_only: true
    mem_limit: ${serverMemLimit}
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp:rw,noexec,nosuid,size=256m
    depends_on:
      postgres:
        condition: service_healthy
    environment:
      NODE_ENV: production
      HOST: 0.0.0.0
      PORT: '3001'
      APP_VERSION: \${APP_VERSION:-${appVersion}}
      AUTO_MIGRATE: \${AUTO_MIGRATE:-true}
      AUTO_MIGRATE_BACKUP: \${AUTO_MIGRATE_BACKUP:-true}
      ALLOW_NATIVE_CLIENTS: \${ALLOW_NATIVE_CLIENTS:-true}
      SERVE_WEB_DIST: 'true'
      WEB_DIST_DIR: /app/web-dist
      YESSON_MEMORY_LIMIT_MB: \${YESSON_MEMORY_LIMIT_MB:-${config.ramTierMb}}
      DATABASE_URL: postgres://\${POSTGRES_USER:-${pgUser}}:\${POSTGRES_PASSWORD}@postgres:5432/\${POSTGRES_DB:-${pgDb}}
      VALKEY_URL: \${VALKEY_URL:-}
      ENABLE_PG_BOSS: 'true'
      ENABLE_HOCUSPOCUS: 'true'
      HOCUSPOCUS_PORT: '1234'
      REQUIRE_AUTH: 'true'
      AUTH_SECRET: \${AUTH_SECRET:?AUTH_SECRET is required}
      HOST_ADMIN_TOKEN: \${HOST_ADMIN_TOKEN:?HOST_ADMIN_TOKEN is required}
      HOST_ADMIN_ALLOW_LOOPBACK: 'false'
      HOST_ADMIN_LOOPBACK_ONLY: 'false'
      AUTH_BASE_URL: https://\${YESSON_DOMAIN:-${domain}}
      USERCONTENT_ORIGIN: https://\${YESSON_USERCONTENT_DOMAIN:-${usercontentDomain}}
      CORS_ALLOWED_ORIGINS: \${CORS_ALLOWED_ORIGINS:-}
      TRUST_PROXY: \${TRUST_PROXY:-1}
      YESSON_SECURITY_PRESET: \${YESSON_SECURITY_PRESET:-${config.securityPreset}}
      YESSON_DATA_DIR: /var/lib/yesson
      BLOB_STORE_DRIVER: \${BLOB_STORE_DRIVER:-${blobDriver}}
      BLOB_STORE_LOCAL_DIR: /var/lib/yesson/blobs
      BACKUP_ROOT: /var/lib/yesson/backups
      BLOB_STORE_S3_ENDPOINT: \${BLOB_STORE_S3_ENDPOINT:-${s3Endpoint}}
      BLOB_STORE_S3_REGION: \${BLOB_STORE_S3_REGION:-${s3Region}}
      BLOB_STORE_S3_BUCKET: \${BLOB_STORE_S3_BUCKET:-${s3Bucket}}
      BLOB_STORE_S3_ACCESS_KEY_ID: \${BLOB_STORE_S3_ACCESS_KEY_ID:-}
      BLOB_STORE_S3_SECRET_ACCESS_KEY: \${BLOB_STORE_S3_SECRET_ACCESS_KEY:-}
      BLOB_STORE_S3_FORCE_PATH_STYLE: \${BLOB_STORE_S3_FORCE_PATH_STYLE:-${config.blobStorage === 'seaweedfs' ? 'true' : 'false'}}
    volumes:
      - yesson_server_data:/var/lib/yesson
    healthcheck:
      test:
        [
          'CMD',
          'node',
          '-e',
          "fetch('http://127.0.0.1:3001/health').then(async (r) => { if (!r.ok) process.exit(1); const b = await r.json(); process.exit(b && b.status === 'ok' ? 0 : 1); }).catch(() => process.exit(1));",
        ]
      interval: 15s
      timeout: 5s
      retries: 5
      start_period: 60s
    networks:
      - yesson_internal

  yesson-mcp:
    image: \${YESSON_MCP_IMAGE:-${DEFAULT_GHCR_MCP_REPO}:\${YESSON_VERSION:-${releaseTag}}}
    profiles:
      - mcp
    restart: unless-stopped
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp:rw,noexec,nosuid,size=64m
    depends_on:
      yesson-server:
        condition: service_healthy
    environment:
      NODE_ENV: production
      MCP_HOST: 0.0.0.0
      MCP_PORT: '3002'
      YESSON_API_URL: http://yesson-server:3001
      MCP_ALLOWED_ORIGINS: \${MCP_ALLOWED_ORIGINS:-https://${domain}}
      MCP_ALLOWED_HOSTS: \${MCP_ALLOWED_HOSTS:-${domain},yesson-mcp:3002}
    networks:
      - yesson_internal

  valkey:
    image: valkey/valkey:8-alpine
    profiles:
      - valkey
    restart: unless-stopped
    command: ['valkey-server', '--appendonly', 'yes']
    volumes:
      - yesson_valkey_data:/data
    healthcheck:
      test: ['CMD', 'valkey-cli', 'ping']
      interval: 5s
      timeout: 3s
      retries: 10
    networks:
      - yesson_internal

  seaweedfs:
    image: chrislusf/seaweedfs:latest
    profiles:
      - seaweedfs
    restart: unless-stopped
    command: ['server', '-dir=/data', '-s3', '-s3.port=8333', '-master.volumeSizeLimitMB=1024']
    volumes:
      - yesson_seaweedfs_data:/data
    healthcheck:
      test: ['CMD-SHELL', 'wget -qO- http://127.0.0.1:9333/cluster/status >/dev/null 2>&1 || exit 1']
      interval: 10s
      timeout: 5s
      retries: 10
    networks:
      - yesson_internal

  caddy:
    image: caddy:2.9-alpine
    restart: unless-stopped
    depends_on:
      yesson-server:
        condition: service_healthy
    ports:
      - '80:80'
      - '443:443'
      - '443:443/udp'
    environment:
      YESSON_DOMAIN: \${YESSON_DOMAIN:-${domain}}
      YESSON_USERCONTENT_DOMAIN: \${YESSON_USERCONTENT_DOMAIN:-${usercontentDomain}}
      YESSON_TLS_DIRECTIVE: \${YESSON_TLS_DIRECTIVE:-${acmeEmail}}
      YESSON_MCP_UPSTREAM: yesson-mcp:3002
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - yesson_caddy_data:/data
      - yesson_caddy_config:/config
    networks:
      - yesson_internal

networks:
  yesson_internal:
    driver: bridge

volumes:
  yesson_postgres_data:
  yesson_server_data:
  yesson_valkey_data:
  yesson_seaweedfs_data:
  yesson_caddy_data:
  yesson_caddy_config:
`;

  const caddyfile = `# Yesson Docker VPS Caddyfile — Automatic Let's Encrypt HTTPS
{$YESSON_DOMAIN:${domain}} {
	tls {$YESSON_TLS_DIRECTIVE:${acmeEmail}}
	encode zstd gzip

	handle_path /ws* {
		reverse_proxy yesson-server:1234
	}

	@mcp path /mcp /mcp/* /.well-known/oauth-protected-resource /.well-known/oauth-protected-resource/*
	handle @mcp {
		reverse_proxy {$YESSON_MCP_UPSTREAM:yesson-mcp:3002}
	}

	handle {
		reverse_proxy yesson-server:3001
	}
}

# Isolated user-uploaded content origin (zero cookies, strict sandbox CSP)
{$YESSON_USERCONTENT_DOMAIN:${usercontentDomain}} {
	tls {$YESSON_TLS_DIRECTIVE:${acmeEmail}}

	header {
		Content-Security-Policy "default-src 'none'; sandbox"
		X-Content-Type-Options "nosniff"
		X-Frame-Options "DENY"
		Referrer-Policy "no-referrer"
		Cross-Origin-Resource-Policy "cross-origin"
		-Server
	}

	@allowed_blob {
		method GET HEAD
		path /internal/blobs/*
	}

	handle @allowed_blob {
		reverse_proxy yesson-server:3001 {
			header_up -Cookie
		}
	}

	handle {
		respond "Not Found" 404
	}
}
`;

  const oracleIptablesBlock =
    config.provider === 'oracle_arm'
      ? `
# Oracle Cloud Ubuntu images enforce restrictive iptables rules alongside OCI Security Lists
if command -v iptables >/dev/null 2>&1; then
  iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null || iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
  iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
  iptables -C INPUT -p udp --dport 443 -j ACCEPT 2>/dev/null || iptables -I INPUT 6 -m state --state NEW -p udp --dport 443 -j ACCEPT
  command -v netfilter-persistent >/dev/null 2>&1 && netfilter-persistent save || true
fi
`
      : '';

  const swapBlock = config.installSwap
    ? `
# 2. Create 2 GiB swapfile for headroom during migrations & PDF renders
if [ ! -f /swapfile ] && ! swapon --show | grep -q '/swapfile'; then
  fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
`
    : '';

  const bootstrapScript = `#!/usr/bin/env bash
# Yesson 1-Command Ubuntu/Debian VPS Bootstrap Script
# Target: ${DOCKER_VPS_PROVIDER_META[config.provider].label} (${domain})
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run as root: sudo bash bootstrap.sh" >&2
  exit 1
fi

INSTALL_DIR="/opt/yesson"
echo "==> [1/5] Installing Docker Engine & Compose plugin..."
apt-get update -y
apt-get install -y ca-certificates curl gnupg ufw
install -m 0755 -d /etc/apt/keyrings
if [ ! -f /etc/apt/keyrings/docker.asc ]; then
  . /etc/os-release
  curl -fsSL "https://download.docker.com/linux/\${ID}/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/\${ID} \${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
  apt-get update -y
fi
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
${swapBlock}
echo "==> [2/5] Configuring host firewall (SSH ${sshPort}, HTTP 80, HTTPS 443)..."
ufw default deny incoming
ufw default allow outgoing
ufw allow ${sshPort}/tcp comment "SSH"
ufw allow 80/tcp comment "Caddy ACME HTTP"
ufw allow 443/tcp comment "Caddy HTTPS"
ufw allow 443/udp comment "Caddy HTTP/3"
ufw --force enable
${oracleIptablesBlock}
echo "==> [3/5] Writing hardened Yesson stack into \${INSTALL_DIR}..."
mkdir -p "\${INSTALL_DIR}"
chmod 700 "\${INSTALL_DIR}"

cat > "\${INSTALL_DIR}/.env" <<'YESSON_ENV_EOF'
${envFile.trimEnd()}
YESSON_ENV_EOF
chmod 600 "\${INSTALL_DIR}/.env"

cat > "\${INSTALL_DIR}/docker-compose.prod.yml" <<'YESSON_COMPOSE_EOF'
${dockerComposeYml.trimEnd()}
YESSON_COMPOSE_EOF

cat > "\${INSTALL_DIR}/Caddyfile" <<'YESSON_CADDY_EOF'
${caddyfile.trimEnd()}
YESSON_CADDY_EOF

echo "==> [4/5] Starting Yesson stack via Docker Compose..."
cd "\${INSTALL_DIR}"
${composeCmd} pull || true
${composeCmd} up -d

echo "==> [5/5] Verifying live HTTPS /health & /v1/meta..."
for i in $(seq 1 30); do
  if curl -fsS "https://${domain}/health" >/dev/null 2>&1; then
    echo "Yesson is live at https://${domain} (Hosting Portal: https://${domain}/hosting)"
    curl -fsS "https://${domain}/v1/meta" && echo ""
    exit 0
  fi
  sleep 2
done

echo "Stack started; check DNS A/AAAA records for ${domain} and run: ${composeCmd} logs -f caddy yesson-server"
`;

  const files: PresetGeneratedFile[] = [
    { id: 'bootstrap', filename: 'bootstrap.sh', language: 'bash', content: bootstrapScript },
    {
      id: 'compose',
      filename: 'docker-compose.prod.yml',
      language: 'yaml',
      content: dockerComposeYml,
    },
    { id: 'env', filename: '.env', language: 'env', content: envFile },
    { id: 'caddy', filename: 'Caddyfile', language: 'caddy', content: caddyfile },
  ];

  return {
    providerLabel: DOCKER_VPS_PROVIDER_META[config.provider].label,
    files,
    envFile,
    dockerComposeYml,
    caddyfile,
    bootstrapScript,
    oneCommandBootstrap: 'chmod 700 bootstrap.sh && sudo ./bootstrap.sh',
    dnsRecords: [
      { type: 'A', host: domain, value: '<YOUR_VPS_PUBLIC_IPV4>' },
      { type: 'A', host: usercontentDomain, value: '<YOUR_VPS_PUBLIC_IPV4>' },
    ],
    warnings,
    pdfExportSupported,
  };
}

// ---------------------------------------------------------------------------
// (b) Persistent-Volume PaaS Preset Generator (Coolify / Railway / Fly.io / Render)
// ---------------------------------------------------------------------------

export type PaasPlatform = 'coolify' | 'railway' | 'fly' | 'render';
export type PaasBlobStorageMode = 'volume' | 's3';

export interface PaasPresetConfig {
  platform: PaasPlatform;
  appName: string;
  domain: string;
  usercontentDomain: string;
  region: string;
  memoryMb: 512 | 1024 | 2048;
  blobStorage: PaasBlobStorageMode;
  volumeSizeGb: number;
  s3Endpoint: string;
  s3Region: string;
  s3Bucket: string;
  enableValkey: boolean;
  securityPreset: HostingSecurityPreset;
  appVersion: string;
  secrets: {
    authSecret: string;
    hostAdminToken: string;
    postgresPassword: string;
    s3AccessKey: string;
    s3SecretKey: string;
  };
}

export interface GeneratedPaasPreset {
  platform: PaasPlatform;
  platformLabel: string;
  files: PresetGeneratedFile[];
  deploySteps: string[];
  warnings: string[];
  pdfExportSupported: boolean;
}

export const PAAS_PLATFORM_META: Record<
  PaasPlatform,
  { label: string; primaryFile: string; summary: string }
> = {
  coolify: {
    label: 'Coolify (Self-Hosted PaaS)',
    primaryFile: 'docker-compose.coolify.yml',
    summary:
      'Docker Compose stack wired for Coolify persistent volumes, Postgres 17 & automatic Traefik/Caddy HTTPS.',
  },
  railway: {
    label: 'Railway (Persistent Volume + Postgres)',
    primaryFile: 'railway.toml',
    summary:
      'Dockerfile deployment with Railway Managed Postgres, mounted `/var/lib/yesson` volume or S3, and `/health` checks.',
  },
  fly: {
    label: 'Fly.io (Machines + Persistent Volume)',
    primaryFile: 'fly.toml',
    summary:
      'Always-on Fly Machine (`auto_stop_machines = "off"` for Yjs WebSockets), Fly Volume or S3, and Fly Postgres.',
  },
  render: {
    label: 'Render (Blueprint `render.yaml`)',
    primaryFile: 'render.yaml',
    summary:
      '1-click Render Blueprint provisioning managed PostgreSQL 17, persistent disk or S3, and Dockerfile Web Service.',
  },
};

export function createDefaultPaasConfig(): PaasPresetConfig {
  return {
    platform: 'coolify',
    appName: 'yesson-workspace',
    domain: 'notes.example.com',
    usercontentDomain: 'usercontent.notes.example.com',
    region: 'iad',
    memoryMb: 1024,
    blobStorage: 'volume',
    volumeSizeGb: 10,
    s3Endpoint: 'https://<account-id>.r2.cloudflarestorage.com',
    s3Region: 'auto',
    s3Bucket: 'yesson-blobs',
    enableValkey: false,
    securityPreset: 'medium',
    appVersion: DEFAULT_STABLE_VERSION,
    secrets: {
      authSecret: generatePresetHex(32),
      hostAdminToken: generatePresetHex(32),
      postgresPassword: generatePresetHex(24),
      s3AccessKey: `yesson_${generatePresetHex(10)}`,
      s3SecretKey: generatePresetHex(32),
    },
  };
}

export function generatePaasPreset(config: PaasPresetConfig): GeneratedPaasPreset {
  const appName = sanitizeSlug(config.appName, 'yesson-workspace');
  const domain = sanitizeDomain(config.domain, `${appName}.example.com`);
  const usercontentDomain = sanitizeDomain(config.usercontentDomain, `usercontent.${domain}`);
  const region = sanitizeSlug(config.region, 'iad');
  const volumeSizeGb =
    Number.isInteger(config.volumeSizeGb) && config.volumeSizeGb >= 1 && config.volumeSizeGb <= 1000
      ? config.volumeSizeGb
      : 10;
  const appVersion = config.appVersion.trim() || DEFAULT_STABLE_VERSION;
  const releaseTag = normalizeReleaseTag(appVersion);
  const pdfExportSupported = config.memoryMb >= 1024;
  const blobDriver = config.blobStorage === 's3' ? 's3' : 'local-fs';
  const s3Endpoint = config.s3Endpoint.trim() || 'https://<account-id>.r2.cloudflarestorage.com';
  const s3Region = config.s3Region.trim() || 'auto';
  const s3Bucket = config.s3Bucket.trim() || 'yesson-blobs';

  const warnings: string[] = [];
  if (!pdfExportSupported) {
    warnings.push(
      `Container RAM (${config.memoryMb} MiB) is below 1024 MiB (1 GiB). PDF export will return HTTP 503 with actionable guidance while Markdown, HTML, and CSV exports remain 100% functional.`,
    );
  }
  if (config.blobStorage === 'volume' && config.platform !== 'coolify') {
    warnings.push(
      'Persistent PaaS disks bind to a single replica (`numReplicas = 1`). For multi-replica horizontal scaling, switch Blob Storage to External S3 (R2/B2/S3) and enable Valkey.',
    );
  }
  if (usercontentDomain === domain) {
    warnings.push(
      `Set USERCONTENT_ORIGIN to a separate domain (e.g. usercontent.${domain}) to isolate user-uploaded blobs from session cookies.`,
    );
  }

  if (config.platform === 'coolify') {
    const valkeyService = config.enableValkey
      ? `
  valkey:
    image: valkey/valkey:8-alpine
    restart: unless-stopped
    command: ['valkey-server', '--appendonly', 'yes']
    volumes:
      - yesson_valkey_data:/data
    healthcheck:
      test: ['CMD', 'valkey-cli', 'ping']
      interval: 5s
      timeout: 3s
      retries: 10
`
      : '';

    const coolifyCompose = `# Coolify Docker Compose Resource for Yesson (Persistent Postgres 17 + ${config.blobStorage === 's3' ? 'External S3' : 'Persistent Volume'})
services:
  postgres:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: yesson
      POSTGRES_PASSWORD: \${SERVICE_PASSWORD_POSTGRES}
      POSTGRES_DB: yesson
    volumes:
      - yesson_postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U yesson -d yesson']
      interval: 5s
      timeout: 5s
      retries: 12

  yesson-server:
    image: \${YESSON_SERVER_IMAGE:-${DEFAULT_GHCR_SERVER_REPO}:${releaseTag}}
    restart: unless-stopped
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp:rw,noexec,nosuid,size=256m
    depends_on:
      postgres:
        condition: service_healthy
    environment:
      SERVICE_FQDN_YESSON_3001: https://${domain}
      NODE_ENV: production
      HOST: 0.0.0.0
      PORT: '3001'
      AUTO_MIGRATE: 'true'
      AUTO_MIGRATE_BACKUP: 'true'
      ALLOW_NATIVE_CLIENTS: 'true'
      SERVE_WEB_DIST: 'true'
      WEB_DIST_DIR: /app/web-dist
      YESSON_MEMORY_LIMIT_MB: '${config.memoryMb}'
      DATABASE_URL: postgres://yesson:\${SERVICE_PASSWORD_POSTGRES}@postgres:5432/yesson
      VALKEY_URL: ${config.enableValkey ? 'redis://valkey:6379' : "''"}
      ENABLE_PG_BOSS: 'true'
      ENABLE_HOCUSPOCUS: 'true'
      HOCUSPOCUS_PORT: '1234'
      REQUIRE_AUTH: 'true'
      AUTH_SECRET: \${AUTH_SECRET:?AUTH_SECRET is required}
      HOST_ADMIN_TOKEN: \${HOST_ADMIN_TOKEN:?HOST_ADMIN_TOKEN is required}
      AUTH_BASE_URL: https://${domain}
      USERCONTENT_ORIGIN: https://${usercontentDomain}
      CORS_ALLOWED_ORIGINS: https://${domain}
      TRUST_PROXY: '1'
      YESSON_SECURITY_PRESET: ${config.securityPreset}
      YESSON_DATA_DIR: /var/lib/yesson
      BLOB_STORE_DRIVER: ${blobDriver}
      BLOB_STORE_LOCAL_DIR: /var/lib/yesson/blobs
      BACKUP_ROOT: /var/lib/yesson/backups${
        config.blobStorage === 's3'
          ? `
      BLOB_STORE_S3_ENDPOINT: \${BLOB_STORE_S3_ENDPOINT}
      BLOB_STORE_S3_REGION: \${BLOB_STORE_S3_REGION:-${s3Region}}
      BLOB_STORE_S3_BUCKET: \${BLOB_STORE_S3_BUCKET:-${s3Bucket}}
      BLOB_STORE_S3_ACCESS_KEY_ID: \${BLOB_STORE_S3_ACCESS_KEY_ID}
      BLOB_STORE_S3_SECRET_ACCESS_KEY: \${BLOB_STORE_S3_SECRET_ACCESS_KEY}
      BLOB_STORE_S3_FORCE_PATH_STYLE: 'false'`
          : ''
      }
    volumes:
      - yesson_server_data:/var/lib/yesson
    healthcheck:
      test:
        [
          'CMD',
          'node',
          '-e',
          "fetch('http://127.0.0.1:3001/health').then(async (r) => { if (!r.ok) process.exit(1); const b = await r.json(); process.exit(b && b.status === 'ok' ? 0 : 1); }).catch(() => process.exit(1));",
        ]
      interval: 15s
      timeout: 5s
      retries: 5
${valkeyService}
volumes:
  yesson_postgres_data:
  yesson_server_data:${config.enableValkey ? '\n  yesson_valkey_data:' : ''}
`;

    const coolifyEnv =
      [
        '# Coolify Environment Variables (paste into Coolify Resource -> Environment Variables)',
        `SERVICE_PASSWORD_POSTGRES=${config.secrets.postgresPassword}`,
        `AUTH_SECRET=${config.secrets.authSecret}`,
        `HOST_ADMIN_TOKEN=${config.secrets.hostAdminToken}`,
        ...(config.blobStorage === 's3'
          ? [
              `BLOB_STORE_S3_ENDPOINT=${s3Endpoint}`,
              `BLOB_STORE_S3_REGION=${s3Region}`,
              `BLOB_STORE_S3_BUCKET=${s3Bucket}`,
              `BLOB_STORE_S3_ACCESS_KEY_ID=${config.secrets.s3AccessKey}`,
              `BLOB_STORE_S3_SECRET_ACCESS_KEY=${config.secrets.s3SecretKey}`,
            ]
          : []),
      ].join('\n') + '\n';

    return {
      platform: 'coolify',
      platformLabel: PAAS_PLATFORM_META.coolify.label,
      files: [
        {
          id: 'coolify-compose',
          filename: 'docker-compose.coolify.yml',
          language: 'yaml',
          content: coolifyCompose,
        },
        { id: 'coolify-env', filename: '.env.coolify', language: 'env', content: coolifyEnv },
      ],
      deploySteps: [
        'In Coolify, create a new Docker Compose resource and paste `docker-compose.coolify.yml`.',
        'Paste the generated secrets from `.env.coolify` into Coolify Environment Variables.',
        `Attach your custom domain https://${domain} (and proxy /ws* to port 1234 if exposing Hocuspocus on a separate port).`,
        `Deploy and verify https://${domain}/health and https://${domain}/v1/meta.`,
      ],
      warnings,
      pdfExportSupported,
    };
  }

  if (config.platform === 'railway') {
    const railwayToml = `# Railway Deployment Configuration for Yesson
# Attach a Railway PostgreSQL 17 service and ${config.blobStorage === 's3' ? 'configure External S3 env vars' : `a persistent Volume mounted at /var/lib/yesson (${volumeSizeGb} GB)`}.
[build]
builder = "DOCKERFILE"
dockerfilePath = "infra/docker/Dockerfile.server"

[deploy]
healthcheckPath = "/health"
healthcheckTimeout = 60
restartPolicyType = "ON_FAILURE"
restartPolicyMaxRetries = 5
numReplicas = 1
`;

    const railwayEnv =
      [
        '# Railway Service Variables (Shared with Postgres plugin via reference variable)',
        'NODE_ENV=production',
        'HOST=0.0.0.0',
        'PORT=3001',
        'SERVE_WEB_DIST=true',
        'WEB_DIST_DIR=/app/web-dist',
        'AUTO_MIGRATE=true',
        'AUTO_MIGRATE_BACKUP=true',
        'ALLOW_NATIVE_CLIENTS=true',
        'REQUIRE_AUTH=true',
        'TRUST_PROXY=1',
        'ENABLE_PG_BOSS=true',
        'ENABLE_HOCUSPOCUS=true',
        'HOCUSPOCUS_PORT=1234',
        `YESSON_MEMORY_LIMIT_MB=${config.memoryMb}`,
        `YESSON_SECURITY_PRESET=${config.securityPreset}`,
        'DATABASE_URL=${{Postgres.DATABASE_URL}}',
        `VALKEY_URL=${config.enableValkey ? '${{Redis.REDIS_URL}}' : ''}`,
        `AUTH_BASE_URL=https://${domain}`,
        `USERCONTENT_ORIGIN=https://${usercontentDomain}`,
        `CORS_ALLOWED_ORIGINS=https://${domain}`,
        `AUTH_SECRET=${config.secrets.authSecret}`,
        `HOST_ADMIN_TOKEN=${config.secrets.hostAdminToken}`,
        'YESSON_DATA_DIR=/var/lib/yesson',
        `BLOB_STORE_DRIVER=${blobDriver}`,
        'BLOB_STORE_LOCAL_DIR=/var/lib/yesson/blobs',
        'BACKUP_ROOT=/var/lib/yesson/backups',
        ...(config.blobStorage === 's3'
          ? [
              `BLOB_STORE_S3_ENDPOINT=${s3Endpoint}`,
              `BLOB_STORE_S3_REGION=${s3Region}`,
              `BLOB_STORE_S3_BUCKET=${s3Bucket}`,
              `BLOB_STORE_S3_ACCESS_KEY_ID=${config.secrets.s3AccessKey}`,
              `BLOB_STORE_S3_SECRET_ACCESS_KEY=${config.secrets.s3SecretKey}`,
              'BLOB_STORE_S3_FORCE_PATH_STYLE=false',
            ]
          : []),
      ].join('\n') + '\n';

    return {
      platform: 'railway',
      platformLabel: PAAS_PLATFORM_META.railway.label,
      files: [
        { id: 'railway-toml', filename: 'railway.toml', language: 'toml', content: railwayToml },
        { id: 'railway-env', filename: 'railway.env', language: 'env', content: railwayEnv },
      ],
      deploySteps: [
        'Add `railway.toml` to your Yesson repository root and connect it to a new Railway project.',
        'Add a PostgreSQL 17 database service in the same Railway project (exposes `${{Postgres.DATABASE_URL}}`).',
        config.blobStorage === 'volume'
          ? `Attach a Railway Volume mounted at \`/var/lib/yesson\` (${volumeSizeGb} GB) to the Yesson service.`
          : `Confirm your external S3 bucket (${s3Bucket}) credentials in Railway Variables.`,
        'Paste `railway.env` into the Railway Raw Variable Editor and deploy.',
      ],
      warnings,
      pdfExportSupported,
    };
  }

  if (config.platform === 'fly') {
    const flyMountsBlock =
      config.blobStorage === 'volume'
        ? `
[[mounts]]
  source = "yesson_data"
  destination = "/var/lib/yesson"
  initial_size = "${volumeSizeGb}gb"
`
        : '';

    const flyToml = `# Fly.io Configuration for Yesson (Persistent Volume + Fly Postgres)
app = "${appName}"
primary_region = "${region}"

[build]
  dockerfile = "infra/docker/Dockerfile.server"

[env]
  NODE_ENV = "production"
  HOST = "0.0.0.0"
  PORT = "3001"
  SERVE_WEB_DIST = "true"
  WEB_DIST_DIR = "/app/web-dist"
  AUTO_MIGRATE = "true"
  AUTO_MIGRATE_BACKUP = "true"
  ALLOW_NATIVE_CLIENTS = "true"
  REQUIRE_AUTH = "true"
  TRUST_PROXY = "1"
  ENABLE_PG_BOSS = "true"
  ENABLE_HOCUSPOCUS = "true"
  HOCUSPOCUS_PORT = "1234"
  YESSON_MEMORY_LIMIT_MB = "${config.memoryMb}"
  YESSON_SECURITY_PRESET = "${config.securityPreset}"
  AUTH_BASE_URL = "https://${domain}"
  USERCONTENT_ORIGIN = "https://${usercontentDomain}"
  CORS_ALLOWED_ORIGINS = "https://${domain}"
  YESSON_DATA_DIR = "/var/lib/yesson"
  BLOB_STORE_DRIVER = "${blobDriver}"
  BLOB_STORE_LOCAL_DIR = "/var/lib/yesson/blobs"
  BACKUP_ROOT = "/var/lib/yesson/backups"${
    config.blobStorage === 's3'
      ? `
  BLOB_STORE_S3_ENDPOINT = "${s3Endpoint}"
  BLOB_STORE_S3_REGION = "${s3Region}"
  BLOB_STORE_S3_BUCKET = "${s3Bucket}"
  BLOB_STORE_S3_FORCE_PATH_STYLE = "false"`
      : ''
  }

[http_service]
  internal_port = 3001
  force_https = true
  auto_stop_machines = "off"
  auto_start_machines = true
  min_machines_running = 1
  processes = ["app"]

  [[http_service.checks]]
    interval = "15s"
    timeout = "5s"
    grace_period = "20s"
    method = "GET"
    path = "/health"
${flyMountsBlock}
[[vm]]
  memory = "${config.memoryMb}mb"
  cpu_kind = "shared"
  cpus = ${config.memoryMb >= 2048 ? 2 : 1}
`;

    const flySecretsScript = `#!/usr/bin/env bash
# Provision Fly.io Postgres, persistent volume, and secrets for ${appName}
set -euo pipefail

fly apps create "${appName}" || true
fly postgres create --name "${appName}-db" --region "${region}"
fly postgres attach "${appName}-db" --app "${appName}"
${
  config.blobStorage === 'volume'
    ? `fly volumes create yesson_data --region "${region}" --size ${volumeSizeGb} --app "${appName}"`
    : '# Using External S3 blob storage — no Fly Volume required for uploads'
}
fly secrets set --app "${appName}" \\
  AUTH_SECRET="${config.secrets.authSecret}" \\
  HOST_ADMIN_TOKEN="${config.secrets.hostAdminToken}"${
    config.blobStorage === 's3'
      ? ` \\
  BLOB_STORE_S3_ACCESS_KEY_ID="${config.secrets.s3AccessKey}" \\
  BLOB_STORE_S3_SECRET_ACCESS_KEY="${config.secrets.s3SecretKey}"`
      : ''
  }

fly deploy --config fly.toml --app "${appName}"
`;

    return {
      platform: 'fly',
      platformLabel: PAAS_PLATFORM_META.fly.label,
      files: [
        { id: 'fly-toml', filename: 'fly.toml', language: 'toml', content: flyToml },
        {
          id: 'fly-secrets',
          filename: 'fly-secrets.sh',
          language: 'bash',
          content: flySecretsScript,
        },
      ],
      deploySteps: [
        'Install `flyctl` (`fly auth login`) and save `fly.toml` in your repository root.',
        'Run `bash fly-secrets.sh` to provision Fly Postgres, attach `DATABASE_URL`, set secrets, and deploy.',
        `Add custom TLS certs via \`fly certs add ${domain}\` (and \`${usercontentDomain}\` if using isolated blob origins).`,
        `Verify https://${domain}/health and https://${domain}/v1/meta.`,
      ],
      warnings,
      pdfExportSupported,
    };
  }

  // Render Blueprint (`render.yaml`)
  const renderPlan =
    config.memoryMb >= 2048 ? 'standard' : config.memoryMb >= 1024 ? 'starter' : 'starter';
  const renderDiskBlock =
    config.blobStorage === 'volume'
      ? `    disk:
      name: yesson-data
      mountPath: /var/lib/yesson
      sizeGB: ${volumeSizeGb}
`
      : '';
  const renderS3EnvVars =
    config.blobStorage === 's3'
      ? `      - key: BLOB_STORE_S3_ENDPOINT
        value: ${s3Endpoint}
      - key: BLOB_STORE_S3_REGION
        value: ${s3Region}
      - key: BLOB_STORE_S3_BUCKET
        value: ${s3Bucket}
      - key: BLOB_STORE_S3_ACCESS_KEY_ID
        sync: false
      - key: BLOB_STORE_S3_SECRET_ACCESS_KEY
        sync: false
      - key: BLOB_STORE_S3_FORCE_PATH_STYLE
        value: "false"
`
      : '';

  const renderYaml = `# Render Blueprint for Yesson (Managed PostgreSQL 17 + ${config.blobStorage === 's3' ? 'External S3' : 'Persistent Disk'})
databases:
  - name: ${appName}-db
    databaseName: yesson
    user: yesson
    plan: basic-256mb
    postgresMajorVersion: "17"
    region: ${region}

services:
  - type: web
    name: ${appName}
    runtime: docker
    dockerfilePath: ./infra/docker/Dockerfile.server
    dockerContext: .
    region: ${region}
    plan: ${renderPlan}
    healthCheckPath: /health
${renderDiskBlock}    envVars:
      - key: NODE_ENV
        value: production
      - key: HOST
        value: 0.0.0.0
      - key: PORT
        value: "3001"
      - key: SERVE_WEB_DIST
        value: "true"
      - key: WEB_DIST_DIR
        value: /app/web-dist
      - key: AUTO_MIGRATE
        value: "true"
      - key: AUTO_MIGRATE_BACKUP
        value: "true"
      - key: ALLOW_NATIVE_CLIENTS
        value: "true"
      - key: REQUIRE_AUTH
        value: "true"
      - key: TRUST_PROXY
        value: "1"
      - key: ENABLE_PG_BOSS
        value: "true"
      - key: ENABLE_HOCUSPOCUS
        value: "true"
      - key: HOCUSPOCUS_PORT
        value: "1234"
      - key: YESSON_MEMORY_LIMIT_MB
        value: "${config.memoryMb}"
      - key: YESSON_SECURITY_PRESET
        value: ${config.securityPreset}
      - key: DATABASE_URL
        fromDatabase:
          name: ${appName}-db
          property: connectionString
      - key: AUTH_BASE_URL
        value: https://${domain}
      - key: USERCONTENT_ORIGIN
        value: https://${usercontentDomain}
      - key: CORS_ALLOWED_ORIGINS
        value: https://${domain}
      - key: AUTH_SECRET
        generateValue: true
      - key: HOST_ADMIN_TOKEN
        generateValue: true
      - key: YESSON_DATA_DIR
        value: /var/lib/yesson
      - key: BLOB_STORE_DRIVER
        value: ${blobDriver}
      - key: BLOB_STORE_LOCAL_DIR
        value: /var/lib/yesson/blobs
      - key: BACKUP_ROOT
        value: /var/lib/yesson/backups
${renderS3EnvVars}`;

  const renderEnvExample =
    [
      '# Render Secret Values (for sync: false keys or manual override)',
      `AUTH_SECRET=${config.secrets.authSecret}`,
      `HOST_ADMIN_TOKEN=${config.secrets.hostAdminToken}`,
      ...(config.blobStorage === 's3'
        ? [
            `BLOB_STORE_S3_ACCESS_KEY_ID=${config.secrets.s3AccessKey}`,
            `BLOB_STORE_S3_SECRET_ACCESS_KEY=${config.secrets.s3SecretKey}`,
          ]
        : []),
    ].join('\n') + '\n';

  return {
    platform: 'render',
    platformLabel: PAAS_PLATFORM_META.render.label,
    files: [
      { id: 'render-yaml', filename: 'render.yaml', language: 'yaml', content: renderYaml },
      {
        id: 'render-env',
        filename: '.env.render.example',
        language: 'env',
        content: renderEnvExample,
      },
    ],
    deploySteps: [
      'Commit `render.yaml` to your repository root (never commit `.env.render.example` with live secrets).',
      'In Render Dashboard -> Blueprints -> New Blueprint Instance, select your repository.',
      'Fill in any `sync: false` S3 credentials if using External S3, then click Apply.',
      `Attach your custom domain (${domain}) and verify https://${domain}/health.`,
    ],
    warnings,
    pdfExportSupported,
  };
}

// ---------------------------------------------------------------------------
// (c) Home PC + Zero-Port-Forward Tunnel Preset Generator (Cloudflare Tunnel / Tailscale Funnel)
// ---------------------------------------------------------------------------

export type TunnelProvider = 'cloudflare_tunnel' | 'tailscale_funnel';
export type TailscaleExposureMode = 'funnel_public' | 'serve_tailnet';

export interface TunnelPresetConfig {
  provider: TunnelProvider;
  domain: string;
  usercontentDomain: string;
  tunnelName: string;
  tailscaleMode: TailscaleExposureMode;
  localPort: number;
  hocuspocusPort: number;
  securityPreset: HostingSecurityPreset;
  lockHostAdminToLoopback: boolean;
  appVersion: string;
  secrets: {
    authSecret: string;
    hostAdminToken: string;
    postgresPassword: string;
  };
}

export interface GeneratedTunnelPreset {
  provider: TunnelProvider;
  providerLabel: string;
  files: PresetGeneratedFile[];
  setupSteps: string[];
  warnings: string[];
}

export function createDefaultTunnelConfig(): TunnelPresetConfig {
  return {
    provider: 'cloudflare_tunnel',
    domain: 'notes.example.com',
    usercontentDomain: 'usercontent.notes.example.com',
    tunnelName: 'yesson-home',
    tailscaleMode: 'funnel_public',
    localPort: 3001,
    hocuspocusPort: 1234,
    securityPreset: 'high',
    lockHostAdminToLoopback: true,
    appVersion: DEFAULT_STABLE_VERSION,
    secrets: {
      authSecret: generatePresetHex(32),
      hostAdminToken: generatePresetHex(32),
      postgresPassword: generatePresetHex(24),
    },
  };
}

export function generateTunnelPreset(config: TunnelPresetConfig): GeneratedTunnelPreset {
  const localPort = clampPort(config.localPort, 3001);
  const wsPort = clampPort(config.hocuspocusPort, 1234);
  const appVersion = config.appVersion.trim() || DEFAULT_STABLE_VERSION;
  const releaseTag = normalizeReleaseTag(appVersion);
  const tunnelName = sanitizeSlug(config.tunnelName, 'yesson-home');
  const warnings: string[] = [];

  if (config.provider === 'cloudflare_tunnel') {
    const domain = sanitizeDomain(config.domain, 'notes.example.com');
    const usercontentDomain = sanitizeDomain(config.usercontentDomain, `usercontent.${domain}`);

    if (usercontentDomain === domain) {
      warnings.push(
        `Configure a separate Cloudflare hostname (${`usercontent.${domain}`}) for USERCONTENT_ORIGIN so user uploads never share session cookies.`,
      );
    }
    if (!config.lockHostAdminToLoopback) {
      warnings.push(
        'Keeping HOST_ADMIN_LOOPBACK_ONLY=true is strongly recommended on Home PC tunnels so `/host-admin/*` is only reachable directly from your Home PC.',
      );
    }

    const envFile = `# Yesson Home PC + Cloudflare Tunnel (.env.tunnel)
# Zero inbound router port forwarding required. Keep chmod 600.
YESSON_VERSION=${releaseTag}
APP_VERSION=${appVersion}
YESSON_DOMAIN=${domain}
YESSON_USERCONTENT_DOMAIN=${usercontentDomain}
YESSON_SECURITY_PRESET=${config.securityPreset}
AUTO_MIGRATE=true
AUTO_MIGRATE_BACKUP=true
ALLOW_NATIVE_CLIENTS=true
CORS_ALLOWED_ORIGINS=
TRUST_PROXY=1
REQUIRE_AUTH=true

# Cryptographic & Host-Admin Secrets
AUTH_SECRET=${config.secrets.authSecret}
HOST_ADMIN_TOKEN=${config.secrets.hostAdminToken}
HOST_ADMIN_ALLOW_LOOPBACK=true
HOST_ADMIN_LOOPBACK_ONLY=${config.lockHostAdminToLoopback ? 'true' : 'false'}

# PostgreSQL 17 (Local Home PC SSD)
POSTGRES_USER=yesson
POSTGRES_PASSWORD=${config.secrets.postgresPassword}
POSTGRES_DB=yesson

# Paste your Cloudflare Zero Trust Tunnel token from:
# https://one.dash.cloudflare.com -> Networks -> Tunnels -> ${tunnelName}
CLOUDFLARE_TUNNEL_TOKEN=
`;

    const cloudflaredConfigYml = `# Optional locally-managed cloudflared ingress rules (~/.cloudflared/config.yml)
# If using Dashboard-managed Tunnel Tokens, mirror these exact public hostnames in Cloudflare Zero Trust.
tunnel: ${tunnelName}
credentials-file: /etc/cloudflared/${tunnelName}.json

ingress:
  - hostname: ${domain}
    path: ^/ws(/.*)?$
    service: http://yesson-server:${wsPort}
  - hostname: ${domain}
    service: http://yesson-server:${localPort}
  - hostname: ${usercontentDomain}
    path: ^/internal/blobs/.*$
    service: http://yesson-server:${localPort}
  - hostname: ${usercontentDomain}
    service: http_status:404
  - service: http_status:404
`;

    const composeYml = `# Yesson Home PC + Cloudflare Tunnel (Zero Inbound Ports Opened)
name: yesson-tunnel

services:
  postgres:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: \${POSTGRES_USER:-yesson}
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}
      POSTGRES_DB: \${POSTGRES_DB:-yesson}
    volumes:
      - yesson_postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U \${POSTGRES_USER:-yesson} -d \${POSTGRES_DB:-yesson}']
      interval: 5s
      timeout: 5s
      retries: 12
    networks:
      - yesson_tunnel_net

  yesson-server:
    image: \${YESSON_SERVER_IMAGE:-${DEFAULT_GHCR_SERVER_REPO}:\${YESSON_VERSION:-${releaseTag}}}
    restart: unless-stopped
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp:rw,noexec,nosuid,size=256m
    depends_on:
      postgres:
        condition: service_healthy
    ports:
      - '127.0.0.1:${localPort}:${localPort}'
    environment:
      NODE_ENV: production
      HOST: 0.0.0.0
      PORT: '${localPort}'
      AUTO_MIGRATE: \${AUTO_MIGRATE:-true}
      AUTO_MIGRATE_BACKUP: \${AUTO_MIGRATE_BACKUP:-true}
      ALLOW_NATIVE_CLIENTS: \${ALLOW_NATIVE_CLIENTS:-true}
      SERVE_WEB_DIST: 'true'
      WEB_DIST_DIR: /app/web-dist
      DATABASE_URL: postgres://\${POSTGRES_USER:-yesson}:\${POSTGRES_PASSWORD}@postgres:5432/\${POSTGRES_DB:-yesson}
      ENABLE_PG_BOSS: 'true'
      ENABLE_HOCUSPOCUS: 'true'
      HOCUSPOCUS_PORT: '${wsPort}'
      REQUIRE_AUTH: 'true'
      AUTH_SECRET: \${AUTH_SECRET:?AUTH_SECRET is required}
      HOST_ADMIN_TOKEN: \${HOST_ADMIN_TOKEN:?HOST_ADMIN_TOKEN is required}
      HOST_ADMIN_ALLOW_LOOPBACK: \${HOST_ADMIN_ALLOW_LOOPBACK:-true}
      HOST_ADMIN_LOOPBACK_ONLY: \${HOST_ADMIN_LOOPBACK_ONLY:-${config.lockHostAdminToLoopback ? 'true' : 'false'}}
      AUTH_BASE_URL: https://${domain}
      USERCONTENT_ORIGIN: https://${usercontentDomain}
      CORS_ALLOWED_ORIGINS: \${CORS_ALLOWED_ORIGINS:-}
      TRUST_PROXY: '1'
      YESSON_SECURITY_PRESET: \${YESSON_SECURITY_PRESET:-${config.securityPreset}}
      YESSON_DATA_DIR: /var/lib/yesson
      BLOB_STORE_DRIVER: local-fs
      BLOB_STORE_LOCAL_DIR: /var/lib/yesson/blobs
      BACKUP_ROOT: /var/lib/yesson/backups
    volumes:
      - yesson_server_data:/var/lib/yesson
    healthcheck:
      test:
        [
          'CMD',
          'node',
          '-e',
          "fetch('http://127.0.0.1:${localPort}/health').then(async (r) => { if (!r.ok) process.exit(1); const b = await r.json(); process.exit(b && b.status === 'ok' ? 0 : 1); }).catch(() => process.exit(1));",
        ]
      interval: 15s
      timeout: 5s
      retries: 5
    networks:
      - yesson_tunnel_net

  cloudflared:
    image: cloudflare/cloudflared:latest
    restart: unless-stopped
    depends_on:
      yesson-server:
        condition: service_healthy
    command: ['tunnel', '--no-autoupdate', 'run']
    environment:
      TUNNEL_TOKEN: \${CLOUDFLARE_TUNNEL_TOKEN:?Set CLOUDFLARE_TUNNEL_TOKEN in .env.tunnel}
    networks:
      - yesson_tunnel_net

networks:
  yesson_tunnel_net:
    driver: bridge

volumes:
  yesson_postgres_data:
  yesson_server_data:
`;

    return {
      provider: 'cloudflare_tunnel',
      providerLabel: 'Cloudflare Tunnel (Zero Port Forwarding)',
      files: [
        {
          id: 'cf-compose',
          filename: 'docker-compose.tunnel.yml',
          language: 'yaml',
          content: composeYml,
        },
        {
          id: 'cf-config',
          filename: 'cloudflared-config.yml',
          language: 'yaml',
          content: cloudflaredConfigYml,
        },
        { id: 'cf-env', filename: '.env.tunnel', language: 'env', content: envFile },
      ],
      setupSteps: [
        `In Cloudflare Zero Trust -> Networks -> Tunnels, create a Cloudflared tunnel named "${tunnelName}" and copy the Tunnel Token into \`.env.tunnel\`.`,
        `Add Public Hostnames matching \`cloudflared-config.yml\`: \`${domain}\` (path \`/ws*\` -> \`http://yesson-server:${wsPort}\`, default -> \`http://yesson-server:${localPort}\`) and \`${usercontentDomain}\` (path \`/internal/blobs/*\` -> \`http://yesson-server:${localPort}\`).`,
        'Run `docker compose --env-file .env.tunnel -f docker-compose.tunnel.yml up -d` on your Home PC — zero router ports opened.',
        `Open https://${domain} from any phone/laptop (manage host locally via http://127.0.0.1:${localPort}/hosting).`,
      ],
      warnings,
    };
  }

  // Tailscale Funnel / Serve
  const tsDomain = sanitizeDomain(config.domain, 'home-pc.tailnet.ts.net');
  const isPublicFunnel = config.tailscaleMode === 'funnel_public';
  const tsSubcommand = isPublicFunnel ? 'funnel' : 'serve';

  if (isPublicFunnel) {
    warnings.push(
      'Tailscale Funnel publishes your Home PC to the public internet with automatic Let’s Encrypt HTTPS. Use the High or Extreme security preset, enable MFA/Passkeys, and keep HOST_ADMIN_LOOPBACK_ONLY=true.',
    );
  }
  if (!tsDomain.endsWith('.ts.net')) {
    warnings.push(
      'Tailscale MagicDNS Funnel/Serve hostnames normally end with `.ts.net` (e.g. `my-pc.tail1234.ts.net`). Run `tailscale status` to check your exact MagicDNS FQDN.',
    );
  }

  const envFile = `# Yesson Home PC + Tailscale ${isPublicFunnel ? 'Funnel (Public HTTPS)' : 'Serve (Private Tailnet HTTPS)'}
# Keep yesson-server bound strictly to 127.0.0.1 — Tailscale handles TLS termination & zero-port-forward ingress.
YESSON_VERSION=${releaseTag}
APP_VERSION=${appVersion}
HOST=127.0.0.1
PORT=${localPort}
HOCUSPOCUS_PORT=${wsPort}
AUTO_MIGRATE=true
AUTO_MIGRATE_BACKUP=true
ALLOW_NATIVE_CLIENTS=true
SERVE_WEB_DIST=true
REQUIRE_AUTH=true
TRUST_PROXY=1
YESSON_SECURITY_PRESET=${config.securityPreset}
AUTH_BASE_URL=https://${tsDomain}
CORS_ALLOWED_ORIGINS=

# Machine-Level Control Plane locked to local Home PC loopback
AUTH_SECRET=${config.secrets.authSecret}
HOST_ADMIN_TOKEN=${config.secrets.hostAdminToken}
HOST_ADMIN_ALLOW_LOOPBACK=true
HOST_ADMIN_LOOPBACK_ONLY=${config.lockHostAdminToLoopback ? 'true' : 'false'}

POSTGRES_USER=yesson
POSTGRES_PASSWORD=${config.secrets.postgresPassword}
POSTGRES_DB=yesson
`;

  const bashScript = `#!/usr/bin/env bash
# Configure Tailscale ${isPublicFunnel ? 'Funnel (Public Internet)' : 'Serve (Private Tailnet Only)'} for Yesson
# Zero router port forwarding · Automatic Let's Encrypt HTTPS on https://${tsDomain}
set -euo pipefail

# Verify Tailscale is connected and MagicDNS HTTPS is enabled
tailscale status >/dev/null

# Reset prior mappings on HTTPS 443 and map Yesson API/SPA + Hocuspocus /ws
tailscale ${tsSubcommand} reset || true
tailscale ${tsSubcommand} --bg --https=443 --set-path=/ws http://127.0.0.1:${wsPort}
tailscale ${tsSubcommand} --bg --https=443 http://127.0.0.1:${localPort}

tailscale ${tsSubcommand} status
echo "Yesson reachable at: https://${tsDomain}"
`;

  const psScript = `# Windows PowerShell — Configure Tailscale ${isPublicFunnel ? 'Funnel (Public Internet)' : 'Serve (Private Tailnet Only)'} for Yesson
$ErrorActionPreference = 'Stop'

tailscale status | Out-Null
tailscale ${tsSubcommand} reset
tailscale ${tsSubcommand} --bg --https=443 --set-path=/ws http://127.0.0.1:${wsPort}
tailscale ${tsSubcommand} --bg --https=443 http://127.0.0.1:${localPort}
tailscale ${tsSubcommand} status
Write-Host "Yesson reachable at: https://${tsDomain}"
`;

  const composeYml = `# Loopback-Only Docker Stack for Tailscale ${isPublicFunnel ? 'Funnel' : 'Serve'} (Zero LAN/WAN Host Exposure)
name: yesson-tailscale

services:
  postgres:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: \${POSTGRES_USER:-yesson}
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}
      POSTGRES_DB: \${POSTGRES_DB:-yesson}
    volumes:
      - yesson_postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U \${POSTGRES_USER:-yesson} -d \${POSTGRES_DB:-yesson}']
      interval: 5s
      timeout: 5s
      retries: 12
    networks:
      - yesson_ts_net

  yesson-server:
    image: \${YESSON_SERVER_IMAGE:-${DEFAULT_GHCR_SERVER_REPO}:\${YESSON_VERSION:-${releaseTag}}}
    restart: unless-stopped
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp:rw,noexec,nosuid,size=256m
    depends_on:
      postgres:
        condition: service_healthy
    ports:
      - '127.0.0.1:${localPort}:${localPort}'
      - '127.0.0.1:${wsPort}:${wsPort}'
    environment:
      NODE_ENV: production
      HOST: 0.0.0.0
      PORT: '${localPort}'
      AUTO_MIGRATE: \${AUTO_MIGRATE:-true}
      AUTO_MIGRATE_BACKUP: \${AUTO_MIGRATE_BACKUP:-true}
      ALLOW_NATIVE_CLIENTS: \${ALLOW_NATIVE_CLIENTS:-true}
      SERVE_WEB_DIST: 'true'
      WEB_DIST_DIR: /app/web-dist
      DATABASE_URL: postgres://\${POSTGRES_USER:-yesson}:\${POSTGRES_PASSWORD}@postgres:5432/\${POSTGRES_DB:-yesson}
      ENABLE_PG_BOSS: 'true'
      ENABLE_HOCUSPOCUS: 'true'
      HOCUSPOCUS_PORT: '${wsPort}'
      REQUIRE_AUTH: 'true'
      AUTH_SECRET: \${AUTH_SECRET:?AUTH_SECRET is required}
      HOST_ADMIN_TOKEN: \${HOST_ADMIN_TOKEN:?HOST_ADMIN_TOKEN is required}
      HOST_ADMIN_ALLOW_LOOPBACK: 'true'
      HOST_ADMIN_LOOPBACK_ONLY: '${config.lockHostAdminToLoopback ? 'true' : 'false'}'
      AUTH_BASE_URL: https://${tsDomain}
      CORS_ALLOWED_ORIGINS: \${CORS_ALLOWED_ORIGINS:-}
      TRUST_PROXY: '1'
      YESSON_SECURITY_PRESET: \${YESSON_SECURITY_PRESET:-${config.securityPreset}}
      YESSON_DATA_DIR: /var/lib/yesson
      BLOB_STORE_DRIVER: local-fs
      BLOB_STORE_LOCAL_DIR: /var/lib/yesson/blobs
      BACKUP_ROOT: /var/lib/yesson/backups
    volumes:
      - yesson_server_data:/var/lib/yesson
    healthcheck:
      test:
        [
          'CMD',
          'node',
          '-e',
          "fetch('http://127.0.0.1:${localPort}/health').then(async (r) => { if (!r.ok) process.exit(1); const b = await r.json(); process.exit(b && b.status === 'ok' ? 0 : 1); }).catch(() => process.exit(1));",
        ]
      interval: 15s
      timeout: 5s
      retries: 5
    networks:
      - yesson_ts_net

networks:
  yesson_ts_net:
    driver: bridge

volumes:
  yesson_postgres_data:
  yesson_server_data:
`;

  return {
    provider: 'tailscale_funnel',
    providerLabel: isPublicFunnel
      ? 'Tailscale Funnel (Public HTTPS · Zero Port Forwarding)'
      : 'Tailscale Serve (Private Tailnet HTTPS · Zero Port Forwarding)',
    files: [
      { id: 'ts-sh', filename: 'tailscale-setup.sh', language: 'bash', content: bashScript },
      { id: 'ts-ps1', filename: 'tailscale-setup.ps1', language: 'powershell', content: psScript },
      { id: 'ts-env', filename: '.env.tunnel', language: 'env', content: envFile },
      {
        id: 'ts-compose',
        filename: 'docker-compose.tunnel.yml',
        language: 'yaml',
        content: composeYml,
      },
    ],
    setupSteps: [
      'Enable MagicDNS and HTTPS Certificates in the Tailscale Admin Console (and Funnel ACL if using Public Funnel).',
      'Start Yesson bound strictly to localhost (`docker compose --env-file .env.tunnel -f docker-compose.tunnel.yml up -d` or Desktop Host Mode on 127.0.0.1).',
      'Run `tailscale-setup.sh` (Linux/macOS) or `tailscale-setup.ps1` (Windows) to expose HTTPS 443 with automatic Let’s Encrypt TLS.',
      `Open https://${tsDomain} from any authorized device (Hosting Portal stays local at http://127.0.0.1:${localPort}/hosting).`,
    ],
    warnings,
  };
}

// ---------------------------------------------------------------------------
// PDF Export Degradation Tooltip Helper (Shared across PageMenu & BulkExportModal)
// ---------------------------------------------------------------------------

export function formatPdfDegradedTooltip(reason?: string | null): string {
  const trimmed = reason?.trim();
  if (trimmed && trimmed.length > 0) {
    return trimmed;
  }
  return 'PDF export is unavailable on this host (requires headless Chromium and at least 1 GiB RAM). Markdown, HTML, and CSV exports remain 100% available.';
}
