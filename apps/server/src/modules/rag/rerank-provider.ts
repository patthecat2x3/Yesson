import {
  DEFAULT_RAG_EGRESS_POLICY,
  type RagEgressPolicy,
  RagEgressPolicySchema,
  type RagRerankProviderMode,
} from '@yesson/contracts';
import type { RagProviderConfigRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { FetchLike } from '../media/ssrf.js';
import type { CryptoKeyring } from '../security/crypto-keyring.js';
import { decryptRagProviderApiKey } from './crypto.js';
import { type RagEndpointValidationOptions, validateRagProviderEndpoint } from './egress-guard.js';
import type {
  ProviderHealthStatus,
  RerankProvider,
  RerankRequest,
  RerankResponse,
  RerankResultItem,
} from './interfaces.js';

const DEFAULT_RERANK_TIMEOUT_MS = 20_000;

/**
 * Normalizes a rerank provider base URL into its `/rerank` or `/v1/rerank` endpoint.
 * Supports HuggingFace TEI (`http://127.0.0.1:8080/rerank`), vLLM / Jina / Cohere
 * (`https://api.cohere.com/v1`, `https://api.jina.ai/v1/rerank`), and custom servers.
 */
export function resolveRerankEndpointUrl(baseUrl: string): string {
  const parsed = new URL(baseUrl.trim());
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (cleanPath.endsWith('/rerank')) {
    parsed.pathname = cleanPath;
  } else if (cleanPath.endsWith('/v1')) {
    parsed.pathname = `${cleanPath}/rerank`;
  } else if (cleanPath.length === 0) {
    parsed.pathname = '/v1/rerank';
  } else {
    parsed.pathname = `${cleanPath}/v1/rerank`;
  }
  return parsed.toString();
}

/**
 * Default-OFF rerank provider guaranteeing `0` outbound network calls.
 */
export class DisabledRerankProvider implements RerankProvider {
  readonly mode: RagRerankProviderMode = 'disabled';
  readonly model = 'disabled';
  readonly isExternalEgress = false;

  async rerank(_request: RerankRequest): Promise<RerankResponse> {
    throw new HttpError(409, 'conflict', 'Rerank provider is disabled for this workspace', {
      reason: 'rerank_disabled',
    });
  }

  async healthCheck(): Promise<ProviderHealthStatus> {
    return {
      ok: false,
      latencyMs: 0,
      error: 'Rerank provider is disabled',
    };
  }
}

export interface ExternalRerankEgressAuditPayload {
  readonly workspaceId: string;
  readonly providerHost: string;
  readonly model: string;
  readonly documentCount: number;
}

export interface OpenAiCompatibleRerankProviderOptions {
  readonly workspaceId: string;
  readonly mode: 'local_openai_compatible' | 'byo_external';
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey?: string | null;
  readonly egressPolicy?: RagEgressPolicy;
  readonly validationOptions?: RagEndpointValidationOptions;
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
  readonly onExternalEgress?: (payload: ExternalRerankEgressAuditPayload) => Promise<void> | void;
}

interface RawRerankItem {
  index?: number;
  relevance_score?: number;
  score?: number;
}

interface RawRerankEnvelope {
  results?: RawRerankItem[];
  data?: RawRerankItem[];
  model?: string;
}

/**
 * Egress-safe pluggable rerank provider supporting:
 * - **(a) Local / Self-Hosted (`local_openai_compatible`)**: TEI, vLLM, Infinity,
 *   Cohere-compatible local rerankers — SSRF-allowlisted local/LAN targets only.
 * - **(b) BYO External API (`byo_external`)**: explicit admin consent, domain
 *   allowlist, HTTPS, redirect refusal, encrypted API key, and audit event emission.
 */
export class OpenAiCompatibleRerankProvider implements RerankProvider {
  readonly mode: 'local_openai_compatible' | 'byo_external';
  readonly model: string;
  readonly isExternalEgress: boolean;

  private readonly workspaceId: string;
  private readonly endpointUrl: string;
  private readonly apiKey: string | null;
  private readonly egressPolicy: RagEgressPolicy;
  private readonly validationOptions: RagEndpointValidationOptions;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly onExternalEgress:
    ((payload: ExternalRerankEgressAuditPayload) => Promise<void> | void) | undefined;

  constructor(options: OpenAiCompatibleRerankProviderOptions) {
    this.workspaceId = options.workspaceId;
    this.mode = options.mode;
    this.model = options.model.trim();
    this.isExternalEgress = options.mode === 'byo_external';
    this.endpointUrl = resolveRerankEndpointUrl(options.baseUrl);
    this.apiKey = options.apiKey?.trim() ? options.apiKey.trim() : null;
    this.egressPolicy = options.egressPolicy ?? DEFAULT_RAG_EGRESS_POLICY;
    this.validationOptions = options.validationOptions ?? {};
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_RERANK_TIMEOUT_MS;
    this.onExternalEgress = options.onExternalEgress;

    if (!this.model) {
      throw new HttpError(400, 'validation_error', 'Rerank model name is required');
    }
  }

  private async validateTargetUrl(): Promise<URL> {
    return validateRagProviderEndpoint(this.mode, this.endpointUrl, this.egressPolicy, {
      ...this.validationOptions,
      purpose: 'rerank',
    });
  }

  async rerank(request: RerankRequest): Promise<RerankResponse> {
    if (request.documents.length === 0) {
      return {
        results: [],
        model: this.model,
      };
    }

    // Re-validate endpoint on every call to defend against DNS rebinding / policy drift
    const validatedUrl = await this.validateTargetUrl();

    const topN = Math.max(
      1,
      Math.min(request.documents.length, Math.trunc(request.topN ?? request.documents.length)),
    );

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }

    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const combinedSignal = request.signal
      ? AbortSignal.any([request.signal, timeoutSignal])
      : timeoutSignal;

    const response = await this.fetchImpl(validatedUrl.toString(), {
      method: 'POST',
      redirect: 'manual',
      headers,
      body: JSON.stringify({
        model: this.model,
        query: request.query,
        documents: request.documents.map((d) => d.text),
        top_n: topN,
      }),
      signal: combinedSignal,
    });

    if (response.status >= 300 && response.status < 400) {
      throw new HttpError(
        502,
        'service_unavailable',
        `Rerank provider returned unexpected redirect (${response.status}); redirects are blocked`,
        { reason: 'rerank_redirect_blocked' },
      );
    }

    if (!response.ok) {
      const snippet = (await response.text().catch(() => '')).slice(0, 300);
      throw new HttpError(
        502,
        'service_unavailable',
        `Rerank provider failed with HTTP ${response.status}${snippet ? `: ${snippet}` : ''}`,
        { reason: 'rerank_provider_http_error', status: response.status },
      );
    }

    const parsed = (await response.json()) as RawRerankEnvelope | RawRerankItem[];
    const rawItems: RawRerankItem[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.results)
        ? parsed.results
        : Array.isArray(parsed?.data)
          ? parsed.data
          : [];

    const mapped: RerankResultItem[] = [];
    const seenIndices = new Set<number>();
    for (const item of rawItems) {
      const idx = typeof item.index === 'number' ? Math.trunc(item.index) : -1;
      if (idx < 0 || idx >= request.documents.length || seenIndices.has(idx)) {
        continue;
      }
      const rawScore =
        typeof item.relevance_score === 'number'
          ? item.relevance_score
          : typeof item.score === 'number'
            ? item.score
            : Number.NaN;
      if (!Number.isFinite(rawScore)) {
        continue;
      }
      seenIndices.add(idx);
      mapped.push({
        id: request.documents[idx]!.id,
        index: idx,
        relevanceScore: Number(rawScore.toFixed(6)),
      });
    }

    mapped.sort((a, b) => {
      if (b.relevanceScore !== a.relevanceScore) {
        return b.relevanceScore - a.relevanceScore;
      }
      return a.index - b.index;
    });

    const resolvedModel =
      !Array.isArray(parsed) && typeof parsed?.model === 'string' && parsed.model.trim()
        ? parsed.model.trim()
        : this.model;

    if (this.isExternalEgress && this.onExternalEgress) {
      await this.onExternalEgress({
        workspaceId: this.workspaceId,
        providerHost: validatedUrl.hostname.toLowerCase(),
        model: resolvedModel,
        documentCount: request.documents.length,
      });
    }

    return {
      results: mapped.slice(0, topN),
      model: resolvedModel,
    };
  }

  async healthCheck(): Promise<ProviderHealthStatus> {
    const start = Date.now();
    try {
      await this.rerank({
        query: 'health check',
        documents: [{ id: 'hc-1', text: 'health check document' }],
        topN: 1,
      });
      return { ok: true, latencyMs: Date.now() - start };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : 'Rerank provider health check failed',
      };
    }
  }
}

