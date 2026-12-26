import crypto from 'node:crypto';
import { Writable } from 'node:stream';
import { AuditChainVerificationResponseSchema, createUuidV7 } from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { runCli } from './cli.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import { MfaService, generateTotpCodeForSecret } from './modules/identity/mfa-service.js';
import { createCryptoKeyring } from './modules/security/crypto-keyring.js';
import {
  RateLimitService,
  type ValkeyRateLimitClient,
} from './modules/security/rate-limit-service.js';
import { createWsUpgradeRateLimitExtension } from './realtime/hocuspocus.js';
import { checkValkeyHealth } from './valkey.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const VALKEY_URL = process.env['VALKEY_URL'] ?? 'redis://127.0.0.1:6379';
const TEST_AUTH_SECRET = 'yesson-ms15-p01-test-auth-secret-minimum-32-bytes-len';

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  const cookies = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader ?? ''];
  return cookies
    .map((c) => c.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ');
}

function makeLegacyV1SsoCiphertext(plaintext: string, authSecret: string): string {
  const key = crypto
    .createHash('sha256')
    .update(`yesson:sso-secret:${authSecret}`, 'utf8')
    .digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
}

/**
 * In-memory Valkey mock implementing the exact Lua ZSET sliding-window contract
 * plus `get`/`set`/`del`, allowing deterministic verification of both Valkey
 * execution and transient-error fallback without external flakiness.
 */
function createMockValkeyClient(options: { failOnEval?: boolean } = {}): {
  client: ValkeyRateLimitClient;
  evalCalls: number;
  setFailOnEval: (fail: boolean) => void;
} {
  const zsets = new Map<string, Array<{ score: number; member: string }>>();
  const kv = new Map<string, { value: string; expiresAt: number }>();
  let failOnEval = Boolean(options.failOnEval);
  const state = {
    evalCalls: 0,
    setFailOnEval(fail: boolean) {
      failOnEval = fail;
    },
    client: {
      async eval(
        _script: string,
        _numkeys: number,
        keyArg: string | number,
        nowArg: string | number,
        windowArg: string | number,
        limitArg: string | number,
        memberArg: string | number,
      ) {
        state.evalCalls += 1;
        if (failOnEval) {
          throw new Error('ECONNREFUSED valkey mock down');
        }
        const key = String(keyArg);
        const now = Number(nowArg);
        const windowMs = Number(windowArg);
        const limit = Number(limitArg);
        const member = String(memberArg);
        const cutoff = now - windowMs;

        const existing = (zsets.get(key) ?? []).filter((e) => e.score > cutoff);
        if (existing.length >= limit) {
          const oldest = existing[0]?.score ?? now;
          const resetAt = oldest + windowMs;
          const retryMs = Math.max(1_000, resetAt - now);
          zsets.set(key, existing);
          return [0, existing.length, retryMs, resetAt];
        }
        existing.push({ score: now, member });
        zsets.set(key, existing);
        return [1, existing.length, 0, now + windowMs];
      },
      async get(key: string) {
        const entry = kv.get(key);
        if (!entry) return null;
        if (Date.now() > entry.expiresAt) {
          kv.delete(key);
          return null;
        }
        return entry.value;
      },
      async set(key: string, value: string, _px: 'PX', ttlMs: number) {
        kv.set(key, { value, expiresAt: Date.now() + ttlMs });
        return 'OK';
      },
      async del(...keys: string[]) {
        let deleted = 0;
        for (const k of keys) {
          if (kv.delete(k)) deleted += 1;
        }
        return deleted;
      },
      disconnect() {
        // no-op
      },
    } satisfies ValkeyRateLimitClient,
  };
  return state;
}

