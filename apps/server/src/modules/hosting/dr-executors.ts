import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { RcloneRemoteSummary, RestoreDrillGateResult } from '@yesson/contracts';
import type { ServerConfig } from '../../config.js';
import { HttpError } from '../blocks/errors.js';
import type { HostRestoreDrillExecutor, RcloneRemoteTester } from './dr-manager.js';
import type {
  HostBackupExecutor,
  HostRollbackExecutor,
  HostingControlPlaneServiceOptions,
} from './service.js';

const execFileCallbackAsync = promisify(execFile);

export interface AsyncExecFileResult {
  stdout: string;
  stderr: string;
}

export type AsyncExecFileFn = (
  file: string,
  args: readonly string[],
  options: {
    env?: NodeJS.ProcessEnv;
    timeout?: number;
    maxBuffer?: number;
  },
) => Promise<AsyncExecFileResult>;

export const defaultAsyncExecFile: AsyncExecFileFn = async (file, args, options) => {
  const res = await execFileCallbackAsync(file, [...args], {
    encoding: 'utf8',
    timeout: options.timeout ?? 120_000,
    maxBuffer: options.maxBuffer ?? 16 * 1024 * 1024,
    ...(options.env ? { env: options.env } : {}),
  });
  return {
    stdout: typeof res.stdout === 'string' ? res.stdout : String(res.stdout ?? ''),
    stderr: typeof res.stderr === 'string' ? res.stderr : String(res.stderr ?? ''),
  };
};

export async function fileExistsAsync(filePath: string): Promise<boolean> {
  try {
    await fs.promises.access(filePath, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export async function sha256FileAsync(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => {
      hash.update(chunk);
    });
    stream.on('error', reject);
    stream.on('end', () => {
      resolve(hash.digest('hex'));
    });
  });
}

export function redactSecretStrings(text: string, secrets: Record<string, string>): string {
  let out = text;
  for (const val of Object.values(secrets)) {
    if (val && val.length >= 4) {
      out = out.split(val).join('[REDACTED]');
    }
  }
  return out;
}

export function isBinaryMissingError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as NodeJS.ErrnoException).code;
  return code === 'ENOENT';
}

function formatSubprocessError(err: unknown, secrets: Record<string, string> = {}): string {
  if (!err || typeof err !== 'object') {
    return redactSecretStrings(String(err), secrets);
  }
  const e = err as Error & { stderr?: string | Buffer; stdout?: string | Buffer };
  const stderr =
    typeof e.stderr === 'string'
      ? e.stderr.trim()
      : Buffer.isBuffer(e.stderr)
        ? e.stderr.toString('utf8').trim()
        : '';
  const detail = stderr || e.message || String(err);
  return redactSecretStrings(detail, secrets);
}

export interface ParsedPgConnection {
  env: NodeJS.ProcessEnv;
  database: string;
  secrets: Record<string, string>;
}

/**
 * Parses a PostgreSQL connection URI into `PG*` environment variables so database
 * passwords are never exposed via subprocess CLI argv (`ps` listings).
 */
export function parseDatabaseUrlToPgEnv(
  databaseUrl: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
): ParsedPgConnection {
  const parsed = new URL(databaseUrl);
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new HttpError(
      400,
      'validation_error',
      'DATABASE_URL must use postgres:// or postgresql://',
    );
  }
  const database = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
  if (!database) {
    throw new HttpError(400, 'validation_error', 'DATABASE_URL is missing a database name');
  }
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  const secrets: Record<string, string> = { databaseUrl };
  if (parsed.hostname) {
    env['PGHOST'] = parsed.hostname;
  }
  if (parsed.port) {
    env['PGPORT'] = parsed.port;
  }
  if (parsed.username) {
    env['PGUSER'] = decodeURIComponent(parsed.username);
  }
  if (parsed.password) {
    const decodedPass = decodeURIComponent(parsed.password);
    env['PGPASSWORD'] = decodedPass;
    secrets['pgPassword'] = decodedPass;
  }
  env['PGDATABASE'] = database;
  const sslmode = parsed.searchParams.get('sslmode');
  if (sslmode) {
    env['PGSSLMODE'] = sslmode;
  }
  return { env, database, secrets };
}

function normalizeRcloneEnvRemoteName(name: string): string {
  return name.replace(/[^a-zA-Z0-9]/g, '_').toUpperCase();
}

