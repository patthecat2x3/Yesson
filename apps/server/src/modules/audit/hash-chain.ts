import crypto from 'node:crypto';

export const AUDIT_CHAIN_GENESIS_HASH = '0'.repeat(64);

export function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) {
    return 'null';
  }
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (value instanceof Date) {
    return JSON.stringify(value.toISOString());
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((k) => record[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(record[k])}`).join(',')}}`;
  }
  return JSON.stringify(String(value));
}

export function normalizeAuditMetadata(raw: unknown): Record<string, unknown> {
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

export function normalizeAuditTimestampIso(value: Date | string): string {
  const dt = value instanceof Date ? value : new Date(value);
  return dt.toISOString();
}

export interface AuditHashInput {
  id: string;
  workspace_id: string;
  chain_seq: string | number | bigint;
  prev_hash: string;
  source_outbox_seq: string | number | bigint | null;
  event_type: string;
  category: string;
  actor_id: string | null;
  actor_email: string | null;
  target_type: string | null;
  target_id: string | null;
  ip_address: string | null;
  user_agent: string | null;
  summary: string;
  metadata: unknown;
  occurred_at: Date | string;
}

/**
 * Computes the deterministic SHA-256 hash for a workspace audit event chained
 * to `prev_hash`. Any 1-bit change in any event field, metadata, chain order,
 * or predecessor link invalidates the digest.
 */
export function computeAuditEventHash(input: AuditHashInput): string {
  const canonicalPayload = canonicalizeJson({
    v: 1,
    workspace_id: input.workspace_id,
    chain_seq: String(input.chain_seq),
    prev_hash: input.prev_hash,
    id: input.id,
    source_outbox_seq: input.source_outbox_seq !== null ? String(input.source_outbox_seq) : null,
    event_type: input.event_type,
    category: input.category,
    actor_id: input.actor_id,
    actor_email: input.actor_email,
    target_type: input.target_type,
    target_id: input.target_id,
    ip_address: input.ip_address,
    user_agent: input.user_agent,
    summary: input.summary,
    metadata: normalizeAuditMetadata(input.metadata),
    occurred_at: normalizeAuditTimestampIso(input.occurred_at),
  });
  return crypto.createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');
}
