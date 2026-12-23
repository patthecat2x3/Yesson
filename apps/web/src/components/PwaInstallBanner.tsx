import { Download, Share, X } from 'lucide-react';

export interface PwaInstallBannerProps {
  canPromptInstall: boolean;
  isIosInstallHint: boolean;
  isMobile: boolean;
  onInstall: () => void;
  onDismiss: () => void;
}

/**
 * Calm, dismissible PWA install prompt banner.
 * Appears strictly when the browser fires `beforeinstallprompt` (or on iOS Safari non-standalone).
 * Positioned above the mobile bottom quick-nav bar on narrow viewports.
 */
export function PwaInstallBanner({
  canPromptInstall,
  isIosInstallHint,
  isMobile,
  onInstall,
  onDismiss,
}: PwaInstallBannerProps) {
  if (!canPromptInstall && !isIosInstallHint) return null;

  return (
    <div
      data-testid="pwa-install-banner"
      role="region"
      aria-label="Install Yesson app"
      className={`fixed z-40 flex items-center justify-between gap-3 rounded-[10px] border px-3 py-2 text-xs shadow-lg ${
        isMobile
          ? 'left-3 right-3 bottom-[calc(64px+env(safe-area-inset-bottom,0px))]'
          : 'bottom-4 right-4 max-w-[340px]'
      }`}
      style={{
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border-strong)',
        color: 'var(--yesson-text)',
        boxShadow: 'var(--yesson-shadow-popover)',
      }}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <img
          src="/yesson-icon.svg"
          alt="Yesson"
          className="h-7 w-7 shrink-0 rounded-[7px]"
        />
        <div className="min-w-0">
          <div className="truncate text-[12.5px] font-medium">Install Yesson</div>
          <div
            className="truncate text-[11px]"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {canPromptInstall ? (
              'Launch full-screen with offline access'
            ) : (
              <span className="inline-flex items-center gap-1">
                Tap <Share size={11} className="inline" /> then &ldquo;Add to Home Screen&rdquo;
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {canPromptInstall && (
          <button
            type="button"
            data-testid="pwa-install-btn"
            onClick={onInstall}
            className="inline-flex h-7 items-center gap-1 rounded-[6px] px-2.5 text-xs font-medium text-white cursor-pointer"
            style={{ backgroundColor: 'var(--yesson-accent)' }}
          >
            <Download size={12} />
            <span>Install</span>
          </button>
        )}
        <button
          type="button"
          data-testid="pwa-install-dismiss"
          aria-label="Dismiss install prompt"
          onClick={onDismiss}
          className="flex h-7 w-7 items-center justify-center rounded-[6px] yesson-hover cursor-pointer"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
