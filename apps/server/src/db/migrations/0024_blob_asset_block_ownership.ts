import { type Kysely, sql } from 'kysely';

/**
 * MS-20A Part 2 (BUG-034): Persist optional owning `block_id` on `blob_asset`
 * so `GET /internal/blobs/:id` can enforce strict block-to-blob ownership & ACLs
 * without relying on unverified `?block_id=` query parameters.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE blob_asset
    ADD COLUMN IF NOT EXISTS block_id uuid REFERENCES block(id) ON DELETE SET NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_blob_asset_workspace_block_id
    ON blob_asset (workspace_id, block_id)
    WHERE block_id IS NOT NULL
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_blob_asset_workspace_block_id`.execute(db);
  await sql`ALTER TABLE blob_asset DROP COLUMN IF EXISTS block_id`.execute(db);
}
