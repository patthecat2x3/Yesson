import { createHash } from 'node:crypto';
import {
  AuthSessionResponseSchema,
  RagChunkItemSchema,
  RagChunkListResponseSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import type { FetchLike } from './modules/media/ssrf.js';
import { ProjectionsWorker } from './modules/projections/worker.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const TEST_AUTH_SECRET = 'yesson-p-m23d-05-chunk-inspector-secret-32bytes-min';

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  if (!setCookieHeader) return '';
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  return list
    .map((c) => c.split(';')[0]?.trim() ?? '')
    .filter(Boolean)
    .join('; ');
}

function buildPageYDoc(
  sections: Array<{ heading?: string; blockId: string; text: string }>,
): Buffer {
  const ydoc = new Y.Doc();
  const frag = ydoc.getXmlFragment('prosemirror');
  for (const section of sections) {
    if (section.heading) {
      const h = new Y.XmlElement('heading');
      h.setAttribute('level', '1');
      h.setAttribute('blockId', createUuidV7());
      h.insert(0, [new Y.XmlText(section.heading)]);
      frag.insert(frag.length, [h]);
    }
    const p = new Y.XmlElement('paragraph');
    p.setAttribute('blockId', section.blockId);
    p.insert(0, [new Y.XmlText(section.text)]);
    frag.insert(frag.length, [p]);
  }
  const update = Buffer.from(Y.encodeStateAsUpdate(ydoc));
  ydoc.destroy();
  return update;
}

