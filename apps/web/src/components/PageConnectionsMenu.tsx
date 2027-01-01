import type { IntegrationApp, PageConnection } from '@yesson/contracts';
import { Tooltip } from '@yesson/ui';
import { Check, Plug, Search, Settings, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  connectIntegrationToPage,
  disconnectIntegrationFromPage,
  listIntegrations,
  listPageConnections,
} from '../lib/integrations';

export interface PageConnectionsMenuProps {
  workspaceId: string;
  pageId: string;
  actorId?: string | undefined;
  canManage?: boolean | undefined;
  isLocalOnlyMode?: boolean | undefined;
  onOpenManageSettings?: (() => void) | undefined;
  onCloseMenu?: (() => void) | undefined;
}

export function PageConnectionsMenu({
  workspaceId,
  pageId,
  actorId,
  canManage = true,
  isLocalOnlyMode = false,
  onOpenManageSettings,
  onCloseMenu,
}: PageConnectionsMenuProps) {
  const [search, setSearch] = useState('');
  const [allApps, setAllApps] = useState<IntegrationApp[]>([]);
  const [connections, setConnections] = useState<PageConnection[]>([]);
  const [loading, setLoading] = useState(!isLocalOnlyMode);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (isLocalOnlyMode) {
      setAllApps([]);
      setConnections([]);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [apps, conns] = await Promise.all([
        listIntegrations(workspaceId, actorId),
        listPageConnections(workspaceId, pageId, actorId),
      ]);
      setAllApps(apps);
      setConnections(conns);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load connections');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, pageId, actorId, isLocalOnlyMode]);

  useEffect(() => {
    void load();
  }, [load]);

  const connectedIds = useMemo(
    () => new Set(connections.map((c) => c.integration_app_id)),
    [connections],
  );

  const availableApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allApps
      .filter((app) => !connectedIds.has(app.id) && app.is_active)
      .filter((app) => !q || app.name.toLowerCase().includes(q));
  }, [allApps, connectedIds, search]);

  const handleConnect = async (appId: string) => {
    if (!canManage) return;
    setBusyId(appId);
    setError(null);
    try {
      const updated = await connectIntegrationToPage(
        workspaceId,
        pageId,
        appId,
        undefined,
        actorId,
      );
      setConnections(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect integration');
    } finally {
      setBusyId(null);
    }
  };

  const handleDisconnect = async (appId: string) => {
    if (!canManage) return;
    setBusyId(appId);
    setError(null);
    try {
      await disconnectIntegrationFromPage(workspaceId, pageId, appId, actorId);
      setConnections((prev) => prev.filter((c) => c.integration_app_id !== appId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect integration');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div data-testid="page-connections-menu" className="w-[248px] p-1.5 space-y-2 text-xs">
      {/* Search available integrations */}
      <div
        className="flex items-center gap-1.5 rounded-md border px-2 py-1"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <Search size={12} className="opacity-60 shrink-0" />
        <input
          data-testid="page-connections-search"
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search connections…"
          className="w-full bg-transparent text-xs outline-none"
        />
      </div>

      {error && (
        <div className="px-1.5 text-[11px]" style={{ color: 'var(--yesson-danger)' }}>
          {error}
        </div>
      )}

      {isLocalOnlyMode ? (
        <div
          data-testid="page-connections-local-only"
          className="px-2 py-2 space-y-1 text-[11px]"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <div className="font-medium" style={{ color: 'var(--yesson-text)' }}>
            No connections in Local-Only mode
          </div>
          <p className="leading-snug">
            Connect a self-hosted Yesson server to manage API and OAuth integrations.
          </p>
        </div>
      ) : loading ? (
        <div className="px-2 py-2 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
          Loading connections…
        </div>
      ) : (
        <>
          {/* Currently connected */}
          {connections.length > 0 && (
            <div className="space-y-0.5">
              <div
                className="px-1.5 text-[10px] font-semibold uppercase tracking-wide"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                Connected
              </div>
              {connections.map((conn) => (
                <div
                  key={conn.integration_app_id}
                  data-testid={`page-connection-active-${conn.integration_app_id}`}
                  className="flex items-center justify-between gap-1.5 rounded-md px-2 py-1.5"
                  style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Check
                      size={12}
                      className="shrink-0"
                      style={{ color: 'var(--yesson-status-ok-fg)' }}
                    />
                    <span className="truncate font-medium">{conn.name}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span
                      className="rounded px-1 py-0.5 text-[10px]"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {conn.level.replace('_', ' ')}
                    </span>
                    {canManage && (
                      <Tooltip content="Disconnect integration" side="bottom">
                        <button
                          type="button"
                          data-testid={`page-connection-disconnect-${conn.integration_app_id}`}
                          aria-label="Disconnect integration"
                          disabled={busyId === conn.integration_app_id}
                          onClick={() => void handleDisconnect(conn.integration_app_id)}
                          className="rounded p-0.5 yesson-hover cursor-pointer"
                        >
                          <X size={11} />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Available to add */}
          <div className="space-y-0.5">
            <div
              className="px-1.5 text-[10px] font-semibold uppercase tracking-wide"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              Add connection
            </div>
            {availableApps.length === 0 ? (
              <div
                className="px-2 py-1.5 text-[11px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {allApps.length === 0
                  ? 'No integrations created yet.'
                  : 'No matching integrations available.'}
              </div>
            ) : (
              availableApps.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  data-testid={`page-connection-add-${app.id}`}
                  disabled={!canManage || busyId === app.id}
                  onClick={() => void handleConnect(app.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors yesson-hover cursor-pointer disabled:opacity-50"
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Plug size={12} className="opacity-70 shrink-0" />
                    <span className="truncate">{app.name}</span>
                  </span>
                  <span
                    className="text-[10px] shrink-0"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {app.kind === 'internal' ? 'Internal' : 'OAuth'}
                  </span>
                </button>
              ))
            )}
          </div>
        </>
      )}

      {onOpenManageSettings && (
        <div className="border-t pt-1" style={{ borderColor: 'var(--yesson-border)' }}>
          <button
            type="button"
            data-testid="page-connections-manage-btn"
            onClick={() => {
              onOpenManageSettings();
              onCloseMenu?.();
            }}
            className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[11px] yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <Settings size={12} />
            Manage connections
          </button>
        </div>
      )}
    </div>
  );
}
