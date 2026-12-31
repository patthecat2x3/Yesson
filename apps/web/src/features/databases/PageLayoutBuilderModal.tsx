import type {
  PageLayoutConfig,
  PageLayoutSection,
  PageLayoutSidePanelModule,
} from '@yesson/contracts';
import { pushEscapeHandler } from '@yesson/ui';
import { LayoutPanelTop, Pin, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ClientCollection } from './types';

export interface PageLayoutBuilderModalProps {
  collection: ClientCollection;
  onSave: (layout: PageLayoutConfig) => void;
  onClose: () => void;
}

const MAX_PINNED = 4;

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
  const escapeId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(
    () => pushEscapeHandler(`page-layout-modal-${escapeId}`, () => onCloseRef.current()),
    [escapeId],
  );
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
    <div
      data-testid="page-layout-builder-modal"
      className="fixed inset-0 z-[var(--yesson-z-modal,55)] flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-2xl dark:border-neutral-700 dark:bg-neutral-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <LayoutPanelTop className="h-4 w-4 text-blue-500" />
            <span>Customize page layout · {collection.title}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-4 text-xs">
          {/* 1. Pinned Properties Top Bar (Max 4) */}
          <section>
            <div className="mb-1.5 flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-neutral-700 dark:text-neutral-200">
                <Pin className="h-3.5 w-3.5 text-blue-500" />
                <span>Pinned Properties (Top Bar)</span>
              </div>
              <span
                data-testid="layout-pinned-count"
                className="rounded bg-blue-500/10 px-1.5 py-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400"
              >
                {layout.pinned_property_ids.length} / {MAX_PINNED} pinned
              </span>
            </div>
            <p className="mb-2 text-[11px] text-neutral-500">
              Pin up to 4 properties to the compact header bar on every row page.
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
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                      pinned
                        ? 'border-blue-500 bg-blue-500/15 text-blue-700 dark:text-blue-300'
                        : disabled
                          ? 'cursor-not-allowed border-neutral-200 bg-neutral-50 text-neutral-400 opacity-50 dark:border-neutral-800 dark:bg-neutral-900'
                          : 'border-neutral-200 bg-white text-neutral-700 hover:border-blue-400 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200'
                    }`}
                  >
                    <Pin className="h-2.5 w-2.5" />
                    <span>{prop.name}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 2. Property Sections / Tabs */}
          <section className="border-t border-neutral-200 pt-4 dark:border-neutral-800">
            <div className="mb-2 flex items-center justify-between">
              <div className="font-semibold text-neutral-700 dark:text-neutral-200">
                Property Sections & Tabs
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px]">
                <input
                  type="checkbox"
                  data-testid="layout-use-tabs-toggle"
                  checked={layout.use_tabs}
                  onChange={(e) => setLayout((prev) => ({ ...prev, use_tabs: e.target.checked }))}
                />
                <span>Display sections as tabs</span>
              </label>
            </div>

            <div className="space-y-2.5">
              {layout.sections.map((section) => (
                <div
                  key={section.id}
                  data-testid={`layout-section-editor-${section.id}`}
                  className="rounded-lg border border-neutral-200 bg-neutral-50/60 p-2.5 dark:border-neutral-800 dark:bg-neutral-950/60"
                >
                  <div className="mb-2 flex items-center gap-2">
                    <input
                      value={section.title}
                      onChange={(e) => renameSection(section.id, e.target.value)}
                      className="flex-1 rounded border border-neutral-300 bg-white px-2 py-1 text-xs font-medium dark:border-neutral-700 dark:bg-neutral-900"
                    />
                    {!layout.use_tabs && (
                      <label className="inline-flex items-center gap-1 text-[11px] text-neutral-500">
                        <input
                          type="checkbox"
                          checked={Boolean(section.collapsed_by_default)}
                          onChange={() => toggleSectionCollapsedDefault(section.id)}
                        />
                        <span>Collapsed</span>
                      </label>
                    )}
                    <button
                      type="button"
                      onClick={() => removeSection(section.id)}
                      className="rounded p-1 text-neutral-400 hover:bg-red-500/10 hover:text-red-500"
                      title="Delete section"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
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
                            className={`rounded border px-2 py-0.5 text-[11px] ${
                              inSection
                                ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'border-neutral-200 bg-white text-neutral-500 hover:border-neutral-400 dark:border-neutral-700 dark:bg-neutral-900'
                            }`}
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
                placeholder="New section or tab name (e.g. Planning, Metadata)..."
                className="flex-1 rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-950"
              />
              <button
                type="button"
                data-testid="layout-add-section-btn"
                onClick={addSection}
                className="inline-flex items-center gap-1 rounded border border-neutral-300 px-2.5 py-1 text-xs font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
              >
                <Plus className="h-3.5 w-3.5" /> Add section
              </button>
            </div>
          </section>

          {/* 3. Side-Panel Modules */}
          <section className="border-t border-neutral-200 pt-4 dark:border-neutral-800">
            <div className="mb-2 font-semibold text-neutral-700 dark:text-neutral-200">
              Side-Panel Modules
            </div>
            <div className="space-y-1.5">
              {layout.side_panel_modules.map((mod) => (
                <label
                  key={mod.id}
                  data-testid={`layout-module-toggle-${mod.type}`}
                  className="flex cursor-pointer items-center justify-between rounded-lg border border-neutral-200 px-3 py-2 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900/60"
                >
                  <div>
                    <div className="font-medium">{mod.title}</div>
                    <div className="text-[10px] uppercase tracking-wide text-neutral-400">
                      {mod.type.replace(/_/g, ' ')}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={mod.enabled}
                    onChange={() => toggleModule(mod.id)}
                  />
                </label>
              ))}
            </div>
            {relationProps.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-neutral-400">Add related DB module:</span>
                {relationProps.map((rel) => (
                  <button
                    key={rel.id}
                    type="button"
                    onClick={() => addRelatedDbModule(rel.id)}
                    className="rounded border border-neutral-200 px-2 py-0.5 text-[11px] hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                  >
                    + {rel.name}
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-neutral-200 px-4 py-3 dark:border-neutral-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 text-xs text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="layout-save-btn"
            onClick={() => {
              onSave(layout);
              onClose();
            }}
            className="rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            Apply to all pages
          </button>
        </div>
      </div>
    </div>
  );
}
