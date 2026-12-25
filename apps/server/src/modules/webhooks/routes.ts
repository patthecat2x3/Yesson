import {
  CreateWebhookSubscriptionRequestSchema,
  ProcessWebhooksRequestSchema,
  UpdateWebhookSubscriptionRequestSchema,
  WebhookDeliveryStatusSchema,
  isUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { WebhooksService } from './service.js';
import type { WebhookWorker } from './worker.js';

type SafeParseFailure = {
  success: false;
  error: { issues: Array<{ path: Array<string | number>; message: string }> };
};

interface ParseSchemaLike<T> {
  safeParse: (raw: unknown) => { success: true; data: T } | SafeParseFailure;
}

function parseOrThrow<T>(schema: ParseSchemaLike<T>, raw: unknown): T {
  const res = schema.safeParse(raw);
  if (!res.success) {
    throw new HttpError(
      400,
      'validation_error',
      res.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      { issues: res.error.issues },
    );
  }
  return res.data;
}

function requireUuidField(raw: unknown, fieldName: string): string {
  if (typeof raw !== 'string' || !isUuidV7(raw)) {
    throw new HttpError(400, 'validation_error', `${fieldName} must be a valid UUIDv7`);
  }
  return raw;
}

export function registerWebhookRoutes(
  app: FastifyInstance,
  webhooksService: WebhooksService,
  webhookWorker: WebhookWorker,
): void {
  // List webhook subscriptions for an integration
  app.get('/api/integrations/:appId/webhooks', async (request, reply) => {
    const p = (request.params ?? {}) as Record<string, unknown>;
    const q = (request.query ?? {}) as Record<string, unknown>;
    const appId = requireUuidField(p['appId'], 'appId');
    const workspaceId = requireUuidField(q['workspace_id'], 'workspace_id');
    const results = await webhooksService.listSubscriptions(workspaceId, appId);
    return reply.status(200).send({ object: 'list', results });
  });

  // Create signed outbound webhook subscription
  app.post('/api/integrations/:appId/webhooks', async (request, reply) => {
    const p = (request.params ?? {}) as Record<string, unknown>;
    const appId = requireUuidField(p['appId'], 'appId');
    const body = parseOrThrow(CreateWebhookSubscriptionRequestSchema, request.body);
    const actorId = resolveRequestActorId(request, body.actor_id);
    const created = await webhooksService.createSubscription(appId, body, actorId);
    return reply.status(201).send(created);
  });

  // Update webhook subscription
  app.patch('/api/integrations/:appId/webhooks/:webhookId', async (request, reply) => {
    const p = (request.params ?? {}) as Record<string, unknown>;
    const appId = requireUuidField(p['appId'], 'appId');
    const webhookId = requireUuidField(p['webhookId'], 'webhookId');
    const body = parseOrThrow(UpdateWebhookSubscriptionRequestSchema, request.body);
    const updated = await webhooksService.updateSubscription(appId, webhookId, body);
    return reply.status(200).send(updated);
  });

  // Delete webhook subscription
  app.delete('/api/integrations/:appId/webhooks/:webhookId', async (request, reply) => {
    const p = (request.params ?? {}) as Record<string, unknown>;
    const q = (request.query ?? {}) as Record<string, unknown>;
    const appId = requireUuidField(p['appId'], 'appId');
    const webhookId = requireUuidField(p['webhookId'], 'webhookId');
    const workspaceId = requireUuidField(q['workspace_id'], 'workspace_id');
    const result = await webhooksService.deleteSubscription(workspaceId, appId, webhookId);
    return reply.status(200).send(result);
  });

  // Rotate webhook signing secret
  app.post('/api/integrations/:appId/webhooks/:webhookId/rotate-secret', async (request, reply) => {
    const p = (request.params ?? {}) as Record<string, unknown>;
    const b = (request.body ?? {}) as Record<string, unknown>;
    const appId = requireUuidField(p['appId'], 'appId');
    const webhookId = requireUuidField(p['webhookId'], 'webhookId');
    const workspaceId = requireUuidField(b['workspace_id'], 'workspace_id');
    const rotated = await webhooksService.rotateSecret(workspaceId, appId, webhookId);
    return reply.status(200).send(rotated);
  });

  // List delivery logs for a webhook subscription
  app.get('/api/integrations/:appId/webhooks/:webhookId/deliveries', async (request, reply) => {
    const p = (request.params ?? {}) as Record<string, unknown>;
    const q = (request.query ?? {}) as Record<string, unknown>;
    const appId = requireUuidField(p['appId'], 'appId');
    const webhookId = requireUuidField(p['webhookId'], 'webhookId');
    const workspaceId = requireUuidField(q['workspace_id'], 'workspace_id');

    let status: 'pending' | 'retrying' | 'succeeded' | 'failed' | undefined;
    if (typeof q['status'] === 'string' && q['status'].trim().length > 0) {
      const parsed = WebhookDeliveryStatusSchema.safeParse(q['status']);
      if (!parsed.success) {
        throw new HttpError(400, 'validation_error', `Invalid delivery status "${q['status']}"`);
      }
      status = parsed.data;
    }

    let limit: number | undefined;
    if (q['limit'] !== undefined && q['limit'] !== '') {
      const n = Number(q['limit']);
      if (!Number.isInteger(n) || n < 1 || n > 200) {
        throw new HttpError(400, 'validation_error', 'limit must be an integer between 1 and 200');
      }
      limit = n;
    }

    const results = await webhooksService.listDeliveries(workspaceId, appId, webhookId, {
      ...(status !== undefined ? { status } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
    return reply.status(200).send({ object: 'list', results });
  });

  // Redeliver a single webhook delivery
  app.post(
    '/api/integrations/:appId/webhooks/:webhookId/deliveries/:deliveryId/redeliver',
    async (request, reply) => {
      const p = (request.params ?? {}) as Record<string, unknown>;
      const b = (request.body ?? {}) as Record<string, unknown>;
      const appId = requireUuidField(p['appId'], 'appId');
      const webhookId = requireUuidField(p['webhookId'], 'webhookId');
      const deliveryId = requireUuidField(p['deliveryId'], 'deliveryId');
      const workspaceId = requireUuidField(b['workspace_id'], 'workspace_id');
      const updated = await webhooksService.redeliverDelivery(
        workspaceId,
        appId,
        webhookId,
        deliveryId,
      );
      return reply.status(200).send(updated);
    },
  );

  // Deterministic webhook processing trigger (outbox -> enqueue -> deliver due)
  app.post('/api/webhooks/process', async (request, reply) => {
    const body = parseOrThrow(ProcessWebhooksRequestSchema, request.body ?? {});
    const now = body.now ? new Date(body.now) : new Date();
    const res = await webhookWorker.runTick(body.workspace_id, now);
    return reply.status(200).send(res);
  });
}
