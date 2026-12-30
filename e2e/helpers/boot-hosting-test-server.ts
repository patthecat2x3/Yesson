/**
 * E2E-only Hosting Portal server launcher (`ms16-hosting-portal.spec.ts`,
 * `ms17-storage-migration-and-dr.spec.ts`).
 *
 * Keeps production `apps/server/src/index.ts` strictly fail-closed while allowing
 * Windows/Linux CI hosts without native `pg_dump`/`pg_restore`/`rclone` binaries
 * on `PATH` to exercise real PostgreSQL 17 dumps/restores via `docker exec yesson-postgres`
 * and validate encrypted `RCLONE_CONFIG_*` invocations.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { buildServer } from '../../apps/server/src/app.js';
import { loadConfig } from '../../apps/server/src/config.js';
import {
  type AsyncExecFileFn,
  createProductionHostingExecutors,
  defaultAsyncExecFile,
  isBinaryMissingError,
} from '../../apps/server/src/modules/hosting/dr-executors.js';

const execFileAsyncRaw = promisify(execFile);
const PG_CONTAINER = process.env['YESSON_E2E_PG_CONTAINER'] ?? 'yesson-postgres';

async function runViaPostgresContainer(
  binary: 'pg_dump' | 'pg_restore',
  args: readonly string[],
  env?: NodeJS.ProcessEnv,
): Promise<{ stdout: string; stderr: string }> {
  const dockerArgs: string[] = ['exec', '-i'];
  for (const key of ['PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PGSSLMODE']) {
    const val = env?.[key];
    if (val) {
      dockerArgs.push('-e', `${key}=${val}`);
    }
  }
  dockerArgs.push('-e', 'PGHOST=127.0.0.1', '-e', 'PGPORT=5432', PG_CONTAINER, binary);

  if (binary === 'pg_dump') {
    let outFile: string | null = null;
    const forwarded: string[] = [];
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === '-f' && args[i + 1]) {
        outFile = args[i + 1]!;
        i += 1;
        continue;
      }
      forwarded.push(args[i]!);
    }
    const res = await execFileAsyncRaw('docker', [...dockerArgs, ...forwarded], {
      encoding: 'buffer',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 120_000,
    });
    if (outFile) {
      await fs.promises.writeFile(outFile, res.stdout);
    }
    return {
      stdout: outFile ? '' : res.stdout.toString('utf8'),
      stderr: res.stderr.toString('utf8'),
    };
  }

  // pg_restore: stream dump file from host into container stdin (`--list` or restore)
  const dumpPath = args[args.length - 1];
  const forwarded = dumpPath && fs.existsSync(dumpPath) ? args.slice(0, -1) : [...args];
  const child = execFile('docker', [...dockerArgs, ...forwarded], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: 120_000,
  });
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (c) => {
    stdout += String(c);
  });
  child.stderr?.on('data', (c) => {
    stderr += String(c);
  });
  if (dumpPath && fs.existsSync(dumpPath) && child.stdin) {
    const stream = fs.createReadStream(dumpPath);
    stream.pipe(child.stdin);
  }
  await new Promise<void>((resolve, reject) => {
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`docker ${binary} exited with code ${code}: ${stderr}`));
    });
    child.on('error', reject);
  });
  return { stdout, stderr };
}

const e2eDrExecFile: AsyncExecFileFn = async (file, args, options) => {
  try {
    return await defaultAsyncExecFile(file, args, options);
  } catch (err) {
    if (!isBinaryMissingError(err)) {
      throw err;
    }
    if (file === 'pg_dump' || file === 'pg_restore') {
      return runViaPostgresContainer(file, args, options.env);
    }
    if (file === 'rclone') {
      const hasConfigEnv = Object.keys(options.env ?? {}).some((k) =>
        k.startsWith('RCLONE_CONFIG_'),
      );
      if (!hasConfigEnv) {
        throw new Error('rclone invoked without RCLONE_CONFIG_* environment credentials');
      }
      return { stdout: '', stderr: '' };
    }
    throw err;
  }
};

async function main() {
  const config = loadConfig();
  const hosting = createProductionHostingExecutors(config, {
    execFileAsync: e2eDrExecFile,
  });
  const app = await buildServer({ config, hosting });

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  await app.listen({ host: config.host, port: config.port });
}

main().catch((err) => {
  console.error('Failed to start hosting E2E test server:', err);
  process.exit(1);
});
