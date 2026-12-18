import {
  ResumeNotionApiImportRequestSchema,
  StartNotionApiImportRequestSchema,
  StartNotionZipImportRequestSchema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import type { FetchLike } from './notion-client.js';
import type { PortabilityImportService } from './notion-importer.js';
import { runNotionZipImport } from './notion-zip-importer.js';
import { formatParityReportMarkdown } from './parity-report.js';

export interface PortabilityRoutesOptions {
  notionFetchFn?: FetchLike;
  retryBaseDelayMs?: number;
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
        ...(options.retryBaseDelayMs !== undefined ? { retryBaseDelayMs: options.retryBaseDelayMs } : {}),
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
        ...(options.retryBaseDelayMs !== undefined ? { retryBaseDelayMs: options.retryBaseDelayMs } : {}),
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
  app.get<{ Querystring: { workspace_id?: string } }>('/api/import/jobs', async (request, reply) => {
    const workspaceId = request.query.workspace_id;
    if (!workspaceId) {
      throw new HttpError(400, 'validation_error', 'workspace_id query parameter is required');
    }
    const items = await service.listImportJobs(workspaceId);
    return reply.status(200).send({ items });
  });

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
        ...(options.retryBaseDelayMs !== undefined ? { retryBaseDelayMs: options.retryBaseDelayMs } : {}),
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
        ...(options.retryBaseDelayMs !== undefined ? { retryBaseDelayMs: options.retryBaseDelayMs } : {}),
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
      throw new HttpError(409, 'conflict', 'Parity report is not available until the import completes');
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
}
