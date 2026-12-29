import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ControlRagBackfillRequestSchema,
  DEFAULT_RAG_EGRESS_POLICY,
  RagBackfillJobListResponseSchema,
  RagBackfillJobSchema,
  RagChunkCitationSchema,
  RagEgressPolicySchema,
  RagProviderConfigSchema,
  RagRetrieveRequestSchema,
  RagRetrieveResponseSchema,
  StartRagBackfillRequestSchema,
  UpdateRagProviderConfigRequestSchema,
  buildOpenApiDocument,
  createUuidV7,
} from './index.js';

describe('@yesson/contracts RAG infrastructure schemas (P-M19-01)', () => {
  it('enforces default-OFF provider configuration and zero-egress defaults (ADR-0012)', () => {
    const now = new Date().toISOString();
    const cfg = RagProviderConfigSchema.parse({
      id: createUuidV7(),
      workspace_id: createUuidV7(),
      created_at: now,
      updated_at: now,
    });

    expect(cfg.enabled).toBe(false);
    expect(cfg.vector_store_kind).toBe('pgvector');
    expect(cfg.embedding_mode).toBe('disabled');
    expect(cfg.rerank_mode).toBe('disabled');
    expect(cfg.pgvector_available).toBe(false);
    expect(cfg.embedding_has_api_key).toBe(false);
    expect(cfg.rerank_has_api_key).toBe(false);
    expect(cfg.vector_store_has_api_key).toBe(false);
    expect(cfg.egress_policy).toEqual(DEFAULT_RAG_EGRESS_POLICY);
    expect(RagEgressPolicySchema.parse({})).toEqual(DEFAULT_RAG_EGRESS_POLICY);
  });

  it('validates provider config updates and enforces strict BYO external egress guardrails', () => {
    // Rejects enabling RAG while embedding_mode is disabled
    expect(
      UpdateRagProviderConfigRequestSchema.safeParse({
        enabled: true,
        embedding_mode: 'disabled',
      }).success,
    ).toBe(false);

    // Rejects Qdrant without a URL
    expect(
      UpdateRagProviderConfigRequestSchema.safeParse({
        vector_store_kind: 'qdrant',
      }).success,
    ).toBe(false);

    // Accepts self-hosted local OpenAI-compatible provider without external egress consent
    const localOk = UpdateRagProviderConfigRequestSchema.parse({
      enabled: true,
      vector_store_kind: 'pgvector',
      embedding_mode: 'local_openai_compatible',
      embedding_base_url: 'http://127.0.0.1:11434/v1',
      embedding_model: 'nomic-embed-text',
      embedding_dimensions: 768,
    });
    expect(localOk.enabled).toBe(true);
    expect(localOk.embedding_mode).toBe('local_openai_compatible');

    // Rejects BYO external embedding without consent & domain allowlist
    expect(
      UpdateRagProviderConfigRequestSchema.safeParse({
        enabled: true,
        embedding_mode: 'byo_external',
        embedding_base_url: 'https://api.openai.com/v1',
        embedding_model: 'text-embedding-3-small',
        embedding_dimensions: 1536,
      }).success,
    ).toBe(false);

    // Rejects BYO external embedding when disable_external_embeddings is true
    expect(
      UpdateRagProviderConfigRequestSchema.safeParse({
        enabled: true,
        embedding_mode: 'byo_external',
        embedding_base_url: 'https://api.openai.com/v1',
        egress_policy: {
          allow_external_egress: true,
          admin_consent_acknowledged: true,
          allowed_domains: ['api.openai.com'],
          disable_external_embeddings: true,
          opted_out_teamspace_ids: [],
        },
      }).success,
    ).toBe(false);

    // Accepts BYO external embedding when consent, egress flag, and domain allowlist are set
    const teamspaceOptOutId = createUuidV7();
    const byoOk = UpdateRagProviderConfigRequestSchema.parse({
      enabled: true,
      embedding_mode: 'byo_external',
      embedding_base_url: 'https://api.openai.com/v1',
      embedding_model: 'text-embedding-3-small',
      embedding_dimensions: 1536,
      embedding_api_key: 'sk-test-placeholder-key',
      egress_policy: {
        allow_external_egress: true,
        admin_consent_acknowledged: true,
        allowed_domains: ['API.OPENAI.COM', '*.trusted.example'],
        disable_external_embeddings: false,
        opted_out_teamspace_ids: [teamspaceOptOutId],
      },
    });
    expect(byoOk.egress_policy?.allowed_domains).toEqual(['api.openai.com', '*.trusted.example']);
    expect(byoOk.egress_policy?.opted_out_teamspace_ids).toEqual([teamspaceOptOutId]);
  });

  it('validates chunk citations, hybrid retrieval request/response, and mandatory provenance envelope', () => {
    const wsId = createUuidV7();
    const pageId = createUuidV7();
    const startBlock = createUuidV7();
    const endBlock = createUuidV7();
    const chunkId = createUuidV7();
    const now = new Date().toISOString();
    const contentHash = crypto.createHash('sha256').update('chunk body').digest('hex');

    const req = RagRetrieveRequestSchema.parse({
      workspace_id: wsId,
      query: 'quarterly security audit checklist',
    });
    expect(req.mode).toBe('hybrid');
    expect(req.top_k).toBe(10);
    expect(req.max_tokens).toBe(4_000);
    expect(req.rrf_k).toBe(60);
    expect(req.use_rerank).toBe(true);

    const citation = RagChunkCitationSchema.parse({
      chunk_id: chunkId,
      workspace_id: wsId,
      page_id: pageId,
      page_title: 'Security Runbook',
      teamspace_id: null,
      start_block_uuid: startBlock,
      end_block_uuid: endBlock,
      heading_path: ['Security', 'Quarterly Audit'],
      chunk_index: 0,
      content: 'Verify zero-leak ACL matrix before release.',
      content_hash: contentHash,
      token_estimate: 12,
      deep_link_uri: `yesson://page/${pageId}#block-${startBlock}`,
      updated_at: now,
    });
    expect(citation.heading_path).toEqual(['Security', 'Quarterly Audit']);

    const response = RagRetrieveResponseSchema.parse({
      query: req.query,
      mode_requested: 'hybrid',
      mode_executed: 'lexical_only',
      degraded_to_lexical: true,
      degradation_reason: 'Embeddings are disabled for this workspace.',
      vector_store: 'none',
      reranked: false,
      total_tokens_estimate: 12,
      results: [
        {
          citation,
          score: 0.91,
          lexical_rank: 1,
          lexical_score: 0.91,
          semantic_rank: null,
          semantic_score: null,
          rerank_score: null,
          match_sources: ['lexical'],
        },
      ],
      provenance: {
        untrusted_content: true,
        acl_enforced: true,
        workspace_id: wsId,
      },
    });
    expect(response.degraded_to_lexical).toBe(true);
    expect(response.provenance.acl_enforced).toBe(true);
    expect(response.provenance.untrusted_content).toBe(true);

    // Provenance must never allow acl_enforced: false or untrusted_content: false
    expect(
      RagRetrieveResponseSchema.safeParse({
        ...response,
        provenance: { untrusted_content: true, acl_enforced: false, workspace_id: wsId },
      }).success,
    ).toBe(false);
    expect(
      RagRetrieveResponseSchema.safeParse({
        ...response,
        provenance: { untrusted_content: false, acl_enforced: true, workspace_id: wsId },
      }).success,
    ).toBe(false);
  });

  it('validates backfill job state, controls, and OpenAPI 3.1 registration', () => {
    const wsId = createUuidV7();
    const jobId = createUuidV7();
    const now = new Date().toISOString();

    const startReq = StartRagBackfillRequestSchema.parse({});
    expect(startReq.trigger).toBe('manual');
    expect(startReq.rate_limit_rpm).toBe(60);
    expect(startReq.force_reembed).toBe(false);

    expect(ControlRagBackfillRequestSchema.parse({ action: 'pause' }).action).toBe('pause');
    expect(ControlRagBackfillRequestSchema.parse({ action: 'resume' }).action).toBe('resume');
    expect(ControlRagBackfillRequestSchema.parse({ action: 'cancel' }).action).toBe('cancel');

    const job = RagBackfillJobSchema.parse({
      id: jobId,
      workspace_id: wsId,
      status: 'running',
      trigger: 'manual',
      embedding_model: 'nomic-embed-text',
      embedding_dimensions: 768,
      rate_limit_rpm: 120,
      cursor_state: { last_page_id: null, last_updated_at: null, batch_number: 3 },
      telemetry: {
        pages_total: 100,
        pages_processed: 40,
        pages_skipped_egress_opt_out: 2,
        chunks_created: 160,
        chunks_reused_unchanged: 20,
        chunks_deleted: 5,
        chunks_embedded: 140,
        tokens_embedded: 42_000,
        estimated_cost_usd: 0,
      },
      created_at: now,
      updated_at: now,
    });

    const list = RagBackfillJobListResponseSchema.parse({
      object: 'list',
      results: [job],
    });
    expect(list.results).toHaveLength(1);

    const doc = buildOpenApiDocument({ version: '0.1.0' });
    const schemas = (doc.components as { schemas?: Record<string, unknown> })?.schemas ?? {};
    expect(schemas['RagProviderConfig']).toBeDefined();
    expect(schemas['UpdateRagProviderConfigRequest']).toBeDefined();
    expect(schemas['RagChunkCitation']).toBeDefined();
    expect(schemas['RagScoredChunk']).toBeDefined();
    expect(schemas['RagRetrieveRequest']).toBeDefined();
    expect(schemas['RagRetrieveResponse']).toBeDefined();
    expect(schemas['RagBackfillJob']).toBeDefined();

    expect(doc.paths?.['/api/workspaces/{workspaceId}/rag/config']?.get).toBeDefined();
    expect(doc.paths?.['/api/workspaces/{workspaceId}/rag/config']?.put).toBeDefined();
    expect(doc.paths?.['/api/workspaces/{workspaceId}/rag/retrieve']?.post).toBeDefined();
    expect(doc.paths?.['/api/workspaces/{workspaceId}/rag/backfill']?.get).toBeDefined();
    expect(doc.paths?.['/api/workspaces/{workspaceId}/rag/backfill']?.post).toBeDefined();
    expect(doc.paths?.['/api/workspaces/{workspaceId}/rag/backfill/{jobId}']?.patch).toBeDefined();
  });
});
