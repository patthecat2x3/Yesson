import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { GraphEdgeSchema, GraphNodeSchema } from './graph.js';
import {
  RagChunkCitationSchema,
  RagMatchSourceSchema,
  RagRetrievalFilterSchema,
  RagRetrievalModeSchema,
  RagVectorStoreKindSchema,
} from './rag.js';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

// ---------------------------------------------------------------------------
// Public OpenAPI 3.1 Retrieval Endpoints (`/v1/retrieval/*`) (MS-20 Part 1)
// Bot-ACL-enforced progressive retrieval for external AI clients (MCP / OpenAPI
// Actions / Local CLI). Strictly zero embedded AI UI per R1.
// ---------------------------------------------------------------------------

export const RetrievalProvenanceEnvelopeSchema = z
  .object({
    trust_level: z.literal('untrusted_workspace_data'),
    untrusted_content: z.literal(true),
    acl_enforced: z.literal(true),
    workspace_id: uuidV7Schema,
  })
  .openapi('RetrievalProvenanceEnvelope');

export type RetrievalProvenanceEnvelope = z.infer<typeof RetrievalProvenanceEnvelopeSchema>;

export const McpUntrustedDataProvenanceSchema = z
  .object({
    workspace_id: uuidV7Schema,
    page_id: uuidV7Schema.nullable(),
    block_uuid: uuidV7Schema.nullable(),
    url: z.string().nullable(),
    updated_at: z.string().datetime().nullable(),
  })
  .openapi('McpUntrustedDataProvenance');

export type McpUntrustedDataProvenance = z.infer<typeof McpUntrustedDataProvenanceSchema>;

export const McpUntrustedDataEnvelopeSchema = z
  .object({
    trust_level: z.literal('untrusted_workspace_data'),
    provenance: McpUntrustedDataProvenanceSchema,
    truncated: z.boolean(),
    content: z.unknown(),
  })
  .openapi('McpUntrustedDataEnvelope');

export type McpUntrustedDataEnvelope = z.infer<typeof McpUntrustedDataEnvelopeSchema>;

// ---------------------------------------------------------------------------
// 1. POST /v1/retrieval/search (Hybrid / Lexical / Semantic Search)
// ---------------------------------------------------------------------------

export const RetrievalSearchRequestSchema = z
  .object({
    query: z.string().trim().min(1).max(2000),
    mode: RagRetrievalModeSchema.optional().default('hybrid'),
    top_k: z.number().int().min(1).max(50).optional().default(10),
    max_tokens: z.number().int().min(100).max(32_000).optional().default(4_000),
    rrf_k: z.number().int().min(1).max(1000).optional().default(60),
    use_rerank: z.boolean().optional().default(true),
    filters: RagRetrievalFilterSchema.optional(),
  })
  .openapi('RetrievalSearchRequest');

export type RetrievalSearchRequest = z.infer<typeof RetrievalSearchRequestSchema>;
export type RetrievalSearchRequestInput = z.input<typeof RetrievalSearchRequestSchema>;

export const RetrievalCitedChunkSchema = RagChunkCitationSchema.extend({
  url: z.string().min(1).max(2048),
}).openapi('RetrievalCitedChunk');

export type RetrievalCitedChunk = z.infer<typeof RetrievalCitedChunkSchema>;

export const RetrievalSearchHitSchema = z
  .object({
    citation: RetrievalCitedChunkSchema,
    score: z.number(),
    lexical_rank: z.number().int().positive().nullable().default(null),
    lexical_score: z.number().nullable().default(null),
    semantic_rank: z.number().int().positive().nullable().default(null),
    semantic_score: z.number().nullable().default(null),
    rerank_score: z.number().nullable().default(null),
    match_sources: z.array(RagMatchSourceSchema).min(1).max(3),
  })
  .openapi('RetrievalSearchHit');

export type RetrievalSearchHit = z.infer<typeof RetrievalSearchHitSchema>;

export const RetrievalSearchResponseSchema = z
  .object({
    object: z.literal('retrieval_search_result'),
    query: z.string(),
    mode_requested: RagRetrievalModeSchema,
    mode_executed: RagRetrievalModeSchema,
    degraded_to_lexical: z.boolean(),
    degradation_reason: z.string().nullable(),
    vector_store: z.union([RagVectorStoreKindSchema, z.literal('none')]),
    reranked: z.boolean(),
    total_tokens_estimate: z.number().int().nonnegative(),
    truncated: z.boolean(),
    results: z.array(RetrievalSearchHitSchema),
    provenance: RetrievalProvenanceEnvelopeSchema,
    request_id: z.string(),
  })
  .openapi('RetrievalSearchResponse');

export type RetrievalSearchResponse = z.infer<typeof RetrievalSearchResponseSchema>;

// ---------------------------------------------------------------------------
// 2. GET /v1/retrieval/pages/{id}/outline
// ---------------------------------------------------------------------------

export const RetrievalOutlineHeadingSchema = z
  .object({
    block_id: uuidV7Schema,
    level: z.number().int().min(1).max(6),
    text: z.string(),
    heading_path: z.array(z.string()),
    block_count: z.number().int().nonnegative(),
    estimated_tokens: z.number().int().nonnegative(),
    url: z.string(),
    deep_link_uri: z.string(),
  })
  .openapi('RetrievalOutlineHeading');

export type RetrievalOutlineHeading = z.infer<typeof RetrievalOutlineHeadingSchema>;

export const RetrievalOutlineChildPageSchema = z
  .object({
    id: uuidV7Schema,
    title: z.string(),
    type: z.enum(['page', 'database', 'row']),
    url: z.string(),
    deep_link_uri: z.string(),
  })
  .openapi('RetrievalOutlineChildPage');

