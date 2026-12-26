import fs from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBlobStore } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { runCli } from './cli.js';
import { loadConfig } from './config.js';
import { InstanceSecurityConfigService } from './modules/security/instance-config-service.js';
import {
  extractPolicyFileControlOverrides,
  loadSecurityPolicyFile,
  validateSecurityPolicyFile,
} from './modules/security/policy-file-loader.js';

const TEST_AUTH_SECRET = 'yesson-pm15-02-policy-as-code-loader-secret-32b';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('P-M15-02: Enterprise Policy-as-Code Loader, CLI Validator & Hardened Dockerfiles', () => {
  let tmpDir: string;
  const appsToClose: FastifyInstance[] = [];

  beforeAll(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-pm1502-'));
  });

  afterAll(async () => {
    for (const app of appsToClose) {
      await app.close().catch(() => {});
    }
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('1. Loads valid YAML and JSON host policy files, maps network/rate-limit locks, and enforces them at runtime', async () => {
    const yamlPath = path.join(tmpDir, 'enterprise-policy.yaml');
    await writeFile(
      yamlPath,
      [
        'version: 1',
        'preset: high',
        'host: 0.0.0.0',
        'network:',
        '  auth_base_url: https://notes.corp.example',
        '  cors_allowed_origins:',
        '    - https://notes.corp.example',
        '  trust_proxy:',
        '    - loopback',
        '    - 10.0.0.0/8',
        '  ip_allowlist:',
        '    - 127.0.0.1/32',
        '    - 10.0.0.0/8',
        '    - 2001:db8::/32',
        '  ip_denylist:',
        '    - 203.0.113.0/24',
        '  egress_allowed_domains:',
        '    - api.corp.example',
        '    - "*.trusted.example"',
        '  egress_denied_domains:',
        '    - blocked.example',
        '  usercontent_origin: https://usercontent.corp.example',
        '  hsts_max_age_seconds: 63072000',
        '  csrf_double_submit_required: true',
        'rate_limits:',
        '  auth_per_minute: 12',
        '  public_api_per_minute: 75',
        '  search_per_minute: 40',
        'controls:',
        '  mfa_enforcement: all',
        '  session_idle_ttl_seconds: 3600',
        '  session_absolute_ttl_seconds: 43200',
        '  disable_export: true',
      ].join('\n'),
      'utf8',
    );

    const loaded = loadSecurityPolicyFile(yamlPath, { nodeEnv: 'production' });
    expect(loaded.format).toBe('yaml');
    expect(loaded.localOnly).toBe(false);
    expect(loaded.effectiveHost).toBe('0.0.0.0');

    const derived = extractPolicyFileControlOverrides(loaded.policy);
    expect(derived).toMatchObject({
      require_https_tls: true,
      require_secure_cookies: true,
      strict_cors_allowlist: true,
      ip_allowlist_required: true,
      egress_policy_mode: 'domain_allowlist',
      require_usercontent_origin: true,
      hsts_max_age_seconds: 63_072_000,
      csrf_double_submit_required: true,
      auth_rate_limit_per_minute: 12,
      public_api_rate_limit_per_minute: 75,
      mfa_enforcement: 'all',
      disable_export: true,
    });

    // Wire into loadConfig (tightening-only with env)
    const cfg = loadConfig({
      NODE_ENV: 'production',
      YESSON_SECURITY_POLICY_FILE: yamlPath,
      AUTH_SECRET: TEST_AUTH_SECRET,
      IP_DENYLIST: '198.51.100.0/24',
      EGRESS_DENIED_DOMAINS: 'evil.example',
      AUTH_RATE_LIMIT_MAX: '50', // looser than policy 12 -> tightened to 12
      PUBLIC_API_RATE_LIMIT_MAX: '300', // looser than policy 75 -> tightened to 75
    });

    expect(cfg.host).toBe('0.0.0.0');
    expect(cfg.authBaseUrl).toBe('https://notes.corp.example');
    expect(cfg.corsAllowedOrigins).toEqual(['https://notes.corp.example']);
    expect(cfg.trustProxy).toEqual(['loopback', '10.0.0.0/8']);
    expect(cfg.ipAllowlist).toEqual(['127.0.0.1/32', '10.0.0.0/8', '2001:db8::/32']);
    expect(cfg.ipDenylist).toEqual(['203.0.113.0/24', '198.51.100.0/24']);
    expect(cfg.egressAllowedDomains).toEqual(['api.corp.example', '*.trusted.example']);
    expect(cfg.egressDeniedDomains).toEqual(['blocked.example', 'evil.example']);
    expect(cfg.usercontentOrigin).toBe('https://usercontent.corp.example');
    expect(cfg.hstsMaxAgeSeconds).toBe(63_072_000);
    expect(cfg.csrfRequireDoubleSubmit).toBe(true);
    expect(cfg.authRateLimitMax).toBe(12);
    expect(cfg.publicApiRateLimitMax).toBe(75);
    expect(cfg.searchRateLimitMax).toBe(40);
    expect(cfg.sessionIdleTtlSeconds).toBe(3_600);
    expect(cfg.sessionAbsoluteTtlSeconds).toBe(43_200);

    // InstanceSecurityConfigService reflects instance_config source & locks
    const instanceSvc = new InstanceSecurityConfigService(cfg, { persistToDisk: false });
    const snapshot = instanceSvc.getSnapshot();
    expect(snapshot.active_preset).toBe('high');
    expect(snapshot.preset_locked_by_file).toBe(true);
    expect(snapshot.controls['ip_allowlist_required']).toMatchObject({
      effectiveValue: true,
      source: 'instance_config',
      lockedByHigherLayer: true,
    });
    expect(snapshot.controls['disable_export']).toMatchObject({
      effectiveValue: true,
      source: 'instance_config',
      lockedByHigherLayer: true,
    });

    // Live Fastify server honors CIDR allowlist/denylist loaded from YAML policy file
    const app = await buildServer({
      config: {
        ...cfg,
        nodeEnv: 'test',
        enablePgBoss: false,
        enableHocuspocus: false,
      },
      blobStore: createBlobStore({ driver: 'local-fs', rootDir: path.join(tmpDir, 'blobs') }),
    });
    appsToClose.push(app);

    const allowedRes = await app.inject({
      method: 'GET',
      url: '/health',
      remoteAddress: '10.20.30.40',
    });
    expect(allowedRes.statusCode).toBe(200);

    const deniedRes = await app.inject({
      method: 'GET',
      url: '/health',
      remoteAddress: '203.0.113.99',
    });
    expect(deniedRes.statusCode).toBe(403);
    expect(deniedRes.json().details?.reason).toBe('ip_blocked');

    const notAllowedRes = await app.inject({
      method: 'GET',
      url: '/health',
      remoteAddress: '192.0.2.50',
    });
    expect(notAllowedRes.statusCode).toBe(403);
    expect(notAllowedRes.json().details?.reason).toBe('ip_not_allowed');

    // Extensionless ConfigMap-style YAML file also parses cleanly
    const configMapPath = path.join(tmpDir, 'security-policy-configmap');
    await writeFile(configMapPath, 'preset: local_only\nhost: 127.0.0.1\n', 'utf8');
    const cmLoaded = loadSecurityPolicyFile(configMapPath);
    expect(cmLoaded.format).toBe('yaml');
    expect(cmLoaded.localOnly).toBe(true);
    expect(cmLoaded.effectiveHost).toBe('127.0.0.1');
  });

  it('2. Fails closed at startup on unknown keys, duplicate YAML keys, invalid CIDRs, syntax errors, and local_only + public host combinations', async () => {
    const cases: Array<{
      name: string;
      filename: string;
      content: string;
      env?: NodeJS.ProcessEnv;
      pattern: RegExp;
    }> = [
      {
        name: 'unknown top-level key (YAML)',
        filename: 'unknown-top.yaml',
        content: 'preset: high\nrogue_key: true\n',
        pattern: /Invalid schema in YESSON_SECURITY_POLICY_FILE/i,
      },
      {
        name: 'unknown nested network key (YAML)',
        filename: 'unknown-net.yaml',
        content: 'preset: high\nnetwork:\n  rogue_net: 123\n',
        pattern: /Invalid schema in YESSON_SECURITY_POLICY_FILE/i,
      },
      {
        name: 'unknown nested control key (JSON)',
        filename: 'unknown-ctrl.json',
        content: JSON.stringify({ preset: 'high', controls: { fake_control: true } }),
        pattern: /Invalid schema in YESSON_SECURITY_POLICY_FILE/i,
      },
      {
        name: 'duplicate YAML keys',
        filename: 'dup-keys.yaml',
        content: 'preset: high\npreset: low\n',
        pattern: /Invalid YAML in YESSON_SECURITY_POLICY_FILE/i,
      },
      {
        name: 'malformed YAML syntax',
        filename: 'bad-syntax.yaml',
        content: 'preset: [unclosed\n',
        pattern: /Invalid YAML in YESSON_SECURITY_POLICY_FILE/i,
      },
      {
        name: 'invalid IPv4 CIDR prefix',
        filename: 'bad-cidr-v4.yaml',
        content: 'preset: high\nnetwork:\n  ip_allowlist:\n    - 10.0.0.0/33\n',
        pattern: /Invalid schema in YESSON_SECURITY_POLICY_FILE/i,
      },
      {
        name: 'invalid IPv6 CIDR prefix',
        filename: 'bad-cidr-v6.yaml',
        content: 'preset: high\nnetwork:\n  ip_denylist:\n    - 2001:db8::/129\n',
        pattern: /Invalid schema in YESSON_SECURITY_POLICY_FILE/i,
      },
      {
        name: 'invalid trust_proxy CIDR',
        filename: 'bad-trust-proxy.yaml',
        content: 'preset: high\nnetwork:\n  trust_proxy: 999.1.2.3/24\n',
        pattern: /Invalid schema in YESSON_SECURITY_POLICY_FILE/i,
      },
      {
        name: 'local_only + public top-level host',
        filename: 'local-public-host.yaml',
        content: 'preset: local_only\nhost: 0.0.0.0\n',
        pattern: /forbids non-loopback host/i,
      },
      {
        name: 'local_only + public network.host',
        filename: 'local-public-nethost.yaml',
        content: 'local_only: true\nnetwork:\n  host: 192.168.1.50\n',
        pattern: /forbids non-loopback network\.host/i,
      },
      {
        name: 'local_only + runtime HOST=0.0.0.0',
        filename: 'local-runtime-host.yaml',
        content: 'preset: local_only\n',
        env: { HOST: '0.0.0.0' },
        pattern: /refuses to boot/i,
      },
      {
        name: 'local_only + trust_proxy enabled',
        filename: 'local-trust-proxy.yaml',
        content: 'preset: local_only\nnetwork:\n  trust_proxy: true\n',
        pattern: /forbids enabling trust_proxy/i,
      },
      {
        name: 'local_only + public CORS origin',
        filename: 'local-public-cors.yaml',
        content:
          'preset: local_only\nnetwork:\n  cors_allowed_origins:\n    - https://public.example.com\n',
        pattern: /forbids non-loopback CORS origin/i,
      },
      {
        name: 'controls.require_auth=false in production',
        filename: 'prod-no-auth.yaml',
        content: 'preset: low\ncontrols:\n  require_auth: false\n',
        env: { NODE_ENV: 'production' },
        pattern: /require_auth=false is forbidden when NODE_ENV=production/i,
      },
    ];

    for (const c of cases) {
      const p = path.join(tmpDir, c.filename);
      await writeFile(p, c.content, 'utf8');
      expect(
        () =>
          loadConfig({
            NODE_ENV: 'development',
            AUTH_SECRET: TEST_AUTH_SECRET,
            ...c.env,
            YESSON_SECURITY_POLICY_FILE: p,
          }),
        `Expected fail-closed startup rejection for case: ${c.name}`,
      ).toThrow(c.pattern);
    }

    // Missing file fails closed
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        AUTH_SECRET: TEST_AUTH_SECRET,
        YESSON_SECURITY_POLICY_FILE: path.join(tmpDir, 'does-not-exist.yaml'),
      }),
    ).toThrow(/Failed to read YESSON_SECURITY_POLICY_FILE/i);
  });

  it('3. Server CLI `yesson security validate-policy --file <path>` exits 0 for valid files and 1 for invalid files', async () => {
    const validPath = path.join(tmpDir, 'cli-valid.yaml');
    await writeFile(
      validPath,
      'version: 1\npreset: extreme\nnetwork:\n  ip_allowlist:\n    - 10.0.0.0/8\n',
      'utf8',
    );

    const okRes = await runCli(['security', 'validate-policy', '--file', validPath], {});
    expect(okRes.exitCode, okRes.output).toBe(0);
    expect(JSON.parse(okRes.output)).toMatchObject({
      command: 'security validate-policy',
      valid: true,
      format: 'yaml',
      preset: 'extreme',
      local_only: false,
    });

    const invalidPath = path.join(tmpDir, 'cli-invalid.yaml');
    await writeFile(
      invalidPath,
      'preset: local_only\nnetwork:\n  ip_allowlist:\n    - bad-cidr\n  host: 0.0.0.0\n',
      'utf8',
    );
    const badRes = await runCli(['security', 'validate-policy', `--file=${invalidPath}`], {});
    expect(badRes.exitCode).toBe(1);
    const badJson = JSON.parse(badRes.output) as { valid: boolean; errors: unknown[] };
    expect(badJson.valid).toBe(false);
    expect(badJson.errors.length).toBeGreaterThanOrEqual(2);

    const localValidPath = path.join(tmpDir, 'cli-local.json');
    await writeFile(localValidPath, JSON.stringify({ preset: 'local_only' }), 'utf8');
    const badHostCli = await runCli(
      ['security', 'validate-policy', '--file', localValidPath, '--host', '0.0.0.0'],
      {},
    );
    expect(badHostCli.exitCode).toBe(1);
    expect(badHostCli.output).toMatch(/refuses to boot/i);

    const nonThrowing = validateSecurityPolicyFile(path.join(tmpDir, 'missing.yaml'));
    expect(nonThrowing.valid).toBe(false);
    expect(nonThrowing.errors?.[0]?.message).toMatch(/Failed to read/i);
  });

  it('4. Hardened multi-stage Dockerfiles enforce UID 10001 non-root user, read-only compatibility, and explicit HEALTHCHECK', () => {
    const dockerfiles = [
      {
        name: 'Dockerfile.server',
        filePath: path.join(REPO_ROOT, 'infra/docker/Dockerfile.server'),
        expectedPort: '3001',
        expectedEntrypoint: 'dist/index.js',
      },
      {
        name: 'Dockerfile.mcp',
        filePath: path.join(REPO_ROOT, 'infra/docker/Dockerfile.mcp'),
        expectedPort: '3002',
        expectedEntrypoint: 'dist/bin.js',
      },
    ];

    for (const df of dockerfiles) {
      expect(fs.existsSync(df.filePath), `${df.name} must exist`).toBe(true);
      const text = fs.readFileSync(df.filePath, 'utf8');

      // Multi-stage build (builder + runtime)
      expect(text, `${df.name} must define builder stage`).toMatch(
        /^FROM\s+node:22-alpine\s+AS\s+builder/m,
      );
      expect(text, `${df.name} must define runtime stage`).toMatch(
        /^FROM\s+node:22-alpine\s+AS\s+runtime/m,
      );

      // Fixed non-root UID/GID 10001
      expect(text).toContain('addgroup -g 10001');
      expect(text).toContain('adduser -u 10001');
      expect(text).toMatch(/^USER\s+10001:10001/m);

      // Minimal pruned runtime & read-only rootfs compatibility
      expect(text).toContain('deploy --prod');
      expect(text).toContain('chmod -R a-w');
      expect(text).toContain('TMPDIR=/tmp');
      expect(text).toMatch(/^STOPSIGNAL\s+SIGTERM/m);
      expect(text).toMatch(new RegExp(`^EXPOSE\\s+${df.expectedPort}`, 'm'));
      expect(text).toContain(df.expectedEntrypoint);

      // Explicit HEALTHCHECK probing /health
      expect(text).toMatch(/^HEALTHCHECK\s+/m);
      expect(text).toContain('/health');
    }

    // Root .dockerignore exists and excludes secrets/dev artifacts
    const dockerignorePath = path.join(REPO_ROOT, '.dockerignore');
    expect(fs.existsSync(dockerignorePath)).toBe(true);
    const ignoreText = fs.readFileSync(dockerignorePath, 'utf8');
    expect(ignoreText).toContain('.git');
    expect(ignoreText).toContain('.env');
    expect(ignoreText).toContain('node_modules');
  });
});
