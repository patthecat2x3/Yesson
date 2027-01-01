import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const MAX_AUTOMATION_CHAIN_DEPTH = 10;

// ---------------------------------------------------------------------------
// Dynamic & Formula-Powered Value Specifications
// ---------------------------------------------------------------------------

export const AutomationDynamicTokenSchema = z
  .enum(['now', 'today', 'trigger_actor', 'trigger_page'])
  .openapi('AutomationDynamicToken');
export type AutomationDynamicToken = z.infer<typeof AutomationDynamicTokenSchema>;

export const AutomationValueSpecSchema = z
  .discriminatedUnion('mode', [
    z.object({
      mode: z.literal('static'),
      value: z.unknown(),
    }),
    z.object({
      mode: z.literal('dynamic'),
      token: AutomationDynamicTokenSchema,
    }),
    z.object({
      mode: z.literal('formula'),
      expression: z.string().trim().min(1).max(10_000),
    }),
  ])
  .openapi('AutomationValueSpec');
export type AutomationValueSpec = z.infer<typeof AutomationValueSpecSchema>;

export const AutomationPropertyAssignmentSchema = z
  .object({
    /** Property UUIDv7 or property name (e.g. "Status", "Score", or property UUID). */
    property: z.string().trim().min(1).max(200),
    value: AutomationValueSpecSchema,
  })
  .openapi('AutomationPropertyAssignment');
export type AutomationPropertyAssignment = z.infer<typeof AutomationPropertyAssignmentSchema>;

// ---------------------------------------------------------------------------
// Automation Triggers
// ---------------------------------------------------------------------------

export const AutomationConditionOperatorSchema = z
  .enum([
    'any',
    'equals',
    'not_equals',
    'contains',
    'is_empty',
    'is_not_empty',
    'gt',
    'lt',
    'gte',
    'lte',
    'status_group_is',
  ])
  .openapi('AutomationConditionOperator');
export type AutomationConditionOperator = z.infer<typeof AutomationConditionOperatorSchema>;

export const AutomationPropertyConditionSchema = z
  .object({
    operator: AutomationConditionOperatorSchema.default('any'),
    value: z.unknown().optional(),
  })
  .openapi('AutomationPropertyCondition');
export type AutomationPropertyCondition = z.infer<typeof AutomationPropertyConditionSchema>;

export const AutomationTriggerSchema = z
  .discriminatedUnion('type', [
    z.object({
      type: z.literal('page_added'),
    }),
    z.object({
      type: z.literal('property_edited'),
      /** Optional property_id or property name; omit or null to match ANY property edit. */
      property_id: z.string().trim().min(1).max(200).nullable().optional(),
      condition: AutomationPropertyConditionSchema.optional(),
    }),
    z.object({
      type: z.literal('status_changed'),
      /** Optional status property_id or name; omit to match any status property in the collection. */
      property_id: z.string().trim().min(1).max(200).nullable().optional(),
      from_value: z.string().trim().min(1).max(200).nullable().optional(),
      to_value: z.string().trim().min(1).max(200).nullable().optional(),
      to_group: z.enum(['to_do', 'in_progress', 'complete']).nullable().optional(),
    }),
  ])
  .openapi('AutomationTrigger');
export type AutomationTrigger = z.infer<typeof AutomationTriggerSchema>;

// ---------------------------------------------------------------------------
// Automation & Button Actions
// ---------------------------------------------------------------------------

export const EditPropertyActionSchema = z
  .object({
    type: z.literal('edit_property'),
    assignments: z.array(AutomationPropertyAssignmentSchema).min(1).max(50),
  })
  .openapi('EditPropertyAction');
export type EditPropertyAction = z.infer<typeof EditPropertyActionSchema>;

