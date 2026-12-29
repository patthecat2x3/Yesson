import crypto from 'node:crypto';
import {
  RagRetrieveRequestSchema,
  createUuidV7,
  type RagRetrieveRequest,
  type RagRetrieveResponse,
} from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import {
  decryptRagProviderApiKey,
  encryptRagProviderApiKey,
  extractRagApiKeyPrefix,
  rotateRagProviderApiKey,
} from './modules/rag/crypto.js';
import {
  assertReadableAclScope,
  createReadableAclScope,
  type EmbeddingProvider,
  type RagAdapter,
  type ReadableAclScope,
  type RerankProvider,
  type VectorSimilarityHit,
  type VectorSimilarityQuery,
  type VectorStore,
} from './modules/rag/interfaces.js';
import { createCryptoKeyring } from './modules/security/crypto-keyring.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

describe('MS-19 P-M19-01: Mandatory-ACL RAG Interfaces, Keyring Encryption & Migration 0023', () => {
  let db: Kysely<Database>;
  const createdWorkspaceIds: string[] = [];

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
  });

  afterAll(async () => {
    for (const wsId of createdWorkspaceIds) {
      await db
        .deleteFrom('workspace')
        .where('id', '=', wsId)
        .execute()
        .catch(() => {});
    }
    if (db) {
      await db.destroy();
    }
  });

  it('enforces compile-time and runtime mandatory ReadableAclScope on VectorStore.querySimilar and RagAdapter.retrieve', async () => {
    const wsId = createUuidV7();
    const actorId = createUuidV7();

    const mockVectorStore: VectorStore = {
      kind: 'pgvector',
      supportsNativePreFilter: true,
      async isAvailable() {
        return true;
      },
      async upsertChunks(_workspaceId, chunks) {
        return { upserted: chunks.length };
      },
      async deletePageChunks() {
        return { deleted: 0 };
      },
      async deleteWorkspaceChunks() {
        return { deleted: 0 };
      },
      async querySimilar(
        scope: ReadableAclScope,
        _query: VectorSimilarityQuery,
      ): Promise<VectorSimilarityHit[]> {
        assertReadableAclScope(scope);
        return [];
      },
    };

    const mockRagAdapter: RagAdapter = {
      engine: 'hybrid-rrf',
      async retrieve(
        scope: ReadableAclScope,
        request: RagRetrieveRequest,
      ): Promise<RagRetrieveResponse> {
        assertReadableAclScope(scope);
        return {
          query: request.query,
          mode_requested: request.mode,
          mode_executed: 'lexical_only',
          degraded_to_lexical: true,
          degradation_reason: 'Embeddings disabled',
          vector_store: 'none',
          reranked: false,
          total_tokens_estimate: 0,
          results: [],
          provenance: {
            untrusted_content: true,
            acl_enforced: true,
            workspace_id: scope.workspaceId,
          },
        };
      },
    };

    // Compile-time type verification for pluggable EmbeddingProvider & RerankProvider contracts
    const mockEmbedder: EmbeddingProvider = {
      mode: 'disabled',
      model: 'none',
      dimensions: 0,
      isExternalEgress: false,
      async embed() {
        return { vectors: [], model: 'none', dimensions: 0, tokenUsage: 0 };
      },
    };
    const mockReranker: RerankProvider = {
      mode: 'disabled',
      model: 'none',
      isExternalEgress: false,
      async rerank() {
        return { results: [], model: 'none' };
      },
    };
    expect(mockEmbedder.isExternalEgress).toBe(false);
    expect(mockReranker.isExternalEgress).toBe(false);

    const validScope = createReadableAclScope(wsId, actorId);
    expect(Object.isFrozen(validScope)).toBe(true);
    expect(validScope).toEqual({
      workspaceId: wsId,
      actorId,
      enforceAcl: true,
    });

    const sampleVectorQuery: VectorSimilarityQuery = {
      vector: [0.1, 0.2, 0.3],
      embeddingModel: 'nomic-embed-text',
      topK: 5,
    };
    const sampleRetrieveReq = RagRetrieveRequestSchema.parse({
      workspace_id: wsId,
      query: 'release checklist',
    });

    await expect(mockVectorStore.querySimilar(validScope, sampleVectorQuery)).resolves.toEqual([]);
    const res = await mockRagAdapter.retrieve(validScope, sampleRetrieveReq);
    expect(res.provenance.acl_enforced).toBe(true);

    // Compile-time guarantees: un-scoped or enforceAcl: false calls MUST be TypeScript errors.
    // Verified automatically by `pnpm typecheck` (`tsc --noEmit`).
    const compileTimeNegativeChecks = () => {
      // @ts-expect-error — ReadableAclScope is non-optional on VectorStore.querySimilar
      void mockVectorStore.querySimilar(undefined, sampleVectorQuery);
      void mockVectorStore.querySimilar(
        // @ts-expect-error — enforceAcl MUST be literal `true` (false is forbidden at compile time)
        { workspaceId: wsId, actorId, enforceAcl: false },
        sampleVectorQuery,
      );
      // @ts-expect-error — ReadableAclScope is non-optional on RagAdapter.retrieve
      void mockRagAdapter.retrieve(undefined, sampleRetrieveReq);
      void mockRagAdapter.retrieve(
        // @ts-expect-error — enforceAcl MUST be literal `true` (false is forbidden at compile time)
        { workspaceId: wsId, actorId, enforceAcl: false },
        sampleRetrieveReq,
      );
    };
    expect(typeof compileTimeNegativeChecks).toBe('function');

    // Runtime defense-in-depth checks against forged/unsafe-cast scopes
    expect(() => createReadableAclScope('   ', actorId)).toThrow(/workspaceId/i);
    expect(() => createReadableAclScope(wsId, '   ')).toThrow(/actorId/i);
    expect(() =>
      assertReadableAclScope({
        workspaceId: wsId,
        actorId,
        enforceAcl: false,
      } as unknown as ReadableAclScope),
    ).toThrow(/enforceAcl/i);
    expect(() => assertReadableAclScope(undefined as unknown as ReadableAclScope)).toThrow(
      /ReadableAclScope/i,
    );
  });

  it('applies migration 0023 cleanly with graceful pgvector degradation, workspace_id NOT NULL invariants, and default-OFF rag_provider_config', async () => {
    // Re-running migrations must remain idempotent
    await expect(runMigrations(DATABASE_URL)).resolves.toBeUndefined();

    // Verify pgvector availability matches rag_chunk.embedding column type cleanly
    const extRes = await sql<{ installed: boolean }>`
      SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS installed
    `.execute(db);
    const hasPgVector = Boolean(extRes.rows[0]?.installed);

    const embeddingCol = await sql<{ data_type: string; udt_name: string }>`
      SELECT data_type, udt_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'rag_chunk'
        AND column_name = 'embedding'
    `.execute(db);
    expect(embeddingCol.rows).toHaveLength(1);
    if (hasPgVector) {
      expect(embeddingCol.rows[0]?.udt_name).toBe('vector');
    } else {
      // Graceful lexical-only fallback when host Postgres lacks pgvector
      expect(embeddingCol.rows[0]?.udt_name).toBe('_float4');
    }

    // Verify all 3 new tables have workspace_id uuid NOT NULL (ISS-01 / R2)
    const wsCols = await sql<{ table_name: string; data_type: string; is_nullable: string }>`
      SELECT table_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name IN ('rag_chunk', 'rag_provider_config', 'rag_backfill_job')
        AND column_name = 'workspace_id'
      ORDER BY table_name ASC
    `.execute(db);
    expect(wsCols.rows).toEqual([
      { table_name: 'rag_backfill_job', data_type: 'uuid', is_nullable: 'NO' },
      { table_name: 'rag_chunk', data_type: 'uuid', is_nullable: 'NO' },
      { table_name: 'rag_provider_config', data_type: 'uuid', is_nullable: 'NO' },
    ]);

    // Seed workspace + page and verify rag_provider_config defaults, encrypted API key storage,
    // rag_chunk persistence, and rag_backfill_job persistence
    const wsId = createUuidV7();
    createdWorkspaceIds.push(wsId);
    await db
      .insertInto('workspace')
      .values({
        id: wsId,
        slug: `ms19-p1-${wsId.slice(-8)}`,
        name: 'MS19 Part 1 Test Workspace',
      })
      .execute();

    const pageId = createUuidV7();
    const startBlockId = createUuidV7();
    const endBlockId = createUuidV7();
    await db
      .insertInto('block')
      .values({
        id: pageId,
        workspace_id: wsId,
        teamspace_id: null,
        parent_id: null,
        type: 'page',
        title: 'RAG Architecture Doc',
        sort_key: 'a0',
      })
      .execute();

    // 1) rag_provider_config must default strictly to enabled = false & embedding_mode = 'disabled'
    const cfgId = createUuidV7();
    const insertedCfg = await db
      .insertInto('rag_provider_config')
      .values({
        id: cfgId,
        workspace_id: wsId,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    expect(insertedCfg.enabled).toBe(false);
    expect(insertedCfg.vector_store_kind).toBe('pgvector');
    expect(insertedCfg.embedding_mode).toBe('disabled');
    expect(insertedCfg.rerank_mode).toBe('disabled');
    expect(insertedCfg.egress_policy).toMatchObject({
      allow_external_egress: false,
      admin_consent_acknowledged: false,
      allowed_domains: [],
      disable_external_embeddings: false,
      opted_out_teamspace_ids: [],
    });

    // 2) Encrypt provider API key via unified CryptoKeyring (AES-256-GCM, purpose: 'rag-provider-key')
    const key1 = crypto.randomBytes(32);
    const key2 = crypto.randomBytes(32);
    const keyringV1 = createCryptoKeyring({
      authSecret: 'ms19-test-auth-secret-32-bytes-minimum-value',
      encryptionKeys: { k1: key1 },
      activeKid: 'k1',
    });
    const rawSecret = 'sk-yesson-rag-test-api-key-9876543210';
    const enc = encryptRagProviderApiKey(keyringV1, rawSecret);
    expect(enc.kid).toBe('k1');
    expect(enc.prefix).toBe(extractRagApiKeyPrefix(rawSecret));
    expect(enc.encrypted.startsWith('k1:v1:')).toBe(true);
    expect(enc.encrypted).not.toContain(rawSecret);

    await db
      .updateTable('rag_provider_config')
      .set({
        embedding_api_key_encrypted: enc.encrypted,
        embedding_api_key_kid: enc.kid,
        embedding_api_key_prefix: enc.prefix,
        updated_at: new Date(),
      })
      .where('id', '=', cfgId)
      .where('workspace_id', '=', wsId)
      .execute();

    const storedCfg = await db
      .selectFrom('rag_provider_config')
      .selectAll()
      .where('workspace_id', '=', wsId)
      .executeTakeFirstOrThrow();

    expect(storedCfg.embedding_api_key_encrypted).toBe(enc.encrypted);
    expect(decryptRagProviderApiKey(keyringV1, storedCfg.embedding_api_key_encrypted!)).toBe(
      rawSecret,
    );
    // Domain-separation check: decrypting with another purpose must fail auth tag verification
    expect(() => keyringV1.decrypt(storedCfg.embedding_api_key_encrypted!, 'sso-secret')).toThrow();

    // Key rotation k1 -> k2
    const keyringV2 = createCryptoKeyring({
      authSecret: 'ms19-test-auth-secret-32-bytes-minimum-value',
      encryptionKeys: { k1: key1, k2: key2 },
      activeKid: 'k2',
    });
    const rotated = rotateRagProviderApiKey(keyringV2, storedCfg.embedding_api_key_encrypted!);
    expect(rotated.rotated).toBe(true);
    expect(rotated.kid).toBe('k2');
    expect(decryptRagProviderApiKey(keyringV2, rotated.encrypted)).toBe(rawSecret);

    // 3) Insert rag_chunk row with required citation columns and verify round-trip
    const chunkId = createUuidV7();
    const content = 'Mandatory ACL pre-filtering prevents unauthorized chunks from entering top-k.';
    const contentHash = crypto.createHash('sha256').update(content).digest('hex');

    const insertedChunk = await db
      .insertInto('rag_chunk')
      .values({
        id: chunkId,
        workspace_id: wsId,
        page_id: pageId,
        start_block_uuid: startBlockId,
        end_block_uuid: endBlockId,
        heading_path: JSON.stringify(['ADR-0012', 'ACL Boundary']),
        chunk_index: 0,
        content,
        content_hash: contentHash,
        token_estimate: 14,
        embedding_model: null,
        embedding_dimensions: null,
        embedding: null,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    expect(insertedChunk.workspace_id).toBe(wsId);
    expect(insertedChunk.page_id).toBe(pageId);
    expect(insertedChunk.start_block_uuid).toBe(startBlockId);
    expect(insertedChunk.end_block_uuid).toBe(endBlockId);
    expect(insertedChunk.heading_path).toEqual(['ADR-0012', 'ACL Boundary']);
    expect(insertedChunk.content_hash).toBe(contentHash);
    expect(insertedChunk.token_estimate).toBe(14);

    // 4) Insert rag_backfill_job row and verify default state & telemetry
    const jobId = createUuidV7();
    const insertedJob = await db
      .insertInto('rag_backfill_job')
      .values({
        id: jobId,
        workspace_id: wsId,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    expect(insertedJob.status).toBe('pending');
    expect(insertedJob.trigger).toBe('manual');
    expect(insertedJob.rate_limit_rpm).toBe(60);
    expect(insertedJob.cursor_state).toEqual({
      last_page_id: null,
      last_updated_at: null,
      batch_number: 0,
    });
    expect(insertedJob.telemetry).toMatchObject({
      pages_total: 0,
      pages_processed: 0,
      chunks_embedded: 0,
    });

    // 5) Cascade deletion check: deleting page deletes its rag_chunk rows immediately
    await db
      .deleteFrom('block')
      .where('id', '=', pageId)
      .where('workspace_id', '=', wsId)
      .execute();
    const remainingChunks = await db
      .selectFrom('rag_chunk')
      .select('id')
      .where('workspace_id', '=', wsId)
      .execute();
    expect(remainingChunks).toEqual([]);
  });
});
