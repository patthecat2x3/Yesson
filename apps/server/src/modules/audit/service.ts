import {
  type AuditChainVerificationResponse,
  type AuditEvent,
  type AuditEventCategory,
  type AuditLogListResponse,
  type AuditLogQuery,
  AuditEventCategorySchema,
} from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import type { AuditEventRow, Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { AUDIT_CHAIN_GENESIS_HASH, computeAuditEventHash } from './hash-chain.js';

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function parseMetadata(raw: unknown): Record<string, unknown> {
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

function serializeAuditEvent(row: AuditEventRow): AuditEvent {
  const catParsed = AuditEventCategorySchema.safeParse(row.category);
  const category: AuditEventCategory = catParsed.success ? catParsed.data : 'content';
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    source_outbox_seq: row.source_outbox_seq !== null ? String(row.source_outbox_seq) : null,
    chain_seq: String(row.chain_seq),
    prev_hash: row.prev_hash,
    event_hash: row.event_hash,
    event_type: row.event_type,
    category,
    actor_id: row.actor_id,
    actor_email: row.actor_email,
    target_type: row.target_type,
    target_id: row.target_id,
    ip_address: row.ip_address,
    user_agent: row.user_agent,
    summary: row.summary,
    metadata: parseMetadata(row.metadata),
    occurred_at: toIso(row.occurred_at),
    created_at: toIso(row.created_at),
  };
}

function encodeCursor(occurredAtIso: string, id: string): string {
  return Buffer.from(JSON.stringify({ occurred_at: occurredAtIso, id }), 'utf8').toString(
    'base64url',
  );
}

function decodeCursor(cursor: string): { occurredAt: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      occurred_at?: unknown;
      id?: unknown;
    };
    if (typeof parsed.occurred_at !== 'string' || typeof parsed.id !== 'string') {
      throw new Error('malformed');
    }
    const dt = new Date(parsed.occurred_at);
    if (Number.isNaN(dt.getTime())) {
      throw new Error('invalid date');
    }
    return { occurredAt: dt, id: parsed.id };
  } catch {
    throw new HttpError(400, 'validation_error', 'Invalid audit log pagination cursor');
  }
}

/**
 * Neutralizes spreadsheet formula injection (CSV Injection / DDE) and escapes
 * fields per RFC-4180.
 */
export function escapeAuditCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function formatAuditEventsCsv(events: readonly AuditEvent[]): string {
  const header = [
    'id',
    'occurred_at',
    'category',
    'event_type',
    'actor_id',
    'actor_email',
    'target_type',
    'target_id',
    'ip_address',
    'summary',
    'metadata',
  ].join(',');

  const lines = events.map((ev) =>
    [
      ev.id,
      ev.occurred_at,
      ev.category,
      ev.event_type,
      ev.actor_id ?? '',
      ev.actor_email ?? '',
      ev.target_type ?? '',
      ev.target_id ?? '',
      ev.ip_address ?? '',
      ev.summary,
      JSON.stringify(ev.metadata),
    ]
      .map(escapeAuditCsvCell)
      .join(','),
  );

  return [header, ...lines].join('\r\n');
}

export class AuditLogService {
  constructor(private readonly db: Kysely<Database>) {}

  private buildFilteredQuery(workspaceId: string, query: Omit<AuditLogQuery, 'cursor' | 'limit'>) {
    let q = this.db.selectFrom('audit_event').where('workspace_id', '=', workspaceId);

    if (query.actor_id) {
      q = q.where('actor_id', '=', query.actor_id);
    }
    if (query.event_type) {
      q = q.where('event_type', '=', query.event_type);
    }
    if (query.category) {
      q = q.where('category', '=', query.category);
    }
    if (query.target_id) {
      q = q.where('target_id', '=', query.target_id);
    }
    if (query.date_from) {
      q = q.where('occurred_at', '>=', new Date(query.date_from));
    }
    if (query.date_to) {
      q = q.where('occurred_at', '<=', new Date(query.date_to));
    }
    if (query.search) {
      const pattern = `%${query.search}%`;
      q = q.where((eb) =>
        eb.or([
          eb('summary', 'ilike', pattern),
          eb('event_type', 'ilike', pattern),
          eb('actor_email', 'ilike', pattern),
          eb('target_id', 'ilike', pattern),
        ]),
      );
    }

    return q;
  }

  async queryAuditEvents(workspaceId: string, query: AuditLogQuery): Promise<AuditLogListResponse> {
    const limit = query.limit ?? 50;

    const base = this.buildFilteredQuery(workspaceId, query);
    const countRow = await base
      .select((eb) => eb.fn.count<string>('id').as('cnt'))
      .executeTakeFirst();
    const totalCount = Number(countRow?.cnt ?? 0);

    let pageQuery = this.buildFilteredQuery(workspaceId, query).selectAll();

    if (query.cursor) {
      const decoded = decodeCursor(query.cursor);
      pageQuery = pageQuery.where(
        sql<boolean>`(occurred_at, id) < (${decoded.occurredAt}, ${decoded.id}::uuid)`,
      );
    }

    const rows = await pageQuery
      .orderBy('occurred_at', 'desc')
      .orderBy('id', 'desc')
      .limit(limit + 1)
      .execute();

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const results = sliced.map(serializeAuditEvent);
    const last = results[results.length - 1];
    const nextCursor = hasMore && last ? encodeCursor(last.occurred_at, last.id) : null;

    return {
      object: 'list',
      results,
      next_cursor: nextCursor,
      has_more: hasMore,
      total_count: totalCount,
    };
  }

