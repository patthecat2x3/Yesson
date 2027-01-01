import type { WorkspaceSecurityPolicy } from '@yesson/contracts';
import { Button } from '@yesson/ui';
import { Copy, ExternalLink, Globe, ShieldAlert, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { formatMediumDate } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { LocalPublishedPageRecord } from '../lib/publish';

export interface PublicPagesSettingsPanelProps {
  workspaceId: string;
  publishedPages: readonly LocalPublishedPageRecord[];
  securityPolicy?: WorkspaceSecurityPolicy;
  onOpenPublicSlug: (slug: string) => void;
  onUnpublishPage: (pageId: string) => void;
}

export function PublicPagesSettingsPanel({
  workspaceId,
  publishedPages,
  securityPolicy,
  onOpenPublicSlug,
  onUnpublishPage,
}: PublicPagesSettingsPanelProps) {
  const { formatPrefs, t } = useI18n();
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const wsPublished = publishedPages.filter(
    (p) => p.workspace_id === workspaceId && p.is_published,
  );
  const sharingDisabled = Boolean(securityPolicy?.disable_public_page_sharing);

  const handleCopy = (slug: string) => {
    const url = `${window.location.origin}/public/${slug}`;
    void navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedSlug(slug);
    window.setTimeout(() => setCopiedSlug(null), 1500);
  };

  return (
    <section data-testid="settings-public-pages-panel" className="space-y-3">
      <p style={{ color: 'var(--yesson-text-muted)' }}>
        {t('settings.reviewAndManageEveryPagePublished')}
      </p>

      {sharingDisabled && (
        <div
          data-testid="settings-public-pages-disabled-banner"
          className="flex items-start gap-2 rounded-lg border px-3 py-2.5 text-[12px]"
          style={{
            borderColor: 'var(--yesson-status-warn-border)',
            backgroundColor: 'var(--yesson-status-warn-bg)',
            color: 'var(--yesson-status-warn-fg)',
          }}
        >
          <ShieldAlert size={15} className="mt-0.5 shrink-0" />
          <div>
            <strong>{t('settings.disablePublicPageSharing')}</strong>{' '}
            {t('settings.isActiveExistingPublicLinksAre')}
          </div>
        </div>
      )}

      {wsPublished.length === 0 ? (
        <div
          data-testid="settings-public-pages-empty"
          className="rounded-lg border border-dashed p-6 text-center text-[12px]"
          style={{
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text-muted)',
          }}
        >
          {t('settings.noPagesAreCurrentlyPublishedOpen')}{' '}
          <strong>{t('settings.sharePublish')}</strong> {t('settings.onAnyPageToPublishIt')}
        </div>
      ) : (
        <div
          className="divide-y divide-[var(--yesson-border)] rounded-lg border"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          {wsPublished.map((item) => (
            <div
              key={item.block_id}
              data-testid={`settings-published-row-${item.block_id}`}
              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 font-medium text-[13px] truncate">
                  <Globe size={13} className="shrink-0 opacity-70" />
                  <span className="truncate">{item.page_title || t('common.untitled')}</span>
                </div>
                <div
                  className="flex flex-wrap items-center gap-2 text-[11px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  <span className="font-mono">/public/{item.slug}</span>
                  <span>·</span>
                  <span>
                    {item.allow_search_indexing ? t('settings.indexed') : t('settings.noIndex')}
                  </span>
                  {item.allow_duplicate_as_template && (
                    <>
                      <span>·</span>
                      <span>{t('settings.templateCopyEnabled')}</span>
                    </>
                  )}
                  {item.expires_at && (
                    <>
                      <span>·</span>
                      <span>
                        {t('settings.expiresExpiresAt', {
                          expires_at: formatMediumDate(item.expires_at, formatPrefs),
                        })}
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  variant="secondary"
                  onClick={() => handleCopy(item.slug)}
                  disabled={sharingDisabled}
                >
                  <Copy size={12} className="mr-1" />
                  {copiedSlug === item.slug ? t('common.copied') : t('common.copy')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => onOpenPublicSlug(item.slug)}
                  disabled={sharingDisabled}
                >
                  <ExternalLink size={12} className="mr-1" />
                  {t('settings.open')}
                </Button>
                <Button
                  variant="secondary"
                  data-testid={`settings-unpublish-btn-${item.block_id}`}
                  onClick={() => onUnpublishPage(item.block_id)}
                >
                  <Trash2 size={12} className="mr-1" />
                  {t('common.unpublish')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
