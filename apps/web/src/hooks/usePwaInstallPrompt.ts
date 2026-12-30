import { useCallback, useEffect, useState } from 'react';
import { isNativeTauriApp } from '../lib/desktop-bridge';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

const DISMISS_STORAGE_KEY = 'yesson:pwa-install-dismissed';

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  return Boolean(window.matchMedia?.('(display-mode: standalone)').matches);
}

function detectIosSafari(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent ?? '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isWebKit = /WebKit/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
  return isIos && isWebKit;
}

function loadDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export interface PwaInstallState {
  /** True when the browser has provided a native `beforeinstallprompt` event. */
  canPromptInstall: boolean;
  /** True on iOS Safari (non-standalone) where users install via Share -> Add to Home Screen. */
  isIosInstallHint: boolean;
  /** True if already running in standalone PWA mode or Tauri desktop shell. */
  isInstalled: boolean;
  /** True if the user dismissed the floating install banner. */
  isDismissed: boolean;
  /** True when the subtle install banner should be displayed. */
  shouldShowBanner: boolean;
  /** Trigger the native browser PWA install dialog. */
  promptInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  /** Dismiss the install banner (persisted in localStorage). */
  dismissBanner: () => void;
}

/**
 * Manages standard PWA `beforeinstallprompt`, `appinstalled`, standalone detection,
 * and iOS Safari "Add to Home Screen" guidance without interfering with desktop Tauri mode.
 */
export function usePwaInstallPrompt(): PwaInstallState {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(
    () => isNativeTauriApp() || isRunningStandalone(),
  );
  const [isDismissed, setIsDismissed] = useState<boolean>(() => loadDismissed());
  const isIos = detectIosSafari();

  useEffect(() => {
    if (typeof window === 'undefined' || isNativeTauriApp()) return;

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsInstalled(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    const media = window.matchMedia?.('(display-mode: standalone)');
    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) setIsInstalled(true);
    };
    media?.addEventListener?.('change', handleDisplayModeChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      media?.removeEventListener?.('change', handleDisplayModeChange);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferredPrompt) return 'unavailable';
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      if (choice.outcome === 'accepted') {
        setIsInstalled(true);
      }
      return choice.outcome;
    } catch {
      return 'dismissed';
    }
  }, [deferredPrompt]);

  const dismissBanner = useCallback(() => {
    setIsDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
  }, []);

  const canPromptInstall = Boolean(deferredPrompt) && !isInstalled;
  const isIosInstallHint = isIos && !isInstalled && !canPromptInstall;
  const shouldShowBanner = !isInstalled && !isDismissed && (canPromptInstall || isIosInstallHint);

  return {
    canPromptInstall,
    isIosInstallHint,
    isInstalled,
    isDismissed,
    shouldShowBanner,
    promptInstall,
    dismissBanner,
  };
}
