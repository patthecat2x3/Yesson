import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_MCP_MAX_BODY_BYTES,
  DEFAULT_MCP_SESSION_ABSOLUTE_TTL_MS,
  DEFAULT_MCP_SESSION_IDLE_TTL_MS,
  type RunningHttpMcpServer,
  createHttpMcpServer,
} from './http.js';

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' }), 'utf8').toString(
    'base64url',
  );
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${header}.${body}.dummy-signature`;
}

function makeInitializePayload(id = 1): Record<string, unknown> {
  return {
    jsonrpc: '2.0',
    id,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'mcp-hardening-test', version: '1.0.0' },
    },
  };
}

function makePingPayload(id = 2): Record<string, unknown> {
  return {
    jsonrpc: '2.0',
    id,
    method: 'ping',
  };
}

async function rawHttpRequest(params: {
  port: number;
  path: string;
  method: string;
  headers?: Record<string, string>;
  bodyChunks?: Buffer[];
}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: params.port,
        path: params.path,
        method: params.method,
        headers: params.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (params.bodyChunks) {
      for (const chunk of params.bodyChunks) {
        req.write(chunk);
      }
    }
    req.end();
  });
}

describe('P-M14-01: MCP Streamable HTTP Transport Hardening', () => {
  const servers: RunningHttpMcpServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const srv = servers.pop();
      if (srv) await srv.close();
    }
  });

  const mockValidApiFetch =
    (meOverrides: Record<string, unknown> = {}) =>
    async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/v1/users/me')) {
        return new Response(
          JSON.stringify({
            object: 'user',
            id: '01950000-0000-7000-8000-000000000001',
            type: 'bot',
            name: 'Yesson MCP Bot',
            ...meOverrides,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ object: 'list', results: [], has_more: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

  it('1. Rejects DNS-rebinding Host/Origin headers and enforces allowlisted CORS without wildcard *', async () => {
    expect(DEFAULT_MCP_MAX_BODY_BYTES).toBe(1024 * 1024);
    expect(DEFAULT_MCP_SESSION_IDLE_TTL_MS).toBe(30 * 60 * 1000);
    expect(DEFAULT_MCP_SESSION_ABSOLUTE_TTL_MS).toBe(4 * 60 * 60 * 1000);

    // Wildcard '*' MUST throw fail-closed
    await expect(
      createHttpMcpServer({
        apiBaseUrl: 'http://127.0.0.1:3001',
        host: '127.0.0.1',
        port: 0,
        allowedOrigins: ['*'],
        fetchImpl: mockValidApiFetch(),
      }),
    ).rejects.toThrow(/Wildcard "\*" is forbidden/);

    const allowedOrigin = 'https://mcp-client.yesson.test';
    const srv = await createHttpMcpServer({
      apiBaseUrl: 'http://127.0.0.1:3001',
      host: '127.0.0.1',
      port: 0,
      allowedOrigins: [allowedOrigin],
      fetchImpl: mockValidApiFetch(),
    });
    servers.push(srv);

    // 1a. DNS-rebinding Host header rejected with 403
    const reboundHostRes = await rawHttpRequest({
      port: srv.port,
      path: '/mcp',
      method: 'POST',
      headers: {
        Host: 'rebind.attacker.test:3002',
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
      bodyChunks: [Buffer.from(JSON.stringify(makeInitializePayload()))],
    });
    expect(reboundHostRes.status).toBe(403);
    expect(reboundHostRes.headers['access-control-allow-origin']).toBeUndefined();

    // 1b. Disallowed Origin rejected with 403 and NO ACAO: *
    const evilOriginRes = await fetch(srv.mcpUrl, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.attacker.test',
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(makeInitializePayload()),
    });
    expect(evilOriginRes.status).toBe(403);
    expect(evilOriginRes.headers.get('access-control-allow-origin')).toBeNull();

    // 1c. Origin: null rejected with 403
    const nullOriginRes = await fetch(srv.mcpUrl, {
      method: 'POST',
      headers: {
        Origin: 'null',
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(makeInitializePayload()),
    });
    expect(nullOriginRes.status).toBe(403);

    // 1d. Disallowed OPTIONS preflight rejected with 403
    const evilPreflight = await fetch(srv.mcpUrl, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.attacker.test' },
    });
    expect(evilPreflight.status).toBe(403);
    expect(evilPreflight.headers.get('access-control-allow-origin')).toBeNull();

    // 1e. Allowlisted Origin OPTIONS preflight returns 204 + exact ACAO + Vary: Origin
    const goodPreflight = await fetch(srv.mcpUrl, {
      method: 'OPTIONS',
      headers: { Origin: allowedOrigin },
    });
    expect(goodPreflight.status).toBe(204);
    expect(goodPreflight.headers.get('access-control-allow-origin')).toBe(allowedOrigin);
    expect(goodPreflight.headers.get('vary')).toBe('Origin');

    // 1f. Allowlisted Origin initialize succeeds with exact ACAO
    const goodInit = await fetch(srv.mcpUrl, {
      method: 'POST',
      headers: {
        Origin: allowedOrigin,
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(makeInitializePayload()),
    });
    expect(goodInit.status).toBe(200);
    expect(goodInit.headers.get('access-control-allow-origin')).toBe(allowedOrigin);
    expect(goodInit.headers.get('mcp-session-id')).toBeTruthy();
  });

  it('2. Rejects oversized MCP payloads (> 1 MiB default and streaming chunked overflow) with 413', async () => {
    const srvDefault = await createHttpMcpServer({
      apiBaseUrl: 'http://127.0.0.1:3001',
      host: '127.0.0.1',
      port: 0,
      fetchImpl: mockValidApiFetch(),
    });
    servers.push(srvDefault);

    // Default 1 MiB cap rejects 1.1 MiB payload with 413
    const overOneMib = JSON.stringify({
      ...makeInitializePayload(),
      padding: 'A'.repeat(1024 * 1024 + 1024),
    });
    const overRes = await fetch(srvDefault.mcpUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: overOneMib,
    });
    expect(overRes.status).toBe(413);

    // Chunked transfer encoding (no Content-Length header) still enforces streaming byte cap
    const srvSmallCap = await createHttpMcpServer({
      apiBaseUrl: 'http://127.0.0.1:3001',
      host: '127.0.0.1',
      port: 0,
      maxBodyBytes: 512,
      fetchImpl: mockValidApiFetch(),
    });
    servers.push(srvSmallCap);

    const chunkedOverflow = await rawHttpRequest({
      port: srvSmallCap.port,
      path: '/mcp',
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
        'Transfer-Encoding': 'chunked',
      },
      bodyChunks: [
        Buffer.from('{"jsonrpc":"2.0","id":1,"data":"'),
        Buffer.from('x'.repeat(400)),
        Buffer.from('y'.repeat(400)),
        Buffer.from('"}'),
      ],
    });
    expect(chunkedOverflow.status).toBe(413);
  });

  it('3. Enforces session idle TTL (30m), absolute TTL (4h), max concurrent sessions cap, and automatic sweeper', async () => {
    let nowMs = 1_700_000_000_000;
    const srv = await createHttpMcpServer({
      apiBaseUrl: 'http://127.0.0.1:3001',
      host: '127.0.0.1',
      port: 0,
      maxSessions: 2,
      sessionIdleTtlMs: 30 * 60 * 1000,
      sessionAbsoluteTtlMs: 4 * 60 * 60 * 1000,
      sessionSweepIntervalMs: 60_000,
      now: () => nowMs,
      fetchImpl: mockValidApiFetch(),
    });
    servers.push(srv);

    const initSession = async (token: string) =>
      fetch(srv.mcpUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify(makeInitializePayload()),
      });

    // Open 2 sessions (reaching maxSessions=2)
    const s1Res = await initSession('tok-1');
    expect(s1Res.status).toBe(200);
    const sid1 = s1Res.headers.get('mcp-session-id')!;
    expect(sid1).toBeTruthy();

    const s2Res = await initSession('tok-2');
    expect(s2Res.status).toBe(200);
    const sid2 = s2Res.headers.get('mcp-session-id')!;
    expect(srv.getActiveSessionCount()).toBe(2);

    // 3rd concurrent session rejected with 429
    const s3Blocked = await initSession('tok-3');
    expect(s3Blocked.status).toBe(429);

    // Advance 20m (< 30m idle) -> ping s1 refreshes its idle timestamp
    nowMs += 20 * 60 * 1000;
    const s1Ping = await fetch(srv.mcpUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-1',
        'Mcp-Session-Id': sid1,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(makePingPayload()),
    });
    expect(s1Ping.status).toBe(200);

    // Advance another 15m -> s2 has been idle 35m (> 30m) while s1 was idle only 15m
    nowMs += 15 * 60 * 1000;
    const sweptCount = await srv.sweepExpiredSessions();
    expect(sweptCount).toBe(1);
    expect(srv.getActiveSessionCount()).toBe(1);

    // s2 is now expired (404)
    const s2Expired = await fetch(srv.mcpUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-2',
        'Mcp-Session-Id': sid2,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(makePingPayload()),
    });
    expect(s2Expired.status).toBe(404);

    // Because s2 was swept, a new session can now be opened
    const s3Allowed = await initSession('tok-3');
    expect(s3Allowed.status).toBe(200);

    // Keep s1 active in 15m hops (< 30m idle TTL) past 4h absolute TTL -> MUST expire after 4h
    // Note: s1 was last active at t = 20m and current clock is t = 35m (15m idle).
    // Advancing 10m first brings clock to t = 45m (25m idle < 30m), then 15m hops up to t = 255m (> 240m).
    const startMs = 1_700_000_000_000;
    const hopMinutes = [10, ...Array.from({ length: 14 }, () => 15)];
    let expiredObserved = false;
    for (let i = 0; i < hopMinutes.length; i += 1) {
      nowMs += hopMinutes[i]! * 60 * 1000;
      const keepAlive = await fetch(srv.mcpUrl, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-1',
          'Mcp-Session-Id': sid1,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify(makePingPayload(10 + i)),
      });
      if (nowMs - startMs <= 4 * 60 * 60 * 1000) {
        expect(keepAlive.status).toBe(200);
      } else {
        expect(keepAlive.status).toBe(404);
        expiredObserved = true;
      }
    }
    expect(expiredObserved).toBe(true);
  });

  it('4. Enforces audience-bound token verification (JWT aud and upstream audience claims)', async () => {
    const nowMs = 1_700_000_000_000;
    const expectedAudience = 'https://mcp.yesson.test/mcp';
    const srv = await createHttpMcpServer({
      apiBaseUrl: 'http://127.0.0.1:3001',
      host: '127.0.0.1',
      port: 0,
      resourceBaseUrl: 'https://mcp.yesson.test',
      expectedAudience,
      requireExplicitAudience: true,
      now: () => nowMs,
      fetchImpl: mockValidApiFetch(),
    });
    servers.push(srv);

    // 4a. JWT bound to wrong audience rejected (401)
    const wrongAudJwt = makeJwt({
      sub: 'bot-1',
      aud: 'https://other-service.example.com/mcp',
      exp: Math.floor(nowMs / 1000) + 3600,
    });
    const wrongAudRes = await fetch(srv.mcpUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${wrongAudJwt}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(makeInitializePayload()),
    });
    expect(wrongAudRes.status).toBe(401);

    // 4b. Expired JWT rejected (401)
    const expiredJwt = makeJwt({
      sub: 'bot-1',
      aud: expectedAudience,
      exp: Math.floor(nowMs / 1000) - 10,
    });
    const expiredRes = await fetch(srv.mcpUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${expiredJwt}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(makeInitializePayload()),
    });
    expect(expiredRes.status).toBe(401);

    // 4c. Opaque token lacking explicit audience rejected when requireExplicitAudience=true
    const opaqueNoAudRes = await fetch(srv.mcpUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer opaque-no-aud',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(makeInitializePayload()),
    });
    expect(opaqueNoAudRes.status).toBe(401);

    // 4d. JWT bound to exact expectedAudience succeeds (200)
    const validJwt = makeJwt({
      sub: 'bot-1',
      aud: expectedAudience,
      exp: Math.floor(nowMs / 1000) + 3600,
    });
    const validRes = await fetch(srv.mcpUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${validJwt}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(makeInitializePayload()),
    });
    expect(validRes.status).toBe(200);
    expect(validRes.headers.get('mcp-session-id')).toBeTruthy();

    // 4e. Upstream `/v1/users/me` returning mismatched audience is rejected (401)
    const srvUpstreamAud = await createHttpMcpServer({
      apiBaseUrl: 'http://127.0.0.1:3001',
      host: '127.0.0.1',
      port: 0,
      expectedAudience,
      fetchImpl: mockValidApiFetch({ audience: 'https://wrong-resource.example.com/mcp' }),
    });
    servers.push(srvUpstreamAud);

    const upstreamMismatch = await fetch(srvUpstreamAud.mcpUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer opaque-wrong-aud',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(makeInitializePayload()),
    });
    expect(upstreamMismatch.status).toBe(401);
  });

  it('5. Refuses remote MCP Streamable HTTP startup when local_only security mode is active (P-M14-02)', async () => {
    await expect(
      createHttpMcpServer({
        apiBaseUrl: 'http://127.0.0.1:3001',
        host: '127.0.0.1',
        port: 0,
        localOnly: true,
        fetchImpl: mockValidApiFetch(),
      }),
    ).rejects.toThrow(/local_only/i);

    const prevLocalOnly = process.env['YESSON_LOCAL_ONLY'];
    try {
      process.env['YESSON_LOCAL_ONLY'] = 'true';
      await expect(
        createHttpMcpServer({
          apiBaseUrl: 'http://127.0.0.1:3001',
          host: '127.0.0.1',
          port: 0,
          fetchImpl: mockValidApiFetch(),
        }),
      ).rejects.toThrow(/local_only/i);
    } finally {
      if (prevLocalOnly === undefined) {
        delete process.env['YESSON_LOCAL_ONLY'];
      } else {
        process.env['YESSON_LOCAL_ONLY'] = prevLocalOnly;
      }
    }
  });

  it('6. Enforces sliding-window rate limiting on /mcp with 429, Retry-After and X-RateLimit-* headers (P-M15-01)', async () => {
    let clockMs = 1_750_000_000_000;
    const srv = await createHttpMcpServer({
      apiBaseUrl: 'http://127.0.0.1:3001',
      host: '127.0.0.1',
      port: 0,
      now: () => clockMs,
      rateLimit: {
        maxRequests: 2,
        windowMs: 30_000,
        valkeyUrl: '',
        now: () => clockMs,
      },
      fetchImpl: mockValidApiFetch(),
    });
    servers.push(srv);

    const reqInit = {
      method: 'POST',
      headers: {
        Authorization: 'Bearer mcp-rl-test-token',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(makeInitializePayload()),
    };

    const r1 = await fetch(srv.mcpUrl, reqInit);
    expect(r1.status).toBe(200);
    expect(r1.headers.get('x-ratelimit-limit')).toBe('2');
    expect(r1.headers.get('x-ratelimit-remaining')).toBe('1');

    const r2 = await fetch(srv.mcpUrl, reqInit);
    expect(r2.status).toBe(200);
    expect(r2.headers.get('x-ratelimit-remaining')).toBe('0');

    const r3 = await fetch(srv.mcpUrl, reqInit);
    expect(r3.status).toBe(429);
    expect(Number(r3.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(r3.headers.get('x-ratelimit-remaining')).toBe('0');

    // Window slides forward -> request allowed again
    clockMs += 30_001;
    const r4 = await fetch(srv.mcpUrl, reqInit);
    expect(r4.status).toBe(200);
  });

  it('7. Serves RFC 9728 Protected Resource Metadata (root + /mcp path) and RFC 8414 Authorization Server Metadata with read_retrieval & read-only defaults (P-M20-01)', async () => {
    const srv = await createHttpMcpServer({
      apiBaseUrl: 'https://api.yesson.test',
      resourceBaseUrl: 'https://mcp.yesson.test',
      host: '127.0.0.1',
      port: 0,
      fetchImpl: mockValidApiFetch(),
    });
    servers.push(srv);

    // 7a. Root RFC 9728 Protected Resource Metadata
    const prmRoot = await fetch(`${srv.url}/.well-known/oauth-protected-resource`);
    expect(prmRoot.status).toBe(200);
    const prmRootJson = (await prmRoot.json()) as {
      resource: string;
      authorization_servers: string[];
      bearer_methods_supported: string[];
      scopes_supported: string[];
      default_read_only_scopes: string[];
      resource_documentation: string;
    };
    expect(prmRootJson).toMatchObject({
      resource: 'https://mcp.yesson.test/mcp',
      authorization_servers: ['https://api.yesson.test'],
      bearer_methods_supported: ['header'],
      resource_documentation: 'https://api.yesson.test/docs/api',
      default_read_only_scopes: ['read_content', 'read_comments', 'read_retrieval'],
    });
    expect(prmRootJson.scopes_supported).toContain('read_retrieval');

    // 7b. Path-inserted RFC 9728 §3.1 Protected Resource Metadata (`/.well-known/oauth-protected-resource/mcp`)
    const prmMcp = await fetch(`${srv.url}/.well-known/oauth-protected-resource/mcp`);
    expect(prmMcp.status).toBe(200);
    expect(await prmMcp.json()).toEqual(prmRootJson);

    // 7c. RFC 8414 Authorization Server Metadata
    const asMeta = await fetch(`${srv.url}/.well-known/oauth-authorization-server`);
    expect(asMeta.status).toBe(200);
    const asMetaJson = (await asMeta.json()) as {
      issuer: string;
      authorization_endpoint: string;
      token_endpoint: string;
      revocation_endpoint: string;
      code_challenge_methods_supported: string[];
      scopes_supported: string[];
      default_read_only_scopes: string[];
    };
    expect(asMetaJson).toMatchObject({
      issuer: 'https://api.yesson.test',
      authorization_endpoint: 'https://api.yesson.test/oauth/authorize',
      token_endpoint: 'https://api.yesson.test/oauth/token',
      revocation_endpoint: 'https://api.yesson.test/oauth/revoke',
      code_challenge_methods_supported: ['S256'],
      default_read_only_scopes: ['read_content', 'read_comments', 'read_retrieval'],
    });
    expect(asMetaJson.scopes_supported).toContain('read_retrieval');

    // 7d. Unauthenticated /mcp challenge advertises RFC 9728 resource_metadata URL
    const unauth = await fetch(srv.mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeInitializePayload()),
    });
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get('www-authenticate')).toContain(
      'resource_metadata="https://mcp.yesson.test/.well-known/oauth-protected-resource"',
    );
  });
});
