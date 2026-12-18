#!/usr/bin/env node
import { isUuidV7 } from '@yesson/contracts';
import { createBlobStore } from '@yesson/storage';
import { loadConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { ExportMirrorService } from './modules/portability/export-mirror.js';
import { ProjectionsWorker } from './modules/projections/worker.js';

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

  return {
    exitCode: 1,
    output:
      'Usage:\n  yesson projections rebuild [--workspace <uuidv7>]\n  yesson export mirror --workspace <uuidv7> --out <dir>',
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
