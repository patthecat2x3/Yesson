import crypto from 'node:crypto';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createUuidV7 } from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { LEGACY_DEV_AUTH_SECRET, loadConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import { generateTotpCodeForSecret } from './modules/identity/mfa-service.js';
import { IdentityService } from './modules/identity/service.js';
import { PermissionsService } from './modules/permissions/service.js';
import { SecurityPolicyService } from './modules/security/policy-service.js';
import { authenticateHocuspocusRoom } from './realtime/hocuspocus.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const TEST_AUTH_SECRET = 'yesson-pm13-02-security-test-secret-minimum-32-bytes-len';

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  const cookies = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader ?? ''];
  return cookies
    .map((c) => c.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ');
}

/**
 * Minimal deterministic CBOR encoder sufficient to construct genuine WebAuthn
 * `none`-format attestation objects and COSE EC2 (ES256 / P-256) public keys
 * for end-to-end cryptographic verification against `@simplewebauthn/server`.
 */
function cborEncodeUint(majorType: number, value: number): Buffer {
  const prefix = majorType << 5;
  if (value < 24) return Buffer.from([prefix | value]);
  if (value < 0x100) return Buffer.from([prefix | 24, value]);
  if (value < 0x10000) {
    const b = Buffer.alloc(3);
    b[0] = prefix | 25;
    b.writeUInt16BE(value, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = prefix | 26;
  b.writeUInt32BE(value, 1);
  return b;
}

function cborEncodeInt(value: number): Buffer {
  if (value >= 0) return cborEncodeUint(0, value);
  return cborEncodeUint(1, -1 - value);
}

function cborEncodeBytes(bytes: Buffer): Buffer {
  return Buffer.concat([cborEncodeUint(2, bytes.length), bytes]);
}

function cborEncodeText(str: string): Buffer {
  const bytes = Buffer.from(str, 'utf8');
  return Buffer.concat([cborEncodeUint(3, bytes.length), bytes]);
}

function cborEncodeMap(entries: Array<[Buffer, Buffer]>): Buffer {
  return Buffer.concat([cborEncodeUint(5, entries.length), ...entries.flat()]);
}

function buildTestEs256PasskeyFixture(rpId: string, origin: string) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  const xBytes = Buffer.from(jwk.x, 'base64url');
  const yBytes = Buffer.from(jwk.y, 'base64url');
  const credentialIdBytes = crypto.randomBytes(32);
  const credentialId = credentialIdBytes.toString('base64url');

  // COSE_Key (EC2, ES256 = -7, P-256 = 1)
  const cosePublicKey = cborEncodeMap([
    [cborEncodeInt(1), cborEncodeInt(2)], // kty: EC2
    [cborEncodeInt(3), cborEncodeInt(-7)], // alg: ES256
    [cborEncodeInt(-1), cborEncodeInt(1)], // crv: P-256
    [cborEncodeInt(-2), cborEncodeBytes(xBytes)],
    [cborEncodeInt(-3), cborEncodeBytes(yBytes)],
  ]);

  const rpIdHash = crypto.createHash('sha256').update(rpId, 'utf8').digest();

  const buildRegistrationResponse = (challenge: string) => {
    const flags = Buffer.from([0x45]); // UP (0x01) | UV (0x04) | AT (0x40)
    const signCount = Buffer.alloc(4);
    signCount.writeUInt32BE(0, 0);
    const aaguid = Buffer.alloc(16, 0);
    const credIdLen = Buffer.alloc(2);
    credIdLen.writeUInt16BE(credentialIdBytes.length, 0);

    const authData = Buffer.concat([
      rpIdHash,
      flags,
      signCount,
      aaguid,
      credIdLen,
      credentialIdBytes,
      cosePublicKey,
    ]);

    const attestationObject = cborEncodeMap([
      [cborEncodeText('fmt'), cborEncodeText('none')],
      [cborEncodeText('attStmt'), cborEncodeMap([])],
      [cborEncodeText('authData'), cborEncodeBytes(authData)],
    ]);

    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: 'webauthn.create',
        challenge,
        origin,
        crossOrigin: false,
      }),
      'utf8',
    );

    return {
      id: credentialId,
      rawId: credentialId,
      type: 'public-key',
      response: {
        clientDataJSON: clientDataJSON.toString('base64url'),
        attestationObject: attestationObject.toString('base64url'),
        transports: ['internal'],
      },
      clientExtensionResults: {},
    };
  };

  const buildAuthenticationResponse = (challenge: string, nextCounter: number) => {
    const flags = Buffer.from([0x05]); // UP (0x01) | UV (0x04)
    const signCount = Buffer.alloc(4);
    signCount.writeUInt32BE(nextCounter, 0);
    const authenticatorData = Buffer.concat([rpIdHash, flags, signCount]);

    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: 'webauthn.get',
        challenge,
        origin,
        crossOrigin: false,
      }),
      'utf8',
    );
    const clientDataHash = crypto.createHash('sha256').update(clientDataJSON).digest();
    const signedPayload = Buffer.concat([authenticatorData, clientDataHash]);
    const signature = crypto.sign('sha256', signedPayload, privateKey);

    return {
      id: credentialId,
      rawId: credentialId,
      type: 'public-key',
      response: {
        clientDataJSON: clientDataJSON.toString('base64url'),
        authenticatorData: authenticatorData.toString('base64url'),
        signature: signature.toString('base64url'),
      },
      clientExtensionResults: {},
    };
  };

  return {
    credentialId,
    buildRegistrationResponse,
    buildAuthenticationResponse,
  };
}

