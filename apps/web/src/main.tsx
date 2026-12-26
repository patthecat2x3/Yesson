import { ToastProvider } from '@yesson/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import { App } from './App.js';
import { DatabaseStoreProvider } from './features/databases/store';
import { installCsrfFetchInterceptor } from './lib/csrf';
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
  const registerSw = () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Ignore service worker registration errors in unsupported contexts (e.g. Tauri custom protocol)
    });
  };
  if (document.readyState === 'complete') {
    registerSw();
  } else {
    window.addEventListener('load', registerSw, { once: true });
  }
}
