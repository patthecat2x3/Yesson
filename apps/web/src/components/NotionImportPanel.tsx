import type { ImportJob } from '@yesson/contracts';
import { Button } from '@yesson/ui';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  FileCode2,
  FolderArchive,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  fileToBase64,
  getImportJob,
  listImportJobs,
  resumeNotionApiImport,
  startHtmlImport,
  startMarkdownVaultImport,
  startNotionApiImport,
  startNotionZipImport,
  triggerReportDownload,
} from '../lib/portability';

export interface NotionImportPanelProps {
  workspaceId: string;
}

type ImportMode = 'api' | 'zip' | 'obsidian' | 'html';

const PHASE_LABELS: Record<string, string> = {
  discover: 'Discovering workspace pages & databases…',
  pass1_pages: 'Importing pages & hierarchy…',
  pass1_databases: 'Creating databases & property schemas…',
  pass1_rows: 'Importing database rows & files…',
  pass1_blocks: 'Importing page blocks & media…',
  pass2_links: 'Resolving internal links, @ mentions & synced blocks…',
  pass2_relations: 'Wiring 1-way & 2-way relations…',
  pass2_formulas: 'Verifying rollups & formulas…',
  pass2_comments: 'Importing page comments…',
  verify_parity: 'Generating import report…',
  done: 'Import complete',
};

function ImportDropzone({
  accept,
  acceptExtensions,
  testId,
  dropzoneTestId,
  selectedFile,
  placeholder,
  onSelectFile,
  onInvalidFile,
}: {
  accept: string;
  acceptExtensions: readonly string[];
  testId: string;
  dropzoneTestId: string;
  selectedFile: File | null;
  placeholder: string;
  onSelectFile: (file: File | null) => void;
  onInvalidFile: (msg: string) => void;
}) {
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    const ok = acceptExtensions.some((ext) => lower.endsWith(ext));
    if (!ok) {
      onInvalidFile(`Please drop a ${acceptExtensions.join(' or ')} file.`);
      return;
    }
    onSelectFile(file);
  };

  return (
    <div
      data-testid={dropzoneTestId}
      data-dragging={dragging ? 'true' : 'false'}
      onDragEnter={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setDragging(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!dragging) setDragging(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragging(false);
        }
      }}
      onDrop={handleDrop}
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border-2 border-dashed px-3.5 py-4 transition-colors"
      style={{
        borderColor: dragging ? 'var(--yesson-accent)' : 'var(--yesson-border-strong)',
        backgroundColor: dragging ? 'var(--yesson-accent-subtle)' : 'var(--yesson-bg-subtle)',
      }}
    >
      <div className="flex items-center gap-2 min-w-0">
        <Upload size={15} className="shrink-0 opacity-75" />
        <div className="min-w-0">
          <div className="truncate font-medium">
            {selectedFile ? selectedFile.name : placeholder}
          </div>
          <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {dragging
              ? 'Drop file to attach'
              : 'Drag & drop a file here, or choose from your computer'}
          </div>
        </div>
      </div>
      <input
        type="file"
        accept={accept}
        data-testid={testId}
        className="text-xs max-w-[190px] shrink-0 cursor-pointer"
        onChange={(e) => onSelectFile(e.target.files?.[0] ?? null)}
      />
    </div>
  );
}

