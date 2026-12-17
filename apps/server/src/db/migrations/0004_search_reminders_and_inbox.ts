import { type Kysely, sql } from 'kysely';

/**
 * MS-02 Part 2 (P-M02-02):
 * - PostgreSQL `unaccent` + `pg_trgm` extensions & immutable wrapper for diacritic-aware,
 *   Unicode-safe FTS + trigram search across `block.title` and `block_projection.plain_text`.
 * - `block.created_by` column for Notion-parity "Created by" search filtering.
 * - Workspace-scoped `reminder` and `inbox_notification` tables (`R2`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`CREATE EXTENSION IF NOT EXISTS unaccent`.execute(db);
  await sql`CREATE EXTENSION IF NOT EXISTS pg_trgm`.execute(db);

  // Immutable wrapper around unaccent(regdictionary, text) so it can be indexed directly
  await sql`
    CREATE OR REPLACE FUNCTION yesson_unaccent(input text)
    RETURNS text
    LANGUAGE sql
    IMMUTABLE
    PARALLEL SAFE
    STRICT
    AS $$
      SELECT public.unaccent('public.unaccent', input)
    $$
  `.execute(db);

  // Add created_by to block for "Created by" filter
  await sql`
    ALTER TABLE block
    ADD COLUMN IF NOT EXISTS created_by uuid
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_workspace_created_by
    ON block (workspace_id, created_by)
    WHERE deleted_at IS NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_workspace_teamspace
    ON block (workspace_id, teamspace_id)
    WHERE deleted_at IS NULL
  `.execute(db);

  // Diacritic-aware FTS & pg_trgm indexes on block.title
  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_title_unaccent_fts
    ON block USING GIN (to_tsvector('simple', yesson_unaccent(coalesce(title, ''))))
    WHERE deleted_at IS NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_title_unaccent_trgm
    ON block USING GIN (lower(yesson_unaccent(coalesce(title, ''))) gin_trgm_ops)
    WHERE deleted_at IS NULL
  `.execute(db);

  // Diacritic-aware FTS & pg_trgm indexes on block_projection.plain_text
  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_projection_unaccent_fts
    ON block_projection USING GIN (to_tsvector('simple', yesson_unaccent(coalesce(plain_text, ''))))
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_projection_unaccent_trgm
    ON block_projection USING GIN (lower(yesson_unaccent(coalesce(plain_text, ''))) gin_trgm_ops)
  `.execute(db);

  // 1. reminder — scheduled user reminders attached to a page/block
  await db.schema
    .createTable('reminder')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'text', (col) => col.notNull())
    .addColumn('page_id', 'uuid', (col) =>
      col.notNull().references('block.id').onDelete('cascade'),
    )
    .addColumn('block_uuid', 'uuid')
    .addColumn('title', 'text', (col) => col.notNull().defaultTo(''))
    .addColumn('remind_at', 'timestamptz', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('scheduled'))
    .addColumn('delivered_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_reminder_due_scheduled
    ON reminder (remind_at ASC)
    WHERE status = 'scheduled'
  `.execute(db);

  await db.schema
    .createIndex('idx_reminder_workspace_user_remind_at')
    .ifNotExists()
    .on('reminder')
    .columns(['workspace_id', 'user_id', 'remind_at'])
    .execute();

  // 2. inbox_notification — user Inbox items (reminders, mentions, page updates)
  await db.schema
    .createTable('inbox_notification')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'text', (col) => col.notNull())
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('title', 'text', (col) => col.notNull())
    .addColumn('body', 'text', (col) => col.notNull().defaultTo(''))
    .addColumn('page_id', 'uuid', (col) => col.references('block.id').onDelete('set null'))
    .addColumn('block_uuid', 'uuid')
    .addColumn('actor_id', 'text')
    .addColumn('reminder_id', 'uuid', (col) => col.references('reminder.id').onDelete('set null'))
    .addColumn('is_read', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('is_archived', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('read_at', 'timestamptz')
    .addColumn('archived_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_inbox_notification_reminder_unique
    ON inbox_notification (workspace_id, reminder_id)
    WHERE reminder_id IS NOT NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_inbox_notification_workspace_user_state
    ON inbox_notification (workspace_id, user_id, is_archived, is_read, created_at DESC)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('inbox_notification').ifExists().execute();
  await db.schema.dropTable('reminder').ifExists().execute();
  await sql`DROP INDEX IF EXISTS idx_block_projection_unaccent_trgm`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_block_projection_unaccent_fts`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_block_title_unaccent_trgm`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_block_title_unaccent_fts`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_block_workspace_teamspace`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_block_workspace_created_by`.execute(db);
  await sql`ALTER TABLE block DROP COLUMN IF EXISTS created_by`.execute(db);
  await sql`DROP FUNCTION IF EXISTS yesson_unaccent(text)`.execute(db);
}
