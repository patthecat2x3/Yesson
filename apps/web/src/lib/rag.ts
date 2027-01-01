import {
  DEFAULT_RAG_EGRESS_POLICY,
  type ControlRagBackfillRequest,
  type RagBackfillJob,
  type RagBackfillJobListResponse,
  type RagChunkItem,
  type RagChunkListResponse,
  type RagChunkUpdateRequestInput,
  type RagEmbeddingProviderMode,
  type RagProviderConfig,
  type RagRerankProviderMode,
  type RagVectorStoreKind,
  type StartRagBackfillRequest,
  type UpdateRagProviderConfigRequestInput,
} from '@yesson/contracts';
import { apiFetch, parseJsonResponse } from './api-fetch';
import { getApiBaseUrl } from './server-config';

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  return parseJsonResponse<T>(res);
}

function actorHeaders(actorId?: string, includeJsonContentType = true): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  if (actorId) {
    headers['x-actor-id'] = actorId;
  }
  return headers;
}

export type RagCloudPresetId = 'openai' | 'voyage' | 'cohere';

export interface RagEmbeddingPreset {
  id: 'ollama' | RagCloudPresetId;
  label: string;
  mode: RagEmbeddingProviderMode;
  baseUrl: string;
  model: string;
  dimensions: number;
  allowedDomain: string | null;
}

export const RAG_LOCAL_OLLAMA_PRESET: RagEmbeddingPreset = {
  id: 'ollama',
  label: 'Ollama (on this computer)',
  mode: 'local_openai_compatible',
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'nomic-embed-text',
  dimensions: 768,
  allowedDomain: null,
};

export const RAG_CLOUD_PRESETS: Readonly<Record<RagCloudPresetId, RagEmbeddingPreset>> = {
  openai: {
    id: 'openai',
    label: 'OpenAI',
    mode: 'byo_external',
    baseUrl: 'https://api.openai.com/v1',
    model: 'text-embedding-3-small',
    dimensions: 1536,
    allowedDomain: 'api.openai.com',
  },
  voyage: {
    id: 'voyage',
    label: 'Voyage AI',
    mode: 'byo_external',
    baseUrl: 'https://api.voyageai.com/v1',
    model: 'voyage-3-lite',
    dimensions: 1024,
    allowedDomain: 'api.voyageai.com',
  },
  cohere: {
    id: 'cohere',
    label: 'Cohere',
    mode: 'byo_external',
    baseUrl: 'https://api.cohere.com/compatibility/v1',
    model: 'embed-english-v3.0',
    dimensions: 1024,
    allowedDomain: 'api.cohere.com',
  },
};

export function detectCloudPresetFromUrl(baseUrl: string): RagCloudPresetId {
  const trimmed = baseUrl.trim();
  if (!trimmed) return 'openai';
  try {
    const parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
    const host = parsed.hostname.toLowerCase();
    if (host === 'voyageai.com' || host.endsWith('.voyageai.com')) return 'voyage';
    if (host === 'cohere.com' || host.endsWith('.cohere.com')) return 'cohere';
  } catch {
    // Fall back to default preset for malformed URLs
  }
  return 'openai';
}

export interface RagDraftComparisonInput {
  enabled: boolean;
  embeddingMode: RagEmbeddingProviderMode;
  embeddingBaseUrl: string;
  embeddingModel: string;
  embeddingDimensions: string;
  embeddingApiKeyDraft: string;
  clearEmbeddingApiKey: boolean;
  rerankMode: RagRerankProviderMode;
  rerankBaseUrl: string;
  rerankModel: string;
  rerankApiKeyDraft: string;
  clearRerankApiKey: boolean;
  vectorStoreKind: RagVectorStoreKind;
  vectorStoreUrl: string;
  vectorStoreCollection: string;
  vectorStoreApiKeyDraft: string;
  clearVectorStoreApiKey: boolean;
  allowExternalEgress: boolean;
  adminConsentAcknowledged: boolean;
  allowedDomainsText: string;
  disableExternalEmbeddings: boolean;
  optedOutTeamspaceIds: readonly string[];
}