export interface CreateRerankProviderOptions {
  readonly keyring?: CryptoKeyring;
  readonly validationOptions?: RagEndpointValidationOptions;
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
  readonly onExternalEgress?: (payload: ExternalRerankEgressAuditPayload) => Promise<void> | void;
}

export function createRerankProviderFromConfig(
  config: RagProviderConfigRow | null | undefined,
  options: CreateRerankProviderOptions = {},
): RerankProvider {
  if (!config || !config.enabled || config.rerank_mode === 'disabled') {
    return new DisabledRerankProvider();
  }
  if (!config.rerank_base_url || !config.rerank_model) {
    return new DisabledRerankProvider();
  }

  const parsedEgress = RagEgressPolicySchema.parse(
    config.egress_policy ?? DEFAULT_RAG_EGRESS_POLICY,
  );

  let decryptedApiKey: string | null = null;
  if (config.rerank_api_key_encrypted) {
    if (!options.keyring) {
      throw new HttpError(
        500,
        'internal_error',
        'CryptoKeyring is required to decrypt stored RAG rerank API key',
      );
    }
    decryptedApiKey = decryptRagProviderApiKey(options.keyring, config.rerank_api_key_encrypted);
  }

  return new OpenAiCompatibleRerankProvider({
    workspaceId: config.workspace_id,
    mode: config.rerank_mode,
    baseUrl: config.rerank_base_url,
    model: config.rerank_model,
    apiKey: decryptedApiKey,
    egressPolicy: parsedEgress,
    ...(options.validationOptions ? { validationOptions: options.validationOptions } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.onExternalEgress ? { onExternalEgress: options.onExternalEgress } : {}),
  });
}
