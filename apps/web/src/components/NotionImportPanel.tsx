import type { ImportJob } from '@yesson/contracts';
import { Button, Checkbox, HelpTip } from '@yesson/ui';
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
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey, Translate } from '../lib/i18n/types';

export interface NotionImportPanelProps {
  workspaceId: string;
  isLocalOnlyMode?: boolean | undefined;
  isConnectedToServer?: boolean | undefined;
  onConnectServer?: (() => void) | undefined;
}

type ImportMode = 'api' | 'zip' | 'obsidian' | 'html';

const PHASE_LABELS: Partial<Record<string, MessageKey>> = {
  discover: 'import.discoveringWorkspacePagesAndDatabases',
  pass1_pages: 'import.importingPagesAndHierarchy',
  pass1_databases: 'import.creatingDatabasesAndPropertySchemas',
  pass1_rows: 'import.importingDatabaseRowsAndFiles',
  pass1_blocks: 'import.importingPageBlocksAndMedia',
  pass2_links: 'import.resolvingInternalLinksMentionsAndSynced',
  pass2_relations: 'import.wiring1WayAnd2Way',
  pass2_formulas: 'import.verifyingRollupsAndFormulas',
  pass2_comments: 'import.importingPageComments',
  verify_parity: 'import.generatingImportReport',
  done: 'import.importComplete',
};

function translatePhase(phase: string, t: Translate): string {
  const key = PHASE_LABELS[phase];
  return key ? t(key) : phase;
}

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
  const { t } = useI18n();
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
      onInvalidFile(
        t('import.pleaseDropAAcceptExtensionsFile', {
          acceptExtensions: acceptExtensions.join(' or '),
        }),
      );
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
            {dragging ? t('import.dropFileToAttach') : t('import.dragAndDropAFileHere')}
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

