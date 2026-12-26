import {
  type CreateWebhookSubscriptionRequest,
  type CreateWebhookSubscriptionResponse,
  type RotateWebhookSecretResponse,
  type UpdateWebhookSubscriptionRequest,
  WEBHOOK_EVENT_TYPES,
  type WebhookDelivery,
  type WebhookDeliveryStatus,
  type WebhookEventType,
  type WebhookSubscription,
  createUuidV7,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type { Database, WebhookDeliveryRow, WebhookSubscriptionRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { type DnsResolver, validateExternalUrl } from '../media/ssrf.js';
import type { CryptoKeyring } from '../security/crypto-keyring.js';
import type { OutboundEgressPolicy } from '../security/http-hardening.js';
import { encryptWebhookSecret, generateWebhookSecret } from './crypto.js';

const VALID_EVENT_SET = new Set<string>(WEBHOOK_EVENT_TYPES);

function toIso(d: Date | string): string {
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString();
}

function parseEvents(raw: unknown): WebhookEventType[] {
  const arr =
    typeof raw === 'string' ? (JSON.parse(raw) as unknown[]) : Array.isArray(raw) ? raw : [];
  return arr.filter((v): v is WebhookEventType => typeof v === 'string' && VALID_EVENT_SET.has(v));
}

function parseJsonRecord(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

export function serializeWebhookSubscription(row: WebhookSubscriptionRow): WebhookSubscription {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    integration_app_id: row.integration_app_id,
    url: row.url,
    description: row.description,
    events: parseEvents(row.events),
    secret_prefix: row.secret_prefix,
    is_active: row.is_active,
    created_by: row.created_by,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export function serializeWebhookDelivery(row: WebhookDeliveryRow): WebhookDelivery {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    subscription_id: row.subscription_id,
    integration_app_id: row.integration_app_id,
    event_seq: String(row.event_seq),
    event_type: row.event_type,
    entity_id: row.entity_id,
    payload: parseJsonRecord(row.payload),
    status: row.status,
    attempt_count: row.attempt_count,
    max_attempts: row.max_attempts,
    next_attempt_at: toIso(row.next_attempt_at),
    last_http_status: row.last_http_status,
    last_error: row.last_error,
    last_response_preview: row.last_response_preview,
    duration_ms: row.duration_ms,
    created_at: toIso(row.created_at),
    delivered_at: row.delivered_at ? toIso(row.delivered_at) : null,
    updated_at: toIso(row.updated_at),
  };
}

export interface WebhooksServiceOptions {
  resolveDns?: DnsResolver;
  egressPolicy?: OutboundEgressPolicy;
}

export class WebhooksService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly authSecretOrKeyring: string | CryptoKeyring,
    private readonly options: WebhooksServiceOptions = {},
  ) {}

  private async assertIntegrationExists(workspaceId: string, appId: string): Promise<void> {
    const app = await this.db
      .selectFrom('integration_app')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', appId)
      .executeTakeFirst();
    if (!app) {
      throw new HttpError(404, 'not_found', `Integration ${appId} not found`);
    }
  }

  private async validateTargetUrl(url: string): Promise<string> {
    const validated = await validateExternalUrl(url, {
      ...(this.options.resolveDns ? { resolveDns: this.options.resolveDns } : {}),
      ...(this.options.egressPolicy ? { egressPolicy: this.options.egressPolicy } : {}),
    });
    return validated.toString();
  }

  async listSubscriptions(workspaceId: string, appId: string): Promise<WebhookSubscription[]> {
    await this.assertIntegrationExists(workspaceId, appId);
    const rows = await this.db
      .selectFrom('webhook_subscription')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('integration_app_id', '=', appId)
      .orderBy('created_at', 'desc')
      .execute();
    return rows.map(serializeWebhookSubscription);
  }

  async createSubscription(
    appId: string,
    input: CreateWebhookSubscriptionRequest,
    actorId: string | null = null,
  ): Promise<CreateWebhookSubscriptionResponse> {
    await this.assertIntegrationExists(input.workspace_id, appId);
    const validatedUrl = await this.validateTargetUrl(input.url);
    const { secret, prefix } = generateWebhookSecret();
    const encrypted = encryptWebhookSecret(secret, this.authSecretOrKeyring);
    const activeKid =
      typeof this.authSecretOrKeyring === 'string' ? 'default' : this.authSecretOrKeyring.activeKid;
    const now = new Date();
    const id = createUuidV7();

    const inserted = await this.db
      .insertInto('webhook_subscription')
      .values({
        id,
        workspace_id: input.workspace_id,
        integration_app_id: appId,
        url: validatedUrl,
        description: input.description,
        events: JSON.stringify(input.events),
        secret_encrypted: encrypted,
        secret_kid: activeKid,
        secret_prefix: prefix,
        is_active: true,
        created_by: actorId ?? input.actor_id ?? null,
        created_at: now,
        updated_at: now,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    return {
      subscription: serializeWebhookSubscription(inserted),
      signing_secret: secret,
    };
  }

  async updateSubscription(
    appId: string,
    webhookId: string,
    input: UpdateWebhookSubscriptionRequest,
  ): Promise<WebhookSubscription> {
    const existing = await this.db
      .selectFrom('webhook_subscription')
      .selectAll()
      .where('workspace_id', '=', input.workspace_id)
      .where('integration_app_id', '=', appId)
      .where('id', '=', webhookId)
      .executeTakeFirst();

    if (!existing) {
      throw new HttpError(404, 'not_found', `Webhook subscription ${webhookId} not found`);
    }

    const validatedUrl =
      input.url !== undefined ? await this.validateTargetUrl(input.url) : undefined;

    const updated = await this.db
      .updateTable('webhook_subscription')
      .set({
        ...(validatedUrl !== undefined ? { url: validatedUrl } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.events !== undefined ? { events: JSON.stringify(input.events) } : {}),
        ...(input.is_active !== undefined ? { is_active: input.is_active } : {}),
        updated_at: new Date(),
      })
      .where('workspace_id', '=', input.workspace_id)
      .where('integration_app_id', '=', appId)
      .where('id', '=', webhookId)
      .returningAll()
      .executeTakeFirstOrThrow();

    return serializeWebhookSubscription(updated);
  }

  async deleteSubscription(
    workspaceId: string,
    appId: string,
    webhookId: string,
  ): Promise<{ deleted: true; id: string }> {
    const deleted = await this.db
      .deleteFrom('webhook_subscription')
      .where('workspace_id', '=', workspaceId)
      .where('integration_app_id', '=', appId)
      .where('id', '=', webhookId)
      .returning('id')
      .executeTakeFirst();

    if (!deleted) {
      throw new HttpError(404, 'not_found', `Webhook subscription ${webhookId} not found`);
    }
    return { deleted: true, id: deleted.id };
  }

  async rotateSecret(
    workspaceId: string,
    appId: string,
    webhookId: string,
  ): Promise<RotateWebhookSecretResponse> {
    const existing = await this.db
      .selectFrom('webhook_subscription')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('integration_app_id', '=', appId)
      .where('id', '=', webhookId)
      .executeTakeFirst();

    if (!existing) {
      throw new HttpError(404, 'not_found', `Webhook subscription ${webhookId} not found`);
    }

    const { secret, prefix } = generateWebhookSecret();
    const encrypted = encryptWebhookSecret(secret, this.authSecretOrKeyring);
    const activeKid =
      typeof this.authSecretOrKeyring === 'string' ? 'default' : this.authSecretOrKeyring.activeKid;

    await this.db
      .updateTable('webhook_subscription')
      .set({
        secret_encrypted: encrypted,
        secret_kid: activeKid,
        secret_prefix: prefix,
        updated_at: new Date(),
      })
      .where('workspace_id', '=', workspaceId)
      .where('integration_app_id', '=', appId)
      .where('id', '=', webhookId)
      .execute();

    return {
      id: webhookId,
      signing_secret: secret,
      secret_prefix: prefix,
    };
  }

  async listDeliveries(
    workspaceId: string,
    appId: string,
    webhookId: string,
    options: { status?: WebhookDeliveryStatus; limit?: number } = {},
  ): Promise<WebhookDelivery[]> {
    const sub = await this.db
      .selectFrom('webhook_subscription')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('integration_app_id', '=', appId)
      .where('id', '=', webhookId)
      .executeTakeFirst();

    if (!sub) {
      throw new HttpError(404, 'not_found', `Webhook subscription ${webhookId} not found`);
    }

    const limit = Math.min(200, Math.max(1, options.limit ?? 50));
    let query = this.db
      .selectFrom('webhook_delivery')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('integration_app_id', '=', appId)
      .where('subscription_id', '=', webhookId);

    if (options.status) {
      query = query.where('status', '=', options.status);
    }

    const rows = await query.orderBy('created_at', 'desc').limit(limit).execute();
    return rows.map(serializeWebhookDelivery);
  }

  async redeliverDelivery(
    workspaceId: string,
    appId: string,
    webhookId: string,
    deliveryId: string,
  ): Promise<WebhookDelivery> {
    const existing = await this.db
      .selectFrom('webhook_delivery')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('integration_app_id', '=', appId)
      .where('subscription_id', '=', webhookId)
      .where('id', '=', deliveryId)
      .executeTakeFirst();

    if (!existing) {
      throw new HttpError(404, 'not_found', `Webhook delivery ${deliveryId} not found`);
    }

    const now = new Date();
    const updated = await this.db
      .updateTable('webhook_delivery')
      .set({
        status: 'pending',
        attempt_count: 0,
        next_attempt_at: now,
        last_error: null,
        delivered_at: null,
        updated_at: now,
      })
      .where('id', '=', deliveryId)
      .where('workspace_id', '=', workspaceId)
      .returningAll()
      .executeTakeFirstOrThrow();

    return serializeWebhookDelivery(updated);
  }
}
