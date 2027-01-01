import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { SearchBlockTypeSchema } from './search.js';
import { DOMAIN_REGEX } from './security.js';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

// ---------------------------------------------------------------------------
// Core RAG Enums & Egress Policy (ADR-0012 / ISS-03 / ISS-07)
// Pure server-side retrieval infrastructure for external AI clients —
// zero embedded AI writer, chat, or Q&A UI (R1).
// ---------------------------------------------------------------------------

export const RagVectorStoreKindSchema = z
  .enum(['pgvector', 'qdrant'])
  .openapi('RagVectorStoreKind');

export type RagVectorStoreKind = z.infer<typeof RagVectorStoreKindSchema>;

export const RagEmbeddingProviderModeSchema = z
  .enum(['disabled', 'local_openai_compatible', 'byo_external'])
  .openapi('RagEmbeddingProviderMode');

export type RagEmbeddingProviderMode = z.infer<typeof RagEmbeddingProviderModeSchema>;

export const RagRerankProviderModeSchema = z
  .enum(['disabled', 'local_openai_compatible', 'byo_external'])
  .openapi('RagRerankProviderMode');

export type RagRerankProviderMode = z.infer<typeof RagRerankProviderModeSchema>;

export const RagRetrievalModeSchema = z
  .enum(['hybrid', 'lexical_only', 'semantic_only'])
  .openapi('RagRetrievalMode');

export type RagRetrievalMode = z.infer<typeof RagRetrievalModeSchema>;

export const RagMatchSourceSchema = z
  .enum(['lexical', 'semantic', 'rerank'])
  .openapi('RagMatchSource');

export type RagMatchSource = z.infer<typeof RagMatchSourceSchema>;

export const RagBackfillJobStatusSchema = z
  .enum(['pending', 'running', 'paused', 'completed', 'failed', 'cancelled'])
  .openapi('RagBackfillJobStatus');

export type RagBackfillJobStatus = z.infer<typeof RagBackfillJobStatusSchema>;

export const RagBackfillTriggerSchema = z
  .enum(['manual', 'provider_change', 'dimension_change', 'reindex_workspace'])
  .openapi('RagBackfillTrigger');

export type RagBackfillTrigger = z.infer<typeof RagBackfillTriggerSchema>;

const RagAllowedDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(253)
  .refine(
    (val) => {
      const normalized = val.startsWith('*.') ? val.slice(2) : val;
      return DOMAIN_REGEX.test(normalized);
    },
    { message: 'Must be a valid domain or wildcard domain (e.g. api.openai.com or *.acme.com)' },
  );

const RagEndpointUrlSchema = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((val) => val.startsWith('http://') || val.startsWith('https://'), {
    message: 'Endpoint URL must use http:// or https://',
  });

export const RagEgressPolicySchema = z
  .object({
    allow_external_egress: z.boolean().default(false),
    admin_consent_acknowledged: z.boolean().default(false),
    allowed_domains: z.array(RagAllowedDomainSchema).max(64).default([]),
    disable_external_embeddings: z.boolean().default(false),
    opted_out_teamspace_ids: z.array(uuidV7Schema).max(500).default([]),
  })
  .openapi('RagEgressPolicy');

export type RagEgressPolicy = z.infer<typeof RagEgressPolicySchema>;
export type RagEgressPolicyInput = z.input<typeof RagEgressPolicySchema>;

export const DEFAULT_RAG_EGRESS_POLICY: RagEgressPolicy = {
  allow_external_egress: false,
  admin_consent_acknowledged: false,
  allowed_domains: [],
  disable_external_embeddings: false,
  opted_out_teamspace_ids: [],
};

// ---------------------------------------------------------------------------
// RAG Provider Configuration (Default-OFF, Redacted Read Model)
// ---------------------------------------------------------------------------