export type RetrievalOutlineChildPage = z.infer<typeof RetrievalOutlineChildPageSchema>;

export const RetrievalPageOutlineResponseSchema = z
  .object({
    object: z.literal('retrieval_page_outline'),
    page_id: uuidV7Schema,
    title: z.string(),
    type: z.enum(['page', 'database', 'row']),
    parent_id: uuidV7Schema.nullable(),
    teamspace_id: uuidV7Schema.nullable(),
    url: z.string(),
    deep_link_uri: z.string(),
    updated_at: z.string().datetime(),
    properties: z.record(z.string(), z.unknown()).optional(),
    headings: z.array(RetrievalOutlineHeadingSchema),
    child_pages: z.array(RetrievalOutlineChildPageSchema),
    block_count: z.number().int().nonnegative(),
    estimated_tokens: z.number().int().nonnegative(),
    truncated: z.boolean(),
    provenance: RetrievalProvenanceEnvelopeSchema,
    request_id: z.string(),
  })
  .openapi('RetrievalPageOutlineResponse');

export type RetrievalPageOutlineResponse = z.infer<typeof RetrievalPageOutlineResponseSchema>;

// ---------------------------------------------------------------------------
// 3. GET /v1/retrieval/blocks/{id}/window
// ---------------------------------------------------------------------------

export const RetrievalWindowBlockRelationSchema = z
  .enum(['parent', 'before', 'target', 'after', 'child'])
  .openapi('RetrievalWindowBlockRelation');

export type RetrievalWindowBlockRelation = z.infer<typeof RetrievalWindowBlockRelationSchema>;

export const RetrievalWindowBlockSchema = z
  .object({
    block_id: uuidV7Schema,
    block_type: z.string(),
    position: z.number().int().nonnegative(),
    relation: RetrievalWindowBlockRelationSchema,
    heading_path: z.array(z.string()),
    text: z.string(),
    token_estimate: z.number().int().nonnegative(),
    url: z.string(),
    deep_link_uri: z.string(),
  })
  .openapi('RetrievalWindowBlock');

export type RetrievalWindowBlock = z.infer<typeof RetrievalWindowBlockSchema>;

export const RetrievalBlockWindowResponseSchema = z
  .object({
    object: z.literal('retrieval_block_window'),
    page_id: uuidV7Schema,
    page_title: z.string(),
    target_block_id: uuidV7Schema,
    heading_path: z.array(z.string()),
    blocks: z.array(RetrievalWindowBlockSchema),
    has_more_before: z.boolean(),
    has_more_after: z.boolean(),
    truncated: z.boolean(),
    total_tokens_estimate: z.number().int().nonnegative(),
    updated_at: z.string().datetime().optional(),
    provenance: RetrievalProvenanceEnvelopeSchema,
    request_id: z.string(),
  })
  .openapi('RetrievalBlockWindowResponse');

export type RetrievalBlockWindowResponse = z.infer<typeof RetrievalBlockWindowResponseSchema>;

// ---------------------------------------------------------------------------
// 4. GET /v1/retrieval/graph
// ---------------------------------------------------------------------------

export const RetrievalGraphNodeSchema = GraphNodeSchema.extend({
  url: z.string(),
  deep_link_uri: z.string(),
}).openapi('RetrievalGraphNode');

export type RetrievalGraphNode = z.infer<typeof RetrievalGraphNodeSchema>;

export const RetrievalGraphBacklinkSchema = z
  .object({
    source_page_id: uuidV7Schema,
    source_title: z.string(),
    kind: z.string(),
    snippet: z.string(),
    url: z.string(),
    deep_link_uri: z.string(),
    updated_at: z.string().datetime(),
  })
  .openapi('RetrievalGraphBacklink');

export type RetrievalGraphBacklink = z.infer<typeof RetrievalGraphBacklinkSchema>;

export const RetrievalGraphResponseSchema = z
  .object({
    object: z.literal('retrieval_graph'),
    seed_page_ids: z.array(uuidV7Schema),
    depth: z.number().int().min(1).max(3),
    direction: z.enum(['both', 'incoming', 'outgoing']),
    nodes: z.array(RetrievalGraphNodeSchema),
    edges: z.array(GraphEdgeSchema),
    backlinks: z.array(RetrievalGraphBacklinkSchema),
    truncated: z.boolean(),
    provenance: RetrievalProvenanceEnvelopeSchema,
    request_id: z.string(),
  })
  .openapi('RetrievalGraphResponse');

export type RetrievalGraphResponse = z.infer<typeof RetrievalGraphResponseSchema>;

// ---------------------------------------------------------------------------
// RFC 8414 OAuth 2.1 Authorization Server Discovery Metadata
// ---------------------------------------------------------------------------

export const OAuthAuthorizationServerMetadataSchema = z
  .object({
    issuer: z.string().url(),
    authorization_endpoint: z.string().url(),
    token_endpoint: z.string().url(),
    revocation_endpoint: z.string().url(),
    response_types_supported: z.array(z.string()),
    grant_types_supported: z.array(z.string()),
    code_challenge_methods_supported: z.array(z.string()),
    token_endpoint_auth_methods_supported: z.array(z.string()),
    scopes_supported: z.array(z.string()),
    default_read_only_scopes: z.array(z.string()).optional(),
  })
  .openapi('OAuthAuthorizationServerMetadata');

export type OAuthAuthorizationServerMetadata = z.infer<
  typeof OAuthAuthorizationServerMetadataSchema
>;
