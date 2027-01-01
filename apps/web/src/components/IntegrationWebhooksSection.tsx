import {
  WEBHOOK_EVENT_TYPES,
  type WebhookDelivery,
  type WebhookEventType,
  type WebhookSubscription,
} from '@yesson/contracts';
import { Button, Checkbox, Tooltip } from '@yesson/ui';
import {
  ChevronDown,
  ChevronRight,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Webhook,
} from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useState } from 'react';
import {
  createIntegrationWebhook,
  deleteIntegrationWebhook,
  listIntegrationWebhooks,
  listWebhookDeliveries,
  redeliverWebhookDelivery,
  rotateWebhookSecret,
  updateIntegrationWebhook,
} from '../lib/integrations';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';

export interface IntegrationWebhooksSectionProps {
  workspaceId: string;
  appId: string;
  appName: string;
  actorId?: string | undefined;
  isLocalOnlyMode?: boolean | undefined;
  onSecretRevealed: (payload: { label: string; value: string; appName: string }) => void;
}

const EVENT_LABELS: Record<WebhookEventType, MessageKey> = {
  'page.created': 'connections.pageCreated',
  'page.updated': 'connections.pageUpdated',
  'page.deleted': 'connections.pageDeleted',
  'database.row.created': 'connections.databaseRowCreated',
  'database.row.updated': 'connections.databaseRowUpdated',
  'comment.created': 'connections.commentCreated',
};

function statusBadgeStyle(status: WebhookDelivery['status']): CSSProperties {
  switch (status) {
    case 'succeeded':
      return {
        backgroundColor: 'var(--yesson-status-ok-bg)',
        color: 'var(--yesson-status-ok-fg)',
      };
    case 'retrying':
      return {
        backgroundColor: 'var(--yesson-status-warn-bg)',
        color: 'var(--yesson-status-warn-fg)',
      };
    case 'failed':
      return {
        backgroundColor: 'var(--yesson-status-critical-bg)',
        color: 'var(--yesson-status-critical-fg)',
      };
    default:
      return {
        backgroundColor: 'var(--yesson-status-neutral-bg)',
        color: 'var(--yesson-status-neutral-fg)',
      };
  }
}

