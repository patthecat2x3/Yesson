import { type Kysely, sql } from 'kysely';

/**
 * Migration 0015 — SAML/OIDC SSO, SCIM 2.0 Provisioning, Domain Controls & Security Policies (MS-09 Part 1)
 *
 * R2 Compliance:
 * - Every tenant-owned table has a `workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE`
 *   column (enforced by `iss-01.workspace-id-schema-audit.test.ts`).
 * - UUIDv7 primary keys across all new tables.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // 1. Extend workspace_member with SCIM / suspension lifecycle fields
  await sql`
    ALTER TABLE workspace_member
      ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'suspended')),
      ADD COLUMN IF NOT EXISTS external_id text,
      ADD COLUMN IF NOT EXISTS scim_managed boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS suspended_at timestamptz
  `.execute(db);

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_workspace_member_ws_external_id
      ON workspace_member (workspace_id, external_id)
      WHERE external_id IS NOT NULL
  `.execute(db);

  // 2. Extend workspace_group with SCIM metadata
  await sql`
    ALTER TABLE workspace_group
      ADD COLUMN IF NOT EXISTS external_id text,
      ADD COLUMN IF NOT EXISTS scim_managed boolean NOT NULL DEFAULT false
  `.execute(db);

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_workspace_group_ws_external_id
      ON workspace_group (workspace_id, external_id)
      WHERE external_id IS NOT NULL
  `.execute(db);

  // 3. Extend teamspace with teamspace-level security policy overrides
  await sql`
    ALTER TABLE teamspace
      ADD COLUMN IF NOT EXISTS security_policy jsonb NOT NULL DEFAULT '{}'::jsonb
  `.execute(db);

  // 4. Workspace-level security policy & domain controls
  await sql`
    CREATE TABLE IF NOT EXISTS workspace_security_policy (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL UNIQUE REFERENCES workspace(id) ON DELETE CASCADE,
      enforce_sso boolean NOT NULL DEFAULT false,
      owner_break_glass_enabled boolean NOT NULL DEFAULT true,
      allowed_email_domains jsonb NOT NULL DEFAULT '[]'::jsonb,
      disable_public_page_sharing boolean NOT NULL DEFAULT false,
      disable_guest_invites boolean NOT NULL DEFAULT false,
      disable_export boolean NOT NULL DEFAULT false,
      disable_duplicate_to_other_workspaces boolean NOT NULL DEFAULT false,
      updated_by uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  // 5. SAML 2.0 & Generic OIDC SSO providers
  await sql`
    CREATE TABLE IF NOT EXISTS sso_provider (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      protocol text NOT NULL CHECK (protocol IN ('saml', 'oidc')),
      preset text NOT NULL DEFAULT 'custom' CHECK (preset IN ('custom', 'google_workspace', 'authentik', 'keycloak')),
      name text NOT NULL,
      enabled boolean NOT NULL DEFAULT false,
      saml_idp_entity_id text,
      saml_sso_url text,
      saml_idp_certificate_pem text,
      saml_metadata_xml text,
      saml_sp_entity_id text,
      saml_name_id_format text,
      saml_want_assertions_signed boolean NOT NULL DEFAULT true,
      saml_clock_skew_seconds integer NOT NULL DEFAULT 120,
      oidc_issuer_url text,
      oidc_client_id text,
      oidc_client_secret_encrypted text,
      oidc_client_secret_prefix text,
      oidc_authorization_endpoint text,
      oidc_token_endpoint text,
      oidc_userinfo_endpoint text,
      oidc_jwks_uri text,
      oidc_scopes text NOT NULL DEFAULT 'openid email profile',
      jit_provisioning boolean NOT NULL DEFAULT true,
      default_role text NOT NULL DEFAULT 'member' CHECK (default_role IN ('member', 'guest')),
      created_by uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_sso_provider_ws_enabled
      ON sso_provider (workspace_id, enabled)
  `.execute(db);

  // 6. Single-use SSO auth state (CSRF state, OIDC nonce + PKCE verifier, SAML InResponseTo)
  await sql`
    CREATE TABLE IF NOT EXISTS sso_auth_state (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      provider_id uuid NOT NULL REFERENCES sso_provider(id) ON DELETE CASCADE,
      protocol text NOT NULL CHECK (protocol IN ('saml', 'oidc')),
      state_token text NOT NULL UNIQUE,
      request_id text,
      nonce text,
      code_verifier text,
      redirect_to text,
      expires_at timestamptz NOT NULL,
      consumed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_sso_auth_state_expires
      ON sso_auth_state (expires_at)
  `.execute(db);

  // 7. SAML assertion replay prevention cache
  await sql`
    CREATE TABLE IF NOT EXISTS saml_assertion_replay (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      provider_id uuid NOT NULL REFERENCES sso_provider(id) ON DELETE CASCADE,
      assertion_id text NOT NULL,
      expires_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_saml_assertion_replay_provider_assertion UNIQUE (provider_id, assertion_id)
    )
  `.execute(db);

  // 8. SCIM 2.0 Bearer tokens (workspace-scoped, SHA-256 hashed)
  await sql`
    CREATE TABLE IF NOT EXISTS scim_token (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      name text NOT NULL,
      token_prefix text NOT NULL,
      token_hash text NOT NULL UNIQUE,
      created_by uuid,
      last_used_at timestamptz,
      revoked_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_scim_token_ws_active
      ON scim_token (workspace_id)
      WHERE revoked_at IS NULL
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_scim_token_ws_active`.execute(db);
  await sql`DROP TABLE IF EXISTS scim_token`.execute(db);
  await sql`DROP TABLE IF EXISTS saml_assertion_replay`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_sso_auth_state_expires`.execute(db);
  await sql`DROP TABLE IF EXISTS sso_auth_state`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_sso_provider_ws_enabled`.execute(db);
  await sql`DROP TABLE IF EXISTS sso_provider`.execute(db);
  await sql`DROP TABLE IF EXISTS workspace_security_policy`.execute(db);

  await sql`ALTER TABLE teamspace DROP COLUMN IF EXISTS security_policy`.execute(db);
  await sql`DROP INDEX IF EXISTS uq_workspace_group_ws_external_id`.execute(db);
  await sql`
    ALTER TABLE workspace_group
      DROP COLUMN IF EXISTS scim_managed,
      DROP COLUMN IF EXISTS external_id
  `.execute(db);
  await sql`DROP INDEX IF EXISTS uq_workspace_member_ws_external_id`.execute(db);
  await sql`
    ALTER TABLE workspace_member
      DROP COLUMN IF EXISTS suspended_at,
      DROP COLUMN IF EXISTS scim_managed,
      DROP COLUMN IF EXISTS external_id,
      DROP COLUMN IF EXISTS status
  `.execute(db);
}
