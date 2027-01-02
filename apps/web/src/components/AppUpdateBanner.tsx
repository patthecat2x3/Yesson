import { Download, ExternalLink, RefreshCw, X } from 'lucide-react';
import {
  type AppPlatform,
  type AppReleaseUpdateInfo,
  type DesktopUpdateProgress,
  isSafeReleaseDownloadUrl,
} from '../lib/desktop-bridge';
import { useI18n } from '../lib/i18n/I18nProvider';

export interface AppUpdateBannerProps {
  platform: AppPlatform;
  canAutoUpdate: boolean;
  updateInfo: AppReleaseUpdateInfo | null;
  progress: DesktopUpdateProgress | null;
  installing: boolean;
  error: string | null;
  isMobile: boolean;
  onInstallDesktopUpdate: () => void;
  onDownloadApk: (url: string) => void;
  onDismiss: () => void;
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Subtle, dismissible in-app update banner (ADR-0016 §5).
 * - Windows / Desktop: 1-click "Update & Restart" with live progress bar.
 * - Android APK: 1-tap "Download Update APK" opening the signed GitHub Release .apk URL.
 * Strictly zero AI, subscription, or billing copy per Governance Law R1.
 */
export function AppUpdateBanner({
  platform,
  canAutoUpdate,
  updateInfo,
  progress,
  installing,
  error,
  isMobile,
  onInstallDesktopUpdate,
  onDownloadApk,
  onDismiss,
}: AppUpdateBannerProps) {
  const { t, tSource } = useI18n();
  if (!installing && !updateInfo?.updateAvailable) return null;

  const latestVersion = updateInfo?.latestVersion ?? progress?.version ?? null;
  const versionLabel = latestVersion
    ? `v${latestVersion.replace(/^v/i, '')}`
    : t('desktop.aNewVersion');
  const safeDownloadUrl =
    updateInfo?.downloadUrl && isSafeReleaseDownloadUrl(updateInfo.downloadUrl)
      ? updateInfo.downloadUrl
      : null;
  const isAndroidApk = platform === 'android' || !canAutoUpdate;
  const progressPercent =
    typeof progress?.percent === 'number' ? Math.max(0, Math.min(100, progress.percent)) : null;

  const progressText = (() => {
    if (!progress) return t('desktop.preparingUpdate');
    if (progress.stage === 'checking') return t('desktop.verifyingSignedRelease');
    if (progress.stage === 'downloading') {
      if (progress.totalBytes && progress.totalBytes > 0) {
        return t('desktop.downloadingDownloadedBytesTotalBytes', {
          downloadedBytes: formatMegabytes(progress.downloadedBytes),
          totalBytes: formatMegabytes(progress.totalBytes),
        });
      }
      return progress.downloadedBytes > 0
        ? t('desktop.downloadingDownloadedBytes', {
            downloadedBytes: formatMegabytes(progress.downloadedBytes),
          })
        : t('desktop.downloadingUpdate');
    }
    if (progress.stage === 'installing') return t('desktop.installingVerifiedUpdate');
    if (progress.stage === 'restarting') return t('desktop.restartingYesson');
    if (progress.stage === 'error')
      return progress.message ? tSource(progress.message) : t('desktop.updateFailed');
    return t('desktop.yessonIsUpToDate');
  })();

  return (
    <div
      data-testid="app-update-banner"
      role="region"
      aria-label={t('desktop.yessonAppUpdate')}
      className={`fixed z-40 flex flex-col gap-2 rounded-[10px] border px-3.5 py-2.5 text-xs shadow-lg ${
        isMobile
          ? 'left-3 right-3 bottom-[calc(64px+env(safe-area-inset-bottom,0px))]'
          : 'bottom-4 right-4 w-[360px] max-w-[calc(100vw-32px)]'
      }`}
      style={{
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'var(--yesson-border-strong)',
        color: 'var(--yesson-text)',
        boxShadow: 'var(--yesson-shadow-popover)',
      }}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <div
            className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px]"
            style={{
              backgroundColor: 'var(--yesson-accent-subtle)',
              color: 'var(--yesson-accent)',
            }}
          >
            <RefreshCw size={14} className={installing ? 'animate-spin' : undefined} />
          </div>
          <div className="min-w-0">
            <div className="truncate text-[12.5px] font-medium">
              {t('desktop.yessonVersionLabelAvailable', { versionLabel })}
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {installing
                ? progressText
                : isAndroidApk
                  ? t('desktop.downloadTheSignedAndroidApkUpdate')
                  : t('desktop.installTheVerifiedUpdateAndRestart')}
            </div>
          </div>
        </div>

        {!installing && (
          <button
            type="button"
            data-testid="app-update-dismiss-btn"
            aria-label={t('desktop.dismissUpdateNotification')}
            onClick={onDismiss}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <X size={13} />
          </button>
        )}
      </div>

      {installing && (
        <div className="space-y-1">
          <div
            role="progressbar"
            aria-label={t('settings.updateDownloadProgress')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPercent ?? 0}
            className="h-1.5 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
          >
            <div
              className="h-full rounded-full"
              style={{
                width: `${progressPercent ?? 25}%`,
                backgroundColor: 'var(--yesson-accent-bg)',
              }}
            />
          </div>
          {progressPercent !== null && (
            <div
              className="flex items-center justify-between text-[10.5px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <span>{progressText}</span>
              <span>{progressPercent}%</span>
            </div>
          )}
        </div>
      )}

      {error && !installing && (
        <div
          data-testid="app-update-error"
          className="rounded-[6px] border px-2 py-1 text-[11px]"
          style={{
            borderColor: 'var(--yesson-status-critical-border)',
            backgroundColor: 'var(--yesson-status-critical-bg)',
            color: 'var(--yesson-status-critical-fg)',
          }}
        >
          {tSource(error)}
        </div>
      )}

      {!installing && (
        <div className="flex items-center justify-end gap-1.5 pt-0.5">
          {!isAndroidApk ? (
            <button
              type="button"
              data-testid="app-update-install-btn"
              onClick={onInstallDesktopUpdate}
              className="inline-flex h-7 items-center gap-1.5 rounded-[6px] px-2.5 text-xs font-medium hover:brightness-95 cursor-pointer"
              style={{
                backgroundColor: 'var(--yesson-accent-bg)',
                color: 'var(--yesson-accent-fg)',
              }}
            >
              <Download size={12} />
              <span>{t('desktop.updateAndRestart')}</span>
            </button>
          ) : (
            safeDownloadUrl && (
              <button
                type="button"
                data-testid="app-update-download-apk-btn"
                onClick={() => onDownloadApk(safeDownloadUrl)}
                className="inline-flex h-7 items-center gap-1.5 rounded-[6px] px-2.5 text-xs font-medium hover:brightness-95 cursor-pointer"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                <ExternalLink size={12} />
                <span>{t('desktop.downloadUpdateApk')}</span>
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}
