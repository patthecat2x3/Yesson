#!/usr/bin/env node
import { isUuidV7 } from '@yesson/contracts';
import {
  createBlobStore,
  createBlobStoreFromUri,
  migrateBlobs,
  redactBlobStoreUri,
} from '@yesson/storage';
import { buildServer } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { ExportMirrorService } from './modules/portability/export-mirror.js';
import { ProjectionsWorker } from './modules/projections/worker.js';
import { createCryptoKeyring } from './modules/security/crypto-keyring.js';
import { rotateStoredSecrets } from './modules/security/key-rotation.js';
import { validateSecurityPolicyFile } from './modules/security/policy-file-loader.js';

export interface CliResult {
  exitCode: number;
  output: string;
}

export async function runCli(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<CliResult> {
  const [group, command, ...rest] = argv;

  if (group === 'projections' && command === 'rebuild') {
    const databaseUrl = env['DATABASE_URL'];
    if (!databaseUrl) {
      return { exitCode: 1, output: 'Error: DATABASE_URL is required for projections rebuild' };
    }

    let workspaceId: string | undefined;
    for (let i = 0; i < rest.length; i += 1) {
      if (rest[i] === '--workspace' && rest[i + 1]) {
        workspaceId = rest[i + 1];
        i += 1;
      }
    }

    if (workspaceId !== undefined && !isUuidV7(workspaceId)) {
      return {
        exitCode: 1,
        output: `Error: --workspace must be a valid UUIDv7, received "${workspaceId}"`,
      };
    }

    const db = createDatabase(databaseUrl);
    try {
      const worker = new ProjectionsWorker(db);
      const summary = await worker.rebuildAll(workspaceId);
      return {
        exitCode: 0,
        output: JSON.stringify({
          command: 'projections rebuild',
          ...summary,
        }),
      };
    } finally {
      await db.destroy();
    }
  }

  if (group === 'export' && command === 'mirror') {
    const databaseUrl = env['DATABASE_URL'];
    if (!databaseUrl) {
      return { exitCode: 1, output: 'Error: DATABASE_URL is required for export mirror' };
    }

    let workspaceId: string | undefined;
    let outDir: string | undefined;
    for (let i = 0; i < rest.length; i += 1) {
      if (rest[i] === '--workspace' && rest[i + 1]) {
        workspaceId = rest[i + 1];
        i += 1;
      } else if (rest[i] === '--out' && rest[i + 1]) {
        outDir = rest[i + 1];
        i += 1;
      }
    }

    if (!workspaceId || !isUuidV7(workspaceId)) {
      return {
        exitCode: 1,
        output: `Error: --workspace must be a valid UUIDv7, received "${workspaceId ?? ''}"`,
      };
    }

    if (!outDir) {
      return {
        exitCode: 1,
        output: 'Error: --out <dir> is required for export mirror',
      };
    }

    const config = loadConfig(env);
    const blobStore =
      config.storageDriver === 's3'
        ? createBlobStore({
            driver: 's3',
            bucket: config.blobStoreS3Bucket,
            region: config.blobStoreS3Region,
            forcePathStyle: config.blobStoreS3ForcePathStyle,
            ...(config.blobStoreS3Endpoint !== undefined
              ? { endpoint: config.blobStoreS3Endpoint }
              : {}),
            ...(config.blobStoreS3AccessKeyId !== undefined
              ? { accessKeyId: config.blobStoreS3AccessKeyId }
              : {}),
            ...(config.blobStoreS3SecretAccessKey !== undefined
              ? { secretAccessKey: config.blobStoreS3SecretAccessKey }
              : {}),
          })
        : config.storageDriver === 'gdrive'
          ? createBlobStore({
              driver: 'gdrive',
              folderId: config.blobStoreGdriveFolderId,
              ...(config.blobStoreGdriveAccessToken !== undefined
                ? { accessToken: config.blobStoreGdriveAccessToken }
                : {}),
              ...(config.blobStoreGdriveApiBaseUrl !== undefined
                ? { apiBaseUrl: config.blobStoreGdriveApiBaseUrl }
                : {}),
              ...(config.blobStoreGdriveUploadBaseUrl !== undefined
                ? { uploadBaseUrl: config.blobStoreGdriveUploadBaseUrl }
                : {}),
            })
          : createBlobStore({
              driver: 'local-fs',
              rootDir: config.blobStoreLocalDir,
            });

    const db = createDatabase(databaseUrl);
    try {
      const mirrorService = new ExportMirrorService(db, blobStore);
      const result = await mirrorService.exportWorkspaceMirror({
        workspaceId,
        outDir,
      });
      return {
        exitCode: 0,
        output: JSON.stringify({
          command: 'export mirror',
          ...result,
        }),
      };
    } finally {
      await db.destroy();
    }
  }

  if (group === 'storage' && command === 'migrate') {
    let fromUri: string | undefined;
    let toUri: string | undefined;
    let verify = false;
    let dryRun = false;
    let prefix = 'blobs/';
    let concurrency = 4;

    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i];
      if (arg === '--from' && rest[i + 1]) {
        fromUri = rest[i + 1];
        i += 1;
      } else if (arg === '--to' && rest[i + 1]) {
        toUri = rest[i + 1];
        i += 1;
      } else if (arg === '--verify') {
        verify = true;
      } else if (arg === '--dry-run') {
        dryRun = true;
      } else if (arg === '--prefix' && rest[i + 1] !== undefined) {
        prefix = rest[i + 1] ?? '';
        i += 1;
      } else if (arg === '--concurrency' && rest[i + 1]) {
        const parsed = Number(rest[i + 1]);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 32) {
          return {
            exitCode: 1,
            output: `Error: --concurrency must be an integer between 1 and 32, received "${rest[i + 1]}"`,
          };
        }
        concurrency = parsed;
        i += 1;
      }
    }

    if (!fromUri || !toUri) {
      return {
        exitCode: 1,
        output:
          'Error: both --from <driver-uri> and --to <driver-uri> are required for storage migrate',
      };
    }

    try {
      const fromStore = createBlobStoreFromUri(fromUri, env);
      const toStore = createBlobStoreFromUri(toUri, env);
      const result = await migrateBlobs({
        from: fromStore,
        to: toStore,
        prefix,
        verify,
        dryRun,
        concurrency,
      });

      const ok =
        result.failed === 0 && (!verify || dryRun || result.verified === result.totalScanned);
      return {
        exitCode: ok ? 0 : 1,
        output: JSON.stringify({
          command: 'storage migrate',
          from: redactBlobStoreUri(fromUri),
          to: redactBlobStoreUri(toUri),
          ...result,
        }),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        exitCode: 1,
        output: `Error: storage migrate failed: ${message}`,
      };
    }
  }

  if (group === 'security' && command === 'validate-policy') {
    let filePath: string | undefined;
    let runtimeHost: string | undefined;

    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i]!;
      if (arg === '--file' && rest[i + 1]) {
        filePath = rest[i + 1];
        i += 1;
      } else if (arg.startsWith('--file=')) {
        filePath = arg.slice('--file='.length);
      } else if (arg === '--host' && rest[i + 1]) {
        runtimeHost = rest[i + 1];
        i += 1;
      } else if (arg.startsWith('--host=')) {
        runtimeHost = arg.slice('--host='.length);
      }
    }

    const resolvedInput = filePath?.trim() || env['YESSON_SECURITY_POLICY_FILE']?.trim();
    if (!resolvedInput) {
      return {
        exitCode: 1,
        output:
          'Error: --file <path> (or YESSON_SECURITY_POLICY_FILE) is required for security validate-policy',
      };
    }

    const effectiveRuntimeHost = runtimeHost?.trim() || env['HOST']?.trim() || undefined;
    const result = validateSecurityPolicyFile(resolvedInput, {
      ...(effectiveRuntimeHost !== undefined ? { runtimeHost: effectiveRuntimeHost } : {}),
      ...(env['NODE_ENV'] ? { nodeEnv: env['NODE_ENV'] } : {}),
    });

    return {
      exitCode: result.valid ? 0 : 1,
      output: JSON.stringify({
        command: 'security validate-policy',
        ...result,
      }),
    };
  }

  if (group === 'security' && command === 'rotate-keys') {
    const databaseUrl = env['DATABASE_URL'];
    if (!databaseUrl) {
      return { exitCode: 1, output: 'Error: DATABASE_URL is required for security rotate-keys' };
    }

    let toKid: string | undefined;
    let workspaceId: string | undefined;
    let dryRun = false;
    let batchSize = 100;

    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i];
      if ((arg === '--to-kid' || arg === '--kid') && rest[i + 1]) {
        toKid = rest[i + 1];
        i += 1;
      } else if (arg === '--workspace' && rest[i + 1]) {
        workspaceId = rest[i + 1];
        i += 1;
      } else if (arg === '--dry-run') {
        dryRun = true;
      } else if (arg === '--batch-size' && rest[i + 1]) {
        const parsed = Number(rest[i + 1]);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1_000) {
          return {
            exitCode: 1,
            output: `Error: --batch-size must be an integer between 1 and 1000, received "${rest[i + 1]}"`,
          };
        }
        batchSize = parsed;
        i += 1;
      }
    }

    if (workspaceId !== undefined && !isUuidV7(workspaceId)) {
      return {
        exitCode: 1,
        output: `Error: --workspace must be a valid UUIDv7, received "${workspaceId}"`,
      };
    }

    const effectiveEnv: NodeJS.ProcessEnv = {
      ...env,
      ...(toKid ? { ENCRYPTION_ACTIVE_KID: toKid } : {}),
    };

    let config;
    let keyring;
    try {
      config = loadConfig(effectiveEnv);
      keyring = createCryptoKeyring({
        authSecret: config.authSecret,
        encryptionKeys: config.encryptionKeys,
        activeKid: toKid ?? config.encryptionActiveKid,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        exitCode: 1,
        output: `Error: security rotate-keys configuration invalid: ${message}`,
      };
    }

    const db = createDatabase(databaseUrl);
    try {
      const summary = await rotateStoredSecrets(db, keyring, {
        // Hosting secrets belong to the server, not to a workspace.
        ...(workspaceId ? { workspaceId } : { hostDataDir: config.localDataDir }),
        dryRun,
        batchSize,
      });
      return {
        exitCode: summary.total_failed === 0 ? 0 : 1,
        output: JSON.stringify({
          command: 'security rotate-keys',
          ...summary,
        }),
      };
    } finally {
      await db.destroy();
    }
  }

  if (group === 'health') {
    const config = loadConfig({ ...env, NODE_ENV: 'test' });
    const app = await buildServer({
      config: {
        ...config,
        nodeEnv: 'test',
        enablePgBoss: false,
        enableHocuspocus: false,
        exportMirrorEnabled: false,
      },
      enableReminderScheduler: false,
      enableNotificationWorker: false,
    });
    try {
      const res = await app.inject({ method: 'GET', url: '/health' });
      const body = res.json() as {
        status?: string;
        checks?: { postgres?: string; storage?: string; valkey?: string };
      };
      const ok =
        res.statusCode === 200 &&
        body.status === 'ok' &&
        body.checks?.postgres === 'up' &&
        body.checks?.storage === 'up';
      return {
        exitCode: ok ? 0 : 1,
        output: JSON.stringify({
          command: 'health',
          statusCode: res.statusCode,
          ...body,
        }),
      };
    } finally {
      await app.close();
    }
  }

  return {
    exitCode: 1,
    output:
      'Usage:\n  yesson health\n  yesson projections rebuild [--workspace <uuidv7>]\n  yesson export mirror --workspace <uuidv7> --out <dir>\n  yesson storage migrate --from <driver-uri> --to <driver-uri> [--verify] [--prefix <prefix>] [--concurrency <1-32>] [--dry-run]\n  yesson security validate-policy --file <path> [--host <host>]\n  yesson security rotate-keys [--to-kid <kid>] [--workspace <uuidv7>] [--dry-run] [--batch-size <1-1000>]',
  };
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('cli.ts') || process.argv[1].endsWith('cli.js'));

if (isDirectExecution) {
  runCli(process.argv.slice(2))
    .then((res) => {
      if (res.exitCode === 0) {
        console.log(res.output);
      } else {
        console.error(res.output);
      }
      process.exit(res.exitCode);
    })
    .catch((err) => {
      console.error('[yesson cli] fatal:', err);
      process.exit(1);
    });
}
