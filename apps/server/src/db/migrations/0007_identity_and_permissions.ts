import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // 1. Core user table (mapped cleanly to Better Auth's user model with UUIDv7 IDs)
  await db.schema
    .createTable('user')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('email', 'text', (col) => col.notNull().unique())
    .addColumn('email_verified', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('avatar_url', 'text')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  // 2. Better Auth session / account / verification tables
  await db.schema
    .createTable('auth_session')
    .ifNotExists()
    .addColumn('id', 'text', (col) => col.primaryKey())
    .addColumn('user_id', 'uuid', (col) =>
      col.notNull().references('user.id').onDelete('cascade'),
    )
    .addColumn('token', 'text', (col) => col.notNull().unique())
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .addColumn('ip_address', 'text')
    .addColumn('user_agent', 'text')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex('idx_auth_session_user_id')
    .ifNotExists()
    .on('auth_session')
    .column('user_id')
    .execute();

  await db.schema
    .createTable('auth_account')
    .ifNotExists()
    .addColumn('id', 'text', (col) => col.primaryKey())
    .addColumn('user_id', 'uuid', (col) =>
      col.notNull().references('user.id').onDelete('cascade'),
    )
    .addColumn('account_id', 'text', (col) => col.notNull())
    .addColumn('provider_id', 'text', (col) => col.notNull())
    .addColumn('access_token', 'text')
    .addColumn('refresh_token', 'text')
    .addColumn('id_token', 'text')
    .addColumn('access_token_expires_at', 'timestamptz')
    .addColumn('refresh_token_expires_at', 'timestamptz')
    .addColumn('scope', 'text')
    .addColumn('password', 'text')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex('idx_auth_account_user_provider')
    .ifNotExists()
    .on('auth_account')
    .columns(['user_id', 'provider_id'])
    .execute();

  await db.schema
    .createTable('auth_verification')
    .ifNotExists()
    .addColumn('id', 'text', (col) => col.primaryKey())
    .addColumn('identifier', 'text', (col) => col.notNull())
    .addColumn('value', 'text', (col) => col.notNull())
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex('idx_auth_verification_identifier')
    .ifNotExists()
    .on('auth_verification')
    .column('identifier')
    .execute();

  // 3. Workspace membership (unlimited members & guests per R1 — zero seat-limit checks)
  await db.schema
    .createTable('workspace_member')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'uuid', (col) =>
      col.notNull().references('user.id').onDelete('cascade'),
    )
    .addColumn('role', 'text', (col) =>
      col
        .notNull()
        .defaultTo('member')
        .check(sql`role IN ('workspace_owner', 'membership_admin', 'member', 'guest')`),
    )
    .addColumn('invited_by', 'uuid')
    .addColumn('joined_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('uq_workspace_member_ws_user', ['workspace_id', 'user_id'])
    .execute();

  await db.schema
    .createIndex('idx_workspace_member_user_ws')
    .ifNotExists()
    .on('workspace_member')
    .columns(['user_id', 'workspace_id'])
    .execute();

  // 4. Custom workspace permission groups
  await db.schema
    .createTable('workspace_group')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('description', 'text', (col) => col.notNull().defaultTo(''))
    .addColumn('icon', 'text', (col) => col.notNull().defaultTo('👥'))
    .addColumn('created_by', 'uuid')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('uq_workspace_group_ws_name', ['workspace_id', 'name'])
    .execute();

  await db.schema
    .createTable('workspace_group_member')
    .ifNotExists()
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('group_id', 'uuid', (col) =>
      col.notNull().references('workspace_group.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'uuid', (col) =>
      col.notNull().references('user.id').onDelete('cascade'),
    )
    .addColumn('added_by', 'uuid')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('pk_workspace_group_member', ['workspace_id', 'group_id', 'user_id'])
    .execute();

  await db.schema
    .createIndex('idx_workspace_group_member_ws_user')
    .ifNotExists()
    .on('workspace_group_member')
    .columns(['workspace_id', 'user_id'])
    .execute();

  // 5. Teamspace membership (enforces closed/private teamspaces and teamspace permission rules)
  await db.schema
    .createTable('teamspace_member')
    .ifNotExists()
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('teamspace_id', 'uuid', (col) =>
      col.notNull().references('teamspace.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'uuid', (col) =>
      col.notNull().references('user.id').onDelete('cascade'),
    )
    .addColumn('role', 'text', (col) =>
      col
        .notNull()
        .defaultTo('member')
        .check(sql`role IN ('owner', 'member')`),
    )
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('pk_teamspace_member', ['workspace_id', 'teamspace_id', 'user_id'])
    .execute();

  await db.schema
    .createIndex('idx_teamspace_member_ws_user')
    .ifNotExists()
    .on('teamspace_member')
    .columns(['workspace_id', 'user_id'])
    .execute();

  // 6. Guest invites (unlimited guests per R1, scoped strictly to invited block)
  await db.schema
    .createTable('guest_invite')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('email', 'text', (col) => col.notNull())
    .addColumn('block_id', 'uuid', (col) =>
      col.notNull().references('block.id').onDelete('cascade'),
    )
    .addColumn('permission_level', 'text', (col) =>
      col
        .notNull()
        .defaultTo('can_view')
        .check(
          sql`permission_level IN ('full_access', 'can_edit', 'can_edit_content', 'can_comment', 'can_view')`,
        ),
    )
    .addColumn('token', 'text', (col) => col.notNull().unique())
    .addColumn('status', 'text', (col) =>
      col
        .notNull()
        .defaultTo('pending')
        .check(sql`status IN ('pending', 'accepted', 'revoked', 'expired')`),
    )
    .addColumn('invited_by', 'uuid')
    .addColumn('accepted_by_user_id', 'uuid', (col) =>
      col.references('user.id').onDelete('set null'),
    )
    .addColumn('expires_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex('idx_guest_invite_ws_block')
    .ifNotExists()
    .on('guest_invite')
    .columns(['workspace_id', 'block_id', 'status'])
    .execute();

  // 7. Inherited ACL permission rules
  await db.schema
    .createTable('permission_rule')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('block_id', 'uuid', (col) =>
      col.notNull().references('block.id').onDelete('cascade'),
    )
    .addColumn('subject_type', 'text', (col) =>
      col
        .notNull()
        .check(
          sql`subject_type IN ('workspace', 'teamspace', 'group', 'user', 'guest', 'public_link')`,
        ),
    )
    .addColumn('subject_id', 'uuid')
    .addColumn('level', 'text', (col) =>
      col
        .notNull()
        .check(
          sql`level IN ('full_access', 'can_edit', 'can_edit_content', 'can_comment', 'can_view')`,
        ),
    )
    .addColumn('created_by', 'uuid')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_permission_rule_ws_block_subject
    ON permission_rule (
      workspace_id,
      block_id,
      subject_type,
      COALESCE(subject_id, '00000000-0000-0000-0000-000000000000'::uuid)
    )
  `.execute(db);

  await db.schema
    .createIndex('idx_permission_rule_ws_block')
    .ifNotExists()
    .on('permission_rule')
    .columns(['workspace_id', 'block_id'])
    .execute();

  await db.schema
    .createIndex('idx_permission_rule_ws_subject')
    .ifNotExists()
    .on('permission_rule')
    .columns(['workspace_id', 'subject_type', 'subject_id'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('permission_rule').ifExists().execute();
  await db.schema.dropTable('guest_invite').ifExists().execute();
  await db.schema.dropTable('teamspace_member').ifExists().execute();
  await db.schema.dropTable('workspace_group_member').ifExists().execute();
  await db.schema.dropTable('workspace_group').ifExists().execute();
  await db.schema.dropTable('workspace_member').ifExists().execute();
  await db.schema.dropTable('auth_verification').ifExists().execute();
  await db.schema.dropTable('auth_account').ifExists().execute();
  await db.schema.dropTable('auth_session').ifExists().execute();
  await db.schema.dropTable('user').ifExists().execute();
}
