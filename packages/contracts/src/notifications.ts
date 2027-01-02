import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

/** `instant` sends with every digest run; `daily` and `weekly` send at most once per period. */
export const DigestCadenceSchema = z
  .enum(['instant', 'daily', 'weekly', 'off'])
  .openapi('DigestCadence');

export type DigestCadence = z.infer<typeof DigestCadenceSchema>;

const preferenceFields = {
  mentions: z.boolean(),
  /** Comments, replies and suggested edits. */
  comments: z.boolean(),
  reminders: z.boolean(),
  /** Edits and permission changes on followed pages. */
  page_updates: z.boolean(),
  digest_cadence: DigestCadenceSchema,
  desktop_enabled: z.boolean(),
};

export const NotificationPreferencesSchema = z
  .object({
    workspace_id: uuidV7Schema,
    user_id: uuidV7Schema,
    ...preferenceFields,
    /** `null` until the user saves a choice. */
    updated_at: z.string().datetime().nullable(),
  })
  .openapi('NotificationPreferences');

export type NotificationPreferences = z.infer<typeof NotificationPreferencesSchema>;

export const DEFAULT_NOTIFICATION_PREFERENCES = {
  mentions: true,
  comments: true,
  reminders: true,
  page_updates: true,
  digest_cadence: 'instant',
  desktop_enabled: true,
} as const satisfies Omit<NotificationPreferences, 'workspace_id' | 'user_id' | 'updated_at'>;

const preferencePatchSchema = z.object(preferenceFields).partial();

export const UpdateNotificationPreferencesRequestSchema = preferencePatchSchema
  .extend({ workspace_id: uuidV7Schema })
  .refine(
    (body) => Object.entries(body).some(([k, v]) => k !== 'workspace_id' && v !== undefined),
    {
      message: 'Provide at least one preference to change',
    },
  )
  .openapi('UpdateNotificationPreferencesRequest');

export type UpdateNotificationPreferencesRequest = z.infer<
  typeof UpdateNotificationPreferencesRequestSchema
>;

export type NotificationPreferencesPatch = z.infer<typeof preferencePatchSchema>;
