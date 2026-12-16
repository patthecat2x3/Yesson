#!/usr/bin/env node
import { isUuidV7 } from '@yesson/contracts';
import { createDatabase } from './db/client.js';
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

  return {
    exitCode: 1,
    output: 'Usage: yesson projections rebuild [--workspace <uuidv7>]',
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
