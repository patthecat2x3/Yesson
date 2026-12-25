import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { type FetchLike, YessonApiClientError, YessonPublicApiClient } from '../api-client.js';
import { MCP_SERVER_NAME, MCP_SERVER_VERSION, createYessonMcpServer } from '../server.js';

export interface HttpMcpServerOptions {
  apiBaseUrl: string;
  host?: string;
  port?: number;
  resourceBaseUrl?: string;
  notionVersion?: string;
  fetchImpl?: FetchLike;
}

export interface RunningHttpMcpServer {
  httpServer: http.Server;
  host: string;
  port: number;
  url: string;
  mcpUrl: string;
  close: () => Promise<void>;
}

interface ActiveMcpSession {
  server: McpServer;
  transport: StreamableHTTPServerTransport;
  tokenHash: string;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function extractBearer(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const m = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return m && m[1] ? m[1].trim() : null;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return undefined;
  return JSON.parse(raw) as unknown;
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  const raw = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    ...extraHeaders,
  });
  res.end(raw);
}

export async function createHttpMcpServer(
  options: HttpMcpServerOptions,
): Promise<RunningHttpMcpServer> {
  const apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, '');
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 3002;
  const sessions = new Map<string, ActiveMcpSession>();

  let resolvedBaseUrl = options.resourceBaseUrl?.replace(/\/+$/, '') ?? '';

  const httpServer = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? '/', resolvedBaseUrl || `http://${host}:${requestedPort}`);
      const pathname = reqUrl.pathname;
      const resourceOrigin =
        resolvedBaseUrl || `${reqUrl.protocol}//${req.headers.host ?? `${host}:${requestedPort}`}`;
      const resourceMetadataUrl = `${resourceOrigin}/.well-known/oauth-protected-resource`;

      // Basic CORS for remote MCP clients
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader(
        'access-control-allow-headers',
        'Authorization, Content-Type, Accept, Mcp-Session-Id, Last-Event-ID',
      );
      res.setHeader('access-control-expose-headers', 'Mcp-Session-Id');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      if (pathname === '/health' && req.method === 'GET') {
        sendJson(res, 200, {
          status: 'ok',
          service: MCP_SERVER_NAME,
          version: MCP_SERVER_VERSION,
          transport: 'streamable-http',
        });
        return;
      }

      // RFC 9728 Protected Resource Metadata (OAuth 2.1 discovery for MCP clients)
      if (pathname === '/.well-known/oauth-protected-resource' && req.method === 'GET') {
        sendJson(res, 200, {
          resource: `${resourceOrigin}/mcp`,
          authorization_servers: [apiBaseUrl],
          bearer_methods_supported: ['header'],
          scopes_supported: [
            'read_content',
            'insert_content',
            'update_content',
            'read_comments',
            'insert_comments',
            'read_user_info_no_email',
            'read_user_info_with_email',
          ],
        });
        return;
      }

      if (pathname === '/.well-known/oauth-authorization-server' && req.method === 'GET') {
        sendJson(res, 200, {
          issuer: apiBaseUrl,
          authorization_endpoint: `${apiBaseUrl}/oauth/authorize`,
          token_endpoint: `${apiBaseUrl}/oauth/token`,
          revocation_endpoint: `${apiBaseUrl}/oauth/revoke`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
        });
        return;
      }

      if (pathname !== '/mcp') {
        sendJson(res, 404, {
          error: 'not_found',
          message: `Route ${req.method} ${pathname} not found`,
        });
        return;
      }

      // Authenticate Bearer token (supports both internal secrets and OAuth 2.1 access tokens)
      const bearerToken = extractBearer(req.headers.authorization);
      if (!bearerToken) {
        sendJson(
          res,
          401,
          {
            error: 'unauthorized',
            message: 'Missing Authorization: Bearer <token> header',
          },
          {
            'www-authenticate': `Bearer realm="yesson-mcp", resource_metadata="${resourceMetadataUrl}"`,
          },
        );
        return;
      }

      const apiClient = new YessonPublicApiClient({
        apiBaseUrl,
        token: bearerToken,
        ...(options.notionVersion ? { notionVersion: options.notionVersion } : {}),
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });

      try {
        await apiClient.getMe();
      } catch (err) {
        const status = err instanceof YessonApiClientError && err.status === 403 ? 403 : 401;
        sendJson(
          res,
          status,
          {
            error: err instanceof YessonApiClientError ? err.code : 'unauthorized',
            message: err instanceof Error ? err.message : 'Invalid or revoked Bearer token',
          },
          status === 401
            ? {
                'www-authenticate': `Bearer realm="yesson-mcp", error="invalid_token", resource_metadata="${resourceMetadataUrl}"`,
              }
            : {},
        );
        return;
      }

      const tokenHash = hashToken(bearerToken);
      const rawSessionId = req.headers['mcp-session-id'];
      const sessionId = Array.isArray(rawSessionId) ? rawSessionId[0] : rawSessionId;

      if (req.method === 'POST') {
        let parsedBody: unknown;
        try {
          parsedBody = await readJsonBody(req);
        } catch {
          sendJson(res, 400, {
            jsonrpc: '2.0',
            error: { code: -32700, message: 'Parse error: invalid JSON body' },
            id: null,
          });
          return;
        }

        if (sessionId) {
          const existing = sessions.get(sessionId);
          if (!existing || existing.tokenHash !== tokenHash) {
            sendJson(res, 404, {
              jsonrpc: '2.0',
              error: { code: -32001, message: 'Session not found' },
              id: null,
            });
            return;
          }
          await existing.transport.handleRequest(req, res, parsedBody);
          return;
        }

        if (!isInitializeRequest(parsedBody)) {
          sendJson(res, 400, {
            jsonrpc: '2.0',
            error: {
              code: -32000,
              message: 'Bad Request: missing Mcp-Session-Id or initialize request',
            },
            id: null,
          });
          return;
        }

        const mcpServer = createYessonMcpServer(apiClient);
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => crypto.randomUUID(),
          onsessioninitialized: (sid) => {
            sessions.set(sid, { server: mcpServer, transport, tokenHash });
          },
        });

        transport.onclose = () => {
          if (transport.sessionId) {
            sessions.delete(transport.sessionId);
          }
        };

        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, parsedBody);
        return;
      }

      if (req.method === 'GET' || req.method === 'DELETE') {
        if (!sessionId) {
          sendJson(res, 400, {
            error: 'validation_error',
            message: 'Mcp-Session-Id header is required',
          });
          return;
        }
        const existing = sessions.get(sessionId);
        if (!existing || existing.tokenHash !== tokenHash) {
          sendJson(res, 404, { error: 'not_found', message: 'Session not found' });
          return;
        }
        await existing.transport.handleRequest(req, res);
        if (req.method === 'DELETE') {
          sessions.delete(sessionId);
        }
        return;
      }

      sendJson(res, 405, {
        error: 'method_not_allowed',
        message: `Method ${req.method} not allowed`,
      });
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 500, {
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : 'Internal MCP server error',
          },
          id: null,
        });
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(requestedPort, host, () => {
      httpServer.removeListener('error', reject);
      resolve();
    });
  });

  const addr = httpServer.address() as AddressInfo;
  const boundPort = addr.port;
  const url = `http://${host}:${boundPort}`;
  if (!resolvedBaseUrl) {
    resolvedBaseUrl = url;
  }

  return {
    httpServer,
    host,
    port: boundPort,
    url,
    mcpUrl: `${url}/mcp`,
    close: async () => {
      for (const session of sessions.values()) {
        try {
          await session.transport.close();
          await session.server.close();
        } catch {
          // ignore shutdown errors
        }
      }
      sessions.clear();
      await new Promise<void>((resolve, reject) => {
        httpServer.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    },
  };
}
