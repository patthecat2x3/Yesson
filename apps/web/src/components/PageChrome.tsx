import { Button, Popover, Tooltip } from '@yesson/ui';
import {
  Image as ImageIcon,
  MessageSquare,
  Move,
  Search,
  Shuffle,
  Smile,
  Trash2,
  Upload,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useCustomEmojis } from '../lib/custom-emoji';
import { useI18n } from '../lib/i18n/I18nProvider';
import { translateDefault } from '../lib/i18n/translate';
import type { MessageKey } from '../lib/i18n/types';
import { useResolvedMediaUrl } from '../lib/local-blob-store';
import type { PageCover, PageIcon } from '../types/page';
import { LUCIDE_ICON_CATALOG, PageIconDisplay } from './PageIconDisplay';

function CustomWorkspaceEmojiButton({
  url,
  shortcode,
  onPick,
}: {
  url: string;
  shortcode: string;
  onPick: () => void;
}) {
  const { t } = useI18n();
  const resolved = useResolvedMediaUrl(url);
  return (
    <Tooltip content={`:${shortcode}:`} asChild>
      <button
        type="button"
        data-testid={`icon-custom-emoji-${shortcode}`}
        aria-label={t('page.selectCustomEmojiShortcode', { shortcode })}
        className="flex h-8 w-8 items-center justify-center rounded-[5px] yesson-hover cursor-pointer"
        onClick={onPick}
      >
        {resolved ? (
          <img
            src={resolved}
            alt={`:${shortcode}:`}
            className="h-5 w-5 rounded-[3px] object-contain"
          />
        ) : (
          <span className="h-4 w-4 rounded bg-current opacity-15" />
        )}
      </button>
    </Tooltip>
  );
}

interface EmojiEntry {
  char: string;
  keywords: string;
  skinToneSupported?: boolean;
}

const CALLOUT_EMOJI_ROW: readonly EmojiEntry[] = [
  { char: '💡', keywords: 'idea bulb light tip callout' },
  { char: '📌', keywords: 'pin pushpin note callout' },
  { char: '⚠️', keywords: 'warning alert caution callout' },
  { char: '✅', keywords: 'check done complete success callout' },
  { char: '🔥', keywords: 'fire hot urgent callout' },
  { char: '⚡', keywords: 'zap lightning fast energy callout' },
  { char: 'ℹ️', keywords: 'info information callout' },
  { char: '🎯', keywords: 'target goal bullseye callout' },
  { char: '📝', keywords: 'memo note write edit callout' },
  { char: '🚀', keywords: 'rocket launch ship callout' },
];

const OPEN_EMOJI_CATALOG: readonly EmojiEntry[] = [
  { char: '📄', keywords: 'page document file' },
  { char: '📝', keywords: 'memo note edit write' },
  { char: '📚', keywords: 'books library docs wiki' },
  { char: '📖', keywords: 'book open read guide' },
  { char: '📌', keywords: 'pin note' },
  { char: '📍', keywords: 'location map pin' },
  { char: '🗂️', keywords: 'dividers folders index' },
  { char: '📁', keywords: 'folder directory' },
  { char: '🏠', keywords: 'home house' },
  { char: '🏢', keywords: 'office building company' },
  { char: '🚀', keywords: 'rocket launch ship' },
  { char: '⚡', keywords: 'zap lightning fast' },
  { char: '💡', keywords: 'idea bulb light' },
  { char: '🔥', keywords: 'fire hot flame' },
  { char: '✨', keywords: 'sparkles shine' },
  { char: '🎯', keywords: 'target goal' },
  { char: '🏆', keywords: 'trophy award win' },
  { char: '🧭', keywords: 'compass explore navigate' },
  { char: '🗺️', keywords: 'world map' },
  { char: '🌍', keywords: 'globe earth world' },
  { char: '✅', keywords: 'check done complete' },
  { char: '☑️', keywords: 'checkbox ballot' },
  { char: '📋', keywords: 'clipboard checklist' },
  { char: '📊', keywords: 'chart bar analytics' },
  { char: '📈', keywords: 'chart up growth' },
  { char: '📉', keywords: 'chart down' },
  { char: '🗓️', keywords: 'calendar schedule date' },
  { char: '⏰', keywords: 'clock alarm reminder' },
  { char: '🔔', keywords: 'bell notification' },
  { char: '📬', keywords: 'inbox mail' },
  { char: '💻', keywords: 'laptop computer code dev' },
  { char: '🖥️', keywords: 'desktop monitor screen' },
  { char: '⚙️', keywords: 'gear settings config' },
  { char: '🔧', keywords: 'wrench tool fix' },
  { char: '🛠️', keywords: 'tools build hammer' },
  { char: '🧪', keywords: 'test tube lab experiment' },
  { char: '🐛', keywords: 'bug issue insect' },
  { char: '🔒', keywords: 'lock private secure' },
  { char: '🔑', keywords: 'key password access' },
  { char: '🛡️', keywords: 'shield security protect' },
  { char: '🎨', keywords: 'art design palette paint' },
  { char: '🎭', keywords: 'theater drama' },
  { char: '🎬', keywords: 'movie video film' },
  { char: '🎵', keywords: 'music audio note' },
  { char: '📸', keywords: 'camera photo' },
  { char: '💬', keywords: 'comment speech chat' },
  { char: '🤝', keywords: 'handshake deal team' },
  { char: '👥', keywords: 'people team group' },
  { char: '❤️', keywords: 'heart love' },
  { char: '⭐', keywords: 'star favorite' },
  { char: '👋', keywords: 'wave hello hand', skinToneSupported: true },
  { char: '👍', keywords: 'thumbs up like approve hand', skinToneSupported: true },
  { char: '👏', keywords: 'clap applause hand', skinToneSupported: true },
  { char: '🙌', keywords: 'celebrate hands raise', skinToneSupported: true },
  { char: '✍️', keywords: 'writing hand author', skinToneSupported: true },
  { char: '💪', keywords: 'strong muscle flex', skinToneSupported: true },
  { char: '🙋', keywords: 'person raising hand question', skinToneSupported: true },
  { char: '🧑‍💻', keywords: 'developer coder engineer', skinToneSupported: true },
  { char: '🌿', keywords: 'leaf nature plant' },
  { char: '☀️', keywords: 'sun light bright' },
];

