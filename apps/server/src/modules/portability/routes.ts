import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import {
  CreateBulkExportRequestSchema,
  ExportMirrorRequestSchema,
  ResumeNotionApiImportRequestSchema,
  SinglePagePdfExportRequestSchema,
  StartHtmlImportRequestSchema,
  StartMarkdownVaultImportRequestSchema,
  StartNotionApiImportRequestSchema,
  StartNotionZipImportRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { OutboundEgressPolicy } from '../security/http-hardening.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import type { BulkExportService, BulkExportWorker } from './bulk-export-service.js';
import type { ExportMirrorService } from './export-mirror.js';
import { runHtmlImport } from './html-importer.js';
import { runMarkdownVaultImport } from './markdown-vault-importer.js';
import type { FetchLike } from './notion-client.js';
import type { PortabilityImportService } from './notion-importer.js';
import { runNotionZipImport } from './notion-zip-importer.js';
import { formatParityReportMarkdown } from './parity-report.js';

export interface PortabilityRoutesOptions {
  notionFetchFn?: FetchLike;
  egressPolicy?: OutboundEgressPolicy;
  retryBaseDelayMs?: number;
  exportMirrorService?: ExportMirrorService;
  securityPolicyService?: SecurityPolicyService;
  bulkExportService?: BulkExportService;
  bulkExportWorker?: BulkExportWorker;
}

export function registerPortabilityRoutes(
  app: FastifyInstance,
  service: PortabilityImportService,
  options: PortabilityRoutesOptions = {},
): void {
  // 1. Start or resume a Notion API import job (token is never stored in DB or Git)
  app.post('/api/import/notion/api', async (request, reply) => {
    const parsed = StartNotionApiImportRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(
        400,
        'validation_error',
        'Invalid Notion API import request',
        parsed.error.flatten(),
      );
    }

    const data = parsed.data;
    const actorId = request.actorId ?? null;

    if (data.wait) {
      const completed = await service.runNotionApiImport({
        workspaceId: data.workspace_id,
        notionToken: data.notion_token,
        actorId,
        ...(data.root_page_id ? { rootPageId: data.root_page_id } : {}),
        includeComments: data.include_comments,
        ...(data.resume_job_id ? { resumeJobId: data.resume_job_id } : {}),
        notionVersion: data.notion_version,
        ...(data.api_base_url ? { apiBaseUrl: data.api_base_url } : {}),
        ...(options.notionFetchFn ? { fetchFn: options.notionFetchFn } : {}),
        ...(options.egressPolicy ? { egressPolicy: options.egressPolicy } : {}),
        ...(options.retryBaseDelayMs !== undefined
          ? { retryBaseDelayMs: options.retryBaseDelayMs }
          : {}),
      });
      return reply.status(201).send(completed);
    }

    const job = data.resume_job_id
      ? await service.getImportJob(data.workspace_id, data.resume_job_id)
      : await service.createImportJob({
          workspaceId: data.workspace_id,
          source: 'notion_api',
          actorId,
          includeComments: data.include_comments,
        });

    void service
      .runNotionApiImport({
        workspaceId: data.workspace_id,
        notionToken: data.notion_token,
        actorId,
        ...(data.root_page_id ? { rootPageId: data.root_page_id } : {}),
        includeComments: data.include_comments,
        resumeJobId: job.id,
        notionVersion: data.notion_version,
        ...(data.api_base_url ? { apiBaseUrl: data.api_base_url } : {}),
        ...(options.notionFetchFn ? { fetchFn: options.notionFetchFn } : {}),
        ...(options.egressPolicy ? { egressPolicy: options.egressPolicy } : {}),
        ...(options.retryBaseDelayMs !== undefined
          ? { retryBaseDelayMs: options.retryBaseDelayMs }
          : {}),
      })
      .catch((err) => {
        app.log.error({ err, jobId: job.id }, 'Background Notion API import failed');
      });

    return reply.status(202).send(job);
  });

  // 2. Import a Notion Markdown & CSV ZIP export (offline fallback)
  app.post('/api/import/notion/zip', { bodyLimit: 100 * 1024 * 1024 }, async (request, reply) => {
    const parsed = StartNotionZipImportRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(
        400,
        'validation_error',
        'Invalid Notion ZIP import request',
        parsed.error.flatten(),
      );
    }

    const data = parsed.data;
    const actorId = request.actorId ?? null;
    const zipBuffer = Buffer.from(data.zip_base64, 'base64');

    const completed = await runNotionZipImport(service, {
      workspaceId: data.workspace_id,
      zipBuffer,
      filename: data.filename,
      actorId,
    });

    return reply.status(201).send(completed);
  });

  // 3. List import jobs in a workspace
  app.get<{ Querystring: { workspace_id?: string } }>(
    '/api/import/jobs',
    async (request, reply) => {
      const workspaceId = request.query.workspace_id;
      if (!workspaceId) {
        throw new HttpError(400, 'validation_error', 'workspace_id query parameter is required');
      }
      const items = await service.listImportJobs(workspaceId);
      return reply.status(200).send({ items });
    },
  );

  // 4. Get single import job status, live progress & Parity Report
  app.get<{ Params: { id: string }; Querystring: { workspace_id?: string } }>(
    '/api/import/jobs/:id',
    async (request, reply) => {
      const workspaceId = request.query.workspace_id;
      if (!workspaceId) {
        throw new HttpError(400, 'validation_error', 'workspace_id query parameter is required');
      }
      const job = await service.getImportJob(workspaceId, request.params.id);
      return reply.status(200).send(job);
    },
  );

  // 5. Resume a paused/failed Notion API import job
  app.post<{ Params: { id: string } }>('/api/import/jobs/:id/resume', async (request, reply) => {
    const parsed = ResumeNotionApiImportRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(
        400,
        'validation_error',
        'Invalid resume request',
        parsed.error.flatten(),
      );
    }

    const data = parsed.data;
    const actorId = request.actorId ?? null;

    if (data.wait) {
      const resumed = await service.runNotionApiImport({
        workspaceId: data.workspace_id,
        notionToken: data.notion_token,
        actorId,
        resumeJobId: request.params.id,
        notionVersion: data.notion_version,
        ...(data.api_base_url ? { apiBaseUrl: data.api_base_url } : {}),
        ...(options.notionFetchFn ? { fetchFn: options.notionFetchFn } : {}),
        ...(options.egressPolicy ? { egressPolicy: options.egressPolicy } : {}),
        ...(options.retryBaseDelayMs !== undefined
          ? { retryBaseDelayMs: options.retryBaseDelayMs }
          : {}),
      });
      return reply.status(200).send(resumed);
    }

    const existing = await service.getImportJob(data.workspace_id, request.params.id);
    void service
      .runNotionApiImport({
        workspaceId: data.workspace_id,
        notionToken: data.notion_token,
        actorId,
        resumeJobId: request.params.id,
        notionVersion: data.notion_version,
        ...(data.api_base_url ? { apiBaseUrl: data.api_base_url } : {}),
        ...(options.notionFetchFn ? { fetchFn: options.notionFetchFn } : {}),
        ...(options.egressPolicy ? { egressPolicy: options.egressPolicy } : {}),
        ...(options.retryBaseDelayMs !== undefined
          ? { retryBaseDelayMs: options.retryBaseDelayMs }
          : {}),
      })
      .catch((err) => {
        app.log.error({ err, jobId: request.params.id }, 'Background resume failed');
      });

    return reply.status(202).send(existing);
  });

  // 6. Download Parity Report as JSON or Markdown
  app.get<{
    Params: { id: string };
    Querystring: { workspace_id?: string; format?: string };
  }>('/api/import/jobs/:id/report', async (request, reply) => {
    const workspaceId = request.query.workspace_id;
    if (!workspaceId) {
      throw new HttpError(400, 'validation_error', 'workspace_id query parameter is required');
    }
    const job = await service.getImportJob(workspaceId, request.params.id);
    if (!job.parity_report) {
      throw new HttpError(
        409,
        'conflict',
        'Parity report is not available until the import completes',
      );
    }

    const format = (request.query.format ?? 'json').toLowerCase();
    if (format === 'markdown' || format === 'md') {
      const md = formatParityReportMarkdown(job.parity_report);
      reply.header('Content-Type', 'text/markdown; charset=utf-8');
      reply.header(
        'Content-Disposition',
        `attachment; filename="yesson-parity-report-${job.id.slice(0, 8)}.md"`,
      );
      return reply.status(200).send(md);
    }

    reply.header('Content-Type', 'application/json; charset=utf-8');
    reply.header(
      'Content-Disposition',
      `attachment; filename="yesson-parity-report-${job.id.slice(0, 8)}.json"`,
    );
    return reply.status(200).send(job.parity_report);
  });

  // 7. Import an Obsidian / Markdown vault (ZIP, folder, or file batch)
  app.post('/api/import/markdown', { bodyLimit: 100 * 1024 * 1024 }, async (request, reply) => {
    const parsed = StartMarkdownVaultImportRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(
        400,
        'validation_error',
        'Invalid Markdown/Obsidian vault import request',
        parsed.error.flatten(),
      );
    }

    const data = parsed.data;
    const actorId = request.actorId ?? null;
    const completed = await runMarkdownVaultImport(service, {
      workspaceId: data.workspace_id,
      ...(data.parent_id !== undefined ? { parentId: data.parent_id } : {}),
      actorId,
      ...(data.zip_base64 ? { zipBuffer: Buffer.from(data.zip_base64, 'base64') } : {}),
      ...(data.folder_path ? { folderPath: data.folder_path } : {}),
      ...(data.files
        ? {
            files: data.files.map((f) => ({
              path: f.path,
              data: Buffer.from(f.content_base64, 'base64'),
            })),
          }
        : {}),
    });

    return reply.status(201).send(completed);
  });

  // 8. Import a standalone HTML file cleanly into Yesson blocks
  app.post('/api/import/html', { bodyLimit: 50 * 1024 * 1024 }, async (request, reply) => {
    const parsed = StartHtmlImportRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(
        400,
        'validation_error',
        'Invalid HTML import request',
        parsed.error.flatten(),
      );
    }

    const data = parsed.data;
    const actorId = request.actorId ?? null;
    const htmlContent =
      data.html !== undefined
        ? data.html
        : Buffer.from(data.html_base64 ?? '', 'base64').toString('utf8');

    const completed = await runHtmlImport(service, {
      workspaceId: data.workspace_id,
      ...(data.parent_id !== undefined ? { parentId: data.parent_id } : {}),
      actorId,
      filename: data.filename,
      ...(data.title ? { title: data.title } : {}),
      html: htmlContent,
    });

    return reply.status(201).send(completed);
  });

  // 9. Trigger an atomic Obsidian-compatible export mirror (ADR-0004)
  app.post('/api/export/mirror', async (request, reply) => {
    if (!options.exportMirrorService) {
      throw new HttpError(503, 'service_unavailable', 'Export mirror service is not configured');
    }
    const parsed = ExportMirrorRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(
        400,
        'validation_error',
        'Invalid export mirror request',
        parsed.error.flatten(),
      );
    }

    if (options.securityPolicyService) {
      await options.securityPolicyService.assertExportAllowed(parsed.data.workspace_id, null);
    }

    const result = await options.exportMirrorService.exportWorkspaceMirror({
      workspaceId: parsed.data.workspace_id,
      outDir: parsed.data.out_dir,
      actorId: request.actorId ?? null,
    });

    return reply.status(200).send(result);
  });

  // 10. Bulk Workspace & Subtree Exports (Markdown/CSV, HTML, Bulk PDF ZIP via pg-boss + BlobStore)
  const exportPrefixes = ['/api/export', '/export'] as const;
  for (const prefix of exportPrefixes) {
    app.post(`${prefix}/jobs`, async (request, reply) => {
      if (!options.bulkExportService) {
        throw new HttpError(503, 'service_unavailable', 'Bulk export service is not configured');
      }
      const parsed = CreateBulkExportRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new HttpError(
          400,
          'validation_error',
          'Invalid bulk export request',
          parsed.error.flatten(),
        );
      }

      const actorId = resolveRequestActorId(request, parsed.data.actor_id);
      const job = await options.bulkExportService.createExportJob(parsed.data, actorId);

      if (parsed.data.wait) {
        const completed = await options.bulkExportService.processExportJob(
          job.id,
          parsed.data.workspace_id,
          actorId,
        );
        return reply.status(201).send(completed);
      }

      if (options.bulkExportWorker) {
        await options.bulkExportWorker.enqueue(job.id, parsed.data.workspace_id, actorId);
      } else {
        void options.bulkExportService
          .processExportJob(job.id, parsed.data.workspace_id, actorId)
          .catch((err) => {
            app.log.error({ err, jobId: job.id }, 'Background bulk export failed');
          });
      }

      return reply.status(202).send(job);
    });

    app.get<{ Querystring: { workspace_id?: string; actor_id?: string } }>(
      `${prefix}/jobs`,
      async (request, reply) => {
        if (!options.bulkExportService) {
          throw new HttpError(503, 'service_unavailable', 'Bulk export service is not configured');
        }
        const wsParsed = uuidV7Schema.safeParse(request.query.workspace_id);
        if (!wsParsed.success) {
          throw new HttpError(
            400,
            'validation_error',
            'Valid workspace_id query parameter is required',
          );
        }
        const actorId = resolveRequestActorId(request, request.query.actor_id);
        const items = await options.bulkExportService.listExportJobs(wsParsed.data, actorId);
        return reply.status(200).send({ items });
      },
    );

    app.get<{ Params: { id: string }; Querystring: { workspace_id?: string; actor_id?: string } }>(
      `${prefix}/jobs/:id`,
      async (request, reply) => {
        if (!options.bulkExportService) {
          throw new HttpError(503, 'service_unavailable', 'Bulk export service is not configured');
        }
        const wsParsed = uuidV7Schema.safeParse(request.query.workspace_id);
        const idParsed = uuidV7Schema.safeParse(request.params.id);
        if (!wsParsed.success || !idParsed.success) {
          throw new HttpError(
            400,
            'validation_error',
            'Valid workspace_id and job id are required',
          );
        }
        const actorId = resolveRequestActorId(request, request.query.actor_id);
        const job = await options.bulkExportService.getExportJob(
          wsParsed.data,
          idParsed.data,
          actorId,
        );
        return reply.status(200).send(job);
      },
    );

    app.get<{ Params: { id: string }; Querystring: { workspace_id?: string; actor_id?: string } }>(
      `${prefix}/jobs/:id/download`,
      async (request, reply) => {
        if (!options.bulkExportService) {
          throw new HttpError(503, 'service_unavailable', 'Bulk export service is not configured');
        }
        const wsParsed = uuidV7Schema.safeParse(request.query.workspace_id);
        const idParsed = uuidV7Schema.safeParse(request.params.id);
        if (!wsParsed.success || !idParsed.success) {
          throw new HttpError(
            400,
            'validation_error',
            'Valid workspace_id and job id are required',
          );
        }
        const actorId = resolveRequestActorId(request, request.query.actor_id);
        const archive = await options.bulkExportService.openExportArchive(
          wsParsed.data,
          idParsed.data,
          actorId,
        );

        reply.header('Content-Type', 'application/zip');
        reply.header('Content-Disposition', `attachment; filename="${archive.filename}"`);
        reply.header('X-Content-Type-Options', 'nosniff');
        if (archive.byteSize !== null) {
          reply.header('Content-Length', String(archive.byteSize));
        }
        const nodeStream = Readable.fromWeb(archive.stream as unknown as NodeWebReadableStream);
        return reply.status(200).send(nodeStream);
      },
    );
  }

  // 11. Single-Page Print-Fidelity PDF Export (Playwright headless Chromium)
  const pageExportPrefixes = ['/api/pages', '/pages'] as const;
  for (const prefix of pageExportPrefixes) {
    app.post<{ Params: { id: string } }>(`${prefix}/:id/export/pdf`, async (request, reply) => {
      if (!options.bulkExportService) {
        throw new HttpError(503, 'service_unavailable', 'PDF export service is not configured');
      }
      const idParsed = uuidV7Schema.safeParse(request.params.id);
      if (!idParsed.success) {
        throw new HttpError(400, 'validation_error', 'Valid page id is required');
      }
      const parsed = SinglePagePdfExportRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new HttpError(
          400,
          'validation_error',
          'Invalid PDF export request',
          parsed.error.flatten(),
        );
      }

      const actorId = resolveRequestActorId(request, parsed.data.actor_id);
      const { buffer, filename } = await options.bulkExportService.exportSinglePagePdf(
        parsed.data.workspace_id,
        idParsed.data,
        parsed.data,
        actorId,
      );

      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Disposition', `attachment; filename="${filename}"`);
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Content-Length', String(buffer.byteLength));
      return reply.status(200).send(buffer);
    });
  }
}
