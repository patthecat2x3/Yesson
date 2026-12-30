import type { ImportJob, ParityReport } from '@yesson/contracts';
import { apiFetch } from './api-fetch';
import { getApiBaseUrl } from './server-config';

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `Request failed (HTTP ${res.status})`;
    try {
      const err = (await res.json()) as { message?: string };
      if (err.message) msg = err.message;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export async function startNotionApiImport(params: {
  workspaceId: string;
  notionToken: string;
  rootPageId?: string;
  includeComments?: boolean;
  resumeJobId?: string;
}): Promise<ImportJob> {
  const res = await apiFetch(`${getApiBaseUrl()}/import/notion/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      workspace_id: params.workspaceId,
      notion_token: params.notionToken,
      ...(params.rootPageId?.trim() ? { root_page_id: params.rootPageId.trim() } : {}),
      include_comments: params.includeComments ?? true,
      ...(params.resumeJobId ? { resume_job_id: params.resumeJobId } : {}),
      wait: false,
    }),
  });
  return parseJsonOrThrow<ImportJob>(res);
}

export async function startNotionZipImport(params: {
  workspaceId: string;
  filename: string;
  zipBase64: string;
}): Promise<ImportJob> {
  const res = await apiFetch(`${getApiBaseUrl()}/import/notion/zip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      workspace_id: params.workspaceId,
      filename: params.filename,
      zip_base64: params.zipBase64,
      wait: true,
    }),
  });
  return parseJsonOrThrow<ImportJob>(res);
}

export async function startMarkdownVaultImport(params: {
  workspaceId: string;
  filename: string;
  zipBase64: string;
}): Promise<ImportJob> {
  const res = await apiFetch(`${getApiBaseUrl()}/import/markdown`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      workspace_id: params.workspaceId,
      filename: params.filename,
      zip_base64: params.zipBase64,
    }),
  });
  return parseJsonOrThrow<ImportJob>(res);
}

export async function startHtmlImport(params: {
  workspaceId: string;
  filename: string;
  html: string;
}): Promise<ImportJob> {
  const res = await apiFetch(`${getApiBaseUrl()}/import/html`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      workspace_id: params.workspaceId,
      filename: params.filename,
      html: params.html,
    }),
  });
  return parseJsonOrThrow<ImportJob>(res);
}

export async function getImportJob(workspaceId: string, jobId: string): Promise<ImportJob> {
  const qs = new URLSearchParams({ workspace_id: workspaceId });
  const res = await apiFetch(
    `${getApiBaseUrl()}/import/jobs/${encodeURIComponent(jobId)}?${qs.toString()}`,
  );
  return parseJsonOrThrow<ImportJob>(res);
}

export async function listImportJobs(workspaceId: string): Promise<ImportJob[]> {
  const qs = new URLSearchParams({ workspace_id: workspaceId });
  const res = await apiFetch(`${getApiBaseUrl()}/import/jobs?${qs.toString()}`);
  const payload = await parseJsonOrThrow<{ items: ImportJob[] }>(res);
  return payload.items;
}

export async function resumeNotionApiImport(params: {
  workspaceId: string;
  jobId: string;
  notionToken: string;
}): Promise<ImportJob> {
  const res = await apiFetch(
    `${getApiBaseUrl()}/import/jobs/${encodeURIComponent(params.jobId)}/resume`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace_id: params.workspaceId,
        notion_token: params.notionToken,
        wait: false,
      }),
    },
  );
  return parseJsonOrThrow<ImportJob>(res);
}

export function getParityReportDownloadUrl(
  workspaceId: string,
  jobId: string,
  format: 'json' | 'markdown',
): string {
  const qs = new URLSearchParams({ workspace_id: workspaceId, format });
  return `${getApiBaseUrl()}/import/jobs/${encodeURIComponent(jobId)}/report?${qs.toString()}`;
}

export function triggerReportDownload(report: ParityReport, format: 'json' | 'markdown'): void {
  let content: string;
  let mime: string;
  let ext: string;

  if (format === 'json') {
    content = JSON.stringify(report, null, 2);
    mime = 'application/json;charset=utf-8';
    ext = 'json';
  } else {
    const s = report.summary;
    const lines = [
      '# Yesson Notion Import Parity Report',
      '',
      `- **Job ID:** \`${report.job_id}\``,
      `- **Source:** \`${report.source}\``,
      `- **Generated:** ${report.generated_at}`,
      '',
      '## Summary',
      `- Pages: ${s.pages_imported}`,
      `- Databases: ${s.databases_imported}`,
      `- Rows: ${s.rows_imported}`,
      `- Blocks: ${s.blocks_imported}`,
      `- Files Re-hosted: ${s.files_rehosted}`,
      `- Relations Resolved: ${s.relations_resolved}`,
      `- Rollups Resolved: ${s.rollups_resolved}`,
      `- Comments Imported: ${s.comments_imported}`,
      `- Formula 2.0 Checks: ${s.formulas_matched}/${s.formulas_checked} matched`,
      `- Skipped AI-only Blocks (R1): ${s.skipped_ai_blocks}`,
      `- Warnings: ${s.warnings_count}`,
    ];
    content = lines.join('\n');
    mime = 'text/markdown;charset=utf-8';
    ext = 'md';
  }

  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `yesson-parity-report-${report.job_id.slice(0, 8)}.${ext}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
