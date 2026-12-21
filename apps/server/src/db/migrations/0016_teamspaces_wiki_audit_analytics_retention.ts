import { type Kysely, sql } from 'kysely';

/**
 * MS-09 Part 2 (P-M09-02):
 * - `page_verification`: Wiki Verification on any page/database (owner, verified_at, optional expiry, inbox notification tracking).
 * - `audit_event`: Append-only immutable Audit Log table populated from `event_outbox` with DB-level UPDATE/DELETE immutability trigger.
 * - `page_view_daily` & `page_view_viewer_daily`: Privacy-respecting page view & daily-rotated HMAC unique viewer aggregation.
 * - `workspace_retention_policy`: Configurable Trash auto-purge / data retention policy (defaults to unlimited retention per R1).
 *
 * All 5 tables carry `workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE` per R2 & ISS-01.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // 1. page_verification — Wiki Verification metadata per page/database block
  await db.schema
    .createTable('page_verification')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('block_id', 'uuid', (col) =>
      col.notNull().references('block.id').onDelete('cascade'),
    )
    .addColumn('owner_id', 'uuid', (col) =>
      col.notNull().references('user.id').onDelete('cascade'),
    )
    .addColumn('verified_by', 'uuid', (col) => col.references('user.id').onDelete('set null'))
    .addColumn('verified_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('expires_at', 'timestamptz')
    .addColumn('preset', 'text', (col) =>
      col
        .notNull()
        .defaultTo('90_days')
        .check(sql`preset IN ('90_days', 'custom', 'indefinite')`),
    )
    .addColumn('expiry_notified_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_page_verification_ws_block
    ON page_verification (workspace_id, block_id)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_page_verification_due_expiry
    ON page_verification (expires_at ASC)
    WHERE expires_at IS NOT NULL AND expiry_notified_at IS NULL
  `.execute(db);

  // 2. audit_event — Append-only immutable Audit Log table
  await db.schema
    .createTable('audit_event')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('source_outbox_seq', 'bigint')
    .addColumn('event_type', 'text', (col) => col.notNull())
    .addColumn('category', 'text', (col) => col.notNull())
    .addColumn('actor_id', 'uuid')
    .addColumn('actor_email', 'text')
    .addColumn('target_type', 'text')
    .addColumn('target_id', 'text')
    .addColumn('ip_address', 'text')
    .addColumn('user_agent', 'text')
    .addColumn('summary', 'text', (col) => col.notNull())
    .addColumn('metadata', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('occurred_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_audit_event_ws_outbox_seq
    ON audit_event (workspace_id, source_outbox_seq)
    WHERE source_outbox_seq IS NOT NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_audit_event_ws_occurred
    ON audit_event (workspace_id, occurred_at DESC, id DESC)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_audit_event_ws_type
    ON audit_event (workspace_id, event_type, occurred_at DESC)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_audit_event_ws_actor
    ON audit_event (workspace_id, actor_id, occurred_at DESC)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_audit_event_ws_target
    ON audit_event (workspace_id, target_id, occurred_at DESC)
  `.execute(db);

  // DB-level append-only trigger: forbids all UPDATEs and all direct DELETEs while still allowing
  // PostgreSQL ON DELETE CASCADE when the parent workspace row itself is deleted.
  await sql`
    CREATE OR REPLACE FUNCTION yesson_audit_event_immutable()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'audit_event is append-only and cannot be modified';
      END IF;
      IF TG_OP = 'DELETE' THEN
        IF NOT EXISTS (SELECT 1 FROM workspace WHERE id = OLD.workspace_id) THEN
          RETURN OLD;
        END IF;
        RAISE EXCEPTION 'audit_event is append-only and cannot be deleted';
      END IF;
      RETURN NULL;
    END;
    $$
  `.execute(db);

  await sql`
    DROP TRIGGER IF EXISTS trg_audit_event_immutable ON audit_event
  `.execute(db);

  await sql`
    CREATE TRIGGER trg_audit_event_immutable
    BEFORE UPDATE OR DELETE ON audit_event
    FOR EACH ROW
    EXECUTE FUNCTION yesson_audit_event_immutable()
  `.execute(db);

  // 3. page_view_daily — Privacy-respecting daily page view aggregation
  await db.schema
    .createTable('page_view_daily')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('block_id', 'uuid', (col) =>
      col.notNull().references('block.id').onDelete('cascade'),
    )
    .addColumn('view_date', 'date', (col) => col.notNull())
    .addColumn('view_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('unique_viewer_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_page_view_daily_ws_block_date
    ON page_view_daily (workspace_id, block_id, view_date)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_page_view_daily_ws_date
    ON page_view_daily (workspace_id, view_date DESC)
  `.execute(db);

  // 4. page_view_viewer_daily — Daily-rotated HMAC viewer deduplication (zero PII)
  await db.schema
    .createTable('page_view_viewer_daily')
    .ifNotExists()
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('block_id', 'uuid', (col) =>
      col.notNull().references('block.id').onDelete('cascade'),
    )
    .addColumn('view_date', 'date', (col) => col.notNull())
    .addColumn('viewer_hash', 'text', (col) => col.notNull())
    .addPrimaryKeyConstraint('pk_page_view_viewer_daily', [
      'workspace_id',
      'block_id',
      'view_date',
      'viewer_hash',
    ])
    .execute();

  // 5. workspace_retention_policy — Configurable Trash auto-purge (defaults to unlimited per R1)
  await db.schema
    .createTable('workspace_retention_policy')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().unique().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('trash_retention_days', 'integer', (col) =>
      col.check(sql`trash_retention_days IS NULL OR trash_retention_days >= 1`),
    )
    .addColumn('auto_purge_enabled', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('last_purge_at', 'timestamptz')
    .addColumn('last_purge_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('updated_by', 'uuid')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('workspace_retention_policy').ifExists().execute();
  await db.schema.dropTable('page_view_viewer_daily').ifExists().execute();
  await db.schema.dropTable('page_view_daily').ifExists().execute();
  await sql`DROP TRIGGER IF EXISTS trg_audit_event_immutable ON audit_event`.execute(db);
  await sql`DROP FUNCTION IF EXISTS yesson_audit_event_immutable()`.execute(db);
  await db.schema.dropTable('audit_event').ifExists().execute();
  await db.schema.dropTable('page_verification').ifExists().execute();
}