  async exportAuditEvents(
    workspaceId: string,
    query: Omit<AuditLogQuery, 'cursor' | 'limit'>,
    format: 'csv' | 'json',
  ): Promise<{ contentType: string; filename: string; body: string }> {
    const rows = await this.buildFilteredQuery(workspaceId, query)
      .selectAll()
      .orderBy('occurred_at', 'desc')
      .orderBy('id', 'desc')
      .limit(10_000)
      .execute();

    const events = rows.map(serializeAuditEvent);
    const stamp = new Date().toISOString().slice(0, 10);

    if (format === 'csv') {
      return {
        contentType: 'text/csv; charset=utf-8',
        filename: `yesson-audit-log-${stamp}.csv`,
        body: formatAuditEventsCsv(events),
      };
    }

    return {
      contentType: 'application/json; charset=utf-8',
      filename: `yesson-audit-log-${stamp}.json`,
      body: JSON.stringify(
        {
          workspace_id: workspaceId,
          exported_at: new Date().toISOString(),
          count: events.length,
          events,
        },
        null,
        2,
      ),
    };
  }

  /**
   * Verifies the complete per-workspace SHA-256 hash chain across `audit_event`.
   * Streams in batches of 1,000 rows ordered by `(chain_seq ASC, id ASC)` and
   * detects any 1-bit tampering, broken predecessor hash link, or missing/reordered row.
   */
  async verifyAuditChain(workspaceId: string): Promise<AuditChainVerificationResponse> {
    const countRow = await this.db
      .selectFrom('audit_event')
      .select((eb) => eb.fn.count<string>('id').as('cnt'))
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();
    const totalEvents = Number(countRow?.cnt ?? 0);

    let verifiedEvents = 0;
    let expectedSeq = 1n;
    let expectedPrevHash = AUDIT_CHAIN_GENESIS_HASH;
    let headHash: string | null = null;
    let headChainSeq: string | null = null;
    let cursorSeq: string | null = null;
    let cursorId: string | null = null;

    const batchSize = 1_000;

    while (true) {
      let query = this.db
        .selectFrom('audit_event')
        .selectAll()
        .where('workspace_id', '=', workspaceId);

      if (cursorSeq !== null && cursorId !== null) {
        query = query.where(
          sql<boolean>`(chain_seq, id) > (${cursorSeq}::bigint, ${cursorId}::uuid)`,
        );
      }

      const rows = await query
        .orderBy('chain_seq', 'asc')
        .orderBy('id', 'asc')
        .limit(batchSize)
        .execute();

      if (rows.length === 0) {
        break;
      }

      for (const row of rows) {
        const rowSeq = BigInt(row.chain_seq);
        if (rowSeq !== expectedSeq) {
          return {
            workspace_id: workspaceId,
            valid: false,
            total_events: totalEvents,
            verified_events: verifiedEvents,
            genesis_hash: AUDIT_CHAIN_GENESIS_HASH,
            head_hash: headHash,
            head_chain_seq: headChainSeq,
            first_corrupted_event_id: row.id,
            first_corrupted_chain_seq: String(row.chain_seq),
            failure_reason: `chain_seq_gap: expected ${expectedSeq.toString()}, found ${rowSeq.toString()}`,
            verified_at: new Date().toISOString(),
          };
        }

        if (row.prev_hash !== expectedPrevHash) {
          return {
            workspace_id: workspaceId,
            valid: false,
            total_events: totalEvents,
            verified_events: verifiedEvents,
            genesis_hash: AUDIT_CHAIN_GENESIS_HASH,
            head_hash: headHash,
            head_chain_seq: headChainSeq,
            first_corrupted_event_id: row.id,
            first_corrupted_chain_seq: String(row.chain_seq),
            failure_reason: 'prev_hash_mismatch',
            verified_at: new Date().toISOString(),
          };
        }

        const expectedHash = computeAuditEventHash({
          id: row.id,
          workspace_id: row.workspace_id,
          chain_seq: row.chain_seq,
          prev_hash: row.prev_hash,
          source_outbox_seq: row.source_outbox_seq,
          event_type: row.event_type,
          category: row.category,
          actor_id: row.actor_id,
          actor_email: row.actor_email,
          target_type: row.target_type,
          target_id: row.target_id,
          ip_address: row.ip_address,
          user_agent: row.user_agent,
          summary: row.summary,
          metadata: row.metadata,
          occurred_at: row.occurred_at,
        });

        if (row.event_hash !== expectedHash) {
          return {
            workspace_id: workspaceId,
            valid: false,
            total_events: totalEvents,
            verified_events: verifiedEvents,
            genesis_hash: AUDIT_CHAIN_GENESIS_HASH,
            head_hash: headHash,
            head_chain_seq: headChainSeq,
            first_corrupted_event_id: row.id,
            first_corrupted_chain_seq: String(row.chain_seq),
            failure_reason: 'event_hash_mismatch',
            verified_at: new Date().toISOString(),
          };
        }

        verifiedEvents += 1;
        headHash = row.event_hash;
        headChainSeq = String(row.chain_seq);
        expectedPrevHash = row.event_hash;
        expectedSeq += 1n;
      }

      const lastRow = rows[rows.length - 1]!;
      cursorSeq = String(lastRow.chain_seq);
      cursorId = lastRow.id;

      if (rows.length < batchSize) {
        break;
      }
    }

    return {
      workspace_id: workspaceId,
      valid: true,
      total_events: totalEvents,
      verified_events: verifiedEvents,
      genesis_hash: AUDIT_CHAIN_GENESIS_HASH,
      head_hash: headHash,
      head_chain_seq: headChainSeq,
      first_corrupted_event_id: null,
      first_corrupted_chain_seq: null,
      failure_reason: null,
      verified_at: new Date().toISOString(),
    };
  }
}
