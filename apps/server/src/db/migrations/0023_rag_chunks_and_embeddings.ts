import { type Kysely, sql } from 'kysely';

/**
 * Migration 0023 — Mandatory-ACL RAG Chunks, Embeddings, Provider Config & Backfill Jobs (MS-19 Part 1 / P-M19-01)
 *
 * NOTE: Migrations `0021_audit_hash_chain_and_key_metadata.ts` (MS-15) and
 * `0022_search_scale_indexes.ts` (MS-18) already occupy slots 0021–0022.
 *
 * 1. Attempts to enable the optional `pgvector` extension (`vector`) only when
 *    available on the host PostgreSQL instance, degrading cleanly to lexical-only
 *    (`real[]` placeholder column) when `pgvector` is not installed.
 * 2. Adds three strictly tenant-scoped (`workspace_id uuid NOT NULL`) tables
 *    passing `ISS-01` / `R2`:
 *    - `rag_chunk`: block/heading-aware incremental document chunks with optional
 *      `vector` (or fallback `real[]`) embedding column and `content_hash` diffing.
 *    - `rag_provider_config`: per-workspace RAG configuration defaulting strictly
 *      to `enabled = false` & `embedding_mode = 'disabled'` (`ADR-0012`), storing
 *      AES-256-GCM keyring-encrypted API keys (`crypto-keyring.ts`, `*_kid`).
 *    - `rag_backfill_job`: crash-resumable, rate-throttled backfill job state & telemetry.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // 1. Optional pgvector extension — never fail migration on standard Postgres images
  await sql`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
        CREATE EXTENSION IF NOT EXISTS vector;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege OR undefined_file OR feature_not_supported THEN
        NULL;
    END
    $$
  `.execute(db);

  const extCheck = await sql<{ installed: boolean }>`
    SELECT EXISTS (
      SELECT 1 FROM pg_extension WHERE extname = 'vector'
    ) AS installed
  `.execute(db);
  const hasPgVector = Boolean(extCheck.rows[0]?.installed);

  // 2. rag_chunk (workspace_id uuid NOT NULL — R2 / ISS-01)
  const embeddingColumnSql = hasPgVector ? sql.raw('vector') : sql.raw('real[]');

  await sql`
    CREATE TABLE IF NOT EXISTS rag_chunk (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      page_id uuid NOT NULL REFERENCES block(id) ON DELETE CASCADE,
      start_block_uuid uuid NOT NULL,
      end_block_uuid uuid NOT NULL,
      heading_path jsonb NOT NULL DEFAULT '[]'::jsonb,
      chunk_index integer NOT NULL DEFAULT 0 CHECK (chunk_index >= 0),
      content text NOT NULL,
      content_hash text NOT NULL,
      token_estimate integer NOT NULL DEFAULT 0 CHECK (token_estimate >= 0),
      embedding_model text,
      embedding_dimensions integer CHECK (
        embedding_dimensions IS NULL OR (embedding_dimensions > 0 AND embedding_dimensions <= 8192)
      ),
      embedding ${embeddingColumnSql},
      embedded_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_rag_chunk_ws_page_idx
    ON rag_chunk (workspace_id, page_id, chunk_index)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_rag_chunk_ws_page_hash
    ON rag_chunk (workspace_id, page_id, content_hash)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_rag_chunk_ws_model_dims
    ON rag_chunk (workspace_id, embedding_model, embedding_dimensions)
    WHERE embedding IS NOT NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_rag_chunk_page_id
    ON rag_chunk (page_id)
  `.execute(db);

  // When pgvector is installed, create partial expression HNSW cosine indexes for
  // standard embedding dimensions (wrapped safely for pgvector version compatibility).
  if (hasPgVector) {
    for (const dims of [384, 768, 1024, 1536, 3072]) {
      const idxName = `idx_rag_chunk_embedding_hnsw_${dims}`;
      await sql
        .raw(
          `
        DO $$
        BEGIN
          CREATE INDEX IF NOT EXISTS ${idxName}
          ON rag_chunk USING hnsw ((embedding::vector(${dims})) vector_cosine_ops)
          WHERE embedding IS NOT NULL AND embedding_dimensions = ${dims};
        EXCEPTION
          WHEN OTHERS THEN
            NULL;
        END
        $$
      `,
        )
        .execute(db);
    }
  }

  // 3. rag_provider_config (workspace_id uuid NOT NULL, enabled DEFAULT false — ADR-0012 / ISS-01)
  await sql`
    CREATE TABLE IF NOT EXISTS rag_provider_config (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL UNIQUE REFERENCES workspace(id) ON DELETE CASCADE,
      enabled boolean NOT NULL DEFAULT false,
      vector_store_kind text NOT NULL DEFAULT 'pgvector'
        CHECK (vector_store_kind IN ('pgvector', 'qdrant')),
      vector_store_url text,
      vector_store_collection text,
      vector_store_api_key_encrypted text,
      vector_store_api_key_kid text,
      vector_store_api_key_prefix text,
      embedding_mode text NOT NULL DEFAULT 'disabled'
        CHECK (embedding_mode IN ('disabled', 'local_openai_compatible', 'byo_external')),
      embedding_base_url text,
      embedding_model text,
      embedding_dimensions integer CHECK (
        embedding_dimensions IS NULL OR (embedding_dimensions > 0 AND embedding_dimensions <= 8192)
      ),
      embedding_api_key_encrypted text,
      embedding_api_key_kid text,
      embedding_api_key_prefix text,
      rerank_mode text NOT NULL DEFAULT 'disabled'
        CHECK (rerank_mode IN ('disabled', 'local_openai_compatible', 'byo_external')),
      rerank_base_url text,
      rerank_model text,
      rerank_api_key_encrypted text,
      rerank_api_key_kid text,
      rerank_api_key_prefix text,
      egress_policy jsonb NOT NULL DEFAULT '{"allow_external_egress":false,"admin_consent_acknowledged":false,"allowed_domains":[],"disable_external_embeddings":false,"opted_out_teamspace_ids":[]}'::jsonb,
      updated_by uuid REFERENCES "user"(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_rag_provider_config_enabled
    ON rag_provider_config (workspace_id)
    WHERE enabled = true
  `.execute(db);

  // 4. rag_backfill_job (workspace_id uuid NOT NULL — R2 / ISS-01)
  await sql`
    CREATE TABLE IF NOT EXISTS rag_backfill_job (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'running', 'paused', 'completed', 'failed', 'cancelled')),
      trigger text NOT NULL DEFAULT 'manual'
        CHECK (trigger IN ('manual', 'provider_change', 'dimension_change', 'reindex_workspace')),
      embedding_model text,
      embedding_dimensions integer CHECK (
        embedding_dimensions IS NULL OR (embedding_dimensions > 0 AND embedding_dimensions <= 8192)
      ),
      rate_limit_rpm integer NOT NULL DEFAULT 60
        CHECK (rate_limit_rpm >= 1 AND rate_limit_rpm <= 10000),
      cursor_state jsonb NOT NULL DEFAULT '{"last_page_id":null,"last_updated_at":null,"batch_number":0}'::jsonb,
      telemetry jsonb NOT NULL DEFAULT '{"pages_total":0,"pages_processed":0,"pages_skipped_egress_opt_out":0,"chunks_created":0,"chunks_reused_unchanged":0,"chunks_deleted":0,"chunks_embedded":0,"tokens_embedded":0,"estimated_cost_usd":0}'::jsonb,
      error_message text,
      created_by uuid REFERENCES "user"(id) ON DELETE SET NULL,
      started_at timestamptz,
      paused_at timestamptz,
      completed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_rag_backfill_job_ws_created
    ON rag_backfill_job (workspace_id, created_at DESC)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_rag_backfill_job_ws_active
    ON rag_backfill_job (workspace_id, status)
    WHERE status IN ('pending', 'running', 'paused')
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_rag_backfill_job_ws_active`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_rag_backfill_job_ws_created`.execute(db);
  await sql`DROP TABLE IF EXISTS rag_backfill_job`.execute(db);

  await sql`DROP INDEX IF EXISTS idx_rag_provider_config_enabled`.execute(db);
  await sql`DROP TABLE IF EXISTS rag_provider_config`.execute(db);

  for (const dims of [384, 768, 1024, 1536, 3072]) {
    await sql`DROP INDEX IF EXISTS ${sql.raw(`idx_rag_chunk_embedding_hnsw_${dims}`)}`.execute(db);
  }
  await sql`DROP INDEX IF EXISTS idx_rag_chunk_page_id`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_rag_chunk_ws_model_dims`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_rag_chunk_ws_page_hash`.execute(db);
  await sql`DROP INDEX IF EXISTS uq_rag_chunk_ws_page_idx`.execute(db);
  await sql`DROP TABLE IF EXISTS rag_chunk`.execute(db);
}
