import {
  EMBED_IFRAME_SANDBOX,
  formatByteSize,
  resolveEmbedProvider,
  sanitizeMediaUrl,
  type Editor,
  type MediaAlignment,
  type UploadedMediaAsset,
} from '@yesson/editor';
import {
  Dialog,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
  Popover,
  Tooltip,
} from '@yesson/ui';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bookmark,
  Download,
  ExternalLink,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Link2,
  Maximize2,
  MoreHorizontal,
  Music,
  Paperclip,
  RefreshCw,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { uploadWorkspaceMedia, useResolvedMediaUrl } from '../../lib/local-blob-store';
import { findBlockPosById, useBlockPortalHosts } from './useBlockPortals';
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { MessageKey } from '../../lib/i18n/types';

export interface UnfurlResult {
  url: string;
  title: string | null;
  description: string | null;
  site_name: string | null;
  favicon_url: string | null;
  image_url: string | null;
  oembed?: {
    embed_url?: string | null;
    title?: string | null;
    height?: number | null;
  } | null;
}

export interface MediaBlockPortalsProps {
  editor: Editor;
  onUploadFile?: ((file: File) => Promise<UploadedMediaAsset>) | undefined;
  onUnfurlUrl?: ((url: string) => Promise<UnfurlResult | null>) | undefined;
  onToast?: ((msg: string) => void) | undefined;
}

type MediaKind =
  | 'imageBlock'
  | 'videoBlock'
  | 'audioBlock'
  | 'fileBlock'
  | 'pdfBlock'
  | 'bookmarkBlock'
  | 'embedBlock';

const MEDIA_PLACEHOLDER_META: Record<
  MediaKind,
  { label: MessageKey; supportsUpload: boolean; accept: string }
> = {
  imageBlock: { label: 'editor.addAnImage', supportsUpload: true, accept: 'image/*' },
  videoBlock: { label: 'editor.addAVideo', supportsUpload: true, accept: 'video/*' },
  audioBlock: { label: 'editor.addAudio', supportsUpload: true, accept: 'audio/*' },
  fileBlock: { label: 'editor.uploadOrEmbedAFile', supportsUpload: true, accept: '*/*' },
  pdfBlock: {
    label: 'editor.embedOrUploadAPdf',
    supportsUpload: true,
    accept: 'application/pdf,.pdf',
  },
  bookmarkBlock: { label: 'editor.createAWebBookmark', supportsUpload: false, accept: '' },
  embedBlock: { label: 'editor.embedALink', supportsUpload: false, accept: '' },
};

function MediaPlaceholderIcon({ kind }: { kind: MediaKind }) {
  const cls = 'h-4 w-4 shrink-0 opacity-65';
  switch (kind) {
    case 'imageBlock':
      return <ImageIcon className={cls} />;
    case 'videoBlock':
      return <Film className={cls} />;
    case 'audioBlock':
      return <Music className={cls} />;
    case 'fileBlock':
      return <Paperclip className={cls} />;
    case 'pdfBlock':
      return <FileText className={cls} />;
    case 'bookmarkBlock':
      return <Bookmark className={cls} />;
    case 'embedBlock':
      return <Globe className={cls} />;
  }
}

interface SingleMediaBlockViewProps {
  editor: Editor;
  blockId: string;
  kind: MediaKind;
  outerEl: HTMLElement;
  portalHost: HTMLElement;
  onUploadFile?: ((file: File) => Promise<UploadedMediaAsset>) | undefined;
  onUnfurlUrl?: ((url: string) => Promise<UnfurlResult | null>) | undefined;
  onToast?: ((msg: string) => void) | undefined;
  onOpenLightbox: (src: string, caption: string) => void;
}

