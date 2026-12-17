import {
  type Editor,
  type MediaAlignment,
  resolveEmbedProvider,
  type UploadedMediaAsset,
} from '@yesson/editor';
import { useEffect, useRef, useState } from 'react';

export interface MediaBlockControlsProps {
  editor: Editor;
  onUploadFile: (file: File) => Promise<UploadedMediaAsset>;
  onUnfurlUrl?: (url: string) => Promise<{
    url: string;
    title: string | null;
    description: string | null;
    site_name: string | null;
    favicon_url: string | null;
    image_url: string | null;
    oembed: { embed_url?: string | null; title?: string | null; height?: number | null } | null;
  }>;
  onToast?: (msg: string) => void;
}

const MEDIA_NODE_TYPES = new Set([
  'imageBlock',
  'videoBlock',
  'audioBlock',
  'fileBlock',
  'pdfBlock',
  'bookmarkBlock',
  'embedBlock',
]);

interface ActiveMediaNode {
  pos: number;
  type: string;
  attrs: Record<string, unknown>;
}

function getActiveMediaNode(editor: Editor): ActiveMediaNode | null {
  const { selection } = editor.state;
  const nodeSelectionNode = (selection as unknown as { node?: { type: { name: string }; attrs: Record<string, unknown> } }).node;
  if (nodeSelectionNode && MEDIA_NODE_TYPES.has(nodeSelectionNode.type.name)) {
    return {
      pos: selection.from,
      type: nodeSelectionNode.type.name,
      attrs: nodeSelectionNode.attrs,
    };
  }
  return null;
}

