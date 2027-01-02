import { type Kysely, sql } from 'kysely';

/**
 * MS-23E (P-M23E-06):
 * - `workspace_translation_configs`: the translation service an administrator chose for a
 *   workspace. A missing row means translation was never set up and is off.
 *   `encrypted_api_key` holds keyring ciphertext, which carries its own key ID.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS workspace_translation_configs (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL UNIQUE REFERENCES workspace(id) ON DELETE CASCADE,
      enabled boolean NOT NULL DEFAULT false,
      provider_type text NOT NULL
        CHECK (provider_type IN ('libretranslate', 'openai_compatible', 'external_mcp')),
      endpoint_url text NOT NULL,
      model_name text,
      encrypted_api_key text,
      default_target_locale text NOT NULL DEFAULT 'vi-VN',
      updated_by uuid REFERENCES "user"(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS workspace_translation_configs`.execute(db);
}
