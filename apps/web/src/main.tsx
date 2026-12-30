import { ToastProvider } from '@yesson/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import { App } from './App.js';
import { DatabaseStoreProvider } from './features/databases/store';
import { installCsrfFetchInterceptor } from './lib/csrf';
import { isNativeTauriApp } from './lib/desktop-bridge';
import './index.css';

installCsrfFetchInterceptor();

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <ToastProvider>
      <DatabaseStoreProvider>
        <App />
      </DatabaseStoreProvider>
    </ToastProvider>
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  if (isNativeTauriApp()) {
    // Native Tauri WebViews load bundled assets directly; never register a PWA Service Worker.
    void navigator.serviceWorker
      .getRegistrations?.()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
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
