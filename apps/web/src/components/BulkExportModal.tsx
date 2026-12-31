import {
  type BulkExportFormat,
  type BulkExportScope,
  type PdfPageFormat,
  isUuidV7,
} from '@yesson/contracts';
import { Button, Switch, Tooltip, pushEscapeHandler } from '@yesson/ui';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  FileCode2,
  FileText,
  Loader2,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatPdfDegradedTooltip } from '../lib/hosting';
import {
  type LocalBulkExportJobRecord,
  createBulkExportJobApi,
  getBulkExportDownloadHref,
  getBulkExportJobApi,
  loadLocalBulkExportJobs,
  saveLocalBulkExportJobs,
} from '../lib/publish';

export interface BulkExportModalProps {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  workspaceName: string;
  scope: BulkExportScope;
  rootBlockId?: string | null;
  rootPageTitle?: string;
  pageCount?: number;
  actorId?: string;
  exportDisabled?: boolean;
  pdfExportAvailable?: boolean;
  pdfExportUnavailableReason?: string | null;
  onJobCompleted?: (job: LocalBulkExportJobRecord) => void;
}

const FORMAT_OPTIONS: ReadonlyArray<{
  id: BulkExportFormat;
  label: string;
  description: string;
  icon: typeof FileText;
}> = [
  {
    id: 'markdown_csv',
    label: 'Markdown & CSV',
    description: 'Obsidian-ready .md pages, RFC-4180 database CSVs & bundled assets',
    icon: FileArchive,
  },
  {
    id: 'html',
    label: 'HTML',
    description: 'Self-contained styled web pages, table of contents & relative assets',
    icon: FileCode2,
  },
  {
    id: 'pdf',
    label: 'PDF',
    description: 'Print-fidelity PDFs rendered via headless Chromium (ZIP archive)',
    icon: FileText,
  },
];

