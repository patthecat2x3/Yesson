import { type Kysely, sql } from 'kysely';
import { AUDIT_CHAIN_GENESIS_HASH, computeAuditEventHash } from '../../modules/audit/hash-chain.js';

interface ExistingAuditRow {
  id: string;
  workspace_id: string;
  source_outbox_seq: string | null;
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
 * Migration 0021 — Per-Workspace Audit Hash Chain & Encryption Key Metadata (MS-15 Part 1)
 *
 * NOTE: Migration `0020_security_profiles.ts` already occupied slot 0020 in MS-14 Part 2.
 *
 * 1. Adds `chain_seq`, `prev_hash`, and `event_hash` to workspace-scoped `audit_event`,
 *    deterministically backfilling any pre-existing rows per workspace while preserving the
 *    append-only immutability trigger (`trg_audit_event_immutable`).
 * 2. Adds non-sensitive encryption key-ID metadata columns (`*_kid`) to existing secret-bearing
 *    tables (`sso_provider`, `webhook_subscription`, `auth_totp_factor`) for zero-downtime
 *    key rotation auditing (`yesson security rotate-keys`).
 * 3. Introduces zero unapproved global tables (`ISS-01` / `R2` compliant).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // 1. Add audit hash-chain columns
  await sql`
    ALTER TABLE audit_event
      ADD COLUMN IF NOT EXISTS chain_seq bigint,
      ADD COLUMN IF NOT EXISTS prev_hash text,
      ADD COLUMN IF NOT EXISTS event_hash text
  `.execute(db);

  // Backfill any pre-existing audit_event rows deterministically per workspace
  const existing = await sql<ExistingAuditRow>`
    SELECT
      id,
      workspace_id,
      source_outbox_seq,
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
    FROM audit_event
    WHERE event_hash IS NULL OR prev_hash IS NULL OR chain_seq IS NULL
    ORDER BY workspace_id ASC, occurred_at ASC, id ASC
  `.execute(db);

  if (existing.rows.length > 0) {
    await sql`ALTER TABLE audit_event DISABLE TRIGGER trg_audit_event_immutable`.execute(db);
    try {
      const byWorkspace = new Map<string, ExistingAuditRow[]>();
      for (const row of existing.rows) {
        const list = byWorkspace.get(row.workspace_id) ?? [];
        list.push(row);
        byWorkspace.set(row.workspace_id, list);
      }

      for (const [workspaceId, rows] of byWorkspace.entries()) {
        const latestChained = await sql<{ chain_seq: string; event_hash: string }>`
          SELECT chain_seq, event_hash
          FROM audit_event
          WHERE workspace_id = ${workspaceId}::uuid
            AND chain_seq IS NOT NULL
            AND event_hash IS NOT NULL
          ORDER BY chain_seq DESC
          LIMIT 1
        `.execute(db);

        let seq = latestChained.rows[0] ? BigInt(latestChained.rows[0].chain_seq) : 0n;
        let prevHash = latestChained.rows[0]?.event_hash ?? AUDIT_CHAIN_GENESIS_HASH;

        for (const row of rows) {
          seq += 1n;
          const occurredAt = new Date(row.occurred_at);
          const eventHash = computeAuditEventHash({
            id: row.id,
            workspace_id: row.workspace_id,
            chain_seq: seq,
            prev_hash: prevHash,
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
            occurred_at: occurredAt,
          });

          await sql`
            UPDATE audit_event
            SET
              chain_seq = ${seq.toString()}::bigint,
              prev_hash = ${prevHash},
              event_hash = ${eventHash},
              occurred_at = ${occurredAt}
            WHERE id = ${row.id}::uuid
              AND workspace_id = ${workspaceId}::uuid
          `.execute(db);

          prevHash = eventHash;
        }
      }
    } finally {
      await sql`ALTER TABLE audit_event ENABLE TRIGGER trg_audit_event_immutable`.execute(db);
    }
  }

  await sql`
    ALTER TABLE audit_event
      ALTER COLUMN chain_seq SET NOT NULL,
      ALTER COLUMN prev_hash SET NOT NULL,
      ALTER COLUMN event_hash SET NOT NULL
  `.execute(db);

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_audit_event_ws_chain_seq
    ON audit_event (workspace_id, chain_seq)
  `.execute(db);

  // 2. Add key-ID metadata columns for zero-downtime secret rotation tracking
  await sql`
    ALTER TABLE sso_provider
      ADD COLUMN IF NOT EXISTS oidc_client_secret_kid text
  `.execute(db);

  await sql`
    ALTER TABLE webhook_subscription
      ADD COLUMN IF NOT EXISTS secret_kid text
  `.execute(db);

  await sql`
    ALTER TABLE auth_totp_factor
      ADD COLUMN IF NOT EXISTS secret_kid text
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE auth_totp_factor DROP COLUMN IF EXISTS secret_kid`.execute(db);
  await sql`ALTER TABLE webhook_subscription DROP COLUMN IF EXISTS secret_kid`.execute(db);
  await sql`ALTER TABLE sso_provider DROP COLUMN IF EXISTS oidc_client_secret_kid`.execute(db);
  await sql`DROP INDEX IF EXISTS uq_audit_event_ws_chain_seq`.execute(db);
  await sql`
    ALTER TABLE audit_event
      DROP COLUMN IF EXISTS event_hash,
      DROP COLUMN IF EXISTS prev_hash,
      DROP COLUMN IF EXISTS chain_seq
  `.execute(db);
}
