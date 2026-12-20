import { ToastProvider } from '@yesson/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import { App } from './App.js';
import { DatabaseStoreProvider } from './features/databases/store';
import './index.css';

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
