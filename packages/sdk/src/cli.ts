#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_NOTION_API_VERSION,
  NOTION_API_VERSIONS,
  isPolicyLocalOnly,
  isUuidV7,
  parseSecurityPolicyDocument,
  validateSecurityPolicyWithRuntime,
  type NotionApiVersion,
} from '@yesson/contracts';
import { startStdioMcpServer, type StdioMcpOptions } from '@yesson/mcp';
import { createBlobStoreFromUri, migrateBlobs, redactBlobStoreUri } from '@yesson/storage';
import { YessonClient, YessonSdkError, type SdkFetchLike } from './client.js';
import {
  clearCliConfig,
  loadCliConfig,
  redactToken,
  resolveCliConfigPath,
  saveCliConfig,
} from './config-store.js';

export interface SdkCliResult {
  exitCode: number;
  output: string;
}

export interface SdkCliDeps {
  fetchImpl?: SdkFetchLike;
  startStdioMcp?: (options: StdioMcpOptions) => Promise<{ close: () => Promise<void> }>;
  delegateServerCli?: (argv: string[], env: NodeJS.ProcessEnv) => Promise<SdkCliResult>;
}

const USAGE_TEXT = [
  'Usage:',
  '  yesson auth login --url <url> --token <token> [--version <notion-version>] [--verify]',
  '  yesson auth status',
  '  yesson auth logout',
  '  yesson search [query] [--type page|database|data_source] [--page-size <1-100>] [--cursor <cursor>]',
  '  yesson page get <id>',
  '  yesson page create (--parent-page <id> | --parent-db <id> | --workspace) --title <title> [--props <json>]',
  '  yesson page update <id> [--title <title>] [--props <json>] [--trash | --restore]',
  '  yesson page delete <id>',
  '  yesson page children <id> [--page-size <1-100>] [--cursor <cursor>]',
  '  yesson page append <id> (--text <text> | --blocks <json>)',
  '  yesson db get <id>',
  '  yesson db create (--parent-page <id> | --workspace) --title <title> [--props <json>]',
  '  yesson db query <id> [--filter <json>] [--sorts <json>] [--page-size <1-100>] [--cursor <cursor>]',
  '  yesson export mirror --workspace <uuidv7> --out <dir>',
  '  yesson storage migrate --from <driver-uri> --to <driver-uri> [--verify] [--prefix <prefix>] [--concurrency <1-32>] [--dry-run]',
  '  yesson projections rebuild [--workspace <uuidv7>]',
  '  yesson security validate-policy --file <path> [--host <host>]',
  '  yesson security rotate-keys [--to-kid <kid>] [--workspace <uuidv7>] [--dry-run] [--batch-size <1-1000>]',
  '  yesson mcp stdio [--api-url <url>] [--token <token>]',
  '  yesson health [--url <url>]',
].join('\n');

function getFlagValue(args: string[], flag: string): string | undefined {
  const prefix = `${flag}=`;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === flag) {
      return args[i + 1];
    }
    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length);
    }
  }
  return undefined;
}

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

function parseOptionalIntFlag(
  args: string[],
  flag: string,
  min: number,
  max: number,
): { value?: number; error?: string } {
  const raw = getFlagValue(args, flag);
  if (raw === undefined) return {};
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return {
      error: `Error: ${flag} must be an integer between ${min} and ${max}, received "${raw}"`,
    };
  }
  return { value: parsed };
}

function parseJsonFlag<T>(args: string[], flag: string): { value?: T; error?: string } {
  const raw = getFlagValue(args, flag);
  if (raw === undefined) return {};
  try {
    return { value: JSON.parse(raw) as T };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `Error: invalid JSON for ${flag}: ${msg}` };
  }
}

