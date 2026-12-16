import {
  HealthResponseSchema,
  MetaResponseSchema,
  type HealthResponse,
  type MetaResponse,
} from '@yesson/contracts';
import { Button } from '@yesson/ui';
import { useCallback, useEffect, useState } from 'react';
import { PageEditor } from './components/PageEditor';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api';

export function App() {
  const [view, setView] = useState<'editor' | 'status'>('editor');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [healthRes, metaRes] = await Promise.all([
        fetch(`${API_BASE}/health`),
        fetch(`${API_BASE}/v1/meta`),
      ]);
      if (!healthRes.ok || !metaRes.ok) {
        throw new Error(`Server returned ${healthRes.status} / ${metaRes.status}`);
      }
      setHealth(HealthResponseSchema.parse(await healthRes.json()));
      setMeta(MetaResponseSchema.parse(await metaRes.json()));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reach Yesson server');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (view === 'status') {
      void loadStatus();
    }
  }, [view, loadStatus]);

  return (
    <div className="min-h-screen" data-theme={theme}>
      <nav
        className="flex items-center justify-between border-b px-6 py-2.5 text-sm"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <span className="font-semibold tracking-tight">Yesson</span>
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            data-testid="nav-editor"
            className={`rounded px-2.5 py-1 cursor-pointer ${
              view === 'editor' ? 'bg-blue-500/15 text-blue-600 font-medium' : 'opacity-70 hover:opacity-100'
            }`}
            onClick={() => setView('editor')}
          >
            Page Editor
          </button>
          <button
            type="button"
            data-testid="nav-status"
            className={`rounded px-2.5 py-1 cursor-pointer ${
              view === 'status' ? 'bg-blue-500/15 text-blue-600 font-medium' : 'opacity-70 hover:opacity-100'
            }`}
            onClick={() => setView('status')}
          >
            Server Status
          </button>
        </div>
      </nav>

      {view === 'editor' ? (
        <PageEditor
          theme={theme}
          onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
        />
      ) : (
        <main className="mx-auto flex max-w-2xl flex-col justify-center gap-6 px-6 py-12">
          <header className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">Yesson Server Status</h1>
            <p className="text-sm opacity-70">
              Contracts, Storage &amp; Server Health Round-Trip
            </p>
          </header>

          <section
            className="rounded-lg border p-5 space-y-4"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium">Health Check</h2>
              <Button variant="secondary" onClick={() => void loadStatus()} disabled={loading}>
                {loading ? 'Checking…' : 'Refresh'}
              </Button>
            </div>

            {error && (
              <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                {error}
              </p>
            )}

            {health && (
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="opacity-60">Status</dt>
                  <dd className="font-mono font-medium">{health.status}</dd>
                </div>
                <div>
                  <dt className="opacity-60">Version</dt>
                  <dd className="font-mono">{health.version}</dd>
                </div>
                <div>
                  <dt className="opacity-60">PostgreSQL</dt>
                  <dd className="font-mono">{health.checks.postgres}</dd>
                </div>
                <div>
                  <dt className="opacity-60">Valkey</dt>
                  <dd className="font-mono">{health.checks.valkey}</dd>
                </div>
                <div>
                  <dt className="opacity-60">Storage</dt>
                  <dd className="font-mono">
                    {health.checks.storage} ({meta?.storage_driver ?? 'local-fs'})
                  </dd>
                </div>
                <div>
                  <dt className="opacity-60">API Version</dt>
                  <dd className="font-mono">{meta?.api_version ?? '—'}</dd>
                </div>
              </dl>
            )}
          </section>
        </main>
      )}
    </div>
  );
}
