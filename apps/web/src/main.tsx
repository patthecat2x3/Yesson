import { ToastProvider } from '@yesson/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import { App } from './App.js';
import { DatabaseStoreProvider } from './features/databases/store';
import { installCsrfFetchInterceptor } from './lib/csrf';
import { isNativeTauriApp } from './lib/desktop-bridge';
import { I18nProvider } from './lib/i18n/I18nProvider';
import { captureGuestInviteFromUrl } from './lib/identity-api';
import './index.css';

installCsrfFetchInterceptor();
captureGuestInviteFromUrl();

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <I18nProvider>
      <ToastProvider>
        <DatabaseStoreProvider>
          <App />
        </DatabaseStoreProvider>
      </ToastProvider>
    </I18nProvider>
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  if (isNativeTauriApp()) {
    // Native Tauri WebViews load bundled assets directly; evict any legacy PWA Service Worker
    // and yesson-* Cache Storage entries while strictly preserving IndexedDB & Local Storage.
    const SW_EVICT_GUARD_KEY = '__yesson_sw_evicted_v1__';
    const hadController = Boolean(navigator.serviceWorker.controller);
    void (async () => {
      let hadRegistration = false;
      try {
        const regs = await navigator.serviceWorker.getRegistrations?.();
        if (regs && regs.length > 0) {
          hadRegistration = true;
          await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
        }
      } catch {
        // ignore SW unregister failures
      }
      try {
        if ('caches' in window && typeof window.caches?.keys === 'function') {
          const keys = await window.caches.keys();
          await Promise.all(
            keys
              .filter((k) => k.startsWith('yesson-'))
              .map((k) => window.caches.delete(k).catch(() => false)),
          );
        }
      } catch {
        // ignore Cache Storage failures
      }
      if (hadController || hadRegistration) {
        let alreadyReloaded = false;
        try {
          alreadyReloaded = window.sessionStorage.getItem(SW_EVICT_GUARD_KEY) === '1';
        } catch {
          alreadyReloaded = true;
        }
        if (!alreadyReloaded) {
          try {
            window.sessionStorage.setItem(SW_EVICT_GUARD_KEY, '1');
          } catch {
            // ignore storage errors
          }
          window.location.reload();
        }
      }
    })();
  } else {
    const registerSw = () => {
      void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
        // Ignore service worker registration errors in unsupported contexts
      });
    };
    if (document.readyState === 'complete') {
      registerSw();
    } else {
      window.addEventListener('load', registerSw, { once: true });
    }
  }
}
