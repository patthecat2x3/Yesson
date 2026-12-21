import { type Kysely, sql } from 'kysely';

/**
 * MS-08 Part 2 (P-M08-02): Signed Outbound Webhooks.
 *
 * Creates tenant-scoped (`workspace_id uuid NOT NULL`, ISS-01 compliant) tables:
 * - `webhook_subscription`: per-integration endpoint URL, subscribed events, encrypted signing secret.
 * - `webhook_delivery`: idempotent per-(subscription, event_seq) delivery log & exponential backoff queue.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS webhook_subscription (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      integration_app_id uuid NOT NULL REFERENCES integration_app(id) ON DELETE CASCADE,
      url text NOT NULL,
      description text NOT NULL DEFAULT '',
      events jsonb NOT NULL DEFAULT '[]'::jsonb,
      secret_encrypted text NOT NULL,
      secret_prefix text NOT NULL,
      is_active boolean NOT NULL DEFAULT true,
      created_by uuid REFERENCES "user"(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_webhook_subscription_ws_app
    ON webhook_subscription (workspace_id, integration_app_id, created_at DESC)
  `.execute(db);

  await sql`
    CREATE TABLE IF NOT EXISTS webhook_delivery (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      subscription_id uuid NOT NULL REFERENCES webhook_subscription(id) ON DELETE CASCADE,
      integration_app_id uuid NOT NULL REFERENCES integration_app(id) ON DELETE CASCADE,
      event_seq bigint NOT NULL,
      event_type text NOT NULL CHECK (event_type IN (
        'page.created',
        'page.updated',
        'page.deleted',
        'database.row.created',
        'database.row.updated',
        'comment.created'
      )),
      entity_id uuid NOT NULL,
      payload jsonb NOT NULL DEFAULT '{}'::jsonb,
      status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'retrying', 'succeeded', 'failed')),
      attempt_count integer NOT NULL DEFAULT 0,
      max_attempts integer NOT NULL DEFAULT 5,
      next_attempt_at timestamptz NOT NULL DEFAULT now(),
      last_http_status integer,
      last_error text,
      last_response_preview text,
      last_signature text,
      duration_ms integer,
      created_at timestamptz NOT NULL DEFAULT now(),
      delivered_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (subscription_id, event_seq)
    )
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_webhook_delivery_due
    ON webhook_delivery (status, next_attempt_at)
    WHERE status IN ('pending', 'retrying')
  `.execute(db);

  await sql`
    CREATE INDEX IF NOT EXISTS idx_webhook_delivery_sub_created
    ON webhook_delivery (workspace_id, subscription_id, created_at DESC)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS webhook_delivery`.execute(db);
  await sql`DROP TABLE IF EXISTS webhook_subscription`.execute(db);
}
