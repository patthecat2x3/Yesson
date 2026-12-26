import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

/**
 * Approved non-tenant root/global/framework tables exempt from the R2 `workspace_id`
 * column invariant (Director decision ISS-01 Option A, 2026-12-20).
 *
 * NOTE: `system_healthcheck` IS tenant-scoped (`workspace_id uuid NOT NULL`) as of
 * migration `0001_initial_workspace_and_healthcheck.ts`, so it is NOT exempted.
 */
const APPROVED_GLOBAL_TABLES = new Set<string>([
  'workspace',
  'user',
  'auth_account',
  'auth_session',
  'auth_verification',
  // User-scoped global MFA & WebAuthn tables (ISS-01 Option A / P-M13-02)
  'auth_totp_factor',
  'auth_recovery_code',
  'auth_webauthn_credential',
  'auth_mfa_challenge',
  'kysely_migration',
  'kysely_migration_lock',
]);

interface TableAuditRow {
  table_name: string;
  data_type: string | null;
  is_nullable: string | null;
}

describe('ISS-01 / R2 — PostgreSQL workspace_id Schema Audit', () => {
  let db: Kysely<Database>;

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
  });

  afterAll(async () => {
    if (db) {
      await db.destroy();
    }
  });

  it('requires every tenant-owned table to have a NOT NULL uuid workspace_id column and rejects unapproved global tables', async () => {
    const result = await sql<TableAuditRow>`
      SELECT
        t.table_name,
        c.data_type,
        c.is_nullable
      FROM information_schema.tables t
      LEFT JOIN information_schema.columns c
        ON c.table_schema = t.table_schema
       AND c.table_name = t.table_name
       AND c.column_name = 'workspace_id'
      WHERE t.table_schema = 'public'
        AND t.table_type = 'BASE TABLE'
      ORDER BY t.table_name ASC
    `.execute(db);

    const rows = result.rows;
    expect(rows.length).toBeGreaterThan(APPROVED_GLOBAL_TABLES.size);

    const unapprovedMissingWorkspaceId: string[] = [];
    const invalidWorkspaceIdColumn: string[] = [];
    const seenGlobal = new Set<string>();

    for (const row of rows) {
      if (APPROVED_GLOBAL_TABLES.has(row.table_name)) {
        seenGlobal.add(row.table_name);
        continue;
      }
      if (!row.data_type) {
        unapprovedMissingWorkspaceId.push(row.table_name);
      } else if (row.data_type !== 'uuid' || row.is_nullable !== 'NO') {
        invalidWorkspaceIdColumn.push(
          `${row.table_name} (type=${row.data_type}, nullable=${row.is_nullable})`,
        );
      }
    }

    // Every approved global table exists in schema (prevents stale allowlist drift).
    for (const expectedGlobal of APPROVED_GLOBAL_TABLES) {
      expect(
        seenGlobal.has(expectedGlobal),
        `Approved global table "${expectedGlobal}" missing from public schema`,
      ).toBe(true);
    }

    expect(
      unapprovedMissingWorkspaceId,
      `Tenant-owned tables missing workspace_id: ${unapprovedMissingWorkspaceId.join(', ')}`,
    ).toEqual([]);
    expect(
      invalidWorkspaceIdColumn,
      `Tenant-owned tables with non-uuid or nullable workspace_id: ${invalidWorkspaceIdColumn.join(', ')}`,
    ).toEqual([]);

    // Confirm `system_healthcheck` remains tenant-scoped with NOT NULL uuid `workspace_id`.
    const healthcheck = rows.find((r) => r.table_name === 'system_healthcheck');
    expect(healthcheck).toBeDefined();
    expect(healthcheck?.data_type).toBe('uuid');
    expect(healthcheck?.is_nullable).toBe('NO');
  });
});
