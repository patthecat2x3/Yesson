import {
  isUuidV7,
  type RagBackfillJob,
  type RagBackfillTrigger,
  type RagEmbeddingProviderMode,
  type RagProviderConfig,
  type RagRerankProviderMode,
  type RagVectorStoreKind,
  type UpdateRagProviderConfigRequestInput,
} from '@yesson/contracts';
import { Button, Switch } from '@yesson/ui';
import {
  AlertTriangle,
  Check,
  Database,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  computeBackfillProgressPercent,
  controlRagBackfill,
  createDefaultRagProviderConfig,
  formatAllowedDomainsInput,
  getRagProviderConfig,
  listRagBackfillJobs,
  parseAllowedDomainsInput,
  startRagBackfill,
  updateRagProviderConfig,
  validateRagAdminFormDraft,
} from '../lib/rag';
import type { TeamspaceRecord } from '../types/workspace';

export interface SearchRagAdminPanelProps {
  workspaceId: string;
  actorId?: string | undefined;
  teamspaces?: readonly TeamspaceRecord[];
}

const BACKFILL_STATUS_LABELS: Record<RagBackfillJob['status'], string> = {
  pending: 'Queued',
  running: 'Running',
  paused: 'Paused',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export function SearchRagAdminPanel({
  workspaceId,
  actorId,
  teamspaces = [],
}: SearchRagAdminPanelProps) {
  const isRemoteWorkspace = isUuidV7(workspaceId);
  const [config, setConfig] = useState<RagProviderConfig>(() =>
    createDefaultRagProviderConfig(workspaceId),
  );
  const [loading, setLoading] = useState(false);

  // Editable form drafts
  const [enabled, setEnabled] = useState(false);
  const [embeddingMode, setEmbeddingMode] = useState<RagEmbeddingProviderMode>('disabled');
  const [embeddingBaseUrl, setEmbeddingBaseUrl] = useState('');
  const [embeddingModel, setEmbeddingModel] = useState('');
  const [embeddingDimensions, setEmbeddingDimensions] = useState<string>('768');
  const [embeddingApiKeyDraft, setEmbeddingApiKeyDraft] = useState('');
  const [clearEmbeddingApiKey, setClearEmbeddingApiKey] = useState(false);

  const [rerankMode, setRerankMode] = useState<RagRerankProviderMode>('disabled');
  const [rerankBaseUrl, setRerankBaseUrl] = useState('');
  const [rerankModel, setRerankModel] = useState('');
  const [rerankApiKeyDraft, setRerankApiKeyDraft] = useState('');
  const [clearRerankApiKey, setClearRerankApiKey] = useState(false);

  const [vectorStoreKind, setVectorStoreKind] = useState<RagVectorStoreKind>('pgvector');
  const [vectorStoreUrl, setVectorStoreUrl] = useState('');
  const [vectorStoreCollection, setVectorStoreCollection] = useState('yesson_rag_chunks');
  const [vectorStoreApiKeyDraft, setVectorStoreApiKeyDraft] = useState('');
  const [clearVectorStoreApiKey, setClearVectorStoreApiKey] = useState(false);

  const [allowExternalEgress, setAllowExternalEgress] = useState(false);
  const [adminConsentAcknowledged, setAdminConsentAcknowledged] = useState(false);
  const [allowedDomainsText, setAllowedDomainsText] = useState('');
  const [disableExternalEmbeddings, setDisableExternalEmbeddings] = useState(false);
  const [optedOutTeamspaceIds, setOptedOutTeamspaceIds] = useState<string[]>([]);

  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Backfill state
  const [jobs, setJobs] = useState<RagBackfillJob[]>([]);
  const [backfillTrigger, setBackfillTrigger] = useState<RagBackfillTrigger>('manual');
  const [rateLimitRpm, setRateLimitRpm] = useState<string>('60');
  const [forceReembed, setForceReembed] = useState(false);
  const [startingBackfill, setStartingBackfill] = useState(false);
  const [controllingJobId, setControllingJobId] = useState<string | null>(null);
  const [backfillFeedback, setBackfillFeedback] = useState<string | null>(null);

  const hydrateFromConfig = useCallback((cfg: RagProviderConfig) => {
    setConfig(cfg);
    setEnabled(cfg.enabled);
    setEmbeddingMode(cfg.embedding_mode);
    setEmbeddingBaseUrl(cfg.embedding_base_url ?? '');
    setEmbeddingModel(cfg.embedding_model ?? '');
    setEmbeddingDimensions(cfg.embedding_dimensions ? String(cfg.embedding_dimensions) : '768');
    setEmbeddingApiKeyDraft('');
    setClearEmbeddingApiKey(false);

    setRerankMode(cfg.rerank_mode);
    setRerankBaseUrl(cfg.rerank_base_url ?? '');
    setRerankModel(cfg.rerank_model ?? '');
    setRerankApiKeyDraft('');
    setClearRerankApiKey(false);

    setVectorStoreKind(cfg.vector_store_kind);
    setVectorStoreUrl(cfg.vector_store_url ?? '');
    setVectorStoreCollection(cfg.vector_store_collection ?? 'yesson_rag_chunks');
    setVectorStoreApiKeyDraft('');
    setClearVectorStoreApiKey(false);

    setAllowExternalEgress(cfg.egress_policy.allow_external_egress);
    setAdminConsentAcknowledged(cfg.egress_policy.admin_consent_acknowledged);
    setAllowedDomainsText(formatAllowedDomainsInput(cfg.egress_policy.allowed_domains));
    setDisableExternalEmbeddings(cfg.egress_policy.disable_external_embeddings);
    setOptedOutTeamspaceIds([...cfg.egress_policy.opted_out_teamspace_ids]);
  }, []);

  const refreshJobs = useCallback(async () => {
    if (!isRemoteWorkspace) return;
    try {
      const list = await listRagBackfillJobs(workspaceId, actorId);
      setJobs(list);
    } catch {
      // Keep last known job list if transient network hiccup occurs
    }
  }, [actorId, isRemoteWorkspace, workspaceId]);

  useEffect(() => {
    const fallback = createDefaultRagProviderConfig(workspaceId);
    if (!isRemoteWorkspace) {
      hydrateFromConfig(fallback);
      setJobs([]);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMessage(null);
    void Promise.all([
      getRagProviderConfig(workspaceId, actorId),
      listRagBackfillJobs(workspaceId, actorId).catch(() => [] as RagBackfillJob[]),
    ])
      .then(([cfg, jobList]) => {
        if (!cancelled) {
          hydrateFromConfig(cfg);
          setJobs(jobList);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          hydrateFromConfig(fallback);
          setErrorMessage(
            err instanceof Error ? err.message : 'Unable to load Search & RAG configuration',
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [actorId, hydrateFromConfig, isRemoteWorkspace, workspaceId]);

  const hasActiveBackfill = useMemo(
    () => jobs.some((j) => j.status === 'pending' || j.status === 'running'),
    [jobs],
  );

  useEffect(() => {
    if (!isRemoteWorkspace || !hasActiveBackfill) return;
    const timer = window.setInterval(() => {
      void refreshJobs();
    }, 2_500);
    return () => window.clearInterval(timer);
  }, [hasActiveBackfill, isRemoteWorkspace, refreshJobs]);

  const usesByoExternal = embeddingMode === 'byo_external' || rerankMode === 'byo_external';

  const toggleTeamspaceOptOut = (teamspaceId: string, optedOut: boolean) => {
    setOptedOutTeamspaceIds((prev) => {
      const nextSet = new Set(prev);
      if (optedOut) {
        nextSet.add(teamspaceId);
      } else {
        nextSet.delete(teamspaceId);
      }
      return Array.from(nextSet);
    });
  };

  const handleSaveConfig = async () => {
    setErrorMessage(null);
    setStatusMessage(null);

    const parsedDimensions =
      embeddingMode === 'disabled' ? null : Math.trunc(Number(embeddingDimensions));
    const allowedDomains = parseAllowedDomainsInput(allowedDomainsText);

    const validationError = validateRagAdminFormDraft({
      enabled,
      embeddingMode,
      embeddingBaseUrl,
      embeddingModel,
      embeddingDimensions:
        parsedDimensions !== null && Number.isFinite(parsedDimensions) ? parsedDimensions : null,
      rerankMode,
      rerankBaseUrl,
      rerankModel,
      vectorStoreKind,
      vectorStoreUrl,
      allowExternalEgress,
      adminConsentAcknowledged,
      allowedDomains,
      disableExternalEmbeddings,
    });

    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    const payload: UpdateRagProviderConfigRequestInput = {
      enabled,
      vector_store_kind: vectorStoreKind,
      vector_store_url: vectorStoreKind === 'qdrant' ? vectorStoreUrl.trim() || null : null,
      vector_store_collection:
        vectorStoreKind === 'qdrant' ? vectorStoreCollection.trim() || 'yesson_rag_chunks' : null,
      embedding_mode: embeddingMode,
      embedding_base_url: embeddingMode !== 'disabled' ? embeddingBaseUrl.trim() || null : null,
      embedding_model: embeddingMode !== 'disabled' ? embeddingModel.trim() || null : null,
      embedding_dimensions: embeddingMode !== 'disabled' ? parsedDimensions : null,
      rerank_mode: rerankMode,
      rerank_base_url: rerankMode !== 'disabled' ? rerankBaseUrl.trim() || null : null,
      rerank_model: rerankMode !== 'disabled' ? rerankModel.trim() || null : null,
      egress_policy: {
        allow_external_egress: allowExternalEgress,
        admin_consent_acknowledged: adminConsentAcknowledged,
        allowed_domains: allowedDomains,
        disable_external_embeddings: disableExternalEmbeddings,
        opted_out_teamspace_ids: optedOutTeamspaceIds.filter((id) => isUuidV7(id)),
      },
      ...(clearEmbeddingApiKey
        ? { embedding_api_key: null }
        : embeddingApiKeyDraft.trim()
          ? { embedding_api_key: embeddingApiKeyDraft.trim() }
          : {}),
      ...(clearRerankApiKey
        ? { rerank_api_key: null }
        : rerankApiKeyDraft.trim()
          ? { rerank_api_key: rerankApiKeyDraft.trim() }
          : {}),
      ...(clearVectorStoreApiKey
        ? { vector_store_api_key: null }
        : vectorStoreApiKeyDraft.trim()
          ? { vector_store_api_key: vectorStoreApiKeyDraft.trim() }
          : {}),
    };

    if (!isRemoteWorkspace) {
      const nextLocal: RagProviderConfig = {
        ...config,
        enabled,
        vector_store_kind: vectorStoreKind,
        vector_store_url: payload.vector_store_url ?? null,
        vector_store_collection: payload.vector_store_collection ?? null,
        embedding_mode: embeddingMode,
        embedding_base_url: payload.embedding_base_url ?? null,
        embedding_model: payload.embedding_model ?? null,
        embedding_dimensions: payload.embedding_dimensions ?? null,
        rerank_mode: rerankMode,
        rerank_base_url: payload.rerank_base_url ?? null,
        rerank_model: payload.rerank_model ?? null,
        egress_policy: {
          allow_external_egress: allowExternalEgress,
          admin_consent_acknowledged: adminConsentAcknowledged,
          allowed_domains: allowedDomains,
          disable_external_embeddings: disableExternalEmbeddings,
          opted_out_teamspace_ids: [...optedOutTeamspaceIds],
        },
        updated_at: new Date().toISOString(),
      };
      hydrateFromConfig(nextLocal);
      setStatusMessage('Saved Search & RAG infrastructure settings locally.');
      return;
    }

    setSaving(true);
    try {
      const updated = await updateRagProviderConfig(workspaceId, payload, actorId);
      hydrateFromConfig(updated);
      setStatusMessage(
        updated.enabled
          ? `Saved: ${updated.embedding_mode} embeddings active (${updated.vector_store_kind}).`
          : 'Saved: Embeddings disabled (lexical search only, 0 outbound calls).',
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save Search & RAG settings');
    } finally {
      setSaving(false);
    }
  };

  const handleStartBackfill = async () => {
    setErrorMessage(null);
    setBackfillFeedback(null);
    const parsedRpm = Math.max(1, Math.min(10_000, Math.trunc(Number(rateLimitRpm) || 60)));

    if (!isRemoteWorkspace) {
      const nowIso = new Date().toISOString();
      const localJob: RagBackfillJob = {
        id: `local-backfill-${Date.now()}`,
        workspace_id: workspaceId,
        status: 'paused',
        trigger: backfillTrigger,
        embedding_model: config.embedding_model,
        embedding_dimensions: config.embedding_dimensions,
        rate_limit_rpm: parsedRpm,
        cursor_state: { last_page_id: null, last_updated_at: null, batch_number: 0 },
        telemetry: {
          pages_total: 0,
          pages_processed: 0,
          pages_skipped_egress_opt_out: 0,
          chunks_created: 0,
          chunks_reused_unchanged: 0,
          chunks_deleted: 0,
          chunks_embedded: 0,
          tokens_embedded: 0,
          estimated_cost_usd: 0,
        },
        error_message: null,
        created_by: actorId ?? null,
        started_at: nowIso,
        paused_at: nowIso,
        completed_at: null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      setJobs((prev) => [localJob, ...prev]);
      setBackfillFeedback('Started local preview backfill job.');
      return;
    }

    setStartingBackfill(true);
    try {
      const created = await startRagBackfill(
        workspaceId,
        {
          trigger: backfillTrigger,
          rate_limit_rpm: parsedRpm,
          force_reembed: forceReembed,
        },
        actorId,
      );
      setJobs((prev) => [created, ...prev.filter((j) => j.id !== created.id)]);
      setBackfillFeedback(`Backfill job queued (${created.telemetry.pages_total} pages).`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to start backfill job');
    } finally {
      setStartingBackfill(false);
    }
  };

  const handleControlJob = async (jobId: string, action: 'pause' | 'resume' | 'cancel') => {
    setErrorMessage(null);
    setBackfillFeedback(null);

    if (!isRemoteWorkspace) {
      setJobs((prev) =>
        prev.map((j) =>
          j.id === jobId
            ? {
                ...j,
                status:
                  action === 'pause' ? 'paused' : action === 'resume' ? 'running' : 'cancelled',
              }
            : j,
        ),
      );
      return;
    }

    setControllingJobId(jobId);
    try {
      const updated = await controlRagBackfill(workspaceId, jobId, action, actorId);
      setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
      setBackfillFeedback(`Backfill job ${action}d.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : `Failed to ${action} backfill job`);
    } finally {
      setControllingJobId(null);
    }
  };

  return (
    <div data-testid="search-rag-admin-panel" className="space-y-4 text-xs">
      {/* Header & R1 Infrastructure Scope Banner */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-sm">
            <Database size={15} />
            <span>Search &amp; RAG Infrastructure</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              data-testid="rag-status-badge"
              className="rounded-full border px-2 py-0.5 text-[11px] font-medium"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              {config.enabled ? `Active · ${config.embedding_mode}` : 'Disabled · 0 outbound calls'}
            </span>
            <span
              data-testid="rag-pgvector-badge"
              className="rounded-full border px-2 py-0.5 text-[11px] font-medium"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              {config.pgvector_available
                ? 'pgvector: Available'
                : 'pgvector: Lexical fallback ready'}
            </span>
          </div>
        </div>
        <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
          Configure opt-in, ACL-enforced retrieval indexing and embeddings for external MCP and REST
          clients. Embeddings are off by default so lexical search runs with zero outbound network
          calls.
        </p>
      </div>

      {loading && (
        <div className="text-[11.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
          Loading Search &amp; RAG configuration…
        </div>
      )}

      {/* 1. Embedding Provider */}
      <div
        className="rounded-lg border p-3.5 space-y-3"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="font-medium text-[12.5px]">Enable semantic embeddings &amp; RRF</div>
            <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              Fuse PostgreSQL lexical search with ACL-scoped vector similarity via Reciprocal Rank
              Fusion.
            </div>
          </div>
          <Switch
            data-testid="rag-enabled-toggle"
            checked={enabled}
            ariaLabel="Enable semantic embeddings and hybrid retrieval"
            onCheckedChange={(checked) => {
              setEnabled(checked);
              if (checked && embeddingMode === 'disabled') {
                setEmbeddingMode('local_openai_compatible');
              }
              if (!checked) {
                setEmbeddingMode('disabled');
              }
            }}
          />
        </div>

        <div className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--yesson-border)' }}>
          <label htmlFor="rag-embedding-mode" className="block text-[11.5px] font-medium">
            Embedding Provider
          </label>
          <select
            id="rag-embedding-mode"
            data-testid="rag-embedding-mode-select"
            value={embeddingMode}
            onChange={(e) => {
              const nextMode = e.target.value as RagEmbeddingProviderMode;
              setEmbeddingMode(nextMode);
              if (nextMode === 'disabled') {
                setEnabled(false);
              } else if (!enabled) {
                setEnabled(true);
              }
            }}
            className="h-8 w-full rounded-[6px] border px-2.5 text-xs outline-none focus:border-[#2383e2]"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg)',
              color: 'var(--yesson-text)',
            }}
          >
            <option value="disabled">Disabled (Lexical search only — 0 outbound calls)</option>
            <option value="local_openai_compatible">
              Local / Self-Hosted OpenAI-Compatible (Ollama, llama.cpp, TEI, vLLM)
            </option>
            <option value="byo_external">
              Allowlisted BYO External API (OpenAI, Voyage, Cohere, Azure)
            </option>
          </select>

          {embeddingMode !== 'disabled' && (
            <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label
                  htmlFor="rag-embedding-base-url"
                  className="mb-1 block text-[11px] font-medium"
                >
                  Endpoint Base URL
                </label>
                <input
                  id="rag-embedding-base-url"
                  data-testid="rag-embedding-base-url"
                  type="url"
                  value={embeddingBaseUrl}
                  onChange={(e) => setEmbeddingBaseUrl(e.target.value)}
                  placeholder={
                    embeddingMode === 'local_openai_compatible'
                      ? 'http://127.0.0.1:11434/v1'
                      : 'https://api.openai.com/v1'
                  }
                  className="h-8 w-full rounded-[6px] border bg-transparent px-2.5 text-xs outline-none focus:border-[#2383e2]"
                  style={{ borderColor: 'var(--yesson-border)' }}
                />
              </div>

              <div>
                <label htmlFor="rag-embedding-model" className="mb-1 block text-[11px] font-medium">
                  Model Name
                </label>
                <input
                  id="rag-embedding-model"
                  data-testid="rag-embedding-model"
                  type="text"
                  value={embeddingModel}
                  onChange={(e) => setEmbeddingModel(e.target.value)}
                  placeholder={
                    embeddingMode === 'local_openai_compatible'
                      ? 'nomic-embed-text'
                      : 'text-embedding-3-small'
                  }
                  className="h-8 w-full rounded-[6px] border bg-transparent px-2.5 text-xs outline-none focus:border-[#2383e2]"
                  style={{ borderColor: 'var(--yesson-border)' }}
                />
              </div>

              <div>
                <label
                  htmlFor="rag-embedding-dimensions"
                  className="mb-1 block text-[11px] font-medium"
                >
                  Vector Dimensions
                </label>
                <input
                  id="rag-embedding-dimensions"
                  data-testid="rag-embedding-dimensions"
                  type="number"
                  min={1}
                  max={8192}
                  value={embeddingDimensions}
                  onChange={(e) => setEmbeddingDimensions(e.target.value)}
                  className="h-8 w-full rounded-[6px] border bg-transparent px-2.5 text-xs outline-none focus:border-[#2383e2]"
                  style={{ borderColor: 'var(--yesson-border)' }}
                />
              </div>

              <div className="sm:col-span-2">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label htmlFor="rag-embedding-api-key" className="text-[11px] font-medium">
                    API Key (encrypted at rest via AES-256-GCM keyring)
                  </label>
                  {config.embedding_has_api_key && !clearEmbeddingApiKey && (
                    <div className="flex items-center gap-2 text-[11px]">
                      <span style={{ color: 'var(--yesson-text-muted)' }}>
                        Saved: {config.embedding_api_key_prefix ?? '••••'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setClearEmbeddingApiKey(true)}
                        className="underline cursor-pointer"
                      >
                        Clear key
                      </button>
                    </div>
                  )}
                </div>
                <input
                  id="rag-embedding-api-key"
                  data-testid="rag-embedding-api-key"
                  type="password"
                  autoComplete="new-password"
                  value={embeddingApiKeyDraft}
                  onChange={(e) => {
                    setEmbeddingApiKeyDraft(e.target.value);
                    setClearEmbeddingApiKey(false);
                  }}
                  placeholder={
                    config.embedding_has_api_key
                      ? 'Leave blank to keep saved key'
                      : 'Optional for local servers; required for BYO external APIs'
                  }
                  className="h-8 w-full rounded-[6px] border bg-transparent px-2.5 text-xs outline-none focus:border-[#2383e2]"
                  style={{ borderColor: 'var(--yesson-border)' }}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. Optional Rerank Provider */}
      <div
        className="rounded-lg border p-3.5 space-y-2.5"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div className="font-medium text-[12.5px]">Optional Rerank Provider</div>
        <label htmlFor="rag-rerank-mode" className="block text-[11px] font-medium">
          Post-RRF Reranker
        </label>
        <select
          id="rag-rerank-mode"
          data-testid="rag-rerank-mode-select"
          value={rerankMode}
          onChange={(e) => setRerankMode(e.target.value as RagRerankProviderMode)}
          className="h-8 w-full rounded-[6px] border px-2.5 text-xs outline-none focus:border-[#2383e2]"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg)',
            color: 'var(--yesson-text)',
          }}
        >
          <option value="disabled">Disabled (RRF fusion order only)</option>
          <option value="local_openai_compatible">
            Local / Self-Hosted Reranker (TEI, vLLM, Infinity)
          </option>
          <option value="byo_external">Allowlisted BYO External Rerank API</option>
        </select>

        {rerankMode !== 'disabled' && (
          <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
            <div>
              <label htmlFor="rag-rerank-base-url" className="mb-1 block text-[11px] font-medium">
                Rerank Endpoint URL
              </label>
              <input
                id="rag-rerank-base-url"
                data-testid="rag-rerank-base-url"
                type="url"
                value={rerankBaseUrl}
                onChange={(e) => setRerankBaseUrl(e.target.value)}
                placeholder={
                  rerankMode === 'local_openai_compatible'
                    ? 'http://127.0.0.1:8080/rerank'
                    : 'https://api.cohere.com/v1/rerank'
                }
                className="h-8 w-full rounded-[6px] border bg-transparent px-2.5 text-xs outline-none focus:border-[#2383e2]"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </div>
            <div>
              <label htmlFor="rag-rerank-model" className="mb-1 block text-[11px] font-medium">
                Rerank Model
              </label>
              <input
                id="rag-rerank-model"
                data-testid="rag-rerank-model"
                type="text"
                value={rerankModel}
                onChange={(e) => setRerankModel(e.target.value)}
                placeholder="bge-reranker-v2-m3"
                className="h-8 w-full rounded-[6px] border bg-transparent px-2.5 text-xs outline-none focus:border-[#2383e2]"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </div>
            <div className="sm:col-span-2">
              <div className="mb-1 flex items-center justify-between gap-2">
                <label htmlFor="rag-rerank-api-key" className="text-[11px] font-medium">
                  Rerank API Key
                </label>
                {config.rerank_has_api_key && !clearRerankApiKey && (
                  <div className="flex items-center gap-2 text-[11px]">
                    <span style={{ color: 'var(--yesson-text-muted)' }}>
                      Saved: {config.rerank_api_key_prefix ?? '••••'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setClearRerankApiKey(true)}
                      className="underline cursor-pointer"
                    >
                      Clear key
                    </button>
                  </div>
                )}
              </div>
              <input
                id="rag-rerank-api-key"
                data-testid="rag-rerank-api-key"
                type="password"
                autoComplete="new-password"
                value={rerankApiKeyDraft}
                onChange={(e) => {
                  setRerankApiKeyDraft(e.target.value);
                  setClearRerankApiKey(false);
                }}
                placeholder={
                  config.rerank_has_api_key ? 'Leave blank to keep saved key' : 'Optional API key'
                }
                className="h-8 w-full rounded-[6px] border bg-transparent px-2.5 text-xs outline-none focus:border-[#2383e2]"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </div>
          </div>
        )}
      </div>

      {/* 3. External Egress Guardrails & Per-Teamspace Opt-Out */}
      <div
        className="rounded-lg border p-3.5 space-y-3"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div className="flex items-center gap-1.5 font-medium text-[12.5px]">
          <ShieldCheck size={14} />
          <span>Data-Egress Guardrails &amp; Teamspace Opt-Out</span>
        </div>

        {usesByoExternal && (
          <div
            className="space-y-2.5 rounded-md border p-2.5"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg)',
            }}
          >
            <div className="flex items-start gap-2 text-[11px]">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>
                BYO external APIs transmit chunk text to allowlisted hosts outside your network.
                Every batch is recorded in the workspace Audit Log.
              </span>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span>Allow outbound external API egress</span>
              <Switch
                data-testid="rag-egress-allow-toggle"
                checked={allowExternalEgress}
                ariaLabel="Allow outbound external API egress"
                onCheckedChange={setAllowExternalEgress}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <span>Admin consent acknowledged (audit logged)</span>
              <Switch
                data-testid="rag-egress-consent-toggle"
                checked={adminConsentAcknowledged}
                ariaLabel="Acknowledge external provider admin consent"
                onCheckedChange={setAdminConsentAcknowledged}
              />
            </div>

            <div>
              <label
                htmlFor="rag-egress-allowed-domains"
                className="mb-1 block text-[11px] font-medium"
              >
                Allowed External Domains (comma-separated)
              </label>
              <input
                id="rag-egress-allowed-domains"
                data-testid="rag-egress-allowed-domains"
                type="text"
                value={allowedDomainsText}
                onChange={(e) => setAllowedDomainsText(e.target.value)}
                placeholder="api.openai.com, api.voyageai.com"
                className="h-8 w-full rounded-[6px] border bg-transparent px-2.5 text-xs outline-none focus:border-[#2383e2]"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="font-medium">Disable external embeddings workspace-wide</div>
            <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              Hard-block external embedding egress across all pages (local self-hosted providers
              remain permitted).
            </div>
          </div>
          <Switch
            data-testid="rag-disable-external-workspace-toggle"
            checked={disableExternalEmbeddings}
            ariaLabel="Disable external embeddings workspace-wide"
            onCheckedChange={setDisableExternalEmbeddings}
          />
        </div>

        <div className="space-y-2 border-t pt-2.5" style={{ borderColor: 'var(--yesson-border)' }}>
          <div className="font-medium">Per-Teamspace External Embedding Opt-Out</div>
          {teamspaces.length === 0 ? (
            <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              No teamspaces configured in this workspace yet.
            </div>
          ) : (
            <div className="space-y-1.5">
              {teamspaces.map((ts) => {
                const isOptedOut = optedOutTeamspaceIds.includes(ts.id);
                return (
                  <div
                    key={ts.id}
                    className="flex items-center justify-between gap-3 rounded-md border px-2.5 py-1.5"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{ts.name}</div>
                      <div className="text-[10.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        {disableExternalEmbeddings || isOptedOut
                          ? 'Opted out of external embedding APIs'
                          : 'Follows workspace embedding policy'}
                      </div>
                    </div>
                    <Switch
                      data-testid={`rag-teamspace-optout-${ts.id}`}
                      checked={disableExternalEmbeddings || isOptedOut}
                      disabled={disableExternalEmbeddings}
                      ariaLabel={`Opt out teamspace ${ts.name} from external embeddings`}
                      onCheckedChange={(checked) => toggleTeamspaceOptOut(ts.id, checked)}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 4. VectorStore Configuration */}
      <div
        className="rounded-lg border p-3.5 space-y-2.5"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div className="font-medium text-[12.5px]">Vector Store Backend</div>
        <label htmlFor="rag-vector-store-kind" className="block text-[11px] font-medium">
          Storage Engine
        </label>
        <select
          id="rag-vector-store-kind"
          data-testid="rag-vector-store-kind-select"
          value={vectorStoreKind}
          onChange={(e) => setVectorStoreKind(e.target.value as RagVectorStoreKind)}
          className="h-8 w-full rounded-[6px] border px-2.5 text-xs outline-none focus:border-[#2383e2]"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg)',
            color: 'var(--yesson-text)',
          }}
        >
          <option value="pgvector">
            Built-in PostgreSQL pgvector (Transactional ACL pre-filter, zero extra containers)
          </option>
          <option value="qdrant">
            External Qdrant (Apache-2.0 REST + mandatory Postgres ACL verification guard)
          </option>
        </select>

        {vectorStoreKind === 'qdrant' && (
          <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
            <div>
              <label htmlFor="rag-vector-store-url" className="mb-1 block text-[11px] font-medium">
                Qdrant Endpoint URL
              </label>
              <input
                id="rag-vector-store-url"
                data-testid="rag-vector-store-url"
                type="url"
                value={vectorStoreUrl}
                onChange={(e) => setVectorStoreUrl(e.target.value)}
                placeholder="http://127.0.0.1:6333"
                className="h-8 w-full rounded-[6px] border bg-transparent px-2.5 text-xs outline-none focus:border-[#2383e2]"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </div>
            <div>
              <label
                htmlFor="rag-vector-store-collection"
                className="mb-1 block text-[11px] font-medium"
              >
                Collection Name
              </label>
              <input
                id="rag-vector-store-collection"
                data-testid="rag-vector-store-collection"
                type="text"
                value={vectorStoreCollection}
                onChange={(e) => setVectorStoreCollection(e.target.value)}
                placeholder="yesson_rag_chunks"
                className="h-8 w-full rounded-[6px] border bg-transparent px-2.5 text-xs outline-none focus:border-[#2383e2]"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </div>
            <div className="sm:col-span-2">
              <div className="mb-1 flex items-center justify-between gap-2">
                <label htmlFor="rag-vector-store-api-key" className="text-[11px] font-medium">
                  Qdrant API Key (optional)
                </label>
                {config.vector_store_has_api_key && !clearVectorStoreApiKey && (
                  <div className="flex items-center gap-2 text-[11px]">
                    <span style={{ color: 'var(--yesson-text-muted)' }}>
                      Saved: {config.vector_store_api_key_prefix ?? '••••'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setClearVectorStoreApiKey(true)}
                      className="underline cursor-pointer"
                    >
                      Clear key
                    </button>
                  </div>
                )}
              </div>
              <input
                id="rag-vector-store-api-key"
                data-testid="rag-vector-store-api-key"
                type="password"
                autoComplete="new-password"
                value={vectorStoreApiKeyDraft}
                onChange={(e) => {
                  setVectorStoreApiKeyDraft(e.target.value);
                  setClearVectorStoreApiKey(false);
                }}
                placeholder={
                  config.vector_store_has_api_key
                    ? 'Leave blank to keep saved key'
                    : 'Optional Qdrant API key'
                }
                className="h-8 w-full rounded-[6px] border bg-transparent px-2.5 text-xs outline-none focus:border-[#2383e2]"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </div>
          </div>
        )}

        <div className="flex justify-end pt-1">
          <Button
            type="button"
            size="sm"
            variant="primary"
            data-testid="rag-save-config-btn"
            disabled={saving}
            onClick={() => void handleSaveConfig()}
          >
            {saving ? 'Saving…' : 'Save Search & RAG Settings'}
          </Button>
        </div>
      </div>

      {statusMessage && (
        <div
          data-testid="rag-config-status"
          className="flex items-center gap-1.5 rounded-md border border-emerald-600/40 bg-emerald-500/10 px-3 py-2 text-emerald-800 dark:text-emerald-300"
        >
          <Check size={13} />
          <span>{statusMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div
          data-testid="rag-config-error"
          role="alert"
          className="rounded-md border border-red-600/40 bg-red-500/10 px-3 py-2 text-red-700 dark:text-red-300"
        >
          {errorMessage}
        </div>
      )}

      {/* 5. Resumable Backfill Controls & Telemetry */}
      <div
        className="rounded-lg border p-3.5 space-y-3"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-medium text-[12.5px]">Resumable Workspace Backfill</div>
            <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              Rate-throttled, crash-resumable background indexing preserving unchanged chunk hashes.
            </div>
          </div>
          {isRemoteWorkspace && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-testid="rag-refresh-backfill-btn"
              onClick={() => void refreshJobs()}
            >
              <RefreshCw size={12} className="mr-1" />
              Refresh
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div>
            <label htmlFor="rag-backfill-trigger" className="mb-1 block text-[11px] font-medium">
              Trigger Reason
            </label>
            <select
              id="rag-backfill-trigger"
              data-testid="rag-backfill-trigger-select"
              value={backfillTrigger}
              onChange={(e) => setBackfillTrigger(e.target.value as RagBackfillTrigger)}
              className="h-8 w-full rounded-[6px] border px-2 text-xs outline-none"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg)',
                color: 'var(--yesson-text)',
              }}
            >
              <option value="manual">Manual backfill</option>
              <option value="reindex_workspace">Full workspace reindex</option>
              <option value="provider_change">Provider change</option>
              <option value="dimension_change">Dimension change</option>
            </select>
          </div>

          <div>
            <label htmlFor="rag-backfill-rpm" className="mb-1 block text-[11px] font-medium">
              Rate Limit (req / min)
            </label>
            <input
              id="rag-backfill-rpm"
              data-testid="rag-backfill-rpm-input"
              type="number"
              min={1}
              max={10000}
              value={rateLimitRpm}
              onChange={(e) => setRateLimitRpm(e.target.value)}
              className="h-8 w-full rounded-[6px] border bg-transparent px-2.5 text-xs outline-none"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
          </div>

          <div className="flex items-end justify-between gap-2">
            <div className="flex items-center gap-2 pb-1">
              <Switch
                data-testid="rag-backfill-force-toggle"
                checked={forceReembed}
                ariaLabel="Force re-embed unchanged chunks"
                onCheckedChange={setForceReembed}
              />
              <span className="text-[11px]">Force re-embed</span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="primary"
              data-testid="rag-start-backfill-btn"
              disabled={startingBackfill || !config.enabled || hasActiveBackfill}
              onClick={() => void handleStartBackfill()}
            >
              {startingBackfill ? 'Starting…' : 'Start Backfill'}
            </Button>
          </div>
        </div>

        {backfillFeedback && (
          <div data-testid="rag-backfill-feedback" className="text-[11px] font-medium">
            {backfillFeedback}
          </div>
        )}

        <div data-testid="rag-backfill-jobs-list" className="space-y-2">
          {jobs.length === 0 ? (
            <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              No backfill jobs started yet.
            </div>
          ) : (
            jobs.map((job) => {
              const pct = computeBackfillProgressPercent(job);
              const isBusy = controllingJobId === job.id;
              return (
                <div
                  key={job.id}
                  data-testid={`rag-backfill-job-${job.id}`}
                  className="rounded-md border p-2.5 space-y-2"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        data-testid={`rag-backfill-status-${job.id}`}
                        className="rounded border px-1.5 py-0.5 text-[10.5px] font-semibold"
                        style={{ borderColor: 'var(--yesson-border)' }}
                      >
                        {BACKFILL_STATUS_LABELS[job.status]}
                      </span>
                      <span className="font-medium">
                        {job.telemetry.pages_processed} / {job.telemetry.pages_total} pages ({pct}%)
                      </span>
                      <span style={{ color: 'var(--yesson-text-muted)' }}>
                        · {job.rate_limit_rpm} RPM
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {(job.status === 'pending' || job.status === 'running') && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          data-testid={`rag-backfill-pause-${job.id}`}
                          disabled={isBusy}
                          onClick={() => void handleControlJob(job.id, 'pause')}
                        >
                          <Pause size={11} className="mr-1" />
                          Pause
                        </Button>
                      )}
                      {(job.status === 'paused' || job.status === 'failed') && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          data-testid={`rag-backfill-resume-${job.id}`}
                          disabled={isBusy}
                          onClick={() => void handleControlJob(job.id, 'resume')}
                        >
                          <Play size={11} className="mr-1" />
                          Resume
                        </Button>
                      )}
                      {(job.status === 'pending' ||
                        job.status === 'running' ||
                        job.status === 'paused') && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          data-testid={`rag-backfill-cancel-${job.id}`}
                          disabled={isBusy}
                          onClick={() => void handleControlJob(job.id, 'cancel')}
                        >
                          <Square size={11} className="mr-1" />
                          Cancel
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div
                    role="progressbar"
                    aria-label={`Backfill progress ${pct}%`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct}
                    className="h-1.5 w-full overflow-hidden rounded-full"
                    style={{ backgroundColor: 'var(--yesson-border)' }}
                  >
                    <div
                      className="h-full w-full origin-left bg-[#2383e2] transition-transform duration-200"
                      style={{ transform: `scaleX(${Math.min(100, Math.max(0, pct)) / 100})` }}
                    />
                  </div>

                  {/* Telemetry Summary */}
                  <div
                    className="flex flex-wrap gap-x-3 gap-y-1 text-[10.5px]"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    <span>Embedded: {job.telemetry.chunks_embedded}</span>
                    <span>Reused: {job.telemetry.chunks_reused_unchanged}</span>
                    <span>Opted-out pages: {job.telemetry.pages_skipped_egress_opt_out}</span>
                    <span>Tokens: {job.telemetry.tokens_embedded.toLocaleString()}</span>
                    <span>Est. cost: ${job.telemetry.estimated_cost_usd.toFixed(4)}</span>
                  </div>

                  {job.error_message && (
                    <div className="text-[11px] text-red-700 dark:text-red-300">
                      Error: {job.error_message}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
