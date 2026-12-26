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
    const host = getArgValue(args, '--host') ?? process.env['MCP_HOST'] ?? '127.0.0.1';
    const allowedOriginsRaw =
      getArgValue(args, '--allowed-origins') ?? process.env['MCP_ALLOWED_ORIGINS'];
    const allowedHostsRaw =
      getArgValue(args, '--allowed-hosts') ?? process.env['MCP_ALLOWED_HOSTS'];
    const maxBodyBytesRaw = process.env['MCP_MAX_BODY_BYTES'];
    const idleTtlRaw = process.env['MCP_SESSION_IDLE_TTL_MS'];
    const absoluteTtlRaw = process.env['MCP_SESSION_ABSOLUTE_TTL_MS'];
    const maxSessionsRaw = process.env['MCP_MAX_SESSIONS'];
    const expectedAudience = process.env['MCP_EXPECTED_AUDIENCE'];
    const requireExplicitAudience = process.env['MCP_REQUIRE_TOKEN_AUDIENCE'] === 'true';
    const localOnly =
      process.env['YESSON_LOCAL_ONLY'] === 'true' ||
      process.env['YESSON_SECURITY_PRESET'] === 'local_only';

    const parseCsv = (raw: string | undefined): string[] | undefined => {
      if (!raw || raw.trim() === '') return undefined;
      return raw
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
    };
    const parseOptPositiveInt = (raw: string | undefined): number | undefined => {
      if (!raw || raw.trim() === '') return undefined;
      const n = Number(raw);
      return Number.isInteger(n) && n > 0 ? n : undefined;
    };

    const allowedOrigins = parseCsv(allowedOriginsRaw);
    const allowedHosts = parseCsv(allowedHostsRaw);
    const maxBodyBytes = parseOptPositiveInt(maxBodyBytesRaw);
    const sessionIdleTtlMs = parseOptPositiveInt(idleTtlRaw);
    const sessionAbsoluteTtlMs = parseOptPositiveInt(absoluteTtlRaw);
    const maxSessions = parseOptPositiveInt(maxSessionsRaw);

    const running = await createHttpMcpServer({
      apiBaseUrl,
      host,
      port: Number.isFinite(port) ? port : 3002,
      ...(allowedOrigins ? { allowedOrigins } : {}),
      ...(allowedHosts ? { allowedHosts } : {}),
      ...(maxBodyBytes !== undefined ? { maxBodyBytes } : {}),
      ...(sessionIdleTtlMs !== undefined ? { sessionIdleTtlMs } : {}),
      ...(sessionAbsoluteTtlMs !== undefined ? { sessionAbsoluteTtlMs } : {}),
      ...(maxSessions !== undefined ? { maxSessions } : {}),
      ...(expectedAudience ? { expectedAudience } : {}),
      requireExplicitAudience,
      localOnly,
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
