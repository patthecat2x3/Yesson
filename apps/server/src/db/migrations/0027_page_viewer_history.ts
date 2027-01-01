import { type Kysely, sql } from 'kysely';

/**
 * MS-23D (P-M23D-03): Opt-in per-page viewer history tables.
 * Preserves existing zero-PII daily HMAC analytics (`page_view_viewer_daily`) by default;
 * named viewer entries are only recorded when a user explicitly opts into "Allow".
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS page_viewer_history_pref (
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      block_id uuid NOT NULL REFERENCES block(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
      allow_view_history boolean NOT NULL DEFAULT false,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (workspace_id, block_id, user_id)
    )
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS page_view_history (
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      block_id uuid NOT NULL REFERENCES block(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
      last_viewed_at timestamptz NOT NULL DEFAULT now(),
      view_count integer NOT NULL DEFAULT 1,
      PRIMARY KEY (workspace_id, block_id, user_id)
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_page_view_history_recent
    ON page_view_history (workspace_id, block_id, last_viewed_at DESC)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_page_view_history_recent`.execute(db);
  await sql`DROP TABLE IF EXISTS page_view_history`.execute(db);
  await sql`DROP TABLE IF EXISTS page_viewer_history_pref`.execute(db);
}