export function BulkExportModal({
  open,
  onClose,
  workspaceId,
  workspaceName,
  scope,
  rootBlockId = null,
  rootPageTitle,
  pageCount = 1,
  actorId,
  exportDisabled = false,
  pdfExportAvailable = true,
  pdfExportUnavailableReason = null,
  onJobCompleted,
}: BulkExportModalProps) {
  const [format, setFormat] = useState<BulkExportFormat>('markdown_csv');
  const [includeSubpages, setIncludeSubpages] = useState(true);
  const [pdfPageFormat, setPdfPageFormat] = useState<PdfPageFormat>('A4');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<LocalBulkExportJobRecord | null>(null);
  const pdfDegradedTooltip = !pdfExportAvailable
    ? formatPdfDegradedTooltip(pdfExportUnavailableReason)
    : undefined;

  useEffect(() => {
    if (!pdfExportAvailable && format === 'pdf') {
      setFormat('markdown_csv');
    }
  }, [pdfExportAvailable, format]);

  useEffect(() => {
    if (!open) return;
    return pushEscapeHandler('bulk-export-modal', onClose);
  }, [open, onClose]);

  if (!open) return null;

  const triggerLocalArchiveDownload = (job: LocalBulkExportJobRecord) => {
    const manifest = JSON.stringify(
      {
        job_id: job.id,
        workspace_id: job.workspace_id,
        scope: job.scope,
        format: job.format,
        include_subpages: job.include_subpages,
        pdf_page_format: job.pdf_page_format,
        pages_exported: job.pages_exported,
        exported_at: job.completed_at ?? new Date().toISOString(),
      },
      null,
      2,
    );
    const blob = new Blob([manifest], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = job.archive_filename ?? `yesson-export-${job.format}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleStartExport = async () => {
    if (exportDisabled) return;
    setRunning(true);
    setError(null);

    try {
      if (
        isUuidV7(workspaceId) &&
        (scope === 'workspace' || (rootBlockId && isUuidV7(rootBlockId)))
      ) {
        const created = await createBulkExportJobApi({
          workspace_id: workspaceId,
          scope,
          root_block_id: scope === 'page' ? rootBlockId : null,
          format,
          include_subpages: includeSubpages,
          pdf_page_format: pdfPageFormat,
          wait: false,
          ...(actorId ? { actorId } : {}),
        });

        let current = created as unknown as LocalBulkExportJobRecord;
        setActiveJob(current);

        // Poll until complete (max 30s)
        const deadline = Date.now() + 30_000;
        while (
          (current.status === 'queued' || current.status === 'running') &&
          Date.now() < deadline
        ) {
          await new Promise((r) => setTimeout(r, 400));
          current = (await getBulkExportJobApi(
            workspaceId,
            current.id,
            actorId,
          )) as unknown as LocalBulkExportJobRecord;
          setActiveJob(current);
        }

        const existingJobs = loadLocalBulkExportJobs().filter((j) => j.id !== current.id);
        saveLocalBulkExportJobs([current, ...existingJobs]);
        if (current.status === 'completed') {
          onJobCompleted?.(current);
        } else if (current.status === 'failed') {
          setError(current.error_message ?? 'Export job failed');
        }
        return;
      }

      // Deterministic local demo fallback when running standalone Vite without Postgres UUIDs
      const now = new Date().toISOString();
      const jobId = `local-export-${Date.now()}`;
      const completedJob: LocalBulkExportJobRecord = {
        id: jobId,
        workspace_id: workspaceId,
        scope,
        root_block_id: rootBlockId,
        format,
        include_subpages: includeSubpages,
        pdf_page_format: pdfPageFormat,
        status: 'completed',
        progress_percent: 100,
        pages_exported:
          scope === 'workspace'
            ? Math.max(1, pageCount)
            : includeSubpages
              ? Math.max(1, pageCount)
              : 1,
        databases_exported: 0,
        assets_bundled: 0,
        archive_blob_id: null,
        archive_filename: `yesson-export-${format}-${jobId.slice(-6)}.zip`,
        archive_byte_size: 2048,
        download_url: null,
        error_message: null,
        created_by: actorId ?? null,
        started_at: now,
        completed_at: now,
        created_at: now,
        updated_at: now,
      };
      setActiveJob(completedJob);
      const existingJobs = loadLocalBulkExportJobs();
      saveLocalBulkExportJobs([completedJob, ...existingJobs]);
      onJobCompleted?.(completedJob);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start export job');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      data-testid="bulk-export-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Export content"
      className="fixed inset-0 z-[var(--yesson-z-modal,55)] flex items-center justify-center bg-black/45 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-xl border p-5 shadow-2xl space-y-4"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg)',
          color: 'var(--yesson-text)',
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-semibold">
              {scope === 'workspace'
                ? `Export workspace "${workspaceName}"`
                : `Export "${rootPageTitle || 'Page'}"`}
            </h2>
            <p className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
              Package pages, databases, and assets into a downloadable ZIP archive.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close export dialog"
            onClick={onClose}
            className="rounded p-1 yesson-hover cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {exportDisabled && (
          <div
            data-testid="bulk-export-disabled-banner"
            className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-800 dark:text-amber-300"
          >
            <ShieldAlert size={15} className="mt-0.5 shrink-0" />
            <span>Export is disabled by your workspace or teamspace security policy.</span>
          </div>
        )}

        <div className="space-y-2">
          <div className="text-[12px] font-medium">Export format</div>
          {!pdfExportAvailable && (
            <div
              data-testid="bulk-export-pdf-degraded-banner"
              role="status"
              className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11.5px]"
              style={{ color: 'var(--yesson-text)' }}
            >
              <AlertTriangle
                size={14}
                className="mt-0.5 shrink-0 text-amber-600"
                aria-hidden="true"
              />
              <span>{pdfDegradedTooltip}</span>
            </div>
          )}
          <div className="grid gap-2">
            {FORMAT_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const selected = format === opt.id;
              const isPdfDegraded = opt.id === 'pdf' && !pdfExportAvailable;
              const btn = (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`export-format-${opt.id}`}
                  data-pdf-degraded={isPdfDegraded ? 'true' : undefined}
                  disabled={exportDisabled || running || isPdfDegraded}
                  title={isPdfDegraded ? pdfDegradedTooltip : undefined}
                  onClick={() => {
                    if (isPdfDegraded) return;
                    setFormat(opt.id);
                  }}
                  className="flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-55"
                  style={{
                    borderColor: selected ? 'var(--yesson-accent)' : 'var(--yesson-border)',
                    backgroundColor: selected ? 'var(--yesson-accent-subtle)' : 'transparent',
                  }}
                >
                  <Icon size={16} className="mt-0.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 text-[13px] font-medium">
                      <span>{opt.label}</span>
                      {isPdfDegraded && (
                        <span
                          className="rounded border px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            borderColor: 'var(--yesson-border)',
                            color: 'var(--yesson-text-muted)',
                          }}
                        >
                          Unavailable on host
                        </span>
                      )}
                    </div>
                    <div className="text-[11.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
                      {isPdfDegraded ? pdfDegradedTooltip : opt.description}
                    </div>
                  </div>
                </button>
              );

              if (isPdfDegraded && pdfDegradedTooltip) {
                return (
                  <Tooltip key={opt.id} content={pdfDegradedTooltip} side="top" delayMs={150}>
                    <div className="w-full">{btn}</div>
                  </Tooltip>
                );
              }

              return btn;
            })}
          </div>
        </div>

        <div
          className="space-y-2.5 rounded-lg border p-3"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[12.5px] font-medium">Include sub-pages</div>
              <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Package nested child pages and linked assets in folder hierarchy
              </div>
            </div>
            <Switch
              data-testid="export-include-subpages"
              checked={includeSubpages}
              disabled={exportDisabled || running || scope === 'workspace'}
              onCheckedChange={setIncludeSubpages}
              ariaLabel="Include sub-pages"
            />
          </div>

          {format === 'pdf' && (
            <div
              className="flex items-center justify-between gap-2 border-t pt-2.5"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <label htmlFor="export-pdf-page-size" className="text-[12.5px] font-medium">
                PDF page format
              </label>
              <select
                id="export-pdf-page-size"
                data-testid="export-pdf-page-format"
                value={pdfPageFormat}
                disabled={exportDisabled || running}
                onChange={(e) => setPdfPageFormat(e.target.value as PdfPageFormat)}
                className="rounded-md border bg-transparent px-2.5 py-1 text-[12px]"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <option value="A4">A4</option>
                <option value="Letter">Letter</option>
              </select>
            </div>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-600 dark:text-red-400"
          >
            {error}
          </div>
        )}

        {activeJob && (
          <div
            data-testid="export-job-status-card"
            className="rounded-lg border p-3 space-y-2 text-[12px]"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-medium">
                {activeJob.status === 'completed' ? (
                  <CheckCircle2 size={15} className="text-emerald-600" />
                ) : (
                  <Loader2 size={15} className="animate-spin" />
                )}
                <span>
                  Status: <strong className="capitalize">{activeJob.status}</strong> (
                  {activeJob.progress_percent}%)
                </span>
              </div>
              <span style={{ color: 'var(--yesson-text-muted)' }}>
                {activeJob.pages_exported} page{activeJob.pages_exported === 1 ? '' : 's'}
              </span>
            </div>

            {activeJob.status === 'completed' && (
              <div className="flex items-center justify-between gap-2 pt-1">
                <span
                  className="truncate font-mono text-[11px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {activeJob.archive_filename}
                </span>
                {activeJob.download_url ? (
                  <a
                    data-testid="export-download-btn"
                    href={getBulkExportDownloadHref(activeJob.workspace_id, activeJob.id)}
                    download={activeJob.archive_filename ?? undefined}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-blue-700"
                  >
                    <Download size={13} />
                    Download ZIP
                  </a>
                ) : (
                  <Button
                    data-testid="export-download-btn"
                    variant="primary"
                    onClick={() => triggerLocalArchiveDownload(activeJob)}
                  >
                    <Download size={13} className="mr-1.5" />
                    Download ZIP
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button
            data-testid="export-start-btn"
            variant="primary"
            disabled={exportDisabled || running}
            onClick={() => void handleStartExport()}
          >
            {running ? (
              <>
                <Loader2 size={14} className="mr-1.5 animate-spin" />
                Exporting…
              </>
            ) : (
              <>
                <Download size={14} className="mr-1.5" />
                Start Export
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