function SingleMediaBlockView({
  editor,
  blockId,
  kind,
  outerEl,
  portalHost,
  onUploadFile,
  onUnfurlUrl,
  onToast,
  onOpenLightbox,
}: SingleMediaBlockViewProps) {
  const { t } = useI18n();
  const [sourcePopoverOpen, setSourcePopoverOpen] = useState(false);
  const [sourceTab, setSourceTab] = useState<'upload' | 'embed'>(
    MEDIA_PLACEHOLDER_META[kind].supportsUpload ? 'upload' : 'embed',
  );
  const [urlDraft, setUrlDraft] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [editingCaption, setEditingCaption] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [liveWidth, setLiveWidth] = useState<number | null>(null);
  const [liveHeight, setLiveHeight] = useState<number | null>(null);
  const [isFileDragOver, setIsFileDragOver] = useState(false);

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    outerEl.setAttribute('data-portal-mounted', 'true');
    return () => {
      outerEl.removeAttribute('data-portal-mounted');
    };
  }, [outerEl]);

  const loc = findBlockPosById(editor, kind, blockId);
  const attrs = loc?.node.attrs ?? {};
  const meta = MEDIA_PLACEHOLDER_META[kind];
  const caption = String(attrs['caption'] ?? '');
  const primarySrc =
    kind === 'bookmarkBlock' || kind === 'embedBlock'
      ? sanitizeMediaUrl(String(attrs['url'] ?? ''))
      : sanitizeMediaUrl(String(attrs['src'] ?? ''));
  const resolvedPrimarySrc = useResolvedMediaUrl(primarySrc);
  const resolvedPosterSrc = useResolvedMediaUrl(sanitizeMediaUrl(String(attrs['poster'] ?? '')));
  const effectiveSrc = resolvedPrimarySrc || primarySrc;
  const hasSource = primarySrc.length > 0;

  if (!loc) return null;

  const getLatestPos = () => findBlockPosById(editor, kind, blockId)?.pos ?? null;

  const applyUploadedFile = async (file: File | null | undefined) => {
    if (!file) return;
    setIsBusy(true);
    try {
      let url = '';
      let assetId: string | null = null;
      let filename = file.name;
      let mimeType = file.type || 'application/octet-stream';
      let byteSize = file.size;

      if (onUploadFile) {
        const uploaded = await onUploadFile(file);
        url = uploaded.url;
        assetId = uploaded.id;
        filename = uploaded.filename || file.name;
        mimeType = uploaded.mimeType || mimeType;
        byteSize = uploaded.byteSize || byteSize;
      } else {
        const uploaded = await uploadWorkspaceMedia(file);
        url = uploaded.url;
        assetId = uploaded.id;
        filename = uploaded.filename || file.name;
        mimeType = uploaded.mimeType || mimeType;
        byteSize = uploaded.byteSize || byteSize;
      }

      const pos = getLatestPos();
      if (pos === null) return;
      if (kind === 'imageBlock') {
        editor.commands.updateImageBlock(pos, { src: url, assetId, alt: filename });
      } else if (kind === 'videoBlock') {
        editor.commands.updateVideoBlock(pos, { src: url, assetId, provider: 'upload' });
      } else if (kind === 'audioBlock') {
        editor.commands.updateAudioBlock(pos, {
          src: url,
          assetId,
          title: filename,
          provider: 'upload',
        });
      } else if (kind === 'fileBlock') {
        editor.commands.updateFileBlock(pos, { src: url, assetId, filename, mimeType, byteSize });
      } else if (kind === 'pdfBlock') {
        editor.commands.updatePdfBlock(pos, { src: url, assetId, filename });
      }
      setSourcePopoverOpen(false);
      onToast?.(t('editor.uploadedFilename', { filename }));
    } catch {
      onToast?.(t('editor.uploadFailed'));
    } finally {
      setIsBusy(false);
    }
  };

  const applyEmbedUrl = async () => {
    const clean = sanitizeMediaUrl(urlDraft);
    if (!clean) {
      onToast?.(t('editor.enterAValidHttpSUrl'));
      return;
    }
    const pos = getLatestPos();
    if (pos === null) return;

    setIsBusy(true);
    try {
      if (kind === 'imageBlock') {
        editor.commands.updateImageBlock(pos, { src: clean, assetId: null });
      } else if (kind === 'videoBlock') {
        editor.commands.updateVideoBlock(pos, { src: clean, assetId: null, provider: 'embed' });
      } else if (kind === 'audioBlock') {
        editor.commands.updateAudioBlock(pos, { src: clean, assetId: null, provider: 'embed' });
      } else if (kind === 'fileBlock') {
        const name = clean.split('/').pop()?.split('?')[0] || t('editor.linkedFile');
        editor.commands.updateFileBlock(pos, { src: clean, assetId: null, filename: name });
      } else if (kind === 'pdfBlock') {
        const name = clean.split('/').pop()?.split('?')[0] || 'Document.pdf';
        editor.commands.updatePdfBlock(pos, { src: clean, assetId: null, filename: name });
      } else if (kind === 'bookmarkBlock') {
        const unfurled = onUnfurlUrl ? await onUnfurlUrl(clean).catch(() => null) : null;
        editor.commands.updateBookmarkBlock(pos, {
          url: clean,
          title: unfurled?.title || clean,
          description: unfurled?.description || '',
          siteName: unfurled?.site_name || new URL(clean).hostname,
          faviconUrl: unfurled?.favicon_url || '',
          imageUrl: unfurled?.image_url || '',
        });
      } else if (kind === 'embedBlock') {
        const resolved = resolveEmbedProvider(clean);
        editor.commands.updateEmbedBlock(pos, {
          url: clean,
          embedUrl: resolved?.embedUrl ?? clean,
          provider: resolved?.provider ?? 'generic',
          title: resolved?.title ?? t('editor.embeddedContent'),
          height: resolved?.height ?? 420,
        });
      }
      setSourcePopoverOpen(false);
      setUrlDraft('');
    } finally {
      setIsBusy(false);
    }
  };

  const commitCaption = (nextCaption: string) => {
    const pos = getLatestPos();
    if (pos === null) return;
    if (kind === 'imageBlock') editor.commands.updateImageBlock(pos, { caption: nextCaption });
    else if (kind === 'videoBlock') editor.commands.updateVideoBlock(pos, { caption: nextCaption });
    else if (kind === 'audioBlock') editor.commands.updateAudioBlock(pos, { caption: nextCaption });
    else if (kind === 'fileBlock') editor.commands.updateFileBlock(pos, { caption: nextCaption });
    else if (kind === 'pdfBlock') editor.commands.updatePdfBlock(pos, { caption: nextCaption });
    else if (kind === 'bookmarkBlock')
      editor.commands.updateBookmarkBlock(pos, { caption: nextCaption });
    else if (kind === 'embedBlock') editor.commands.updateEmbedBlock(pos, { caption: nextCaption });
  };

  const startWidthResize = (side: 'left' | 'right', e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const containerW = containerRef.current?.getBoundingClientRect().width || 640;
    const startW = Number(attrs['width'] ?? 100);
    const startX = e.clientX;
    let rafId: number | null = null;
    let latestPct = startW;

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) * (side === 'right' ? 1 : -1);
      const deltaPct =
        (dx / Math.max(200, containerW)) * 100 * (attrs['alignment'] === 'center' ? 2 : 1);
      const minPct = kind === 'videoBlock' ? 25 : 15;
      latestPct = Math.max(minPct, Math.min(100, Math.round(startW + deltaPct)));
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        setLiveWidth(latestPct);
      });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (rafId !== null) cancelAnimationFrame(rafId);
      setLiveWidth(null);
      const pos = getLatestPos();
      if (pos !== null) {
        if (kind === 'imageBlock') editor.commands.updateImageBlock(pos, { width: latestPct });
        else if (kind === 'videoBlock') editor.commands.updateVideoBlock(pos, { width: latestPct });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startHeightResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startH = Number(attrs['height'] ?? (kind === 'pdfBlock' ? 560 : 420));
    let latestH = startH;

    const onMove = (ev: PointerEvent) => {
      latestH = Math.max(200, Math.min(1200, Math.round(startH + (ev.clientY - startY))));
      setLiveHeight(latestH);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setLiveHeight(null);
      const pos = getLatestPos();
      if (pos !== null) {
        if (kind === 'pdfBlock') editor.commands.updatePdfBlock(pos, { height: latestH });
        else if (kind === 'embedBlock') editor.commands.updateEmbedBlock(pos, { height: latestH });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const widthPct = liveWidth ?? Number(attrs['width'] ?? 100);
  const alignment = (attrs['alignment'] as MediaAlignment | undefined) ?? 'center';
  const alignJustify =
    alignment === 'left' ? 'items-start' : alignment === 'right' ? 'items-end' : 'items-center';

  const hasDraggedFiles = (dt: DataTransfer | null) =>
    Boolean(dt && (dt.files.length > 0 || Array.from(dt.types ?? []).includes('Files')));

  const handleMediaDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!meta.supportsUpload || !hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsFileDragOver(true);
  };

  const handleMediaDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!meta.supportsUpload || !hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    if (!isFileDragOver) setIsFileDragOver(true);
  };

  const handleMediaDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!meta.supportsUpload) return;
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsFileDragOver(false);
    }
  };

  const handleMediaDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!meta.supportsUpload) return;
    dragDepthRef.current = 0;
    setIsFileDragOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    void applyUploadedFile(file);
  };

  return createPortal(
    <div
      ref={containerRef}
      data-media-interactive="true"
      data-media-dropzone={meta.supportsUpload ? 'true' : undefined}
      data-file-drag-over={isFileDragOver ? 'true' : undefined}
      onDragEnter={handleMediaDragEnter}
      onDragOver={handleMediaDragOver}
      onDragLeave={handleMediaDragLeave}
      onDrop={handleMediaDrop}
      className={`group/media relative my-2 w-full rounded-[8px] transition-shadow ${
        isFileDragOver ? 'ring-2 ring-dashed ring-[#2383e2] ring-offset-2' : ''
      }`}
    >
      {isFileDragOver && (
        <div
          data-testid={`media-drop-overlay-${kind}`}
          className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-[8px]"
          style={{ backgroundColor: 'rgba(35, 131, 226, 0.12)' }}
        >
          <span
            className="rounded-full px-3 py-1 text-xs font-medium shadow-sm"
            style={{ backgroundColor: 'var(--yesson-accent-bg)', color: 'var(--yesson-accent-fg)' }}
          >
            {hasSource ? t('editor.dropToReplace') : t('editor.dropToUpload')}
          </span>
        </div>
      )}
      <div ref={anchorRef} className="w-full">
        {!hasSource ? (
          <button
            type="button"
            data-testid={`media-empty-placeholder-${kind}`}
            onClick={() => {
              setUrlDraft('');
              setSourceTab(meta.supportsUpload ? 'upload' : 'embed');
              setSourcePopoverOpen(true);
            }}
            className="flex w-full items-center gap-2.5 rounded-[6px] border px-3.5 py-3 text-left text-sm transition-colors yesson-hover cursor-pointer"
            style={{
              backgroundColor: isFileDragOver
                ? 'var(--yesson-accent-subtle)'
                : 'var(--yesson-bg-subtle)',
              borderColor: isFileDragOver ? 'var(--yesson-accent)' : 'var(--yesson-border)',
              color: isFileDragOver ? 'var(--yesson-accent)' : 'var(--yesson-text-muted)',
            }}
          >
            <MediaPlaceholderIcon kind={kind} />
            <span>{isBusy ? t('databases.uploading') : t(meta.label)}</span>
            {meta.supportsUpload && !isBusy && (
              <span className="ml-auto text-xs opacity-65">{t('editor.clickOrDropAFile')}</span>
            )}
          </button>
        ) : (
          <div
            className={`relative flex w-full flex-col ${kind === 'imageBlock' ? alignJustify : ''}`}
          >
            {/* Hover-only top-right floating action pill */}
            <div
              data-testid={`media-action-pill-${kind}`}
              className="absolute right-2 top-2 z-20 flex items-center gap-0.5 rounded-[6px] border px-1 py-0.5 opacity-0 shadow-sm transition-opacity group-hover/media:opacity-100 focus-within:opacity-100"
              style={{
                backgroundColor: 'var(--yesson-bg-elevated)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            >
              <Tooltip content={t('editor.caption')} side="top">
                <button
                  type="button"
                  data-testid={`media-caption-btn-${kind}`}
                  onClick={() => setEditingCaption(true)}
                  className="inline-flex h-6 items-center gap-1 rounded-[4px] px-1.5 text-[11px] yesson-hover cursor-pointer"
                >
                  <Type className="h-3 w-3" />
                  <span>{t('editor.caption')}</span>
                </button>
              </Tooltip>

              {kind === 'imageBlock' && (
                <>
                  {(['left', 'center', 'right'] as const).map((al) => {
                    const Icon =
                      al === 'left' ? AlignLeft : al === 'right' ? AlignRight : AlignCenter;
                    return (
                      <Tooltip key={al} content={t('editor.alignAl', { al })} side="top">
                        <button
                          type="button"
                          aria-label={t('editor.alignAl', { al })}
                          onClick={() => {
                            const pos = getLatestPos();
                            if (pos !== null)
                              editor.commands.updateImageBlock(pos, { alignment: al });
                          }}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] yesson-hover cursor-pointer"
                          style={
                            alignment === al
                              ? {
                                  backgroundColor: 'var(--yesson-accent-subtle)',
                                  color: 'var(--yesson-accent)',
                                }
                              : undefined
                          }
                        >
                          <Icon className="h-3 w-3" />
                        </button>
                      </Tooltip>
                    );
                  })}
                  <Tooltip content={t('editor.fullScreen')} side="top">
                    <button
                      type="button"
                      aria-label={t('editor.fullScreen')}
                      data-testid="media-fullscreen-btn"
                      onClick={() => onOpenLightbox(effectiveSrc, caption)}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] yesson-hover cursor-pointer"
                    >
                      <Maximize2 className="h-3 w-3" />
                    </button>
                  </Tooltip>
                </>
              )}

              <a
                href={effectiveSrc}
                target="_blank"
                rel="noopener noreferrer"
                download={kind === 'imageBlock' || kind === 'fileBlock' ? true : undefined}
                title={t('editor.downloadOpenOriginal')}
                className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] yesson-hover"
                style={{ color: 'inherit' }}
              >
                {kind === 'bookmarkBlock' || kind === 'embedBlock' ? (
                  <ExternalLink className="h-3 w-3" />
                ) : (
                  <Download className="h-3 w-3" />
                )}
              </a>

              <Tooltip content={t('editor.replace')} side="top">
                <button
                  type="button"
                  aria-label={t('editor.replace')}
                  data-testid={`media-replace-btn-${kind}`}
                  onClick={() => {
                    setUrlDraft(primarySrc);
                    setSourceTab(meta.supportsUpload ? 'upload' : 'embed');
                    setSourcePopoverOpen(true);
                  }}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] yesson-hover cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
              </Tooltip>

              <Tooltip content={t('editor.moreOptions')} side="top">
                <button
                  ref={moreBtnRef}
                  type="button"
                  aria-label={t('editor.moreOptions')}
                  onClick={() => setMoreOpen((v) => !v)}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] yesson-hover cursor-pointer"
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </button>
              </Tooltip>

              <DropdownMenu
                open={moreOpen}
                onOpenChange={setMoreOpen}
                anchorRef={moreBtnRef}
                side="bottom"
                align="end"
                ariaLabel={t('editor.mediaBlockOptions')}
              >
                <DropdownMenuItem
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setUrlDraft(primarySrc);
                    setSourcePopoverOpen(true);
                    setMoreOpen(false);
                  }}
                >
                  {t('editor.replace')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  icon={<Type className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setEditingCaption(true);
                    setMoreOpen(false);
                  }}
                >
                  {t('editor.editCaption')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  destructive
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={() => {
                    editor.commands.deleteBlocksByIds([blockId]);
                    setMoreOpen(false);
                  }}
                >
                  {t('databases.delete')}
                </DropdownMenuItem>
              </DropdownMenu>
            </div>

            {/* Rendered Media Body */}
            {kind === 'imageBlock' && (
              <div className="relative max-w-full" style={{ width: `${widthPct}%` }}>
                <img
                  src={effectiveSrc}
                  alt={String(attrs['alt'] ?? '')}
                  className="yesson-image-media w-full rounded-[6px] cursor-zoom-in"
                  onDoubleClick={() => onOpenLightbox(effectiveSrc, caption)}
                />
                {/* Hover-only left & right pill drag resize handles */}
                <div
                  data-testid="image-resize-handle-left"
                  onPointerDown={(e) => startWidthResize('left', e)}
                  title={t('editor.dragToResize')}
                  className="yesson-media-resize-pill yesson-media-resize-left"
                />
                <div
                  data-testid="image-resize-handle-right"
                  onPointerDown={(e) => startWidthResize('right', e)}
                  title={t('editor.dragToResize')}
                  className="yesson-media-resize-pill yesson-media-resize-right"
                />
              </div>
            )}

            {kind === 'videoBlock' && (
              <div className="relative max-w-full" style={{ width: `${widthPct}%` }}>
                <video
                  src={effectiveSrc}
                  controls
                  preload="metadata"
                  poster={resolvedPosterSrc || undefined}
                  className="yesson-video-media w-full rounded-[6px]"
                />
                <div
                  data-testid="video-resize-handle-left"
                  onPointerDown={(e) => startWidthResize('left', e)}
                  className="yesson-media-resize-pill yesson-media-resize-left"
                />
                <div
                  data-testid="video-resize-handle-right"
                  onPointerDown={(e) => startWidthResize('right', e)}
                  className="yesson-media-resize-pill yesson-media-resize-right"
                />
              </div>
            )}

            {kind === 'audioBlock' && (
              <div
                className="w-full rounded-[6px] border p-3"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                }}
              >
                {Boolean(attrs['title']) && (
                  <div className="mb-1.5 text-xs font-medium">{String(attrs['title'])}</div>
                )}
                <audio src={effectiveSrc} controls preload="metadata" className="w-full" />
              </div>
            )}

            {kind === 'fileBlock' && (
              <div className="yesson-file-card w-full">
                <Paperclip className="h-4 w-4 shrink-0 opacity-65" />
                <span className="yesson-file-name">
                  {String(attrs['filename'] ?? t('editor.untitledFile'))}
                </span>
                <span className="yesson-file-size">
                  {formatByteSize(Number(attrs['byteSize'] ?? 0))}
                </span>
                <a
                  href={effectiveSrc}
                  download={String(attrs['filename'] ?? 'file')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="yesson-file-download"
                >
                  {t('editor.download')}
                </a>
              </div>
            )}

            {kind === 'pdfBlock' &&
              (() => {
                const safePdfSrc = sanitizeMediaUrl(effectiveSrc);
                return (
                  <div
                    className="w-full overflow-hidden rounded-[6px] border"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    <div className="yesson-pdf-header border-0 border-b">
                      <span className="yesson-pdf-title text-xs font-medium">
                        {String(attrs['filename'] ?? 'Document.pdf')}
                      </span>
                      {safePdfSrc && (
                        <a
                          href={safePdfSrc}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="yesson-pdf-open-link"
                        >
                          {t('editor.openOriginal')}
                        </a>
                      )}
                    </div>
                    {safePdfSrc ? (
                      <iframe
                        src={`${safePdfSrc}#toolbar=1&navpanes=0`}
                        title={String(attrs['filename'] ?? 'Document.pdf')}
                        sandbox="allow-downloads"
                        referrerPolicy="no-referrer"
                        style={{ height: `${liveHeight ?? Number(attrs['height'] ?? 560)}px` }}
                        className="block w-full border-0"
                        loading="lazy"
                      />
                    ) : (
                      <div
                        data-testid="pdf-unsafe-url-fallback"
                        className="flex items-center justify-center p-6 text-xs"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        {t('editor.blockedUnsupportedPdfUrl')}
                      </div>
                    )}
                    <div
                      onPointerDown={startHeightResize}
                      className="flex h-2.5 w-full cursor-ns-resize items-center justify-center border-t yesson-hover"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <div
                        className="h-1 w-8 rounded-full"
                        style={{ backgroundColor: 'var(--yesson-border)' }}
                      />
                    </div>
                  </div>
                );
              })()}

            {kind === 'bookmarkBlock' && (
              <a
                href={primarySrc}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="yesson-bookmark-card flex w-full overflow-hidden rounded-[6px] border no-underline"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg)',
                  color: 'var(--yesson-text)',
                }}
              >
                <div className="flex min-w-0 flex-1 flex-col justify-between p-3">
                  <div>
                    <div className="truncate text-sm font-medium">
                      {String(attrs['title'] || primarySrc)}
                    </div>
                    {Boolean(attrs['description']) && (
                      <div
                        className="mt-1 line-clamp-2 text-xs"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        {String(attrs['description'])}
                      </div>
                    )}
                  </div>
                  <div
                    className="mt-2 flex items-center gap-1.5 truncate text-[11px]"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {Boolean(attrs['faviconUrl']) && (
                      <img
                        src={sanitizeMediaUrl(String(attrs['faviconUrl']))}
                        alt=""
                        className="h-3.5 w-3.5 rounded-xs"
                      />
                    )}
                    <span className="truncate">{String(attrs['siteName'] || primarySrc)}</span>
                  </div>
                </div>
                {Boolean(attrs['imageUrl']) && (
                  <div className="hidden w-40 shrink-0 sm:block">
                    <img
                      src={sanitizeMediaUrl(String(attrs['imageUrl']))}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  </div>
                )}
              </a>
            )}

            {kind === 'embedBlock' && (
              <div
                className="w-full overflow-hidden rounded-[6px] border"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <iframe
                  src={sanitizeMediaUrl(String(attrs['embedUrl'] || primarySrc))}
                  title={String(attrs['title'] || t('editor.embeddedContent'))}
                  sandbox={EMBED_IFRAME_SANDBOX}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  allowFullScreen
                  style={{ height: `${liveHeight ?? Number(attrs['height'] ?? 420)}px` }}
                  className="block w-full border-0"
                />
                <div
                  onPointerDown={startHeightResize}
                  className="flex h-2.5 w-full cursor-ns-resize items-center justify-center border-t yesson-hover"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  <div
                    className="h-1 w-8 rounded-full"
                    style={{ backgroundColor: 'var(--yesson-border)' }}
                  />
                </div>
              </div>
            )}

            {/* Inline editable caption */}
            {(editingCaption || caption.length > 0) && (
              <input
                type="text"
                value={caption}
                autoFocus={editingCaption}
                onChange={(e) => commitCaption(e.target.value)}
                onBlur={() => setEditingCaption(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    setEditingCaption(false);
                  }
                }}
                placeholder={t('editor.writeACaption')}
                data-testid={`media-caption-input-${kind}`}
                className="mt-1.5 w-full bg-transparent text-xs outline-none"
                style={{ color: 'var(--yesson-text-muted)' }}
              />
            )}
          </div>
        )}
      </div>

      {/* Inline anchored "Upload | Embed link" Popover */}
      <Popover
        open={sourcePopoverOpen}
        onOpenChange={setSourcePopoverOpen}
        anchorRef={anchorRef}
        side="bottom"
        align="start"
        sideOffset={6}
        data-testid={`media-source-popover-${kind}`}
        ariaLabel={t(meta.label)}
        className="w-[360px] max-w-[92vw] p-3"
      >
        <div
          className="mb-2.5 flex items-center gap-1 border-b pb-1.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          {meta.supportsUpload && (
            <button
              type="button"
              data-testid="media-tab-upload"
              onClick={() => setSourceTab('upload')}
              className="inline-flex items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-xs font-medium cursor-pointer"
              style={
                sourceTab === 'upload'
                  ? {
                      backgroundColor: 'var(--yesson-accent-subtle)',
                      color: 'var(--yesson-accent)',
                    }
                  : { color: 'var(--yesson-text-muted)' }
              }
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{t('databases.upload')}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="media-tab-embed"
            onClick={() => setSourceTab('embed')}
            className="inline-flex items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-xs font-medium cursor-pointer"
            style={
              sourceTab === 'embed'
                ? { backgroundColor: 'var(--yesson-accent-subtle)', color: 'var(--yesson-accent)' }
                : { color: 'var(--yesson-text-muted)' }
            }
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>{t('databases.embedLink')}</span>
          </button>
        </div>

        {sourceTab === 'upload' && meta.supportsUpload ? (
          <div className="space-y-2 text-center">
            <input
              ref={fileInputRef}
              type="file"
              accept={meta.accept}
              className="hidden"
              onChange={(e) => void applyUploadedFile(e.target.files?.[0])}
            />
            <button
              type="button"
              disabled={isBusy}
              data-testid="media-upload-btn"
              onClick={() => fileInputRef.current?.click()}
              className="w-full rounded-[6px] border px-3 py-2 text-xs font-medium yesson-hover cursor-pointer"
              style={{
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            >
              {isBusy ? t('editor.uploading') : t('editor.chooseFileToUpload')}
            </button>
          </div>
        ) : (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void applyEmbedUrl();
            }}
          >
            <input
              type="url"
              autoFocus
              required
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              data-testid="media-embed-url-input"
              placeholder={t('editor.pasteTheLink')}
              className="w-full rounded-[6px] border px-2.5 py-1.5 text-xs outline-none focus:border-[#2383e2]"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
            <button
              type="submit"
              disabled={isBusy}
              data-testid="media-embed-submit-btn"
              className="w-full rounded-[6px] px-3 py-1.5 text-xs font-medium hover:brightness-95 cursor-pointer"
              style={{
                backgroundColor: 'var(--yesson-accent-bg)',
                color: 'var(--yesson-accent-fg)',
              }}
            >
              {isBusy ? t('editor.loading') : t('databases.embedLink')}
            </button>
          </form>
        )}
      </Popover>
    </div>,
    portalHost,
    `media-${blockId}`,
  );
}

