import { PROPERTY_TYPES, type PropertyType } from '@yesson/contracts';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FileText,
  LayoutPanelTop,
  Link2,
  MessageSquare,
  Pin,
  Plus,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { WorkspacePerson } from '../../types/inbox';
import { PageLayoutBuilderModal } from './PageLayoutBuilderModal';
import { PropertyEditor } from './PropertyEditor';
import { evaluateCollectionRows } from './query-client';
import { useDatabaseStore } from './store';
import {
  type ClientDatabaseTemplate,
  PROPERTY_TYPE_LABELS,
  type RowPropertyVisibility,
} from './types';

function isPropertyValueEmpty(val: unknown): boolean {
  if (val === null || val === undefined || val === '') return true;
  if (Array.isArray(val) && val.length === 0) return true;
  if (typeof val === 'object' && 'start' in val && !(val as { start?: unknown }).start) return true;
  return false;
}

const VISIBILITY_LABELS: Record<RowPropertyVisibility, string> = {
  always_show: 'Always show',
  hide_when_empty: 'Hide when empty',
  always_hide: 'Always hide',
};

export interface RowPropertyStackProps {
  collectionId: string;
  rowId: string;
  people: readonly WorkspacePerson[];
  isLocked?: boolean;
  canComment?: boolean | undefined;
  propertyCommentCounts?: Record<string, number> | undefined;
  onCommentProperty?: ((propertyId: string, propertyName: string) => void) | undefined;
}

