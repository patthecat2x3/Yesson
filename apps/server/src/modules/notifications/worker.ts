import {
  type NotificationKind,
  type ProcessNotificationsResponse,
  type SendEmailDigestResponse,
  createUuidV7,
  isUuidV7,
} from '@yesson/contracts';
import { type Kysely, type Transaction, sql } from 'kysely';
import type { Database } from '../../db/types.js';
import type { PermissionsService } from '../permissions/service.js';
import { isNotificationWanted } from './preferences.js';
import type { EmailDigestTransport } from './smtp.js';

export const NOTIFICATIONS_WORKER_NAME = 'notifications';

function parsePayload(raw: unknown): Record<string, unknown> {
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

function asString(val: unknown): string | null {
  return typeof val === 'string' && val.length > 0 ? val : null;
}

function asStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.filter((v): v is string => typeof v === 'string' && v.length > 0);
}

/** Turns a stored level such as `can_edit` into readable text. */
function describeAccessLevel(level: string | null): string {
  return level ? `Updated access level to ${level.replaceAll('_', ' ')}` : 'Updated access';
}

function describeGeneralAccess(mode: string | null): string {
  if (mode === 'private') return 'Changed general access to private';
  if (mode === 'public_link') return 'Changed general access to anyone with the link';
  return 'Changed general access to anyone in the workspace';
}

/**
 * Single-writer notification worker consuming `event_outbox` via `projection_cursor`
 * and `pg_advisory_xact_lock` per workspace.
 *
 * Populates `inbox_notification` for `@` mentions, comment replies, suggested edits,
 * and followed-page updates, records edit/permission events into `page_activity`,
 * and optionally sends SMTP email digests for unread notifications.
 */