describe('P-M23D-05 — RAG Chunk Inspector, Manual Editor, Re-Embed & Deletion API', () => {
  let db: Kysely<Database>;
  let app: FastifyInstance;
  let projectionsWorker: ProjectionsWorker;
  let embedCalls = 0;

  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    projectionsWorker = new ProjectionsWorker(db);

    const mockFetch: FetchLike = async (inputUrl, init) => {
      const url = String(inputUrl);
      const bodyText = typeof init?.body === 'string' ? init.body : '';
      if (url.includes('/embeddings')) {
        embedCalls += 1;
        const parsed = JSON.parse(bodyText) as { model: string; input: string[] };
        return new Response(
          JSON.stringify({
            model: parsed.model,
            data: parsed.input.map((_t, index) => ({
              index,
              embedding: [0.25, 0.5, 0.75, 0.25],
            })),
            usage: { prompt_tokens: 12, total_tokens: 12 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: 'unexpected url' }), { status: 404 });
    };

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
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
      enableRagBackfillWorker: false,
      ragAutoRunBackfillInProcess: false,
      ragIndexingOptions: {
        fetchImpl: mockFetch,
        validationOptions: {
          skipDnsLookup: true,
          allowInsecureHttpExternal: false,
          resolveDns: async () => [{ address: '127.0.0.1', family: 4 }],
        },
      },
    });
    await app.ready();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    for (const wsId of createdWorkspaceIds) {
      await db
        .deleteFrom('workspace')
        .where('id', '=', wsId)
        .execute()
        .catch(() => {});
    }
    if (createdUserIds.length > 0) {
      await db
        .deleteFrom('user')
        .where('id', 'in', createdUserIds)
        .execute()
        .catch(() => {});
    }
    await db?.destroy();
  }, 30_000);

  async function signUp(tag: string, name: string) {
    const email = `m23d05-${tag}-${createUuidV7().slice(-8)}@yesson.test`;
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, password: 'StrongChunkInspectorPassword!2026', name },
    });
    expect(res.statusCode, res.body).toBe(201);
    const parsed = AuthSessionResponseSchema.parse(res.json());
    createdUserIds.push(parsed.user.id);
    return {
      userId: parsed.user.id,
      cookie: extractCookieHeader(res.headers['set-cookie']),
    };
  }

  async function createWorkspace(name: string, cookie: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie },
      payload: { name, slug: `m23d05-${createUuidV7().slice(-10)}` },
    });
    expect(res.statusCode, res.body).toBe(201);
    const id = (res.json() as { id: string }).id;
    createdWorkspaceIds.push(id);
    return id;
  }

  async function seedPage(
    workspaceId: string,
    ownerId: string,
    title: string,
    text: string,
    heading?: string,
  ): Promise<string> {
    const pageId = createUuidV7();
    const now = new Date();
    await db
      .insertInto('block')
      .values({
        id: pageId,
        workspace_id: workspaceId,
        type: 'page',
        title,
        sort_key: 'a0',
        created_by: ownerId,
        created_at: now,
        updated_at: now,
      })
      .execute();

    await db
      .insertInto('yjs_doc')
      .values({
        block_id: pageId,
        workspace_id: workspaceId,
        snapshot: buildPageYDoc([
          { ...(heading !== undefined ? { heading } : {}), blockId: createUuidV7(), text },
        ]),
        state_vector_version: 1,
        updated_at: now,
      })
      .execute();

    await projectionsWorker.projectPage(workspaceId, pageId);
    return pageId;
  }

  it('lists, filters, manually edits (SHA-256 hash + re-embed), deletes chunks, and enforces workspace_admin ACL & cross-tenant isolation', async () => {
    embedCalls = 0;
    const owner = await signUp('owner', 'Chunk Admin');
    const member = await signUp('member', 'Regular Member');
    const outsider = await signUp('outsider', 'Other Tenant');

    const wsA = await createWorkspace('M23D05 Workspace A', owner.cookie);
    const wsB = await createWorkspace('M23D05 Workspace B', outsider.cookie);

    const addMemberRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${wsA}/members`,
      headers: { cookie: owner.cookie },
      payload: { user_id: member.userId, role: 'member' },
    });
    expect(addMemberRes.statusCode, addMemberRes.body).toBe(201);

    const pageAlpha = await seedPage(
      wsA,
      owner.userId,
      'Local RAG Architecture',
      'Pgvector stores 100% local embeddings on loopback 127.0.0.1 with 50% faster indexing.',
      'Overview',
    );
    const pageBeta = await seedPage(
      wsA,
      owner.userId,
      'Database Tuning',
      'HNSW iterative scan keeps latency under 25ms for 1M chunks.',
      'Benchmarks',
    );
    const pageTenantB = await seedPage(
      wsB,
      outsider.userId,
      'Tenant B Private Note',
      'Secret tenant B chunk that Workspace A must never inspect or mutate.',
      'Private',
    );

    // 1. Strict ACL enforcement: unauthenticated -> 401, non-admin member -> 403, outsider -> 403
    const unauthList = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${wsA}/rag/chunks`,
    });
    expect(unauthList.statusCode).toBe(401);

    const memberList = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${wsA}/rag/chunks`,
      headers: { cookie: member.cookie },
    });
    expect(memberList.statusCode).toBe(403);

    const outsiderList = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${wsA}/rag/chunks`,
      headers: { cookie: outsider.cookie },
    });
    expect(outsiderList.statusCode).toBe(403);

    // 2. Admin lists Workspace A chunks (paginated, excludes Tenant B)
    const listAllRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${wsA}/rag/chunks?limit=1&offset=0`,
      headers: { cookie: owner.cookie },
    });
    expect(listAllRes.statusCode, listAllRes.body).toBe(200);
    const page1 = RagChunkListResponseSchema.parse(listAllRes.json());
    expect(page1.total).toBe(2);
    expect(page1.results).toHaveLength(1);
    expect(page1.has_more).toBe(true);

    // Filter by page_id
    const byPageRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${wsA}/rag/chunks?page_id=${pageAlpha}`,
      headers: { cookie: owner.cookie },
    });
    expect(byPageRes.statusCode, byPageRes.body).toBe(200);
    const byPage = RagChunkListResponseSchema.parse(byPageRes.json());
    expect(byPage.total).toBe(1);
    expect(byPage.results[0]!.page_title).toBe('Local RAG Architecture');
    expect(byPage.results[0]!.has_embedding).toBe(false);

    // Filter by q (including literal % wildcard character that must be escaped)
    const byQueryRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${wsA}/rag/chunks?q=${encodeURIComponent('50% faster')}`,
      headers: { cookie: owner.cookie },
    });
    expect(byQueryRes.statusCode, byQueryRes.body).toBe(200);
    const byQuery = RagChunkListResponseSchema.parse(byQueryRes.json());
    expect(byQuery.total).toBe(1);
    expect(byQuery.results[0]!.page_id).toBe(pageAlpha);

    const chunkId = byPage.results[0]!.id;

    // 3. Manual PATCH while RAG embeddings are disabled recalculates SHA-256 hash & token_estimate with 0 outbound embed calls
    const editedText1 = 'Manually curated chunk content stored in local PostgreSQL.';
    const expectedHash1 = createHash('sha256').update(editedText1, 'utf8').digest('hex');

    const patchDisabledRes = await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${wsA}/rag/chunks/${chunkId}`,
      headers: { cookie: owner.cookie },
      payload: { content: editedText1, heading_path: ['Overview', 'Curated'] },
    });
    expect(patchDisabledRes.statusCode, patchDisabledRes.body).toBe(200);
    const updated1 = RagChunkItemSchema.parse(patchDisabledRes.json());
    expect(updated1.content).toBe(editedText1);
    expect(updated1.content_hash).toBe(expectedHash1);
    expect(updated1.heading_path).toEqual(['Overview', 'Curated']);
    expect(updated1.has_embedding).toBe(false);
    expect(embedCalls).toBe(0);

    // 4. Enable local embeddings and PATCH again -> immediately re-embeds chunk
    const cfgRes = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${wsA}/rag/config`,
      headers: { cookie: owner.cookie },
      payload: {
        enabled: true,
        vector_store_kind: 'pgvector',
        embedding_mode: 'local_openai_compatible',
        embedding_base_url: 'http://127.0.0.1:11434/v1',
        embedding_model: 'nomic-embed-text',
        embedding_dimensions: 4,
      },
    });
    expect(cfgRes.statusCode, cfgRes.body).toBe(200);

    const editedText2 = 'Re-embedded chunk text verified with local pgvector engine.';
    const expectedHash2 = createHash('sha256').update(editedText2, 'utf8').digest('hex');

    const patchReembedRes = await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${wsA}/rag/chunks/${chunkId}`,
      headers: { cookie: owner.cookie },
      payload: { content: editedText2, reembed: true },
    });
    expect(patchReembedRes.statusCode, patchReembedRes.body).toBe(200);
    const updated2 = RagChunkItemSchema.parse(patchReembedRes.json());
    expect(updated2.content).toBe(editedText2);
    expect(updated2.content_hash).toBe(expectedHash2);
    expect(updated2.has_embedding).toBe(true);
    expect(updated2.embedding_model).toBe('nomic-embed-text');
    expect(updated2.embedding_dimensions).toBe(4);
    expect(updated2.embedded_at).not.toBeNull();
    expect(embedCalls).toBe(1);

    // 5. Cross-workspace IDOR check: Admin of Workspace A cannot PATCH or DELETE Tenant B's chunk
    const tenantBChunksRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${wsB}/rag/chunks?page_id=${pageTenantB}`,
      headers: { cookie: outsider.cookie },
    });
    expect(tenantBChunksRes.statusCode).toBe(200);
    const tenantBChunkId = RagChunkListResponseSchema.parse(tenantBChunksRes.json()).results[0]!.id;

    const idorPatch = await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${wsA}/rag/chunks/${tenantBChunkId}`,
      headers: { cookie: owner.cookie },
      payload: { content: 'Tampered cross-tenant chunk' },
    });
    expect(idorPatch.statusCode).toBe(404);

    const idorDelete = await app.inject({
      method: 'DELETE',
      url: `/api/workspaces/${wsA}/rag/chunks/${tenantBChunkId}`,
      headers: { cookie: owner.cookie },
    });
    expect(idorDelete.statusCode).toBe(404);

    // 6. Admin deletes chunk in Workspace A -> returns 200, second delete returns 404, only pageBeta remains
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/workspaces/${wsA}/rag/chunks/${chunkId}`,
      headers: { cookie: owner.cookie },
    });
    expect(delRes.statusCode, delRes.body).toBe(200);
    expect(delRes.json()).toEqual({ deleted: true, id: chunkId });

    const delAgainRes = await app.inject({
      method: 'DELETE',
      url: `/api/workspaces/${wsA}/rag/chunks/${chunkId}`,
      headers: { cookie: owner.cookie },
    });
    expect(delAgainRes.statusCode).toBe(404);

    const afterDelRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${wsA}/rag/chunks`,
      headers: { cookie: owner.cookie },
    });
    const afterDel = RagChunkListResponseSchema.parse(afterDelRes.json());
    expect(afterDel.total).toBe(1);
    expect(afterDel.results[0]!.page_id).toBe(pageBeta);
  });
});
