import { type Kysely, sql } from 'kysely';

/**
 * MS-03 Part 1 (P-M03-01): Database Schema Engine, Collection/View/Template/Relation
 * Tables, Atomic Unique ID Sequence Counter & 100k-Row Index Strategy (ADR-0007).
 *
 * Every table is strictly scoped by `workspace_id` (`R2`).
 * Row property values live in `block.properties` (`JSONB` keyed by stable `property_def.id`)
 * so renaming a property never rewrites rows.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // Track last_edited_by on block alongside created_by
  await sql`
    ALTER TABLE block
    ADD COLUMN IF NOT EXISTS updated_by uuid
  `.execute(db);

  // 1. collection — database container metadata linked 1:1 with a block(type='database')
  await db.schema
    .createTable('collection')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('block_id', 'uuid', (col) =>
      col.notNull().unique().references('block.id').onDelete('cascade'),
    )
    .addColumn('title', 'text', (col) => col.notNull().defaultTo(''))
    .addColumn('description', 'text', (col) => col.notNull().defaultTo(''))
    .addColumn('icon_cover', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('is_inline', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('is_locked', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('default_template_id', 'uuid')
    .addColumn('created_by', 'uuid')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex('idx_collection_workspace_block')
    .ifNotExists()
    .on('collection')
    .columns(['workspace_id', 'block_id'])
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_collection_workspace_updated
    ON collection (workspace_id, updated_at DESC)
  `.execute(db);

  // 2. property_def — stable property_id schema definitions per collection
  await db.schema
    .createTable('property_def')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('collection_id', 'uuid', (col) =>
      col.notNull().references('collection.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('type', 'text', (col) => col.notNull())
    .addColumn('config', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('sort_key', 'text', (col) => col.notNull())
    .addColumn('is_primary', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('is_visible', 'boolean', (col) => col.notNull().defaultTo(true))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_property_def_workspace_collection_sort
    ON property_def (workspace_id, collection_id, sort_key COLLATE "C", id)
  `.execute(db);

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_property_def_unique_name
    ON property_def (workspace_id, collection_id, name)
  `.execute(db);

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_property_def_unique_primary
    ON property_def (workspace_id, collection_id)
    WHERE is_primary = true
  `.execute(db);

  // 3. collection_view — Table, Board, List, Gallery, Calendar, Timeline, etc.
  await db.schema
    .createTable('collection_view')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('collection_id', 'uuid', (col) =>
      col.notNull().references('collection.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('type', 'text', (col) => col.notNull().defaultTo('table'))
    .addColumn('sort_key', 'text', (col) => col.notNull())
    .addColumn('filter', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('sorts', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn('group_by', 'jsonb')
    .addColumn('sub_group_by', 'jsonb')
    .addColumn('properties_config', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn('view_settings', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('default_template_id', 'uuid')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_collection_view_workspace_collection_sort
    ON collection_view (workspace_id, collection_id, sort_key COLLATE "C", id)
  `.execute(db);

  // 4. relation_edge — normalized directed relation graph (ADR-0007 100k-row strategy)
  await sql`
    CREATE TABLE IF NOT EXISTS relation_edge (
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      property_id uuid NOT NULL REFERENCES property_def(id) ON DELETE CASCADE,
      source_row_id uuid NOT NULL REFERENCES block(id) ON DELETE CASCADE,
      target_row_id uuid NOT NULL REFERENCES block(id) ON DELETE CASCADE,
      sort_key text NOT NULL DEFAULT 'a0',
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (workspace_id, property_id, source_row_id, target_row_id)
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_relation_edge_target_lookup
    ON relation_edge (workspace_id, property_id, target_row_id, source_row_id)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_relation_edge_source_lookup
    ON relation_edge (workspace_id, source_row_id, property_id)
  `.execute(db);

  // 5. collection_template — reusable row templates backed by real block + yjs_doc
  await db.schema
    .createTable('collection_template')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('collection_id', 'uuid', (col) =>
      col.notNull().references('collection.id').onDelete('cascade'),
    )
    .addColumn('block_id', 'uuid', (col) =>
      col.notNull().unique().references('block.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (col) => col.notNull().defaultTo('Untitled Template'))
    .addColumn('default_properties', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('is_default', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('sort_key', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_collection_template_workspace_collection_sort
    ON collection_template (workspace_id, collection_id, sort_key COLLATE "C", id)
  `.execute(db);

  // 6. unique_id_seq — atomic per-collection unique_id counter (lock-safe under concurrency)
  await sql`
    CREATE TABLE IF NOT EXISTS unique_id_seq (
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      collection_id uuid NOT NULL REFERENCES collection(id) ON DELETE CASCADE,
      property_id uuid NOT NULL REFERENCES property_def(id) ON DELETE CASCADE,
      next_value bigint NOT NULL DEFAULT 1 CHECK (next_value >= 1),
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (workspace_id, collection_id, property_id)
    )
  `.execute(db);

  // 7. ADR-0007 100k-row hot-path partial B-Tree indexes on block for database rows
  //    (complements idx_block_workspace_parent_deleted & idx_block_properties_gin from 0002)
  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_db_rows_sort
    ON block (workspace_id, parent_id, sort_key COLLATE "C", id ASC)
    WHERE type = 'row' AND deleted_at IS NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_db_rows_created
    ON block (workspace_id, parent_id, created_at DESC, id ASC)
    WHERE type = 'row' AND deleted_at IS NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_db_rows_updated
    ON block (workspace_id, parent_id, updated_at DESC, id ASC)
    WHERE type = 'row' AND deleted_at IS NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_db_rows_title
    ON block (workspace_id, parent_id, title COLLATE "C", id ASC)
    WHERE type = 'row' AND deleted_at IS NULL
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_block_db_rows_title`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_block_db_rows_updated`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_block_db_rows_created`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_block_db_rows_sort`.execute(db);
  await db.schema.dropTable('unique_id_seq').ifExists().execute();
  await db.schema.dropTable('collection_template').ifExists().execute();
  await db.schema.dropTable('relation_edge').ifExists().execute();
  await db.schema.dropTable('collection_view').ifExists().execute();
  await db.schema.dropTable('property_def').ifExists().execute();
  await db.schema.dropTable('collection').ifExists().execute();
  await sql`ALTER TABLE block DROP COLUMN IF EXISTS updated_by`.execute(db);
}
