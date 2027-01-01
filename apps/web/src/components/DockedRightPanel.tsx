import { IconButton, pushEscapeHandler, Tooltip } from '@yesson/ui';
import { ChevronsRight } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n/I18nProvider';
import {
  RIGHT_PANEL_WIDTH_DEFAULT,
  RIGHT_PANEL_WIDTH_MAX,
  RIGHT_PANEL_WIDTH_MIN,
} from '../hooks/useUserPreferences';
import { PageHeaderActions, type PageHeaderActionsProps } from './PageHeaderActions';

export interface DockedRightPanelProps {
  width: number;
  onResizeWidth: (nextWidth: number) => void;
  layoutMode: 'docked' | 'overlay';
  onClose: () => void;
  ariaLabel: string;
  headerActionsProps?: Omit<PageHeaderActionsProps, 'inRightPanel'> | undefined;
  children: ReactNode;
}

/**
 * 1:1 Notion Desktop Docked Right Panel:
 * - Same `#191919` (`var(--yesson-bg)`) surface as the main canvas with ZERO drop shadow when docked
 * - Unbroken `1px` resizable left border reaching directly up to the `38px` window tab bar
 * - Double-click left border resets width cleanly to `360px`
 * - Integrated `44px` top header (`>>` collapse on left, transferred `[lock] Share ☆ ...` on right)
 */
export function DockedRightPanel({
  width,
  onResizeWidth,
  layoutMode,
  onClose,
  ariaLabel,
  headerActionsProps,
  children,
}: DockedRightPanelProps) {
  const { t } = useI18n();
  const [resizing, setResizing] = useState(false);
  const escapeId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    return pushEscapeHandler(`docked-right-panel-${escapeId}`, () => onCloseRef.current(), {
      modal: false,
    });
  }, [escapeId]);

  const handleStartResize = (e: React.PointerEvent<HTMLDivElement>) => {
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
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const isOverlay = layoutMode === 'overlay';

  return (
    <aside
      data-testid="docked-right-panel"
      data-panel-layout={layoutMode}
      aria-label={ariaLabel}
      className={
        isOverlay
          ? 'yesson-animate-drawer-right-in fixed right-0 top-[var(--yesson-tabbar-height)] bottom-0 z-[var(--yesson-z-drawer,40)] flex w-[min(360px,100vw)] max-w-full flex-col border-l shadow-xl'
          : 'relative flex h-full shrink-0 flex-col border-l'
      }
      style={{
        width: isOverlay ? undefined : `${width}px`,
        backgroundColor: 'var(--yesson-bg)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
        boxShadow: isOverlay ? undefined : 'none',
      }}
    >
      {/* Left-edge 1px Resizable Drag Handle (double-click resets to 360px) */}
      {!isOverlay && (
        <div
          data-testid="right-panel-resize-handle"
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={t('nav.resizeRightPanel')}
          aria-valuemin={RIGHT_PANEL_WIDTH_MIN}
          aria-valuemax={RIGHT_PANEL_WIDTH_MAX}
          aria-valuenow={Math.round(width)}
          onPointerDown={handleStartResize}
          onDoubleClick={() => onResizeWidth(RIGHT_PANEL_WIDTH_DEFAULT)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') {
              e.preventDefault();
              onResizeWidth(width + 16);
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              onResizeWidth(width - 16);
            }
          }}
          className="absolute -left-1.5 top-0 bottom-0 z-30 w-3 cursor-col-resize transition-colors"
          style={{
            backgroundColor: resizing ? 'var(--yesson-accent-subtle)' : 'transparent',
          }}
        />
      )}

      {/* Integrated 44px Top Header: >> collapse on left, transferred Share / Star / ... on right */}
      <div
        data-testid="right-panel-header"
        className="flex h-[var(--yesson-topbar-height)] shrink-0 items-center justify-between gap-2 px-2.5 select-none"
        style={{ backgroundColor: 'var(--yesson-bg)' }}
      >
        <Tooltip content={t('nav.closeSidePanel')} side="bottom" asChild>
          <IconButton
            data-testid="right-panel-collapse-btn"
            aria-label={t('nav.closeSidePanel')}
            onClick={onClose}
          >
            <ChevronsRight size={16} className="opacity-70" />
          </IconButton>
        </Tooltip>

        {headerActionsProps && <PageHeaderActions {...headerActionsProps} inRightPanel={true} />}
      </div>

      {/* Seamless Body Slot */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
    </aside>
  );
}
