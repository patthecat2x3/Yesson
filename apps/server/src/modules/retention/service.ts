import {
  createUuidV7,
  type RunTrashRetentionPurgeResponse,
  type UpdateWorkspaceRetentionPolicyRequest,
  type WorkspaceRetentionPolicy,
} from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import type { Database, WorkspaceRetentionPolicyRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import {
  collectCollectionIndexedPropertyIds,
  dropPropertyExpressionIndexes,
} from '../databases/indexes.js';
import type { SecurityPolicyService } from '../security/policy-service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function defaultRetentionPolicy(workspaceId: string): WorkspaceRetentionPolicy {
  return {
    id: null,
    workspace_id: workspaceId,
    trash_retention_days: null,
    auto_purge_enabled: false,
    last_purge_at: null,
    last_purge_count: 0,
    updated_by: null,
    created_at: null,
    updated_at: null,
  };
}

function serializeRetentionPolicy(row: WorkspaceRetentionPolicyRow): WorkspaceRetentionPolicy {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    trash_retention_days: row.trash_retention_days,
    auto_purge_enabled: row.auto_purge_enabled,
    last_purge_at: row.last_purge_at ? toIso(row.last_purge_at) : null,
    last_purge_count: row.last_purge_count,
    updated_by: row.updated_by,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export class RetentionService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly securityPolicyService: SecurityPolicyService,
  ) {}

  async getPolicy(workspaceId: string): Promise<WorkspaceRetentionPolicy> {
    await this.securityPolicyService.assertWorkspaceExists(workspaceId);
    const row = await this.db
      .selectFrom('workspace_retention_policy')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();

    return row ? serializeRetentionPolicy(row) : defaultRetentionPolicy(workspaceId);
  }

  async updatePolicy(
    workspaceId: string,
    input: UpdateWorkspaceRetentionPolicyRequest,
    actorId: string | null = null,
  ): Promise<WorkspaceRetentionPolicy> {
    await this.securityPolicyService.assertWorkspaceExists(workspaceId);

    const existing = await this.db
      .selectFrom('workspace_retention_policy')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();

    const nextEnabled =
      input.auto_purge_enabled !== undefined
        ? input.auto_purge_enabled
        : (existing?.auto_purge_enabled ?? false);
    const nextDays =
      input.trash_retention_days !== undefined
        ? input.trash_retention_days
        : (existing?.trash_retention_days ?? null);

    if (nextEnabled && (nextDays === null || nextDays < 1)) {
      throw new HttpError(
        400,
        'validation_error',
        'trash_retention_days (>= 1) is required when auto_purge_enabled is true',
      );
    }

    const effectiveActor = actorId ?? input.actor_id ?? null;
    const now = new Date();

    const saved = await this.db.transaction().execute(async (trx) => {
      const row = await trx
        .insertInto('workspace_retention_policy')
        .values({
          id: createUuidV7(),
          workspace_id: workspaceId,
          trash_retention_days: nextDays,
          auto_purge_enabled: nextEnabled,
          last_purge_at: existing?.last_purge_at ?? null,
          last_purge_count: existing?.last_purge_count ?? 0,
          updated_by: effectiveActor,
          created_at: now,
          updated_at: now,
        })
        .onConflict((oc) =>
          oc.column('workspace_id').doUpdateSet({
            trash_retention_days: nextDays,
            auto_purge_enabled: nextEnabled,
            updated_by: effectiveActor,
            updated_at: now,
          }),
        )
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'retention_policy.updated',
          actor_id: effectiveActor,
          payload: JSON.stringify({
            workspace_id: workspaceId,
            auto_purge_enabled: row.auto_purge_enabled,
            trash_retention_days: row.trash_retention_days,
          }),
          created_at: now,
        })
        .execute();

      return row;
    });

    return serializeRetentionPolicy(saved);
  }

  /**
   * Executes Trash auto-purge for all workspaces (or a specific workspace) with
   * `auto_purge_enabled = true` and `trash_retention_days >= 1`.
   * Workspaces without an explicit policy keep unlimited Trash retention by default (R1).
   */
  async runTrashPurge(
    now: Date = new Date(),
    workspaceId?: string,
  ): Promise<RunTrashRetentionPurgeResponse> {
    let query = this.db
      .selectFrom('workspace_retention_policy')
      .selectAll()
      .where('auto_purge_enabled', '=', true)
      .where('trash_retention_days', 'is not', null);

    if (workspaceId) {
      query = query.where('workspace_id', '=', workspaceId);
    }

    const policies = await query.execute();
    let totalPurged = 0;
    let lastCutoffIso: string | null = null;

    for (const policy of policies) {
      if (policy.trash_retention_days === null || policy.trash_retention_days < 1) {
        continue;
      }

      const cutoff = new Date(now.getTime() - policy.trash_retention_days * DAY_MS);
      lastCutoffIso = cutoff.toISOString();

      const { purgedCount, indexedPropIds } = await this.db.transaction().execute(async (trx) => {
        const lockKey = `yesson:retention:${policy.workspace_id}`;
        await sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`.execute(trx);

        const expiring = await sql<{ id: string }>`
          SELECT id FROM block
          WHERE workspace_id = ${policy.workspace_id}::uuid
            AND deleted_at IS NOT NULL
            AND deleted_at <= ${cutoff}
        `.execute(trx);

        const propIds = await collectCollectionIndexedPropertyIds(
          trx,
          policy.workspace_id,
          expiring.rows.map((r) => r.id),
        );

        // Delete top-level expired trashed blocks (children cascade via FK or are also expired)
        const deleted = await sql<{ id: string }>`
          DELETE FROM block
          WHERE workspace_id = ${policy.workspace_id}::uuid
            AND deleted_at IS NOT NULL
            AND deleted_at <= ${cutoff}
          RETURNING id
        `.execute(trx);

        const deletedIds = deleted.rows.map((r) => r.id);

        await trx
          .updateTable('workspace_retention_policy')
          .set({
            last_purge_at: now,
            last_purge_count: deletedIds.length,
            updated_at: now,
          })
          .where('id', '=', policy.id)
          .execute();

        if (deletedIds.length > 0) {
          await trx
            .insertInto('event_outbox')
            .values({
              workspace_id: policy.workspace_id,
              event_type: 'retention.trash_purged',
              actor_id: null,
              payload: JSON.stringify({
                workspace_id: policy.workspace_id,
                purged_blocks: deletedIds.length,
                deleted_block_ids: deletedIds,
                trash_retention_days: policy.trash_retention_days,
                cutoff_iso: cutoff.toISOString(),
              }),
              created_at: now,
            })
            .execute();
        }

        return { purgedCount: deletedIds.length, indexedPropIds: propIds };
      });

      await dropPropertyExpressionIndexes(this.db, indexedPropIds);
      totalPurged += purgedCount;
    }

    return {
      purged_blocks: totalPurged,
      workspaces_scanned: policies.length,
      cutoff_iso: lastCutoffIso,
    };
  }
}

export class TrashRetentionScheduler {
  private timer: NodeJS.Timeout | null = null;
  private inFlight = false;

  constructor(
    private readonly service: RetentionService,
    private readonly intervalMs = 3_600_000,
    private readonly onError?: (err: unknown) => void,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.inFlight) return;
      this.inFlight = true;
      this.service
        .runTrashPurge()
        .catch((err) => this.onError?.(err))
        .finally(() => {
          this.inFlight = false;
        });
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
