import { createUuidV7 } from '@yesson/contracts';
import { Button, Tooltip } from '@yesson/ui';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  HardDrive,
  HelpCircle,
  Loader2,
  Moon,
  QrCode,
  RefreshCw,
  Server,
  ServerCog,
  Sun,
  WifiOff,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import {
  type DesktopConfig,
  type ServerProbeResult,
  desktopTestServer,
} from '../lib/desktop-bridge';
import { useI18n } from '../lib/i18n/I18nProvider';
import { translate } from '../lib/i18n/translate';
import { DEFAULT_LOCALE, type Translate } from '../lib/i18n/types';
import {
  type ServerProfile,
  formatServerDisplayLabel,
  loadLocalServerProfiles,
  normalizeServerUrl,
  normalizeWsUrl,
  saveLocalServerProfiles,
} from '../lib/server-config';

export interface StartupModePickerProps {
  resolvedTheme: 'light' | 'dark';
  onToggleTheme: () => void;
  isNativeApp: boolean;
  desktopConfig: DesktopConfig;
  unreachableServerUrl?: string | null | undefined;
  onConnectServer: (url: string, wsUrl?: string | null) => Promise<void>;
  onSaveDesktopConfig?: ((nextConfig: DesktopConfig) => Promise<void>) | undefined;
  onOpenHostingPortal: () => void;
  onContinueLocalOnly: () => Promise<void> | void;
}

/**
 * Extracts a normalized HTTP(S) server URL (and optional WS URL) from a pasted string or QR payload.
 * Supports plain URLs (`https://notes.example.com`) and JSON QR payloads (`{"url":"...","wsUrl":"..."}`).
 */
const translateDefault: Translate = (key, params) => translate(DEFAULT_LOCALE, key, params);

export function parseServerConnectPayload(
  raw: string,
  t: Translate = translateDefault,
): {
  url: string;
  wsUrl: string | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(t('startup.enterYourSelfHostedYessonServer'));
  }
  if (trimmed.startsWith('{')) {
    let parsed: { url?: unknown; serverUrl?: unknown; wsUrl?: unknown };
    try {
      parsed = JSON.parse(trimmed) as { url?: unknown; serverUrl?: unknown; wsUrl?: unknown };
    } catch {
      throw new Error(t('startup.qrPayloadIsNotValidJson'));
    }
    const candidateUrl =
      typeof parsed.url === 'string'
        ? parsed.url
        : typeof parsed.serverUrl === 'string'
          ? parsed.serverUrl
          : '';
    const candidateWs = typeof parsed.wsUrl === 'string' ? parsed.wsUrl : null;
    return {
      url: normalizeServerUrl(candidateUrl),
      wsUrl: normalizeWsUrl(candidateWs),
    };
  }
  return {
    url: normalizeServerUrl(trimmed),
    wsUrl: null,
  };
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>;
}

