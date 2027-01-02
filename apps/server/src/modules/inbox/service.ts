import {
  type CreateInboxNotificationRequest,
  type CreateReminderRequest,
  type InboxFilter,
  type InboxNotification,
  type InboxNotificationListResponse,
  type NotificationKind,
  type ProcessDueRemindersResponse,
  type Reminder,
  type ReminderListResponse,
  type ReminderStatus,
  type UpdateInboxNotificationRequest,
  type UpdateReminderRequest,
  createUuidV7,
} from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import { isNotificationWanted } from '../notifications/preferences.js';
import type { Database, InboxNotificationRow, ReminderRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { toIso } from '../../lib/helpers.js';

function toNullableIso(value: Date | string | null): string | null {
  return value === null ? null : toIso(value);
}

export function serializeReminder(row: ReminderRow): Reminder {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    user_id: row.user_id,
    page_id: row.page_id,
    block_uuid: row.block_uuid,
    title: row.title,
    remind_at: toIso(row.remind_at),
    status: row.status as ReminderStatus,
    delivered_at: toNullableIso(row.delivered_at),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export function serializeNotification(row: InboxNotificationRow): InboxNotification {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    user_id: row.user_id,
    kind: row.kind as NotificationKind,
    title: row.title,
    body: row.body,
    page_id: row.page_id,
    block_uuid: row.block_uuid,
    actor_id: row.actor_id,
    reminder_id: row.reminder_id,
    is_read: row.is_read,
    is_archived: row.is_archived,
    read_at: toNullableIso(row.read_at),
    archived_at: toNullableIso(row.archived_at),
    created_at: toIso(row.created_at),
  };
}

export class InboxService {
  constructor(private readonly db: Kysely<Database>) {}

  async createReminder(input: CreateReminderRequest): Promise<Reminder> {
    const id = input.id ?? createUuidV7();
    const row = await this.db.transaction().execute(async (trx) => {
      const page = await trx
        .selectFrom('block')
        .select(['id', 'title'])
        .where('workspace_id', '=', input.workspace_id)
        .where('id', '=', input.page_id)
        .where('deleted_at', 'is', null)
        .executeTakeFirst();

      if (!page) {
        throw new HttpError(404, 'not_found', `Page ${input.page_id} not found`);
      }

      const title = input.title.trim() || page.title || 'Untitled reminder';
      const inserted = await trx
        .insertInto('reminder')
        .values({
          id,
          workspace_id: input.workspace_id,
          user_id: input.user_id,
          page_id: input.page_id,
          block_uuid: input.block_uuid ?? null,
          title,
          remind_at: input.remind_at,
          status: 'scheduled',
        })
        .onConflict((oc) => oc.column('id').doNothing())
        .returningAll()
        .executeTakeFirst();
      if (!inserted) {
        throw new HttpError(409, 'conflict', `Reminder ${id} already exists`);
      }

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: input.workspace_id,
          event_type: 'reminder.scheduled',
          actor_id: null,
          payload: JSON.stringify({
            reminder_id: inserted.id,
            user_id: inserted.user_id,
            page_id: inserted.page_id,
            block_uuid: inserted.block_uuid,
            remind_at: toIso(inserted.remind_at),
          }),
        })
        .execute();

      return inserted;
    });

    return serializeReminder(row);
  }

  async listReminders(
    workspaceId: string,
    userId?: string,
    status?: ReminderStatus,
  ): Promise<ReminderListResponse> {
    let query = this.db
      .selectFrom('reminder')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .orderBy('remind_at', 'asc');

    if (userId) {
      query = query.where('user_id', '=', userId);
    }
    if (status) {
      query = query.where('status', '=', status);
    }

    const rows = await query.execute();
    return {
      items: rows.map(serializeReminder),
    };
  }

  async updateReminder(
    id: string,
    input: UpdateReminderRequest,
    ownerUserId?: string,
  ): Promise<Reminder> {
    const patch: Record<string, unknown> = {
      updated_at: sql`now()`,
    };
    if (input.title !== undefined) patch['title'] = input.title;
    if (input.remind_at !== undefined) patch['remind_at'] = input.remind_at;
    if (input.status !== undefined) patch['status'] = input.status;

    let query = this.db
      .updateTable('reminder')
      .set(patch)
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', id);

    if (ownerUserId !== undefined) {
      query = query.where('user_id', '=', ownerUserId);
    }

    const updated = await query.returningAll().executeTakeFirst();

    if (!updated) {
      throw new HttpError(404, 'not_found', `Reminder ${id} not found`);
    }

    return serializeReminder(updated);
  }

  async deleteReminder(workspaceId: string, id: string, ownerUserId?: string): Promise<void> {
    let query = this.db
      .deleteFrom('reminder')
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', id);

    if (ownerUserId !== undefined) {
      query = query.where('user_id', '=', ownerUserId);
    }

    const res = await query.executeTakeFirst();

    if (Number(res.numDeletedRows) === 0) {
      throw new HttpError(404, 'not_found', `Reminder ${id} not found`);
    }
  }

  async createNotification(input: CreateInboxNotificationRequest): Promise<InboxNotification> {
    const id = createUuidV7();
    const row = await this.db
      .insertInto('inbox_notification')
      .values({
        id,
        workspace_id: input.workspace_id,
        user_id: input.user_id,
        kind: input.kind,
        title: input.title,
        body: input.body ?? '',
        page_id: input.page_id ?? null,
        block_uuid: input.block_uuid ?? null,
        actor_id: input.actor_id ?? null,
        reminder_id: input.reminder_id ?? null,
        is_read: false,
        is_archived: false,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    return serializeNotification(row);
  }

  async listNotifications(
    workspaceId: string,
    userId: string,
    filter: InboxFilter = 'all',
  ): Promise<InboxNotificationListResponse> {
    let query = this.db
      .selectFrom('inbox_notification')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('user_id', '=', userId)
      .orderBy('created_at', 'desc');

    if (filter === 'unread') {
      query = query.where('is_archived', '=', false).where('is_read', '=', false);
    } else if (filter === 'archived') {
      query = query.where('is_archived', '=', true);
    } else {
      query = query.where('is_archived', '=', false);
    }

    const [rows, unreadRow] = await Promise.all([
      query.execute(),
      this.db
        .selectFrom('inbox_notification')
        .select((eb) => eb.fn.countAll<string>().as('cnt'))
        .where('workspace_id', '=', workspaceId)
        .where('user_id', '=', userId)
        .where('is_archived', '=', false)
        .where('is_read', '=', false)
        .executeTakeFirst(),
    ]);

    return {
      items: rows.map(serializeNotification),
      unread_count: Number(unreadRow?.cnt ?? 0),
    };
  }

  async updateNotification(
    id: string,
    input: UpdateInboxNotificationRequest,
    ownerUserId?: string,
  ): Promise<InboxNotification> {
    const patch: Record<string, unknown> = {};
    if (input.is_read !== undefined) {
      patch['is_read'] = input.is_read;
      patch['read_at'] = input.is_read ? sql`now()` : null;
    }
    if (input.is_archived !== undefined) {
      patch['is_archived'] = input.is_archived;
      patch['archived_at'] = input.is_archived ? sql`now()` : null;
    }

    let query = this.db
      .updateTable('inbox_notification')
      .set(patch)
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', id);

    if (ownerUserId !== undefined) {
      query = query.where('user_id', '=', ownerUserId);
    }

    const updated = await query.returningAll().executeTakeFirst();

    if (!updated) {
      throw new HttpError(404, 'not_found', `Notification ${id} not found`);
    }

    return serializeNotification(updated);
  }

  async markAllRead(workspaceId: string, userId: string): Promise<number> {
    const res = await this.db
      .updateTable('inbox_notification')
      .set({
        is_read: true,
        read_at: sql`now()`,
      })
      .where('workspace_id', '=', workspaceId)
      .where('user_id', '=', userId)
      .where('is_archived', '=', false)
      .where('is_read', '=', false)
      .executeTakeFirst();

    return Number(res.numUpdatedRows);
  }

  /**
   * Atomically claims due `scheduled` reminders (`remind_at <= now`) using
   * `FOR UPDATE SKIP LOCKED` and emits idempotent Inbox notifications.
   */
  async processDueReminders(
    now: Date = new Date(),
    workspaceId?: string,
  ): Promise<ProcessDueRemindersResponse> {
    const delivered = await this.db.transaction().execute(async (trx) => {
      const workspaceFilter = workspaceId ? sql`AND workspace_id = ${workspaceId}::uuid` : sql``;

      const dueRes = await sql<ReminderRow>`
        SELECT *
        FROM reminder
        WHERE status = 'scheduled'
          AND remind_at <= ${now.toISOString()}::timestamptz
          ${workspaceFilter}
        ORDER BY remind_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 100
      `.execute(trx);

      const notifications: InboxNotification[] = [];

      for (const rem of dueRes.rows) {
        await trx
          .updateTable('reminder')
          .set({
            status: 'delivered',
            delivered_at: now,
            updated_at: now,
          })
          .where('id', '=', rem.id)
          .execute();

        if (!(await isNotificationWanted(trx, rem.workspace_id, rem.user_id, 'reminder'))) continue;

        const notifId = createUuidV7();
        const inserted = await trx
          .insertInto('inbox_notification')
          .values({
            id: notifId,
            workspace_id: rem.workspace_id,
            user_id: rem.user_id,
            kind: 'reminder',
            title: `Reminder: ${rem.title || 'Untitled'}`,
            body: `Scheduled for ${toIso(rem.remind_at)}`,
            page_id: rem.page_id,
            block_uuid: rem.block_uuid,
            actor_id: null,
            reminder_id: rem.id,
            is_read: false,
            is_archived: false,
          })
          .onConflict((oc) => oc.doNothing())
          .returningAll()
          .executeTakeFirst();

        if (inserted) {
          notifications.push(serializeNotification(inserted));

          await trx
            .insertInto('event_outbox')
            .values({
              workspace_id: rem.workspace_id,
              event_type: 'reminder.delivered',
              actor_id: null,
              payload: JSON.stringify({
                reminder_id: rem.id,
                notification_id: inserted.id,
                user_id: rem.user_id,
                page_id: rem.page_id,
                block_uuid: rem.block_uuid,
              }),
            })
            .execute();
        }
      }

      return notifications;
    });

    return {
      delivered_count: delivered.length,
      notifications: delivered,
    };
  }
}

export class ReminderScheduler {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly inboxService: InboxService,
    private readonly intervalMs = 15_000,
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

  async tick(now?: Date): Promise<ProcessDueRemindersResponse | null> {
    if (this.running) return null;
    this.running = true;
    try {
      return await this.inboxService.processDueReminders(now);
    } catch (err) {
      this.onError?.(err);
      return null;
    } finally {
      this.running = false;
    }
  }
}
