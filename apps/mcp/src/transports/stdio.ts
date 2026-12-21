import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { type FetchLike, YessonPublicApiClient } from '../api-client.js';
import { createYessonMcpServer } from '../server.js';

export interface StdioMcpOptions {
  apiBaseUrl: string;
  apiToken: string;
  notionVersion?: string;
  fetchImpl?: FetchLike;
}

export async function startStdioMcpServer(options: StdioMcpOptions): Promise<{
  server: McpServer;
  transport: StdioServerTransport;
  close: () => Promise<void>;
}> {
  const client = new YessonPublicApiClient({
    apiBaseUrl: options.apiBaseUrl,
    token: options.apiToken,
    ...(options.notionVersion ? { notionVersion: options.notionVersion } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  const server = createYessonMcpServer(client);
  const transport = new StdioServerTransport();
  await server.connect(transport);

  return {
    server,
    transport,
    close: async () => {
      await server.close();
    },
  };
}
