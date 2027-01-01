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
import {
  AdvancedDisclosure,
  Badge,
  Button,
  Callout,
  HelpTip,
  Input,
  Select,
  SettingRow,
  SettingSection,
  Switch,
  Tabs,
} from '@yesson/ui';
import { Check, Cloud, Laptop, Pause, Play, RefreshCw, ShieldCheck, Square } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  computeBackfillProgressPercent,
  controlRagBackfill,
  createDefaultRagProviderConfig,
  detectCloudPresetFromUrl,
  detectLocalOllama,
  formatAllowedDomainsInput,
  getRagProviderConfig,
  isRagDraftDirty,
  listRagBackfillJobs,
  parseAllowedDomainsInput,
  RAG_CLOUD_PRESETS,
  RAG_LOCAL_OLLAMA_PRESET,
  type RagCloudPresetId,
  replaceCloudPresetDomain,
  startRagBackfill,
  updateRagProviderConfig,
  validateRagAdminFormDraft,
} from '../lib/rag';
import type { TeamspaceRecord } from '../types/workspace';

export interface SearchRagAdminPanelProps {
  workspaceId: string;
  actorId?: string | undefined;
  teamspaces?: readonly TeamspaceRecord[];
  isLocalOnlyMode?: boolean | undefined;
  onConnectServer?: (() => void) | undefined;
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
  isLocalOnlyMode = false,
  onConnectServer,
}: SearchRagAdminPanelProps) {
  const isRemoteWorkspace = isUuidV7(workspaceId);
  const isReadOnlyLocalMode = isLocalOnlyMode && !isRemoteWorkspace;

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
  const [cloudPreset, setCloudPreset] = useState<RagCloudPresetId>('openai');

  // Local Ollama probe state
  const [checkingOllama, setCheckingOllama] = useState(false);
  const [ollamaCheckResult, setOllamaCheckResult] = useState<{
    reachable: boolean;
    message: string;
  } | null>(null);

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

  // Backfill state (lives inside Advanced settings)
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
    if (cfg.embedding_mode === 'byo_external') {
      setCloudPreset(detectCloudPresetFromUrl(cfg.embedding_base_url ?? ''));
    }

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
            err instanceof Error ? err.message : 'Unable to load Search & Indexing settings',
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

  const isDirty = useMemo(
    () =>
      isRagDraftDirty(config, {
        enabled,
        embeddingMode,
        embeddingBaseUrl,
        embeddingModel,
        embeddingDimensions,
        embeddingApiKeyDraft,
        clearEmbeddingApiKey,
        rerankMode,
        rerankBaseUrl,
        rerankModel,
        rerankApiKeyDraft,
        clearRerankApiKey,
        vectorStoreKind,
        vectorStoreUrl,
        vectorStoreCollection,
        vectorStoreApiKeyDraft,
        clearVectorStoreApiKey,
        allowExternalEgress,
        adminConsentAcknowledged,
        allowedDomainsText,
        disableExternalEmbeddings,
        optedOutTeamspaceIds,
      }),
    [
      config,
      enabled,
      embeddingMode,
      embeddingBaseUrl,
      embeddingModel,
      embeddingDimensions,
      embeddingApiKeyDraft,
      clearEmbeddingApiKey,
      rerankMode,
      rerankBaseUrl,
      rerankModel,
      rerankApiKeyDraft,
      clearRerankApiKey,
      vectorStoreKind,
      vectorStoreUrl,
      vectorStoreCollection,
      vectorStoreApiKeyDraft,
      clearVectorStoreApiKey,
      allowExternalEgress,
      adminConsentAcknowledged,
      allowedDomainsText,
      disableExternalEmbeddings,
      optedOutTeamspaceIds,
    ],
  );

  const usesByoExternal = embeddingMode === 'byo_external' || rerankMode === 'byo_external';

  const applyOllamaPreset = () => {
    setEnabled(true);
    setEmbeddingMode(RAG_LOCAL_OLLAMA_PRESET.mode);
    setEmbeddingBaseUrl(RAG_LOCAL_OLLAMA_PRESET.baseUrl);
    setEmbeddingModel(RAG_LOCAL_OLLAMA_PRESET.model);
    setEmbeddingDimensions(String(RAG_LOCAL_OLLAMA_PRESET.dimensions));
    setAllowedDomainsText((prev) => replaceCloudPresetDomain(prev, null));
    setStatusMessage(null);
    setErrorMessage(null);
  };

  const applyCloudPreset = (providerId: RagCloudPresetId) => {
    const preset = RAG_CLOUD_PRESETS[providerId];
    setCloudPreset(providerId);
    setEnabled(true);
    setEmbeddingMode(preset.mode);
    setEmbeddingBaseUrl(preset.baseUrl);
    setEmbeddingModel(preset.model);
    setEmbeddingDimensions(String(preset.dimensions));
    setAllowedDomainsText((prev) => replaceCloudPresetDomain(prev, preset.allowedDomain));
    setDisableExternalEmbeddings(false);
    setStatusMessage(null);
    setErrorMessage(null);
  };

  const handleToggleMeaningSearch = (nextEnabled: boolean) => {
    setStatusMessage(null);
    setErrorMessage(null);
    setEnabled(nextEnabled);
    if (nextEnabled && embeddingMode === 'disabled') {
      applyOllamaPreset();
    } else if (!nextEnabled) {
      setEmbeddingMode('disabled');
      setAllowedDomainsText(formatAllowedDomainsInput(config.egress_policy.allowed_domains));
      setAllowExternalEgress(config.egress_policy.allow_external_egress);
      setAdminConsentAcknowledged(config.egress_policy.admin_consent_acknowledged);
    }
  };

  const handleDetectOllama = async () => {
    setCheckingOllama(true);
    setOllamaCheckResult(null);
    try {
      const result = await detectLocalOllama();
      setOllamaCheckResult({ reachable: result.reachable, message: result.message });
    } finally {
      setCheckingOllama(false);
    }
  };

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
    if (isReadOnlyLocalMode) return;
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
        opted_out_teamspace_ids: optedOutTeamspaceIds,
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
      const updatedLocal: RagProviderConfig = {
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
          opted_out_teamspace_ids: optedOutTeamspaceIds,
        },
        updated_at: new Date().toISOString(),
      };
      hydrateFromConfig(updatedLocal);
      setStatusMessage(`Settings saved (${embeddingMode}).`);
      return;
    }

    setSaving(true);
    try {
      const saved = await updateRagProviderConfig(workspaceId, payload, actorId);
      hydrateFromConfig(saved);
      setStatusMessage(
        saved.enabled
          ? `Saved (${saved.embedding_mode}${saved.embedding_model ? ` · ${saved.embedding_model}` : ''}).`
          : 'Saved. Meaning-based search is off; fast keyword & MCP retrieval stays active.',
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save indexing settings');
    } finally {
      setSaving(false);
    }
  };

  const handleStartBackfill = async () => {
    setErrorMessage(null);
    setBackfillFeedback(null);
    const rpm = Math.max(1, Math.min(10000, Math.trunc(Number(rateLimitRpm) || 60)));

    if (!isRemoteWorkspace) {
      setBackfillFeedback('Connect a Yesson server to run workspace indexing jobs.');
      return;
    }

    setStartingBackfill(true);
    try {
      const job = await startRagBackfill(
        workspaceId,
        {
          trigger: backfillTrigger,
          rate_limit_rpm: rpm,
          force_reembed: forceReembed,
        },
        actorId,
      );
      setJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
      setBackfillFeedback(`Backfill job queued (${job.status}) at ${job.rate_limit_rpm} req/min.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to start indexing job');
    } finally {
      setStartingBackfill(false);
    }
  };

  const handleControlJob = async (jobId: string, action: 'pause' | 'resume' | 'cancel') => {
    if (!isRemoteWorkspace) return;
    setControllingJobId(jobId);
    setErrorMessage(null);
    try {
      const updated = await controlRagBackfill(workspaceId, jobId, action, actorId);
      setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : `Failed to ${action} indexing job`);
    } finally {
      setControllingJobId(null);
    }
  };

  const savedStatusLabel = config.enabled
    ? config.embedding_mode === 'local_openai_compatible'
      ? 'Enabled · Local'
      : 'Enabled · Cloud'
    : 'Disabled · 0 outbound calls';

  const simpleSourceTab = embeddingMode === 'byo_external' ? 'cloud' : 'ollama';
  const activeCloudPresetInfo = RAG_CLOUD_PRESETS[cloudPreset];
  const simpleConsentChecked = allowExternalEgress && adminConsentAcknowledged;

  return (
    <div data-testid="search-rag-admin-panel" className="space-y-5 text-xs">
      {/* 1. Built-in AI Search & Retrieval (MCP) Status Header */}
      <div
        data-testid="rag-mcp-ready-card"
        className="rounded-lg border p-3.5 space-y-2"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck size={15} style={{ color: 'var(--yesson-status-ok-fg)' }} />
            <span className="text-[13px] font-semibold">AI Search &amp; Retrieval (MCP)</span>
            <Badge variant="ok" dot data-testid="rag-mcp-ready-badge">
              Ready
            </Badge>
            <HelpTip
              title="What connected AI tools get automatically"
              content="Whenever you connect Claude, ChatGPT, Cursor, or another MCP client in Settings → Connections, Yesson handles retrieval automatically — no endpoint URL or model setup required."
              items={[
                'Fast keyword & heading search across large workspaces',
                'Compact page outlines & exact block citations (forced-truth provenance)',
                'Link-graph navigation across backlinks and database relations',
                'Strict workspace & page permission enforcement on every result',
              ]}
              ariaLabel="About automatic AI search and retrieval"
            />
          </div>

          {isDirty && !isReadOnlyLocalMode && (
            <Badge variant="warn" data-testid="rag-unsaved-badge">
              Unsaved changes
            </Badge>
          )}
        </div>

        <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
          Connected AI assistants automatically get fast keyword search, page outlines, exact block
          citations, and workspace permission enforcement — zero setup required.
        </p>
      </div>

      {/* Local-Only Mode Notice */}
      {isReadOnlyLocalMode && (
        <Callout
          variant="info"
          title="Connect a server for meaning-based indexing"
          data-testid="rag-local-only-notice"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              In Local-only mode, quick search runs directly on this device with zero network calls.
              Server-side indexing and optional meaning-based search become available once connected
              to a Yesson server.
            </span>
            {onConnectServer && (
              <Button size="sm" variant="secondary" onClick={onConnectServer}>
                Connect server…
              </Button>
            )}
          </div>
        </Callout>
      )}

      {loading && (
        <div
          className="flex items-center gap-2 text-xs"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <RefreshCw size={13} className="animate-spin" />
          <span>Loading search &amp; indexing settings…</span>
        </div>
      )}

      {errorMessage && (
        <Callout variant="critical" data-testid="rag-config-error">
          {errorMessage}
        </Callout>
      )}

      {statusMessage && (
        <Callout
          variant="info"
          icon={<Check size={14} style={{ color: 'var(--yesson-status-ok-fg)' }} />}
          data-testid="rag-config-status"
        >
          {statusMessage}
        </Callout>
      )}

      {/* 2. Calm Simple Default Layer: Optional Meaning-Based Search */}
      {!isReadOnlyLocalMode && (
        <SettingSection
          title={
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span>Meaning-based search (optional)</span>
              <Badge variant={config.enabled ? 'ok' : 'neutral'} dot data-testid="rag-status-badge">
                {savedStatusLabel}
              </Badge>
              <HelpTip
                content="Finds related notes by concept even when you don't type the exact words. Off by default with zero external network calls."
                ariaLabel="About meaning-based search"
              />
            </span>
          }
          description="Match notes by concept as well as exact keywords. Completely optional."
        >
          <SettingRow
            title="Enable meaning-based search"
            description={
              enabled
                ? 'Choose where text is indexed: privately on this computer or with a cloud provider.'
                : 'Off by default. Fast keyword search and MCP retrieval remain active.'
            }
            control={
              <Switch
                data-testid="rag-enabled-switch"
                checked={enabled}
                onCheckedChange={handleToggleMeaningSearch}
                ariaLabel="Enable meaning-based search"
              />
            }
          />

          {enabled && (
            <div className="py-3 space-y-3.5" data-testid="rag-simple-presets">
              <div className="space-y-1.5">
                <div className="text-[12px] font-medium">Where should indexing run?</div>
                <Tabs
                  variant="segmented"
                  ariaLabel="Meaning-based search engine"
                  value={simpleSourceTab}
                  onValueChange={(val) => {
                    if (val === 'ollama') {
                      applyOllamaPreset();
                    } else {
                      applyCloudPreset(cloudPreset);
                    }
                  }}
                  options={[
                    {
                      value: 'ollama',
                      label: 'On this computer (Ollama)',
                      icon: <Laptop size={12.5} />,
                      'data-testid': 'rag-preset-ollama',
                    },
                    {
                      value: 'cloud',
                      label: 'Cloud provider',
                      icon: <Cloud size={12.5} />,
                      'data-testid': 'rag-preset-cloud',
                    },
                  ]}
                />
              </div>

              {simpleSourceTab === 'ollama' ? (
                <div
                  className="rounded-lg border p-3 space-y-2.5"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg-subtle)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="text-[12px] font-medium">
                        Private local indexing via Ollama
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        Your notes never leave your computer. Uses{' '}
                        <span className="font-mono">{embeddingModel || 'nomic-embed-text'}</span>{' '}
                        automatically.
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      data-testid="rag-detect-ollama-btn"
                      disabled={checkingOllama}
                      onClick={() => void handleDetectOllama()}
                    >
                      <RefreshCw size={12} className={checkingOllama ? 'animate-spin' : ''} />
                      {checkingOllama ? 'Checking…' : 'Detect local Ollama'}
                    </Button>
                  </div>
                  {ollamaCheckResult && (
                    <div
                      data-testid="rag-ollama-detect-result"
                      className="text-[11px] font-medium"
                      style={{
                        color: ollamaCheckResult.reachable
                          ? 'var(--yesson-status-ok-fg)'
                          : 'var(--yesson-status-warn-fg)',
                      }}
                    >
                      {ollamaCheckResult.message}
                    </div>
                  )}
                </div>
              ) : (
                <div
                  className="rounded-lg border p-3 space-y-3"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg-subtle)',
                  }}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium">Provider</label>
                      <Select
                        data-testid="rag-cloud-provider-select"
                        ariaLabel="Cloud indexing provider"
                        size="md"
                        fullWidth
                        value={cloudPreset}
                        onValueChange={(val) => applyCloudPreset(val as RagCloudPresetId)}
                        options={[
                          {
                            value: 'openai',
                            label: 'OpenAI',
                            description: 'text-embedding-3-small (1536 dims)',
                          },
                          {
                            value: 'voyage',
                            label: 'Voyage AI',
                            description: 'voyage-3-lite (1024 dims)',
                          },
                          {
                            value: 'cohere',
                            label: 'Cohere',
                            description: 'embed-english-v3.0 (1024 dims)',
                          },
                        ]}
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-medium">
                        {activeCloudPresetInfo.label} API key
                        {config.embedding_has_api_key && (
                          <span
                            className="ml-1.5 font-normal"
                            style={{ color: 'var(--yesson-status-ok-fg)' }}
                          >
                            (Saved)
                          </span>
                        )}
                      </label>
                      <Input
                        type="password"
                        inputSize="md"
                        aria-label={`${activeCloudPresetInfo.label} API key`}
                        data-testid="rag-simple-api-key"
                        value={embeddingApiKeyDraft}
                        onChange={(e) => {
                          setEmbeddingApiKeyDraft(e.target.value);
                          setClearEmbeddingApiKey(false);
                        }}
                        placeholder={
                          config.embedding_has_api_key
                            ? 'Leave blank to keep saved key'
                            : 'Paste your API key'
                        }
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-1">
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium">
                        Allow sending workspace text to {activeCloudPresetInfo.label}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        Required before your server sends note snippets to{' '}
                        <span className="font-mono">{activeCloudPresetInfo.allowedDomain}</span>.
                        Encrypted at rest on your server.
                      </div>
                    </div>
                    <Switch
                      data-testid="rag-simple-consent-switch"
                      checked={simpleConsentChecked}
                      onCheckedChange={(checked) => {
                        setAllowExternalEgress(checked);
                        setAdminConsentAcknowledged(checked);
                        if (checked) setDisableExternalEmbeddings(false);
                      }}
                      ariaLabel={`Allow sending text to ${activeCloudPresetInfo.label}`}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </SettingSection>
      )}

      {/* 3. Teamspace Privacy Opt-Out */}
      {!isReadOnlyLocalMode && teamspaces.length > 0 && (
        <SettingSection
          title="Exclude private teamspaces"
          description="Keep sensitive teamspaces out of meaning-based indexing. Keyword search still respects permissions."
        >
          {teamspaces.map((ts) => {
            const optedOut = optedOutTeamspaceIds.includes(ts.id);
            return (
              <SettingRow
                key={ts.id}
                title={
                  <span className="inline-flex items-center gap-1.5">
                    <span>{ts.icon || '📁'}</span>
                    <span>{ts.name}</span>
                  </span>
                }
                description={optedOut ? 'Excluded from meaning-based indexing' : 'Included'}
                control={
                  <Switch
                    data-testid={`rag-teamspace-optout-${ts.id}`}
                    checked={optedOut}
                    onCheckedChange={(checked) => toggleTeamspaceOptOut(ts.id, checked)}
                    ariaLabel={`Exclude ${ts.name} from meaning-based indexing`}
                  />
                }
              />
            );
          })}
        </SettingSection>
      )}

      {/* Immediately Visible Save / Discard Bar (eliminates saved-vs-draft contradiction) */}
      {!isReadOnlyLocalMode && (
        <div
          data-testid="rag-save-bar"
          className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
          style={{ borderColor: 'var(--yesson-border-subtle, var(--yesson-border))' }}
        >
          <span className="text-[11.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {isDirty
              ? 'You have unsaved changes. Save to apply.'
              : 'All search & indexing settings are saved.'}
          </span>
          <div className="flex items-center gap-2">
            {isDirty && (
              <Button
                size="md"
                variant="secondary"
                data-testid="rag-discard-config-btn"
                disabled={saving}
                onClick={() => {
                  hydrateFromConfig(config);
                  setErrorMessage(null);
                  setStatusMessage(null);
                }}
              >
                Discard
              </Button>
            )}
            <Button
              size="md"
              variant="primary"
              data-testid="rag-save-config-btn"
              disabled={saving}
              onClick={() => void handleSaveConfig()}
            >
              <Check size={13} />
              {saving ? 'Saving…' : 'Save settings'}
            </Button>
          </div>
        </div>
      )}

      {/* 4. Power-User Collapsible Advanced Indexing & Vector Settings */}
      {!isReadOnlyLocalMode && (
        <AdvancedDisclosure
          label="Advanced indexing & vector settings"
          description="Custom endpoint URL, dimensions, reranker, Qdrant & backfill"
          data-testid="rag-advanced-settings"
        >
          {/* Custom Embedding Endpoint & Dimensions */}
          <div
            className="rounded-lg border p-3.5 space-y-3"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="flex items-center gap-1.5 font-semibold text-[12px]">
              <span>Custom embedding endpoint</span>
              <HelpTip
                content="Connect any OpenAI-compatible /v1/embeddings endpoint (Ollama, LM Studio, TEI, vLLM, OpenAI, Voyage, or Cohere)."
                ariaLabel="About custom embedding endpoints"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium">Provider mode</label>
                <Select
                  data-testid="rag-embedding-mode-select"
                  ariaLabel="Embedding provider mode"
                  size="md"
                  fullWidth
                  value={embeddingMode}
                  onValueChange={(nextMode) => {
                    const typed = nextMode as RagEmbeddingProviderMode;
                    setEmbeddingMode(typed);
                    if (typed === 'disabled') {
                      setEnabled(false);
                    } else {
                      setEnabled(true);
                      if (typed === 'local_openai_compatible' && !embeddingBaseUrl) {
                        setEmbeddingBaseUrl(RAG_LOCAL_OLLAMA_PRESET.baseUrl);
                        setEmbeddingModel(RAG_LOCAL_OLLAMA_PRESET.model);
                        setEmbeddingDimensions(String(RAG_LOCAL_OLLAMA_PRESET.dimensions));
                      } else if (typed === 'byo_external' && !embeddingBaseUrl) {
                        const preset = RAG_CLOUD_PRESETS.openai;
                        setEmbeddingBaseUrl(preset.baseUrl);
                        setEmbeddingModel(preset.model);
                        setEmbeddingDimensions(String(preset.dimensions));
                      }
                    }
                  }}
                  options={[
                    { value: 'disabled', label: 'Disabled (keyword search only)' },
                    {
                      value: 'local_openai_compatible',
                      label: 'Local / Self-Hosted (Ollama / LM Studio / TEI)',
                    },
                    {
                      value: 'byo_external',
                      label: 'BYO External Cloud (OpenAI / Voyage / Cohere)',
                    },
                  ]}
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium">Vector dimensions</label>
                <Input
                  type="number"
                  inputSize="md"
                  aria-label="Vector dimensions"
                  data-testid="rag-embedding-dimensions"
                  min={1}
                  max={8192}
                  disabled={embeddingMode === 'disabled'}
                  value={embeddingDimensions}
                  onChange={(e) => setEmbeddingDimensions(e.target.value)}
                  placeholder="768 or 1536"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium">Endpoint base URL</label>
                <Input
                  type="url"
                  inputSize="md"
                  aria-label="Embedding endpoint base URL"
                  data-testid="rag-embedding-base-url"
                  disabled={embeddingMode === 'disabled'}
                  value={embeddingBaseUrl}
                  onChange={(e) => setEmbeddingBaseUrl(e.target.value)}
                  placeholder={
                    embeddingMode === 'byo_external'
                      ? 'https://api.openai.com/v1'
                      : 'http://127.0.0.1:11434/v1'
                  }
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium">Model name</label>
                <Input
                  type="text"
                  inputSize="md"
                  aria-label="Embedding model name"
                  data-testid="rag-embedding-model"
                  disabled={embeddingMode === 'disabled'}
                  value={embeddingModel}
                  onChange={(e) => setEmbeddingModel(e.target.value)}
                  placeholder={
                    embeddingMode === 'byo_external' ? 'text-embedding-3-small' : 'nomic-embed-text'
                  }
                />
              </div>
            </div>

            {embeddingMode !== 'disabled' && (
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="password"
                  inputSize="md"
                  aria-label="Embedding API key"
                  data-testid="rag-embedding-api-key"
                  value={embeddingApiKeyDraft}
                  onChange={(e) => {
                    setEmbeddingApiKeyDraft(e.target.value);
                    setClearEmbeddingApiKey(false);
                  }}
                  placeholder={
                    config.embedding_has_api_key
                      ? `Stored key (${config.embedding_api_key_prefix ?? '••••'}) — enter new key to replace`
                      : 'Optional API key (stored encrypted on server)'
                  }
                  className="flex-1 min-w-[220px]"
                />
                {config.embedding_has_api_key && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setClearEmbeddingApiKey((prev) => !prev);
                      setEmbeddingApiKeyDraft('');
                    }}
                  >
                    {clearEmbeddingApiKey ? 'Keep stored key' : 'Clear key'}
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Optional Reranker */}
          <div
            className="rounded-lg border p-3.5 space-y-3"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="flex items-center gap-1.5 font-semibold text-[12px]">
              <span>Result reranker (optional)</span>
              <HelpTip
                content="Re-scores top candidate chunks with a cross-encoder model for higher relevance on large workspaces."
                ariaLabel="About result reranking"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium">Reranker mode</label>
                <Select
                  data-testid="rag-rerank-mode-select"
                  ariaLabel="Reranker mode"
                  size="md"
                  fullWidth
                  value={rerankMode}
                  onValueChange={(v) => setRerankMode(v as RagRerankProviderMode)}
                  options={[
                    { value: 'disabled', label: 'Disabled (hybrid ranking only)' },
                    { value: 'local_openai_compatible', label: 'Local / Self-Hosted Reranker' },
                    { value: 'byo_external', label: 'BYO External Reranker (Cohere / Jina)' },
                  ]}
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium">Reranker model</label>
                <Input
                  type="text"
                  inputSize="md"
                  aria-label="Reranker model name"
                  data-testid="rag-rerank-model"
                  disabled={rerankMode === 'disabled'}
                  value={rerankModel}
                  onChange={(e) => setRerankModel(e.target.value)}
                  placeholder="bge-reranker-v2-m3"
                />
              </div>

              {rerankMode !== 'disabled' && (
                <>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium">Reranker endpoint URL</label>
                    <Input
                      type="url"
                      inputSize="md"
                      aria-label="Reranker endpoint URL"
                      data-testid="rag-rerank-base-url"
                      value={rerankBaseUrl}
                      onChange={(e) => setRerankBaseUrl(e.target.value)}
                      placeholder="http://127.0.0.1:8081/v1"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium">Reranker API key</label>
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="password"
                        inputSize="md"
                        aria-label="Reranker API key"
                        data-testid="rag-rerank-api-key"
                        value={rerankApiKeyDraft}
                        onChange={(e) => {
                          setRerankApiKeyDraft(e.target.value);
                          setClearRerankApiKey(false);
                        }}
                        placeholder={
                          config.rerank_has_api_key ? 'Leave blank to keep saved key' : 'Optional'
                        }
                      />
                      {config.rerank_has_api_key && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setClearRerankApiKey((prev) => !prev);
                            setRerankApiKeyDraft('');
                          }}
                        >
                          {clearRerankApiKey ? 'Keep' : 'Clear'}
                        </Button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Vector Store Backend */}
          <div
            className="rounded-lg border p-3.5 space-y-3"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[12px]">Vector store backend</span>
              <Badge variant={config.pgvector_available ? 'ok' : 'neutral'}>
                {config.pgvector_available ? 'pgvector active' : 'PostgreSQL fallback'}
              </Badge>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium">Vector store</label>
                <Select
                  data-testid="rag-vector-store-kind-select"
                  ariaLabel="Vector store backend"
                  size="md"
                  fullWidth
                  value={vectorStoreKind}
                  onValueChange={(v) => setVectorStoreKind(v as RagVectorStoreKind)}
                  options={[
                    { value: 'pgvector', label: 'Built-in PostgreSQL pgvector (default)' },
                    { value: 'qdrant', label: 'External Qdrant (optional sidecar)' },
                  ]}
                />
              </div>

              {vectorStoreKind === 'qdrant' && (
                <>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium">Qdrant URL</label>
                    <Input
                      type="url"
                      inputSize="md"
                      aria-label="Qdrant URL"
                      data-testid="rag-vector-store-url"
                      value={vectorStoreUrl}
                      onChange={(e) => setVectorStoreUrl(e.target.value)}
                      placeholder="http://127.0.0.1:6333"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium">Collection name</label>
                    <Input
                      type="text"
                      inputSize="md"
                      aria-label="Qdrant collection name"
                      data-testid="rag-vector-store-collection"
                      value={vectorStoreCollection}
                      onChange={(e) => setVectorStoreCollection(e.target.value)}
                      placeholder="yesson_rag_chunks"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium">Qdrant API key</label>
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="password"
                        inputSize="md"
                        aria-label="Qdrant API key"
                        data-testid="rag-vector-store-api-key"
                        value={vectorStoreApiKeyDraft}
                        onChange={(e) => {
                          setVectorStoreApiKeyDraft(e.target.value);
                          setClearVectorStoreApiKey(false);
                        }}
                        placeholder={
                          config.vector_store_has_api_key
                            ? 'Leave blank to keep saved key'
                            : 'Optional'
                        }
                      />
                      {config.vector_store_has_api_key && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setClearVectorStoreApiKey((prev) => !prev);
                            setVectorStoreApiKeyDraft('');
                          }}
                        >
                          {clearVectorStoreApiKey ? 'Keep' : 'Clear'}
                        </Button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Outbound Domain Allowlist & Egress Guardrails */}
          <div
            className="rounded-lg border p-3.5 space-y-3"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="font-semibold text-[12px]">Outbound domain allowlist &amp; safety</div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11.5px]">Allow outbound requests to approved domains</span>
                <Switch
                  data-testid="rag-allow-external-egress"
                  checked={allowExternalEgress}
                  onCheckedChange={setAllowExternalEgress}
                  ariaLabel="Allow external egress"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11.5px]">Admin consent for external provider egress</span>
                <Switch
                  data-testid="rag-admin-consent"
                  checked={adminConsentAcknowledged}
                  onCheckedChange={setAdminConsentAcknowledged}
                  ariaLabel="Confirm admin consent"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11.5px]">
                  Block external cloud embeddings workspace-wide
                </span>
                <Switch
                  data-testid="rag-disable-external-embeddings"
                  checked={disableExternalEmbeddings}
                  onCheckedChange={setDisableExternalEmbeddings}
                  ariaLabel="Block external embeddings"
                />
              </div>

              {(usesByoExternal || allowedDomainsText.length > 0) && (
                <div className="space-y-1 pt-1">
                  <label className="text-[11px] font-medium">
                    Approved domains (comma-separated)
                  </label>
                  <Input
                    type="text"
                    inputSize="md"
                    aria-label="Approved outbound domains"
                    data-testid="rag-allowed-domains-input"
                    value={allowedDomainsText}
                    onChange={(e) => setAllowedDomainsText(e.target.value)}
                    placeholder="api.openai.com, api.voyageai.com"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Indexing Backfill & Job Telemetry */}
          <div
            className="rounded-lg border p-3.5 space-y-3"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-[12px]">Index backfill &amp; jobs</div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void refreshJobs()}
                disabled={!isRemoteWorkspace}
              >
                <RefreshCw size={12} />
                Refresh jobs
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-medium">Trigger</label>
                <Select
                  data-testid="rag-backfill-trigger-select"
                  ariaLabel="Backfill trigger"
                  size="md"
                  fullWidth
                  value={backfillTrigger}
                  onValueChange={(v) => setBackfillTrigger(v as RagBackfillTrigger)}
                  options={[
                    { value: 'manual', label: 'Manual backfill' },
                    { value: 'model_migration', label: 'Model change re-index' },
                    { value: 'initial_enable', label: 'Initial setup' },
                  ]}
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium">Rate limit (req/min)</label>
                <Input
                  type="number"
                  inputSize="md"
                  aria-label="Backfill rate limit requests per minute"
                  data-testid="rag-backfill-rpm-input"
                  min={1}
                  max={10000}
                  value={rateLimitRpm}
                  onChange={(e) => setRateLimitRpm(e.target.value)}
                />
              </div>

              <div className="flex items-end justify-between gap-2 pb-1">
                <span className="text-[11.5px]">Force re-index unchanged</span>
                <Switch
                  data-testid="rag-force-reembed-switch"
                  checked={forceReembed}
                  onCheckedChange={setForceReembed}
                  ariaLabel="Force re-index unchanged pages"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Unchanged pages are skipped automatically unless force re-index is on.
              </span>
              <Button
                size="sm"
                variant="secondary"
                data-testid="rag-start-backfill-btn"
                disabled={startingBackfill || !config.enabled}
                onClick={() => void handleStartBackfill()}
              >
                <Play size={12} />
                {startingBackfill ? 'Starting…' : 'Start backfill'}
              </Button>
            </div>

            {backfillFeedback && (
              <Callout variant="info" data-testid="rag-backfill-feedback">
                {backfillFeedback}
              </Callout>
            )}

            <div data-testid="rag-backfill-jobs-list" className="space-y-2">
              {jobs.length === 0 ? (
                <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  No backfill jobs have been run yet.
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
                        backgroundColor: 'var(--yesson-bg-subtle)',
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Badge
                            variant={
                              job.status === 'completed'
                                ? 'ok'
                                : job.status === 'failed'
                                  ? 'critical'
                                  : job.status === 'paused'
                                    ? 'warn'
                                    : 'info'
                            }
                          >
                            {BACKFILL_STATUS_LABELS[job.status]}
                          </Badge>
                          <span className="font-mono text-[11px]">
                            {job.embedding_model ?? 'default'} ({pct}%)
                          </span>
                        </div>

                        <div className="flex items-center gap-1">
                          {(job.status === 'pending' || job.status === 'running') && (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={isBusy}
                              onClick={() => void handleControlJob(job.id, 'pause')}
                            >
                              <Pause size={11} />
                              Pause
                            </Button>
                          )}
                          {job.status === 'paused' && (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={isBusy}
                              onClick={() => void handleControlJob(job.id, 'resume')}
                            >
                              <Play size={11} />
                              Resume
                            </Button>
                          )}
                          {(job.status === 'pending' ||
                            job.status === 'running' ||
                            job.status === 'paused') && (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={isBusy}
                              onClick={() => void handleControlJob(job.id, 'cancel')}
                            >
                              <Square size={11} />
                              Cancel
                            </Button>
                          )}
                        </div>
                      </div>

                      <div
                        className="h-1.5 w-full overflow-hidden rounded-full"
                        style={{ backgroundColor: 'var(--yesson-border)' }}
                      >
                        <div
                          className="h-full transition-opacity"
                          style={{
                            width: `${pct}%`,
                            backgroundColor: 'var(--yesson-accent)',
                          }}
                        />
                      </div>

                      <div
                        className="flex flex-wrap gap-x-3 gap-y-1 text-[10.5px]"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        <span>
                          Pages: {job.telemetry.pages_processed}/{job.telemetry.pages_total}
                        </span>
                        <span>Chunks indexed: {job.telemetry.chunks_embedded}</span>
                        <span>Reused: {job.telemetry.chunks_reused_unchanged}</span>
                        <span>Tokens: {job.telemetry.tokens_embedded.toLocaleString()}</span>
                        {job.telemetry.estimated_cost_usd > 0 && (
                          <span>Est. cost: ${job.telemetry.estimated_cost_usd.toFixed(4)}</span>
                        )}
                      </div>

                      {job.error_message && (
                        <div className="text-[11px]" style={{ color: 'var(--yesson-danger)' }}>
                          {job.error_message}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </AdvancedDisclosure>
      )}
    </div>
  );
}