export const RagProviderConfigSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    enabled: z.boolean().default(false),
    vector_store_kind: RagVectorStoreKindSchema.default('pgvector'),
    vector_store_url: RagEndpointUrlSchema.nullable().default(null),
    vector_store_collection: z.string().trim().min(1).max(128).nullable().default(null),
    vector_store_has_api_key: z.boolean().default(false),
    vector_store_api_key_prefix: z.string().max(32).nullable().default(null),
    embedding_mode: RagEmbeddingProviderModeSchema.default('disabled'),
    embedding_base_url: RagEndpointUrlSchema.nullable().default(null),
    embedding_model: z.string().trim().min(1).max(200).nullable().default(null),
    embedding_dimensions: z.number().int().min(1).max(8192).nullable().default(null),
    embedding_has_api_key: z.boolean().default(false),
    embedding_api_key_prefix: z.string().max(32).nullable().default(null),
    rerank_mode: RagRerankProviderModeSchema.default('disabled'),
    rerank_base_url: RagEndpointUrlSchema.nullable().default(null),
    rerank_model: z.string().trim().min(1).max(200).nullable().default(null),
    rerank_has_api_key: z.boolean().default(false),
    rerank_api_key_prefix: z.string().max(32).nullable().default(null),
    egress_policy: RagEgressPolicySchema.default(DEFAULT_RAG_EGRESS_POLICY),
    pgvector_available: z.boolean().default(false),
    updated_by: uuidV7Schema.nullable().default(null),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('RagProviderConfig');

export type RagProviderConfig = z.infer<typeof RagProviderConfigSchema>;

export const UpdateRagProviderConfigRequestSchema = z
  .object({
    enabled: z.boolean().optional(),
    vector_store_kind: RagVectorStoreKindSchema.optional(),
    vector_store_url: RagEndpointUrlSchema.nullable().optional(),
    vector_store_collection: z.string().trim().min(1).max(128).nullable().optional(),
    vector_store_api_key: z.string().min(1).max(4096).nullable().optional(),
    embedding_mode: RagEmbeddingProviderModeSchema.optional(),
    embedding_base_url: RagEndpointUrlSchema.nullable().optional(),
    embedding_model: z.string().trim().min(1).max(200).nullable().optional(),
    embedding_dimensions: z.number().int().min(1).max(8192).nullable().optional(),
    embedding_api_key: z.string().min(1).max(4096).nullable().optional(),
    rerank_mode: RagRerankProviderModeSchema.optional(),
    rerank_base_url: RagEndpointUrlSchema.nullable().optional(),
    rerank_model: z.string().trim().min(1).max(200).nullable().optional(),
    rerank_api_key: z.string().min(1).max(4096).nullable().optional(),
    egress_policy: RagEgressPolicySchema.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.enabled === true && val.embedding_mode === 'disabled') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['embedding_mode'],
        message: 'Cannot enable RAG embeddings while embedding_mode is "disabled".',
      });
    }

    if (val.vector_store_kind === 'qdrant' && !val.vector_store_url) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['vector_store_url'],
        message: 'vector_store_url is required when vector_store_kind is "qdrant".',
      });
    }

    const usesExternalEmbedding = val.embedding_mode === 'byo_external';
    const usesExternalRerank = val.rerank_mode === 'byo_external';
    if (usesExternalEmbedding || usesExternalRerank) {
      const egress = val.egress_policy;
      if (!egress?.allow_external_egress || !egress?.admin_consent_acknowledged) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['egress_policy'],
          message:
            'BYO external providers require explicit egress_policy.allow_external_egress and admin_consent_acknowledged.',
        });
      }
      if (!egress?.allowed_domains || egress.allowed_domains.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['egress_policy', 'allowed_domains'],
          message:
            'BYO external providers require at least one domain in egress_policy.allowed_domains.',
        });
      }
      if (usesExternalEmbedding && egress?.disable_external_embeddings) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['egress_policy', 'disable_external_embeddings'],
          message:
            'Cannot configure byo_external embeddings while egress_policy.disable_external_embeddings is true.',
        });
      }
    }
  })
  .openapi('UpdateRagProviderConfigRequest');

export type UpdateRagProviderConfigRequest = z.infer<typeof UpdateRagProviderConfigRequestSchema>;
export type UpdateRagProviderConfigRequestInput = z.input<
  typeof UpdateRagProviderConfigRequestSchema
>;

// ---------------------------------------------------------------------------
// Chunk Citations & Hybrid Retrieval Request / Response Schemas
// ---------------------------------------------------------------------------

export const RagChunkCitationSchema = z
  .object({
    chunk_id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    page_id: uuidV7Schema,
    page_title: z.string(),
    teamspace_id: uuidV7Schema.nullable().default(null),
    start_block_uuid: uuidV7Schema,
    end_block_uuid: uuidV7Schema,
    heading_path: z.array(z.string().max(500)).max(32).default([]),
    chunk_index: z.number().int().nonnegative(),
    content: z.string(),
    content_hash: z.string().regex(/^[0-9a-f]{64}$/i, 'content_hash must be a 64-char SHA-256 hex'),
    token_estimate: z.number().int().nonnegative(),
    deep_link_uri: z.string().min(1).max(512),
    updated_at: z.string().datetime(),
  })
  .openapi('RagChunkCitation');