export class NotificationWorker {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly permissions?: PermissionsService,
    private readonly emailTransport?: EmailDigestTransport | null,
    private readonly emailFrom = 'noreply@yesson.local',
  ) {}

  private async acquireWorkspaceLock(
    trx: Transaction<Database>,
    workspaceId: string,
  ): Promise<void> {
    const lockKey = `yesson:${NOTIFICATIONS_WORKER_NAME}:${workspaceId}`;
    await sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`.execute(trx);
  }

  private async canRecipientReadPage(
    workspaceId: string,
    pageId: string | null,
    recipientId: string,
  ): Promise<boolean> {
    if (!pageId || !this.permissions || !isUuidV7(recipientId)) {
      return true;
    }
    return this.permissions.can(workspaceId, pageId, recipientId, 'read');
  }

  async processPendingEvents(workspaceId?: string): Promise<ProcessNotificationsResponse> {
    const workspaces = workspaceId
      ? [{ id: workspaceId }]
      : await this.db.selectFrom('workspace').select(['id']).execute();

    let eventsProcessed = 0;
    let notificationsCreated = 0;
    let activitiesRecorded = 0;

    for (const ws of workspaces) {
      const res = await this.db.transaction().execute(async (trx) => {
        await this.acquireWorkspaceLock(trx, ws.id);

        const cursorRow = await trx
          .selectFrom('projection_cursor')
          .select(['last_seq'])
          .where('worker_name', '=', NOTIFICATIONS_WORKER_NAME)
          .where('workspace_id', '=', ws.id)
          .executeTakeFirst();

        const lastSeq = cursorRow ? BigInt(cursorRow.last_seq) : 0n;

        const events = await trx
          .selectFrom('event_outbox')
          .selectAll()
          .where('workspace_id', '=', ws.id)
          .where(sql<boolean>`seq > ${lastSeq.toString()}::bigint`)
          .orderBy('seq', 'asc')
          .limit(250)
          .execute();

        if (events.length === 0) {
          return { eventsProcessed: 0, notificationsCreated: 0, activitiesRecorded: 0 };
        }

        let created = 0;
        let recorded = 0;
        let maxSeq = lastSeq;

        for (const ev of events) {
          const seqVal = BigInt(ev.seq);
          if (seqVal > maxSeq) maxSeq = seqVal;

          const payload = parsePayload(ev.payload);
          const actorId = ev.actor_id;
          const pageId = asString(payload['page_id']) ?? asString(payload['block_id']);
          const blockUuid = asString(payload['block_uuid']) ?? asString(payload['block_id']);

          let pageTitle = 'Untitled';
          if (pageId && isUuidV7(pageId)) {
            const pageRow = await trx
              .selectFrom('block')
              .select(['title'])
              .where('workspace_id', '=', ws.id)
              .where('id', '=', pageId)
              .executeTakeFirst();
            if (pageRow?.title) pageTitle = pageRow.title;
          }

          // Helper to fetch page followers
          const getFollowers = async (): Promise<string[]> => {
            if (!pageId || !isUuidV7(pageId)) return [];
            const rows = await trx
              .selectFrom('page_follow')
              .select(['user_id'])
              .where('workspace_id', '=', ws.id)
              .where('page_id', '=', pageId)
              .execute();
            return rows.map((r) => r.user_id);
          };

          // Helper to insert notification with actor exclusion & ACL check
          const recipientsNotified = new Set<string>();
          const emitNotification = async (
            recipientId: string,
            kind: NotificationKind,
            title: string,
            body: string,
          ) => {
            if (!recipientId || recipientId === actorId || recipientsNotified.has(recipientId)) {
              return;
            }
            if (!(await isNotificationWanted(trx, ws.id, recipientId, kind))) return;
            const readable = await this.canRecipientReadPage(ws.id, pageId, recipientId);
            if (!readable) return;

            recipientsNotified.add(recipientId);
            await trx
              .insertInto('inbox_notification')
              .values({
                id: createUuidV7(),
                workspace_id: ws.id,
                user_id: recipientId,
                kind,
                title,
                body,
                page_id: pageId && isUuidV7(pageId) ? pageId : null,
                block_uuid: blockUuid && isUuidV7(blockUuid) ? blockUuid : null,
                actor_id: actorId,
                reminder_id: null,
                is_read: false,
                is_archived: false,
              })
              .execute();
            created += 1;
          };

          if (ev.event_type === 'comment.created') {
            const body = asString(payload['body']) ?? '';
            const mentions = asStringArray(payload['mentions']);
            for (const mentionedUser of mentions) {
              await emitNotification(
                mentionedUser,
                'mention',
                `Mentioned you in a comment on "${pageTitle}"`,
                body.slice(0, 240),
              );
            }
            const followers = await getFollowers();
            for (const follower of followers) {
              await emitNotification(
                follower,
                'comment_reply',
                `New comment on "${pageTitle}"`,
                body.slice(0, 240),
              );
            }
          } else if (ev.event_type === 'comment.replied') {
            const body = asString(payload['body']) ?? '';
            const mentions = asStringArray(payload['mentions']);
            const participants = asStringArray(payload['participants']);
            for (const mentionedUser of mentions) {
              await emitNotification(
                mentionedUser,
                'mention',
                `Mentioned you in a reply on "${pageTitle}"`,
                body.slice(0, 240),
              );
            }
            for (const participant of participants) {
              await emitNotification(
                participant,
                'comment_reply',
                `New reply in thread on "${pageTitle}"`,
                body.slice(0, 240),
              );
            }
            const followers = await getFollowers();
            for (const follower of followers) {
              await emitNotification(
                follower,
                'comment_reply',
                `New comment reply on "${pageTitle}"`,
                body.slice(0, 240),
              );
            }
          } else if (
            ev.event_type === 'suggestion.created' ||
            ev.event_type === 'suggestion.accepted' ||
            ev.event_type === 'suggestion.rejected'
          ) {
            const summary = asString(payload['summary']) ?? ev.event_type;
            const suggestionAuthor = asString(payload['author_id']);
            if (suggestionAuthor && ev.event_type !== 'suggestion.created') {
              await emitNotification(
                suggestionAuthor,
                'suggestion',
                `${ev.event_type === 'suggestion.accepted' ? 'Accepted' : 'Rejected'} your suggested edit on "${pageTitle}"`,
                summary,
              );
            }
            const followers = await getFollowers();
            for (const follower of followers) {
              await emitNotification(
                follower,
                'suggestion',
                `Suggested edit update on "${pageTitle}"`,
                summary,
              );
            }
          } else if (ev.event_type === 'mention.created') {
            const recipient = asString(payload['user_id']);
            const snippet = asString(payload['body']) ?? `You were mentioned on "${pageTitle}"`;
            if (recipient) {
              await emitNotification(
                recipient,
                'mention',
                `Mentioned you on "${pageTitle}"`,
                snippet,
              );
            }
          } else if (
            ev.event_type === 'block.updated' ||
            ev.event_type === 'permission_rule.upserted' ||
            ev.event_type === 'permission_rule.deleted' ||
            ev.event_type === 'block.restrict_access_updated' ||
            ev.event_type === 'share.general_access_updated'
          ) {
            const isPermission = ev.event_type !== 'block.updated';
            const summary = isPermission
              ? ev.event_type === 'block.restrict_access_updated'
                ? `Updated restricted access (${payload['restrict_access'] ? 'enabled' : 'disabled'})`
                : ev.event_type === 'permission_rule.deleted'
                  ? 'Removed a permission rule'
                  : ev.event_type === 'share.general_access_updated'
                    ? describeGeneralAccess(asString(payload['mode']))
                    : describeAccessLevel(asString(payload['level']))
              : `Edited "${pageTitle}"`;

            if (pageId && isUuidV7(pageId)) {
              await trx
                .insertInto('page_activity')
                .values({
                  id: createUuidV7(),
                  workspace_id: ws.id,
                  page_id: pageId,
                  category: isPermission ? 'permission' : 'edit',
                  event_type: ev.event_type,
                  actor_id: actorId,
                  summary,
                  metadata: JSON.stringify(payload),
                  created_at: ev.created_at,
                })
                .execute();
              recorded += 1;
            }

            const followers = await getFollowers();
            for (const follower of followers) {
              await emitNotification(
                follower,
                'page_update',
                `${isPermission ? 'Permissions updated' : 'Page edited'}: "${pageTitle}"`,
                summary,
              );
            }
          }
        }

        await trx
          .insertInto('projection_cursor')
          .values({
            worker_name: NOTIFICATIONS_WORKER_NAME,
            workspace_id: ws.id,
            last_seq: maxSeq.toString(),
            updated_at: new Date(),
          })
          .onConflict((oc) =>
            oc.columns(['worker_name', 'workspace_id']).doUpdateSet({
              last_seq: maxSeq.toString(),
              updated_at: new Date(),
            }),
          )
          .execute();

        return {
          eventsProcessed: events.length,
          notificationsCreated: created,
          activitiesRecorded: recorded,
        };
      });

      eventsProcessed += res.eventsProcessed;
      notificationsCreated += res.notificationsCreated;
      activitiesRecorded += res.activitiesRecorded;
    }

    return {
      events_processed: eventsProcessed,
      notifications_created: notificationsCreated,
      activities_recorded: activitiesRecorded,
    };
  }

  async sendPendingEmailDigests(workspaceId?: string): Promise<SendEmailDigestResponse> {
    if (!this.emailTransport) {
      return {
        recipients_emailed: 0,
        notifications_marked: 0,
        transport: 'disabled',
      };
    }

    let query = this.db
      .selectFrom('inbox_notification as n')
      .leftJoin('user_notification_preferences as p', (join) =>
        join
          .onRef('p.workspace_id', '=', 'n.workspace_id')
          .on(sql<boolean>`p.user_id::text = n.user_id::text`),
      )
      .selectAll('n')
      .where('n.emailed_at', 'is', null)
      .where('n.is_read', '=', false)
      .where('n.is_archived', '=', false)
      // A little under a full period, so a job that runs at the same time each day is not skipped.
      .where(
        sql<boolean>`CASE COALESCE(p.digest_cadence, 'instant')
          WHEN 'instant' THEN true
          WHEN 'off' THEN false
          ELSE NOT EXISTS (
            SELECT 1
            FROM inbox_notification sent
            WHERE sent.workspace_id = n.workspace_id
              AND sent.user_id = n.user_id
              AND sent.emailed_at > now() - CASE p.digest_cadence
                WHEN 'weekly' THEN interval '167 hours'
                ELSE interval '23 hours'
              END
          )
        END`,
      )
      .orderBy('n.created_at', 'asc')
      .limit(500);

    if (workspaceId) {
      query = query.where('n.workspace_id', '=', workspaceId);
    }

    const pending = await query.execute();
    if (pending.length === 0) {
      return {
        recipients_emailed: 0,
        notifications_marked: 0,
        transport: this.emailTransport.kind,
      };
    }

    const byUser = new Map<string, typeof pending>();
    for (const item of pending) {
      const list = byUser.get(item.user_id);
      if (list) list.push(item);
      else byUser.set(item.user_id, [item]);
    }

    let recipientsEmailed = 0;
    let notificationsMarked = 0;

    for (const [userId, items] of byUser.entries()) {
      if (!isUuidV7(userId)) continue;
      const user = await this.db
        .selectFrom('user')
        .select(['email', 'name'])
        .where('id', '=', userId)
        .executeTakeFirst();

      if (!user?.email) continue;

      const lines = items.map(
        (n, idx) => `${idx + 1}. [${n.kind}] ${n.title}${n.body ? ` — ${n.body}` : ''}`,
      );
      await this.emailTransport.send({
        to: user.email,
        from: this.emailFrom,
        subject: `Yesson Digest: ${items.length} unread notification${items.length === 1 ? '' : 's'}`,
        text: `Hi ${user.name || 'there'},\n\nHere are your latest Yesson updates:\n\n${lines.join('\n')}\n`,
      });

      const ids = items.map((i) => i.id);
      await this.db
        .updateTable('inbox_notification')
        .set({ emailed_at: new Date() })
        .where('id', 'in', ids)
        .execute();

      recipientsEmailed += 1;
      notificationsMarked += ids.length;
    }

    return {
      recipients_emailed: recipientsEmailed,
      notifications_marked: notificationsMarked,
      transport: this.emailTransport.kind,
    };
  }
}

export class NotificationWorkerScheduler {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly worker: NotificationWorker,
    private readonly intervalMs = 5_000,
    private readonly onError?: (err: unknown) => void,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<ProcessNotificationsResponse | null> {
    if (this.running) return null;
    this.running = true;
    try {
      return await this.worker.processPendingEvents();
    } catch (err) {
      this.onError?.(err);
      return null;
    } finally {
      this.running = false;
    }
  }
}
