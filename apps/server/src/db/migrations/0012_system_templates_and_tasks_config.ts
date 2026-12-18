import { type Kysely, sql } from 'kysely';

/**
 * MS-06 Part 4 (P-M06-04): Built-In Starter System Templates & Home My Tasks.
 *
 * Adds JSONB `tasks_config` (assignee + status + due_date binding for Home's
 * My Tasks widget) and `wiki_config` (verification hook metadata for Wiki/Docs
 * templates) to `collection`, plus a partial index for fast workspace My Tasks
 * discovery.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE collection
      ADD COLUMN IF NOT EXISTS tasks_config jsonb,
      ADD COLUMN IF NOT EXISTS wiki_config jsonb
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_collection_tasks_enabled
    ON collection (workspace_id)
    WHERE ((tasks_config->>'enabled')::boolean IS TRUE)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_collection_tasks_enabled`.execute(db);
  await sql`
    ALTER TABLE collection
      DROP COLUMN IF EXISTS wiki_config,
      DROP COLUMN IF EXISTS tasks_config
  `.execute(db);
}