async function resolveConnection(
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<{ baseUrl: string; token?: string; notionVersion: NotionApiVersion }> {
  const saved = await loadCliConfig(env);
  const baseUrl =
    getFlagValue(args, '--url') ??
    getFlagValue(args, '--api-url') ??
    env['YESSON_API_URL'] ??
    saved.baseUrl ??
    'http://localhost:3001';
  const token = getFlagValue(args, '--token') ?? env['YESSON_API_TOKEN'] ?? saved.token;
  const versionRaw =
    getFlagValue(args, '--version') ?? env['YESSON_NOTION_VERSION'] ?? saved.notionVersion;
  const notionVersion: NotionApiVersion =
    versionRaw && (NOTION_API_VERSIONS as readonly string[]).includes(versionRaw)
      ? (versionRaw as NotionApiVersion)
      : DEFAULT_NOTION_API_VERSION;
  return {
    baseUrl,
    ...(token !== undefined ? { token } : {}),
    notionVersion,
  };
}

function defaultDelegateServerCli(argv: string[], env: NodeJS.ProcessEnv): Promise<SdkCliResult> {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(currentDir, '../../..');
  const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

  return new Promise<SdkCliResult>((resolve) => {
    const child = spawn(pnpmCmd, ['--filter', '@yesson/server', 'yesson', ...argv], {
      cwd: repoRoot,
      env,
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      resolve({ exitCode: 1, output: `Error: failed to invoke server CLI: ${err.message}` });
    });
    child.on('close', (code) => {
      const exitCode = code ?? 1;
      const out = (exitCode === 0 ? stdout : stderr || stdout).trim();
      resolve({ exitCode, output: out });
    });
  });
}

function formatSdkError(err: unknown): SdkCliResult {
  if (err instanceof YessonSdkError) {
    return {
      exitCode: 1,
      output: JSON.stringify({
        error: {
          status: err.status,
          code: err.code,
          message: err.message,
          ...(err.requestId ? { request_id: err.requestId } : {}),
        },
      }),
    };
  }
  const msg = err instanceof Error ? err.message : String(err);
  return { exitCode: 1, output: `Error: ${msg}` };
}

export async function runSdkCli(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
  deps: SdkCliDeps = {},
): Promise<SdkCliResult> {
  const [group, command, ...rest] = argv;
  if (!group || group === '--help' || group === '-h' || group === 'help') {
    return { exitCode: 0, output: USAGE_TEXT };
  }

  // -------------------------------------------------------------------------
  // AUTH (`yesson auth login | status | logout`)
  // -------------------------------------------------------------------------
  if (group === 'auth') {
    if (command === 'login') {
      const url = getFlagValue(rest, '--url') ?? env['YESSON_API_URL'];
      const token = getFlagValue(rest, '--token') ?? env['YESSON_API_TOKEN'];
      const versionRaw = getFlagValue(rest, '--version');
      if (!url || !token) {
        return {
          exitCode: 1,
          output: 'Error: --url <url> and --token <token> are required for auth login',
        };
      }
      if (
        versionRaw !== undefined &&
        !(NOTION_API_VERSIONS as readonly string[]).includes(versionRaw)
      ) {
        return {
          exitCode: 1,
          output: `Error: unsupported --version "${versionRaw}". Supported: ${NOTION_API_VERSIONS.join(', ')}`,
        };
      }

      const notionVersion: NotionApiVersion =
        (versionRaw as NotionApiVersion | undefined) ?? DEFAULT_NOTION_API_VERSION;

      let verifiedUser: unknown;
      if (hasFlag(rest, '--verify')) {
        try {
          const client = new YessonClient({
            baseUrl: url,
            token,
            notionVersion,
            ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
          });
          verifiedUser = await client.users.me();
        } catch (err) {
          return formatSdkError(err);
        }
      }

      const configPath = await saveCliConfig({ baseUrl: url, token, notionVersion }, env);
      return {
        exitCode: 0,
        output: JSON.stringify({
          command: 'auth login',
          configPath,
          baseUrl: url,
          notionVersion,
          token: redactToken(token),
          ...(verifiedUser !== undefined ? { user: verifiedUser } : {}),
        }),
      };
    }

    if (command === 'status') {
      const conn = await resolveConnection(rest, env);
      const configPath = resolveCliConfigPath(env);
      let user: unknown = null;
      let authenticated = false;
      if (conn.token && hasFlag(rest, '--verify')) {
        try {
          const client = new YessonClient({
            baseUrl: conn.baseUrl,
            token: conn.token,
            notionVersion: conn.notionVersion,
            ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
          });
          user = await client.users.me();
          authenticated = true;
        } catch (err) {
          return formatSdkError(err);
        }
      } else {
        authenticated = Boolean(conn.token);
      }

      return {
        exitCode: 0,
        output: JSON.stringify({
          command: 'auth status',
          configPath,
          baseUrl: conn.baseUrl,
          notionVersion: conn.notionVersion,
          authenticated,
          token: redactToken(conn.token),
          ...(user ? { user } : {}),
        }),
      };
    }

    if (command === 'logout') {
      await clearCliConfig(env);
      return {
        exitCode: 0,
        output: JSON.stringify({
          command: 'auth logout',
          configPath: resolveCliConfigPath(env),
          cleared: true,
        }),
      };
    }

    return {
      exitCode: 1,
      output: 'Error: unknown auth subcommand. Expected one of: login, status, logout',
    };
  }

  // -------------------------------------------------------------------------
  // SEARCH (`yesson search [query] [--type ...] [--page-size ...] [--cursor ...]`)
  // -------------------------------------------------------------------------
  if (group === 'search') {
    const searchArgs = command !== undefined ? [command, ...rest] : [];
    const query = searchArgs[0] && !searchArgs[0].startsWith('--') ? searchArgs[0] : undefined;
    const typeFilter = getFlagValue(searchArgs, '--type');
    if (
      typeFilter !== undefined &&
      typeFilter !== 'page' &&
      typeFilter !== 'database' &&
      typeFilter !== 'data_source'
    ) {
      return {
        exitCode: 1,
        output: `Error: --type must be page, database, or data_source, received "${typeFilter}"`,
      };
    }
    const pageSizeParsed = parseOptionalIntFlag(searchArgs, '--page-size', 1, 100);
    if (pageSizeParsed.error) return { exitCode: 1, output: pageSizeParsed.error };
    const startCursor = getFlagValue(searchArgs, '--cursor');

    const conn = await resolveConnection(searchArgs, env);
    if (!conn.token) {
      return {
        exitCode: 1,
        output: 'Error: not authenticated. Run `yesson auth login` or set YESSON_API_TOKEN.',
      };
    }

    try {
      const client = new YessonClient({
        baseUrl: conn.baseUrl,
        token: conn.token,
        notionVersion: conn.notionVersion,
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      });
      const res = await client.search({
        ...(query !== undefined ? { query } : {}),
        ...(typeFilter !== undefined ? { filter: { property: 'object', value: typeFilter } } : {}),
        ...(pageSizeParsed.value !== undefined ? { page_size: pageSizeParsed.value } : {}),
        ...(startCursor !== undefined ? { start_cursor: startCursor } : {}),
      });
      return { exitCode: 0, output: JSON.stringify(res) };
    } catch (err) {
      return formatSdkError(err);
    }
  }

  // -------------------------------------------------------------------------
  // PAGE (`yesson page get|create|update|delete|children|append`)
  // -------------------------------------------------------------------------
  if (group === 'page') {
    const conn = await resolveConnection(rest, env);
    if (!conn.token) {
      return {
        exitCode: 1,
        output: 'Error: not authenticated. Run `yesson auth login` or set YESSON_API_TOKEN.',
      };
    }
    const client = new YessonClient({
      baseUrl: conn.baseUrl,
      token: conn.token,
      notionVersion: conn.notionVersion,
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    });

    try {
      if (command === 'get') {
        const pageId = rest[0];
        if (!pageId || pageId.startsWith('--')) {
          return { exitCode: 1, output: 'Error: page get requires <page-id>' };
        }
        const page = await client.pages.retrieve(pageId);
        return { exitCode: 0, output: JSON.stringify(page) };
      }

      if (command === 'create') {
        const parentPage = getFlagValue(rest, '--parent-page');
        const parentDb = getFlagValue(rest, '--parent-db');
        const workspaceParent = hasFlag(rest, '--workspace');
        const title = getFlagValue(rest, '--title') ?? 'Untitled';
        const propsParsed = parseJsonFlag<Record<string, unknown>>(rest, '--props');
        if (propsParsed.error) return { exitCode: 1, output: propsParsed.error };

        const parent = parentPage
          ? ({ type: 'page_id', page_id: parentPage } as const)
          : parentDb
            ? ({ type: 'database_id', database_id: parentDb } as const)
            : workspaceParent
              ? ({ type: 'workspace', workspace: true } as const)
              : null;

        if (!parent) {
          return {
            exitCode: 1,
            output:
              'Error: page create requires one of --parent-page <id>, --parent-db <id>, or --workspace',
          };
        }

        const properties: Record<string, unknown> = {
          ...(propsParsed.value ?? {}),
        };
        if (properties['title'] === undefined && properties['Name'] === undefined) {
          properties[parentDb ? 'Name' : 'title'] = {
            title: [{ type: 'text', text: { content: title } }],
          };
        }

        const created = await client.pages.create({ parent, properties });
        return { exitCode: 0, output: JSON.stringify(created) };
      }

      if (command === 'update') {
        const pageId = rest[0];
        if (!pageId || pageId.startsWith('--')) {
          return { exitCode: 1, output: 'Error: page update requires <page-id>' };
        }
        const title = getFlagValue(rest, '--title');
        const propsParsed = parseJsonFlag<Record<string, unknown>>(rest, '--props');
        if (propsParsed.error) return { exitCode: 1, output: propsParsed.error };
        const trash = hasFlag(rest, '--trash');
        const restore = hasFlag(rest, '--restore');

        const properties: Record<string, unknown> = { ...(propsParsed.value ?? {}) };
        if (title !== undefined) {
          properties['title'] = { title: [{ type: 'text', text: { content: title } }] };
        }

        const updated = await client.pages.update(pageId, {
          ...(Object.keys(properties).length > 0 ? { properties } : {}),
          ...(trash ? { in_trash: true } : restore ? { in_trash: false } : {}),
        });
        return { exitCode: 0, output: JSON.stringify(updated) };
      }

      if (command === 'delete') {
        const pageId = rest[0];
        if (!pageId || pageId.startsWith('--')) {
          return { exitCode: 1, output: 'Error: page delete requires <page-id>' };
        }
        const deleted = await client.pages.delete(pageId);
        return { exitCode: 0, output: JSON.stringify(deleted) };
      }

      if (command === 'children') {
        const pageId = rest[0];
        if (!pageId || pageId.startsWith('--')) {
          return { exitCode: 1, output: 'Error: page children requires <page-id>' };
        }
        const pageSizeParsed = parseOptionalIntFlag(rest, '--page-size', 1, 100);
        if (pageSizeParsed.error) return { exitCode: 1, output: pageSizeParsed.error };
        const startCursor = getFlagValue(rest, '--cursor');
        const list = await client.blocks.children.list(pageId, {
          ...(pageSizeParsed.value !== undefined ? { page_size: pageSizeParsed.value } : {}),
          ...(startCursor !== undefined ? { start_cursor: startCursor } : {}),
        });
        return { exitCode: 0, output: JSON.stringify(list) };
      }

      if (command === 'append') {
        const pageId = rest[0];
        if (!pageId || pageId.startsWith('--')) {
          return { exitCode: 1, output: 'Error: page append requires <page-id>' };
        }
        const text = getFlagValue(rest, '--text');
        const blocksParsed = parseJsonFlag<Array<Record<string, unknown>>>(rest, '--blocks');
        if (blocksParsed.error) return { exitCode: 1, output: blocksParsed.error };
        const children =
          blocksParsed.value ??
          (text !== undefined
            ? [
                {
                  object: 'block',
                  type: 'paragraph',
                  paragraph: { rich_text: [{ type: 'text', text: { content: text } }] },
                },
              ]
            : null);

        if (!children || !Array.isArray(children) || children.length === 0) {
          return {
            exitCode: 1,
            output: 'Error: page append requires --text <text> or --blocks <json>',
          };
        }

        const appended = await client.blocks.children.append(pageId, { children });
        return { exitCode: 0, output: JSON.stringify(appended) };
      }

      return {
        exitCode: 1,
        output:
          'Error: unknown page subcommand. Expected: get, create, update, delete, children, append',
      };
    } catch (err) {
      return formatSdkError(err);
    }
  }

  // -------------------------------------------------------------------------
  // DB (`yesson db get|create|query`)
  // -------------------------------------------------------------------------
  if (group === 'db') {
    const conn = await resolveConnection(rest, env);
    if (!conn.token) {
      return {
        exitCode: 1,
        output: 'Error: not authenticated. Run `yesson auth login` or set YESSON_API_TOKEN.',
      };
    }
    const client = new YessonClient({
      baseUrl: conn.baseUrl,
      token: conn.token,
      notionVersion: conn.notionVersion,
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    });

    try {
      if (command === 'get') {
        const dbId = rest[0];
        if (!dbId || dbId.startsWith('--')) {
          return { exitCode: 1, output: 'Error: db get requires <database-id>' };
        }
        const db = await client.databases.retrieve(dbId);
        return { exitCode: 0, output: JSON.stringify(db) };
      }

      if (command === 'create') {
        const parentPage = getFlagValue(rest, '--parent-page');
        const workspaceParent = hasFlag(rest, '--workspace');
        const title = getFlagValue(rest, '--title') ?? 'Untitled Database';
        const propsParsed = parseJsonFlag<Record<string, Record<string, unknown>>>(rest, '--props');
        if (propsParsed.error) return { exitCode: 1, output: propsParsed.error };

        const parent = parentPage
          ? ({ type: 'page_id', page_id: parentPage } as const)
          : workspaceParent
            ? ({ type: 'workspace', workspace: true } as const)
            : null;
        if (!parent) {
          return {
            exitCode: 1,
            output: 'Error: db create requires --parent-page <id> or --workspace',
          };
        }

        const properties: Record<string, Record<string, unknown>> = propsParsed.value ?? {
          Name: { title: {} },
        };
        const created = await client.databases.create({
          parent,
          title: [{ type: 'text', text: { content: title } }],
          properties,
        });
        return { exitCode: 0, output: JSON.stringify(created) };
      }

      if (command === 'query') {
        const dbId = rest[0];
        if (!dbId || dbId.startsWith('--')) {
          return { exitCode: 1, output: 'Error: db query requires <database-id>' };
        }
        const filterParsed = parseJsonFlag<Record<string, unknown>>(rest, '--filter');
        if (filterParsed.error) return { exitCode: 1, output: filterParsed.error };
        const sortsParsed = parseJsonFlag<Array<Record<string, unknown>>>(rest, '--sorts');
        if (sortsParsed.error) return { exitCode: 1, output: sortsParsed.error };
        const pageSizeParsed = parseOptionalIntFlag(rest, '--page-size', 1, 100);
        if (pageSizeParsed.error) return { exitCode: 1, output: pageSizeParsed.error };
        const startCursor = getFlagValue(rest, '--cursor');

        const result = await client.databases.query(dbId, {
          ...(filterParsed.value !== undefined ? { filter: filterParsed.value } : {}),
          ...(sortsParsed.value !== undefined ? { sorts: sortsParsed.value } : {}),
          ...(pageSizeParsed.value !== undefined ? { page_size: pageSizeParsed.value } : {}),
          ...(startCursor !== undefined ? { start_cursor: startCursor } : {}),
        });
        return { exitCode: 0, output: JSON.stringify(result) };
      }

      return {
        exitCode: 1,
        output: 'Error: unknown db subcommand. Expected: get, create, query',
      };
    } catch (err) {
      return formatSdkError(err);
    }
  }

  // -------------------------------------------------------------------------
  // STORAGE (`yesson storage migrate ...`)
  // -------------------------------------------------------------------------
  if (group === 'storage' && command === 'migrate') {
    const fromUri = getFlagValue(rest, '--from');
    const toUri = getFlagValue(rest, '--to');
    const verify = hasFlag(rest, '--verify');
    const dryRun = hasFlag(rest, '--dry-run');
    const prefix = getFlagValue(rest, '--prefix') ?? 'blobs/sha256/';
    const concurrencyParsed = parseOptionalIntFlag(rest, '--concurrency', 1, 32);
    if (concurrencyParsed.error) return { exitCode: 1, output: concurrencyParsed.error };
    const concurrency = concurrencyParsed.value ?? 4;

    if (!fromUri || !toUri) {
      return {
        exitCode: 1,
        output:
          'Error: both --from <driver-uri> and --to <driver-uri> are required for storage migrate',
      };
    }

    try {
      const fromStore = createBlobStoreFromUri(fromUri, env);
      const toStore = createBlobStoreFromUri(toUri, env);
      const result = await migrateBlobs({
        from: fromStore,
        to: toStore,
        prefix,
        verify,
        dryRun,
        concurrency,
      });
      const ok =
        result.failed === 0 && (!verify || dryRun || result.verified === result.totalScanned);
      return {
        exitCode: ok ? 0 : 1,
        output: JSON.stringify({
          command: 'storage migrate',
          from: redactBlobStoreUri(fromUri),
          to: redactBlobStoreUri(toUri),
          ...result,
        }),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { exitCode: 1, output: `Error: storage migrate failed: ${message}` };
    }
  }

  // -------------------------------------------------------------------------
  // MCP (`yesson mcp stdio [--api-url <url>] [--token <token>]`)
  // -------------------------------------------------------------------------
  if (group === 'mcp' && command === 'stdio') {
    const conn = await resolveConnection(rest, env);
    if (!conn.token) {
      return {
        exitCode: 1,
        output:
          'Error: YESSON_API_TOKEN, --token <token>, or saved `yesson auth login` credentials are required for mcp stdio.',
      };
    }

    const startStdio = deps.startStdioMcp ?? startStdioMcpServer;
    try {
      await startStdio({
        apiBaseUrl: conn.baseUrl,
        apiToken: conn.token,
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      });
      return { exitCode: 0, output: '' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { exitCode: 1, output: `Error: failed to start MCP stdio server: ${msg}` };
    }
  }

  // -------------------------------------------------------------------------
  // SERVER-BACKED ADMIN COMMANDS (`export mirror`, `projections rebuild`, `health`)
  // -------------------------------------------------------------------------
  if (group === 'export' && command === 'mirror') {
    const workspaceId = getFlagValue(rest, '--workspace');
    const outDir = getFlagValue(rest, '--out');
    if (!workspaceId || !isUuidV7(workspaceId)) {
      return {
        exitCode: 1,
        output: `Error: --workspace must be a valid UUIDv7, received "${workspaceId ?? ''}"`,
      };
    }
    if (!outDir) {
      return { exitCode: 1, output: 'Error: --out <dir> is required for export mirror' };
    }
    const delegate = deps.delegateServerCli ?? defaultDelegateServerCli;
    return delegate(argv, env);
  }

  if (group === 'projections' && command === 'rebuild') {
    const workspaceId = getFlagValue(rest, '--workspace');
    if (workspaceId !== undefined && !isUuidV7(workspaceId)) {
      return {
        exitCode: 1,
        output: `Error: --workspace must be a valid UUIDv7, received "${workspaceId}"`,
      };
    }
    const delegate = deps.delegateServerCli ?? defaultDelegateServerCli;
    return delegate(argv, env);
  }

  if (group === 'security' && command === 'validate-policy') {
    const fileArg =
      getFlagValue(rest, '--file')?.trim() || env['YESSON_SECURITY_POLICY_FILE']?.trim();
    if (!fileArg) {
      return {
        exitCode: 1,
        output:
          'Error: --file <path> (or YESSON_SECURITY_POLICY_FILE) is required for security validate-policy',
      };
    }

    const resolvedFile = path.resolve(fileArg);
    let rawText: string;
    try {
      const stat = fs.statSync(resolvedFile);
      if (!stat.isFile()) {
        throw new Error('path is not a regular file');
      }
      rawText = fs.readFileSync(resolvedFile, 'utf8');
    } catch (err) {
      return {
        exitCode: 1,
        output: JSON.stringify({
          command: 'security validate-policy',
          valid: false,
          file: resolvedFile,
          errors: [
            {
              path: '',
              message: `Failed to read security policy file "${resolvedFile}": ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        }),
      };
    }

    const parsed = parseSecurityPolicyDocument(rawText, { filePath: resolvedFile });
    if (!parsed.ok) {
      return {
        exitCode: 1,
        output: JSON.stringify({
          command: 'security validate-policy',
          valid: false,
          file: resolvedFile,
          format: parsed.format,
          errors: parsed.issues,
        }),
      };
    }

    const runtimeHost = getFlagValue(rest, '--host')?.trim() || env['HOST']?.trim() || undefined;
    const runtimeIssues = validateSecurityPolicyWithRuntime(parsed.policy, {
      ...(runtimeHost !== undefined ? { runtimeHost } : {}),
      ...(env['NODE_ENV'] ? { nodeEnv: env['NODE_ENV'] } : {}),
    });
    if (runtimeIssues.length > 0) {
      return {
        exitCode: 1,
        output: JSON.stringify({
          command: 'security validate-policy',
          valid: false,
          file: resolvedFile,
          format: parsed.format,
          errors: runtimeIssues,
        }),
      };
    }

    const localOnly = isPolicyLocalOnly(parsed.policy);
    const effectiveHost =
      runtimeHost ??
      parsed.policy.host ??
      parsed.policy.network?.host ??
      (localOnly ? '127.0.0.1' : '0.0.0.0');

    return {
      exitCode: 0,
      output: JSON.stringify({
        command: 'security validate-policy',
        valid: true,
        file: resolvedFile,
        format: parsed.format,
        preset: localOnly ? 'local_only' : (parsed.policy.preset ?? 'medium'),
        local_only: localOnly,
        effective_host: effectiveHost,
        override_count: Object.keys(parsed.policy.controls ?? {}).length,
        policy: parsed.policy,
      }),
    };
  }

  if (group === 'security' && command === 'rotate-keys') {
    const workspaceId = getFlagValue(rest, '--workspace');
    if (workspaceId !== undefined && !isUuidV7(workspaceId)) {
      return {
        exitCode: 1,
        output: `Error: --workspace must be a valid UUIDv7, received "${workspaceId}"`,
      };
    }
    const batchParsed = parseOptionalIntFlag(rest, '--batch-size', 1, 1_000);
    if (batchParsed.error) {
      return { exitCode: 1, output: batchParsed.error };
    }
    const delegate = deps.delegateServerCli ?? defaultDelegateServerCli;
    return delegate(argv, env);
  }

  if (group === 'health') {
    const healthArgs = command !== undefined ? [command, ...rest] : [];
    const explicitUrl = getFlagValue(healthArgs, '--url');
    if (explicitUrl) {
      try {
        const client = new YessonClient({
          baseUrl: explicitUrl,
          ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
        });
        const health = await client.health();
        return {
          exitCode: health.status === 'ok' ? 0 : 1,
          output: JSON.stringify({ command: 'health', ...health }),
        };
      } catch (err) {
        return formatSdkError(err);
      }
    }
    const delegate = deps.delegateServerCli ?? defaultDelegateServerCli;
    return delegate(argv, env);
  }

  return { exitCode: 1, output: USAGE_TEXT };
}

const currentFilePath = path.resolve(fileURLToPath(import.meta.url));
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const isDirectExecution = invokedPath === currentFilePath;

if (isDirectExecution) {
  runSdkCli(process.argv.slice(2))
    .then((res) => {
      if (res.exitCode === 0) {
        if (res.output.length > 0) {
          console.log(res.output);
        }
      } else if (res.output.length > 0) {
        console.error(res.output);
      }
      if (process.argv[2] !== 'mcp' || process.argv[3] !== 'stdio' || res.exitCode !== 0) {
        process.exit(res.exitCode);
      }
    })
    .catch((err) => {
      console.error('[yesson cli] fatal:', err);
      process.exit(1);
    });
}
