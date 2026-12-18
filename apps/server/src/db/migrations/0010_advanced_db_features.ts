import { type Kysely, sql } from 'kysely';

/**
 * MS-06 Part 2 (P-M06-02): Sub-Items, Dependencies, Recurring Database Templates
 * & Customizable Row Page Layouts.
 *
 * Adds JSONB configuration columns on `collection` and recurring schedule columns
 * + due-schedule partial index on `collection_template`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE collection
      ADD COLUMN IF NOT EXISTS sub_items_config jsonb,
      ADD COLUMN IF NOT EXISTS dependencies_config jsonb,
      ADD COLUMN IF NOT EXISTS page_layout jsonb
  `.execute(db);

  await sql`
    ALTER TABLE collection_template
      ADD COLUMN IF NOT EXISTS recurrence jsonb,
      ADD COLUMN IF NOT EXISTS next_run_at timestamptz,
      ADD COLUMN IF NOT EXISTS last_run_at timestamptz
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_collection_template_recurring_due
    ON collection_template (next_run_at)
    WHERE next_run_at IS NOT NULL
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_collection_template_recurring_due`.execute(db);
  await sql`
    ALTER TABLE collection_template
      DROP COLUMN IF EXISTS last_run_at,
      DROP COLUMN IF EXISTS next_run_at,
      DROP COLUMN IF EXISTS recurrence
  `.execute(db);
  await sql`
    ALTER TABLE collection
      DROP COLUMN IF EXISTS page_layout,
      DROP COLUMN IF EXISTS dependencies_config,
      DROP COLUMN IF EXISTS sub_items_config
  `.execute(db);
}
