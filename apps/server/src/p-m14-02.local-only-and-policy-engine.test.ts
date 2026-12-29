import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  InstanceSecurityConfigSnapshotSchema,
  ResolvedSecurityProfileSchema,
  SECURITY_PRESET_BASELINES,
  SECURITY_PRESET_LIST,
  WorkspaceSchema,
  createUuidV7,
} from '@yesson/contracts';
import { createBlobStore } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { generateTotpCodeForSecret } from './modules/identity/mfa-service.js';
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  parseCookieHeader,
} from './modules/security/http-hardening.js';
import {
  assertLocalOnlyBootSafe,
  isLoopbackOrUnixSocketHost,
} from './modules/security/local-only-guard.js';
import {
  compareControlStrictness,
  evaluateLiveExposureWarnings,
  resolveActivePreset,
  resolveSecurityPolicyMatrix,
} from './modules/security/policy-precedence.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const TEST_AUTH_SECRET = 'yesson-pm14-02-local-only-policy-engine-secret-32b';

function extractCookies(setCookie: string | string[] | undefined): {
  cookieHeader: string;
  cookieMap: Map<string, string>;
} {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const pairs = list.map((c) => c.split(';')[0] ?? '').filter(Boolean);
  const cookieHeader = pairs.join('; ');
  return { cookieHeader, cookieMap: parseCookieHeader(cookieHeader) };
}

