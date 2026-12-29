import {
  type ControlRagBackfillRequest,
  ControlRagBackfillRequestSchema,
  type RagBackfillCursor,
  RagBackfillCursorSchema,
  type RagBackfillJob,
  type RagBackfillJobListResponse,
  RagBackfillJobListResponseSchema,
  RagBackfillJobSchema,
  type RagBackfillTelemetry,
  RagBackfillTelemetrySchema,
  type RagEmbeddingProviderMode,
  type StartRagBackfillRequest,
  StartRagBackfillRequestSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import PgBoss from 'pg-boss';
import type { Database, RagBackfillJobRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { ProjectionsWorker } from '../projections/worker.js';
import type { RagIndexingService } from './indexing-service.js';

export const RAG_BACKFILL_QUEUE = 'yesson.rag_backfill';
const DEFAULT_BACKFILL_BATCH_SIZE = 10;
const INDEXABLE_BLOCK_TYPES = ['page', 'database', 'row'] as const;

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toNullableIso(value: Date | string | null): string | null {
  return value === null ? null : toIso(value);
}

function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

interface StoredCursorState extends RagBackfillCursor {
  force_reembed?: boolean;
}

function parseStoredCursor(raw: unknown): StoredCursorState {
  const obj = parseJsonObject(raw);
  const parsed = RagBackfillCursorSchema.parse(obj);
  return {
    ...parsed,
    ...(obj['force_reembed'] === true ? { force_reembed: true } : {}),
  };
}

function parseStoredTelemetry(raw: unknown): RagBackfillTelemetry {
  return RagBackfillTelemetrySchema.parse(parseJsonObject(raw));
}

export function serializeBackfillJob(row: RagBackfillJobRow): RagBackfillJob {
  return RagBackfillJobSchema.parse({
    id: row.id,
    workspace_id: row.workspace_id,
    status: row.status,
    trigger: row.trigger,
    embedding_model: row.embedding_model,
    embedding_dimensions: row.embedding_dimensions,
    rate_limit_rpm: Number(row.rate_limit_rpm),
    cursor_state: RagBackfillCursorSchema.parse(parseJsonObject(row.cursor_state)),
    telemetry: parseStoredTelemetry(row.telemetry),
    error_message: row.error_message,
    created_by: row.created_by,
    started_at: toNullableIso(row.started_at),
    paused_at: toNullableIso(row.paused_at),
    completed_at: toNullableIso(row.completed_at),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  });
}

/**
 * Estimates API cost in USD for token usage telemetry.
 * Local/self-hosted providers always report `$0`.
 */
export function estimateEmbeddingCostUsd(
  mode: RagEmbeddingProviderMode,
  model: string | null | undefined,
  tokens: number,
): number {
  if (mode !== 'byo_external' || tokens <= 0) {
    return 0;
  }
  const normalized = (model ?? '').toLowerCase();
  let usdPerMillion = 0.06;
  if (normalized.includes('3-small') || normalized.includes('lite')) {
    usdPerMillion = 0.02;
  } else if (normalized.includes('3-large')) {
    usdPerMillion = 0.13;
  } else if (normalized.includes('ada-002')) {
    usdPerMillion = 0.1;
  }
  return Number(((tokens / 1_000_000) * usdPerMillion).toFixed(8));
}

export interface RagBackfillServiceOptions {
  readonly batchSize?: number;
  readonly sleepImpl?: (ms: number) => Promise<void>;
  readonly now?: () => Date;
}

export interface ProcessBackfillJobOptions {
  readonly maxBatches?: number;
  readonly onBeforePage?: (pageId: string, pagesProcessedSoFar: number) => Promise<void> | void;
  readonly rethrowOnError?: boolean;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Crash-resumable, rate-throttled RAG embedding backfill service (`ADR-0012` / `P-M19-03`).
 *
 * Uses monotonic UUIDv7 keyset cursor checkpoints (`cursor_state.last_page_id`) persisted
 * to `rag_backfill_job` after each page, `content_hash` diffing via `ProjectionsWorker`,
 * and idempotent `ON CONFLICT` upserts so mid-run crashes or pause/resume cycles produce
 * strictly `0` duplicate chunks.
 */
export class RagBackfillService {
  private readonly chunkProjector: ProjectionsWorker;
  private readonly batchSize: number;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly now: () => Date;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly ragIndexingService: RagIndexingService,
    options: RagBackfillServiceOptions = {},
  ) {
    // Dedicated ProjectionsWorker WITHOUT ragIndexer so backfill controls pacing & telemetry
    this.chunkProjector = new ProjectionsWorker(db);
    this.batchSize = Math.max(1, Math.trunc(options.batchSize ?? DEFAULT_BACKFILL_BATCH_SIZE));
    this.sleepImpl = options.sleepImpl ?? defaultSleep;
    this.now = options.now ?? (() => new Date());
  }

  private async appendOutbox(
    workspaceId: string,
    eventType: string,
    actorId: string | null,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.db
      .insertInto('event_outbox')
      .values({
        workspace_id: workspaceId,
        event_type: eventType,
        actor_id: actorId,
        payload,
      })
      .execute();
  }

  async listJobs(workspaceId: string): Promise<RagBackfillJobListResponse> {
    const rows = await this.db
      .selectFrom('rag_backfill_job')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .orderBy('created_at', 'desc')
      .limit(50)
      .execute();

    return RagBackfillJobListResponseSchema.parse({
      object: 'list',
      results: rows.map(serializeBackfillJob),
    });
  }

  async getJob(workspaceId: string, jobId: string): Promise<RagBackfillJob> {
    const row = await this.db
      .selectFrom('rag_backfill_job')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', jobId)
      .executeTakeFirst();
    if (!row) {
      throw new HttpError(404, 'not_found', `RAG backfill job ${jobId} not found`);
    }
    return serializeBackfillJob(row);
  }

  async startJob(
    workspaceId: string,
    rawInput: StartRagBackfillRequest | Record<string, unknown>,
    actorId: string | null = null,
  ): Promise<RagBackfillJob> {
    const input = StartRagBackfillRequestSchema.parse(rawInput ?? {});
    const config = await this.ragIndexingService.getProviderConfigRow(workspaceId);
    if (!config || !config.enabled || config.embedding_mode === 'disabled') {
      throw new HttpError(
        400,
        'validation_error',
        'Embeddings must be enabled in RAG provider settings before starting a backfill job',
        { reason: 'embeddings_disabled' },
      );
    }

    const activeExisting = await this.db
      .selectFrom('rag_backfill_job')
      .select(['id', 'status'])
      .where('workspace_id', '=', workspaceId)
      .where('status', 'in', ['pending', 'running'])
      .executeTakeFirst();

    if (activeExisting) {
      throw new HttpError(
        409,
        'conflict',
        `A RAG backfill job (${activeExisting.id}) is already ${activeExisting.status} for this workspace`,
        { existing_job_id: activeExisting.id },
      );
    }

    const countRow = await this.db
      .selectFrom('block')
      .select((eb) => eb.fn.countAll<string>().as('cnt'))
      .where('workspace_id', '=', workspaceId)
      .where('deleted_at', 'is', null)
      .where('type', 'in', [...INDEXABLE_BLOCK_TYPES])
      .executeTakeFirst();
    const pagesTotal = Number(countRow?.cnt ?? 0);

    const now = this.now();
    const jobId = createUuidV7();
    const initialCursor: StoredCursorState = {
      last_page_id: null,
      last_updated_at: null,
      batch_number: 0,
      ...(input.force_reembed ? { force_reembed: true } : {}),
    };
    const initialTelemetry: RagBackfillTelemetry = {
      pages_total: pagesTotal,
      pages_processed: 0,
      pages_skipped_egress_opt_out: 0,
      chunks_created: 0,
      chunks_reused_unchanged: 0,
      chunks_deleted: 0,
      chunks_embedded: 0,
      tokens_embedded: 0,
      estimated_cost_usd: 0,
    };

    const row = await this.db
      .insertInto('rag_backfill_job')
      .values({
        id: jobId,
        workspace_id: workspaceId,
        status: 'pending',
        trigger: input.trigger,
        embedding_model: config.embedding_model,
        embedding_dimensions: config.embedding_dimensions,
        rate_limit_rpm: input.rate_limit_rpm,
        cursor_state: JSON.stringify(initialCursor),
        telemetry: JSON.stringify(initialTelemetry),
        error_message: null,
        created_by: actorId,
        started_at: null,
        paused_at: null,
        completed_at: null,
        created_at: now,
        updated_at: now,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    await this.appendOutbox(workspaceId, 'rag.backfill_started', actorId, {
      workspace_id: workspaceId,
      job_id: jobId,
      trigger: input.trigger,
      rate_limit_rpm: input.rate_limit_rpm,
      pages_total: pagesTotal,
      embedding_model: config.embedding_model,
    });

    return serializeBackfillJob(row);
  }

  async controlJob(
    workspaceId: string,
    jobId: string,
    rawInput: ControlRagBackfillRequest | Record<string, unknown>,
    actorId: string | null = null,
  ): Promise<{ job: RagBackfillJob; shouldEnqueue: boolean }> {
    const input = ControlRagBackfillRequestSchema.parse(rawInput);
    const existing = await this.db
      .selectFrom('rag_backfill_job')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', jobId)
      .executeTakeFirst();

    if (!existing) {
      throw new HttpError(404, 'not_found', `RAG backfill job ${jobId} not found`);
    }

    const now = this.now();

    if (input.action === 'pause') {
      if (existing.status !== 'pending' && existing.status !== 'running') {
        throw new HttpError(
          409,
          'conflict',
          `Cannot pause backfill job in status "${existing.status}"`,
        );
      }
      const updated = await this.db
        .updateTable('rag_backfill_job')
        .set({
          status: 'paused',
          paused_at: now,
          updated_at: now,
        })
        .where('id', '=', jobId)
        .where('workspace_id', '=', workspaceId)
        .returningAll()
        .executeTakeFirstOrThrow();

      await this.appendOutbox(workspaceId, 'rag.backfill_paused', actorId, {
        workspace_id: workspaceId,
        job_id: jobId,
      });

      return { job: serializeBackfillJob(updated), shouldEnqueue: false };
    }

    if (input.action === 'resume') {
      if (existing.status !== 'paused' && existing.status !== 'failed') {
        throw new HttpError(
          409,
          'conflict',
          `Cannot resume backfill job in status "${existing.status}"`,
        );
      }
      const config = await this.ragIndexingService.getProviderConfigRow(workspaceId);
      if (!config || !config.enabled || config.embedding_mode === 'disabled') {
        throw new HttpError(
          400,
          'validation_error',
          'Embeddings must be enabled before resuming a backfill job',
          { reason: 'embeddings_disabled' },
        );
      }

      const updated = await this.db
        .updateTable('rag_backfill_job')
        .set({
          status: 'pending',
          paused_at: null,
          error_message: null,
          updated_at: now,
        })
        .where('id', '=', jobId)
        .where('workspace_id', '=', workspaceId)
        .returningAll()
        .executeTakeFirstOrThrow();

      await this.appendOutbox(workspaceId, 'rag.backfill_resumed', actorId, {
        workspace_id: workspaceId,
        job_id: jobId,
      });

      return { job: serializeBackfillJob(updated), shouldEnqueue: true };
    }

    // cancel
    if (
      existing.status !== 'pending' &&
      existing.status !== 'running' &&
      existing.status !== 'paused'
    ) {
      throw new HttpError(
        409,
        'conflict',
        `Cannot cancel backfill job in status "${existing.status}"`,
      );
    }

    const updated = await this.db
      .updateTable('rag_backfill_job')
      .set({
        status: 'cancelled',
        completed_at: now,
        updated_at: now,
      })
      .where('id', '=', jobId)
      .where('workspace_id', '=', workspaceId)
      .returningAll()
      .executeTakeFirstOrThrow();

    await this.appendOutbox(workspaceId, 'rag.backfill_cancelled', actorId, {
      workspace_id: workspaceId,
      job_id: jobId,
    });

    return { job: serializeBackfillJob(updated), shouldEnqueue: false };
  }

  /**
   * Executes or resumes a backfill job from its persisted `cursor_state` until
   * completed, paused, cancelled, failed, or `maxBatches` is reached.
   */
  async processJob(
    jobId: string,
    workspaceId: string,
    options: ProcessBackfillJobOptions = {},
  ): Promise<RagBackfillJob> {
    const initialRow = await this.db
      .selectFrom('rag_backfill_job')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', jobId)
      .executeTakeFirst();

    if (!initialRow) {
      throw new HttpError(404, 'not_found', `RAG backfill job ${jobId} not found`);
    }

    if (initialRow.status !== 'pending' && initialRow.status !== 'running') {
      return serializeBackfillJob(initialRow);
    }

    const startNow = this.now();
    const currentRow = await this.db
      .updateTable('rag_backfill_job')
      .set({
        status: 'running',
        started_at: initialRow.started_at ?? startNow,
        paused_at: null,
        error_message: null,
        updated_at: startNow,
      })
      .where('id', '=', jobId)
      .where('workspace_id', '=', workspaceId)
      .where('status', 'in', ['pending', 'running'])
      .returningAll()
      .executeTakeFirst();

    if (!currentRow) {
      return this.getJob(workspaceId, jobId);
    }

    const config = await this.ragIndexingService.getProviderConfigRow(workspaceId);
    if (!config || !config.enabled || config.embedding_mode === 'disabled') {
      const failed = await this.db
        .updateTable('rag_backfill_job')
        .set({
          status: 'failed',
          error_message: 'Embeddings are disabled for this workspace',
          updated_at: this.now(),
        })
        .where('id', '=', jobId)
        .where('workspace_id', '=', workspaceId)
        .returningAll()
        .executeTakeFirstOrThrow();
      return serializeBackfillJob(failed);
    }

    let cursor = parseStoredCursor(currentRow.cursor_state);
    let telemetry = parseStoredTelemetry(currentRow.telemetry);
    const forceReembed = Boolean(cursor.force_reembed);
    const rateLimitRpm = Math.max(1, Number(currentRow.rate_limit_rpm || 60));
    const minIntervalMs = Math.ceil(60_000 / rateLimitRpm);
    let lastEmbedCallAt: number | null = null;
    let batchesExecuted = 0;

    try {
      while (options.maxBatches === undefined || batchesExecuted < options.maxBatches) {
        // Re-read status before each batch so pause/cancel takes effect cleanly
        const liveStatusRow = await this.db
          .selectFrom('rag_backfill_job')
          .select(['status'])
          .where('id', '=', jobId)
          .where('workspace_id', '=', workspaceId)
          .executeTakeFirst();

        if (!liveStatusRow || liveStatusRow.status !== 'running') {
          return this.getJob(workspaceId, jobId);
        }

        let pageQuery = this.db
          .selectFrom('block')
          .select(['id', 'updated_at'])
          .where('workspace_id', '=', workspaceId)
          .where('deleted_at', 'is', null)
          .where('type', 'in', [...INDEXABLE_BLOCK_TYPES])
          .orderBy('id', 'asc')
          .limit(this.batchSize);

        if (cursor.last_page_id) {
          pageQuery = pageQuery.where('id', '>', cursor.last_page_id);
        }

        const pages = await pageQuery.execute();
        if (pages.length === 0) {
          const doneNow = this.now();
          const completed = await this.db
            .updateTable('rag_backfill_job')
            .set({
              status: 'completed',
              cursor_state: JSON.stringify(cursor),
              telemetry: JSON.stringify(telemetry),
              completed_at: doneNow,
              updated_at: doneNow,
            })
            .where('id', '=', jobId)
            .where('workspace_id', '=', workspaceId)
            .where('status', '=', 'running')
            .returningAll()
            .executeTakeFirst();

          if (completed) {
            await this.appendOutbox(workspaceId, 'rag.backfill_completed', completed.created_by, {
              workspace_id: workspaceId,
              job_id: jobId,
              pages_processed: telemetry.pages_processed,
              chunks_embedded: telemetry.chunks_embedded,
              tokens_embedded: telemetry.tokens_embedded,
              estimated_cost_usd: telemetry.estimated_cost_usd,
            });
            return serializeBackfillJob(completed);
          }
          return this.getJob(workspaceId, jobId);
        }

        for (const page of pages) {
          const midCheck = await this.db
            .selectFrom('rag_backfill_job')
            .select(['status'])
            .where('id', '=', jobId)
            .where('workspace_id', '=', workspaceId)
            .executeTakeFirst();

          if (!midCheck || midCheck.status !== 'running') {
            return this.getJob(workspaceId, jobId);
          }

          if (options.onBeforePage) {
            await options.onBeforePage(page.id, telemetry.pages_processed);
          }

          // 1. Deterministic block/heading chunking preserving unchanged content_hash rows
          const projRes = await this.chunkProjector.projectPage(workspaceId, page.id);

          // 2. Rate-throttled incremental embedding (respects workspace & teamspace opt-outs)
          if (lastEmbedCallAt !== null && minIntervalMs > 0) {
            const elapsed = this.now().getTime() - lastEmbedCallAt;
            const remaining = minIntervalMs - elapsed;
            if (remaining > 0) {
              await this.sleepImpl(remaining);
            }
          }

          const syncRes = await this.ragIndexingService.syncPageChunks(workspaceId, page.id, {
            forceReembed,
          });
          if (syncRes.embedded > 0) {
            lastEmbedCallAt = this.now().getTime();
          }

          if (syncRes.skippedDisabled) {
            throw new HttpError(
              409,
              'conflict',
              'Embeddings were disabled while backfill was running',
            );
          }

          const nextTokensEmbedded = telemetry.tokens_embedded + syncRes.tokenUsage;
          const nextEstimatedCostUsd = estimateEmbeddingCostUsd(
            config.embedding_mode,
            config.embedding_model,
            nextTokensEmbedded,
          );

          telemetry = {
            ...telemetry,
            pages_processed: telemetry.pages_processed + 1,
            pages_skipped_egress_opt_out:
              telemetry.pages_skipped_egress_opt_out + (syncRes.skippedOptOut ? 1 : 0),
            chunks_created: telemetry.chunks_created + projRes.chunksWritten,
            chunks_reused_unchanged: telemetry.chunks_reused_unchanged + syncRes.reused,
            chunks_deleted: telemetry.chunks_deleted + projRes.chunksDeleted,
            chunks_embedded: telemetry.chunks_embedded + syncRes.embedded,
            tokens_embedded: nextTokensEmbedded,
            estimated_cost_usd: nextEstimatedCostUsd,
          };

          cursor = {
            ...cursor,
            last_page_id: page.id,
            last_updated_at: toIso(page.updated_at),
          };

          // Atomic per-page checkpoint commit so mid-run crash never re-duplicates completed pages
          await this.db
            .updateTable('rag_backfill_job')
            .set({
              cursor_state: JSON.stringify(cursor),
              telemetry: JSON.stringify(telemetry),
              updated_at: this.now(),
            })
            .where('id', '=', jobId)
            .where('workspace_id', '=', workspaceId)
            .where('status', '=', 'running')
            .execute();
        }

        batchesExecuted += 1;
        cursor = {
          ...cursor,
          batch_number: cursor.batch_number + 1,
        };

        await this.db
          .updateTable('rag_backfill_job')
          .set({
            cursor_state: JSON.stringify(cursor),
            telemetry: JSON.stringify(telemetry),
            updated_at: this.now(),
          })
          .where('id', '=', jobId)
          .where('workspace_id', '=', workspaceId)
          .where('status', '=', 'running')
          .execute();
      }

      return this.getJob(workspaceId, jobId);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Backfill worker encountered an error';
      const failedRow = await this.db
        .updateTable('rag_backfill_job')
        .set({
          status: 'failed',
          cursor_state: JSON.stringify(cursor),
          telemetry: JSON.stringify(telemetry),
          error_message: errMsg.slice(0, 1000),
          updated_at: this.now(),
        })
        .where('id', '=', jobId)
        .where('workspace_id', '=', workspaceId)
        .where('status', '=', 'running')
        .returningAll()
        .executeTakeFirst();

      if (options.rethrowOnError) {
        throw err;
      }

      return failedRow ? serializeBackfillJob(failedRow) : this.getJob(workspaceId, jobId);
    }
  }

  /**
   * Lists jobs that were left in `pending` or `running` status across a server
   * crash/restart so the worker can resume them seamlessly from their last cursor.
   */
  async findInterruptedJobs(): Promise<Array<{ jobId: string; workspaceId: string }>> {
    const rows = await this.db
      .selectFrom('rag_backfill_job')
      .select(['id', 'workspace_id'])
      .where('status', 'in', ['pending', 'running'])
      .orderBy('created_at', 'asc')
      .execute();

    return rows.map((row) => ({ jobId: row.id, workspaceId: row.workspace_id }));
  }
}

export interface RagBackfillWorkerOptions {
  readonly databaseUrl?: string;
  readonly onError?: (err: unknown) => void;
  readonly autoRunInProcess?: boolean;
}

/**
 * `pg-boss` v10 crash-resumable job worker (`yesson.rag_backfill`).
 * Gracefully falls back to in-process async execution when `pg-boss` is disabled.
 */
export class RagBackfillWorker {
  private boss: PgBoss | null = null;
  private readonly databaseUrl?: string;
  private readonly onError?: (err: unknown) => void;
  private readonly autoRunInProcess: boolean;

  constructor(
    private readonly service: RagBackfillService,
    options: RagBackfillWorkerOptions = {},
  ) {
    if (options.databaseUrl !== undefined) {
      this.databaseUrl = options.databaseUrl;
    }
    if (options.onError !== undefined) {
      this.onError = options.onError;
    }
    this.autoRunInProcess = options.autoRunInProcess ?? true;
  }

  get pgBossActive(): boolean {
    return this.boss !== null;
  }

  async start(): Promise<void> {
    if (!this.databaseUrl || this.boss) return;
    try {
      const boss = new PgBoss({
        connectionString: this.databaseUrl,
      });
      await boss.start();
      await boss.createQueue(RAG_BACKFILL_QUEUE);
      await boss.work<{ jobId: string; workspaceId: string }>(
        RAG_BACKFILL_QUEUE,
        { batchSize: 1 },
        async (jobs) => {
          for (const job of jobs) {
            const { jobId, workspaceId } = job.data;
            await this.service.processJob(jobId, workspaceId);
          }
        },
      );
      this.boss = boss;

      // Resume any interrupted backfill jobs left in running/pending state after a crash
      const interrupted = await this.service.findInterruptedJobs();
      for (const item of interrupted) {
        await boss.send(RAG_BACKFILL_QUEUE, item, { singletonKey: item.jobId });
      }
    } catch {
      this.boss = null;
    }
  }

  async stop(): Promise<void> {
    if (this.boss) {
      await this.boss.stop({ graceful: false });
      this.boss = null;
    }
  }

  async enqueue(jobId: string, workspaceId: string): Promise<void> {
    if (this.boss) {
      await this.boss.send(
        RAG_BACKFILL_QUEUE,
        { jobId, workspaceId },
        { singletonKey: `${jobId}:${Date.now()}` },
      );
      return;
    }
    if (!this.autoRunInProcess) {
      return;
    }
    void this.service.processJob(jobId, workspaceId).catch((err) => {
      this.onError?.(err);
    });
  }
}