export type RagChunkCitation = z.infer<typeof RagChunkCitationSchema>;

export const RagScoredChunkSchema = z
  .object({
    citation: RagChunkCitationSchema,
    score: z.number(),
    lexical_rank: z.number().int().positive().nullable().default(null),
    lexical_score: z.number().nullable().default(null),
    semantic_rank: z.number().int().positive().nullable().default(null),
    semantic_score: z.number().nullable().default(null),
    rerank_score: z.number().nullable().default(null),
    match_sources: z.array(RagMatchSourceSchema).min(1).max(3),
  })
  .openapi('RagScoredChunk');

export type RagScoredChunk = z.infer<typeof RagScoredChunkSchema>;

export const RagRetrievalFilterSchema = z
  .object({
    page_ids: z.array(uuidV7Schema).max(100).optional(),
    in_page_id: uuidV7Schema.nullable().optional(),
    teamspace_id: uuidV7Schema.nullable().optional(),
    created_by: uuidV7Schema.nullable().optional(),
    date_from: z.string().datetime().nullable().optional(),
    date_to: z.string().datetime().nullable().optional(),
    block_types: z.array(SearchBlockTypeSchema).max(10).optional(),
  })
  .openapi('RagRetrievalFilter');

export type RagRetrievalFilter = z.infer<typeof RagRetrievalFilterSchema>;

export const RagRetrieveRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    query: z.string().trim().min(1).max(2000),
    mode: RagRetrievalModeSchema.optional().default('hybrid'),
    top_k: z.number().int().min(1).max(50).optional().default(10),
    max_tokens: z.number().int().min(100).max(32_000).optional().default(4_000),
    rrf_k: z.number().int().min(1).max(1000).optional().default(60),
    use_rerank: z.boolean().optional().default(true),
    filters: RagRetrievalFilterSchema.optional(),
  })
  .openapi('RagRetrieveRequest');

export type RagRetrieveRequest = z.infer<typeof RagRetrieveRequestSchema>;
export type RagRetrieveRequestInput = z.input<typeof RagRetrieveRequestSchema>;

export const RagRetrievalProvenanceSchema = z
  .object({
    untrusted_content: z.literal(true),
    acl_enforced: z.literal(true),
    workspace_id: uuidV7Schema,
  })
  .openapi('RagRetrievalProvenance');

export type RagRetrievalProvenance = z.infer<typeof RagRetrievalProvenanceSchema>;

export const RagRetrieveResponseSchema = z
  .object({
    query: z.string(),
    mode_requested: RagRetrievalModeSchema,
    mode_executed: RagRetrievalModeSchema,
    degraded_to_lexical: z.boolean().default(false),
    degradation_reason: z.string().nullable().default(null),
    vector_store: z.union([RagVectorStoreKindSchema, z.literal('none')]),
    reranked: z.boolean().default(false),
    total_tokens_estimate: z.number().int().nonnegative(),
    truncated: z.boolean().optional(),
    results: z.array(RagScoredChunkSchema),
    provenance: RagRetrievalProvenanceSchema,
  })
  .openapi('RagRetrieveResponse');

export type RagRetrieveResponse = z.infer<typeof RagRetrieveResponseSchema>;
export type RagRetrieveResponseInput = z.input<typeof RagRetrieveResponseSchema>;

// ---------------------------------------------------------------------------
// Crash-Resumable Backfill Job Schemas
// ---------------------------------------------------------------------------

export const RagBackfillCursorSchema = z
  .object({
    last_page_id: uuidV7Schema.nullable().default(null),
    last_updated_at: z.string().datetime().nullable().default(null),
    batch_number: z.number().int().nonnegative().default(0),
  })
  .openapi('RagBackfillCursor');

export type RagBackfillCursor = z.infer<typeof RagBackfillCursorSchema>;

export const RagBackfillTelemetrySchema = z
  .object({
    pages_total: z.number().int().nonnegative().default(0),
    pages_processed: z.number().int().nonnegative().default(0),
    pages_skipped_egress_opt_out: z.number().int().nonnegative().default(0),
    chunks_created: z.number().int().nonnegative().default(0),
    chunks_reused_unchanged: z.number().int().nonnegative().default(0),
    chunks_deleted: z.number().int().nonnegative().default(0),
    chunks_embedded: z.number().int().nonnegative().default(0),
    tokens_embedded: z.number().int().nonnegative().default(0),
    estimated_cost_usd: z.number().nonnegative().default(0),
  })
  .openapi('RagBackfillTelemetry');

