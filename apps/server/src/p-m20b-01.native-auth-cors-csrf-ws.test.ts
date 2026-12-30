import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  AuthSessionResponseSchema,
  TotpEnrollResponseSchema,
  TotpVerifyResponseSchema,
  WorkspaceSchema,
  createUuidV7,
  formatPageRoomName,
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
import { BetterAuthAdapter, NATIVE_TAURI_ORIGINS } from './modules/identity/auth-adapter.js';
import { IdentityService } from './modules/identity/service.js';
import { generateTotpCodeForSecret } from './modules/identity/mfa-service.js';
import { PermissionsService } from './modules/permissions/service.js';
import {
  CSRF_COOKIE_NAME,
  parseCookieHeader,
  resolveCorsAllowedOrigins,
} from './modules/security/http-hardening.js';
import { SecurityPolicyService } from './modules/security/policy-service.js';
import { authenticateHocuspocusRoom } from './realtime/hocuspocus.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const TEST_AUTH_SECRET = 'yesson-pm20b-01-native-bearer-test-secret-minimum-32-bytes';
const WEB_ORIGIN = 'https://notes.yesson.test';
const NATIVE_ORIGIN = 'http://tauri.localhost';
const EVIL_ORIGIN = 'https://evil.attacker.test';

function extractCookieHeader(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  return list
    .map((c) => c.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ');
}

describe('P-M20B-01: ALLOW_NATIVE_CLIENTS CORS, Sec-Fetch-Site Native/Bearer Auth & Hocuspocus Bearer', () => {
  let db: Kysely<Database>;
  let app: FastifyInstance;
  let lockedApp: FastifyInstance;
  let tmpBlobDir: string;
  let authAdapter: BetterAuthAdapter;
  let permissionsService: PermissionsService;

  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    tmpBlobDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-pm20b01-blobs-'));
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: tmpBlobDir });

    const securityPolicyService = new SecurityPolicyService(db);
    const identityService = new IdentityService(db, securityPolicyService);
    permissionsService = new PermissionsService(db, identityService, securityPolicyService);
    authAdapter = new BetterAuthAdapter({
      db,
      secret: TEST_AUTH_SECRET,
      baseUrl: WEB_ORIGIN,
      nodeEnv: 'test',
      allowNativeClients: true,
    });

    app = await buildServer({
      config: {
        nodeEnv: 'test',
        version: '2.1.0-test',
        databaseUrl: DATABASE_URL,
        storageDriver: 'local-fs',
        blobStoreLocalDir: tmpBlobDir,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: WEB_ORIGIN,
        corsAllowedOrigins: [WEB_ORIGIN],
        allowNativeClients: true,
        csrfRequireDoubleSubmit: true,
        requireAuth: true,
      },
      blobStore,
    });

    lockedApp = await buildServer({
      config: {
        nodeEnv: 'test',
        version: '2.1.0-locked',
        databaseUrl: DATABASE_URL,
        storageDriver: 'local-fs',
        blobStoreLocalDir: tmpBlobDir,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: WEB_ORIGIN,
        corsAllowedOrigins: [WEB_ORIGIN],
        allowNativeClients: false,
        csrfRequireDoubleSubmit: true,
        requireAuth: true,
      },
      blobStore,
    });
  });

  afterAll(async () => {
    for (const wsId of createdWorkspaceIds) {
      await db.deleteFrom('workspace').where('id', '=', wsId).execute();
    }
    for (const userId of createdUserIds) {
      await db.deleteFrom('user').where('id', '=', userId).execute();
    }
    await app.close();
    await lockedApp.close();
    await db.destroy();
    await rm(tmpBlobDir, { recursive: true, force: true });
  });

  it('1. Parses ALLOW_NATIVE_CLIENTS (default true, false for lockdown) and merges AUTH_BASE_URL + Tauri origins in resolveCorsAllowedOrigins', () => {
    const defaultCfg = loadConfig({ NODE_ENV: 'test' });
    expect(defaultCfg.allowNativeClients).toBe(true);

    const lockedCfg = loadConfig({ NODE_ENV: 'test', ALLOW_NATIVE_CLIENTS: 'false' });
    expect(lockedCfg.allowNativeClients).toBe(false);

    const merged = resolveCorsAllowedOrigins({
      configuredOrigins: ['https://extra.yesson.test'],
      authBaseUrl: WEB_ORIGIN,
      nodeEnv: 'production',
      allowNativeClients: true,
    });
    expect(merged).toContain('https://extra.yesson.test');
    expect(merged).toContain(WEB_ORIGIN);
    for (const nativeOrigin of NATIVE_TAURI_ORIGINS) {
      expect(merged).toContain(nativeOrigin);
    }

    const lockdown = resolveCorsAllowedOrigins({
      configuredOrigins: ['https://extra.yesson.test'],
      authBaseUrl: WEB_ORIGIN,
      nodeEnv: 'production',
      allowNativeClients: false,
    });
    expect(lockdown).toContain('https://extra.yesson.test');
    expect(lockdown).toContain(WEB_ORIGIN);
    for (const nativeOrigin of NATIVE_TAURI_ORIGINS) {
      expect(lockdown).not.toContain(nativeOrigin);
    }
  });

  it('2. Issues Bearer token strictly to allowlisted native Tauri origins, allows cross-site native login/Bearer mutations, and rejects cross-site browsers/cookies with 403', async () => {
    const nativeEmail = `pm20b-native-${createUuidV7().slice(-8)}@yesson.test`;
    const browserEmail = `pm20b-browser-${createUuidV7().slice(-8)}@yesson.test`;
    const password = 'StrongPassword123!';

    // 2a. Browser origin sign-up receives session cookie but NO raw Bearer token in JSON
    const browserSignUp = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: {
        origin: WEB_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
      payload: { email: browserEmail, password, name: 'Browser User' },
    });
    expect(browserSignUp.statusCode).toBe(201);
    const browserBody = AuthSessionResponseSchema.parse(browserSignUp.json());
    createdUserIds.push(browserBody.user.id);
    expect(browserBody.token).toBeUndefined();

    // 2b. Native Tauri origin sign-up succeeds even with Sec-Fetch-Site: cross-site and returns Bearer token
    const nativeSignUp = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: {
        origin: NATIVE_ORIGIN,
        'sec-fetch-site': 'cross-site',
      },
      payload: { email: nativeEmail, password, name: 'Native Desktop User' },
    });
    expect(nativeSignUp.statusCode).toBe(201);
    expect(nativeSignUp.headers['access-control-allow-origin']).toBe(NATIVE_ORIGIN);
    const nativeBody = AuthSessionResponseSchema.parse(nativeSignUp.json());
    createdUserIds.push(nativeBody.user.id);
    expect(typeof nativeBody.token).toBe('string');
    expect(nativeBody.token!.length).toBeGreaterThan(20);

    // 2c. Native sign-in also returns Bearer token under Sec-Fetch-Site: cross-site
    const nativeSignIn = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: {
        origin: NATIVE_ORIGIN,
        'sec-fetch-site': 'cross-site',
      },
      payload: { email: nativeEmail, password },
    });
    expect(nativeSignIn.statusCode).toBe(200);
    const signedIn = AuthSessionResponseSchema.parse(nativeSignIn.json());
    expect(typeof signedIn.token).toBe('string');
    const bearerToken = signedIn.token!;

    // 2d. Native client performs cross-site mutating API calls using ONLY Authorization: Bearer (zero cookies, zero CSRF header)
    const createWsRes = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: {
        origin: NATIVE_ORIGIN,
        'sec-fetch-site': 'cross-site',
        authorization: `Bearer ${bearerToken}`,
      },
      payload: { slug: `pm20b-ws-${createUuidV7().slice(-8)}`, name: 'Native Sync WS' },
    });
    expect(createWsRes.statusCode).toBe(201);
    const ws = WorkspaceSchema.parse(createWsRes.json());
    createdWorkspaceIds.push(ws.id);

    // Native client reads /api/auth/session via Bearer token
    const sessionRes = await app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: {
        origin: NATIVE_ORIGIN,
        authorization: `Bearer ${bearerToken}`,
      },
    });
    expect(sessionRes.statusCode).toBe(200);
    expect((sessionRes.json() as { user: { id: string } }).user.id).toBe(nativeBody.user.id);

    // Native MFA TOTP enroll & verify returns session token cleanly
    const enrollRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/totp/enroll',
      headers: {
        origin: NATIVE_ORIGIN,
        'sec-fetch-site': 'cross-site',
        authorization: `Bearer ${bearerToken}`,
      },
      payload: {},
    });
    expect(enrollRes.statusCode).toBe(201);
    const enrolled = TotpEnrollResponseSchema.parse(enrollRes.json());
    const totpCode = generateTotpCodeForSecret(enrolled.secret);

    const verifyRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/totp/verify',
      headers: {
        origin: NATIVE_ORIGIN,
        'sec-fetch-site': 'cross-site',
        authorization: `Bearer ${bearerToken}`,
      },
      payload: { code: totpCode },
    });
    expect(verifyRes.statusCode).toBe(200);
    const verified = TotpVerifyResponseSchema.parse(verifyRes.json());
    expect(verified.verified).toBe(true);
    expect(typeof verified.token).toBe('string');
    expect(verified.token!.length).toBeGreaterThan(20);

    // 2e. Cross-site browser origin WITHOUT cookies is HARD-REJECTED with 403
    const evilCrossSiteLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: {
        origin: EVIL_ORIGIN,
        'sec-fetch-site': 'cross-site',
      },
      payload: { email: nativeEmail, password },
    });
    expect(evilCrossSiteLogin.statusCode).toBe(403);

    // 2f. Cross-site browser origin WITH forged Bearer token is HARD-REJECTED with 403
    const evilForgedBearer = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: {
        origin: EVIL_ORIGIN,
        'sec-fetch-site': 'cross-site',
        authorization: 'Bearer forged.invalid-token',
      },
      payload: { slug: `evil-ws-${createUuidV7().slice(-8)}`, name: 'Evil' },
    });
    expect(evilForgedBearer.statusCode).toBe(403);

    // 2g. Cross-site request carrying a session cookie is ALWAYS REJECTED with 403 (even from native origin + Bearer)
    const browserCookies = extractCookieHeader(browserSignUp.headers['set-cookie']);
    const csrfVal = parseCookieHeader(browserCookies).get(CSRF_COOKIE_NAME) ?? '';
    const cookieCrossSite = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: {
        origin: NATIVE_ORIGIN,
        'sec-fetch-site': 'cross-site',
        cookie: browserCookies,
        'x-csrf-token': csrfVal,
        authorization: `Bearer ${bearerToken}`,
      },
      payload: { slug: `cookie-xsite-${createUuidV7().slice(-8)}`, name: 'Blocked' },
    });
    expect(cookieCrossSite.statusCode).toBe(403);

    // 2h. ALLOW_NATIVE_CLIENTS=false (Extreme lockdown) rejects Tauri native origin with 403 & omits ACAO
    const lockedNativeSignIn = await lockedApp.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: {
        origin: NATIVE_ORIGIN,
        'sec-fetch-site': 'cross-site',
      },
      payload: { email: nativeEmail, password },
    });
    expect(lockedNativeSignIn.statusCode).toBe(403);
    expect(lockedNativeSignIn.headers['access-control-allow-origin']).toBeUndefined();

    // 2i. Hocuspocus WS authenticates cleanly with verified native Bearer token (including signed `token.sig` / `=` padding)
    const createPageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: {
        origin: NATIVE_ORIGIN,
        'sec-fetch-site': 'cross-site',
        authorization: `Bearer ${verified.token!}`,
      },
      payload: { workspace_id: ws.id, title: 'Native Synced Page' },
    });
    expect(createPageRes.statusCode).toBe(201);
    const pageId = (createPageRes.json() as { id: string }).id;
    const roomName = formatPageRoomName(ws.id, pageId);

    const connection = { readOnly: true } as { readOnly: boolean };
    const wsCtx = await authenticateHocuspocusRoom(
      permissionsService,
      authAdapter,
      {
        documentName: roomName,
        token: verified.token!,
        requestHeaders: {},
        connection: connection as never,
      },
      { db, requireAuth: true, allowActorSpoofing: false },
    );
    expect(wsCtx.actorId).toBe(nativeBody.user.id);
    expect(wsCtx.readOnly).toBe(false);
    expect(connection.readOnly).toBe(false);

    // Dummy 'cookie-session' without Cookie header MUST be rejected under requireAuth
    await expect(
      authenticateHocuspocusRoom(
        permissionsService,
        authAdapter,
        {
          documentName: roomName,
          token: 'cookie-session',
          requestHeaders: {},
          connection: { readOnly: false } as never,
        },
        { db, requireAuth: true, allowActorSpoofing: false },
      ),
    ).rejects.toThrow(/Unauthorized/);

    // Invalid Bearer token MUST be rejected under requireAuth
    await expect(
      authenticateHocuspocusRoom(
        permissionsService,
        authAdapter,
        {
          documentName: roomName,
          token: 'invalid-token.bad-sig==',
          requestHeaders: {},
          connection: { readOnly: false } as never,
        },
        { db, requireAuth: true, allowActorSpoofing: false },
      ),
    ).rejects.toThrow(/Unauthorized/);

    // Sign-out via Bearer revokes the session so subsequent WS & REST calls fail cleanly
    const signOutRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-out',
      headers: {
        origin: NATIVE_ORIGIN,
        'sec-fetch-site': 'cross-site',
        authorization: `Bearer ${verified.token!}`,
      },
      payload: {},
    });
    expect(signOutRes.statusCode).toBe(200);

    await expect(
      authenticateHocuspocusRoom(
        permissionsService,
        authAdapter,
        {
          documentName: roomName,
          token: verified.token!,
          requestHeaders: {},
          connection: { readOnly: false } as never,
        },
        { db, requireAuth: true, allowActorSpoofing: false },
      ),
    ).rejects.toThrow(/Unauthorized/);
  });
});
