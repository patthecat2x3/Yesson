import crypto from 'node:crypto';
import { createUuidV7 } from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { IdentityService } from './modules/identity/service.js';
import { IntegrationsService, hashSecret } from './modules/integrations/service.js';
import { PermissionsService } from './modules/permissions/service.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');
  return { verifier, challenge };
}

describe('P-M08-01 — Notion-Compatible Public REST API (/v1/*), Integrations & OAuth 2.1 + PKCE', () => {
  let app: FastifyInstance;
  let db: Kysely<Database>;

  let workspaceId: string;
  let ownerUserId: string;
  let memberUserId: string;

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    app = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        requireAuth: false,
      },
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
    });

    workspaceId = createUuidV7();
    ownerUserId = createUuidV7();
    memberUserId = createUuidV7();
    const runTag = crypto.randomBytes(6).toString('hex');
    const now = new Date();

    await db
      .insertInto('workspace')
      .values({
        id: workspaceId,
        slug: `ms08-ws-${runTag}`,
        name: 'MS-08 Public API Workspace',
        created_at: now,
        updated_at: now,
      })
      .execute();

    await db
      .insertInto('user')
      .values([
        {
          id: ownerUserId,
          email: `owner-${runTag}@yesson.test`,
          email_verified: true,
          name: 'Workspace Owner',
          avatar_url: null,
          is_bot: false,
          created_at: now,
          updated_at: now,
        },
        {
          id: memberUserId,
          email: `member-${runTag}@yesson.test`,
          email_verified: true,
          name: 'Workspace Member',
          avatar_url: null,
          is_bot: false,
          created_at: now,
          updated_at: now,
        },
      ])
      .execute();

    await db
      .insertInto('workspace_member')
      .values([
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: ownerUserId,
          role: 'workspace_owner',
          created_at: now,
          updated_at: now,
        },
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: memberUserId,
          role: 'member',
          created_at: now,
          updated_at: now,
        },
      ])
      .execute();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (db) await db.destroy();
  });

  // ---------------------------------------------------------------------------
  // Suite A: Integrations CRUD & Secret Security
  // ---------------------------------------------------------------------------

  it('Suite A: creates internal integration with hashed secret, isolated bot user, rotation & delete cleanup', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'Suite A Bot',
        description: 'Internal automation bot',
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
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json() as {
      integration: { id: string; bot_user_id: string; name: string };
      secret: string;
    };
    expect(created.secret).toMatch(/^ysn_sec_/);

    // Verify DB stores ONLY SHA-256 hash, never plaintext
    const tokenRows = await db
      .selectFrom('integration_token')
      .selectAll()
      .where('integration_app_id', '=', created.integration.id)
      .execute();
    expect(tokenRows).toHaveLength(1);
    expect(tokenRows[0]!.token_hash).toBe(hashSecret(created.secret));
    expect(tokenRows[0]!.token_hash).not.toBe(created.secret);

    // Verify bot user has is_bot = true and ZERO workspace_member rows
    const botUser = await db
      .selectFrom('user')
      .selectAll()
      .where('id', '=', created.integration.bot_user_id)
      .executeTakeFirstOrThrow();
    expect(botUser.is_bot).toBe(true);

    const botMembership = await db
      .selectFrom('workspace_member')
      .selectAll()
      .where('user_id', '=', created.integration.bot_user_id)
      .execute();
    expect(botMembership).toHaveLength(0);

    // Call /v1/users/me with initial secret
    const me1 = await app.inject({
      method: 'GET',
      url: '/v1/users/me',
      headers: {
        authorization: `Bearer ${created.secret}`,
        'notion-version': '2026-12-01',
      },
    });
    expect(me1.statusCode).toBe(200);
    expect(me1.json()).toMatchObject({
      object: 'user',
      id: created.integration.bot_user_id,
      type: 'bot',
      name: 'Suite A Bot',
    });

    // Rotate secret -> old secret returns 401 unauthorized, new secret succeeds
    const rotateRes = await app.inject({
      method: 'POST',
      url: `/api/integrations/${created.integration.id}/rotate-secret`,
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId },
    });
    expect(rotateRes.statusCode).toBe(200);
    const rotated = rotateRes.json() as { secret: string };
    expect(rotated.secret).not.toBe(created.secret);

    const oldAttempt = await app.inject({
      method: 'GET',
      url: '/v1/users/me',
      headers: {
        authorization: `Bearer ${created.secret}`,
        'notion-version': '2026-12-01',
      },
    });
    expect(oldAttempt.statusCode).toBe(401);
    expect(oldAttempt.json()).toMatchObject({ object: 'error', status: 401, code: 'unauthorized' });

    const newAttempt = await app.inject({
      method: 'GET',
      url: '/v1/users/me',
      headers: {
        authorization: `Bearer ${rotated.secret}`,
        'notion-version': '2026-12-01',
      },
    });
    expect(newAttempt.statusCode).toBe(200);

    // Connect to a page, then delete integration -> permission_rule rows cleaned up
    const pageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, title: 'Suite A Temp Page', type: 'page' },
    });
    const pageId = (pageRes.json() as { id: string }).id;

    const connRes = await app.inject({
      method: 'POST',
      url: `/api/pages/${pageId}/connections`,
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, integration_app_id: created.integration.id },
    });
    expect(connRes.statusCode).toBe(201);

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/integrations/${created.integration.id}?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': ownerUserId },
    });
    expect(delRes.statusCode).toBe(200);

    const leftoverRules = await db
      .selectFrom('permission_rule')
      .selectAll()
      .where('subject_id', '=', created.integration.bot_user_id)
      .execute();
    expect(leftoverRules).toHaveLength(0);
  });

  // ---------------------------------------------------------------------------
  // Suite B: OAuth 2.1 + PKCE (S256)
  // ---------------------------------------------------------------------------

  it('Suite B: enforces OAuth 2.1 + PKCE S256, code replay revocation, refresh rotation & revoke', async () => {
    const pageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, title: 'OAuth Shared Page', type: 'page' },
    });
    const sharedPageId = (pageRes.json() as { id: string }).id;

    const createOAuth = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'External OAuth App',
        kind: 'public_oauth',
        redirect_uris: ['https://app.example.com/callback'],
        capabilities: {
          read_content: true,
          insert_content: true,
          update_content: true,
          read_comments: false,
          insert_comments: false,
          read_user_info: 'no_email',
        },
      },
    });
    expect(createOAuth.statusCode).toBe(201);
    const oauthCreated = createOAuth.json() as {
      integration: { id: string; bot_user_id: string; oauth_client: { client_id: string } };
      client_secret: string;
    };
    const clientId = oauthCreated.integration.oauth_client.client_id;
    const clientSecret = oauthCreated.client_secret;
    const basicHeader = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;

    // Authorize with PKCE S256
    const pkce = createPkcePair();
    const authRes = await app.inject({
      method: 'POST',
      url: '/oauth/authorize',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        client_id: clientId,
        redirect_uri: 'https://app.example.com/callback',
        response_type: 'code',
        code_challenge: pkce.challenge,
        code_challenge_method: 'S256',
        state: 'xyz-state-123',
        selected_page_ids: [sharedPageId],
      },
    });
    expect(authRes.statusCode).toBe(200);
    const { code, state } = authRes.json() as { code: string; state: string };
    expect(state).toBe('xyz-state-123');

    // Wrong code_verifier rejected (400)
    const badVerifierRes = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: { authorization: basicHeader },
      payload: {
        grant_type: 'authorization_code',
        code,
        redirect_uri: 'https://app.example.com/callback',
        code_verifier: 'wrong-verifier-that-is-at-least-43-characters-long-12345',
      },
    });
    expect(badVerifierRes.statusCode).toBe(400);

    // Correct code_verifier succeeds and connects selected_page_ids
    const tokenRes = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: { authorization: basicHeader },
      payload: {
        grant_type: 'authorization_code',
        code,
        redirect_uri: 'https://app.example.com/callback',
        code_verifier: pkce.verifier,
      },
    });
    expect(tokenRes.statusCode).toBe(200);
    const tokens = tokenRes.json() as {
      access_token: string;
      refresh_token: string;
      token_type: string;
      bot_id: string;
      workspace_id: string;
    };
    expect(tokens.token_type).toBe('bearer');
    expect(tokens.bot_id).toBe(oauthCreated.integration.bot_user_id);
    expect(tokens.workspace_id).toBe(workspaceId);

    // Access token can read selected page
    const pageGet = await app.inject({
      method: 'GET',
      url: `/v1/pages/${sharedPageId}`,
      headers: {
        authorization: `Bearer ${tokens.access_token}`,
        'notion-version': '2026-12-01',
      },
    });
    expect(pageGet.statusCode).toBe(200);

    // Refresh token rotation
    const refreshRes = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: { authorization: basicHeader },
      payload: {
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
      },
    });
    expect(refreshRes.statusCode).toBe(200);
    const rotatedTokens = refreshRes.json() as { access_token: string; refresh_token: string };
    expect(rotatedTokens.refresh_token).not.toBe(tokens.refresh_token);

    // Old refresh token is invalidated
    const staleRefresh = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: { authorization: basicHeader },
      payload: {
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
      },
    });
    expect(staleRefresh.statusCode).toBe(400);

    // Authorization code replay rejected AND revokes entire grant (RFC 9700)
    const replayRes = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: { authorization: basicHeader },
      payload: {
        grant_type: 'authorization_code',
        code,
        redirect_uri: 'https://app.example.com/callback',
        code_verifier: pkce.verifier,
      },
    });
    expect(replayRes.statusCode).toBe(400);

    // Previously valid rotated access token is now revoked (401 unauthorized)
    const afterReplay = await app.inject({
      method: 'GET',
      url: `/v1/pages/${sharedPageId}`,
      headers: {
        authorization: `Bearer ${rotatedTokens.access_token}`,
        'notion-version': '2026-12-01',
      },
    });
    expect(afterReplay.statusCode).toBe(401);

    // Fresh OAuth flow + explicit /oauth/revoke
    const pkce2 = createPkcePair();
    const authRes2 = await app.inject({
      method: 'POST',
      url: '/oauth/authorize',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        client_id: clientId,
        redirect_uri: 'https://app.example.com/callback',
        response_type: 'code',
        code_challenge: pkce2.challenge,
        code_challenge_method: 'S256',
        selected_page_ids: [sharedPageId],
      },
    });
    const tokenRes2 = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: { authorization: basicHeader },
      payload: {
        grant_type: 'authorization_code',
        code: (authRes2.json() as { code: string }).code,
        redirect_uri: 'https://app.example.com/callback',
        code_verifier: pkce2.verifier,
      },
    });
    const access2 = (tokenRes2.json() as { access_token: string }).access_token;

    const revokeRes = await app.inject({
      method: 'POST',
      url: '/oauth/revoke',
      headers: { authorization: basicHeader },
      payload: { token: access2 },
    });
    expect(revokeRes.statusCode).toBe(200);

    const afterRevoke = await app.inject({
      method: 'GET',
      url: `/v1/pages/${sharedPageId}`,
      headers: {
        authorization: `Bearer ${access2}`,
        'notion-version': '2026-12-01',
      },
    });
    expect(afterRevoke.statusCode).toBe(401);
  });

  // ---------------------------------------------------------------------------
  // Suite C: Strict ACL & Zero-Leak Matrix (404 object_not_found, NEVER 403)
  // ---------------------------------------------------------------------------

  it('Suite C: enforces zero-leak bot ACL isolation (404 object_not_found on unconnected, restricted, public_link & legacy workspaces)', async () => {
    const createPage = async (title: string, parentId?: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/pages',
        headers: { 'x-actor-id': ownerUserId },
        payload: {
          workspace_id: workspaceId,
          title,
          type: 'page',
          ...(parentId ? { parent_id: parentId } : {}),
        },
      });
      expect(res.statusCode).toBe(201);
      return (res.json() as { id: string }).id;
    };

    const pageA = await createPage('ACL ZeroLeak Page A');
    const childA1 = await createPage('ACL ZeroLeak Child A1', pageA);
    const childA2 = await createPage('ACL ZeroLeak Child A2 Restricted', pageA);
    const pageB = await createPage('ACL ZeroLeak Page B Secret');
    const pageC = await createPage('ACL ZeroLeak Page C PublicLink');

    // Restrict access on Child A2 (breaks upward inheritance from Page A)
    await db
      .updateTable('block')
      .set({ restrict_access: true })
      .where('id', '=', childA2)
      .execute();

    // Enable public_link on Page C (must NOT grant access to unconnected bots!)
    await db
      .insertInto('permission_rule')
      .values({
        id: createUuidV7(),
        workspace_id: workspaceId,
        block_id: pageC,
        subject_type: 'public_link',
        subject_id: null,
        level: 'can_view',
        created_by: ownerUserId,
      })
      .execute();

    // Create a database under Page B (unconnected)
    const dbBRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, parent_id: pageB, title: 'Secret DB B' },
    });
    expect(dbBRes.statusCode).toBe(201);
    const dbB = dbBRes.json() as { id: string; block_id: string };

    // Create a comment on Page B (unconnected)
    const commentBRes = await app.inject({
      method: 'POST',
      url: `/api/pages/${pageB}/comments`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        anchor_type: 'page',
        body: 'Top secret comment on Page B',
      },
    });
    expect(commentBRes.statusCode).toBe(201);

    // Create full-capability bot & connect ONLY to Page A
    const fullBotRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'Scoped Bot Full',
        kind: 'internal',
        capabilities: {
          read_content: true,
          insert_content: true,
          update_content: true,
          read_comments: true,
          insert_comments: true,
          read_user_info: 'none',
        },
      },
    });
    const fullBot = fullBotRes.json() as { integration: { id: string }; secret: string };

    // Create read-only bot & connect ONLY to Page A
    const roBotRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'Scoped Bot ReadOnly',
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
    const roBot = roBotRes.json() as { integration: { id: string }; secret: string };

    // Connect both bots to Page A via /api/pages/:id/connections
    for (const botId of [fullBot.integration.id, roBot.integration.id]) {
      const c = await app.inject({
        method: 'POST',
        url: `/api/pages/${pageA}/connections`,
        headers: { 'x-actor-id': ownerUserId },
        payload: { workspace_id: workspaceId, integration_app_id: botId },
      });
      expect(c.statusCode).toBe(201);
    }

    // Also add an inner block inside Page B using a separate temporary admin-connected bot then disconnect it
    const tempBotRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, name: 'Temp Seeder', kind: 'internal' },
    });
    const tempBot = tempBotRes.json() as { integration: { id: string }; secret: string };
    await app.inject({
      method: 'POST',
      url: `/api/pages/${pageB}/connections`,
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, integration_app_id: tempBot.integration.id },
    });
    const appendB = await app.inject({
      method: 'PATCH',
      url: `/v1/blocks/${pageB}/children`,
      headers: { authorization: `Bearer ${tempBot.secret}`, 'notion-version': '2026-12-01' },
      payload: {
        children: [
          {
            type: 'paragraph',
            paragraph: { rich_text: [{ text: { content: 'Secret inner block' } }] },
          },
        ],
      },
    });
    expect(appendB.statusCode).toBe(200);
    const secretInnerBlockId = (appendB.json() as { results: Array<{ id: string }> }).results[0]!
      .id;

    // Full bot CAN access Page A and inherited Child A1
    const getA = await app.inject({
      method: 'GET',
      url: `/v1/pages/${pageA}`,
      headers: { authorization: `Bearer ${fullBot.secret}`, 'notion-version': '2026-12-01' },
    });
    expect(getA.statusCode).toBe(200);

    const getA1 = await app.inject({
      method: 'GET',
      url: `/v1/pages/${childA1}`,
      headers: { authorization: `Bearer ${fullBot.secret}`, 'notion-version': '2026-12-01' },
    });
    expect(getA1.statusCode).toBe(200);

    // Full bot MUST get 404 object_not_found (NEVER 403!) on Page B, Child A2, Page C, inner block B, DB B, comments B
    const forbiddenChecks = [
      { method: 'GET' as const, url: `/v1/pages/${pageB}` },
      { method: 'PATCH' as const, url: `/v1/pages/${pageB}`, payload: { properties: {} } },
      { method: 'GET' as const, url: `/v1/pages/${childA2}` },
      { method: 'GET' as const, url: `/v1/pages/${pageC}` },
      { method: 'GET' as const, url: `/v1/blocks/${secretInnerBlockId}` },
      { method: 'GET' as const, url: `/v1/blocks/${pageB}/children` },
      { method: 'GET' as const, url: `/v1/databases/${dbB.block_id}` },
      { method: 'POST' as const, url: `/v1/databases/${dbB.block_id}/query`, payload: {} },
      { method: 'GET' as const, url: `/v1/comments?block_id=${pageB}` },
    ];

    for (const check of forbiddenChecks) {
      const res = await app.inject({
        method: check.method,
        url: check.url,
        headers: { authorization: `Bearer ${fullBot.secret}`, 'notion-version': '2026-12-01' },
        ...(check.payload ? { payload: check.payload } : {}),
      });
      expect(res.statusCode, `Expected 404 for ${check.method} ${check.url}`).toBe(404);
      expect(res.json()).toMatchObject({
        object: 'error',
        status: 404,
        code: 'object_not_found',
      });
    }

    // POST /v1/search leaks ZERO unauthorized pages/databases
    const searchRes = await app.inject({
      method: 'POST',
      url: '/v1/search',
      headers: { authorization: `Bearer ${fullBot.secret}`, 'notion-version': '2026-12-01' },
      payload: { query: 'ACL ZeroLeak' },
    });
    expect(searchRes.statusCode).toBe(200);
    const searchIds = (searchRes.json() as { results: Array<{ id: string }> }).results.map(
      (r) => r.id,
    );
    expect(searchIds).toContain(pageA);
    expect(searchIds).toContain(childA1);
    expect(searchIds).not.toContain(childA2);
    expect(searchIds).not.toContain(pageB);
    expect(searchIds).not.toContain(pageC);

    // Read-only bot gets 200 on GET Page A, 403 restricted_resource on PATCH Page A,
    // and STILL gets 404 object_not_found (NOT 403!) on PATCH Page B!
    const roGetA = await app.inject({
      method: 'GET',
      url: `/v1/pages/${pageA}`,
      headers: { authorization: `Bearer ${roBot.secret}`, 'notion-version': '2026-12-01' },
    });
    expect(roGetA.statusCode).toBe(200);

    const roPatchA = await app.inject({
      method: 'PATCH',
      url: `/v1/pages/${pageA}`,
      headers: { authorization: `Bearer ${roBot.secret}`, 'notion-version': '2026-12-01' },
      payload: { properties: {} },
    });
    expect(roPatchA.statusCode).toBe(403);
    expect(roPatchA.json()).toMatchObject({
      object: 'error',
      status: 403,
      code: 'restricted_resource',
    });

    const roPatchB = await app.inject({
      method: 'PATCH',
      url: `/v1/pages/${pageB}`,
      headers: { authorization: `Bearer ${roBot.secret}`, 'notion-version': '2026-12-01' },
      payload: { properties: {} },
    });
    expect(roPatchB.statusCode).toBe(404);
    expect(roPatchB.json()).toMatchObject({
      object: 'error',
      status: 404,
      code: 'object_not_found',
    });

    // Legacy open workspace (0 workspace_member rows) MUST still deny unconnected pages to bots
    const legacyWsId = createUuidV7();
    const legacyTag = crypto.randomBytes(6).toString('hex');
    await db
      .insertInto('workspace')
      .values({ id: legacyWsId, slug: `legacy-${legacyTag}`, name: 'Legacy Open WS' })
      .execute();
    const legacyPage = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: { workspace_id: legacyWsId, title: 'Legacy Unconnected Page', type: 'page' },
    });
    const legacyPageId = (legacyPage.json() as { id: string }).id;
    const legacyIdentitySvc = new IdentityService(db);
    const legacyPermSvc = new PermissionsService(db, legacyIdentitySvc);
    const legacyIntSvc = new IntegrationsService(db, legacyPermSvc);
    const legacyBot = await legacyIntSvc.createIntegration(
      {
        workspace_id: legacyWsId,
        name: 'Legacy Bot',
        description: '',
        kind: 'internal',
        redirect_uris: [],
      },
      null,
    );
    const legacyBotSecret = legacyBot.secret!;

    const legacyGet = await app.inject({
      method: 'GET',
      url: `/v1/pages/${legacyPageId}`,
      headers: { authorization: `Bearer ${legacyBotSecret}`, 'notion-version': '2026-12-01' },
    });
    expect(legacyGet.statusCode).toBe(404);
    expect(legacyGet.json()).toMatchObject({
      object: 'error',
      status: 404,
      code: 'object_not_found',
    });
  });

  // ---------------------------------------------------------------------------
  // Suite D: Notion Wire DTOs, Version Negotiation, Blocks, Databases, Comments, Users
  // ---------------------------------------------------------------------------

  it('Suite D: verifies Notion wire shapes, version negotiation, pagination, blocks/Yjs, DB query, comments & users', async () => {
    // Create full-capability bot (with_email) and no_email bot
    const botRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'Contract Parity Bot',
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
    const bot = botRes.json() as {
      integration: { id: string; bot_user_id: string };
      secret: string;
    };

    const noEmailBotRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'NoEmail Bot',
        kind: 'internal',
        capabilities: {
          read_content: true,
          insert_content: false,
          update_content: false,
          read_comments: false,
          insert_comments: false,
          read_user_info: 'no_email',
        },
      },
    });
    const noEmailSecret = (noEmailBotRes.json() as { secret: string }).secret;

    const noUserBotRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'NoUserInfo Bot',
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
    const noUserSecret = (noUserBotRes.json() as { secret: string }).secret;

    // 1. Missing Notion-Version -> 400 missing_version
    const noVer = await app.inject({
      method: 'GET',
      url: '/v1/users/me',
      headers: { authorization: `Bearer ${bot.secret}` },
    });
    expect(noVer.statusCode).toBe(400);
    expect(noVer.json()).toMatchObject({ object: 'error', status: 400, code: 'missing_version' });

    // 2. Users endpoints + email redaction + capability gate
    const usersWithEmail = await app.inject({
      method: 'GET',
      url: '/v1/users?page_size=2',
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2026-12-01' },
    });
    expect(usersWithEmail.statusCode).toBe(200);
    const usersBody = usersWithEmail.json() as {
      object: string;
      results: Array<{ type: string; person?: { email?: string } }>;
      has_more: boolean;
      next_cursor: string | null;
      type: string;
    };
    expect(usersBody.object).toBe('list');
    expect(usersBody.type).toBe('user');
    const personWithEmail = usersBody.results.find((u) => u.type === 'person');
    expect(personWithEmail?.person?.email).toBeTruthy();

    const usersNoEmail = await app.inject({
      method: 'GET',
      url: `/v1/users/${ownerUserId}`,
      headers: { authorization: `Bearer ${noEmailSecret}`, 'notion-version': '2026-12-01' },
    });
    expect(usersNoEmail.statusCode).toBe(200);
    expect((usersNoEmail.json() as { person?: { email?: string } }).person?.email).toBeUndefined();

    const usersDenied = await app.inject({
      method: 'GET',
      url: '/v1/users',
      headers: { authorization: `Bearer ${noUserSecret}`, 'notion-version': '2026-12-01' },
    });
    expect(usersDenied.statusCode).toBe(403);
    expect(usersDenied.json()).toMatchObject({ code: 'restricted_resource' });

    // 3. Create root page via POST /v1/pages with children + icon
    const createdPageRes = await app.inject({
      method: 'POST',
      url: '/v1/pages',
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2022-06-28' },
      payload: {
        parent: { workspace: true },
        icon: { type: 'emoji', emoji: '🚀' },
        properties: {
          title: { title: [{ type: 'text', text: { content: 'API Root Page' } }] },
        },
        children: [
          {
            type: 'heading_1',
            heading_1: { rich_text: [{ type: 'text', text: { content: 'Intro' } }] },
          },
          {
            type: 'paragraph',
            paragraph: { rich_text: [{ type: 'text', text: { content: 'First paragraph' } }] },
          },
          {
            type: 'to_do',
            to_do: {
              rich_text: [{ type: 'text', text: { content: 'Ship MS-08' } }],
              checked: false,
            },
          },
        ],
      },
    });
    expect(createdPageRes.statusCode).toBe(200);
    const createdPage = createdPageRes.json() as {
      object: string;
      id: string;
      archived: boolean;
      in_trash: boolean;
      icon: { type: string; emoji: string };
    };
    expect(createdPage.object).toBe('page');
    expect(createdPage.archived).toBe(false); // 2022-06-28 alias present
    expect(createdPage.in_trash).toBe(false);
    expect(createdPage.icon).toEqual({ type: 'emoji', emoji: '🚀' });

    // 4. Blocks children pagination (`page_size=2`) + `after` insertion + PATCH + DELETE + Page History bot attribution
    const listChildren1 = await app.inject({
      method: 'GET',
      url: `/v1/blocks/${createdPage.id}/children?page_size=2`,
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2026-12-01' },
    });
    expect(listChildren1.statusCode).toBe(200);
    const ch1 = listChildren1.json() as {
      results: Array<{ id: string; type: string }>;
      has_more: boolean;
      next_cursor: string | null;
    };
    expect(ch1.results).toHaveLength(2);
    expect(ch1.has_more).toBe(true);
    expect(ch1.next_cursor).toBeTruthy();

    const listChildren2 = await app.inject({
      method: 'GET',
      url: `/v1/blocks/${createdPage.id}/children?page_size=2&start_cursor=${encodeURIComponent(ch1.next_cursor!)}`,
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2026-12-01' },
    });
    expect(listChildren2.statusCode).toBe(200);
    const ch2 = listChildren2.json() as {
      results: Array<{ id: string; type: string }>;
      has_more: boolean;
      next_cursor: string | null;
    };
    expect(ch2.results).toHaveLength(1);
    expect(ch2.has_more).toBe(false);
    expect(ch2.next_cursor).toBeNull();

    const firstBlockId = ch1.results[0]!.id;
    const secondBlockId = ch1.results[1]!.id;

    // Insert new block directly AFTER firstBlockId
    const afterAppend = await app.inject({
      method: 'PATCH',
      url: `/v1/blocks/${createdPage.id}/children`,
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2026-12-01' },
      payload: {
        after: firstBlockId,
        children: [
          {
            type: 'paragraph',
            paragraph: {
              rich_text: [{ type: 'text', text: { content: 'Inserted between 1 and 2' } }],
            },
          },
        ],
      },
    });
    expect(afterAppend.statusCode).toBe(200);
    const insertedBlockId = (afterAppend.json() as { results: Array<{ id: string }> }).results[0]!
      .id;

    // Verify order is [first, inserted, second, third]
    const allChildren = await app.inject({
      method: 'GET',
      url: `/v1/blocks/${createdPage.id}/children`,
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2026-12-01' },
    });
    const orderedIds = (allChildren.json() as { results: Array<{ id: string }> }).results.map(
      (b) => b.id,
    );
    expect(orderedIds[0]).toBe(firstBlockId);
    expect(orderedIds[1]).toBe(insertedBlockId);
    expect(orderedIds[2]).toBe(secondBlockId);

    // PATCH single inner block
    const patchBlock = await app.inject({
      method: 'PATCH',
      url: `/v1/blocks/${insertedBlockId}`,
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2026-12-01' },
      payload: {
        paragraph: {
          rich_text: [{ type: 'text', text: { content: 'Updated inner block text' } }],
        },
      },
    });
    expect(patchBlock.statusCode).toBe(200);
    expect(
      (patchBlock.json() as { paragraph: { rich_text: Array<{ plain_text: string }> } }).paragraph
        .rich_text[0]?.plain_text,
    ).toBe('Updated inner block text');

    // Verify Page History snapshot attributed to bot user
    const snapshots = await db
      .selectFrom('page_snapshot')
      .selectAll()
      .where('block_id', '=', createdPage.id)
      .orderBy('created_at', 'desc')
      .execute();
    expect(snapshots.length).toBeGreaterThan(0);
    expect(snapshots[0]!.actor_id).toBe(bot.integration.bot_user_id);

    // DELETE inner block
    const delBlock = await app.inject({
      method: 'DELETE',
      url: `/v1/blocks/${insertedBlockId}`,
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2026-12-01' },
    });
    expect(delBlock.statusCode).toBe(200);
    expect((delBlock.json() as { in_trash: boolean }).in_trash).toBe(true);

    // 5. Databases CRUD + Compound Filter/Sort Query + Cursor Pagination + 2026-12-01 title-only default
    const dbCreate = await app.inject({
      method: 'POST',
      url: '/v1/databases',
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2025-09-03' },
      payload: {
        parent: { page_id: createdPage.id },
        title: [{ type: 'text', text: { content: 'Tasks API DB' } }],
        properties: {
          Task: { title: {} },
          Priority: { number: { format: 'number' } },
          Category: {
            select: {
              options: [
                { name: 'Backend', color: 'blue' },
                { name: 'Frontend', color: 'green' },
              ],
            },
          },
          Done: { checkbox: {} },
        },
      },
    });
    expect(dbCreate.statusCode).toBe(200);
    const createdDb = dbCreate.json() as {
      object: string;
      id: string;
      data_sources: Array<{ id: string; name: string }>;
      properties: Record<string, { id: string; type: string }>;
    };
    expect(createdDb.object).toBe('database');
    expect(createdDb.data_sources).toHaveLength(1);
    const dataSourceId = createdDb.data_sources[0]!.id;

    // Create 5 rows via POST /v1/pages
    const seedRows = [
      { title: 'Task Alpha', priority: 3, category: 'Backend', done: false },
      { title: 'Task Beta', priority: 1, category: 'Backend', done: false },
      { title: 'Task Gamma', priority: 2, category: 'Backend', done: false },
      { title: 'Task Delta', priority: 4, category: 'Frontend', done: false },
      { title: 'Task Epsilon', priority: 5, category: 'Backend', done: true },
    ];
    const createdRowIds: string[] = [];
    for (const r of seedRows) {
      const rowRes = await app.inject({
        method: 'POST',
        url: '/v1/pages',
        headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2025-09-03' },
        payload: {
          parent: { data_source_id: dataSourceId },
          properties: {
            Task: { title: [{ type: 'text', text: { content: r.title } }] },
            Priority: { number: r.priority },
            Category: { select: { name: r.category } },
            Done: { checkbox: r.done },
          },
        },
      });
      expect(rowRes.statusCode).toBe(200);
      createdRowIds.push((rowRes.json() as { id: string }).id);
    }

    // Retrieve property item via GET /v1/pages/:id/properties/:propId
    const propRes = await app.inject({
      method: 'GET',
      url: `/v1/pages/${createdRowIds[0]}/properties/Priority`,
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2026-12-01' },
    });
    expect(propRes.statusCode).toBe(200);
    expect(propRes.json()).toMatchObject({ object: 'property_item', type: 'number', number: 3 });

    // Query with compound AND filter + sort + page_size=2 pagination across pages (zero duplicates/gaps)
    const q1 = await app.inject({
      method: 'POST',
      url: `/v1/databases/${createdDb.id}/query`,
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2022-06-28' },
      payload: {
        filter: {
          and: [
            { property: 'Category', select: { equals: 'Backend' } },
            { property: 'Done', checkbox: { equals: false } },
          ],
        },
        sorts: [{ property: 'Priority', direction: 'ascending' }],
        page_size: 2,
      },
    });
    expect(q1.statusCode).toBe(200);
    const q1Body = q1.json() as {
      results: Array<{
        id: string;
        archived: boolean;
        properties: Record<string, { number?: number }>;
      }>;
      has_more: boolean;
      next_cursor: string | null;
    };
    expect(q1Body.results).toHaveLength(2);
    expect(q1Body.has_more).toBe(true);
    expect(q1Body.next_cursor).toBeTruthy();
    expect(q1Body.results[0]!.properties['Priority']?.number).toBe(1);
    expect(q1Body.results[1]!.properties['Priority']?.number).toBe(2);
    expect(q1Body.results[0]!.archived).toBe(false);

    const q2 = await app.inject({
      method: 'POST',
      url: `/v1/databases/${createdDb.id}/query`,
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2022-06-28' },
      payload: {
        filter: {
          and: [
            { property: 'Category', select: { equals: 'Backend' } },
            { property: 'Done', checkbox: { equals: false } },
          ],
        },
        sorts: [{ property: 'Priority', direction: 'ascending' }],
        page_size: 2,
        start_cursor: q1Body.next_cursor,
      },
    });
    expect(q2.statusCode).toBe(200);
    const q2Body = q2.json() as {
      results: Array<{ id: string; properties: Record<string, { number?: number }> }>;
      has_more: boolean;
      next_cursor: string | null;
    };
    expect(q2Body.results).toHaveLength(1);
    expect(q2Body.has_more).toBe(false);
    expect(q2Body.results[0]!.properties['Priority']?.number).toBe(3);

    // Verify 2026-12-01 /v1/data_sources/:id/query defaults to title-only unless filter_properties is passed
    const dsTitleOnly = await app.inject({
      method: 'POST',
      url: `/v1/data_sources/${dataSourceId}/query`,
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2026-12-01' },
      payload: { page_size: 1 },
    });
    expect(dsTitleOnly.statusCode).toBe(200);
    const firstTitleOnly = (
      dsTitleOnly.json() as { results: Array<{ properties: Record<string, unknown> }> }
    ).results[0]!;
    expect(Object.keys(firstTitleOnly.properties)).toEqual(['Task']);

    const dsWithFilterProps = await app.inject({
      method: 'POST',
      url: `/v1/data_sources/${dataSourceId}/query`,
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2026-12-01' },
      payload: { page_size: 1, filter_properties: ['Task', 'Priority'] },
    });
    expect(dsWithFilterProps.statusCode).toBe(200);
    const firstFiltered = (
      dsWithFilterProps.json() as { results: Array<{ properties: Record<string, unknown> }> }
    ).results[0]!;
    expect(Object.keys(firstFiltered.properties).sort()).toEqual(['Priority', 'Task']);

    // 6. Comments POST (page parent + discussion_id reply) & GET (cursor-paginated)
    const comment1 = await app.inject({
      method: 'POST',
      url: '/v1/comments',
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2026-12-01' },
      payload: {
        parent: { page_id: createdPage.id },
        rich_text: [{ type: 'text', text: { content: 'First API comment' } }],
      },
    });
    expect(comment1.statusCode).toBe(200);
    const c1 = comment1.json() as { object: string; id: string; discussion_id: string };
    expect(c1.object).toBe('comment');

    const comment2 = await app.inject({
      method: 'POST',
      url: '/v1/comments',
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2026-12-01' },
      payload: {
        discussion_id: c1.discussion_id,
        rich_text: [{ type: 'text', text: { content: 'Threaded reply via API' } }],
      },
    });
    expect(comment2.statusCode).toBe(200);

    const listComments = await app.inject({
      method: 'GET',
      url: `/v1/comments?block_id=${createdPage.id}&page_size=1`,
      headers: { authorization: `Bearer ${bot.secret}`, 'notion-version': '2026-12-01' },
    });
    expect(listComments.statusCode).toBe(200);
    const listCommentsBody = listComments.json() as {
      object: string;
      results: Array<{ object: string; discussion_id: string }>;
      has_more: boolean;
      next_cursor: string | null;
      type: string;
    };
    expect(listCommentsBody.object).toBe('list');
    expect(listCommentsBody.type).toBe('comment');
    expect(listCommentsBody.results).toHaveLength(1);
    expect(listCommentsBody.has_more).toBe(true);
    expect(listCommentsBody.next_cursor).toBeTruthy();
  });

  // ---------------------------------------------------------------------------
  // Suite E: Configurable Fair-Use Rate Limiting (429 + Retry-After) & REQUIRE_AUTH
  // ---------------------------------------------------------------------------

  it('Suite E: enforces sliding-window 429 rate_limited + Retry-After and strict REQUIRE_AUTH Bearer pass-through', async () => {
    const rateLimitedApp = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        requireAuth: true,
      },
      publicApiRateLimit: { maxRequests: 3, windowMs: 60_000 },
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
    });

    try {
      const botRes = await app.inject({
        method: 'POST',
        url: '/api/integrations',
        headers: { 'x-actor-id': ownerUserId },
        payload: { workspace_id: workspaceId, name: 'Rate Limit Bot', kind: 'internal' },
      });
      const secret = (botRes.json() as { secret: string }).secret;

      // Invalid token under REQUIRE_AUTH=true returns exact Notion 401 envelope
      const badToken = await rateLimitedApp.inject({
        method: 'GET',
        url: '/v1/users/me',
        headers: { authorization: 'Bearer invalid-token', 'notion-version': '2026-12-01' },
      });
      expect(badToken.statusCode).toBe(401);
      expect(badToken.json()).toMatchObject({ object: 'error', status: 401, code: 'unauthorized' });

      // First 3 requests succeed
      for (let i = 0; i < 3; i += 1) {
        const ok = await rateLimitedApp.inject({
          method: 'GET',
          url: '/v1/users/me',
          headers: { authorization: `Bearer ${secret}`, 'notion-version': '2026-12-01' },
        });
        expect(ok.statusCode).toBe(200);
      }

      // 4th request returns 429 rate_limited with numeric Retry-After header
      const limited = await rateLimitedApp.inject({
        method: 'GET',
        url: '/v1/users/me',
        headers: { authorization: `Bearer ${secret}`, 'notion-version': '2026-12-01' },
      });
      expect(limited.statusCode).toBe(429);
      expect(limited.json()).toMatchObject({
        object: 'error',
        status: 429,
        code: 'rate_limited',
      });
      const retryAfter = Number(limited.headers['retry-after']);
      expect(Number.isFinite(retryAfter) && retryAfter >= 1).toBe(true);
    } finally {
      await rateLimitedApp.close();
    }
  });
});
