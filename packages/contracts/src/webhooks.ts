import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const WEBHOOK_EVENT_TYPES = [
  'page.created',
  'page.updated',
  'page.deleted',
  'database.row.created',
  'database.row.updated',
  'comment.created',
] as const;

export const WebhookEventTypeSchema = z.enum(WEBHOOK_EVENT_TYPES).openapi('WebhookEventType');
export type WebhookEventType = z.infer<typeof WebhookEventTypeSchema>;

export const WebhookDeliveryStatusSchema = z
  .enum(['pending', 'retrying', 'succeeded', 'failed'])
  .openapi('WebhookDeliveryStatus');
export type WebhookDeliveryStatus = z.infer<typeof WebhookDeliveryStatusSchema>;

const WebhookUrlSchema = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((value) => value.startsWith('http://') || value.startsWith('https://'), {
    message: 'Webhook URL must use http:// or https://',
  });

export const WebhookSubscriptionSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    integration_app_id: uuidV7Schema,
    url: z.string(),
    description: z.string(),
    events: z.array(WebhookEventTypeSchema),
    secret_prefix: z.string(),
    is_active: z.boolean(),
    created_by: uuidV7Schema.nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('WebhookSubscription');
export type WebhookSubscription = z.infer<typeof WebhookSubscriptionSchema>;

export const CreateWebhookSubscriptionRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    url: WebhookUrlSchema,
    description: z.string().trim().max(500).default(''),
    events: z
      .array(WebhookEventTypeSchema)
      .min(1, 'At least one webhook event type is required')
      .max(WEBHOOK_EVENT_TYPES.length)
      .transform((items) => Array.from(new Set(items))),
    actor_id: uuidV7Schema.optional(),
  })
  .openapi('CreateWebhookSubscriptionRequest');
export type CreateWebhookSubscriptionRequest = z.infer<
  typeof CreateWebhookSubscriptionRequestSchema
>;

export const CreateWebhookSubscriptionResponseSchema = z
  .object({
    subscription: WebhookSubscriptionSchema,
    signing_secret: z.string(),
  })
  .openapi('CreateWebhookSubscriptionResponse');
export type CreateWebhookSubscriptionResponse = z.infer<
  typeof CreateWebhookSubscriptionResponseSchema
>;

export const UpdateWebhookSubscriptionRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    url: WebhookUrlSchema.optional(),
    description: z.string().trim().max(500).optional(),
    events: z
      .array(WebhookEventTypeSchema)
      .min(1)
      .max(WEBHOOK_EVENT_TYPES.length)
      .transform((items) => Array.from(new Set(items)))
      .optional(),
    is_active: z.boolean().optional(),
    actor_id: uuidV7Schema.optional(),
  })
  .openapi('UpdateWebhookSubscriptionRequest');
export type UpdateWebhookSubscriptionRequest = z.infer<
  typeof UpdateWebhookSubscriptionRequestSchema
>;

export const RotateWebhookSecretResponseSchema = z
  .object({
    id: uuidV7Schema,
    signing_secret: z.string(),
    secret_prefix: z.string(),
  })
  .openapi('RotateWebhookSecretResponse');
export type RotateWebhookSecretResponse = z.infer<typeof RotateWebhookSecretResponseSchema>;

export const WebhookSubscriptionListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(WebhookSubscriptionSchema),
  })
  .openapi('WebhookSubscriptionListResponse');
export type WebhookSubscriptionListResponse = z.infer<typeof WebhookSubscriptionListResponseSchema>;

export const WebhookDeliverySchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    subscription_id: uuidV7Schema,
    integration_app_id: uuidV7Schema,
    event_seq: z.string(),
    event_type: WebhookEventTypeSchema,
    entity_id: uuidV7Schema,
    payload: z.record(z.string(), z.unknown()),
    status: WebhookDeliveryStatusSchema,
    attempt_count: z.number().int().min(0),
    max_attempts: z.number().int().min(1),
    next_attempt_at: z.string().datetime(),
    last_http_status: z.number().int().nullable(),
    last_error: z.string().nullable(),
    last_response_preview: z.string().nullable(),
    duration_ms: z.number().int().nullable(),
    created_at: z.string().datetime(),
    delivered_at: z.string().datetime().nullable(),
    updated_at: z.string().datetime(),
  })
  .openapi('WebhookDelivery');
export type WebhookDelivery = z.infer<typeof WebhookDeliverySchema>;

export const WebhookDeliveryListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(WebhookDeliverySchema),
  })
  .openapi('WebhookDeliveryListResponse');
export type WebhookDeliveryListResponse = z.infer<typeof WebhookDeliveryListResponseSchema>;

export const ProcessWebhooksRequestSchema = z
  .object({
    workspace_id: uuidV7Schema.optional(),
    now: z.string().datetime().optional(),
  })
  .openapi('ProcessWebhooksRequest');
export type ProcessWebhooksRequest = z.infer<typeof ProcessWebhooksRequestSchema>;

export const ProcessWebhooksResponseSchema = z
  .object({
    events_scanned: z.number().int().min(0),
    deliveries_enqueued: z.number().int().min(0),
    deliveries_attempted: z.number().int().min(0),
    deliveries_succeeded: z.number().int().min(0),
    deliveries_retrying: z.number().int().min(0),
    deliveries_failed: z.number().int().min(0),
  })
  .openapi('ProcessWebhooksResponse');
export type ProcessWebhooksResponse = z.infer<typeof ProcessWebhooksResponseSchema>;
