import { createHash } from 'node:crypto';
import {
  DEFAULT_RAG_EGRESS_POLICY,
  type RagChunkItem,
  type RagChunkListQuery,
  type RagChunkListResponse,
  type RagChunkUpdateRequest,
  type RagEgressPolicy,
  RagEgressPolicySchema,
  type RagProviderConfig,
  type UpdateRagProviderConfigRequestInput,
  UpdateRagProviderConfigRequestSchema,
  createUuidV7,
} from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import type { Database, RagProviderConfigRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { FetchLike } from '../media/ssrf.js';
import type { PermissionsService } from '../permissions/service.js';
import type { CryptoKeyring } from '../security/crypto-keyring.js';
import { decryptRagProviderApiKey, encryptRagProviderApiKey } from './crypto.js';
import {
  type RagEndpointValidationOptions,
  isExternalEmbeddingOptedOutForPage,
  validateByoExternalProviderUrl,
  validateLocalProviderUrl,
  validateRagProviderEndpoint,
} from './egress-guard.js';
import {
  DisabledEmbeddingProvider,
  type ExternalEmbeddingEgressAuditPayload,
  createEmbeddingProviderFromConfig,
} from './embedding-provider.js';
import type {
  EmbeddingProvider,
  RerankProvider,
  UpsertRagChunkInput,
  VectorStore,
} from './interfaces.js';
import { PgVectorStore } from './pg-vector-store.js';
import { QdrantVectorStore } from './qdrant-vector-store.js';
import {
  type ExternalRerankEgressAuditPayload,
  createRerankProviderFromConfig,
} from './rerank-provider.js';
import { toIso } from '../../lib/helpers.js';

export interface SyncPageChunksResult {
  readonly embedded: number;
  readonly reused: number;
  readonly skippedDisabled: boolean;
  readonly skippedOptOut: boolean;
  readonly optOutReason?: 'workspace_opt_out' | 'teamspace_opt_out';
  readonly tokenUsage: number;
}

export interface SyncAfterProjectionPayload {
  readonly updatedPageIds: readonly string[];
  readonly purgedPageIds: readonly string[];
}

export interface SyncAfterProjectionResult {
  readonly pagesEmbedded: number;
  readonly pagesSkippedOptOut: number;
  readonly pagesPurged: number;
  readonly chunksEmbedded: number;
  readonly tokenUsage: number;
}

export interface RagChunkIndexer {
  syncAfterProjection(
    workspaceId: string,
    payload: SyncAfterProjectionPayload,
  ): Promise<SyncAfterProjectionResult>;
  deletePageChunks(workspaceId: string, pageId: string): Promise<void>;
}

export interface RagIndexingServiceOptions {
  readonly keyring?: CryptoKeyring;
  readonly validationOptions?: RagEndpointValidationOptions;
  readonly fetchImpl?: FetchLike;
  readonly embeddingTimeoutMs?: number;
  readonly embeddingMaxBatchSize?: number;
  readonly rerankTimeoutMs?: number;
  readonly qdrantEndpointMode?: 'local' | 'byo_external';
}

export interface SyncPageChunksOptions {
  readonly forceReembed?: boolean;
}

function parseHeadingPath(raw: string[] | string): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((x): x is string => typeof x === 'string');
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((x): x is string => typeof x === 'string');
      }
    } catch {
      return [];
    }
  }
  return [];
}

function formatChunkTextForEmbedding(headingPath: readonly string[], content: string): string {
  if (headingPath.length === 0) {
    return content;
  }
  return `${headingPath.join(' > ')}\n\n${content}`;
}

