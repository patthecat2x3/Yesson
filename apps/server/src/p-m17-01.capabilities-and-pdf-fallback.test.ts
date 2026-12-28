import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ApiErrorEnvelopeSchema, createUuidV7, MetaResponseSchema } from '@yesson/contracts';
import { createBlobStore } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import {
  detectHostMemoryLimitMb,
  evaluatePdfExportCapability,
  MIN_PDF_EXPORT_MEMORY_MB,
  type PdfRenderer,
} from './modules/portability/pdf-renderer.js';
import { readZipEntries } from './modules/portability/zip-reader.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

function buildSimpleYDoc(lines: string[]): Buffer {
  const ydoc = new Y.Doc();
  const frag = ydoc.getXmlFragment('prosemirror');
  for (const line of lines) {
    const p = new Y.XmlElement('paragraph');
    const txt = new Y.XmlText();
    txt.insert(0, line);
    p.insert(0, [txt]);
    frag.insert(frag.length, [p]);
  }
  return Buffer.from(Y.encodeStateAsUpdate(ydoc));
}

describe('P-M17-01: Runtime Capability Detection (/v1/meta) & Graceful PDF Export Degradation', () => {
  it('1. Evaluates host memory limits and Chromium capability combinations accurately', () => {
    expect(MIN_PDF_EXPORT_MEMORY_MB).toBe(1024);

    // Explicit env override
    expect(
      detectHostMemoryLimitMb({
        env: { YESSON_MEMORY_LIMIT_MB: '512' },
      }),
    ).toBe(512);

    // Healthy host: Chromium installed + >= 1024 MiB RAM
    const healthy = evaluatePdfExportCapability({
      chromiumAvailable: true,
      memoryLimitMb: 2048,
      env: {},
    });
    expect(healthy.available).toBe(true);
    expect(healthy.reason).toBeNull();
    expect(healthy.message).toBeNull();
    expect(healthy.memoryLimitMb).toBe(2048);

    // Low RAM (< 1 GiB) with Chromium present -> degraded with actionable guidance
    const lowRam = evaluatePdfExportCapability({
      chromiumAvailable: true,
      memoryLimitMb: 512,
      env: {},
    });
    expect(lowRam.available).toBe(false);
    expect(lowRam.reason).toBe('insufficient_memory');
    expect(lowRam.message).toContain('512 MiB');
    expect(lowRam.message).toContain('1024 MiB');
    expect(lowRam.message).toContain('Markdown, HTML, and CSV');
    expect(lowRam.guidance.length).toBeGreaterThan(0);

    // Missing Chromium with plenty of RAM -> degraded with actionable guidance
    const noChromium = evaluatePdfExportCapability({
      chromiumAvailable: false,
      memoryLimitMb: 4096,
      env: {},
    });
    expect(noChromium.available).toBe(false);
    expect(noChromium.reason).toBe('chromium_missing');
    expect(noChromium.message).toContain('Chromium');
    expect(noChromium.guidance.some((g) => g.includes('playwright install chromium'))).toBe(true);

    // Explicit config disable
    const disabled = evaluatePdfExportCapability({
      chromiumAvailable: true,
      memoryLimitMb: 4096,
      env: { YESSON_DISABLE_PDF_EXPORT: 'true' },
    });
    expect(disabled.available).toBe(false);
    expect(disabled.reason).toBe('disabled_by_config');
  });

  it('2. Exposes capabilities.pdf_export, capabilities.valkey & capabilities.memory_limit_mb on GET /v1/meta', async () => {
    const healthyApp = await buildServer({
      config: {
        nodeEnv: 'test',
        requireAuth: false,
        valkeyUrl: 'redis://127.0.0.1:6379',
      },
      runtimeCapabilities: {
        chromiumAvailable: true,
        memoryLimitMb: 2048,
      },
    });
    try {
      const res = await healthyApp.inject({ method: 'GET', url: '/v1/meta' });
      expect(res.statusCode).toBe(200);
      const body = MetaResponseSchema.parse(res.json());
      expect(body.capabilities.pdf_export).toBe(true);
      expect(body.capabilities.pdf_export_reason).toBeNull();
      expect(body.capabilities.valkey).toBe(true);
      expect(body.capabilities.memory_limit_mb).toBe(2048);
    } finally {
      await healthyApp.close();
    }

    const degradedApp = await buildServer({
      config: {
        nodeEnv: 'test',
        requireAuth: false,
        valkeyUrl: undefined,
      },
      runtimeCapabilities: {
        chromiumAvailable: true,
        memoryLimitMb: 512,
      },
    });
    try {
      const res = await degradedApp.inject({ method: 'GET', url: '/v1/meta' });
      expect(res.statusCode).toBe(200);
      const body = MetaResponseSchema.parse(res.json());
      expect(body.capabilities.pdf_export).toBe(false);
      expect(body.capabilities.pdf_export_reason).toContain('512 MiB');
      expect(body.capabilities.valkey).toBe(false);
      expect(body.capabilities.memory_limit_mb).toBe(512);
    } finally {
      await degradedApp.close();
    }
  });

  describe('Live Postgres PDF Degradation & Export Preservation', () => {
    let db: ReturnType<typeof createDatabase>;
    let tmpBlobDir: string;
    let lowRamApp: FastifyInstance;
    let missingChromiumApp: FastifyInstance;
    let runtimeLaunchFailApp: FastifyInstance;

    const workspaceId = createUuidV7();
    const ownerId = createUuidV7();
    const pageId = createUuidV7();
    let collectionId = '';

    beforeAll(async () => {
      await runMigrations(DATABASE_URL);
      db = createDatabase(DATABASE_URL);
      tmpBlobDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-p-m17-01-blobs-'));
      const blobStore = createBlobStore({ driver: 'local-fs', rootDir: tmpBlobDir });

      const stubRenderer: PdfRenderer = {
        renderHtmlToPdf: async () => Buffer.from('%PDF-1.4 stub'),
        close: async () => {},
      };

      const failingLaunchRenderer: PdfRenderer = {
        renderHtmlToPdf: async () => {
          throw new Error(
            "browserType.launch: Executable doesn't exist at /ms-playwright/chromium/chrome",
          );
        },
        close: async () => {},
      };

      lowRamApp = await buildServer({
        config: {
          databaseUrl: DATABASE_URL,
          enableHocuspocus: false,
          enablePgBoss: false,
          requireAuth: false,
        },
        blobStore,
        pdfRenderer: stubRenderer,
        runtimeCapabilities: {
          chromiumAvailable: true,
          memoryLimitMb: 512,
        },
        enableReminderScheduler: false,
        enableNotificationWorker: false,
        enableAutomationWorker: false,
        enableWebhookWorker: false,
        enableAuditLogWorker: false,
        enableWikiVerificationScheduler: false,
        enableRetentionScheduler: false,
        enableBulkExportWorker: false,
      });

      missingChromiumApp = await buildServer({
        config: {
          databaseUrl: DATABASE_URL,
          enableHocuspocus: false,
          enablePgBoss: false,
          requireAuth: false,
        },
        blobStore,
        pdfRenderer: stubRenderer,
        runtimeCapabilities: {
          chromiumAvailable: false,
          memoryLimitMb: 4096,
        },
        enableReminderScheduler: false,
        enableNotificationWorker: false,
        enableAutomationWorker: false,
        enableWebhookWorker: false,
        enableAuditLogWorker: false,
        enableWikiVerificationScheduler: false,
        enableRetentionScheduler: false,
        enableBulkExportWorker: false,
      });

      runtimeLaunchFailApp = await buildServer({
        config: {
          databaseUrl: DATABASE_URL,
          enableHocuspocus: false,
          enablePgBoss: false,
          requireAuth: false,
        },
        blobStore,
        pdfRenderer: failingLaunchRenderer,
        runtimeCapabilities: {
          chromiumAvailable: true,
          memoryLimitMb: 4096,
        },
        enableReminderScheduler: false,
        enableNotificationWorker: false,
        enableAutomationWorker: false,
        enableWebhookWorker: false,
        enableAuditLogWorker: false,
        enableWikiVerificationScheduler: false,
        enableRetentionScheduler: false,
        enableBulkExportWorker: false,
      });

      const now = new Date();
      const suffix = workspaceId.slice(-10);

      await db
        .insertInto('workspace')
        .values({
          id: workspaceId,
          name: 'P-M17-01 Capability Test Workspace',
          slug: `p-m17-01-${suffix}`,
          created_at: now,
          updated_at: now,
        })
        .execute();

      await db
        .insertInto('user')
        .values({
          id: ownerId,
          email: `owner-${suffix}@example.com`,
          name: 'P-M17 Owner',
          email_verified: true,
          created_at: now,
          updated_at: now,
        })
        .execute();

      await db
        .insertInto('workspace_member')
        .values({
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: ownerId,
          role: 'workspace_owner',
          created_at: now,
          updated_at: now,
        })
        .execute();

      await db
        .insertInto('block')
        .values({
          id: pageId,
          workspace_id: workspaceId,
          parent_id: null,
          type: 'page',
          title: 'Capability Degradation Test Page',
          properties: JSON.stringify({}),
          sort_key: 'a1',
          created_by: ownerId,
          updated_by: ownerId,
          created_at: now,
          updated_at: now,
        })
        .execute();

      await db
        .insertInto('yjs_doc')
        .values({
          block_id: pageId,
          workspace_id: workspaceId,
          snapshot: buildSimpleYDoc([
            'Markdown, HTML, and CSV exports must remain 100% available.',
          ]),
          state_vector_version: 1,
          updated_at: now,
        })
        .execute();

      // Create a database & row via API to verify direct CSV export stays 100% functional
      const createDbRes = await lowRamApp.inject({
        method: 'POST',
        url: '/api/databases',
        headers: { 'x-actor-id': ownerId },
        payload: {
          workspace_id: workspaceId,
          title: 'Tasks CSV Check',
        },
      });
      expect(createDbRes.statusCode, createDbRes.body).toBe(201);
      collectionId = (createDbRes.json() as { id: string }).id;

      const createRowRes = await lowRamApp.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/rows`,
        headers: { 'x-actor-id': ownerId },
        payload: {
          workspace_id: workspaceId,
          title: 'Verify CSV Export on 512 MiB VPS',
        },
      });
      expect(createRowRes.statusCode).toBe(201);
    }, 30_000);

    afterAll(async () => {
      await lowRamApp?.close();
      await missingChromiumApp?.close();
      await runtimeLaunchFailApp?.close();
      if (db) {
        await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
        await db.deleteFrom('user').where('id', '=', ownerId).execute();
        await db.destroy();
      }
      if (tmpBlobDir) {
        await rm(tmpBlobDir, { recursive: true, force: true });
      }
    });

    it('3. Returns structured HTTP 503 on single-page & bulk PDF export when host RAM < 1 GiB while keeping Markdown, HTML & CSV 100% functional', async () => {
      // Single-page PDF -> structured 503
      const singlePdf = await lowRamApp.inject({
        method: 'POST',
        url: `/api/pages/${pageId}/export/pdf`,
        headers: { 'x-actor-id': ownerId },
        payload: { workspace_id: workspaceId, pdf_page_format: 'A4' },
      });
      expect(singlePdf.statusCode).toBe(503);
      const singleErr = ApiErrorEnvelopeSchema.parse(singlePdf.json());
      expect(singleErr.code).toBe('service_unavailable');
      expect(singleErr.details?.['error_subcode']).toBe('pdf_export_unavailable');
      expect(singleErr.message).toContain('512 MiB');
      expect(singleErr.details?.['reason']).toBe('insufficient_memory');
      expect(singleErr.details?.['memory_limit_mb']).toBe(512);
      expect(singleErr.details?.['min_required_memory_mb']).toBe(1024);
      expect(singleErr.details?.['available_export_formats']).toEqual(['markdown', 'html', 'csv']);
      expect(Array.isArray(singleErr.details?.['guidance'])).toBe(true);

      // Bulk PDF -> structured 503
      const bulkPdf = await lowRamApp.inject({
        method: 'POST',
        url: '/api/export/jobs',
        headers: { 'x-actor-id': ownerId },
        payload: {
          workspace_id: workspaceId,
          scope: 'workspace',
          format: 'pdf',
          include_subpages: true,
          wait: true,
        },
      });
      expect(bulkPdf.statusCode).toBe(503);
      const bulkErr = ApiErrorEnvelopeSchema.parse(bulkPdf.json());
      expect(bulkErr.code).toBe('service_unavailable');
      expect(bulkErr.details?.['error_subcode']).toBe('pdf_export_unavailable');
      expect(bulkErr.details?.['reason']).toBe('insufficient_memory');

      // Markdown/CSV bulk export -> 100% functional (201 + valid ZIP)
      const mdJob = await lowRamApp.inject({
        method: 'POST',
        url: '/api/export/jobs',
        headers: { 'x-actor-id': ownerId },
        payload: {
          workspace_id: workspaceId,
          scope: 'workspace',
          format: 'markdown_csv',
          include_subpages: true,
          wait: true,
        },
      });
      expect(mdJob.statusCode).toBe(201);
      const mdBody = mdJob.json() as { status: string; download_url: string };
      expect(mdBody.status).toBe('completed');
      const mdZipRes = await lowRamApp.inject({
        method: 'GET',
        url: mdBody.download_url,
        headers: { 'x-actor-id': ownerId },
      });
      expect(mdZipRes.statusCode).toBe(200);
      const mdEntries = readZipEntries(mdZipRes.rawPayload);
      expect(mdEntries.some((e) => e.name.endsWith('.md'))).toBe(true);
      expect(mdEntries.some((e) => e.name.endsWith('.csv'))).toBe(true);

      // HTML bulk export -> 100% functional (201 + valid ZIP)
      const htmlJob = await lowRamApp.inject({
        method: 'POST',
        url: '/api/export/jobs',
        headers: { 'x-actor-id': ownerId },
        payload: {
          workspace_id: workspaceId,
          scope: 'workspace',
          format: 'html',
          include_subpages: true,
          wait: true,
        },
      });
      expect(htmlJob.statusCode).toBe(201);
      const htmlBody = htmlJob.json() as { status: string; download_url: string };
      expect(htmlBody.status).toBe('completed');
      const htmlZipRes = await lowRamApp.inject({
        method: 'GET',
        url: htmlBody.download_url,
        headers: { 'x-actor-id': ownerId },
      });
      expect(htmlZipRes.statusCode).toBe(200);
      const htmlEntries = readZipEntries(htmlZipRes.rawPayload);
      expect(htmlEntries.some((e) => e.name === 'index.html')).toBe(true);

      // Direct Database CSV export -> 100% functional (200 + RFC-4180 CSV)
      const csvRes = await lowRamApp.inject({
        method: 'GET',
        url: `/api/databases/${collectionId}/export/csv?workspace_id=${workspaceId}`,
        headers: { 'x-actor-id': ownerId },
      });
      expect(csvRes.statusCode).toBe(200);
      expect(csvRes.headers['content-type']).toContain('text/csv');
      expect(csvRes.body).toContain('Verify CSV Export on 512 MiB VPS');
    });

    it('4. Returns structured HTTP 503 when Chromium is absent and degrades runtime Chromium launch failures to 503 (never 500)', async () => {
      // Chromium absent
      const resMissing = await missingChromiumApp.inject({
        method: 'POST',
        url: `/api/pages/${pageId}/export/pdf`,
        headers: { 'x-actor-id': ownerId },
        payload: { workspace_id: workspaceId, pdf_page_format: 'Letter' },
      });
      expect(resMissing.statusCode).toBe(503);
      const missingErr = ApiErrorEnvelopeSchema.parse(resMissing.json());
      expect(missingErr.code).toBe('service_unavailable');
      expect(missingErr.details?.['error_subcode']).toBe('pdf_export_unavailable');
      expect(missingErr.details?.['reason']).toBe('chromium_missing');
      expect(missingErr.details?.['chromium_available']).toBe(false);

      // Runtime launch failure -> graceful 503 (not 500)
      const resLaunchFail = await runtimeLaunchFailApp.inject({
        method: 'POST',
        url: `/api/pages/${pageId}/export/pdf`,
        headers: { 'x-actor-id': ownerId },
        payload: { workspace_id: workspaceId, pdf_page_format: 'A4' },
      });
      expect(resLaunchFail.statusCode).toBe(503);
      const launchErr = ApiErrorEnvelopeSchema.parse(resLaunchFail.json());
      expect(launchErr.code).toBe('service_unavailable');
      expect(launchErr.details?.['error_subcode']).toBe('pdf_export_unavailable');
      expect(launchErr.details?.['reason']).toBe('chromium_launch_failed');
      expect(launchErr.details?.['available_export_formats']).toEqual(['markdown', 'html', 'csv']);
    });

    it('5. Enforces workspace disable_export security policy (403) before PDF capability checks (503)', async () => {
      await lowRamApp.inject({
        method: 'PUT',
        url: `/api/workspaces/${workspaceId}/security/policy`,
        headers: { 'x-actor-id': ownerId },
        payload: { disable_export: true },
      });

      const blocked = await lowRamApp.inject({
        method: 'POST',
        url: `/api/pages/${pageId}/export/pdf`,
        headers: { 'x-actor-id': ownerId },
        payload: { workspace_id: workspaceId, pdf_page_format: 'A4' },
      });
      expect(blocked.statusCode).toBe(403);

      await lowRamApp.inject({
        method: 'PUT',
        url: `/api/workspaces/${workspaceId}/security/policy`,
        headers: { 'x-actor-id': ownerId },
        payload: { disable_export: false },
      });
    });
  });
});
