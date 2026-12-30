import crypto from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorkspaceSchema, createUuidV7 } from '@yesson/contracts';
import { createBlobStore } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { CommentsService } from './modules/comments/service.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import { generateTotpCodeForSecret } from './modules/identity/mfa-service.js';
import { IdentityService } from './modules/identity/service.js';
import { OAuthService } from './modules/integrations/oauth.js';
import { IntegrationsService } from './modules/integrations/service.js';
import { PermissionsService } from './modules/permissions/service.js';
import { discoverOidcConfiguration } from './modules/security/oidc.js';
import { SecurityPolicyService } from './modules/security/policy-service.js';
import { buildEnvelopedRsaSha256SignatureXml, parseStrictXml } from './modules/security/saml.js';
import { UpdatesService } from './modules/updates/service.js';
import { WikiVerificationService } from './modules/wiki/service.js';
import { authenticateHocuspocusRoom } from './realtime/hocuspocus.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const TEST_AUTH_SECRET = 'yesson-pm20a-01-security-regressions-secret-32bytes-min';

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  const cookies = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader ?? ''];
  return cookies
    .map((c) => c.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ');
}

function derLen(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
}
function derSeq(...items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}
function derSet(...items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items));
}
function derInt(value: Buffer | number): Buffer {
  const buf = typeof value === 'number' ? Buffer.from([value]) : value;
  const padded = buf[0]! & 0x80 ? Buffer.concat([Buffer.from([0x00]), buf]) : buf;
  return derTag(0x02, padded);
}
function derOid(oid: string): Buffer {
  const parts = oid.split('.').map(Number);
  const out: number[] = [parts[0]! * 40 + parts[1]!];
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i]!;
    const stack: number[] = [v & 0x7f];
    v >>= 7;
    while (v > 0) {
      stack.unshift((v & 0x7f) | 0x80);
      v >>= 7;
    }
    out.push(...stack);
  }
  return derTag(0x06, Buffer.from(out));
}
function derBitString(buf: Buffer): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}
function derUtcTime(date: Date): Buffer {
  const yy = String(date.getUTCFullYear()).slice(-2);
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mi = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return derTag(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, 'ascii'));
}