export const AddPageActionSchema = z
  .object({
    type: z.literal('add_page'),
    /** Defaults to the triggering collection when omitted. */
    target_collection_id: uuidV7Schema.nullable().optional(),
    template_id: uuidV7Schema.nullable().optional(),
    title: z.string().max(500).optional().default('Untitled'),
    title_formula: z.string().trim().min(1).max(10_000).nullable().optional(),
    assignments: z.array(AutomationPropertyAssignmentSchema).max(50).optional().default([]),
  })
  .openapi('AddPageAction');
export type AddPageAction = z.infer<typeof AddPageActionSchema>;

export const EditPagesActionSchema = z
  .object({
    type: z.literal('edit_pages'),
    /** Defaults to the triggering collection when omitted. */
    target_collection_id: uuidV7Schema.nullable().optional(),
    /** Optional DatabaseFilter tree; when omitted, matches all active rows in target collection. */
    filter: z.record(z.string(), z.unknown()).nullable().optional(),
    assignments: z.array(AutomationPropertyAssignmentSchema).min(1).max(50),
    max_pages: z.number().int().min(1).max(500).optional().default(100),
  })
  .openapi('EditPagesAction');
export type EditPagesAction = z.infer<typeof EditPagesActionSchema>;

export const SendNotificationActionSchema = z
  .object({
    type: z.literal('send_notification'),
    recipient_ids: z.array(uuidV7Schema).max(100).optional().default([]),
    recipient_tokens: z
      .array(z.enum(['trigger_actor']))
      .max(5)
      .optional()
      .default([]),
    recipient_property_id: z.string().trim().min(1).max(200).nullable().optional(),
    title: z.string().trim().min(1).max(300),
    message: z.string().max(4000).optional().default(''),
  })
  .openapi('SendNotificationAction');
export type SendNotificationAction = z.infer<typeof SendNotificationActionSchema>;

export const SendWebhookActionSchema = z
  .object({
    type: z.literal('send_webhook'),
    url: z.string().trim().url().max(2048),
    method: z.literal('POST').optional().default('POST'),
    secret: z.string().max(512).nullable().optional(),
    has_secret: z.boolean().optional(),
    secret_prefix: z.string().max(32).nullable().optional(),
    headers: z.record(z.string(), z.string().max(1000)).optional().default({}),
    redacted_header_keys: z.array(z.string().max(128)).optional(),
    include_row_properties: z.boolean().optional().default(true),
    custom_payload: z.record(z.string(), z.unknown()).optional().default({}),
  })
  .openapi('SendWebhookAction');
export type SendWebhookAction = z.infer<typeof SendWebhookActionSchema>;

export const AutomationActionSchema = z
  .discriminatedUnion('type', [
    EditPropertyActionSchema,
    AddPageActionSchema,
    EditPagesActionSchema,
    SendNotificationActionSchema,
    SendWebhookActionSchema,
  ])
  .openapi('AutomationAction');
export type AutomationAction = z.infer<typeof AutomationActionSchema>;

// Button-specific actions
export const ButtonInsertBlockItemSchema = z
  .object({
    type: z.enum(['paragraph', 'heading', 'todo', 'bullet', 'callout', 'divider']),
    text: z.string().max(4000).optional().default(''),
    level: z.number().int().min(1).max(4).optional(),
    checked: z.boolean().optional(),
    icon: z.string().max(16).optional(),
  })
  .openapi('ButtonInsertBlockItem');
export type ButtonInsertBlockItem = z.infer<typeof ButtonInsertBlockItemSchema>;

export const InsertBlocksActionSchema = z
  .object({
    type: z.literal('insert_blocks'),
    position: z.enum(['below', 'above']).default('below'),
    blocks: z.array(ButtonInsertBlockItemSchema).min(1).max(50),
  })
  .openapi('InsertBlocksAction');
export type InsertBlocksAction = z.infer<typeof InsertBlocksActionSchema>;

