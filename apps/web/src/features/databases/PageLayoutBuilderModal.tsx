import type {
  PageLayoutConfig,
  PageLayoutSection,
  PageLayoutSidePanelModule,
} from '@yesson/contracts';
import { Button, Checkbox, Dialog, Tooltip } from '@yesson/ui';
import { LayoutPanelTop, Pin, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { ClientCollection } from './types';
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { MessageKey } from '../../lib/i18n/types';

export interface PageLayoutBuilderModalProps {
  collection: ClientCollection;
  onSave: (layout: PageLayoutConfig) => void;
  onClose: () => void;
}

const MAX_PINNED = 4;

const MODULE_TYPE_LABELS: Record<PageLayoutSidePanelModule['type'], MessageKey> = {
  backlinks: 'pageMenu.backlinks',
  comments: 'common.comments',
  related_db_view: 'databases.relatedDatabaseModule',
};

function buildInitialLayout(collection: ClientCollection): PageLayoutConfig {
  if (collection.pageLayout) {
    return {
      pinned_property_ids: [...collection.pageLayout.pinned_property_ids],
      sections: collection.pageLayout.sections.map((s) => ({
        ...s,
        property_ids: [...s.property_ids],
      })),
      use_tabs: collection.pageLayout.use_tabs,
      side_panel_modules: collection.pageLayout.side_panel_modules.map((m) => ({ ...m })),
    };
  }

  const nonPrimary = collection.properties.filter((p) => !p.isPrimary);
  const relationProps = nonPrimary.filter((p) => p.type === 'relation');

  return {
    pinned_property_ids: nonPrimary.slice(0, Math.min(2, nonPrimary.length)).map((p) => p.id),
    sections: [
      {
        id: 'sec-details',
        title: 'Details',
        property_ids: nonPrimary.slice(2).map((p) => p.id),
        collapsed_by_default: false,
      },
    ],
    use_tabs: false,
    side_panel_modules: [
      { id: 'mod-backlinks', type: 'backlinks', title: 'Backlinks', enabled: true },
      { id: 'mod-comments', type: 'comments', title: 'Comments', enabled: true },
      ...relationProps.slice(0, 2).map((rel) => ({
        id: `mod-rel-${rel.id}`,
        type: 'related_db_view' as const,
        title: rel.name,
        enabled: true,
        relation_property_id: rel.id,
        target_collection_id:
          typeof (rel.config as { target_collection_id?: unknown }).target_collection_id ===
          'string'
            ? (rel.config as { target_collection_id: string }).target_collection_id
            : collection.id,
      })),
    ],
  };
}

export function PageLayoutBuilderModal({
  collection,
  onSave,
  onClose,
}: PageLayoutBuilderModalProps) {
  const { t, tSource } = useI18n();
  const [layout, setLayout] = useState<PageLayoutConfig>(() => buildInitialLayout(collection));
  const [newSectionTitle, setNewSectionTitle] = useState('');

  const nonPrimaryProps = collection.properties.filter((p) => !p.isPrimary);
  const pinnedSet = new Set(layout.pinned_property_ids);

  const togglePin = (propId: string) => {
    setLayout((prev) => {
      if (prev.pinned_property_ids.includes(propId)) {
        return {
          ...prev,
          pinned_property_ids: prev.pinned_property_ids.filter((id) => id !== propId),
        };
      }
      if (prev.pinned_property_ids.length >= MAX_PINNED) {
        return prev;
      }
      return {
        ...prev,
        pinned_property_ids: [...prev.pinned_property_ids, propId],
        sections: prev.sections.map((s) => ({
          ...s,
          property_ids: s.property_ids.filter((id) => id !== propId),
        })),
      };
    });
  };

  const addSection = () => {
    const title = newSectionTitle.trim() || `Section ${layout.sections.length + 1}`;
    const nextSection: PageLayoutSection = {
      id: `sec-${Date.now()}-${layout.sections.length}`,
      title,
      property_ids: [],
      collapsed_by_default: false,
    };
    setLayout((prev) => ({
      ...prev,
      sections: [...prev.sections, nextSection],
    }));
    setNewSectionTitle('');
  };

  const removeSection = (sectionId: string) => {
    setLayout((prev) => ({
      ...prev,
      sections: prev.sections.filter((s) => s.id !== sectionId),
    }));
  };

  const renameSection = (sectionId: string, title: string) => {
    setLayout((prev) => ({
      ...prev,
      sections: prev.sections.map((s) => (s.id === sectionId ? { ...s, title } : s)),
    }));
  };

  const toggleSectionCollapsedDefault = (sectionId: string) => {
    setLayout((prev) => ({
      ...prev,
      sections: prev.sections.map((s) =>
        s.id === sectionId ? { ...s, collapsed_by_default: !s.collapsed_by_default } : s,
      ),
    }));
  };

  const togglePropertyInSection = (sectionId: string, propId: string) => {
    setLayout((prev) => ({
      ...prev,
      sections: prev.sections.map((s) => {
        if (s.id === sectionId) {
          const exists = s.property_ids.includes(propId);
          return {
            ...s,
            property_ids: exists
              ? s.property_ids.filter((id) => id !== propId)
              : [...s.property_ids, propId],
          };
        }
        // Keep property in at most one section
        return {
          ...s,
          property_ids: s.property_ids.filter((id) => id !== propId),
        };
      }),
    }));
  };

  const toggleModule = (moduleId: string) => {
    setLayout((prev) => ({
      ...prev,
      side_panel_modules: prev.side_panel_modules.map((m) =>
        m.id === moduleId ? { ...m, enabled: !m.enabled } : m,
      ),
    }));
  };

  const addRelatedDbModule = (propId: string) => {
    const rel = nonPrimaryProps.find((p) => p.id === propId);
    if (!rel) return;
    if (layout.side_panel_modules.some((m) => m.relation_property_id === propId)) return;
    const mod: PageLayoutSidePanelModule = {
      id: `mod-rel-${propId}`,
      type: 'related_db_view',
      title: rel.name,
      enabled: true,
      relation_property_id: propId,
      target_collection_id:
        typeof (rel.config as { target_collection_id?: unknown }).target_collection_id === 'string'
          ? (rel.config as { target_collection_id: string }).target_collection_id
          : collection.id,
    };
    setLayout((prev) => ({
      ...prev,
      side_panel_modules: [...prev.side_panel_modules, mod],
    }));
  };

  const relationProps = nonPrimaryProps.filter((p) => p.type === 'relation');

  return (
    <Dialog
      open={true}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('databases.customizePageLayoutTitle', { title: collection.title })}
      data-testid="page-layout-builder-modal"
      className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden p-0"
    >
      {/* Header */}
      <div
        className="flex items-center justify-between border-b px-4 py-3"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex items-center gap-2 text-sm font-semibold">
          <LayoutPanelTop className="h-4 w-4" style={{ color: 'var(--yesson-accent)' }} />
          <span>{t('databases.customizePageLayoutTitle', { title: collection.title })}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('databases.closePageLayoutBuilder')}
          className="rounded p-1 yesson-hover cursor-pointer"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 space-y-5 overflow-y-auto p-4 text-xs">
        {/* 1. Pinned Properties Top Bar (Max 4) */}
        <section>
          <div className="mb-1.5 flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-semibold">
              <Pin className="h-3.5 w-3.5" style={{ color: 'var(--yesson-accent)' }} />
              <span>{t('databases.pinnedPropertiesTopBar')}</span>
            </div>
            <span
              data-testid="layout-pinned-count"
              className="rounded px-1.5 py-0.5 text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--yesson-accent-subtle)',
                color: 'var(--yesson-accent)',
              }}
            >
              {t('databases.countMaxPinnedPinned', {
                count: layout.pinned_property_ids.length,
                MAX_PINNED,
              })}
            </span>
          </div>
          <p className="mb-2 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('databases.pinUpTo4PropertiesTo')}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {nonPrimaryProps.map((prop) => {
              const pinned = pinnedSet.has(prop.id);
              const disabled = !pinned && layout.pinned_property_ids.length >= MAX_PINNED;
              return (
                <button
                  key={prop.id}
                  type="button"
                  disabled={disabled}
                  data-testid={`layout-pin-prop-${prop.name.toLowerCase().replace(/\s+/g, '-')}`}
                  onClick={() => togglePin(prop.id)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer yesson-hover'
                  }`}
                  style={
                    pinned
                      ? {
                          borderColor: 'var(--yesson-accent)',
                          backgroundColor: 'var(--yesson-accent-subtle)',
                          color: 'var(--yesson-accent)',
                        }
                      : {
                          borderColor: 'var(--yesson-border)',
                          backgroundColor: 'var(--yesson-bg)',
                          color: 'var(--yesson-text)',
                        }
                  }
                >
                  <Pin className="h-2.5 w-2.5" />
                  <span>{prop.name}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* 2. Property Sections / Tabs */}
        <section className="border-t pt-4" style={{ borderColor: 'var(--yesson-border)' }}>
          <div className="mb-2 flex items-center justify-between">
            <div className="font-semibold">{t('databases.propertySectionsAndTabs')}</div>
            <Checkbox
              data-testid="layout-use-tabs-toggle"
              checked={layout.use_tabs}
              onCheckedChange={(next) => setLayout((prev) => ({ ...prev, use_tabs: next }))}
              label={<span className="text-[11px]">{t('databases.displaySectionsAsTabs')}</span>}
            />
          </div>

          <div className="space-y-2.5">
            {layout.sections.map((section) => (
              <div
                key={section.id}
                data-testid={`layout-section-editor-${section.id}`}
                className="rounded-lg border p-2.5"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                }}
              >
                <div className="mb-2 flex items-center gap-2">
                  <input
                    value={section.title}
                    onChange={(e) => renameSection(section.id, e.target.value)}
                    className="yesson-input-shell flex-1 rounded border px-2 py-1 text-xs font-medium outline-none"
                    style={{
                      borderColor: 'var(--yesson-control-border)',
                      backgroundColor: 'var(--yesson-bg)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                  {!layout.use_tabs && (
                    <Checkbox
                      checked={Boolean(section.collapsed_by_default)}
                      onCheckedChange={() => toggleSectionCollapsedDefault(section.id)}
                      label={
                        <span className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                          {t('databases.collapsed')}
                        </span>
                      }
                    />
                  )}
                  <Tooltip content={t('databases.deleteSection')} side="top">
                    <button
                      type="button"
                      aria-label={t('databases.deleteSection')}
                      onClick={() => removeSection(section.id)}
                      className="rounded p-1 yesson-hover cursor-pointer"
                      style={{ color: 'var(--yesson-danger)' }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                </div>
                <div className="flex flex-wrap gap-1">
                  {nonPrimaryProps
                    .filter((p) => !pinnedSet.has(p.id))
                    .map((prop) => {
                      const inSection = section.property_ids.includes(prop.id);
                      return (
                        <button
                          key={prop.id}
                          type="button"
                          onClick={() => togglePropertyInSection(section.id, prop.id)}
                          className="rounded border px-2 py-0.5 text-[11px] transition-colors cursor-pointer"
                          style={
                            inSection
                              ? {
                                  borderColor: 'var(--yesson-color-green)',
                                  backgroundColor: 'var(--yesson-bg-green)',
                                  color: 'var(--yesson-color-green)',
                                }
                              : {
                                  borderColor: 'var(--yesson-border)',
                                  backgroundColor: 'var(--yesson-bg)',
                                  color: 'var(--yesson-text-muted)',
                                }
                          }
                        >
                          {inSection ? '✓ ' : '+ '}
                          {prop.name}
                        </button>
                      );
                    })}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-2.5 flex items-center gap-2">
            <input
              data-testid="layout-new-section-input"
              value={newSectionTitle}
              onChange={(e) => setNewSectionTitle(e.target.value)}
              placeholder={t('databases.newSectionOrTabNameE')}
              className="yesson-input-shell flex-1 rounded border px-2.5 py-1 text-xs outline-none"
              style={{
                borderColor: 'var(--yesson-control-border)',
                backgroundColor: 'var(--yesson-bg)',
                color: 'var(--yesson-text)',
              }}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="layout-add-section-btn"
              onClick={addSection}
            >
              <Plus className="h-3.5 w-3.5" /> {t('databases.addSection')}
            </Button>
          </div>
        </section>

        {/* 3. Side-Panel Modules */}
        <section className="border-t pt-4" style={{ borderColor: 'var(--yesson-border)' }}>
          <div className="mb-2 font-semibold">{t('databases.sidePanelModules')}</div>
          <div className="space-y-1.5">
            {layout.side_panel_modules.map((mod) => (
              <div
                key={mod.id}
                data-testid={`layout-module-toggle-${mod.type}`}
                onClick={() => toggleModule(mod.id)}
                className="flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2 yesson-hover"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <div>
                  <div className="font-medium">{tSource(mod.title)}</div>
                  <div
                    className="text-[10px] uppercase tracking-wide"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {t(MODULE_TYPE_LABELS[mod.type])}
                  </div>
                </div>
                <Checkbox
                  ariaLabel={t('databases.toggleTitle', { title: tSource(mod.title) })}
                  checked={mod.enabled}
                  onCheckedChange={() => toggleModule(mod.id)}
                />
              </div>
            ))}
          </div>
          {relationProps.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('databases.addRelatedDbModule')}
              </span>
              {relationProps.map((rel) => (
                <button
                  key={rel.id}
                  type="button"
                  onClick={() => addRelatedDbModule(rel.id)}
                  className="rounded border px-2 py-0.5 text-[11px] yesson-hover cursor-pointer"
                  style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-text)' }}
                >
                  + {rel.name}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Footer */}
      <div
        className="flex items-center justify-end gap-2 border-t px-4 py-3"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          data-testid="layout-save-btn"
          onClick={() => {
            onSave(layout);
            onClose();
          }}
        >
          {t('databases.applyToAllPages')}
        </Button>
      </div>
    </Dialog>
  );
}
