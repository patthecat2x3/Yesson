import {
  DEFAULT_RAG_EGRESS_POLICY,
  type RagEgressPolicy,
  RagEgressPolicySchema,
  type RagEmbeddingProviderMode,
} from '@yesson/contracts';
import type { RagProviderConfigRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { FetchLike } from '../media/ssrf.js';
import type { CryptoKeyring } from '../security/crypto-keyring.js';
import { decryptRagProviderApiKey } from './crypto.js';
import { type RagEndpointValidationOptions, validateRagProviderEndpoint } from './egress-guard.js';
import type {
  EmbedBatchRequest,
  EmbedBatchResponse,
  EmbeddingProvider,
  ProviderHealthStatus,
} from './interfaces.js';

const DEFAULT_EMBEDDING_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BATCH_SIZE = 64;

/**
 * Normalizes an OpenAI-compatible base URL into its `/v1/embeddings` endpoint.
 * Supports Ollama (`http://127.0.0.1:11434/v1`), llama.cpp, HuggingFace TEI,
 * vLLM, OpenAI (`https://api.openai.com/v1`), and full `/v1/embeddings` URLs.
 */
export function resolveOpenAiEmbeddingsUrl(baseUrl: string): string {
  const parsed = new URL(baseUrl.trim());
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (cleanPath.endsWith('/embeddings')) {
    parsed.pathname = cleanPath;
  } else if (cleanPath.endsWith('/v1')) {
    parsed.pathname = `${cleanPath}/embeddings`;
  } else if (cleanPath.length === 0) {
    parsed.pathname = '/v1/embeddings';
  } else {
    parsed.pathname = `${cleanPath}/v1/embeddings`;
  }
  return parsed.toString();
}

/**
 * Default-OFF embedding provider guaranteeing strictly `0` outbound network calls
 * on fresh installations or workspaces with embeddings disabled (`ADR-0012`).
 */
export class DisabledEmbeddingProvider implements EmbeddingProvider {
  readonly mode: RagEmbeddingProviderMode = 'disabled';
  readonly model = 'disabled';
  readonly dimensions = 0;
  readonly isExternalEgress = false;

  async embed(_request: EmbedBatchRequest): Promise<EmbedBatchResponse> {
    throw new HttpError(409, 'conflict', 'Embeddings are disabled for this workspace', {
      reason: 'embeddings_disabled',
    });
  }

  async healthCheck(): Promise<ProviderHealthStatus> {
    return {
      ok: false,
      latencyMs: 0,
      error: 'Embeddings are disabled',
    };
  }
}

export interface ExternalEmbeddingEgressAuditPayload {
  readonly workspaceId: string;
  readonly providerHost: string;
  readonly model: string;
  readonly dimensions: number;
  readonly batchSize: number;
  readonly tokenUsage: number;
  readonly inputType: 'document' | 'query';
}

export interface OpenAiCompatibleEmbeddingProviderOptions {
  readonly workspaceId: string;
  readonly mode: 'local_openai_compatible' | 'byo_external';
  readonly baseUrl: string;
  readonly model: string;
  readonly dimensions: number;
  readonly apiKey?: string | null;
  readonly egressPolicy?: RagEgressPolicy;
  readonly validationOptions?: RagEndpointValidationOptions;
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
  readonly maxBatchSize?: number;
  readonly sendDimensionsParam?: boolean;
  readonly onExternalEgress?: (
    payload: ExternalEmbeddingEgressAuditPayload,
  ) => Promise<void> | void;
}

interface OpenAiEmbeddingApiItem {
  index?: number;
  embedding?: unknown;
}

interface OpenAiEmbeddingApiResponse {
  data?: OpenAiEmbeddingApiItem[];
  model?: string;
  usage?: {
    prompt_tokens?: number;
    total_tokens?: number;
  };
}

/**
 * Egress-safe OpenAI-compatible `/v1/embeddings` provider supporting:
 * - **(a) Local / Self-Hosted (`local_openai_compatible`)**: Ollama, llama.cpp,
 *   HuggingFace TEI, vLLM — strictly allowlisted local/LAN targets, zero external egress.
 * - **(b) BYO External API (`byo_external`)**: OpenAI / Voyage / Cohere / Azure OpenAI —
 *   strictly gated by explicit admin consent, domain allowlist, workspace/teamspace
 *   opt-out, external SSRF checks, redirect refusal, and audit event emission.
 */
export class OpenAiCompatibleEmbeddingProvider implements EmbeddingProvider {
  readonly mode: 'local_openai_compatible' | 'byo_external';
  readonly model: string;
  readonly dimensions: number;
  readonly isExternalEgress: boolean;

  private readonly workspaceId: string;
  private readonly endpointUrl: string;
  private readonly apiKey: string | null;
  private readonly egressPolicy: RagEgressPolicy;
  private readonly validationOptions: RagEndpointValidationOptions;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly maxBatchSize: number;
  private readonly sendDimensionsParam: boolean;
  private readonly onExternalEgress:
    ((payload: ExternalEmbeddingEgressAuditPayload) => Promise<void> | void) | undefined;

  constructor(options: OpenAiCompatibleEmbeddingProviderOptions) {
    this.workspaceId = options.workspaceId;
    this.mode = options.mode;
    this.model = options.model.trim();
    this.dimensions = Math.trunc(options.dimensions);
    this.isExternalEgress = options.mode === 'byo_external';
    this.endpointUrl = resolveOpenAiEmbeddingsUrl(options.baseUrl);
    this.apiKey = options.apiKey?.trim() ? options.apiKey.trim() : null;
    this.egressPolicy = options.egressPolicy ?? DEFAULT_RAG_EGRESS_POLICY;
    this.validationOptions = options.validationOptions ?? {};
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_EMBEDDING_TIMEOUT_MS;
    this.maxBatchSize = Math.max(1, Math.trunc(options.maxBatchSize ?? DEFAULT_MAX_BATCH_SIZE));
    this.sendDimensionsParam = options.sendDimensionsParam ?? false;
    this.onExternalEgress = options.onExternalEgress;

    if (!this.model) {
      throw new HttpError(400, 'validation_error', 'Embedding model name is required');
    }
    if (!Number.isInteger(this.dimensions) || this.dimensions < 1 || this.dimensions > 8192) {
      throw new HttpError(
        400,
        'validation_error',
        'Embedding dimensions must be an integer between 1 and 8192',
      );
    }
  }

  private async validateTargetUrl(): Promise<URL> {
    return validateRagProviderEndpoint(this.mode, this.endpointUrl, this.egressPolicy, {
      ...this.validationOptions,
      purpose: 'embedding',
    });
  }

  private async embedSingleBatch(
    validatedUrl: URL,
    texts: readonly string[],
    signal?: AbortSignal,
  ): Promise<{ vectors: number[][]; model: string; tokenUsage: number }> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }

    const bodyPayload: Record<string, unknown> = {
      model: this.model,
      input: texts,
    };
    if (this.sendDimensionsParam) {
      bodyPayload['dimensions'] = this.dimensions;
    }

    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

    const response = await this.fetchImpl(validatedUrl.toString(), {
      method: 'POST',
      redirect: 'manual',
      headers,
      body: JSON.stringify(bodyPayload),
      signal: combinedSignal,
    });

    // Refuse redirects to prevent redirect-based SSRF / egress allowlist bypass
    if (response.status >= 300 && response.status < 400) {
      throw new HttpError(
        502,
        'service_unavailable',
        `Embedding provider returned unexpected redirect (${response.status}); redirects are blocked`,
        { reason: 'embedding_redirect_blocked' },
      );
    }

    if (!response.ok) {
      const errSnippet = (await response.text().catch(() => '')).slice(0, 300);
      throw new HttpError(
        502,
        'service_unavailable',
        `Embedding provider request failed with HTTP ${response.status}${errSnippet ? `: ${errSnippet}` : ''}`,
        { reason: 'embedding_provider_http_error', status: response.status },
      );
    }

    const parsed = (await response.json()) as OpenAiEmbeddingApiResponse;
    if (!parsed || !Array.isArray(parsed.data) || parsed.data.length !== texts.length) {
      throw new HttpError(
        502,
        'service_unavailable',
        `Embedding provider returned ${Array.isArray(parsed?.data) ? parsed.data.length : 0} vectors for ${texts.length} inputs`,
        { reason: 'embedding_response_invalid' },
      );
    }

    const sorted = [...parsed.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    const vectors: number[][] = [];
    for (const item of sorted) {
      if (!Array.isArray(item.embedding) || item.embedding.length === 0) {
        throw new HttpError(
          502,
          'service_unavailable',
          'Embedding provider returned an empty or malformed vector',
          { reason: 'embedding_response_invalid' },
        );
      }
      if (item.embedding.length !== this.dimensions) {
        throw new HttpError(
          502,
          'service_unavailable',
          `Embedding dimension mismatch: expected ${this.dimensions}, received ${item.embedding.length}`,
          { reason: 'embedding_dimension_mismatch' },
        );
      }
      const vec: number[] = [];
      for (const val of item.embedding) {
        if (typeof val !== 'number' || !Number.isFinite(val)) {
          throw new HttpError(
            502,
            'service_unavailable',
            'Embedding provider returned a non-finite vector component',
            { reason: 'embedding_response_invalid' },
          );
        }
        vec.push(val);
      }
      vectors.push(vec);
    }

    const tokenUsage =
      typeof parsed.usage?.total_tokens === 'number' && parsed.usage.total_tokens >= 0
        ? Math.trunc(parsed.usage.total_tokens)
        : typeof parsed.usage?.prompt_tokens === 'number' && parsed.usage.prompt_tokens >= 0
          ? Math.trunc(parsed.usage.prompt_tokens)
          : texts.reduce((sum, t) => sum + Math.max(1, Math.ceil(t.length / 4)), 0);

    return {
      vectors,
      model:
        typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : this.model,
      tokenUsage,
    };
  }

  async embed(request: EmbedBatchRequest): Promise<EmbedBatchResponse> {
    if (request.texts.length === 0) {
      return {
        vectors: [],
        model: this.model,
        dimensions: this.dimensions,
        tokenUsage: 0,
      };
    }

    // Re-validate endpoint before EVERY request (defends against DNS rebinding & policy drift)
    const validatedUrl = await this.validateTargetUrl();

    const allVectors: number[][] = [];
    let totalTokens = 0;
    let resolvedModel = this.model;

    for (let offset = 0; offset < request.texts.length; offset += this.maxBatchSize) {
      const slice = request.texts.slice(offset, offset + this.maxBatchSize);
      const batch = await this.embedSingleBatch(validatedUrl, slice, request.signal);
      allVectors.push(...batch.vectors);
      totalTokens += batch.tokenUsage;
      resolvedModel = batch.model;
    }

    if (this.isExternalEgress && this.onExternalEgress) {
      await this.onExternalEgress({
        workspaceId: this.workspaceId,
        providerHost: validatedUrl.hostname.toLowerCase(),
        model: resolvedModel,
        dimensions: this.dimensions,
        batchSize: request.texts.length,
        tokenUsage: totalTokens,
        inputType: request.inputType ?? 'document',
      });
    }

    return {
      vectors: allVectors,
      model: resolvedModel,
      dimensions: this.dimensions,
      tokenUsage: totalTokens,
    };
  }

  async healthCheck(): Promise<ProviderHealthStatus> {
    const start = Date.now();
    try {
      await this.embed({ texts: ['health check'], inputType: 'query' });
      return {
        ok: true,
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : 'Embedding provider health check failed',
      };
    }
  }
}