export const ShowConfirmationActionSchema = z
  .object({
    type: z.literal('show_confirmation'),
    title: z.string().trim().min(1).max(200).default('Are you sure?'),
    message: z.string().max(1000).optional().default('Confirm to run the remaining actions.'),
    confirm_label: z.string().trim().min(1).max(60).optional().default('Continue'),
    cancel_label: z.string().trim().min(1).max(60).optional().default('Cancel'),
  })
  .openapi('ShowConfirmationAction');
export type ShowConfirmationAction = z.infer<typeof ShowConfirmationActionSchema>;

export const OpenPageActionSchema = z
  .object({
    type: z.literal('open_page'),
    target: z.enum(['specific', 'new_page']).default('new_page'),
    page_id: uuidV7Schema.nullable().optional(),
    peek: z.enum(['side', 'center', 'full']).optional().default('side'),
  })
  .openapi('OpenPageAction');
export type OpenPageAction = z.infer<typeof OpenPageActionSchema>;

export const ButtonActionSchema = z
  .discriminatedUnion('type', [
    EditPropertyActionSchema,
    AddPageActionSchema,
    EditPagesActionSchema,
    SendNotificationActionSchema,
    SendWebhookActionSchema,
    InsertBlocksActionSchema,
    ShowConfirmationActionSchema,
    OpenPageActionSchema,
  ])
  .openapi('ButtonAction');
export type ButtonAction = z.infer<typeof ButtonActionSchema>;

export const ButtonPropertyConfigSchema = z
  .object({
    label: z.string().trim().min(1).max(120).default('Click me'),
    icon: z.string().max(32).optional().default('⚡'),
    actions: z.array(ButtonActionSchema).max(50).default([]),
  })
  .openapi('ButtonPropertyConfig');
export type ButtonPropertyConfig = z.infer<typeof ButtonPropertyConfigSchema>;

// ---------------------------------------------------------------------------
// Automation Rule & Run Log Entities
// ---------------------------------------------------------------------------

export const AutomationVisitedPairSchema = z
  .object({
    rule_id: uuidV7Schema,
    block_id: uuidV7Schema,
  })
  .openapi('AutomationVisitedPair');
export type AutomationVisitedPair = z.infer<typeof AutomationVisitedPairSchema>;

export const AutomationRuleSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    collection_id: uuidV7Schema,
    name: z.string().min(1).max(200),
    description: z.string().max(2000),
    enabled: z.boolean(),
    trigger: AutomationTriggerSchema,
    actions: z.array(AutomationActionSchema),
    created_by: uuidV7Schema.nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('AutomationRule');
export type AutomationRule = z.infer<typeof AutomationRuleSchema>;

export const AutomationRuleListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(AutomationRuleSchema),
  })
  .openapi('AutomationRuleListResponse');
export type AutomationRuleListResponse = z.infer<typeof AutomationRuleListResponseSchema>;

export const CreateAutomationRuleRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    name: z.string().trim().min(1).max(200),
    description: z.string().max(2000).optional().default(''),
    enabled: z.boolean().optional().default(true),
    trigger: AutomationTriggerSchema,
    actions: z.array(AutomationActionSchema).min(1).max(50),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('CreateAutomationRuleRequest');
export type CreateAutomationRuleRequest = z.infer<typeof CreateAutomationRuleRequestSchema>;

export const UpdateAutomationRuleRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    enabled: z.boolean().optional(),
    trigger: AutomationTriggerSchema.optional(),
    actions: z.array(AutomationActionSchema).min(1).max(50).optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateAutomationRuleRequest');
export type UpdateAutomationRuleRequest = z.infer<typeof UpdateAutomationRuleRequestSchema>;

export const AutomationStepStatusSchema = z
  .enum(['succeeded', 'failed', 'skipped'])
  .openapi('AutomationStepStatus');
export type AutomationStepStatus = z.infer<typeof AutomationStepStatusSchema>;