export function MediaBlockControls({
  editor,
  onUploadFile,
  onUnfurlUrl,
  onToast,
}: MediaBlockControlsProps) {
  const [active, setActive] = useState<ActiveMediaNode | null>(() => getActiveMediaNode(editor));
  const [urlInput, setUrlInput] = useState('');
  const [captionInput, setCaptionInput] = useState('');
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const sync = () => {
      const next = getActiveMediaNode(editor);
      setActive(next);
      if (next) {
        setUrlInput(String(next.attrs['url'] ?? next.attrs['src'] ?? ''));
        setCaptionInput(String(next.attrs['caption'] ?? ''));
      }
    };
    editor.on('selectionUpdate', sync);
    editor.on('update', sync);
    return () => {
      editor.off('selectionUpdate', sync);
      editor.off('update', sync);
    };
  }, [editor]);

  useEffect(() => {
    if (!lightboxSrc) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxSrc(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxSrc]);

  if (!active && !lightboxSrc) {
    return null;
  }

  const handleFileChange = async (file: File | undefined) => {
    if (!file || !active) return;
    setBusy(true);
    try {
      const uploaded = await onUploadFile(file);
      if (active.type === 'imageBlock') {
        editor.commands.updateImageBlock(active.pos, {
          src: uploaded.url,
          assetId: uploaded.id,
          alt: uploaded.filename,
        });
      } else if (active.type === 'videoBlock') {
        editor.commands.updateVideoBlock(active.pos, {
          src: uploaded.url,
          assetId: uploaded.id,
          provider: 'upload',
        });
      } else if (active.type === 'audioBlock') {
        editor.commands.updateAudioBlock(active.pos, {
          src: uploaded.url,
          assetId: uploaded.id,
          title: uploaded.filename,
          provider: 'upload',
        });
      } else if (active.type === 'pdfBlock') {
        editor.commands.updatePdfBlock(active.pos, {
          src: uploaded.url,
          assetId: uploaded.id,
          filename: uploaded.filename,
        });
      } else if (active.type === 'fileBlock') {
        editor.commands.updateFileBlock(active.pos, {
          src: uploaded.url,
          assetId: uploaded.id,
          filename: uploaded.filename,
          mimeType: uploaded.mimeType,
          byteSize: uploaded.byteSize,
        });
      }
      onToast?.(`Uploaded ${uploaded.filename}`);
    } catch {
      onToast?.('Upload failed');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyUrl = async () => {
    if (!active || !urlInput.trim()) return;
    const targetUrl = urlInput.trim();
    setBusy(true);
    try {
      if (active.type === 'imageBlock') {
        editor.commands.updateImageBlock(active.pos, { src: targetUrl, assetId: null });
      } else if (active.type === 'videoBlock') {
        editor.commands.updateVideoBlock(active.pos, {
          src: targetUrl,
          assetId: null,
          provider: 'embed',
        });
      } else if (active.type === 'audioBlock') {
        editor.commands.updateAudioBlock(active.pos, {
          src: targetUrl,
          assetId: null,
          provider: 'embed',
        });
      } else if (active.type === 'pdfBlock') {
        editor.commands.updatePdfBlock(active.pos, { src: targetUrl, assetId: null });
      } else if (active.type === 'fileBlock') {
        editor.commands.updateFileBlock(active.pos, { src: targetUrl, assetId: null });
      } else if (active.type === 'bookmarkBlock') {
        if (onUnfurlUrl) {
          try {
            const meta = await onUnfurlUrl(targetUrl);
            editor.commands.updateBookmarkBlock(active.pos, {
              url: meta.url,
              title: meta.title ?? targetUrl,
              description: meta.description ?? '',
              siteName: meta.site_name ?? '',
              faviconUrl: meta.favicon_url ?? '',
              imageUrl: meta.image_url ?? '',
            });
            onToast?.('Bookmark unfurled');
            return;
          } catch {
            // Fall back to direct URL bookmark
          }
        }
        editor.commands.updateBookmarkBlock(active.pos, { url: targetUrl, title: targetUrl });
      } else if (active.type === 'embedBlock') {
        const resolved = resolveEmbedProvider(targetUrl);
        if (!resolved) {
          onToast?.('Unsupported or unsafe embed URL');
          return;
        }
        editor.commands.updateEmbedBlock(active.pos, {
          url: targetUrl,
          embedUrl: resolved.embedUrl,
          provider: resolved.provider,
          title: resolved.title,
          height: resolved.height,
          aspectRatio: resolved.aspectRatio,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCaption = () => {
    if (!active) return;
    if (active.type === 'imageBlock') {
      editor.commands.updateImageBlock(active.pos, { caption: captionInput });
    } else if (active.type === 'videoBlock') {
      editor.commands.updateVideoBlock(active.pos, { caption: captionInput });
    } else if (active.type === 'audioBlock') {
      editor.commands.updateAudioBlock(active.pos, { caption: captionInput });
    } else if (active.type === 'fileBlock') {
      editor.commands.updateFileBlock(active.pos, { caption: captionInput });
    } else if (active.type === 'pdfBlock') {
      editor.commands.updatePdfBlock(active.pos, { caption: captionInput });
    } else if (active.type === 'bookmarkBlock') {
      editor.commands.updateBookmarkBlock(active.pos, { caption: captionInput });
    } else if (active.type === 'embedBlock') {
      editor.commands.updateEmbedBlock(active.pos, { caption: captionInput });
    }
  };

  const acceptForType =
    active?.type === 'imageBlock'
      ? 'image/*'
      : active?.type === 'videoBlock'
        ? 'video/*'
        : active?.type === 'audioBlock'
          ? 'audio/*'
          : active?.type === 'pdfBlock'
            ? 'application/pdf'
            : '*/*';

  const currentSrc = String(active?.attrs['src'] ?? '');
  const currentWidth = Number(active?.attrs['width'] ?? 100);
  const currentAlign = String(active?.attrs['alignment'] ?? 'center') as MediaAlignment;

  return (
    <>
      {active && (
        <div
          data-testid="media-block-controls"
          className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs shadow-sm"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-elevated)',
          }}
        >
          <span className="font-semibold uppercase tracking-wide opacity-65">
            {active.type.replace('Block', '')}
          </span>

          {active.type !== 'bookmarkBlock' && active.type !== 'embedBlock' && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept={acceptForType}
                className="hidden"
                onChange={(e) => {
                  void handleFileChange(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
                className="rounded border px-2 py-1 hover:bg-neutral-500/10 cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                {currentSrc ? 'Replace file' : 'Upload file'}
              </button>
            </>
          )}

          <input
            type="url"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleApplyUrl();
              }
            }}
            placeholder={
              active.type === 'bookmarkBlock' || active.type === 'embedBlock'
                ? 'Paste https:// URL...'
                : 'Or embed https:// URL...'
            }
            className="min-w-44 flex-1 rounded border bg-transparent px-2 py-1 text-xs"
            style={{ borderColor: 'var(--yesson-border)' }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleApplyUrl()}
            className="rounded bg-blue-600 px-2.5 py-1 text-white hover:bg-blue-700 cursor-pointer"
          >
            {active.type === 'bookmarkBlock' ? 'Unfurl' : 'Apply'}
          </button>

          {active.type === 'imageBlock' && (
            <>
              <div className="flex items-center gap-1" role="group" aria-label="Image alignment">
                {(['left', 'center', 'right'] as const).map((align) => (
                  <button
                    key={align}
                    type="button"
                    onClick={() => editor.commands.updateImageBlock(active.pos, { alignment: align })}
                    className={`rounded border px-2 py-0.5 capitalize cursor-pointer ${
                      currentAlign === align ? 'bg-blue-500/20 text-blue-600' : ''
                    }`}
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    {align}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-1.5">
                <span className="opacity-70">Width {currentWidth}%</span>
                <input
                  type="range"
                  min={15}
                  max={100}
                  value={currentWidth}
                  onChange={(e) =>
                    editor.commands.updateImageBlock(active.pos, { width: Number(e.target.value) })
                  }
                />
              </label>
              {currentSrc && (
                <>
                  <button
                    type="button"
                    onClick={() => setLightboxSrc(currentSrc)}
                    className="rounded border px-2 py-1 hover:bg-neutral-500/10 cursor-pointer"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    Zoom
                  </button>
                  <a
                    href={currentSrc.includes('?') ? `${currentSrc}&download=1` : `${currentSrc}?download=1`}
                    download={String(active.attrs['alt'] || 'image')}
                    className="rounded border px-2 py-1 hover:bg-neutral-500/10"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    Download
                  </a>
                </>
              )}
            </>
          )}

          {active.type === 'videoBlock' && (
            <label className="flex items-center gap-1.5">
              <span className="opacity-70">Width {currentWidth}%</span>
              <input
                type="range"
                min={25}
                max={100}
                value={currentWidth}
                onChange={(e) =>
                  editor.commands.updateVideoBlock(active.pos, { width: Number(e.target.value) })
                }
              />
            </label>
          )}

          <input
            type="text"
            value={captionInput}
            onChange={(e) => setCaptionInput(e.target.value)}
            onBlur={handleSaveCaption}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSaveCaption();
              }
            }}
            placeholder="Write a caption..."
            className="w-40 rounded border bg-transparent px-2 py-1 text-xs"
            style={{ borderColor: 'var(--yesson-border)' }}
          />
        </div>
      )}

      {lightboxSrc && (
        <div
          data-testid="image-lightbox-modal"
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6"
          onClick={() => setLightboxSrc(null)}
        >
          <img
            src={lightboxSrc}
            alt="Zoomed preview"
            className="max-h-[90vh] max-w-[90vw] rounded shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
          <button
            type="button"
            onClick={() => setLightboxSrc(null)}
            className="fixed top-4 right-4 rounded-full bg-white/15 px-3 py-1.5 text-sm text-white hover:bg-white/25 cursor-pointer"
          >
            Close ✕
          </button>
        </div>
      )}
    </>
  );
}