export function isRagDraftDirty(saved: RagProviderConfig, draft: RagDraftComparisonInput): boolean {
  if (draft.enabled !== saved.enabled) return true;
  if (draft.embeddingMode !== saved.embedding_mode) return true;
  if (draft.embeddingMode !== 'disabled') {
    if (draft.embeddingBaseUrl.trim() !== (saved.embedding_base_url ?? '')) return true;
    if (draft.embeddingModel.trim() !== (saved.embedding_model ?? '')) return true;
    const savedDims = saved.embedding_dimensions ? String(saved.embedding_dimensions) : '768';
    if (draft.embeddingDimensions.trim() !== savedDims) return true;
    if (draft.embeddingApiKeyDraft.trim().length > 0 || draft.clearEmbeddingApiKey) return true;
  }

  if (draft.rerankMode !== saved.rerank_mode) return true;
  if (draft.rerankMode !== 'disabled') {
    if (draft.rerankBaseUrl.trim() !== (saved.rerank_base_url ?? '')) return true;
    if (draft.rerankModel.trim() !== (saved.rerank_model ?? '')) return true;
    if (draft.rerankApiKeyDraft.trim().length > 0 || draft.clearRerankApiKey) return true;
  }

  if (draft.vectorStoreKind !== saved.vector_store_kind) return true;
  if (draft.vectorStoreKind === 'qdrant') {
    if (draft.vectorStoreUrl.trim() !== (saved.vector_store_url ?? '')) return true;
    const savedCollection = saved.vector_store_collection ?? 'yesson_rag_chunks';
    if (draft.vectorStoreCollection.trim() !== savedCollection) return true;
    if (draft.vectorStoreApiKeyDraft.trim().length > 0 || draft.clearVectorStoreApiKey) return true;
  }

  if (draft.allowExternalEgress !== saved.egress_policy.allow_external_egress) return true;
  if (draft.adminConsentAcknowledged !== saved.egress_policy.admin_consent_acknowledged) {
    return true;
  }
  if (draft.disableExternalEmbeddings !== saved.egress_policy.disable_external_embeddings) {
    return true;
  }
  const savedDomains = saved.egress_policy.allowed_domains.join(',');
  const draftDomains = parseAllowedDomainsInput(draft.allowedDomainsText).join(',');
  if (draftDomains !== savedDomains) return true;

  const savedOptOut = [...saved.egress_policy.opted_out_teamspace_ids].sort().join(',');
  const draftOptOut = [...draft.optedOutTeamspaceIds].sort().join(',');
  if (draftOptOut !== savedOptOut) return true;

  return false;
}

export function replaceCloudPresetDomain(
  currentDomainsText: string,
  nextAllowedDomain: string | null,
): string {
  const knownPresetDomains = new Set(
    Object.values(RAG_CLOUD_PRESETS)
      .map((p) => p.allowedDomain)
      .filter((d): d is string => Boolean(d)),
  );
  const customOnly = parseAllowedDomainsInput(currentDomainsText).filter(
    (d) => !knownPresetDomains.has(d),
  );
  if (nextAllowedDomain && !customOnly.includes(nextAllowedDomain)) {
    customOnly.push(nextAllowedDomain);
  }
  return formatAllowedDomainsInput(customOnly);
}

