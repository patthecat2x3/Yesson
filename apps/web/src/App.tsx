import {
  HealthResponseSchema,
  MetaResponseSchema,
  type HealthResponse,
  type MetaResponse,
} from '@yesson/contracts';
import { Button } from '@yesson/ui';
import { useCallback, useEffect, useState } from 'react';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api';

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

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
    void loadStatus();
  }, [loadStatus]);

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 px-6 py-12">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Yesson</h1>
        <p className="text-sm text-neutral-500">
          MS-00 Bootstrap Shell — Contracts, Storage &amp; Server Health Round-Trip
        </p>
      </header>

      <section className="rounded-lg border border-neutral-200 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-neutral-700">Server Status</h2>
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
              <dt className="text-neutral-500">Status</dt>
              <dd className="font-mono font-medium">{health.status}</dd>
            </div>
            <div>
              <dt className="text-neutral-500">Version</dt>
              <dd className="font-mono">{health.version}</dd>
            </div>
            <div>
              <dt className="text-neutral-500">PostgreSQL</dt>
              <dd className="font-mono">{health.checks.postgres}</dd>
            </div>
            <div>
              <dt className="text-neutral-500">Valkey</dt>
              <dd className="font-mono">{health.checks.valkey}</dd>
            </div>
            <div>
              <dt className="text-neutral-500">Storage</dt>
              <dd className="font-mono">
                {health.checks.storage} ({meta?.storage_driver ?? 'local-fs'})
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500">API Version</dt>
              <dd className="font-mono">{meta?.api_version ?? '—'}</dd>
            </div>
          </dl>
        )}
      </section>
    </main>
  );
}
