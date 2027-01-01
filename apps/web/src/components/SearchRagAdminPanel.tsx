import {
  isUuidV7,
  type RagBackfillJob,
  type RagBackfillTrigger,
  type RagChunkItem,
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
import {
  Check,
  Cloud,
  Copy,
  Database,
  FolderOpen,
  Laptop,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type DesktopLocalDbInfo,
  hostGetLocalDbInfo,
  hostOpenDataDir,
  hostStart,
  isDesktopTauri,
} from '../lib/desktop-bridge';
import { formatNumber } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';
import {
  buildLocalMcpConfigSnippet,
  computeBackfillProgressPercent,
  controlRagBackfill,
  createDefaultRagProviderConfig,
  deleteRagChunk,
  detectCloudPresetFromUrl,
  detectLocalOllama,
  formatAllowedDomainsInput,
  getRagProviderConfig,
  isLoopbackServerOrigin,
  isRagDraftDirty,
  listRagBackfillJobs,
  listRagChunks,
  parseAllowedDomainsInput,
  RAG_CLOUD_PRESETS,
  RAG_LOCAL_OLLAMA_PRESET,
  type RagCloudPresetId,
  replaceCloudPresetDomain,
  startRagBackfill,
  updateRagChunk,
  updateRagProviderConfig,
  validateRagAdminFormDraft,
} from '../lib/rag';
import { getApiBaseUrl, getConfiguredServerOrigin } from '../lib/server-config';
import type { TeamspaceRecord } from '../types/workspace';

export interface SearchRagAdminPanelProps {
  workspaceId: string;
  actorId?: string | undefined;
  teamspaces?: readonly TeamspaceRecord[];
  isLocalOnlyMode?: boolean | undefined;
  isConnectedToServer?: boolean | undefined;
  onConnectServer?: (() => void) | undefined;
}

const BACKFILL_STATUS_LABELS: Record<RagBackfillJob['status'], MessageKey> = {
  pending: 'rag.queued',
  running: 'rag.running',
  paused: 'automations.paused',
  completed: 'rag.completed',
  failed: 'common.failed',
  cancelled: 'rag.cancelled',
};

const FAILED_JOB_ACTION_LABELS = {
  pause: 'rag.failedToPauseJob',
  resume: 'rag.failedToResumeJob',
  cancel: 'rag.failedToCancelJob',
} as const;

export function SearchRagAdminPanel({
  workspaceId,
  actorId,
  teamspaces = [],
  isLocalOnlyMode = false,
  isConnectedToServer,
  onConnectServer,
}: SearchRagAdminPanelProps) {
  const { formatPrefs, t } = useI18n();
  // Read by the mount/load effect, which must not rerun when the language changes
  const tRef = useRef(t);
  tRef.current = t;
  const isRemoteWorkspace =
    isConnectedToServer !== undefined
      ? isConnectedToServer && isUuidV7(workspaceId)
      : !isLocalOnlyMode && isUuidV7(workspaceId);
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

  // Desktop Local-Host Engine (127.0.0.1) & Database/MCP details state
  const isDesktopRuntime = isDesktopTauri();
  const [localDbInfo, setLocalDbInfo] = useState<DesktopLocalDbInfo | null>(null);
  const [startingLocalEngine, setStartingLocalEngine] = useState(false);
  const [localEngineFeedback, setLocalEngineFeedback] = useState<string | null>(null);
  const [localEngineError, setLocalEngineError] = useState<string | null>(null);
  const [mcpCopied, setMcpCopied] = useState(false);

  // In-app Indexed Chunks Inspector & Editor state
  const CHUNK_PAGE_SIZE = 10;
  const [chunks, setChunks] = useState<RagChunkItem[]>([]);
  const [chunksTotal, setChunksTotal] = useState(0);
  const [chunksOffset, setChunksOffset] = useState(0);
  const [chunksHasMore, setChunksHasMore] = useState(false);
  const [chunksSearchDraft, setChunksSearchDraft] = useState('');
  const [chunksSearchActive, setChunksSearchActive] = useState('');
  const [chunksLoading, setChunksLoading] = useState(false);
  const [chunksError, setChunksError] = useState<string | null>(null);
  const [editingChunkId, setEditingChunkId] = useState<string | null>(null);
  const [editingChunkContent, setEditingChunkContent] = useState('');
  const [savingChunk, setSavingChunk] = useState(false);
  const [deletingChunkId, setDeletingChunkId] = useState<string | null>(null);

  const refreshLocalDbInfo = useCallback(async () => {
    if (!isDesktopRuntime) return;
    try {
      const info = await hostGetLocalDbInfo();
      if (info) setLocalDbInfo(info);
    } catch {
      // Ignore if host manager IPC is unavailable in web/mock environments
    }
  }, [isDesktopRuntime]);

  useEffect(() => {
    void refreshLocalDbInfo();
  }, [refreshLocalDbInfo]);

  const loadChunks = useCallback(
    async (opts?: { q?: string; offset?: number }) => {
      if (!isRemoteWorkspace) {
        setChunks([]);
        setChunksTotal(0);
        setChunksHasMore(false);
        return;
      }
      const nextQ = opts?.q !== undefined ? opts.q : chunksSearchActive;
      const nextOffset = opts?.offset !== undefined ? opts.offset : chunksOffset;
      setChunksLoading(true);
      setChunksError(null);
      try {
        const res = await listRagChunks(
          workspaceId,
          { q: nextQ, limit: CHUNK_PAGE_SIZE, offset: nextOffset },
          actorId,
        );
        setChunks(res.results);
        setChunksTotal(res.total);
        setChunksOffset(res.offset);
        setChunksHasMore(res.has_more);
      } catch (err) {
        setChunksError(err instanceof Error ? err.message : t('rag.unableToLoadIndexedChunks'));
      } finally {
        setChunksLoading(false);
      }
    },
    [actorId, chunksOffset, chunksSearchActive, isRemoteWorkspace, workspaceId, t],
  );

  useEffect(() => {
    if (!isRemoteWorkspace) {
      setChunks([]);
      setChunksTotal(0);
      setChunksHasMore(false);
      return;
    }
    void loadChunks({ q: '', offset: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRemoteWorkspace, workspaceId, actorId]);

  const handleStartLocalEngine = async () => {
    setStartingLocalEngine(true);
    setLocalEngineFeedback(null);
    setLocalEngineError(null);
    try {
      const snapshot = await hostStart();
      await refreshLocalDbInfo();
      if (snapshot && snapshot.state === 'running') {
        setLocalEngineFeedback(
          t('rag.localEngineStartedOfflineAtPrimaryUrl', {
            primaryUrl: snapshot.lanStatus.primaryUrl,
          }),
        );
      } else {
        setLocalEngineFeedback(t('rag.localEngineStartRequestedCheckDesktop'));
      }
    } catch (err) {
      setLocalEngineError(
        err instanceof Error ? err.message : t('rag.unableToStartTheOfflineLocal'),
      );
    } finally {
      setStartingLocalEngine(false);
    }
  };

  const handleOpenDataDir = async () => {
    setLocalEngineError(null);
    try {
      const opened = await hostOpenDataDir();
      if (opened) {
        setLocalEngineFeedback(t('rag.openedLocalDatabaseFolderOpened', { opened }));
      }
    } catch (err) {
      setLocalEngineError(
        err instanceof Error ? err.message : t('rag.unableToOpenLocalDatabaseFolder'),
      );
    }
  };

  const handleSaveEditedChunk = async (chunkId: string) => {
    const trimmed = editingChunkContent.trim();
    if (!trimmed) {
      setChunksError(t('rag.chunkContentCannotBeEmpty'));
      return;
    }
    setSavingChunk(true);
    setChunksError(null);
    try {
      const updated = await updateRagChunk(
        workspaceId,
        chunkId,
        { content: trimmed, reembed: config.enabled },
        actorId,
      );
      setChunks((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setEditingChunkId(null);
      setEditingChunkContent('');
    } catch (err) {
      setChunksError(err instanceof Error ? err.message : t('rag.failedToUpdateChunk'));
    } finally {
      setSavingChunk(false);
    }
  };

  const handleDeleteChunk = async (chunkId: string) => {
    setDeletingChunkId(chunkId);
    setChunksError(null);
    try {
      await deleteRagChunk(workspaceId, chunkId, actorId);
      setChunks((prev) => prev.filter((c) => c.id !== chunkId));
      setChunksTotal((prev) => Math.max(0, prev - 1));
      if (editingChunkId === chunkId) {
        setEditingChunkId(null);
        setEditingChunkContent('');
      }
    } catch (err) {
      setChunksError(err instanceof Error ? err.message : t('rag.failedToDeleteChunk'));
    } finally {
      setDeletingChunkId(null);
    }
  };

  const mcpSnippetText = useMemo(() => {
    if (localDbInfo?.mcpStdioConfigJson) {
      return localDbInfo.mcpStdioConfigJson;
    }
    const origin =
      getConfiguredServerOrigin() ??
      (isRemoteWorkspace ? getApiBaseUrl().replace(/\/api$/, '') : 'http://127.0.0.1:3001');
    return buildLocalMcpConfigSnippet(origin);
  }, [isRemoteWorkspace, localDbInfo?.mcpStdioConfigJson]);

  const handleCopyMcpConfig = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(mcpSnippetText);
      }
      setMcpCopied(true);
      window.setTimeout(() => setMcpCopied(false), 2000);
    } catch {
      setMcpCopied(false);
    }
  };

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
      if (list.some((j) => j.status === 'completed')) {
        void loadChunks();
      }
    } catch {
      // Keep last known job list if transient network hiccup occurs
    }
  }, [actorId, isRemoteWorkspace, loadChunks, workspaceId]);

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
            err instanceof Error ? err.message : tRef.current('rag.unableToLoadSearchAndIndexing'),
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
      const result = await detectLocalOllama(undefined, t);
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
      setStatusMessage(t('rag.settingsSavedEmbeddingMode', { embeddingMode }));
      return;
    }

    setSaving(true);
    try {
      const saved = await updateRagProviderConfig(workspaceId, payload, actorId);
      hydrateFromConfig(saved);
      setStatusMessage(
        saved.enabled
          ? t('rag.savedEmbeddingModeValue', {
              embedding_mode: saved.embedding_mode,
              value: saved.embedding_model ? ` · ${saved.embedding_model}` : '',
            })
          : t('rag.savedMeaningBasedSearchIsOff'),
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t('rag.failedToSaveIndexingSettings'));
    } finally {
      setSaving(false);
    }
  };

  const handleStartBackfill = async () => {
    setErrorMessage(null);
    setBackfillFeedback(null);
    const rpm = Math.max(1, Math.min(10000, Math.trunc(Number(rateLimitRpm) || 60)));

    if (!isRemoteWorkspace) {
      setBackfillFeedback(t('rag.connectAYessonServerToRun'));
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
      setBackfillFeedback(
        t('rag.backfillJobQueuedStatusAtRate', {
          status: job.status,
          rate_limit_rpm: job.rate_limit_rpm,
        }),
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t('rag.failedToStartIndexingJob'));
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
      setErrorMessage(err instanceof Error ? err.message : t(FAILED_JOB_ACTION_LABELS[action]));
    } finally {
      setControllingJobId(null);
    }
  };

  const savedStatusLabel = config.enabled
    ? config.embedding_mode === 'local_openai_compatible'
      ? t('rag.enabledLocal')
      : t('rag.enabledCloud')
    : t('rag.disabled0OutboundCalls');

  const activeServerOrigin = getConfiguredServerOrigin() ?? getApiBaseUrl();
  const isConnectedLoopback = isRemoteWorkspace && isLoopbackServerOrigin(activeServerOrigin);
  const isLocalEngineRunning = Boolean(localDbInfo?.running);

  const engineStatusBadge: { variant: 'ok' | 'warn' | 'neutral'; label: string } = isRemoteWorkspace
    ? isConnectedLoopback
      ? { variant: 'ok', label: t('rag.localEngineReady') }
      : { variant: 'ok', label: t('rag.serverConnectedReady') }
    : isLocalEngineRunning
      ? { variant: 'ok', label: t('rag.localEngineRunningOn1270') }
      : { variant: 'warn', label: t('rag.offlineNotConnected') };

  const simpleSourceTab = embeddingMode === 'byo_external' ? 'cloud' : 'ollama';
  const activeCloudPresetInfo = RAG_CLOUD_PRESETS[cloudPreset];
  const simpleConsentChecked = allowExternalEgress && adminConsentAcknowledged;

  return (
    <div data-testid="search-rag-admin-panel" className="space-y-5 text-xs">
      {/* 1. Accurate AI Search, RAG & MCP Status Header */}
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
            <ShieldCheck
              size={15}
              style={{
                color:
                  engineStatusBadge.variant === 'ok'
                    ? 'var(--yesson-status-ok-fg)'
                    : 'var(--yesson-status-warn-fg)',
              }}
            />
            <span className="text-[13px] font-semibold">{t('rag.searchRagAndMcpRetrieval')}</span>
            <Badge variant={engineStatusBadge.variant} dot data-testid="rag-mcp-ready-badge">
              {engineStatusBadge.label}
            </Badge>
            <HelpTip
              title={t('rag.howSearchRagAndMcpWork')}
              content={t('rag.yessonStoresIndexedTextChunksAnd')}
              items={[
                t('rag.fastKeywordAndHeadingSearchAcross'),
                t('rag.optionalPgvectorMeaningBasedSearchLocal'),
                t('rag.compactPageOutlinesAndExactBlock'),
                t('rag.strictWorkspaceAndPagePermissionEnforcement'),
              ]}
              ariaLabel={t('rag.aboutSearchRagAndMcpRetrieval')}
            />
          </div>

          {isDirty && !isReadOnlyLocalMode && (
            <Badge variant="warn" data-testid="rag-unsaved-badge">
              {t('rag.unsavedChanges')}
            </Badge>
          )}
        </div>

        <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
          {isRemoteWorkspace
            ? t('rag.connectedAiAssistantsAutomaticallyGetFast')
            : isLocalEngineRunning
              ? t('rag.yourOfflineLocalEngineIsRunning')
              : t('rag.inAppQuickSearchWorksOffline')}
        </p>
      </div>

      {/* Offline / Local-Only Action Banner */}
      {isReadOnlyLocalMode && (
        <Callout
          variant="info"
          title={t('rag.startTheOfflineLocalEngineOr')}
          data-testid="rag-local-only-notice"
        >
          <div className="space-y-2.5">
            <p className="leading-relaxed">{t('rag.vectorSearchIndexedChunkStorageAnd')}</p>
            <div className="flex flex-wrap items-center gap-2">
              {isDesktopRuntime && (
                <Button
                  size="sm"
                  variant="primary"
                  data-testid="rag-start-local-engine-btn"
                  disabled={startingLocalEngine}
                  onClick={() => void handleStartLocalEngine()}
                >
                  <Play size={12} />
                  {startingLocalEngine
                    ? t('rag.startingLocalEngine')
                    : t('rag.startLocalEngine100Offline')}
                </Button>
              )}
              {isDesktopRuntime && (
                <Button
                  size="sm"
                  variant="secondary"
                  data-testid="rag-open-db-folder-btn"
                  onClick={() => void handleOpenDataDir()}
                >
                  <FolderOpen size={12} />
                  {t('rag.openDatabaseFolder')}
                </Button>
              )}
              {onConnectServer && (
                <Button
                  size="sm"
                  variant="secondary"
                  data-testid="rag-connect-server-btn"
                  onClick={onConnectServer}
                >
                  {t('common.connectServer')}
                </Button>
              )}
            </div>
          </div>
        </Callout>
      )}

      {localEngineFeedback && (
        <Callout variant="info" data-testid="rag-local-engine-feedback">
          {localEngineFeedback}
        </Callout>
      )}

      {localEngineError && (
        <Callout variant="critical" data-testid="rag-local-engine-error">
          {localEngineError}
        </Callout>
      )}

      {loading && (
        <div
          className="flex items-center gap-2 text-xs"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <RefreshCw size={13} className="animate-spin" />
          <span>{t('rag.loadingSearchAndIndexingSettings')}</span>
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
              <span>{t('rag.meaningBasedSearchOptional')}</span>
              <Badge variant={config.enabled ? 'ok' : 'neutral'} dot data-testid="rag-status-badge">
                {savedStatusLabel}
              </Badge>
              <HelpTip
                content={t('rag.findsRelatedNotesByConceptEven')}
                ariaLabel={t('rag.aboutMeaningBasedSearch')}
              />
            </span>
          }
          description={t('rag.matchNotesByConceptAsWell')}
        >
          <SettingRow
            title={t('rag.enableMeaningBasedSearch')}
            description={
              enabled
                ? t('rag.chooseWhereTextIsIndexedPrivately')
                : t('rag.offByDefaultFastKeywordSearch')
            }
            control={
              <Switch
                data-testid="rag-enabled-switch"
                checked={enabled}
                onCheckedChange={handleToggleMeaningSearch}
                ariaLabel={t('rag.enableMeaningBasedSearch')}
              />
            }
          />

          {enabled && (
            <div className="py-3 space-y-3.5" data-testid="rag-simple-presets">
              <div className="space-y-1.5">
                <div className="text-[12px] font-medium">{t('rag.whereShouldIndexingRun')}</div>
                <Tabs
                  variant="segmented"
                  ariaLabel={t('rag.meaningBasedSearchEngine')}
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
                      label: t('rag.onThisComputerOllama'),
                      icon: <Laptop size={12.5} />,
                      'data-testid': 'rag-preset-ollama',
                    },
                    {
                      value: 'cloud',
                      label: t('rag.cloudProvider'),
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
                        {t('rag.privateLocalIndexingViaOllama')}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        {t('rag.yourNotesNeverLeaveYourComputer')}{' '}
                        <span className="font-mono">{embeddingModel || 'nomic-embed-text'}</span>{' '}
                        {t('rag.automatically')}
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
                      {checkingOllama ? t('settings.checking') : t('rag.detectLocalOllama')}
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
                      <label className="text-[11px] font-medium">{t('rag.provider')}</label>
                      <Select
                        data-testid="rag-cloud-provider-select"
                        ariaLabel={t('rag.cloudIndexingProvider')}
                        size="md"
                        fullWidth
                        value={cloudPreset}
                        onValueChange={(val) => applyCloudPreset(val as RagCloudPresetId)}
                        options={[
                          {
                            value: 'openai',
                            label: t('rag.openAI'),
                            description: 'text-embedding-3-small (1536 dims)',
                          },
                          {
                            value: 'voyage',
                            label: t('rag.voyageAi'),
                            description: 'voyage-3-lite (1024 dims)',
                          },
                          {
                            value: 'cohere',
                            label: t('rag.cohere'),
                            description: 'embed-english-v3.0 (1024 dims)',
                          },
                        ]}
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-medium">
                        {t('rag.labelApiKey', { label: activeCloudPresetInfo.label })}
                        {config.embedding_has_api_key && (
                          <span
                            className="ml-1.5 font-normal"
                            style={{ color: 'var(--yesson-status-ok-fg)' }}
                          >
                            {t('rag.saved')}
                          </span>
                        )}
                      </label>
                      <Input
                        type="password"
                        inputSize="md"
                        aria-label={t('rag.labelApiKey', { label: activeCloudPresetInfo.label })}
                        data-testid="rag-simple-api-key"
                        value={embeddingApiKeyDraft}
                        onChange={(e) => {
                          setEmbeddingApiKeyDraft(e.target.value);
                          setClearEmbeddingApiKey(false);
                        }}
                        placeholder={
                          config.embedding_has_api_key
                            ? t('rag.leaveBlankToKeepSavedKey')
                            : t('rag.pasteYourApiKey')
                        }
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-1">
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium">
                        {t('rag.allowSendingWorkspaceTextToLabel', {
                          label: activeCloudPresetInfo.label,
                        })}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        {t('rag.requiredBeforeYourServerSendsNote')}{' '}
                        <span className="font-mono">{activeCloudPresetInfo.allowedDomain}</span>
                        {t('rag.encryptedAtRestOnYourServer')}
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
                      ariaLabel={t('rag.allowSendingTextToLabel', {
                        label: activeCloudPresetInfo.label,
                      })}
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
          title={t('rag.excludePrivateTeamspaces')}
          description={t('rag.keepSensitiveTeamspacesOutOfMeaning')}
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
                description={
                  optedOut ? t('rag.excludedFromMeaningBasedIndexing') : t('rag.included')
                }
                control={
                  <Switch
                    data-testid={`rag-teamspace-optout-${ts.id}`}
                    checked={optedOut}
                    onCheckedChange={(checked) => toggleTeamspaceOptOut(ts.id, checked)}
                    ariaLabel={t('rag.excludeNameFromMeaningBasedIndexing', { name: ts.name })}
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
              ? t('rag.youHaveUnsavedChangesSaveTo')
              : t('rag.allSearchAndIndexingSettingsAre')}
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
                {t('rag.discard')}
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
              {saving ? t('automations.saving') : t('rag.saveSettings')}
            </Button>
          </div>
        </div>
      )}

      {/* 4. Power-User Collapsible Advanced Indexing & Vector Settings */}
      {!isReadOnlyLocalMode && (
        <AdvancedDisclosure
          label={t('rag.advancedIndexingAndVectorSettings')}
          description={t('rag.customEndpointUrlDimensionsRerankerQdrant')}
          data-testid="rag-advanced-settings"
        >
          {/* Custom Embedding Endpoint & Dimensions */}
          <div
            className="rounded-lg border p-3.5 space-y-3"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="flex items-center gap-1.5 font-semibold text-[12px]">
              <span>{t('rag.customEmbeddingEndpoint')}</span>
              <HelpTip
                content={t('rag.connectAnyOpenAICompatibleV1Embeddings')}
                ariaLabel={t('rag.aboutCustomEmbeddingEndpoints')}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium">{t('rag.providerMode')}</label>
                <Select
                  data-testid="rag-embedding-mode-select"
                  ariaLabel={t('rag.embeddingProviderMode')}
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
                    { value: 'disabled', label: t('rag.disabledKeywordSearchOnly') },
                    {
                      value: 'local_openai_compatible',
                      label: t('rag.localSelfHostedOllamaLmStudio'),
                    },
                    {
                      value: 'byo_external',
                      label: t('rag.byoExternalCloudOpenAIVoyageCohere'),
                    },
                  ]}
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium">{t('rag.vectorDimensions')}</label>
                <Input
                  type="number"
                  inputSize="md"
                  aria-label={t('rag.vectorDimensions')}
                  data-testid="rag-embedding-dimensions"
                  min={1}
                  max={8192}
                  disabled={embeddingMode === 'disabled'}
                  value={embeddingDimensions}
                  onChange={(e) => setEmbeddingDimensions(e.target.value)}
                  placeholder={t('rag.768Or1536')}
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium">{t('rag.endpointBaseUrl')}</label>
                <Input
                  type="url"
                  inputSize="md"
                  aria-label={t('rag.embeddingEndpointBaseUrl')}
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
                <label className="text-[11px] font-medium">{t('rag.modelName')}</label>
                <Input
                  type="text"
                  inputSize="md"
                  aria-label={t('rag.embeddingModelName')}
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
                  aria-label={t('rag.embeddingApiKey')}
                  data-testid="rag-embedding-api-key"
                  value={embeddingApiKeyDraft}
                  onChange={(e) => {
                    setEmbeddingApiKeyDraft(e.target.value);
                    setClearEmbeddingApiKey(false);
                  }}
                  placeholder={
                    config.embedding_has_api_key
                      ? t('rag.storedKeyEmbeddingApiKeyPrefix', {
                          embedding_api_key_prefix: config.embedding_api_key_prefix ?? '••••',
                        })
                      : t('rag.optionalApiKeyStoredEncryptedOn')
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
                    {clearEmbeddingApiKey ? t('rag.keepStoredKey') : t('rag.clearKey')}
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
              <span>{t('rag.resultRerankerOptional')}</span>
              <HelpTip
                content={t('rag.reScoresTopCandidateChunksWith')}
                ariaLabel={t('rag.aboutResultReranking')}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium">{t('rag.rerankerMode')}</label>
                <Select
                  data-testid="rag-rerank-mode-select"
                  ariaLabel={t('rag.rerankerMode')}
                  size="md"
                  fullWidth
                  value={rerankMode}
                  onValueChange={(v) => setRerankMode(v as RagRerankProviderMode)}
                  options={[
                    { value: 'disabled', label: t('rag.disabledHybridRankingOnly') },
                    { value: 'local_openai_compatible', label: t('rag.localSelfHostedReranker') },
                    { value: 'byo_external', label: t('rag.byoExternalRerankerCohereJina') },
                  ]}
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium">{t('rag.rerankerModel')}</label>
                <Input
                  type="text"
                  inputSize="md"
                  aria-label={t('rag.rerankerModelName')}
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
                    <label className="text-[11px] font-medium">
                      {t('rag.rerankerEndpointUrl')}
                    </label>
                    <Input
                      type="url"
                      inputSize="md"
                      aria-label={t('rag.rerankerEndpointUrl')}
                      data-testid="rag-rerank-base-url"
                      value={rerankBaseUrl}
                      onChange={(e) => setRerankBaseUrl(e.target.value)}
                      placeholder="http://127.0.0.1:8081/v1"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium">{t('rag.rerankerApiKey')}</label>
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="password"
                        inputSize="md"
                        aria-label={t('rag.rerankerApiKey')}
                        data-testid="rag-rerank-api-key"
                        value={rerankApiKeyDraft}
                        onChange={(e) => {
                          setRerankApiKeyDraft(e.target.value);
                          setClearRerankApiKey(false);
                        }}
                        placeholder={
                          config.rerank_has_api_key
                            ? t('rag.leaveBlankToKeepSavedKey')
                            : t('security.optional')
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
                          {clearRerankApiKey ? t('rag.keep') : t('share.clear')}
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
              <span className="font-semibold text-[12px]">{t('rag.vectorStoreBackend')}</span>
              <Badge variant={config.pgvector_available ? 'ok' : 'neutral'}>
                {config.pgvector_available ? t('rag.pgvectorActive') : t('rag.postgreSQLFallback')}
              </Badge>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium">{t('rag.vectorStore')}</label>
                <Select
                  data-testid="rag-vector-store-kind-select"
                  ariaLabel={t('rag.vectorStoreBackend')}
                  size="md"
                  fullWidth
                  value={vectorStoreKind}
                  onValueChange={(v) => setVectorStoreKind(v as RagVectorStoreKind)}
                  options={[
                    { value: 'pgvector', label: t('rag.builtInPostgreSQLPgvectorDefault') },
                    { value: 'qdrant', label: t('rag.externalQdrantOptionalSidecar') },
                  ]}
                />
              </div>

              {vectorStoreKind === 'qdrant' && (
                <>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium">{t('rag.qdrantUrl')}</label>
                    <Input
                      type="url"
                      inputSize="md"
                      aria-label={t('rag.qdrantUrl')}
                      data-testid="rag-vector-store-url"
                      value={vectorStoreUrl}
                      onChange={(e) => setVectorStoreUrl(e.target.value)}
                      placeholder="http://127.0.0.1:6333"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium">{t('rag.collectionName')}</label>
                    <Input
                      type="text"
                      inputSize="md"
                      aria-label={t('rag.qdrantCollectionName')}
                      data-testid="rag-vector-store-collection"
                      value={vectorStoreCollection}
                      onChange={(e) => setVectorStoreCollection(e.target.value)}
                      placeholder="yesson_rag_chunks"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium">{t('rag.qdrantApiKey')}</label>
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="password"
                        inputSize="md"
                        aria-label={t('rag.qdrantApiKey')}
                        data-testid="rag-vector-store-api-key"
                        value={vectorStoreApiKeyDraft}
                        onChange={(e) => {
                          setVectorStoreApiKeyDraft(e.target.value);
                          setClearVectorStoreApiKey(false);
                        }}
                        placeholder={
                          config.vector_store_has_api_key
                            ? t('rag.leaveBlankToKeepSavedKey')
                            : t('security.optional')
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
                          {clearVectorStoreApiKey ? t('rag.keep') : t('share.clear')}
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
            <div className="font-semibold text-[12px]">
              {t('rag.outboundDomainAllowlistAndSafety')}
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11.5px]">
                  {t('rag.allowOutboundRequestsToApprovedDomains')}
                </span>
                <Switch
                  data-testid="rag-allow-external-egress"
                  checked={allowExternalEgress}
                  onCheckedChange={setAllowExternalEgress}
                  ariaLabel={t('rag.allowExternalEgress')}
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11.5px]">
                  {t('rag.adminConsentForExternalProviderEgress')}
                </span>
                <Switch
                  data-testid="rag-admin-consent"
                  checked={adminConsentAcknowledged}
                  onCheckedChange={setAdminConsentAcknowledged}
                  ariaLabel={t('rag.confirmAdminConsent')}
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11.5px]">
                  {t('rag.blockExternalCloudEmbeddingsWorkspaceWide')}
                </span>
                <Switch
                  data-testid="rag-disable-external-embeddings"
                  checked={disableExternalEmbeddings}
                  onCheckedChange={setDisableExternalEmbeddings}
                  ariaLabel={t('rag.blockExternalEmbeddings')}
                />
              </div>

              {(usesByoExternal || allowedDomainsText.length > 0) && (
                <div className="space-y-1 pt-1">
                  <label className="text-[11px] font-medium">
                    {t('rag.approvedDomainsCommaSeparated')}
                  </label>
                  <Input
                    type="text"
                    inputSize="md"
                    aria-label={t('rag.approvedOutboundDomains')}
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
              <div className="font-semibold text-[12px]">{t('rag.indexBackfillAndJobs')}</div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void refreshJobs()}
                disabled={!isRemoteWorkspace}
              >
                <RefreshCw size={12} />
                {t('rag.refreshJobs')}
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-medium">{t('rag.trigger')}</label>
                <Select
                  data-testid="rag-backfill-trigger-select"
                  ariaLabel={t('rag.backfillTrigger')}
                  size="md"
                  fullWidth
                  value={backfillTrigger}
                  onValueChange={(v) => setBackfillTrigger(v as RagBackfillTrigger)}
                  options={[
                    { value: 'manual', label: t('rag.manualBackfill') },
                    { value: 'model_migration', label: t('rag.modelChangeReIndex') },
                    { value: 'initial_enable', label: t('rag.initialSetup') },
                  ]}
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium">{t('rag.rateLimitReqMin')}</label>
                <Input
                  type="number"
                  inputSize="md"
                  aria-label={t('rag.backfillRateLimitRequestsPerMinute')}
                  data-testid="rag-backfill-rpm-input"
                  min={1}
                  max={10000}
                  value={rateLimitRpm}
                  onChange={(e) => setRateLimitRpm(e.target.value)}
                />
              </div>

              <div className="flex items-end justify-between gap-2 pb-1">
                <span className="text-[11.5px]">{t('rag.forceReIndexUnchanged')}</span>
                <Switch
                  data-testid="rag-force-reembed-switch"
                  checked={forceReembed}
                  onCheckedChange={setForceReembed}
                  ariaLabel={t('rag.forceReIndexUnchangedPages')}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('rag.unchangedPagesAreSkippedAutomaticallyUnless')}
              </span>
              <Button
                size="sm"
                variant="secondary"
                data-testid="rag-start-backfill-btn"
                disabled={startingBackfill || !config.enabled}
                onClick={() => void handleStartBackfill()}
              >
                <Play size={12} />
                {startingBackfill ? t('common.starting') : t('rag.startBackfill')}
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
                  {t('rag.noBackfillJobsHaveBeenRun')}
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
                            {t(BACKFILL_STATUS_LABELS[job.status])}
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
                              {t('graph.pause')}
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
                              {t('common.resume')}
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
                              {t('common.cancel')}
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
                          {t('rag.pagesPagesProcessedPagesTotal', {
                            pages_processed: job.telemetry.pages_processed,
                            pages_total: job.telemetry.pages_total,
                          })}
                        </span>
                        <span>
                          {t('rag.chunksIndexedChunksEmbedded', {
                            chunks_embedded: job.telemetry.chunks_embedded,
                          })}
                        </span>
                        <span>
                          {t('rag.reusedChunksReusedUnchanged', {
                            chunks_reused_unchanged: job.telemetry.chunks_reused_unchanged,
                          })}
                        </span>
                        <span>
                          {t('rag.tokensTokensEmbedded', {
                            tokens_embedded: formatNumber(
                              job.telemetry.tokens_embedded,
                              formatPrefs,
                            ),
                          })}
                        </span>
                        {job.telemetry.estimated_cost_usd > 0 && (
                          <span>
                            {t('rag.estCostEstimatedCostUsd', {
                              estimated_cost_usd: job.telemetry.estimated_cost_usd.toFixed(4),
                            })}
                          </span>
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

      {/* 5. In-App Indexed Chunks Inspector & Manual Editor */}
      <SettingSection
        title={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span>{t('rag.indexedChunksInspector')}</span>
            {isRemoteWorkspace && (
              <Badge variant="neutral" data-testid="rag-chunks-count-badge">
                {t('rag.countCount', { count: chunksTotal })}
              </Badge>
            )}
          </span>
        }
        description={t('rag.searchInspectManuallyEditOrDelete')}
      >
        <div data-testid="rag-chunk-inspector" className="py-2.5 space-y-3">
          {!isRemoteWorkspace ? (
            <div
              data-testid="rag-chunk-inspector-offline"
              className="rounded-lg border p-3 text-[11.5px] leading-relaxed"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-text-muted)',
              }}
            >
              {t('rag.indexedChunksAreStoredInThe')}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex-1 min-w-[200px]">
                  <Input
                    type="text"
                    inputSize="md"
                    aria-label={t('rag.searchIndexedChunks')}
                    data-testid="rag-chunks-search-input"
                    value={chunksSearchDraft}
                    onChange={(e) => setChunksSearchDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        setChunksSearchActive(chunksSearchDraft);
                        void loadChunks({ q: chunksSearchDraft, offset: 0 });
                      }
                    }}
                    placeholder={t('rag.filterChunksByPageTitleOr')}
                  />
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  data-testid="rag-chunks-search-btn"
                  disabled={chunksLoading}
                  onClick={() => {
                    setChunksSearchActive(chunksSearchDraft);
                    void loadChunks({ q: chunksSearchDraft, offset: 0 });
                  }}
                >
                  <Search size={12} />
                  {t('common.search')}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  data-testid="rag-chunks-refresh-btn"
                  disabled={chunksLoading}
                  onClick={() => void loadChunks()}
                >
                  <RefreshCw size={12} className={chunksLoading ? 'animate-spin' : ''} />
                  {t('common.refresh')}
                </Button>
              </div>

              {chunksError && (
                <Callout variant="critical" data-testid="rag-chunks-error">
                  {chunksError}
                </Callout>
              )}

              {chunksLoading && chunks.length === 0 ? (
                <div
                  className="flex items-center gap-2 py-2 text-[11.5px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  <RefreshCw size={12} className="animate-spin" />
                  <span>{t('rag.loadingIndexedChunks')}</span>
                </div>
              ) : chunks.length === 0 ? (
                <div
                  data-testid="rag-chunks-empty"
                  className="rounded-lg border p-3 text-[11.5px]"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text-muted)',
                  }}
                >
                  {t('rag.noIndexedChunksMatchYourFilter')}
                </div>
              ) : (
                <div data-testid="rag-chunks-list" className="space-y-2">
                  {chunks.map((chunk) => {
                    const isEditing = editingChunkId === chunk.id;
                    const isDeleting = deletingChunkId === chunk.id;
                    return (
                      <div
                        key={chunk.id}
                        data-testid={`rag-chunk-row-${chunk.id}`}
                        className="rounded-lg border p-3 space-y-2"
                        style={{
                          borderColor: 'var(--yesson-border)',
                          backgroundColor: 'var(--yesson-bg-subtle)',
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="font-semibold text-[12px] truncate">
                              {chunk.page_title}
                            </span>
                            {chunk.heading_path.length > 0 && (
                              <span
                                className="text-[11px] truncate"
                                style={{ color: 'var(--yesson-text-muted)' }}
                              >
                                · {chunk.heading_path.join(' / ')}
                              </span>
                            )}
                            <Badge variant={chunk.has_embedding ? 'ok' : 'neutral'}>
                              {chunk.has_embedding
                                ? t('rag.embeddedEmbeddingDimensionsD', {
                                    embedding_dimensions: String(chunk.embedding_dimensions ?? '?'),
                                  })
                                : t('rag.lexicalOnly')}
                            </Badge>
                          </div>

                          <div className="flex items-center gap-1">
                            {!isEditing && (
                              <Button
                                size="sm"
                                variant="secondary"
                                data-testid={`rag-chunk-edit-btn-${chunk.id}`}
                                disabled={isDeleting}
                                onClick={() => {
                                  setEditingChunkId(chunk.id);
                                  setEditingChunkContent(chunk.content);
                                  setChunksError(null);
                                }}
                              >
                                <Pencil size={11} />
                                {t('databases.edit')}
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="secondary"
                              data-testid={`rag-chunk-delete-btn-${chunk.id}`}
                              disabled={isDeleting || savingChunk}
                              onClick={() => void handleDeleteChunk(chunk.id)}
                            >
                              <Trash2 size={11} />
                              {isDeleting ? t('rag.deleting') : 'Delete'}
                            </Button>
                          </div>
                        </div>

                        {isEditing ? (
                          <div className="space-y-2">
                            <textarea
                              aria-label={t('rag.editIndexedChunkContent')}
                              data-testid="rag-chunk-edit-textarea"
                              rows={4}
                              value={editingChunkContent}
                              onChange={(e) => setEditingChunkContent(e.target.value)}
                              className="w-full rounded-md border p-2 text-[12px] leading-relaxed outline-none"
                              style={{
                                borderColor: 'var(--yesson-border-strong)',
                                backgroundColor: 'var(--yesson-bg)',
                                color: 'var(--yesson-text)',
                              }}
                            />
                            <div className="flex items-center justify-end gap-2">
                              <Button
                                size="sm"
                                variant="secondary"
                                data-testid="rag-chunk-cancel-btn"
                                disabled={savingChunk}
                                onClick={() => {
                                  setEditingChunkId(null);
                                  setEditingChunkContent('');
                                }}
                              >
                                <X size={11} />
                                {t('common.cancel')}
                              </Button>
                              <Button
                                size="sm"
                                variant="primary"
                                data-testid="rag-chunk-save-btn"
                                disabled={savingChunk}
                                onClick={() => void handleSaveEditedChunk(chunk.id)}
                              >
                                <Check size={11} />
                                {savingChunk ? t('automations.saving') : t('rag.saveChunk')}
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <p
                            className="whitespace-pre-wrap text-[11.5px] leading-relaxed"
                            style={{ color: 'var(--yesson-text)' }}
                          >
                            {chunk.content}
                          </p>
                        )}

                        <div
                          className="flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] font-mono"
                          style={{ color: 'var(--yesson-text-muted)' }}
                        >
                          <span>
                            {t('rag.chunkChunkIndex', { chunk_index: chunk.chunk_index })}
                          </span>
                          <span>
                            {t('rag.tokenEstimateTokens', { token_estimate: chunk.token_estimate })}
                          </span>
                          <span>SHA-256: {chunk.content_hash.slice(0, 12)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {(chunksOffset > 0 || chunksHasMore) && (
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    {t('rag.showingChunksOffsetChunksOffset2OfChunksTotal', {
                      chunksOffset: chunksOffset + 1,
                      chunksOffset2: chunksOffset + chunks.length,
                      chunksTotal,
                    })}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={chunksOffset === 0 || chunksLoading}
                      onClick={() =>
                        void loadChunks({ offset: Math.max(0, chunksOffset - CHUNK_PAGE_SIZE) })
                      }
                    >
                      {t('rag.previous')}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!chunksHasMore || chunksLoading}
                      onClick={() => void loadChunks({ offset: chunksOffset + CHUNK_PAGE_SIZE })}
                    >
                      {t('rag.next')}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </SettingSection>

      {/* 6. Collapsible Database & MCP Connection Details */}
      <AdvancedDisclosure
        label={t('rag.databaseAndMcpConnectionDetails')}
        description={t('rag.localPostgreSQL127001')}
        data-testid="rag-db-mcp-details"
      >
        <div
          className="rounded-lg border p-3.5 space-y-3"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-[12px]">
              <Database size={13} />
              <span>{t('rag.localPostgreSQLPgvectorConnection')}</span>
            </div>
            {isDesktopRuntime && (
              <Button
                size="sm"
                variant="secondary"
                data-testid="rag-db-details-open-folder-btn"
                onClick={() => void handleOpenDataDir()}
              >
                <FolderOpen size={12} />
                {t('rag.openDatabaseFolder')}
              </Button>
            )}
          </div>

          <div
            className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-md border p-2.5 font-mono text-[11px]"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div>
              {t('rag.hostPostgresHost', {
                postgresHost: localDbInfo?.postgresHost ?? '127.0.0.1',
              })}
            </div>
            <div>
              {t('rag.portPostgresPort', {
                postgresPort: String(localDbInfo?.postgresPort ?? 54329),
              })}
            </div>
            <div>
              {t('rag.databaseDatabaseName', {
                databaseName: localDbInfo?.databaseName ?? 'yesson',
              })}
            </div>
            <div>
              {t('rag.userPostgresUser', { postgresUser: localDbInfo?.postgresUser ?? 'postgres' })}
            </div>
          </div>

          {localDbInfo?.dataDir && (
            <div
              className="text-[11px] font-mono break-all"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('rag.dataFolderDataDir', { dataDir: localDbInfo.dataDir })}
            </div>
          )}

          <p className="text-[11px] leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('rag.connectDirectlyWithDBeaverOrPgAdmin')}
          </p>
        </div>

        <div
          className="rounded-lg border p-3.5 space-y-2.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[12px]">{t('rag.mcpStdioConfiguration')}</span>
            <Button
              size="sm"
              variant="secondary"
              data-testid="rag-copy-mcp-config-btn"
              onClick={() => void handleCopyMcpConfig()}
            >
              {mcpCopied ? <Check size={12} /> : <Copy size={12} />}
              {mcpCopied ? t('common.copied') : t('rag.copyMcpConfig')}
            </Button>
          </div>
          <pre
            data-testid="rag-mcp-config-snippet"
            className="overflow-x-auto rounded-md border p-2.5 font-mono text-[11px] leading-relaxed"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
              color: 'var(--yesson-text)',
            }}
          >
            {mcpSnippetText}
          </pre>
        </div>
      </AdvancedDisclosure>
    </div>
  );
}