export async function detectLocalOllama(
  timeoutMs = 2000,
): Promise<{ reachable: boolean; models: string[]; message: string }> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch('http://127.0.0.1:11434/api/tags', {
      method: 'GET',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res.ok) {
      return {
        reachable: false,
        models: [],
        message: `Local Ollama responded with HTTP ${res.status}.`,
      };
    }
    const body = await parseJsonResponse<{ models?: Array<{ name?: string }> }>(res);
    const models = (body.models ?? [])
      .map((m) => (typeof m.name === 'string' ? m.name : ''))
      .filter(Boolean);
    const hasNomic = models.some((m) => m.startsWith('nomic-embed-text'));
    return {
      reachable: true,
      models,
      message:
        models.length > 0
          ? hasNomic
            ? `Ollama detected with nomic-embed-text ready (${models.length} local ${models.length === 1 ? 'model' : 'models'}).`
            : `Ollama detected (${models.length} local ${models.length === 1 ? 'model' : 'models'}). Run "ollama pull nomic-embed-text" if not installed.`
          : 'Ollama is running on port 11434. Pull an embedding model such as nomic-embed-text.',
    };
  } catch {
    return {
      reachable: false,
      models: [],
      message:
        'Could not reach Ollama at http://127.0.0.1:11434. Start Ollama locally or customize the address in Advanced settings.',
    };
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

export function createDefaultRagProviderConfig(workspaceId: string): RagProviderConfig {
  const now = new Date().toISOString();
  return {
    id: workspaceId,
    workspace_id: workspaceId,
    enabled: false,
    vector_store_kind: 'pgvector',
    vector_store_url: null,
    vector_store_collection: null,
    vector_store_has_api_key: false,
    vector_store_api_key_prefix: null,
    embedding_mode: 'disabled',
    embedding_base_url: null,
    embedding_model: null,
    embedding_dimensions: null,
    embedding_has_api_key: false,
    embedding_api_key_prefix: null,
    rerank_mode: 'disabled',
    rerank_base_url: null,
    rerank_model: null,
    rerank_has_api_key: false,
    rerank_api_key_prefix: null,
    egress_policy: {
      ...DEFAULT_RAG_EGRESS_POLICY,
      allowed_domains: [],
      opted_out_teamspace_ids: [],
    },
    pgvector_available: false,
    updated_by: null,
    created_at: now,
    updated_at: now,
  };
}

export function parseAllowedDomainsInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,]+/)) {
    const cleaned = part.trim().toLowerCase();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

export function formatAllowedDomainsInput(domains: readonly string[]): string {
  return domains.join(', ');
}

export function computeBackfillProgressPercent(job: RagBackfillJob): number {
  if (job.status === 'completed') return 100;
  const total = job.telemetry.pages_total;
  if (total <= 0) return job.telemetry.pages_processed > 0 ? 100 : 0;
  return Math.max(0, Math.min(100, Math.round((job.telemetry.pages_processed / total) * 100)));
}

export interface RagFormValidationInput {
  enabled: boolean;
  embeddingMode: RagEmbeddingProviderMode;
  embeddingBaseUrl: string;
  embeddingModel: string;
  embeddingDimensions: number | null;
  rerankMode: RagRerankProviderMode;
  rerankBaseUrl: string;
  rerankModel: string;
  vectorStoreKind: RagVectorStoreKind;
  vectorStoreUrl: string;
  allowExternalEgress: boolean;
  adminConsentAcknowledged: boolean;
  allowedDomains: readonly string[];
  disableExternalEmbeddings: boolean;
}

export function validateRagAdminFormDraft(draft: RagFormValidationInput): string | null {
  if (draft.enabled && draft.embeddingMode === 'disabled') {
    return 'Select a Local or BYO External embedding provider before enabling embeddings.';
  }
  if (draft.enabled && draft.embeddingMode !== 'disabled') {
    if (!draft.embeddingBaseUrl.trim()) {
      return 'Embedding endpoint base URL is required when embeddings are enabled.';
    }
    if (!draft.embeddingModel.trim()) {
      return 'Embedding model name is required when embeddings are enabled.';
    }
    if (
      draft.embeddingDimensions === null ||
      !Number.isInteger(draft.embeddingDimensions) ||
      draft.embeddingDimensions < 1 ||
      draft.embeddingDimensions > 8192
    ) {
      return 'Embedding dimensions must be an integer between 1 and 8192.';
    }
  }
  if (draft.rerankMode !== 'disabled') {
    if (!draft.rerankBaseUrl.trim()) {
      return 'Rerank endpoint base URL is required when reranking is enabled.';
    }
    if (!draft.rerankModel.trim()) {
      return 'Rerank model name is required when reranking is enabled.';
    }
  }
  if (draft.vectorStoreKind === 'qdrant' && !draft.vectorStoreUrl.trim()) {
    return 'External Qdrant URL is required when Qdrant vector store is selected.';
  }

  const usesExternal =
    draft.embeddingMode === 'byo_external' || draft.rerankMode === 'byo_external';
  if (usesExternal) {
    if (!draft.allowExternalEgress || !draft.adminConsentAcknowledged) {
      return 'BYO external providers require both external egress permission and explicit admin consent.';
    }
    if (draft.allowedDomains.length === 0) {
      return 'BYO external providers require at least one allowlisted domain (e.g. api.openai.com).';
    }
    if (draft.embeddingMode === 'byo_external' && draft.disableExternalEmbeddings) {
      return 'Cannot save BYO external embeddings while workspace external embeddings are disabled.';
    }
  }

  return null;
}

export async function getRagProviderConfig(
  workspaceId: string,
  actorId?: string,
): Promise<RagProviderConfig> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/rag/config`, {
    method: 'GET',
    credentials: 'include',
    headers: actorHeaders(actorId),
  });
  return parseJsonOrThrow<RagProviderConfig>(res);
}

export async function updateRagProviderConfig(
  workspaceId: string,
  payload: UpdateRagProviderConfigRequestInput,
  actorId?: string,
): Promise<RagProviderConfig> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/rag/config`, {
    method: 'PUT',
    credentials: 'include',
    headers: actorHeaders(actorId),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<RagProviderConfig>(res);
}

export async function listRagBackfillJobs(
  workspaceId: string,
  actorId?: string,
): Promise<RagBackfillJob[]> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/rag/backfill`, {
    method: 'GET',
    credentials: 'include',
    headers: actorHeaders(actorId),
  });
  const data = await parseJsonOrThrow<RagBackfillJobListResponse>(res);
  return data.results;
}

export async function startRagBackfill(
  workspaceId: string,
  payload: Partial<StartRagBackfillRequest>,
  actorId?: string,
): Promise<RagBackfillJob> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/rag/backfill`, {
    method: 'POST',
    credentials: 'include',
    headers: actorHeaders(actorId),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<RagBackfillJob>(res);
}

export async function controlRagBackfill(
  workspaceId: string,
  jobId: string,
  action: ControlRagBackfillRequest['action'],
  actorId?: string,
): Promise<RagBackfillJob> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/rag/backfill/${jobId}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: actorHeaders(actorId),
    body: JSON.stringify({ action }),
  });
  return parseJsonOrThrow<RagBackfillJob>(res);
}

