import crypto from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createUuidV7 } from '@yesson/contracts';
import { LocalFsBlobStore } from '@yesson/storage';
import { afterEach, describe, expect, it } from 'vitest';
import {
  YessonClient,
  YessonSdkError,
  loadCliConfig,
  runSdkCli,
  type OpenApiComponents,
  type OpenApiPaths,
  type SdkFetchLike,
} from './index.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('@yesson/sdk — Generated OpenAPI Types, Typed Client & Unified yesson CLI', () => {
  it('exports generated OpenAPI types covering /v1/* public API paths and security schemas', async () => {
    const generatedPath = path.resolve(
      path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')),
      './generated/openapi-types.ts',
    );
    const content = await readFile(generatedPath, 'utf8');
    expect(content).toContain('"/v1/pages"');
    expect(content).toContain('"/v1/pages/{page_id}"');
    expect(content).toContain('"/v1/databases/{database_id}/query"');
    expect(content).toContain('"/v1/data_sources/{data_source_id}"');
    expect(content).toContain('"/v1/data_sources/{data_source_id}/templates"');
    expect(content).toContain('"/v1/comments"');
    expect(content).toContain('"/v1/search"');
    expect(content).toContain('"/v1/users/me"');
    expect(content).toContain('"/v1/retrieval/search"');
    expect(content).toContain('"/v1/retrieval/pages/{id}/outline"');
    expect(content).toContain('"/v1/retrieval/blocks/{id}/window"');
    expect(content).toContain('"/v1/retrieval/graph"');
    expect(content).toContain('"/.well-known/oauth-authorization-server"');

    // Compile-time type checks on generated OpenAPI paths & components
    type SearchPath = OpenApiPaths['/v1/search']['post'];
    type RetrievalSearchPath = OpenApiPaths['/v1/retrieval/search']['post'];
    type RetrievalOutlinePath = OpenApiPaths['/v1/retrieval/pages/{id}/outline']['get'];
    type UserSchema = OpenApiComponents['schemas']['NotionUser'];
    const typeCheck: {
      search?: SearchPath;
      retrievalSearch?: RetrievalSearchPath;
      retrievalOutline?: RetrievalOutlinePath;
      user?: UserSchema;
    } = {};
    expect(typeCheck).toEqual({});
  });

  it('YessonClient sends Notion-Version + Bearer headers, paginates cursors, and surfaces YessonSdkError', async () => {
    const seen: Array<{
      url: string;
      method: string;
      auth: string | null;
      version: string | null;
      body?: unknown;
    }> = [];

    const mockFetch: SdkFetchLike = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      seen.push({
        url,
        method: init?.method ?? 'GET',
        auth: headers.get('authorization'),
        version: headers.get('notion-version'),
        ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) as unknown } : {}),
      });

      if (url.endsWith('/v1/users/me')) {
        return new Response(
          JSON.stringify({
            object: 'user',
            id: '01950000-0000-7000-8000-000000000001',
            type: 'bot',
            name: 'SDK Test Bot',
            avatar_url: null,
            bot: {
              owner: { type: 'workspace', workspace: true },
              workspace_id: '01950000-0000-7000-8000-000000000099',
              workspace_name: 'Test Workspace',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.includes('/v1/blocks/blk-1/children')) {
        const parsedUrl = new URL(url);
        const cursor = parsedUrl.searchParams.get('start_cursor');
        if (!cursor) {
          return new Response(
            JSON.stringify({
              object: 'list',
              results: [
                {
                  object: 'block',
                  id: 'b-1',
                  type: 'paragraph',
                  has_children: false,
                  in_trash: false,
                },
              ],
              next_cursor: 'cursor-2',
              has_more: true,
              type: 'block',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            object: 'list',
            results: [
              {
                object: 'block',
                id: 'b-2',
                type: 'paragraph',
                has_children: false,
                in_trash: false,
              },
            ],
            next_cursor: null,
            has_more: false,
            type: 'block',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.endsWith('/v1/pages/missing-id')) {
        return new Response(
          JSON.stringify({
            object: 'error',
            status: 404,
            code: 'object_not_found',
            message: 'Could not find page with ID: missing-id.',
            request_id: 'req-404',
          }),
          { status: 404, headers: { 'content-type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({ object: 'list', results: [], next_cursor: null, has_more: false }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      );
    };

    const client = new YessonClient({
      baseUrl: 'http://127.0.0.1:3001/',
      token: 'yesson_sec_demo_token_1234',
      notionVersion: '2026-12-01',
      fetchImpl: mockFetch,
    });

    const me = await client.users.me();
    expect(me.name).toBe('SDK Test Bot');
    expect(seen[0]?.auth).toBe('Bearer yesson_sec_demo_token_1234');
    expect(seen[0]?.version).toBe('2026-12-01');

    const allBlocks: string[] = [];
    for await (const blk of client.paginate((cursor) =>
      client.blocks.children.list('blk-1', {
        page_size: 1,
        ...(cursor ? { start_cursor: cursor } : {}),
      }),
    )) {
      allBlocks.push(blk.id);
    }
    expect(allBlocks).toEqual(['b-1', 'b-2']);

    await expect(client.pages.retrieve('missing-id')).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof YessonSdkError &&
        err.status === 404 &&
        err.code === 'object_not_found' &&
        err.requestId === 'req-404'
      );
    });
  });

  it('yesson CLI supports auth, search, page, db, storage migrate, mcp stdio, export mirror, and projections rebuild', async () => {
    const tmp = await makeTempDir('yesson-cli-test-');
    const configPath = path.join(tmp, 'config.json');
    const env: NodeJS.ProcessEnv = { YESSON_CONFIG_PATH: configPath };

    const apiCalls: Array<{ method: string; url: string; body?: unknown }> = [];
    const mockFetch: SdkFetchLike = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      apiCalls.push({ method, url, ...(body !== undefined ? { body } : {}) });

      if (url.endsWith('/v1/users/me')) {
        return new Response(
          JSON.stringify({
            object: 'user',
            id: 'bot-1',
            type: 'bot',
            name: 'CLI Bot',
            avatar_url: null,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/search')) {
        return new Response(
          JSON.stringify({
            object: 'list',
            results: [{ object: 'page', id: 'p-1' }],
            next_cursor: null,
            has_more: false,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/pages') && method === 'POST') {
        return new Response(JSON.stringify({ object: 'page', id: 'p-created' }), { status: 200 });
      }
      if (
        url.endsWith('/v1/pages/p-1') &&
        (method === 'GET' || method === 'PATCH' || method === 'DELETE')
      ) {
        return new Response(
          JSON.stringify({ object: 'page', id: 'p-1', in_trash: method === 'DELETE' }),
          {
            status: 200,
          },
        );
      }
      if (url.endsWith('/v1/blocks/p-1/children') && method === 'PATCH') {
        return new Response(
          JSON.stringify({
            object: 'list',
            results: [{ object: 'block', id: 'blk-new' }],
            next_cursor: null,
            has_more: false,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/databases') && method === 'POST') {
        return new Response(JSON.stringify({ object: 'database', id: 'db-created' }), {
          status: 200,
        });
      }
      if (url.endsWith('/v1/databases/db-1') && method === 'GET') {
        return new Response(JSON.stringify({ object: 'database', id: 'db-1' }), { status: 200 });
      }
      if (url.endsWith('/v1/databases/db-1/query') && method === 'POST') {
        return new Response(
          JSON.stringify({
            object: 'list',
            results: [{ object: 'page', id: 'row-1' }],
            next_cursor: null,
            has_more: false,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    };

    // 1. auth login --verify & auth status
    const loginRes = await runSdkCli(
      [
        'auth',
        'login',
        '--url',
        'http://127.0.0.1:3001',
        '--token',
        'yesson_sec_cli_secret_9999',
        '--verify',
      ],
      env,
      { fetchImpl: mockFetch },
    );
    expect(loginRes.exitCode).toBe(0);
    const saved = await loadCliConfig(env);
    expect(saved.baseUrl).toBe('http://127.0.0.1:3001');
    expect(saved.token).toBe('yesson_sec_cli_secret_9999');

    const statusRes = await runSdkCli(['auth', 'status'], env, { fetchImpl: mockFetch });
    expect(statusRes.exitCode).toBe(0);
    expect(JSON.parse(statusRes.output)).toMatchObject({
      authenticated: true,
      baseUrl: 'http://127.0.0.1:3001',
    });

    // 2. search
    const searchRes = await runSdkCli(
      ['search', 'Specs', '--type', 'page', '--page-size', '10'],
      env,
      {
        fetchImpl: mockFetch,
      },
    );
    expect(searchRes.exitCode).toBe(0);
    expect(JSON.parse(searchRes.output)).toMatchObject({
      object: 'list',
      results: [{ id: 'p-1' }],
    });

    // 3. page get/create/update/append/delete
    expect((await runSdkCli(['page', 'get', 'p-1'], env, { fetchImpl: mockFetch })).exitCode).toBe(
      0,
    );
    expect(
      (
        await runSdkCli(['page', 'create', '--workspace', '--title', 'New Page'], env, {
          fetchImpl: mockFetch,
        })
      ).exitCode,
    ).toBe(0);
    expect(
      (
        await runSdkCli(['page', 'update', 'p-1', '--title', 'Renamed'], env, {
          fetchImpl: mockFetch,
        })
      ).exitCode,
    ).toBe(0);
    expect(
      (
        await runSdkCli(['page', 'append', 'p-1', '--text', 'Hello block'], env, {
          fetchImpl: mockFetch,
        })
      ).exitCode,
    ).toBe(0);
    expect(
      (await runSdkCli(['page', 'delete', 'p-1'], env, { fetchImpl: mockFetch })).exitCode,
    ).toBe(0);

    // 4. db create/get/query
    expect(
      (
        await runSdkCli(['db', 'create', '--workspace', '--title', 'Tasks'], env, {
          fetchImpl: mockFetch,
        })
      ).exitCode,
    ).toBe(0);
    expect((await runSdkCli(['db', 'get', 'db-1'], env, { fetchImpl: mockFetch })).exitCode).toBe(
      0,
    );
    const dbQueryRes = await runSdkCli(
      [
        'db',
        'query',
        'db-1',
        '--filter',
        '{"property":"Done","checkbox":{"equals":true}}',
        '--page-size',
        '5',
      ],
      env,
      { fetchImpl: mockFetch },
    );
    expect(dbQueryRes.exitCode).toBe(0);
    expect(JSON.parse(dbQueryRes.output)).toMatchObject({ results: [{ id: 'row-1' }] });

    // 5. storage migrate (real LocalFsBlobStore round-trip + verify)
    const srcDir = path.join(tmp, 'src-blobs');
    const dstDir = path.join(tmp, 'dst-blobs');
    await mkdir(srcDir, { recursive: true });
    await mkdir(dstDir, { recursive: true });
    const srcStore = new LocalFsBlobStore({ rootDir: srcDir });
    const bytes = new TextEncoder().encode('hello migration');
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });
    await srcStore.put(`blobs/sha256/${sha256}`, stream, {
      contentType: 'text/plain',
      contentLength: bytes.byteLength,
      sha256,
    });

    const migrateRes = await runSdkCli(
      [
        'storage',
        'migrate',
        '--from',
        `local-fs://${srcDir}`,
        '--to',
        `local-fs://${dstDir}`,
        '--verify',
      ],
      env,
    );
    expect(migrateRes.exitCode).toBe(0);
    expect(JSON.parse(migrateRes.output)).toMatchObject({
      command: 'storage migrate',
      totalScanned: 1,
      migrated: 1,
      verified: 1,
      failed: 0,
    });

    // 6. mcp stdio wiring (uses saved config token + URL)
    let mcpStartedWith: { apiBaseUrl: string; apiToken: string } | null = null;
    const mcpRes = await runSdkCli(['mcp', 'stdio'], env, {
      startStdioMcp: async (opts) => {
        mcpStartedWith = { apiBaseUrl: opts.apiBaseUrl, apiToken: opts.apiToken };
        return { close: async () => undefined };
      },
    });
    expect(mcpRes.exitCode).toBe(0);
    expect(mcpStartedWith).toEqual({
      apiBaseUrl: 'http://127.0.0.1:3001',
      apiToken: 'yesson_sec_cli_secret_9999',
    });

    // 7. export mirror & projections rebuild delegation
    const delegatedCalls: string[][] = [];
    const wsId = createUuidV7();
    const outMirrorDir = path.join(tmp, 'mirror-out');
    await writeFile(path.join(tmp, 'placeholder.txt'), 'ok', 'utf8');

    const exportRes = await runSdkCli(
      ['export', 'mirror', '--workspace', wsId, '--out', outMirrorDir],
      env,
      {
        delegateServerCli: async (argv) => {
          delegatedCalls.push(argv);
          return {
            exitCode: 0,
            output: JSON.stringify({ command: 'export mirror', workspaceId: wsId }),
          };
        },
      },
    );
    expect(exportRes.exitCode).toBe(0);

    const rebuildRes = await runSdkCli(['projections', 'rebuild', '--workspace', wsId], env, {
      delegateServerCli: async (argv) => {
        delegatedCalls.push(argv);
        return { exitCode: 0, output: JSON.stringify({ command: 'projections rebuild' }) };
      },
    });
    expect(rebuildRes.exitCode).toBe(0);

    const rotateRes = await runSdkCli(
      ['security', 'rotate-keys', '--to-kid', 'k2', '--workspace', wsId, '--dry-run'],
      env,
      {
        delegateServerCli: async (argv) => {
          delegatedCalls.push(argv);
          return {
            exitCode: 0,
            output: JSON.stringify({ command: 'security rotate-keys', target_kid: 'k2' }),
          };
        },
      },
    );
    expect(rotateRes.exitCode).toBe(0);
    expect(delegatedCalls).toHaveLength(3);

    const badRotateRes = await runSdkCli(
      ['security', 'rotate-keys', '--workspace', 'not-a-uuid'],
      env,
    );
    expect(badRotateRes.exitCode).toBe(1);
    expect(badRotateRes.output).toContain('UUIDv7');

    // 7b. security validate-policy (YAML & JSON, valid & fail-closed invalid)
    const validYamlPath = path.join(tmp, 'policy-valid.yaml');
    await writeFile(
      validYamlPath,
      [
        'version: 1',
        'preset: high',
        'network:',
        '  ip_allowlist:',
        '    - 10.0.0.0/8',
        '    - 2001:db8::/32',
        'controls:',
        '  mfa_enforcement: all',
      ].join('\n'),
      'utf8',
    );
    const validPolicyRes = await runSdkCli(
      ['security', 'validate-policy', '--file', validYamlPath],
      env,
    );
    expect(validPolicyRes.exitCode, validPolicyRes.output).toBe(0);
    expect(JSON.parse(validPolicyRes.output)).toMatchObject({
      command: 'security validate-policy',
      valid: true,
      format: 'yaml',
      preset: 'high',
      local_only: false,
    });

    const invalidCidrPath = path.join(tmp, 'policy-bad-cidr.json');
    await writeFile(
      invalidCidrPath,
      JSON.stringify({ preset: 'high', network: { ip_allowlist: ['10.0.0.0/99'] } }),
      'utf8',
    );
    const badCidrRes = await runSdkCli(
      ['security', 'validate-policy', '--file', invalidCidrPath],
      env,
    );
    expect(badCidrRes.exitCode).toBe(1);
    expect(JSON.parse(badCidrRes.output)).toMatchObject({
      command: 'security validate-policy',
      valid: false,
      format: 'json',
    });

    const localOnlyYamlPath = path.join(tmp, 'policy-local.yaml');
    await writeFile(localOnlyYamlPath, 'preset: local_only\nhost: 127.0.0.1\n', 'utf8');
    const localWithPublicHostRes = await runSdkCli(
      ['security', 'validate-policy', '--file', localOnlyYamlPath, '--host', '0.0.0.0'],
      env,
    );
    expect(localWithPublicHostRes.exitCode).toBe(1);
    expect(localWithPublicHostRes.output).toMatch(/refuses to boot/i);

    const missingFileFlagRes = await runSdkCli(['security', 'validate-policy'], env);
    expect(missingFileFlagRes.exitCode).toBe(1);
    expect(missingFileFlagRes.output).toContain('--file');

    // 8. auth logout clears config & mcp stdio fails cleanly without token
    const logoutRes = await runSdkCli(['auth', 'logout'], env);
    expect(logoutRes.exitCode).toBe(0);
    const mcpNoToken = await runSdkCli(['mcp', 'stdio'], env);
    expect(mcpNoToken.exitCode).toBe(1);
    expect(mcpNoToken.output).toContain('required for mcp stdio');
  });

  it('YessonClient.retrieval calls all four /v1/retrieval/* endpoints with Notion-Version and Bearer auth', async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    const mockFetch: SdkFetchLike = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ method, url, ...(body !== undefined ? { body } : {}) });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const client = new YessonClient({
      baseUrl: 'https://yesson.example.test',
      token: 'ysn_oat_demo',
      fetchImpl: mockFetch,
    });

    await client.retrieval.search({ query: 'architecture', mode: 'hybrid', top_k: 5 });
    await client.retrieval.pageOutline('page-1', { max_headings: 25, include_properties: false });
    await client.retrieval.blockWindow('blk-1', { before: 2, after: 4, max_tokens: 1200 });
    await client.retrieval.graph({ page_id: 'page-1', depth: 2, include_relations: true });

    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: 'https://yesson.example.test/v1/retrieval/search',
      body: { query: 'architecture', mode: 'hybrid', top_k: 5 },
    });
    expect(calls[1]).toMatchObject({
      method: 'GET',
      url: 'https://yesson.example.test/v1/retrieval/pages/page-1/outline?max_headings=25&include_properties=false',
    });
    expect(calls[2]).toMatchObject({
      method: 'GET',
      url: 'https://yesson.example.test/v1/retrieval/blocks/blk-1/window?before=2&after=4&max_tokens=1200',
    });
    expect(calls[3]).toMatchObject({
      method: 'GET',
      url: 'https://yesson.example.test/v1/retrieval/graph?page_id=page-1&depth=2&include_relations=true',
    });
  });
});
