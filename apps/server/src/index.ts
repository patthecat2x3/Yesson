import { buildServer } from './app.js';
import { loadConfig } from './config.js';
import { runSafeAutoMigration } from './db/migrate.js';
import { createProductionHostingExecutors } from './modules/hosting/dr-executors.js';

async function main() {
  const config = loadConfig();

  if (config.autoMigrate && config.databaseUrl) {
    const result = await runSafeAutoMigration({
      databaseUrl: config.databaseUrl,
      backupRoot: config.backupRoot,
      appVersion: config.version,
      requireBackup: config.autoMigrateBackup,
    });
    if (result.appliedMigrations.length > 0) {
      console.log(
        `[auto-migrate] applied ${result.appliedMigrations.length} migration(s)` +
          (result.backupPath ? ` (pre-migration backup: ${result.backupPath})` : ''),
      );
    }
  }

  const hosting = createProductionHostingExecutors(config);
  const app = await buildServer({ config, hosting });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down Yesson server');
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: config.host, port: config.port });
}

main().catch((err) => {
  console.error('Failed to start Yesson server:', err);
  process.exit(1);
});