export interface ListRagChunksParams {
  pageId?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export async function listRagChunks(
  workspaceId: string,
  params: ListRagChunksParams = {},
  actorId?: string,
): Promise<RagChunkListResponse> {
  const qs = new URLSearchParams();
  if (params.pageId) qs.set('page_id', params.pageId);
  if (params.q && params.q.trim().length > 0) qs.set('q', params.q.trim());
  if (params.limit !== undefined) qs.set('limit', String(params.limit));
  if (params.offset !== undefined) qs.set('offset', String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/rag/chunks${suffix}`, {
    method: 'GET',
    credentials: 'include',
    headers: actorHeaders(actorId, false),
  });
  return parseJsonOrThrow<RagChunkListResponse>(res);
}

export async function updateRagChunk(
  workspaceId: string,
  chunkId: string,
  payload: RagChunkUpdateRequestInput,
  actorId?: string,
): Promise<RagChunkItem> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/rag/chunks/${chunkId}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: actorHeaders(actorId, true),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<RagChunkItem>(res);
}

export async function deleteRagChunk(
  workspaceId: string,
  chunkId: string,
  actorId?: string,
): Promise<{ deleted: true; id: string }> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/rag/chunks/${chunkId}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: actorHeaders(actorId, false),
  });
  return parseJsonOrThrow<{ deleted: true; id: string }>(res);
}

export function buildLocalMcpConfigSnippet(serverUrl: string): string {
  const cleanUrl = serverUrl.trim().replace(/\/+$/, '') || 'http://127.0.0.1:3001';
  return JSON.stringify(
    {
      mcpServers: {
        'yesson-local': {
          command: 'npx',
          args: ['-y', '@yesson/mcp', '--stdio'],
          env: {
            YESSON_API_URL: cleanUrl,
            YESSON_API_TOKEN: '<PASTE_YOUR_YESSON_INTEGRATION_TOKEN>',
          },
        },
      },
    },
    null,
    2,
  );
}

export function isLoopbackServerOrigin(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}
