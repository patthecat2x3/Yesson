import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createUuidV7 } from '@yesson/contracts';
import {
  LocalFsBlobStore,
  buildContentAddressedKey,
  bytesToStream,
  hashBytesSha256,
} from '@yesson/storage';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli } from './cli.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { ExportMirrorService } from './modules/portability/export-mirror.js';
import { runMarkdownVaultImport } from './modules/portability/markdown-vault-importer.js';
import { PortabilityImportService } from './modules/portability/notion-importer.js';
import type { FetchLike } from './modules/portability/notion-client.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

/**
 * Minimal in-process HTTP S3-compatible server (path-style) so `@aws-sdk/client-s3`
 * executes real HTTP PUT/GET/HEAD/LIST requests during `yesson storage migrate --from local-fs://... --to s3://... --verify`.
 */
function startLocalS3TestServer() {
  const buckets = new Map<
    string,
    Map<string, { body: Buffer; contentType: string; meta: Record<string, string> }>
  >();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const parts = url.pathname.replace(/^\/+/, '').split('/');
    const bucketName = decodeURIComponent(parts[0] ?? '');
    const key = parts
      .slice(1)
      .map((p) => decodeURIComponent(p))
      .join('/');

    if (!buckets.has(bucketName)) {
      buckets.set(bucketName, new Map());
    }
    const bucket = buckets.get(bucketName)!;

    if (req.method === 'GET' && !key && url.searchParams.get('list-type') === '2') {
      const prefix = url.searchParams.get('prefix') ?? '';
      const keys = Array.from(bucket.keys())
        .filter((k) => k.startsWith(prefix))
        .sort();
      const contents = keys
        .map(
          (k) =>
            `<Contents><Key>${k}</Key><Size>${bucket.get(k)!.body.byteLength}</Size></Contents>`,
        )
        .join('');
      const xml =
        `<?xml version="1.0" encoding="UTF-8"?>` +
        `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
        `<Name>${bucketName}</Name><Prefix>${prefix}</Prefix><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`;
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(xml);
      return;
    }

    if (req.method === 'PUT' && key) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const body = Buffer.concat(chunks);
      const meta: Record<string, string> = {};
      for (const [hdr, val] of Object.entries(req.headers)) {
        if (hdr.startsWith('x-amz-meta-') && typeof val === 'string') {
          meta[hdr.slice('x-amz-meta-'.length)] = val;
        }
      }
      bucket.set(key, {
        body,
        contentType: (req.headers['content-type'] as string) ?? 'application/octet-stream',
        meta,
      });
      res.writeHead(200, { ETag: `"${hashBytesSha256(body)}"` });
      res.end();
      return;
    }

    if (req.method === 'HEAD' && key) {
      const item = bucket.get(key);
      if (!item) {
        res.writeHead(404);
        res.end();
        return;
      }
      const headers: Record<string, string> = {
        'Content-Type': item.contentType,
        'Content-Length': String(item.body.byteLength),
      };
      for (const [k, v] of Object.entries(item.meta)) {
        headers[`x-amz-meta-${k}`] = v;
      }
      res.writeHead(200, headers);
      res.end();
      return;
    }

    if (req.method === 'GET' && key) {
      const item = bucket.get(key);
      if (!item) {
        res.writeHead(404);
        res.end();
        return;
      }
      const headers: Record<string, string> = {
        'Content-Type': item.contentType,
        'Content-Length': String(item.body.byteLength),
      };
      for (const [k, v] of Object.entries(item.meta)) {
        headers[`x-amz-meta-${k}`] = v;
      }
      res.writeHead(200, headers);
      res.end(item.body);
      return;
    }

    res.writeHead(404);
    res.end();
  });

  return new Promise<{ endpoint: string; buckets: typeof buckets; close: () => Promise<void> }>(
    (resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        resolve({
          endpoint: `http://127.0.0.1:${port}`,
          buckets,
          close: () => new Promise<void>((r) => server.close(() => r())),
        });
      });
    },
  );
}