function getBarcodeDetectorCtor():
  (new (opts?: { formats?: string[] }) => BarcodeDetectorLike) | null {
  if (typeof window === 'undefined') return null;
  const ctor = (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
  return typeof ctor === 'function'
    ? (ctor as new (opts?: { formats?: string[] }) => BarcodeDetectorLike)
    : null;
}

export function StartupModePicker({
  resolvedTheme,
  onToggleTheme,
  isNativeApp,
  desktopConfig,
  unreachableServerUrl = null,
  onConnectServer,
  onSaveDesktopConfig,
  onOpenHostingPortal,
  onContinueLocalOnly,
}: StartupModePickerProps) {
  const { t } = useI18n();
  const idPrefix = useId();
  const urlInputId = `${idPrefix}-server-url`;
  const [urlInput, setUrlInput] = useState(
    () => unreachableServerUrl ?? desktopConfig.activeServerUrl ?? '',
  );
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<ServerProbeResult | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const savedProfiles: readonly ServerProfile[] =
    desktopConfig.profiles.length > 0 ? desktopConfig.profiles : loadLocalServerProfiles();

  useEffect(() => {
    if (!qrOpen) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timerId: number | null = null;

    const DetectorCtor = getBarcodeDetectorCtor();
    const canUseCamera =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      Boolean(DetectorCtor);

    if (!canUseCamera || !DetectorCtor) {
      setQrError(t('startup.cameraQrScanningIsUnavailableHere'));
      return;
    }

    setQrError(null);
    const detector = new DetectorCtor({ formats: ['qr_code'] });

    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        const scanTick = async () => {
          if (cancelled || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            const rawValue = codes.find(
              (c) => typeof c.rawValue === 'string' && c.rawValue.trim(),
            )?.rawValue;
            if (rawValue) {
              const parsed = parseServerConnectPayload(rawValue, t);
              setUrlInput(parsed.url);
              setQrOpen(false);
              setError(null);
              return;
            }
          } catch {
            // Keep scanning on transient decode errors
          }
          if (!cancelled) {
            timerId = window.setTimeout(() => void scanTick(), 300);
          }
        };
        timerId = window.setTimeout(() => void scanTick(), 300);
      } catch {
        if (!cancelled) {
          setQrError(t('startup.couldNotAccessCameraAllowPermission'));
        }
      }
    })();

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
      }
    };
  }, [qrOpen, t]);

  const persistProfileAndConnect = async (normalizedUrl: string, normalizedWs: string | null) => {
    const parsedHost = new URL(normalizedUrl).host;
    const now = new Date().toISOString();
    const existing = savedProfiles.find((p) => p.url === normalizedUrl);
    const nextProfiles: ServerProfile[] = existing
      ? savedProfiles.map((p) =>
          p.url === normalizedUrl
            ? { ...p, wsUrl: normalizedWs ?? p.wsUrl ?? null, lastConnectedAt: now }
            : p,
        )
      : [
          {
            id: createUuidV7(),
            name: parsedHost,
            url: normalizedUrl,
            wsUrl: normalizedWs,
            lastConnectedAt: now,
          },
          ...savedProfiles,
        ];

    saveLocalServerProfiles(nextProfiles);

    if (isNativeApp && onSaveDesktopConfig) {
      await onSaveDesktopConfig({
        ...desktopConfig,
        activeServerUrl: normalizedUrl,
        activeWsUrl: normalizedWs,
        profiles: nextProfiles,
        onboardingCompleted: true,
      });
    } else {
      await onConnectServer(normalizedUrl, normalizedWs);
    }
  };

  const handleTestConnection = async () => {
    setError(null);
    setProbe(null);
    let parsed: { url: string; wsUrl: string | null };
    try {
      parsed = parseServerConnectPayload(urlInput, t);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('startup.enterAValidServerUrl'));
      return;
    }
    setUrlInput(parsed.url);
    setProbing(true);
    try {
      const result = await desktopTestServer(parsed.url);
      setProbe(result);
    } finally {
      setProbing(false);
    }
  };

  const handleConnectSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    let parsed: { url: string; wsUrl: string | null };
    try {
      parsed = parseServerConnectPayload(urlInput, t);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('startup.enterAValidServerUrl'));
      return;
    }

    setConnecting(true);
    try {
      const result = await desktopTestServer(parsed.url);
      setProbe(result);
      if (!result.ok) {
        setError(result.error ?? t('startup.couldNotReachUrl', { url: parsed.url }));
        return;
      }
      await persistProfileAndConnect(result.normalizedUrl, parsed.wsUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('startup.failedToConnectToServer'));
    } finally {
      setConnecting(false);
    }
  };

  const handleRetryUnreachable = async () => {
    if (!unreachableServerUrl) return;
    setError(null);
    setConnecting(true);
    try {
      const result = await desktopTestServer(unreachableServerUrl);
      setProbe(result);
      if (!result.ok) {
        setError(
          result.error ??
            t('startup.stillUnableToReachUnreachableServerUrl', { unreachableServerUrl }),
        );
        return;
      }
      await persistProfileAndConnect(result.normalizedUrl, desktopConfig.activeWsUrl);
    } finally {
      setConnecting(false);
    }
  };

  const handleLocalOnlyClick = async () => {
    setError(null);
    setConnecting(true);
    try {
      if (isNativeApp && onSaveDesktopConfig) {
        await onSaveDesktopConfig({
          ...desktopConfig,
          activeServerUrl: null,
          activeWsUrl: null,
          onboardingCompleted: true,
        });
      }
      await onContinueLocalOnly();
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div
      data-testid="startup-mode-picker"
      data-theme={resolvedTheme}
      className="flex min-h-screen w-screen flex-col overflow-y-auto"
      style={{
        backgroundColor: 'var(--yesson-bg)',
        color: 'var(--yesson-text)',
      }}
    >
      {/* Calm Borderless Header */}
      <header className="flex h-12 shrink-0 items-center justify-between px-6">
        <div className="flex items-center gap-2 text-[14px] font-semibold tracking-tight">
          <span
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[12px] font-bold"
            style={{
              backgroundColor: 'var(--yesson-bg-active)',
              color: 'var(--yesson-text)',
            }}
            aria-hidden="true"
          >
            Y
          </span>
          <span>Yesson</span>
        </div>
        <Tooltip
          content={t(
            resolvedTheme === 'dark' ? 'common.switchToLightTheme' : 'common.switchToDarkTheme',
          )}
          asChild
        >
          <button
            type="button"
            data-testid="startup-theme-toggle"
            onClick={onToggleTheme}
            aria-label={t(
              resolvedTheme === 'dark' ? 'common.switchToLightTheme' : 'common.switchToDarkTheme',
            )}
            className="inline-flex h-8 items-center gap-1.5 rounded-[7px] px-2.5 text-[12.5px] opacity-75 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
          >
            {resolvedTheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            <span>{resolvedTheme === 'dark' ? t('common.light') : t('common.dark')}</span>
          </button>
        </Tooltip>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[640px] flex-1 flex-col justify-center px-6 py-10">
        {unreachableServerUrl && (
          <div
            data-testid="startup-unreachable-banner"
            role="status"
            className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border px-4 py-3 text-[12.5px]"
            style={{
              borderColor: 'var(--yesson-status-warn-border)',
              backgroundColor: 'var(--yesson-status-warn-bg)',
            }}
          >
            <div className="flex items-center gap-2.5">
              <WifiOff
                size={15}
                className="shrink-0"
                style={{ color: 'var(--yesson-status-warn-fg)' }}
                aria-hidden="true"
              />
              <div>
                <div className="font-medium">
                  {t('startup.couldNotReachUnreachableServerUrl', {
                    unreachableServerUrl: formatServerDisplayLabel(unreachableServerUrl),
                  })}
                </div>
                <div className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('startup.retryYourConnectionOrContinueLocally')}
                </div>
              </div>
            </div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              data-testid="startup-retry-btn"
              disabled={connecting}
              onClick={() => void handleRetryUnreachable()}
            >
              <RefreshCw size={13} className={connecting ? 'animate-spin' : ''} />
              {t('startup.retryConnection')}
            </Button>
          </div>
        )}

        <div className="mb-8 space-y-1.5">
          <h1 className="text-[26px] font-semibold tracking-tight leading-tight">
            {t('startup.welcomeToYesson')}
          </h1>
          <p className="text-[14px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('startup.connectASelfHostedServerTo')}
          </p>
        </div>

        <div className="space-y-6">
          {/* Primary Section: Connect to Existing Server */}
          <section
            data-testid="startup-choice-connect"
            aria-labelledby={`${idPrefix}-connect-heading`}
            className="rounded-[12px] p-5"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Server size={16} className="shrink-0 opacity-75" aria-hidden="true" />
                <h2 id={`${idPrefix}-connect-heading`} className="text-[14px] font-semibold">
                  {t('startup.connectToAServer')}
                </h2>
                <Tooltip content={t('startup.enterYourSelfHostedYessonUrl')} asChild>
                  <button
                    type="button"
                    aria-label={t('startup.aboutConnectingToAServer')}
                    className="inline-flex h-5 w-5 items-center justify-center rounded-full opacity-55 hover:opacity-100 yesson-hover cursor-pointer"
                  >
                    <HelpCircle size={13} />
                  </button>
                </Tooltip>
              </div>
              <Tooltip content={t('startup.scanAServerSetupQrCode')} asChild>
                <button
                  type="button"
                  data-testid="startup-scan-qr-btn"
                  onClick={() => {
                    setQrOpen((v) => !v);
                    setQrError(null);
                  }}
                  className="inline-flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-[12px] opacity-75 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
                >
                  <QrCode size={13.5} aria-hidden="true" />
                  <span>{t('startup.scanQr')}</span>
                </button>
              </Tooltip>
            </div>

            <form onSubmit={(e) => void handleConnectSubmit(e)} className="space-y-3">
              <label htmlFor={urlInputId} className="sr-only">
                {t('startup.selfHostedServerUrl')}
              </label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div
                  className="yesson-input-shell flex h-9 flex-1 items-center rounded-[8px] border px-3"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                  }}
                >
                  <input
                    id={urlInputId}
                    data-testid="startup-server-url-input"
                    type="text"
                    inputMode="url"
                    autoComplete="url"
                    value={urlInput}
                    onChange={(e) => {
                      setUrlInput(e.target.value);
                      setProbe(null);
                      setError(null);
                    }}
                    placeholder="https://notes.yourdomain.com"
                    className="w-full bg-transparent text-[13.5px] outline-none placeholder:opacity-45"
                    style={{ color: 'var(--yesson-text)' }}
                  />
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    data-testid="startup-test-btn"
                    disabled={probing || connecting || !urlInput.trim()}
                    onClick={() => void handleTestConnection()}
                    className="h-9"
                  >
                    {probing && <Loader2 size={13} className="animate-spin" />}
                    <span>{t('startup.test')}</span>
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    data-testid="startup-connect-btn"
                    disabled={connecting || !urlInput.trim()}
                    className="h-9"
                  >
                    {connecting ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <ArrowRight size={14} aria-hidden="true" />
                    )}
                    <span>{t('common.connect')}</span>
                  </Button>
                </div>
              </div>

              {qrOpen && (
                <div
                  data-testid="startup-qr-panel"
                  className="yesson-animate-popover-in rounded-[8px] border p-3 text-[12px]"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg)',
                  }}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-medium">{t('startup.scanServerQrCode')}</span>
                    <button
                      type="button"
                      aria-label={t('startup.closeQrScanner')}
                      onClick={() => setQrOpen(false)}
                      className="rounded p-1 opacity-70 hover:opacity-100 yesson-hover cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  </div>
                  {qrError ? (
                    <p style={{ color: 'var(--yesson-text-muted)' }}>{qrError}</p>
                  ) : (
                    <video
                      ref={videoRef}
                      muted
                      playsInline
                      className="h-44 w-full rounded-md object-cover"
                      style={{ backgroundColor: '#000000' }}
                    />
                  )}
                </div>
              )}

              {probe && (
                <div
                  data-testid="startup-probe-result"
                  role="status"
                  className="flex items-center gap-2 rounded-[8px] px-3 py-2 text-[12.5px]"
                  style={{
                    backgroundColor: probe.ok
                      ? 'rgba(22, 163, 74, 0.12)'
                      : 'var(--yesson-status-critical-bg)',
                    color: probe.ok ? undefined : 'var(--yesson-status-critical-fg)',
                  }}
                >
                  {probe.ok ? (
                    <CheckCircle2
                      size={14}
                      className="shrink-0"
                      style={{ color: 'var(--yesson-status-ok-fg)' }}
                    />
                  ) : (
                    <AlertCircle size={14} className="shrink-0" />
                  )}
                  <span>
                    {probe.ok
                      ? t('startup.reachableLatencyMsMsValue', {
                          latencyMs: probe.latencyMs,
                          value: probe.version ? ` · v${probe.version}` : '',
                        })
                      : (probe.error ?? t('startup.serverCouldNotBeReached'))}
                  </span>
                </div>
              )}

              {error && (
                <div
                  data-testid="startup-connect-error"
                  role="alert"
                  className="flex items-center gap-2 rounded-[8px] px-3 py-2 text-[12.5px]"
                  style={{
                    backgroundColor: 'var(--yesson-status-critical-bg)',
                    color: 'var(--yesson-status-critical-fg)',
                  }}
                >
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{error}</span>
                </div>
              )}
            </form>

            {savedProfiles.length > 0 && (
              <div
                className="mt-4 border-t pt-3"
                style={{ borderColor: 'var(--yesson-border-subtle)' }}
              >
                <div
                  className="mb-2 text-[11.5px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('startup.savedServers')}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {savedProfiles.map((profile) => (
                    <button
                      key={profile.id}
                      type="button"
                      disabled={connecting}
                      onClick={() =>
                        void persistProfileAndConnect(profile.url, profile.wsUrl ?? null)
                      }
                      className="inline-flex items-center gap-1.5 rounded-[7px] px-2.5 py-1.5 text-[12px] yesson-hover cursor-pointer transition-colors"
                      style={{ backgroundColor: 'var(--yesson-bg)' }}
                    >
                      <Server size={12} className="opacity-65" />
                      <span className="font-medium">{profile.name}</span>
                      <span style={{ color: 'var(--yesson-text-muted)' }}>
                        {formatServerDisplayLabel(profile.url)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Two Clean, Symmetric Secondary Options */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <section
              data-testid="startup-choice-local"
              aria-labelledby={`${idPrefix}-local-heading`}
              className="flex flex-col justify-between rounded-[12px] p-5"
              style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
            >
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <HardDrive size={16} className="shrink-0 opacity-75" aria-hidden="true" />
                    <h2 id={`${idPrefix}-local-heading`} className="text-[14px] font-semibold">
                      {t('startup.useOnThisDevice')}
                    </h2>
                  </div>
                  <Tooltip content={t('startup.storesPagesAndMediaLocallyWith')} asChild>
                    <button
                      type="button"
                      aria-label={t('startup.aboutLocalOnlyMode')}
                      className="inline-flex h-5 w-5 items-center justify-center rounded-full opacity-55 hover:opacity-100 yesson-hover cursor-pointer"
                    >
                      <HelpCircle size={13} />
                    </button>
                  </Tooltip>
                </div>
                <p
                  className="text-[12.5px] leading-relaxed"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('startup.startImmediatelyWithLocalStorageAnd')}
                </p>
              </div>
              <div className="mt-4">
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  data-testid="startup-continue-local-btn"
                  disabled={connecting}
                  onClick={() => void handleLocalOnlyClick()}
                  className="h-9 w-full justify-center"
                >
                  {t('startup.continueInLocalOnlyMode')}
                </Button>
              </div>
            </section>

            <section
              data-testid="startup-choice-setup"
              aria-labelledby={`${idPrefix}-setup-heading`}
              className="flex flex-col justify-between rounded-[12px] p-5"
              style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
            >
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ServerCog size={16} className="shrink-0 opacity-75" aria-hidden="true" />
                    <h2 id={`${idPrefix}-setup-heading`} className="text-[14px] font-semibold">
                      {t('startup.setUpSelfHosting')}
                    </h2>
                  </div>
                  <Tooltip content={t('startup.guidedInstallersAndReadyToRun')} asChild>
                    <button
                      type="button"
                      aria-label={t('startup.aboutSelfHostingSetup')}
                      className="inline-flex h-5 w-5 items-center justify-center rounded-full opacity-55 hover:opacity-100 yesson-hover cursor-pointer"
                    >
                      <HelpCircle size={13} />
                    </button>
                  </Tooltip>
                </div>
                <p
                  className="text-[12.5px] leading-relaxed"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('startup.hostYourOwnPrivateServerOn')}
                </p>
              </div>
              <div className="mt-4">
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  data-testid="startup-open-hosting-btn"
                  onClick={onOpenHostingPortal}
                  className="h-9 w-full justify-center"
                >
                  <span>{t('startup.hostingAndSetupGuide')}</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Button>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