const SKIN_TONES = [
  { id: 'default', label: 'common.default', modifier: '', preview: '✋' },
  { id: 'light', label: 'common.light', modifier: '\u{1F3FB}', preview: '✋🏻' },
  { id: 'med-light', label: 'page.mediumLight', modifier: '\u{1F3FC}', preview: '✋🏼' },
  { id: 'medium', label: 'security.level.medium', modifier: '\u{1F3FD}', preview: '✋🏽' },
  { id: 'med-dark', label: 'page.mediumDark', modifier: '\u{1F3FE}', preview: '✋🏾' },
  { id: 'dark', label: 'common.dark', modifier: '\u{1F3FF}', preview: '✋🏿' },
] as const;

function applySkinTone(entry: EmojiEntry, modifier: string): string {
  if (!modifier || !entry.skinToneSupported) return entry.char;
  const base = entry.char.replace(/\uFE0F/g, '');
  if (base.includes('\u200D')) {
    const parts = base.split('\u200D');
    return `${parts[0]}${modifier}\u200D${parts.slice(1).join('\u200D')}`;
  }
  return `${base}${modifier}`;
}

const ICON_TAB_LABELS = {
  emoji: 'settings.emoji',
  lucide: 'page.icons',
  upload: 'databases.upload',
} as const satisfies Record<string, MessageKey>;

const COVER_TAB_LABELS = {
  gallery: 'databases.gallery',
  upload: 'databases.upload',
  url: 'common.link',
} as const satisfies Record<string, MessageKey>;

const LUCIDE_ICON_COLORS = [
  { name: 'common.default', hex: undefined },
  { name: 'page.gray', hex: '#787774' },
  { name: 'page.brown', hex: '#9f6b53' },
  { name: 'page.orange', hex: '#d9730d' },
  { name: 'page.yellow', hex: '#cb912f' },
  { name: 'page.green', hex: '#448361' },
  { name: 'page.blue', hex: '#337ea9' },
  { name: 'page.purple', hex: '#9065b0' },
  { name: 'page.pink', hex: '#c14c8a' },
  { name: 'page.red', hex: '#d44c47' },
] as const;

export interface CuratedCoverItem {
  id: string;
  label: MessageKey;
  category: 'page.colorAndGradient' | 'page.patterns' | 'page.openArt';
  type: 'color' | 'gradient' | 'gallery';
  value: string;
}

