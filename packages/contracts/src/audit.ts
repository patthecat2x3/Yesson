import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const AuditEventCategorySchema = z
  .enum([
    'auth',
    'sso_scim',
    'permissions',
    'teamspace',
    'wiki',
    'content',
    'export',
    'publish',
    'api_token',
    'retention',
    'security',
  ])
  .openapi('AuditEventCategory');

export type AuditEventCategory = z.infer<typeof AuditEventCategorySchema>;

export const AuditEventSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    source_outbox_seq: z.string().nullable(),
    chain_seq: z.string(),
    prev_hash: z.string().min(64).max(64),
    event_hash: z.string().min(64).max(64),
    event_type: z.string().min(1).max(160),
    category: AuditEventCategorySchema,
    actor_id: uuidV7Schema.nullable(),
    actor_email: z.string().nullable(),
    target_type: z.string().nullable(),
    target_id: z.string().nullable(),
    ip_address: z.string().nullable(),
    user_agent: z.string().nullable(),
    summary: z.string(),
    metadata: z.record(z.string(), z.unknown()),
    occurred_at: z.string().datetime(),
    created_at: z.string().datetime(),
  })
  .openapi('AuditEvent');

export type AuditEvent = z.infer<typeof AuditEventSchema>;

export const AuditLogQuerySchema = z
  .object({
    actor_id: uuidV7Schema.optional(),
    event_type: z.string().trim().min(1).max(160).optional(),
    category: AuditEventCategorySchema.optional(),
    target_id: z.string().trim().min(1).max(200).optional(),
    date_from: z.string().datetime().optional(),
    date_to: z.string().datetime().optional(),
    search: z.string().trim().min(1).max(200).optional(),
    cursor: z.string().min(1).max(300).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  })
  .openapi('AuditLogQuery');

export type AuditLogQuery = z.infer<typeof AuditLogQuerySchema>;

export const AuditLogListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(AuditEventSchema),
    next_cursor: z.string().nullable(),
    has_more: z.boolean(),
    total_count: z.number().int().nonnegative(),
  })
  .openapi('AuditLogListResponse');

export type AuditLogListResponse = z.infer<typeof AuditLogListResponseSchema>;

export const AuditLogProcessResponseSchema = z
  .object({
    events_processed: z.number().int().nonnegative(),
    audit_events_created: z.number().int().nonnegative(),
  })
  .openapi('AuditLogProcessResponse');

export type AuditLogProcessResponse = z.infer<typeof AuditLogProcessResponseSchema>;

export const AuditChainVerificationResponseSchema = z
  .object({
    workspace_id: uuidV7Schema,
    valid: z.boolean(),
    total_events: z.number().int().nonnegative(),
    verified_events: z.number().int().nonnegative(),
    genesis_hash: z.string().min(64).max(64),
    head_hash: z.string().min(64).max(64).nullable(),
    head_chain_seq: z.string().nullable(),
    first_corrupted_event_id: uuidV7Schema.nullable(),
    first_corrupted_chain_seq: z.string().nullable(),
    failure_reason: z.string().nullable(),
    verified_at: z.string().datetime(),
  })
  .openapi('AuditChainVerificationResponse');

export type AuditChainVerificationResponse = z.infer<typeof AuditChainVerificationResponseSchema>;
