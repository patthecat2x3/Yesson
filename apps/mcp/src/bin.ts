#!/usr/bin/env node
import { createHttpMcpServer } from './transports/http.js';
import { startStdioMcpServer } from './transports/stdio.js';

function getArgValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const mode = args[0] === 'http' ? 'http' : 'stdio';
  const apiBaseUrl =
    getArgValue(args, '--api-url') ?? process.env['YESSON_API_URL'] ?? 'http://localhost:3001';

  if (mode === 'http') {
    const portRaw = getArgValue(args, '--port') ?? process.env['MCP_PORT'] ?? '3002';
    const port = Number(portRaw);
    const host = getArgValue(args, '--host') ?? process.env['MCP_HOST'] ?? '0.0.0.0';
    const running = await createHttpMcpServer({
      apiBaseUrl,
      host,
      port: Number.isFinite(port) ? port : 3002,
    });
    console.error(`[yesson-mcp] Streamable HTTP listening at ${running.mcpUrl} -> ${apiBaseUrl}`);

    const shutdown = async () => {
      await running.close();
      process.exit(0);
    };
    process.on('SIGINT', () => void shutdown());
    process.on('SIGTERM', () => void shutdown());
    return;
  }

  const apiToken = getArgValue(args, '--token') ?? process.env['YESSON_API_TOKEN'] ?? '';
  if (!apiToken) {
    console.error(
      '[yesson-mcp] YESSON_API_TOKEN (or --token <bearer-token>) is required for stdio mode.',
    );
    process.exit(1);
  }

  const running = await startStdioMcpServer({
    apiBaseUrl,
    apiToken,
  });

  const shutdown = async () => {
    await running.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('[yesson-mcp] fatal error:', err);
  process.exit(1);
});
