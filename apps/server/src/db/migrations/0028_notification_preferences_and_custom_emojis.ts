import { type Kysely, sql } from 'kysely';

/**
 * MS-23E (P-M23E-04):
 * - `user_notification_preferences`: per-user, per-workspace notification choices. A missing row
 *   means the defaults below.
 * - `workspace_custom_emojis`: the shared custom emoji registry. `media_url` points at a
 *   `blob_asset` of the same workspace.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS user_notification_preferences (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
      mentions boolean NOT NULL DEFAULT true,
      comments boolean NOT NULL DEFAULT true,
      reminders boolean NOT NULL DEFAULT true,
      page_updates boolean NOT NULL DEFAULT true,
      digest_cadence text NOT NULL DEFAULT 'instant'
        CHECK (digest_cadence IN ('instant', 'daily', 'weekly', 'off')),
      desktop_enabled boolean NOT NULL DEFAULT true,
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (workspace_id, user_id)
    )
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS workspace_custom_emojis (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      shortcode text NOT NULL,
      media_url text NOT NULL,
      created_by uuid REFERENCES "user"(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (workspace_id, shortcode)
    )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS workspace_custom_emojis`.execute(db);
  await sql`DROP TABLE IF EXISTS user_notification_preferences`.execute(db);
}
