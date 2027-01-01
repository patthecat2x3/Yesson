import {
  type Editor,
  HTML_BLOCK_IFRAME_REFERRER,
  HTML_BLOCK_IFRAME_SANDBOX,
  HTML_BLOCK_PRESETS,
  type HtmlBlockViewMode,
} from '@yesson/editor';
import { Dialog, Tooltip } from '@yesson/ui';
import { Code2, Download, FileCode2, Maximize2, Pencil, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { findBlockPosById, useBlockPortalHosts } from './useBlockPortals';
import { useI18n } from '../../lib/i18n/I18nProvider';

interface SingleHtmlBlockViewProps {
  editor: Editor;
  blockId: string;
  hostEl: HTMLElement;
  onToast?: ((msg: string) => void) | undefined;
}

function SingleHtmlBlockView({ editor, blockId, hostEl, onToast }: SingleHtmlBlockViewProps) {
  const { t } = useI18n();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogTab, setDialogTab] = useState<'write' | 'upload'>('write');
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftHtml, setDraftHtml] = useState('');
  const [draftPreset, setDraftPreset] = useState('');
  const [inlineCode, setInlineCode] = useState('');
  const [liveHeight, setLiveHeight] = useState<number | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const codeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loc = findBlockPosById(editor, 'htmlBlock', blockId);
  const html = String(loc?.node.attrs['html'] ?? '');
  const title = String(loc?.node.attrs['title'] ?? t('editor.htmlBlock'));
  const viewMode = (loc?.node.attrs['viewMode'] as HtmlBlockViewMode | undefined) ?? 'preview';
  const height = Number(loc?.node.attrs['height'] ?? 360);
  const preset = String(loc?.node.attrs['preset'] ?? '');

  useEffect(() => {
    setInlineCode(html);
  }, [html]);

  useEffect(() => {
    return () => {
      if (codeTimerRef.current !== null) clearTimeout(codeTimerRef.current);
    };
  }, []);

  if (!loc) return null;

  const getLatestPos = () => findBlockPosById(editor, 'htmlBlock', blockId)?.pos ?? null;

  const openEditorDialog = (defaultTab: 'write' | 'upload' = 'write') => {
    setDraftTitle(title);
    setDraftHtml(html);
    setDraftPreset(preset);
    setDialogTab(defaultTab);
    setDialogOpen(true);
  };

  const commitHtml = (nextHtml: string, nextTitle?: string, nextPreset?: string) => {
    const pos = getLatestPos();
    if (pos === null) return;
    editor.commands.updateHtmlBlock(pos, {
      html: nextHtml,
      ...(nextTitle !== undefined ? { title: nextTitle.trim() || t('editor.htmlBlock') } : {}),
      ...(nextPreset !== undefined ? { preset: nextPreset } : {}),
    });
  };

  const handleFileSelected = (file: File | null | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      const cleanName = file.name.replace(/\.(html|htm)$/i, '') || t('editor.htmlBlock');
      setDraftTitle(cleanName);
      setDraftHtml(content);
      setDraftPreset('');
      commitHtml(content, cleanName, '');
      setDialogOpen(false);
      onToast?.(t('editor.loadedName', { name: file.name }));
    };
    reader.readAsText(file);
  };

  const handleInlineCodeChange = (nextCode: string) => {
    setInlineCode(nextCode);
    if (codeTimerRef.current !== null) clearTimeout(codeTimerRef.current);
    codeTimerRef.current = setTimeout(() => {
      codeTimerRef.current = null;
      commitHtml(nextCode);
    }, 250);
  };

  const handleDownload = () => {
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'html-block'}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleHeightResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startH = height;
    let currentH = startH;

    const onMove = (ev: PointerEvent) => {
      currentH = Math.max(160, Math.min(1200, Math.round(startH + (ev.clientY - startY))));
      setLiveHeight(currentH);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setLiveHeight(null);
      const pos = getLatestPos();
      if (pos !== null) {
        editor.commands.updateHtmlBlock(pos, { height: currentH });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const displayHeight = liveHeight ?? height;
  const hasContent = html.trim().length > 0;

  return (
    <>
      {createPortal(
        <div
          data-html-interactive="true"
          className="group/html relative my-2 overflow-hidden rounded-[8px] border"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          {!hasContent ? (
            <button
              type="button"
              data-testid="html-block-empty-card"
              onClick={() => openEditorDialog('write')}
              className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors yesson-hover cursor-pointer"
            >
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] border"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg)',
                  color: 'var(--yesson-text-muted)',
                }}
              >
                <FileCode2 className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium" style={{ color: 'var(--yesson-text)' }}>
                  {t('editor.createOrUploadHtml')}
                </div>
                <div className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('editor.uploadAnHtmlFileOrWrite')}
                </div>
              </div>
            </button>
          ) : (
            <>
              {/* Hover toolbar: Preview | Code | Split, Edit, Full screen, Download */}
              <div
                data-testid="html-block-toolbar"
                className="flex items-center justify-between gap-2 border-b px-2.5 py-1.5 opacity-0 transition-opacity group-hover/html:opacity-100 focus-within:opacity-100"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-elevated)',
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Code2 className="h-3.5 w-3.5 shrink-0 opacity-65" />
                  <span
                    className="truncate text-xs font-medium"
                    style={{ color: 'var(--yesson-text)' }}
                  >
                    {title}
                  </span>
                </div>

                <div className="flex items-center gap-1">
                  <div
                    className="inline-flex overflow-hidden rounded-[5px] border text-[11px]"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg)',
                    }}
                  >
                    {(['preview', 'code', 'split'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        data-testid={`html-mode-${mode}`}
                        onClick={() => {
                          const pos = getLatestPos();
                          if (pos !== null)
                            editor.commands.updateHtmlBlock(pos, { viewMode: mode });
                        }}
                        className="px-2 py-0.5 capitalize cursor-pointer transition-colors"
                        style={
                          viewMode === mode
                            ? {
                                backgroundColor: 'var(--yesson-accent-subtle)',
                                color: 'var(--yesson-accent)',
                                fontWeight: 600,
                              }
                            : { color: 'var(--yesson-text-muted)' }
                        }
                      >
                        {mode}
                      </button>
                    ))}
                  </div>

                  <Tooltip content={t('editor.editOrReplaceHtml')} side="top">
                    <button
                      type="button"
                      data-testid="html-edit-btn"
                      onClick={() => openEditorDialog('write')}
                      className="inline-flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[11px] yesson-hover cursor-pointer"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      <Pencil className="h-3 w-3" />
                      <span>{t('databases.edit')}</span>
                    </button>
                  </Tooltip>

                  <Tooltip content={t('editor.expandFullScreen')} side="top">
                    <button
                      type="button"
                      data-testid="html-fullscreen-btn"
                      onClick={() => setFullscreenOpen(true)}
                      aria-label={t('editor.expandFullScreen')}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] yesson-hover cursor-pointer"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      <Maximize2 className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>

                  <Tooltip content={t('editor.downloadHtml')} side="top">
                    <button
                      type="button"
                      data-testid="html-download-btn"
                      onClick={handleDownload}
                      aria-label={t('editor.downloadHtml')}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] yesson-hover cursor-pointer"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                </div>
              </div>

              {/* Content area: Preview / Code / Split */}
              <div
                className={
                  viewMode === 'split'
                    ? 'grid grid-cols-2 divide-x divide-[var(--yesson-border)]'
                    : 'block'
                }
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                {(viewMode === 'code' || viewMode === 'split') && (
                  <textarea
                    value={inlineCode}
                    onChange={(e) => handleInlineCodeChange(e.target.value)}
                    data-testid="html-inline-code-editor"
                    spellCheck={false}
                    style={{
                      height: `${displayHeight}px`,
                      backgroundColor: 'var(--yesson-bg)',
                      color: 'var(--yesson-text)',
                    }}
                    className="block w-full resize-none border-0 p-3 font-mono text-xs leading-relaxed outline-none"
                  />
                )}

                {(viewMode === 'preview' || viewMode === 'split') && (
                  <iframe
                    data-testid="html-block-iframe"
                    title={title}
                    srcDoc={html}
                    sandbox={HTML_BLOCK_IFRAME_SANDBOX}
                    referrerPolicy={HTML_BLOCK_IFRAME_REFERRER}
                    style={{ height: `${displayHeight}px`, backgroundColor: '#ffffff' }}
                    className="block w-full border-0"
                  />
                )}
              </div>

              {/* Bottom drag-to-resize height handle (160px–1200px) */}
              <div
                data-testid="html-resize-handle"
                onPointerDown={handleHeightResize}
                title={t('editor.dragToResizeHeight160px1200px')}
                className="flex h-3 w-full cursor-ns-resize items-center justify-center border-t transition-colors yesson-hover"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <div
                  className="h-1 w-10 rounded-full"
                  style={{ backgroundColor: 'var(--yesson-border-strong, var(--yesson-border))' }}
                />
              </div>
            </>
          )}
        </div>,
        hostEl,
        `html-block-${blockId}`,
      )}

      {/* Add / Edit HTML Dialog — strictly zero AI prompt UI per R1 */}
      <Dialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={t('editor.addEditHtml')}
        data-testid="html-block-dialog"
        className="max-w-2xl"
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="flex items-center gap-2">
            <FileCode2 className="h-4 w-4 text-[#2383e2]" />
            <span className="text-sm font-semibold">{t('editor.addEditHtml')}</span>
          </div>
          <button
            type="button"
            onClick={() => setDialogOpen(false)}
            className="rounded p-1 yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode tabs: Write / Paste HTML vs Upload .html */}
        <div
          className="flex items-center gap-1 border-b px-4 pt-2"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <button
            type="button"
            data-testid="html-dialog-tab-write"
            onClick={() => setDialogTab('write')}
            className="border-b-2 px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors"
            style={
              dialogTab === 'write'
                ? { borderColor: '#2383e2', color: 'var(--yesson-text)' }
                : { borderColor: 'transparent', color: 'var(--yesson-text-muted)' }
            }
          >
            {t('editor.writePasteHtml')}
          </button>
          <button
            type="button"
            data-testid="html-dialog-tab-upload"
            onClick={() => setDialogTab('upload')}
            className="border-b-2 px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors"
            style={
              dialogTab === 'upload'
                ? { borderColor: '#2383e2', color: 'var(--yesson-text)' }
                : { borderColor: 'transparent', color: 'var(--yesson-text-muted)' }
            }
          >
            {t('editor.uploadHtmlFile')}
          </button>
        </div>

        <div className="space-y-3 p-4">
          {dialogTab === 'upload' ? (
            <div
              data-testid="html-upload-dropzone"
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFile(true);
              }}
              onDragLeave={() => setIsDraggingFile(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingFile(false);
                handleFileSelected(e.dataTransfer.files?.[0]);
              }}
              className="flex flex-col items-center justify-center gap-2 rounded-[8px] border-2 border-dashed px-6 py-10 text-center transition-colors"
              style={{
                borderColor: isDraggingFile ? 'var(--yesson-accent)' : 'var(--yesson-border)',
                backgroundColor: isDraggingFile
                  ? 'var(--yesson-accent-subtle)'
                  : 'var(--yesson-bg)',
              }}
            >
              <Upload className="h-6 w-6 opacity-60" />
              <div className="text-sm font-medium">{t('editor.dragAndDropAnHtmlFile')}</div>
              <div className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('editor.runsInsideAnIsolatedSandboxWith')}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".html,.htm,text/html"
                data-testid="html-upload-input"
                className="hidden"
                onChange={(e) => handleFileSelected(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-2 rounded-[6px] px-3 py-1.5 text-xs font-medium hover:brightness-95 cursor-pointer"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                {t('editor.chooseHtmlFile')}
              </button>
            </div>
          ) : (
            <>
              <div>
                <label
                  className="mb-1 block text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('editor.blockTitle')}
                </label>
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  data-testid="html-title-input"
                  placeholder={t('editor.interactiveWidgetTitle')}
                  className="w-full rounded-[6px] border px-2.5 py-1.5 text-xs outline-none focus:border-[#2383e2]"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              {/* 6 Non-AI Starter Presets (Slides, Dashboard, Report, Explainer, Prototype, Game) */}
              <div>
                <div
                  className="mb-1.5 text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('editor.starterPresets')}
                </div>
                <div className="flex flex-wrap gap-1.5" data-testid="html-preset-list">
                  {HTML_BLOCK_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      data-testid={`html-preset-${p.id}`}
                      onClick={() => {
                        setDraftTitle(p.label);
                        setDraftHtml(p.html);
                        setDraftPreset(p.id);
                      }}
                      className="rounded-full border px-2.5 py-1 text-xs font-medium transition-colors yesson-hover cursor-pointer"
                      style={
                        draftPreset === p.id
                          ? {
                              borderColor: 'var(--yesson-accent)',
                              backgroundColor: 'var(--yesson-accent-subtle)',
                              color: 'var(--yesson-accent)',
                            }
                          : {
                              borderColor: 'var(--yesson-border)',
                              color: 'var(--yesson-text)',
                            }
                      }
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  className="mb-1 block text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('editor.htmlCssJsSource')}
                </label>
                <textarea
                  rows={10}
                  value={draftHtml}
                  onChange={(e) => setDraftHtml(e.target.value)}
                  data-testid="html-code-textarea"
                  spellCheck={false}
                  placeholder="<!doctype html><html><body><h1>Hello</h1></body></html>"
                  className="w-full rounded-[6px] border p-2.5 font-mono text-xs leading-relaxed outline-none focus:border-[#2383e2]"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDialogOpen(false)}
                  className="rounded-[6px] border px-3 py-1.5 text-xs font-medium yesson-hover cursor-pointer"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  data-testid="html-save-btn"
                  onClick={() => {
                    commitHtml(draftHtml, draftTitle, draftPreset);
                    setDialogOpen(false);
                  }}
                  className="rounded-[6px] px-3.5 py-1.5 text-xs font-medium hover:brightness-95 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--yesson-accent-bg)',
                    color: 'var(--yesson-accent-fg)',
                  }}
                >
                  {t('editor.saveHtml')}
                </button>
              </div>
            </>
          )}
        </div>
      </Dialog>

      {/* Fullscreen Sandboxed Preview Dialog */}
      <Dialog
        open={fullscreenOpen}
        onOpenChange={setFullscreenOpen}
        title={title}
        data-testid="html-fullscreen-dialog"
        className="max-w-5xl"
      >
        <div
          className="flex items-center justify-between border-b px-4 py-2.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <span className="text-sm font-semibold">{title}</span>
          <button
            type="button"
            onClick={() => setFullscreenOpen(false)}
            className="rounded p-1 yesson-hover cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <iframe
          title={t('editor.titleFullScreen', { title })}
          srcDoc={html}
          sandbox={HTML_BLOCK_IFRAME_SANDBOX}
          referrerPolicy={HTML_BLOCK_IFRAME_REFERRER}
          className="block h-[75vh] w-full border-0"
          style={{ backgroundColor: '#ffffff' }}
        />
      </Dialog>
    </>
  );
}

export interface HtmlBlockPortalsProps {
  editor: Editor;
  onToast?: ((msg: string) => void) | undefined;
}

export function HtmlBlockPortals({ editor, onToast }: HtmlBlockPortalsProps) {
  const { hosts } = useBlockPortalHosts(editor, 'data-html-portal-id');

  return (
    <>
      {hosts.map((host) => (
        <SingleHtmlBlockView
          key={host.portalId}
          editor={editor}
          blockId={host.blockId}
          hostEl={host.target}
          onToast={onToast}
        />
      ))}
    </>
  );
}