export function NotionImportPanel({ workspaceId }: NotionImportPanelProps) {
  const [mode, setMode] = useState<ImportMode>('api');
  const [notionToken, setNotionToken] = useState('');
  const [rootPageId, setRootPageId] = useState('');
  const [includeComments, setIncludeComments] = useState(true);
  const [selectedZipFile, setSelectedZipFile] = useState<File | null>(null);
  const [selectedVaultZipFile, setSelectedVaultZipFile] = useState<File | null>(null);
  const [selectedHtmlFile, setSelectedHtmlFile] = useState<File | null>(null);

  const [activeJob, setActiveJob] = useState<ImportJob | null>(null);
  const [recentJobs, setRecentJobs] = useState<ImportJob[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load recent import jobs when panel mounts
  useEffect(() => {
    let cancelled = false;
    listImportJobs(workspaceId)
      .then((items) => {
        if (!cancelled) {
          setRecentJobs(items);
          setActiveJob((prev) => prev ?? items[0] ?? null);
        }
      })
      .catch(() => {
        // Server may be offline in pure client preview
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  // Poll active running/pending job for live progress bar updates
  useEffect(() => {
    if (!activeJob || (activeJob.status !== 'pending' && activeJob.status !== 'running')) {
      return;
    }
    const timer = window.setInterval(() => {
      getImportJob(workspaceId, activeJob.id)
        .then((updated) => {
          setActiveJob(updated);
          if (updated.status === 'completed' || updated.status === 'failed') {
            listImportJobs(workspaceId)
              .then(setRecentJobs)
              .catch(() => {});
          }
        })
        .catch(() => {});
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeJob, workspaceId]);

  const handleStartApiImport = async () => {
    if (!notionToken.trim()) {
      setError('Please enter your Notion Integration Token.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const job = await startNotionApiImport({
        workspaceId,
        notionToken: notionToken.trim(),
        ...(rootPageId.trim() ? { rootPageId: rootPageId.trim() } : {}),
        includeComments,
      });
      setActiveJob(job);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start Notion API import');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartZipImport = async () => {
    if (!selectedZipFile) {
      setError('Please choose a Notion Markdown & CSV .zip export file.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const zipBase64 = await fileToBase64(selectedZipFile);
      const job = await startNotionZipImport({
        workspaceId,
        filename: selectedZipFile.name,
        zipBase64,
      });
      setActiveJob(job);
      const updatedList = await listImportJobs(workspaceId).catch(() => []);
      if (updatedList.length > 0) setRecentJobs(updatedList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import Notion ZIP export');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartVaultImport = async () => {
    if (!selectedVaultZipFile) {
      setError('Please choose an Obsidian / Markdown vault .zip file.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const zipBase64 = await fileToBase64(selectedVaultZipFile);
      const job = await startMarkdownVaultImport({
        workspaceId,
        filename: selectedVaultZipFile.name,
        zipBase64,
      });
      setActiveJob(job);
      const updatedList = await listImportJobs(workspaceId).catch(() => []);
      if (updatedList.length > 0) setRecentJobs(updatedList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import Markdown / Obsidian vault');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartHtmlImport = async () => {
    if (!selectedHtmlFile) {
      setError('Please choose a standalone .html file.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const html = await selectedHtmlFile.text();
      const job = await startHtmlImport({
        workspaceId,
        filename: selectedHtmlFile.name,
        html,
      });
      setActiveJob(job);
      const updatedList = await listImportJobs(workspaceId).catch(() => []);
      if (updatedList.length > 0) setRecentJobs(updatedList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import HTML file');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResumeJob = async (jobId: string) => {
    if (!notionToken.trim()) {
      setError(
        'Re-enter your Notion Integration Token to resume this job (tokens are never stored).',
      );
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const job = await resumeNotionApiImport({
        workspaceId,
        jobId,
        notionToken: notionToken.trim(),
      });
      setActiveJob(job);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resume import job');
    } finally {
      setSubmitting(false);
    }
  };

  const report = activeJob?.parity_report ?? null;

  return (
    <div data-testid="notion-import-panel" className="space-y-5">
      <div>
        <h3 className="text-sm font-medium">Import into your workspace</h3>
        <p className="mt-0.5" style={{ color: 'var(--yesson-text-muted)' }}>
          Import Notion exports, Obsidian Markdown vaults, or HTML files with pages, databases,
          relations, formulas, media, mentions, and comments preserved. Unsupported third-party
          blocks are skipped cleanly and logged in the import report.
        </p>
      </div>

      {/* Mode Switcher */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          data-testid="import-mode-api"
          className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 font-medium cursor-pointer transition-colors ${
            mode === 'api'
              ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
              : 'hover:bg-neutral-500/10'
          }`}
          style={mode === 'api' ? undefined : { borderColor: 'var(--yesson-border)' }}
          onClick={() => {
            setMode('api');
            setError(null);
          }}
        >
          <KeyRound size={14} />
          Notion API Token
        </button>
        <button
          type="button"
          data-testid="import-mode-zip"
          className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 font-medium cursor-pointer transition-colors ${
            mode === 'zip'
              ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
              : 'hover:bg-neutral-500/10'
          }`}
          style={mode === 'zip' ? undefined : { borderColor: 'var(--yesson-border)' }}
          onClick={() => {
            setMode('zip');
            setError(null);
          }}
        >
          <FileArchive size={14} />
          Notion ZIP Export
        </button>
        <button
          type="button"
          data-testid="import-mode-obsidian"
          className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 font-medium cursor-pointer transition-colors ${
            mode === 'obsidian'
              ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
              : 'hover:bg-neutral-500/10'
          }`}
          style={mode === 'obsidian' ? undefined : { borderColor: 'var(--yesson-border)' }}
          onClick={() => {
            setMode('obsidian');
            setError(null);
          }}
        >
          <FolderArchive size={14} />
          Markdown / Obsidian Vault
        </button>
        <button
          type="button"
          data-testid="import-mode-html"
          className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 font-medium cursor-pointer transition-colors ${
            mode === 'html'
              ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
              : 'hover:bg-neutral-500/10'
          }`}
          style={mode === 'html' ? undefined : { borderColor: 'var(--yesson-border)' }}
          onClick={() => {
            setMode('html');
            setError(null);
          }}
        >
          <FileCode2 size={14} />
          Standalone HTML
        </button>
      </div>

      {error && (
        <div
          role="alert"
          data-testid="notion-import-error"
          className="rounded-md bg-red-500/10 px-3 py-2 text-red-600 dark:text-red-400 flex items-start gap-2"
        >
          <AlertTriangle size={14} className="shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* API Mode Form */}
      {mode === 'api' && (
        <div
          className="space-y-3 rounded-lg border p-3.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <label className="block space-y-1">
            <span className="font-medium block">Notion Internal Integration Token</span>
            <input
              type="password"
              data-testid="notion-token-input"
              placeholder="ntn_... or secret_..."
              value={notionToken}
              onChange={(e) => setNotionToken(e.target.value)}
              autoComplete="off"
              className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-blue-500 font-mono"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
            <span className="text-[11px] block" style={{ color: 'var(--yesson-text-muted)' }}>
              API tokens are used only for this import session and are not saved.
            </span>
          </label>

          <label className="block space-y-1">
            <span className="font-medium block">Root Page ID (optional)</span>
            <input
              type="text"
              data-testid="notion-root-page-input"
              placeholder="Leave blank to import all shared pages & databases"
              value={rootPageId}
              onChange={(e) => setRootPageId(e.target.value)}
              className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-blue-500 font-mono"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={includeComments}
              onChange={(e) => setIncludeComments(e.target.checked)}
            />
            <span>Import page comments (requires Read Comments capability)</span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              variant="primary"
              data-testid="start-notion-api-import-btn"
              onClick={handleStartApiImport}
              disabled={submitting}
            >
              {submitting ? 'Starting…' : 'Start Resumable Import'}
            </Button>
          </div>
        </div>
      )}

      {/* ZIP Mode Form */}
      {mode === 'zip' && (
        <div
          className="space-y-3 rounded-lg border p-3.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="block space-y-1.5">
            <span className="font-medium block">Notion Export Archive (.zip)</span>
            <ImportDropzone
              accept=".zip,application/zip"
              acceptExtensions={['.zip']}
              testId="notion-zip-file-input"
              dropzoneTestId="notion-zip-dropzone"
              selectedFile={selectedZipFile}
              placeholder="Select Notion Markdown & CSV .zip export…"
              onSelectFile={(f) => {
                setError(null);
                setSelectedZipFile(f);
              }}
              onInvalidFile={setError}
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <Button
              variant="primary"
              data-testid="start-notion-zip-import-btn"
              onClick={handleStartZipImport}
              disabled={submitting || !selectedZipFile}
            >
              {submitting ? 'Importing ZIP…' : 'Import ZIP Archive'}
            </Button>
          </div>
        </div>
      )}

      {/* Markdown / Obsidian Vault ZIP Mode Form */}
      {mode === 'obsidian' && (
        <div
          className="space-y-3 rounded-lg border p-3.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="block space-y-1.5">
            <span className="font-medium block">Obsidian / Markdown Vault (.zip)</span>
            <span className="text-[11px] block" style={{ color: 'var(--yesson-text-muted)' }}>
              Preserves nested folders, YAML frontmatter properties, [[wikilinks]], callouts,
              relative images, and exported databases.
            </span>
            <ImportDropzone
              accept=".zip,application/zip"
              acceptExtensions={['.zip']}
              testId="obsidian-zip-file-input"
              dropzoneTestId="obsidian-zip-dropzone"
              selectedFile={selectedVaultZipFile}
              placeholder="Select Obsidian vault or export mirror .zip…"
              onSelectFile={(f) => {
                setError(null);
                setSelectedVaultZipFile(f);
              }}
              onInvalidFile={setError}
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <Button
              variant="primary"
              data-testid="start-obsidian-import-btn"
              onClick={handleStartVaultImport}
              disabled={submitting || !selectedVaultZipFile}
            >
              {submitting ? 'Importing Vault…' : 'Import Markdown / Obsidian Vault'}
            </Button>
          </div>
        </div>
      )}

      {/* Standalone HTML Mode Form */}
      {mode === 'html' && (
        <div
          className="space-y-3 rounded-lg border p-3.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="block space-y-1.5">
            <span className="font-medium block">Standalone HTML File (.html, .htm)</span>
            <span className="text-[11px] block" style={{ color: 'var(--yesson-text-muted)' }}>
              Converts headings, formatted paragraphs, lists, tables, code blocks, toggles, and
              embedded images into native workspace blocks.
            </span>
            <ImportDropzone
              accept=".html,.htm,text/html"
              acceptExtensions={['.html', '.htm']}
              testId="html-file-input"
              dropzoneTestId="html-dropzone"
              selectedFile={selectedHtmlFile}
              placeholder="Select standalone .html file…"
              onSelectFile={(f) => {
                setError(null);
                setSelectedHtmlFile(f);
              }}
              onInvalidFile={setError}
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <Button
              variant="primary"
              data-testid="start-html-import-btn"
              onClick={handleStartHtmlImport}
              disabled={submitting || !selectedHtmlFile}
            >
              {submitting ? 'Importing HTML…' : 'Import HTML Page'}
            </Button>
          </div>
        </div>
      )}

      {/* Live Progress Bar */}
      {activeJob && (
        <section
          data-testid="import-job-progress"
          className="space-y-3 rounded-lg border p-3.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium">
              {activeJob.status === 'completed' ? (
                <CheckCircle2 size={15} className="text-emerald-500" />
              ) : activeJob.status === 'failed' ? (
                <ShieldAlert size={15} className="text-red-500" />
              ) : (
                <RefreshCw size={14} className="animate-spin text-blue-500" />
              )}
              <span>{PHASE_LABELS[activeJob.phase] ?? activeJob.phase}</span>
            </div>
            <span className="font-mono text-[11px] opacity-70">{activeJob.stats.percent}%</span>
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-500/15">
            <div
              data-testid="import-progress-bar-fill"
              className={`h-full w-full origin-left transition-transform duration-300 ${
                activeJob.status === 'failed'
                  ? 'bg-red-500'
                  : activeJob.status === 'completed'
                    ? 'bg-emerald-500'
                    : 'bg-blue-500'
              }`}
              style={{
                transform: `scaleX(${Math.min(100, Math.max(0, activeJob.stats.percent)) / 100})`,
              }}
            />
          </div>

          <div className="grid grid-cols-4 gap-2 text-center">
            <div className="rounded border p-1.5" style={{ borderColor: 'var(--yesson-border)' }}>
              <div className="font-mono text-sm font-semibold">
                {activeJob.stats.pages_imported}
              </div>
              <div className="text-[10px] opacity-65">Pages</div>
            </div>
            <div className="rounded border p-1.5" style={{ borderColor: 'var(--yesson-border)' }}>
              <div className="font-mono text-sm font-semibold">
                {activeJob.stats.databases_imported}
              </div>
              <div className="text-[10px] opacity-65">Databases</div>
            </div>
            <div className="rounded border p-1.5" style={{ borderColor: 'var(--yesson-border)' }}>
              <div className="font-mono text-sm font-semibold">
                {activeJob.stats.blocks_imported}
              </div>
              <div className="text-[10px] opacity-65">Blocks</div>
            </div>
            <div className="rounded border p-1.5" style={{ borderColor: 'var(--yesson-border)' }}>
              <div className="font-mono text-sm font-semibold">
                {activeJob.stats.files_rehosted}
              </div>
              <div className="text-[10px] opacity-65">Files</div>
            </div>
          </div>

          {activeJob.status === 'failed' && activeJob.source === 'notion_api' && (
            <div className="flex items-center justify-between gap-2 rounded bg-red-500/10 px-2.5 py-2 text-red-600 dark:text-red-400">
              <span className="truncate">{activeJob.error_message ?? 'Import interrupted'}</span>
              <Button
                variant="secondary"
                data-testid="resume-import-btn"
                onClick={() => handleResumeJob(activeJob.id)}
                disabled={submitting}
              >
                Resume
              </Button>
            </div>
          )}
        </section>
      )}

      {/* Parity Report Viewer & Download */}
      {report && (
        <section
          data-testid="parity-report-section"
          className="space-y-3 rounded-lg border p-3.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="font-semibold text-xs">Parity Report</h4>
              <p className="text-[11px] opacity-65">
                {report.summary.rows_imported} rows · {report.summary.relations_resolved} relations
                · {report.summary.comments_imported} comments · {report.summary.skipped_ai_blocks}{' '}
                unsupported blocks skipped
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                data-testid="download-parity-json-btn"
                onClick={() => triggerReportDownload(report, 'json')}
              >
                <Download size={12} className="mr-1" />
                JSON
              </Button>
              <Button
                variant="secondary"
                data-testid="download-parity-md-btn"
                onClick={() => triggerReportDownload(report, 'markdown')}
              >
                <Download size={12} className="mr-1" />
                Markdown
              </Button>
            </div>
          </div>

          {report.formula_checks.length > 0 && (
            <div className="space-y-1">
              <div className="font-medium text-[11px]">
                Formula 2.0 Verification ({report.summary.formulas_matched}/
                {report.summary.formulas_checked} exact match)
              </div>
              <div
                className="max-h-32 overflow-y-auto rounded border text-[11px]"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr
                      className="border-b opacity-65"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <th className="px-2 py-1">Property</th>
                      <th className="px-2 py-1">Row</th>
                      <th className="px-2 py-1">Notion</th>
                      <th className="px-2 py-1">Yesson</th>
                      <th className="px-2 py-1">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.formula_checks.map((fc, idx) => (
                      <tr
                        key={`${fc.row_id}-${fc.property_id}-${idx}`}
                        className="border-b last:border-0"
                        style={{ borderColor: 'var(--yesson-border)' }}
                      >
                        <td className="px-2 py-1 font-medium">{fc.property_name}</td>
                        <td className="px-2 py-1 truncate max-w-[90px]">{fc.row_title}</td>
                        <td className="px-2 py-1 font-mono">{fc.notion_value ?? '—'}</td>
                        <td className="px-2 py-1 font-mono">{fc.yesson_value ?? '—'}</td>
                        <td className="px-2 py-1">
                          <span
                            className={
                              fc.matched
                                ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                : 'text-red-600 dark:text-red-400 font-medium'
                            }
                          >
                            {fc.matched ? 'PASS' : 'DIFF'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {report.skipped_ai_blocks.length > 0 && (
            <div className="space-y-1">
              <div className="font-medium text-[11px]">
                Skipped Unsupported Blocks ({report.skipped_ai_blocks.length})
              </div>
              <ul className="space-y-1 text-[11px] opacity-80">
                {report.skipped_ai_blocks.map((sk) => (
                  <li key={sk.external_block_id} className="rounded bg-amber-500/10 px-2 py-1">
                    <span className="font-mono">{sk.notion_type}</span> on{' '}
                    <span className="font-medium">{sk.page_title}</span> — {sk.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {report.warnings.length > 0 && (
            <div className="space-y-1">
              <div className="font-medium text-[11px]">Warnings ({report.warnings.length})</div>
              <ul className="space-y-1 text-[11px] opacity-80">
                {report.warnings.map((w, idx) => (
                  <li key={`${w.code}-${idx}`} className="rounded bg-neutral-500/10 px-2 py-1">
                    <span className="font-mono">{w.code}</span>: {w.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Recent Jobs */}
      {recentJobs.length > 1 && (
        <section className="space-y-1.5">
          <div className="text-[11px] font-medium opacity-70">Recent Import Jobs</div>
          <div className="space-y-1">
            {recentJobs.slice(0, 5).map((job) => (
              <button
                key={job.id}
                type="button"
                className="flex w-full items-center justify-between rounded border px-2.5 py-1.5 text-left text-[11px] hover:bg-neutral-500/10 cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
                onClick={() => setActiveJob(job)}
              >
                <span className="font-mono">
                  {job.source} · {job.id.slice(0, 8)}
                </span>
                <span className="opacity-70">
                  {job.status} ({job.stats.pages_imported}p / {job.stats.databases_imported}db)
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