export function MediaBlockPortals({
  editor,
  onUploadFile,
  onUnfurlUrl,
  onToast,
}: MediaBlockPortalsProps) {
  const { t } = useI18n();
  const { hosts } = useBlockPortalHosts(
    editor,
    'data-media-portal-id',
    '.yesson-media-portal-host',
  );
  const [lightbox, setLightbox] = useState<{ src: string; caption: string } | null>(null);

  return (
    <>
      {hosts.map((host) => {
        const kind =
          (host.element.getAttribute('data-media-kind') as MediaKind | null) ?? 'imageBlock';
        return (
          <SingleMediaBlockView
            key={host.portalId}
            editor={editor}
            blockId={host.blockId}
            kind={kind}
            outerEl={host.element}
            portalHost={host.target}
            onUploadFile={onUploadFile}
            onUnfurlUrl={onUnfurlUrl}
            onToast={onToast}
            onOpenLightbox={(src, caption) => setLightbox({ src, caption })}
          />
        );
      })}

      <Dialog
        open={lightbox !== null}
        onOpenChange={(open) => {
          if (!open) setLightbox(null);
        }}
        title={t('editor.imagePreview')}
        data-testid="image-lightbox-modal"
        className="max-w-4xl bg-transparent border-0 shadow-none"
      >
        {lightbox && (
          <div className="relative flex flex-col items-center gap-2 p-2">
            <button
              type="button"
              onClick={() => setLightbox(null)}
              className="self-end rounded-full p-1.5 transition-opacity hover:opacity-90 cursor-pointer"
              style={{
                backgroundColor: 'rgba(0, 0, 0, 0.6)',
                color: 'var(--yesson-accent-fg)',
              }}
              aria-label={t('editor.closeLightbox')}
            >
              <X className="h-4 w-4" />
            </button>
            <img
              src={lightbox.src}
              alt={lightbox.caption}
              className="max-h-[82vh] max-w-full rounded-[8px] object-contain shadow-2xl"
            />
            {lightbox.caption && (
              <div
                className="rounded px-3 py-1 text-xs"
                style={{
                  backgroundColor: 'rgba(0, 0, 0, 0.65)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                {lightbox.caption}
              </div>
            )}
          </div>
        )}
      </Dialog>
    </>
  );
}