function generateSelfSignedRsaX509(cn: string): {
  privateKeyPem: string;
  certificatePem: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const sha256WithRsaAlg = derSeq(derOid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00]));
  const name = derSeq(derSet(derSeq(derOid('2.5.4.3'), derTag(0x0c, Buffer.from(cn, 'utf8')))));
  const now = new Date();
  const serialBytes = crypto.randomBytes(8);
  serialBytes[0] = (serialBytes[0]! & 0x7f) | 0x01;
  const tbs = derSeq(
    derTag(0xa0, derInt(2)),
    derInt(serialBytes),
    sha256WithRsaAlg,
    name,
    derSeq(
      derUtcTime(new Date(now.getTime() - 60_000)),
      derUtcTime(new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000)),
    ),
    name,
    spkiDer,
  );
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(tbs);
  signer.end();
  const sig = signer.sign(privateKey);
  const certDer = derSeq(tbs, sha256WithRsaAlg, derBitString(sig));
  const b64 = certDer
    .toString('base64')
    .match(/.{1,64}/g)!
    .join('\n');
  const certificatePem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----`;
  new crypto.X509Certificate(certificatePem);
  return { privateKeyPem, certificatePem };
}

interface TestActor {
  id: string;
  email: string;
  cookie: string;
}

describe('P-M20A-01: Security Regression Suite for BUG-029, BUG-030 & BUG-031', () => {
  let db: Kysely<Database>;
  let tmpBlobDir: string;
  let authAdapter: BetterAuthAdapter;
  let policyService: SecurityPolicyService;
  let identityService: IdentityService;
  let permissionsService: PermissionsService;
  let integrationsService: IntegrationsService;
  let oauthService: OAuthService;
  let wikiService: WikiVerificationService;
  let commentsService: CommentsService;
  let updatesService: UpdatesService;

  let strictApp: FastifyInstance;
  let noSpoofNonStrictApp: FastifyInstance;

  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  let ownerA: TestActor;
  let memberA: TestActor;
  let guestA: TestActor;
  let outsiderB: TestActor;

  let wsAId: string;
  let wsBId: string;
  let privatePageAId: string;
  let publicLinkPageAId: string;
  let dbAId: string;
  let groupAId: string;
  let integrationAId: string;
  let oauthIntegrationAId: string;
  let oauthClientIdA: string;

  async function signUp(tag: string, domain = 'm20a-sec.test'): Promise<TestActor> {
    const email = `m20a-${tag}-${createUuidV7().slice(-8)}@${domain}`;
    const res = await strictApp.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, password: 'StrongPassword123!', name: `User ${tag}` },
    });
    expect(res.statusCode, res.body).toBe(201);
    const body = res.json() as { user: { id: string; email: string } };
    createdUserIds.push(body.user.id);
    return {
      id: body.user.id,
      email: body.user.email,
      cookie: extractCookieHeader(res.headers['set-cookie']),
    };
  }

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    tmpBlobDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-pm20a-01-'));
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: tmpBlobDir });

    authAdapter = new BetterAuthAdapter({
      db,
      secret: TEST_AUTH_SECRET,
      baseUrl: 'http://localhost:3001',
    });
    policyService = new SecurityPolicyService(db);
    identityService = new IdentityService(db, policyService);
    permissionsService = new PermissionsService(db, identityService, policyService);
    integrationsService = new IntegrationsService(db, permissionsService);
    oauthService = new OAuthService(db, permissionsService);
    wikiService = new WikiVerificationService(db, permissionsService);
    commentsService = new CommentsService(db, permissionsService);
    updatesService = new UpdatesService(db, permissionsService);

    strictApp = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'http://localhost:3001',
        requireAuth: true,
        allowActorSpoofing: false,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      authAdapter,
      blobStore,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
    });
    await strictApp.ready();

    // Production-like non-strict server with `allowActorSpoofing: false` to test service/route fail-closed paths
    noSpoofNonStrictApp = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'http://localhost:3001',
        requireAuth: false,
        allowActorSpoofing: false,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      authAdapter,
      blobStore,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
    });
    await noSpoofNonStrictApp.ready();

    ownerA = await signUp('owner-a', 'tenant-a.test');
    memberA = await signUp('member-a', 'tenant-a.test');
    guestA = await signUp('guest-a', 'guest-ext.test');
    outsiderB = await signUp('outsider-b', 'tenant-b.test');

    // Create Workspace A (ownerA auto-enrolled as workspace_owner)
    const wsARes = await strictApp.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: ownerA.cookie },
      payload: { name: 'Tenant A HQ', slug: `m20a-ws-a-${createUuidV7().slice(-8)}` },
    });
    expect(wsARes.statusCode, wsARes.body).toBe(201);
    wsAId = WorkspaceSchema.parse(wsARes.json()).id;
    createdWorkspaceIds.push(wsAId);

    // Create Workspace B (outsiderB auto-enrolled as workspace_owner)
    const wsBRes = await strictApp.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: outsiderB.cookie },
      payload: { name: 'Tenant B Sandbox', slug: `m20a-ws-b-${createUuidV7().slice(-8)}` },
    });
    expect(wsBRes.statusCode, wsBRes.body).toBe(201);
    wsBId = WorkspaceSchema.parse(wsBRes.json()).id;
    createdWorkspaceIds.push(wsBId);

    // Enroll memberA and guestA in Workspace A
    for (const [uid, role] of [
      [memberA.id, 'member'],
      [guestA.id, 'guest'],
    ] as const) {
      const addRes = await strictApp.inject({
        method: 'POST',
        url: `/api/workspaces/${wsAId}/members`,
        headers: { cookie: ownerA.cookie },
        payload: { user_id: uid, role },
      });
      expect(addRes.statusCode, addRes.body).toBe(201);
    }

    // Create group in Workspace A
    const grpRes = await strictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${wsAId}/groups`,
      headers: { cookie: ownerA.cookie },
      payload: { name: 'Core Security Group' },
    });
    expect(grpRes.statusCode, grpRes.body).toBe(201);
    groupAId = (grpRes.json() as { id: string }).id;

    // Create private restricted page & public-link page in Workspace A
    const privRes = await strictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, title: 'Top Secret Board Minutes' },
    });
    expect(privRes.statusCode, privRes.body).toBe(201);
    privatePageAId = (privRes.json() as { id: string }).id;

    const restrictRes = await strictApp.inject({
      method: 'PATCH',
      url: `/api/permissions/blocks/${privatePageAId}/restrict-access`,
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, restrict_access: true },
    });
    expect(restrictRes.statusCode, restrictRes.body).toBe(200);

    const pubRes = await strictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, title: 'Public Handbook' },
    });
    expect(pubRes.statusCode, pubRes.body).toBe(201);
    publicLinkPageAId = (pubRes.json() as { id: string }).id;

    const pubRuleRes = await strictApp.inject({
      method: 'POST',
      url: '/api/permissions/rules',
      headers: { cookie: ownerA.cookie },
      payload: {
        workspace_id: wsAId,
        block_id: publicLinkPageAId,
        subject_type: 'public_link',
        subject_id: null,
        level: 'can_view',
      },
    });
    expect(pubRuleRes.statusCode, pubRuleRes.body).toBe(200);

    // Create a private DB in Workspace A
    const dbRes = await strictApp.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, parent_id: privatePageAId, title: 'Private Vault DB' },
    });
    expect(dbRes.statusCode, dbRes.body).toBe(201);
    dbAId = (dbRes.json() as { id: string }).id;

    // Create internal + OAuth integrations in Workspace A
    const intRes = await strictApp.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, name: 'Tenant A Bot', kind: 'internal' },
    });
    expect(intRes.statusCode, intRes.body).toBe(201);
    integrationAId = (intRes.json() as { integration: { id: string } }).integration.id;

    const oauthRes = await strictApp.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { cookie: ownerA.cookie },
      payload: {
        workspace_id: wsAId,
        name: 'Tenant A OAuth App',
        kind: 'public_oauth',
        redirect_uris: ['https://app.tenant-a.test/oauth/cb'],
      },
    });
    expect(oauthRes.statusCode, oauthRes.body).toBe(201);
    const oauthJson = oauthRes.json() as {
      integration: { id: string; oauth_client: { client_id: string } };
    };
    oauthIntegrationAId = oauthJson.integration.id;
    oauthClientIdA = oauthJson.integration.oauth_client.client_id;
  });

  afterAll(async () => {
    await strictApp?.close();
    await noSpoofNonStrictApp?.close();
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
    await rm(tmpBlobDir, { recursive: true, force: true }).catch(() => {});
  });

  // =========================================================================
  // BUG-029: Global x-public-link Bypass, Server-Side MFA, Unverified Auto-Join & Posture ACLs
  // =========================================================================

  it('BUG-029 (1): blocks global x-public-link / ?public_link=true auth bypass across protected routes and mutations while preserving read-only public-link page reads', async () => {
    const blockedProbes: Array<{
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
      url: string;
      payload?: Record<string, unknown>;
    }> = [
      { method: 'GET', url: `/api/workspaces/${wsAId}/members` },
      {
        method: 'POST',
        url: `/api/workspaces/${wsAId}/members`,
        payload: { user_id: outsiderB.id, role: 'workspace_owner' },
      },
      {
        method: 'POST',
        url: '/api/permissions/rules',
        payload: {
          workspace_id: wsAId,
          block_id: privatePageAId,
          subject_type: 'user',
          subject_id: outsiderB.id,
          level: 'full_access',
        },
      },
      {
        method: 'PATCH',
        url: `/api/permissions/blocks/${privatePageAId}/restrict-access`,
        payload: { workspace_id: wsAId, restrict_access: false },
      },
      { method: 'GET', url: `/api/integrations?workspace_id=${wsAId}` },
      {
        method: 'POST',
        url: `/api/integrations/${integrationAId}/rotate-secret`,
        payload: { workspace_id: wsAId },
      },
      { method: 'GET', url: `/api/workspaces/${wsAId}/security/effective-policy` },
      { method: 'GET', url: `/api/workspaces/${wsAId}/security/profile` },
      { method: 'GET', url: '/api/security/instance-config' },
      {
        method: 'PATCH',
        url: `/internal/pages/${publicLinkPageAId}`,
        payload: { workspace_id: wsAId, title: 'Defaced Public Page' },
      },
      { method: 'GET', url: `/internal/workspaces/${wsAId}/pages` },
    ];

    for (const probe of blockedProbes) {
      const viaHeader = await strictApp.inject({
        method: probe.method,
        url: probe.url,
        headers: { 'x-public-link': 'true' },
        ...(probe.payload ? { payload: probe.payload } : {}),
      });
      expect(
        viaHeader.statusCode,
        `x-public-link header bypassed 401 on ${probe.method} ${probe.url}: ${viaHeader.body}`,
      ).toBe(401);

      const sep = probe.url.includes('?') ? '&' : '?';
      const viaQuery = await strictApp.inject({
        method: probe.method,
        url: `${probe.url}${sep}public_link=true`,
        ...(probe.payload ? { payload: probe.payload } : {}),
      });
      expect(
        viaQuery.statusCode,
        `?public_link=true bypassed 401 on ${probe.method} ${probe.url}: ${viaQuery.body}`,
      ).toBe(401);
    }

    // Legitimate read-only GET on a page WITH an explicit public_link rule still succeeds
    const validPublicRead = await strictApp.inject({
      method: 'GET',
      url: `/internal/pages/${publicLinkPageAId}?workspace_id=${wsAId}&public_link=true`,
    });
    expect(validPublicRead.statusCode).toBe(200);

    // GET on a private page with x-public-link fails closed with 404 (zero-leak)
    const privateRead = await strictApp.inject({
      method: 'GET',
      url: `/internal/pages/${privatePageAId}?workspace_id=${wsAId}`,
      headers: { 'x-public-link': 'true' },
    });
    expect(privateRead.statusCode).toBe(404);
  });

  it('BUG-029 (2): enforces server-side mfa_verified_at across protected HTTP routes and Hocuspocus WS rooms for MFA-enrolled users and mandatory-MFA workspaces', async () => {
    // 2A. User-enrolled MFA: password-only session is blocked until TOTP is verified
    const mfaUser = await signUp('mfa-enrolled', 'tenant-a.test');
    const addMfaMember = await strictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${wsAId}/members`,
      headers: { cookie: ownerA.cookie },
      payload: { user_id: mfaUser.id, role: 'member' },
    });
    expect(addMfaMember.statusCode).toBe(201);

    // Enroll + verify TOTP on session 1
    const enroll1 = await strictApp.inject({
      method: 'POST',
      url: '/api/auth/mfa/totp/enroll',
      headers: { cookie: mfaUser.cookie },
    });
    expect(enroll1.statusCode).toBe(201);
    const { secret: mfaSecret } = enroll1.json() as { secret: string };

    const verify1 = await strictApp.inject({
      method: 'POST',
      url: '/api/auth/mfa/totp/verify',
      headers: { cookie: mfaUser.cookie },
      payload: { code: generateTotpCodeForSecret(mfaSecret) },
    });
    expect(verify1.statusCode).toBe(200);

    // Fresh password-only sign-in -> session has mfa_verified_at = null
    const freshLogin = await strictApp.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email: mfaUser.email, password: 'StrongPassword123!' },
    });
    expect(freshLogin.statusCode).toBe(200);
    const unverifiedCookie = extractCookieHeader(freshLogin.headers['set-cookie']);

    // Protected REST endpoints MUST return 403 mfa_required
    for (const [method, url] of [
      ['GET', `/internal/pages/${publicLinkPageAId}?workspace_id=${wsAId}`],
      ['GET', `/api/workspaces/${wsAId}/members`],
      ['GET', '/api/auth/sessions'],
      ['POST', '/api/auth/mfa/totp/enroll'],
    ] as const) {
      const blocked = await strictApp.inject({
        method,
        url,
        headers: { cookie: unverifiedCookie },
      });
      expect(blocked.statusCode, `Expected 403 mfa_required on ${method} ${url}`).toBe(403);
      expect(blocked.json().details).toMatchObject({ reason: 'mfa_required', mfa_enrolled: true });
    }

    // Hocuspocus WS room MUST reject unverified MFA session
    await expect(
      authenticateHocuspocusRoom(
        permissionsService,
        authAdapter,
        {
          documentName: `page:${wsAId}:${publicLinkPageAId}`,
          token: '',
          requestHeaders: { cookie: unverifiedCookie },
          connection: { readOnly: false } as never,
        },
        { db, securityPolicyService: policyService, requireAuth: true },
      ),
    ).rejects.toThrow(/mfa_required/i);

    // MFA status and verification endpoints remain reachable
    const statusRes = await strictApp.inject({
      method: 'GET',
      url: '/api/auth/mfa/status',
      headers: { cookie: unverifiedCookie },
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json()).toMatchObject({ mfa_enrolled: true, session_mfa_verified: false });

    // Complete MFA verification (+30s step to avoid same-window replay)
    const verify2 = await strictApp.inject({
      method: 'POST',
      url: '/api/auth/mfa/totp/verify',
      headers: { cookie: unverifiedCookie },
      payload: { code: generateTotpCodeForSecret(mfaSecret, Date.now() + 30_000) },
    });
    expect(verify2.statusCode, verify2.body).toBe(200);

    // Now BOTH REST and Hocuspocus WS succeed
    const allowedRest = await strictApp.inject({
      method: 'GET',
      url: `/internal/pages/${publicLinkPageAId}?workspace_id=${wsAId}`,
      headers: { cookie: unverifiedCookie },
    });
    expect(allowedRest.statusCode).toBe(200);

    const wsAuth = await authenticateHocuspocusRoom(
      permissionsService,
      authAdapter,
      {
        documentName: `page:${wsAId}:${publicLinkPageAId}`,
        token: '',
        requestHeaders: { cookie: unverifiedCookie },
        connection: { readOnly: false } as never,
      },
      { db, securityPolicyService: policyService, requireAuth: true },
    );
    expect(wsAuth.actorId).toBe(mfaUser.id);

    // 2B. Mandatory workspace MFA policy (`mfa_enforcement: 'all'`) blocks non-enrolled password sessions
    const mfaWsOwner = await signUp('mfa-ws-owner', 'mfa-ws.test');
    const mfaWsMember = await signUp('mfa-ws-member', 'mfa-ws.test');
    const mfaWsRes = await strictApp.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: mfaWsOwner.cookie },
      payload: { name: 'Mandatory MFA WS', slug: `m20a-mfa-${createUuidV7().slice(-8)}` },
    });
    expect(mfaWsRes.statusCode).toBe(201);
    const mfaWsId = WorkspaceSchema.parse(mfaWsRes.json()).id;
    createdWorkspaceIds.push(mfaWsId);

    const mfaPageRes = await strictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: mfaWsOwner.cookie },
      payload: { workspace_id: mfaWsId, title: 'MFA Protected Page' },
    });
    expect(mfaPageRes.statusCode).toBe(201);
    const mfaPageId = (mfaPageRes.json() as { id: string }).id;

    await strictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${mfaWsId}/members`,
      headers: { cookie: mfaWsOwner.cookie },
      payload: { user_id: mfaWsMember.id, role: 'member' },
    });

    // Enable mandatory MFA for all workspace members
    const setPolicy = await strictApp.inject({
      method: 'PUT',
      url: `/api/workspaces/${mfaWsId}/security/policy`,
      headers: { cookie: mfaWsOwner.cookie },
      payload: { control_overrides: { mfa_enforcement: 'all' } },
    });
    expect(setPolicy.statusCode, setPolicy.body).toBe(200);

    // Non-enrolled member with password-only session is blocked from REST & WS
    const memberBlockedRest = await strictApp.inject({
      method: 'GET',
      url: `/internal/pages/${mfaPageId}?workspace_id=${mfaWsId}`,
      headers: { cookie: mfaWsMember.cookie },
    });
    expect(memberBlockedRest.statusCode).toBe(403);
    expect(memberBlockedRest.json().details).toMatchObject({
      reason: 'mfa_required',
      mfa_enrolled: false,
    });

    await expect(
      authenticateHocuspocusRoom(
        permissionsService,
        authAdapter,
        {
          documentName: `page:${mfaWsId}:${mfaPageId}`,
          token: '',
          requestHeaders: { cookie: mfaWsMember.cookie },
          connection: { readOnly: false } as never,
        },
        { db, securityPolicyService: policyService, requireAuth: true },
      ),
    ).rejects.toThrow(/mfa_required/i);

    // Member CAN still enroll TOTP and verify to unlock access
    const memEnroll = await strictApp.inject({
      method: 'POST',
      url: '/api/auth/mfa/totp/enroll',
      headers: { cookie: mfaWsMember.cookie },
    });
    expect(memEnroll.statusCode).toBe(201);
    const { secret: memSecret } = memEnroll.json() as { secret: string };

    const memVerify = await strictApp.inject({
      method: 'POST',
      url: '/api/auth/mfa/totp/verify',
      headers: { cookie: mfaWsMember.cookie },
      payload: { code: generateTotpCodeForSecret(memSecret) },
    });
    expect(memVerify.statusCode).toBe(200);

    const memberUnlockedRest = await strictApp.inject({
      method: 'GET',
      url: `/internal/pages/${mfaPageId}?workspace_id=${mfaWsId}`,
      headers: { cookie: mfaWsMember.cookie },
    });
    expect(memberUnlockedRest.statusCode).toBe(200);
  });

  it('BUG-029 (3 & 4): blocks unverified email domain auto-join and enforces membership/admin ACLs on security posture endpoints', async () => {
    const corpDomain = `corp-auto-${createUuidV7().slice(-6)}.test`;
    const setDomainRes = await strictApp.inject({
      method: 'PUT',
      url: `/api/workspaces/${wsAId}/security/policy`,
      headers: { cookie: ownerA.cookie },
      payload: {
        allowed_email_domains: [{ domain: corpDomain, auto_join: true, verified: true }],
      },
    });
    expect(setDomainRes.statusCode, setDomainRes.body).toBe(200);

    // Unverified sign-up with spoofed corporate email MUST NOT auto-join Workspace A
    const unverifiedAttacker = await signUp('spoof-corp', corpDomain);
    const memberRow = await db
      .selectFrom('workspace_member')
      .select('id')
      .where('workspace_id', '=', wsAId)
      .where('user_id', '=', unverifiedAttacker.id)
      .executeTakeFirst();
    expect(memberRow).toBeUndefined();

    // Direct applyDomainAutoJoin while email_verified=false MUST return []
    const deniedJoin = await policyService.applyDomainAutoJoin(
      unverifiedAttacker.id,
      unverifiedAttacker.email,
    );
    expect(deniedJoin).toEqual([]);

    // Security posture endpoints enforce membership / admin / host-owner ACLs
    const outsiderEff = await strictApp.inject({
      method: 'GET',
      url: `/api/workspaces/${wsAId}/security/effective-policy`,
      headers: { cookie: outsiderB.cookie },
    });
    expect(outsiderEff.statusCode).toBe(403);

    const memberEff = await strictApp.inject({
      method: 'GET',
      url: `/api/workspaces/${wsAId}/security/effective-policy`,
      headers: { cookie: memberA.cookie },
    });
    expect(memberEff.statusCode).toBe(200);

    const memberProfile = await strictApp.inject({
      method: 'GET',
      url: `/api/workspaces/${wsAId}/security/profile`,
      headers: { cookie: memberA.cookie },
    });
    expect(memberProfile.statusCode).toBe(403);

    const outsiderProfile = await strictApp.inject({
      method: 'GET',
      url: `/api/workspaces/${wsAId}/security/profile`,
      headers: { cookie: outsiderB.cookie },
    });
    expect(outsiderProfile.statusCode).toBe(403);

    const ownerProfile = await strictApp.inject({
      method: 'GET',
      url: `/api/workspaces/${wsAId}/security/profile`,
      headers: { cookie: ownerA.cookie },
    });
    expect(ownerProfile.statusCode).toBe(200);

    // Instance config read requires active workspace_owner (not regular member or guest)
    const memberInstanceCfg = await strictApp.inject({
      method: 'GET',
      url: '/api/security/instance-config',
      headers: { cookie: memberA.cookie },
    });
    expect(memberInstanceCfg.statusCode).toBe(403);

    const guestInstanceCfg = await strictApp.inject({
      method: 'GET',
      url: '/api/security/instance-config',
      headers: { cookie: guestA.cookie },
    });
    expect(guestInstanceCfg.statusCode).toBe(403);

    const ownerInstanceCfg = await strictApp.inject({
      method: 'GET',
      url: '/api/security/instance-config',
      headers: { cookie: ownerA.cookie },
    });
    expect(ownerInstanceCfg.statusCode).toBe(200);
  });

  // =========================================================================
  // BUG-030: Identity/Permissions/Integrations ACL Takeover & Body actor_id Spoofing
  // =========================================================================

  it('BUG-030 (1): locks down all 12 identity member/group/user routes against outsiderB, memberA, guestA, and last-owner removal', async () => {
    // 1. Non-admins (outsiderB, memberA, guestA) cannot mutate members or groups
    for (const actor of [outsiderB, memberA, guestA]) {
      const addOwner = await strictApp.inject({
        method: 'POST',
        url: `/api/workspaces/${wsAId}/members`,
        headers: { cookie: actor.cookie },
        payload: { user_id: actor.id, role: 'workspace_owner' },
      });
      expect(addOwner.statusCode).toBe(403);

      const patchOwner = await strictApp.inject({
        method: 'PATCH',
        url: `/api/workspaces/${wsAId}/members/${ownerA.id}`,
        headers: { cookie: actor.cookie },
        payload: { role: 'guest' },
      });
      expect(patchOwner.statusCode).toBe(403);

      const delOwner = await strictApp.inject({
        method: 'DELETE',
        url: `/api/workspaces/${wsAId}/members/${ownerA.id}`,
        headers: { cookie: actor.cookie },
      });
      expect(delOwner.statusCode).toBe(403);

      const createGrp = await strictApp.inject({
        method: 'POST',
        url: `/api/workspaces/${wsAId}/groups`,
        headers: { cookie: actor.cookie },
        payload: { name: `Rogue Group ${createUuidV7().slice(-4)}` },
      });
      expect(createGrp.statusCode).toBe(403);

      const patchGrp = await strictApp.inject({
        method: 'PATCH',
        url: `/api/workspaces/${wsAId}/groups/${groupAId}`,
        headers: { cookie: actor.cookie },
        payload: { name: 'Hijacked Group' },
      });
      expect(patchGrp.statusCode).toBe(403);

      const delGrp = await strictApp.inject({
        method: 'DELETE',
        url: `/api/workspaces/${wsAId}/groups/${groupAId}`,
        headers: { cookie: actor.cookie },
      });
      expect(delGrp.statusCode).toBe(403);

      const addGrpMem = await strictApp.inject({
        method: 'POST',
        url: `/api/workspaces/${wsAId}/groups/${groupAId}/members`,
        headers: { cookie: actor.cookie },
        payload: { user_id: actor.id },
      });
      expect(addGrpMem.statusCode).toBe(403);

      const delGrpMem = await strictApp.inject({
        method: 'DELETE',
        url: `/api/workspaces/${wsAId}/groups/${groupAId}/members/${ownerA.id}`,
        headers: { cookie: actor.cookie },
      });
      expect(delGrpMem.statusCode).toBe(403);
    }

    // 2. Outsiders and guests cannot read member/group lists
    for (const actor of [outsiderB, guestA]) {
      expect(
        (
          await strictApp.inject({
            method: 'GET',
            url: `/api/workspaces/${wsAId}/members`,
            headers: { cookie: actor.cookie },
          })
        ).statusCode,
      ).toBe(403);

      expect(
        (
          await strictApp.inject({
            method: 'GET',
            url: `/api/workspaces/${wsAId}/groups`,
            headers: { cookie: actor.cookie },
          })
        ).statusCode,
      ).toBe(403);

      expect(
        (
          await strictApp.inject({
            method: 'GET',
            url: `/api/workspaces/${wsAId}/groups/${groupAId}/members`,
            headers: { cookie: actor.cookie },
          })
        ).statusCode,
      ).toBe(403);
    }

    // 3. GET /api/users/:userId scoped strictly to self or active non-guest co-members
    const outsiderReadUser = await strictApp.inject({
      method: 'GET',
      url: `/api/users/${ownerA.id}`,
      headers: { cookie: outsiderB.cookie },
    });
    expect(outsiderReadUser.statusCode).toBe(404);

    const guestReadOwner = await strictApp.inject({
      method: 'GET',
      url: `/api/users/${ownerA.id}`,
      headers: { cookie: guestA.cookie },
    });
    expect(guestReadOwner.statusCode).toBe(404);

    const guestReadSelf = await strictApp.inject({
      method: 'GET',
      url: `/api/users/${guestA.id}`,
      headers: { cookie: guestA.cookie },
    });
    expect(guestReadSelf.statusCode).toBe(200);

    const memberReadCoMember = await strictApp.inject({
      method: 'GET',
      url: `/api/users/${ownerA.id}`,
      headers: { cookie: memberA.cookie },
    });
    expect(memberReadCoMember.statusCode).toBe(200);

    // 4. Last active workspace_owner cannot be demoted or removed
    const demoteLastOwner = await strictApp.inject({
      method: 'PATCH',
      url: `/api/workspaces/${wsAId}/members/${ownerA.id}`,
      headers: { cookie: ownerA.cookie },
      payload: { role: 'member' },
    });
    expect(demoteLastOwner.statusCode).toBe(409);

    const removeLastOwner = await strictApp.inject({
      method: 'DELETE',
      url: `/api/workspaces/${wsAId}/members/${ownerA.id}`,
      headers: { cookie: ownerA.cookie },
    });
    expect(removeLastOwner.statusCode).toBe(409);
  });

  it('BUG-030 (2 & 3): fails closed on PermissionsService and IntegrationsService when actorId is null and locks down all 7 integration routes', async () => {
    // Seed an integration connection on privatePageAId as ownerA
    const connectRes = await strictApp.inject({
      method: 'POST',
      url: `/api/pages/${privatePageAId}/connections`,
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, integration_app_id: integrationAId },
    });
    expect(connectRes.statusCode, connectRes.body).toBe(201);

    const rules = await permissionsService.listRules(wsAId, privatePageAId, ownerA.id);
    expect(rules.length).toBeGreaterThan(0);
    const firstRuleId = rules[0]!.id;

    // PermissionsService methods MUST fail closed when actorId === null (even in non-strict mode!)
    await expect(permissionsService.listRules(wsAId, privatePageAId, null)).rejects.toThrow();
    await expect(
      permissionsService.upsertRule(
        {
          workspace_id: wsAId,
          block_id: privatePageAId,
          subject_type: 'user',
          subject_id: outsiderB.id,
          level: 'full_access',
          actor_id: ownerA.id,
        },
        null,
      ),
    ).rejects.toThrow();
    await expect(permissionsService.deleteRule(wsAId, firstRuleId, null)).rejects.toThrow();
    await expect(
      permissionsService.setRestrictAccess(wsAId, privatePageAId, false, null),
    ).rejects.toThrow();
    await expect(
      integrationsService.disconnectIntegrationFromPage(
        wsAId,
        privatePageAId,
        integrationAId,
        null,
      ),
    ).rejects.toThrow();

    // Anonymous HTTP calls on non-strict app with allowActorSpoofing=false MUST fail closed
    const anonUpsertRule = await noSpoofNonStrictApp.inject({
      method: 'POST',
      url: '/api/permissions/rules',
      payload: {
        workspace_id: wsAId,
        block_id: privatePageAId,
        subject_type: 'user',
        subject_id: outsiderB.id,
        level: 'full_access',
        actor_id: ownerA.id,
      },
    });
    expect([403, 404]).toContain(anonUpsertRule.statusCode);

    const anonUnrestrict = await noSpoofNonStrictApp.inject({
      method: 'PATCH',
      url: `/api/permissions/blocks/${privatePageAId}/restrict-access`,
      payload: { workspace_id: wsAId, restrict_access: false, actor_id: ownerA.id },
    });
    expect([403, 404]).toContain(anonUnrestrict.statusCode);

    const anonDisconnect = await noSpoofNonStrictApp.inject({
      method: 'DELETE',
      url: `/api/pages/${privatePageAId}/connections/${integrationAId}?workspace_id=${wsAId}`,
    });
    expect([403, 404]).toContain(anonDisconnect.statusCode);

    // All 7 integration routes reject non-admins (mutations) and outsiders/guests (reads)
    for (const actor of [outsiderB, memberA, guestA]) {
      expect(
        (
          await strictApp.inject({
            method: 'POST',
            url: '/api/integrations',
            headers: { cookie: actor.cookie },
            payload: { workspace_id: wsAId, name: 'Rogue Bot', kind: 'internal' },
          })
        ).statusCode,
      ).toBe(403);

      expect(
        (
          await strictApp.inject({
            method: 'PATCH',
            url: `/api/integrations/${oauthIntegrationAId}`,
            headers: { cookie: actor.cookie },
            payload: {
              workspace_id: wsAId,
              redirect_uris: ['https://evil.attacker.test/steal'],
            },
          })
        ).statusCode,
      ).toBe(403);

      expect(
        (
          await strictApp.inject({
            method: 'POST',
            url: `/api/integrations/${integrationAId}/rotate-secret`,
            headers: { cookie: actor.cookie },
            payload: { workspace_id: wsAId },
          })
        ).statusCode,
      ).toBe(403);

      expect(
        (
          await strictApp.inject({
            method: 'DELETE',
            url: `/api/integrations/${integrationAId}?workspace_id=${wsAId}`,
            headers: { cookie: actor.cookie },
          })
        ).statusCode,
      ).toBe(403);

      expect(
        (
          await strictApp.inject({
            method: 'DELETE',
            url: `/api/integrations/grants/${createUuidV7()}?workspace_id=${wsAId}`,
            headers: { cookie: actor.cookie },
          })
        ).statusCode,
      ).toBe(403);
    }

    for (const actor of [outsiderB, guestA]) {
      expect(
        (
          await strictApp.inject({
            method: 'GET',
            url: `/api/integrations?workspace_id=${wsAId}`,
            headers: { cookie: actor.cookie },
          })
        ).statusCode,
      ).toBe(403);

      expect(
        (
          await strictApp.inject({
            method: 'GET',
            url: `/api/integrations/${integrationAId}?workspace_id=${wsAId}`,
            headers: { cookie: actor.cookie },
          })
        ).statusCode,
      ).toBe(403);
    }
  });

  it('BUG-030 (4): eliminates all production actor_id / author_id / user_id body spoofing fallbacks', async () => {
    // 1. OAuthService.authorize rejects null actorId even when input.actor_id = ownerA.id
    await expect(
      oauthService.authorize(
        {
          workspace_id: wsAId,
          client_id: oauthClientIdA,
          response_type: 'code',
          redirect_uri: 'https://app.tenant-a.test/oauth/cb',
          code_challenge: 'A'.repeat(43),
          code_challenge_method: 'S256',
          selected_page_ids: [privatePageAId],
          actor_id: ownerA.id,
        },
        null,
      ),
    ).rejects.toMatchObject({ statusCode: 401 });

    // 2. IntegrationsService.connectIntegrationToPage ignores input.actor_id when actorId is null
    await expect(
      integrationsService.connectIntegrationToPage(
        privatePageAId,
        {
          workspace_id: wsAId,
          integration_app_id: integrationAId,
          actor_id: ownerA.id,
        },
        null,
      ),
    ).rejects.toMatchObject({ statusCode: 404 });

    // 3. WikiVerificationService.verifyPage ignores input.actor_id when actorId is null
    await expect(
      wikiService.verifyPage(
        privatePageAId,
        {
          workspace_id: wsAId,
          owner_id: ownerA.id,
          preset: '90_days',
          actor_id: ownerA.id,
        },
        null,
      ),
    ).rejects.toMatchObject({ statusCode: 404 });

    // 4. POST /api/workspaces/:wsId/guest-invites ignores body.actor_id when allowActorSpoofing=false
    const spoofGuestInvite = await noSpoofNonStrictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${wsAId}/guest-invites`,
      payload: {
        block_id: privatePageAId,
        email: 'spoofed-guest@attacker.test',
        permission_level: 'full_access',
        actor_id: ownerA.id,
      },
    });
    expect([401, 403, 404]).toContain(spoofGuestInvite.statusCode);

    // 5. Automation routes ignore body.actor_id when allowActorSpoofing=false
    const spoofAutomation = await noSpoofNonStrictApp.inject({
      method: 'POST',
      url: `/api/databases/${dbAId}/automations`,
      payload: {
        workspace_id: wsAId,
        name: 'Spoofed Rule',
        trigger: { type: 'page_added' },
        actions: [{ type: 'add_page', title: 'Spoofed Row', target_collection_id: dbAId }],
        actor_id: ownerA.id,
      },
    });
    expect([401, 403, 404]).toContain(spoofAutomation.statusCode);

    const spoofButton = await noSpoofNonStrictApp.inject({
      method: 'POST',
      url: '/api/buttons/execute',
      payload: {
        workspace_id: wsAId,
        page_id: privatePageAId,
        actions: [{ type: 'add_page', title: 'Spoofed Button Row', target_collection_id: dbAId }],
        actor_id: ownerA.id,
      },
    });
    expect([401, 403, 404]).toContain(spoofButton.statusCode);

    // 6. CommentsService & UpdatesService never spoof author_id/user_id when actorId is null
    const anonComment = await commentsService.createThread(
      publicLinkPageAId,
      {
        workspace_id: wsAId,
        anchor_type: 'page',
        body: 'No spoofing allowed',
        quoted_text: '',
        mentions: [],
        attachments: [],
        author_id: ownerA.id,
      },
      null,
      false,
    );
    expect(anonComment.created_by).not.toBe(ownerA.id);

    const anonFollow = await updatesService.setFollow(
      publicLinkPageAId,
      { workspace_id: wsAId, following: true, user_id: ownerA.id },
      null,
      false,
    );
    expect(anonFollow.user_id).not.toBe(ownerA.id);

    await expect(
      updatesService.recordSuggestionEvent(
        privatePageAId,
        {
          workspace_id: wsAId,
          suggestion_id: createUuidV7(),
          action: 'accepted',
          inserted_text: '',
          deleted_text: '',
          author_id: ownerA.id,
        },
        null,
        true,
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  // =========================================================================
  // BUG-031: Cross-Tenant SSO/SCIM Takeover, OIDC SSRF Redirect, Open Redirect & SAML XML DoS
  // =========================================================================

  it('BUG-031 (1 & 2): blocks cross-tenant SSO global account takeover, SCIM takeover, global email overwrite & global session revocation', async () => {
    const { privateKeyPem, certificatePem } = generateSelfSignedRsaX509('rogue-idp.tenant-b.test');
    const certBody = certificatePem
      .replace(/-----BEGIN CERTIFICATE-----/g, '')
      .replace(/-----END CERTIFICATE-----/g, '')
      .replace(/\s+/g, '');

    const rogueIdpXml = `<?xml version="1.0" encoding="UTF-8"?>
<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" entityID="https://rogue-idp.tenant-b.test/saml">
  <md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <md:KeyDescriptor use="signing">
      <ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certBody}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>
    </md:KeyDescriptor>
    <md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://rogue-idp.tenant-b.test/sso"/>
  </md:IDPSSODescriptor>
</md:EntityDescriptor>`;

    // Tenant B configures its own SAML IdP
    const createProvB = await strictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${wsBId}/sso/providers`,
      headers: { cookie: outsiderB.cookie },
      payload: {
        protocol: 'saml',
        name: 'Rogue Tenant B IdP',
        saml_metadata_xml: rogueIdpXml,
      },
    });
    expect(createProvB.statusCode, createProvB.body).toBe(201);
    const provB = createProvB.json() as {
      id: string;
      sp_acs_url: string;
      saml_sp_entity_id: string;
    };

    const signSamlForEmail = async (email: string) => {
      const init = await strictApp.inject({
        method: 'POST',
        url: `/api/auth/sso/${provB.id}/initiate`,
        payload: { redirect_to: '/app' },
      });
      expect(init.statusCode).toBe(200);
      const { state, request_id: requestId } = init.json() as {
        state: string;
        request_id: string;
      };
      const assertionId = `_rogue_${createUuidV7().slice(-8)}`;
      const nowIso = new Date().toISOString();
      const notBefore = new Date(Date.now() - 30_000).toISOString();
      const notOnOrAfter = new Date(Date.now() + 5 * 60_000).toISOString();
      const unsignedAssertion =
        `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${assertionId}" Version="2.0" IssueInstant="${nowIso}">` +
        `<saml:Issuer>https://rogue-idp.tenant-b.test/saml</saml:Issuer>` +
        `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${email}</saml:NameID>` +
        `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">` +
        `<saml:SubjectConfirmationData InResponseTo="${requestId}" Recipient="${provB.sp_acs_url}" NotOnOrAfter="${notOnOrAfter}"/>` +
        `</saml:SubjectConfirmation></saml:Subject>` +
        `<saml:Conditions NotBefore="${notBefore}" NotOnOrAfter="${notOnOrAfter}">` +
        `<saml:AudienceRestriction><saml:Audience>${provB.saml_sp_entity_id}</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
        `</saml:Assertion>`;
      const sigXml = buildEnvelopedRsaSha256SignatureXml({
        targetXml: unsignedAssertion,
        targetId: assertionId,
        privateKeyPem,
        certificatePem,
      });
      const signedAssertion = unsignedAssertion.replace(
        '</saml:Issuer>',
        `</saml:Issuer>${sigXml}`,
      );
      const xml =
        `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="_resp_${assertionId}" Version="2.0" ` +
        `IssueInstant="${nowIso}" Destination="${provB.sp_acs_url}" InResponseTo="${requestId}">` +
        `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>` +
        `${signedAssertion}</samlp:Response>`;

      return strictApp.inject({
        method: 'POST',
        url: `/api/auth/sso/saml/${provB.id}/acs`,
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        payload: new URLSearchParams({
          SAMLResponse: Buffer.from(xml, 'utf8').toString('base64'),
          RelayState: state,
        }).toString(),
      });
    };

    // 1A. Tenant B without verified domain CANNOT authenticate ownerA -> 403 unverified_sso_domain
    const takeoverAttempt1 = await signSamlForEmail(ownerA.email);
    expect(takeoverAttempt1.statusCode).toBe(403);
    expect(takeoverAttempt1.json().details?.reason).toBe('unverified_sso_domain');

    // 1B. Even if Tenant B claims `tenant-a.test` (before Tenant A claimed it) AND adds ownerA to wsB,
    //     cross-tenant SSO MUST STILL reject with 403 cross_tenant_sso_blocked!
    const claimDomainB = await strictApp.inject({
      method: 'PUT',
      url: `/api/workspaces/${wsBId}/security/policy`,
      headers: { cookie: outsiderB.cookie },
      payload: {
        allowed_email_domains: [{ domain: 'tenant-a.test', auto_join: false, verified: true }],
      },
    });
    expect(claimDomainB.statusCode).toBe(200);

    const takeoverAttempt2 = await signSamlForEmail(ownerA.email);
    expect(takeoverAttempt2.statusCode).toBe(403);
    expect(takeoverAttempt2.json().details?.reason).toBe('cross_tenant_sso_blocked');

    // 1C. Exclusive verified domain conflict: once Tenant B claims `exclusive-b.test`, Tenant A gets 409
    const exclDomain = `excl-${createUuidV7().slice(-6)}.test`;
    expect(
      (
        await strictApp.inject({
          method: 'PUT',
          url: `/api/workspaces/${wsBId}/security/policy`,
          headers: { cookie: outsiderB.cookie },
          payload: {
            allowed_email_domains: [{ domain: exclDomain, auto_join: false, verified: true }],
          },
        })
      ).statusCode,
    ).toBe(200);

    const duplicateClaimA = await strictApp.inject({
      method: 'PUT',
      url: `/api/workspaces/${wsAId}/security/policy`,
      headers: { cookie: ownerA.cookie },
      payload: {
        allowed_email_domains: [{ domain: exclDomain, auto_join: false, verified: true }],
      },
    });
    expect(duplicateClaimA.statusCode).toBe(409);

    // 2. SCIM Cross-Tenant Isolation
    const scimTokBRes = await strictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${wsBId}/scim/tokens`,
      headers: { cookie: outsiderB.cookie },
      payload: { name: 'Tenant B SCIM' },
    });
    expect(scimTokBRes.statusCode).toBe(201);
    const scimBearerB = (scimTokBRes.json() as { bearer_token: string }).bearer_token;
    const scimHeadersB = {
      authorization: `Bearer ${scimBearerB}`,
      'content-type': 'application/scim+json',
    };

    // 2A. SCIM POST /Users with ownerA.email fails with 403 (unverified domain / belongs to wsA)
    const scimAttachVictim = await strictApp.inject({
      method: 'POST',
      url: '/scim/v2/Users',
      headers: scimHeadersB,
      payload: { userName: ownerA.email, displayName: 'Hijacked Owner', active: true },
    });
    expect(scimAttachVictim.statusCode).toBe(403);

    // 2B. Even if ownerA is explicitly added as a member of wsB, wsB SCIM CANNOT overwrite
    //     ownerA's global login email or revoke ownerA's global session on wsA!
    const addOwnerToB = await strictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${wsBId}/members`,
      headers: { cookie: outsiderB.cookie },
      payload: { user_id: ownerA.id, role: 'member' },
    });
    expect(addOwnerToB.statusCode).toBe(201);

    const scimOverwriteEmailPatch = await strictApp.inject({
      method: 'PATCH',
      url: `/scim/v2/Users/${ownerA.id}`,
      headers: scimHeadersB,
      payload: {
        Operations: [{ op: 'replace', path: 'userName', value: 'pwned@attacker.test' }],
      },
    });
    expect(scimOverwriteEmailPatch.statusCode).toBe(403);

    const scimOverwriteEmailPut = await strictApp.inject({
      method: 'PUT',
      url: `/scim/v2/Users/${ownerA.id}`,
      headers: scimHeadersB,
      payload: { userName: 'pwned2@attacker.test', displayName: 'Pwned', active: true },
    });
    expect(scimOverwriteEmailPut.statusCode).toBe(403);

    // Verify global email was untouched
    const ownerRow = await db
      .selectFrom('user')
      .select(['email'])
      .where('id', '=', ownerA.id)
      .executeTakeFirstOrThrow();
    expect(ownerRow.email).toBe(ownerA.email);

    // SCIM deactivate (`active: false`) and DELETE in wsB MUST NOT revoke ownerA's global session on wsA
    const scimDeactivate = await strictApp.inject({
      method: 'PATCH',
      url: `/scim/v2/Users/${ownerA.id}`,
      headers: scimHeadersB,
      payload: { Operations: [{ op: 'replace', path: 'active', value: false }] },
    });
    expect(scimDeactivate.statusCode).toBe(200);

    const ownerSessionAfterDeactivate = await strictApp.inject({
      method: 'GET',
      url: `/internal/pages/${privatePageAId}?workspace_id=${wsAId}`,
      headers: { cookie: ownerA.cookie },
    });
    expect(ownerSessionAfterDeactivate.statusCode).toBe(200);

    const scimDelete = await strictApp.inject({
      method: 'DELETE',
      url: `/scim/v2/Users/${ownerA.id}`,
      headers: scimHeadersB,
    });
    expect(scimDelete.statusCode).toBe(204);

    const ownerSessionAfterDelete = await strictApp.inject({
      method: 'GET',
      url: `/internal/pages/${privatePageAId}?workspace_id=${wsAId}`,
      headers: { cookie: ownerA.cookie },
    });
    expect(ownerSessionAfterDelete.statusCode).toBe(200);
  });

  it('BUG-031 (3, 4 & 5): blocks OIDC redirect SSRF, unvalidated discovery endpoints, SSO open redirects, and SAML XML DoS', async () => {
    // 3A. OIDC guardedFetch uses `redirect: 'manual'` and re-validates every redirect hop against SSRF
    let observedRedirectMode: string | undefined;
    await expect(
      discoverOidcConfiguration('https://idp.public-oidc.example', {
        resolveDns: async (hostname) => {
          if (hostname === 'idp.public-oidc.example') {
            return [{ address: '93.184.216.34', family: 4 }];
          }
          return [{ address: '127.0.0.1', family: 4 }];
        },
        fetchFn: async (_url, init) => {
          observedRedirectMode = init?.redirect;
          return new Response(null, {
            status: 302,
            headers: { location: 'http://169.254.169.254/latest/meta-data/' },
          });
        },
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(observedRedirectMode).toBe('manual');

    // 3B. Discovery document with internal/malicious authorization_endpoint is rejected
    await expect(
      discoverOidcConfiguration('https://idp.public-oidc.example', {
        resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              issuer: 'https://idp.public-oidc.example',
              authorization_endpoint: 'http://127.0.0.1:8080/internal-admin',
              token_endpoint: 'https://idp.public-oidc.example/token',
              jwks_uri: 'https://idp.public-oidc.example/jwks',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      discoverOidcConfiguration('https://idp.public-oidc.example', {
        resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              issuer: 'https://idp.public-oidc.example',
              authorization_endpoint: 'javascript:alert(1)',
              token_endpoint: 'https://idp.public-oidc.example/token',
              jwks_uri: 'https://idp.public-oidc.example/jwks',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    // 4. SSO Open Redirect blocked on GET & POST /api/auth/sso/:providerId/initiate
    const { certificatePem } = generateSelfSignedRsaX509('redirect-test.test');
    const provRes = await strictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${wsAId}/sso/providers`,
      headers: { cookie: ownerA.cookie },
      payload: {
        protocol: 'saml',
        name: 'Open Redirect Guard SAML',
        saml_idp_entity_id: 'https://idp.redirect-test.test/saml',
        saml_sso_url: 'https://idp.redirect-test.test/sso',
        saml_idp_certificate_pem: certificatePem,
      },
    });
    expect(provRes.statusCode, provRes.body).toBe(201);
    const provId = (provRes.json() as { id: string }).id;

    for (const badRedirect of [
      'https://evil.example/phish',
      'http://evil.example/',
      '//evil.example/path',
      '/\\evil.example/path',
      'javascript:alert(1)',
      '/ok\r\nSet-Cookie: evil=1',
    ]) {
      const postBad = await strictApp.inject({
        method: 'POST',
        url: `/api/auth/sso/${provId}/initiate`,
        payload: { redirect_to: badRedirect },
      });
      expect(postBad.statusCode, `POST allowed open redirect "${badRedirect}"`).toBe(400);

      const getBad = await strictApp.inject({
        method: 'GET',
        url: `/api/auth/sso/${provId}/initiate?redirect_to=${encodeURIComponent(badRedirect)}`,
      });
      expect(getBad.statusCode, `GET allowed open redirect "${badRedirect}"`).toBe(400);
    }

    // Safe relative path succeeds
    const safeInit = await strictApp.inject({
      method: 'POST',
      url: `/api/auth/sso/${provId}/initiate`,
      payload: { redirect_to: '/app/workspace?tab=settings#security' },
    });
    expect(safeInit.statusCode).toBe(200);

    // 5. SAML XML Parser DoS: nesting depth limit & out-of-range Unicode codepoints return 400 (never 500 RangeError)
    const deepXml = `${'<a>'.repeat(100)}boom${'</a>'.repeat(100)}`;
    expect(() => parseStrictXml(deepXml)).toThrow(/nesting depth/i);

    for (const badCodepointXml of [
      '<root>&#9999999999;</root>',
      '<root>&#x110000;</root>',
      '<root>&#xD800;</root>',
      '<root attr="&#xFFFFFFFF;"/>',
    ]) {
      expect(() => parseStrictXml(badCodepointXml)).toThrow(/character reference/i);
    }

    // Also verify via HTTP endpoint (returns 400 validation_error, never 500)
    const deepHttp = await strictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${wsAId}/sso/saml/parse-metadata`,
      headers: { cookie: ownerA.cookie },
      payload: { metadata_xml: deepXml },
    });
    expect(deepHttp.statusCode).toBe(400);

    const badCpHttp = await strictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${wsAId}/sso/saml/parse-metadata`,
      headers: { cookie: ownerA.cookie },
      payload: { metadata_xml: '<EntityDescriptor entityID="&#x110000;"/>' },
    });
    expect(badCpHttp.statusCode).toBe(400);
  });
});
