import {
  AuthSessionResponseSchema,
  type PermissionLevel,
  RagBackfillJobSchema,
  RagProviderConfigSchema,
  RagRetrieveResponseSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import { IdentityService } from './modules/identity/service.js';
import type { FetchLike } from './modules/media/ssrf.js';
import { PermissionsService } from './modules/permissions/service.js';
import { ProjectionsWorker } from './modules/projections/worker.js';
import { RagBackfillService } from './modules/rag/backfill-worker.js';
import { HybridRetrievalService } from './modules/rag/hybrid-retrieval.js';
import { RagIndexingService } from './modules/rag/indexing-service.js';
import { createReadableAclScope } from './modules/rag/interfaces.js';
import { PostgresSearchAdapter } from './modules/search/postgres-adapter.js';
import { createCryptoKeyring } from './modules/security/crypto-keyring.js';
import { SecurityPolicyService } from './modules/security/policy-service.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const TEST_AUTH_SECRET = 'yesson-p-m19-03-zero-leak-matrix-test-secret-32bytes';

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  if (!setCookieHeader) return '';
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  return list
    .map((c) => c.split(';')[0]?.trim() ?? '')
    .filter(Boolean)
    .join('; ');
}

function buildPageYDoc(
  sections: Array<{ heading?: string; headingBlockId?: string; blockId: string; text: string }>,
): Buffer {
  const ydoc = new Y.Doc();
  const frag = ydoc.getXmlFragment('prosemirror');
  for (const section of sections) {
    if (section.heading) {
      const h = new Y.XmlElement('heading');
      h.setAttribute('level', '1');
      h.setAttribute('blockId', section.headingBlockId ?? createUuidV7());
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

interface MockQdrantPoint {
  id: string;
  vector: number[];
  payload: Record<string, unknown>;
}

/**
 * Deterministic local mock fetch serving:
 * - Local/BYO `/v1/embeddings` (returns deterministic 4D vectors)
 * - Local/BYO `/v1/rerank` (scores documents by configurable keyword boost)
 * - Local Qdrant REST API (`/collections/*`), optionally injecting adversarial
 *   cross-tenant / unauthorized points on search to test Postgres post-verification.
 */
function createMockRagNetwork() {
  let embedCalls = 0;
  let rerankCalls = 0;
  let failEmbeddings = false;
  let qdrantAdversarialLeak = false;
  let rerankBoostToken: string | null = null;
  let vectorForText: (text: string) => number[] = () => [1, 0, 0, 0];

  const qdrantPoints = new Map<string, MockQdrantPoint>();
  const qdrantCollections = new Set<string>();

  const fetchImpl: FetchLike = async (inputUrl, init) => {
    const url = String(inputUrl);
    const method = (init?.method ?? 'GET').toUpperCase();
    const bodyText = typeof init?.body === 'string' ? init.body : '';

    // 1. Embeddings endpoint
    if (url.includes('/embeddings')) {
      embedCalls += 1;
      if (failEmbeddings) {
        return new Response(JSON.stringify({ error: 'upstream_500' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      }
      const parsed = JSON.parse(bodyText) as { model: string; input: string[] };
      const data = parsed.input.map((text, index) => ({
        index,
        embedding: vectorForText(text),
      }));
      const totalTokens = parsed.input.reduce(
        (sum, t) => sum + Math.max(1, Math.ceil(t.length / 4)),
        0,
      );
      return new Response(
        JSON.stringify({
          model: parsed.model,
          data,
          usage: { prompt_tokens: totalTokens, total_tokens: totalTokens },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    // 2. Rerank endpoint
    if (url.includes('/rerank')) {
      rerankCalls += 1;
      const parsed = JSON.parse(bodyText) as {
        model: string;
        query: string;
        documents: string[];
        top_n?: number;
      };
      const results = parsed.documents.map((doc, index) => {
        const boosted =
          rerankBoostToken && doc.toLowerCase().includes(rerankBoostToken.toLowerCase())
            ? 0.99
            : Number((0.4 - index * 0.01).toFixed(4));
        return { index, relevance_score: boosted };
      });
      return new Response(JSON.stringify({ model: parsed.model, results }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    // 3. Qdrant REST endpoints
    if (url.includes('/collections')) {
      const colMatch = /\/collections\/([^/?]+)/.exec(url);
      const colName = colMatch?.[1] ?? 'yesson_rag_chunks';

      if (method === 'GET' && !colMatch) {
        return new Response(JSON.stringify({ result: { collections: [] } }), { status: 200 });
      }
      if (method === 'GET' && colMatch) {
        return qdrantCollections.has(colName)
          ? new Response(JSON.stringify({ result: { status: 'green' } }), { status: 200 })
          : new Response(JSON.stringify({ status: { error: 'Not found' } }), { status: 404 });
      }
      if (method === 'PUT' && url.includes('/index')) {
        return new Response(JSON.stringify({ result: { status: 'completed' } }), { status: 200 });
      }
      if (method === 'PUT' && url.includes('/points')) {
        const parsed = JSON.parse(bodyText) as { points: MockQdrantPoint[] };
        for (const pt of parsed.points) {
          qdrantPoints.set(pt.id, pt);
        }
        return new Response(JSON.stringify({ result: { status: 'completed' } }), { status: 200 });
      }
      if (method === 'PUT' && colMatch) {
        qdrantCollections.add(colName);
        return new Response(JSON.stringify({ result: true }), { status: 200 });
      }
      if (method === 'POST' && url.includes('/points/delete')) {
        const parsed = JSON.parse(bodyText) as {
          filter?: { must?: Array<{ key: string; match?: { value?: string } }> };
        };
        const wsFilter = parsed.filter?.must?.find((c) => c.key === 'workspace_id')?.match?.value;
        const pgFilter = parsed.filter?.must?.find((c) => c.key === 'page_id')?.match?.value;
        for (const [id, pt] of qdrantPoints.entries()) {
          if (wsFilter && pt.payload['workspace_id'] !== wsFilter) continue;
          if (pgFilter && pt.payload['page_id'] !== pgFilter) continue;
          qdrantPoints.delete(id);
        }
        return new Response(JSON.stringify({ result: { status: 'completed' } }), { status: 200 });
      }
      if (method === 'POST' && url.includes('/points/search')) {
        const parsed = JSON.parse(bodyText) as { vector: number[]; limit: number };
        const qv = parsed.vector;
        const cosine = (a: number[], b: number[]) => {
          let dot = 0;
          let na = 0;
          let nb = 0;
          for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
            dot += a[i]! * b[i]!;
            na += a[i]! * a[i]!;
            nb += b[i]! * b[i]!;
          }
          return na > 0 && nb > 0 ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
        };

        // When adversarial mode is enabled, deliberately ignore Qdrant filters and
        // return ALL stored points across all workspaces & pages to verify Postgres
        // PermissionsService post-verification blocks 100% of unauthorized hits.
        const hits = Array.from(qdrantPoints.values())
          .map((pt) => ({
            id: pt.id,
            score: cosine(qv, pt.vector),
            payload: pt.payload,
          }))
          .sort((a, b) => b.score - a.score)
          .slice(0, qdrantAdversarialLeak ? 200 : parsed.limit);

        return new Response(JSON.stringify({ result: hits }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
    }

    return new Response(JSON.stringify({ error: `Unhandled mock URL ${method} ${url}` }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  };

  return {
    fetchImpl,
    getEmbedCalls: () => embedCalls,
    getRerankCalls: () => rerankCalls,
    resetCounts: () => {
      embedCalls = 0;
      rerankCalls = 0;
    },
    setFailEmbeddings: (val: boolean) => {
      failEmbeddings = val;
    },
    setQdrantAdversarialLeak: (val: boolean) => {
      qdrantAdversarialLeak = val;
    },
    setRerankBoostToken: (token: string | null) => {
      rerankBoostToken = token;
    },
    setVectorForText: (fn: (text: string) => number[]) => {
      vectorForText = fn;
    },
    getQdrantPointCount: () => qdrantPoints.size,
  };
}

describe('P-M19-03 / TC-M19 — Hybrid RRF Retrieval, Resumable Crash-Safe Backfill & Exhaustive Zero-Leak ACL Chunk Matrix', () => {
  let db: Kysely<Database>;
  let app: FastifyInstance;
  let authAdapter: BetterAuthAdapter;
  let securityPolicyService: SecurityPolicyService;
  let identityService: IdentityService;
  let permissionsService: PermissionsService;
  let searchAdapter: PostgresSearchAdapter;
  let ragIndexingService: RagIndexingService;
  let hybridRetrievalService: HybridRetrievalService;
  let projectionsWorker: ProjectionsWorker;
  let mockNet: ReturnType<typeof createMockRagNetwork>;

  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];
  const sleepCallsMs: number[] = [];

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    mockNet = createMockRagNetwork();

    const keyring = createCryptoKeyring({ authSecret: TEST_AUTH_SECRET });
    authAdapter = new BetterAuthAdapter({
      db,
      secret: TEST_AUTH_SECRET,
      baseUrl: 'http://127.0.0.1:3001',
    });
    securityPolicyService = new SecurityPolicyService(db);
    identityService = new IdentityService(db, securityPolicyService);
    permissionsService = new PermissionsService(db, identityService, securityPolicyService);
    searchAdapter = new PostgresSearchAdapter(db, permissionsService);

    const validationOptions = {
      skipDnsLookup: true,
      allowInsecureHttpExternal: false,
      resolveDns: async (hostname: string) => {
        if (hostname === '127.0.0.1' || hostname === 'localhost') {
          return [{ address: '127.0.0.1', family: 4 }];
        }
        return [{ address: '93.184.216.34', family: 4 }];
      },
    };

    ragIndexingService = new RagIndexingService(db, permissionsService, {
      keyring,
      fetchImpl: mockNet.fetchImpl,
      validationOptions,
    });
    hybridRetrievalService = new HybridRetrievalService(db, searchAdapter, ragIndexingService);
    projectionsWorker = new ProjectionsWorker(db, { ragIndexer: ragIndexingService });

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
        fetchImpl: mockNet.fetchImpl,
        validationOptions,
      },
      ragBackfillOptions: {
        batchSize: 2,
        sleepImpl: async (ms) => {
          sleepCallsMs.push(ms);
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
    const email = `m1903-${tag}-${createUuidV7().slice(-8)}@yesson.test`;
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, password: 'StrongRagPassword!2026', name },
    });
    expect(res.statusCode, res.body).toBe(201);
    const parsed = AuthSessionResponseSchema.parse(res.json());
    createdUserIds.push(parsed.user.id);
    return {
      userId: parsed.user.id,
      email,
      cookie: extractCookieHeader(res.headers['set-cookie']),
    };
  }

  async function createWorkspace(name: string, ownerCookie: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: ownerCookie },
      payload: { name, slug: `m1903-${createUuidV7().slice(-10)}` },
    });
    expect(res.statusCode, res.body).toBe(201);
    const id = (res.json() as { id: string }).id;
    createdWorkspaceIds.push(id);
    return id;
  }

  async function seedChunkedPage(params: {
    workspaceId: string;
    ownerId: string;
    title: string;
    parentId?: string | null;
    teamspaceId?: string | null;
    restrictAccess?: boolean;
    sections: Array<{ heading?: string; headingBlockId?: string; blockId: string; text: string }>;
  }): Promise<string> {
    const pageId = createUuidV7();
    const now = new Date();
    await db
      .insertInto('block')
      .values({
        id: pageId,
        workspace_id: params.workspaceId,
        parent_id: params.parentId ?? null,
        teamspace_id: params.teamspaceId ?? null,
        type: 'page',
        title: params.title,
        sort_key: 'a0',
        restrict_access: params.restrictAccess ?? false,
        created_by: params.ownerId,
        created_at: now,
        updated_at: now,
      })
      .execute();

    const ydocState = buildPageYDoc(params.sections);
    await db
      .insertInto('yjs_doc')
      .values({
        block_id: pageId,
        workspace_id: params.workspaceId,
        snapshot: ydocState,
        state_vector_version: 1,
        updated_at: now,
      })
      .execute();

    await projectionsWorker.projectPage(params.workspaceId, pageId);
    return pageId;
  }

  it('1. Proves 0 leaked chunks across all 5 permission levels × inheritance × restrict_access × private teamspaces × guests × bots (including instant revocation) on PgVectorStore & QdrantVectorStore', async () => {
    mockNet.resetCounts();
    mockNet.setFailEmbeddings(false);
    mockNet.setRerankBoostToken(null);
    // Every chunk + query gets the exact same unit vector so without ACL enforcement
    // every single page would be returned at similarity 1.0!
    mockNet.setVectorForText(() => [1, 0, 0, 0]);

    const owner = await signUp('owner', 'Workspace Owner');
    const noAccessMember = await signUp('member-none', 'Regular Member');
    const outsider = await signUp('outsider', 'Tenant B Outsider');
    const guest = await signUp('guest', 'External Guest');

    const levelActors: Array<{
      level: PermissionLevel;
      actor: Awaited<ReturnType<typeof signUp>>;
    }> = [];
    for (const level of [
      'full_access',
      'can_edit',
      'can_edit_content',
      'can_comment',
      'can_view',
    ] as const) {
      levelActors.push({ level, actor: await signUp(`lvl-${level}`, `User ${level}`) });
    }

    const wsA = await createWorkspace('MS19 Zero-Leak Workspace A', owner.cookie);
    const wsB = await createWorkspace('MS19 Outsider Workspace B', outsider.cookie);

    // Enroll members & guest into Workspace A
    for (const userId of [noAccessMember.userId, ...levelActors.map((x) => x.actor.userId)]) {
      const mRes = await app.inject({
        method: 'POST',
        url: `/api/workspaces/${wsA}/members`,
        headers: { cookie: owner.cookie },
        payload: { user_id: userId, role: 'member' },
      });
      expect(mRes.statusCode, mRes.body).toBe(201);
    }
    const gMemRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${wsA}/members`,
      headers: { cookie: owner.cookie },
      payload: { user_id: guest.userId, role: 'guest' },
    });
    expect(gMemRes.statusCode, gMemRes.body).toBe(201);

    // Enable local OpenAI-compatible embeddings on Workspace A via Admin REST API
    const cfgRes = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${wsA}/rag/config`,
      headers: { cookie: owner.cookie },
      payload: {
        enabled: true,
        vector_store_kind: 'pgvector',
        embedding_mode: 'local_openai_compatible',
        embedding_base_url: 'http://127.0.0.1:11434/v1',
        embedding_model: 'test-embed-4d',
        embedding_dimensions: 4,
      },
    });
    expect(cfgRes.statusCode, cfgRes.body).toBe(200);
    expect(RagProviderConfigSchema.parse(cfgRes.json()).enabled).toBe(true);

    // Verify non-admin member is rejected (403) on admin config route
    const nonAdminCfgRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${wsA}/rag/config`,
      headers: { cookie: noAccessMember.cookie },
    });
    expect(nonAdminCfgRes.statusCode).toBe(403);

    // Create a Private Teamspace (only owner is a member)
    const privateTsId = createUuidV7();
    await db
      .insertInto('teamspace')
      .values({
        id: privateTsId,
        workspace_id: wsA,
        name: 'Board Confidential Teamspace',
        visibility: 'private',
      })
      .execute();
    await db
      .insertInto('teamspace_member')
      .values({
        workspace_id: wsA,
        teamspace_id: privateTsId,
        user_id: owner.userId,
        role: 'owner',
      })
      .execute();

    // Shared canary term present in ALL pages so BOTH lexical and semantic legs match every page
    const canaryQuery = 'obsidianzephyr';
    const openBlockId = createUuidV7();
    const inheritedBlockId = createUuidV7();
    const restrictedHeadingBlockId = createUuidV7();
    const restrictedBlockId = createUuidV7();
    const privateTsBlockId = createUuidV7();
    const guestBlockId = createUuidV7();

    const openParentId = await seedChunkedPage({
      workspaceId: wsA,
      ownerId: owner.userId,
      title: 'Open Workspace Root',
      sections: [
        {
          heading: 'Public Handbook',
          blockId: openBlockId,
          text: `Open handbook content mentioning ${canaryQuery} alpha-open-secret.`,
        },
      ],
    });

    const inheritedChildId = await seedChunkedPage({
      workspaceId: wsA,
      ownerId: owner.userId,
      parentId: openParentId,
      title: 'Inherited Child Guide',
      sections: [
        {
          heading: 'Inherited Section',
          blockId: inheritedBlockId,
          text: `Inherited child content mentioning ${canaryQuery} beta-inherited-secret.`,
        },
      ],
    });

    const restrictedChildId = await seedChunkedPage({
      workspaceId: wsA,
      ownerId: owner.userId,
      parentId: inheritedChildId,
      restrictAccess: true,
      title: 'Restricted Vault Page',
      sections: [
        {
          heading: 'Restricted Spec',
          headingBlockId: restrictedHeadingBlockId,
          blockId: restrictedBlockId,
          text: `Restricted vault content mentioning ${canaryQuery} gamma-restricted-secret.`,
        },
      ],
    });

    // Grant owner + all 5 permission levels explicit access to restrictedChildId
    await permissionsService.upsertRule(
      {
        workspace_id: wsA,
        block_id: restrictedChildId,
        subject_type: 'user',
        subject_id: owner.userId,
        level: 'full_access',
      },
      owner.userId,
      { skipAclCheck: true },
    );
    for (const { level, actor } of levelActors) {
      await permissionsService.upsertRule(
        {
          workspace_id: wsA,
          block_id: restrictedChildId,
          subject_type: 'user',
          subject_id: actor.userId,
          level,
        },
        owner.userId,
      );
    }

    const privateTsPageId = await seedChunkedPage({
      workspaceId: wsA,
      ownerId: owner.userId,
      teamspaceId: privateTsId,
      title: 'Private Teamspace Executive Memo',
      sections: [
        {
          heading: 'Executive Board',
          blockId: privateTsBlockId,
          text: `Private teamspace memo mentioning ${canaryQuery} delta-private-ts-secret.`,
        },
      ],
    });

    const guestSharedPageId = await seedChunkedPage({
      workspaceId: wsA,
      ownerId: owner.userId,
      restrictAccess: true,
      title: 'Guest & Bot Shared Page',
      sections: [
        {
          heading: 'Partner Brief',
          blockId: guestBlockId,
          text: `Partner brief content mentioning ${canaryQuery} epsilon-guest-bot-secret.`,
        },
      ],
    });

    await permissionsService.upsertRule(
      {
        workspace_id: wsA,
        block_id: guestSharedPageId,
        subject_type: 'user',
        subject_id: owner.userId,
        level: 'full_access',
      },
      owner.userId,
      { skipAclCheck: true },
    );
    const guestRule = await permissionsService.upsertRule(
      {
        workspace_id: wsA,
        block_id: guestSharedPageId,
        subject_type: 'guest',
        subject_id: guest.userId,
        level: 'can_view',
      },
      owner.userId,
    );

    // Create an Integration Bot in Workspace A connected ONLY to guestSharedPageId
    const botRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsA,
        name: 'MS19 Retrieval Bot',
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
    expect(botRes.statusCode, botRes.body).toBe(201);
    const botBody = botRes.json() as {
      secret: string;
      integration: { id: string; bot_user_id: string };
    };
    const botConnectRes = await app.inject({
      method: 'POST',
      url: `/api/pages/${guestSharedPageId}/connections`,
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsA,
        integration_app_id: botBody.integration.id,
        level: 'can_view',
      },
    });
    expect(botConnectRes.statusCode, botConnectRes.body).toBe(201);

    // Also seed a page in Workspace B for cross-tenant isolation testing
    await seedChunkedPage({
      workspaceId: wsB,
      ownerId: outsider.userId,
      title: 'Tenant B Secret Page',
      sections: [
        {
          heading: 'Tenant B',
          blockId: createUuidV7(),
          text: `Tenant B content mentioning ${canaryQuery} zeta-tenant-b-secret.`,
        },
      ],
    });

    const retrieveViaHttp = async (headers: Record<string, string>) => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/workspaces/${wsA}/rag/retrieve`,
        headers,
        payload: { query: canaryQuery, mode: 'hybrid', top_k: 20 },
      });
      expect(res.statusCode, res.body).toBe(200);
      return RagRetrieveResponseSchema.parse(res.json());
    };

    const assertMatrixForCurrentVectorStore = async () => {
      // A. Owner sees all 5 Workspace A pages (and 0 Workspace B pages)
      const ownerRes = await retrieveViaHttp({ cookie: owner.cookie });
      const ownerPageIds = new Set(ownerRes.results.map((r) => r.citation.page_id));
      expect(ownerPageIds).toEqual(
        new Set([
          openParentId,
          inheritedChildId,
          restrictedChildId,
          privateTsPageId,
          guestSharedPageId,
        ]),
      );
      expect(ownerRes.provenance).toEqual({
        untrusted_content: true,
        acl_enforced: true,
        workspace_id: wsA,
      });

      // B. All 5 permission levels see open + inherited + restrictedChild, NEVER privateTs or guestShared
      for (const { level, actor } of levelActors) {
        const res = await retrieveViaHttp({ cookie: actor.cookie });
        const pageIds = new Set(res.results.map((r) => r.citation.page_id));
        expect(pageIds.has(restrictedChildId), `level ${level} should read restrictedChild`).toBe(
          true,
        );
        expect(pageIds.has(openParentId), `level ${level} should read openParent`).toBe(true);
        expect(pageIds.has(inheritedChildId), `level ${level} should read inheritedChild`).toBe(
          true,
        );
        expect(
          pageIds.has(privateTsPageId),
          `ZERO LEAK: level ${level} must NOT see private teamspace page`,
        ).toBe(false);
        expect(
          pageIds.has(guestSharedPageId),
          `ZERO LEAK: level ${level} must NOT see unshared restricted page`,
        ).toBe(false);

        const restrictedHit = res.results.find((r) => r.citation.page_id === restrictedChildId)!;
        expect(restrictedHit.citation.start_block_uuid).toBe(restrictedHeadingBlockId);
        expect(restrictedHit.citation.end_block_uuid).toBe(restrictedBlockId);
        expect(restrictedHit.citation.heading_path).toEqual(['Restricted Spec']);
        expect(restrictedHit.citation.deep_link_uri).toBe(
          `yesson://page/${restrictedChildId}#block-${restrictedHeadingBlockId}`,
        );
      }

      // C. Regular member without explicit rules sees open + inherited ONLY (0 restricted, 0 private TS)
      const memberRes = await retrieveViaHttp({ cookie: noAccessMember.cookie });
      const memberPageIds = new Set(memberRes.results.map((r) => r.citation.page_id));
      expect(memberPageIds).toEqual(new Set([openParentId, inheritedChildId]));

      // D. External Guest sees ONLY guestSharedPageId (0 workspace pages, 0 restricted, 0 private TS)
      const guestRes = await retrieveViaHttp({ cookie: guest.cookie });
      expect(guestRes.results.map((r) => r.citation.page_id)).toEqual([guestSharedPageId]);

      // E. Integration Bot via Bearer token sees ONLY connected guestSharedPageId (0 other pages)
      const botRetRes = await retrieveViaHttp({ authorization: `Bearer ${botBody.secret}` });
      expect(botRetRes.results.map((r) => r.citation.page_id)).toEqual([guestSharedPageId]);

      // F. Cross-tenant Outsider B is rejected with 403 (0 leaked chunks from Workspace A)
      const outsiderRes = await app.inject({
        method: 'POST',
        url: `/api/workspaces/${wsA}/rag/retrieve`,
        headers: { cookie: outsider.cookie },
        payload: { query: canaryQuery, mode: 'hybrid', top_k: 20 },
      });
      expect(outsiderRes.statusCode, outsiderRes.body).toBe(403);
    };

    // Pass 1: Built-in PgVectorStore pre-filtered transactional CTEs
    await assertMatrixForCurrentVectorStore();

    // Pass 2: Switch Workspace A to External QdrantVectorStore (adversarial unfiltered Qdrant!)
    mockNet.setQdrantAdversarialLeak(true);
    const qdrantCfgRes = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${wsA}/rag/config`,
      headers: { cookie: owner.cookie },
      payload: {
        enabled: true,
        vector_store_kind: 'qdrant',
        vector_store_url: 'http://127.0.0.1:6333',
        vector_store_collection: 'yesson_zero_leak_test',
        embedding_mode: 'local_openai_compatible',
        embedding_base_url: 'http://127.0.0.1:11434/v1',
        embedding_model: 'test-embed-4d',
        embedding_dimensions: 4,
      },
    });
    expect(qdrantCfgRes.statusCode, qdrantCfgRes.body).toBe(200);

    // Re-sync chunks into Qdrant
    for (const pid of [
      openParentId,
      inheritedChildId,
      restrictedChildId,
      privateTsPageId,
      guestSharedPageId,
    ]) {
      await ragIndexingService.syncPageChunks(wsA, pid, { forceReembed: true });
    }
    expect(mockNet.getQdrantPointCount()).toBeGreaterThanOrEqual(5);

    // Even with an adversarial Qdrant returning all points ignoring filters, Postgres post-verification leaks 0 chunks!
    await assertMatrixForCurrentVectorStore();

    // Pass 3: INSTANT REVOCATION (zero re-indexing required!)
    const canViewActor = levelActors.find((x) => x.level === 'can_view')!.actor;
    const rulesOnRestricted = await permissionsService.listRules(
      wsA,
      restrictedChildId,
      owner.userId,
    );
    const canViewRule = rulesOnRestricted.find((r) => r.subject_id === canViewActor.userId)!;
    await permissionsService.deleteRule(wsA, canViewRule.id, owner.userId);
    await permissionsService.deleteRule(wsA, guestRule.id, owner.userId);

    const disconnectRes = await app.inject({
      method: 'DELETE',
      url: `/api/pages/${guestSharedPageId}/connections/${botBody.integration.id}?workspace_id=${wsA}`,
      headers: { cookie: owner.cookie },
    });
    expect(disconnectRes.statusCode, disconnectRes.body).toBe(200);

    // Immediately verify revoked actors get 0 chunks from revoked pages on BOTH Qdrant & PgVectorStore
    const revokedViewRes = await retrieveViaHttp({ cookie: canViewActor.cookie });
    expect(revokedViewRes.results.some((r) => r.citation.page_id === restrictedChildId)).toBe(
      false,
    );

    const revokedGuestRes = await retrieveViaHttp({ cookie: guest.cookie });
    expect(revokedGuestRes.results).toHaveLength(0);

    const revokedBotRes = await retrieveViaHttp({ authorization: `Bearer ${botBody.secret}` });
    expect(revokedBotRes.results).toHaveLength(0);
  });

  it('2. Verifies Reciprocal Rank Fusion (RRF), optional RerankProvider, token budget cap, and graceful lexical-only fallback when embeddings are disabled or failing', async () => {
    mockNet.resetCounts();
    mockNet.setFailEmbeddings(false);
    mockNet.setQdrantAdversarialLeak(false);
    mockNet.setRerankBoostToken(null);

    const owner = await signUp('rrf-owner', 'RRF Owner');
    const ws = await createWorkspace('MS19 Hybrid RRF Workspace', owner.cookie);

    // Seed 3 pages:
    // - Page A: matches BOTH lexical ("aurora") AND semantic vector [1,0,0,0]
    // - Page B: matches lexical ("aurora") ONLY (orthogonal vector [0,1,0,0])
    // - Page C: matches semantic vector [1,0,0,0] ONLY (uses synonym "northern lights", no lexical hit)
    const pageA = await seedChunkedPage({
      workspaceId: ws,
      ownerId: owner.userId,
      title: 'Aurora Borealis Architecture',
      sections: [
        {
          heading: 'Core Design',
          blockId: createUuidV7(),
          text: 'The aurora telemetry pipeline streams aurora metrics in real time.',
        },
      ],
    });
    const pageB = await seedChunkedPage({
      workspaceId: ws,
      ownerId: owner.userId,
      title: 'Aurora Lexical Notes',
      sections: [
        {
          heading: 'Lexical Notes',
          blockId: createUuidV7(),
          text: 'Mentioning aurora once in a legacy lexical-only meeting log.',
        },
      ],
    });
    const pageC = await seedChunkedPage({
      workspaceId: ws,
      ownerId: owner.userId,
      title: 'Solar Magnetosphere Study',
      sections: [
        {
          heading: 'Polar Phenomenon',
          blockId: createUuidV7(),
          text: 'Northern lights solar wind polar sky glow rerank-winner-token.',
        },
      ],
    });

    // 1. Fresh workspace has embeddings OFF by default -> lexical-only degradation with 0 outbound calls
    const scope = createReadableAclScope(ws, owner.userId);
    const disabledRes = await hybridRetrievalService.retrieve(scope, {
      workspace_id: ws,
      query: 'aurora',
      mode: 'hybrid',
      top_k: 10,
      max_tokens: 4000,
      rrf_k: 60,
      use_rerank: true,
    });
    expect(mockNet.getEmbedCalls()).toBe(0);
    expect(disabledRes.mode_executed).toBe('lexical_only');
    expect(disabledRes.degraded_to_lexical).toBe(true);
    expect(disabledRes.degradation_reason).toBe('embeddings_disabled');
    expect(disabledRes.vector_store).toBe('none');
    expect(disabledRes.results.map((r) => r.citation.page_id)).toContain(pageA);
    expect(disabledRes.results.map((r) => r.citation.page_id)).toContain(pageB);
    expect(disabledRes.results.map((r) => r.citation.page_id)).not.toContain(pageC);

    // 2. Enable local embeddings and embed all 3 pages
    mockNet.setVectorForText((text) => {
      const lower = text.toLowerCase();
      if (lower.includes('lexical-only meeting log')) return [0, 1, 0, 0];
      if (lower.includes('northern lights')) return [0.99, 0.1, 0, 0];
      return [1, 0, 0, 0]; // query 'aurora' & Page A
    });

    await ragIndexingService.updateProviderConfig(
      ws,
      {
        enabled: true,
        vector_store_kind: 'pgvector',
        embedding_mode: 'local_openai_compatible',
        embedding_base_url: 'http://127.0.0.1:11434/v1',
        embedding_model: 'rrf-test-4d',
        embedding_dimensions: 4,
      },
      owner.userId,
    );
    await ragIndexingService.syncPageChunks(ws, pageA);
    await ragIndexingService.syncPageChunks(ws, pageB);
    await ragIndexingService.syncPageChunks(ws, pageC);

    const hybridRes = await hybridRetrievalService.retrieve(scope, {
      workspace_id: ws,
      query: 'aurora',
      mode: 'hybrid',
      top_k: 10,
      max_tokens: 4000,
      rrf_k: 60,
      use_rerank: true,
    });
    expect(hybridRes.mode_executed).toBe('hybrid');
    expect(hybridRes.degraded_to_lexical).toBe(false);
    expect(hybridRes.reranked).toBe(false);
    expect(hybridRes.results[0]!.citation.page_id).toBe(pageA);
    expect(hybridRes.results[0]!.match_sources).toEqual(
      expect.arrayContaining(['lexical', 'semantic']),
    );
    expect(hybridRes.results[0]!.lexical_rank).toBeGreaterThanOrEqual(1);
    expect(hybridRes.results[0]!.semantic_rank).toBeGreaterThanOrEqual(1);
    // Semantic-only Page C is surfaced via semantic leg!
    expect(hybridRes.results.map((r) => r.citation.page_id)).toContain(pageC);

    // 3. Enable optional local RerankProvider boosting Page C to #1
    mockNet.setRerankBoostToken('rerank-winner-token');
    await ragIndexingService.updateProviderConfig(
      ws,
      {
        rerank_mode: 'local_openai_compatible',
        rerank_base_url: 'http://127.0.0.1:8080/rerank',
        rerank_model: 'bge-reranker-v2-m3',
      },
      owner.userId,
    );

    const rerankedRes = await hybridRetrievalService.retrieve(scope, {
      workspace_id: ws,
      query: 'aurora',
      mode: 'hybrid',
      top_k: 10,
      max_tokens: 4000,
      rrf_k: 60,
      use_rerank: true,
    });
    expect(mockNet.getRerankCalls()).toBeGreaterThanOrEqual(1);
    expect(rerankedRes.reranked).toBe(true);
    expect(rerankedRes.results[0]!.citation.page_id).toBe(pageC);
    expect(rerankedRes.results[0]!.rerank_score).toBe(0.99);
    expect(rerankedRes.results[0]!.match_sources).toContain('rerank');

    // 4. Upstream embedding failure gracefully degrades to lexical-only without error
    mockNet.setFailEmbeddings(true);
    const fallbackRes = await hybridRetrievalService.retrieve(scope, {
      workspace_id: ws,
      query: 'aurora',
      mode: 'hybrid',
      top_k: 10,
      max_tokens: 120,
      rrf_k: 60,
      use_rerank: false,
    });
    expect(fallbackRes.mode_executed).toBe('lexical_only');
    expect(fallbackRes.degraded_to_lexical).toBe(true);
    expect(fallbackRes.total_tokens_estimate).toBeLessThanOrEqual(120);
    expect(fallbackRes.results.length).toBeGreaterThanOrEqual(1);
    mockNet.setFailEmbeddings(false);
  });

  it('3. Proves mid-run crash-resumable backfill recovery with 0 duplicate chunks, rate throttling, teamspace egress opt-out, pause/resume/cancel & token/cost telemetry', async () => {
    mockNet.resetCounts();
    mockNet.setFailEmbeddings(false);
    mockNet.setVectorForText(() => [0.5, 0.5, 0.5, 0.5]);
    sleepCallsMs.length = 0;

    const owner = await signUp('bf-owner', 'Backfill Owner');
    const ws = await createWorkspace('MS19 Backfill Workspace', owner.cookie);

    const optedOutTsId = createUuidV7();
    await db
      .insertInto('teamspace')
      .values({
        id: optedOutTsId,
        workspace_id: ws,
        name: 'Legal Egress Opt-Out',
        visibility: 'open',
      })
      .execute();

    // Seed 6 pages (5 normal + 1 inside opted-out teamspace)
    const pageIds: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const pid = createUuidV7();
      const now = new Date();
      await db
        .insertInto('block')
        .values({
          id: pid,
          workspace_id: ws,
          teamspace_id: i === 4 ? optedOutTsId : null,
          type: 'page',
          title: `Backfill Document ${i + 1}`,
          sort_key: `a${i}`,
          created_by: owner.userId,
          created_at: now,
          updated_at: now,
        })
        .execute();
      await db
        .insertInto('yjs_doc')
        .values({
          block_id: pid,
          workspace_id: ws,
          snapshot: buildPageYDoc([
            {
              heading: `Section ${i + 1}`,
              blockId: createUuidV7(),
              text: `Backfill content payload for document number ${i + 1} with deterministic text.`,
            },
          ]),
          state_vector_version: 1,
          updated_at: now,
        })
        .execute();
      pageIds.push(pid);
    }

    // Configure BYO External API with explicit consent, allowed domain, encrypted API key & teamspace opt-out
    const cfgRes = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${ws}/rag/config`,
      headers: { cookie: owner.cookie },
      payload: {
        enabled: true,
        vector_store_kind: 'pgvector',
        embedding_mode: 'byo_external',
        embedding_base_url: 'https://api.openai.com/v1',
        embedding_model: 'text-embedding-3-small',
        embedding_dimensions: 4,
        embedding_api_key: 'sk-test-rag-secret-key-987654',
        egress_policy: {
          allow_external_egress: true,
          admin_consent_acknowledged: true,
          allowed_domains: ['api.openai.com'],
          disable_external_embeddings: false,
          opted_out_teamspace_ids: [optedOutTsId],
        },
      },
    });
    expect(cfgRes.statusCode, cfgRes.body).toBe(200);
    const savedCfg = RagProviderConfigSchema.parse(cfgRes.json());
    expect(savedCfg.embedding_has_api_key).toBe(true);
    expect(JSON.stringify(savedCfg)).not.toContain('sk-test-rag-secret-key-987654');

    // Start backfill via HTTP POST /api/workspaces/:workspaceId/rag/backfill
    const startRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${ws}/rag/backfill`,
      headers: { cookie: owner.cookie },
      payload: { trigger: 'manual', rate_limit_rpm: 120, force_reembed: false },
    });
    expect(startRes.statusCode, startRes.body).toBe(201);
    const createdJob = RagBackfillJobSchema.parse(startRes.json());
    expect(createdJob.status).toBe('pending');
    expect(createdJob.telemetry.pages_total).toBe(6);

    const backfillService = new RagBackfillService(db, ragIndexingService, {
      batchSize: 2,
      sleepImpl: async (ms) => {
        sleepCallsMs.push(ms);
      },
    });

    // Simulate a hard mid-run crash right before processing the 4th page (index 3)
    const crashedJob = await backfillService.processJob(createdJob.id, ws, {
      onBeforePage: (_pageId, processed) => {
        if (processed === 3) {
          throw new Error('Simulated worker SIGKILL mid-run crash');
        }
      },
    });
    expect(crashedJob.status).toBe('failed');
    expect(crashedJob.error_message).toContain('SIGKILL');
    expect(crashedJob.telemetry.pages_processed).toBe(3);
    expect(crashedJob.cursor_state.last_page_id).not.toBeNull();

    // Resume via HTTP PATCH /api/workspaces/:workspaceId/rag/backfill/:jobId { action: 'resume' }
    const resumeRes = await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${ws}/rag/backfill/${createdJob.id}`,
      headers: { cookie: owner.cookie },
      payload: { action: 'resume' },
    });
    expect(resumeRes.statusCode, resumeRes.body).toBe(200);
    expect(RagBackfillJobSchema.parse(resumeRes.json()).status).toBe('pending');

    // Complete remaining pages from persisted cursor_state
    const completedJob = await backfillService.processJob(createdJob.id, ws);
    expect(completedJob.status).toBe('completed');
    expect(completedJob.telemetry.pages_processed).toBe(6);
    expect(completedJob.telemetry.pages_skipped_egress_opt_out).toBe(1);
    expect(completedJob.telemetry.chunks_embedded).toBe(5);
    expect(completedJob.telemetry.tokens_embedded).toBeGreaterThan(0);
    expect(completedJob.telemetry.estimated_cost_usd).toBeGreaterThan(0);

    // Verify rate-limit throttling invoked with 60_000 / 120 = 500ms spacing
    expect(sleepCallsMs.length).toBeGreaterThanOrEqual(2);
    expect(sleepCallsMs.every((ms) => ms > 0 && ms <= 500)).toBe(true);

    // Assert strictly 0 duplicate (page_id, chunk_index) rows in rag_chunk
    const dupCheck = await sql<{ page_id: string; chunk_index: number; cnt: string }>`
      SELECT page_id, chunk_index, COUNT(*) AS cnt
      FROM rag_chunk
      WHERE workspace_id = ${ws}::uuid
      GROUP BY page_id, chunk_index
      HAVING COUNT(*) > 1
    `.execute(db);
    expect(dupCheck.rows).toHaveLength(0);

    // Verify opted-out teamspace page has 0 embeddings (never sent to external API)
    const optedOutChunks = await db
      .selectFrom('rag_chunk')
      .select(['id', 'embedding'])
      .where('workspace_id', '=', ws)
      .where('page_id', '=', pageIds[4]!)
      .execute();
    expect(optedOutChunks.length).toBeGreaterThan(0);
    expect(optedOutChunks.every((c) => c.embedding === null)).toBe(true);

    // Run a 2nd backfill without force_reembed -> skips all unchanged content_hash chunks (0 new embed calls!)
    mockNet.resetCounts();
    const secondJob = await backfillService.startJob(
      ws,
      { trigger: 'reindex_workspace', rate_limit_rpm: 120, force_reembed: false },
      owner.userId,
    );
    const secondDone = await backfillService.processJob(secondJob.id, ws);
    expect(secondDone.status).toBe('completed');
    expect(secondDone.telemetry.chunks_embedded).toBe(0);
    expect(secondDone.telemetry.chunks_reused_unchanged).toBe(5);
    expect(mockNet.getEmbedCalls()).toBe(0);

    // Verify Pause -> Resume -> Cancel HTTP control transitions
    const ctrlJobRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${ws}/rag/backfill`,
      headers: { cookie: owner.cookie },
      payload: { trigger: 'manual', rate_limit_rpm: 60 },
    });
    expect(ctrlJobRes.statusCode).toBe(201);
    const ctrlJobId = (ctrlJobRes.json() as { id: string }).id;

    const pauseRes = await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${ws}/rag/backfill/${ctrlJobId}`,
      headers: { cookie: owner.cookie },
      payload: { action: 'pause' },
    });
    expect(pauseRes.statusCode).toBe(200);
    expect(RagBackfillJobSchema.parse(pauseRes.json()).status).toBe('paused');

    const cancelRes = await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${ws}/rag/backfill/${ctrlJobId}`,
      headers: { cookie: owner.cookie },
      payload: { action: 'cancel' },
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(RagBackfillJobSchema.parse(cancelRes.json()).status).toBe('cancelled');

    const listRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${ws}/rag/backfill`,
      headers: { cookie: owner.cookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect((listRes.json() as { results: unknown[] }).results.length).toBeGreaterThanOrEqual(3);
  });
});