describe('P-M13-02 — Fail-Closed Defaults, Cookie/Origin Hardening, MFA (TOTP + Passkeys) & Session Controls', () => {
  let db: Kysely<Database>;
  let app: FastifyInstance;
  let devNonStrictApp: FastifyInstance;
  let tmpDataDir: string;
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];

  async function signUp(tag: string) {
    const email = `pm13-02-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@yesson.test`;
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, password: 'StrongPassword123!', name: `User ${tag}` },
    });
    expect(res.statusCode, res.body).toBe(201);
    const body = res.json() as {
      user: { id: string; email: string };
      session: { id: string };
    };
    createdUserIds.push(body.user.id);
    return {
      userId: body.user.id,
      email: body.user.email,
      sessionId: body.session.id,
      cookie: extractCookieHeader(res.headers['set-cookie']),
    };
  }

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    tmpDataDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-pm13-02-'));

    app = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'http://localhost:3001',
        webauthnRpId: 'localhost',
        webauthnRpName: 'Yesson',
        requireAuth: true,
        sessionIdleTtlSeconds: 3600,
        sessionAbsoluteTtlSeconds: 86400,
        enableHocuspocus: false,
        enablePgBoss: false,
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
    await app.ready();

    // Non-test (`development`) server with requireAuth=false MUST STILL reject actor spoofing
    devNonStrictApp = await buildServer({
      config: {
        nodeEnv: 'development',
        databaseUrl: DATABASE_URL,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'http://localhost:3001',
        requireAuth: false,
        enableHocuspocus: false,
        enablePgBoss: false,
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
    await devNonStrictApp.ready();
  });

  afterAll(async () => {
    await app?.close();
    await devNonStrictApp?.close();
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
    await rm(tmpDataDir, { recursive: true, force: true }).catch(() => {});
  });

  it('1. Fails closed on startup in config.ts for missing, short, or legacy AUTH_SECRET and defaults REQUIRE_AUTH=true', () => {
    // Missing AUTH_SECRET in production -> throws
    expect(() => loadConfig({ NODE_ENV: 'production', HOST: '0.0.0.0' })).toThrow(
      /AUTH_SECRET is required/i,
    );

    // Missing AUTH_SECRET in development on 0.0.0.0 -> throws
    expect(() => loadConfig({ NODE_ENV: 'development', HOST: '0.0.0.0' })).toThrow(
      /AUTH_SECRET is required/i,
    );

    // Short AUTH_SECRET (< 32 bytes) -> throws even in test
    expect(() => loadConfig({ NODE_ENV: 'test', AUTH_SECRET: 'too-short-secret' })).toThrow(
      /at least 32 bytes/i,
    );

    // Legacy dev placeholder literal -> throws outside NODE_ENV=test
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        HOST: '127.0.0.1',
        AUTH_SECRET: LEGACY_DEV_AUTH_SECRET,
      }),
    ).toThrow(/legacy development placeholder/i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        AUTH_SECRET: LEGACY_DEV_AUTH_SECRET,
      }),
    ).toThrow(/legacy development placeholder/i);

    // REQUIRE_AUTH defaults to true, and REQUIRE_AUTH=false is forbidden in production
    const prodCfg = loadConfig({
      NODE_ENV: 'production',
      AUTH_SECRET: TEST_AUTH_SECRET,
    });
    expect(prodCfg.requireAuth).toBe(true);
    expect(prodCfg.allowActorSpoofing).toBe(false);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        AUTH_SECRET: TEST_AUTH_SECRET,
        REQUIRE_AUTH: 'false',
      }),
    ).toThrow(/REQUIRE_AUTH=false is forbidden/i);

    // Local-only mode auto-generates and persists a high-entropy secret file
    const localCfg1 = loadConfig({
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      YESSON_LOCAL_ONLY: 'true',
      YESSON_DATA_DIR: tmpDataDir,
    });
    expect(localCfg1.requireAuth).toBe(true);
    expect(localCfg1.allowActorSpoofing).toBe(false);
    expect(Buffer.byteLength(localCfg1.authSecret, 'utf8')).toBeGreaterThanOrEqual(32);
    expect(localCfg1.authSecret).not.toBe(LEGACY_DEV_AUTH_SECRET);
    expect(fs.existsSync(path.join(tmpDataDir, '.auth-secret'))).toBe(true);

    // Subsequent startup reuses the persisted secret
    const localCfg2 = loadConfig({
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      YESSON_LOCAL_ONLY: 'true',
      YESSON_DATA_DIR: tmpDataDir,
    });
    expect(localCfg2.authSecret).toBe(localCfg1.authSecret);
  });

  it('2. Blocks x-actor-id header, body actor_id, and WS actor: token spoofing outside NODE_ENV=test', async () => {
    const owner = await signUp('spoof-owner');

    const wsRes = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: owner.cookie },
      payload: { name: 'Spoof Guard WS', slug: `spoof-ws-${createUuidV7().slice(-8)}` },
    });
    expect(wsRes.statusCode, wsRes.body).toBe(201);
    const workspaceId = (wsRes.json() as { id: string }).id;
    createdWorkspaceIds.push(workspaceId);

    const pageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: workspaceId, title: 'Owner Private Page' },
    });
    expect(pageRes.statusCode, pageRes.body).toBe(201);
    const pageId = (pageRes.json() as { id: string }).id;

    // On `devNonStrictApp` (NODE_ENV=development, requireAuth=false), spoofing `x-actor-id`
    // or query/body `actor_id` as owner MUST NOT grant access to a membered workspace's page
    // (zero-leak ACL returns 404 while a genuine session cookie returns 200).
    const spoofHeaderRes = await devNonStrictApp.inject({
      method: 'GET',
      url: `/internal/pages/${pageId}?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': owner.userId },
    });
    expect(spoofHeaderRes.statusCode).toBe(404);

    const spoofQueryRes = await devNonStrictApp.inject({
      method: 'GET',
      url: `/internal/pages/${pageId}?workspace_id=${workspaceId}&actor_id=${owner.userId}`,
    });
    expect(spoofQueryRes.statusCode).toBe(404);

    const genuineSessionRes = await devNonStrictApp.inject({
      method: 'GET',
      url: `/internal/pages/${pageId}?workspace_id=${workspaceId}`,
      headers: { cookie: owner.cookie },
    });
    expect(genuineSessionRes.statusCode).toBe(200);

    // WS `actor:` token is rejected when allowActorSpoofing=false
    const securityPolicyService = new SecurityPolicyService(db);
    const identityService = new IdentityService(db, securityPolicyService);
    const permissionsService = new PermissionsService(db, identityService, securityPolicyService);
    const authAdapter = new BetterAuthAdapter({
      db,
      secret: TEST_AUTH_SECRET,
      baseUrl: 'http://localhost:3001',
      nodeEnv: 'development',
    });

    await expect(
      authenticateHocuspocusRoom(
        permissionsService,
        authAdapter,
        {
          documentName: `page:${workspaceId}:${pageId}`,
          token: `actor:${owner.userId}`,
          requestHeaders: {},
          connection: { readOnly: false } as never,
        },
        { db, requireAuth: false, allowActorSpoofing: false },
      ),
    ).rejects.toThrow(/Unauthorized/i);
  });

  it('3. Hardens BetterAuthAdapter cookies (Secure + __Secure- on https://) and strips localhost:5173 from trustedOrigins in production', async () => {
    const user = await signUp('https-cookie');

    const prodHttpsAdapter = new BetterAuthAdapter({
      db,
      secret: TEST_AUTH_SECRET,
      baseUrl: 'https://yesson.example.com',
      nodeEnv: 'production',
    });

    expect(prodHttpsAdapter.useSecureCookies).toBe(true);
    expect(prodHttpsAdapter.trustedOrigins).toContain('https://yesson.example.com');
    expect(prodHttpsAdapter.trustedOrigins).not.toContain('http://localhost:5173');
    expect(prodHttpsAdapter.trustedOrigins).not.toContain('http://127.0.0.1:5173');

    const created = await prodHttpsAdapter.createSessionForUser(user.userId, {
      ipAddress: '203.0.113.10',
      userAgent: 'YessonTest/1.0',
    });
    expect(created.setCookieHeaders).toHaveLength(1);
    const cookieHeader = created.setCookieHeaders[0]!;
    expect(cookieHeader).toContain('__Secure-better-auth.session_token=');
    expect(cookieHeader).toContain('; HttpOnly');
    expect(cookieHeader).toContain('; Secure');

    // Clean up created HTTPS session
    await db.deleteFrom('auth_session').where('id', '=', created.session.id).execute();

    // Dev HTTP adapter keeps dev Vite origins and omits Secure flag
    const devHttpAdapter = new BetterAuthAdapter({
      db,
      secret: TEST_AUTH_SECRET,
      baseUrl: 'http://localhost:3001',
      nodeEnv: 'development',
    });
    expect(devHttpAdapter.useSecureCookies).toBe(false);
    expect(devHttpAdapter.trustedOrigins).toContain('http://localhost:5173');
    const devSession = await devHttpAdapter.createSessionForUser(user.userId);
    expect(devSession.setCookieHeaders[0]).toContain('better-auth.session_token=');
    expect(devSession.setCookieHeaders[0]).not.toContain('; Secure');
    await db.deleteFrom('auth_session').where('id', '=', devSession.session.id).execute();
  });

  it('4. Enforces RFC 6238 TOTP enrollment, replay guard, single-use hashed recovery codes, regeneration & disable', async () => {
    const user = await signUp('totp-user');

    // Initial MFA status
    const status0 = await app.inject({
      method: 'GET',
      url: '/api/auth/mfa/status',
      headers: { cookie: user.cookie },
    });
    expect(status0.statusCode).toBe(200);
    expect(status0.json()).toMatchObject({
      totp_enabled: false,
      totp_pending: false,
      passkey_count: 0,
      recovery_codes_remaining: 0,
      mfa_enrolled: false,
      session_mfa_verified: false,
    });

    // Enroll TOTP
    const enrollRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/totp/enroll',
      headers: { cookie: user.cookie },
    });
    expect(enrollRes.statusCode, enrollRes.body).toBe(201);
    const enrolled = enrollRes.json() as {
      factor_id: string;
      secret: string;
      otpauth_uri: string;
    };
    expect(enrolled.otpauth_uri).toContain('otpauth://totp/');
    expect(enrolled.otpauth_uri).toContain(`secret=${enrolled.secret}`);

    // Confirm secret is encrypted via unified keyring (`default:v1:...`), never stored plaintext
    const factorRow = await db
      .selectFrom('auth_totp_factor')
      .selectAll()
      .where('user_id', '=', user.userId)
      .executeTakeFirstOrThrow();
    expect(factorRow.secret_encrypted).not.toContain(enrolled.secret);
    expect(factorRow.secret_encrypted.split(':')).toHaveLength(5);

    // Invalid TOTP code fails with 401
    const badVerify = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/totp/verify',
      headers: { cookie: user.cookie },
      payload: { code: '000000' },
    });
    expect(badVerify.statusCode).toBe(401);

    // Valid TOTP code enables factor, returns 10 recovery codes, stamps session mfa_verified_at
    const currentCode = generateTotpCodeForSecret(enrolled.secret);
    const verifyRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/totp/verify',
      headers: { cookie: user.cookie },
      payload: { code: currentCode },
    });
    expect(verifyRes.statusCode, verifyRes.body).toBe(200);
    const verified = verifyRes.json() as {
      verified: true;
      enabled: true;
      mfa_verified_at: string;
      recovery_codes: string[];
    };
    expect(verified.recovery_codes).toHaveLength(10);

    // Replay of the exact same TOTP code in the same 30s window MUST fail (401)
    const replayRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/totp/verify',
      headers: { cookie: user.cookie },
      payload: { code: currentCode },
    });
    expect(replayRes.statusCode).toBe(401);

    // Confirm recovery codes are salted scrypt hashes in Postgres (never plaintext)
    const codeRows = await db
      .selectFrom('auth_recovery_code')
      .selectAll()
      .where('user_id', '=', user.userId)
      .execute();
    expect(codeRows).toHaveLength(10);
    for (const row of codeRows) {
      expect(row.code_hash.startsWith('scrypt:')).toBe(true);
      expect(verified.recovery_codes).not.toContain(row.code_hash);
    }

    // Consume first recovery code once -> succeeds; second attempt -> 401
    const firstRecovery = verified.recovery_codes[0]!;
    const rcVerify1 = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/recovery-codes/verify',
      headers: { cookie: user.cookie },
      payload: { code: firstRecovery },
    });
    expect(rcVerify1.statusCode, rcVerify1.body).toBe(200);
    expect(
      (rcVerify1.json() as { recovery_codes_remaining: number }).recovery_codes_remaining,
    ).toBe(9);

    const rcVerifyReplay = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/recovery-codes/verify',
      headers: { cookie: user.cookie },
      payload: { code: firstRecovery },
    });
    expect(rcVerifyReplay.statusCode).toBe(401);

    // Regenerate recovery codes using +30s step (allowed by ±1 skew window and > last_used_step)
    const nextStepCode = generateTotpCodeForSecret(enrolled.secret, Date.now() + 30_000);
    const regenRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/recovery-codes/regenerate',
      headers: { cookie: user.cookie },
      payload: { code: nextStepCode },
    });
    expect(regenRes.statusCode, regenRes.body).toBe(200);
    const newCodes = (regenRes.json() as { recovery_codes: string[] }).recovery_codes;
    expect(newCodes).toHaveLength(10);

    // Old unused recovery code is now invalidated
    const oldCodeAfterRegen = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/recovery-codes/verify',
      headers: { cookie: user.cookie },
      payload: { code: verified.recovery_codes[1]! },
    });
    expect(oldCodeAfterRegen.statusCode).toBe(401);

    // Disable TOTP using one of the new recovery codes
    const disableRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/totp/disable',
      headers: { cookie: user.cookie },
      payload: { code: newCodes[0]! },
    });
    expect(disableRes.statusCode, disableRes.body).toBe(200);
    expect(disableRes.json()).toEqual({ disabled: true });

    const statusAfterDisable = await app.inject({
      method: 'GET',
      url: '/api/auth/mfa/status',
      headers: { cookie: user.cookie },
    });
    expect(statusAfterDisable.json()).toMatchObject({
      totp_enabled: false,
      recovery_codes_remaining: 0,
    });
  });

  it('5. Completes real ES256 WebAuthn/Passkeys registration, assertion, challenge single-use & cross-user delete isolation', async () => {
    const alice = await signUp('passkey-alice');
    const bob = await signUp('passkey-bob');
    const fixture = buildTestEs256PasskeyFixture('localhost', 'http://localhost:3001');

    // 1. Start registration
    const regOptsRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/passkeys/register/options',
      headers: { cookie: alice.cookie },
    });
    expect(regOptsRes.statusCode, regOptsRes.body).toBe(200);
    const regOpts = regOptsRes.json() as {
      challenge_id: string;
      options: { challenge: string; rp: { id: string } };
    };
    expect(regOpts.options.rp.id).toBe('localhost');

    // 2. Verify real ES256 attestation
    const regPayload = fixture.buildRegistrationResponse(regOpts.options.challenge);
    const regVerifyRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/passkeys/register/verify',
      headers: { cookie: alice.cookie },
      payload: {
        challenge_id: regOpts.challenge_id,
        label: 'Alice MacBook Touch ID',
        response: regPayload,
      },
    });
    expect(regVerifyRes.statusCode, regVerifyRes.body).toBe(201);
    const savedPasskey = regVerifyRes.json() as {
      id: string;
      credential_id: string;
      label: string;
    };
    expect(savedPasskey.credential_id).toBe(fixture.credentialId);
    expect(savedPasskey.label).toBe('Alice MacBook Touch ID');

    // Replaying the same registration challenge_id fails (single-use)
    const replayRegRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/passkeys/register/verify',
      headers: { cookie: alice.cookie },
      payload: {
        challenge_id: regOpts.challenge_id,
        label: 'Replay',
        response: regPayload,
      },
    });
    expect(replayRegRes.statusCode).toBe(400);

    // 3. List passkeys
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/auth/mfa/passkeys',
      headers: { cookie: alice.cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listed = listRes.json() as { results: Array<Record<string, unknown>> };
    expect(listed.results).toHaveLength(1);
    expect(listed.results[0]).not.toHaveProperty('public_key');

    // 4. Authenticate with real ES256 assertion
    const authOptsRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/passkeys/authenticate/options',
      headers: { cookie: alice.cookie },
    });
    expect(authOptsRes.statusCode, authOptsRes.body).toBe(200);
    const authOpts = authOptsRes.json() as {
      challenge_id: string;
      options: { challenge: string };
    };

    const authVerifyRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/passkeys/authenticate/verify',
      headers: { cookie: alice.cookie },
      payload: {
        challenge_id: authOpts.challenge_id,
        response: fixture.buildAuthenticationResponse(authOpts.options.challenge, 1),
      },
    });
    expect(authVerifyRes.statusCode, authVerifyRes.body).toBe(200);
    expect(authVerifyRes.json()).toMatchObject({
      verified: true,
      credential_id: fixture.credentialId,
    });

    // Verify counter incremented to 1 in Postgres
    const credRow = await db
      .selectFrom('auth_webauthn_credential')
      .select(['counter', 'last_used_at'])
      .where('id', '=', savedPasskey.id)
      .executeTakeFirstOrThrow();
    expect(Number(credRow.counter)).toBe(1);
    expect(credRow.last_used_at).not.toBeNull();

    // 5. Cross-user delete isolation (Bob cannot delete Alice's passkey)
    const bobDeleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/auth/mfa/passkeys/${savedPasskey.id}`,
      headers: { cookie: bob.cookie },
    });
    expect(bobDeleteRes.statusCode).toBe(404);

    // 6. Owner delete succeeds
    const aliceDeleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/auth/mfa/passkeys/${savedPasskey.id}`,
      headers: { cookie: alice.cookie },
    });
    expect(aliceDeleteRes.statusCode).toBe(200);
    expect(aliceDeleteRes.json()).toEqual({ deleted: true, id: savedPasskey.id });
  });

  it('6. Enforces session idle/absolute TTLs, session listing/revocation, cross-user isolation, and /api/auth/* auth guard', async () => {
    const alice = await signUp('sess-alice');
    const bob = await signUp('sess-bob');

    // Sign in twice more as Alice so she has 3 active sessions
    const signIn2 = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email: alice.email, password: 'StrongPassword123!' },
    });
    expect(signIn2.statusCode).toBe(200);
    const session2Id = (signIn2.json() as { session: { id: string } }).session.id;
    const session2Cookie = extractCookieHeader(signIn2.headers['set-cookie']);

    const signIn3 = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email: alice.email, password: 'StrongPassword123!' },
    });
    expect(signIn3.statusCode).toBe(200);
    const session3Cookie = extractCookieHeader(signIn3.headers['set-cookie']);

    // Unauthenticated access to session/MFA management routes MUST return 401 (no /api/auth/ bypass)
    for (const [method, url] of [
      ['GET', '/api/auth/sessions'],
      ['POST', `/api/auth/sessions/${session2Id}/revoke`],
      ['POST', '/api/auth/sessions/revoke-all'],
      ['GET', '/api/auth/mfa/status'],
      ['POST', '/api/auth/mfa/totp/enroll'],
      ['GET', '/api/auth/mfa/passkeys'],
    ] as const) {
      const unauth = await app.inject({ method, url });
      expect(unauth.statusCode, `Expected 401 on ${method} ${url}`).toBe(401);
    }

    // List sessions for Alice -> 3 active sessions, is_current true only on session 1, never leaks `token`
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { cookie: alice.cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as {
      results: Array<{ id: string; is_current: boolean; token?: unknown }>;
    };
    expect(listBody.results).toHaveLength(3);
    expect(listBody.results.filter((s) => s.is_current).map((s) => s.id)).toEqual([
      alice.sessionId,
    ]);
    for (const s of listBody.results) {
      expect(s).not.toHaveProperty('token');
    }

    // Cross-user revocation fails with 404 (Bob's session untouched)
    const crossRevoke = await app.inject({
      method: 'POST',
      url: `/api/auth/sessions/${bob.sessionId}/revoke`,
      headers: { cookie: alice.cookie },
    });
    expect(crossRevoke.statusCode).toBe(404);
    const bobStillValid = await app.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { cookie: bob.cookie },
    });
    expect(bobStillValid.statusCode).toBe(200);

    // Revoke session 2 -> session 2 immediately rejected with 401
    const revoke2 = await app.inject({
      method: 'POST',
      url: `/api/auth/sessions/${session2Id}/revoke`,
      headers: { cookie: alice.cookie },
    });
    expect(revoke2.statusCode).toBe(200);
    const s2AfterRevoke = await app.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { cookie: session2Cookie },
    });
    expect(s2AfterRevoke.statusCode).toBe(401);

    // Revoke-all with except_current=true revokes session 3 while preserving session 1
    const revokeAll = await app.inject({
      method: 'POST',
      url: '/api/auth/sessions/revoke-all',
      headers: { cookie: alice.cookie },
      payload: { except_current: true },
    });
    expect(revokeAll.statusCode).toBe(200);
    expect(revokeAll.json()).toEqual({ revoked_count: 1, except_current: true });

    const s3AfterRevokeAll = await app.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { cookie: session3Cookie },
    });
    expect(s3AfterRevokeAll.statusCode).toBe(401);

    const s1StillActive = await app.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { cookie: alice.cookie },
    });
    expect(s1StillActive.statusCode).toBe(200);

    // Idle TTL expiration: backdate last_activity_at past 3600s -> rejected with 401 and deleted
    const idleSignIn = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email: alice.email, password: 'StrongPassword123!' },
    });
    const idleSessionId = (idleSignIn.json() as { session: { id: string } }).session.id;
    const idleCookie = extractCookieHeader(idleSignIn.headers['set-cookie']);

    await db
      .updateTable('auth_session')
      .set({ last_activity_at: new Date(Date.now() - 4000 * 1000) })
      .where('id', '=', idleSessionId)
      .execute();

    const idleCheck = await app.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { cookie: idleCookie },
    });
    expect(idleCheck.statusCode).toBe(401);
    const idleDeleted = await db
      .selectFrom('auth_session')
      .select('id')
      .where('id', '=', idleSessionId)
      .executeTakeFirst();
    expect(idleDeleted).toBeUndefined();

    // Absolute TTL expiration: backdate absolute_expires_at into the past -> rejected with 401 and deleted
    const absSignIn = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email: alice.email, password: 'StrongPassword123!' },
    });
    const absSessionId = (absSignIn.json() as { session: { id: string } }).session.id;
    const absCookie = extractCookieHeader(absSignIn.headers['set-cookie']);

    await db
      .updateTable('auth_session')
      .set({ absolute_expires_at: new Date(Date.now() - 60_000) })
      .where('id', '=', absSessionId)
      .execute();

    const absCheck = await app.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { cookie: absCookie },
    });
    expect(absCheck.statusCode).toBe(401);
    const absDeleted = await db
      .selectFrom('auth_session')
      .select('id')
      .where('id', '=', absSessionId)
      .executeTakeFirst();
    expect(absDeleted).toBeUndefined();

    // OpenAPI contract includes new session & MFA routes
    const openapiRes = await app.inject({ method: 'GET', url: '/openapi.json' });
    expect(openapiRes.statusCode).toBe(200);
    const paths = (openapiRes.json() as { paths: Record<string, unknown> }).paths;
    expect(paths['/api/auth/sessions']).toBeDefined();
    expect(paths['/api/auth/sessions/{id}/revoke']).toBeDefined();
    expect(paths['/api/auth/sessions/revoke-all']).toBeDefined();
    expect(paths['/api/auth/mfa/totp/enroll']).toBeDefined();
    expect(paths['/api/auth/mfa/passkeys/register/verify']).toBeDefined();
  });
});
