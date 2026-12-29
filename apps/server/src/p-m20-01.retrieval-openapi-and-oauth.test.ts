import crypto from 'node:crypto';
import {
  DEFAULT_OAUTH_READ_ONLY_CAPABILITIES,
  OAUTH_READ_ONLY_DEFAULT_SCOPES,
  RetrievalBlockWindowResponseSchema,
  RetrievalGraphResponseSchema,
  RetrievalPageOutlineResponseSchema,
  RetrievalSearchResponseSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');
  return { verifier, challenge };
}

describe('P-M20-01 — /v1/retrieval/* OpenAPI Endpoints, Read-Only OAuth Defaults & RFC 8414 Discovery', () => {
  let app: FastifyInstance;
  let db: Kysely<Database>;

  let workspaceId: string;
  let ownerUserId: string;

  let connectedPageId: string;
  let connectedNeighborPageId: string;
  let connectedChildPageId: string;
  let unconnectedPrivatePageId: string;
  let unconnectedChildPageId: string;

  let connectedInnerBlockIds: string[] = [];
  let unconnectedInnerBlockId: string;

  const uniqueSecretToken = `TopSecretUnconnected${crypto.randomBytes(4).toString('hex')}`;
  const uniqueConnectedToken = `ConnectedRetrieval${crypto.randomBytes(4).toString('hex')}`;

  async function issueOAuthAccessToken(params: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    selectedPageIds: string[];
    scope?: string;
  }): Promise<string> {
    const pkce = createPkcePair();
    const authRes = await app.inject({
      method: 'POST',
      url: '/oauth/authorize',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        client_id: params.clientId,
        redirect_uri: params.redirectUri,
        response_type: 'code',
        code_challenge: pkce.challenge,
        code_challenge_method: 'S256',
        selected_page_ids: params.selectedPageIds,
        ...(params.scope !== undefined ? { scope: params.scope } : {}),
      },
    });
    expect(authRes.statusCode, authRes.body).toBe(200);
    const { code } = authRes.json() as { code: string };

    const basicHeader = `Basic ${Buffer.from(`${params.clientId}:${params.clientSecret}`).toString('base64')}`;
    const tokenRes = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: { authorization: basicHeader },
      payload: {
        grant_type: 'authorization_code',
        code,
        redirect_uri: params.redirectUri,
        code_verifier: pkce.verifier,
      },
    });
    expect(tokenRes.statusCode, tokenRes.body).toBe(200);
    return (tokenRes.json() as { access_token: string }).access_token;
  }

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    app = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        authBaseUrl: 'https://yesson.example.test',
        requireAuth: false,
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

    workspaceId = createUuidV7();
    ownerUserId = createUuidV7();
    const runTag = crypto.randomBytes(6).toString('hex');
    const now = new Date();

    await db
      .insertInto('workspace')
      .values({
        id: workspaceId,
        slug: `ms20-p1-${runTag}`,
        name: 'MS-20 Retrieval Workspace',
        created_at: now,
        updated_at: now,
      })
      .execute();

    await db
      .insertInto('user')
      .values({
        id: ownerUserId,
        email: `ms20-owner-${runTag}@yesson.test`,
        email_verified: true,
        name: 'MS20 Owner',
        avatar_url: null,
        is_bot: false,
        created_at: now,
        updated_at: now,
      })
      .execute();

    await db
      .insertInto('workspace_member')
      .values({
        id: createUuidV7(),
        workspace_id: workspaceId,
        user_id: ownerUserId,
        role: 'workspace_owner',
        created_at: now,
        updated_at: now,
      })
      .execute();

    // Seed workspace pages: connected root, connected neighbor, connected child,
    // unconnected private page, and restricted child under connected root.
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
      expect(res.statusCode, res.body).toBe(201);
      return (res.json() as { id: string }).id;
    };

    connectedPageId = await createPage(`Architecture Overview ${uniqueConnectedToken}`);
    connectedNeighborPageId = await createPage('Connected Neighbor Spec');
    connectedChildPageId = await createPage('Connected Subpage', connectedPageId);
    unconnectedPrivatePageId = await createPage(`Private Vault ${uniqueSecretToken}`);
    unconnectedChildPageId = await createPage(
      `Restricted Child ${uniqueSecretToken}`,
      connectedPageId,
    );

    // Restrict access on unconnectedChildPageId so even bots connected to connectedPageId cannot inherit access!
    const restrictRes = await app.inject({
      method: 'PATCH',
      url: `/api/permissions/blocks/${unconnectedChildPageId}/restrict-access`,
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, restrict_access: true },
    });
    expect(restrictRes.statusCode, restrictRes.body).toBe(200);

    // Use a temporary admin internal bot to populate Yjs blocks cleanly via /v1/blocks/:id/children
    const seedBotRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'Seed Writer Bot',
        kind: 'internal',
        capabilities: {
          read_content: true,
          insert_content: true,
          update_content: true,
          read_comments: true,
          insert_comments: true,
          read_retrieval: true,
          read_user_info: 'none',
        },
      },
    });
    expect(seedBotRes.statusCode).toBe(201);
    const seedBot = seedBotRes.json() as { integration: { id: string }; secret: string };

    for (const pid of [connectedPageId, unconnectedPrivatePageId]) {
      const conn = await app.inject({
        method: 'POST',
        url: `/api/pages/${pid}/connections`,
        headers: { 'x-actor-id': ownerUserId },
        payload: { workspace_id: workspaceId, integration_app_id: seedBot.integration.id },
      });
      expect(conn.statusCode).toBe(201);
    }

    const appendConnected = await app.inject({
      method: 'PATCH',
      url: `/v1/blocks/${connectedPageId}/children`,
      headers: {
        authorization: `Bearer ${seedBot.secret}`,
        'notion-version': '2026-12-01',
      },
      payload: {
        children: [
          {
            object: 'block',
            type: 'heading_1',
            heading_1: { rich_text: [{ type: 'text', text: { content: 'System Architecture' } }] },
          },
          {
            object: 'block',
            type: 'paragraph',
            paragraph: {
              rich_text: [
                {
                  type: 'text',
                  text: {
                    content: `First context paragraph introducing ${uniqueConnectedToken} retrieval pipelines.`,
                  },
                },
              ],
            },
          },
          {
            object: 'block',
            type: 'heading_2',
            heading_2: { rich_text: [{ type: 'text', text: { content: 'Target Section' } }] },
          },
          {
            object: 'block',
            type: 'paragraph',
            paragraph: {
              rich_text: [
                {
                  type: 'text',
                  text: { content: 'Target middle block discussing progressive token budgets.' },
                },
              ],
            },
          },
          {
            object: 'block',
            type: 'paragraph',
            paragraph: {
              rich_text: [
                {
                  type: 'text',
                  text: {
                    content: 'Following paragraph after the target block with citation details.',
                  },
                },
              ],
            },
          },
          {
            object: 'block',
            type: 'paragraph',
            paragraph: {
              rich_text: [
                {
                  type: 'text',
                  text: { content: 'Trailing appendix paragraph for window bounds verification.' },
                },
              ],
            },
          },
        ],
      },
    });
    expect(appendConnected.statusCode, appendConnected.body).toBe(200);
    connectedInnerBlockIds = (
      appendConnected.json() as { results: Array<{ id: string }> }
    ).results.map((b) => b.id);
    expect(connectedInnerBlockIds).toHaveLength(6);

    const appendPrivate = await app.inject({
      method: 'PATCH',
      url: `/v1/blocks/${unconnectedPrivatePageId}/children`,
      headers: {
        authorization: `Bearer ${seedBot.secret}`,
        'notion-version': '2026-12-01',
      },
      payload: {
        children: [
          {
            object: 'block',
            type: 'paragraph',
            paragraph: {
              rich_text: [
                {
                  type: 'text',
                  text: {
                    content: `Confidential private note containing ${uniqueSecretToken} and ${uniqueConnectedToken} overlap.`,
                  },
                },
              ],
            },
          },
        ],
      },
    });
    expect(appendPrivate.statusCode, appendPrivate.body).toBe(200);
    unconnectedInnerBlockId = (appendPrivate.json() as { results: Array<{ id: string }> })
      .results[0]!.id;

    // Seed explicit graph links:
    // 1. connectedNeighborPageId -> connectedPageId (readable backlink & neighbor)
    // 2. connectedPageId -> unconnectedPrivatePageId (MUST be filtered out for bot!)
    // 3. unconnectedPrivatePageId -> connectedPageId (MUST NOT leak as backlink for bot!)
    await db
      .insertInto('link')
      .values([
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          source_block_id: connectedNeighborPageId,
          source_inner_block_id: null,
          target_block_id: connectedPageId,
          kind: 'wikilink',
          created_at: now,
        },
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          source_block_id: connectedPageId,
          source_inner_block_id: null,
          target_block_id: unconnectedPrivatePageId,
          kind: 'wikilink',
          created_at: now,
        },
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          source_block_id: unconnectedPrivatePageId,
          source_inner_block_id: null,
          target_block_id: connectedPageId,
          kind: 'wikilink',
          created_at: now,
        },
      ])
      .execute();

    // Remove temporary seed bot so test workspace only contains our test OAuth/internal bots
    await app.inject({
      method: 'DELETE',
      url: `/api/integrations/${seedBot.integration.id}?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': ownerUserId },
    });
  });

  afterAll(async () => {
    if (app) await app.close();
    if (db) {
      await db
        .deleteFrom('workspace')
        .where('id', '=', workspaceId)
        .execute()
        .catch(() => {});
      await db
        .deleteFrom('user')
        .where('id', '=', ownerUserId)
        .execute()
        .catch(() => {});
      await db.destroy();
    }
  });

  it('1. Defaults new external Web-AI OAuth 2.1 apps to read-only scopes, denies writes with 403, and requires explicit opt-in for write scopes', async () => {
    const redirectUri = 'https://claude-web.example.test/oauth/callback';

    // 1a. Create public_oauth app WITHOUT capabilities -> MUST default to read-only
    const createDefaultOAuth = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'Web AI Default Read-Only App',
        kind: 'public_oauth',
        redirect_uris: [redirectUri],
      },
    });
    expect(createDefaultOAuth.statusCode, createDefaultOAuth.body).toBe(201);
    const createdDefault = createDefaultOAuth.json() as {
      integration: {
        id: string;
        capabilities: typeof DEFAULT_OAUTH_READ_ONLY_CAPABILITIES;
        oauth_client: { client_id: string };
      };
      client_secret: string;
    };
    expect(createdDefault.integration.capabilities).toEqual(DEFAULT_OAUTH_READ_ONLY_CAPABILITIES);

    const readOnlyToken = await issueOAuthAccessToken({
      clientId: createdDefault.integration.oauth_client.client_id,
      clientSecret: createdDefault.client_secret,
      redirectUri,
      selectedPageIds: [connectedPageId],
    });

    // Verify granted token scopes in DB are strictly read-only defaults
    const grants = await db
      .selectFrom('oauth_grant')
      .select(['scopes'])
      .where('integration_app_id', '=', createdDefault.integration.id)
      .execute();
    expect(grants).toHaveLength(1);
    const grantedScopes =
      typeof grants[0]!.scopes === 'string'
        ? (JSON.parse(grants[0]!.scopes) as string[])
        : (grants[0]!.scopes as string[]);
    expect(grantedScopes.sort()).toEqual([...OAUTH_READ_ONLY_DEFAULT_SCOPES].sort());

    const headers = {
      authorization: `Bearer ${readOnlyToken}`,
      'notion-version': '2026-12-01',
    };

    // Reads succeed (200)
    expect(
      (await app.inject({ method: 'GET', url: `/v1/pages/${connectedPageId}`, headers }))
        .statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/comments?block_id=${connectedPageId}`,
          headers,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/retrieval/pages/${connectedPageId}/outline`,
          headers,
        })
      ).statusCode,
    ).toBe(200);

    // ALL write endpoints MUST fail with 403 restricted_resource!
    const writeProbes: Array<{
      name: string;
      method: 'POST' | 'PATCH' | 'DELETE';
      url: string;
      payload?: Record<string, unknown>;
    }> = [
      {
        name: 'POST /v1/pages',
        method: 'POST',
        url: '/v1/pages',
        payload: {
          parent: { page_id: connectedPageId },
          properties: { title: { title: [{ type: 'text', text: { content: 'Blocked' } }] } },
        },
      },
      {
        name: 'PATCH /v1/pages/:id',
        method: 'PATCH',
        url: `/v1/pages/${connectedPageId}`,
        payload: {
          properties: { title: { title: [{ type: 'text', text: { content: 'Blocked Rename' } }] } },
        },
      },
      {
        name: 'DELETE /v1/pages/:id',
        method: 'DELETE',
        url: `/v1/pages/${connectedPageId}`,
      },
      {
        name: 'PATCH /v1/blocks/:id/children',
        method: 'PATCH',
        url: `/v1/blocks/${connectedPageId}/children`,
        payload: {
          children: [
            {
              object: 'block',
              type: 'paragraph',
              paragraph: { rich_text: [{ type: 'text', text: { content: 'Blocked append' } }] },
            },
          ],
        },
      },
      {
        name: 'POST /v1/comments',
        method: 'POST',
        url: '/v1/comments',
        payload: {
          parent: { page_id: connectedPageId },
          rich_text: [{ type: 'text', text: { content: 'Blocked comment' } }],
        },
      },
      {
        name: 'POST /v1/databases',
        method: 'POST',
        url: '/v1/databases',
        payload: {
          parent: { page_id: connectedPageId },
          title: [{ type: 'text', text: { content: 'Blocked DB' } }],
          properties: { Name: { title: {} } },
        },
      },
    ];

    for (const probe of writeProbes) {
      const res = await app.inject({
        method: probe.method,
        url: probe.url,
        headers,
        ...(probe.payload ? { payload: probe.payload } : {}),
      });
      expect(
        res.statusCode,
        `Expected 403 on ${probe.name}, got ${res.statusCode}: ${res.body}`,
      ).toBe(403);
      expect(res.json()).toMatchObject({
        object: 'error',
        status: 403,
        code: 'restricted_resource',
      });
    }

    // 1b. App WITH write capabilities enabled STILL defaults to read-only when `scope` is omitted at consent;
    //     explicit `scope` opt-in unlocks ONLY the requested write scope.
    const createWriteCapableOAuth = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'Web AI Explicit Write Opt-In App',
        kind: 'public_oauth',
        redirect_uris: [redirectUri],
        capabilities: {
          read_content: true,
          read_comments: true,
          read_retrieval: true,
          insert_content: true,
          update_content: true,
          insert_comments: false,
          read_user_info: 'none',
        },
      },
    });
    expect(createWriteCapableOAuth.statusCode).toBe(201);
    const writeApp = createWriteCapableOAuth.json() as {
      integration: { id: string; oauth_client: { client_id: string } };
      client_secret: string;
    };

    // Consent WITHOUT explicit `scope` -> read-only default -> PATCH denied 403
    const implicitReadOnlyToken = await issueOAuthAccessToken({
      clientId: writeApp.integration.oauth_client.client_id,
      clientSecret: writeApp.client_secret,
      redirectUri,
      selectedPageIds: [connectedPageId],
    });
    const deniedImplicitPatch = await app.inject({
      method: 'PATCH',
      url: `/v1/pages/${connectedPageId}`,
      headers: {
        authorization: `Bearer ${implicitReadOnlyToken}`,
        'notion-version': '2026-12-01',
      },
      payload: {
        properties: { title: { title: [{ type: 'text', text: { content: 'Still Blocked' } }] } },
      },
    });
    expect(deniedImplicitPatch.statusCode).toBe(403);

    // Consent WITH explicit `update_content` opt-in -> PATCH succeeds 200, while unrequested POST /v1/pages still 403
    const optedInUpdateToken = await issueOAuthAccessToken({
      clientId: writeApp.integration.oauth_client.client_id,
      clientSecret: writeApp.client_secret,
      redirectUri,
      selectedPageIds: [connectedPageId],
      scope: 'read_content read_retrieval update_content',
    });
    const allowedPatch = await app.inject({
      method: 'PATCH',
      url: `/v1/pages/${connectedPageId}`,
      headers: {
        authorization: `Bearer ${optedInUpdateToken}`,
        'notion-version': '2026-12-01',
      },
      payload: {
        properties: {
          title: {
            title: [
              { type: 'text', text: { content: `Architecture Overview ${uniqueConnectedToken}` } },
            ],
          },
        },
      },
    });
    expect(allowedPatch.statusCode, allowedPatch.body).toBe(200);

    const stillDeniedInsert = await app.inject({
      method: 'POST',
      url: '/v1/pages',
      headers: {
        authorization: `Bearer ${optedInUpdateToken}`,
        'notion-version': '2026-12-01',
      },
      payload: {
        parent: { page_id: connectedPageId },
        properties: { title: { title: [{ type: 'text', text: { content: 'Not Opted In' } }] } },
      },
    });
    expect(stillDeniedInsert.statusCode).toBe(403);

    // 1c. Token scoped ONLY to `read_content` (no `read_retrieval`) MUST be denied with 403 on `/v1/retrieval/*`
    const noRetrievalToken = await issueOAuthAccessToken({
      clientId: writeApp.integration.oauth_client.client_id,
      clientSecret: writeApp.client_secret,
      redirectUri,
      selectedPageIds: [connectedPageId],
      scope: 'read_content',
    });
    const noRetHeaders = {
      authorization: `Bearer ${noRetrievalToken}`,
      'notion-version': '2026-12-01',
    };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/retrieval/search',
          headers: noRetHeaders,
          payload: { query: uniqueConnectedToken },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/retrieval/pages/${connectedPageId}/outline`,
          headers: noRetHeaders,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/retrieval/blocks/${connectedInnerBlockIds[3]}/window`,
          headers: noRetHeaders,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/retrieval/graph?page_id=${connectedPageId}`,
          headers: noRetHeaders,
        })
      ).statusCode,
    ).toBe(403);
  });

  it('2. Enforces zero-leak Bot ACLs and provenance envelopes across all 4 /v1/retrieval/* endpoints', async () => {
    const redirectUri = 'https://chatgpt.example.test/oauth/callback';
    const createOAuth = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'Retrieval Bot Zero-Leak Verifier',
        kind: 'public_oauth',
        redirect_uris: [redirectUri],
      },
    });
    expect(createOAuth.statusCode).toBe(201);
    const created = createOAuth.json() as {
      integration: { id: string; oauth_client: { client_id: string } };
      client_secret: string;
    };

    // Share ONLY connectedPageId and connectedNeighborPageId (NOT unconnectedPrivatePageId, NOT restricted child)
    const token = await issueOAuthAccessToken({
      clientId: created.integration.oauth_client.client_id,
      clientSecret: created.client_secret,
      redirectUri,
      selectedPageIds: [connectedPageId, connectedNeighborPageId],
    });
    const headers = {
      authorization: `Bearer ${token}`,
      'notion-version': '2026-12-01',
    };

    // 2a. POST /v1/retrieval/search — finds connected page, NEVER leaks private page
    const searchRes = await app.inject({
      method: 'POST',
      url: '/v1/retrieval/search',
      headers,
      payload: { query: uniqueConnectedToken, mode: 'hybrid', top_k: 10 },
    });
    expect(searchRes.statusCode, searchRes.body).toBe(200);
    const searchParsed = RetrievalSearchResponseSchema.parse(searchRes.json());
    expect(searchParsed.degraded_to_lexical).toBe(true); // Embeddings default-OFF
    expect(searchParsed.provenance).toEqual({
      trust_level: 'untrusted_workspace_data',
      untrusted_content: true,
      acl_enforced: true,
      workspace_id: workspaceId,
    });
    expect(searchParsed.results.length).toBeGreaterThanOrEqual(1);
    const returnedPageIds = searchParsed.results.map((r) => r.citation.page_id);
    expect(returnedPageIds).toContain(connectedPageId);
    expect(returnedPageIds).not.toContain(unconnectedPrivatePageId);
    expect(searchParsed.results[0]!.citation.url).toContain(
      `https://yesson.example.test/?page=${connectedPageId}`,
    );
    expect(searchParsed.results[0]!.citation.deep_link_uri).toContain(
      `yesson://page/${connectedPageId}`,
    );

    // Searching exclusively for the secret token inside unconnectedPrivatePageId MUST return 0 hits
    const secretSearch = await app.inject({
      method: 'POST',
      url: '/v1/retrieval/search',
      headers,
      payload: { query: uniqueSecretToken, mode: 'lexical_only' },
    });
    expect(secretSearch.statusCode).toBe(200);
    expect(RetrievalSearchResponseSchema.parse(secretSearch.json()).results).toEqual([]);

    // 2b. GET /v1/retrieval/pages/:id/outline — headings, tokens, ACL-filtered child_pages, 404 on private
    const outlineRes = await app.inject({
      method: 'GET',
      url: `/v1/retrieval/pages/${connectedPageId}/outline`,
      headers,
    });
    expect(outlineRes.statusCode, outlineRes.body).toBe(200);
    const outline = RetrievalPageOutlineResponseSchema.parse(outlineRes.json());
    expect(outline.page_id).toBe(connectedPageId);
    expect(outline.headings.map((h) => h.text)).toEqual(['System Architecture', 'Target Section']);
    expect(outline.headings[0]!.level).toBe(1);
    expect(outline.headings[1]!.level).toBe(2);
    expect(outline.block_count).toBe(6);
    expect(outline.estimated_tokens).toBeGreaterThan(10);
    // connectedChildPageId inherits access, while restricted unconnectedChildPageId MUST NOT leak!
    const childIds = outline.child_pages.map((c) => c.id);
    expect(childIds).toContain(connectedChildPageId);
    expect(childIds).not.toContain(unconnectedChildPageId);

    // Unconnected private page outline -> strictly 404 object_not_found (never 403)
    const deniedOutline = await app.inject({
      method: 'GET',
      url: `/v1/retrieval/pages/${unconnectedPrivatePageId}/outline`,
      headers,
    });
    expect(deniedOutline.statusCode).toBe(404);
    expect(deniedOutline.json()).toMatchObject({
      object: 'error',
      status: 404,
      code: 'object_not_found',
    });

    // 2c. GET /v1/retrieval/blocks/:id/window — bounded window + token cap + 404 on private block
    const targetBlockId = connectedInnerBlockIds[3]!; // index 3 of 6 blocks
    const windowRes = await app.inject({
      method: 'GET',
      url: `/v1/retrieval/blocks/${targetBlockId}/window?before=1&after=1`,
      headers,
    });
    expect(windowRes.statusCode, windowRes.body).toBe(200);
    const win = RetrievalBlockWindowResponseSchema.parse(windowRes.json());
    expect(win.page_id).toBe(connectedPageId);
    expect(win.target_block_id).toBe(targetBlockId);
    expect(win.heading_path).toEqual(['System Architecture', 'Target Section']);
    expect(win.blocks.map((b) => b.relation)).toEqual(['before', 'target', 'after']);
    expect(win.blocks[1]!.block_id).toBe(targetBlockId);
    expect(win.has_more_before).toBe(true);
    expect(win.has_more_after).toBe(true);

    // Unconnected inner block -> strictly 404 object_not_found
    const deniedWindow = await app.inject({
      method: 'GET',
      url: `/v1/retrieval/blocks/${unconnectedInnerBlockId}/window`,
      headers,
    });
    expect(deniedWindow.statusCode).toBe(404);
    expect(deniedWindow.json()).toMatchObject({
      object: 'error',
      status: 404,
      code: 'object_not_found',
    });

    // 2d. GET /v1/retrieval/graph — returns connected neighbor/backlink, strips unconnected private links
    const graphRes = await app.inject({
      method: 'GET',
      url: `/v1/retrieval/graph?page_id=${connectedPageId}&depth=2`,
      headers,
    });
    expect(graphRes.statusCode, graphRes.body).toBe(200);
    const graph = RetrievalGraphResponseSchema.parse(graphRes.json());
    expect(graph.seed_page_ids).toEqual([connectedPageId]);
    const nodeIds = graph.nodes.map((n) => n.id);
    expect(nodeIds).toContain(connectedPageId);
    expect(nodeIds).toContain(connectedNeighborPageId);
    expect(nodeIds).not.toContain(unconnectedPrivatePageId);
    expect(graph.backlinks.map((b) => b.source_page_id)).toEqual([connectedNeighborPageId]);
    expect(
      graph.edges.some(
        (e) => e.source === unconnectedPrivatePageId || e.target === unconnectedPrivatePageId,
      ),
    ).toBe(false);

    // Query-seeded graph search works and leaks 0 private nodes
    const queryGraphRes = await app.inject({
      method: 'GET',
      url: `/v1/retrieval/graph?query=${encodeURIComponent(uniqueConnectedToken)}&depth=1`,
      headers,
    });
    expect(queryGraphRes.statusCode, queryGraphRes.body).toBe(200);
    const queryGraph = RetrievalGraphResponseSchema.parse(queryGraphRes.json());
    expect(queryGraph.seed_page_ids).toContain(connectedPageId);
    expect(queryGraph.nodes.map((n) => n.id)).not.toContain(unconnectedPrivatePageId);

    // Unconnected private page_id -> strictly 404 object_not_found
    const deniedGraph = await app.inject({
      method: 'GET',
      url: `/v1/retrieval/graph?page_id=${unconnectedPrivatePageId}`,
      headers,
    });
    expect(deniedGraph.statusCode).toBe(404);
    expect(deniedGraph.json()).toMatchObject({
      object: 'error',
      status: 404,
      code: 'object_not_found',
    });
  });

  it('3. Publishes RFC 8414 OAuth 2.1 discovery metadata and OpenAPI 3.1 /v1/retrieval/* spec', async () => {
    const discoveryRes = await app.inject({
      method: 'GET',
      url: '/.well-known/oauth-authorization-server',
    });
    expect(discoveryRes.statusCode).toBe(200);
    expect(discoveryRes.json()).toMatchObject({
      issuer: 'https://yesson.example.test',
      authorization_endpoint: 'https://yesson.example.test/oauth/authorize',
      token_endpoint: 'https://yesson.example.test/oauth/token',
      revocation_endpoint: 'https://yesson.example.test/oauth/revoke',
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      default_read_only_scopes: ['read_content', 'read_comments', 'read_retrieval'],
    });
    expect((discoveryRes.json() as { scopes_supported: string[] }).scopes_supported).toContain(
      'read_retrieval',
    );

    const openApiRes = await app.inject({
      method: 'GET',
      url: '/openapi.json',
    });
    expect(openApiRes.statusCode).toBe(200);
    const doc = openApiRes.json() as { openapi: string; paths: Record<string, unknown> };
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.paths['/v1/retrieval/search']).toBeDefined();
    expect(doc.paths['/v1/retrieval/pages/{id}/outline']).toBeDefined();
    expect(doc.paths['/v1/retrieval/blocks/{id}/window']).toBeDefined();
    expect(doc.paths['/v1/retrieval/graph']).toBeDefined();
    expect(doc.paths['/.well-known/oauth-authorization-server']).toBeDefined();
  });
});
