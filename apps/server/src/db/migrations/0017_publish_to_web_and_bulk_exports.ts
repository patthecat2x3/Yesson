import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // 1. published_page — Publish to Web configuration per root published page (SDD-04 §3)
  await sql`
    CREATE TABLE IF NOT EXISTS published_page (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      block_id uuid NOT NULL REFERENCES block(id) ON DELETE CASCADE,
      slug text NOT NULL,
      is_published boolean NOT NULL DEFAULT true,
      include_subpages boolean NOT NULL DEFAULT true,
      allow_editing boolean NOT NULL DEFAULT false,
      allow_comments boolean NOT NULL DEFAULT false,
      allow_duplicate_as_template boolean NOT NULL DEFAULT false,
      allow_search_indexing boolean NOT NULL DEFAULT false,
      expires_at timestamptz,
      header_config jsonb NOT NULL DEFAULT '{"show_icon":true,"show_breadcrumbs":true,"show_search":true}'::jsonb,
      published_by uuid REFERENCES "user"(id) ON DELETE SET NULL,
      published_at timestamptz NOT NULL DEFAULT now(),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_published_page_ws_block
      ON published_page (workspace_id, block_id)
  `.execute(db);

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_published_page_slug_lower
      ON published_page (lower(slug))
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_published_page_ws_active
      ON published_page (workspace_id, is_published, updated_at DESC)
  `.execute(db);

  // 2. export_job — Async Bulk Workspace / Subtree Exports (Markdown/CSV, HTML, PDF)
  await sql`
    CREATE TABLE IF NOT EXISTS export_job (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      scope text NOT NULL CHECK (scope IN ('workspace', 'page')),
      root_block_id uuid REFERENCES block(id) ON DELETE SET NULL,
      format text NOT NULL CHECK (format IN ('markdown_csv', 'html', 'pdf')),
      include_subpages boolean NOT NULL DEFAULT true,
      pdf_page_format text NOT NULL DEFAULT 'A4' CHECK (pdf_page_format IN ('A4', 'Letter')),
      status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
      progress_percent integer NOT NULL DEFAULT 0 CHECK (progress_percent >= 0 AND progress_percent <= 100),
      pages_exported integer NOT NULL DEFAULT 0,
      databases_exported integer NOT NULL DEFAULT 0,
      assets_bundled integer NOT NULL DEFAULT 0,
      archive_blob_id uuid REFERENCES blob_asset(id) ON DELETE SET NULL,
      archive_filename text,
      archive_byte_size bigint,
      error_message text,
      created_by uuid REFERENCES "user"(id) ON DELETE SET NULL,
      started_at timestamptz,
      completed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_export_job_ws_created
      ON export_job (workspace_id, created_at DESC)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_export_job_status_created
      ON export_job (status, created_at ASC)
      WHERE status IN ('queued', 'running')
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('export_job').ifExists().execute();
  await db.schema.dropTable('published_page').ifExists().execute();
}