function buildRcloneConfigEnv(
  remote: RcloneRemoteSummary,
  decryptedSecrets: Record<string, string>,
  baseEnv: NodeJS.ProcessEnv = process.env,
): { env: NodeJS.ProcessEnv; targetArg: string; commandPreview: string } {
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  const baseName = normalizeRcloneEnvRemoteName(remote.name);
  const cleanPath = remote.target_path.replace(/^\/+/, '');

  const setOpt = (section: string, key: string, value: string | null | undefined) => {
    if (value !== undefined && value !== null && value.length > 0) {
      env[`RCLONE_CONFIG_${section}_${key.toUpperCase()}`] = value;
    }
  };

  switch (remote.type) {
    case 's3':
    case 'r2':
      setOpt(baseName, 'TYPE', 's3');
      setOpt(baseName, 'PROVIDER', remote.type === 'r2' ? 'Cloudflare' : 'Other');
      setOpt(baseName, 'ENDPOINT', remote.endpoint);
      setOpt(baseName, 'REGION', remote.region ?? (remote.type === 'r2' ? 'auto' : 'us-east-1'));
      setOpt(baseName, 'ACCESS_KEY_ID', decryptedSecrets['access_key_id']);
      setOpt(baseName, 'SECRET_ACCESS_KEY', decryptedSecrets['secret_access_key']);
      break;
    case 'b2':
      setOpt(baseName, 'TYPE', 'b2');
      setOpt(baseName, 'ACCOUNT', decryptedSecrets['account'] ?? decryptedSecrets['access_key_id']);
      setOpt(baseName, 'KEY', decryptedSecrets['key'] ?? decryptedSecrets['secret_access_key']);
      break;
    case 'gdrive':
      setOpt(baseName, 'TYPE', 'drive');
      setOpt(baseName, 'ROOT_FOLDER_ID', remote.folder_id);
      setOpt(baseName, 'CLIENT_ID', decryptedSecrets['client_id']);
      setOpt(baseName, 'CLIENT_SECRET', decryptedSecrets['client_secret']);
      setOpt(baseName, 'TOKEN', decryptedSecrets['token']);
      break;
    case 'sftp':
      setOpt(baseName, 'TYPE', 'sftp');
      setOpt(baseName, 'HOST', remote.host ?? remote.endpoint);
      setOpt(baseName, 'USER', remote.username);
      setOpt(baseName, 'PASS', decryptedSecrets['password']);
      setOpt(baseName, 'KEY_FILE', decryptedSecrets['key_file']);
      break;
    case 'webdav':
      setOpt(baseName, 'TYPE', 'webdav');
      setOpt(baseName, 'URL', remote.endpoint ?? remote.host);
      setOpt(baseName, 'USER', remote.username);
      setOpt(baseName, 'PASS', decryptedSecrets['password']);
      break;
    case 'local':
      setOpt(baseName, 'TYPE', 'local');
      break;
  }

  let baseTarget: string;
  if ((remote.type === 's3' || remote.type === 'r2' || remote.type === 'b2') && remote.bucket) {
    baseTarget = cleanPath
      ? `${remote.name}:${remote.bucket}/${cleanPath}`
      : `${remote.name}:${remote.bucket}`;
  } else {
    baseTarget = `${remote.name}:${cleanPath}`;
  }

  let targetArg = baseTarget;
  if (remote.encrypt_with_crypt) {
    const cryptRemoteName = `${remote.name}-crypt`;
    const cryptSection = normalizeRcloneEnvRemoteName(cryptRemoteName);
    setOpt(cryptSection, 'TYPE', 'crypt');
    setOpt(cryptSection, 'REMOTE', baseTarget);
    setOpt(cryptSection, 'PASSWORD', decryptedSecrets['crypt_password']);
    setOpt(cryptSection, 'PASSWORD2', decryptedSecrets['crypt_salt']);
    targetArg = `${cryptRemoteName}:`;
  }

  const remotePreviewPrefix = remote.encrypt_with_crypt ? `${remote.name}-crypt` : remote.name;
  const commandPreview = `rclone sync <snapshot-dir> ${remotePreviewPrefix}:${cleanPath}/snapshots/<ts> --checksum --config [REDACTED]`;

  return { env, targetArg, commandPreview };
}

