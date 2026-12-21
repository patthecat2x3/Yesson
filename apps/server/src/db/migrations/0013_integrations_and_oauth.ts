import { type Kysely, sql } from 'kysely';

/**
 * MS-08 Part 1 (P-M08-01): Integrations, Scoped API Tokens & OAuth 2.1 + PKCE.
 *
 * - Adds `is_bot` flag on `"user"` so every integration owns a dedicated Bot User
 *   excluded from implicit workspace/teamspace/public_link/legacy-open ACLs.
 * - Creates tenant-scoped (`workspace_id uuid NOT NULL`, ISS-01 compliant) tables:
 *   `integration_app`, `oauth_client`, `oauth_grant`, `oauth_auth_code`, `integration_token`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE "user"
      ADD COLUMN IF NOT EXISTS is_bot boolean NOT NULL DEFAULT false
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS integration_app (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      bot_user_id uuid NOT NULL UNIQUE REFERENCES "user"(id) ON DELETE RESTRICT,
      name text NOT NULL,
      description text NOT NULL DEFAULT '',
      icon_url text,
      kind text NOT NULL DEFAULT 'internal'
        CHECK (kind IN ('internal', 'public_oauth')),
      capabilities jsonb NOT NULL DEFAULT '{"read_content":true,"insert_content":true,"update_content":true,"read_comments":false,"insert_comments":false,"read_user_info":"none"}'::jsonb,
      is_active boolean NOT NULL DEFAULT true,
      created_by uuid REFERENCES "user"(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_integration_app_ws
    ON integration_app (workspace_id, created_at DESC)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_integration_app_bot_user
    ON integration_app (bot_user_id)
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS oauth_client (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      integration_app_id uuid NOT NULL UNIQUE REFERENCES integration_app(id) ON DELETE CASCADE,
      client_id text NOT NULL UNIQUE,
      client_secret_hash text NOT NULL,
      client_secret_prefix text NOT NULL,
      redirect_uris jsonb NOT NULL DEFAULT '[]'::jsonb,
      require_pkce boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_oauth_client_ws
    ON oauth_client (workspace_id)
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS oauth_grant (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      oauth_client_id uuid NOT NULL REFERENCES oauth_client(id) ON DELETE CASCADE,
      integration_app_id uuid NOT NULL REFERENCES integration_app(id) ON DELETE CASCADE,
      authorized_by_user_id uuid NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
      scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
      selected_page_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
      revoked_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_oauth_grant_ws_app
    ON oauth_grant (workspace_id, integration_app_id)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_oauth_grant_client
    ON oauth_grant (oauth_client_id)
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS oauth_auth_code (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      oauth_client_id uuid NOT NULL REFERENCES oauth_client(id) ON DELETE CASCADE,
      authorized_by_user_id uuid NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
      code_hash text NOT NULL UNIQUE,
      redirect_uri text NOT NULL,
      code_challenge text NOT NULL,
      code_challenge_method text NOT NULL DEFAULT 'S256'
        CHECK (code_challenge_method = 'S256'),
      scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
      selected_page_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
      expires_at timestamptz NOT NULL,
      consumed_at timestamptz,
      issued_grant_id uuid REFERENCES oauth_grant(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_oauth_auth_code_client
    ON oauth_auth_code (oauth_client_id, expires_at)
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS integration_token (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      integration_app_id uuid NOT NULL REFERENCES integration_app(id) ON DELETE CASCADE,
      oauth_grant_id uuid REFERENCES oauth_grant(id) ON DELETE CASCADE,
      token_type text NOT NULL
        CHECK (token_type IN ('internal_secret', 'oauth_access', 'oauth_refresh')),
      token_prefix text NOT NULL,
      token_hash text NOT NULL UNIQUE,
      scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
      expires_at timestamptz,
      revoked_at timestamptz,
      last_used_at timestamptz,
      created_by uuid REFERENCES "user"(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_integration_token_ws_app
    ON integration_token (workspace_id, integration_app_id, revoked_at)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_integration_token_grant
    ON integration_token (oauth_grant_id)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS integration_token`.execute(db);
  await sql`DROP TABLE IF EXISTS oauth_auth_code`.execute(db);
  await sql`DROP TABLE IF EXISTS oauth_grant`.execute(db);
  await sql`DROP TABLE IF EXISTS oauth_client`.execute(db);
  await sql`DROP TABLE IF EXISTS integration_app`.execute(db);
  await sql`ALTER TABLE "user" DROP COLUMN IF EXISTS is_bot`.execute(db);
}
