import {
  DEFAULT_RAG_EGRESS_POLICY,
  type ControlRagBackfillRequest,
  type RagBackfillJob,
  type RagBackfillJobListResponse,
  type RagEmbeddingProviderMode,
  type RagProviderConfig,
  type RagRerankProviderMode,
  type RagVectorStoreKind,
  type StartRagBackfillRequest,
  type UpdateRagProviderConfigRequestInput,
} from '@yesson/contracts';
import { apiFetch } from './api-fetch';
import { getApiBaseUrl } from './server-config';

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { message?: string };
      if (typeof data.message === 'string' && data.message.trim().length > 0) {
        message = data.message;
      }
    } catch {
      // ignore non-JSON body
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

function actorHeaders(actorId?: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (actorId) {
    headers['x-actor-id'] = actorId;
  }
  return headers;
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
