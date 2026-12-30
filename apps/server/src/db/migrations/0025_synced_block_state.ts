import { type Kysely, sql } from 'kysely';

/**
 * MS-20A Part 7 (BUG-042): Persist synced-block `unsynced` state in PostgreSQL
 * (workspace-scoped per R2) instead of process-local memory so `unsync-all`
 * survives server restarts and multi-replica deployments.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS synced_block_state (
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      sync_group_id uuid NOT NULL,
      unsynced boolean NOT NULL DEFAULT false,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (workspace_id, sync_group_id)
    )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS synced_block_state`.execute(db);
}
