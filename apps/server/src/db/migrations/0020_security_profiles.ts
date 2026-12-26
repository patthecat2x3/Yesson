import { type Kysely, sql } from 'kysely';

/**
 * Migration 0020 — 5-Tier Security Profile Preset & Control Overrides (MS-14 Part 2)
 *
 * Extends existing workspace-scoped `workspace_security_policy` (`workspace_id uuid NOT NULL`)
 * with optional `security_preset` and JSONB `control_overrides` so workspace admins can select
 * stricter presets or customize individual controls without introducing any unapproved global table
 * (`ISS-01` / `R2` compliant).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE workspace_security_policy
      ADD COLUMN IF NOT EXISTS security_preset text
        CHECK (security_preset IS NULL OR security_preset IN ('local_only', 'low', 'medium', 'high', 'extreme')),
      ADD COLUMN IF NOT EXISTS control_overrides jsonb NOT NULL DEFAULT '{}'::jsonb
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE workspace_security_policy
      DROP COLUMN IF EXISTS control_overrides,
      DROP COLUMN IF EXISTS security_preset
  `.execute(db);
}