export function IntegrationWebhooksSection({
  workspaceId,
  appId,
  appName,
  actorId,
  isLocalOnlyMode = false,
  onSecretRevealed,
}: IntegrationWebhooksSectionProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [subscriptions, setSubscriptions] = useState<WebhookSubscription[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<WebhookEventType[]>([
    'page.created',
    'page.updated',
  ]);
  const [submitting, setSubmitting] = useState(false);

  const [openLogsSubId, setOpenLogsSubId] = useState<string | null>(null);
  const [deliveriesBySub, setDeliveriesBySub] = useState<Record<string, WebhookDelivery[]>>({});
  const [loadingLogsSubId, setLoadingLogsSubId] = useState<string | null>(null);

  const loadSubscriptions = useCallback(async () => {
    if (isLocalOnlyMode) {
      setSubscriptions([]);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await listIntegrationWebhooks(workspaceId, appId, actorId);
      setSubscriptions(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('connections.failedToLoadWebhooks'));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, appId, actorId, isLocalOnlyMode, t]);

  useEffect(() => {
    if (expanded) {
      void loadSubscriptions();
    }
  }, [expanded, loadSubscriptions]);

  const loadDeliveries = useCallback(
    async (webhookId: string) => {
      setLoadingLogsSubId(webhookId);
      setError(null);
      try {
        const list = await listWebhookDeliveries(workspaceId, appId, webhookId, {
          limit: 50,
          ...(actorId ? { actorId } : {}),
        });
        setDeliveriesBySub((prev) => ({ ...prev, [webhookId]: list }));
      } catch (err) {
        setError(err instanceof Error ? err.message : t('connections.failedToLoadDeliveryLogs'));
      } finally {
        setLoadingLogsSubId(null);
      }
    },
    [workspaceId, appId, actorId, t],
  );

  const handleToggleEvent = (ev: WebhookEventType) => {
    setSelectedEvents((prev) =>
      prev.includes(ev) ? prev.filter((item) => item !== ev) : [...prev, ev],
    );
  };

  const handleCreate = async () => {
    if (!url.trim()) {
      setError(t('connections.webhookEndpointUrlIsRequired'));
      return;
    }
    if (selectedEvents.length === 0) {
      setError(t('connections.selectAtLeastOneWebhookEvent'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await createIntegrationWebhook(
        appId,
        {
          workspace_id: workspaceId,
          url: url.trim(),
          description: description.trim(),
          events: selectedEvents,
        },
        actorId,
      );
      setUrl('');
      setDescription('');
      setShowCreate(false);
      onSecretRevealed({
        label: t('connections.webhookSigningSecret'),
        value: res.signing_secret,
        appName,
      });
      await loadSubscriptions();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('connections.failedToCreateWebhook'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (sub: WebhookSubscription) => {
    setError(null);
    try {
      await updateIntegrationWebhook(
        appId,
        sub.id,
        { workspace_id: workspaceId, is_active: !sub.is_active },
        actorId,
      );
      await loadSubscriptions();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('connections.failedToUpdateWebhook'));
    }
  };

  const handleRotate = async (sub: WebhookSubscription) => {
    setError(null);
    try {
      const rotated = await rotateWebhookSecret(workspaceId, appId, sub.id, actorId);
      onSecretRevealed({
        label: t('connections.rotatedWebhookSigningSecret'),
        value: rotated.signing_secret,
        appName,
      });
      await loadSubscriptions();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('connections.failedToRotateWebhookSecret'));
    }
  };

  const handleDelete = async (sub: WebhookSubscription) => {
    setError(null);
    try {
      await deleteIntegrationWebhook(workspaceId, appId, sub.id, actorId);
      if (openLogsSubId === sub.id) setOpenLogsSubId(null);
      await loadSubscriptions();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('connections.failedToDeleteWebhook'));
    }
  };

  const handleToggleLogs = (webhookId: string) => {
    if (openLogsSubId === webhookId) {
      setOpenLogsSubId(null);
      return;
    }
    setOpenLogsSubId(webhookId);
    void loadDeliveries(webhookId);
  };

  const handleRedeliver = async (webhookId: string, deliveryId: string) => {
    setError(null);
    try {
      await redeliverWebhookDelivery(workspaceId, appId, webhookId, deliveryId, actorId);
      await loadDeliveries(webhookId);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('connections.failedToQueueRedelivery'));
    }
  };

  return (
    <div
      className="border-t pt-2 space-y-2"
      style={{ borderColor: 'var(--yesson-border)' }}
      data-testid={`integration-webhooks-${appId}`}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          data-testid={`toggle-webhooks-${appId}`}
          className="flex items-center gap-1.5 text-[11px] font-medium hover:underline"
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <Webhook size={12} />
          <span>{t('connections.outboundWebhooks')}</span>
          {expanded && <span className="opacity-65">({subscriptions.length})</span>}
        </button>

        {expanded && (
          <Button
            size="sm"
            variant="secondary"
            data-testid={`add-webhook-btn-${appId}`}
            onClick={() => setShowCreate((prev) => !prev)}
          >
            <Plus size={11} className="mr-1" />
            {t('connections.addWebhook')}
          </Button>
        )}
      </div>

      {expanded && error && (
        <div
          className="rounded border px-2.5 py-1.5 text-[11px]"
          style={{
            borderColor: 'var(--yesson-status-critical-border)',
            backgroundColor: 'var(--yesson-status-critical-bg)',
            color: 'var(--yesson-status-critical-fg)',
          }}
        >
          {error}
        </div>
      )}

      {expanded && showCreate && (
        <div
          className="rounded-md border p-2.5 space-y-2"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg)',
          }}
        >
          <div className="space-y-1">
            <label className="block text-[11px] font-medium">{t('common.endpointUrl')}</label>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/webhooks/yesson"
              data-testid={`webhook-url-input-${appId}`}
              className="w-full rounded border bg-transparent px-2 py-1 text-[11px] outline-none"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium">
              {t('connections.descriptionOptional')}
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('connections.syncPageUpdatesToExternalWorker')}
              className="w-full rounded border bg-transparent px-2 py-1 text-[11px] outline-none"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-medium">{t('connections.subscribedEvents')}</div>
            <div className="grid grid-cols-2 gap-2">
              {WEBHOOK_EVENT_TYPES.map((ev) => (
                <Checkbox
                  key={ev}
                  checked={selectedEvents.includes(ev)}
                  onCheckedChange={() => handleToggleEvent(ev)}
                  label={<span className="text-xs">{t(EVENT_LABELS[ev])}</span>}
                />
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="secondary" onClick={() => setShowCreate(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={submitting}
              data-testid={`webhook-create-submit-${appId}`}
              onClick={() => void handleCreate()}
            >
              {submitting ? t('common.creating') : t('connections.createWebhook')}
            </Button>
          </div>
        </div>
      )}

      {expanded &&
        (loading ? (
          <div className="text-[11px] py-1" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('connections.loadingWebhooks')}
          </div>
        ) : subscriptions.length === 0 ? (
          <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('connections.noOutboundWebhooksConfiguredForThis')}
          </div>
        ) : (
          <div className="space-y-2">
            {subscriptions.map((sub) => {
              const logsOpen = openLogsSubId === sub.id;
              const deliveries = deliveriesBySub[sub.id] ?? [];
              return (
                <div
                  key={sub.id}
                  data-testid={`webhook-sub-${sub.id}`}
                  className="rounded-md border p-2 space-y-1.5"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <code className="font-mono text-[11px] break-all">{sub.url}</code>
                        {!sub.is_active && (
                          <span
                            className="rounded px-1.5 py-0.5 text-[10px]"
                            style={{
                              backgroundColor: 'var(--yesson-status-warn-bg)',
                              color: 'var(--yesson-status-warn-fg)',
                            }}
                          >
                            {t('automations.paused')}
                          </span>
                        )}
                      </div>
                      {sub.description && (
                        <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                          {sub.description}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        {sub.events.map((ev) => (
                          <span
                            key={ev}
                            className="rounded px-1.5 py-0.5 text-[10px] font-mono"
                            style={{ backgroundColor: 'var(--yesson-bg-hover)' }}
                          >
                            {ev}
                          </span>
                        ))}
                        <span
                          className="text-[10px] font-mono ml-1"
                          style={{ color: 'var(--yesson-text-muted)' }}
                        >
                          {t('connections.secretSecretPrefix', {
                            secret_prefix: sub.secret_prefix,
                          })}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        size="sm"
                        variant="secondary"
                        data-testid={`webhook-logs-btn-${sub.id}`}
                        onClick={() => handleToggleLogs(sub.id)}
                      >
                        {logsOpen ? t('connections.hideLogs') : t('connections.deliveries')}
                      </Button>
                      <Tooltip content={t('connections.rotateSigningSecret')} side="bottom">
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-label={t('connections.rotateSigningSecret')}
                          onClick={() => void handleRotate(sub)}
                        >
                          <RefreshCw size={11} />
                        </Button>
                      </Tooltip>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleToggleActive(sub)}
                      >
                        {sub.is_active ? t('graph.pause') : t('common.resume')}
                      </Button>
                      <Tooltip content={t('connections.deleteWebhook')} side="bottom">
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-label={t('connections.deleteWebhook')}
                          onClick={() => void handleDelete(sub)}
                        >
                          <Trash2 size={11} />
                        </Button>
                      </Tooltip>
                    </div>
                  </div>

                  {logsOpen && (
                    <div
                      className="border-t pt-2 space-y-1.5"
                      style={{ borderColor: 'var(--yesson-border)' }}
                      data-testid={`webhook-delivery-log-${sub.id}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-semibold uppercase tracking-wide opacity-70">
                          {t('connections.deliveryLogCount', { count: deliveries.length })}
                        </span>
                        <button
                          type="button"
                          className="text-[11px] hover:underline"
                          style={{ color: 'var(--yesson-text-muted)' }}
                          onClick={() => void loadDeliveries(sub.id)}
                        >
                          {t('common.refresh')}
                        </button>
                      </div>

                      {loadingLogsSubId === sub.id ? (
                        <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                          {t('connections.loadingDeliveries')}
                        </div>
                      ) : deliveries.length === 0 ? (
                        <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                          {t('connections.noDeliveriesRecordedYet')}
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-[11px] border-collapse">
                            <thead>
                              <tr
                                className="border-b text-[10px] uppercase tracking-wide opacity-70"
                                style={{ borderColor: 'var(--yesson-border)' }}
                              >
                                <th className="py-1 pr-2">{t('common.status')}</th>
                                <th className="py-1 pr-2">{t('audit.event')}</th>
                                <th className="py-1 pr-2">HTTP</th>
                                <th className="py-1 pr-2">{t('connections.attempts')}</th>
                                <th className="py-1 pr-2">{t('connections.duration')}</th>
                                <th className="py-1 pr-2">{t('connections.details')}</th>
                                <th className="py-1 text-right">{t('search.action')}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {deliveries.map((d) => (
                                <tr
                                  key={d.id}
                                  className="border-b last:border-b-0"
                                  style={{ borderColor: 'var(--yesson-border)' }}
                                >
                                  <td className="py-1 pr-2">
                                    <span
                                      className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                                      style={statusBadgeStyle(d.status)}
                                    >
                                      {d.status}
                                    </span>
                                  </td>
                                  <td className="py-1 pr-2 font-mono text-[10px]">
                                    {d.event_type}
                                  </td>
                                  <td className="py-1 pr-2 font-mono">
                                    {d.last_http_status ?? '—'}
                                  </td>
                                  <td className="py-1 pr-2">
                                    {d.attempt_count}/{d.max_attempts}
                                  </td>
                                  <td className="py-1 pr-2">
                                    {d.duration_ms !== null ? `${d.duration_ms}ms` : '—'}
                                  </td>
                                  <td
                                    className="py-1 pr-2 max-w-[180px] truncate"
                                    title={d.last_error ?? d.last_response_preview ?? ''}
                                    style={{ color: 'var(--yesson-text-muted)' }}
                                  >
                                    {d.last_error ?? d.last_response_preview ?? t('connections.ok')}
                                  </td>
                                  <td className="py-1 text-right">
                                    <Tooltip
                                      content={t('connections.queueRedelivery')}
                                      side="bottom"
                                    >
                                      <button
                                        type="button"
                                        className="inline-flex items-center gap-1 text-[10px] hover:underline cursor-pointer"
                                        onClick={() => void handleRedeliver(sub.id, d.id)}
                                      >
                                        <RotateCcw size={10} />
                                        {t('connections.redeliver')}
                                      </button>
                                    </Tooltip>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
    </div>
  );
}
