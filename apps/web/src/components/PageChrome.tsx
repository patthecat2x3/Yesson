import { Image as ImageIcon, Move, Search, Smile, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { PageCover, PageIcon } from '../types/page';
import { LUCIDE_ICON_CATALOG, PageIconDisplay } from './PageIconDisplay';

const OPEN_EMOJI_SET = [
  '📄', '📝', '📚', '📖', '📌', '📍', '🗂️', '📁', '🏠', '🏢',
  '🚀', '⚡', '💡', '🔥', '✨', '🎯', '🏆', '🧭', '🗺️', '🌍',
  '✅', '☑️', '📋', '📊', '📈', '📉', '🗓️', '⏰', '🔔', '📬',
  '💻', '🖥️', '⚙️', '🔧', '🛠️', '🧪', '🐛', '🔒', '🔑', '🛡️',
  '🎨', '🎭', '🎬', '🎵', '📸', '💬', '🤝', '👥', '❤️', '⭐',
] as const;

const LUCIDE_ICON_COLORS = [
  { name: 'Default', hex: undefined },
  { name: 'Gray', hex: '#787774' },
  { name: 'Brown', hex: '#9f6b53' },
  { name: 'Orange', hex: '#d9730d' },
  { name: 'Yellow', hex: '#cb912f' },
  { name: 'Green', hex: '#448361' },
  { name: 'Blue', hex: '#337ea9' },
  { name: 'Purple', hex: '#9065b0' },
  { name: 'Pink', hex: '#c14c8a' },
  { name: 'Red', hex: '#d44c47' },
] as const;

export interface CuratedCoverItem {
  id: string;
  label: string;
  type: 'color' | 'gradient' | 'gallery';
  value: string;
}

/** Curated 100% open gallery (CSS solids, gradients, and open SVG data-URI geometric art — zero proprietary assets). */
export const CURATED_COVER_GALLERY: readonly CuratedCoverItem[] = [
  { id: 'solid-sand', label: 'Warm Sand', type: 'color', value: '#e8dfd5' },
  { id: 'solid-slate', label: 'Slate Blue', type: 'color', value: '#3b5998' },
  { id: 'solid-forest', label: 'Forest', type: 'color', value: '#2d6a4f' },
  { id: 'solid-terracotta', label: 'Terracotta', type: 'color', value: '#c85a32' },
  {
    id: 'grad-sunrise',
    label: 'Sunrise',
    type: 'gradient',
    value: 'linear-gradient(135deg, #f6d365 0%, #fda085 100%)',
  },
  {
    id: 'grad-ocean',
    label: 'Ocean',
    type: 'gradient',
    value: 'linear-gradient(135deg, #2193b0 0%, #6dd5ed 100%)',
  },
  {
    id: 'grad-aurora',
    label: 'Aurora',
    type: 'gradient',
    value: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
  },
  {
    id: 'grad-emerald',
    label: 'Emerald',
    type: 'gradient',
    value: 'linear-gradient(135deg, #11998e 0%, #38ef7d 100%)',
  },
  {
    id: 'art-dunes',
    label: 'Open Dunes',
    type: 'gallery',
    value:
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 400'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='0' y2='1'%3E%3Cstop offset='0' stop-color='%23f4a261'/%3E%3Cstop offset='1' stop-color='%232a9d8f'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='1200' height='400' fill='url(%23g)'/%3E%3Cpath d='M0 260 Q300 180 600 250 T1200 230 L1200 400 L0 400 Z' fill='%23264653' fill-opacity='0.45'/%3E%3Cpath d='M0 320 Q400 260 800 310 T1200 290 L1200 400 L0 400 Z' fill='%231d3557' fill-opacity='0.55'/%3E%3C/svg%3E",
  },
  {
    id: 'art-grid',
    label: 'Blueprint Grid',
    type: 'gallery',
    value:
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 400'%3E%3Crect width='1200' height='400' fill='%231e293b'/%3E%3Cpath d='M0 80 H1200 M0 160 H1200 M0 240 H1200 M0 320 H1200 M150 0 V400 M300 0 V400 M450 0 V400 M600 0 V400 M750 0 V400 M900 0 V400 M1050 0 V400' stroke='%2338bdf8' stroke-opacity='0.22' stroke-width='1'/%3E%3Ccircle cx='600' cy='200' r='110' fill='none' stroke='%2338bdf8' stroke-opacity='0.45' stroke-width='2'/%3E%3C/svg%3E",
  },
];

export interface PageChromeProps {
  icon: PageIcon | null;
  cover: PageCover | null;
  isLocked: boolean;
  onChangeIcon: (icon: PageIcon | null) => void;
  onChangeCover: (cover: PageCover | null) => void;
  onUploadFile: (file: File) => Promise<{ url: string }>;
}

export function PageChrome({
  icon,
  cover,
  isLocked,
  onChangeIcon,
  onChangeCover,
  onUploadFile,
}: PageChromeProps) {
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [iconTab, setIconTab] = useState<'emoji' | 'lucide' | 'upload'>('emoji');
  const [iconQuery, setIconQuery] = useState('');
  const [lucideColor, setLucideColor] = useState<string | undefined>(undefined);
  const [iconUrlInput, setIconUrlInput] = useState('');

  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [coverTab, setCoverTab] = useState<'gallery' | 'upload' | 'url'>('gallery');
  const [coverUrlInput, setCoverUrlInput] = useState('');

  // Cover drag-to-reposition state
  const [repositioning, setRepositioning] = useState(false);
  const [draftPos, setDraftPos] = useState<number>(cover?.position ?? 50);
  const coverBoxRef = useRef<HTMLDivElement | null>(null);
  const iconFileRef = useRef<HTMLInputElement | null>(null);
  const coverFileRef = useRef<HTMLInputElement | null>(null);

  const handleStartReposition = () => {
    if (!cover || isLocked) return;
    setDraftPos(cover.position ?? 50);
    setRepositioning(true);
    setCoverPickerOpen(false);
  };

  const handleCoverPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!repositioning || !coverBoxRef.current) return;
    e.preventDefault();
    const startY = e.clientY;
    const startPos = draftPos;
    const height = Math.max(100, coverBoxRef.current.getBoundingClientRect().height);

    const onMove = (ev: PointerEvent) => {
      const deltaPct = ((ev.clientY - startY) / height) * 100;
      const next = Math.max(0, Math.min(100, Math.round(startPos - deltaPct)));
      setDraftPos(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const filteredLucide = LUCIDE_ICON_CATALOG.filter((entry) => {
    const q = iconQuery.trim().toLowerCase();
    return !q || entry.name.includes(q) || entry.label.toLowerCase().includes(q);
  });

  const handleUploadIcon = async (file: File | undefined) => {
    if (!file) return;
    const uploaded = await onUploadFile(file);
    onChangeIcon({ type: 'url', value: uploaded.url });
    setIconPickerOpen(false);
  };

  const handleUploadCover = async (file: File | undefined) => {
    if (!file) return;
    const uploaded = await onUploadFile(file);
    onChangeCover({ type: 'url', value: uploaded.url, position: 50 });
    setCoverPickerOpen(false);
  };

  const effectivePosition = repositioning ? draftPos : (cover?.position ?? 50);

  return (
    <div className="mb-3" data-testid="page-chrome">
      {/* Cover Banner */}
      {cover && (
        <div
          ref={coverBoxRef}
          data-testid="page-cover-banner"
          data-cover-position={effectivePosition}
          onPointerDown={handleCoverPointerDown}
          className={`group relative mb-4 h-44 w-full overflow-hidden rounded-lg border select-none ${
            repositioning ? 'cursor-ns-resize ring-2 ring-blue-500' : ''
          }`}
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          {cover.type === 'url' || cover.type === 'gallery' ? (
            <img
              src={cover.value}
              alt="Page cover"
              draggable={false}
              className="h-full w-full object-cover"
              style={{ objectPosition: `50% ${effectivePosition}%` }}
            />
          ) : (
            <div
              className="h-full w-full"
              style={{
                background: cover.value,
                backgroundPosition: `50% ${effectivePosition}%`,
              }}
            />
          )}

          {repositioning ? (
            <div className="absolute inset-x-0 bottom-2 flex items-center justify-center gap-2 text-xs">
              <span className="rounded bg-black/70 px-2.5 py-1 text-white">
                Drag image to reposition ({effectivePosition}%)
              </span>
              <button
                type="button"
                data-testid="cover-reposition-save"
                className="rounded bg-blue-600 px-2.5 py-1 font-medium text-white hover:bg-blue-700 cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  onChangeCover({ ...cover, position: draftPos });
                  setRepositioning(false);
                }}
              >
                Save position
              </button>
              <button
                type="button"
                data-testid="cover-reposition-cancel"
                className="rounded bg-black/70 px-2.5 py-1 text-white hover:bg-black/85 cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  setRepositioning(false);
                }}
              >
                Cancel
              </button>
            </div>
          ) : (
            !isLocked && (
              <div className="absolute right-2 bottom-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity text-xs">
                <button
                  type="button"
                  data-testid="change-cover-btn"
                  className="rounded border px-2 py-1 shadow-sm cursor-pointer"
                  style={{
                    backgroundColor: 'var(--yesson-bg-elevated)',
                    borderColor: 'var(--yesson-border)',
                  }}
                  onClick={() => setCoverPickerOpen((v) => !v)}
                >
                  Change cover
                </button>
                <button
                  type="button"
                  data-testid="reposition-cover-btn"
                  className="flex items-center gap-1 rounded border px-2 py-1 shadow-sm cursor-pointer"
                  style={{
                    backgroundColor: 'var(--yesson-bg-elevated)',
                    borderColor: 'var(--yesson-border)',
                  }}
                  onClick={handleStartReposition}
                >
                  <Move size={12} />
                  Reposition
                </button>
                <button
                  type="button"
                  data-testid="remove-cover-btn"
                  className="rounded border px-2 py-1 shadow-sm text-red-600 dark:text-red-400 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--yesson-bg-elevated)',
                    borderColor: 'var(--yesson-border)',
                  }}
                  onClick={() => onChangeCover(null)}
                >
                  Remove
                </button>
              </div>
            )
          )}
        </div>
      )}

      {/* Page Icon & Hover Add Icon / Add Cover controls */}
      <div className="relative flex items-center gap-3">
        {icon && (
          <button
            type="button"
            data-testid="page-icon-trigger"
            disabled={isLocked}
            onClick={() => !isLocked && setIconPickerOpen((v) => !v)}
            className="flex h-14 w-14 items-center justify-center rounded-lg hover:bg-neutral-500/10 cursor-pointer disabled:cursor-default"
            title={isLocked ? 'Page is locked' : 'Change icon'}
          >
            <PageIconDisplay icon={icon} size="lg" />
          </button>
        )}

        {!isLocked && (
          <div className="flex items-center gap-1.5 text-xs opacity-65 hover:opacity-100">
            {!icon && (
              <button
                type="button"
                data-testid="add-icon-btn"
                className="flex items-center gap-1 rounded px-2 py-1 hover:bg-neutral-500/10 cursor-pointer"
                onClick={() => setIconPickerOpen((v) => !v)}
              >
                <Smile size={13} />
                Add icon
              </button>
            )}
            {!cover && (
              <button
                type="button"
                data-testid="add-cover-btn"
                className="flex items-center gap-1 rounded px-2 py-1 hover:bg-neutral-500/10 cursor-pointer"
                onClick={() => setCoverPickerOpen((v) => !v)}
              >
                <ImageIcon size={13} />
                Add cover
              </button>
            )}
          </div>
        )}

        {/* Icon Picker Popover (Emoji + Lucide + Custom Upload) */}
        {iconPickerOpen && !isLocked && (
          <div
            data-testid="icon-picker-popover"
            className="absolute left-0 top-14 z-50 w-80 rounded-xl border p-3 shadow-2xl text-xs space-y-2.5"
            style={{
              backgroundColor: 'var(--yesson-bg-elevated)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div className="flex items-center justify-between border-b pb-1.5" style={{ borderColor: 'var(--yesson-border)' }}>
              <div className="flex items-center gap-1">
                {(['emoji', 'lucide', 'upload'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    data-testid={`icon-tab-${tab}`}
                    className={`rounded px-2 py-1 capitalize cursor-pointer ${
                      iconTab === tab ? 'bg-blue-500/15 font-semibold text-blue-600 dark:text-blue-400' : 'opacity-70 hover:opacity-100'
                    }`}
                    onClick={() => setIconTab(tab)}
                  >
                    {tab === 'lucide' ? 'Icons' : tab}
                  </button>
                ))}
              </div>
              {icon && (
                <button
                  type="button"
                  data-testid="icon-remove-btn"
                  className="flex items-center gap-1 rounded px-1.5 py-0.5 text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
                  onClick={() => {
                    onChangeIcon(null);
                    setIconPickerOpen(false);
                  }}
                >
                  <Trash2 size={12} />
                  Remove
                </button>
              )}
            </div>

            {iconTab === 'emoji' && (
              <div className="grid grid-cols-10 gap-1 max-h-44 overflow-y-auto">
                {OPEN_EMOJI_SET.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    data-testid={`icon-emoji-${emoji}`}
                    className="flex h-7 w-7 items-center justify-center rounded text-base hover:bg-neutral-500/15 cursor-pointer"
                    onClick={() => {
                      onChangeIcon({ type: 'emoji', value: emoji });
                      setIconPickerOpen(false);
                    }}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}

            {iconTab === 'lucide' && (
              <div className="space-y-2">
                <div className="relative">
                  <Search size={12} className="absolute left-2 top-2 opacity-50" />
                  <input
                    type="text"
                    data-testid="icon-lucide-filter-input"
                    value={iconQuery}
                    onChange={(e) => setIconQuery(e.target.value)}
                    placeholder="Filter Lucide icons…"
                    className="w-full rounded border bg-transparent py-1 pl-7 pr-2 text-xs outline-none focus:border-blue-500"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  />
                </div>
                <div className="flex items-center gap-1">
                  {LUCIDE_ICON_COLORS.map((c) => (
                    <button
                      key={c.name}
                      type="button"
                      title={c.name}
                      className={`h-4 w-4 rounded-full border cursor-pointer ${
                        lucideColor === c.hex ? 'ring-2 ring-blue-500' : ''
                      }`}
                      style={{
                        backgroundColor: c.hex ?? 'var(--yesson-text)',
                        borderColor: 'var(--yesson-border)',
                      }}
                      onClick={() => setLucideColor(c.hex)}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-8 gap-1 max-h-40 overflow-y-auto">
                  {filteredLucide.map((entry) => {
                    const IconCmp = entry.Icon;
                    return (
                      <button
                        key={entry.name}
                        type="button"
                        data-testid={`icon-lucide-${entry.name}`}
                        title={entry.label}
                        className="flex h-8 w-8 items-center justify-center rounded hover:bg-neutral-500/15 cursor-pointer"
                        onClick={() => {
                          onChangeIcon({
                            type: 'lucide',
                            value: entry.name,
                            ...(lucideColor ? { color: lucideColor } : {}),
                          });
                          setIconPickerOpen(false);
                        }}
                      >
                        <IconCmp size={16} style={lucideColor ? { color: lucideColor } : undefined} />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {iconTab === 'upload' && (
              <div className="space-y-2">
                <input
                  ref={iconFileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleUploadIcon(e.target.files?.[0])}
                />
                <button
                  type="button"
                  data-testid="icon-upload-file-btn"
                  className="flex w-full items-center justify-center gap-1.5 rounded-md border py-2 hover:bg-neutral-500/10 cursor-pointer"
                  style={{ borderColor: 'var(--yesson-border)' }}
                  onClick={() => iconFileRef.current?.click()}
                >
                  <Upload size={13} />
                  Upload custom icon image
                </button>
                <div className="flex gap-1">
                  <input
                    type="url"
                    data-testid="icon-url-input"
                    value={iconUrlInput}
                    onChange={(e) => setIconUrlInput(e.target.value)}
                    placeholder="Or paste image URL…"
                    className="flex-1 rounded border bg-transparent px-2 py-1 text-xs outline-none focus:border-blue-500"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  />
                  <button
                    type="button"
                    data-testid="icon-url-submit"
                    className="rounded bg-blue-600 px-2.5 py-1 text-white hover:bg-blue-700 cursor-pointer"
                    onClick={() => {
                      if (iconUrlInput.trim()) {
                        onChangeIcon({ type: 'url', value: iconUrlInput.trim() });
                        setIconUrlInput('');
                        setIconPickerOpen(false);
                      }
                    }}
                  >
                    Set
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Cover Picker Popover (Curated Gallery + Upload + Link) */}
        {coverPickerOpen && !isLocked && (
          <div
            data-testid="cover-picker-popover"
            className="absolute right-0 top-10 z-50 w-88 rounded-xl border p-3 shadow-2xl text-xs space-y-2.5"
            style={{
              backgroundColor: 'var(--yesson-bg-elevated)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div className="flex items-center justify-between border-b pb-1.5" style={{ borderColor: 'var(--yesson-border)' }}>
              <div className="flex items-center gap-1">
                {(['gallery', 'upload', 'url'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    data-testid={`cover-tab-${tab}`}
                    className={`rounded px-2 py-1 capitalize cursor-pointer ${
                      coverTab === tab ? 'bg-blue-500/15 font-semibold text-blue-600 dark:text-blue-400' : 'opacity-70 hover:opacity-100'
                    }`}
                    onClick={() => setCoverTab(tab)}
                  >
                    {tab === 'url' ? 'Link' : tab}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="opacity-60 hover:opacity-100 cursor-pointer"
                onClick={() => setCoverPickerOpen(false)}
              >
                Close
              </button>
            </div>

            {coverTab === 'gallery' && (
              <div className="grid grid-cols-2 gap-2 max-h-56 overflow-y-auto">
                {CURATED_COVER_GALLERY.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`cover-gallery-${item.id}`}
                    className="group overflow-hidden rounded-md border text-left hover:ring-2 hover:ring-blue-500 cursor-pointer"
                    style={{ borderColor: 'var(--yesson-border)' }}
                    onClick={() => {
                      onChangeCover({ type: item.type, value: item.value, position: 50 });
                      setCoverPickerOpen(false);
                    }}
                  >
                    {item.type === 'gallery' ? (
                      <img src={item.value} alt={item.label} className="h-14 w-full object-cover" />
                    ) : (
                      <div className="h-14 w-full" style={{ background: item.value }} />
                    )}
                    <div className="px-2 py-1 text-[11px] truncate">{item.label}</div>
                  </button>
                ))}
              </div>
            )}

            {coverTab === 'upload' && (
              <div>
                <input
                  ref={coverFileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleUploadCover(e.target.files?.[0])}
                />
                <button
                  type="button"
                  data-testid="cover-upload-file-btn"
                  className="flex w-full items-center justify-center gap-1.5 rounded-md border py-2.5 hover:bg-neutral-500/10 cursor-pointer"
                  style={{ borderColor: 'var(--yesson-border)' }}
                  onClick={() => coverFileRef.current?.click()}
                >
                  <Upload size={14} />
                  Upload cover image
                </button>
              </div>
            )}

            {coverTab === 'url' && (
              <div className="flex gap-1.5">
                <input
                  type="url"
                  data-testid="cover-url-input"
                  value={coverUrlInput}
                  onChange={(e) => setCoverUrlInput(e.target.value)}
                  placeholder="https://example.com/cover.jpg"
                  className="flex-1 rounded border bg-transparent px-2 py-1.5 text-xs outline-none focus:border-blue-500"
                  style={{ borderColor: 'var(--yesson-border)' }}
                />
                <button
                  type="button"
                  data-testid="cover-url-submit"
                  className="rounded bg-blue-600 px-3 py-1.5 text-white hover:bg-blue-700 cursor-pointer"
                  onClick={() => {
                    if (coverUrlInput.trim()) {
                      onChangeCover({ type: 'url', value: coverUrlInput.trim(), position: 50 });
                      setCoverUrlInput('');
                      setCoverPickerOpen(false);
                    }
                  }}
                >
                  Apply
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
