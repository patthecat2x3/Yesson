import { buildOpenApiDocument } from '@yesson/contracts';

export const MCP_SERVER_NAME = 'yesson-mcp';
export const MCP_SERVER_VERSION = '0.1.0';

export function getMcpBootstrapInfo() {
  const openapi = buildOpenApiDocument({ version: MCP_SERVER_VERSION });
  return {
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
    apiTitle: openapi.info.title,
  };
}
