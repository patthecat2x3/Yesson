import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createUuidV7, type RagBackfillJob } from '@yesson/contracts';
import { describe, expect, it } from 'vitest';
import {
  computeBackfillProgressPercent,
  createDefaultRagProviderConfig,
  formatAllowedDomainsInput,
  parseAllowedDomainsInput,
  validateRagAdminFormDraft,
} from './rag';

describe('P-M19-03: Search & RAG Admin UI Helpers & R1 Zero-Embedded-AI Guard', () => {
  it('defaults fresh workspace RAG config to disabled with zero outbound egress', () => {
    const wsId = createUuidV7();
    const cfg = createDefaultRagProviderConfig(wsId);
    expect(cfg.enabled).toBe(false);
    expect(cfg.embedding_mode).toBe('disabled');
    expect(cfg.rerank_mode).toBe('disabled');
    expect(cfg.vector_store_kind).toBe('pgvector');
    expect(cfg.egress_policy.allow_external_egress).toBe(false);
    expect(cfg.egress_policy.admin_consent_acknowledged).toBe(false);
    expect(cfg.egress_policy.allowed_domains).toEqual([]);
    expect(cfg.egress_policy.opted_out_teamspace_ids).toEqual([]);
  });

  it('normalizes and deduplicates allowlisted egress domains', () => {
    const parsed = parseAllowedDomainsInput(' Api.OpenAI.com, api.voyageai.com\nAPI.OPENAI.COM , ');
    expect(parsed).toEqual(['api.openai.com', 'api.voyageai.com']);
    expect(formatAllowedDomainsInput(parsed)).toBe('api.openai.com, api.voyageai.com');
  });

  it('validates BYO external consent, domain allowlist, Qdrant URL, and local provider fields', () => {
    // Valid default-OFF state
    expect(
      validateRagAdminFormDraft({
        enabled: false,
        embeddingMode: 'disabled',
        embeddingBaseUrl: '',
        embeddingModel: '',
        embeddingDimensions: null,
        rerankMode: 'disabled',
        rerankBaseUrl: '',
        rerankModel: '',
        vectorStoreKind: 'pgvector',
        vectorStoreUrl: '',
        allowExternalEgress: false,
        adminConsentAcknowledged: false,
        allowedDomains: [],
        disableExternalEmbeddings: false,
      }),
    ).toBeNull();

    // BYO external missing consent -> rejected
    expect(
      validateRagAdminFormDraft({
        enabled: true,
        embeddingMode: 'byo_external',
        embeddingBaseUrl: 'https://api.openai.com/v1',
        embeddingModel: 'text-embedding-3-small',
        embeddingDimensions: 1536,
        rerankMode: 'disabled',
        rerankBaseUrl: '',
        rerankModel: '',
        vectorStoreKind: 'pgvector',
        vectorStoreUrl: '',
        allowExternalEgress: false,
        adminConsentAcknowledged: false,
        allowedDomains: ['api.openai.com'],
        disableExternalEmbeddings: false,
      }),
    ).toMatch(/consent/i);

    // Qdrant missing URL -> rejected
    expect(
      validateRagAdminFormDraft({
        enabled: true,
        embeddingMode: 'local_openai_compatible',
        embeddingBaseUrl: 'http://127.0.0.1:11434/v1',
        embeddingModel: 'nomic-embed-text',
        embeddingDimensions: 768,
        rerankMode: 'disabled',
        rerankBaseUrl: '',
        rerankModel: '',
        vectorStoreKind: 'qdrant',
        vectorStoreUrl: '',
        allowExternalEgress: false,
        adminConsentAcknowledged: false,
        allowedDomains: [],
        disableExternalEmbeddings: false,
      }),
    ).toMatch(/Qdrant/i);
  });

  it('computes backfill progress percentage accurately', () => {
    const baseJob: RagBackfillJob = {
      id: createUuidV7(),
      workspace_id: createUuidV7(),
      status: 'running',
      trigger: 'manual',
      embedding_model: 'nomic-embed-text',
      embedding_dimensions: 768,
      rate_limit_rpm: 60,
      cursor_state: { last_page_id: null, last_updated_at: null, batch_number: 1 },
      telemetry: {
        pages_total: 20,
        pages_processed: 5,
        pages_skipped_egress_opt_out: 0,
        chunks_created: 10,
        chunks_reused_unchanged: 0,
        chunks_deleted: 0,
        chunks_embedded: 10,
        tokens_embedded: 500,
        estimated_cost_usd: 0,
      },
      error_message: null,
      created_by: null,
      started_at: new Date().toISOString(),
      paused_at: null,
      completed_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    expect(computeBackfillProgressPercent(baseJob)).toBe(25);
    expect(computeBackfillProgressPercent({ ...baseJob, status: 'completed' })).toBe(100);
  });

  it('enforces R1 zero embedded AI writer/chat/Q&A UI inside SearchRagAdminPanel.tsx', () => {
    const panelPath = path.resolve(__dirname, '../components/SearchRagAdminPanel.tsx');
    const source = readFileSync(panelPath, 'utf8');
    const forbiddenUiTerms = [
      /\bAsk AI\b/i,
      /\bAI Chat\b/i,
      /\bAI Writer\b/i,
      /\bNotion AI\b/i,
      /\bGenerate with AI\b/i,
      /\bChat with your docs\b/i,
    ];
    for (const pattern of forbiddenUiTerms) {
      expect(source).not.toMatch(pattern);
    }
  });
});
