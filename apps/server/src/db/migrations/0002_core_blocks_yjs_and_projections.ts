import { type Kysely, sql } from 'kysely';

/**
 * MS-01 Part 1 (P-M01-01): Core Block Data Model, Yjs Persistence,
 * Projections, Links, Page Snapshots, and Transactional Event Outbox.
 *
 * Every table is strictly scoped by `workspace_id` (`R2`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // Ensure workspace table exists (created in 0001)
  await db.schema
    .createTable('workspace')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('slug', 'text', (col) => col.notNull().unique())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  // 1. block — hierarchical pages, databases, rows, block references
  await db.schema
    .createTable('block')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('teamspace_id', 'uuid')
    .addColumn('parent_id', 'uuid', (col) => col.references('block.id').onDelete('cascade'))
    .addColumn('type', 'text', (col) => col.notNull().defaultTo('page'))
    .addColumn('title', 'text', (col) => col.notNull().defaultTo(''))
    .addColumn('icon_cover', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('page_settings', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('properties', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('sort_key', 'text', (col) => col.notNull())
    .addColumn('is_locked', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('restrict_access', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('archived_at', 'timestamptz')
    .addColumn('deleted_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex('idx_block_workspace_parent_deleted')
    .ifNotExists()
    .on('block')
    .columns(['workspace_id', 'parent_id', 'deleted_at'])
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_workspace_parent_sort
    ON block (workspace_id, parent_id, sort_key COLLATE "C", id)
    WHERE deleted_at IS NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_workspace_deleted
    ON block (workspace_id, deleted_at DESC)
    WHERE deleted_at IS NOT NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_properties_gin
    ON block USING GIN (properties jsonb_path_ops)
  `.execute(db);

  // 2. yjs_doc — authoritative compacted Yjs CRDT state per page/row block
  await db.schema
    .createTable('yjs_doc')
    .ifNotExists()
    .addColumn('block_id', 'uuid', (col) =>
      col.primaryKey().references('block.id').onDelete('cascade'),
    )
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('snapshot', 'bytea', (col) => col.notNull())
    .addColumn('state_vector_version', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex('idx_yjs_doc_workspace_updated')
    .ifNotExists()
    .on('yjs_doc')
    .columns(['workspace_id', 'updated_at'])
    .execute();

  // 3. yjs_update — append-only incremental Yjs updates compacted into yjs_doc
  await db.schema
    .createTable('yjs_update')
    .ifNotExists()
    .addColumn('id', 'bigserial', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('block_id', 'uuid', (col) =>
      col.notNull().references('block.id').onDelete('cascade'),
    )
    .addColumn('update_blob', 'bytea', (col) => col.notNull())
    .addColumn('compacted', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_yjs_update_workspace_block_uncompacted
    ON yjs_update (workspace_id, block_id, id)
    WHERE compacted = false
  `.execute(db);

  // 4. block_projection — derived searchable block text & FTS vector
  await sql`
    CREATE TABLE IF NOT EXISTS block_projection (
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      page_block_id uuid NOT NULL REFERENCES block(id) ON DELETE CASCADE,
      block_uuid uuid NOT NULL,
      block_type text NOT NULL,
      position integer NOT NULL DEFAULT 0,
      plain_text text NOT NULL DEFAULT '',
      fts_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(plain_text, ''))) STORED,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (workspace_id, page_block_id, block_uuid)
    )
  `.execute(db);

  await db.schema
    .createIndex('idx_block_projection_workspace_page')
    .ifNotExists()
    .on('block_projection')
    .columns(['workspace_id', 'page_block_id', 'position'])
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_projection_fts
    ON block_projection USING GIN (fts_vector)
  `.execute(db);

  // 5. link — derived outgoing links for Backlinks and Graph View
  await db.schema
    .createTable('link')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('source_block_id', 'uuid', (col) =>
      col.notNull().references('block.id').onDelete('cascade'),
    )
    .addColumn('source_inner_block_id', 'uuid')
    .addColumn('target_block_id', 'uuid', (col) => col.notNull())
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex('idx_link_workspace_source')
    .ifNotExists()
    .on('link')
    .columns(['workspace_id', 'source_block_id'])
    .execute();

  await db.schema
    .createIndex('idx_link_workspace_target')
    .ifNotExists()
    .on('link')
    .columns(['workspace_id', 'target_block_id'])
    .execute();

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_link_workspace_unique_edge
    ON link (
      workspace_id,
      source_block_id,
      COALESCE(source_inner_block_id, '00000000-0000-0000-0000-000000000000'::uuid),
      target_block_id,
      kind
    )
  `.execute(db);

  // 6. page_snapshot — periodic point-in-time Yjs version history snapshots
  await db.schema
    .createTable('page_snapshot')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('block_id', 'uuid', (col) =>
      col.notNull().references('block.id').onDelete('cascade'),
    )
    .addColumn('title', 'text', (col) => col.notNull().defaultTo(''))
    .addColumn('yjs_state', 'bytea', (col) => col.notNull())
    .addColumn('state_vector_version', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('actor_id', 'uuid')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_page_snapshot_workspace_block_created
    ON page_snapshot (workspace_id, block_id, created_at DESC)
  `.execute(db);

  // 7. event_outbox — transactional append-only domain event log
  await db.schema
    .createTable('event_outbox')
    .ifNotExists()
    .addColumn('seq', 'bigserial', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('event_type', 'text', (col) => col.notNull())
    .addColumn('actor_id', 'uuid')
    .addColumn('payload', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex('idx_event_outbox_workspace_seq')
    .ifNotExists()
    .on('event_outbox')
    .columns(['workspace_id', 'seq'])
    .execute();

  await db.schema
    .createIndex('idx_event_outbox_type_seq')
    .ifNotExists()
    .on('event_outbox')
    .columns(['event_type', 'seq'])
    .execute();

  // 8. projection_cursor — workspace-scoped consumer cursor for single-writer workers
  await sql`
    CREATE TABLE IF NOT EXISTS projection_cursor (
      worker_name text NOT NULL,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      last_seq bigint NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (worker_name, workspace_id)
    )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('projection_cursor').ifExists().execute();
  await db.schema.dropTable('event_outbox').ifExists().execute();
  await db.schema.dropTable('page_snapshot').ifExists().execute();
  await db.schema.dropTable('link').ifExists().execute();
  await db.schema.dropTable('block_projection').ifExists().execute();
  await db.schema.dropTable('yjs_update').ifExists().execute();
  await db.schema.dropTable('yjs_doc').ifExists().execute();
  await db.schema.dropTable('block').ifExists().execute();
}
