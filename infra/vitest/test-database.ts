import pg from 'pg';
import { runMigrations } from '../../apps/server/src/db/migrate';

const DEV_DATABASE_URL =
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';
const TEST_DATABASE_RE = /^yesson_vitest_(\d+)$/;

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Gives each local test run its own freshly migrated database, dropped when the run ends.
 * Leftover rows and expression indexes in a shared database slow every later run down.
 * An explicit `DATABASE_URL` (CI) is used as is. Without a reachable Postgres, nothing changes.
 */
export default async function setup(): Promise<(() => Promise<void>) | undefined> {
  if (process.env['DATABASE_URL']) return undefined;

  const admin = new pg.Client({
    connectionString: DEV_DATABASE_URL,
    connectionTimeoutMillis: 3_000,
  });
  try {
    await admin.connect();
  } catch {
    return undefined;
  }

  const name = `yesson_vitest_${process.pid}`;
  const dropDatabase = (database: string) =>
    admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
  const teardown = async () => {
    await dropDatabase(name);
    await admin.end();
  };

  try {
    // Remove databases left by runs that were killed before their teardown
    const { rows } = await admin.query<{ datname: string }>('SELECT datname FROM pg_database');
    for (const { datname } of rows) {
      const pid = TEST_DATABASE_RE.exec(datname)?.[1];
      if (pid && (Number(pid) === process.pid || !isProcessAlive(Number(pid)))) {
        await dropDatabase(datname);
      }
    }

    await admin.query(`CREATE DATABASE "${name}"`);
    const url = new URL(DEV_DATABASE_URL);
    url.pathname = `/${name}`;
    await runMigrations(url.href);
    process.env['DATABASE_URL'] = url.href;
  } catch (err) {
    await teardown();
    throw err;
  }
  return teardown;
}
