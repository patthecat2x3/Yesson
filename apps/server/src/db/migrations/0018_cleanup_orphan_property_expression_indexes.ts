import { type Kysely, sql } from 'kysely';

/**
 * PERF-001: Drop historical orphan `idx_block_prop_*` expression indexes on `public.block`
 * left behind by prior property deletes, property retypes, collection deletes, or workspace
 * cascades before index lifecycle teardown was wired.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    DO $$
    DECLARE
      idx RECORD;
    BEGIN
      FOR idx IN
        SELECT i.indexname
        FROM pg_indexes i
        WHERE i.schemaname = 'public'
          AND i.tablename = 'block'
          AND i.indexname LIKE 'idx_block_prop_%'
          AND NOT EXISTS (
            SELECT 1
            FROM property_def p
            INNER JOIN collection c ON c.id = p.collection_id
            INNER JOIN block b ON b.id = c.block_id
            WHERE 'idx_block_prop_' || replace(lower(p.id::text), '-', '') = i.indexname
              AND p.type IN ('number', 'date', 'status')
              AND b.deleted_at IS NULL
          )
      LOOP
        IF idx.indexname ~ '^idx_block_prop_[0-9a-f]{32}$' THEN
          EXECUTE format('DROP INDEX IF EXISTS %I', idx.indexname);
        END IF;
      END LOOP;
    END $$;
  `.execute(db);
}

export async function down(): Promise<void> {
  // No-op: dropped indexes were orphans with no active property_def backing them.
}