describe('P-M05-03 / TC-M05 — Storage Migration CLI & Full Notion Cutover Parity', () => {
  let db: Kysely<Database>;
  let s3Server: Awaited<ReturnType<typeof startLocalS3TestServer>>;
  const tempDirs: string[] = [];
  const createdWorkspaces: string[] = [];

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    s3Server = await startLocalS3TestServer();
  });

  afterAll(async () => {
    for (const wsId of createdWorkspaces) {
      await db
        .deleteFrom('workspace')
        .where('id', '=', wsId)
        .execute()
        .catch(() => undefined);
    }
    await db.destroy();
    await s3Server.close();
    await Promise.all(tempDirs.map((d) => rm(d, { recursive: true, force: true })));
  });

  it('migrates blobs local-fs -> s3 via `yesson storage migrate --verify` over real HTTP S3 and redacts credentials', async () => {
    const srcDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-cli-mig-src-'));
    const roundTripDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-cli-mig-rt-'));
    tempDirs.push(srcDir, roundTripDir);

    const localStore = new LocalFsBlobStore({ rootDir: srcDir });
    const samples = [
      {
        bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]),
        ct: 'image/png',
        name: 'hero.png',
      },
      {
        bytes: new TextEncoder().encode('%PDF-1.7 Yesson Cutover Spec'),
        ct: 'application/pdf',
        name: 'spec.pdf',
      },
    ];
    for (const s of samples) {
      const sha = hashBytesSha256(s.bytes);
      await localStore.put(buildContentAddressedKey(sha), bytesToStream(s.bytes), {
        contentType: s.ct,
        contentLength: s.bytes.byteLength,
        sha256: sha,
        originalFilename: s.name,
      });
    }

    const s3Uri = `s3://yesson-cutover?endpoint=${encodeURIComponent(s3Server.endpoint)}&region=us-east-1&accessKeyId=test-key&secretAccessKey=super-secret-value&forcePathStyle=true`;
    const res = await runCli([
      'storage',
      'migrate',
      '--from',
      `local-fs://${srcDir}`,
      '--to',
      s3Uri,
      '--verify',
      '--concurrency',
      '2',
    ]);

    expect(res.exitCode).toBe(0);
    expect(res.output).not.toContain('super-secret-value');
    const summary = JSON.parse(res.output) as {
      command: string;
      totalScanned: number;
      migrated: number;
      skipped: number;
      verified: number;
      failed: number;
    };
    expect(summary.command).toBe('storage migrate');
    expect(summary.totalScanned).toBe(2);
    expect(summary.migrated).toBe(2);
    expect(summary.verified).toBe(2);
    expect(summary.failed).toBe(0);

    // Re-running is idempotent (skipped=2, verified=2)
    const rerun = await runCli([
      'storage',
      'migrate',
      '--from',
      `local-fs://${srcDir}`,
      '--to',
      s3Uri,
      '--verify',
    ]);
    expect(rerun.exitCode).toBe(0);
    const rerunSummary = JSON.parse(rerun.output) as typeof summary;
    expect(rerunSummary.migrated).toBe(0);
    expect(rerunSummary.skipped).toBe(2);
    expect(rerunSummary.verified).toBe(2);

    // Round-trip back s3 -> local-fs with --verify
    const back = await runCli([
      'storage',
      'migrate',
      '--from',
      s3Uri,
      '--to',
      `local-fs://${roundTripDir}`,
      '--verify',
    ]);
    expect(back.exitCode).toBe(0);
    const backSummary = JSON.parse(back.output) as typeof summary;
    expect(backSummary.migrated).toBe(2);
    expect(backSummary.verified).toBe(2);
    expect(backSummary.failed).toBe(0);
  });

  it('TC-M05 Cutover Gate: imports full Notion workspace (FIX-PG + FIX-DB + AI downgrade + Formula 2.0 + BlobStore), migrates blobs to S3, and round-trips Export Mirror', async () => {
    const wsId = createUuidV7();
    const reimportWsId = createUuidV7();
    createdWorkspaces.push(wsId, reimportWsId);

    await db
      .insertInto('workspace')
      .values([
        { id: wsId, name: 'TC-M05 Notion Cutover Workspace', slug: `tc-m05-${wsId.slice(0, 8)}` },
        {
          id: reimportWsId,
          name: 'TC-M05 Mirror Round-Trip Workspace',
          slug: `tc-m05-rt-${reimportWsId.slice(0, 8)}`,
        },
      ])
      .execute();

    const blobDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-tc-m05-blobs-'));
    const mirrorDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-tc-m05-mirror-'));
    tempDirs.push(blobDir, mirrorDir);
    const blobStore = new LocalFsBlobStore({ rootDir: blobDir });

    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    const pdfBytes = new TextEncoder().encode('%PDF-1.7 Archived Reference Attachment');

    // Recorded Notion API fixture modeled on Test_Suites_Backlog.md (FIX-PG-01, FIX-PG-09, FIX-PG-10, FIX-PG-52, FIX-DB-01, FIX-DB-06)
    const notionFetch: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/v1/search')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                object: 'page',
                id: 'n-pg-portal',
                parent: { type: 'workspace', workspace: true },
                icon: { type: 'emoji', emoji: '🧭' },
                properties: {
                  title: {
                    id: 'title',
                    type: 'title',
                    title: [{ plain_text: 'Studio Portal Hub' }],
                  },
                },
              },
              {
                object: 'database',
                id: 'n-db-defects',
                parent: { type: 'page_id', page_id: 'n-pg-portal' },
                title: [{ plain_text: 'Defect Tracker (FIX-DB-01)' }],
                properties: {
                  Name: { id: 'title', name: 'Name', type: 'title', title: {} },
                  Severity: {
                    id: 'sev',
                    name: 'Severity',
                    type: 'select',
                    select: {
                      options: [
                        { id: 'p0', name: 'P0', color: 'red' },
                        { id: 'p1', name: 'P1', color: 'orange' },
                      ],
                    },
                  },
                  Score: {
                    id: 'score',
                    name: 'Score',
                    type: 'number',
                    number: { format: 'number' },
                  },
                  Weighted: {
                    id: 'weighted',
                    name: 'Weighted',
                    type: 'formula',
                    formula: { expression: 'prop("Score") * 2' },
                  },
                },
              },
            ],
            has_more: false,
          }),
          { status: 200 },
        );
      }

      if (url.includes('/v1/databases/n-db-defects/query')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                object: 'page',
                id: 'n-row-bug-1',
                parent: { type: 'database_id', database_id: 'n-db-defects' },
                properties: {
                  Name: {
                    id: 'title',
                    type: 'title',
                    title: [{ plain_text: 'P0 UI Defect Ticket' }],
                  },
                  Severity: { id: 'sev', type: 'select', select: { name: 'P0' } },
                  Score: { id: 'score', type: 'number', number: 21 },
                  Weighted: {
                    id: 'weighted',
                    type: 'formula',
                    formula: { type: 'number', number: 42 },
                  },
                },
              },
            ],
            has_more: false,
          }),
          { status: 200 },
        );
      }

      if (url.includes('/v1/blocks/n-pg-portal/children')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 'b-h1',
                type: 'heading_1',
                has_children: false,
                heading_1: { rich_text: [{ plain_text: 'Welcome to Yesson Cutover' }] },
              },
              {
                id: 'b-callout',
                type: 'callout',
                has_children: false,
                callout: {
                  icon: { type: 'emoji', emoji: '✅' },
                  rich_text: [{ plain_text: 'Zero AI and zero billing chrome per R1.' }],
                },
              },
              {
                id: 'b-img',
                type: 'image',
                has_children: false,
                image: {
                  type: 'file',
                  file: { url: 'https://files.notion.test/hero.png' },
                  caption: [{ plain_text: 'Visual QA Screenshot' }],
                },
              },
              {
                id: 'b-pdf',
                type: 'file',
                has_children: false,
                file: {
                  type: 'file',
                  name: 'reference.pdf',
                  file: { url: 'https://files.notion.test/reference.pdf' },
                },
              },
              {
                id: 'b-ai-excluded',
                type: 'meeting_notes',
                has_children: false,
                meeting_notes: {},
              },
            ],
            has_more: false,
          }),
          { status: 200 },
        );
      }

      if (url.includes('/v1/blocks/n-row-bug-1/children')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 'b-row-todo',
                type: 'to_do',
                has_children: false,
                to_do: { checked: true, rich_text: [{ plain_text: 'Verify fix on clean build' }] },
              },
            ],
            has_more: false,
          }),
          { status: 200 },
        );
      }

      if (url.includes('/v1/comments')) {
        return new Response(JSON.stringify({ results: [], has_more: false }), { status: 200 });
      }

      if (url === 'https://files.notion.test/hero.png') {
        return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }
      if (url === 'https://files.notion.test/reference.pdf') {
        return new Response(pdfBytes, {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        });
      }

      return new Response('Not Found', { status: 404 });
    };

    // 1. Run Resumable Notion API Import
    const importService = new PortabilityImportService(db, blobStore);
    const job = await importService.runNotionApiImport({
      workspaceId: wsId,
      notionToken: 'secret_cutover_fixture_token',
      fetchFn: notionFetch,
      retryBaseDelayMs: 1,
    });

    expect(job.status).toBe('completed');
    expect(job.parity_report).toBeDefined();
    expect(job.stats.pages_imported).toBe(1);
    expect(job.stats.databases_imported).toBe(1);
    expect(job.stats.rows_imported).toBe(1);
    expect(job.stats.files_rehosted).toBe(2);
    expect(job.stats.skipped_ai_blocks).toBe(1); // FIX-PG-52 R1 AI block skipped & logged
    expect(job.parity_report?.formula_checks.length).toBeGreaterThanOrEqual(1);
    expect(job.parity_report?.formula_checks.every((c) => c.matched)).toBe(true);

    // 2. Migrate all re-hosted Notion blobs from local-fs -> s3 with SHA-256 verification
    const s3Uri = `s3://yesson-cutover-gate?endpoint=${encodeURIComponent(s3Server.endpoint)}&region=us-east-1&accessKeyId=ak&secretAccessKey=sk&forcePathStyle=true`;
    const migRes = await runCli([
      'storage',
      'migrate',
      '--from',
      `local-fs://${blobDir}`,
      '--to',
      s3Uri,
      '--verify',
    ]);
    expect(migRes.exitCode).toBe(0);
    const migSummary = JSON.parse(migRes.output) as {
      totalScanned: number;
      migrated: number;
      verified: number;
      failed: number;
    };
    expect(migSummary.totalScanned).toBe(2);
    expect(migSummary.migrated).toBe(2);
    expect(migSummary.verified).toBe(2);
    expect(migSummary.failed).toBe(0);

    // 3. Export Obsidian-compatible Mirror -> Re-import into fresh workspace (100% portability escape hatch)
    const mirrorService = new ExportMirrorService(db, blobStore);
    const mirrorRes = await mirrorService.exportWorkspaceMirror({
      workspaceId: wsId,
      outDir: mirrorDir,
    });
    expect(mirrorRes.pages_exported).toBeGreaterThanOrEqual(1);
    expect(mirrorRes.databases_exported).toBe(1);

    const reimportRes = await runMarkdownVaultImport(importService, {
      workspaceId: reimportWsId,
      folderPath: mirrorDir,
    });
    expect(reimportRes.status).toBe('completed');
    expect(reimportRes.stats.databases_imported).toBe(1);
    expect(reimportRes.stats.pages_imported).toBeGreaterThanOrEqual(1);
  });
});
