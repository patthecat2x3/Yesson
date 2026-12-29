import crypto from 'node:crypto';
import { createUuidV7 } from '@yesson/contracts';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { AuditLogWorker } from './modules/audit/worker.js';
import { IdentityService } from './modules/identity/service.js';
import type { DnsResolver, FetchLike } from './modules/media/ssrf.js';
import { PermissionsService } from './modules/permissions/service.js';
import { ProjectionsWorker } from './modules/projections/worker.js';
import { chunkYDoc, computeChunkContentHash, diffPageChunks } from './modules/rag/chunker.js';
import {
  DisabledEmbeddingProvider,
  OpenAiCompatibleEmbeddingProvider,
  resolveOpenAiEmbeddingsUrl,
} from './modules/rag/embedding-provider.js';
import { RagIndexingService } from './modules/rag/indexing-service.js';
import { createReadableAclScope } from './modules/rag/interfaces.js';
import { PgVectorStore, buildPgVectorPreFilteredSql } from './modules/rag/pg-vector-store.js';
import { QdrantVectorStore } from './modules/rag/qdrant-vector-store.js';
import { createCryptoKeyring } from './modules/security/crypto-keyring.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

function createHeadingEl(blockId: string, level: number, text: string): Y.XmlElement {
  const el = new Y.XmlElement('heading');
  el.setAttribute('blockId', blockId);
  el.setAttribute('level', String(level));
  const txt = new Y.XmlText();
  txt.insert(0, text);
  el.insert(0, [txt]);
  return el;
}

function createParagraphEl(blockId: string, text: string): Y.XmlElement {
  const el = new Y.XmlElement('paragraph');
  el.setAttribute('blockId', blockId);
  const txt = new Y.XmlText();
  txt.insert(0, text);
  el.insert(0, [txt]);
  return el;
}

function createToggleHeadingEl(
  blockId: string,
  level: number,
  summary: string,
  children: Y.XmlElement[],
): Y.XmlElement {
  const el = new Y.XmlElement('toggleHeading');
  el.setAttribute('blockId', blockId);
  el.setAttribute('level', String(level));
  el.setAttribute('summary', summary);
  const sumEl = new Y.XmlElement('toggleSummary');
  const sumTxt = new Y.XmlText();
  sumTxt.insert(0, summary);
  sumEl.insert(0, [sumTxt]);
  el.insert(0, [sumEl, ...children]);
  return el;
}

function encodeYjsDoc(build: (frag: Y.XmlFragment) => void): Buffer {
  const ydoc = new Y.Doc();
  try {
    build(ydoc.getXmlFragment('prosemirror'));
    return Buffer.from(Y.encodeStateAsUpdate(ydoc));
  } finally {
    ydoc.destroy();
  }
}

function makeDeterministicVector(seedText: string, dims = 4): number[] {
  const digest = crypto.createHash('sha256').update(seedText).digest();
  const raw = Array.from({ length: dims }, (_, idx) => (digest[idx]! / 255) * 2 - 1);
  const norm = Math.sqrt(raw.reduce((sum, v) => sum + v * v, 0)) || 1;
  return raw.map((v) => Number((v / norm).toFixed(6)));
}