describe('P-M14-02: Architecture-Enforced Local-only Mode & 5-Tier Tightening-Only Policy Engine', () => {
  let db: Kysely<Database>;
  let tmpDir: string;

  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];
  const appsToClose: FastifyInstance[] = [];

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-pm1402-'));
  });

  afterAll(async () => {
    for (const app of appsToClose) {
      await app.close().catch(() => {});
    }
    for (const wsId of createdWorkspaceIds) {
      await db
        .deleteFrom('workspace')
        .where('id', '=', wsId)
        .execute()
        .catch(() => {});
    }
    for (const userId of createdUserIds) {
      await db
        .deleteFrom('user')
        .where('id', '=', userId)
        .execute()
        .catch(() => {});
    }
    await db?.destroy();
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  async function signUpOn(
    app: FastifyInstance,
    tag: string,
    origin = 'http://127.0.0.1:3001',
    host = '127.0.0.1:3001',
  ) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: {
        host,
        origin,
        'sec-fetch-site': 'same-origin',
      },
      payload: {
        email: `pm1402-${tag}-${createUuidV7().slice(-8)}@yesson.test`,
        password: 'StrongPassword123!',
        name: `User ${tag}`,
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    const userId = (res.json() as { user: { id: string } }).user.id;
    createdUserIds.push(userId);
    const { cookieHeader, cookieMap } = extractCookies(res.headers['set-cookie']);
    const csrf = cookieMap.get(CSRF_COOKIE_NAME) ?? '';
    return { userId, cookieHeader, csrf };
  }

  it('1. Refuses boot in local_only mode on non-loopback HOST (0.0.0.0, ::, LAN IP) and allows loopback / Unix socket', async () => {
    // Unit assertions for host classifier
    expect(isLoopbackOrUnixSocketHost('127.0.0.1')).toBe(true);
    expect(isLoopbackOrUnixSocketHost('localhost')).toBe(true);
    expect(isLoopbackOrUnixSocketHost('::1')).toBe(true);
    expect(isLoopbackOrUnixSocketHost('[::1]')).toBe(true);
    expect(isLoopbackOrUnixSocketHost('/run/yesson/server.sock')).toBe(true);
    expect(isLoopbackOrUnixSocketHost('0.0.0.0')).toBe(false);
    expect(isLoopbackOrUnixSocketHost('::')).toBe(false);
    expect(isLoopbackOrUnixSocketHost('192.168.1.50')).toBe(false);
    expect(isLoopbackOrUnixSocketHost('127.0.0.1.evil.com')).toBe(false);

    expect(() => assertLocalOnlyBootSafe('0.0.0.0', true)).toThrow(/refuses to boot/i);
    expect(() => assertLocalOnlyBootSafe('::', true)).toThrow(/refuses to boot/i);
    expect(() => assertLocalOnlyBootSafe('192.168.1.50', true)).toThrow(/refuses to boot/i);

    // loadConfig refuses startup when YESSON_LOCAL_ONLY=true or YESSON_SECURITY_PRESET=local_only with non-loopback HOST
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        YESSON_LOCAL_ONLY: 'true',
        HOST: '0.0.0.0',
        AUTH_SECRET: TEST_AUTH_SECRET,
      }),
    ).toThrow(/refuses to boot/i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        YESSON_SECURITY_PRESET: 'local_only',
        HOST: '::',
        AUTH_SECRET: TEST_AUTH_SECRET,
      }),
    ).toThrow(/refuses to boot/i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        YESSON_LOCAL_ONLY: 'true',
        HOST: '10.0.0.15',
        AUTH_SECRET: TEST_AUTH_SECRET,
      }),
    ).toThrow(/refuses to boot/i);

    // Policy file requesting local_only also refuses boot on 0.0.0.0
    const localPolicyPath = path.join(tmpDir, 'local-only-policy.json');
    fs.writeFileSync(localPolicyPath, JSON.stringify({ preset: 'local_only' }), 'utf8');
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        YESSON_SECURITY_POLICY_FILE: localPolicyPath,
        HOST: '0.0.0.0',
        AUTH_SECRET: TEST_AUTH_SECRET,
      }),
    ).toThrow(/refuses to boot/i);

    // Invalid YESSON_SECURITY_PRESET or malformed policy file fails closed
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        YESSON_SECURITY_PRESET: 'no_security',
        AUTH_SECRET: TEST_AUTH_SECRET,
      }),
    ).toThrow(/Invalid YESSON_SECURITY_PRESET/i);

    const badPolicyPath = path.join(tmpDir, 'bad-policy.json');
    fs.writeFileSync(badPolicyPath, JSON.stringify({ unknown_field: true }), 'utf8');
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        YESSON_SECURITY_POLICY_FILE: badPolicyPath,
        AUTH_SECRET: TEST_AUTH_SECRET,
      }),
    ).toThrow(/Invalid schema in YESSON_SECURITY_POLICY_FILE/i);

    // Omitting HOST under YESSON_LOCAL_ONLY=true safely defaults to 127.0.0.1 and disables trustProxy
    const defaultLocalCfg = loadConfig({
      NODE_ENV: 'development',
      YESSON_LOCAL_ONLY: 'true',
      TRUST_PROXY: 'true',
      AUTH_SECRET: TEST_AUTH_SECRET,
      YESSON_DATA_DIR: tmpDir,
    });
    expect(defaultLocalCfg.localOnly).toBe(true);
    expect(defaultLocalCfg.host).toBe('127.0.0.1');
    expect(defaultLocalCfg.trustProxy).toBe(false);

    // buildServer refuses boot when localOnly=true + host='0.0.0.0'
    await expect(
      buildServer({
        config: {
          nodeEnv: 'test',
          host: '0.0.0.0',
          localOnly: true,
          authSecret: TEST_AUTH_SECRET,
        },
        blobStore: createBlobStore({ driver: 'local-fs', rootDir: path.join(tmpDir, 'blobs-0') }),
      }),
    ).rejects.toThrow(/refuses to boot/i);
  });

  it('2. Enforces local_only transport guard: rejects proxy headers, non-loopback Host/Origin, and disables /v1/* and Publish-to-Web', async () => {
    const localApp = await buildServer({
      config: {
        nodeEnv: 'test',
        host: '127.0.0.1',
        localOnly: true,
        securityPreset: 'local_only',
        databaseUrl: DATABASE_URL,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'http://127.0.0.1:3001',
        corsAllowedOrigins: ['http://127.0.0.1:3001', 'http://localhost:5173', 'tauri://localhost'],
        csrfRequireDoubleSubmit: true,
        requireAuth: true,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      blobStore: createBlobStore({ driver: 'local-fs', rootDir: path.join(tmpDir, 'blobs-local') }),
    });
    appsToClose.push(localApp);

    // Loopback /health succeeds (200)
    const okHealth = await localApp.inject({
      method: 'GET',
      url: '/health',
      headers: { host: '127.0.0.1:3001' },
    });
    expect(okHealth.statusCode).toBe(200);

    // Proxy headers MUST be rejected (403)
    for (const [headerName, headerVal] of [
      ['x-forwarded-for', '203.0.113.5'],
      ['x-forwarded-host', 'yesson.example.com'],
      ['x-forwarded-proto', 'https'],
      ['forwarded', 'for=198.51.100.7'],
      ['x-real-ip', '198.51.100.8'],
    ] as const) {
      const res = await localApp.inject({
        method: 'GET',
        url: '/health',
        headers: {
          host: '127.0.0.1:3001',
          [headerName]: headerVal,
        },
      });
      expect(res.statusCode, `Expected 403 for proxy header ${headerName}`).toBe(403);
      expect(res.json().details?.reason).toBe('local_only_proxy_header_rejected');
    }

    // Non-loopback Host header rejected (403)
    for (const badHost of ['evil.example.com', '127.0.0.1.evil.com', '192.168.1.25:3001']) {
      const res = await localApp.inject({
        method: 'GET',
        url: '/health',
        headers: { host: badHost },
      });
      expect(res.statusCode, `Expected 403 for Host=${badHost}`).toBe(403);
      expect(res.json().details?.reason).toBe('local_only_non_loopback_host');
    }

    // Non-loopback Origin & Referer rejected (403)
    const badOrigin = await localApp.inject({
      method: 'GET',
      url: '/health',
      headers: {
        host: '127.0.0.1:3001',
        origin: 'https://evil.example.com',
      },
    });
    expect(badOrigin.statusCode).toBe(403);
    expect(badOrigin.json().details?.reason).toBe('local_only_non_loopback_origin');

    const badReferer = await localApp.inject({
      method: 'GET',
      url: '/health',
      headers: {
        host: '127.0.0.1:3001',
        referer: 'http://192.168.1.99:5173/page',
      },
    });
    expect(badReferer.statusCode).toBe(403);
    expect(badReferer.json().details?.reason).toBe('local_only_non_loopback_origin');

    // Loopback & Tauri origins allowed
    const tauriOriginOk = await localApp.inject({
      method: 'GET',
      url: '/health',
      headers: {
        host: '127.0.0.1:3001',
        origin: 'tauri://localhost',
      },
    });
    expect(tauriOriginOk.statusCode).toBe(200);

    // /v1/* Public REST API disabled (403)
    for (const v1Path of ['/v1/meta', '/v1/users/me', '/v1/search']) {
      const res = await localApp.inject({
        method: v1Path === '/v1/search' ? 'POST' : 'GET',
        url: v1Path,
        headers: { host: '127.0.0.1:3001' },
      });
      expect(res.statusCode, `Expected 403 for disabled ${v1Path}`).toBe(403);
      expect(res.json().details).toMatchObject({
        reason: 'local_only_surface_disabled',
        surface: 'public_api',
      });
    }

    // Publish-to-Web surfaces disabled (403)
    for (const pubReq of [
      { method: 'GET' as const, url: '/public/demo-slug' },
      { method: 'GET' as const, url: '/api/public/demo-slug' },
      { method: 'GET' as const, url: '/public-data/demo-slug' },
      { method: 'PUT' as const, url: `/api/pages/${createUuidV7()}/publish` },
    ]) {
      const res = await localApp.inject({
        method: pubReq.method,
        url: pubReq.url,
        headers: { host: '127.0.0.1:3001' },
      });
      expect(res.statusCode, `Expected 403 for disabled ${pubReq.method} ${pubReq.url}`).toBe(403);
      expect(res.json().details).toMatchObject({
        reason: 'local_only_surface_disabled',
        surface: 'publish_to_web',
      });
    }
  });

  it('3. Forbids switching to local_only from any remote session or non-loopback host (403), while permitting genuine local loopback host owners', async () => {
    // 3A. Server bound to 0.0.0.0 (network-accessible) MUST forbid toggling local_only
    const remoteBoundApp = await buildServer({
      config: {
        nodeEnv: 'test',
        host: '0.0.0.0',
        localOnly: false,
        databaseUrl: DATABASE_URL,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'https://app.yesson.test',
        corsAllowedOrigins: ['https://app.yesson.test', 'http://127.0.0.1:3001'],
        csrfRequireDoubleSubmit: true,
        requireAuth: true,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      blobStore: createBlobStore({
        driver: 'local-fs',
        rootDir: path.join(tmpDir, 'blobs-remote'),
      }),
    });
    appsToClose.push(remoteBoundApp);

    const owner = await signUpOn(
      remoteBoundApp,
      'remote-owner',
      'https://app.yesson.test',
      'app.yesson.test',
    );
    const member = await signUpOn(
      remoteBoundApp,
      'remote-member',
      'https://app.yesson.test',
      'app.yesson.test',
    );

    const wsRes = await remoteBoundApp.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: {
        host: 'app.yesson.test',
        origin: 'https://app.yesson.test',
        'sec-fetch-site': 'same-origin',
        cookie: owner.cookieHeader,
        [CSRF_HEADER_NAME]: owner.csrf,
      },
      payload: { slug: `pm1402-rem-${createUuidV7().slice(-8)}`, name: 'Remote Guard WS' },
    });
    expect(wsRes.statusCode, wsRes.body).toBe(201);
    const wsId = WorkspaceSchema.parse(wsRes.json()).id;
    createdWorkspaceIds.push(wsId);

    // Non-owner member is forbidden (403) on PUT /api/security/instance-config
    const memberPut = await remoteBoundApp.inject({
      method: 'PUT',
      url: '/api/security/instance-config',
      headers: {
        host: 'app.yesson.test',
        origin: 'https://app.yesson.test',
        'sec-fetch-site': 'same-origin',
        cookie: member.cookieHeader,
        [CSRF_HEADER_NAME]: member.csrf,
      },
      payload: { preset: 'high' },
    });
    expect(memberPut.statusCode).toBe(403);

    // Remote owner attempting to enable local_only via instance-config -> 403
    const remoteToggleInstance = await remoteBoundApp.inject({
      method: 'PUT',
      url: '/api/security/instance-config',
      headers: {
        host: 'app.yesson.test',
        origin: 'https://app.yesson.test',
        'sec-fetch-site': 'same-origin',
        'x-forwarded-for': '203.0.113.42',
        cookie: owner.cookieHeader,
        [CSRF_HEADER_NAME]: owner.csrf,
      },
      payload: { preset: 'local_only' },
    });
    expect(remoteToggleInstance.statusCode).toBe(403);
    expect(remoteToggleInstance.json().details?.reason).toBe('local_only_remote_session_forbidden');

    // Remote owner attempting to enable local_only via workspace policy -> 403
    const remoteToggleWs = await remoteBoundApp.inject({
      method: 'PUT',
      url: `/api/workspaces/${wsId}/security/policy`,
      headers: {
        host: 'app.yesson.test',
        origin: 'https://app.yesson.test',
        'sec-fetch-site': 'same-origin',
        cookie: owner.cookieHeader,
        [CSRF_HEADER_NAME]: owner.csrf,
      },
      payload: { security_preset: 'local_only' },
    });
    expect(remoteToggleWs.statusCode).toBe(403);
    expect(remoteToggleWs.json().details?.reason).toBe('local_only_remote_session_forbidden');

    // 3B. Server bound to loopback 127.0.0.1 rejects remote proxy request (403)
    //     but allows genuine local loopback owner to activate local_only and immediately blocks /v1/*
    const loopbackApp = await buildServer({
      config: {
        nodeEnv: 'test',
        host: '127.0.0.1',
        localOnly: false,
        databaseUrl: DATABASE_URL,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'http://127.0.0.1:3001',
        corsAllowedOrigins: ['http://127.0.0.1:3001'],
        csrfRequireDoubleSubmit: true,
        requireAuth: true,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      blobStore: createBlobStore({
        driver: 'local-fs',
        rootDir: path.join(tmpDir, 'blobs-loopback'),
      }),
    });
    appsToClose.push(loopbackApp);

    const localOwner = await signUpOn(loopbackApp, 'loopback-owner');
    const localWsRes = await loopbackApp.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: {
        host: '127.0.0.1:3001',
        origin: 'http://127.0.0.1:3001',
        'sec-fetch-site': 'same-origin',
        cookie: localOwner.cookieHeader,
        [CSRF_HEADER_NAME]: localOwner.csrf,
      },
      payload: { slug: `pm1402-loc-${createUuidV7().slice(-8)}`, name: 'Loopback Toggle WS' },
    });
    expect(localWsRes.statusCode).toBe(201);
    createdWorkspaceIds.push(WorkspaceSchema.parse(localWsRes.json()).id);

    // Even on a loopback-bound host, a proxied request (X-Forwarded-For) MUST get 403
    const proxiedToggle = await loopbackApp.inject({
      method: 'PUT',
      url: '/api/security/instance-config',
      headers: {
        host: '127.0.0.1:3001',
        origin: 'http://127.0.0.1:3001',
        'sec-fetch-site': 'same-origin',
        'x-forwarded-for': '198.51.100.20',
        cookie: localOwner.cookieHeader,
        [CSRF_HEADER_NAME]: localOwner.csrf,
      },
      payload: { preset: 'local_only' },
    });
    expect(proxiedToggle.statusCode).toBe(403);

    // Genuine loopback request activates local_only cleanly
    const okToggle = await loopbackApp.inject({
      method: 'PUT',
      url: '/api/security/instance-config',
      headers: {
        host: '127.0.0.1:3001',
        origin: 'http://127.0.0.1:3001',
        'sec-fetch-site': 'same-origin',
        cookie: localOwner.cookieHeader,
        [CSRF_HEADER_NAME]: localOwner.csrf,
      },
      payload: { preset: 'local_only' },
    });
    expect(okToggle.statusCode, okToggle.body).toBe(200);
    const snapshot = InstanceSecurityConfigSnapshotSchema.parse(okToggle.json());
    expect(snapshot.active_preset).toBe('local_only');
    expect(snapshot.local_only_active).toBe(true);

    // Immediately after activation, /v1/meta is blocked with 403
    const v1Blocked = await loopbackApp.inject({
      method: 'GET',
      url: '/v1/meta',
      headers: { host: '127.0.0.1:3001' },
    });
    expect(v1Blocked.statusCode).toBe(403);
    expect(v1Blocked.json().details?.surface).toBe('public_api');
  });

  it('4. Enforces strict tightening-only precedence across all 5 presets and all 6 sources + live exposure warnings', () => {
    // Verify monotonic tightening across network presets: low <= medium <= high <= extreme
    const networkPresets = ['low', 'medium', 'high', 'extreme'] as const;
    for (let i = 0; i < networkPresets.length - 1; i += 1) {
      const looser = SECURITY_PRESET_BASELINES[networkPresets[i]!];
      const stricter = SECURITY_PRESET_BASELINES[networkPresets[i + 1]!];
      for (const key of Object.keys(looser) as Array<keyof typeof looser>) {
        if (key === 'local_only_loopback_enforced') continue;
        const cmp = compareControlStrictness(key, stricter[key], looser[key]);
        expect(
          cmp,
          `Control ${key} regressed from ${networkPresets[i]} (${String(looser[key])}) to ${networkPresets[i + 1]} (${String(stricter[key])})`,
        ).toBeGreaterThanOrEqual(0);
      }
    }

    // Verify all 5 presets resolve cleanly via resolveSecurityPolicyMatrix
    for (const preset of SECURITY_PRESET_LIST) {
      const pr = resolveActivePreset({
        instanceEnvPreset: preset,
        instanceEnvLocalOnly: preset === 'local_only',
      });
      expect(pr.activePreset).toBe(preset);
      const res = resolveSecurityPolicyMatrix({
        presetResolution: pr,
        perspective: 'workspace',
      });
      expect(res.customOverrideCount).toBe(0);
      expect(res.controls.mfa_enforcement.effectiveValue).toBe(
        SECURITY_PRESET_BASELINES[preset].mfa_enforcement,
      );
      expect(res.controls.mfa_enforcement.deviatesFromPreset).toBe(false);
    }

    // Full 6-source tightening-only matrix test:
    // instance_config > instance_env > preset (medium) > workspace > teamspace > default
    const presetRes = resolveActivePreset({
      instanceEnvPreset: 'medium',
    });

    const matrix = resolveSecurityPolicyMatrix({
      presetResolution: presetRes,
      instanceConfigOverrides: {
        session_idle_ttl_seconds: 3_600, // 1h (tighter than env 2h & medium 7d)
        disable_duplicate_to_other_workspaces: true,
      },
      instanceConfigLockedByFile: true,
      instanceEnvOverrides: {
        session_idle_ttl_seconds: 7_200, // 2h — cannot loosen instance_config 1h
        session_absolute_ttl_seconds: 86_400, // 24h (tighter than medium 30d)
        blob_signed_url_ttl_seconds: 180, // 3m (tighter than medium 15m)
      },
      workspaceOverrides: {
        session_idle_ttl_seconds: 86_400, // 24h — attempt to loosen 1h MUST be ignored
        session_absolute_ttl_seconds: 43_200, // 12h — tightening 24h MUST succeed!
        disable_duplicate_to_other_workspaces: false, // attempt to loosen instance_config MUST be ignored
        disable_guest_invites: true, // tightening medium (false) MUST succeed
        mfa_enforcement: 'optional', // attempt to loosen medium ('admins') MUST be ignored
      },
      teamspaceOverrides: {
        disable_guest_invites: false, // attempt to loosen workspace (true) MUST be ignored
        disable_export: true, // tightening medium (false) MUST succeed
      },
      perspective: 'teamspace',
    });

    // instance_config beat looser instance_env & workspace
    expect(matrix.controls.session_idle_ttl_seconds).toMatchObject({
      effectiveValue: 3_600,
      presetValue: 7 * 24 * 60 * 60,
      source: 'instance_config',
      lockedByHigherLayer: true,
      deviatesFromPreset: true,
    });

    // workspace tightened below instance_env (12h < 24h)
    expect(matrix.controls.session_absolute_ttl_seconds).toMatchObject({
      effectiveValue: 43_200,
      source: 'workspace',
      lockedByHigherLayer: true, // from teamspace perspective, workspace-scoped control is locked by higher layer
      deviatesFromPreset: true,
    });

    // instance_env tightened blob TTL
    expect(matrix.controls.blob_signed_url_ttl_seconds).toMatchObject({
      effectiveValue: 180,
      source: 'instance_env',
      lockedByHigherLayer: true,
      deviatesFromPreset: true,
    });

    // instance_config locked disable_duplicate_to_other_workspaces
    expect(matrix.controls.disable_duplicate_to_other_workspaces).toMatchObject({
      effectiveValue: true,
      source: 'instance_config',
      lockedByHigherLayer: true,
      deviatesFromPreset: true,
    });

    // preset ('medium') locked mfa_enforcement='admins' against workspace attempt 'optional'
    expect(matrix.controls.mfa_enforcement).toMatchObject({
      effectiveValue: 'admins',
      source: 'preset',
      lockedByHigherLayer: true,
      deviatesFromPreset: false,
    });

    // workspace locked disable_guest_invites=true against teamspace attempt false
    expect(matrix.controls.disable_guest_invites).toMatchObject({
      effectiveValue: true,
      source: 'workspace',
      lockedByHigherLayer: true,
      deviatesFromPreset: true,
    });

    // teamspace tightened disable_export=true
    expect(matrix.controls.disable_export).toMatchObject({
      effectiveValue: true,
      source: 'teamspace',
      lockedByHigherLayer: false,
      deviatesFromPreset: true,
    });

    // Live exposure warnings surface concrete misconfigurations
    const lowMatrix = resolveSecurityPolicyMatrix({
      presetResolution: resolveActivePreset({ instanceEnvPreset: 'low' }),
      perspective: 'workspace',
    });
    const warnings = evaluateLiveExposureWarnings(lowMatrix.controls, {
      nodeEnv: 'production',
      host: '0.0.0.0',
      authBaseUrl: 'http://notes.company.com',
      requireAuth: false,
      csrfRequireDoubleSubmit: false,
      hasExternalEncryptionKeys: false,
      hasIpAllowlist: false,
      hasEgressAllowlist: false,
      localOnlyActive: false,
      activePreset: 'low',
      isRemoteSession: true,
    });
    const codes = warnings.map((w) => w.code);
    expect(codes).toContain('auth_disabled');
    expect(codes).toContain('http_without_tls');
    expect(codes).toContain('csrf_disabled');
    expect(codes).toContain('mfa_disabled_for_admins');
    expect(codes).toContain('long_session_ttl');
    expect(codes).toContain('local_only_remote_toggle_blocked');
  });

  it('5. Persists workspace presets & overrides, blocks host-floor loosening, enforces teamspace tightening & resets cleanly via HTTP API', async () => {
    const app = await buildServer({
      config: {
        nodeEnv: 'test',
        host: '127.0.0.1',
        localOnly: false,
        securityPreset: 'medium',
        explicitEnvKeys: new Set(['YESSON_SECURITY_PRESET', 'SESSION_IDLE_TTL_SECONDS']),
        sessionIdleTtlSeconds: 7_200, // host env lock: 2h
        databaseUrl: DATABASE_URL,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'http://127.0.0.1:3001',
        corsAllowedOrigins: ['http://127.0.0.1:3001'],
        csrfRequireDoubleSubmit: true,
        requireAuth: true,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      instanceSecurityConfig: {
        initialConfig: {
          controls: {
            disable_duplicate_to_other_workspaces: true,
          },
        },
        lockedByPolicyFile: true,
        persistToDisk: false,
      },
      blobStore: createBlobStore({ driver: 'local-fs', rootDir: path.join(tmpDir, 'blobs-api') }),
    });
    appsToClose.push(app);

    const owner = await signUpOn(app, 'policy-owner');

    // Enroll and verify TOTP so admin satisfies mandatory MFA under explicit medium/high presets (BUG-029)
    const enrollRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/totp/enroll',
      headers: {
        host: '127.0.0.1:3001',
        origin: 'http://127.0.0.1:3001',
        'sec-fetch-site': 'same-origin',
        cookie: owner.cookieHeader,
        [CSRF_HEADER_NAME]: owner.csrf,
      },
    });
    expect(enrollRes.statusCode, enrollRes.body).toBe(201);
    const { secret } = enrollRes.json() as { secret: string };
    const verifyRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/totp/verify',
      headers: {
        host: '127.0.0.1:3001',
        origin: 'http://127.0.0.1:3001',
        'sec-fetch-site': 'same-origin',
        cookie: owner.cookieHeader,
        [CSRF_HEADER_NAME]: owner.csrf,
      },
      payload: { code: generateTotpCodeForSecret(secret) },
    });
    expect(verifyRes.statusCode, verifyRes.body).toBe(200);

    const wsRes = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: {
        host: '127.0.0.1:3001',
        origin: 'http://127.0.0.1:3001',
        'sec-fetch-site': 'same-origin',
        cookie: owner.cookieHeader,
        [CSRF_HEADER_NAME]: owner.csrf,
      },
      payload: { slug: `pm1402-pol-${createUuidV7().slice(-8)}`, name: 'Policy Engine WS' },
    });
    expect(wsRes.statusCode).toBe(201);
    const wsId = WorkspaceSchema.parse(wsRes.json()).id;
    createdWorkspaceIds.push(wsId);

    // Create a teamspace tightening disable_export=true
    const tsRes = await app.inject({
      method: 'POST',
      url: '/api/teamspaces',
      headers: {
        host: '127.0.0.1:3001',
        origin: 'http://127.0.0.1:3001',
        'sec-fetch-site': 'same-origin',
        cookie: owner.cookieHeader,
        [CSRF_HEADER_NAME]: owner.csrf,
      },
      payload: {
        workspace_id: wsId,
        name: 'Strict Teamspace',
        security_policy: { disable_export: true },
      },
    });
    expect(tsRes.statusCode, tsRes.body).toBe(201);
    const tsId = (tsRes.json() as { id: string }).id;

    // Workspace attempting to loosen host-locked 'medium' preset to 'low' -> 403
    const loosenPreset = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${wsId}/security/policy`,
      headers: {
        host: '127.0.0.1:3001',
        origin: 'http://127.0.0.1:3001',
        'sec-fetch-site': 'same-origin',
        cookie: owner.cookieHeader,
        [CSRF_HEADER_NAME]: owner.csrf,
      },
      payload: { security_preset: 'low' },
    });
    expect(loosenPreset.statusCode).toBe(403);
    expect(loosenPreset.json().details?.reason).toBe('preset_locked_by_higher_layer');

    // Workspace tightening preset to 'high' + custom session TTL override (3600s < host env 7200s) -> 200
    const tightenWs = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${wsId}/security/policy`,
      headers: {
        host: '127.0.0.1:3001',
        origin: 'http://127.0.0.1:3001',
        'sec-fetch-site': 'same-origin',
        cookie: owner.cookieHeader,
        [CSRF_HEADER_NAME]: owner.csrf,
      },
      payload: {
        security_preset: 'high',
        control_overrides: {
          session_idle_ttl_seconds: 3_600,
          disable_duplicate_to_other_workspaces: false, // attempt to loosen instance_config
        },
      },
    });
    expect(tightenWs.statusCode, tightenWs.body).toBe(200);

    // Inspect full resolved profile for workspace + teamspace
    const profileRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${wsId}/security/profile?teamspace_id=${tsId}`,
      headers: {
        host: '127.0.0.1:3001',
        cookie: owner.cookieHeader,
      },
    });
    expect(profileRes.statusCode, profileRes.body).toBe(200);
    const profile = ResolvedSecurityProfileSchema.parse(profileRes.json());

    expect(profile.active_preset).toBe('high');
    expect(profile.preset_source).toBe('workspace');
    expect(profile.preset_locked_by_host).toBe(true);
    expect(profile.controls['session_idle_ttl_seconds']).toMatchObject({
      effectiveValue: 3_600,
      source: 'workspace',
      deviatesFromPreset: true,
    });
    expect(profile.controls['disable_duplicate_to_other_workspaces']).toMatchObject({
      effectiveValue: true,
      source: 'instance_config',
      lockedByHigherLayer: true,
    });
    expect(profile.controls['disable_export']).toMatchObject({
      effectiveValue: true,
      source: 'teamspace',
      lockedByHigherLayer: false,
      deviatesFromPreset: true,
    });
    // High preset expects USERCONTENT_ORIGIN & ENCRYPTION_KEYS -> live exposure warnings present
    const warningCodes = profile.warnings.map((w) => w.code);
    expect(warningCodes).toContain('missing_usercontent_origin');
    expect(warningCodes).toContain('default_encryption_key_only');

    // 1-click Reset clears workspace overrides while preserving host env/config locks
    const resetRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${wsId}/security/profile/reset`,
      headers: {
        host: '127.0.0.1:3001',
        origin: 'http://127.0.0.1:3001',
        'sec-fetch-site': 'same-origin',
        cookie: owner.cookieHeader,
        [CSRF_HEADER_NAME]: owner.csrf,
      },
      payload: {},
    });
    expect(resetRes.statusCode, resetRes.body).toBe(200);

    const afterReset = ResolvedSecurityProfileSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/workspaces/${wsId}/security/profile`,
          headers: {
            host: '127.0.0.1:3001',
            cookie: owner.cookieHeader,
          },
        })
      ).json(),
    );
    // Reverts from workspace 3600s back to host env lock 7200s
    expect(afterReset.controls['session_idle_ttl_seconds']).toMatchObject({
      effectiveValue: 7_200,
      source: 'instance_env',
      lockedByHigherLayer: true,
    });
  });
});
