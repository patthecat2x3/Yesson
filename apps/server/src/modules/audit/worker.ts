import {
  type AuditEventCategory,
  type AuditLogProcessResponse,
  createUuidV7,
  isUuidV7,
} from '@yesson/contracts';
import { type Kysely, type Transaction, sql } from 'kysely';
import type { Database } from '../../db/types.js';
import { AUDIT_CHAIN_GENESIS_HASH, computeAuditEventHash } from './hash-chain.js';

export const AUDIT_LOG_WORKER_NAME = 'audit_log';

function parsePayload(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function asString(val: unknown): string | null {
  return typeof val === 'string' && val.length > 0 ? val : null;
}

export interface ClassifiedAuditEvent {
  category: AuditEventCategory;
  targetType: string | null;
  targetId: string | null;
  summary: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export function classifyOutboxEvent(
  eventType: string,
  payload: Record<string, unknown>,
): ClassifiedAuditEvent {
  const ipAddress = asString(payload['ip_address']);
  const userAgent = asString(payload['user_agent']);

  // Auth & Logins (incl. brute-force failures, lockouts & rate limits)
  if (
    eventType === 'auth.login_succeeded' ||
    eventType === 'auth.login_failed' ||
    eventType === 'auth.account_locked' ||
    eventType === 'auth.mfa_failed' ||
    eventType === 'auth.mfa_locked' ||
    eventType === 'auth.rate_limited' ||
    eventType === 'sso.login_succeeded' ||
    eventType === 'sso.break_glass_login' ||
    eventType === 'domain.auto_joined'
  ) {
    const email = asString(payload['email']) ?? 'user';
    const targetId = asString(payload['user_id']) ?? asString(payload['provider_id']);
    const lockoutSec =
      typeof payload['lockout_seconds'] === 'number' ? ` (${payload['lockout_seconds']}s)` : '';
    const summaryMap: Record<string, string> = {
      'auth.login_succeeded': `Signed in with email (${email})`,
      'auth.login_failed': `Failed email sign-in attempt (${email})`,
      'auth.account_locked': `Account locked after repeated failed sign-ins (${email})${lockoutSec}`,
      'auth.mfa_failed': `Failed MFA verification attempt (${email})`,
      'auth.mfa_locked': `MFA verification locked after repeated failures (${email})${lockoutSec}`,
      'auth.rate_limited': `Auth rate limit exceeded (${email})`,
      'sso.login_succeeded': `Signed in via SSO (${asString(payload['protocol']) ?? 'sso'}) as ${email}`,
      'sso.break_glass_login': `Workspace Owner break-glass login (${email})`,
      'domain.auto_joined': `Auto-joined workspace via verified domain (${asString(payload['domain']) ?? email})`,
    };
    return {
      category: 'auth',
      targetType: 'user',
      targetId,
      summary: summaryMap[eventType] ?? eventType,
      ipAddress,
      userAgent,
    };
  }

  // Encryption key rotation & security operations
  if (eventType === 'security.keys_rotated') {
    const targetKid = asString(payload['target_kid']) ?? 'unknown';
    return {
      category: 'security',
      targetType: 'workspace',
      targetId: asString(payload['workspace_id']),
      summary: `Rotated encrypted workspace secrets to key "${targetKid}"`,
      ipAddress,
      userAgent,
    };
  }

  // SSO & SCIM
  if (eventType.startsWith('sso_provider.') || eventType.startsWith('scim')) {
    const targetId =
      asString(payload['provider_id']) ??
      asString(payload['token_id']) ??
      asString(payload['group_id']) ??
      asString(payload['user_id']);
    const targetType = eventType.startsWith('sso_provider.')
      ? 'sso_provider'
      : eventType.startsWith('scim_token.')
        ? 'scim_token'
        : eventType.includes('group')
          ? 'group'
          : 'user';
    return {
      category: 'sso_scim',
      targetType,
      targetId,
      summary: `${eventType}${asString(payload['name']) ? ` (${asString(payload['name'])})` : ''}`,
      ipAddress,
      userAgent,
    };
  }

  // Workspace security policy
  if (eventType.startsWith('workspace_security_policy.')) {
    return {
      category: 'security',
      targetType: 'workspace',
      targetId: asString(payload['workspace_id']),
      summary: 'Updated workspace security policy',
      ipAddress,
      userAgent,
    };
  }

  // External AI / MCP & REST Progressive Retrieval Audit Trail (ADR-0012 / MS-20)
  if (eventType.startsWith('retrieval.')) {
    const channel = asString(payload['channel']) ?? 'rest_api';
    const integrationName = asString(payload['integration_name']) ?? 'integration';
    const blockId = asString(payload['block_id']);
    const pageId = asString(payload['page_id']);
    const targetType = blockId ? 'block' : pageId ? 'page' : 'workspace';
    const targetId = blockId ?? pageId ?? asString(payload['workspace_id']);
    const summaryMap: Record<string, string> = {
      'retrieval.hybrid_search': `Retrieval hybrid_search via ${channel} (${integrationName}, ${String(payload['result_count'] ?? 0)} hit(s), ${String(payload['total_tokens_estimate'] ?? 0)} tok)`,
      'retrieval.get_outline': `Retrieval get_outline via ${channel} (${integrationName}, ${String(payload['heading_count'] ?? 0)} heading(s), ${String(payload['block_count'] ?? 0)} block(s))`,
      'retrieval.get_blocks_window': `Retrieval get_blocks_window via ${channel} (${integrationName}, ${String(payload['returned_block_count'] ?? 0)} block(s), ${String(payload['total_tokens_estimate'] ?? 0)} tok)`,
      'retrieval.query_knowledge_graph': `Retrieval query_knowledge_graph via ${channel} (${integrationName}, ${String(payload['node_count'] ?? 0)} node(s), ${String(payload['edge_count'] ?? 0)} edge(s))`,
      'retrieval.access_denied': `Denied retrieval ${asString(payload['tool_name']) ?? 'call'} via ${channel} (${integrationName}: ${asString(payload['reason']) ?? 'restricted_resource'})`,
    };
    return {
      category: 'security',
      targetType,
      targetId,
      summary: summaryMap[eventType] ?? eventType,
      ipAddress,
      userAgent,
    };
  }

  // RAG provider configuration & external embedding egress (ADR-0012 / MS-19)
  if (eventType.startsWith('rag.')) {
    const host = asString(payload['provider_host']) ?? asString(payload['embedding_host']);
    const model = asString(payload['embedding_model']);
    const summaryMap: Record<string, string> = {
      'rag.provider_config_updated': `Updated RAG provider config (${asString(payload['embedding_mode']) ?? 'disabled'})`,
      'rag.external_egress_enabled': `Enabled BYO external RAG egress${host ? ` (${host})` : ''}`,
      'rag.external_embedding_egress': `Sent ${String(payload['batch_size'] ?? 0)} chunk(s) to external embedding API${host ? ` (${host})` : ''}${model ? ` [${model}]` : ''}`,
      'rag.external_rerank_egress': `Sent ${String(payload['document_count'] ?? 0)} candidate(s) to external rerank API${host ? ` (${host})` : ''}`,
      'rag.backfill_started': `Started RAG embedding backfill (${String(payload['pages_total'] ?? 0)} page(s))`,
      'rag.backfill_paused': 'Paused RAG embedding backfill job',
      'rag.backfill_resumed': 'Resumed RAG embedding backfill job',
      'rag.backfill_cancelled': 'Cancelled RAG embedding backfill job',
      'rag.backfill_completed': `Completed RAG embedding backfill (${String(payload['chunks_embedded'] ?? 0)} chunk(s) embedded)`,
    };
    return {
      category: 'security',
      targetType: 'workspace',
      targetId: asString(payload['workspace_id']),
      summary: summaryMap[eventType] ?? eventType,
      ipAddress,
      userAgent,
    };
  }

  // Opt-in content translation: settings changes and text sent to the chosen service
  if (eventType.startsWith('translation.')) {
    const pageId = asString(payload['page_id']);
    const host = asString(payload['provider_host']) ?? 'unknown host';
    const summaryMap: Record<string, string> = {
      'translation.config_updated': `Updated translation settings (${payload['enabled'] === true ? 'on' : 'off'}, ${host})`,
      'translation.connection_tested': `Tested translation service (${host})`,
      'translation.content_sent': `Sent ${String(payload['character_count'] ?? 0)} character(s) to translation service (${host})`,
    };
    return {
      category: 'security',
      targetType: pageId ? 'page' : 'workspace',
      targetId: pageId ?? asString(payload['workspace_id']),
      summary: summaryMap[eventType] ?? eventType,
      ipAddress,
      userAgent,
    };
  }

  // Public publishing (public_link rules or public_page.* events)
  if (
    eventType.startsWith('public_page.') ||
    (eventType.startsWith('permission_rule.') && payload['subject_type'] === 'public_link') ||
    (eventType === 'share.general_access_updated' && payload['mode'] === 'anyone_with_link')
  ) {
    const blockId = asString(payload['block_id']) ?? asString(payload['page_id']);
    const slug = asString(payload['slug']);
    const summaryMap: Record<string, string> = {
      'public_page.published': `Published page to web (/public/${slug ?? 'unknown'})`,
      'public_page.updated': `Updated public page settings (/public/${slug ?? 'unknown'})`,
      'public_page.unpublished': `Unpublished page from web (/public/${slug ?? 'unknown'})`,
      'public_page.duplicated': `Duplicated public template (/public/${slug ?? 'unknown'})`,
    };
    return {
      category: 'publish',
      targetType: 'page',
      targetId: blockId,
      summary: summaryMap[eventType] ?? `Public sharing updated (${eventType})`,
      ipAddress,
      userAgent,
    };
  }

  // Permissions, sharing & workspace members
  if (
    eventType.startsWith('permission_rule.') ||
    eventType === 'block.restrict_access_updated' ||
    eventType.startsWith('share.') ||
    eventType.startsWith('guest_invite.') ||
    eventType.startsWith('workspace_member.')
  ) {
    const targetId =
      asString(payload['block_id']) ??
      asString(payload['invite_id']) ??
      asString(payload['user_id']) ??
      asString(payload['rule_id']);
    const targetType = payload['block_id']
      ? 'page'
      : payload['invite_id']
        ? 'guest_invite'
        : 'member';
    return {
      category: 'permissions',
      targetType,
      targetId,
      summary: `${eventType}${asString(payload['level']) ? ` -> ${asString(payload['level'])}` : ''}`,
      ipAddress,
      userAgent,
    };
  }

  // Teamspaces
  if (eventType.startsWith('teamspace')) {
    const targetId = asString(payload['teamspace_id']);
    const name = asString(payload['name']);
    return {
      category: 'teamspace',
      targetType: 'teamspace',
      targetId,
      summary: `${eventType}${name ? ` (${name})` : ''}`,
      ipAddress,
      userAgent,
    };
  }

  // Wiki verification
  if (eventType.startsWith('wiki.')) {
    const targetId = asString(payload['block_id']);
    const title = asString(payload['title']);
    return {
      category: 'wiki',
      targetType: 'page',
      targetId,
      summary: `${eventType}${title ? ` ("${title}")` : ''}`,
      ipAddress,
      userAgent,
    };
  }

  // Exports
  if (eventType.startsWith('export.')) {
    const targetId =
      asString(payload['collection_id']) ??
      asString(payload['block_id']) ??
      asString(payload['job_id']) ??
      asString(payload['workspace_id']);
    const format = asString(payload['format']);
    let summary = 'Exported workspace mirror';
    if (eventType === 'export.csv_completed') {
      summary = `Exported database CSV (${asString(payload['filename']) ?? 'export.csv'})`;
    } else if (eventType === 'export.pdf_completed') {
      summary = `Exported page PDF (${asString(payload['filename']) ?? 'page.pdf'})`;
    } else if (eventType === 'export.bulk_started') {
      summary = `Started bulk export (${format ?? 'markdown_csv'})`;
    } else if (eventType === 'export.bulk_completed') {
      summary = `Completed bulk export (${format ?? 'markdown_csv'}, ${asString(payload['filename']) ?? 'archive.zip'})`;
    }
    return {
      category: 'export',
      targetType: payload['collection_id']
        ? 'database'
        : payload['block_id']
          ? 'page'
          : 'workspace',
      targetId,
      summary,
      ipAddress,
      userAgent,
    };
  }

  // API tokens & integrations
  if (eventType.startsWith('integration') || eventType.startsWith('oauth_')) {
    const targetId =
      asString(payload['token_id']) ??
      asString(payload['integration_app_id']) ??
      asString(payload['grant_id']);
    const name = asString(payload['name']);
    return {
      category: 'api_token',
      targetType: eventType.includes('token') ? 'api_token' : 'integration',
      targetId,
      summary: `${eventType}${name ? ` (${name})` : ''}`,
      ipAddress,
      userAgent,
    };
  }

  // Data retention
  if (eventType.startsWith('retention')) {
    return {
      category: 'retention',
      targetType: 'workspace',
      targetId: asString(payload['workspace_id']),
      summary:
        eventType === 'retention.trash_purged'
          ? `Auto-purged ${String(payload['purged_blocks'] ?? 0)} trashed block(s)`
          : 'Updated workspace data retention policy',
      ipAddress,
      userAgent,
    };
  }

  // Content / blocks / databases / comments
  const targetId =
    asString(payload['block_id']) ??
    asString(payload['page_id']) ??
    asString(payload['collection_id']) ??
    asString(payload['thread_id']);
  return {
    category: 'content',
    targetType: payload['collection_id'] ? 'database' : 'block',
    targetId,
    summary: `${eventType}${asString(payload['title']) ? ` ("${asString(payload['title'])}")` : ''}`,
    ipAddress,
    userAgent,
  };
}

/**
 * Single-writer append-only Audit Log worker consuming `event_outbox` via
 * `projection_cursor` + `pg_advisory_xact_lock` per workspace.
 */
export class AuditLogWorker {
  constructor(private readonly db: Kysely<Database>) {}

  private async acquireWorkspaceLock(
    trx: Transaction<Database>,
    workspaceId: string,
  ): Promise<void> {
    const lockKey = `yesson:${AUDIT_LOG_WORKER_NAME}:${workspaceId}`;
    await sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`.execute(trx);
  }

  async processPendingEvents(workspaceId?: string): Promise<AuditLogProcessResponse> {
    const workspaces = workspaceId
      ? [{ id: workspaceId }]
      : await this.db.selectFrom('workspace').select(['id']).execute();

    let eventsProcessed = 0;
    let auditEventsCreated = 0;

    for (const ws of workspaces) {
      let hasMore = true;
      while (hasMore) {
        const batch = await this.db.transaction().execute(async (trx) => {
          await this.acquireWorkspaceLock(trx, ws.id);

          const cursorRow = await trx
            .selectFrom('projection_cursor')
            .select(['last_seq'])
            .where('worker_name', '=', AUDIT_LOG_WORKER_NAME)
            .where('workspace_id', '=', ws.id)
            .executeTakeFirst();

          const lastSeq = cursorRow ? BigInt(cursorRow.last_seq) : 0n;

          const events = await trx
            .selectFrom('event_outbox')
            .selectAll()
            .where('workspace_id', '=', ws.id)
            .where(sql<boolean>`seq > ${lastSeq.toString()}::bigint`)
            .orderBy('seq', 'asc')
            .limit(500)
            .execute();

          if (events.length === 0) {
            return { processed: 0, created: 0, fullBatch: false };
          }

          // Batch-resolve actor emails in a single query
          const actorIds = Array.from(
            new Set(
              events
                .map((ev) => ev.actor_id)
                .filter((id): id is string => typeof id === 'string' && isUuidV7(id)),
            ),
          );
          const emailByActorId = new Map<string, string>();
          if (actorIds.length > 0) {
            const users = await trx
              .selectFrom('user')
              .select(['id', 'email'])
              .where('id', 'in', actorIds)
              .execute();
            for (const u of users) {
              emailByActorId.set(u.id, u.email);
            }
          }

          const latestChainRow = await sql<{ chain_seq: string; event_hash: string }>`
            SELECT chain_seq, event_hash
            FROM audit_event
            WHERE workspace_id = ${ws.id}::uuid
            ORDER BY chain_seq DESC
            LIMIT 1
          `.execute(trx);

          let currentChainSeq = latestChainRow.rows[0]
            ? BigInt(latestChainRow.rows[0].chain_seq)
            : 0n;
          let currentPrevHash = latestChainRow.rows[0]?.event_hash ?? AUDIT_CHAIN_GENESIS_HASH;

          let maxSeq = lastSeq;
          let createdCount = 0;

          for (const ev of events) {
            const seqVal = BigInt(ev.seq);
            if (seqVal > maxSeq) maxSeq = seqVal;

            // Skip already-ingested outbox sequence numbers before advancing hash chain
            const existingRow = await sql<{ id: string }>`
              SELECT id
              FROM audit_event
              WHERE workspace_id = ${ws.id}::uuid
                AND source_outbox_seq = ${ev.seq}::bigint
              LIMIT 1
            `.execute(trx);
            if (existingRow.rows.length > 0) {
              continue;
            }

            const payload = parsePayload(ev.payload);
            const classified = classifyOutboxEvent(ev.event_type, payload);
            const actorId = ev.actor_id && isUuidV7(ev.actor_id) ? ev.actor_id : null;
            const actorEmail =
              (actorId ? emailByActorId.get(actorId) : undefined) ??
              asString(payload['email']) ??
              null;

            const eventId = createUuidV7();
            const nextChainSeq = currentChainSeq + 1n;
            const occurredAt = new Date(ev.created_at);
            const eventHash = computeAuditEventHash({
              id: eventId,
              workspace_id: ws.id,
              chain_seq: nextChainSeq,
              prev_hash: currentPrevHash,
              source_outbox_seq: ev.seq,
              event_type: ev.event_type,
              category: classified.category,
              actor_id: actorId,
              actor_email: actorEmail,
              target_type: classified.targetType,
              target_id: classified.targetId,
              ip_address: classified.ipAddress,
              user_agent: classified.userAgent,
              summary: classified.summary,
              metadata: payload,
              occurred_at: occurredAt,
            });

            const inserted = await sql<{ id: string }>`
              INSERT INTO audit_event (
                id,
                workspace_id,
                source_outbox_seq,
                chain_seq,
                prev_hash,
                event_hash,
                event_type,
                category,
                actor_id,
                actor_email,
                target_type,
                target_id,
                ip_address,
                user_agent,
                summary,
                metadata,
                occurred_at
              )
              VALUES (
                ${eventId}::uuid,
                ${ws.id}::uuid,
                ${ev.seq}::bigint,
                ${nextChainSeq.toString()}::bigint,
                ${currentPrevHash},
                ${eventHash},
                ${ev.event_type},
                ${classified.category},
                ${actorId}::uuid,
                ${actorEmail},
                ${classified.targetType},
                ${classified.targetId},
                ${classified.ipAddress},
                ${classified.userAgent},
                ${classified.summary},
                ${JSON.stringify(payload)}::jsonb,
                ${occurredAt}
              )
              ON CONFLICT (workspace_id, source_outbox_seq)
              WHERE source_outbox_seq IS NOT NULL
              DO NOTHING
              RETURNING id
            `.execute(trx);

            if (inserted.rows.length > 0) {
              currentChainSeq = nextChainSeq;
              currentPrevHash = eventHash;
              createdCount += 1;
            }
          }

          await trx
            .insertInto('projection_cursor')
            .values({
              worker_name: AUDIT_LOG_WORKER_NAME,
              workspace_id: ws.id,
              last_seq: maxSeq.toString(),
              updated_at: new Date(),
            })
            .onConflict((oc) =>
              oc.columns(['worker_name', 'workspace_id']).doUpdateSet({
                last_seq: maxSeq.toString(),
                updated_at: new Date(),
              }),
            )
            .execute();

          return {
            processed: events.length,
            created: createdCount,
            fullBatch: events.length === 500,
          };
        });

        eventsProcessed += batch.processed;
        auditEventsCreated += batch.created;
        hasMore = batch.fullBatch;
      }
    }

    return {
      events_processed: eventsProcessed,
      audit_events_created: auditEventsCreated,
    };
  }
}

export class AuditLogWorkerScheduler {
  private timer: NodeJS.Timeout | null = null;
  private inFlight = false;

  constructor(
    private readonly worker: AuditLogWorker,
    private readonly intervalMs = 5_000,
    private readonly onError?: (err: unknown) => void,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.inFlight) return;
      this.inFlight = true;
      this.worker
        .processPendingEvents()
        .catch((err) => this.onError?.(err))
        .finally(() => {
          this.inFlight = false;
        });
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
