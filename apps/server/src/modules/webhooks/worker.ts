import {
  type ProcessWebhooksResponse,
  type WebhookEventType,
  createUuidV7,
  isUuidV7,
} from '@yesson/contracts';
import { type Kysely, type Transaction, sql } from 'kysely';
import type { Database, EventOutboxRow } from '../../db/types.js';
import { computeWebhookSignature } from '../automation/webhook.js';
import { HttpError } from '../blocks/errors.js';
import {
  type DnsResolver,
  type FetchLike,
  pinnedHttpFetch,
  validateExternalUrlWithAddresses,
} from '../media/ssrf.js';
import type { PermissionsService } from '../permissions/service.js';
import type { CryptoKeyring } from '../security/crypto-keyring.js';
import type { OutboundEgressPolicy } from '../security/http-hardening.js';
import { decryptWebhookSecret } from './crypto.js';

const WEBHOOKS_WORKER_NAME = 'outbound_webhooks';

export interface WebhookWorkerOptions {
  resolveDns?: DnsResolver;
  egressPolicy?: OutboundEgressPolicy;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  maxRedirects?: number;
  retryBaseDelayMs?: number;
  maxAttempts?: number;
}

interface MappedWebhookEvent {
  eventType: WebhookEventType;
  entityId: string;
  aclTargetBlockId: string;
  data: Record<string, unknown>;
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

function parseEvents(raw: unknown): string[] {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
}

function isRetryableStatus(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

function isSsrfError(err: unknown): boolean {
  if (!(err instanceof HttpError)) return false;
  const details = err.details as { reason?: unknown } | undefined;
  return (
    details?.reason === 'ssrf_blocked' ||
    details?.reason === 'egress_denied' ||
    details?.reason === 'invalid_url'
  );
}

export class WebhookWorker {
  private readonly timeoutMs: number;
  private readonly maxRedirects: number;
  private readonly retryBaseDelayMs: number;
  private readonly maxAttempts: number;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly permissionsService: PermissionsService,
    private readonly authSecretOrKeyring: string | CryptoKeyring,
    private readonly options: WebhookWorkerOptions = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.maxRedirects = options.maxRedirects ?? 3;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 10_000;
    this.maxAttempts = options.maxAttempts ?? 5;
  }

  private async acquireWorkspaceLock(
    trx: Transaction<Database>,
    workspaceId: string,
  ): Promise<void> {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`${WEBHOOKS_WORKER_NAME}:${workspaceId}`}))`.execute(
      trx,
    );
  }

  private async mapOutboxEvent(
    workspaceId: string,
    ev: EventOutboxRow,
  ): Promise<MappedWebhookEvent | null> {
    const payload = parseJsonRecord(ev.payload);

    if (ev.event_type === 'block.created') {
      const blockId = typeof payload['block_id'] === 'string' ? payload['block_id'] : null;
      const type = typeof payload['type'] === 'string' ? payload['type'] : null;
      if (!blockId || !isUuidV7(blockId) || type !== 'page') {
        return null;
      }
      return {
        eventType: 'page.created',
        entityId: blockId,
        aclTargetBlockId: blockId,
        data: {
          page_id: blockId,
          parent_id: typeof payload['parent_id'] === 'string' ? payload['parent_id'] : null,
          title: typeof payload['title'] === 'string' ? payload['title'] : '',
        },
      };
    }

    if (ev.event_type === 'block.updated' || ev.event_type === 'yjs.stored') {
      const blockId = typeof payload['block_id'] === 'string' ? payload['block_id'] : null;
      if (!blockId || !isUuidV7(blockId)) return null;
      const block = await this.db
        .selectFrom('block')
        .select(['id', 'type', 'title'])
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', blockId)
        .executeTakeFirst();
      if (!block || block.type !== 'page') return null;
      return {
        eventType: 'page.updated',
        entityId: block.id,
        aclTargetBlockId: block.id,
        data: {
          page_id: block.id,
          title: block.title,
          source: ev.event_type,
          ...(Array.isArray(payload['changed_fields'])
            ? { changed_fields: payload['changed_fields'] }
            : {}),
        },
      };
    }

    if (ev.event_type === 'block.trashed') {
      const blockId = typeof payload['block_id'] === 'string' ? payload['block_id'] : null;
      if (!blockId || !isUuidV7(blockId)) return null;
      const block = await this.db
        .selectFrom('block')
        .select(['id', 'type', 'title'])
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', blockId)
        .executeTakeFirst();
      if (!block || block.type !== 'page') return null;
      return {
        eventType: 'page.deleted',
        entityId: block.id,
        aclTargetBlockId: block.id,
        data: {
          page_id: block.id,
          title: block.title,
          deleted_at: typeof payload['deleted_at'] === 'string' ? payload['deleted_at'] : null,
        },
      };
    }

    if (ev.event_type === 'database.row.created') {
      const rowId = typeof payload['row_id'] === 'string' ? payload['row_id'] : null;
      const collectionId =
        typeof payload['collection_id'] === 'string' ? payload['collection_id'] : null;
      if (!rowId || !isUuidV7(rowId) || !collectionId || !isUuidV7(collectionId)) return null;
      return {
        eventType: 'database.row.created',
        entityId: rowId,
        aclTargetBlockId: rowId,
        data: {
          row_id: rowId,
          collection_id: collectionId,
          title: typeof payload['next_title'] === 'string' ? payload['next_title'] : '',
          properties:
            payload['next_properties'] && typeof payload['next_properties'] === 'object'
              ? payload['next_properties']
              : {},
        },
      };
    }

    if (ev.event_type === 'database.row.updated') {
      const rowId = typeof payload['row_id'] === 'string' ? payload['row_id'] : null;
      const collectionId =
        typeof payload['collection_id'] === 'string' ? payload['collection_id'] : null;
      if (!rowId || !isUuidV7(rowId) || !collectionId || !isUuidV7(collectionId)) return null;
      return {
        eventType: 'database.row.updated',
        entityId: rowId,
        aclTargetBlockId: rowId,
        data: {
          row_id: rowId,
          collection_id: collectionId,
          title: typeof payload['next_title'] === 'string' ? payload['next_title'] : '',
          changed_property_ids: Array.isArray(payload['changed_property_ids'])
            ? payload['changed_property_ids']
            : [],
          properties:
            payload['next_properties'] && typeof payload['next_properties'] === 'object'
              ? payload['next_properties']
              : {},
        },
      };
    }

    if (ev.event_type === 'comment.created') {
      const pageId = typeof payload['page_id'] === 'string' ? payload['page_id'] : null;
      if (!pageId || !isUuidV7(pageId)) return null;
      return {
        eventType: 'comment.created',
        entityId: pageId,
        aclTargetBlockId: pageId,
        data: {
          page_id: pageId,
          thread_id: typeof payload['thread_id'] === 'string' ? payload['thread_id'] : null,
          message_id: typeof payload['message_id'] === 'string' ? payload['message_id'] : null,
          block_id: typeof payload['block_id'] === 'string' ? payload['block_id'] : null,
          body: typeof payload['body'] === 'string' ? payload['body'] : '',
        },
      };
    }

    return null;
  }

  async processPendingEvents(
    workspaceId?: string,
    now = new Date(),
  ): Promise<{ eventsScanned: number; deliveriesEnqueued: number }> {
    let eventsScanned = 0;
    let deliveriesEnqueued = 0;

    const workspaces = workspaceId
      ? [{ id: workspaceId }]
      : await this.db.selectFrom('workspace').select(['id']).execute();

    for (const ws of workspaces) {
      const claimed = await this.db.transaction().execute(async (trx) => {
        await this.acquireWorkspaceLock(trx, ws.id);

        const cursorRow = await trx
          .selectFrom('projection_cursor')
          .select(['last_seq'])
          .where('worker_name', '=', WEBHOOKS_WORKER_NAME)
          .where('workspace_id', '=', ws.id)
          .executeTakeFirst();

        const lastSeq = cursorRow ? BigInt(cursorRow.last_seq) : 0n;

        const events = await trx
          .selectFrom('event_outbox')
          .selectAll()
          .where('workspace_id', '=', ws.id)
          .where(sql<boolean>`seq > ${lastSeq.toString()}::bigint`)
          .orderBy('seq', 'asc')
          .limit(200)
          .execute();

        if (events.length === 0) {
          return [];
        }

        const maxSeq = events.reduce((acc, ev) => {
          const s = BigInt(ev.seq);
          return s > acc ? s : acc;
        }, lastSeq);

        await trx
          .insertInto('projection_cursor')
          .values({
            worker_name: WEBHOOKS_WORKER_NAME,
            workspace_id: ws.id,
            last_seq: maxSeq.toString(),
            updated_at: now,
          })
          .onConflict((oc) =>
            oc.columns(['worker_name', 'workspace_id']).doUpdateSet({
              last_seq: maxSeq.toString(),
              updated_at: now,
            }),
          )
          .execute();

        return events;
      });

      if (claimed.length === 0) continue;
      eventsScanned += claimed.length;

      const activeSubs = await this.db
        .selectFrom('webhook_subscription as sub')
        .innerJoin('integration_app as app', (join) =>
          join
            .onRef('app.id', '=', 'sub.integration_app_id')
            .onRef('app.workspace_id', '=', 'sub.workspace_id'),
        )
        .select([
          'sub.id as subscription_id',
          'sub.integration_app_id as integration_app_id',
          'sub.events as events',
          'app.bot_user_id as bot_user_id',
        ])
        .where('sub.workspace_id', '=', ws.id)
        .where('sub.is_active', '=', true)
        .where('app.is_active', '=', true)
        .execute();

      if (activeSubs.length === 0) continue;

      const parsedSubs = activeSubs.map((sub) => ({
        ...sub,
        eventSet: new Set(parseEvents(sub.events)),
      }));

      for (const ev of claimed) {
        const mapped = await this.mapOutboxEvent(ws.id, ev);
        if (!mapped) continue;

        const matchingSubs = parsedSubs.filter((sub) => sub.eventSet.has(mapped.eventType));
        if (matchingSubs.length === 0) continue;

        for (const sub of matchingSubs) {
          // Strict zero-leak Bot User ACL check before enqueueing any delivery
          const canRead = await this.permissionsService.can(
            ws.id,
            mapped.aclTargetBlockId,
            sub.bot_user_id,
            'read',
          );
          if (!canRead) continue;

          const deliveryId = createUuidV7();
          const envelope: Record<string, unknown> = {
            id: deliveryId,
            event: mapped.eventType,
            workspace_id: ws.id,
            entity_id: mapped.entityId,
            actor_id: ev.actor_id,
            timestamp:
              ev.created_at instanceof Date
                ? ev.created_at.toISOString()
                : new Date(ev.created_at).toISOString(),
            data: mapped.data,
          };

          const inserted = await this.db
            .insertInto('webhook_delivery')
            .values({
              id: deliveryId,
              workspace_id: ws.id,
              subscription_id: sub.subscription_id,
              integration_app_id: sub.integration_app_id,
              event_seq: String(ev.seq),
              event_type: mapped.eventType,
              entity_id: mapped.entityId,
              payload: JSON.stringify(envelope),
              status: 'pending',
              attempt_count: 0,
              max_attempts: this.maxAttempts,
              next_attempt_at: now,
              created_at: now,
              updated_at: now,
            })
            .onConflict((oc) => oc.columns(['subscription_id', 'event_seq']).doNothing())
            .returning('id')
            .executeTakeFirst();

          if (inserted) {
            deliveriesEnqueued += 1;
          }
        }
      }
    }

    return { eventsScanned, deliveriesEnqueued };
  }

  private async postSignedPayload(
    url: string,
    signingSecret: string,
    delivery: {
      id: string;
      subscription_id: string;
      event_type: WebhookEventType;
      payload: Record<string, unknown>;
    },
    now: Date,
  ): Promise<{
    status: number;
    ok: boolean;
    signature: string;
    responsePreview: string;
  }> {
    const rawBody = JSON.stringify(delivery.payload);
    const timestamp = String(Math.floor(now.getTime() / 1000));
    const signature = computeWebhookSignature(signingSecret, timestamp, rawBody);

    const headers: Record<string, string> = {
      'content-type': 'application/json; charset=utf-8',
      'user-agent': 'Yesson-Webhook/1.0',
      'x-yesson-timestamp': timestamp,
      'x-yesson-signature-256': signature,
      'x-yesson-event': delivery.event_type,
      'x-yesson-delivery-id': delivery.id,
      'x-yesson-subscription-id': delivery.subscription_id,
    };

    let currentUrl = url;
    for (let hop = 0; hop <= this.maxRedirects; hop += 1) {
      const { url: validated, addresses } = await validateExternalUrlWithAddresses(currentUrl, {
        ...(this.options.resolveDns ? { resolveDns: this.options.resolveDns } : {}),
        ...(this.options.egressPolicy ? { egressPolicy: this.options.egressPolicy } : {}),
      });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let response: Response;
      try {
        response = this.options.fetchImpl
          ? await this.options.fetchImpl(validated.toString(), {
              method: 'POST',
              redirect: 'manual',
              signal: controller.signal,
              headers,
              body: rawBody,
            })
          : await pinnedHttpFetch(validated, addresses, {
              method: 'POST',
              signal: controller.signal,
              timeoutMs: this.timeoutMs,
              headers,
              body: rawBody,
            });
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          throw new HttpError(
            504,
            'service_unavailable',
            `Webhook timed out after ${this.timeoutMs}ms`,
          );
        }
        throw new HttpError(
          502,
          'service_unavailable',
          `Webhook delivery failed: ${err instanceof Error ? err.message : 'network error'}`,
        );
      } finally {
        clearTimeout(timer);
      }

      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => undefined);
        const location = response.headers.get('location');
        if (!location) {
          throw new HttpError(
            502,
            'service_unavailable',
            'Webhook redirect missing Location header',
          );
        }
        if (hop === this.maxRedirects) {
          throw new HttpError(
            502,
            'service_unavailable',
            'Webhook exceeded maximum redirect limit',
          );
        }
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, validated);
        } catch {
          throw new HttpError(
            502,
            'service_unavailable',
            'Webhook redirect target is not a valid URL',
          );
        }
        currentUrl = nextUrl.toString();
        continue;
      }

      let responsePreview = '';
      try {
        if (response.body) {
          const reader = response.body.getReader();
          const decoder = new TextDecoder('utf-8', { fatal: false });
          let bytesRead = 0;
          const maxPreviewBytes = 4096;
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              const take = Math.min(value.byteLength, maxPreviewBytes - bytesRead);
              if (take > 0) {
                responsePreview += decoder.decode(value.subarray(0, take), { stream: true });
                bytesRead += take;
              }
              if (bytesRead >= maxPreviewBytes) {
                await reader.cancel().catch(() => undefined);
                break;
              }
            }
            responsePreview += decoder.decode();
          } finally {
            reader.releaseLock();
          }
          responsePreview = responsePreview.slice(0, 500);
        } else {
          responsePreview = (await response.text()).slice(0, 500);
        }
      } catch {
        responsePreview = '';
      }

      return {
        status: response.status,
        ok: response.ok,
        signature,
        responsePreview,
      };
    }

    throw new HttpError(502, 'service_unavailable', 'Webhook exceeded maximum redirect limit');
  }

  async deliverDueWebhooks(
    workspaceId?: string,
    now = new Date(),
    limit = 50,
  ): Promise<{
    attempted: number;
    succeeded: number;
    retrying: number;
    failed: number;
  }> {
    let attempted = 0;
    let succeeded = 0;
    let retrying = 0;
    let failed = 0;

    // Claim due deliveries safely with FOR UPDATE SKIP LOCKED
    const dueRows = await this.db.transaction().execute(async (trx) => {
      const wsFilter = workspaceId ? sql`AND d.workspace_id = ${workspaceId}::uuid` : sql``;

      const selected = await sql<{
        id: string;
        workspace_id: string;
        subscription_id: string;
        integration_app_id: string;
        event_type: WebhookEventType;
        payload: unknown;
        attempt_count: number;
        max_attempts: number;
        sub_url: string;
        sub_secret_encrypted: string;
        sub_is_active: boolean;
        app_is_active: boolean;
      }>`
        SELECT
          d.id,
          d.workspace_id,
          d.subscription_id,
          d.integration_app_id,
          d.event_type,
          d.payload,
          d.attempt_count,
          d.max_attempts,
          s.url AS sub_url,
          s.secret_encrypted AS sub_secret_encrypted,
          s.is_active AS sub_is_active,
          a.is_active AS app_is_active
        FROM webhook_delivery d
        INNER JOIN webhook_subscription s ON s.id = d.subscription_id
        INNER JOIN integration_app a ON a.id = d.integration_app_id
        WHERE d.status IN ('pending', 'retrying')
          AND d.next_attempt_at <= ${now}
          ${wsFilter}
        ORDER BY d.next_attempt_at ASC, d.created_at ASC
        LIMIT ${limit}
        FOR UPDATE OF d SKIP LOCKED
      `.execute(trx);

      const leaseUntil = new Date(now.getTime() + Math.max(this.timeoutMs + 5_000, 30_000));
      if (selected.rows.length > 0) {
        const claimedIds = selected.rows.map((r) => r.id);
        await trx
          .updateTable('webhook_delivery')
          .set({ next_attempt_at: leaseUntil, updated_at: now })
          .where('id', 'in', claimedIds)
          .execute();
      }

      return selected.rows;
    });

    for (const row of dueRows) {
      if (!row.sub_is_active || !row.app_is_active) {
        await this.db
          .updateTable('webhook_delivery')
          .set({
            status: 'failed',
            last_error: 'Integration or webhook subscription is paused',
            updated_at: now,
          })
          .where('id', '=', row.id)
          .execute();
        failed += 1;
        continue;
      }

      attempted += 1;
      const nextAttemptCount = row.attempt_count + 1;
      const started = performance.now();

      try {
        const signingSecret = decryptWebhookSecret(
          row.sub_secret_encrypted,
          this.authSecretOrKeyring,
        );
        const result = await this.postSignedPayload(
          row.sub_url,
          signingSecret,
          {
            id: row.id,
            subscription_id: row.subscription_id,
            event_type: row.event_type,
            payload: parseJsonRecord(row.payload),
          },
          now,
        );
        const durationMs = Math.max(0, Math.round(performance.now() - started));

        if (result.ok) {
          await this.db
            .updateTable('webhook_delivery')
            .set({
              status: 'succeeded',
              attempt_count: nextAttemptCount,
              last_http_status: result.status,
              last_error: null,
              last_response_preview: result.responsePreview,
              last_signature: result.signature,
              duration_ms: durationMs,
              delivered_at: now,
              updated_at: now,
            })
            .where('id', '=', row.id)
            .execute();
          succeeded += 1;
        } else if (isRetryableStatus(result.status) && nextAttemptCount < row.max_attempts) {
          const delayMs = this.retryBaseDelayMs * Math.pow(2, nextAttemptCount - 1);
          const nextAttemptAt = new Date(now.getTime() + delayMs);
          await this.db
            .updateTable('webhook_delivery')
            .set({
              status: 'retrying',
              attempt_count: nextAttemptCount,
              next_attempt_at: nextAttemptAt,
              last_http_status: result.status,
              last_error: `HTTP ${result.status}`,
              last_response_preview: result.responsePreview,
              last_signature: result.signature,
              duration_ms: durationMs,
              updated_at: now,
            })
            .where('id', '=', row.id)
            .execute();
          retrying += 1;
        } else {
          await this.db
            .updateTable('webhook_delivery')
            .set({
              status: 'failed',
              attempt_count: nextAttemptCount,
              last_http_status: result.status,
              last_error: `HTTP ${result.status}`,
              last_response_preview: result.responsePreview,
              last_signature: result.signature,
              duration_ms: durationMs,
              updated_at: now,
            })
            .where('id', '=', row.id)
            .execute();
          failed += 1;
        }
      } catch (err) {
        const durationMs = Math.max(0, Math.round(performance.now() - started));
        const errMsg = err instanceof Error ? err.message : 'Webhook delivery error';
        const ssrfBlocked = isSsrfError(err);

        if (!ssrfBlocked && nextAttemptCount < row.max_attempts) {
          const delayMs = this.retryBaseDelayMs * Math.pow(2, nextAttemptCount - 1);
          const nextAttemptAt = new Date(now.getTime() + delayMs);
          await this.db
            .updateTable('webhook_delivery')
            .set({
              status: 'retrying',
              attempt_count: nextAttemptCount,
              next_attempt_at: nextAttemptAt,
              last_http_status: null,
              last_error: errMsg,
              duration_ms: durationMs,
              updated_at: now,
            })
            .where('id', '=', row.id)
            .execute();
          retrying += 1;
        } else {
          await this.db
            .updateTable('webhook_delivery')
            .set({
              status: 'failed',
              attempt_count: nextAttemptCount,
              last_http_status: null,
              last_error: errMsg,
              duration_ms: durationMs,
              updated_at: now,
            })
            .where('id', '=', row.id)
            .execute();
          failed += 1;
        }
      }
    }

    return { attempted, succeeded, retrying, failed };
  }

  async runTick(workspaceId?: string, now = new Date()): Promise<ProcessWebhooksResponse> {
    const { eventsScanned, deliveriesEnqueued } = await this.processPendingEvents(workspaceId, now);
    const deliveryStats = await this.deliverDueWebhooks(workspaceId, now);
    return {
      events_scanned: eventsScanned,
      deliveries_enqueued: deliveriesEnqueued,
      deliveries_attempted: deliveryStats.attempted,
      deliveries_succeeded: deliveryStats.succeeded,
      deliveries_retrying: deliveryStats.retrying,
      deliveries_failed: deliveryStats.failed,
    };
  }
}

export class WebhookWorkerScheduler {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly worker: WebhookWorker,
    private readonly intervalMs = 2_000,
    private readonly onError?: (err: unknown) => void,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = true;
      void this.worker
        .runTick()
        .catch((err) => {
          this.onError?.(err);
        })
        .finally(() => {
          this.running = false;
        });
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