export const AutomationStepResultSchema = z
  .object({
    index: z.number().int().nonnegative(),
    action_type: z.string().min(1),
    status: AutomationStepStatusSchema,
    duration_ms: z.number().nonnegative(),
    summary: z.string(),
    error: z.string().nullable().optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  })
  .openapi('AutomationStepResult');
export type AutomationStepResult = z.infer<typeof AutomationStepResultSchema>;

export const AutomationRunStatusSchema = z
  .enum(['running', 'succeeded', 'failed', 'cycle_stopped'])
  .openapi('AutomationRunStatus');
export type AutomationRunStatus = z.infer<typeof AutomationRunStatusSchema>;

export const AutomationRunSourceSchema = z
  .enum(['rule', 'button_property', 'button_block'])
  .openapi('AutomationRunSource');
export type AutomationRunSource = z.infer<typeof AutomationRunSourceSchema>;

export const AutomationRunLogSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    rule_id: uuidV7Schema.nullable(),
    collection_id: uuidV7Schema,
    trigger_event_seq: z.string().nullable(),
    trigger_block_id: uuidV7Schema.nullable(),
    source: AutomationRunSourceSchema,
    status: AutomationRunStatusSchema,
    chain_depth: z.number().int().nonnegative(),
    visited_pairs: z.array(AutomationVisitedPairSchema),
    steps: z.array(AutomationStepResultSchema),
    error_message: z.string().nullable(),
    actor_id: uuidV7Schema.nullable(),
    started_at: z.string().datetime(),
    completed_at: z.string().datetime().nullable(),
  })
  .openapi('AutomationRunLog');
export type AutomationRunLog = z.infer<typeof AutomationRunLogSchema>;

export const AutomationRunLogListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(AutomationRunLogSchema),
  })
  .openapi('AutomationRunLogListResponse');
export type AutomationRunLogListResponse = z.infer<typeof AutomationRunLogListResponseSchema>;

export const ProcessAutomationsRequestSchema = z
  .object({
    workspace_id: uuidV7Schema.optional(),
    max_passes: z.number().int().min(1).max(25).optional().default(15),
  })
  .openapi('ProcessAutomationsRequest');
export type ProcessAutomationsRequest = z.infer<typeof ProcessAutomationsRequestSchema>;

export const ProcessAutomationsResponseSchema = z
  .object({
    events_processed: z.number().int().nonnegative(),
    runs_executed: z.number().int().nonnegative(),
    runs_succeeded: z.number().int().nonnegative(),
    runs_failed: z.number().int().nonnegative(),
    runs_cycle_stopped: z.number().int().nonnegative(),
  })
  .openapi('ProcessAutomationsResponse');
export type ProcessAutomationsResponse = z.infer<typeof ProcessAutomationsResponseSchema>;

// ---------------------------------------------------------------------------
// Button Execution Contracts
// ---------------------------------------------------------------------------

export const ExecuteButtonPropertyRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('ExecuteButtonPropertyRequest');
export type ExecuteButtonPropertyRequest = z.infer<typeof ExecuteButtonPropertyRequestSchema>;

export const ExecuteButtonBlockRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    page_id: uuidV7Schema,
    actions: z.array(ButtonActionSchema).min(1).max(50),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('ExecuteButtonBlockRequest');
export type ExecuteButtonBlockRequest = z.infer<typeof ExecuteButtonBlockRequestSchema>;

export const ButtonExecutionResponseSchema = z
  .object({
    status: z.enum(['succeeded', 'failed']),
    run_log_id: uuidV7Schema.nullable(),
    steps: z.array(AutomationStepResultSchema),
    created_page_ids: z.array(uuidV7Schema),
    edited_row_ids: z.array(uuidV7Schema),
    open_page_id: uuidV7Schema.nullable(),
    open_page_peek: z.enum(['side', 'center', 'full']).nullable(),
    error_message: z.string().nullable(),
  })
  .openapi('ButtonExecutionResponse');
export type ButtonExecutionResponse = z.infer<typeof ButtonExecutionResponseSchema>;