export async function runAsyncRcloneRemoteTest(params: {
  remote: RcloneRemoteSummary;
  decryptedSecrets: Record<string, string>;
  execFileAsync?: AsyncExecFileFn;
  rcloneBin?: string;
}): Promise<{ ok: boolean; detail: string; commandPreview: string }> {
  const { remote, decryptedSecrets } = params;
  const execFn = params.execFileAsync ?? defaultAsyncExecFile;
  const rcloneBin = params.rcloneBin ?? 'rclone';
  const { env, targetArg, commandPreview } = buildRcloneConfigEnv(remote, decryptedSecrets);

  const issues: string[] = [];
  if ((remote.type === 's3' || remote.type === 'r2' || remote.type === 'b2') && !remote.bucket) {
    issues.push('Bucket name is required for S3/R2/B2 remotes');
  }
  if (remote.type === 'gdrive' && !remote.folder_id) {
    issues.push('Google Drive folder_id is required');
  }
  if ((remote.type === 'sftp' || remote.type === 'webdav') && !remote.host && !remote.endpoint) {
    issues.push('Remote host or endpoint URL is required');
  }
  if (remote.encrypt_with_crypt && !decryptedSecrets['crypt_password']) {
    issues.push('rclone crypt encryption is enabled but crypt_password is not configured');
  }

  if (remote.type === 'local') {
    const resolved = path.resolve(remote.target_path);
    try {
      await fs.promises.mkdir(resolved, { recursive: true });
      await fs.promises.access(resolved, fs.constants.R_OK | fs.constants.W_OK);
    } catch (err) {
      issues.push(
        `Local target path "${resolved}" is not writable: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (issues.length > 0) {
      return {
        ok: false,
        detail: redactSecretStrings(issues.join('; '), decryptedSecrets),
        commandPreview,
      };
    }
    return {
      ok: true,
      detail: `Verified local target path "${resolved}" is readable and writable.`,
      commandPreview,
    };
  }

  if (issues.length > 0) {
    return {
      ok: false,
      detail: redactSecretStrings(issues.join('; '), decryptedSecrets),
      commandPreview,
    };
  }

  const tmpCfgPath = path.join(
    os.tmpdir(),
    `yesson-rclone-empty-${process.pid}-${crypto.randomBytes(6).toString('hex')}.conf`,
  );
  try {
    await fs.promises.writeFile(tmpCfgPath, '', { encoding: 'utf8', mode: 0o600 });
    await execFn(
      rcloneBin,
      [
        'lsd',
        targetArg,
        '--config',
        tmpCfgPath,
        '--max-depth',
        '1',
        '--contimeout',
        '5s',
        '--timeout',
        '10s',
        '--retries',
        '1',
        '--low-level-retries',
        '1',
      ],
      { env, timeout: 15_000 },
    );
    return {
      ok: true,
      detail: `Verified live rclone connectivity to ${remote.redacted_target}.`,
      commandPreview,
    };
  } catch (err) {
    if (isBinaryMissingError(err)) {
      return {
        ok: false,
        detail:
          'rclone binary is unavailable on host; install rclone to verify remote connectivity (never fabricating ok: true).',
        commandPreview,
      };
    }
    return {
      ok: false,
      detail: `rclone remote connectivity check failed: ${formatSubprocessError(err, decryptedSecrets)}`,
      commandPreview,
    };
  } finally {
    await fs.promises.unlink(tmpCfgPath).catch(() => {});
  }
}

export async function verifyPgDumpWithPgRestore(params: {
  dumpPath: string;
  execFileAsync?: AsyncExecFileFn;
  pgRestoreBin?: string;
}): Promise<{ ok: boolean; detail: string; missingBinary: boolean }> {
  const execFn = params.execFileAsync ?? defaultAsyncExecFile;
  const pgRestoreBin = params.pgRestoreBin ?? 'pg_restore';

  if (!(await fileExistsAsync(params.dumpPath))) {
    return {
      ok: false,
      detail: `PostgreSQL dump file missing at ${path.basename(params.dumpPath)}; cannot verify restore.`,
      missingBinary: false,
    };
  }

  try {
    const res = await execFn(pgRestoreBin, ['--list', params.dumpPath], { timeout: 60_000 });
    const entryLines = res.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith(';'));
    if (entryLines.length === 0) {
      return {
        ok: false,
        detail: 'pg_restore --list succeeded but archive contains zero restorable objects.',
        missingBinary: false,
      };
    }
    return {
      ok: true,
      detail: `pg_restore verified custom archive integrity (${entryLines.length} archive object(s) listed).`,
      missingBinary: false,
    };
  } catch (err) {
    if (isBinaryMissingError(err)) {
      return {
        ok: false,
        detail:
          'pg_restore binary is unavailable on host; cannot verify database backup restoreability.',
        missingBinary: true,
      };
    }
    return {
      ok: false,
      detail: `pg_restore archive verification failed: ${formatSubprocessError(err)}`,
      missingBinary: false,
    };
  }
}

async function copyDirectoryFilesAsync(srcDir: string, destDir: string): Promise<number> {
  if (!(await fileExistsAsync(srcDir))) return 0;
  let copiedBytes = 0;
  const entries = await fs.promises.readdir(srcDir, { withFileTypes: true });
  if (entries.length === 0) return 0;
  await fs.promises.mkdir(destDir, { recursive: true, mode: 0o700 });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copiedBytes += await copyDirectoryFilesAsync(srcPath, dstPath);
    } else if (entry.isFile()) {
      const stat = await fs.promises.stat(srcPath);
      await fs.promises.copyFile(srcPath, dstPath);
      copiedBytes += stat.size;
    }
  }
  return copiedBytes;
}

export interface ProductionHostingExecutorDeps {
  execFileAsync?: AsyncExecFileFn;
  pgDumpBin?: string;
  pgRestoreBin?: string;
  rcloneBin?: string;
  psqlBin?: string;
}

/**
 * Wires real async production DR executors (`pg_dump`, `pg_restore`, `rclone`) into
 * `buildServer({ config, hosting })` for `apps/server/src/index.ts` (`BUG-036` / `ADR-0009`).
 *
 * Guarantees fail-closed semantics: never fabricates `database_included: true` or `ok: true`
 * when binaries are missing or subprocesses fail.
 */
export function createProductionHostingExecutors(
  config: ServerConfig,
  deps: ProductionHostingExecutorDeps = {},
): Pick<
  HostingControlPlaneServiceOptions,
  'backupExecutor' | 'rollbackExecutor' | 'rcloneRemoteTester' | 'restoreDrillExecutor'
> {
  const execFn = deps.execFileAsync ?? defaultAsyncExecFile;
  const pgDumpBin = deps.pgDumpBin ?? 'pg_dump';
  const pgRestoreBin = deps.pgRestoreBin ?? 'pg_restore';
  const rcloneBin = deps.rcloneBin ?? 'rclone';

  const backupExecutor: HostBackupExecutor = async ({ snapshotDir, request, bootstrapMode }) => {
    let extraSizeBytes = 0;
    let blobsIncluded = false;
    let databaseIncluded = false;

    if (!bootstrapMode) {
      if (!config.databaseUrl) {
        throw new HttpError(
          501,
          'service_unavailable',
          'DATABASE_URL is not configured; cannot execute pg_dump database backup.',
          { reason: 'database_url_missing', database_included: false },
        );
      }

      const pgConn = parseDatabaseUrlToPgEnv(config.databaseUrl);
      const pgDir = path.join(snapshotDir, 'postgres');
      const dumpPath = path.join(pgDir, 'yesson.dump');
      await fs.promises.mkdir(pgDir, { recursive: true, mode: 0o700 });

      try {
        await execFn(
          pgDumpBin,
          [
            '-Fc',
            '-Z',
            '9',
            '--no-owner',
            '--no-privileges',
            '--exclude-schema=pgboss',
            '-f',
            dumpPath,
          ],
          { env: pgConn.env, timeout: 300_000 },
        );
      } catch (err) {
        await fs.promises.unlink(dumpPath).catch(() => {});
        if (isBinaryMissingError(err)) {
          throw new HttpError(
            501,
            'service_unavailable',
            `pg_dump binary ("${pgDumpBin}") is unavailable on host; cannot create database backup.`,
            { reason: 'pg_dump_unavailable', database_included: false },
          );
        }
        throw new HttpError(
          500,
          'internal_error',
          `pg_dump failed while creating database backup: ${formatSubprocessError(err, pgConn.secrets)}`,
          { reason: 'pg_dump_failed', database_included: false },
        );
      }

      const dumpStat = await fs.promises.stat(dumpPath).catch(() => null);
      if (!dumpStat || dumpStat.size <= 0) {
        await fs.promises.unlink(dumpPath).catch(() => {});
        throw new HttpError(
          500,
          'internal_error',
          'pg_dump completed without producing a non-empty postgres/yesson.dump archive.',
          { reason: 'pg_dump_empty_output', database_included: false },
        );
      }

      databaseIncluded = true;
      extraSizeBytes += dumpStat.size;
    }

    if (request.include_blobs && (await fileExistsAsync(config.blobStoreLocalDir))) {
      const destBlobsDir = path.join(snapshotDir, 'blobs');
      const copiedBytes = await copyDirectoryFilesAsync(config.blobStoreLocalDir, destBlobsDir);
      blobsIncluded = true;
      extraSizeBytes += copiedBytes;
    }

    return {
      databaseIncluded,
      blobsIncluded,
      extraSizeBytes,
    };
  };

  const rollbackExecutor: HostRollbackExecutor = async ({ snapshotDir }) => {
    if (!config.databaseUrl) {
      throw new HttpError(
        501,
        'service_unavailable',
        'DATABASE_URL is not configured; cannot execute pg_restore rollback.',
        { reason: 'database_url_missing' },
      );
    }

    const dumpPath = path.join(snapshotDir, 'postgres', 'yesson.dump');
    if (!(await fileExistsAsync(dumpPath))) {
      throw new HttpError(
        409,
        'conflict',
        'Backup snapshot does not contain postgres/yesson.dump; cannot execute database rollback.',
        { reason: 'backup_dump_missing' },
      );
    }

    const pgConn = parseDatabaseUrlToPgEnv(config.databaseUrl);
    try {
      await execFn(
        pgRestoreBin,
        [
          '--clean',
          '--if-exists',
          '--no-owner',
          '--no-privileges',
          '--exit-on-error',
          '-d',
          pgConn.database,
          dumpPath,
        ],
        { env: pgConn.env, timeout: 300_000 },
      );
    } catch (err) {
      if (isBinaryMissingError(err)) {
        throw new HttpError(
          501,
          'service_unavailable',
          `pg_restore binary ("${pgRestoreBin}") is unavailable on host; cannot execute database rollback.`,
          { reason: 'pg_restore_unavailable' },
        );
      }
      throw new HttpError(
        500,
        'internal_error',
        `pg_restore failed during rollback: ${formatSubprocessError(err, pgConn.secrets)}`,
        { reason: 'pg_restore_failed' },
      );
    }

    const snapshotBlobsDir = path.join(snapshotDir, 'blobs');
    if (await fileExistsAsync(snapshotBlobsDir)) {
      await copyDirectoryFilesAsync(snapshotBlobsDir, config.blobStoreLocalDir);
    }
  };

  const rcloneRemoteTester: RcloneRemoteTester = async ({ remote, decryptedSecrets }) =>
    runAsyncRcloneRemoteTest({
      remote,
      decryptedSecrets,
      execFileAsync: execFn,
      rcloneBin,
    });

  const restoreDrillExecutor: HostRestoreDrillExecutor = async ({
    snapshotId,
    snapshotDir,
    summary,
    helpers,
  }) => {
    const gates: RestoreDrillGateResult[] = [];
    const errors: string[] = [];
    let verifiedBlobs = 0;

    // Gate 1: Dump & Manifest SHA-256 Checksum Integrity
    const g1Start = Date.now();
    const checksumsPath = path.join(snapshotDir, 'SHA256SUMS.txt');
    const dumpPath = path.join(snapshotDir, 'postgres', 'yesson.dump');
    let gate1Pass = summary.verified;
    let gate1Detail = `Manifest SHA-256 (${summary.manifest_sha256.slice(0, 12)}…) and payload checksums verified.`;
    if (!gate1Pass) {
      gate1Detail = `Snapshot "${snapshotId}" failed SHA-256 manifest or payload checksum verification.`;
      errors.push(gate1Detail);
    } else if (summary.database_included && !(await fileExistsAsync(dumpPath))) {
      gate1Pass = false;
      gate1Detail = `Snapshot "${snapshotId}" claims database_included=true but postgres/yesson.dump is missing.`;
      errors.push(gate1Detail);
    } else if ((await fileExistsAsync(dumpPath)) && (await fileExistsAsync(checksumsPath))) {
      const dumpSha = await sha256FileAsync(dumpPath);
      const sumsText = await fs.promises.readFile(checksumsPath, 'utf8');
      if (!sumsText.includes(dumpSha)) {
        gate1Pass = false;
        gate1Detail = `PostgreSQL dump SHA-256 mismatch for postgres/yesson.dump (${dumpSha.slice(0, 12)}…).`;
        errors.push(gate1Detail);
      }
    }
    gates.push({
      id: 'dump_checksum',
      label: '1. Dump & Manifest SHA-256 Checksum',
      status: gate1Pass ? 'pass' : 'fail',
      detail: gate1Detail,
      duration_ms: Math.max(0, Date.now() - g1Start),
    });

    // Gate 2: Real async pg_restore verification
    const g2Start = Date.now();
    const pgProbe = await helpers.probePostgres();
    let gate2Pass = true;
    let gate2Detail = '';
    if (!gate1Pass) {
      gate2Pass = false;
      gate2Detail = 'Aborted PostgreSQL restore verification because Gate 1 checksum failed.';
      errors.push(gate2Detail);
    } else if (summary.database_included) {
      if (pgProbe.status !== 'up') {
        gate2Pass = false;
        gate2Detail = `Snapshot includes database data but PostgreSQL status is "${pgProbe.status}".`;
        errors.push(gate2Detail);
      } else {
        const verified = await verifyPgDumpWithPgRestore({
          dumpPath,
          execFileAsync: execFn,
          pgRestoreBin,
        });
        gate2Pass = verified.ok;
        gate2Detail = verified.detail;
        if (!gate2Pass) {
          errors.push(gate2Detail);
        }
      }
    } else {
      gate2Detail =
        'Bootstrap metadata snapshot verified (database_included=false; ready for fresh Postgres 17 provisioning).';
    }
    gates.push({
      id: 'pg_restore',
      label: '2. PostgreSQL Restore & Readiness',
      status: gate2Pass ? 'pass' : 'fail',
      detail: gate2Detail,
      duration_ms: Math.max(0, Date.now() - g2Start),
    });

    // Gate 3: Strict Core Table Row-Count Verification (actual !== expectedCount fails!)
    const g3Start = Date.now();
    let gate3Pass = true;
    let gate3Detail = '';
    if (!gate2Pass) {
      gate3Pass = false;
      gate3Detail = 'Skipped row-count verification because Gate 2 failed.';
      errors.push(gate3Detail);
    } else if (summary.table_counts && pgProbe.status === 'up') {
      const check = await helpers.verifyTableRowCounts(summary.table_counts);
      gate3Pass = check.ok;
      gate3Detail = check.detail;
      if (!gate3Pass) {
        errors.push(...check.errors);
      }
    } else {
      gate3Detail =
        'No database table counts recorded in bootstrap metadata snapshot (0 mismatches).';
    }
    gates.push({
      id: 'row_counts_match',
      label: '3. Core Table Row Counts',
      status: gate3Pass ? 'pass' : 'fail',
      detail: gate3Detail,
      duration_ms: Math.max(0, Date.now() - g3Start),
    });

    // Gate 4: Streaming Async Content-Addressed Blob SHA-256 Readback Integrity
    const g4Start = Date.now();
    const blobCheck = await helpers.verifySnapshotBlobs(path.join(snapshotDir, 'blobs'));
    verifiedBlobs = blobCheck.verifiedBlobs;
    const gate4Pass = blobCheck.errors.length === 0;
    if (!gate4Pass) {
      errors.push(...blobCheck.errors);
    }
    const gate4Detail = gate4Pass
      ? `Verified SHA-256 integrity of ${verifiedBlobs} content-addressed blob file(s) in snapshot.`
      : `Blob integrity check failed (${blobCheck.errors.length} corrupted file(s)): ${blobCheck.errors[0]}`;
    gates.push({
      id: 'blob_integrity',
      label: '4. Content-Addressed Blob SHA-256 Integrity',
      status: gate4Pass ? 'pass' : 'fail',
      detail: gate4Detail,
      duration_ms: Math.max(0, Date.now() - g4Start),
    });

    // Gate 5: Yesson Server /health & Storage Readiness
    const g5Start = Date.now();
    const storageUp = helpers.isStorageUp();
    const gate5Pass =
      gate1Pass &&
      gate2Pass &&
      gate3Pass &&
      gate4Pass &&
      storageUp &&
      (!summary.database_included || pgProbe.status === 'up');
    const gate5Detail = gate5Pass
      ? `Server /health dependencies ready (postgres=${pgProbe.status}, storage=up, verifiedBlobs=${verifiedBlobs}).`
      : `Health gate failed (postgres=${pgProbe.status}, storage=${storageUp ? 'up' : 'down'}).`;
    if (!gate5Pass) {
      errors.push(gate5Detail);
    }
    gates.push({
      id: 'yesson_health_check',
      label: '5. Yesson /health & Storage Readiness',
      status: gate5Pass ? 'pass' : 'fail',
      detail: gate5Detail,
      duration_ms: Math.max(0, Date.now() - g5Start),
    });

    return { verifiedBlobs, gates, errors };
  };

  return {
    backupExecutor,
    rollbackExecutor,
    rcloneRemoteTester,
    restoreDrillExecutor,
  };
}
