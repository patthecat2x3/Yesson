import { createUuidV7 } from '@yesson/contracts';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  HardDrive,
  Loader2,
  Moon,
  QrCode,
  RefreshCw,
  Server,
  Sparkles,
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
export function parseServerConnectPayload(raw: string): {
  url: string;
  wsUrl: string | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Enter your self-hosted Yesson server URL');
  }
  if (trimmed.startsWith('{')) {
    let parsed: { url?: unknown; serverUrl?: unknown; wsUrl?: unknown };
    try {
      parsed = JSON.parse(trimmed) as { url?: unknown; serverUrl?: unknown; wsUrl?: unknown };
    } catch {
      throw new Error('QR payload is not valid JSON or a server URL');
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
      setQrError(
        'Camera QR scanning is not available in this browser. Paste the server URL or QR text directly into the field above.',
      );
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
              const parsed = parseServerConnectPayload(rawValue);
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
          setQrError(
            'Could not access camera. Allow camera permission or paste your server URL above.',
          );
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
  }, [qrOpen]);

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
      parsed = parseServerConnectPayload(urlInput);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enter a valid server URL');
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
      parsed = parseServerConnectPayload(urlInput);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enter a valid server URL');
      return;
    }

    setConnecting(true);
    try {
      const result = await desktopTestServer(parsed.url);
      setProbe(result);
      if (!result.ok) {
        setError(result.error ?? `Could not reach ${parsed.url}`);
        return;
      }
      await persistProfileAndConnect(result.normalizedUrl, parsed.wsUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect to server');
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
        setError(result.error ?? `Still unable to reach ${unreachableServerUrl}`);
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
      {/* Top Bar */}
      <header
        className="flex items-center justify-between border-b px-5 py-3.5"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex items-center gap-2.5 text-sm font-semibold">
          <span
            className="flex h-7 w-7 items-center justify-center rounded-md text-xs font-bold"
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
        <button
          type="button"
          data-testid="startup-theme-toggle"
          onClick={onToggleTheme}
          aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme`}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium yesson-hover cursor-pointer"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          {resolvedTheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          <span>{resolvedTheme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-5 py-8 sm:py-12">
        {unreachableServerUrl && (
          <div
            data-testid="startup-unreachable-banner"
            role="status"
            className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs"
            style={{
              borderColor: 'rgba(217, 119, 6, 0.45)',
              backgroundColor:
                resolvedTheme === 'dark' ? 'rgba(180, 83, 9, 0.18)' : 'rgba(254, 243, 199, 0.7)',
            }}
          >
            <div className="flex items-center gap-2.5">
              <WifiOff
                size={16}
                className="shrink-0 text-amber-700 dark:text-amber-300"
                aria-hidden="true"
              />
              <div>
                <div className="font-semibold">
                  Could not reach {formatServerDisplayLabel(unreachableServerUrl)}
                </div>
                <div style={{ color: 'var(--yesson-text-muted)' }}>
                  Check your connection, switch to another server, or explicitly continue in
                  Local-Only mode.
                </div>
              </div>
            </div>
            <button
              type="button"
              data-testid="startup-retry-btn"
              disabled={connecting}
              onClick={() => void handleRetryUnreachable()}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1d6fcb] px-3 text-xs font-medium text-white hover:bg-[#165cad] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw size={13} className={connecting ? 'animate-spin' : ''} />
              Retry Connection
            </button>
          </div>
        )}

        <div className="mb-7 space-y-2 text-center sm:text-left">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">
            Choose how you want to run Yesson
          </h1>
          <p className="text-sm leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
            Connect to an always-on self-hosted server to sync pages and databases live across your
            laptop, desktop, and phone — or work locally on this device.
          </p>
        </div>

        <div className="space-y-4">
          {/* Choice 1: Connect to Always-On Server */}
          <section
            data-testid="startup-choice-connect"
            aria-labelledby={`${idPrefix}-connect-heading`}
            className="rounded-xl border p-5"
            style={{
              borderColor: 'var(--yesson-border-strong)',
              backgroundColor: 'var(--yesson-bg-elevated)',
            }}
          >
            <div className="mb-4 flex items-start gap-3">
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1d6fcb]/15 text-[#1d6fcb] dark:text-[#7cc0ff]"
                aria-hidden="true"
              >
                <Server size={18} />
              </div>
              <div className="min-w-0 flex-1">
                <h2 id={`${idPrefix}-connect-heading`} className="text-[15px] font-semibold">
                  1. Connect to an Always-On Server
                </h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                  Paste your Yesson server URL or scan a setup QR code to sign in and sync live
                  across devices.
                </p>
              </div>
            </div>

            <form onSubmit={(e) => void handleConnectSubmit(e)} className="space-y-3">
              <div>
                <label htmlFor={urlInputId} className="mb-1.5 block text-xs font-medium">
                  Self-Hosted Server URL
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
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
                    placeholder="https://notes.yourdomain.com or http://192.168.1.50:3001"
                    className="h-9 flex-1 rounded-lg border bg-transparent px-3 text-sm outline-none focus:border-[#1d6fcb]"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  />
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      data-testid="startup-scan-qr-btn"
                      onClick={() => {
                        setQrOpen((v) => !v);
                        setQrError(null);
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium yesson-hover cursor-pointer"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <QrCode size={14} aria-hidden="true" />
                      <span>Scan QR</span>
                    </button>
                    <button
                      type="button"
                      data-testid="startup-test-btn"
                      disabled={probing || connecting || !urlInput.trim()}
                      onClick={() => void handleTestConnection()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium yesson-hover disabled:opacity-50 cursor-pointer"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      {probing && <Loader2 size={13} className="animate-spin" />}
                      <span>Test</span>
                    </button>
                    <button
                      type="submit"
                      data-testid="startup-connect-btn"
                      disabled={connecting || !urlInput.trim()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1d6fcb] px-4 text-xs font-semibold text-white hover:bg-[#165cad] disabled:opacity-50 cursor-pointer"
                    >
                      {connecting ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <ArrowRight size={14} aria-hidden="true" />
                      )}
                      <span>Connect</span>
                    </button>
                  </div>
                </div>
              </div>

              {qrOpen && (
                <div
                  data-testid="startup-qr-panel"
                  className="rounded-lg border p-3 text-xs"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg-subtle)',
                  }}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-medium">Scan Server QR Code</span>
                    <button
                      type="button"
                      aria-label="Close QR scanner"
                      onClick={() => setQrOpen(false)}
                      className="rounded p-1 yesson-hover cursor-pointer"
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
                      className="h-44 w-full rounded-md bg-black object-cover"
                    />
                  )}
                </div>
              )}

              {probe && (
                <div
                  data-testid="startup-probe-result"
                  role="status"
                  className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs"
                  style={{
                    borderColor: probe.ok ? 'rgba(22, 163, 74, 0.45)' : 'rgba(220, 38, 38, 0.45)',
                    backgroundColor: probe.ok ? 'rgba(22, 163, 74, 0.1)' : 'rgba(220, 38, 38, 0.1)',
                  }}
                >
                  {probe.ok ? (
                    <CheckCircle2
                      size={15}
                      className="shrink-0 text-emerald-700 dark:text-emerald-300"
                    />
                  ) : (
                    <AlertCircle size={15} className="shrink-0 text-red-700 dark:text-red-300" />
                  )}
                  <span>
                    {probe.ok
                      ? `Reachable (${probe.latencyMs} ms)${probe.version ? ` · v${probe.version}` : ''}`
                      : (probe.error ?? 'Server could not be reached')}
                  </span>
                </div>
              )}

              {error && (
                <div
                  data-testid="startup-connect-error"
                  role="alert"
                  className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300"
                >
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{error}</span>
                </div>
              )}
            </form>

            {savedProfiles.length > 0 && (
              <div className="mt-4 border-t pt-3" style={{ borderColor: 'var(--yesson-border)' }}>
                <div
                  className="mb-2 text-[11px] font-semibold uppercase tracking-wide"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  Saved Servers
                </div>
                <div className="flex flex-wrap gap-2">
                  {savedProfiles.map((profile) => (
                    <button
                      key={profile.id}
                      type="button"
                      disabled={connecting}
                      onClick={() =>
                        void persistProfileAndConnect(profile.url, profile.wsUrl ?? null)
                      }
                      className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs yesson-hover cursor-pointer"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <Server size={12} className="opacity-70" />
                      <span className="font-medium">{profile.name}</span>
                      <span style={{ color: 'var(--yesson-text-muted)' }}>
                        ({formatServerDisplayLabel(profile.url)})
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Choices 2 & 3 side-by-side on desktop */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Choice 2: Set Up a New Always-On Server */}
            <section
              data-testid="startup-choice-setup"
              aria-labelledby={`${idPrefix}-setup-heading`}
              className="flex flex-col justify-between rounded-xl border p-5"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-elevated)',
              }}
            >
              <div>
                <div className="mb-3 flex items-center gap-2.5">
                  <div
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                    style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
                    aria-hidden="true"
                  >
                    <Sparkles size={16} />
                  </div>
                  <h2 id={`${idPrefix}-setup-heading`} className="text-[14.5px] font-semibold">
                    2. Set Up a New Always-On Server
                  </h2>
                </div>
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  Deploy your own private Yesson instance on a home PC, NAS, VPS, or ARM server
                  using the guided Easy Installer and Hosting Portal.
                </p>
              </div>
              <div className="mt-4">
                <button
                  type="button"
                  data-testid="startup-open-hosting-btn"
                  onClick={onOpenHostingPortal}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold yesson-hover cursor-pointer"
                  style={{ borderColor: 'var(--yesson-border-strong)' }}
                >
                  <span>Open Hosting &amp; Setup Guide</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </button>
              </div>
            </section>

            {/* Choice 3: Use Local-Only on This Device */}
            <section
              data-testid="startup-choice-local"
              aria-labelledby={`${idPrefix}-local-heading`}
              className="flex flex-col justify-between rounded-xl border p-5"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-elevated)',
              }}
            >
              <div>
                <div className="mb-3 flex items-center gap-2.5">
                  <div
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                    style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
                    aria-hidden="true"
                  >
                    <HardDrive size={16} />
                  </div>
                  <h2 id={`${idPrefix}-local-heading`} className="text-[14.5px] font-semibold">
                    3. Use Local-Only on This Device
                  </h2>
                </div>
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  Keep everything stored locally on this device with zero server required. Pages
                  will not sync to other devices until you click Connect in the top bar.
                </p>
              </div>
              <div className="mt-4">
                <button
                  type="button"
                  data-testid="startup-continue-local-btn"
                  disabled={connecting}
                  onClick={() => void handleLocalOnlyClick()}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold yesson-hover disabled:opacity-50 cursor-pointer"
                  style={{ borderColor: 'var(--yesson-border-strong)' }}
                >
                  <span>Continue in Local-Only Mode</span>
                </button>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
