import {
  type BulkExportFormat,
  type BulkExportScope,
  type PdfPageFormat,
  isUuidV7,
} from '@yesson/contracts';
import { Button, Dialog, Select, Switch, Tooltip } from '@yesson/ui';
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
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';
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
  isConnectedToServer?: boolean | undefined;
  pdfExportAvailable?: boolean;
  pdfExportUnavailableReason?: string | null;
  onJobCompleted?: (job: LocalBulkExportJobRecord) => void;
}

const FORMAT_OPTIONS: ReadonlyArray<{
  id: BulkExportFormat;
  label: MessageKey;
  description: MessageKey;
  icon: typeof FileText;
}> = [
  {
    id: 'markdown_csv',
    label: 'export.markdownAndCsv',
    description: 'export.obsidianCompatibleMdPagesStandardCsv',
    icon: FileArchive,
  },
  {
    id: 'html',
    label: 'editor.html',
    description: 'export.htmlDescription',
    icon: FileCode2,
  },
  {
    id: 'pdf',
    label: 'editor.pdf',
    description: 'export.printReadyPdfFilesBundledIn',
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
  isConnectedToServer,
  pdfExportAvailable = true,
  pdfExportUnavailableReason = null,
  onJobCompleted,
}: BulkExportModalProps) {
  const { t, tSource } = useI18n();
  const [format, setFormat] = useState<BulkExportFormat>('markdown_csv');
  const [includeSubpages, setIncludeSubpages] = useState(true);
  const [pdfPageFormat, setPdfPageFormat] = useState<PdfPageFormat>('A4');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<LocalBulkExportJobRecord | null>(null);
  const pdfDegradedTooltip = !pdfExportAvailable
    ? tSource(formatPdfDegradedTooltip(pdfExportUnavailableReason))
    : undefined;

  useEffect(() => {
    if (!pdfExportAvailable && format === 'pdf') {
      setFormat('markdown_csv');
    }
  }, [pdfExportAvailable, format]);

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
      const canUseServerApi =
        isConnectedToServer !== undefined
          ? isConnectedToServer && isUuidV7(workspaceId)
          : isUuidV7(workspaceId);
      if (canUseServerApi && (scope === 'workspace' || (rootBlockId && isUuidV7(rootBlockId)))) {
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
          setError(current.error_message ?? t('export.exportJobFailed'));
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
      setError(err instanceof Error ? err.message : t('export.unableToStartExportJob'));
    } finally {
      setRunning(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      title={t('export.exportContent')}
      data-testid="bulk-export-modal"
      className="w-full max-w-lg p-5 space-y-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold">
            {scope === 'workspace'
              ? t('export.exportWorkspaceWorkspaceName', { workspaceName })
              : t('export.exportRootPageTitle', {
                  rootPageTitle: rootPageTitle || t('comments.page'),
                })}
          </h2>
          <p className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('export.packagePagesDatabasesAndAssetsInto')}
          </p>
        </div>
        <button
          type="button"
          aria-label={t('export.closeExportDialog')}
          onClick={onClose}
          className="rounded p-1 yesson-hover cursor-pointer"
        >
          <X size={16} />
        </button>
      </div>

      {exportDisabled && (
        <div
          data-testid="bulk-export-disabled-banner"
          className="flex items-start gap-2 rounded-lg border px-3 py-2 text-[12px]"
          style={{
            borderColor: 'var(--yesson-status-warn-border)',
            backgroundColor: 'var(--yesson-status-warn-bg)',
            color: 'var(--yesson-status-warn-fg)',
          }}
        >
          <ShieldAlert size={15} className="mt-0.5 shrink-0" />
          <span>{t('export.exportIsDisabledByYourWorkspace')}</span>
        </div>
      )}

      <div className="space-y-2">
        <div className="text-[12px] font-medium">{t('export.exportFormat')}</div>
        {!pdfExportAvailable && (
          <div
            data-testid="bulk-export-pdf-degraded-banner"
            role="status"
            className="flex items-start gap-2 rounded-lg border px-3 py-2 text-[11.5px]"
            style={{
              borderColor: 'var(--yesson-status-warn-border)',
              backgroundColor: 'var(--yesson-status-warn-bg)',
              color: 'var(--yesson-text)',
            }}
          >
            <AlertTriangle
              size={14}
              className="mt-0.5 shrink-0"
              style={{ color: 'var(--yesson-status-warn-fg)' }}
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
                    <span>{t(opt.label)}</span>
                    {isPdfDegraded && (
                      <span
                        className="rounded border px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          borderColor: 'var(--yesson-border)',
                          color: 'var(--yesson-text-muted)',
                        }}
                      >
                        {t('export.unavailableOnHost')}
                      </span>
                    )}
                  </div>
                  <div className="text-[11.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    {isPdfDegraded ? pdfDegradedTooltip : t(opt.description)}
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
            <div className="text-[12.5px] font-medium">{t('share.includeSubPages')}</div>
            <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('export.packageNestedChildPagesAndLinked')}
            </div>
          </div>
          <Switch
            data-testid="export-include-subpages"
            checked={includeSubpages}
            disabled={exportDisabled || running || scope === 'workspace'}
            onCheckedChange={setIncludeSubpages}
            ariaLabel={t('share.includeSubPages')}
          />
        </div>

        {format === 'pdf' && (
          <div
            className="flex items-center justify-between gap-2 border-t pt-2.5"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <label htmlFor="export-pdf-page-size" className="text-[12.5px] font-medium">
              {t('export.pdfPageFormat')}
            </label>
            <Select
              id="export-pdf-page-size"
              data-testid="export-pdf-page-format"
              ariaLabel={t('export.pdfPageFormat')}
              value={pdfPageFormat}
              disabled={exportDisabled || running}
              onValueChange={(val) => setPdfPageFormat(val as PdfPageFormat)}
              className="h-7 min-w-[96px] text-[12px]"
              options={[
                { value: 'A4', label: 'A4' },
                { value: 'Letter', label: t('export.letter') },
              ]}
            />
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border px-3 py-2 text-[12px]"
          style={{
            borderColor: 'var(--yesson-status-critical-border)',
            backgroundColor: 'var(--yesson-status-critical-bg)',
            color: 'var(--yesson-status-critical-fg)',
          }}
        >
          {tSource(error)}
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
                <CheckCircle2 size={15} style={{ color: 'var(--yesson-status-ok-fg)' }} />
              ) : (
                <Loader2 size={15} className="animate-spin" />
              )}
              <span>
                {t('hosting.status')} <strong className="capitalize">{activeJob.status}</strong> (
                {activeJob.progress_percent}%)
              </span>
            </div>
            <span style={{ color: 'var(--yesson-text-muted)' }}>
              {t('export.count', { count: activeJob.pages_exported })}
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
                  className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium hover:brightness-95"
                  style={{
                    backgroundColor: 'var(--yesson-accent-bg)',
                    color: 'var(--yesson-accent-fg)',
                  }}
                >
                  <Download size={13} />
                  {t('export.downloadZip')}
                </a>
              ) : (
                <Button
                  data-testid="export-download-btn"
                  variant="primary"
                  onClick={() => triggerLocalArchiveDownload(activeJob)}
                >
                  <Download size={13} className="mr-1.5" />
                  {t('export.downloadZip')}
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <Button variant="secondary" onClick={onClose}>
          {t('nav.close')}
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
              {t('export.exporting')}
            </>
          ) : (
            <>
              <Download size={14} className="mr-1.5" />
              {t('export.startExport')}
            </>
          )}
        </Button>
      </div>
    </Dialog>
  );
}
