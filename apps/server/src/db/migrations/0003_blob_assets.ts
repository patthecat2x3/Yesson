import { type Kysely, sql } from 'kysely';

/**
 * MS-01 Part 4 (P-M01-04): Content-addressed `blob_asset` ownership table
 * strictly scoped by `workspace_id` (`R2`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('blob_asset')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('sha256', 'varchar(64)', (col) => col.notNull())
    .addColumn('storage_key', 'text', (col) => col.notNull())
    .addColumn('original_filename', 'text', (col) => col.notNull())
    .addColumn('mime_type', 'text', (col) => col.notNull())
    .addColumn('byte_size', 'bigint', (col) => col.notNull())
    .addColumn('created_by', 'uuid')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex('idx_blob_asset_workspace_sha256')
    .ifNotExists()
    .on('blob_asset')
    .columns(['workspace_id', 'sha256'])
    .execute();

  await db.schema
    .createIndex('idx_blob_asset_sha256')
    .ifNotExists()
    .on('blob_asset')
    .columns(['sha256'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('blob_asset').ifExists().execute();
}