/** Curated 100% open gallery (CSS solids, gradients, patterns, and open SVG data-URI art — zero proprietary assets). */
export const CURATED_COVER_GALLERY: readonly CuratedCoverItem[] = [
  {
    id: 'solid-sand',
    label: 'page.warmSand',
    category: 'page.colorAndGradient',
    type: 'color',
    value: '#e8dfd5',
  },
  {
    id: 'solid-slate',
    label: 'page.slateBlue',
    category: 'page.colorAndGradient',
    type: 'color',
    value: '#3b5998',
  },
  {
    id: 'solid-forest',
    label: 'page.forest',
    category: 'page.colorAndGradient',
    type: 'color',
    value: '#2d6a4f',
  },
  {
    id: 'solid-terracotta',
    label: 'page.terracotta',
    category: 'page.colorAndGradient',
    type: 'color',
    value: '#c85a32',
  },
  {
    id: 'grad-sunrise',
    label: 'page.sunrise',
    category: 'page.colorAndGradient',
    type: 'gradient',
    value: 'linear-gradient(135deg, #f6d365 0%, #fda085 100%)',
  },
  {
    id: 'grad-ocean',
    label: 'page.ocean',
    category: 'page.colorAndGradient',
    type: 'gradient',
    value: 'linear-gradient(135deg, #2193b0 0%, #6dd5ed 100%)',
  },
  {
    id: 'grad-aurora',
    label: 'page.aurora',
    category: 'page.colorAndGradient',
    type: 'gradient',
    value: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
  },
  {
    id: 'grad-emerald',
    label: 'page.emerald',
    category: 'page.colorAndGradient',
    type: 'gradient',
    value: 'linear-gradient(135deg, #11998e 0%, #38ef7d 100%)',
  },
  {
    id: 'art-grid',
    label: 'page.blueprintGrid',
    category: 'page.patterns',
    type: 'gallery',
    value:
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 400'%3E%3Crect width='1200' height='400' fill='%231e293b'/%3E%3Cpath d='M0 80 H1200 M0 160 H1200 M0 240 H1200 M0 320 H1200 M150 0 V400 M300 0 V400 M450 0 V400 M600 0 V400 M750 0 V400 M900 0 V400 M1050 0 V400' stroke='%2338bdf8' stroke-opacity='0.22' stroke-width='1'/%3E%3Ccircle cx='600' cy='200' r='110' fill='none' stroke='%2338bdf8' stroke-opacity='0.45' stroke-width='2'/%3E%3C/svg%3E",
  },
  {
    id: 'pattern-dots',
    label: 'page.nordicDots',
    category: 'page.patterns',
    type: 'gallery',
    value:
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 400'%3E%3Cdefs%3E%3Cpattern id='d' width='32' height='32' patternUnits='userSpaceOnUse'%3E%3Ccircle cx='16' cy='16' r='2.5' fill='%2394a3b8' fill-opacity='0.45'/%3E%3C/pattern%3E%3C/defs%3E%3Crect width='1200' height='400' fill='%23f1f5f9'/%3E%3Crect width='1200' height='400' fill='url(%23d)'/%3E%3C/svg%3E",
  },
  {
    id: 'pattern-topo',
    label: 'page.topographicLines',
    category: 'page.patterns',
    type: 'gallery',
    value:
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 400'%3E%3Crect width='1200' height='400' fill='%23252422'/%3E%3Cpath d='M-50 320 C200 220 400 380 650 260 C900 140 1050 280 1250 210' fill='none' stroke='%23eb5e28' stroke-opacity='0.35' stroke-width='2'/%3E%3Cpath d='M-50 240 C220 140 420 300 680 190 C920 80 1060 220 1250 150' fill='none' stroke='%23ccc5b9' stroke-opacity='0.25' stroke-width='1.5'/%3E%3Cpath d='M-50 160 C240 60 440 220 700 120 C940 20 1080 150 1250 90' fill='none' stroke='%23ccc5b9' stroke-opacity='0.18' stroke-width='1.5'/%3E%3C/svg%3E",
  },
  {
    id: 'art-dunes',
    label: 'page.openDunes',
    category: 'page.openArt',
    type: 'gallery',
    value:
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 400'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='0' y2='1'%3E%3Cstop offset='0' stop-color='%23f4a261'/%3E%3Cstop offset='1' stop-color='%232a9d8f'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='1200' height='400' fill='url(%23g)'/%3E%3Cpath d='M0 260 Q300 180 600 250 T1200 230 L1200 400 L0 400 Z' fill='%23264653' fill-opacity='0.45'/%3E%3Cpath d='M0 320 Q400 260 800 310 T1200 290 L1200 400 L0 400 Z' fill='%231d3557' fill-opacity='0.55'/%3E%3C/svg%3E",
  },
  {
    id: 'art-peaks',
    label: 'page.alpineDusk',
    category: 'page.openArt',
    type: 'gallery',
    value:
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 400'%3E%3Cdefs%3E%3ClinearGradient id='sky' x1='0' y1='0' x2='0' y2='1'%3E%3Cstop offset='0' stop-color='%231e1b4b'/%3E%3Cstop offset='1' stop-color='%236366f1'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='1200' height='400' fill='url(%23sky)'/%3E%3Cpolygon points='0,400 260,150 520,400' fill='%23312e81'/%3E%3Cpolygon points='340,400 660,110 980,400' fill='%231e1b4b'/%3E%3Cpolygon points='760,400 1020,170 1260,400' fill='%230f172a'/%3E%3C/svg%3E",
  },
  {
    id: 'art-waves',
    label: 'page.calmHorizon',
    category: 'page.openArt',
    type: 'gallery',
    value:
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 400'%3E%3Cdefs%3E%3ClinearGradient id='w' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0' stop-color='%230ea5e9'/%3E%3Cstop offset='1' stop-color='%2314b8a6'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='1200' height='400' fill='url(%23w)'/%3E%3Cpath d='M0 240 C300 310 600 170 900 240 C1050 275 1140 260 1200 240 L1200 400 L0 400 Z' fill='%23ffffff' fill-opacity='0.18'/%3E%3Cpath d='M0 300 C320 240 640 350 960 280 C1080 255 1150 270 1200 290 L1200 400 L0 400 Z' fill='%230f172a' fill-opacity='0.22'/%3E%3C/svg%3E",
  },
];