describe('P-M15-01: Multi-Surface Rate Limits, Brute-Force Lockout, Hash-Chained Audit Log, Log Redaction & Key Rotation', () => {
  let db: Kysely<Database>;
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
  });

  afterAll(async () => {
    for (const wsId of createdWorkspaceIds) {
      await db
        .deleteFrom('workspace')
        .where('id', '=', wsId)
        .execute()
        .catch(() => {});
    }
    for (const uid of createdUserIds) {
      await db
        .deleteFrom('user')
        .where('id', '=', uid)
        .execute()
        .catch(() => {});
    }
    await db?.destroy();
  });

  it('1. RateLimitService supports Valkey Lua sliding-window, automatic bounded in-memory fallback, and LRU cap', async () => {
    // 1a. Bounded in-memory fallback with LRU eviction cap
    let clockMs = 1_700_000_000_000;
    const memRl = new RateLimitService({
      maxMemoryBuckets: 3,
      now: () => clockMs,
      rules: {
        auth: { maxRequests: 2, windowMs: 10_000 },
      },
    });
    expect(memRl.valkeyConfigured).toBe(false);

    const d1 = await memRl.consume('auth', 'ip:1.1.1.1');
    const d2 = await memRl.consume('auth', 'ip:1.1.1.1');
    const d3 = await memRl.consume('auth', 'ip:1.1.1.1');
    expect(d1.allowed).toBe(true);
    expect(d1.backend).toBe('memory');
    expect(d1.remaining).toBe(1);
    expect(d2.allowed).toBe(true);
    expect(d2.remaining).toBe(0);
    expect(d3.allowed).toBe(false);
    expect(d3.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    // Sliding window recovers once clock moves past windowMs
    clockMs += 10_001;
    const d4 = await memRl.consume('auth', 'ip:1.1.1.1');
    expect(d4.allowed).toBe(true);

    // Bounded memory cap: adding 10 distinct keys never exceeds maxMemoryBuckets=3
    for (let i = 0; i < 10; i += 1) {
      await memRl.consume('auth', `ip:10.0.0.${i}`);
    }
    expect(memRl.getMemoryBucketCount()).toBeLessThanOrEqual(3);

    // 1b. Valkey Lua path + automatic fallback when Valkey errors
    const mockValkey = createMockValkeyClient();
    let fallbackErrors = 0;
    const vkRl = new RateLimitService({
      valkeyClient: mockValkey.client,
      now: () => clockMs,
      rules: {
        search: { maxRequests: 2, windowMs: 30_000 },
      },
      onValkeyFallback: () => {
        fallbackErrors += 1;
      },
    });
    expect(vkRl.valkeyConfigured).toBe(true);

    const v1 = await vkRl.consume('search', 'actor:u1');
    const v2 = await vkRl.consume('search', 'actor:u1');
    const v3 = await vkRl.consume('search', 'actor:u1');
    expect(v1.allowed).toBe(true);
    expect(v1.backend).toBe('valkey');
    expect(v2.allowed).toBe(true);
    expect(v3.allowed).toBe(false);
    expect(v3.backend).toBe('valkey');
    expect(v3.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(mockValkey.evalCalls).toBe(3);

    // Simulate Valkey outage -> falls back automatically to bounded in-memory store
    mockValkey.setFailOnEval(true);
    const fb1 = await vkRl.consume('search', 'actor:u2');
    const fb2 = await vkRl.consume('search', 'actor:u2');
    const fb3 = await vkRl.consume('search', 'actor:u2');
    expect(fb1.backend).toBe('memory');
    expect(fb1.allowed).toBe(true);
    expect(fb2.allowed).toBe(true);
    expect(fb3.allowed).toBe(false);
    expect(fallbackErrors).toBeGreaterThanOrEqual(3);

    // 1c. Live Valkey smoke test when Valkey is reachable on localhost:6379
    const valkeyUp = await checkValkeyHealth(VALKEY_URL, 300);
    if (valkeyUp) {
      const liveRl = new RateLimitService({
        valkeyUrl: VALKEY_URL,
        keyPrefix: `yesson:test-rl:${createUuidV7()}`,
        rules: {
          uploads: { maxRequests: 2, windowMs: 15_000 },
        },
      });
      try {
        const lr1 = await liveRl.consume('uploads', 'live-key');
        const lr2 = await liveRl.consume('uploads', 'live-key');
        const lr3 = await liveRl.consume('uploads', 'live-key');
        expect(lr1.backend).toBe('valkey');
        expect(lr1.allowed).toBe(true);
        expect(lr2.allowed).toBe(true);
        expect(lr3.allowed).toBe(false);
        expect(lr3.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      } finally {
        liveRl.close();
      }
    }
  });

  it('2. Enforces 429 + Retry-After + X-RateLimit-* across Auth, Internal API, Public /v1/*, Search, Uploads, Public Forms & WS Upgrades', async () => {
    let app: FastifyInstance | undefined;
    try {
      const authAdapter = new BetterAuthAdapter({
        db,
        secret: TEST_AUTH_SECRET,
        baseUrl: 'http://127.0.0.1:3001',
      });

      const wsRl = new RateLimitService({
        rules: { ws_upgrade: { maxRequests: 2, windowMs: 60_000 } },
      });

      app = await buildServer({
        config: {
          nodeEnv: 'test',
          databaseUrl: DATABASE_URL,
          authSecret: TEST_AUTH_SECRET,
          requireAuth: false,
          enableHocuspocus: false,
          enablePgBoss: false,
        },
        authAdapter,
        rateLimit: {
          valkeyUrl: '',
          rules: {
            auth: { maxRequests: 3, windowMs: 60_000 },
            internal_api: { maxRequests: 25, windowMs: 60_000 },
            public_api: { maxRequests: 2, windowMs: 60_000 },
            search: { maxRequests: 2, windowMs: 60_000 },
            uploads: { maxRequests: 2, windowMs: 60_000 },
            public_forms: { maxRequests: 2, windowMs: 60_000 },
          },
        },
        publicFormRateLimit: { maxRequests: 2, windowMs: 60_000 },
        enableReminderScheduler: false,
        enableNotificationWorker: false,
        enableAutomationWorker: false,
        enableWebhookWorker: false,
        enableAuditLogWorker: false,
        enableWikiVerificationScheduler: false,
        enableRetentionScheduler: false,
        enableBulkExportWorker: false,
      });

      // Setup user, workspace, integration bot, and public form using one sign-up (consumes 1 of 3 auth quota)
      const ownerEmail = `ms15-rl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@yesson.test`;
      const signUpRes = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        payload: { email: ownerEmail, password: 'StrongPassword123!', name: 'RL Owner' },
      });
      expect(signUpRes.statusCode, signUpRes.body).toBe(201);
      const ownerId = (signUpRes.json() as { user: { id: string } }).user.id;
      const ownerCookie = extractCookieHeader(signUpRes.headers['set-cookie']);
      createdUserIds.push(ownerId);

      const wsRes = await app.inject({
        method: 'POST',
        url: '/internal/workspaces',
        headers: { cookie: ownerCookie },
        payload: { name: 'MS15 RL WS', slug: `ms15-rl-${createUuidV7().slice(-8)}` },
      });
      expect(wsRes.statusCode, wsRes.body).toBe(201);
      const wsId = (wsRes.json() as { id: string }).id;
      createdWorkspaceIds.push(wsId);

      // (a) Auth surface: 2 more password-reset requests allowed (total 3), 4th -> 429 + Retry-After
      const auth2 = await app.inject({
        method: 'POST',
        url: '/api/auth/password-reset/request',
        payload: { email: ownerEmail },
      });
      expect(auth2.statusCode).toBe(200);
      expect(auth2.headers['x-ratelimit-limit']).toBe('3');

      const auth3 = await app.inject({
        method: 'POST',
        url: '/api/auth/password-reset/request',
        payload: { email: ownerEmail },
      });
      expect(auth3.statusCode).toBe(200);
      expect(auth3.headers['x-ratelimit-remaining']).toBe('0');

      const auth4 = await app.inject({
        method: 'POST',
        url: '/api/auth/password-reset/request',
        payload: { email: ownerEmail },
      });
      expect(auth4.statusCode).toBe(429);
      expect(Number(auth4.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      expect(auth4.headers['x-ratelimit-remaining']).toBe('0');

      // (b) Search surface: 2 allowed, 3rd -> 429 + Retry-After
      for (let i = 0; i < 2; i += 1) {
        const sRes = await app.inject({
          method: 'GET',
          url: `/internal/search?workspace_id=${wsId}&q=hello`,
          headers: { cookie: ownerCookie },
        });
        expect(sRes.statusCode).toBe(200);
      }
      const searchBlocked = await app.inject({
        method: 'GET',
        url: `/internal/search?workspace_id=${wsId}&q=hello`,
        headers: { cookie: ownerCookie },
      });
      expect(searchBlocked.statusCode).toBe(429);
      expect(Number(searchBlocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);

      // (c) Uploads surface: 2 allowed, 3rd -> 429 + Retry-After
      const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
      for (let i = 0; i < 2; i += 1) {
        const upRes = await app.inject({
          method: 'POST',
          url: `/internal/blobs?workspace_id=${wsId}&filename=rl-${i}.png`,
          headers: { cookie: ownerCookie, 'content-type': 'image/png' },
          payload: pngMagic,
        });
        expect(upRes.statusCode, upRes.body).toBe(201);
      }
      const uploadBlocked = await app.inject({
        method: 'POST',
        url: `/internal/blobs?workspace_id=${wsId}&filename=rl-blocked.png`,
        headers: { cookie: ownerCookie, 'content-type': 'image/png' },
        payload: pngMagic,
      });
      expect(uploadBlocked.statusCode).toBe(429);
      expect(Number(uploadBlocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);

      // (d) Public /v1/* surface: 2 allowed, 3rd -> 429 + Retry-After
      const intRes = await app.inject({
        method: 'POST',
        url: '/api/integrations',
        headers: { cookie: ownerCookie },
        payload: {
          workspace_id: wsId,
          name: 'MS15 RL Bot',
          kind: 'internal',
          capabilities: {
            read_content: true,
            insert_content: true,
            update_content: true,
            read_comments: true,
            insert_comments: true,
            read_user_info: 'with_email',
          },
        },
      });
      expect(intRes.statusCode, intRes.body).toBe(201);
      const botSecret = (intRes.json() as { secret: string }).secret;

      for (let i = 0; i < 2; i += 1) {
        const v1Res = await app.inject({
          method: 'GET',
          url: '/v1/users/me',
          headers: { authorization: `Bearer ${botSecret}`, 'notion-version': '2026-12-01' },
        });
        expect(v1Res.statusCode).toBe(200);
        expect(v1Res.headers['x-ratelimit-limit']).toBe('2');
      }
      const v1Blocked = await app.inject({
        method: 'GET',
        url: '/v1/users/me',
        headers: { authorization: `Bearer ${botSecret}`, 'notion-version': '2026-12-01' },
      });
      expect(v1Blocked.statusCode).toBe(429);
      expect(Number(v1Blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);

      // (e) Public Forms surface: 2 allowed, 3rd -> 429 + Retry-After
      const dbRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        headers: { cookie: ownerCookie },
        payload: { workspace_id: wsId, title: 'MS15 Form DB' },
      });
      expect(dbRes.statusCode, dbRes.body).toBe(201);
      const dbId = (dbRes.json() as { id: string }).id;

      const formSlug = `ms15-form-${createUuidV7().slice(-8)}`;
      const formViewRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${dbId}/views`,
        headers: { cookie: ownerCookie },
        payload: {
          workspace_id: wsId,
          name: 'Intake Form',
          type: 'form',
          view_settings: {
            form: {
              title: 'Public Intake',
              is_public: true,
              accept_responses: true,
              share_slug: formSlug,
              questions: [],
            },
          },
        },
      });
      expect(formViewRes.statusCode, formViewRes.body).toBe(201);

      const formMetaRes = await app.inject({
        method: 'GET',
        url: `/api/forms/${formSlug}`,
      });
      expect(formMetaRes.statusCode, formMetaRes.body).toBe(200);
      const formMeta = formMetaRes.json() as {
        questions: Array<{ property_id: string; required: boolean }>;
      };
      const baseAnswers: Record<string, string> = {};
      for (const q of formMeta.questions) {
        if (q.required) {
          baseAnswers[q.property_id] = 'Test Submission';
        }
      }

      for (let i = 0; i < 2; i += 1) {
        const subRes = await app.inject({
          method: 'POST',
          url: `/api/forms/${formSlug}/submit`,
          payload: { answers: baseAnswers, submitter_name: `Visitor ${i}` },
        });
        expect(subRes.statusCode, subRes.body).toBe(201);
      }
      const formBlocked = await app.inject({
        method: 'POST',
        url: `/api/forms/${formSlug}/submit`,
        payload: { answers: baseAnswers, submitter_name: 'Visitor Blocked' },
      });
      expect(formBlocked.statusCode).toBe(429);
      expect(Number(formBlocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);

      // (f) Internal API surface: exhaust remaining internal_api quota -> 429 + Retry-After
      let sawInternal429 = false;
      for (let i = 0; i < 30; i += 1) {
        const res = await app.inject({
          method: 'GET',
          url: `/api/workspaces/${wsId}`,
          headers: { cookie: ownerCookie },
        });
        if (res.statusCode === 429) {
          expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
          sawInternal429 = true;
          break;
        }
      }
      expect(sawInternal429).toBe(true);

      // (g) WebSocket Upgrade surface (Hocuspocus onConnect extension)
      const wsExt = createWsUpgradeRateLimitExtension(wsRl);
      const fakeConnectPayload = {
        request: { socket: { remoteAddress: '203.0.113.42' } },
      } as never;
      await expect(wsExt.onConnect!(fakeConnectPayload)).resolves.toBeUndefined();
      await expect(wsExt.onConnect!(fakeConnectPayload)).resolves.toBeUndefined();
      await expect(wsExt.onConnect!(fakeConnectPayload)).rejects.toThrow(
        /Rate limit exceeded for WebSocket upgrades/,
      );
    } finally {
      await app?.close();
    }
  });

  it('3. Enforces progressive brute-force lockout on email login & TOTP MFA with audit logging, and detects 1-bit tampering in hash-chained audit_event', async () => {
    let clockMs = 1_750_000_000_000;
    let app: FastifyInstance | undefined;
    try {
      const authAdapter = new BetterAuthAdapter({
        db,
        secret: TEST_AUTH_SECRET,
        baseUrl: 'http://127.0.0.1:3001',
      });

      app = await buildServer({
        config: {
          nodeEnv: 'test',
          databaseUrl: DATABASE_URL,
          authSecret: TEST_AUTH_SECRET,
          requireAuth: true,
          enableHocuspocus: false,
          enablePgBoss: false,
        },
        authAdapter,
        rateLimit: {
          valkeyUrl: '',
          now: () => clockMs,
          rules: {
            auth: { maxRequests: 100, windowMs: 60_000 },
          },
          lockout: {
            threshold: 3,
            baseLockoutSeconds: 60,
            maxLockoutSeconds: 600,
            failureWindowMs: 900_000,
          },
        },
        enableReminderScheduler: false,
        enableNotificationWorker: false,
        enableAutomationWorker: false,
        enableWebhookWorker: false,
        enableAuditLogWorker: false,
        enableWikiVerificationScheduler: false,
        enableRetentionScheduler: false,
        enableBulkExportWorker: false,
      });

      const ownerEmail = `ms15-bf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@yesson.test`;
      const memberEmail = `ms15-bf-mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@yesson.test`;
      const ownerPassword = 'CorrectHorseBatteryStaple1!';

      const signUpRes = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        payload: { email: ownerEmail, password: ownerPassword, name: 'Lockout Owner' },
      });
      expect(signUpRes.statusCode).toBe(201);
      const ownerId = (signUpRes.json() as { user: { id: string } }).user.id;
      const ownerCookie = extractCookieHeader(signUpRes.headers['set-cookie']);
      createdUserIds.push(ownerId);

      const memSignUp = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        payload: { email: memberEmail, password: ownerPassword, name: 'Regular Member' },
      });
      expect(memSignUp.statusCode).toBe(201);
      const memberId = (memSignUp.json() as { user: { id: string } }).user.id;
      const memberCookie = extractCookieHeader(memSignUp.headers['set-cookie']);
      createdUserIds.push(memberId);

      const wsRes = await app.inject({
        method: 'POST',
        url: '/internal/workspaces',
        headers: { cookie: ownerCookie },
        payload: { name: 'MS15 Audit Chain WS', slug: `ms15-ac-${createUuidV7().slice(-8)}` },
      });
      expect(wsRes.statusCode).toBe(201);
      const wsId = (wsRes.json() as { id: string }).id;
      createdWorkspaceIds.push(wsId);

      await app.inject({
        method: 'POST',
        url: `/api/workspaces/${wsId}/members`,
        headers: { cookie: ownerCookie },
        payload: { user_id: memberId, role: 'member' },
      });

      // --- A. Progressive email login lockout ---
      const f1 = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        payload: { email: ownerEmail, password: 'WrongPassword1!' },
      });
      expect(f1.statusCode).toBe(401);

      const f2 = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        payload: { email: ownerEmail, password: 'WrongPassword2!' },
      });
      expect(f2.statusCode).toBe(401);

      // 3rd failure hits threshold=3 -> locks account for base 60s
      const f3 = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        payload: { email: ownerEmail, password: 'WrongPassword3!' },
      });
      expect(f3.statusCode).toBe(429);
      expect(Number(f3.headers['retry-after'])).toBe(60);

      // Even the CORRECT password is rejected while locked
      const lockedCorrect = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        payload: { email: ownerEmail, password: ownerPassword },
      });
      expect(lockedCorrect.statusCode).toBe(429);
      expect(Number(lockedCorrect.headers['retry-after'])).toBeGreaterThanOrEqual(59);

      // Advance past first lockout (61s), fail once more -> progressive backoff doubles to 120s
      clockMs += 61_000;
      const f4 = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        payload: { email: ownerEmail, password: 'WrongPassword4!' },
      });
      expect(f4.statusCode).toBe(429);
      expect(Number(f4.headers['retry-after'])).toBe(120);

      // Advance past second lockout (121s), succeed with valid password -> clears lockout
      clockMs += 121_000;
      const okLogin = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        payload: { email: ownerEmail, password: ownerPassword },
      });
      expect(okLogin.statusCode).toBe(200);
      const freshCookie = extractCookieHeader(okLogin.headers['set-cookie']);

      // --- B. Progressive TOTP MFA lockout ---
      const enrollRes = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/totp/enroll',
        headers: { cookie: freshCookie },
      });
      expect(enrollRes.statusCode).toBe(201);
      const totpSecret = (enrollRes.json() as { secret: string }).secret;

      for (let i = 0; i < 2; i += 1) {
        const badTotp = await app.inject({
          method: 'POST',
          url: '/api/auth/mfa/totp/verify',
          headers: { cookie: freshCookie },
          payload: { code: '000000' },
        });
        expect(badTotp.statusCode).toBe(401);
      }

      const mfaLocked = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/totp/verify',
        headers: { cookie: freshCookie },
        payload: { code: '000000' },
      });
      expect(mfaLocked.statusCode).toBe(429);
      expect(Number(mfaLocked.headers['retry-after'])).toBe(60);

      // Even a valid TOTP code is rejected while MFA is locked
      const validTotpNow = generateTotpCodeForSecret(totpSecret, Date.now());
      const mfaStillLocked = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/totp/verify',
        headers: { cookie: freshCookie },
        payload: { code: validTotpNow },
      });
      expect(mfaStillLocked.statusCode).toBe(429);

      // Advance past MFA lockout -> valid TOTP succeeds
      clockMs += 61_000;
      const mfaOk = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/totp/verify',
        headers: { cookie: freshCookie },
        payload: { code: generateTotpCodeForSecret(totpSecret, Date.now()) },
      });
      expect(mfaOk.statusCode).toBe(200);

      // --- C. Audit Log verification & 1-bit tamper detection ---
      // Non-admin member cannot call /audit/verify -> 403
      const memberVerify = await app.inject({
        method: 'GET',
        url: `/api/workspaces/${wsId}/audit/verify`,
        headers: { cookie: memberCookie },
      });
      expect(memberVerify.statusCode).toBe(403);

      // Admin drains and checks audit events include auth failures/lockouts with 0 secret leaks
      const logRes = await app.inject({
        method: 'GET',
        url: `/api/workspaces/${wsId}/audit-log?limit=50`,
        headers: { cookie: freshCookie },
      });
      expect(logRes.statusCode).toBe(200);
      const logBody = logRes.json() as {
        results: Array<{
          id: string;
          event_type: string;
          chain_seq: string;
          prev_hash: string;
          event_hash: string;
          summary: string;
        }>;
      };
      const eventTypes = new Set(logBody.results.map((e) => e.event_type));
      expect(eventTypes.has('auth.login_failed')).toBe(true);
      expect(eventTypes.has('auth.account_locked')).toBe(true);
      expect(eventTypes.has('auth.mfa_failed')).toBe(true);
      expect(eventTypes.has('auth.mfa_locked')).toBe(true);
      expect(JSON.stringify(logBody)).not.toContain('WrongPassword');
      expect(JSON.stringify(logBody)).not.toContain(ownerPassword);
      expect(JSON.stringify(logBody)).not.toContain(totpSecret);

      // Clean chain verifies valid: true
      const cleanVerifyRes = await app.inject({
        method: 'GET',
        url: `/api/workspaces/${wsId}/audit/verify`,
        headers: { cookie: freshCookie },
      });
      expect(cleanVerifyRes.statusCode).toBe(200);
      const cleanVerify = AuditChainVerificationResponseSchema.parse(cleanVerifyRes.json());
      expect(cleanVerify.valid).toBe(true);
      expect(cleanVerify.total_events).toBeGreaterThanOrEqual(5);
      expect(cleanVerify.verified_events).toBe(cleanVerify.total_events);
      expect(cleanVerify.first_corrupted_event_id).toBeNull();
      expect(cleanVerify.failure_reason).toBeNull();

      // Simulate 1-bit tamper on a middle audit row's summary by temporarily bypassing DB trigger
      const sortedBySeq = [...logBody.results].sort(
        (a, b) => Number(a.chain_seq) - Number(b.chain_seq),
      );
      const target = sortedBySeq[Math.floor(sortedBySeq.length / 2)]!;
      const originalSummary = target.summary;
      const lastChar = originalSummary.charCodeAt(originalSummary.length - 1);
      const flippedLastChar = String.fromCharCode(lastChar ^ 1); // exact 1-bit flip
      const tamperedSummary = originalSummary.slice(0, -1) + flippedLastChar;

      await sql`ALTER TABLE audit_event DISABLE TRIGGER trg_audit_event_immutable`.execute(db);
      try {
        await sql`
          UPDATE audit_event
          SET summary = ${tamperedSummary}
          WHERE id = ${target.id}::uuid AND workspace_id = ${wsId}::uuid
        `.execute(db);

        const tamperedVerifyRes = await app.inject({
          method: 'GET',
          url: `/api/workspaces/${wsId}/audit/verify`,
          headers: { cookie: freshCookie },
        });
        expect(tamperedVerifyRes.statusCode).toBe(200);
        const tamperedVerify = AuditChainVerificationResponseSchema.parse(tamperedVerifyRes.json());
        expect(tamperedVerify.valid).toBe(false);
        expect(tamperedVerify.first_corrupted_event_id).toBe(target.id);
        expect(tamperedVerify.first_corrupted_chain_seq).toBe(target.chain_seq);
        expect(tamperedVerify.failure_reason).toBe('event_hash_mismatch');

        // Restore summary and flip 1 bit in prev_hash of the next row
        const nextRow = sortedBySeq[Math.floor(sortedBySeq.length / 2) + 1]!;
        const originalPrevHash = nextRow.prev_hash;
        const tamperedPrevHash =
          (originalPrevHash[0] === 'a' ? 'b' : 'a') + originalPrevHash.slice(1);

        await sql`
          UPDATE audit_event
          SET summary = ${originalSummary}
          WHERE id = ${target.id}::uuid AND workspace_id = ${wsId}::uuid
        `.execute(db);
        await sql`
          UPDATE audit_event
          SET prev_hash = ${tamperedPrevHash}
          WHERE id = ${nextRow.id}::uuid AND workspace_id = ${wsId}::uuid
        `.execute(db);

        const prevHashTamperRes = await app.inject({
          method: 'GET',
          url: `/api/workspaces/${wsId}/audit/verify`,
          headers: { cookie: freshCookie },
        });
        const prevHashTamper = AuditChainVerificationResponseSchema.parse(prevHashTamperRes.json());
        expect(prevHashTamper.valid).toBe(false);
        expect(prevHashTamper.first_corrupted_event_id).toBe(nextRow.id);
        expect(prevHashTamper.failure_reason).toBe('prev_hash_mismatch');

        // Restore original prev_hash
        await sql`
          UPDATE audit_event
          SET prev_hash = ${originalPrevHash}
          WHERE id = ${nextRow.id}::uuid AND workspace_id = ${wsId}::uuid
        `.execute(db);
      } finally {
        await sql`ALTER TABLE audit_event ENABLE TRIGGER trg_audit_event_immutable`.execute(db);
      }

      // After restoring, verification passes cleanly again
      const restoredVerifyRes = await app.inject({
        method: 'GET',
        url: `/api/workspaces/${wsId}/audit/verify`,
        headers: { cookie: freshCookie },
      });
      expect(AuditChainVerificationResponseSchema.parse(restoredVerifyRes.json()).valid).toBe(true);
    } finally {
      await app?.close();
    }
  });

  it('4. Automatically redacts Authorization, cookies, passwords, tokens, secrets & sensitive query params in Fastify/Pino logs', async () => {
    const logLines: string[] = [];
    const captureStream = new Writable({
      write(chunk, _encoding, cb) {
        logLines.push(chunk.toString('utf8'));
        cb();
      },
    });

    const app = await buildServer({
      config: {
        nodeEnv: 'test',
        logLevel: 'info',
        authSecret: TEST_AUTH_SECRET,
        requireAuth: false,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      loggerStream: captureStream,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
    });

    try {
      const secrets = {
        bearer: 'Bearer ysn_secret_bearer_token_99999',
        cookie:
          '__Secure-better-auth.session_token=secret_session_cookie_88888; yesson_csrf=secret_csrf_77777',
        csrf: 'secret_csrf_77777',
        bootstrap: 'secret_bootstrap_66666',
        password: 'SuperSecretPassword!55555',
        clientSecret: 'oidc_client_secret_44444',
        webhookSecret: 'whsec_secret_signing_33333',
        totpSecret: 'JBSWY3DPEHPK3PXP22222',
        recoveryCode: 'ABCD-1234',
        urlToken: 'url_blob_token_11111',
        urlSig: 'url_hmac_sig_00000',
      };

      const res = await app.inject({
        method: 'GET',
        url: `/health?token=${secrets.urlToken}&sig=${secrets.urlSig}`,
        headers: {
          authorization: secrets.bearer,
          cookie: secrets.cookie,
          'x-csrf-token': secrets.csrf,
          'x-bootstrap-token': secrets.bootstrap,
        },
      });
      expect(res.statusCode).toBe(200);

      // Direct structured logs with sensitive fields at root, 1-level, and 2-level nesting
      app.log.info(
        {
          password: secrets.password,
          headers: {
            authorization: secrets.bearer,
            cookie: secrets.cookie,
            'set-cookie': 'better-auth.session_token=secret_set_cookie_val',
          },
          auth: {
            client_secret: secrets.clientSecret,
            webhook_secret: secrets.webhookSecret,
            totp_secret: secrets.totpSecret,
            recovery_codes: [secrets.recoveryCode],
          },
          nested: {
            credentials: {
              access_token: secrets.bearer,
              password: secrets.password,
            },
          },
        },
        'structured secret redaction audit',
      );

      const allOutput = logLines.join('');
      expect(allOutput).toContain('[REDACTED]');

      for (const secretVal of Object.values(secrets)) {
        expect(allOutput, `Plaintext secret leaked to Pino log: ${secretVal}`).not.toContain(
          secretVal,
        );
      }
      expect(allOutput).not.toContain('secret_set_cookie_val');
    } finally {
      await app.close();
    }
  });

  it('5. Rotates SSO, webhook, and MFA TOTP secrets via `yesson security rotate-keys` with zero downtime', async () => {
    const key1Hex = crypto.randomBytes(32).toString('hex');
    const key2Hex = crypto.randomBytes(32).toString('hex');

    const kr1 = createCryptoKeyring({
      authSecret: TEST_AUTH_SECRET,
      encryptionKeys: { k1: Buffer.from(key1Hex, 'hex') },
      activeKid: 'k1',
    });

    const authAdapter = new BetterAuthAdapter({
      db,
      secret: TEST_AUTH_SECRET,
      baseUrl: 'http://127.0.0.1:3001',
    });

    const app = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        authSecret: TEST_AUTH_SECRET,
        encryptionKeys: { k1: Buffer.from(key1Hex, 'hex') },
        encryptionActiveKid: 'k1',
        requireAuth: false,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      authAdapter,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
    });

    let wsId: string;
    let ownerId: string;
    let ownerCookie: string;
    let ssoK1Id: string;
    let ssoLegacyId: string;
    let webhookId: string;
    let webhookPlainSecret: string;
    let totpSecretPlain: string;

    const ssoK1SecretPlain = 'oidc-secret-encrypted-under-k1';
    const ssoLegacySecretPlain = 'oidc-secret-legacy-v1-format';

    try {
      const email = `ms15-rot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@yesson.test`;
      const signUp = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        payload: { email, password: 'StrongPassword123!', name: 'Rotate Owner' },
      });
      expect(signUp.statusCode).toBe(201);
      ownerId = (signUp.json() as { user: { id: string } }).user.id;
      ownerCookie = extractCookieHeader(signUp.headers['set-cookie']);
      createdUserIds.push(ownerId);

      const wsRes = await app.inject({
        method: 'POST',
        url: '/internal/workspaces',
        headers: { cookie: ownerCookie },
        payload: { name: 'MS15 Key Rotation WS', slug: `ms15-rot-${createUuidV7().slice(-8)}` },
      });
      expect(wsRes.statusCode).toBe(201);
      wsId = (wsRes.json() as { id: string }).id;
      createdWorkspaceIds.push(wsId);

      // 1) Seed SSO provider encrypted under k1
      const ssoRes = await app.inject({
        method: 'POST',
        url: `/api/workspaces/${wsId}/sso/providers`,
        headers: { cookie: ownerCookie },
        payload: {
          protocol: 'oidc',
          name: 'Key Rotation OIDC k1',
          enabled: false,
          oidc_issuer_url: 'https://idp.example.com',
          oidc_client_id: 'client-k1',
          oidc_client_secret: ssoK1SecretPlain,
        },
      });
      expect(ssoRes.statusCode, ssoRes.body).toBe(201);
      ssoK1Id = (ssoRes.json() as { id: string }).id;

      // 2) Seed legacy 4-part v1 SSO provider directly in Postgres
      ssoLegacyId = createUuidV7();
      await db
        .insertInto('sso_provider')
        .values({
          id: ssoLegacyId,
          workspace_id: wsId,
          protocol: 'oidc',
          preset: 'custom',
          name: 'Legacy v1 OIDC',
          enabled: false,
          oidc_issuer_url: 'https://legacy-idp.example.com',
          oidc_client_id: 'client-legacy',
          oidc_client_secret_encrypted: makeLegacyV1SsoCiphertext(
            ssoLegacySecretPlain,
            TEST_AUTH_SECRET,
          ),
          oidc_client_secret_kid: null,
          oidc_client_secret_prefix: 'oidc***',
          created_by: ownerId,
        })
        .execute();

      // 3) Seed webhook subscription encrypted under k1
      const intRes = await app.inject({
        method: 'POST',
        url: '/api/integrations',
        headers: { cookie: ownerCookie },
        payload: {
          workspace_id: wsId,
          name: 'Rotate Bot',
          kind: 'internal',
          capabilities: {
            read_content: true,
            insert_content: false,
            update_content: false,
            read_comments: false,
            insert_comments: false,
            read_user_info: 'none',
          },
        },
      });
      expect(intRes.statusCode).toBe(201);
      const appId = (intRes.json() as { integration: { id: string } }).integration.id;

      webhookId = createUuidV7();
      webhookPlainSecret = `whsec_${crypto.randomBytes(24).toString('base64url')}`;
      await db
        .insertInto('webhook_subscription')
        .values({
          id: webhookId,
          workspace_id: wsId,
          integration_app_id: appId,
          url: 'https://hooks.example.com/yesson',
          description: 'Rotation test webhook',
          events: JSON.stringify(['page.created']),
          secret_encrypted: kr1.encrypt(webhookPlainSecret, 'webhook-secret'),
          secret_kid: 'k1',
          secret_prefix: webhookPlainSecret.slice(0, 12),
          is_active: true,
          created_by: ownerId,
        })
        .execute();

      // 4) Enroll & verify MFA TOTP under k1
      const enroll = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/totp/enroll',
        headers: { cookie: ownerCookie },
      });
      expect(enroll.statusCode).toBe(201);
      totpSecretPlain = (enroll.json() as { secret: string }).secret;

      const verifyInitial = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/totp/verify',
        headers: { cookie: ownerCookie },
        payload: { code: generateTotpCodeForSecret(totpSecretPlain, Date.now() - 30_000) },
      });
      expect(verifyInitial.statusCode).toBe(200);

      // Confirm initial metadata shows k1
      const ssoBefore = await db
        .selectFrom('sso_provider')
        .select(['oidc_client_secret_encrypted', 'oidc_client_secret_kid'])
        .where('id', '=', ssoK1Id)
        .executeTakeFirstOrThrow();
      expect(ssoBefore.oidc_client_secret_encrypted?.startsWith('k1:v1:')).toBe(true);
      expect(ssoBefore.oidc_client_secret_kid).toBe('k1');

      const rotationEnv: NodeJS.ProcessEnv = {
        NODE_ENV: 'test',
        DATABASE_URL,
        AUTH_SECRET: TEST_AUTH_SECRET,
        ENCRYPTION_KEYS: `k1:hex:${key1Hex},k2:hex:${key2Hex}`,
        ENCRYPTION_ACTIVE_KID: 'k2',
      };

      // Step A: Dry-run reports exact counts without modifying DB ciphertexts
      const dryRunRes = await runCli(
        ['security', 'rotate-keys', '--to-kid', 'k2', '--workspace', wsId, '--dry-run'],
        rotationEnv,
      );
      expect(dryRunRes.exitCode, dryRunRes.output).toBe(0);
      const dryJson = JSON.parse(dryRunRes.output) as {
        dry_run: boolean;
        target_kid: string;
        sso_providers: { rotated: number };
        webhook_subscriptions: { rotated: number };
        mfa_totp_factors: { rotated: number };
        total_failed: number;
      };
      expect(dryJson.dry_run).toBe(true);
      expect(dryJson.target_kid).toBe('k2');
      expect(dryJson.sso_providers.rotated).toBe(2);
      expect(dryJson.webhook_subscriptions.rotated).toBe(1);
      expect(dryJson.mfa_totp_factors.rotated).toBe(1);
      expect(dryJson.total_failed).toBe(0);

      // Confirm dry-run did not mutate DB
      const ssoStillK1 = await db
        .selectFrom('sso_provider')
        .select(['oidc_client_secret_encrypted'])
        .where('id', '=', ssoK1Id)
        .executeTakeFirstOrThrow();
      expect(ssoStillK1.oidc_client_secret_encrypted?.startsWith('k1:v1:')).toBe(true);

      // Step B: Live rotation re-encrypts all 4 secrets under k2 with zero downtime
      const liveRunRes = await runCli(
        ['security', 'rotate-keys', '--to-kid', 'k2', '--workspace', wsId],
        rotationEnv,
      );
      expect(liveRunRes.exitCode, liveRunRes.output).toBe(0);
      const liveJson = JSON.parse(liveRunRes.output) as {
        dry_run: boolean;
        target_kid: string;
        sso_providers: { rotated: number };
        webhook_subscriptions: { rotated: number };
        mfa_totp_factors: { rotated: number };
        total_failed: number;
      };
      expect(liveJson.dry_run).toBe(false);
      expect(liveJson.sso_providers.rotated).toBe(2);
      expect(liveJson.webhook_subscriptions.rotated).toBe(1);
      expect(liveJson.mfa_totp_factors.rotated).toBe(1);
      expect(liveJson.total_failed).toBe(0);

      // Step C: Idempotent second run skips all already-rotated records
      const secondRunRes = await runCli(
        ['security', 'rotate-keys', '--to-kid', 'k2', '--workspace', wsId],
        rotationEnv,
      );
      expect(secondRunRes.exitCode, secondRunRes.output).toBe(0);
      const secondJson = JSON.parse(secondRunRes.output) as {
        total_rotated: number;
        total_skipped: number;
      };
      expect(secondJson.total_rotated).toBe(0);
      expect(secondJson.total_skipped).toBe(4);

      // Step D: Retire k1 completely — keyring with ONLY k2 decrypts 100% of rotated secrets!
      const kr2Only = createCryptoKeyring({
        authSecret: TEST_AUTH_SECRET,
        encryptionKeys: { k2: Buffer.from(key2Hex, 'hex') },
        activeKid: 'k2',
      });

      const [ssoK1After, ssoLegacyAfter, webhookAfter, mfaAfter] = await Promise.all([
        db
          .selectFrom('sso_provider')
          .select(['oidc_client_secret_encrypted', 'oidc_client_secret_kid'])
          .where('id', '=', ssoK1Id)
          .executeTakeFirstOrThrow(),
        db
          .selectFrom('sso_provider')
          .select(['oidc_client_secret_encrypted', 'oidc_client_secret_kid'])
          .where('id', '=', ssoLegacyId)
          .executeTakeFirstOrThrow(),
        db
          .selectFrom('webhook_subscription')
          .select(['secret_encrypted', 'secret_kid'])
          .where('id', '=', webhookId)
          .executeTakeFirstOrThrow(),
        db
          .selectFrom('auth_totp_factor')
          .select(['secret_encrypted', 'secret_kid'])
          .where('user_id', '=', ownerId)
          .executeTakeFirstOrThrow(),
      ]);

      expect(ssoK1After.oidc_client_secret_encrypted?.startsWith('k2:v1:')).toBe(true);
      expect(ssoK1After.oidc_client_secret_kid).toBe('k2');
      expect(kr2Only.decrypt(ssoK1After.oidc_client_secret_encrypted!, 'sso-secret')).toBe(
        ssoK1SecretPlain,
      );

      expect(ssoLegacyAfter.oidc_client_secret_encrypted?.startsWith('k2:v1:')).toBe(true);
      expect(ssoLegacyAfter.oidc_client_secret_kid).toBe('k2');
      expect(kr2Only.decrypt(ssoLegacyAfter.oidc_client_secret_encrypted!, 'sso-secret')).toBe(
        ssoLegacySecretPlain,
      );

      expect(webhookAfter.secret_encrypted.startsWith('k2:v1:')).toBe(true);
      expect(webhookAfter.secret_kid).toBe('k2');
      expect(kr2Only.decrypt(webhookAfter.secret_encrypted, 'webhook-secret')).toBe(
        webhookPlainSecret,
      );

      expect(mfaAfter.secret_encrypted.startsWith('k2:v1:')).toBe(true);
      expect(mfaAfter.secret_kid).toBe('k2');
      expect(kr2Only.decrypt(mfaAfter.secret_encrypted, 'mfa-totp-secret')).toBe(totpSecretPlain);

      // Verify MfaService backed ONLY by kr2Only still validates live TOTP codes seamlessly
      const mfaServiceK2 = new MfaService(db, kr2Only, {
        rpId: 'localhost',
        rpName: 'Yesson',
        expectedOrigins: ['http://localhost:3001'],
      });
      const stepUp = await mfaServiceK2.verifyTotp(
        ownerId,
        generateTotpCodeForSecret(totpSecretPlain, Date.now() + 30_000),
        undefined,
        Date.now() + 30_000,
      );
      expect(stepUp.verified).toBe(true);

      // Verify rotation audit event exists and hash chain is valid
      const verifyAuditRes = await app.inject({
        method: 'GET',
        url: `/api/workspaces/${wsId}/audit/verify`,
        headers: { cookie: ownerCookie },
      });
      expect(verifyAuditRes.statusCode).toBe(200);
      expect(AuditChainVerificationResponseSchema.parse(verifyAuditRes.json()).valid).toBe(true);

      const auditListRes = await app.inject({
        method: 'GET',
        url: `/api/workspaces/${wsId}/audit-log?event_type=security.keys_rotated`,
        headers: { cookie: ownerCookie },
      });
      expect(auditListRes.statusCode).toBe(200);
      const rotAuditBody = auditListRes.json() as { results: Array<{ event_type: string }> };
      expect(rotAuditBody.results.length).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify(rotAuditBody)).not.toContain(key1Hex);
      expect(JSON.stringify(rotAuditBody)).not.toContain(key2Hex);
      expect(JSON.stringify(rotAuditBody)).not.toContain(ssoK1SecretPlain);
      expect(JSON.stringify(rotAuditBody)).not.toContain(webhookPlainSecret);
      expect(JSON.stringify(rotAuditBody)).not.toContain(totpSecretPlain);
    } finally {
      await app.close();
    }
  });
});
