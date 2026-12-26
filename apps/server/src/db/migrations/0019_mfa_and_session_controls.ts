import { type Kysely, sql } from 'kysely';

/**
 * Migration 0019 — MFA (RFC 6238 TOTP, Recovery Codes, WebAuthn/Passkeys) &
 * Session Lifecycle Controls (`P-M13-02`).
 *
 * NOTE (ISS-01 Option A): `auth_totp_factor`, `auth_recovery_code`,
 * `auth_webauthn_credential`, and `auth_mfa_challenge` are user-scoped global auth
 * tables (alongside `user`, `auth_session`, `auth_account`, `auth_verification`)
 * and are explicitly allowlisted in `iss-01.workspace-id-schema-audit.test.ts`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // 1. Extend `auth_session` with idle TTL tracking, absolute TTL bound, and MFA verification timestamp
  await sql`
    ALTER TABLE auth_session
      ADD COLUMN IF NOT EXISTS last_activity_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN IF NOT EXISTS absolute_expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
      ADD COLUMN IF NOT EXISTS mfa_verified_at timestamptz
  `.execute(db);

  await db.schema
    .createIndex('idx_auth_session_user_id_expires')
    .ifNotExists()
    .on('auth_session')
    .columns(['user_id', 'expires_at'])
    .execute();

  // 2. RFC 6238 TOTP factor (at most 1 factor per user)
  await db.schema
    .createTable('auth_totp_factor')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('user_id', 'uuid', (col) =>
      col.notNull().unique().references('user.id').onDelete('cascade'),
    )
    .addColumn('secret_encrypted', 'text', (col) => col.notNull())
    .addColumn('status', 'text', (col) =>
      col.notNull().check(sql`status IN ('pending', 'enabled')`),
    )
    .addColumn('last_used_step', 'bigint')
    .addColumn('verified_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  // 3. Single-use hashed recovery codes
  await db.schema
    .createTable('auth_recovery_code')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('user_id', 'uuid', (col) => col.notNull().references('user.id').onDelete('cascade'))
    .addColumn('code_hash', 'text', (col) => col.notNull())
    .addColumn('used_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_auth_recovery_code_user_unused
      ON auth_recovery_code (user_id)
      WHERE used_at IS NULL
  `.execute(db);

  // 4. WebAuthn / Passkey credentials
  await db.schema
    .createTable('auth_webauthn_credential')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('user_id', 'uuid', (col) => col.notNull().references('user.id').onDelete('cascade'))
    .addColumn('credential_id', 'text', (col) => col.notNull().unique())
    .addColumn('public_key', 'text', (col) => col.notNull())
    .addColumn('counter', 'bigint', (col) => col.notNull().defaultTo(0))
    .addColumn('transports', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn('device_type', 'text', (col) => col.notNull())
    .addColumn('backed_up', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('label', 'text', (col) => col.notNull())
    .addColumn('last_used_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex('idx_auth_webauthn_credential_user_id')
    .ifNotExists()
    .on('auth_webauthn_credential')
    .column('user_id')
    .execute();

  // 5. Ephemeral single-use MFA / WebAuthn challenges (5-minute TTL)
  await db.schema
    .createTable('auth_mfa_challenge')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('user_id', 'uuid', (col) => col.notNull().references('user.id').onDelete('cascade'))
    .addColumn('kind', 'text', (col) =>
      col.notNull().check(sql`kind IN ('passkey_register', 'passkey_auth', 'mfa_step_up')`),
    )
    .addColumn('challenge', 'text', (col) => col.notNull())
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .addColumn('consumed_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex('idx_auth_mfa_challenge_expires_at')
    .ifNotExists()
    .on('auth_mfa_challenge')
    .column('expires_at')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('auth_mfa_challenge').ifExists().execute();
  await db.schema.dropTable('auth_webauthn_credential').ifExists().execute();
  await db.schema.dropTable('auth_recovery_code').ifExists().execute();
  await db.schema.dropTable('auth_totp_factor').ifExists().execute();
  await db.schema.dropIndex('idx_auth_session_user_id_expires').ifExists().execute();
  await sql`
    ALTER TABLE auth_session
      DROP COLUMN IF EXISTS mfa_verified_at,
      DROP COLUMN IF EXISTS absolute_expires_at,
      DROP COLUMN IF EXISTS last_activity_at
  `.execute(db);
}
