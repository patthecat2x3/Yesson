import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type NotificationKind,
  type NotificationPreferences,
  type NotificationPreferencesPatch,
  createUuidV7,
  isUuidV7,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { toIso } from '../../lib/helpers.js';

type CategoryPreference = 'mentions' | 'comments' | 'reminders' | 'page_updates';

/** `null`: always delivered. Automations name their recipients explicitly, so nothing mutes them. */
const PREFERENCE_BY_KIND: Record<NotificationKind, CategoryPreference | null> = {
  mention: 'mentions',
  comment_reply: 'comments',
  suggestion: 'comments',
  page_update: 'page_updates',
  reminder: 'reminders',
  verification_expired: 'reminders',
  automation: null,
};

/** Whether `userId` wants Inbox notifications of `kind` in this workspace. Defaults to yes. */
export async function isNotificationWanted(
  db: Kysely<Database>,
  workspaceId: string,
  userId: string,
  kind: NotificationKind,
): Promise<boolean> {
  const column = PREFERENCE_BY_KIND[kind];
  if (!column || !isUuidV7(userId)) return true;
  const row = await db
    .selectFrom('user_notification_preferences')
    .select(['mentions', 'comments', 'reminders', 'page_updates'])
    .where('workspace_id', '=', workspaceId)
    .where('user_id', '=', userId)
    .executeTakeFirst();
  return row ? row[column] : true;
}

export class NotificationPreferencesService {
  constructor(private readonly db: Kysely<Database>) {}

  async get(workspaceId: string, userId: string): Promise<NotificationPreferences> {
    const row = await this.db
      .selectFrom('user_notification_preferences')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('user_id', '=', userId)
      .executeTakeFirst();
    return {
      workspace_id: workspaceId,
      user_id: userId,
      mentions: row?.mentions ?? DEFAULT_NOTIFICATION_PREFERENCES.mentions,
      comments: row?.comments ?? DEFAULT_NOTIFICATION_PREFERENCES.comments,
      reminders: row?.reminders ?? DEFAULT_NOTIFICATION_PREFERENCES.reminders,
      page_updates: row?.page_updates ?? DEFAULT_NOTIFICATION_PREFERENCES.page_updates,
      digest_cadence: row?.digest_cadence ?? DEFAULT_NOTIFICATION_PREFERENCES.digest_cadence,
      desktop_enabled: row?.desktop_enabled ?? DEFAULT_NOTIFICATION_PREFERENCES.desktop_enabled,
      updated_at: row ? toIso(row.updated_at) : null,
    };
  }

  async update(
    workspaceId: string,
    userId: string,
    patch: NotificationPreferencesPatch,
  ): Promise<NotificationPreferences> {
    const values = {
      ...(patch.mentions !== undefined ? { mentions: patch.mentions } : {}),
      ...(patch.comments !== undefined ? { comments: patch.comments } : {}),
      ...(patch.reminders !== undefined ? { reminders: patch.reminders } : {}),
      ...(patch.page_updates !== undefined ? { page_updates: patch.page_updates } : {}),
      ...(patch.digest_cadence !== undefined ? { digest_cadence: patch.digest_cadence } : {}),
      ...(patch.desktop_enabled !== undefined ? { desktop_enabled: patch.desktop_enabled } : {}),
      updated_at: new Date(),
    };
    await this.db
      .insertInto('user_notification_preferences')
      .values({ id: createUuidV7(), workspace_id: workspaceId, user_id: userId, ...values })
      .onConflict((oc) => oc.columns(['workspace_id', 'user_id']).doUpdateSet(values))
      .execute();
    return this.get(workspaceId, userId);
  }
}
