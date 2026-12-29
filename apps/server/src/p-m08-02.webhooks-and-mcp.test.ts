import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createUuidV7 } from '@yesson/contracts';
import {
  YessonPublicApiClient,
  createHttpMcpServer,
  createYessonMcpServer,
  type RunningHttpMcpServer,
} from '@yesson/mcp';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { computeWebhookSignature } from './modules/automation/webhook.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');
  return { verifier, challenge };
}

interface RecordedWebhookRequest {
  url: string;
  headers: Record<string, string>;
  rawBody: string;
  body: Record<string, unknown>;
}

describe('P-M08-02 — Signed Outbound Webhooks & First-Party MCP Server (E2E)', () => {
  let app: FastifyInstance;
  let db: Kysely<Database>;
  let apiBaseUrl: string;
  let mcpHttp: RunningHttpMcpServer;

  let workspaceId: string;
  let ownerUserId: string;

  // Controllable DNS & fetch mocks for outbound webhooks
  let dnsOverrides: Record<string, Array<{ address: string; family: number }>> = {};
  let recordedWebhooks: RecordedWebhookRequest[] = [];
  let nextWebhookResponses: Array<{
    status: number;
    body?: string;
    headers?: Record<string, string>;
  }> = [];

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
      enableWebhookWorker: false,
      outboundWebhookOptions: {
        retryBaseDelayMs: 50,
        maxAttempts: 3,
        resolveDns: async (hostname) => {
          if (dnsOverrides[hostname]) {
            return dnsOverrides[hostname]!;
          }
          return [{ address: '93.184.216.34', family: 4 }];
        },
        fetchImpl: async (inputUrl, init) => {
          const url = String(inputUrl);
          const rawBody = typeof init?.body === 'string' ? init.body : '';
          const headers: Record<string, string> = {};
          if (init?.headers && typeof init.headers === 'object' && !Array.isArray(init.headers)) {
            for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
              headers[k.toLowerCase()] = v;
            }
          }
          recordedWebhooks.push({
            url,
            headers,
            rawBody,
            body: rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {},
          });

          const scripted = nextWebhookResponses.shift() ?? {
            status: 200,
            body: '{"received":true}',
          };
          return new Response(scripted.body ?? '', {
            status: scripted.status,
            headers: scripted.headers ?? { 'content-type': 'application/json' },
          });
        },
      },
    });

    await app.listen({ host: '127.0.0.1', port: 0 });
    const addr = app.server.address() as AddressInfo;
    apiBaseUrl = `http://127.0.0.1:${addr.port}`;

    mcpHttp = await createHttpMcpServer({
      apiBaseUrl,
      host: '127.0.0.1',
      port: 0,
    });

    workspaceId = createUuidV7();
    ownerUserId = createUuidV7();
    const runTag = crypto.randomBytes(6).toString('hex');
    const now = new Date();

    await db
      .insertInto('workspace')
      .values({
        id: workspaceId,
        slug: `ms08-p2-${runTag}`,
        name: 'MS-08 Part 2 Workspace',
        created_at: now,
        updated_at: now,
      })
      .execute();

    await db
      .insertInto('user')
      .values({
        id: ownerUserId,
        email: `owner-p2-${runTag}@yesson.test`,
        email_verified: true,
        name: 'Workspace Owner',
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
  });

  afterAll(async () => {
    await mcpHttp.close();
    await app.close();
    await db.destroy();
  });

  async function createInternalIntegration(name: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name,
        description: 'Automated test integration',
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
    expect(res.statusCode).toBe(201);
    return res.json() as {
      integration: { id: string; bot_user_id: string; name: string };
      secret: string;
    };
  }

  async function createPage(title: string, parentId?: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        title,
        ...(parentId ? { parent_id: parentId } : {}),
        actor_id: ownerUserId,
      },
    });
    expect(res.statusCode).toBe(201);
    return res.json() as { id: string; title: string };
  }

  async function connectIntegration(pageId: string, appId: string, level = 'full_access') {
    const res = await app.inject({
      method: 'POST',
      url: `/api/pages/${pageId}/connections`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        integration_app_id: appId,
        level,
      },
    });
    expect(res.statusCode).toBe(201);
  }

  it('Suite 1 & 2 & 3 — Outbound Webhooks: all 6 events, HMAC-SHA256, retries, redeliver, zero-leak bot ACL & SSRF', async () => {
    recordedWebhooks = [];
    nextWebhookResponses = [];
    dnsOverrides = {};

    const { integration } = await createInternalIntegration('Webhook Suite Bot');
    const rootPage = await createPage('Webhook Connected Root');
    const privatePage = await createPage('Webhook Unconnected Private Page');
    await connectIntegration(rootPage.id, integration.id, 'full_access');

    // Drain any prior outbox events before subscribing
    await app.inject({
      method: 'POST',
      url: '/api/webhooks/process',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId },
    });

    // SSRF rejection at subscription creation
    for (const badUrl of [
      'http://127.0.0.1:8080/hook',
      'http://169.254.169.254/latest/meta-data/',
      'http://localhost:3001/health',
    ]) {
      const ssrfCreate = await app.inject({
        method: 'POST',
        url: `/api/integrations/${integration.id}/webhooks`,
        headers: { 'x-actor-id': ownerUserId },
        payload: {
          workspace_id: workspaceId,
          url: badUrl,
          events: ['page.created'],
        },
      });
      expect(ssrfCreate.statusCode).toBe(400);
    }

    // DNS rebinding to private IP at creation
    dnsOverrides['evil-private.example'] = [{ address: '10.0.0.5', family: 4 }];
    const ssrfDnsCreate = await app.inject({
      method: 'POST',
      url: `/api/integrations/${integration.id}/webhooks`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        url: 'https://evil-private.example/hook',
        events: ['page.created'],
      },
    });
    expect(ssrfDnsCreate.statusCode).toBe(400);

    // Create valid subscription covering all 6 webhook events
    const subRes = await app.inject({
      method: 'POST',
      url: `/api/integrations/${integration.id}/webhooks`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        url: 'https://hooks.example.test/yesson',
        description: 'All 6 events receiver',
        events: [
          'page.created',
          'page.updated',
          'page.deleted',
          'database.row.created',
          'database.row.updated',
          'comment.created',
        ],
      },
    });
    expect(subRes.statusCode).toBe(201);
    const createdSub = subRes.json() as {
      subscription: { id: string; secret_prefix: string };
      signing_secret: string;
    };
    expect(createdSub.signing_secret.startsWith('whsec_')).toBe(true);

    // Verify signing secret is encrypted at rest (not plaintext)
    const dbSubRow = await db
      .selectFrom('webhook_subscription')
      .select(['secret_encrypted'])
      .where('id', '=', createdSub.subscription.id)
      .executeTakeFirstOrThrow();
    expect(dbSubRow.secret_encrypted).not.toContain(createdSub.signing_secret);
    expect(dbSubRow.secret_encrypted).toMatch(/^[a-zA-Z0-9_-]+:v1:/);

    // Trigger all 6 events on connected resources
    // 1. page.created
    const childPage = await createPage('Webhook Child Page', rootPage.id);
    // 2. page.updated
    const updRes = await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${childPage.id}`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        title: 'Webhook Child Page Renamed',
        actor_id: ownerUserId,
      },
    });
    expect(updRes.statusCode).toBe(200);
    // 3. comment.created
    const cmtRes = await app.inject({
      method: 'POST',
      url: `/api/pages/${childPage.id}/comments`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        anchor_type: 'page',
        body: 'Triggering comment webhook',
        actor_id: ownerUserId,
      },
    });
    expect(cmtRes.statusCode).toBe(201);
    // 4. database + database.row.created + 5. database.row.updated
    const dbCreateRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        parent_id: rootPage.id,
        title: 'Webhook Tasks DB',
        actor_id: ownerUserId,
      },
    });
    expect(dbCreateRes.statusCode).toBe(201);
    const createdDb = dbCreateRes.json() as { id: string; block_id: string };
    const rowCreateRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${createdDb.id}/rows`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        title: 'Row Alpha',
        actor_id: ownerUserId,
      },
    });
    expect(rowCreateRes.statusCode).toBe(201);
    const createdRow = rowCreateRes.json() as { id: string };

    const rowUpdateRes = await app.inject({
      method: 'PATCH',
      url: `/api/databases/${createdDb.id}/rows/${createdRow.id}`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        title: 'Row Alpha Updated',
        actor_id: ownerUserId,
      },
    });
    expect(rowUpdateRes.statusCode).toBe(200);

    // 6. page.deleted (trash connected childPage)
    const trashRes = await app.inject({
      method: 'POST',
      url: `/internal/blocks/${childPage.id}/trash`,
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, actor_id: ownerUserId },
    });
    expect(trashRes.statusCode).toBe(200);

    // Also mutate UNCONNECTED private page & comment -> MUST NOT trigger any webhook delivery!
    await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${privatePage.id}`,
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, title: 'Secret Renamed Title', actor_id: ownerUserId },
    });
    await app.inject({
      method: 'POST',
      url: `/api/pages/${privatePage.id}/comments`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        anchor_type: 'page',
        body: 'Top secret private comment',
        actor_id: ownerUserId,
      },
    });

    // Process webhooks
    const procRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/process',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId },
    });
    expect(procRes.statusCode).toBe(200);

    const receivedEvents = new Set(recordedWebhooks.map((r) => r.headers['x-yesson-event']));
    expect(receivedEvents.has('page.created')).toBe(true);
    expect(receivedEvents.has('page.updated')).toBe(true);
    expect(receivedEvents.has('page.deleted')).toBe(true);
    expect(receivedEvents.has('database.row.created')).toBe(true);
    expect(receivedEvents.has('database.row.updated')).toBe(true);
    expect(receivedEvents.has('comment.created')).toBe(true);

    // Verify ZERO leakage of unconnected private page
    for (const req of recordedWebhooks) {
      expect(req.rawBody).not.toContain(privatePage.id);
      expect(req.rawBody).not.toContain('Secret Renamed Title');
      expect(req.rawBody).not.toContain('Top secret private comment');
      // Verify valid HMAC-SHA256 signature on every delivery
      const ts = req.headers['x-yesson-timestamp']!;
      const sig = req.headers['x-yesson-signature-256']!;
      expect(sig).toBe(computeWebhookSignature(createdSub.signing_secret, ts, req.rawBody));
      expect(req.headers['x-yesson-delivery-id']).toBeTruthy();
      expect(req.headers['x-yesson-subscription-id']).toBe(createdSub.subscription.id);
    }

    // Verify delivery log endpoint
    const logsRes = await app.inject({
      method: 'GET',
      url: `/api/integrations/${integration.id}/webhooks/${createdSub.subscription.id}/deliveries?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': ownerUserId },
    });
    expect(logsRes.statusCode).toBe(200);
    const logsBody = logsRes.json() as {
      results: Array<{
        id: string;
        status: string;
        last_http_status: number;
        attempt_count: number;
      }>;
    };
    expect(logsBody.results.length).toBeGreaterThanOrEqual(6);
    expect(
      logsBody.results.every((d) => d.status === 'succeeded' && d.last_http_status === 200),
    ).toBe(true);

    // Exponential backoff retry test: 500 -> retrying (+50ms), 500 -> retrying (+100ms), 200 -> succeeded
    recordedWebhooks = [];
    nextWebhookResponses = [
      { status: 500, body: 'upstream error 1' },
      { status: 502, body: 'upstream error 2' },
      { status: 200, body: 'ok on 3rd attempt' },
    ];

    const retryPage = await createPage('Retry Backoff Page', rootPage.id);
    const t0 = new Date('2026-12-21T13:00:00.000Z');
    const tick1 = await app.inject({
      method: 'POST',
      url: '/api/webhooks/process',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, now: t0.toISOString() },
    });
    expect(tick1.statusCode).toBe(200);
    expect((tick1.json() as { deliveries_retrying: number }).deliveries_retrying).toBe(1);

    const retryLog1 = await db
      .selectFrom('webhook_delivery')
      .selectAll()
      .where('subscription_id', '=', createdSub.subscription.id)
      .where('entity_id', '=', retryPage.id)
      .executeTakeFirstOrThrow();
    expect(retryLog1.status).toBe('retrying');
    expect(retryLog1.attempt_count).toBe(1);
    const delta1 = new Date(retryLog1.next_attempt_at).getTime() - t0.getTime();
    expect(delta1).toBe(50);

    // Attempt 2 at t0 + 50ms -> fails with 502, next delay = 100ms
    const t1 = new Date(t0.getTime() + 50);
    await app.inject({
      method: 'POST',
      url: '/api/webhooks/process',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, now: t1.toISOString() },
    });
    const retryLog2 = await db
      .selectFrom('webhook_delivery')
      .selectAll()
      .where('id', '=', retryLog1.id)
      .executeTakeFirstOrThrow();
    expect(retryLog2.status).toBe('retrying');
    expect(retryLog2.attempt_count).toBe(2);
    const delta2 = new Date(retryLog2.next_attempt_at).getTime() - t1.getTime();
    expect(delta2).toBe(100);

    // Attempt 3 at t1 + 100ms -> succeeds
    const t2 = new Date(t1.getTime() + 100);
    await app.inject({
      method: 'POST',
      url: '/api/webhooks/process',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, now: t2.toISOString() },
    });
    const retryLog3 = await db
      .selectFrom('webhook_delivery')
      .selectAll()
      .where('id', '=', retryLog1.id)
      .executeTakeFirstOrThrow();
    expect(retryLog3.status).toBe('succeeded');
    expect(retryLog3.attempt_count).toBe(3);

    // Delivery-time SSRF redirect protection (302 -> loopback) fails immediately with 0 retries
    nextWebhookResponses = [{ status: 302, headers: { location: 'http://127.0.0.1:9999/steal' } }];
    const ssrfPage = await createPage('Redirect SSRF Test', rootPage.id);
    const t3 = new Date(t2.getTime() + 1000);
    await app.inject({
      method: 'POST',
      url: '/api/webhooks/process',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId, now: t3.toISOString() },
    });
    const ssrfDelivery = await db
      .selectFrom('webhook_delivery')
      .selectAll()
      .where('subscription_id', '=', createdSub.subscription.id)
      .where('entity_id', '=', ssrfPage.id)
      .executeTakeFirstOrThrow();
    expect(ssrfDelivery.status).toBe('failed');
    expect(ssrfDelivery.attempt_count).toBe(1);
    expect(ssrfDelivery.last_error).toContain('private or reserved CIDR');

    // Manual redeliver works after failure
    nextWebhookResponses = [{ status: 200, body: 'redelivered ok' }];
    const redelRes = await app.inject({
      method: 'POST',
      url: `/api/integrations/${integration.id}/webhooks/${createdSub.subscription.id}/deliveries/${ssrfDelivery.id}/redeliver`,
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId },
    });
    expect(redelRes.statusCode).toBe(200);
    await app.inject({
      method: 'POST',
      url: '/api/webhooks/process',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceId },
    });
    const redelAfter = await db
      .selectFrom('webhook_delivery')
      .selectAll()
      .where('id', '=', ssrfDelivery.id)
      .executeTakeFirstOrThrow();
    expect(redelAfter.status).toBe('succeeded');
  });

  it('Suite 4, 5 & 6 — First-Party MCP Server E2E: Streamable HTTP + OAuth 2.1/Bearer, 12 Tools, 2 Resources, ^block-id Round-Trip, Bot History Revert & Zero-Leak ACL', async () => {
    const { integration, secret: botToken } = await createInternalIntegration('MCP E2E Bot');
    const botUserId = integration.bot_user_id;

    // Workspace fixtures: connected root, unconnected private page, linked pages, connected DB, unconnected DB
    const connectedRoot = await createPage('MCP Connected Root');
    const linkedPeer = await createPage('MCP Linked Peer', connectedRoot.id);
    const unconnectedPage = await createPage('Unconnected Secret Page');

    await connectIntegration(connectedRoot.id, integration.id, 'full_access');

    // Create connected & unconnected databases
    const connDbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        parent_id: connectedRoot.id,
        title: 'MCP Projects DB',
        actor_id: ownerUserId,
      },
    });
    expect(connDbRes.statusCode).toBe(201);
    const connDb = connDbRes.json() as {
      id: string;
      block_id: string;
      properties: Array<{ id: string; name: string; type: string }>;
    };

    // Add a Select property "Priority" to the connected database
    const addPropRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${connDb.id}/properties`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'Priority',
        type: 'select',
        config: {
          options: [
            { id: 'opt-high', name: 'High', color: 'red' },
            { id: 'opt-low', name: 'Low', color: 'gray' },
          ],
        },
        actor_id: ownerUserId,
      },
    });
    expect(addPropRes.statusCode).toBe(201);

    const unconnDbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        parent_id: unconnectedPage.id,
        title: 'Private HR DB',
        actor_id: ownerUserId,
      },
    });
    expect(unconnDbRes.statusCode).toBe(201);
    const unconnDb = unconnDbRes.json() as { id: string; block_id: string };

    // Seed links for backlinks & graph neighbors:
    // linkedPeer -> connectedRoot (connected), unconnectedPage -> connectedRoot (MUST BE HIDDEN!)
    await db
      .insertInto('link')
      .values([
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          source_block_id: linkedPeer.id,
          target_block_id: connectedRoot.id,
          source_inner_block_id: null,
          kind: 'wikilink',
          created_at: new Date(),
        },
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          source_block_id: unconnectedPage.id,
          target_block_id: connectedRoot.id,
          source_inner_block_id: null,
          kind: 'wikilink',
          created_at: new Date(),
        },
      ])
      .execute();

    // 1. Verify RFC 9728 Protected Resource Metadata & 401 WWW-Authenticate on unauthenticated /mcp
    const metaRes = await fetch(`${mcpHttp.url}/.well-known/oauth-protected-resource`);
    expect(metaRes.status).toBe(200);
    const metaJson = (await metaRes.json()) as {
      resource: string;
      authorization_servers: string[];
    };
    expect(metaJson.resource).toBe(`${mcpHttp.url}/mcp`);
    expect(metaJson.authorization_servers).toContain(apiBaseUrl);

    const unauthRes = await fetch(mcpHttp.mcpUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get('www-authenticate')).toContain('resource_metadata=');

    // 2. Connect real MCP Client over StreamableHTTPClientTransport with Internal Bearer Token
    const transport = new StreamableHTTPClientTransport(new URL(mcpHttp.mcpUrl), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${botToken}`,
        },
      },
    });
    const client = new Client({ name: 'yesson-e2e-client', version: '1.0.0' });
    await client.connect(transport);

    try {
      // 3. Tool discovery: assert all 16 tools are exposed
      const toolsList = await client.listTools();
      const toolNames = toolsList.tools.map((t) => t.name).sort();
      expect(toolNames).toEqual([
        'add_comment',
        'append_content',
        'create_page',
        'create_row',
        'get_blocks_window',
        'get_graph_neighbors',
        'get_outline',
        'get_page',
        'hybrid_search',
        'list_backlinks',
        'list_comments',
        'query_database',
        'query_knowledge_graph',
        'search',
        'update_blocks',
        'update_row',
      ]);

      // 4. Resource templates discovery
      const templates = await client.listResourceTemplates();
      const uris = templates.resourceTemplates.map((rt) => rt.uriTemplate).sort();
      expect(uris).toEqual(['yesson://database/{id}/schema', 'yesson://page/{id}']);

      // 5. create_page + get_page canonical Markdown with ^block-id anchors
      const createdPageCall = await client.callTool({
        name: 'create_page',
        arguments: {
          parent_page_id: connectedRoot.id,
          title: 'MCP Authored Spec',
          markdown: '## Goals\nOriginal paragraph text\n- [ ] First checklist item',
        },
      });
      expect(createdPageCall.isError).not.toBe(true);
      const createdPageObj = JSON.parse(
        (createdPageCall.content as Array<{ text: string }>)[0]!.text,
      ) as { id: string };
      const newPageId = createdPageObj.id;
      expect(newPageId).toBeTruthy();

      const getPage1 = await client.callTool({
        name: 'get_page',
        arguments: { page_id: newPageId },
      });
      expect(getPage1.isError).not.toBe(true);
      const mdBefore = (getPage1.content as Array<{ text: string }>)[0]!.text;
      expect(mdBefore).toContain('# MCP Authored Spec');
      expect(mdBefore).toMatch(/## Goals \^[0-9a-f-]{36}/i);
      const paraMatch = /Original paragraph text \^([0-9a-f-]{36})/i.exec(mdBefore);
      expect(paraMatch).not.toBeNull();
      const targetBlockId = paraMatch![1]!;

      // Record pre-edit snapshot ID from Page History
      const snapsBeforeRes = await app.inject({
        method: 'GET',
        url: `/internal/pages/${newPageId}/snapshots?workspace_id=${workspaceId}`,
        headers: { 'x-actor-id': ownerUserId },
      });
      expect(snapsBeforeRes.statusCode).toBe(200);
      const snapsBefore = snapsBeforeRes.json() as {
        results: Array<{ id: string; actor_id: string | null }>;
      };
      expect(snapsBefore.results.length).toBeGreaterThanOrEqual(1);
      const preEditSnapshotId = snapsBefore.results[0]!.id;
      expect(snapsBefore.results[0]!.actor_id).toBe(botUserId);

      // 6. Surgical Markdown+block-ID round-trip edit via update_blocks + append_content
      const updateRes = await client.callTool({
        name: 'update_blocks',
        arguments: {
          edits: [
            {
              block_id: targetBlockId,
              markdown: 'Surgically **edited** by MCP Bot',
            },
          ],
        },
      });
      expect(updateRes.isError).not.toBe(true);

      const appendRes = await client.callTool({
        name: 'append_content',
        arguments: {
          block_id: newPageId,
          after_block_id: targetBlockId,
          markdown: 'Appended line right after edited block',
        },
      });
      expect(appendRes.isError).not.toBe(true);

      // Verify exact same ^block-id retained & new block inserted immediately after
      const getPage2 = await client.callTool({
        name: 'get_page',
        arguments: { page_id: newPageId },
      });
      const mdAfter = (getPage2.content as Array<{ text: string }>)[0]!.text;
      expect(mdAfter).toContain(`Surgically **edited** by MCP Bot ^${targetBlockId}`);
      expect(mdAfter).toMatch(/Appended line right after edited block \^[0-9a-f-]{36}/i);
      expect(mdAfter.indexOf('Surgically **edited**')).toBeLessThan(
        mdAfter.indexOf('Appended line right after edited block'),
      );

      // 7. Page History attribution to Bot User & 1-click revert
      const snapsAfterRes = await app.inject({
        method: 'GET',
        url: `/internal/pages/${newPageId}/snapshots?workspace_id=${workspaceId}`,
        headers: { 'x-actor-id': ownerUserId },
      });
      const snapsAfter = snapsAfterRes.json() as {
        results: Array<{ id: string; actor_id: string | null }>;
      };
      expect(snapsAfter.results.length).toBeGreaterThan(snapsBefore.results.length);
      expect(snapsAfter.results[0]!.actor_id).toBe(botUserId);

      // 1-click restore to pre-edit snapshot
      const restoreRes = await app.inject({
        method: 'POST',
        url: `/internal/pages/${newPageId}/snapshots/${preEditSnapshotId}/restore`,
        headers: { 'x-actor-id': ownerUserId },
        payload: { workspace_id: workspaceId, actor_id: ownerUserId },
      });
      expect(restoreRes.statusCode).toBe(200);

      const getPageReverted = await client.callTool({
        name: 'get_page',
        arguments: { page_id: newPageId },
      });
      const mdReverted = (getPageReverted.content as Array<{ text: string }>)[0]!.text;
      expect(mdReverted).toContain(`Original paragraph text ^${targetBlockId}`);
      expect(mdReverted).not.toContain('Surgically **edited** by MCP Bot');

      // 8. Database create_row, update_row, query_database & schema resource
      const createRowCall = await client.callTool({
        name: 'create_row',
        arguments: {
          database_id: connDb.block_id,
          properties: {
            Name: { title: [{ type: 'text', text: { content: 'Launch MCP' } }] },
            Priority: { select: { name: 'High' } },
          },
          markdown: 'Row details written by MCP bot',
        },
      });
      expect(createRowCall.isError).not.toBe(true);
      const createdRow = JSON.parse(
        (createRowCall.content as Array<{ text: string }>)[0]!.text,
      ) as { id: string };

      const updateRowCall = await client.callTool({
        name: 'update_row',
        arguments: {
          row_id: createdRow.id,
          properties: {
            Priority: { select: { name: 'Low' } },
          },
        },
      });
      expect(updateRowCall.isError).not.toBe(true);

      const queryCall = await client.callTool({
        name: 'query_database',
        arguments: {
          database_id: connDb.block_id,
          filter: {
            property: 'Priority',
            select: { equals: 'Low' },
          },
        },
      });
      expect(queryCall.isError).not.toBe(true);
      const queryData = JSON.parse((queryCall.content as Array<{ text: string }>)[0]!.text) as {
        results: Array<{ id: string }>;
      };
      expect(queryData.results.map((r) => r.id)).toContain(createdRow.id);

      // 9. Comments: add_comment & list_comments attributed to botUserId
      const addCommentCall = await client.callTool({
        name: 'add_comment',
        arguments: {
          page_id: connectedRoot.id,
          text: 'Reviewed via MCP bot',
        },
      });
      expect(addCommentCall.isError).not.toBe(true);

      const listCommentsCall = await client.callTool({
        name: 'list_comments',
        arguments: { block_id: connectedRoot.id },
      });
      expect(listCommentsCall.isError).not.toBe(true);
      const commentsData = JSON.parse(
        (listCommentsCall.content as Array<{ text: string }>)[0]!.text,
      ) as {
        results: Array<{ created_by: { id: string }; rich_text: Array<{ plain_text: string }> }>;
      };
      expect(
        commentsData.results.some(
          (c) =>
            c.created_by.id === botUserId &&
            c.rich_text.map((r) => r.plain_text).join('') === 'Reviewed via MCP bot',
        ),
      ).toBe(true);

      // 10. Backlinks & Graph Neighbors (zero-leak: linkedPeer visible, unconnectedPage hidden)
      const backlinksCall = await client.callTool({
        name: 'list_backlinks',
        arguments: { page_id: connectedRoot.id },
      });
      expect(backlinksCall.isError).not.toBe(true);
      const backlinksData = JSON.parse(
        (backlinksCall.content as Array<{ text: string }>)[0]!.text,
      ) as { results: Array<{ source_page_id: string }> };
      expect(backlinksData.results.map((b) => b.source_page_id)).toContain(linkedPeer.id);
      expect(backlinksData.results.map((b) => b.source_page_id)).not.toContain(unconnectedPage.id);

      const graphCall = await client.callTool({
        name: 'get_graph_neighbors',
        arguments: { page_id: connectedRoot.id, depth: 1, direction: 'in' },
      });
      expect(graphCall.isError).not.toBe(true);
      const graphData = JSON.parse((graphCall.content as Array<{ text: string }>)[0]!.text) as {
        nodes: Array<{ id: string }>;
      };
      const nodeIds = graphData.nodes.map((n) => n.id);
      expect(nodeIds).toContain(connectedRoot.id);
      expect(nodeIds).toContain(linkedPeer.id);
      expect(nodeIds).not.toContain(unconnectedPage.id);

      // 11. Search excludes unconnected page
      const searchCall = await client.callTool({
        name: 'search',
        arguments: { query: 'Unconnected Secret' },
      });
      expect(searchCall.isError).not.toBe(true);
      const searchData = JSON.parse((searchCall.content as Array<{ text: string }>)[0]!.text) as {
        results: Array<{ id: string }>;
      };
      expect(searchData.results.map((r) => r.id)).not.toContain(unconnectedPage.id);

      // 12. Resources read: yesson://page/{id} & yesson://database/{id}/schema
      const pageResource = await client.readResource({
        uri: `yesson://page/${newPageId}`,
      });
      const pageResText = (pageResource.contents[0] as { text: string }).text;
      expect(pageResText).toContain(`Original paragraph text ^${targetBlockId}`);

      const dbResource = await client.readResource({
        uri: `yesson://database/${connDb.block_id}/schema`,
      });
      const dbResJson = JSON.parse((dbResource.contents[0] as { text: string }).text) as {
        database: { id: string };
        data_source: { properties: Record<string, unknown> };
      };
      expect(dbResJson.database.id).toBe(connDb.block_id);
      expect(dbResJson.data_source.properties).toHaveProperty('Priority');

      // 13. Strict Zero-Leak ACL Denial on unconnected page & database
      const deniedGetPage = await client.callTool({
        name: 'get_page',
        arguments: { page_id: unconnectedPage.id },
      });
      expect(deniedGetPage.isError).toBe(true);
      const deniedText = (deniedGetPage.content as Array<{ text: string }>)[0]!.text;
      expect(deniedText).toContain('object_not_found');
      expect(deniedText).not.toContain('Unconnected Secret Page');

      const deniedQueryDb = await client.callTool({
        name: 'query_database',
        arguments: { database_id: unconnDb.block_id },
      });
      expect(deniedQueryDb.isError).toBe(true);
      expect((deniedQueryDb.content as Array<{ text: string }>)[0]!.text).toContain(
        'object_not_found',
      );

      const deniedBacklinks = await client.callTool({
        name: 'list_backlinks',
        arguments: { page_id: unconnectedPage.id },
      });
      expect(deniedBacklinks.isError).toBe(true);

      const deniedComment = await client.callTool({
        name: 'add_comment',
        arguments: { page_id: unconnectedPage.id, text: 'Unauthorized comment' },
      });
      expect(deniedComment.isError).toBe(true);

      await expect(
        client.readResource({ uri: `yesson://page/${unconnectedPage.id}` }),
      ).rejects.toThrow();
    } finally {
      await client.close();
    }

    // 14. Verify OAuth 2.1 PKCE Access Token works cleanly with MCP Streamable HTTP
    const oauthCreateRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        name: 'MCP OAuth App',
        kind: 'public_oauth',
        redirect_uris: ['https://client.example.test/callback'],
        capabilities: {
          read_content: true,
          insert_content: true,
          update_content: true,
          read_comments: true,
          insert_comments: true,
          read_user_info: 'no_email',
        },
      },
    });
    expect(oauthCreateRes.statusCode).toBe(201);
    const oauthApp = oauthCreateRes.json() as {
      integration: { id: string; oauth_client: { client_id: string } };
      client_secret: string;
    };
    const pkce = createPkcePair();
    const authRes = await app.inject({
      method: 'POST',
      url: '/oauth/authorize',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceId,
        client_id: oauthApp.integration.oauth_client.client_id,
        redirect_uri: 'https://client.example.test/callback',
        code_challenge: pkce.challenge,
        code_challenge_method: 'S256',
        selected_page_ids: [connectedRoot.id],
      },
    });
    expect(authRes.statusCode).toBe(200);
    const { code } = authRes.json() as { code: string };

    const tokenRes = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      payload: {
        grant_type: 'authorization_code',
        code,
        redirect_uri: 'https://client.example.test/callback',
        client_id: oauthApp.integration.oauth_client.client_id,
        client_secret: oauthApp.client_secret,
        code_verifier: pkce.verifier,
      },
    });
    expect(tokenRes.statusCode).toBe(200);
    const { access_token: oauthAccessToken } = tokenRes.json() as { access_token: string };

    const oauthTransport = new StreamableHTTPClientTransport(new URL(mcpHttp.mcpUrl), {
      requestInit: {
        headers: { Authorization: `Bearer ${oauthAccessToken}` },
      },
    });
    const oauthClient = new Client({ name: 'yesson-oauth-mcp-client', version: '1.0.0' });
    await oauthClient.connect(oauthTransport);
    try {
      const pageRes = await oauthClient.callTool({
        name: 'get_page',
        arguments: { page_id: connectedRoot.id },
      });
      expect(pageRes.isError).not.toBe(true);
      expect((pageRes.content as Array<{ text: string }>)[0]!.text).toContain('MCP Connected Root');

      // OAuth token only authorized connectedRoot, NOT unconnectedPage
      const deniedOAuth = await oauthClient.callTool({
        name: 'get_page',
        arguments: { page_id: unconnectedPage.id },
      });
      expect(deniedOAuth.isError).toBe(true);
    } finally {
      await oauthClient.close();
    }

    // 15. Verify InMemoryTransport / stdio-compatible server instance works identically
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const localMcpServer = createYessonMcpServer(
      new YessonPublicApiClient({ apiBaseUrl, token: botToken }),
    );
    const localClient = new Client({ name: 'yesson-local-stdio-equiv', version: '1.0.0' });
    await localMcpServer.connect(serverTransport);
    await localClient.connect(clientTransport);
    try {
      const listed = await localClient.listTools();
      expect(listed.tools.length).toBe(16);
      const localGet = await localClient.callTool({
        name: 'get_page',
        arguments: { page_id: connectedRoot.id },
      });
      expect(localGet.isError).not.toBe(true);
    } finally {
      await localClient.close();
      await localMcpServer.close();
    }
  });
});
