import { type Kysely, sql } from 'kysely';

/**
 * MS-23C (P-M23C-05): Add optional human-readable `label` column to `page_snapshot`
 * for named manual checkpoints and automatic `"Before restore"` safety snapshots.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE page_snapshot
    ADD COLUMN IF NOT EXISTS label text
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE page_snapshot
    DROP COLUMN IF EXISTS label
  `.execute(db);
}
