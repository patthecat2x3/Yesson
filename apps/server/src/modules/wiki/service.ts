import {
  createUuidV7,
  type PageVerification,
  type ProcessVerificationExpiryResponse,
  type VerifyPageRequest,
} from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import type { Database, PageVerificationRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { isNotificationWanted } from '../notifications/preferences.js';
import type { PermissionsService } from '../permissions/service.js';
import { toIso } from '../../lib/helpers.js';

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

function serializeVerification(
  row: PageVerificationRow & { owner_name?: string | null; owner_email?: string | null },
  now: Date = new Date(),
): PageVerification {
  const expiresAtDate = row.expires_at ? new Date(row.expires_at) : null;
  const status = expiresAtDate && expiresAtDate.getTime() <= now.getTime() ? 'expired' : 'verified';

  return {
    id: row.id,
    workspace_id: row.workspace_id,
    block_id: row.block_id,
    owner_id: row.owner_id,
    ...(row.owner_name !== undefined ? { owner_name: row.owner_name } : {}),
    ...(row.owner_email !== undefined ? { owner_email: row.owner_email } : {}),
    verified_by: row.verified_by,
    verified_at: toIso(row.verified_at),
    expires_at: expiresAtDate ? expiresAtDate.toISOString() : null,
    preset: row.preset,
    status,
    expiry_notified_at: row.expiry_notified_at ? toIso(row.expiry_notified_at) : null,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export class WikiVerificationService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly permissionsService: PermissionsService,
  ) {}

  async getVerification(
    workspaceId: string,
    blockId: string,
    actorId: string | null = null,
    now: Date = new Date(),
  ): Promise<PageVerification | null> {
    await this.permissionsService.assertCan(workspaceId, blockId, actorId, 'read');

    const row = await this.db
      .selectFrom('page_verification as pv')
      .leftJoin('user as u', 'u.id', 'pv.owner_id')
      .select([
        'pv.id',
        'pv.workspace_id',
        'pv.block_id',
        'pv.owner_id',
        'pv.verified_by',
        'pv.verified_at',
        'pv.expires_at',
        'pv.preset',
        'pv.expiry_notified_at',
        'pv.created_at',
        'pv.updated_at',
        'u.name as owner_name',
        'u.email as owner_email',
      ])
      .where('pv.workspace_id', '=', workspaceId)
      .where('pv.block_id', '=', blockId)
      .executeTakeFirst();

    return row ? serializeVerification(row, now) : null;
  }

  async verifyPage(
    blockId: string,
    input: VerifyPageRequest,
    actorId: string | null = null,
    now: Date = new Date(),
  ): Promise<PageVerification> {
    const effectiveActor = actorId;
    await this.permissionsService.assertCan(input.workspace_id, blockId, effectiveActor, 'edit');

    const block = await this.db
      .selectFrom('block')
      .select(['id', 'title', 'deleted_at'])
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', blockId)
      .executeTakeFirst();

    if (!block || block.deleted_at !== null) {
      throw new HttpError(404, 'not_found', `Page ${blockId} not found`);
    }

    const owner = await this.db
      .selectFrom('user')
      .select(['id', 'name', 'email'])
      .where('id', '=', input.owner_id)
      .executeTakeFirst();

    if (!owner) {
      throw new HttpError(404, 'not_found', `Verification owner ${input.owner_id} not found`);
    }

    let expiresAt: Date | null = null;
    if (input.preset === '90_days') {
      expiresAt = new Date(now.getTime() + NINETY_DAYS_MS);
    } else if (input.preset === 'custom') {
      if (!input.expires_at) {
        throw new HttpError(400, 'validation_error', 'expires_at is required for custom preset');
      }
      expiresAt = new Date(input.expires_at);
    }

    const saved = await this.db.transaction().execute(async (trx) => {
      const row = await trx
        .insertInto('page_verification')
        .values({
          id: createUuidV7(),
          workspace_id: input.workspace_id,
          block_id: blockId,
          owner_id: input.owner_id,
          verified_by: effectiveActor,
          verified_at: now,
          expires_at: expiresAt,
          preset: input.preset,
          expiry_notified_at: null,
          created_at: now,
          updated_at: now,
        })
        .onConflict((oc) =>
          oc.columns(['workspace_id', 'block_id']).doUpdateSet({
            owner_id: input.owner_id,
            verified_by: effectiveActor,
            verified_at: now,
            expires_at: expiresAt,
            preset: input.preset,
            expiry_notified_at: null,
            updated_at: now,
          }),
        )
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: input.workspace_id,
          event_type: 'wiki.page_verified',
          actor_id: effectiveActor,
          payload: JSON.stringify({
            block_id: blockId,
            title: block.title,
            owner_id: input.owner_id,
            preset: input.preset,
            expires_at: expiresAt ? expiresAt.toISOString() : null,
          }),
          created_at: now,
        })
        .execute();

      return row;
    });

    return serializeVerification(
      {
        ...saved,
        owner_name: owner.name,
        owner_email: owner.email,
      },
      now,
    );
  }

  async unverifyPage(
    workspaceId: string,
    blockId: string,
    actorId: string | null = null,
  ): Promise<{ deleted: true; block_id: string }> {
    await this.permissionsService.assertCan(workspaceId, blockId, actorId, 'edit');

    await this.db.transaction().execute(async (trx) => {
      const deleted = await trx
        .deleteFrom('page_verification')
        .where('workspace_id', '=', workspaceId)
        .where('block_id', '=', blockId)
        .returning('id')
        .executeTakeFirst();

      if (deleted) {
        await trx
          .insertInto('event_outbox')
          .values({
            workspace_id: workspaceId,
            event_type: 'wiki.page_unverified',
            actor_id: actorId,
            payload: JSON.stringify({ block_id: blockId }),
          })
          .execute();
      }
    });

    return { deleted: true, block_id: blockId };
  }

  /**
   * Finds expired, unnotified Wiki Verifications on active (non-trashed) pages using
   * `FOR UPDATE OF pv SKIP LOCKED` and delivers an Inbox reminder (`kind: 'verification_expired'`)
   * to the verification owner (strictly verifying read ACL to guarantee zero-leak).
   */
  async processExpiredVerifications(
    now: Date = new Date(),
    workspaceId?: string,
  ): Promise<ProcessVerificationExpiryResponse> {
    const expiredRows = await this.db.transaction().execute(async (trx) => {
      const wsFilter = workspaceId ? sql`AND pv.workspace_id = ${workspaceId}::uuid` : sql``;

      const due = await sql<{
        id: string;
        workspace_id: string;
        block_id: string;
        owner_id: string;
        expires_at: Date;
        title: string;
      }>`
        SELECT
          pv.id,
          pv.workspace_id,
          pv.block_id,
          pv.owner_id,
          pv.expires_at,
          COALESCE(NULLIF(b.title, ''), 'Untitled') AS title
        FROM page_verification pv
        INNER JOIN block b
          ON b.id = pv.block_id
         AND b.workspace_id = pv.workspace_id
        WHERE pv.expires_at IS NOT NULL
          AND pv.expires_at <= ${now}
          AND pv.expiry_notified_at IS NULL
          AND b.deleted_at IS NULL
          ${wsFilter}
        ORDER BY pv.expires_at ASC
        LIMIT 200
        FOR UPDATE OF pv SKIP LOCKED
      `.execute(trx);

      const results: Array<{ blockId: string; notified: boolean }> = [];

      for (const row of due.rows) {
        const canRead = await this.permissionsService.can(
          row.workspace_id,
          row.block_id,
          row.owner_id,
          'read',
        );

        let notified = false;
        if (
          canRead &&
          (await isNotificationWanted(trx, row.workspace_id, row.owner_id, 'verification_expired'))
        ) {
          const expiredDateLabel = new Date(row.expires_at).toISOString().slice(0, 10);
          await trx
            .insertInto('inbox_notification')
            .values({
              id: createUuidV7(),
              workspace_id: row.workspace_id,
              user_id: row.owner_id,
              kind: 'verification_expired',
              title: `Verification expired: "${row.title}"`,
              body: `Wiki verification for "${row.title}" expired on ${expiredDateLabel}. Review and re-verify to keep this page current.`,
              page_id: row.block_id,
              block_uuid: row.block_id,
              actor_id: null,
              reminder_id: null,
              is_read: false,
              is_archived: false,
              read_at: null,
              archived_at: null,
              emailed_at: null,
              created_at: now,
            })
            .execute();
          notified = true;
        }

        await trx
          .updateTable('page_verification')
          .set({ expiry_notified_at: now, updated_at: now })
          .where('id', '=', row.id)
          .execute();

        await trx
          .insertInto('event_outbox')
          .values({
            workspace_id: row.workspace_id,
            event_type: 'wiki.verification_expired',
            actor_id: null,
            payload: JSON.stringify({
              block_id: row.block_id,
              owner_id: row.owner_id,
              title: row.title,
              expires_at: new Date(row.expires_at).toISOString(),
              notification_sent: notified,
            }),
            created_at: now,
          })
          .execute();

        results.push({ blockId: row.block_id, notified });
      }

      return results;
    });

    return {
      expired_count: expiredRows.length,
      notifications_created: expiredRows.filter((r) => r.notified).length,
      block_ids: expiredRows.map((r) => r.blockId),
    };
  }
}

export class WikiVerificationScheduler {
  private timer: NodeJS.Timeout | null = null;
  private inFlight = false;

  constructor(
    private readonly service: WikiVerificationService,
    private readonly intervalMs = 60_000,
    private readonly onError?: (err: unknown) => void,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.inFlight) return;
      this.inFlight = true;
      this.service
        .processExpiredVerifications()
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