export function NotionImportPanel({
  workspaceId,
  isLocalOnlyMode = false,
  isConnectedToServer,
  onConnectServer,
}: NotionImportPanelProps) {
  const { t } = useI18n();
  const isOfflineLocal = isConnectedToServer === false || isLocalOnlyMode;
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
    if (isOfflineLocal) {
      setRecentJobs([]);
      setActiveJob(null);
      return;
    }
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
  }, [workspaceId, isOfflineLocal]);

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
    if (isOfflineLocal) {
      setError(t('import.connectAYessonServerToRun'));
      return;
    }
    if (!notionToken.trim()) {
      setError(t('import.pleaseEnterYourNotionIntegrationToken'));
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
      setError(err instanceof Error ? err.message : t('import.failedToStartNotionApiImport'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartZipImport = async () => {
    if (isOfflineLocal) {
      setError(t('import.connectAYessonServerToRunNotion'));
      return;
    }
    if (!selectedZipFile) {
      setError(t('import.pleaseChooseANotionMarkdownAnd'));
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
      setError(err instanceof Error ? err.message : t('import.failedToImportNotionZipExport'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartVaultImport = async () => {
    if (isOfflineLocal) {
      setError(t('import.connectAYessonServerToRunMarkdown'));
      return;
    }
    if (!selectedVaultZipFile) {
      setError(t('import.pleaseChooseAnObsidianMarkdownVault'));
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
      setError(
        err instanceof Error ? err.message : t('import.failedToImportMarkdownObsidianVault'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartHtmlImport = async () => {
    if (isOfflineLocal) {
      setError(t('import.connectAYessonServerToRunHtml'));
      return;
    }
    if (!selectedHtmlFile) {
      setError(t('import.pleaseChooseAStandaloneHtmlFile'));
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
      setError(err instanceof Error ? err.message : t('import.failedToImportHtmlFile'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResumeJob = async (jobId: string) => {
    if (!notionToken.trim()) {
      setError(t('import.reEnterYourNotionIntegrationToken'));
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
      setError(err instanceof Error ? err.message : t('import.failedToResumeImportJob'));
    } finally {
      setSubmitting(false);
    }
  };

  const report = activeJob?.parity_report ?? null;

  return (
    <div data-testid="notion-import-panel" className="space-y-5">
      <div>
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-medium">{t('import.importIntoYourWorkspace')}</h3>
          <HelpTip
            content={t('import.preservesPagesDatabasesRelationsFormulasMedia')}
            ariaLabel={t('import.aboutWorkspaceImports')}
          />
        </div>
        <p className="mt-0.5" style={{ color: 'var(--yesson-text-muted)' }}>
          {t('import.bringInNotionExportsObsidianMarkdown')}
        </p>
      </div>

      {isOfflineLocal && (
        <div
          data-testid="import-local-only-notice"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-xs"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
            color: 'var(--yesson-text-muted)',
          }}
        >
          <span>{t('import.connectAYessonServerToImport')}</span>
          {onConnectServer && (
            <Button size="sm" variant="secondary" onClick={onConnectServer}>
              {t('common.connectServer2')}
            </Button>
          )}
        </div>
      )}

      {/* Mode Switcher */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          data-testid="import-mode-api"
          className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 font-medium cursor-pointer transition-colors ${
            mode === 'api' ? '' : 'yesson-hover'
          }`}
          style={
            mode === 'api'
              ? {
                  borderColor: 'var(--yesson-accent)',
                  backgroundColor: 'var(--yesson-accent-subtle)',
                  color: 'var(--yesson-accent)',
                }
              : { borderColor: 'var(--yesson-border)' }
          }
          onClick={() => {
            setMode('api');
            setError(null);
          }}
        >
          <KeyRound size={14} />
          {t('import.notionApiToken')}
        </button>
        <button
          type="button"
          data-testid="import-mode-zip"
          className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 font-medium cursor-pointer transition-colors ${
            mode === 'zip' ? '' : 'yesson-hover'
          }`}
          style={
            mode === 'zip'
              ? {
                  borderColor: 'var(--yesson-accent)',
                  backgroundColor: 'var(--yesson-accent-subtle)',
                  color: 'var(--yesson-accent)',
                }
              : { borderColor: 'var(--yesson-border)' }
          }
          onClick={() => {
            setMode('zip');
            setError(null);
          }}
        >
          <FileArchive size={14} />
          {t('import.notionZipExport')}
        </button>
        <button
          type="button"
          data-testid="import-mode-obsidian"
          className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 font-medium cursor-pointer transition-colors ${
            mode === 'obsidian' ? '' : 'yesson-hover'
          }`}
          style={
            mode === 'obsidian'
              ? {
                  borderColor: 'var(--yesson-accent)',
                  backgroundColor: 'var(--yesson-accent-subtle)',
                  color: 'var(--yesson-accent)',
                }
              : { borderColor: 'var(--yesson-border)' }
          }
          onClick={() => {
            setMode('obsidian');
            setError(null);
          }}
        >
          <FolderArchive size={14} />
          {t('import.markdownObsidianVault')}
        </button>
        <button
          type="button"
          data-testid="import-mode-html"
          className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 font-medium cursor-pointer transition-colors ${
            mode === 'html' ? '' : 'yesson-hover'
          }`}
          style={
            mode === 'html'
              ? {
                  borderColor: 'var(--yesson-accent)',
                  backgroundColor: 'var(--yesson-accent-subtle)',
                  color: 'var(--yesson-accent)',
                }
              : { borderColor: 'var(--yesson-border)' }
          }
          onClick={() => {
            setMode('html');
            setError(null);
          }}
        >
          <FileCode2 size={14} />
          {t('import.standaloneHtml')}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          data-testid="notion-import-error"
          className="rounded-md border px-3 py-2 flex items-start gap-2"
          style={{
            borderColor: 'var(--yesson-status-critical-border)',
            backgroundColor: 'var(--yesson-status-critical-bg)',
            color: 'var(--yesson-status-critical-fg)',
          }}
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
            <span className="font-medium block">{t('import.notionInternalIntegrationToken')}</span>
            <input
              type="password"
              data-testid="notion-token-input"
              placeholder={t('import.ntnOrSecret')}
              value={notionToken}
              onChange={(e) => setNotionToken(e.target.value)}
              autoComplete="off"
              className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-[var(--yesson-accent)] font-mono"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
            <span className="text-[11px] block" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('import.apiTokensAreUsedOnlyFor')}
            </span>
          </label>

          <label className="block space-y-1">
            <span className="font-medium block">{t('import.rootPageIdOptional')}</span>
            <input
              type="text"
              data-testid="notion-root-page-input"
              placeholder={t('import.leaveBlankToImportAllShared')}
              value={rootPageId}
              onChange={(e) => setRootPageId(e.target.value)}
              className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-[var(--yesson-accent)] font-mono"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
          </label>

          <Checkbox
            checked={includeComments}
            onCheckedChange={setIncludeComments}
            label={t('import.importPageCommentsRequiresReadComments')}
          />

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              variant="primary"
              data-testid="start-notion-api-import-btn"
              onClick={handleStartApiImport}
              disabled={submitting}
            >
              {submitting ? t('common.starting') : t('import.startResumableImport')}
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
            <span className="font-medium block">{t('import.notionExportArchiveZip')}</span>
            <ImportDropzone
              accept=".zip,application/zip"
              acceptExtensions={['.zip']}
              testId="notion-zip-file-input"
              dropzoneTestId="notion-zip-dropzone"
              selectedFile={selectedZipFile}
              placeholder={t('import.selectNotionMarkdownAndCsvZip')}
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
              {submitting ? t('import.importingZip') : t('import.importZipArchive')}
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
            <span className="font-medium block">{t('import.obsidianMarkdownVaultZip')}</span>
            <span className="text-[11px] block" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('import.preservesNestedFoldersYamlFrontmatterProperties')}
            </span>
            <ImportDropzone
              accept=".zip,application/zip"
              acceptExtensions={['.zip']}
              testId="obsidian-zip-file-input"
              dropzoneTestId="obsidian-zip-dropzone"
              selectedFile={selectedVaultZipFile}
              placeholder={t('import.selectObsidianVaultOrExportMirror')}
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
              {submitting ? t('import.importingVault') : t('import.importMarkdownObsidianVault')}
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
            <span className="font-medium block">{t('import.standaloneHtmlFileHtmlHtm')}</span>
            <span className="text-[11px] block" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('import.convertsHeadingsFormattedParagraphsListsTables')}
            </span>
            <ImportDropzone
              accept=".html,.htm,text/html"
              acceptExtensions={['.html', '.htm']}
              testId="html-file-input"
              dropzoneTestId="html-dropzone"
              selectedFile={selectedHtmlFile}
              placeholder={t('import.selectStandaloneHtmlFile')}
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
              {submitting ? t('import.importingHtml') : t('import.importHtmlPage')}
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
                <CheckCircle2 size={15} style={{ color: 'var(--yesson-status-ok-fg)' }} />
              ) : activeJob.status === 'failed' ? (
                <ShieldAlert size={15} style={{ color: 'var(--yesson-danger)' }} />
              ) : (
                <RefreshCw
                  size={14}
                  className="animate-spin"
                  style={{ color: 'var(--yesson-accent)' }}
                />
              )}
              <span>{translatePhase(activeJob.phase, t)}</span>
            </div>
            <span className="font-mono text-[11px] opacity-70">{activeJob.stats.percent}%</span>
          </div>

          <div
            className="h-2 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: 'var(--yesson-bg-active)' }}
          >
            <div
              data-testid="import-progress-bar-fill"
              className="h-full w-full origin-left transition-transform duration-300"
              style={{
                backgroundColor:
                  activeJob.status === 'failed'
                    ? 'var(--yesson-danger)'
                    : activeJob.status === 'completed'
                      ? 'var(--yesson-status-ok-dot)'
                      : 'var(--yesson-accent-bg)',
                transform: `scaleX(${Math.min(100, Math.max(0, activeJob.stats.percent)) / 100})`,
              }}
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-center">
            <div className="rounded border p-1.5" style={{ borderColor: 'var(--yesson-border)' }}>
              <div className="font-mono text-sm font-semibold">
                {activeJob.stats.pages_imported}
              </div>
              <div className="text-[10px] opacity-65">{t('search.pages')}</div>
            </div>
            <div className="rounded border p-1.5" style={{ borderColor: 'var(--yesson-border)' }}>
              <div className="font-mono text-sm font-semibold">
                {activeJob.stats.databases_imported}
              </div>
              <div className="text-[10px] opacity-65">{t('search.databases')}</div>
            </div>
            <div className="rounded border p-1.5" style={{ borderColor: 'var(--yesson-border)' }}>
              <div className="font-mono text-sm font-semibold">
                {activeJob.stats.blocks_imported}
              </div>
              <div className="text-[10px] opacity-65">{t('import.blocks')}</div>
            </div>
            <div className="rounded border p-1.5" style={{ borderColor: 'var(--yesson-border)' }}>
              <div className="font-mono text-sm font-semibold">
                {activeJob.stats.files_rehosted}
              </div>
              <div className="text-[10px] opacity-65">{t('import.files')}</div>
            </div>
          </div>

          {activeJob.status === 'failed' && activeJob.source === 'notion_api' && (
            <div
              className="flex items-center justify-between gap-2 rounded border px-2.5 py-2"
              style={{
                borderColor: 'var(--yesson-status-critical-border)',
                backgroundColor: 'var(--yesson-status-critical-bg)',
                color: 'var(--yesson-status-critical-fg)',
              }}
            >
              <span className="truncate">
                {activeJob.error_message ?? t('import.importInterrupted')}
              </span>
              <Button
                variant="secondary"
                data-testid="resume-import-btn"
                onClick={() => handleResumeJob(activeJob.id)}
                disabled={submitting}
              >
                {t('common.resume')}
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
              <h4 className="font-semibold text-xs">{t('import.parityReport')}</h4>
              <p className="text-[11px] opacity-65">
                {t('import.rowsImportedRowsRelationsResolvedRelations', {
                  rows_imported: report.summary.rows_imported,
                  relations_resolved: report.summary.relations_resolved,
                  comments_imported: report.summary.comments_imported,
                  skipped_ai_blocks: report.summary.skipped_ai_blocks,
                })}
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
                {t('import.formula20VerificationFormulasMatched', {
                  formulas_matched: report.summary.formulas_matched,
                  formulas_checked: report.summary.formulas_checked,
                })}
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
                      <th className="px-2 py-1">{t('common.property')}</th>
                      <th className="px-2 py-1">{t('search.row')}</th>
                      <th className="px-2 py-1">Notion</th>
                      <th className="px-2 py-1">Yesson</th>
                      <th className="px-2 py-1">{t('common.status')}</th>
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
                            className="font-medium"
                            style={{
                              color: fc.matched
                                ? 'var(--yesson-status-ok-fg)'
                                : 'var(--yesson-danger)',
                            }}
                          >
                            {fc.matched ? t('common.pass') : t('import.diff')}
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
                {t('import.skippedUnsupportedBlocksCount', {
                  count: report.skipped_ai_blocks.length,
                })}
              </div>
              <ul className="space-y-1 text-[11px] opacity-80">
                {report.skipped_ai_blocks.map((sk) => (
                  <li
                    key={sk.external_block_id}
                    className="rounded px-2 py-1"
                    style={{ backgroundColor: 'var(--yesson-status-warn-bg)' }}
                  >
                    <span className="font-mono">{sk.notion_type}</span> {t('import.on')}{' '}
                    <span className="font-medium">{sk.page_title}</span> — {sk.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {report.warnings.length > 0 && (
            <div className="space-y-1">
              <div className="font-medium text-[11px]">
                {t('import.warningsCount', { count: report.warnings.length })}
              </div>
              <ul className="space-y-1 text-[11px] opacity-80">
                {report.warnings.map((w, idx) => (
                  <li
                    key={`${w.code}-${idx}`}
                    className="rounded px-2 py-1"
                    style={{ backgroundColor: 'var(--yesson-bg-hover)' }}
                  >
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
          <div className="text-[11px] font-medium opacity-70">{t('import.recentImportJobs')}</div>
          <div className="space-y-1">
            {recentJobs.slice(0, 5).map((job) => (
              <button
                key={job.id}
                type="button"
                className="flex w-full items-center justify-between rounded border px-2.5 py-1.5 text-left text-[11px] yesson-hover cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
                onClick={() => setActiveJob(job)}
              >
                <span className="font-mono">
                  {job.source} · {job.id.slice(0, 8)}
                </span>
                <span className="opacity-70">
                  {t('import.statusPagesImportedPDatabasesImported', {
                    status: job.status,
                    pages_imported: job.stats.pages_imported,
                    databases_imported: job.stats.databases_imported,
                  })}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
