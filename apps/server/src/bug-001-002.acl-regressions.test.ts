import { createUuidV7, WorkspaceSchema } from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import { IdentityService } from './modules/identity/service.js';
import { PermissionsService } from './modules/permissions/service.js';
import { authenticateHocuspocusRoom, createRealtimeBundle } from './realtime/hocuspocus.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

describe('BUG-001 & BUG-002 — Anonymous API ACL & Strict WebSocket Auth Regressions', () => {
  let db: Kysely<Database>;
  let authAdapter: BetterAuthAdapter;
  let identityService: IdentityService;
  let permissionsService: PermissionsService;
  let nonStrictApp: FastifyInstance;
  let strictApp: FastifyInstance;
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  async function signUpUser(tag: string, name: string) {
    const email = `bug-acl-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
    const res = await nonStrictApp.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, password: 'SecurePassword123!', name },
    });
    expect(res.statusCode, res.body).toBe(201);
    const body = res.json() as { user: { id: string; email: string } };
    createdUserIds.push(body.user.id);
    const setCookieHeader = res.headers['set-cookie'];
    const cookies = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader ?? ''];
    const cookie = cookies
      .map((c) => c.split(';')[0] ?? '')
      .filter(Boolean)
      .join('; ');
    return { id: body.user.id, email: body.user.email, cookie };
  }

  async function createWorkspace(name: string, ownerCookie?: string): Promise<string> {
    if (ownerCookie) {
      const res = await nonStrictApp.inject({
        method: 'POST',
        url: '/internal/workspaces',
        headers: { cookie: ownerCookie },
        payload: {
          name,
          slug: `bug-acl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        },
      });
      expect(res.statusCode, res.body).toBe(201);
      const ws = WorkspaceSchema.parse(res.json());
      createdWorkspaceIds.push(ws.id);
      return ws.id;
    }
    const id = createUuidV7();
    await db
      .insertInto('workspace')
      .values({
        id,
        name,
        slug: `bug-acl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      })
      .execute();
    createdWorkspaceIds.push(id);
    return id;
  }

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    authAdapter = new BetterAuthAdapter({
      db,
      secret: 'test-bug-001-002-secret-minimum-32-bytes-long',
      baseUrl: 'http://localhost:3001',
    });
    identityService = new IdentityService(db);
    permissionsService = new PermissionsService(db, identityService);
    nonStrictApp = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        requireAuth: false,
      },
      authAdapter,
      enableReminderScheduler: false,
      enableAutomationWorker: false,
    });
    strictApp = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        requireAuth: true,
      },
      authAdapter,
      enableReminderScheduler: false,
      enableAutomationWorker: false,
    });
  });

  afterAll(async () => {
    for (const wsId of createdWorkspaceIds) {
      await db.deleteFrom('workspace').where('id', '=', wsId).execute();
    }
    for (const uid of createdUserIds) {
      await db.deleteFrom('user').where('id', '=', uid).execute();
    }
    await nonStrictApp.close();
    await strictApp.close();
    await db.destroy();
  });

  it('BUG-001: enforces ACL for anonymous API requests even when REQUIRE_AUTH=false', async () => {
    const owner = await signUpUser('owner', 'ACL Owner');
    const wsId = await createWorkspace('Private Membered Workspace', owner.cookie);

    // Add owner as workspace member so workspace is no longer legacy-open
    const addMember = await nonStrictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${wsId}/members`,
      headers: { cookie: owner.cookie },
      payload: { user_id: owner.id, role: 'workspace_owner' },
    });
    expect(addMember.statusCode, addMember.body).toBe(201);

    // Owner creates a private page and a public-link page
    const privRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, title: 'Top Secret Private Page' },
    });
    expect(privRes.statusCode, privRes.body).toBe(201);
    const privPageId = (privRes.json() as { id: string }).id;

    const pubRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, title: 'Public Link Page' },
    });
    expect(pubRes.statusCode, pubRes.body).toBe(201);
    const pubPageId = (pubRes.json() as { id: string }).id;

    const ruleRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/api/permissions/rules',
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        block_id: pubPageId,
        subject_type: 'public_link',
        subject_id: null,
        level: 'can_view',
      },
    });
    expect(ruleRes.statusCode, ruleRes.body).toBe(200);

    // Anonymous GET to private page in non-strict mode (no x-actor-id, no x-public-link) MUST fail closed
    const anonPrivGet = await nonStrictApp.inject({
      method: 'GET',
      url: `/internal/pages/${privPageId}?workspace_id=${wsId}`,
    });
    expect(anonPrivGet.statusCode).toBe(404);
    expect(anonPrivGet.body).not.toContain('Top Secret Private Page');

    // Anonymous list MUST hide private page while keeping public-link page
    const anonList = await nonStrictApp.inject({
      method: 'GET',
      url: `/internal/workspaces/${wsId}/pages`,
    });
    expect(anonList.statusCode).toBe(200);
    const listedIds = (anonList.json() as { results: Array<{ id: string }> }).results.map(
      (p) => p.id,
    );
    expect(listedIds).not.toContain(privPageId);
    expect(listedIds).toContain(pubPageId);

    // Anonymous GET to public-link page succeeds (explicit public_link rule)
    const anonPubGet = await nonStrictApp.inject({
      method: 'GET',
      url: `/internal/pages/${pubPageId}?workspace_id=${wsId}`,
    });
    expect(anonPubGet.statusCode).toBe(200);

    // Anonymous root page creation in membered workspace MUST be rejected
    const anonCreate = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: { workspace_id: wsId, title: 'Unauthorized Root Page' },
    });
    expect(anonCreate.statusCode).toBe(403);

    // Legacy 0-member workspace with a restricted page ALSO denies anonymous read
    const legacyWsId = await createWorkspace('Legacy With Restricted Page');
    const legacyPrivRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: legacyWsId, title: 'Restricted Legacy Secret' },
    });
    expect(legacyPrivRes.statusCode, legacyPrivRes.body).toBe(201);
    const legacyPrivPageId = (legacyPrivRes.json() as { id: string }).id;
    const restrictRes = await nonStrictApp.inject({
      method: 'PATCH',
      url: `/internal/pages/${legacyPrivPageId}`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: legacyWsId, restrict_access: true },
    });
    expect(restrictRes.statusCode, restrictRes.body).toBe(200);
    expect((restrictRes.json() as { restrict_access: boolean }).restrict_access).toBe(true);
    const anonLegacyPriv = await nonStrictApp.inject({
      method: 'GET',
      url: `/internal/pages/${legacyPrivPageId}?workspace_id=${legacyWsId}`,
    });
    expect(anonLegacyPriv.statusCode).toBe(404);
    expect(anonLegacyPriv.body).not.toContain('Restricted Legacy Secret');

    // Legacy 0-member workspace with explicit rule (no public_link) denies anonymous read
    const legacyRuledRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: { workspace_id: legacyWsId, title: 'Ruled Legacy Secret' },
    });
    expect(legacyRuledRes.statusCode, legacyRuledRes.body).toBe(201);
    const legacyRuledPageId = (legacyRuledRes.json() as { id: string }).id;
    await nonStrictApp.inject({
      method: 'POST',
      url: '/api/permissions/rules',
      payload: {
        workspace_id: legacyWsId,
        block_id: legacyRuledPageId,
        subject_type: 'user',
        subject_id: owner.id,
        level: 'full_access',
      },
    });
    const anonLegacyRuled = await nonStrictApp.inject({
      method: 'GET',
      url: `/internal/pages/${legacyRuledPageId}?workspace_id=${legacyWsId}`,
    });
    expect(anonLegacyRuled.statusCode).toBe(404);

    // Guest-invites list/create/revoke MUST also enforce ACL when anonymous
    const inviteCreate = await nonStrictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${wsId}/guest-invites`,
      headers: { cookie: owner.cookie },
      payload: { block_id: privPageId, email: 'secret-guest@example.com', level: 'can_view' },
    });
    expect(inviteCreate.statusCode, inviteCreate.body).toBe(201);
    const inviteId = (inviteCreate.json() as { id: string }).id;

    const anonInviteList = await nonStrictApp.inject({
      method: 'GET',
      url: `/api/workspaces/${wsId}/guest-invites`,
    });
    expect(anonInviteList.statusCode).toBe(200);
    expect((anonInviteList.json() as { results: unknown[] }).results).toHaveLength(0);

    const anonInviteCreate = await nonStrictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${wsId}/guest-invites`,
      payload: { block_id: privPageId, email: 'attacker@example.com', level: 'can_edit' },
    });
    expect(anonInviteCreate.statusCode).toBe(404);

    const anonInviteDelete = await nonStrictApp.inject({
      method: 'DELETE',
      url: `/api/workspaces/${wsId}/guest-invites/${inviteId}`,
    });
    expect(anonInviteDelete.statusCode).toBe(404);

    // Strict mode (REQUIRE_AUTH=true) rejects unauthenticated GET with 401 and spoofed public link with 404
    const strictAnon = await strictApp.inject({
      method: 'GET',
      url: `/internal/pages/${privPageId}?workspace_id=${wsId}`,
    });
    expect(strictAnon.statusCode).toBe(401);

    const strictSpoofedPublicLink = await strictApp.inject({
      method: 'GET',
      url: `/internal/pages/${privPageId}?workspace_id=${wsId}`,
      headers: { 'x-public-link': 'true' },
    });
    expect(strictSpoofedPublicLink.statusCode).toBe(404);
  });

  it('BUG-002: rejects anonymous and spoofed-token WebSocket room connections in strict auth mode for legacy and member workspaces', async () => {
    const member = await signUpUser('ws-member', 'WS Member');
    const legacyWsId = await createWorkspace('Legacy Open WS Workspace');
    const memberWsId = await createWorkspace('Membered WS Workspace', member.cookie);

    const addMember = await nonStrictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${memberWsId}/members`,
      headers: { cookie: member.cookie },
      payload: { user_id: member.id, role: 'workspace_owner' },
    });
    expect(addMember.statusCode, addMember.body).toBe(201);

    const legacyPageRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: { workspace_id: legacyWsId, title: 'Legacy WS Page' },
    });
    expect(legacyPageRes.statusCode, legacyPageRes.body).toBe(201);
    const legacyPageId = (legacyPageRes.json() as { id: string }).id;

    const memberPageRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: member.cookie },
      payload: { workspace_id: memberWsId, title: 'Member WS Page' },
    });
    expect(memberPageRes.statusCode, memberPageRes.body).toBe(201);
    const memberPageId = (memberPageRes.json() as { id: string }).id;

    const makeConn = () => ({ readOnly: false }) as { readOnly: boolean };

    // Anonymous connection to legacy-open workspace MUST fail in strict mode
    await expect(
      authenticateHocuspocusRoom(
        permissionsService,
        authAdapter,
        {
          documentName: `page:${legacyWsId}:${legacyPageId}`,
          token: '',
          requestHeaders: {},
          connection: makeConn() as never,
        },
        { db, requireAuth: true },
      ),
    ).rejects.toThrow(/authentication required/i);

    // Spoofed `actor:` token to legacy-open workspace MUST fail in strict mode
    await expect(
      authenticateHocuspocusRoom(
        permissionsService,
        authAdapter,
        {
          documentName: `page:${legacyWsId}:${legacyPageId}`,
          token: `actor:${createUuidV7()}`,
          requestHeaders: {},
          connection: makeConn() as never,
        },
        { db, requireAuth: true },
      ),
    ).rejects.toThrow(/authentication required/i);

    // Anonymous and spoofed `actor:` token to member workspace MUST fail in strict mode
    await expect(
      authenticateHocuspocusRoom(
        permissionsService,
        authAdapter,
        {
          documentName: `page:${memberWsId}:${memberPageId}`,
          token: '',
          requestHeaders: {},
          connection: makeConn() as never,
        },
        { db, requireAuth: true },
      ),
    ).rejects.toThrow(/authentication required/i);

    await expect(
      authenticateHocuspocusRoom(
        permissionsService,
        authAdapter,
        {
          documentName: `page:${memberWsId}:${memberPageId}`,
          token: `actor:${member.id}`,
          requestHeaders: {},
          connection: makeConn() as never,
        },
        { db, requireAuth: true },
      ),
    ).rejects.toThrow(/authentication required/i);

    // Valid authenticated session succeeds for both legacy and member workspaces in strict mode
    const legacyAuthed = await authenticateHocuspocusRoom(
      permissionsService,
      authAdapter,
      {
        documentName: `page:${legacyWsId}:${legacyPageId}`,
        token: '',
        requestHeaders: { cookie: member.cookie },
        connection: makeConn() as never,
      },
      { db, requireAuth: true },
    );
    expect(legacyAuthed.actorId).toBe(member.id);
    expect(legacyAuthed.readOnly).toBe(false);

    const memberAuthed = await authenticateHocuspocusRoom(
      permissionsService,
      authAdapter,
      {
        documentName: `page:${memberWsId}:${memberPageId}`,
        token: '',
        requestHeaders: { cookie: member.cookie },
        connection: makeConn() as never,
      },
      { db, requireAuth: true },
    );
    expect(memberAuthed.actorId).toBe(member.id);
    expect(memberAuthed.readOnly).toBe(false);

    // Verify createRealtimeBundle forwards requireAuth cleanly into the ACL hook
    const bundle = createRealtimeBundle({
      db,
      permissionsService,
      authAdapter,
      requireAuth: true,
    });
    try {
      const aclExt = bundle.server.configuration.extensions.find(
        (ext) => ext.extensionName === 'yesson-acl-auth',
      );
      expect(aclExt?.onAuthenticate).toBeDefined();
      await expect(
        aclExt!.onAuthenticate!({
          documentName: `page:${legacyWsId}:${legacyPageId}`,
          token: '',
          requestHeaders: {},
          connection: makeConn() as never,
        } as never),
      ).rejects.toThrow(/authentication required/i);
    } finally {
      await bundle.close();
    }
  });
});
