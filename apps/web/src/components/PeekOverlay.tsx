import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
  IconButton,
  type PeekMode,
  Popover,
  Tooltip,
  useFocusTrap,
} from '@yesson/ui';
import {
  Check,
  ChevronsRight,
  Copy,
  Link2,
  Lock,
  Maximize2,
  MoreHorizontal,
  PanelRight,
  Share2,
  Square,
  Star,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { type ReactNode, useId, useRef, useState } from 'react';
import type { WorkspacePageRecord } from '../types/page';
import { PageIconDisplay } from './PageIconDisplay';
import { useI18n } from '../lib/i18n/I18nProvider';

export interface PeekOverlayProps {
  page: WorkspacePageRecord;
  mode: Exclude<PeekMode, 'full'>;
  width: number;
  /** `'overlay'` floats over the editor with a click-to-dismiss scrim when remaining canvas < 520px. */
  layoutMode?: 'docked' | 'overlay';
  isFavorite?: boolean;
  onToggleFavorite?: (() => void) | undefined;
  onCopyLink?: (() => void) | undefined;
  onOpenShare?: (() => void) | undefined;
  sharePopoverContent?: ReactNode;
  onToggleLock?: (() => void) | undefined;
  onDuplicatePage?: (() => void) | undefined;
  onDeletePage?: (() => void) | undefined;
  rightActions?: ReactNode;
  onResizeWidth: (width: number) => void;
  onChangeMode: (mode: PeekMode) => void;
  onClose: () => void;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
}

export function PeekOverlay({
  page,
  mode,
  width,
  layoutMode = 'overlay',
  isFavorite = false,
  onToggleFavorite,
  onCopyLink,
  onOpenShare,
  sharePopoverContent,
  onToggleLock,
  onDuplicatePage,
  onDeletePage,
  rightActions,
  onResizeWidth,
  onChangeMode,
  onClose,
  scrollContainerRef,
  children,
}: PeekOverlayProps) {
  const { t } = useI18n();
  const peekId = useId();
  const titleId = `peek-title-${peekId}`;
  const moreMenuId = `peek-more-menu-${peekId}`;
  const sharePopoverId = `peek-share-popover-${peekId}`;
  const containerRef = useRef<HTMLElement | null>(null);
  const [resizing, setResizing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const shareBtnRef = useRef<HTMLButtonElement | null>(null);

  const isCenter = mode === 'center';
  const isSideOverlay = !isCenter && layoutMode === 'overlay';

  useFocusTrap({
    active: true,
    containerRef,
    initialFocusRef: containerRef,
    trapTab: isCenter || isSideOverlay,
    autoFocus: isCenter || isSideOverlay,
    returnFocus: true,
  });

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setResizing(true);
    const startX = e.clientX;
    const startWidth = width;

    const onMove = (ev: PointerEvent) => {
      const delta = startX - ev.clientX;
      onResizeWidth(startWidth + delta);
    };
    const onUp = () => {
      setResizing(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      data-testid="peek-backdrop"
      data-panel-layout={isCenter ? 'overlay' : layoutMode}
      className={
        isCenter
          ? 'yesson-animate-fade-in fixed inset-x-0 top-[var(--yesson-tabbar-height)] bottom-0 z-[var(--yesson-z-peek,45)] flex items-center justify-center p-0 sm:p-6'
          : isSideOverlay
            ? 'yesson-animate-fade-in fixed inset-x-0 top-[var(--yesson-tabbar-height)] bottom-0 z-[var(--yesson-z-peek,45)] flex justify-end'
            : 'fixed top-[var(--yesson-tabbar-height)] bottom-0 right-0 z-[var(--yesson-z-peek,45)] flex max-w-full pointer-events-none'
      }
      style={
        isCenter
          ? { backgroundColor: 'var(--yesson-backdrop, rgba(0, 0, 0, 0.45))' }
          : isSideOverlay
            ? { backgroundColor: 'var(--yesson-backdrop-subtle, rgba(0, 0, 0, 0.25))' }
            : undefined
      }
      onClick={isCenter || isSideOverlay ? onClose : undefined}
    >
      <section
        ref={containerRef}
        tabIndex={-1}
        role="dialog"
        aria-modal={isCenter || isSideOverlay ? 'true' : undefined}
        aria-labelledby={titleId}
        data-testid="peek-container"
        data-peek-mode={mode}
        data-panel-layout={isCenter ? 'overlay' : layoutMode}
        className={
          isCenter
            ? 'relative flex h-full sm:h-[86vh] w-full max-w-4xl flex-col overflow-hidden sm:rounded-xl border pointer-events-auto outline-none'
            : 'relative flex h-full max-w-[100vw] flex-col border-l pointer-events-auto outline-none'
        }
        style={{
          width: isCenter ? undefined : `min(${width}px, 100vw)`,
          backgroundColor: 'var(--yesson-bg)',
          borderColor: 'var(--yesson-border)',
          boxShadow: 'var(--yesson-shadow-modal)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left-edge Resize Handle for Side Peek */}
        {!isCenter && (
          <div
            data-testid="peek-resize-handle"
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={t('editor.resizeSidePeek')}
            aria-valuemin={360}
            aria-valuemax={840}
            aria-valuenow={Math.round(width)}
            onPointerDown={startResize}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') {
                e.preventDefault();
                onResizeWidth(width + 24);
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                onResizeWidth(width - 24);
              }
            }}
            className={`absolute left-0 top-0 bottom-0 z-20 w-1.5 cursor-col-resize transition-colors ${
              resizing ? 'bg-[#1868b7]/60' : 'hover:bg-[#1868b7]/35'
            }`}
          />
        )}

        {/* Borderless Notion Peek Header (no top/bottom divider, no "SIDE PEEK" dev label) */}
        <div
          data-testid="peek-header"
          className="flex shrink-0 items-center justify-between gap-1.5 sm:gap-2 px-2.5 sm:px-3 text-xs select-none overflow-hidden"
          style={{
            height: 'var(--yesson-topbar-height)',
            backgroundColor: 'var(--yesson-bg)',
          }}
        >
          <div className="flex items-center gap-0.5 min-w-0">
            <Tooltip content={t('editor.closePeekEsc')} side="bottom">
              <IconButton
                data-testid="peek-close-btn"
                aria-label={t('editor.closePeek')}
                onClick={onClose}
              >
                {isCenter ? <X size={15} /> : <ChevronsRight size={16} />}
              </IconButton>
            </Tooltip>

            <Tooltip content={t('editor.openInFullPage')} side="bottom">
              <IconButton
                data-testid="peek-expand-full"
                aria-label={t('editor.openInFullPage')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onChangeMode('full')}
              >
                <Maximize2 size={14} />
              </IconButton>
            </Tooltip>

            <div className="mx-1 h-4 w-px" style={{ backgroundColor: 'var(--yesson-border)' }} />

            <Tooltip content={t('databases.sidePeek')} side="bottom">
              <IconButton
                data-testid="peek-mode-side"
                active={mode === 'side'}
                aria-pressed={mode === 'side'}
                aria-label={t('databases.sidePeek')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onChangeMode('side')}
              >
                <PanelRight size={14} />
              </IconButton>
            </Tooltip>

            <Tooltip content={t('databases.centerPeek')} side="bottom">
              <IconButton
                data-testid="peek-mode-center"
                active={mode === 'center'}
                aria-pressed={mode === 'center'}
                aria-label={t('databases.centerPeek')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onChangeMode('center')}
              >
                <Square size={14} />
              </IconButton>
            </Tooltip>

            <div className="ml-2 flex min-w-0 items-center gap-1.5">
              <PageIconDisplay icon={page.icon} size="sm" />
              <span id={titleId} className="truncate font-medium">
                {page.title || t('common.untitled')}
              </span>
            </div>
          </div>

          {/* Right Action Cluster: Share, Copy link, Star, ··· */}
          <div className="flex shrink-0 items-center gap-0.5">
            {(sharePopoverContent || onOpenShare) && (
              <>
                <button
                  ref={shareBtnRef}
                  type="button"
                  data-testid="peek-share-btn"
                  aria-label={t('common.share')}
                  aria-haspopup={sharePopoverContent ? 'dialog' : undefined}
                  aria-expanded={sharePopoverContent ? shareOpen : undefined}
                  aria-controls={sharePopoverContent && shareOpen ? sharePopoverId : undefined}
                  onClick={() => {
                    if (sharePopoverContent) {
                      setShareOpen((v) => !v);
                    } else {
                      onOpenShare?.();
                    }
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-[5px] px-1.5 sm:px-2 text-xs font-medium yesson-hover cursor-pointer"
                  style={{ color: 'var(--yesson-text)' }}
                >
                  <Share2 size={13} className="opacity-70" />
                  <span className="hidden sm:inline">{t('common.share')}</span>
                </button>
                {sharePopoverContent && shareOpen && (
                  <Popover
                    id={sharePopoverId}
                    open={true}
                    onOpenChange={setShareOpen}
                    anchorRef={shareBtnRef}
                    side="bottom"
                    align="end"
                    sideOffset={6}
                    ariaLabel={t('pageMenu.sharePage')}
                    ariaModal={true}
                    trapFocus={true}
                    autoFocus={true}
                    returnFocus={true}
                    className="p-0"
                  >
                    {sharePopoverContent}
                  </Popover>
                )}
              </>
            )}

            {onCopyLink && (
              <Tooltip content={copied ? t('editor.copied') : t('common.copyLink')} side="bottom">
                <IconButton
                  data-testid="peek-copy-link-btn"
                  aria-label={t('common.copyLink')}
                  onClick={() => {
                    onCopyLink();
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1400);
                  }}
                >
                  {copied ? (
                    <Check size={14} style={{ color: 'var(--yesson-status-ok-fg)' }} />
                  ) : (
                    <Link2 size={14} />
                  )}
                </IconButton>
              </Tooltip>
            )}

            {onToggleFavorite && (
              <Tooltip
                content={
                  isFavorite ? t('pageMenu.removeFromFavorites') : t('pageMenu.addToFavorites')
                }
                side="bottom"
              >
                <IconButton
                  data-testid="peek-favorite-btn"
                  aria-label={
                    isFavorite ? t('pageMenu.removeFromFavorites') : t('pageMenu.addToFavorites')
                  }
                  onClick={onToggleFavorite}
                >
                  <Star
                    size={14}
                    style={
                      isFavorite
                        ? {
                            color: 'var(--yesson-status-warn-dot)',
                            fill: 'var(--yesson-status-warn-dot)',
                          }
                        : undefined
                    }
                  />
                </IconButton>
              </Tooltip>
            )}

            {rightActions}

            {(onToggleLock || onDuplicatePage || onDeletePage) && (
              <>
                <Tooltip content={t('common.pageActions')} side="bottom">
                  <IconButton
                    ref={moreBtnRef}
                    data-testid="peek-more-btn"
                    aria-label={t('common.pageActions')}
                    aria-haspopup="menu"
                    aria-expanded={moreOpen}
                    aria-controls={moreOpen ? moreMenuId : undefined}
                    onClick={() => setMoreOpen((v) => !v)}
                  >
                    <MoreHorizontal size={15} />
                  </IconButton>
                </Tooltip>
                {moreOpen && (
                  <DropdownMenu
                    id={moreMenuId}
                    open={true}
                    onOpenChange={setMoreOpen}
                    anchorRef={moreBtnRef}
                    align="end"
                    data-testid="peek-more-menu"
                  >
                    {onToggleLock && (
                      <DropdownMenuItem
                        icon={page.isLocked ? <Unlock size={14} /> : <Lock size={14} />}
                        onClick={() => {
                          onToggleLock();
                          setMoreOpen(false);
                        }}
                      >
                        {page.isLocked ? t('editor.unlockPage') : t('pageMenu.lockPage')}
                      </DropdownMenuItem>
                    )}
                    {onDuplicatePage && (
                      <DropdownMenuItem
                        icon={<Copy size={14} />}
                        onClick={() => {
                          onDuplicatePage();
                          setMoreOpen(false);
                        }}
                      >
                        {t('common.duplicate')}
                      </DropdownMenuItem>
                    )}
                    {onCopyLink && (
                      <DropdownMenuItem
                        icon={<Link2 size={14} />}
                        onClick={() => {
                          onCopyLink();
                          setMoreOpen(false);
                        }}
                      >
                        {t('common.copyLink')}
                      </DropdownMenuItem>
                    )}
                    {onDeletePage && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          destructive
                          icon={<Trash2 size={14} />}
                          onClick={() => {
                            onDeletePage();
                            setMoreOpen(false);
                            onClose();
                          }}
                        >
                          {t('common.moveToTrash')}
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenu>
                )}
              </>
            )}
          </div>
        </div>

        {/* Scrollable Editor Surface (preserved across Side <-> Center transitions) */}
        <div
          ref={scrollContainerRef}
          data-testid="peek-scroll-container"
          className="flex-1 min-h-0 overflow-y-auto"
        >
          {children}
        </div>
      </section>
    </div>
  );
}
