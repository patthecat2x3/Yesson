import type { SystemTemplateCategory, SystemTemplateId } from '@yesson/contracts';
import { pushEscapeHandler, Tooltip } from '@yesson/ui';
import { CheckCircle2, Database, FileText, LayoutTemplate, Search, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CLIENT_SYSTEM_TEMPLATES } from '../features/databases/system-templates';
import {
  MUTUAL_EXCLUSION_BREAKPOINT_PX,
  useResponsiveViewport,
} from '../hooks/useResponsiveViewport';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';

const CATEGORY_TABS: ReadonlyArray<{ id: 'all' | SystemTemplateCategory; label: MessageKey }> = [
  { id: 'all', label: 'common.all' },
  { id: 'projects', label: 'templates.projectsAndTasks' },
  { id: 'docs', label: 'templates.docsAndWiki' },
  { id: 'meetings', label: 'templates.meetings' },
  { id: 'engineering', label: 'templates.engineering' },
];

export function TemplatesModal({
  open,
  onClose,
  onInstallTemplate,
}: {
  open: boolean;
  onClose: () => void;
  onInstallTemplate: (templateId: SystemTemplateId) => void;
}) {
  const { t, tSource } = useI18n();
  const escapeId = useId();
  const viewport = useResponsiveViewport();
  const isStacked = viewport.isMobile; // <= 768px: top horizontal template picker + full-width preview
  const isCompact = viewport.viewportWidth <= MUTUAL_EXCLUSION_BREAKPOINT_PX; // <= 960px
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | SystemTemplateCategory>('all');
  const [selectedId, setSelectedId] = useState<SystemTemplateId>(
    CLIENT_SYSTEM_TEMPLATES[0]?.id ?? 'projects_and_tasks',
  );
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    return pushEscapeHandler(`templates-modal-${escapeId}`, () => onCloseRef.current());
  }, [open, escapeId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = (text: string) =>
      text.toLowerCase().includes(q) || tSource(text).toLowerCase().includes(q);
    return CLIENT_SYSTEM_TEMPLATES.filter((tpl) => {
      if (category !== 'all' && tpl.category !== category) return false;
      if (!q) return true;
      return matches(tpl.name) || matches(tpl.description) || tpl.highlights.some(matches);
    });
  }, [category, query, tSource]);

  const activeTemplate = useMemo(
    () => filtered.find((t) => t.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  );

  if (!open) return null;

  return (
    <div
      data-testid="templates-modal"
      data-templates-layout={isStacked ? 'stacked' : isCompact ? 'compact' : 'wide'}
      role="dialog"
      aria-modal="true"
      aria-label={t('templates.templateGallery')}
      className="yesson-animate-fade-in fixed inset-0 z-[var(--yesson-z-modal,55)] flex items-center justify-center p-2 sm:p-4"
      style={{ backgroundColor: 'var(--yesson-backdrop, rgba(0, 0, 0, 0.45))' }}
      onClick={onClose}
    >
      <div
        className={`yesson-animate-dialog-in flex overflow-hidden rounded-xl border ${
          isStacked
            ? 'h-[min(640px,92vh)] w-full max-w-[calc(100vw-16px)] flex-col'
            : 'h-[620px] max-h-[86vh] w-full max-w-[min(896px,94vw)] flex-row'
        }`}
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          boxShadow: 'var(--yesson-shadow-modal)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Navigation Pane: Top Horizontal Strip (<= 768px) or Left Sidebar (> 768px) */}
        <aside
          data-testid={isStacked ? 'templates-mobile-nav' : 'templates-sidebar-nav'}
          className={`flex shrink-0 flex-col ${
            isStacked ? 'w-full border-b' : isCompact ? 'w-[240px] border-r' : 'w-[310px] border-r'
          }`}
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <div
            className="shrink-0 space-y-2 border-b p-3"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <LayoutTemplate size={16} className="opacity-75 shrink-0" />
                <h3 className="text-sm font-semibold truncate">{t('nav.templates')}</h3>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('templates.countReady', { count: filtered.length })}
                </span>
                {isStacked && (
                  <button
                    type="button"
                    data-testid="templates-modal-close"
                    aria-label={t('templates.closeTemplates')}
                    className="rounded p-1 yesson-hover cursor-pointer"
                    onClick={onClose}
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
            </div>

            <div
              className="yesson-input-shell flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg)',
              }}
            >
              <Search size={13} className="opacity-55 shrink-0" />
              <input
                type="text"
                data-testid="templates-search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('templates.searchTemplates')}
                className="w-full min-w-0 bg-transparent focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              {CATEGORY_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`templates-category-${tab.id}`}
                  onClick={() => setCategory(tab.id)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer transition-colors ${
                    category === tab.id ? '' : 'yesson-hover opacity-75'
                  }`}
                  style={
                    category === tab.id
                      ? {
                          backgroundColor: 'var(--yesson-accent-bg)',
                          color: 'var(--yesson-accent-fg)',
                        }
                      : undefined
                  }
                >
                  {t(tab.label)}
                </button>
              ))}
            </div>
          </div>

          <div
            className={
              isStacked
                ? 'flex items-stretch gap-1.5 overflow-x-auto yesson-scrollbar-hidden p-2'
                : 'flex-1 overflow-y-auto p-2 space-y-1'
            }
          >
            {filtered.length === 0 ? (
              <div
                className={isStacked ? 'py-2 px-3 text-xs' : 'py-10 text-center text-xs'}
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('templates.noTemplatesMatchQuery', { query })}
              </div>
            ) : (
              filtered.map((tpl) => {
                const isSelected = activeTemplate?.id === tpl.id;
                return (
                  <div
                    key={tpl.id}
                    data-testid={`template-card-${tpl.id}`}
                    data-selected={String(isSelected)}
                    onClick={() => setSelectedId(tpl.id)}
                    className={`group flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition-colors cursor-pointer ${
                      isStacked ? 'shrink-0 w-[200px]' : ''
                    } ${isSelected ? '' : 'border-transparent yesson-hover'}`}
                    style={
                      isSelected
                        ? {
                            borderColor: 'var(--yesson-border-strong)',
                            backgroundColor: 'var(--yesson-bg-elevated)',
                          }
                        : undefined
                    }
                  >
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <span className="mt-0.5 text-lg leading-none shrink-0">{tpl.icon}</span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold">{tSource(tpl.name)}</div>
                        <div
                          className="line-clamp-1 text-[11px]"
                          style={{ color: 'var(--yesson-text-muted)' }}
                        >
                          {tSource(tpl.description)}
                        </div>
                      </div>
                    </div>
                    <Tooltip
                      content={t('templates.getName', { name: tSource(tpl.name) })}
                      side="bottom"
                    >
                      <button
                        type="button"
                        data-testid={`template-item-${tpl.id}`}
                        aria-label={t('templates.getName', { name: tSource(tpl.name) })}
                        className={`shrink-0 rounded-md px-2 py-1 text-[11px] font-medium transition-opacity cursor-pointer ${
                          isStacked
                            ? 'opacity-100'
                            : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                        }`}
                        style={{
                          backgroundColor: 'var(--yesson-accent-bg)',
                          color: 'var(--yesson-accent-fg)',
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onInstallTemplate(tpl.id);
                          onClose();
                        }}
                      >
                        {t('templates.get')}
                      </button>
                    </Tooltip>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right / Bottom Pane: Live Template Preview + Get Template CTA */}
        <section
          data-testid="templates-preview-pane"
          className="flex flex-1 min-w-0 min-h-0 flex-col"
          style={{ backgroundColor: 'var(--yesson-bg)' }}
        >
          {!isStacked && (
            <div
              className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-3"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <p className="text-xs truncate" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('templates.readyToUseWorkspaceTemplates')}
              </p>
              <button
                type="button"
                data-testid="templates-modal-close"
                aria-label={t('templates.closeTemplates')}
                className="rounded p-1 yesson-hover cursor-pointer shrink-0"
                onClick={onClose}
              >
                <X size={16} />
              </button>
            </div>
          )}

          {!activeTemplate ? (
            <div
              className="flex flex-1 items-center justify-center p-8 text-xs"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('templates.selectATemplateToPreviewIts')}
            </div>
          ) : (
            <div
              className={`flex-1 overflow-y-auto overflow-x-hidden space-y-5 ${isCompact ? 'p-4' : 'p-6'}`}
            >
              {/* Preview Header */}
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3.5 min-w-0">
                  <div
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border text-2xl"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg-subtle)',
                    }}
                  >
                    {activeTemplate.icon}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-lg font-semibold tracking-tight">
                        {tSource(activeTemplate.name)}
                      </h4>
                      {activeTemplate.creates_tasks_database && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor: 'var(--yesson-accent-subtle)',
                            color: 'var(--yesson-accent)',
                          }}
                        >
                          <CheckCircle2 size={10} />
                          {t('templates.myTasksReady')}
                        </span>
                      )}
                    </div>
                    <p
                      className="text-xs leading-relaxed max-w-lg"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {tSource(activeTemplate.description)}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  data-testid="template-preview-install-btn"
                  className="shrink-0 rounded-lg px-4 py-2 text-xs font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--yesson-accent-bg)',
                    color: 'var(--yesson-accent-fg)',
                  }}
                  onClick={() => {
                    onInstallTemplate(activeTemplate.id);
                    onClose();
                  }}
                >
                  {t('templates.getTemplate')}
                </button>
              </div>

              {/* Included Highlights */}
              <div className="flex flex-wrap gap-1.5">
                {activeTemplate.highlights.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md border px-2 py-0.5 text-[11px]"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg-subtle)',
                    }}
                  >
                    {tSource(tag)}
                  </span>
                ))}
              </div>

              {/* Live Structure Preview Mockup */}
              <div
                className="overflow-hidden rounded-xl border"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                }}
              >
                <div
                  className="flex items-center gap-2 border-b px-4 py-2.5 text-xs font-medium"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg-elevated)',
                  }}
                >
                  {activeTemplate.creates_tasks_database ? (
                    <Database size={13} className="opacity-70" />
                  ) : (
                    <FileText size={13} className="opacity-70" />
                  )}
                  <span>{tSource(activeTemplate.name)}</span>
                  <span
                    className="ml-auto text-[10px] uppercase tracking-wider"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {t('templates.livePreview')}
                  </span>
                </div>

                <div className="p-4 space-y-3 text-xs">
                  <div className={`grid gap-2.5 ${isCompact ? 'grid-cols-1' : 'grid-cols-2'}`}>
                    {activeTemplate.highlights.map((item, idx) => (
                      <div
                        key={item}
                        className="rounded-lg border p-3 space-y-1"
                        style={{
                          borderColor: 'var(--yesson-border)',
                          backgroundColor: 'var(--yesson-bg)',
                        }}
                      >
                        <div className="flex items-center justify-between text-[11px] font-medium">
                          <span>{tSource(item)}</span>
                          <span
                            className="text-[10px]"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            0{idx + 1}
                          </span>
                        </div>
                        <div
                          className="h-1.5 w-3/4 rounded-full"
                          style={{ backgroundColor: 'var(--yesson-bg-active)' }}
                        />
                        <div
                          className="h-1.5 w-1/2 rounded-full"
                          style={{ backgroundColor: 'var(--yesson-bg-hover)' }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