export type RagBackfillTelemetry = z.infer<typeof RagBackfillTelemetrySchema>;

export const RagBackfillJobSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    status: RagBackfillJobStatusSchema,
    trigger: RagBackfillTriggerSchema,
    embedding_model: z.string().nullable().default(null),
    embedding_dimensions: z.number().int().min(1).max(8192).nullable().default(null),
    rate_limit_rpm: z.number().int().min(1).max(10_000).default(60),
    cursor_state: RagBackfillCursorSchema,
    telemetry: RagBackfillTelemetrySchema,
    error_message: z.string().nullable().default(null),
    created_by: uuidV7Schema.nullable().default(null),
    started_at: z.string().datetime().nullable().default(null),
    paused_at: z.string().datetime().nullable().default(null),
    completed_at: z.string().datetime().nullable().default(null),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('RagBackfillJob');

export type RagBackfillJob = z.infer<typeof RagBackfillJobSchema>;

export const StartRagBackfillRequestSchema = z
  .object({
    trigger: RagBackfillTriggerSchema.optional().default('manual'),
    rate_limit_rpm: z.number().int().min(1).max(10_000).optional().default(60),
    force_reembed: z.boolean().optional().default(false),
  })
  .openapi('StartRagBackfillRequest');

export type StartRagBackfillRequest = z.infer<typeof StartRagBackfillRequestSchema>;

export const ControlRagBackfillRequestSchema = z
  .object({
    action: z.enum(['pause', 'resume', 'cancel']),
  })
  .openapi('ControlRagBackfillRequest');

export type ControlRagBackfillRequest = z.infer<typeof ControlRagBackfillRequestSchema>;

export const RagBackfillJobListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(RagBackfillJobSchema),
  })
  .openapi('RagBackfillJobListResponse');

export type RagBackfillJobListResponse = z.infer<typeof RagBackfillJobListResponseSchema>;

// ---------------------------------------------------------------------------
// RAG Chunk Inspector & Manual Editor Schemas (P-M23D-05)
// Workspace-admin inspection, manual chunk text editing, re-embedding & deletion.
// ---------------------------------------------------------------------------

export const RagChunkItemSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    page_id: uuidV7Schema,
    page_title: z.string(),
    start_block_uuid: uuidV7Schema,
    end_block_uuid: uuidV7Schema,
    heading_path: z.array(z.string().max(500)).max(32).default([]),
    chunk_index: z.number().int().nonnegative(),
    content: z.string(),
    content_hash: z.string().regex(/^[0-9a-f]{64}$/i, 'content_hash must be a 64-char SHA-256 hex'),
    token_estimate: z.number().int().nonnegative(),
    has_embedding: z.boolean(),
    embedding_model: z.string().nullable().default(null),
    embedding_dimensions: z.number().int().positive().nullable().default(null),
    embedded_at: z.string().datetime().nullable().default(null),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('RagChunkItem');

export type RagChunkItem = z.infer<typeof RagChunkItemSchema>;

export const RagChunkListQuerySchema = z
  .object({
    page_id: uuidV7Schema.optional(),
    q: z.string().trim().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(25),
    offset: z.coerce.number().int().min(0).max(100_000).optional().default(0),
  })
  .openapi('RagChunkListQuery');

export type RagChunkListQuery = z.infer<typeof RagChunkListQuerySchema>;

export const RagChunkListResponseSchema = z
  .object({
    object: z.literal('list'),
    total: z.number().int().nonnegative(),
    limit: z.number().int().min(1).max(100),
    offset: z.number().int().nonnegative(),
    has_more: z.boolean(),
    results: z.array(RagChunkItemSchema),
  })
  .openapi('RagChunkListResponse');

export type RagChunkListResponse = z.infer<typeof RagChunkListResponseSchema>;

export const RagChunkUpdateRequestSchema = z
  .object({
    content: z.string().trim().min(1).max(32_000),
    heading_path: z.array(z.string().trim().min(1).max(500)).max(32).optional(),
    reembed: z.boolean().optional().default(true),
  })
  .openapi('RagChunkUpdateRequest');

export type RagChunkUpdateRequest = z.infer<typeof RagChunkUpdateRequestSchema>;
export type RagChunkUpdateRequestInput = z.input<typeof RagChunkUpdateRequestSchema>;
