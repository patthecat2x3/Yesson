import type { Readable, Writable } from 'node:stream';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { type FetchLike, YessonPublicApiClient } from '../api-client.js';
import { createYessonMcpServer } from '../server.js';

export interface StdioMcpOptions {
  apiBaseUrl: string;
  apiToken: string;
  notionVersion?: string;
  fetchImpl?: FetchLike;
  stdin?: Readable;
  stdout?: Writable;
}

export async function startStdioMcpServer(options: StdioMcpOptions): Promise<{
  server: McpServer;
  transport: StdioServerTransport;
  close: () => Promise<void>;
}> {
  const client = new YessonPublicApiClient({
    apiBaseUrl: options.apiBaseUrl,
    token: options.apiToken,
    retrievalChannel: 'mcp_stdio',
    ...(options.notionVersion ? { notionVersion: options.notionVersion } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  const server = createYessonMcpServer(client);
  const transport = new StdioServerTransport(options.stdin, options.stdout);
  await server.connect(transport);

  return {
    server,
    transport,
    close: async () => {
      await server.close();
    },
  };
}
