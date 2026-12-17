import { type Kysely, sql } from 'kysely';

/**
 * MS-02 Part 4 (P-M02-04):
 * - Workspace-scoped `teamspace` table (`open | closed | private` visibility, archive support).
 * - Full teamspace membership & role enforcement completes in MS-04 / MS-08.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('teamspace')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('icon', 'text', (col) => col.notNull().defaultTo('🏛️'))
    .addColumn('description', 'text', (col) => col.notNull().defaultTo(''))
    .addColumn('visibility', 'text', (col) =>
      col
        .notNull()
        .defaultTo('open')
        .check(sql`visibility in ('open', 'closed', 'private')`),
    )
    .addColumn('is_default', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('archived_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_teamspace_workspace_active
    ON teamspace (workspace_id, created_at)
    WHERE archived_at IS NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_teamspace_workspace_visibility
    ON teamspace (workspace_id, visibility)
    WHERE archived_at IS NULL
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('teamspace').ifExists().execute();
}