describe('MS-19 P-M19-02: Block/Heading Chunker, PgVectorStore, Qdrant Adapter & Egress Guardrails', () => {
  let db: Kysely<Database>;
  let identityService: IdentityService;
  let permissionsService: PermissionsService;
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  const testKeyring = createCryptoKeyring({
    authSecret: 'ms19-part2-test-auth-secret-32-bytes-minimum',
    encryptionKeys: { k1: crypto.randomBytes(32) },
    activeKid: 'k1',
  });

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    identityService = new IdentityService(db);
    permissionsService = new PermissionsService(db, identityService);
  });

  afterAll(async () => {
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
    if (db) {
      await db.destroy();
    }
  });

  async function seedWorkspace(name: string): Promise<string> {
    const wsId = createUuidV7();
    createdWorkspaceIds.push(wsId);
    await db
      .insertInto('workspace')
      .values({
        id: wsId,
        slug: `ms19-p2-${wsId.slice(-8)}`,
        name,
      })
      .execute();
    return wsId;
  }

  async function seedUser(
    workspaceId: string,
    role: 'workspace_owner' | 'membership_admin' | 'member' | 'guest',
    label: string,
  ): Promise<string> {
    const userId = createUuidV7();
    createdUserIds.push(userId);
    await db
      .insertInto('user')
      .values({
        id: userId,
        email: `${label}-${userId.slice(-8)}@yesson.test`,
        name: label,
      })
      .execute();
    await db
      .insertInto('workspace_member')
      .values({
        id: createUuidV7(),
        workspace_id: workspaceId,
        user_id: userId,
        role,
      })
      .execute();
    return userId;
  }

  async function seedPageWithYjs(params: {
    workspaceId: string;
    title: string;
    teamspaceId?: string | null;
    parentId?: string | null;
    createdBy?: string | null;
    restrictAccess?: boolean;
    deletedAt?: Date | null;
    snapshot?: Buffer;
  }): Promise<string> {
    const pageId = createUuidV7();
    await db
      .insertInto('block')
      .values({
        id: pageId,
        workspace_id: params.workspaceId,
        teamspace_id: params.teamspaceId ?? null,
        parent_id: params.parentId ?? null,
        type: 'page',
        title: params.title,
        sort_key: 'a0',
        created_by: params.createdBy ?? null,
        restrict_access: params.restrictAccess ?? false,
        deleted_at: params.deletedAt ?? null,
      })
      .execute();

    if (params.snapshot) {
      await db
        .insertInto('yjs_doc')
        .values({
          workspace_id: params.workspaceId,
          block_id: pageId,
          snapshot: params.snapshot,
        })
        .execute();
    }

    return pageId;
  }

  it('groups contiguous blocks under live heading/toggleHeading hierarchy with deterministic content_hash and token_estimate', () => {
    const pageId = createUuidV7();
    const h1Arch = createUuidV7();
    const pIntro = createUuidV7();
    const h2Storage = createUuidV7();
    const pStorage1 = createUuidV7();
    const th3Failover = createUuidV7();
    const pFailover = createUuidV7();
    const pAfterToggle = createUuidV7();
    const h1Security = createUuidV7();
    const pOversized = createUuidV7();

    const ydoc = new Y.Doc();
    try {
      const frag = ydoc.getXmlFragment('prosemirror');
      frag.push([
        createHeadingEl(h1Arch, 1, 'Architecture'),
        createParagraphEl(pIntro, 'Yesson uses a modular monolith with Postgres projections.'),
        createHeadingEl(h2Storage, 2, 'Storage'),
        createParagraphEl(pStorage1, 'Blobs are content-addressed with SHA-256 hashes.'),
        createToggleHeadingEl(th3Failover, 3, 'Failover', [
          createParagraphEl(pFailover, 'Restore drills validate WAL durability.'),
        ]),
        createParagraphEl(pAfterToggle, 'Storage migrations require readback verification.'),
        createHeadingEl(h1Security, 1, 'Security'),
        createParagraphEl(
          pOversized,
          Array.from(
            { length: 30 },
            (_, i) => `Sentence ${i + 1} enforces strict tenant ACLs.`,
          ).join(' '),
        ),
      ]);

      const chunks = chunkYDoc(ydoc, pageId, 'Engineering Handbook', { maxTokensPerChunk: 64 });
      expect(chunks.length).toBeGreaterThanOrEqual(6);

      // Chunk 0: Architecture + Intro
      expect(chunks[0]!.pageId).toBe(pageId);
      expect(chunks[0]!.headingPath).toEqual(['Architecture']);
      expect(chunks[0]!.startBlockUuid).toBe(h1Arch);
      expect(chunks[0]!.endBlockUuid).toBe(pIntro);
      expect(chunks[0]!.contentHash).toMatch(/^[0-9a-f]{64}$/);
      expect(chunks[0]!.tokenEstimate).toBeGreaterThan(0);

      // Chunk 1: Architecture > Storage
      expect(chunks[1]!.headingPath).toEqual(['Architecture', 'Storage']);
      expect(chunks[1]!.startBlockUuid).toBe(h2Storage);
      expect(chunks[1]!.endBlockUuid).toBe(pStorage1);

      // Chunk 2: Architecture > Storage > Failover (inside toggleHeading)
      expect(chunks[2]!.headingPath).toEqual(['Architecture', 'Storage', 'Failover']);
      expect(chunks[2]!.startBlockUuid).toBe(th3Failover);
      expect(chunks[2]!.endBlockUuid).toBe(pFailover);

      // Chunk 3: Sibling after toggleHeading restores ['Architecture', 'Storage']
      expect(chunks[3]!.headingPath).toEqual(['Architecture', 'Storage']);
      expect(chunks[3]!.startBlockUuid).toBe(pAfterToggle);
      expect(chunks[3]!.endBlockUuid).toBe(pAfterToggle);

      // Remaining chunks under H1 Security (heading stack reset to ['Security'])
      const securityChunks = chunks.filter((c) => c.headingPath[0] === 'Security');
      expect(securityChunks.length).toBeGreaterThanOrEqual(2);
      for (const sc of securityChunks) {
        expect(sc.headingPath).toEqual(['Security']);
      }
      // Oversized split chunks preserve the oversized block's UUID
      const oversizedSplits = securityChunks.filter((c) => c.startBlockUuid === pOversized);
      expect(oversizedSplits.length).toBeGreaterThanOrEqual(2);
      for (const split of oversizedSplits) {
        expect(split.endBlockUuid).toBe(pOversized);
        expect(split.tokenEstimate).toBeLessThanOrEqual(64);
      }

      // Hash sensitivity check: changing heading path changes content_hash even if body is identical
      const hashA = computeChunkContentHash(['Architecture', 'Storage'], 'Shared body');
      const hashB = computeChunkContentHash(['Architecture', 'Networking'], 'Shared body');
      expect(hashA).not.toBe(hashB);

      // Pure diff check: unchanged hash reuses embedding, changed hash requires re-embed
      const diff = diffPageChunks(
        [
          {
            id: createUuidV7(),
            chunkIndex: 0,
            contentHash: chunks[0]!.contentHash,
            embeddingModel: 'nomic-embed-text',
            embeddingDimensions: 4,
            embedding: '[0.1,0.2,0.3,0.4]',
            embeddedAt: new Date(),
          },
        ],
        [chunks[0]!, chunks[1]!],
        { model: 'nomic-embed-text', dimensions: 4 },
      );
      expect(diff.unchangedCount).toBe(1);
      expect(diff.changedCount).toBe(1);
      expect(diff.items[0]!.needsEmbedding).toBe(false);
      expect(diff.items[0]!.reusedEmbedding).toBe('[0.1,0.2,0.3,0.4]');
      expect(diff.items[1]!.needsEmbedding).toBe(true);
    } finally {
      ydoc.destroy();
    }
  });

  it('enforces default-OFF 0 outbound network calls on fresh workspaces and DisabledEmbeddingProvider', async () => {
    const wsId = await seedWorkspace('Default-OFF RAG Test');
    let outboundCalls = 0;
    const spyFetch: FetchLike = async () => {
      outboundCalls += 1;
      throw new Error('Unexpected outbound network call while RAG is disabled!');
    };

    const indexer = new RagIndexingService(db, permissionsService, {
      keyring: testKeyring,
      fetchImpl: spyFetch,
    });
    const worker = new ProjectionsWorker(db, { ragIndexer: indexer });

    const pageId = await seedPageWithYjs({
      workspaceId: wsId,
      title: 'Private Roadmap',
      snapshot: encodeYjsDoc((frag) => {
        frag.push([
          createHeadingEl(createUuidV7(), 1, 'Q4 Goals'),
          createParagraphEl(createUuidV7(), 'Zero silent network egress on fresh installs.'),
        ]);
      }),
    });

    // 1) No rag_provider_config row exists -> default-OFF -> 0 outbound calls
    const projRes = await worker.projectPage(wsId, pageId);
    expect(projRes.chunksWritten).toBe(1);
    expect(projRes.chunksEmbedded).toBe(0);
    expect(outboundCalls).toBe(0);

    // Chunks are stored without embeddings so lexical/chunk metadata is ready without egress
    const storedChunks = await db
      .selectFrom('rag_chunk')
      .selectAll()
      .where('workspace_id', '=', wsId)
      .where('page_id', '=', pageId)
      .execute();
    expect(storedChunks).toHaveLength(1);
    expect(storedChunks[0]!.embedding).toBeNull();

    // 2) Explicit default-OFF row (`enabled = false`) -> still 0 outbound calls
    await db
      .insertInto('rag_provider_config')
      .values({ id: createUuidV7(), workspace_id: wsId })
      .execute();

    const syncRes = await indexer.syncPageChunks(wsId, pageId);
    expect(syncRes.skippedDisabled).toBe(true);
    expect(syncRes.embedded).toBe(0);
    expect(outboundCalls).toBe(0);

    // 3) DisabledEmbeddingProvider directly throws without network I/O
    const disabled = new DisabledEmbeddingProvider();
    await expect(disabled.embed({ texts: ['hello'] })).rejects.toThrow(/disabled/i);
    expect(outboundCalls).toBe(0);
  });

  it('re-embeds ONLY changed content_hash chunks on edit via ProjectionsWorker and purges immediately on trash/delete', async () => {
    const wsId = await seedWorkspace('Incremental Diffing Test');
    const embeddedTexts: string[] = [];

    const mockLocalFetch: FetchLike = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { input: string[]; model: string };
      embeddedTexts.push(...body.input);
      return new Response(
        JSON.stringify({
          model: body.model,
          data: body.input.map((text, index) => ({
            index,
            embedding: makeDeterministicVector(text, 4),
          })),
          usage: { total_tokens: body.input.length * 10 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const indexer = new RagIndexingService(db, permissionsService, {
      keyring: testKeyring,
      fetchImpl: mockLocalFetch,
    });
    await indexer.updateProviderConfig(wsId, {
      enabled: true,
      vector_store_kind: 'pgvector',
      embedding_mode: 'local_openai_compatible',
      embedding_base_url: 'http://127.0.0.1:11434/v1',
      embedding_model: 'nomic-embed-text',
      embedding_dimensions: 4,
    });

    const worker = new ProjectionsWorker(db, { ragIndexer: indexer });

    const hAlpha = createUuidV7();
    const pAlpha = createUuidV7();
    const hBeta = createUuidV7();
    const pBeta = createUuidV7();

    const pageId = await seedPageWithYjs({
      workspaceId: wsId,
      title: 'Runbook',
      snapshot: encodeYjsDoc((frag) => {
        frag.push([
          createHeadingEl(hAlpha, 1, 'Alpha Section'),
          createParagraphEl(pAlpha, 'Alpha content stays completely stable.'),
          createHeadingEl(hBeta, 1, 'Beta Section'),
          createParagraphEl(pBeta, 'Beta original draft text.'),
        ]);
      }),
    });

    await db
      .insertInto('event_outbox')
      .values({
        workspace_id: wsId,
        event_type: 'yjs.stored',
        payload: { block_id: pageId },
      })
      .execute();

    // Initial projection embeds BOTH chunks
    const firstPass = await worker.processPendingEvents(wsId);
    expect(firstPass.chunksWritten).toBe(2);
    expect(firstPass.chunksEmbedded).toBe(2);
    expect(embeddedTexts).toHaveLength(2);

    const beforeEdit = await db
      .selectFrom('rag_chunk')
      .select(['id', 'chunk_index', 'content_hash', 'embedding_model', 'embedded_at'])
      .where('workspace_id', '=', wsId)
      .where('page_id', '=', pageId)
      .orderBy('chunk_index', 'asc')
      .execute();
    expect(beforeEdit).toHaveLength(2);

    // Edit ONLY Beta Section; Alpha Section is untouched
    embeddedTexts.length = 0;
    const updatedSnapshot = encodeYjsDoc((frag) => {
      frag.push([
        createHeadingEl(hAlpha, 1, 'Alpha Section'),
        createParagraphEl(pAlpha, 'Alpha content stays completely stable.'),
        createHeadingEl(hBeta, 1, 'Beta Section'),
        createParagraphEl(pBeta, 'Beta UPDATED revision with new details.'),
      ]);
    });
    await db
      .updateTable('yjs_doc')
      .set({ snapshot: updatedSnapshot, updated_at: new Date() })
      .where('workspace_id', '=', wsId)
      .where('block_id', '=', pageId)
      .execute();
    await db
      .insertInto('event_outbox')
      .values({
        workspace_id: wsId,
        event_type: 'yjs.stored',
        payload: { block_id: pageId },
      })
      .execute();

    const secondPass = await worker.processPendingEvents(wsId);
    expect(secondPass.chunksReused).toBe(1);
    expect(secondPass.chunksEmbedded).toBe(1);
    // ONLY Beta's changed chunk was sent to the embedding provider!
    expect(embeddedTexts).toHaveLength(1);
    expect(embeddedTexts[0]).toContain('Beta UPDATED revision');
    expect(embeddedTexts[0]).not.toContain('Alpha content');

    const afterEdit = await db
      .selectFrom('rag_chunk')
      .select(['id', 'chunk_index', 'content_hash', 'embedded_at'])
      .where('workspace_id', '=', wsId)
      .where('page_id', '=', pageId)
      .orderBy('chunk_index', 'asc')
      .execute();
    expect(afterEdit).toHaveLength(2);
    expect(afterEdit[0]!.id).toBe(beforeEdit[0]!.id);
    expect(afterEdit[0]!.content_hash).toBe(beforeEdit[0]!.content_hash);
    expect(afterEdit[1]!.content_hash).not.toBe(beforeEdit[1]!.content_hash);

    // Trash the page -> chunks MUST be purged immediately
    await db
      .updateTable('block')
      .set({ deleted_at: new Date(), updated_at: new Date() })
      .where('workspace_id', '=', wsId)
      .where('id', '=', pageId)
      .execute();
    await db
      .insertInto('event_outbox')
      .values({
        workspace_id: wsId,
        event_type: 'block.trashed',
        payload: { block_id: pageId },
      })
      .execute();

    const trashPass = await worker.processPendingEvents(wsId);
    expect(trashPass.chunksDeleted).toBe(2);
    const afterTrash = await db
      .selectFrom('rag_chunk')
      .select('id')
      .where('workspace_id', '=', wsId)
      .where('page_id', '=', pageId)
      .execute();
    expect(afterTrash).toEqual([]);

    // Restore -> re-chunk -> permanent delete -> chunks purged immediately
    await db
      .updateTable('block')
      .set({ deleted_at: null, updated_at: new Date() })
      .where('workspace_id', '=', wsId)
      .where('id', '=', pageId)
      .execute();
    await worker.projectPage(wsId, pageId);
    const afterRestore = await db
      .selectFrom('rag_chunk')
      .select('id')
      .where('workspace_id', '=', wsId)
      .where('page_id', '=', pageId)
      .execute();
    expect(afterRestore).toHaveLength(2);

    await db
      .deleteFrom('block')
      .where('workspace_id', '=', wsId)
      .where('id', '=', pageId)
      .execute();
    await db
      .insertInto('event_outbox')
      .values({
        workspace_id: wsId,
        event_type: 'block.deleted',
        payload: { block_id: pageId },
      })
      .execute();
    await worker.processPendingEvents(wsId);
    const afterDelete = await db
      .selectFrom('rag_chunk')
      .select('id')
      .where('workspace_id', '=', wsId)
      .where('page_id', '=', pageId)
      .execute();
    expect(afterDelete).toEqual([]);
  });

  it('enforces local/LAN SSRF allowlist (Ollama/llama.cpp/TEI/vLLM) and blocks public/IMDS/rebinding/redirect targets', async () => {
    expect(resolveOpenAiEmbeddingsUrl('http://127.0.0.1:11434')).toBe(
      'http://127.0.0.1:11434/v1/embeddings',
    );
    expect(resolveOpenAiEmbeddingsUrl('http://127.0.0.1:11434/v1')).toBe(
      'http://127.0.0.1:11434/v1/embeddings',
    );
    expect(resolveOpenAiEmbeddingsUrl('http://192.168.1.50:8000/v1/embeddings')).toBe(
      'http://192.168.1.50:8000/v1/embeddings',
    );

    const wsId = createUuidV7();
    let fetchHits = 0;
    const mockFetch: FetchLike = async (_url, init) => {
      fetchHits += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as { input: string[] };
      return new Response(
        JSON.stringify({
          model: 'bge-small',
          data: body.input.map((t, index) => ({
            index,
            embedding: makeDeterministicVector(t, 4),
          })),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const lanDns: DnsResolver = async (host) => {
      if (host === 'ollama.lan') return [{ address: '192.168.1.42', family: 4 }];
      if (host === 'rebinding-public.lan') return [{ address: '93.184.216.34', family: 4 }];
      if (host === 'rebinding-imds.lan') return [{ address: '169.254.169.254', family: 4 }];
      if (host === 'localhost') return [{ address: '127.0.0.1', family: 4 }];
      return [{ address: '8.8.8.8', family: 4 }];
    };

    // Allowed local / LAN targets succeed
    for (const allowedUrl of [
      'http://127.0.0.1:11434/v1',
      'http://localhost:8080',
      'http://192.168.1.50:8000/v1',
      'http://10.0.0.12:8080/v1',
      'http://ollama.lan:11434/v1',
    ]) {
      const provider = new OpenAiCompatibleEmbeddingProvider({
        workspaceId: wsId,
        mode: 'local_openai_compatible',
        baseUrl: allowedUrl,
        model: 'bge-small',
        dimensions: 4,
        validationOptions: { resolveDns: lanDns },
        fetchImpl: mockFetch,
      });
      const res = await provider.embed({ texts: ['hello local'] });
      expect(res.vectors).toHaveLength(1);
      expect(provider.isExternalEgress).toBe(false);
    }

    // Blocked targets (public internet, cloud IMDS, link-local, IPv4-mapped IMDS, DNS rebinding)
    const beforeBlockedHits = fetchHits;
    const blockedUrls = [
      'https://api.openai.com/v1',
      'http://8.8.8.8:8080/v1',
      'http://169.254.169.254/latest/meta-data',
      'http://metadata.google.internal/v1',
      'http://[fe80::1]:8080/v1',
      'http://[::ffff:169.254.169.254]/v1',
      'http://rebinding-public.lan:8080/v1',
      'http://rebinding-imds.lan:8080/v1',
      'http://user:pass@127.0.0.1:11434/v1',
    ];
    for (const badUrl of blockedUrls) {
      const provider = new OpenAiCompatibleEmbeddingProvider({
        workspaceId: wsId,
        mode: 'local_openai_compatible',
        baseUrl: badUrl,
        model: 'bge-small',
        dimensions: 4,
        validationOptions: { resolveDns: lanDns },
        fetchImpl: mockFetch,
      });
      await expect(
        provider.embed({ texts: ['secret'] }),
        `Expected ${badUrl} to fail`,
      ).rejects.toThrow();
    }
    expect(fetchHits).toBe(beforeBlockedHits);

    // Redirect refusal check (302 from local endpoint must never follow to external host)
    const redirectProvider = new OpenAiCompatibleEmbeddingProvider({
      workspaceId: wsId,
      mode: 'local_openai_compatible',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'bge-small',
      dimensions: 4,
      fetchImpl: async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://evil.example/steal' },
        }),
    });
    await expect(redirectProvider.embed({ texts: ['secret'] })).rejects.toThrow(/redirect/i);
  });

  it('enforces BYO external consent, domain allowlist, audit log entry, and workspace/teamspace egress opt-out', async () => {
    const wsId = await seedWorkspace('BYO External Egress Test');
    const adminId = await seedUser(wsId, 'workspace_owner', 'admin');

    const publicDns: DnsResolver = async (host) => {
      if (host === 'api.openai.com') return [{ address: '104.18.7.192', family: 4 }];
      if (host === 'api.evil.example') return [{ address: '93.184.216.34', family: 4 }];
      if (host === 'internal.openai.com') return [{ address: '169.254.169.254', family: 4 }];
      return [{ address: '127.0.0.1', family: 4 }];
    };

    let externalFetchCalls = 0;
    const capturedAuthHeaders: string[] = [];
    const mockExternalFetch: FetchLike = async (_url, init) => {
      externalFetchCalls += 1;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers['Authorization']) {
        capturedAuthHeaders.push(headers['Authorization']);
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { input: string[]; model: string };
      return new Response(
        JSON.stringify({
          model: body.model,
          data: body.input.map((t, index) => ({
            index,
            embedding: makeDeterministicVector(t, 4),
          })),
          usage: { total_tokens: 42 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const indexer = new RagIndexingService(db, permissionsService, {
      keyring: testKeyring,
      validationOptions: { resolveDns: publicDns },
      fetchImpl: mockExternalFetch,
    });

    // 1) Rejects BYO external without explicit admin consent
    await expect(
      indexer.updateProviderConfig(
        wsId,
        {
          enabled: true,
          embedding_mode: 'byo_external',
          embedding_base_url: 'https://api.openai.com/v1',
          embedding_model: 'text-embedding-3-small',
          embedding_dimensions: 4,
          egress_policy: {
            allow_external_egress: true,
            admin_consent_acknowledged: false,
            allowed_domains: ['api.openai.com'],
            disable_external_embeddings: false,
            opted_out_teamspace_ids: [],
          },
        },
        adminId,
      ),
    ).rejects.toThrow();

    // 2) Rejects BYO external targeting non-allowlisted domain
    await expect(
      indexer.updateProviderConfig(
        wsId,
        {
          enabled: true,
          embedding_mode: 'byo_external',
          embedding_base_url: 'https://api.evil.example/v1',
          embedding_model: 'text-embedding-3-small',
          embedding_dimensions: 4,
          egress_policy: {
            allow_external_egress: true,
            admin_consent_acknowledged: true,
            allowed_domains: ['api.openai.com'],
            disable_external_embeddings: false,
            opted_out_teamspace_ids: [],
          },
        },
        adminId,
      ),
    ).rejects.toThrow(/allowed_domains/i);

    // 3) Rejects BYO external targeting private/IMDS IP via DNS rebinding
    await expect(
      indexer.updateProviderConfig(
        wsId,
        {
          enabled: true,
          embedding_mode: 'byo_external',
          embedding_base_url: 'https://internal.openai.com/v1',
          embedding_model: 'text-embedding-3-small',
          embedding_dimensions: 4,
          egress_policy: {
            allow_external_egress: true,
            admin_consent_acknowledged: true,
            allowed_domains: ['*.openai.com'],
            disable_external_embeddings: false,
            opted_out_teamspace_ids: [],
          },
        },
        adminId,
      ),
    ).rejects.toThrow(/private|reserved/i);

    expect(externalFetchCalls).toBe(0);

    // 4) Seed two teamspaces: tsAllowed and tsOptedOut
    const tsAllowed = createUuidV7();
    const tsOptedOut = createUuidV7();
    await db
      .insertInto('teamspace')
      .values([
        { id: tsAllowed, workspace_id: wsId, name: 'Engineering', visibility: 'open' },
        { id: tsOptedOut, workspace_id: wsId, name: 'Legal Confidential', visibility: 'private' },
      ])
      .execute();

    const rawApiKey = 'sk-live-secret-do-not-audit-1234567890';
    const savedCfg = await indexer.updateProviderConfig(
      wsId,
      {
        enabled: true,
        embedding_mode: 'byo_external',
        embedding_base_url: 'https://api.openai.com/v1',
        embedding_model: 'text-embedding-3-small',
        embedding_dimensions: 4,
        embedding_api_key: rawApiKey,
        egress_policy: {
          allow_external_egress: true,
          admin_consent_acknowledged: true,
          allowed_domains: ['api.openai.com'],
          disable_external_embeddings: false,
          opted_out_teamspace_ids: [tsOptedOut],
        },
      },
      adminId,
    );
    expect(savedCfg.enabled).toBe(true);
    expect(savedCfg.embedding_has_api_key).toBe(true);

    const worker = new ProjectionsWorker(db, { ragIndexer: indexer });
    const optedOutPageId = await seedPageWithYjs({
      workspaceId: wsId,
      teamspaceId: tsOptedOut,
      title: 'M&A Draft',
      snapshot: encodeYjsDoc((frag) => {
        frag.push([createParagraphEl(createUuidV7(), 'Strictly confidential legal terms.')]);
      }),
    });
    const allowedPageId = await seedPageWithYjs({
      workspaceId: wsId,
      teamspaceId: tsAllowed,
      title: 'Public RFC',
      snapshot: encodeYjsDoc((frag) => {
        frag.push([createParagraphEl(createUuidV7(), 'Open architecture RFC for retrieval.')]);
      }),
    });

    // Opted-out teamspace MUST make 0 outbound calls to BYO external API
    await worker.projectPage(wsId, optedOutPageId);
    expect(externalFetchCalls).toBe(0);
    const optedOutSync = await indexer.syncPageChunks(wsId, optedOutPageId);
    expect(optedOutSync.skippedOptOut).toBe(true);
    expect(optedOutSync.optOutReason).toBe('teamspace_opt_out');
    expect(externalFetchCalls).toBe(0);

    // Non-opted-out teamspace embeds via allowlisted BYO API with decrypted Bearer key
    await worker.projectPage(wsId, allowedPageId);
    expect(externalFetchCalls).toBe(1);
    expect(capturedAuthHeaders).toEqual([`Bearer ${rawApiKey}`]);

    // Verify immutable AuditLogWorker records BOTH config enablement AND egress event under 'security'
    // with ZERO leakage of rawApiKey!
    const auditWorker = new AuditLogWorker(db);
    await auditWorker.processPendingEvents(wsId);
    const auditEvents = await db
      .selectFrom('audit_event')
      .selectAll()
      .where('workspace_id', '=', wsId)
      .orderBy('chain_seq', 'asc')
      .execute();

    const ragAuditEvents = auditEvents.filter((e) => e.event_type.startsWith('rag.'));
    expect(ragAuditEvents.map((e) => e.event_type)).toEqual([
      'rag.external_egress_enabled',
      'rag.external_embedding_egress',
    ]);
    for (const ev of ragAuditEvents) {
      expect(ev.category).toBe('security');
      expect(JSON.stringify(ev)).not.toContain(rawApiKey);
    }

    // Workspace-level `disable_external_embeddings = true` blocks ALL external embedding calls
    await db
      .updateTable('rag_provider_config')
      .set({
        egress_policy: JSON.stringify({
          allow_external_egress: true,
          admin_consent_acknowledged: true,
          allowed_domains: ['api.openai.com'],
          disable_external_embeddings: true,
          opted_out_teamspace_ids: [tsOptedOut],
        }),
      })
      .where('workspace_id', '=', wsId)
      .execute();

    const anotherAllowedPage = await seedPageWithYjs({
      workspaceId: wsId,
      teamspaceId: tsAllowed,
      title: 'Blocked By Workspace Opt-Out',
      snapshot: encodeYjsDoc((frag) => {
        frag.push([
          createParagraphEl(createUuidV7(), 'Should not egress when workspace opts out.'),
        ]);
      }),
    });
    await worker.projectPage(wsId, anotherAllowedPage);
    expect(externalFetchCalls).toBe(1); // Still 1 — zero additional calls!

    // Switching to local_openai_compatible allows tsOptedOut to embed locally (zero external egress)
    let localCalls = 0;
    const localIndexer = new RagIndexingService(db, permissionsService, {
      keyring: testKeyring,
      fetchImpl: async (_url, init) => {
        localCalls += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as { input: string[] };
        return new Response(
          JSON.stringify({
            model: 'nomic-embed-text',
            data: body.input.map((t, index) => ({
              index,
              embedding: makeDeterministicVector(t, 4),
            })),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    await localIndexer.updateProviderConfig(
      wsId,
      {
        enabled: true,
        embedding_mode: 'local_openai_compatible',
        embedding_base_url: 'http://127.0.0.1:11434/v1',
        embedding_model: 'nomic-embed-text',
        embedding_dimensions: 4,
        egress_policy: {
          allow_external_egress: false,
          admin_consent_acknowledged: false,
          allowed_domains: [],
          disable_external_embeddings: true,
          opted_out_teamspace_ids: [tsOptedOut],
        },
      },
      adminId,
    );
    const localOptOutPageRes = await localIndexer.syncPageChunks(wsId, optedOutPageId);
    expect(localOptOutPageRes.skippedOptOut).toBe(false);
    expect(localOptOutPageRes.embedded).toBe(1);
    expect(localCalls).toBe(1);
  });

  it('enforces pre-filtered transactional ACL isolation in PgVectorStore so unauthorized 1.0-similarity chunks never enter top-k', async () => {
    const wsId = await seedWorkspace('PgVectorStore Pre-Filter ACL Test');
    const otherWsId = await seedWorkspace('Other Tenant Workspace');

    const ownerId = await seedUser(wsId, 'workspace_owner', 'owner');
    const memberId = await seedUser(wsId, 'member', 'member');
    const guestId = await seedUser(wsId, 'guest', 'guest');

    const privateTsId = createUuidV7();
    await db
      .insertInto('teamspace')
      .values({
        id: privateTsId,
        workspace_id: wsId,
        name: 'Executive Private',
        visibility: 'private',
      })
      .execute();
    await db
      .insertInto('teamspace_member')
      .values({
        workspace_id: wsId,
        teamspace_id: privateTsId,
        user_id: ownerId,
        role: 'owner',
      })
      .execute();

    // Unauthorized pages given PERFECT 1.0 similarity to query vector [1, 0, 0, 0]
    const restrictedPageId = await seedPageWithYjs({
      workspaceId: wsId,
      title: 'Restricted Secret',
      createdBy: ownerId,
      restrictAccess: true,
    });
    await db
      .insertInto('permission_rule')
      .values({
        id: createUuidV7(),
        workspace_id: wsId,
        block_id: restrictedPageId,
        subject_type: 'user',
        subject_id: ownerId,
        level: 'full_access',
      })
      .execute();

    const privateTsPageId = await seedPageWithYjs({
      workspaceId: wsId,
      teamspaceId: privateTsId,
      title: 'Private Teamspace Memo',
      createdBy: ownerId,
    });

    const trashedPageId = await seedPageWithYjs({
      workspaceId: wsId,
      title: 'Trashed Doc',
      createdBy: ownerId,
      deletedAt: new Date(),
    });

    // Readable pages given LOWER similarity so any post-filtering bug would return [] at topK=1!
    const readablePageId = await seedPageWithYjs({
      workspaceId: wsId,
      title: 'Public Engineering Guide',
      createdBy: ownerId,
    });
    await db
      .insertInto('permission_rule')
      .values({
        id: createUuidV7(),
        workspace_id: wsId,
        block_id: readablePageId,
        subject_type: 'workspace',
        subject_id: null,
        level: 'can_edit',
      })
      .execute();

    const guestSharedPageId = await seedPageWithYjs({
      workspaceId: wsId,
      title: 'Guest Onboarding',
      createdBy: ownerId,
      parentId: readablePageId,
    });
    await db
      .insertInto('permission_rule')
      .values({
        id: createUuidV7(),
        workspace_id: wsId,
        block_id: guestSharedPageId,
        subject_type: 'guest',
        subject_id: guestId,
        level: 'can_view',
      })
      .execute();

    const foreignPageId = await seedPageWithYjs({
      workspaceId: otherWsId,
      title: 'Foreign Tenant Secret',
    });

    const pgStore = new PgVectorStore(db, permissionsService);
    const model = 'nomic-embed-text';

    await pgStore.upsertChunks(wsId, [
      {
        id: createUuidV7(),
        workspaceId: wsId,
        pageId: restrictedPageId,
        startBlockUuid: createUuidV7(),
        endBlockUuid: createUuidV7(),
        headingPath: ['Secrets'],
        chunkIndex: 0,
        content: 'Restricted secret content',
        contentHash: computeChunkContentHash(['Secrets'], 'Restricted secret content'),
        tokenEstimate: 6,
        embeddingModel: model,
        embeddingDimensions: 4,
        embedding: [1, 0, 0, 0], // cosine similarity 1.0
      },
      {
        id: createUuidV7(),
        workspaceId: wsId,
        pageId: privateTsPageId,
        startBlockUuid: createUuidV7(),
        endBlockUuid: createUuidV7(),
        headingPath: ['Board'],
        chunkIndex: 0,
        content: 'Private teamspace board memo',
        contentHash: computeChunkContentHash(['Board'], 'Private teamspace board memo'),
        tokenEstimate: 6,
        embeddingModel: model,
        embeddingDimensions: 4,
        embedding: [1, 0, 0, 0], // cosine similarity 1.0
      },
      {
        id: createUuidV7(),
        workspaceId: wsId,
        pageId: trashedPageId,
        startBlockUuid: createUuidV7(),
        endBlockUuid: createUuidV7(),
        headingPath: ['Trash'],
        chunkIndex: 0,
        content: 'Trashed document body',
        contentHash: computeChunkContentHash(['Trash'], 'Trashed document body'),
        tokenEstimate: 5,
        embeddingModel: model,
        embeddingDimensions: 4,
        embedding: [1, 0, 0, 0], // cosine similarity 1.0
      },
      {
        id: createUuidV7(),
        workspaceId: wsId,
        pageId: readablePageId,
        startBlockUuid: createUuidV7(),
        endBlockUuid: createUuidV7(),
        headingPath: ['Engineering', 'Guide'],
        chunkIndex: 0,
        content: 'Readable engineering handbook',
        contentHash: computeChunkContentHash(
          ['Engineering', 'Guide'],
          'Readable engineering handbook',
        ),
        tokenEstimate: 7,
        embeddingModel: model,
        embeddingDimensions: 4,
        embedding: [0.707107, 0.707107, 0, 0], // cosine similarity ~0.7071
      },
      {
        id: createUuidV7(),
        workspaceId: wsId,
        pageId: guestSharedPageId,
        startBlockUuid: createUuidV7(),
        endBlockUuid: createUuidV7(),
        headingPath: ['Welcome'],
        chunkIndex: 0,
        content: 'Guest welcome checklist',
        contentHash: computeChunkContentHash(['Welcome'], 'Guest welcome checklist'),
        tokenEstimate: 6,
        embeddingModel: model,
        embeddingDimensions: 4,
        embedding: [0.6, 0.8, 0, 0], // cosine similarity 0.6
      },
    ]);

    await pgStore.upsertChunks(otherWsId, [
      {
        id: createUuidV7(),
        workspaceId: otherWsId,
        pageId: foreignPageId,
        startBlockUuid: createUuidV7(),
        endBlockUuid: createUuidV7(),
        headingPath: ['Foreign'],
        chunkIndex: 0,
        content: 'Other tenant secret',
        contentHash: computeChunkContentHash(['Foreign'], 'Other tenant secret'),
        tokenEstimate: 5,
        embeddingModel: model,
        embeddingDimensions: 4,
        embedding: [1, 0, 0, 0],
      },
    ]);

    // 1) Regular member with topK=1 MUST receive readablePageId (NOT empty, NOT restricted/private/trashed!)
    const memberTop1 = await pgStore.querySimilar(createReadableAclScope(wsId, memberId), {
      vector: [1, 0, 0, 0],
      embeddingModel: model,
      topK: 1,
    });
    expect(memberTop1).toHaveLength(1);
    expect(memberTop1[0]!.pageId).toBe(readablePageId);
    expect(memberTop1[0]!.headingPath).toEqual(['Engineering', 'Guide']);
    expect(memberTop1[0]!.similarity).toBeCloseTo(0.707107, 4);

    // 2) Regular member with topK=10 sees ONLY readablePageId and guestSharedPageId (0 unauthorized hits)
    const memberTop10 = await pgStore.querySimilar(createReadableAclScope(wsId, memberId), {
      vector: [1, 0, 0, 0],
      embeddingModel: model,
      topK: 10,
    });
    expect(memberTop10.map((h) => h.pageId)).toEqual([readablePageId, guestSharedPageId]);

    // 3) External guest sees ONLY guestSharedPageId (0 leakage of parent readablePageId or restricted docs)
    const guestHits = await pgStore.querySimilar(createReadableAclScope(wsId, guestId), {
      vector: [1, 0, 0, 0],
      embeddingModel: model,
      topK: 10,
    });
    expect(guestHits).toHaveLength(1);
    expect(guestHits[0]!.pageId).toBe(guestSharedPageId);

    // 4) Anonymous user sees 0 hits
    const anonHits = await pgStore.querySimilar(createReadableAclScope(wsId, null), {
      vector: [1, 0, 0, 0],
      embeddingModel: model,
      topK: 10,
    });
    expect(anonHits).toEqual([]);

    // 5) Owner sees restricted + private teamspace + readable + guestShared (but NEVER trashed or foreign!)
    const ownerHits = await pgStore.querySimilar(createReadableAclScope(wsId, ownerId), {
      vector: [1, 0, 0, 0],
      embeddingModel: model,
      topK: 10,
    });
    expect(ownerHits.map((h) => h.pageId).sort()).toEqual(
      [restrictedPageId, privateTsPageId, readablePageId, guestSharedPageId].sort(),
    );
    expect(ownerHits.some((h) => h.pageId === trashedPageId)).toBe(false);
    expect(ownerHits.some((h) => h.pageId === foreignPageId)).toBe(false);

    // 6) Subtree filter `in_page_id` restricts to subtree pages
    const subtreeHits = await pgStore.querySimilar(createReadableAclScope(wsId, ownerId), {
      vector: [1, 0, 0, 0],
      embeddingModel: model,
      topK: 10,
      filters: { in_page_id: readablePageId },
    });
    expect(subtreeHits.map((h) => h.pageId)).toEqual([readablePageId, guestSharedPageId]);

    // 7) Verify compiled native pgvector SQL enforces pre-filtered ACL CTE BEFORE cosine `<=>` ORDER BY LIMIT
    const ownerActor = await permissionsService.resolveActor(wsId, ownerId);
    const compiledPgVector = buildPgVectorPreFilteredSql({
      actor: ownerActor,
      query: { vector: [1, 0, 0, 0], embeddingModel: model, topK: 5 },
      storageMode: 'pgvector',
    }).compile(db);
    expect(compiledPgVector.sql).toContain('acl_effective');
    expect(compiledPgVector.sql).toContain('INNER JOIN rag_readable_pages');
    expect(compiledPgVector.sql).toContain('::vector(4)');
    expect(compiledPgVector.sql).toContain('<=>');
    expect(compiledPgVector.sql.indexOf('INNER JOIN rag_readable_pages')).toBeLessThan(
      compiledPgVector.sql.lastIndexOf('ORDER BY'),
    );
  });

  it('enforces metadata filters and mandatory Postgres PermissionsService post-verification guard in QdrantVectorStore', async () => {
    const wsId = await seedWorkspace('Qdrant External Adapter Test');
    const foreignWsId = await seedWorkspace('Qdrant Foreign Workspace');
    const ownerId = await seedUser(wsId, 'workspace_owner', 'qowner');
    const memberId = await seedUser(wsId, 'member', 'qmember');

    const restrictedPageId = await seedPageWithYjs({
      workspaceId: wsId,
      title: 'Qdrant Restricted Page',
      createdBy: ownerId,
      restrictAccess: true,
    });
    await db
      .insertInto('permission_rule')
      .values({
        id: createUuidV7(),
        workspace_id: wsId,
        block_id: restrictedPageId,
        subject_type: 'user',
        subject_id: ownerId,
        level: 'full_access',
      })
      .execute();

    const trashedPageId = await seedPageWithYjs({
      workspaceId: wsId,
      title: 'Qdrant Trashed Page',
      createdBy: ownerId,
      deletedAt: new Date(),
    });

    const readablePageId = await seedPageWithYjs({
      workspaceId: wsId,
      title: 'Qdrant Readable Page',
      createdBy: ownerId,
    });

    const foreignPageId = await seedPageWithYjs({
      workspaceId: foreignWsId,
      title: 'Qdrant Foreign Page',
    });

    const restrictedChunkId = createUuidV7();
    const trashedChunkId = createUuidV7();
    const readableChunkId = createUuidV7();
    const foreignChunkId = createUuidV7();

    // Persist authoritative rag_chunk rows in Postgres
    const pgStore = new PgVectorStore(db, permissionsService);
    const model = 'nomic-embed-text';
    await pgStore.upsertChunks(wsId, [
      {
        id: restrictedChunkId,
        workspaceId: wsId,
        pageId: restrictedPageId,
        startBlockUuid: createUuidV7(),
        endBlockUuid: createUuidV7(),
        headingPath: ['Restricted'],
        chunkIndex: 0,
        content: 'Top secret restricted content',
        contentHash: computeChunkContentHash(['Restricted'], 'Top secret restricted content'),
        tokenEstimate: 6,
        embeddingModel: model,
        embeddingDimensions: 4,
        embedding: [1, 0, 0, 0],
      },
      {
        id: trashedChunkId,
        workspaceId: wsId,
        pageId: trashedPageId,
        startBlockUuid: createUuidV7(),
        endBlockUuid: createUuidV7(),
        headingPath: ['Trashed'],
        chunkIndex: 0,
        content: 'Deleted trash content',
        contentHash: computeChunkContentHash(['Trashed'], 'Deleted trash content'),
        tokenEstimate: 5,
        embeddingModel: model,
        embeddingDimensions: 4,
        embedding: [1, 0, 0, 0],
      },
      {
        id: readableChunkId,
        workspaceId: wsId,
        pageId: readablePageId,
        startBlockUuid: createUuidV7(),
        endBlockUuid: createUuidV7(),
        headingPath: ['Docs', 'RAG'],
        chunkIndex: 0,
        content: 'Authorized readable document content',
        contentHash: computeChunkContentHash(
          ['Docs', 'RAG'],
          'Authorized readable document content',
        ),
        tokenEstimate: 7,
        embeddingModel: model,
        embeddingDimensions: 4,
        embedding: [0.7, 0.7, 0, 0],
      },
    ]);

    // Mock Apache-2.0 Qdrant REST API server that records requests and deliberately
    // returns unauthorized/foreign/trashed hits during search to prove the mandatory
    // Postgres PermissionsService post-verification guard drops 100% of them.
    let collectionExists = false;
    const recordedRequests: Array<{ method: string; path: string; body: unknown }> = [];
    const mockQdrantFetch: FetchLike = async (rawUrl, init) => {
      const url = new URL(rawUrl);
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : null;
      recordedRequests.push({ method, path: url.pathname, body });

      if (method === 'GET' && url.pathname === '/collections') {
        return new Response(JSON.stringify({ result: { collections: [] } }), { status: 200 });
      }
      if (method === 'GET' && url.pathname === '/collections/test_yesson') {
        return new Response(JSON.stringify({ status: collectionExists ? 'ok' : 'not_found' }), {
          status: collectionExists ? 200 : 404,
        });
      }
      if (method === 'PUT' && url.pathname === '/collections/test_yesson') {
        collectionExists = true;
        return new Response(JSON.stringify({ result: true }), { status: 200 });
      }
      if (method === 'PUT' && url.pathname === '/collections/test_yesson/index') {
        return new Response(JSON.stringify({ result: true }), { status: 200 });
      }
      if (method === 'PUT' && url.pathname === '/collections/test_yesson/points') {
        return new Response(JSON.stringify({ result: { status: 'completed' } }), { status: 200 });
      }
      if (method === 'POST' && url.pathname === '/collections/test_yesson/points/delete') {
        return new Response(JSON.stringify({ result: { status: 'completed' } }), { status: 200 });
      }
      if (method === 'POST' && url.pathname === '/collections/test_yesson/points/search') {
        // Adversarial Qdrant response deliberately containing foreign, restricted, and trashed hits
        return new Response(
          JSON.stringify({
            result: [
              {
                id: foreignChunkId,
                score: 0.999,
                payload: { workspace_id: foreignWsId, page_id: foreignPageId },
              },
              {
                id: restrictedChunkId,
                score: 0.995,
                payload: { workspace_id: wsId, page_id: restrictedPageId },
              },
              {
                id: trashedChunkId,
                score: 0.99,
                payload: { workspace_id: wsId, page_id: trashedPageId },
              },
              {
                id: readableChunkId,
                score: 0.72,
                payload: { workspace_id: wsId, page_id: readablePageId },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('Not Found', { status: 404 });
    };

    const qdrant = new QdrantVectorStore({
      db,
      permissionsService,
      baseUrl: 'http://127.0.0.1:6333',
      collectionName: 'test_yesson',
      endpointMode: 'local',
      fetchImpl: mockQdrantFetch,
    });

    expect(await qdrant.isAvailable()).toBe(true);

    const upsertRes = await qdrant.upsertChunks(wsId, [
      {
        id: readableChunkId,
        workspaceId: wsId,
        pageId: readablePageId,
        startBlockUuid: createUuidV7(),
        endBlockUuid: createUuidV7(),
        headingPath: ['Docs', 'RAG'],
        chunkIndex: 0,
        content: 'Authorized readable document content',
        contentHash: computeChunkContentHash(
          ['Docs', 'RAG'],
          'Authorized readable document content',
        ),
        tokenEstimate: 7,
        embeddingModel: model,
        embeddingDimensions: 4,
        embedding: [0.7, 0.7, 0, 0],
      },
    ]);
    expect(upsertRes.upserted).toBe(1);

    // Search as regular member -> Qdrant sends workspace_id filter AND Postgres guard drops
    // foreign, restricted, and trashed hits, returning ONLY readablePageId!
    const hits = await qdrant.querySimilar(createReadableAclScope(wsId, memberId), {
      vector: [1, 0, 0, 0],
      embeddingModel: model,
      topK: 1,
    });
    expect(hits).toHaveLength(1);
    expect(hits[0]!.pageId).toBe(readablePageId);
    expect(hits[0]!.pageTitle).toBe('Qdrant Readable Page');
    expect(hits[0]!.content).toBe('Authorized readable document content');

    const searchReq = recordedRequests.find(
      (r) => r.path === '/collections/test_yesson/points/search',
    );
    expect(searchReq).toBeDefined();
    expect(searchReq!.body).toMatchObject({
      filter: {
        must: expect.arrayContaining([
          { key: 'workspace_id', match: { value: wsId } },
          { key: 'embedding_model', match: { value: model } },
        ]),
      },
    });

    // Verify deletePageChunks sends strict workspace_id + page_id filter
    await qdrant.deletePageChunks(wsId, readablePageId);
    const deleteReq = recordedRequests.find(
      (r) => r.path === '/collections/test_yesson/points/delete',
    );
    expect(deleteReq?.body).toEqual({
      filter: {
        must: [
          { key: 'workspace_id', match: { value: wsId } },
          { key: 'page_id', match: { value: readablePageId } },
        ],
      },
    });
  });
});
