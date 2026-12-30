import { buildServer } from './app.js';
import { loadConfig } from './config.js';
import { createProductionHostingExecutors } from './modules/hosting/dr-executors.js';

async function main() {
  const config = loadConfig();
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
