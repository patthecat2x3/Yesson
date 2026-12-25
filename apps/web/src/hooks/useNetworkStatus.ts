import { useEffect, useState } from 'react';

export function readNavigatorOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

export interface NetworkStatus {
  isOnline: boolean;
  lastOfflineAt: string | null;
  lastOnlineAt: string | null;
}

/**
 * Tracks browser online/offline state via standard `online` / `offline` events
 * with zero polling. Works natively with desktop/mobile OS network changes and
 * Playwright `context.setOffline(true | false)`.
 */
export function useNetworkStatus(): NetworkStatus {
  const [status, setStatus] = useState<NetworkStatus>(() => ({
    isOnline: readNavigatorOnline(),
    lastOfflineAt: readNavigatorOnline() ? null : new Date().toISOString(),
    lastOnlineAt: readNavigatorOnline() ? new Date().toISOString() : null,
  }));

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleOnline = () => {
      setStatus((prev) => ({
        ...prev,
        isOnline: true,
        lastOnlineAt: new Date().toISOString(),
      }));
    };

    const handleOffline = () => {
      setStatus((prev) => ({
        ...prev,
        isOnline: false,
        lastOfflineAt: new Date().toISOString(),
      }));
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Sync once on mount in case state changed before effect attached
    const currentOnline = readNavigatorOnline();
    setStatus((prev) =>
      prev.isOnline === currentOnline ? prev : { ...prev, isOnline: currentOnline },
    );

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return status;
}
