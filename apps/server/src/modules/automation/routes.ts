import {
  AutomationRuleListResponseSchema,
  AutomationRuleSchema,
  AutomationRunLogListResponseSchema,
  AutomationRunStatusSchema,
  ButtonExecutionResponseSchema,
  CreateAutomationRuleRequestSchema,
  DeleteDatabaseResourceResponseSchema,
  ExecuteButtonBlockRequestSchema,
  ExecuteButtonPropertyRequestSchema,
  ProcessAutomationsRequestSchema,
  ProcessAutomationsResponseSchema,
  UpdateAutomationRuleRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId, shouldEnforceAcl } from '../permissions/request-context.js';
import type { PermissionsService } from '../permissions/service.js';
import type { AutomationService } from './engine.js';

function parseOrThrow<T>(
  schema: {
    safeParse: (
      v: unknown,
    ) => { success: true; data: T } | { success: false; error: { issues: unknown[] } };
  },
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new HttpError(400, 'validation_error', 'Request validation failed', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export function registerAutomationRoutes(
  app: FastifyInstance,
  db: Kysely<Database>,
  automationService: AutomationService,
  permissionsService?: PermissionsService,
): void {
  // Per-(workspace, actor) sliding-window rate limiter for privileged button actions (send_notification / send_webhook)
  const privilegedButtonHits = new Map<string, number[]>();
  const PRIVILEGED_BUTTON_WINDOW_MS = 60_000;
  const PRIVILEGED_BUTTON_MAX_PER_WINDOW = 20;

  const checkPrivilegedButtonRateLimit = (workspaceId: string, actorKey: string): void => {
    const now = Date.now();
    const key = `${workspaceId}:${actorKey}`;
    const recent = (privilegedButtonHits.get(key) ?? []).filter(
      (ts) => now - ts < PRIVILEGED_BUTTON_WINDOW_MS,
    );
    if (recent.length >= PRIVILEGED_BUTTON_MAX_PER_WINDOW) {
      privilegedButtonHits.set(key, recent);
      throw new HttpError(
        429,
        'rate_limited',
        'Too many privileged button notification/webhook executions. Please try again later.',
        { retry_after_seconds: 60 },
      );
    }
    recent.push(now);
    privilegedButtonHits.set(key, recent);
    if (privilegedButtonHits.size > 4096) {
      const oldestKey = privilegedButtonHits.keys().next().value;
      if (oldestKey) privilegedButtonHits.delete(oldestKey);
    }
  };
  const requireCollectionAccess = async (
    request: FastifyRequest,
    workspaceId: string,
    collectionId: string,
    action: 'read' | 'edit' | 'edit_content',
    fallbackActorId?: string | null,
  ): Promise<string | null> => {
    const actorId = resolveRequestActorId(request, fallbackActorId);
    if (!permissionsService || !shouldEnforceAcl(request, actorId)) {
      return actorId;
    }
    const col = await db
      .selectFrom('collection')
      .select(['block_id'])
      .where('id', '=', collectionId)
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();
    if (!col) {
      throw new HttpError(404, 'not_found', `Database ${collectionId} not found`);
    }
    await permissionsService.assertCan(workspaceId, col.block_id, actorId, action);
    return actorId;
  };

  // List automation rules for a database (unlimited per R1)
  app.get('/api/databases/:id/automations', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { workspace_id } = request.query as { workspace_id?: string };
    const collectionId = parseOrThrow(uuidV7Schema, id);
    const workspaceId = parseOrThrow(uuidV7Schema, workspace_id);

    await requireCollectionAccess(request, workspaceId, collectionId, 'read');
    const results = await automationService.listRules(workspaceId, collectionId);
    return reply.status(200).send(
      AutomationRuleListResponseSchema.parse({
        object: 'list',
        results,
      }),
    );
  });

  // Create automation rule
  app.post('/api/databases/:id/automations', async (request, reply) => {
    const { id } = request.params as { id: string };
    const collectionId = parseOrThrow(uuidV7Schema, id);
    const body = parseOrThrow(CreateAutomationRuleRequestSchema, request.body);

    const actorId = await requireCollectionAccess(
      request,
      body.workspace_id,
      collectionId,
      'edit',
      body.actor_id,
    );
    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      await automationService.assertActionsTargetCollectionAccess(
        body.workspace_id,
        body.actions,
        actorId,
      );
    }

    const created = await automationService.createRule(collectionId, {
      ...body,
      actor_id: actorId,
    });
    return reply.status(201).send(AutomationRuleSchema.parse(created));
  });

  // Update / toggle automation rule
  app.patch('/api/databases/:id/automations/:ruleId', async (request, reply) => {
    const { id, ruleId } = request.params as { id: string; ruleId: string };
    const collectionId = parseOrThrow(uuidV7Schema, id);
    const parsedRuleId = parseOrThrow(uuidV7Schema, ruleId);
    const body = parseOrThrow(UpdateAutomationRuleRequestSchema, request.body);

    const actorId = await requireCollectionAccess(
      request,
      body.workspace_id,
      collectionId,
      'edit',
      body.actor_id,
    );
    if (body.actions && permissionsService && shouldEnforceAcl(request, actorId)) {
      await automationService.assertActionsTargetCollectionAccess(
        body.workspace_id,
        body.actions,
        actorId,
      );
    }

    const updated = await automationService.updateRule(collectionId, parsedRuleId, body);
    return reply.status(200).send(AutomationRuleSchema.parse(updated));
  });

  // Delete automation rule
  app.delete('/api/databases/:id/automations/:ruleId', async (request, reply) => {
    const { id, ruleId } = request.params as { id: string; ruleId: string };
    const query = request.query as { workspace_id?: string };
    const bodyObj = (request.body ?? {}) as { workspace_id?: string };
    const collectionId = parseOrThrow(uuidV7Schema, id);
    const parsedRuleId = parseOrThrow(uuidV7Schema, ruleId);
    const workspaceId = parseOrThrow(uuidV7Schema, query.workspace_id ?? bodyObj.workspace_id);

    await requireCollectionAccess(request, workspaceId, collectionId, 'edit');
    const deleted = await automationService.deleteRule(workspaceId, collectionId, parsedRuleId);
    return reply.status(200).send(DeleteDatabaseResourceResponseSchema.parse(deleted));
  });

  // List automation execution run logs
  app.get('/api/databases/:id/automations/runs', async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = request.query as {
      workspace_id?: string;
      rule_id?: string;
      status?: string;
      limit?: string;
    };
    const collectionId = parseOrThrow(uuidV7Schema, id);
    const workspaceId = parseOrThrow(uuidV7Schema, query.workspace_id);
    const ruleId = query.rule_id ? parseOrThrow(uuidV7Schema, query.rule_id) : undefined;
    const status = query.status ? parseOrThrow(AutomationRunStatusSchema, query.status) : undefined;
    const limit = query.limit ? Number(query.limit) : undefined;

    await requireCollectionAccess(request, workspaceId, collectionId, 'read');
    const results = await automationService.listRunLogs(workspaceId, collectionId, {
      ruleId,
      status,
      limit: Number.isFinite(limit) ? limit : undefined,
    });
    return reply.status(200).send(
      AutomationRunLogListResponseSchema.parse({
        object: 'list',
        results,
      }),
    );
  });

  // Deterministic event_outbox automation processor trigger
  app.post('/api/automations/process', async (request, reply) => {
    const body = parseOrThrow(ProcessAutomationsRequestSchema, request.body ?? {});
    const actorId = resolveRequestActorId(request);
    if (permissionsService && shouldEnforceAcl(request, actorId)) {
      if (!body.workspace_id) {
        throw new HttpError(
          400,
          'validation_error',
          'workspace_id is required when processing automations',
        );
      }
      const actor = await permissionsService.resolveActor(body.workspace_id, actorId);
      if (!actor.isLegacyOpenWorkspace && !actor.isNonGuestMember) {
        if (!actorId) {
          throw new HttpError(
            401,
            'unauthorized',
            'Authentication required to process automations',
          );
        }
        throw new HttpError(
          403,
          'forbidden',
          'Workspace member or admin role required to process automations',
        );
      }
      if (actor.isLegacyOpenWorkspace && !request.allowActorSpoofing) {
        throw new HttpError(
          403,
          'forbidden',
          'Workspace member or admin role required to process automations',
        );
      }
    }
    const summary = await automationService.processPendingEvents(
      body.workspace_id,
      body.max_passes,
    );
    return reply.status(200).send(ProcessAutomationsResponseSchema.parse(summary));
  });

  // Execute Database Button Property on a row
  app.post('/api/databases/:id/rows/:rowId/buttons/:propertyId/run', async (request, reply) => {
    const { id, rowId, propertyId } = request.params as {
      id: string;
      rowId: string;
      propertyId: string;
    };
    const collectionId = parseOrThrow(uuidV7Schema, id);
    const parsedRowId = parseOrThrow(uuidV7Schema, rowId);
    const parsedPropertyId = parseOrThrow(uuidV7Schema, propertyId);
    const body = parseOrThrow(ExecuteButtonPropertyRequestSchema, request.body);

    const actorId = resolveRequestActorId(request, body.actor_id);
    const enforceAcl = Boolean(permissionsService && shouldEnforceAcl(request, actorId));
    if (enforceAcl && permissionsService) {
      await permissionsService.assertCan(body.workspace_id, parsedRowId, actorId, 'edit_content');
    }

    const result = await automationService.executeButtonProperty(
      body.workspace_id,
      collectionId,
      parsedRowId,
      parsedPropertyId,
      actorId,
      { enforceAcl },
    );
    return reply.status(200).send(ButtonExecutionResponseSchema.parse(result));
  });

  // Execute Editor /button block server-side actions
  app.post('/api/buttons/execute', async (request, reply) => {
    const body = parseOrThrow(ExecuteButtonBlockRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, body.actor_id);
    const enforceAcl = Boolean(permissionsService && shouldEnforceAcl(request, actorId));
    const pageBlock = await db
      .selectFrom('block')
      .select(['id'])
      .where('id', '=', body.page_id)
      .where('workspace_id', '=', body.workspace_id)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    if (!pageBlock) {
      throw new HttpError(404, 'not_found', `Page ${body.page_id} not found`);
    }
    if (enforceAcl && permissionsService) {
      await permissionsService.assertCan(body.workspace_id, body.page_id, actorId, 'edit_content');
      await automationService.assertActionsTargetCollectionAccess(
        body.workspace_id,
        body.actions,
        actorId,
      );

      // Guard against guest spam & cross-workspace notification/webhook abuse (BUG-032)
      const hasPrivilegedAction = body.actions.some(
        (action) => action.type === 'send_notification' || action.type === 'send_webhook',
      );
      if (hasPrivilegedAction) {
        const actor = await permissionsService.resolveActor(body.workspace_id, actorId);
        if (!actor.isLegacyOpenWorkspace) {
          if (!actorId) {
            throw new HttpError(401, 'unauthorized', 'Authentication required');
          }
          if (!actor.isNonGuestMember) {
            throw new HttpError(
              403,
              'forbidden',
              'Only non-guest workspace members may execute notification or webhook button actions',
            );
          }

          // Ensure every explicit notification recipient is an active member of this workspace
          const recipientIds = new Set<string>();
          for (const action of body.actions) {
            if (action.type === 'send_notification' && Array.isArray(action.recipient_ids)) {
              for (const uid of action.recipient_ids) {
                recipientIds.add(uid);
              }
            }
          }
          if (recipientIds.size > 0) {
            const memberRows = await db
              .selectFrom('workspace_member')
              .select(['user_id'])
              .where('workspace_id', '=', body.workspace_id)
              .where('status', '=', 'active')
              .where('user_id', 'in', [...recipientIds])
              .execute();
            const validMemberIds = new Set(memberRows.map((r) => r.user_id));
            for (const uid of recipientIds) {
              if (!validMemberIds.has(uid)) {
                throw new HttpError(
                  403,
                  'forbidden',
                  'Notification recipients must be active members of this workspace',
                );
              }
            }
          }

          checkPrivilegedButtonRateLimit(body.workspace_id, actorId);
        }
      }
    }

    const result = await automationService.executeButtonBlock(body.workspace_id, body.actions, {
      pageId: body.page_id,
      actorId,
      enforceAcl,
    });
    return reply.status(200).send(ButtonExecutionResponseSchema.parse(result));
  });
}
