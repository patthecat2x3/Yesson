import { type Kysely, sql } from 'kysely';

/**
 * MS-18 Part 1 (P-M18-01): Enterprise Search Scale Indexes & Unaccented Text Search Configs.
 *
 * - Adds language-aware English stemmed + unaccented GIN FTS index on `block.title`
 *   (pairing with existing `idx_block_title_unaccent_fts`, `idx_block_projection_fts`,
 *   and `idx_block_projection_unaccent_fts`).
 * - Creates `yesson_simple_unaccent` and `yesson_english_unaccent` text search configurations
 *   for diacritic-preserving `ts_headline()` matched-term snippets.
 * - Adds partial B-Tree indexes on `block` supporting O(log N) keyset cursor pagination
 *   across `edited_desc`/`edited_asc`, `created_desc`/`created_asc`, and `block_types` facets.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`CREATE EXTENSION IF NOT EXISTS unaccent`.execute(db);
  await sql`CREATE EXTENSION IF NOT EXISTS pg_trgm`.execute(db);

  // Language-aware stemmed + diacritic-safe GIN index on block.title
  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_title_english_fts
    ON block USING GIN (to_tsvector('english', yesson_unaccent(coalesce(title, ''))))
    WHERE deleted_at IS NULL
  `.execute(db);

  // Keyset pagination & facet B-Tree indexes on block
  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_workspace_updated_id
    ON block (workspace_id, updated_at DESC, id DESC)
    WHERE deleted_at IS NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_workspace_created_id
    ON block (workspace_id, created_at DESC, id DESC)
    WHERE deleted_at IS NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_block_workspace_type_updated_id
    ON block (workspace_id, type, updated_at DESC, id DESC)
    WHERE deleted_at IS NULL
  `.execute(db);

  // Diacritic-aware text search configurations for ts_headline() snippet rendering
  // (preserves original accented characters while highlighting unaccented/stemmed matches)
  await sql`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_ts_config WHERE cfgname = 'yesson_simple_unaccent'
      ) THEN
        CREATE TEXT SEARCH CONFIGURATION public.yesson_simple_unaccent (COPY = pg_catalog.simple);
        ALTER TEXT SEARCH CONFIGURATION public.yesson_simple_unaccent
          ALTER MAPPING FOR hword, hword_part, word WITH public.unaccent, simple;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_ts_config WHERE cfgname = 'yesson_english_unaccent'
      ) THEN
        CREATE TEXT SEARCH CONFIGURATION public.yesson_english_unaccent (COPY = pg_catalog.english);
        ALTER TEXT SEARCH CONFIGURATION public.yesson_english_unaccent
          ALTER MAPPING FOR hword, hword_part, word WITH public.unaccent, english_stem;
      END IF;
    END
    $$
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TEXT SEARCH CONFIGURATION IF EXISTS public.yesson_english_unaccent`.execute(db);
  await sql`DROP TEXT SEARCH CONFIGURATION IF EXISTS public.yesson_simple_unaccent`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_block_workspace_type_updated_id`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_block_workspace_created_id`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_block_workspace_updated_id`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_block_title_english_fts`.execute(db);
}
