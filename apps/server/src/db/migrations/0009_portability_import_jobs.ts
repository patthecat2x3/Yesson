import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // 1. Resumable Import Job table (workspace-scoped per R2; never stores user Notion API tokens)
  await db.schema
    .createTable('import_job')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('source', 'text', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('pending'))
    .addColumn('phase', 'text', (col) => col.notNull().defaultTo('discover'))
    .addColumn('cursor_state', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('stats', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('parity_report', 'jsonb')
    .addColumn('error_message', 'text')
    .addColumn('created_by', 'uuid')
    .addColumn('started_at', 'timestamptz')
    .addColumn('completed_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex('idx_import_job_workspace_created')
    .ifNotExists()
    .on('import_job')
    .columns(['workspace_id', 'created_at'])
    .execute();

  // 2. Idempotent external -> Yesson ID mapping table (job_id, external_id, entity_type)
  await db.schema
    .createTable('import_id_map')
    .ifNotExists()
    .addColumn('job_id', 'uuid', (col) =>
      col.notNull().references('import_job.id').onDelete('cascade'),
    )
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('external_id', 'text', (col) => col.notNull())
    .addColumn('entity_type', 'text', (col) => col.notNull())
    .addColumn('yesson_id', 'uuid', (col) => col.notNull())
    .addColumn('metadata', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('pk_import_id_map', ['job_id', 'external_id', 'entity_type'])
    .execute();

  await db.schema
    .createIndex('idx_import_id_map_job_yesson')
    .ifNotExists()
    .on('import_id_map')
    .columns(['job_id', 'yesson_id'])
    .execute();

  await db.schema
    .createIndex('idx_import_id_map_workspace_external')
    .ifNotExists()
    .on('import_id_map')
    .columns(['workspace_id', 'external_id'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('import_id_map').ifExists().execute();
  await db.schema.dropTable('import_job').ifExists().execute();
}
