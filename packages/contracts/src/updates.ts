import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const PageActivityCategorySchema = z
  .enum(['edit', 'comment', 'suggestion', 'permission'])
  .openapi('PageActivityCategory');

export type PageActivityCategory = z.infer<typeof PageActivityCategorySchema>;

export const PageActivityItemSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    page_id: uuidV7Schema,
    category: PageActivityCategorySchema,
    event_type: z.string().min(1).max(120),
    actor_id: z.string().max(120).nullable(),
    summary: z.string().max(1000),
    metadata: z.record(z.string(), z.unknown()),
    created_at: z.string().datetime(),
  })
  .openapi('PageActivityItem');

export type PageActivityItem = z.infer<typeof PageActivityItemSchema>;

export const PageUpdatesResponseSchema = z
  .object({
    page_id: uuidV7Schema,
    is_following: z.boolean(),
    follower_count: z.number().int().nonnegative(),
    items: z.array(PageActivityItemSchema),
  })
  .openapi('PageUpdatesResponse');

export type PageUpdatesResponse = z.infer<typeof PageUpdatesResponseSchema>;

export const TogglePageFollowRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    user_id: z.string().min(1).max(120).optional(),
    following: z.boolean(),
  })
  .openapi('TogglePageFollowRequest');

export type TogglePageFollowRequest = z.infer<typeof TogglePageFollowRequestSchema>;

export const PageFollowStatusSchema = z
  .object({
    workspace_id: uuidV7Schema,
    page_id: uuidV7Schema,
    user_id: z.string().min(1).max(120),
    following: z.boolean(),
    follower_count: z.number().int().nonnegative(),
  })
  .openapi('PageFollowStatus');

export type PageFollowStatus = z.infer<typeof PageFollowStatusSchema>;

export const SuggestionActionSchema = z
  .enum(['created', 'accepted', 'rejected'])
  .openapi('SuggestionAction');

export type SuggestionAction = z.infer<typeof SuggestionActionSchema>;

export const RecordSuggestionEventRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    suggestion_id: z.string().min(1).max(120),
    action: SuggestionActionSchema,
    author_id: z.string().min(1).max(120).optional(),
    inserted_text: z.string().max(2000).optional().default(''),
    deleted_text: z.string().max(2000).optional().default(''),
    block_uuid: uuidV7Schema.nullable().optional(),
  })
  .openapi('RecordSuggestionEventRequest');

export type RecordSuggestionEventRequest = z.infer<typeof RecordSuggestionEventRequestSchema>;

export const ProcessNotificationsResponseSchema = z
  .object({
    events_processed: z.number().int().nonnegative(),
    notifications_created: z.number().int().nonnegative(),
    activities_recorded: z.number().int().nonnegative(),
  })
  .openapi('ProcessNotificationsResponse');

export type ProcessNotificationsResponse = z.infer<typeof ProcessNotificationsResponseSchema>;

export const SendEmailDigestResponseSchema = z
  .object({
    recipients_emailed: z.number().int().nonnegative(),
    notifications_marked: z.number().int().nonnegative(),
    transport: z.enum(['smtp', 'custom', 'disabled']),
  })
  .openapi('SendEmailDigestResponse');

export type SendEmailDigestResponse = z.infer<typeof SendEmailDigestResponseSchema>;
