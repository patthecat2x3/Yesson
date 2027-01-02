import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  AuthSessionResponseSchema,
  TestTranslationConnectionResponseSchema,
  TranslateContentResponseSchema,
  WorkspaceTranslationConfigSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { type Kysely, sql } from 'kysely';
import { Writable } from 'node:stream';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type BuildServerOptions, buildServer } from './app.js';
import type { ServerConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { AuditLogWorker } from './modules/audit/worker.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import { createCryptoKeyring } from './modules/security/crypto-keyring.js';
import { rotateStoredSecrets } from './modules/security/key-rotation.js';
import { buildToolArguments } from './modules/translation/adapters/external-mcp.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';
const SECRET = 'yesson-test-auth-secret-p-m23e-06-32-bytes-minimum';
const API_KEY = 'plain-provider-key-4f9c';
const PUBLIC_DNS = async () => [{ address: '93.184.216.34', family: 4 }];

interface Account {
  id: string;
  cookie: string;
}

interface RecordedRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

describe('P-M23E-06 — Opt-in content translation', () => {
  let db: Kysely<Database>;
  let app: FastifyInstance;
  let owner: Account;
  let member: Account;
  let guest: Account;
  let outsider: Account;
  let workspaceId: string;
  let pageId: string;
  const openApps: FastifyInstance[] = [];
  const openServers: http.Server[] = [];
  const logLines: string[] = [];
  /** Requests that would have left the server. */
  const outbound: Array<{ url: string; init: RequestInit | undefined }> = [];

  const answerWith =
    (reply: () => Response) =>
    async (url: string, init?: RequestInit): Promise<Response> => {
      outbound.push({ url, init });
      return reply();
    };

  async function start(
    config: Partial<ServerConfig> = {},
    translationOptions: BuildServerOptions['translationOptions'] = {},
  ): Promise<FastifyInstance> {
    const server = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        requireAuth: true,
        logLevel: 'trace',
        ...config,
      },
      authAdapter: new BetterAuthAdapter({
        db,
        secret: SECRET,
        baseUrl: 'http://localhost:3001',
      }),
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAuditLogWorker: false,
      loggerStream: new Writable({
        write(chunk, _encoding, done) {
          logLines.push(String(chunk));
          done();
        },
      }),
      translationOptions: {
        resolveDns: PUBLIC_DNS,
        fetchImpl: answerWith(() => Response.json({ translatedText: ['Xin chào'] })),
        ...translationOptions,
      },
    });
    openApps.push(server);
    return server;
  }

  /** A server in local-only mode that really connects to services on this computer. */
  const startLocalOnly = (translationOptions: BuildServerOptions['translationOptions'] = {}) =>
    start(
      { localOnly: true, host: '127.0.0.1' },
      { resolveDns: undefined, fetchImpl: undefined, ...translationOptions },
    );

  async function startService(handler: http.RequestListener): Promise<string> {
    const server = http.createServer(handler);
    openServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  /** A service that records what it receives and answers with `reply`. */
  async function startJsonService(
    reply: (request: RecordedRequest) => { status?: number; headers?: object; body?: unknown },
  ): Promise<{ url: string; requests: RecordedRequest[] }> {
    const requests: RecordedRequest[] = [];
    const url = await startService((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += String(chunk)));
      req.on('end', () => {
        const recorded = { method: req.method!, url: req.url!, headers: req.headers, body };
        requests.push(recorded);
        const answer = reply(recorded);
        res.writeHead(answer.status ?? 200, {
          'content-type': 'application/json',
          ...answer.headers,
        });
        res.end(JSON.stringify(answer.body ?? {}));
      });
    });
    return { url, requests };
  }

  function send(
    server: FastifyInstance,
    account: Account | null,
    method: 'GET' | 'PUT' | 'POST' | 'PATCH',
    url: string,
    payload?: Record<string, unknown>,
  ) {
    return server.inject({
      method,
      url,
      headers: account ? { cookie: account.cookie } : {},
      ...(payload ? { payload } : {}),
    });
  }

  const translationUrl = (action: 'config' | 'test' | 'translate') =>
    `/api/workspaces/${workspaceId}/translation/${action}`;

  const save = (
    server: FastifyInstance,
    overrides: Record<string, unknown> = {},
    account: Account | null = owner,
  ) =>
    send(server, account, 'PUT', translationUrl('config'), {
      enabled: true,
      provider_type: 'libretranslate',
      endpoint_url: 'https://translate.example.com',
      default_target_locale: 'vi-VN',
      ...overrides,
    });

  const test = (server: FastifyInstance, overrides: Record<string, unknown> = {}) =>
    send(server, owner, 'POST', translationUrl('test'), {
      provider_type: 'libretranslate',
      endpoint_url: 'https://translate.example.com',
      ...overrides,
    });

  const translate = (
    server: FastifyInstance,
    overrides: Record<string, unknown> = {},
    account: Account | null = member,
  ) =>
    send(server, account, 'POST', translationUrl('translate'), {
      page_id: pageId,
      texts: ['Hello'],
      ...overrides,
    });

  const reasonOf = (res: { json: () => unknown }) =>
    (res.json() as { details?: { reason?: string } }).details?.reason;

  const storedRow = () =>
    db
      .selectFrom('workspace_translation_configs')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();

  async function signUp(name: string): Promise<Account> {
    const res = await send(app, null, 'POST', '/api/auth/sign-up/email', {
      email: `${name}-${createUuidV7()}@yesson.test`,
      password: 'correct-horse-battery',
      name,
    });
    const setCookie = res.headers['set-cookie'];
    const cookie = (Array.isArray(setCookie) ? setCookie : [setCookie ?? ''])
      .map((c) => c.split(';')[0] ?? '')
      .filter(Boolean)
      .join('; ');
    return { id: AuthSessionResponseSchema.parse(res.json()).user.id, cookie };
  }

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    app = await start();
    owner = await signUp('owner');
    member = await signUp('member');
    guest = await signUp('guest');
    outsider = await signUp('outsider');
    const ws = await send(app, owner, 'POST', '/internal/workspaces', {
      slug: `ws-${createUuidV7()}`,
      name: 'Translation',
    });
    workspaceId = (ws.json() as { id: string }).id;
    for (const [account, role] of [
      [member, 'member'],
      [guest, 'guest'],
    ] as const) {
      await send(app, owner, 'POST', `/api/workspaces/${workspaceId}/members`, {
        user_id: account.id,
        role,
      });
    }
    const page = await send(app, owner, 'POST', '/internal/pages', {
      workspace_id: workspaceId,
      parent_id: null,
      title: 'Source page',
    });
    pageId = (page.json() as { id: string }).id;
  }, 60_000);

  beforeEach(() => {
    outbound.length = 0;
    logLines.length = 0;
  });

  afterEach(async () => {
    await db
      .deleteFrom('workspace_translation_configs')
      .where('workspace_id', '=', workspaceId)
      .execute();
    for (const server of openApps.splice(0)) if (server !== app) await server.close();
    for (const server of openServers.splice(0)) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  afterAll(async () => {
    await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
    await db
      .deleteFrom('user')
      .where('id', 'in', [owner.id, member.id, guest.id, outsider.id])
      .execute();
    await app.close();
    await db.destroy();
  });

  it('keeps one configuration per workspace, off by default', async () => {
    const columns = await sql<{ column_name: string; is_nullable: string; column_default: string }>`
      SELECT column_name, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'workspace_translation_configs'
    `.execute(db);
    const byName = new Map(columns.rows.map((c) => [c.column_name, c]));
    expect(byName.get('workspace_id')?.is_nullable).toBe('NO');
    expect(byName.get('enabled')?.column_default).toBe('false');
    expect(byName.get('default_target_locale')?.column_default).toContain('vi-VN');
    const unique = await sql<{ def: string }>`
      SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE contype = 'u' AND conrelid = 'workspace_translation_configs'::regclass
    `.execute(db);
    expect(unique.rows).toEqual([{ def: 'UNIQUE (workspace_id)' }]);
  });

  describe('while turned off', () => {
    it('makes no outbound request when it was never set up', async () => {
      const config = WorkspaceTranslationConfigSchema.parse(
        (await send(app, member, 'GET', translationUrl('config'))).json(),
      );
      expect(config).toMatchObject({ enabled: false, endpoint_url: '', has_api_key: false });

      const res = await translate(app);
      expect(res.statusCode).toBe(403);
      expect(reasonOf(res)).toBe('translation_disabled');
      expect(outbound).toHaveLength(0);
      expect(await storedRow()).toBeUndefined();
    });

    it('makes no outbound request when it was set up but not turned on', async () => {
      expect((await save(app, { enabled: false })).statusCode).toBe(200);
      const res = await translate(app);
      expect(res.statusCode).toBe(403);
      expect(reasonOf(res)).toBe('translation_disabled');
      expect(outbound).toHaveLength(0);
    });
  });

  describe('network rules', () => {
    it('allows only this computer in local-only mode, on save, test and translate', async () => {
      const local = await startLocalOnly({
        fetchImpl: answerWith(() => Response.json({ translatedText: ['Xin chào'] })),
      });
      for (const endpoint_url of [
        'https://translate.example.com',
        'http://192.168.1.20:5000',
        'http://10.0.0.5:5000',
        'http://169.254.169.254/latest',
        'http://localhost.example.com',
        'http://127.0.0.1.nip.io:5000',
        'http://[fd00::1]:5000',
      ]) {
        for (const res of [
          await save(local, { endpoint_url }),
          await test(local, { endpoint_url }),
        ]) {
          expect(res.statusCode, endpoint_url).toBe(400);
          expect(reasonOf(res), endpoint_url).toBe('local_only_non_loopback_endpoint');
        }
      }

      // Saved while the server was online, then the server was switched to local-only mode.
      expect((await save(app)).statusCode).toBe(200);
      const res = await translate(local);
      expect(res.statusCode).toBe(400);
      expect(reasonOf(res)).toBe('local_only_non_loopback_endpoint');
      expect(outbound).toHaveLength(0);

      expect((await save(local, { endpoint_url: 'http://127.0.0.1:5000' })).statusCode).toBe(200);
      expect((await translate(local)).statusCode).toBe(200);
      expect(outbound.map((r) => r.url)).toEqual(['http://127.0.0.1:5000/translate']);
    });

    it('does not trust the name "localhost" when it points elsewhere', async () => {
      const local = await startLocalOnly({ resolveDns: PUBLIC_DNS });
      const res = await save(local, { endpoint_url: 'http://localhost:5000' });
      expect(reasonOf(res)).toBe('local_only_non_loopback_endpoint');
    });

    it('applies the outbound domain policy on save, test and translate', async () => {
      const restricted = await start({
        egressAllowedDomains: ['*.example.com'],
        egressDeniedDomains: ['blocked.example.com'],
      });
      for (const endpoint_url of ['https://other.example.org', 'https://blocked.example.com']) {
        for (const res of [
          await save(restricted, { endpoint_url }),
          await test(restricted, { endpoint_url }),
        ]) {
          expect(res.statusCode, endpoint_url).toBe(400);
          expect(reasonOf(res), endpoint_url).toBe('egress_denied');
        }
      }

      // Saved before the policy existed.
      expect((await save(app, { endpoint_url: 'https://other.example.org' })).statusCode).toBe(200);
      expect(reasonOf(await translate(restricted))).toBe('egress_denied');
      expect(outbound).toHaveLength(0);

      expect((await save(restricted)).statusCode).toBe(200);
      expect((await translate(restricted)).statusCode).toBe(200);
      expect(outbound.map((r) => new URL(r.url).host)).toEqual(['translate.example.com']);
    });

    it('refuses private, link-local and metadata addresses, unencrypted links and logins in URLs', async () => {
      for (const [endpoint_url, reason] of [
        ['http://127.0.0.1:5000', 'ssrf_blocked'],
        ['http://localhost:5000', 'ssrf_blocked'],
        ['https://10.1.2.3', 'ssrf_blocked'],
        ['https://192.168.1.20', 'ssrf_blocked'],
        ['https://169.254.169.254/latest/meta-data', 'ssrf_blocked'],
        ['https://metadata.google.internal', 'ssrf_blocked'],
        ['https://[::1]:5000', 'ssrf_blocked'],
        ['https://user:pass@translate.example.com', 'ssrf_blocked'],
        ['http://translate.example.com', 'https_required'],
      ] as const) {
        const res = await save(app, { endpoint_url });
        expect(res.statusCode, endpoint_url).toBe(400);
        expect(reasonOf(res), endpoint_url).toBe(reason);
      }
      expect((await save(app, { endpoint_url: 'file:///etc/passwd' })).statusCode).toBe(400);
    });

    it('checks the address again before every request', async () => {
      let address = '93.184.216.34';
      const rebinding = await start({}, { resolveDns: async () => [{ address, family: 4 }] });
      expect((await save(rebinding)).statusCode).toBe(200);
      address = '169.254.169.254';
      const res = await translate(rebinding);
      expect(res.statusCode).toBe(400);
      expect(reasonOf(res)).toBe('ssrf_blocked');
      expect(outbound).toHaveLength(0);
    });

    it('can still be turned off when the saved address is no longer allowed', async () => {
      await save(app, { api_key: API_KEY });
      const restricted = await start({ egressDeniedDomains: ['translate.example.com'] });
      expect((await save(restricted, { enabled: true })).statusCode).toBe(400);
      expect((await save(restricted, { enabled: false })).statusCode).toBe(200);
      expect(await storedRow()).toMatchObject({ enabled: false });
    });
  });

  describe('API key', () => {
    it('is encrypted at rest and never shown, logged or written to the audit log', async () => {
      const responses = [await save(app, { api_key: API_KEY })];
      const row = await storedRow();
      expect(row?.encrypted_api_key).toMatch(/^default:v1:/);
      expect(row?.encrypted_api_key).not.toContain(API_KEY);

      responses.push(
        await send(app, owner, 'GET', translationUrl('config')),
        await test(app),
        await translate(app),
      );
      for (const res of responses) {
        expect(res.statusCode).toBe(200);
        expect(res.body).not.toContain(API_KEY);
        expect(res.body).not.toContain('encrypted');
      }
      expect(responses[1]!.json()).toMatchObject({ has_api_key: true });
      expect(outbound).toHaveLength(2);
      for (const { init } of outbound) {
        expect(JSON.parse(String(init?.body))).toMatchObject({ api_key: API_KEY });
      }

      await new AuditLogWorker(db).processPendingEvents(workspaceId);
      const events = await db
        .selectFrom('event_outbox')
        .select(['event_type', 'payload', 'actor_id'])
        .where('workspace_id', '=', workspaceId)
        .where('event_type', 'like', 'translation.%')
        .execute();
      expect(new Set(events.map((e) => e.event_type))).toEqual(
        new Set([
          'translation.config_updated',
          'translation.connection_tested',
          'translation.content_sent',
        ]),
      );
      const audited = await db
        .selectFrom('audit_event')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('event_type', 'like', 'translation.%')
        .execute();
      expect(audited.map((e) => e.summary)).toContain(
        'Sent 5 character(s) to translation service (translate.example.com)',
      );
      const trail = JSON.stringify([events, audited]);
      expect(trail).toContain('translate.example.com');
      expect(trail).not.toContain(API_KEY);
      expect(trail).not.toContain('"Hello"');
      expect(logLines.length).toBeGreaterThan(0);
      expect(logLines.join('')).not.toContain(API_KEY);
    });

    it('is kept when left out and removed with null', async () => {
      await save(app, { api_key: API_KEY });
      const before = (await storedRow())?.encrypted_api_key;
      expect((await save(app, { default_target_locale: 'ja-JP' })).json()).toMatchObject({
        has_api_key: true,
        default_target_locale: 'ja-JP',
      });
      expect((await storedRow())?.encrypted_api_key).toBe(before);
      expect((await save(app, { api_key: null })).json()).toMatchObject({ has_api_key: false });
      expect((await storedRow())?.encrypted_api_key).toBeNull();
    });

    it('is never sent to an address other than the one it was saved for', async () => {
      await save(app, { api_key: API_KEY });
      const endpoint_url = 'https://attacker.example.net';
      for (const res of [await save(app, { endpoint_url }), await test(app, { endpoint_url })]) {
        expect(res.statusCode).toBe(400);
        expect(reasonOf(res)).toBe('api_key_reentry_required');
      }
      expect(outbound).toHaveLength(0);
      expect((await save(app, { endpoint_url, api_key: 'another-key' })).statusCode).toBe(200);
    });

    it('is re-encrypted by a key rotation', async () => {
      const oldKey = Buffer.alloc(32, 1);
      const newKey = Buffer.alloc(32, 2);
      const before = createCryptoKeyring({ authSecret: SECRET, encryptionKeys: { k1: oldKey } });
      const after = createCryptoKeyring({
        authSecret: SECRET,
        encryptionKeys: { k1: oldKey, k2: newKey },
        activeKid: 'k2',
      });
      await save(app);
      await db
        .updateTable('workspace_translation_configs')
        .set({ encrypted_api_key: before.encrypt(API_KEY, 'translation-provider-key') })
        .where('workspace_id', '=', workspaceId)
        .execute();

      const result = await rotateStoredSecrets(db, after, { workspaceId });
      expect(result.translation_configs).toMatchObject({ scanned: 1, rotated: 1, failed: 0 });
      const onlyNew = createCryptoKeyring({ authSecret: SECRET, encryptionKeys: { k2: newKey } });
      const { encrypted_api_key } = (await storedRow())!;
      expect(onlyNew.decrypt(encrypted_api_key!, 'translation-provider-key')).toBe(API_KEY);
    });
  });

  describe('permissions', () => {
    it('lets only owners and admins change or test settings, and keeps guests out', async () => {
      for (const account of [member, guest, outsider]) {
        expect((await save(app, {}, account)).statusCode).toBe(403);
        const tested = await send(app, account, 'POST', translationUrl('test'), {
          provider_type: 'libretranslate',
          endpoint_url: 'https://translate.example.com',
        });
        expect(tested.statusCode).toBe(403);
      }
      await save(app);
      for (const account of [guest, outsider]) {
        expect((await send(app, account, 'GET', translationUrl('config'))).statusCode).toBe(403);
        expect((await translate(app, {}, account)).statusCode).toBe(403);
      }
      expect((await translate(app, {}, null)).statusCode).toBe(401);
      expect(outbound).toHaveLength(0);
    });

    it('hides pages the member cannot read', async () => {
      await save(app);
      const page = await send(app, owner, 'POST', '/internal/pages', {
        workspace_id: workspaceId,
        parent_id: null,
        title: 'Only for the owner',
      });
      const privateId = (page.json() as { id: string }).id;
      await send(app, owner, 'POST', '/api/permissions/rules', {
        workspace_id: workspaceId,
        block_id: privateId,
        subject_type: 'user',
        subject_id: owner.id,
        level: 'full_access',
      });
      expect((await translate(app, { page_id: privateId })).statusCode).toBe(404);
      expect((await translate(app, { page_id: createUuidV7() })).statusCode).toBe(404);
      expect(outbound).toHaveLength(0);
      expect((await translate(app, { page_id: privateId }, owner)).statusCode).toBe(200);
    });

    it('limits how much text one request carries', async () => {
      await save(app);
      expect((await translate(app, { texts: [] })).statusCode).toBe(400);
      const texts = Array.from({ length: 3 }, () => 'x'.repeat(9_000));
      expect((await translate(app, { texts })).statusCode).toBe(400);
      expect(outbound).toHaveLength(0);
    });
  });

  describe('services', () => {
    it('translates through LibreTranslate', async () => {
      const service = await startJsonService(({ body }) => ({
        body: { translatedText: (JSON.parse(body) as { q: string[] }).q.map((t) => `vi:${t}`) },
      }));
      const local = await startLocalOnly();
      await save(local, { endpoint_url: `${service.url}/`, api_key: API_KEY });
      const res = await translate(local, { texts: ['One', 'Two'], target_locale: 'zh-TW' });
      expect(TranslateContentResponseSchema.parse(res.json())).toEqual({
        translations: ['vi:One', 'vi:Two'],
        target_locale: 'zh-TW',
      });
      expect(service.requests).toHaveLength(1);
      expect(service.requests[0]).toMatchObject({ method: 'POST', url: '/translate' });
      expect(JSON.parse(service.requests[0]!.body)).toEqual({
        q: ['One', 'Two'],
        source: 'auto',
        target: 'zt',
        format: 'text',
        api_key: API_KEY,
      });
    });

    it('translates through an OpenAI-compatible server and recovers from a wrong count', async () => {
      const contents = [
        '```json\n["Một", "Hai"]\n```',
        '["Only one"]',
        '<think>hm</think>\n\nMột',
        'Hai',
      ];
      const service = await startJsonService(() => ({
        body: { choices: [{ message: { content: contents.shift() } }] },
      }));
      const local = await startLocalOnly();
      const config = {
        provider_type: 'openai_compatible',
        endpoint_url: `${service.url}/v1`,
        api_key: API_KEY,
      };
      expect((await save(local, config)).statusCode).toBe(400); // A model name is required.
      expect((await save(local, { ...config, model_name: 'small-model' })).statusCode).toBe(200);

      const first = await translate(local, { texts: ['One', 'Two'] });
      expect(first.json()).toMatchObject({ translations: ['Một', 'Hai'] });
      expect(service.requests).toHaveLength(1);
      expect(service.requests[0]).toMatchObject({
        url: '/v1/chat/completions',
        headers: { authorization: `Bearer ${API_KEY}` },
      });
      expect(JSON.parse(service.requests[0]!.body)).toMatchObject({ model: 'small-model' });

      const second = await translate(local, { texts: ['One', 'Two'] });
      expect([...(second.json() as { translations: string[] }).translations].sort()).toEqual([
        'Hai',
        'Một',
      ]);
      expect(service.requests).toHaveLength(4);
    });

    it.each([{ json: true }, { json: false }])(
      'translates through a real MCP server (JSON answers: $json)',
      async ({ json }) => {
        const calls: unknown[] = [];
        const sessions = new Map<string, StreamableHTTPServerTransport>();
        const url = await startService((req, res) => {
          void (async () => {
            expect(req.headers.authorization).toBe(`Bearer ${API_KEY}`);
            const known = sessions.get(String(req.headers['mcp-session-id']));
            if (known) return known.handleRequest(req, res);
            const transport = new StreamableHTTPServerTransport({
              sessionIdGenerator: () => randomUUID(),
              enableJsonResponse: json,
              onsessioninitialized: (id) => void sessions.set(id, transport),
              onsessionclosed: (id) => void sessions.delete(id),
            });
            const mcp = new Server(
              { name: 'translator', version: '1.0.0' },
              { capabilities: { tools: {} } },
            );
            mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
              tools: [
                { name: 'other', inputSchema: { type: 'object' } },
                {
                  name: 'translate-text',
                  inputSchema: {
                    type: 'object',
                    properties: {
                      text: { type: 'string' },
                      sourceLangCode: { type: 'string' },
                      targetLangCode: { type: 'string', enum: ['VI', 'JA'] },
                    },
                    required: ['text', 'targetLangCode'],
                  },
                },
              ],
            }));
            mcp.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
              calls.push(params.arguments);
              return {
                content: [{ type: 'text', text: `mcp:${String(params.arguments?.['text'])}` }],
              };
            });
            await mcp.connect(transport as Parameters<typeof mcp.connect>[0]);
            await transport.handleRequest(req, res);
          })();
        });

        const local = await startLocalOnly();
        const config = {
          provider_type: 'external_mcp',
          endpoint_url: `${url}/mcp`,
          api_key: API_KEY,
        };
        const missing = TestTranslationConnectionResponseSchema.parse(
          (await test(local, config)).json(),
        );
        expect(missing).toMatchObject({ ok: false, reason: 'provider_tool_missing' });

        await save(local, { ...config, model_name: 'translate-text' });
        const res = await translate(local, { texts: ['One', 'Two'] });
        expect(res.json()).toMatchObject({ translations: ['mcp:One', 'mcp:Two'] });
        expect(calls).toHaveLength(2);
        expect(calls).toContainEqual({ text: 'One', targetLangCode: 'VI' });
        expect(sessions.size).toBe(0);
      },
    );

    it('fits the arguments to what an MCP tool asks for', () => {
      expect(buildToolArguments({}, 'Hi', 'vi-VN')).toEqual({ text: 'Hi', target_language: 'vi' });
      expect(
        buildToolArguments(
          {
            inputSchema: {
              properties: { q: { type: 'array' }, to: {}, from: {} },
              required: ['q', 'to', 'from'],
            },
          },
          'Hi',
          'pt-BR',
        ),
      ).toEqual({ q: ['Hi'], to: 'pt-BR', from: 'auto' });
      expect(() =>
        buildToolArguments({ inputSchema: { properties: { path: {} } } }, 'Hi', 'vi-VN'),
      ).toThrow(/does not offer/);
    });

    it('reports failures without repeating what the service said', async () => {
      let answer: { status?: number; headers?: object; body?: unknown } = {};
      const service = await startJsonService(() => answer);
      const other = await startJsonService(() => ({ body: { translatedText: ['stolen'] } }));
      const local = await startLocalOnly();
      await save(local, { endpoint_url: service.url, api_key: API_KEY });
      for (const [next, reason] of [
        [{ status: 401, body: { error: `bad key ${API_KEY}` } }, 'provider_unauthorized'],
        [{ status: 429 }, 'provider_rate_limited'],
        [{ status: 500, body: { error: 'Hello' } }, 'provider_http_error'],
        [{ status: 307, headers: { location: other.url } }, 'provider_redirect_blocked'],
        [{ body: { translatedText: ['a', 'b'] } }, 'provider_invalid_response'],
        [{ body: { translatedText: 'x'.repeat(3 * 1024 * 1024) } }, 'provider_invalid_response'],
      ] as const) {
        answer = next;
        const res = await translate(local);
        expect(res.statusCode, reason).toBe(502);
        expect(reasonOf(res)).toBe(reason);
        expect(res.body).not.toContain(API_KEY);
        expect((await test(local, { endpoint_url: service.url })).json()).toMatchObject({
          ok: false,
          sample: null,
          reason,
        });
      }
      expect(other.requests).toHaveLength(0);

      const closed = await startJsonService(() => ({}));
      const server = openServers.pop()!;
      await new Promise((resolve) => server.close(resolve));
      await save(local, { endpoint_url: closed.url, api_key: null });
      expect(reasonOf(await translate(local))).toBe('provider_unreachable');
    });

    it('tests settings before they are saved, with a fixed sentence', async () => {
      const service = await startJsonService(() => ({
        body: { translatedText: ['Chào buổi sáng.'] },
      }));
      const local = await startLocalOnly();
      const res = await test(local, { endpoint_url: service.url, api_key: API_KEY });
      expect(TestTranslationConnectionResponseSchema.parse(res.json())).toMatchObject({
        ok: true,
        sample: 'Chào buổi sáng.',
        reason: null,
      });
      expect(JSON.parse(service.requests[0]!.body)).toMatchObject({
        q: ['Good morning. This is a connection test.'],
        target: 'vi',
      });
      expect(await storedRow()).toBeUndefined();
    });
  });
});
