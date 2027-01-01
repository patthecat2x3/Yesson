import { isUuidV7, type WorkspaceRetentionPolicy } from '@yesson/contracts';
import { Button, HelpTip, Switch } from '@yesson/ui';
import { Check, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  createDefaultRetentionPolicy,
  getRetentionPolicy,
  runRetentionPurgeNow,
  updateRetentionPolicy,
} from '../lib/governance';
import { formatDateTime } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';

export interface RetentionSettingsPanelProps {
  workspaceId: string;
  actorId?: string | undefined;
  isConnectedToServer?: boolean | undefined;
}

const PRESET_DAYS = [30, 60, 90, 180, 365] as const;

export function RetentionSettingsPanel({
  workspaceId,
  actorId,
  isConnectedToServer,
}: RetentionSettingsPanelProps) {
  const { formatPrefs, t } = useI18n();
  const isRemoteWorkspace =
    isConnectedToServer !== undefined
      ? isConnectedToServer && isUuidV7(workspaceId)
      : isUuidV7(workspaceId);
  const [policy, setPolicy] = useState<WorkspaceRetentionPolicy>(() =>
    createDefaultRetentionPolicy(workspaceId),
  );
  const [autoPurgeEnabled, setAutoPurgeEnabled] = useState(false);
  const [retentionDays, setRetentionDays] = useState<number>(30);
  const [saving, setSaving] = useState(false);
  const [purging, setPurging] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fallback = createDefaultRetentionPolicy(workspaceId);
    if (!isRemoteWorkspace) {
      setPolicy(fallback);
      setAutoPurgeEnabled(false);
      setRetentionDays(30);
      return;
    }
    let cancelled = false;
    void getRetentionPolicy(workspaceId, actorId)
      .then((res) => {
        if (!cancelled) {
          setPolicy(res);
          setAutoPurgeEnabled(res.auto_purge_enabled);
          setRetentionDays(res.trash_retention_days ?? 30);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPolicy(fallback);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, actorId, isRemoteWorkspace]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setStatusMessage(null);
    const nextDays = autoPurgeEnabled ? Math.max(1, Math.floor(retentionDays || 30)) : null;

    if (!isRemoteWorkspace) {
      const nextLocal: WorkspaceRetentionPolicy = {
        ...policy,
        auto_purge_enabled: autoPurgeEnabled,
        trash_retention_days: nextDays,
        updated_at: new Date().toISOString(),
      };
      setPolicy(nextLocal);
      setSaving(false);
      setStatusMessage(
        autoPurgeEnabled
          ? t('retention.savedTrashItemsOlderThanNextDays', { nextDays: nextDays ?? 0 })
          : t('retention.savedUnlimitedTrashRetentionRestored'),
      );
      return;
    }

    try {
      const updated = await updateRetentionPolicy(
        workspaceId,
        {
          auto_purge_enabled: autoPurgeEnabled,
          trash_retention_days: nextDays,
        },
        actorId,
      );
      setPolicy(updated);
      setStatusMessage(
        updated.auto_purge_enabled
          ? t('retention.savedTrashItemsOlderThanTrash', {
              trash_retention_days: updated.trash_retention_days ?? 0,
            })
          : t('retention.savedUnlimitedTrashRetentionRestored'),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('retention.failedToSaveRetentionPolicy'));
    } finally {
      setSaving(false);
    }
  };

  const handleRunPurge = async () => {
    if (!isRemoteWorkspace) {
      setStatusMessage(t('retention.autoPurgeDryCheckComplete0'));
      return;
    }
    setPurging(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await runRetentionPurgeNow(workspaceId, actorId);
      setStatusMessage(
        t('retention.purgeCompletePurgedBlocksExpiredTrashed', {
          purged_blocks: res.purged_blocks,
        }),
      );
      const refreshed = await getRetentionPolicy(workspaceId, actorId);
      setPolicy(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('retention.failedToRunTrashPurge'));
    } finally {
      setPurging(false);
    }
  };

  return (
    <div data-testid="retention-settings-panel" className="space-y-4 text-xs">
      <div>
        <div className="flex items-center gap-1.5 font-semibold text-sm">
          <Trash2 size={15} />
          <span>{t('retention.dataRetentionAndTrashAutoPurge')}</span>
          <HelpTip
            content={t('retention.byDefaultDeletedPagesRemainIn')}
            ariaLabel={t('retention.aboutTrashRetention')}
          />
        </div>
        <p className="mt-0.5 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
          {t('retention.deletedPagesStayInTrashUntil')}
        </p>
      </div>

      <div
        className="rounded-lg border p-3.5 space-y-3"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="font-medium text-[12.5px]">{t('retention.enableTrashAutoPurge')}</div>
            <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {autoPurgeEnabled
                ? t('retention.permanentlyDeleteTrashedPagesAfterRetentionDays', { retentionDays })
                : t('retention.unlimitedRetentionItemsStayInTrash')}
            </div>
          </div>
          <Switch
            data-testid="retention-auto-purge-toggle"
            checked={autoPurgeEnabled}
            ariaLabel={t('retention.enableTrashAutoPurge')}
            onCheckedChange={setAutoPurgeEnabled}
          />
        </div>

        {autoPurgeEnabled && (
          <div className="space-y-2 pt-1 border-t" style={{ borderColor: 'var(--yesson-border)' }}>
            <label
              className="block text-[11px] font-medium"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('retention.trashRetentionWindowDays')}
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {PRESET_DAYS.map((d) => (
                <button
                  key={d}
                  type="button"
                  data-testid={`retention-preset-${d}`}
                  onClick={() => setRetentionDays(d)}
                  className={`rounded-[6px] border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                    retentionDays === d
                      ? 'border-[#2383e2] bg-[#2383e2]/12 text-[#2383e2]'
                      : 'yesson-hover'
                  }`}
                  style={{
                    borderColor: retentionDays === d ? undefined : 'var(--yesson-border)',
                  }}
                >
                  {t('retention.dDays', { d })}
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={3650}
                data-testid="retention-days-input"
                value={retentionDays}
                onChange={(e) => setRetentionDays(Math.max(1, Number(e.target.value) || 1))}
                className="w-20 rounded-[6px] border bg-transparent px-2 py-1 text-xs outline-none"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {policy.last_purge_at
              ? t('retention.lastPurgeLastPurgeAtLast', {
                  last_purge_at: formatDateTime(policy.last_purge_at, formatPrefs, 'full'),
                  last_purge_count: policy.last_purge_count,
                })
              : t('retention.noAutomatedPurgesExecutedYet')}
          </div>

          <div className="flex items-center gap-2">
            {policy.auto_purge_enabled && (
              <Button
                variant="secondary"
                size="sm"
                type="button"
                data-testid="retention-run-purge-btn"
                disabled={purging}
                onClick={() => void handleRunPurge()}
              >
                {purging ? t('retention.purging') : t('retention.runPurgeNow')}
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              type="button"
              data-testid="retention-save-btn"
              disabled={saving}
              onClick={() => void handleSave()}
            >
              {saving ? t('retention.saving') : t('retention.savePolicy')}
            </Button>
          </div>
        </div>
      </div>

      {statusMessage && (
        <div
          data-testid="retention-status-msg"
          className="flex items-center gap-1.5 rounded-md border px-3 py-2"
          style={{
            borderColor: 'var(--yesson-status-ok-border)',
            backgroundColor: 'var(--yesson-status-ok-bg)',
            color: 'var(--yesson-status-ok-fg)',
          }}
        >
          <Check size={13} />
          <span>{statusMessage}</span>
        </div>
      )}

      {error && (
        <div
          className="rounded-md border px-3 py-2"
          style={{
            borderColor: 'var(--yesson-status-critical-border)',
            backgroundColor: 'var(--yesson-status-critical-bg)',
            color: 'var(--yesson-status-critical-fg)',
          }}
        >
          {error}
        </div>
      )}
    </div>
  );
}
