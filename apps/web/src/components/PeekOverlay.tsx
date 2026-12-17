import { IconButton, type PeekMode } from '@yesson/ui';
import { ChevronsRight, Maximize2, PanelRight, Square, X } from 'lucide-react';
import { useState } from 'react';
import type { WorkspacePageRecord } from '../types/page';
import { PageIconDisplay } from './PageIconDisplay';

export interface PeekOverlayProps {
  page: WorkspacePageRecord;
  mode: Exclude<PeekMode, 'full'>;
  width: number;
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
  onResizeWidth,
  onChangeMode,
  onClose,
  scrollContainerRef,
  children,
}: PeekOverlayProps) {
  const [resizing, setResizing] = useState(false);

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

  const isCenter = mode === 'center';

  return (
    <div
      data-testid="peek-backdrop"
      className={
        isCenter
          ? 'fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-6'
          : 'fixed inset-y-0 right-0 z-40 flex pointer-events-none'
      }
      onClick={isCenter ? onClose : undefined}
    >
      <section
        data-testid="peek-container"
        data-peek-mode={mode}
        aria-label={`${mode === 'side' ? 'Side' : 'Center'} peek: ${page.title || 'Untitled'}`}
        className={
          isCenter
            ? 'relative flex h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border pointer-events-auto'
            : 'relative flex h-full flex-col border-l pointer-events-auto'
        }
        style={{
          width: isCenter ? undefined : width,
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
            aria-orientation="vertical"
            aria-label="Resize side peek"
            onPointerDown={startResize}
            className={`absolute left-0 top-0 bottom-0 z-20 w-1.5 cursor-col-resize transition-colors ${
              resizing ? 'bg-blue-500/60' : 'hover:bg-blue-500/35'
            }`}
          />
        )}

        {/* Peek Mode Header Controls */}
        <div
          className="flex shrink-0 items-center justify-between gap-2 border-b px-3 text-xs select-none"
          style={{
            height: 'var(--yesson-topbar-height)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div className="flex items-center gap-1 min-w-0">
            <IconButton
              data-testid="peek-close-btn"
              title="Close peek (Esc)"
              aria-label="Close peek"
              onClick={onClose}
            >
              {isCenter ? <X size={15} /> : <ChevronsRight size={16} />}
            </IconButton>

            <IconButton
              data-testid="peek-expand-full"
              title="Open in full page"
              aria-label="Open in full page"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onChangeMode('full')}
            >
              <Maximize2 size={14} />
            </IconButton>

            <div className="mx-1 h-4 w-px" style={{ backgroundColor: 'var(--yesson-border)' }} />

            <IconButton
              data-testid="peek-mode-side"
              active={mode === 'side'}
              title="Side peek"
              aria-label="Side peek"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onChangeMode('side')}
            >
              <PanelRight size={14} />
            </IconButton>

            <IconButton
              data-testid="peek-mode-center"
              active={mode === 'center'}
              title="Center peek"
              aria-label="Center peek"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onChangeMode('center')}
            >
              <Square size={14} />
            </IconButton>

            <div className="ml-2 flex min-w-0 items-center gap-1.5 opacity-75">
              <PageIconDisplay icon={page.icon} size="sm" />
              <span className="truncate font-medium">{page.title || 'Untitled'}</span>
            </div>
          </div>

          <span className="text-[11px] uppercase tracking-wider opacity-45 shrink-0">
            {isCenter ? 'Center Peek' : 'Side Peek'}
          </span>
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