function extractSafeHost(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function computeChunkContentHash(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function estimateChunkTokens(content: string): number {
  return Math.max(1, Math.ceil(content.length / 4));
}

/**
 * Coordinates workspace RAG provider configuration (default-OFF, keyring-encrypted
 * API keys, audit logging), incremental `content_hash`-diffed embedding execution,
 * workspace/teamspace external-egress opt-outs, and VectorStore sync (`PgVectorStore`
 * + pluggable `QdrantVectorStore`).
 */
export class RagIndexingService implements RagChunkIndexer {
  private readonly pgVectorStore: PgVectorStore;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly permissionsService: PermissionsService,
    private readonly options: RagIndexingServiceOptions = {},
  ) {
    this.pgVectorStore = new PgVectorStore(db, permissionsService);
  }

  getPgVectorStore(): PgVectorStore {
    return this.pgVectorStore;
  }

  async getProviderConfigRow(workspaceId: string): Promise<RagProviderConfigRow | null> {
    const row = await this.db
      .selectFrom('rag_provider_config')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();
    return row ?? null;
  }

  async getProviderConfig(workspaceId: string): Promise<RagProviderConfig> {
    const [row, pgvectorAvailable] = await Promise.all([
      this.getProviderConfigRow(workspaceId),
      this.pgVectorStore.isAvailable(),
    ]);

    if (!row) {
      const nowIso = new Date().toISOString();
      return {
        id: createUuidV7(),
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
        egress_policy: DEFAULT_RAG_EGRESS_POLICY,
        pgvector_available: pgvectorAvailable,
        updated_by: null,
        created_at: nowIso,
        updated_at: nowIso,
      };
    }

    return this.serializeProviderConfig(row, pgvectorAvailable);
  }

  private serializeProviderConfig(
    row: RagProviderConfigRow,
    pgvectorAvailable: boolean,
  ): RagProviderConfig {
    return {
      id: row.id,
      workspace_id: row.workspace_id,
      enabled: row.enabled,
      vector_store_kind: row.vector_store_kind,
      vector_store_url: row.vector_store_url,
      vector_store_collection: row.vector_store_collection,
      vector_store_has_api_key: Boolean(row.vector_store_api_key_encrypted),
      vector_store_api_key_prefix: row.vector_store_api_key_prefix,
      embedding_mode: row.embedding_mode,
      embedding_base_url: row.embedding_base_url,
      embedding_model: row.embedding_model,
      embedding_dimensions: row.embedding_dimensions,
      embedding_has_api_key: Boolean(row.embedding_api_key_encrypted),
      embedding_api_key_prefix: row.embedding_api_key_prefix,
      rerank_mode: row.rerank_mode,
      rerank_base_url: row.rerank_base_url,
      rerank_model: row.rerank_model,
      rerank_has_api_key: Boolean(row.rerank_api_key_encrypted),
      rerank_api_key_prefix: row.rerank_api_key_prefix,
      egress_policy: RagEgressPolicySchema.parse(row.egress_policy ?? DEFAULT_RAG_EGRESS_POLICY),
      pgvector_available: pgvectorAvailable,
      updated_by: row.updated_by,
      created_at: toIso(row.created_at),
      updated_at: toIso(row.updated_at),
    };
  }

  /**
   * Validates, encrypts secrets via `CryptoKeyring`, persists `rag_provider_config`,
   * and emits a hash-chainable security audit event to `event_outbox` (NEVER logging
   * raw API keys).
   */
  async updateProviderConfig(
    workspaceId: string,
    rawInput: UpdateRagProviderConfigRequestInput,
    actorId: string | null = null,
  ): Promise<RagProviderConfig> {
    const existing = await this.getProviderConfigRow(workspaceId);
    const existingEgress = RagEgressPolicySchema.parse(
      existing?.egress_policy ?? DEFAULT_RAG_EGRESS_POLICY,
    );

    // Merge incoming patch with existing config so cross-field invariants validate cleanly
    const mergedForValidation: UpdateRagProviderConfigRequestInput = {
      enabled: rawInput.enabled ?? existing?.enabled ?? false,
      vector_store_kind: rawInput.vector_store_kind ?? existing?.vector_store_kind ?? 'pgvector',
      vector_store_url:
        rawInput.vector_store_url !== undefined
          ? rawInput.vector_store_url
          : (existing?.vector_store_url ?? null),
      vector_store_collection:
        rawInput.vector_store_collection !== undefined
          ? rawInput.vector_store_collection
          : (existing?.vector_store_collection ?? null),
      embedding_mode: rawInput.embedding_mode ?? existing?.embedding_mode ?? 'disabled',
      embedding_base_url:
        rawInput.embedding_base_url !== undefined
          ? rawInput.embedding_base_url
          : (existing?.embedding_base_url ?? null),
      embedding_model:
        rawInput.embedding_model !== undefined
          ? rawInput.embedding_model
          : (existing?.embedding_model ?? null),
      embedding_dimensions:
        rawInput.embedding_dimensions !== undefined
          ? rawInput.embedding_dimensions
          : (existing?.embedding_dimensions ?? null),
      rerank_mode: rawInput.rerank_mode ?? existing?.rerank_mode ?? 'disabled',
      rerank_base_url:
        rawInput.rerank_base_url !== undefined
          ? rawInput.rerank_base_url
          : (existing?.rerank_base_url ?? null),
      rerank_model:
        rawInput.rerank_model !== undefined
          ? rawInput.rerank_model
          : (existing?.rerank_model ?? null),
      egress_policy: rawInput.egress_policy ?? existingEgress,
      ...(rawInput.vector_store_api_key !== undefined
        ? { vector_store_api_key: rawInput.vector_store_api_key }
        : {}),
      ...(rawInput.embedding_api_key !== undefined
        ? { embedding_api_key: rawInput.embedding_api_key }
        : {}),
      ...(rawInput.rerank_api_key !== undefined ? { rerank_api_key: rawInput.rerank_api_key } : {}),
    };

    const parsed = UpdateRagProviderConfigRequestSchema.parse(mergedForValidation);
    const effectiveEgress = parsed.egress_policy ?? existingEgress;
    const effectiveEnabled = parsed.enabled ?? false;
    const effectiveEmbeddingMode = parsed.embedding_mode ?? 'disabled';
    const effectiveRerankMode = parsed.rerank_mode ?? 'disabled';

    // Validate active embedding endpoint against SSRF/egress guardrails at config time
    if (effectiveEnabled && effectiveEmbeddingMode !== 'disabled') {
      if (!parsed.embedding_base_url) {
        throw new HttpError(
          400,
          'validation_error',
          'embedding_base_url is required when embeddings are enabled',
        );
      }
      if (!parsed.embedding_model) {
        throw new HttpError(
          400,
          'validation_error',
          'embedding_model is required when embeddings are enabled',
        );
      }
      if (!parsed.embedding_dimensions) {
        throw new HttpError(
          400,
          'validation_error',
          'embedding_dimensions is required when embeddings are enabled',
        );
      }
      await validateRagProviderEndpoint(
        effectiveEmbeddingMode,
        parsed.embedding_base_url,
        effectiveEgress,
        {
          ...(this.options.validationOptions ?? {}),
          purpose: 'embedding',
        },
      );
    }

    // Validate active rerank endpoint against SSRF/egress guardrails at config time
    if (effectiveRerankMode !== 'disabled') {
      if (!parsed.rerank_base_url) {
        throw new HttpError(
          400,
          'validation_error',
          'rerank_base_url is required when rerank_mode is not "disabled"',
        );
      }
      if (!parsed.rerank_model) {
        throw new HttpError(
          400,
          'validation_error',
          'rerank_model is required when rerank_mode is not "disabled"',
        );
      }
      await validateRagProviderEndpoint(
        effectiveRerankMode,
        parsed.rerank_base_url,
        effectiveEgress,
        {
          ...(this.options.validationOptions ?? {}),
          purpose: 'rerank',
        },
      );
    }

    // Validate Qdrant URL if configured
    if (parsed.vector_store_kind === 'qdrant' && parsed.vector_store_url) {
      const qdrantMode = this.options.qdrantEndpointMode ?? 'local';
      if (qdrantMode === 'local') {
        await validateLocalProviderUrl(parsed.vector_store_url, {
          ...(this.options.validationOptions?.resolveDns
            ? { resolveDns: this.options.validationOptions.resolveDns }
            : {}),
          ...(this.options.validationOptions?.extraLocalAllowedCidrs
            ? { extraAllowedCidrs: this.options.validationOptions.extraLocalAllowedCidrs }
            : {}),
        });
      } else {
        await validateByoExternalProviderUrl(parsed.vector_store_url, effectiveEgress, {
          ...(this.options.validationOptions ?? {}),
          purpose: 'vector_store',
        });
      }
    }

    const encryptSecretUpdate = (
      incoming: string | null | undefined,
      prevEncrypted: string | null,
      prevKid: string | null,
      prevPrefix: string | null,
    ): { encrypted: string | null; kid: string | null; prefix: string | null } => {
      if (incoming === undefined) {
        return { encrypted: prevEncrypted, kid: prevKid, prefix: prevPrefix };
      }
      if (incoming === null) {
        return { encrypted: null, kid: null, prefix: null };
      }
      if (!this.options.keyring) {
        throw new HttpError(
          500,
          'internal_error',
          'CryptoKeyring is required to encrypt RAG provider API keys',
        );
      }
      return encryptRagProviderApiKey(this.options.keyring, incoming);
    };

    const vsSecret = encryptSecretUpdate(
      rawInput.vector_store_api_key,
      existing?.vector_store_api_key_encrypted ?? null,
      existing?.vector_store_api_key_kid ?? null,
      existing?.vector_store_api_key_prefix ?? null,
    );
    const embSecret = encryptSecretUpdate(
      rawInput.embedding_api_key,
      existing?.embedding_api_key_encrypted ?? null,
      existing?.embedding_api_key_kid ?? null,
      existing?.embedding_api_key_prefix ?? null,
    );
    const rerankSecret = encryptSecretUpdate(
      rawInput.rerank_api_key,
      existing?.rerank_api_key_encrypted ?? null,
      existing?.rerank_api_key_kid ?? null,
      existing?.rerank_api_key_prefix ?? null,
    );

    const now = new Date();
    const saved = await this.db.transaction().execute(async (trx) => {
      const row = existing
        ? await trx
            .updateTable('rag_provider_config')
            .set({
              enabled: effectiveEnabled,
              vector_store_kind: parsed.vector_store_kind ?? 'pgvector',
              vector_store_url: parsed.vector_store_url ?? null,
              vector_store_collection: parsed.vector_store_collection ?? null,
              vector_store_api_key_encrypted: vsSecret.encrypted,
              vector_store_api_key_kid: vsSecret.kid,
              vector_store_api_key_prefix: vsSecret.prefix,
              embedding_mode: effectiveEmbeddingMode,
              embedding_base_url: parsed.embedding_base_url ?? null,
              embedding_model: parsed.embedding_model ?? null,
              embedding_dimensions: parsed.embedding_dimensions ?? null,
              embedding_api_key_encrypted: embSecret.encrypted,
              embedding_api_key_kid: embSecret.kid,
              embedding_api_key_prefix: embSecret.prefix,
              rerank_mode: parsed.rerank_mode ?? 'disabled',
              rerank_base_url: parsed.rerank_base_url ?? null,
              rerank_model: parsed.rerank_model ?? null,
              rerank_api_key_encrypted: rerankSecret.encrypted,
              rerank_api_key_kid: rerankSecret.kid,
              rerank_api_key_prefix: rerankSecret.prefix,
              egress_policy: JSON.stringify(effectiveEgress),
              updated_by: actorId,
              updated_at: now,
            })
            .where('id', '=', existing.id)
            .where('workspace_id', '=', workspaceId)
            .returningAll()
            .executeTakeFirstOrThrow()
        : await trx
            .insertInto('rag_provider_config')
            .values({
              id: createUuidV7(),
              workspace_id: workspaceId,
              enabled: effectiveEnabled,
              vector_store_kind: parsed.vector_store_kind ?? 'pgvector',
              vector_store_url: parsed.vector_store_url ?? null,
              vector_store_collection: parsed.vector_store_collection ?? null,
              vector_store_api_key_encrypted: vsSecret.encrypted,
              vector_store_api_key_kid: vsSecret.kid,
              vector_store_api_key_prefix: vsSecret.prefix,
              embedding_mode: effectiveEmbeddingMode,
              embedding_base_url: parsed.embedding_base_url ?? null,
              embedding_model: parsed.embedding_model ?? null,
              embedding_dimensions: parsed.embedding_dimensions ?? null,
              embedding_api_key_encrypted: embSecret.encrypted,
              embedding_api_key_kid: embSecret.kid,
              embedding_api_key_prefix: embSecret.prefix,
              rerank_mode: parsed.rerank_mode ?? 'disabled',
              rerank_base_url: parsed.rerank_base_url ?? null,
              rerank_model: parsed.rerank_model ?? null,
              rerank_api_key_encrypted: rerankSecret.encrypted,
              rerank_api_key_kid: rerankSecret.kid,
              rerank_api_key_prefix: rerankSecret.prefix,
              egress_policy: JSON.stringify(effectiveEgress),
              updated_by: actorId,
              created_at: now,
              updated_at: now,
            })
            .returningAll()
            .executeTakeFirstOrThrow();

      const isExternalEnabled =
        row.enabled &&
        (row.embedding_mode === 'byo_external' || row.rerank_mode === 'byo_external');

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: isExternalEnabled
            ? 'rag.external_egress_enabled'
            : 'rag.provider_config_updated',
          actor_id: actorId,
          payload: {
            workspace_id: workspaceId,
            enabled: row.enabled,
            vector_store_kind: row.vector_store_kind,
            embedding_mode: row.embedding_mode,
            embedding_host: extractSafeHost(row.embedding_base_url),
            embedding_model: row.embedding_model,
            rerank_mode: row.rerank_mode,
            allow_external_egress: effectiveEgress.allow_external_egress,
            admin_consent_acknowledged: effectiveEgress.admin_consent_acknowledged,
            allowed_domains: effectiveEgress.allowed_domains,
            disable_external_embeddings: effectiveEgress.disable_external_embeddings,
            opted_out_teamspace_count: effectiveEgress.opted_out_teamspace_ids.length,
          },
        })
        .execute();

      return row;
    });

    const pgvectorAvailable = await this.pgVectorStore.isAvailable();
    return this.serializeProviderConfig(saved, pgvectorAvailable);
  }

  private async recordExternalEgressAuditEvent(
    payload: ExternalEmbeddingEgressAuditPayload,
  ): Promise<void> {
    await this.db
      .insertInto('event_outbox')
      .values({
        workspace_id: payload.workspaceId,
        event_type: 'rag.external_embedding_egress',
        actor_id: null,
        payload: {
          workspace_id: payload.workspaceId,
          provider_host: payload.providerHost,
          embedding_model: payload.model,
          embedding_dimensions: payload.dimensions,
          batch_size: payload.batchSize,
          token_usage: payload.tokenUsage,
          input_type: payload.inputType,
        },
      })
      .execute();
  }

  private async recordExternalRerankAuditEvent(
    payload: ExternalRerankEgressAuditPayload,
  ): Promise<void> {
    await this.db
      .insertInto('event_outbox')
      .values({
        workspace_id: payload.workspaceId,
        event_type: 'rag.external_rerank_egress',
        actor_id: null,
        payload: {
          workspace_id: payload.workspaceId,
          provider_host: payload.providerHost,
          rerank_model: payload.model,
          document_count: payload.documentCount,
        },
      })
      .execute();
  }

  private buildExternalVectorStore(config: RagProviderConfigRow | null): VectorStore | null {
    if (!config || config.vector_store_kind !== 'qdrant' || !config.vector_store_url) {
      return null;
    }

    let apiKey: string | null = null;
    if (config.vector_store_api_key_encrypted) {
      if (!this.options.keyring) {
        throw new HttpError(
          500,
          'internal_error',
          'CryptoKeyring is required to decrypt stored Qdrant API key',
        );
      }
      apiKey = decryptRagProviderApiKey(
        this.options.keyring,
        config.vector_store_api_key_encrypted,
      );
    }

    const egressPolicy = RagEgressPolicySchema.parse(
      config.egress_policy ?? DEFAULT_RAG_EGRESS_POLICY,
    );

    return new QdrantVectorStore({
      db: this.db,
      permissionsService: this.permissionsService,
      baseUrl: config.vector_store_url,
      ...(config.vector_store_collection ? { collectionName: config.vector_store_collection } : {}),
      apiKey,
      endpointMode: this.options.qdrantEndpointMode ?? 'local',
      egressPolicy,
      ...(this.options.validationOptions
        ? { validationOptions: this.options.validationOptions }
        : {}),
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
    });
  }

  async resolveWorkspaceProviders(workspaceId: string): Promise<{
    config: RagProviderConfigRow | null;
    egressPolicy: RagEgressPolicy;
    embeddingProvider: EmbeddingProvider;
    rerankProvider: RerankProvider;
    vectorStore: VectorStore;
    externalVectorStore: VectorStore | null;
  }> {
    const config = await this.getProviderConfigRow(workspaceId);
    const egressPolicy = RagEgressPolicySchema.parse(
      config?.egress_policy ?? DEFAULT_RAG_EGRESS_POLICY,
    );

    const embeddingProvider = createEmbeddingProviderFromConfig(config, {
      ...(this.options.keyring ? { keyring: this.options.keyring } : {}),
      ...(this.options.validationOptions
        ? { validationOptions: this.options.validationOptions }
        : {}),
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
      ...(this.options.embeddingTimeoutMs !== undefined
        ? { timeoutMs: this.options.embeddingTimeoutMs }
        : {}),
      ...(this.options.embeddingMaxBatchSize !== undefined
        ? { maxBatchSize: this.options.embeddingMaxBatchSize }
        : {}),
      onExternalEgress: async (payload) => {
        await this.recordExternalEgressAuditEvent(payload);
      },
    });

    const rerankProvider = createRerankProviderFromConfig(config, {
      ...(this.options.keyring ? { keyring: this.options.keyring } : {}),
      ...(this.options.validationOptions
        ? { validationOptions: this.options.validationOptions }
        : {}),
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
      ...(this.options.rerankTimeoutMs !== undefined
        ? { timeoutMs: this.options.rerankTimeoutMs }
        : {}),
      onExternalEgress: async (payload) => {
        await this.recordExternalRerankAuditEvent(payload);
      },
    });

    const externalVectorStore = this.buildExternalVectorStore(config);
    return {
      config,
      egressPolicy,
      embeddingProvider,
      rerankProvider,
      vectorStore: externalVectorStore ?? this.pgVectorStore,
      externalVectorStore,
    };
  }

  async deletePageChunks(workspaceId: string, pageId: string): Promise<void> {
    await this.pgVectorStore.deletePageChunks(workspaceId, pageId);
    const config = await this.getProviderConfigRow(workspaceId);
    const externalStore = this.buildExternalVectorStore(config);
    if (externalStore) {
      await externalStore.deletePageChunks(workspaceId, pageId);
    }
  }

  /**
   * Incrementally embeds ONLY changed/unembedded `rag_chunk` rows for `pageId`
   * (chunks whose `content_hash` did not change retain their existing embeddings
   * from `ProjectionsWorker`).
   *
   * Enforces:
   * - Default-OFF `0` outbound calls when RAG is disabled.
   * - Workspace & per-teamspace `disable_external_embeddings` / `opted_out_teamspace_ids`
   *   opt-outs (`0` outbound calls to BYO external APIs).
   */
  async syncPageChunks(
    workspaceId: string,
    pageId: string,
    options: SyncPageChunksOptions = {},
  ): Promise<SyncPageChunksResult> {
    const { config, egressPolicy, embeddingProvider, externalVectorStore } =
      await this.resolveWorkspaceProviders(workspaceId);

    if (
      !config ||
      !config.enabled ||
      embeddingProvider instanceof DisabledEmbeddingProvider ||
      embeddingProvider.mode === 'disabled'
    ) {
      return {
        embedded: 0,
        reused: 0,
        skippedDisabled: true,
        skippedOptOut: false,
        tokenUsage: 0,
      };
    }

    const page = await this.db
      .selectFrom('block')
      .select(['id', 'teamspace_id', 'deleted_at'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', pageId)
      .executeTakeFirst();

    if (!page || page.deleted_at !== null) {
      await this.deletePageChunks(workspaceId, pageId);
      return {
        embedded: 0,
        reused: 0,
        skippedDisabled: false,
        skippedOptOut: false,
        tokenUsage: 0,
      };
    }

    // Enforce workspace + per-teamspace external-egress opt-out before any outbound call
    if (embeddingProvider.isExternalEgress) {
      const optOut = isExternalEmbeddingOptedOutForPage(egressPolicy, page.teamspace_id);
      if (optOut.optedOut) {
        return {
          embedded: 0,
          reused: 0,
          skippedDisabled: false,
          skippedOptOut: true,
          ...(optOut.reason ? { optOutReason: optOut.reason } : {}),
          tokenUsage: 0,
        };
      }
    }

    const chunkRows = await this.db
      .selectFrom('rag_chunk')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('page_id', '=', pageId)
      .orderBy('chunk_index', 'asc')
      .execute();

    if (chunkRows.length === 0) {
      if (externalVectorStore) {
        await externalVectorStore.deletePageChunks(workspaceId, pageId);
      }
      return {
        embedded: 0,
        reused: 0,
        skippedDisabled: false,
        skippedOptOut: false,
        tokenUsage: 0,
      };
    }

    const needsEmbed = options.forceReembed
      ? chunkRows
      : chunkRows.filter(
          (row) =>
            row.embedding === null ||
            row.embedding_model !== embeddingProvider.model ||
            row.embedding_dimensions !== embeddingProvider.dimensions,
        );
    const reusedCount = chunkRows.length - needsEmbed.length;

    if (needsEmbed.length === 0) {
      return {
        embedded: 0,
        reused: reusedCount,
        skippedDisabled: false,
        skippedOptOut: false,
        tokenUsage: 0,
      };
    }

    const texts = needsEmbed.map((row) =>
      formatChunkTextForEmbedding(parseHeadingPath(row.heading_path), row.content),
    );
    const embedRes = await embeddingProvider.embed({
      texts,
      inputType: 'document',
    });

    const now = new Date();
    const upsertInputs: UpsertRagChunkInput[] = needsEmbed.map((row, idx) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      pageId: row.page_id,
      startBlockUuid: row.start_block_uuid,
      endBlockUuid: row.end_block_uuid,
      headingPath: parseHeadingPath(row.heading_path),
      chunkIndex: row.chunk_index,
      content: row.content,
      contentHash: row.content_hash,
      tokenEstimate: row.token_estimate,
      embeddingModel: embedRes.model,
      embeddingDimensions: embedRes.dimensions,
      embedding: embedRes.vectors[idx]!,
      embeddedAt: now,
    }));

    await this.pgVectorStore.upsertChunks(workspaceId, upsertInputs);

    if (externalVectorStore) {
      // Purge stale deleted chunks for this page in external store, then upsert active chunks
      await externalVectorStore.deletePageChunks(workspaceId, pageId);
      const allUpsertInputs: UpsertRagChunkInput[] = [];
      const newlyEmbeddedById = new Map(upsertInputs.map((u) => [u.id, u]));

      for (const row of chunkRows) {
        const fresh = newlyEmbeddedById.get(row.id);
        if (fresh) {
          allUpsertInputs.push(fresh);
          continue;
        }
        const parsedVec = parseStoredVector(row.embedding);
        if (parsedVec) {
          allUpsertInputs.push({
            id: row.id,
            workspaceId: row.workspace_id,
            pageId: row.page_id,
            startBlockUuid: row.start_block_uuid,
            endBlockUuid: row.end_block_uuid,
            headingPath: parseHeadingPath(row.heading_path),
            chunkIndex: row.chunk_index,
            content: row.content,
            contentHash: row.content_hash,
            tokenEstimate: row.token_estimate,
            embeddingModel: row.embedding_model,
            embeddingDimensions: row.embedding_dimensions,
            embedding: parsedVec,
            embeddedAt: row.embedded_at,
          });
        }
      }
      if (allUpsertInputs.length > 0) {
        await externalVectorStore.upsertChunks(workspaceId, allUpsertInputs);
      }
    }

    return {
      embedded: upsertInputs.length,
      reused: reusedCount,
      skippedDisabled: false,
      skippedOptOut: false,
      tokenUsage: embedRes.tokenUsage,
    };
  }

  async syncAfterProjection(
    workspaceId: string,
    payload: SyncAfterProjectionPayload,
  ): Promise<SyncAfterProjectionResult> {
    let pagesEmbedded = 0;
    let pagesSkippedOptOut = 0;
    let pagesPurged = 0;
    let chunksEmbedded = 0;
    let tokenUsage = 0;

    // 1. Purge external vector store chunks for trashed/deleted pages
    if (payload.purgedPageIds.length > 0) {
      const config = await this.getProviderConfigRow(workspaceId);
      const externalStore = this.buildExternalVectorStore(config);
      for (const pageId of payload.purgedPageIds) {
        if (externalStore) {
          await externalStore.deletePageChunks(workspaceId, pageId);
        }
        pagesPurged += 1;
      }
    }

    if (payload.updatedPageIds.length === 0) {
      return {
        pagesEmbedded,
        pagesSkippedOptOut,
        pagesPurged,
        chunksEmbedded,
        tokenUsage,
      };
    }

    // Fast short-circuit when RAG is disabled on this workspace (0 outbound calls, 1 DB lookup)
    const config = await this.getProviderConfigRow(workspaceId);
    if (!config || !config.enabled || config.embedding_mode === 'disabled') {
      return {
        pagesEmbedded,
        pagesSkippedOptOut,
        pagesPurged,
        chunksEmbedded,
        tokenUsage,
      };
    }

    for (const pageId of payload.updatedPageIds) {
      const res = await this.syncPageChunks(workspaceId, pageId);
      if (res.skippedOptOut) {
        pagesSkippedOptOut += 1;
      } else if (res.embedded > 0) {
        pagesEmbedded += 1;
        chunksEmbedded += res.embedded;
        tokenUsage += res.tokenUsage;
      }
    }

    return {
      pagesEmbedded,
      pagesSkippedOptOut,
      pagesPurged,
      chunksEmbedded,
      tokenUsage,
    };
  }

  /**
   * Lists indexed RAG chunks for workspace-admin inspection with pagination and
   * optional `page_id` / substring `q` filters. Strictly scoped to `workspaceId`.
   */
  async listChunks(
    workspaceId: string,
    query: Partial<RagChunkListQuery> = {},
  ): Promise<RagChunkListResponse> {
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit ?? 25)));
    const offset = Math.max(0, Math.min(100_000, Math.trunc(query.offset ?? 0)));
    const pageId = query.page_id;
    const searchQ = query.q?.trim() ?? '';

    const conditions = [sql`rc.workspace_id = ${workspaceId}::uuid`];
    if (pageId) {
      conditions.push(sql`rc.page_id = ${pageId}::uuid`);
    }
    if (searchQ.length > 0) {
      const pattern = `%${escapeLikePattern(searchQ)}%`;
      conditions.push(
        sql`(rc.content ILIKE ${pattern} ESCAPE '\\' OR COALESCE(b.title, '') ILIKE ${pattern} ESCAPE '\\')`,
      );
    }

    const whereSql = sql.join(conditions, sql` AND `);

    const [countRes, rowsRes] = await Promise.all([
      sql<{ total: string }>`
        SELECT COUNT(*)::text AS total
        FROM rag_chunk rc
        LEFT JOIN block b
          ON b.id = rc.page_id
         AND b.workspace_id = rc.workspace_id
        WHERE ${whereSql}
      `.execute(this.db),
      sql<{
        id: string;
        workspace_id: string;
        page_id: string;
        page_title: string | null;
        start_block_uuid: string;
        end_block_uuid: string;
        heading_path: string[] | string;
        chunk_index: number;
        content: string;
        content_hash: string;
        token_estimate: number;
        has_embedding: boolean;
        embedding_model: string | null;
        embedding_dimensions: number | null;
        embedded_at: Date | string | null;
        created_at: Date | string;
        updated_at: Date | string;
      }>`
        SELECT
          rc.id,
          rc.workspace_id,
          rc.page_id,
          b.title AS page_title,
          rc.start_block_uuid,
          rc.end_block_uuid,
          rc.heading_path,
          rc.chunk_index,
          rc.content,
          rc.content_hash,
          rc.token_estimate,
          (rc.embedding IS NOT NULL) AS has_embedding,
          rc.embedding_model,
          rc.embedding_dimensions,
          rc.embedded_at,
          rc.created_at,
          rc.updated_at
        FROM rag_chunk rc
        LEFT JOIN block b
          ON b.id = rc.page_id
         AND b.workspace_id = rc.workspace_id
        WHERE ${whereSql}
        ORDER BY rc.updated_at DESC, rc.page_id ASC, rc.chunk_index ASC
        LIMIT ${limit}
        OFFSET ${offset}
      `.execute(this.db),
    ]);

    const total = Number(countRes.rows[0]?.total ?? 0);
    const results: RagChunkItem[] = rowsRes.rows.map((row) => ({
      id: row.id,
      workspace_id: row.workspace_id,
      page_id: row.page_id,
      page_title: row.page_title ?? 'Untitled',
      start_block_uuid: row.start_block_uuid,
      end_block_uuid: row.end_block_uuid,
      heading_path: parseHeadingPath(row.heading_path),
      chunk_index: Number(row.chunk_index),
      content: row.content,
      content_hash: row.content_hash,
      token_estimate: Number(row.token_estimate),
      has_embedding: Boolean(row.has_embedding),
      embedding_model: row.embedding_model,
      embedding_dimensions:
        row.embedding_dimensions !== null ? Number(row.embedding_dimensions) : null,
      embedded_at: row.embedded_at ? toIso(row.embedded_at) : null,
      created_at: toIso(row.created_at),
      updated_at: toIso(row.updated_at),
    }));

    return {
      object: 'list',
      total,
      limit,
      offset,
      has_more: offset + results.length < total,
      results,
    };
  }

  /**
   * Manually edits a workspace RAG chunk's text/headings, recalculates its SHA-256
   * `content_hash` and `token_estimate`, and optionally re-embeds it when an embedding
   * provider is enabled (respecting workspace & teamspace egress opt-outs).
   */
  async updateChunk(
    workspaceId: string,
    chunkId: string,
    input: RagChunkUpdateRequest,
    actorId: string | null = null,
  ): Promise<RagChunkItem> {
    const existing = await this.db
      .selectFrom('rag_chunk')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', chunkId)
      .executeTakeFirst();

    if (!existing) {
      throw new HttpError(404, 'not_found', 'RAG chunk not found');
    }

    const page = await this.db
      .selectFrom('block')
      .select(['id', 'title', 'teamspace_id'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', existing.page_id)
      .executeTakeFirst();

    const nextHeadingPath = input.heading_path ?? parseHeadingPath(existing.heading_path);
    const nextContent = input.content;
    const nextContentHash = computeChunkContentHash(nextContent);
    const nextTokenEstimate = estimateChunkTokens(nextContent);
    const now = new Date();

    let nextEmbedding: readonly number[] | null = null;
    let nextEmbeddingModel: string | null = null;
    let nextEmbeddingDimensions: number | null = null;
    let nextEmbeddedAt: Date | null = null;

    const { config, egressPolicy, embeddingProvider, externalVectorStore } =
      await this.resolveWorkspaceProviders(workspaceId);

    const canReembed =
      input.reembed !== false &&
      Boolean(config?.enabled) &&
      !(embeddingProvider instanceof DisabledEmbeddingProvider) &&
      embeddingProvider.mode !== 'disabled';

    if (canReembed) {
      const optedOut =
        embeddingProvider.isExternalEgress &&
        isExternalEmbeddingOptedOutForPage(egressPolicy, page?.teamspace_id ?? null).optedOut;
      if (!optedOut) {
        const embedRes = await embeddingProvider.embed({
          texts: [formatChunkTextForEmbedding(nextHeadingPath, nextContent)],
          inputType: 'document',
        });
        nextEmbedding = embedRes.vectors[0] ?? null;
        nextEmbeddingModel = embedRes.model;
        nextEmbeddingDimensions = embedRes.dimensions;
        nextEmbeddedAt = now;
      }
    }

    const upsertPayload: UpsertRagChunkInput = {
      id: existing.id,
      workspaceId: existing.workspace_id,
      pageId: existing.page_id,
      startBlockUuid: existing.start_block_uuid,
      endBlockUuid: existing.end_block_uuid,
      headingPath: nextHeadingPath,
      chunkIndex: existing.chunk_index,
      content: nextContent,
      contentHash: nextContentHash,
      tokenEstimate: nextTokenEstimate,
      embeddingModel: nextEmbeddingModel,
      embeddingDimensions: nextEmbeddingDimensions,
      embedding: nextEmbedding,
      embeddedAt: nextEmbeddedAt,
    };

    await this.pgVectorStore.upsertChunks(workspaceId, [upsertPayload]);

    if (externalVectorStore && nextEmbedding !== null) {
      await externalVectorStore.upsertChunks(workspaceId, [upsertPayload]);
    }

    await this.db
      .insertInto('event_outbox')
      .values({
        workspace_id: workspaceId,
        event_type: 'rag.chunk_updated',
        actor_id: actorId,
        payload: {
          workspace_id: workspaceId,
          chunk_id: existing.id,
          page_id: existing.page_id,
          reembedded: nextEmbedding !== null,
          content_hash: nextContentHash,
        },
      })
      .execute()
      .catch(() => {});

    return {
      id: existing.id,
      workspace_id: existing.workspace_id,
      page_id: existing.page_id,
      page_title: page?.title ?? 'Untitled',
      start_block_uuid: existing.start_block_uuid,
      end_block_uuid: existing.end_block_uuid,
      heading_path: nextHeadingPath,
      chunk_index: existing.chunk_index,
      content: nextContent,
      content_hash: nextContentHash,
      token_estimate: nextTokenEstimate,
      has_embedding: nextEmbedding !== null,
      embedding_model: nextEmbeddingModel,
      embedding_dimensions: nextEmbeddingDimensions,
      embedded_at: nextEmbeddedAt ? nextEmbeddedAt.toISOString() : null,
      created_at: toIso(existing.created_at),
      updated_at: now.toISOString(),
    };
  }

  /**
   * Deletes a single RAG chunk by ID within `workspaceId` and synchronizes any
   * configured external vector store for its parent page.
   */
  async deleteChunk(
    workspaceId: string,
    chunkId: string,
    actorId: string | null = null,
  ): Promise<{ deleted: true; id: string }> {
    const deleted = await this.db
      .deleteFrom('rag_chunk')
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', chunkId)
      .returning(['id', 'page_id'])
      .executeTakeFirst();

    if (!deleted) {
      throw new HttpError(404, 'not_found', 'RAG chunk not found');
    }

    const config = await this.getProviderConfigRow(workspaceId);
    const externalStore = this.buildExternalVectorStore(config);
    if (externalStore) {
      // Rebuild external store points for the affected page from remaining PostgreSQL chunks
      await externalStore.deletePageChunks(workspaceId, deleted.page_id);
      const remaining = await this.db
        .selectFrom('rag_chunk')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('page_id', '=', deleted.page_id)
        .orderBy('chunk_index', 'asc')
        .execute();
      const upsertInputs: UpsertRagChunkInput[] = [];
      for (const row of remaining) {
        const parsedVec = parseStoredVector(row.embedding);
        if (parsedVec) {
          upsertInputs.push({
            id: row.id,
            workspaceId: row.workspace_id,
            pageId: row.page_id,
            startBlockUuid: row.start_block_uuid,
            endBlockUuid: row.end_block_uuid,
            headingPath: parseHeadingPath(row.heading_path),
            chunkIndex: row.chunk_index,
            content: row.content,
            contentHash: row.content_hash,
            tokenEstimate: row.token_estimate,
            embeddingModel: row.embedding_model,
            embeddingDimensions: row.embedding_dimensions,
            embedding: parsedVec,
            embeddedAt: row.embedded_at,
          });
        }
      }
      if (upsertInputs.length > 0) {
        await externalStore.upsertChunks(workspaceId, upsertInputs);
      }
    }

    await this.db
      .insertInto('event_outbox')
      .values({
        workspace_id: workspaceId,
        event_type: 'rag.chunk_deleted',
        actor_id: actorId,
        payload: {
          workspace_id: workspaceId,
          chunk_id: deleted.id,
          page_id: deleted.page_id,
        },
      })
      .execute()
      .catch(() => {});

    return { deleted: true, id: deleted.id };
  }
}

function parseStoredVector(raw: string | number[] | null): number[] | null {
  if (raw === null) return null;
  if (Array.isArray(raw)) {
    return raw.every((n) => typeof n === 'number' && Number.isFinite(n)) ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      const nums = trimmed
        .slice(1, -1)
        .split(',')
        .map((s) => Number(s.trim()));
      return nums.length > 0 && nums.every((n) => Number.isFinite(n)) ? nums : null;
    }
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      const nums = trimmed
        .slice(1, -1)
        .split(',')
        .map((s) => Number(s.trim()));
      return nums.length > 0 && nums.every((n) => Number.isFinite(n)) ? nums : null;
    }
  }
  return null;
}