export interface CreateEmbeddingProviderOptions {
  readonly keyring?: CryptoKeyring;
  readonly validationOptions?: RagEndpointValidationOptions;
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
  readonly maxBatchSize?: number;
  readonly onExternalEgress?: (
    payload: ExternalEmbeddingEgressAuditPayload,
  ) => Promise<void> | void;
}

/**
 * Instantiates the workspace's active `EmbeddingProvider` from its stored
 * `rag_provider_config` row.
 *
 * Always returns `DisabledEmbeddingProvider` (`0` outbound network calls) when
 * no config row exists, `enabled === false`, or `embedding_mode === 'disabled'`.
 */
export function createEmbeddingProviderFromConfig(
  config: RagProviderConfigRow | null | undefined,
  options: CreateEmbeddingProviderOptions = {},
): EmbeddingProvider {
  if (!config || !config.enabled || config.embedding_mode === 'disabled') {
    return new DisabledEmbeddingProvider();
  }

  if (!config.embedding_base_url || !config.embedding_model || !config.embedding_dimensions) {
    return new DisabledEmbeddingProvider();
  }

  const parsedEgress = RagEgressPolicySchema.parse(
    config.egress_policy ?? DEFAULT_RAG_EGRESS_POLICY,
  );

  let decryptedApiKey: string | null = null;
  if (config.embedding_api_key_encrypted) {
    if (!options.keyring) {
      throw new HttpError(
        500,
        'internal_error',
        'CryptoKeyring is required to decrypt stored RAG embedding API key',
      );
    }
    decryptedApiKey = decryptRagProviderApiKey(options.keyring, config.embedding_api_key_encrypted);
  }

  return new OpenAiCompatibleEmbeddingProvider({
    workspaceId: config.workspace_id,
    mode: config.embedding_mode,
    baseUrl: config.embedding_base_url,
    model: config.embedding_model,
    dimensions: config.embedding_dimensions,
    apiKey: decryptedApiKey,
    egressPolicy: parsedEgress,
    ...(options.validationOptions ? { validationOptions: options.validationOptions } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.maxBatchSize !== undefined ? { maxBatchSize: options.maxBatchSize } : {}),
    ...(options.onExternalEgress ? { onExternalEgress: options.onExternalEgress } : {}),
  });
}
