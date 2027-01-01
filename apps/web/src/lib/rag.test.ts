import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createUuidV7, type RagBackfillJob } from '@yesson/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildLocalMcpConfigSnippet,
  computeBackfillProgressPercent,
  createDefaultRagProviderConfig,
  detectCloudPresetFromUrl,
  formatAllowedDomainsInput,
  isLoopbackServerOrigin,
  isRagDraftDirty,
  parseAllowedDomainsInput,
  RAG_CLOUD_PRESETS,
  RAG_LOCAL_OLLAMA_PRESET,
  replaceCloudPresetDomain,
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

  it('auto-fills accurate dimensions & domains for Ollama and Cloud presets and detects unsaved draft changes (P-M23C-03)', () => {
    expect(RAG_LOCAL_OLLAMA_PRESET.baseUrl).toBe('http://127.0.0.1:11434/v1');
    expect(RAG_LOCAL_OLLAMA_PRESET.model).toBe('nomic-embed-text');
    expect(RAG_LOCAL_OLLAMA_PRESET.dimensions).toBe(768);

    expect(RAG_CLOUD_PRESETS.openai.model).toBe('text-embedding-3-small');
    expect(RAG_CLOUD_PRESETS.openai.dimensions).toBe(1536);
    expect(RAG_CLOUD_PRESETS.openai.allowedDomain).toBe('api.openai.com');

    expect(RAG_CLOUD_PRESETS.voyage.dimensions).toBe(1024);
    expect(RAG_CLOUD_PRESETS.voyage.allowedDomain).toBe('api.voyageai.com');
    expect(RAG_CLOUD_PRESETS.cohere.dimensions).toBe(1024);
    expect(RAG_CLOUD_PRESETS.cohere.allowedDomain).toBe('api.cohere.com');

    expect(detectCloudPresetFromUrl('https://api.voyageai.com/v1')).toBe('voyage');
    expect(detectCloudPresetFromUrl('https://api.cohere.com/compatibility/v1')).toBe('cohere');
    expect(detectCloudPresetFromUrl('https://api.openai.com/v1')).toBe('openai');

    const saved = createDefaultRagProviderConfig(createUuidV7());
    const cleanDraft = {
      enabled: false,
      embeddingMode: 'disabled' as const,
      embeddingBaseUrl: '',
      embeddingModel: '',
      embeddingDimensions: '768',
      embeddingApiKeyDraft: '',
      clearEmbeddingApiKey: false,
      rerankMode: 'disabled' as const,
      rerankBaseUrl: '',
      rerankModel: '',
      rerankApiKeyDraft: '',
      clearRerankApiKey: false,
      vectorStoreKind: 'pgvector' as const,
      vectorStoreUrl: '',
      vectorStoreCollection: 'yesson_rag_chunks',
      vectorStoreApiKeyDraft: '',
      clearVectorStoreApiKey: false,
      allowExternalEgress: false,
      adminConsentAcknowledged: false,
      allowedDomainsText: '',
      disableExternalEmbeddings: false,
      optedOutTeamspaceIds: [],
    };
    expect(isRagDraftDirty(saved, cleanDraft)).toBe(false);
    // Toggling ON then back OFF must not stay falsely dirty because of stale hidden URL/model fields
    expect(
      isRagDraftDirty(saved, {
        ...cleanDraft,
        embeddingBaseUrl: 'http://127.0.0.1:11434/v1',
        embeddingModel: 'nomic-embed-text',
      }),
    ).toBe(false);
    expect(isRagDraftDirty(saved, { ...cleanDraft, enabled: true })).toBe(true);
    expect(isRagDraftDirty(saved, { ...cleanDraft, optedOutTeamspaceIds: ['ts-1'] })).toBe(true);

    // Switching cloud presets swaps built-in preset domains without dropping custom user domains
    const afterOpenAi = replaceCloudPresetDomain('custom.internal.corp', 'api.openai.com');
    expect(afterOpenAi).toBe('custom.internal.corp, api.openai.com');
    const afterVoyage = replaceCloudPresetDomain(afterOpenAi, 'api.voyageai.com');
    expect(afterVoyage).toBe('custom.internal.corp, api.voyageai.com');
    const afterOllama = replaceCloudPresetDomain(afterVoyage, null);
    expect(afterOllama).toBe('custom.internal.corp');
  });

  it('builds valid secret-free MCP stdio config snippet and detects loopback server origins (P-M23D-05)', () => {
    const snippet = buildLocalMcpConfigSnippet('http://127.0.0.1:3001/');
    const parsed = JSON.parse(snippet) as {
      mcpServers: {
        'yesson-local': { command: string; args: string[]; env: Record<string, string> };
      };
    };
    expect(parsed.mcpServers['yesson-local'].command).toBe('npx');
    expect(parsed.mcpServers['yesson-local'].env['YESSON_API_URL']).toBe('http://127.0.0.1:3001');
    expect(parsed.mcpServers['yesson-local'].env['YESSON_API_TOKEN']).toContain('PASTE');

    expect(isLoopbackServerOrigin('http://127.0.0.1:3001')).toBe(true);
    expect(isLoopbackServerOrigin('http://localhost:3001')).toBe(true);
    expect(isLoopbackServerOrigin('https://notes.example.com')).toBe(false);
    expect(isLoopbackServerOrigin(null)).toBe(false);
  });
});
