import { type Kysely, sql } from 'kysely';

/**
 * MS-04 Part 3 (P-M04-03):
 * - Workspace-scoped `comment_thread` (anchored to `page`, `block`, `inline_mark_id`, or `property_id`),
 *   `comment_message` (threaded replies, mentions, attachments), and `comment_reaction`.
 * - Workspace-scoped `page_follow` (Follow/Unfollow page toggle) and `page_activity`
 *   (chronological edits, comments, suggestions, and permission changes).
 * - `inbox_notification.emailed_at` for idempotent SMTP email digest delivery.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // 1. comment_thread
  await db.schema
    .createTable('comment_thread')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('page_id', 'uuid', (col) =>
      col.notNull().references('block.id').onDelete('cascade'),
    )
    .addColumn('anchor_type', 'text', (col) => col.notNull().defaultTo('page'))
    .addColumn('block_id', 'uuid')
    .addColumn('inline_mark_id', 'text')
    .addColumn('property_id', 'uuid')
    .addColumn('quoted_text', 'text', (col) => col.notNull().defaultTo(''))
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('open'))
    .addColumn('created_by', 'text', (col) => col.notNull())
    .addColumn('resolved_by', 'text')
    .addColumn('resolved_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_comment_thread_workspace_page_status
    ON comment_thread (workspace_id, page_id, status, created_at DESC)
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_comment_thread_inline_mark
    ON comment_thread (workspace_id, page_id, inline_mark_id)
    WHERE inline_mark_id IS NOT NULL
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_comment_thread_property
    ON comment_thread (workspace_id, page_id, property_id)
    WHERE property_id IS NOT NULL
  `.execute(db);

  // 2. comment_message
  await db.schema
    .createTable('comment_message')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('thread_id', 'uuid', (col) =>
      col.notNull().references('comment_thread.id').onDelete('cascade'),
    )
    .addColumn('author_id', 'text', (col) => col.notNull())
    .addColumn('body', 'text', (col) => col.notNull())
    .addColumn('mentions', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn('attachments', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn('edited_at', 'timestamptz')
    .addColumn('deleted_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_comment_message_workspace_thread
    ON comment_message (workspace_id, thread_id, created_at ASC)
  `.execute(db);

  // 3. comment_reaction
  await db.schema
    .createTable('comment_reaction')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('message_id', 'uuid', (col) =>
      col.notNull().references('comment_message.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'text', (col) => col.notNull())
    .addColumn('emoji', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_comment_reaction_unique
    ON comment_reaction (workspace_id, message_id, user_id, emoji)
  `.execute(db);

  // 4. page_follow
  await db.schema
    .createTable('page_follow')
    .ifNotExists()
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('page_id', 'uuid', (col) =>
      col.notNull().references('block.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('pk_page_follow', ['workspace_id', 'page_id', 'user_id'])
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_page_follow_workspace_user
    ON page_follow (workspace_id, user_id)
  `.execute(db);

  // 5. page_activity
  await db.schema
    .createTable('page_activity')
    .ifNotExists()
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspace.id').onDelete('cascade'),
    )
    .addColumn('page_id', 'uuid', (col) =>
      col.notNull().references('block.id').onDelete('cascade'),
    )
    .addColumn('category', 'text', (col) => col.notNull())
    .addColumn('event_type', 'text', (col) => col.notNull())
    .addColumn('actor_id', 'text')
    .addColumn('summary', 'text', (col) => col.notNull())
    .addColumn('metadata', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`
    CREATE INDEX IF NOT EXISTS idx_page_activity_workspace_page_time
    ON page_activity (workspace_id, page_id, created_at DESC)
  `.execute(db);

  // 6. inbox_notification.emailed_at for idempotent SMTP digests
  await sql`
    ALTER TABLE inbox_notification
    ADD COLUMN IF NOT EXISTS emailed_at timestamptz
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_inbox_notification_pending_email
    ON inbox_notification (workspace_id, user_id, created_at ASC)
    WHERE emailed_at IS NULL AND is_read = false AND is_archived = false
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_inbox_notification_pending_email`.execute(db);
  await sql`ALTER TABLE inbox_notification DROP COLUMN IF EXISTS emailed_at`.execute(db);
  await db.schema.dropTable('page_activity').ifExists().execute();
  await db.schema.dropTable('page_follow').ifExists().execute();
  await db.schema.dropTable('comment_reaction').ifExists().execute();
  await db.schema.dropTable('comment_message').ifExists().execute();
  await db.schema.dropTable('comment_thread').ifExists().execute();
}