const COVER_CATEGORIES: ReadonlyArray<CuratedCoverItem['category']> = [
  'page.colorAndGradient',
  'page.patterns',
  'page.openArt',
];

export interface PageChromeProps {
  icon: PageIcon | null;
  cover: PageCover | null;
  isLocked: boolean;
  compact?: boolean;
  fullWidth?: boolean;
  canComment?: boolean;
  onChangeIcon: (icon: PageIcon | null) => void;
  onChangeCover: (cover: PageCover | null) => void;
  onRequestAddComment?: (() => void) | undefined;
  onUploadFile: (file: File) => Promise<{ url: string }>;
  /** Optional Wiki Verification badge / popover slot rendered directly above title. */
  verificationSlot?: React.ReactNode;
  /** Slot rendered directly inside the aligned header column (typically the Page Title). */
  children?: React.ReactNode;
}

export function PageChrome({
  icon,
  cover,
  isLocked,
  compact = false,
  fullWidth = false,
  canComment = false,
  onChangeIcon,
  onChangeCover,
  onRequestAddComment,
  onUploadFile,
  verificationSlot,
  children,
}: PageChromeProps) {
  const { t } = useI18n();
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [iconTab, setIconTab] = useState<'emoji' | 'lucide' | 'upload'>('emoji');
  const customEmojis = useCustomEmojis();
  const [emojiQuery, setEmojiQuery] = useState('');
  const [skinTone, setSkinTone] = useState<string>('');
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
  const iconAnchorRef = useRef<HTMLElement | null>(null);
  const coverAnchorRef = useRef<HTMLElement | null>(null);
  const iconFileRef = useRef<HTMLInputElement | null>(null);
  const coverFileRef = useRef<HTMLInputElement | null>(null);

  const openIconPicker = (anchor: HTMLElement | null) => {
    if (isLocked) return;
    iconAnchorRef.current = anchor;
    setCoverPickerOpen(false);
    setIconPickerOpen((prev) => !prev);
  };

  const openCoverPicker = (anchor: HTMLElement | null) => {
    if (isLocked) return;
    coverAnchorRef.current = anchor;
    setIconPickerOpen(false);
    setCoverPickerOpen((prev) => !prev);
  };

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

  const filteredEmojis = useMemo(() => {
    const q = emojiQuery.trim().toLowerCase();
    if (!q) return OPEN_EMOJI_CATALOG;
    return OPEN_EMOJI_CATALOG.filter(
      (entry) => entry.keywords.includes(q) || entry.char.includes(q),
    );
  }, [emojiQuery]);

  const filteredLucide = useMemo(() => {
    const q = iconQuery.trim().toLowerCase();
    return LUCIDE_ICON_CATALOG.filter(
      (entry) =>
        !q ||
        entry.name.includes(q) ||
        translateDefault(entry.label).toLowerCase().includes(q) ||
        t(entry.label).toLowerCase().includes(q),
    );
  }, [iconQuery, t]);

  const handleRandomIcon = () => {
    const pick = OPEN_EMOJI_CATALOG[Math.floor(Math.random() * OPEN_EMOJI_CATALOG.length)];
    if (pick) {
      onChangeIcon({ type: 'emoji', value: applySkinTone(pick, skinTone) });
      setIconPickerOpen(false);
    }
  };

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
  const resolvedCoverUrl = useResolvedMediaUrl(cover?.type === 'url' ? cover.value : '');

  const columnClass = compact
    ? 'mx-auto w-full max-w-full px-4 sm:px-12'
    : fullWidth
      ? 'mx-auto w-full max-w-full px-4 sm:px-12 lg:px-20'
      : 'mx-auto w-full max-w-[812px] px-4 sm:px-12 md:px-[52px]';

  return (
    <div data-testid="page-chrome" className="w-full">
      {/* Full-Bleed Edge-to-Edge Cover Banner directly below TopBar */}
      {cover && (
        <div
          ref={coverBoxRef}
          data-testid="page-cover-banner"
          data-cover-position={effectivePosition}
          onPointerDown={handleCoverPointerDown}
          className={`group relative w-full overflow-hidden select-none ${
            compact ? 'h-[160px]' : 'h-[217px] md:h-[260px]'
          } ${repositioning ? 'cursor-ns-resize ring-2 ring-inset ring-[#2383e2]' : ''}`}
        >
          {cover.type === 'url' || cover.type === 'gallery' ? (
            <img
              src={cover.type === 'url' ? resolvedCoverUrl || cover.value : cover.value}
              alt={t('databases.pageCover')}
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
            <div
              className="absolute inset-x-0 bottom-3 z-20 flex items-center justify-center gap-2 text-xs"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <span className="rounded-[6px] bg-black/70 px-2.5 py-1 text-white backdrop-blur-xs">
                {t('page.dragImageToRepositionEffectivePosition', { effectivePosition })}
              </span>
              <Button
                variant="primary"
                size="xs"
                data-testid="cover-reposition-save"
                onClick={(e) => {
                  e.stopPropagation();
                  onChangeCover({ ...cover, position: draftPos });
                  setRepositioning(false);
                }}
              >
                {t('page.savePosition')}
              </Button>
              <button
                type="button"
                data-testid="cover-reposition-cancel"
                className="rounded-[5px] bg-black/70 px-2.5 py-1 text-white hover:bg-black/85 cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  setRepositioning(false);
                }}
              >
                {t('common.cancel')}
              </button>
            </div>
          ) : (
            !isLocked && (
              <div
                className="absolute bottom-3 right-2 sm:right-4 flex max-w-[calc(100%-16px)] flex-wrap items-center overflow-hidden rounded-[6px] border text-[12px] shadow-md opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
                style={{
                  backgroundColor: 'var(--yesson-bg-elevated)',
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text-muted)',
                }}
              >
                <button
                  type="button"
                  data-testid="change-cover-btn"
                  className="px-2.5 py-1 yesson-hover hover:text-[var(--yesson-text)] cursor-pointer"
                  onClick={(e) => openCoverPicker(e.currentTarget)}
                >
                  {t('page.changeCover')}
                </button>
                <div className="h-3.5 w-px" style={{ backgroundColor: 'var(--yesson-border)' }} />
                <button
                  type="button"
                  data-testid="reposition-cover-btn"
                  className="flex items-center gap-1 px-2.5 py-1 yesson-hover hover:text-[var(--yesson-text)] cursor-pointer"
                  onClick={handleStartReposition}
                >
                  <Move size={11.5} />
                  {t('page.reposition')}
                </button>
                <div className="h-3.5 w-px" style={{ backgroundColor: 'var(--yesson-border)' }} />
                <button
                  type="button"
                  data-testid="remove-cover-btn"
                  className="px-2.5 py-1 yesson-hover hover:text-[#eb5757] cursor-pointer"
                  onClick={() => onChangeCover(null)}
                >
                  {t('common.remove')}
                </button>
              </div>
            )
          )}
        </div>
      )}

      {/* Centered Page Header Column: Overlapping 78x78 Icon, Hover Action Strip & Title Slot */}
      <div
        className={`group/header yesson-page-column ${columnClass} ${
          cover ? (icon ? 'pt-0' : 'pt-7') : compact ? 'pt-4' : 'pt-8'
        }`}
      >
        {/* 78x78 Icon overlapping cover bottom-left by -42px */}
        {icon && (
          <div className={cover ? '-mt-[42px] relative z-10 mb-2 w-fit' : 'mb-2 w-fit'}>
            <Tooltip
              content={isLocked ? t('page.pageIsLocked') : t('page.changeIcon')}
              side="bottom"
            >
              <button
                type="button"
                data-testid="page-icon-trigger"
                aria-label={isLocked ? t('page.pageIsLocked') : t('page.changeIcon')}
                disabled={isLocked}
                onClick={(e) => openIconPicker(e.currentTarget)}
                className="flex h-[78px] w-[78px] items-center justify-center rounded-[10px] yesson-hover cursor-pointer disabled:cursor-default transition-colors"
              >
                <PageIconDisplay icon={icon} size="xl" />
              </button>
            </Tooltip>
          </div>
        )}

        {/* Hover-only Add icon · Add cover · Add comment strip directly above title */}
        {!isLocked && (
          <div
            data-testid="page-header-actions"
            className="mb-1 flex h-6 items-center gap-1 text-[13px] opacity-0 group-hover/header:opacity-100 focus-within:opacity-100 transition-opacity"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {!icon && (
              <button
                type="button"
                data-testid="add-icon-btn"
                className="inline-flex h-6 items-center gap-1.5 rounded-[5px] px-1.5 yesson-hover hover:text-[var(--yesson-text)] cursor-pointer"
                onClick={(e) => openIconPicker(e.currentTarget)}
              >
                <Smile size={13.5} />
                <span>{t('page.addIcon')}</span>
              </button>
            )}
            {!cover && (
              <button
                type="button"
                data-testid="add-cover-btn"
                className="inline-flex h-6 items-center gap-1.5 rounded-[5px] px-1.5 yesson-hover hover:text-[var(--yesson-text)] cursor-pointer"
                onClick={(e) => openCoverPicker(e.currentTarget)}
              >
                <ImageIcon size={13.5} />
                <span>{t('page.addCover')}</span>
              </button>
            )}
            {canComment && onRequestAddComment && (
              <button
                type="button"
                data-testid="add-comment-btn"
                className="inline-flex h-6 items-center gap-1.5 rounded-[5px] px-1.5 yesson-hover hover:text-[var(--yesson-text)] cursor-pointer"
                onClick={onRequestAddComment}
              >
                <MessageSquare size={13.5} />
                <span>{t('page.addComment')}</span>
              </button>
            )}
          </div>
        )}

        {/* Optional Wiki Verification badge directly above title */}
        {verificationSlot}

        {/* Page Title slot */}
        {children}
      </div>

      {/* Portal: Upgraded Icon Picker Popover (Emoji + Callout row + Skin tone + Lucide 10 colors + Upload + Random + Remove) */}
      {iconPickerOpen && !isLocked && (
        <Popover
          open={true}
          onOpenChange={setIconPickerOpen}
          anchorRef={iconAnchorRef}
          side="bottom"
          align="start"
          sideOffset={6}
          data-testid="icon-picker-popover"
          ariaLabel={t('page.iconPicker')}
          className="w-[min(368px,calc(100vw-16px))] max-w-[calc(100vw-16px)] p-3 space-y-2.5"
        >
          {/* Tabs + Random + Remove */}
          <div
            className="flex items-center justify-between border-b pb-2"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="flex items-center gap-1">
              {(['emoji', 'lucide', 'upload'] as const).map((tab) => {
                const active = iconTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    data-testid={`icon-tab-${tab}`}
                    className="rounded-[5px] px-2 py-1 text-[12.5px] font-medium yesson-hover cursor-pointer"
                    style={{
                      backgroundColor: active ? 'var(--yesson-bg-active)' : undefined,
                      color: active ? 'var(--yesson-text)' : 'var(--yesson-text-muted)',
                    }}
                    onClick={() => setIconTab(tab)}
                  >
                    {t(ICON_TAB_LABELS[tab])}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-1">
              <Tooltip content={t('page.randomIcon')} side="bottom">
                <button
                  type="button"
                  data-testid="icon-random-btn"
                  className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-1 text-[11.5px] yesson-hover cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                  onClick={handleRandomIcon}
                >
                  <Shuffle size={12} />
                  <span>{t('page.random')}</span>
                </button>
              </Tooltip>
              {icon && (
                <button
                  type="button"
                  data-testid="icon-remove-btn"
                  className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-1 text-[11.5px] text-[#eb5757] hover:bg-[#eb5757]/10 cursor-pointer"
                  onClick={() => {
                    onChangeIcon(null);
                    setIconPickerOpen(false);
                  }}
                >
                  <Trash2 size={12} />
                  <span>{t('common.remove')}</span>
                </button>
              )}
            </div>
          </div>

          {/* Emoji Tab */}
          {iconTab === 'emoji' && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search size={12.5} className="absolute left-2 top-2 opacity-50" />
                  <input
                    type="text"
                    data-testid="icon-emoji-search"
                    value={emojiQuery}
                    onChange={(e) => setEmojiQuery(e.target.value)}
                    placeholder={t('page.filterEmojis')}
                    className="w-full rounded-[6px] border bg-transparent py-1.5 pl-7 pr-2 text-xs outline-none focus:border-[#2383e2]"
                    style={{ borderColor: 'var(--yesson-border-strong, var(--yesson-border))' }}
                  />
                </div>
                <div className="flex items-center gap-0.5" title={t('page.skinTone')}>
                  {SKIN_TONES.map((tone) => (
                    <Tooltip key={tone.id} content={t(tone.label)} side="bottom">
                      <button
                        type="button"
                        data-testid={`icon-skin-tone-${tone.id}`}
                        aria-label={t(tone.label)}
                        className={`flex h-6 w-6 items-center justify-center rounded text-xs yesson-hover cursor-pointer ${
                          skinTone === tone.modifier ? 'ring-1 ring-[#2383e2] bg-[#2383e2]/15' : ''
                        }`}
                        onClick={() => setSkinTone(tone.modifier)}
                      >
                        {tone.preview}
                      </button>
                    </Tooltip>
                  ))}
                </div>
              </div>

              {customEmojis.length > 0 &&
                (() => {
                  const q = emojiQuery.trim().toLowerCase();
                  const matched = customEmojis.filter(
                    (e) => !q || e.shortcode.toLowerCase().includes(q),
                  );
                  if (matched.length === 0) return null;
                  return (
                    <div className="space-y-1">
                      <div
                        className="text-[11px] font-medium"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        {t('common.custom')}
                      </div>
                      <div className="grid grid-cols-8 sm:grid-cols-10 gap-0.5">
                        {matched.map((item) => (
                          <CustomWorkspaceEmojiButton
                            key={item.id}
                            url={item.url}
                            shortcode={item.shortcode}
                            onPick={() => {
                              onChangeIcon({ type: 'url', value: item.url });
                              setIconPickerOpen(false);
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })()}

              {!emojiQuery.trim() && (
                <div className="space-y-1">
                  <div
                    className="text-[11px] font-medium"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {t('common.callout')}
                  </div>
                  <div className="grid grid-cols-8 sm:grid-cols-10 gap-0.5">
                    {CALLOUT_EMOJI_ROW.map((entry) => (
                      <button
                        key={`callout-${entry.char}`}
                        type="button"
                        className="flex h-8 w-8 items-center justify-center rounded-[5px] text-lg yesson-hover cursor-pointer"
                        onClick={() => {
                          onChangeIcon({ type: 'emoji', value: entry.char });
                          setIconPickerOpen(false);
                        }}
                      >
                        {entry.char}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <div
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {emojiQuery.trim() ? t('page.results') : t('page.allEmojis')}
                </div>
                <div className="grid grid-cols-8 sm:grid-cols-10 gap-0.5 max-h-44 overflow-y-auto">
                  {filteredEmojis.map((entry) => {
                    const char = applySkinTone(entry, skinTone);
                    return (
                      <button
                        key={entry.char}
                        type="button"
                        data-testid={`icon-emoji-${entry.char}`}
                        className="flex h-8 w-8 items-center justify-center rounded-[5px] text-lg yesson-hover cursor-pointer"
                        onClick={() => {
                          onChangeIcon({ type: 'emoji', value: char });
                          setIconPickerOpen(false);
                        }}
                      >
                        {char}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Lucide Icons Tab */}
          {iconTab === 'lucide' && (
            <div className="space-y-2.5">
              <div className="relative">
                <Search size={12.5} className="absolute left-2 top-2 opacity-50" />
                <input
                  type="text"
                  data-testid="icon-lucide-filter-input"
                  value={iconQuery}
                  onChange={(e) => setIconQuery(e.target.value)}
                  placeholder={t('page.filterIcons')}
                  className="w-full rounded-[6px] border bg-transparent py-1.5 pl-7 pr-2 text-xs outline-none focus:border-[#2383e2]"
                  style={{ borderColor: 'var(--yesson-border-strong, var(--yesson-border))' }}
                />
              </div>
              <div className="flex items-center gap-1.5">
                {LUCIDE_ICON_COLORS.map((c) => (
                  <Tooltip key={c.name} content={t(c.name)} side="bottom">
                    <button
                      type="button"
                      aria-label={t(c.name)}
                      className={`h-4 w-4 rounded-full border cursor-pointer transition-transform hover:scale-110 ${
                        lucideColor === c.hex ? 'ring-2 ring-[#2383e2] ring-offset-1' : ''
                      }`}
                      style={{
                        backgroundColor: c.hex ?? 'var(--yesson-text)',
                        borderColor: 'var(--yesson-border)',
                      }}
                      onClick={() => setLucideColor(c.hex)}
                    />
                  </Tooltip>
                ))}
              </div>
              <div className="grid grid-cols-9 gap-1 max-h-44 overflow-y-auto">
                {filteredLucide.map((entry) => {
                  const IconCmp = entry.Icon;
                  return (
                    <Tooltip key={entry.name} content={t(entry.label)} side="bottom">
                      <button
                        type="button"
                        data-testid={`icon-lucide-${entry.name}`}
                        aria-label={t(entry.label)}
                        className="flex h-8 w-8 items-center justify-center rounded-[5px] yesson-hover cursor-pointer"
                        onClick={() => {
                          onChangeIcon({
                            type: 'lucide',
                            value: entry.name,
                            ...(lucideColor ? { color: lucideColor } : {}),
                          });
                          setIconPickerOpen(false);
                        }}
                      >
                        <IconCmp
                          size={17}
                          style={lucideColor ? { color: lucideColor } : undefined}
                        />
                      </button>
                    </Tooltip>
                  );
                })}
              </div>
            </div>
          )}

          {/* Upload Tab */}
          {iconTab === 'upload' && (
            <div className="space-y-2.5">
              <input
                ref={iconFileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleUploadIcon(e.target.files?.[0])}
              />
              <Button
                variant="secondary"
                size="sm"
                className="w-full"
                data-testid="icon-upload-file-btn"
                onClick={() => iconFileRef.current?.click()}
              >
                <Upload size={13} />
                {t('page.uploadAnImage')}
              </Button>
              <div className="flex gap-1.5">
                <input
                  type="url"
                  data-testid="icon-url-input"
                  value={iconUrlInput}
                  onChange={(e) => setIconUrlInput(e.target.value)}
                  placeholder={t('page.pasteLinkToAnImage')}
                  className="flex-1 rounded-[6px] border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-[#2383e2]"
                  style={{ borderColor: 'var(--yesson-border-strong, var(--yesson-border))' }}
                />
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="icon-url-submit"
                  onClick={() => {
                    if (iconUrlInput.trim()) {
                      onChangeIcon({ type: 'url', value: iconUrlInput.trim() });
                      setIconUrlInput('');
                      setIconPickerOpen(false);
                    }
                  }}
                >
                  {t('page.submit')}
                </Button>
              </div>
            </div>
          )}
        </Popover>
      )}

      {/* Portal: Upgraded Cover Picker Popover (Categorized Gallery + Upload + Link + Remove) */}
      {coverPickerOpen && !isLocked && (
        <Popover
          open={true}
          onOpenChange={setCoverPickerOpen}
          anchorRef={coverAnchorRef}
          side="bottom"
          align="end"
          sideOffset={6}
          data-testid="cover-picker-popover"
          ariaLabel={t('page.coverPicker')}
          className="w-[min(460px,calc(100vw-16px))] max-w-[calc(100vw-16px)] p-3 space-y-2.5"
        >
          <div
            className="flex items-center justify-between border-b pb-2"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="flex items-center gap-1">
              {(['gallery', 'upload', 'url'] as const).map((tab) => {
                const active = coverTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    data-testid={`cover-tab-${tab}`}
                    className="rounded-[5px] px-2 py-1 text-[12.5px] font-medium yesson-hover cursor-pointer"
                    style={{
                      backgroundColor: active ? 'var(--yesson-bg-active)' : undefined,
                      color: active ? 'var(--yesson-text)' : 'var(--yesson-text-muted)',
                    }}
                    onClick={() => setCoverTab(tab)}
                  >
                    {t(COVER_TAB_LABELS[tab])}
                  </button>
                );
              })}
            </div>
            {cover && (
              <button
                type="button"
                data-testid="cover-picker-remove-btn"
                className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-1 text-[11.5px] text-[#eb5757] hover:bg-[#eb5757]/10 cursor-pointer"
                onClick={() => {
                  onChangeCover(null);
                  setCoverPickerOpen(false);
                }}
              >
                <Trash2 size={12} />
                <span>{t('common.remove')}</span>
              </button>
            )}
          </div>

          {coverTab === 'gallery' && (
            <div className="max-h-72 overflow-y-auto space-y-3 pr-0.5">
              {COVER_CATEGORIES.map((category) => {
                const items = CURATED_COVER_GALLERY.filter((item) => item.category === category);
                return (
                  <div key={category} className="space-y-1.5">
                    <div
                      className="text-[11px] font-medium"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {category}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {items.map((item) => (
                        <Tooltip
                          key={item.id}
                          content={t(item.label)}
                          side="bottom"
                          className="w-full"
                        >
                          <button
                            type="button"
                            data-testid={`cover-gallery-${item.id}`}
                            aria-label={t(item.label)}
                            className="group w-full overflow-hidden rounded-[6px] border text-left transition-[box-shadow,border-color,transform] hover:ring-2 hover:ring-[#2383e2] cursor-pointer"
                            style={{ borderColor: 'var(--yesson-border)' }}
                            onClick={() => {
                              onChangeCover({ type: item.type, value: item.value, position: 50 });
                              setCoverPickerOpen(false);
                            }}
                          >
                            {item.type === 'gallery' ? (
                              <img
                                src={item.value}
                                alt={t(item.label)}
                                className="h-14 w-full object-cover"
                              />
                            ) : (
                              <div className="h-14 w-full" style={{ background: item.value }} />
                            )}
                          </button>
                        </Tooltip>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {coverTab === 'upload' && (
            <div className="py-2">
              <input
                ref={coverFileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleUploadCover(e.target.files?.[0])}
              />
              <Button
                variant="secondary"
                size="md"
                className="w-full"
                data-testid="cover-upload-file-btn"
                onClick={() => coverFileRef.current?.click()}
              >
                <Upload size={14} />
                {t('page.uploadCoverImage')}
              </Button>
            </div>
          )}

          {coverTab === 'url' && (
            <div className="flex gap-1.5 py-1">
              <input
                type="url"
                data-testid="cover-url-input"
                value={coverUrlInput}
                onChange={(e) => setCoverUrlInput(e.target.value)}
                placeholder={t('page.pasteAnImageLink')}
                className="flex-1 rounded-[6px] border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-[#2383e2]"
                style={{ borderColor: 'var(--yesson-border-strong, var(--yesson-border))' }}
              />
              <Button
                variant="primary"
                size="sm"
                data-testid="cover-url-submit"
                onClick={() => {
                  if (coverUrlInput.trim()) {
                    onChangeCover({ type: 'url', value: coverUrlInput.trim(), position: 50 });
                    setCoverUrlInput('');
                    setCoverPickerOpen(false);
                  }
                }}
              >
                {t('page.submit')}
              </Button>
            </div>
          )}
        </Popover>
      )}
    </div>
  );
}
