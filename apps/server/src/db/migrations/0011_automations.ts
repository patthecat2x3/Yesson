import { type Kysely, sql } from 'kysely';

/**
 * MS-06 Part 3 (P-M06-03): Database Automations Engine & Run Logs.
 *
 * Workspace-scoped `automation_rule` (unlimited per R1) and `automation_run_log`
 * with loop-guard chain depth & visited (rule_id, block_id) tracking.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS automation_rule (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      collection_id uuid NOT NULL REFERENCES collection(id) ON DELETE CASCADE,
      name text NOT NULL,
      description text NOT NULL DEFAULT '',
      enabled boolean NOT NULL DEFAULT true,
      trigger jsonb NOT NULL,
      actions jsonb NOT NULL DEFAULT '[]'::jsonb,
      created_by uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_automation_rule_workspace_collection_enabled
    ON automation_rule (workspace_id, collection_id, enabled)
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS automation_run_log (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      rule_id uuid REFERENCES automation_rule(id) ON DELETE SET NULL,
      collection_id uuid NOT NULL REFERENCES collection(id) ON DELETE CASCADE,
      trigger_event_seq bigint,
      trigger_block_id uuid,
      source text NOT NULL DEFAULT 'rule',
      status text NOT NULL DEFAULT 'running',
      chain_depth integer NOT NULL DEFAULT 0,
      visited_pairs jsonb NOT NULL DEFAULT '[]'::jsonb,
      steps jsonb NOT NULL DEFAULT '[]'::jsonb,
      error_message text,
      actor_id uuid,
      started_at timestamptz NOT NULL DEFAULT now(),
      completed_at timestamptz
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_automation_run_log_workspace_collection_started
    ON automation_run_log (workspace_id, collection_id, started_at DESC)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_automation_run_log_workspace_rule_started
    ON automation_run_log (workspace_id, rule_id, started_at DESC)
    WHERE rule_id IS NOT NULL
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_automation_run_log_workspace_rule_started`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_automation_run_log_workspace_collection_started`.execute(db);
  await sql`DROP TABLE IF EXISTS automation_run_log`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_automation_rule_workspace_collection_enabled`.execute(db);
  await sql`DROP TABLE IF EXISTS automation_rule`.execute(db);
}
