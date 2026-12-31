import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import type { Database } from './types.js';

const { Pool } = pg;

export function createDatabase(databaseUrl: string): Kysely<Database> {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
  });

  // Prevent unhandled EventEmitter errors when idle connections are terminated
  // (e.g., Postgres restart, failover, or isolated test database teardown).
  pool.on('error', () => {
    // Active queries surface errors on their own promises; idle sockets are recycled by pg.Pool.
  });

  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool }),
  });
}

export async function checkPostgresHealth(db: Kysely<Database>): Promise<boolean> {
  try {
    await sql`select 1`.execute(db);
    return true;
  } catch {
    return false;
  }
}
