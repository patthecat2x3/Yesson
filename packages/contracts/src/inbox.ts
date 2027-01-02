import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const ReminderStatusSchema = z
  .enum(['scheduled', 'delivered', 'dismissed', 'cancelled'])
  .openapi('ReminderStatus');

export type ReminderStatus = z.infer<typeof ReminderStatusSchema>;

export const ReminderSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    user_id: z.string().min(1).max(120),
    page_id: uuidV7Schema,
    block_uuid: uuidV7Schema.nullable(),
    title: z.string().max(500),
    remind_at: z.string().datetime(),
    status: ReminderStatusSchema,
    delivered_at: z.string().datetime().nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('Reminder');

export type Reminder = z.infer<typeof ReminderSchema>;

export const CreateReminderRequestSchema = z
  .object({
    /** Lets a page embed the reminder before the server has answered. */
    id: uuidV7Schema.optional(),
    workspace_id: uuidV7Schema,
    user_id: z.string().min(1).max(120),
    page_id: uuidV7Schema,
    block_uuid: uuidV7Schema.nullable().optional(),
    title: z.string().max(500).optional().default(''),
    remind_at: z.string().datetime(),
  })
  .openapi('CreateReminderRequest');

export type CreateReminderRequest = z.infer<typeof CreateReminderRequestSchema>;

export const UpdateReminderRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    title: z.string().max(500).optional(),
    remind_at: z.string().datetime().optional(),
    status: ReminderStatusSchema.optional(),
  })
  .openapi('UpdateReminderRequest');

export type UpdateReminderRequest = z.infer<typeof UpdateReminderRequestSchema>;

export const ReminderListResponseSchema = z
  .object({
    items: z.array(ReminderSchema),
  })
  .openapi('ReminderListResponse');

export type ReminderListResponse = z.infer<typeof ReminderListResponseSchema>;

export const NotificationKindSchema = z
  .enum([
    'reminder',
    'mention',
    'comment_reply',
    'suggestion',
    'page_update',
    'verification_expired',
    'automation',
  ])
  .openapi('NotificationKind');

export type NotificationKind = z.infer<typeof NotificationKindSchema>;

export const InboxFilterSchema = z.enum(['unread', 'all', 'archived']).openapi('InboxFilter');

export type InboxFilter = z.infer<typeof InboxFilterSchema>;

export const InboxNotificationSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    user_id: z.string().min(1).max(120),
    kind: NotificationKindSchema,
    title: z.string().max(500),
    body: z.string().max(2000),
    page_id: uuidV7Schema.nullable(),
    block_uuid: uuidV7Schema.nullable(),
    actor_id: z.string().max(120).nullable(),
    reminder_id: uuidV7Schema.nullable(),
    is_read: z.boolean(),
    is_archived: z.boolean(),
    read_at: z.string().datetime().nullable(),
    archived_at: z.string().datetime().nullable(),
    created_at: z.string().datetime(),
  })
  .openapi('InboxNotification');

export type InboxNotification = z.infer<typeof InboxNotificationSchema>;

export const CreateInboxNotificationRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    user_id: z.string().min(1).max(120),
    kind: NotificationKindSchema,
    title: z.string().min(1).max(500),
    body: z.string().max(2000).optional().default(''),
    page_id: uuidV7Schema.nullable().optional(),
    block_uuid: uuidV7Schema.nullable().optional(),
    actor_id: z.string().max(120).nullable().optional(),
    reminder_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CreateInboxNotificationRequest');

export type CreateInboxNotificationRequest = z.infer<typeof CreateInboxNotificationRequestSchema>;

export const UpdateInboxNotificationRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    is_read: z.boolean().optional(),
    is_archived: z.boolean().optional(),
  })
  .openapi('UpdateInboxNotificationRequest');

export type UpdateInboxNotificationRequest = z.infer<typeof UpdateInboxNotificationRequestSchema>;

export const InboxNotificationListResponseSchema = z
  .object({
    items: z.array(InboxNotificationSchema),
    unread_count: z.number().int().nonnegative(),
  })
  .openapi('InboxNotificationListResponse');

export type InboxNotificationListResponse = z.infer<typeof InboxNotificationListResponseSchema>;

export const ProcessDueRemindersResponseSchema = z
  .object({
    delivered_count: z.number().int().nonnegative(),
    notifications: z.array(InboxNotificationSchema),
  })
  .openapi('ProcessDueRemindersResponse');

export type ProcessDueRemindersResponse = z.infer<typeof ProcessDueRemindersResponseSchema>;