export function RowPropertyStack({
  collectionId,
  rowId,
  people,
  isLocked = false,
  canComment = true,
  propertyCommentCounts,
  onCommentProperty,
}: RowPropertyStackProps) {
  const store = useDatabaseStore();
  const collection = store.getCollection(collectionId);
  const [showHidden, setShowHidden] = useState(false);
  const [openVisMenuPropId, setOpenVisMenuPropId] = useState<string | null>(null);
  const [addingProp, setAddingProp] = useState(false);
  const [newPropName, setNewPropName] = useState('');
  const [newPropType, setNewPropType] = useState<PropertyType>('text');
  const [layoutModalOpen, setLayoutModalOpen] = useState(false);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});

  const evaluatedRows = useMemo(
    () => (collection ? evaluateCollectionRows(collection, store.collections) : []),
    [collection, store.collections],
  );
  const evalRow = useMemo(
    () => evaluatedRows.find((r) => r.row.id === rowId) ?? null,
    [evaluatedRows, rowId],
  );

  if (!collection || !evalRow) return null;

  const nonPrimaryProps = collection.properties.filter((p) => !p.isPrimary);

  const visibleProps = nonPrimaryProps.filter((prop) => {
    const mode: RowPropertyVisibility = collection.rowPropertyVisibility[prop.id] ?? 'always_show';
    if (mode === 'always_hide') return false;
    if (mode === 'hide_when_empty') {
      const val =
        prop.type === 'formula' || prop.type === 'rollup'
          ? evalRow.computed[prop.id]
          : evalRow.row.properties[prop.id];
      return !isPropertyValueEmpty(val);
    }
    return true;
  });

  const hiddenProps = nonPrimaryProps.filter((p) => !visibleProps.includes(p));

  const renderPropertyRow = (prop: (typeof nonPrimaryProps)[number]) => {
    const mode: RowPropertyVisibility = collection.rowPropertyVisibility[prop.id] ?? 'always_show';
    return (
      <div
        key={prop.id}
        data-testid={`row-prop-item-${prop.name.toLowerCase().replace(/\s+/g, '-')}`}
        data-visibility={mode}
        className="group relative flex items-center gap-3 rounded-md px-2 py-1 text-xs hover:bg-neutral-50 dark:hover:bg-neutral-900/60"
      >
        {/* Property Name + Visibility Menu */}
        <div className="relative flex w-40 shrink-0 items-center justify-between gap-1">
          <span className="truncate font-medium text-neutral-500 dark:text-neutral-400">
            {prop.name}
          </span>
          {!isLocked && (
            <button
              type="button"
              data-testid={`row-prop-vis-btn-${prop.name.toLowerCase().replace(/\s+/g, '-')}`}
              onClick={() =>
                setOpenVisMenuPropId((cur) => (cur === prop.id ? null : prop.id))
              }
              title={`Visibility: ${VISIBILITY_LABELS[mode]}`}
              className="rounded p-0.5 text-neutral-400 opacity-0 transition hover:bg-neutral-200 hover:text-neutral-700 group-hover:opacity-100 focus:opacity-100 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
            >
              {mode === 'always_show' ? (
                <Eye className="h-3 w-3" />
              ) : (
                <EyeOff className="h-3 w-3" />
              )}
            </button>
          )}

          {openVisMenuPropId === prop.id && (
            <div
              data-testid={`row-prop-vis-menu-${prop.name.toLowerCase().replace(/\s+/g, '-')}`}
              className="absolute left-0 top-full z-40 mt-1 w-40 rounded-lg border border-neutral-200 bg-white p-1 shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
            >
              {(['always_show', 'hide_when_empty', 'always_hide'] as const).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  data-testid={`row-prop-vis-opt-${opt}`}
                  onClick={() => {
                    store.setRowPropertyVisibility(collection.id, prop.id, opt);
                    setOpenVisMenuPropId(null);
                  }}
                  className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] hover:bg-neutral-100 dark:hover:bg-neutral-800 ${
                    mode === opt ? 'font-semibold text-blue-600 dark:text-blue-400' : ''
                  }`}
                >
                  <span>{VISIBILITY_LABELS[opt]}</span>
                  {mode === opt && <span>✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Inline Value Editor */}
        <div className="min-w-0 flex-1">
          <PropertyEditor
            collection={collection}
            allCollections={store.collections}
            evalRow={evalRow}
            property={prop}
            people={people}
            onUpdateRow={(patch) => {
              if (!isLocked) store.updateRow(collection.id, rowId, patch);
            }}
            onAddSelectOption={(propId, name, color) =>
              store.addSelectOption(collection.id, propId, name, color)
            }
          />
        </div>

        {/* Property-level Comment Button */}
        {canComment && onCommentProperty && (
          <button
            type="button"
            data-testid={`row-prop-comment-btn-${prop.name.toLowerCase().replace(/\s+/g, '-')}`}
            title={`Comment on ${prop.name}`}
            onClick={() => onCommentProperty(prop.id, prop.name)}
            className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition cursor-pointer ${
              (propertyCommentCounts?.[prop.id] ?? 0) > 0
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 opacity-100'
                : 'text-neutral-400 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-neutral-200 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200'
            }`}
          >
            <MessageSquare className="h-3 w-3" />
            {(propertyCommentCounts?.[prop.id] ?? 0) > 0 && (
              <span>{propertyCommentCounts?.[prop.id]}</span>
            )}
          </button>
        )}
      </div>
    );
  };

  const layout = collection.pageLayout ?? null;
  const pinnedPropIds = layout ? layout.pinned_property_ids.slice(0, 4) : [];
  const pinnedSet = new Set(pinnedPropIds);
  const pinnedProps = pinnedPropIds
    .map((id) => nonPrimaryProps.find((p) => p.id === id))
    .filter((p): p is (typeof nonPrimaryProps)[number] => Boolean(p));

  const remainingVisibleProps = visibleProps.filter((p) => !pinnedSet.has(p.id));
  const enabledSideModules = layout
    ? layout.side_panel_modules.filter((m) => m.enabled)
    : [];

  const totalOpenComments = Object.values(propertyCommentCounts ?? {}).reduce((a, b) => a + b, 0);

  return (
    <div
      data-testid="row-property-stack"
      data-collection-id={collection.id}
      data-row-id={rowId}
      className="mb-4 border-b border-neutral-200 pb-3 dark:border-neutral-800"
    >
      <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] text-neutral-400">
        <span>
          {collection.icon} {collection.title}
        </span>
        {!isLocked && !collection.isLocked && (
          <button
            type="button"
            data-testid="row-customize-layout-btn"
            onClick={() => setLayoutModalOpen(true)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
          >
            <LayoutPanelTop className="h-3 w-3" />
            <span>Customize layout</span>
          </button>
        )}
      </div>

      {/* Pinned Properties Top Bar (up to 4) */}
      {pinnedProps.length > 0 && (
        <div
          data-testid="row-pinned-properties-bar"
          className="mb-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-50/70 px-2.5 py-1.5 dark:border-neutral-800 dark:bg-neutral-900/50"
        >
          {pinnedProps.map((prop) => (
            <div
              key={prop.id}
              data-testid={`row-pinned-prop-${prop.name.toLowerCase().replace(/\s+/g, '-')}`}
              className="flex items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-950"
            >
              <Pin className="h-2.5 w-2.5 text-blue-500" />
              <span className="text-[11px] font-medium text-neutral-500">{prop.name}:</span>
              <div className="max-w-[140px]">
                <PropertyEditor
                  collection={collection}
                  allCollections={store.collections}
                  evalRow={evalRow}
                  property={prop}
                  people={people}
                  compact
                  onUpdateRow={(patch) => {
                    if (!isLocked) store.updateRow(collection.id, rowId, patch);
                  }}
                  onAddSelectOption={(propId, name, color) =>
                    store.addSelectOption(collection.id, propId, name, color)
                  }
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Main Properties + Optional Side-Panel Modules */}
      <div className={enabledSideModules.length > 0 ? 'grid gap-3 md:grid-cols-[1fr_220px]' : ''}>
        <div className="min-w-0">
          {layout && layout.sections.length > 0 ? (
            layout.use_tabs ? (
              <div data-testid="row-layout-tabs">
                <div className="mb-2 flex flex-wrap gap-1 border-b border-neutral-200 pb-1 dark:border-neutral-800">
                  {layout.sections.map((sec, idx) => {
                    const isActive = activeTabId ? activeTabId === sec.id : idx === 0;
                    return (
                      <button
                        key={sec.id}
                        type="button"
                        data-testid={`row-layout-tab-${sec.id}`}
                        onClick={() => setActiveTabId(sec.id)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                          isActive
                            ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                            : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                        }`}
                      >
                        {sec.title}
                      </button>
                    );
                  })}
                </div>
                {(() => {
                  const activeSec =
                    layout.sections.find((s) => s.id === activeTabId) ?? layout.sections[0]!;
                  const secProps = activeSec.property_ids
                    .map((id) => remainingVisibleProps.find((p) => p.id === id))
                    .filter((p): p is (typeof nonPrimaryProps)[number] => Boolean(p));
                  return (
                    <div className="space-y-0.5">
                      {secProps.length > 0 ? (
                        secProps.map(renderPropertyRow)
                      ) : (
                        <div className="px-2 py-1 text-[11px] text-neutral-400">
                          No properties in this tab.
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            ) : (
              <div data-testid="row-layout-sections" className="space-y-2">
                {layout.sections.map((sec) => {
                  const isCollapsed =
                    collapsedSections[sec.id] ?? Boolean(sec.collapsed_by_default);
                  const secProps = sec.property_ids
                    .map((id) => remainingVisibleProps.find((p) => p.id === id))
                    .filter((p): p is (typeof nonPrimaryProps)[number] => Boolean(p));
                  return (
                    <div
                      key={sec.id}
                      data-testid={`row-layout-section-${sec.id}`}
                      className="rounded-lg border border-neutral-200/80 dark:border-neutral-800"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedSections((prev) => ({ ...prev, [sec.id]: !isCollapsed }))
                        }
                        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide text-neutral-500 hover:bg-neutral-50 dark:hover:bg-neutral-900"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                        <span>{sec.title}</span>
                      </button>
                      {!isCollapsed && (
                        <div className="space-y-0.5 px-1 pb-1.5">
                          {secProps.map(renderPropertyRow)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <div className="space-y-0.5">{remainingVisibleProps.map(renderPropertyRow)}</div>
          )}
        </div>

        {/* Configurable Side-Panel Modules */}
        {enabledSideModules.length > 0 && (
          <aside
            data-testid="row-side-panel-modules"
            className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50/60 p-2.5 text-xs dark:border-neutral-800 dark:bg-neutral-900/40"
          >
            <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
              Page Panel
            </div>
            {enabledSideModules.map((mod) => {
              if (mod.type === 'backlinks') {
                return (
                  <div
                    key={mod.id}
                    data-testid="side-panel-module-backlinks"
                    className="rounded border border-neutral-200 bg-white p-2 dark:border-neutral-800 dark:bg-neutral-950"
                  >
                    <div className="mb-0.5 flex items-center gap-1 font-medium">
                      <Link2 className="h-3 w-3 text-blue-500" />
                      <span>{mod.title}</span>
                    </div>
                    <div className="text-[11px] text-neutral-400">
                      Linked references appear here.
                    </div>
                  </div>
                );
              }
              if (mod.type === 'comments') {
                return (
                  <div
                    key={mod.id}
                    data-testid="side-panel-module-comments"
                    className="rounded border border-neutral-200 bg-white p-2 dark:border-neutral-800 dark:bg-neutral-950"
                  >
                    <div className="mb-0.5 flex items-center gap-1 font-medium">
                      <MessageSquare className="h-3 w-3 text-amber-500" />
                      <span>{mod.title}</span>
                    </div>
                    <div className="text-[11px] text-neutral-400">
                      {totalOpenComments} open property {totalOpenComments === 1 ? 'thread' : 'threads'}
                    </div>
                  </div>
                );
              }
              // related_db_view
              const relIds =
                mod.relation_property_id && Array.isArray(evalRow.row.properties[mod.relation_property_id])
                  ? (evalRow.row.properties[mod.relation_property_id] as string[])
                  : [];
              const targetCol = mod.target_collection_id
                ? store.collections[mod.target_collection_id]
                : collection;
              return (
                <div
                  key={mod.id}
                  data-testid={`side-panel-module-related-${mod.id}`}
                  className="rounded border border-neutral-200 bg-white p-2 dark:border-neutral-800 dark:bg-neutral-950"
                >
                  <div className="mb-1 font-medium">{mod.title}</div>
                  {relIds.length === 0 ? (
                    <div className="text-[11px] text-neutral-400">No linked items</div>
                  ) : (
                    <div className="space-y-0.5">
                      {relIds.map((rid) => {
                        const relatedRow = targetCol?.rows.find((r) => r.id === rid);
                        return (
                          <div
                            key={rid}
                            className="truncate rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] dark:bg-neutral-800"
                          >
                            {relatedRow?.title || 'Untitled'}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </aside>
        )}
      </div>

      {layoutModalOpen && (
        <PageLayoutBuilderModal
          collection={collection}
          onSave={(nextLayout) => store.updatePageLayout(collection.id, nextLayout)}
          onClose={() => setLayoutModalOpen(false)}
        />
      )}

      {hiddenProps.length > 0 && (
        <div className="mt-1">
          <button
            type="button"
            data-testid="row-hidden-props-toggle"
            onClick={() => setShowHidden((v) => !v)}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            {showHidden ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
            <span>
              {showHidden
                ? `Hide ${hiddenProps.length} hidden ${hiddenProps.length === 1 ? 'property' : 'properties'}`
                : `${hiddenProps.length} hidden ${hiddenProps.length === 1 ? 'property' : 'properties'}`}
            </span>
          </button>
          {showHidden && (
            <div className="mt-0.5 space-y-0.5 border-l-2 border-neutral-200 pl-2 dark:border-neutral-800">
              {hiddenProps.map(renderPropertyRow)}
            </div>
          )}
        </div>
      )}

      {!isLocked && !collection.isLocked && (
        <div className="mt-1.5 px-2">
          {addingProp ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <input
                autoFocus
                data-testid="row-add-prop-name"
                value={newPropName}
                onChange={(e) => setNewPropName(e.target.value)}
                placeholder="Property name..."
                className="rounded border border-neutral-300 bg-white px-2 py-0.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
              />
              <select
                value={newPropType}
                onChange={(e) => setNewPropType(e.target.value as PropertyType)}
                className="rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
              >
                {PROPERTY_TYPES.filter((t) => t !== 'title').map((t) => (
                  <option key={t} value={t}>
                    {PROPERTY_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                data-testid="row-add-prop-submit"
                onClick={() => {
                  if (newPropName.trim()) {
                    store.addProperty(collection.id, {
                      name: newPropName.trim(),
                      type: newPropType,
                    });
                    setNewPropName('');
                    setAddingProp(false);
                  }
                }}
                className="rounded bg-blue-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => setAddingProp(false)}
                className="rounded px-1.5 py-0.5 text-xs text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="row-add-property-btn"
              onClick={() => setAddingProp(true)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
            >
              <Plus className="h-3 w-3" /> Add a property
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export interface EmptyRowTemplatePickerProps {
  templates: readonly ClientDatabaseTemplate[];
  onApplyTemplate: (template: ClientDatabaseTemplate) => void;
}

export function EmptyRowTemplatePicker({
  templates,
  onApplyTemplate,
}: EmptyRowTemplatePickerProps) {
  if (templates.length === 0) return null;
  return (
    <div
      data-testid="empty-row-template-picker"
      className="mb-4 rounded-lg border border-dashed border-neutral-200 bg-neutral-50/70 p-3 text-xs dark:border-neutral-800 dark:bg-neutral-900/40"
    >
      <div className="mb-2 text-[11px] text-neutral-500">
        Press Enter to continue with an empty page, or apply a database template:
      </div>
      <div className="flex flex-wrap gap-1.5">
        {templates.map((tmpl) => (
          <button
            key={tmpl.id}
            type="button"
            data-testid={`apply-template-btn-${tmpl.id}`}
            onClick={() => onApplyTemplate(tmpl)}
            className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 shadow-2xs transition hover:border-blue-400 hover:bg-blue-50/40 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:border-blue-500"
          >
            <span>{tmpl.icon ?? <FileText className="h-3.5 w-3.5" />}</span>
            <span>{tmpl.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
