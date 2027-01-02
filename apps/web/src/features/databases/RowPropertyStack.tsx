import { Popover, Tooltip } from '@yesson/ui';
import {
  ArrowUpRight,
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
  WifiOff,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { ClientBacklinkItem } from '../../lib/link-graph';
import type { WorkspacePerson } from '../../types/inbox';
import { AddPropertyPopover } from './AddPropertyPopover';
import { FormulaEditorPopover } from './FormulaEditorPopover';
import { isDatabaseOfflineReadOnly } from './offline-lock';
import { PageLayoutBuilderModal } from './PageLayoutBuilderModal';
import { PropertyEditor } from './PropertyEditor';
import { PropertyMenuPopover } from './PropertyMenuPopover';
import { evaluateCollectionRows } from './query-client';
import { useDatabaseStore } from './store';
import type { ClientDatabaseTemplate, ClientPropertyDef, RowPropertyVisibility } from './types';
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { MessageKey } from '../../lib/i18n/types';

function isPropertyValueEmpty(val: unknown): boolean {
  if (val === null || val === undefined || val === '') return true;
  if (Array.isArray(val) && val.length === 0) return true;
  if (typeof val === 'object' && 'start' in val && !(val as { start?: unknown }).start) return true;
  return false;
}

const VISIBILITY_LABELS: Record<RowPropertyVisibility, MessageKey> = {
  always_show: 'databases.alwaysShow',
  hide_when_empty: 'databases.hideWhenEmpty',
  always_hide: 'databases.alwaysHide',
};

export interface RowPropertyStackProps {
  collectionId: string;
  rowId: string;
  people: readonly WorkspacePerson[];
  startOfWeek?: 'monday' | 'sunday';
  workspaceId?: string;
  apiBaseUrl?: string;
  isLocked?: boolean;
  isOffline?: boolean | undefined;
  canComment?: boolean | undefined;
  propertyCommentCounts?: Record<string, number> | undefined;
  onCommentProperty?: ((propertyId: string, propertyName: string) => void) | undefined;
  backlinks?: readonly ClientBacklinkItem[] | undefined;
  onOpenBacklink?: ((pageId: string, blockUuid?: string | null) => void) | undefined;
  onOpenRelatedRow?: ((collectionId: string, rowId: string, rowTitle: string) => void) | undefined;
}

export function RowPropertyStack({
  collectionId,
  rowId,
  people,
  startOfWeek = 'monday',
  workspaceId = '',
  apiBaseUrl = '',
  isLocked = false,
  isOffline = false,
  canComment = true,
  propertyCommentCounts,
  onCommentProperty,
  backlinks = [],
  onOpenBacklink,
  onOpenRelatedRow,
}: RowPropertyStackProps) {
  const { t, tSource } = useI18n();
  const store = useDatabaseStore();
  const collection = store.getCollection(collectionId);
  const [showHidden, setShowHidden] = useState(false);
  const [openVisMenuPropId, setOpenVisMenuPropId] = useState<string | null>(null);
  const [openPropMenuId, setOpenPropMenuId] = useState<string | null>(null);
  const [addPropOpen, setAddPropOpen] = useState(false);
  const [layoutModalOpen, setLayoutModalOpen] = useState(false);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [formulaEditTarget, setFormulaEditTarget] = useState<{
    property: ClientPropertyDef;
    anchorEl: HTMLElement | null;
  } | null>(null);

  const visBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const propLabelRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const addPropBtnRef = useRef<HTMLButtonElement | null>(null);

  const evaluatedRows = useMemo(
    () => (collection ? evaluateCollectionRows(collection, store.collections) : []),
    [collection, store.collections],
  );
  const evalRow = useMemo(
    () => evaluatedRows.find((r) => r.row.id === rowId) ?? null,
    [evaluatedRows, rowId],
  );

  if (!collection || !evalRow) return null;

  const isDbOfflineLocked = isDatabaseOfflineReadOnly(isOffline, store.isServerConnected);
  const effectiveLocked = isLocked || isDbOfflineLocked;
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

  const openMenuProp = openPropMenuId
    ? (nonPrimaryProps.find((p) => p.id === openPropMenuId) ?? null)
    : null;
  const openVisProp = openVisMenuPropId
    ? (nonPrimaryProps.find((p) => p.id === openVisMenuPropId) ?? null)
    : null;

  const renderPropertyRow = (prop: (typeof nonPrimaryProps)[number]) => {
    const mode: RowPropertyVisibility = collection.rowPropertyVisibility[prop.id] ?? 'always_show';
    const slug = prop.name.toLowerCase().replace(/\s+/g, '-');
    return (
      <div
        key={prop.id}
        data-testid={`row-prop-item-${slug}`}
        data-visibility={mode}
        className="group relative flex items-center gap-3 rounded-[6px] px-2 py-1 text-xs transition-colors yesson-hover"
      >
        {/* Clickable Property Label (opens PropertyMenuPopover) + Visibility Button */}
        <div className="relative flex w-40 shrink-0 items-center justify-between gap-1">
          <button
            ref={(el) => {
              propLabelRefs.current[prop.id] = el;
            }}
            type="button"
            data-testid={`row-prop-label-${slug}`}
            disabled={effectiveLocked || collection.isLocked}
            onClick={() => setOpenPropMenuId((cur) => (cur === prop.id ? null : prop.id))}
            className="min-w-0 flex-1 truncate rounded px-1 py-0.5 text-left font-medium transition-colors yesson-hover cursor-pointer disabled:cursor-default"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {prop.name}
          </button>

          {!effectiveLocked && (
            <button
              ref={(el) => {
                visBtnRefs.current[prop.id] = el;
              }}
              type="button"
              data-testid={`row-prop-vis-btn-${slug}`}
              onClick={() => setOpenVisMenuPropId((cur) => (cur === prop.id ? null : prop.id))}
              title={t('databases.visibilityValue', { value: t(VISIBILITY_LABELS[mode]) })}
              className="rounded p-0.5 opacity-0 transition yesson-hover group-hover:opacity-100 focus:opacity-100 cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {mode === 'always_show' ? (
                <Eye className="h-3 w-3" />
              ) : (
                <EyeOff className="h-3 w-3" />
              )}
            </button>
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
            startOfWeek={startOfWeek}
            workspaceId={workspaceId}
            apiBaseUrl={apiBaseUrl}
            readOnly={effectiveLocked}
            onUpdateRow={(patch) => {
              if (!effectiveLocked) store.updateRow(collection.id, rowId, patch);
            }}
            onAddSelectOption={(propId, name, color) =>
              store.addSelectOption(collection.id, propId, name, color)
            }
            onOpenRelatedRow={onOpenRelatedRow}
            onEditFormula={(p, anchorEl) =>
              setFormulaEditTarget({ property: p, anchorEl: anchorEl ?? null })
            }
          />
        </div>

        {/* Property-level Comment Button */}
        {canComment && onCommentProperty && (
          <Tooltip content={t('databases.commentOnName', { name: prop.name })} side="top">
            <button
              type="button"
              data-testid={`row-prop-comment-btn-${slug}`}
              aria-label={t('databases.commentOnName', { name: prop.name })}
              onClick={() => onCommentProperty(prop.id, prop.name)}
              className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition cursor-pointer ${
                (propertyCommentCounts?.[prop.id] ?? 0) > 0
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 focus:opacity-100 yesson-hover'
              }`}
              style={{
                backgroundColor:
                  (propertyCommentCounts?.[prop.id] ?? 0) > 0
                    ? 'var(--yesson-bg-yellow)'
                    : undefined,
                color:
                  (propertyCommentCounts?.[prop.id] ?? 0) > 0
                    ? 'var(--yesson-color-yellow)'
                    : 'var(--yesson-text-muted)',
              }}
            >
              <MessageSquare className="h-3 w-3" />
              {(propertyCommentCounts?.[prop.id] ?? 0) > 0 && (
                <span>{propertyCommentCounts?.[prop.id]}</span>
              )}
            </button>
          </Tooltip>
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
  const enabledSideModules = layout ? layout.side_panel_modules.filter((m) => m.enabled) : [];
  const totalOpenComments = Object.values(propertyCommentCounts ?? {}).reduce((a, b) => a + b, 0);

  return (
    <div
      data-testid="row-property-stack"
      data-collection-id={collection.id}
      data-row-id={rowId}
      className="mb-4 border-b pb-3"
      style={{ borderColor: 'var(--yesson-border)' }}
    >
      <div
        className="mb-1.5 flex items-center justify-between px-2 text-[11px]"
        style={{ color: 'var(--yesson-text-muted)' }}
      >
        <span>
          {collection.icon} {collection.title}
        </span>
        {isDbOfflineLocked ? (
          <span
            data-testid="row-props-offline-readonly"
            className="inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 text-[10.5px] font-medium"
            style={{
              backgroundColor: 'var(--yesson-status-warn-bg)',
              color: 'var(--yesson-status-warn-fg)',
            }}
          >
            <WifiOff className="h-3 w-3 shrink-0" />
            <span>{t('databases.propertiesReadOnlyOffline')}</span>
          </span>
        ) : (
          !effectiveLocked &&
          !collection.isLocked && (
            <button
              type="button"
              data-testid="row-customize-layout-btn"
              onClick={() => setLayoutModalOpen(true)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] yesson-hover cursor-pointer"
            >
              <LayoutPanelTop className="h-3 w-3" />
              <span>{t('databases.customizeLayout')}</span>
            </button>
          )
        )}
      </div>

      {/* Pinned Properties Top Bar (up to 4) */}
      {pinnedProps.length > 0 && (
        <div
          data-testid="row-pinned-properties-bar"
          className="mb-2.5 flex flex-wrap items-center gap-2 rounded-[8px] border px-2.5 py-1.5"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          {pinnedProps.map((prop) => (
            <div
              key={prop.id}
              data-testid={`row-pinned-prop-${prop.name.toLowerCase().replace(/\s+/g, '-')}`}
              className="flex items-center gap-1.5 rounded-[6px] border px-2 py-1 text-xs"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg)',
              }}
            >
              <Pin className="h-2.5 w-2.5" style={{ color: 'var(--yesson-accent)' }} />
              <span
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {prop.name}:
              </span>
              <div className="max-w-[140px]">
                <PropertyEditor
                  collection={collection}
                  allCollections={store.collections}
                  evalRow={evalRow}
                  property={prop}
                  people={people}
                  compact
                  startOfWeek={startOfWeek}
                  workspaceId={workspaceId}
                  apiBaseUrl={apiBaseUrl}
                  readOnly={effectiveLocked}
                  onUpdateRow={(patch) => {
                    if (!effectiveLocked) store.updateRow(collection.id, rowId, patch);
                  }}
                  onAddSelectOption={(propId, name, color) =>
                    store.addSelectOption(collection.id, propId, name, color)
                  }
                  onOpenRelatedRow={onOpenRelatedRow}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Main 2-Column Properties + Optional Side-Panel Modules */}
      <div className={enabledSideModules.length > 0 ? 'grid gap-3 md:grid-cols-[1fr_230px]' : ''}>
        <div className="min-w-0">
          {layout && layout.sections.length > 0 ? (
            layout.use_tabs ? (
              <div data-testid="row-layout-tabs">
                <div
                  className="mb-2 flex flex-wrap gap-1 border-b pb-1"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  {layout.sections.map((sec, idx) => {
                    const isActive = activeTabId ? activeTabId === sec.id : idx === 0;
                    return (
                      <button
                        key={sec.id}
                        type="button"
                        data-testid={`row-layout-tab-${sec.id}`}
                        onClick={() => setActiveTabId(sec.id)}
                        className="rounded-[6px] px-2.5 py-1 text-xs font-medium yesson-hover cursor-pointer"
                        style={{
                          backgroundColor: isActive ? 'var(--yesson-accent-subtle)' : undefined,
                          color: isActive ? 'var(--yesson-accent)' : 'var(--yesson-text-muted)',
                        }}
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
                        <div
                          className="px-2 py-1 text-[11px]"
                          style={{ color: 'var(--yesson-text-faint)' }}
                        >
                          {t('databases.noPropertiesInThisTab')}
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
                      className="rounded-[8px] border"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedSections((prev) => ({ ...prev, [sec.id]: !isCollapsed }))
                        }
                        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide yesson-hover cursor-pointer"
                        style={{ color: 'var(--yesson-text-muted)' }}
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

        {/* Configurable Side-Panel Modules (REAL live Backlinks & clickable Related DB rows!) */}
        {enabledSideModules.length > 0 && (
          <aside
            data-testid="row-side-panel-modules"
            className="space-y-2 rounded-[8px] border p-2.5 text-xs"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div
              className="text-[10px] font-semibold uppercase tracking-wide"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('databases.pagePanel')}
            </div>
            {enabledSideModules.map((mod) => {
              if (mod.type === 'backlinks') {
                return (
                  <div
                    key={mod.id}
                    data-testid="side-panel-module-backlinks"
                    className="rounded-[6px] border p-2"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg)',
                    }}
                  >
                    <div className="mb-1 flex items-center justify-between gap-1 font-medium">
                      <span className="flex items-center gap-1">
                        <Link2 className="h-3 w-3" style={{ color: 'var(--yesson-accent)' }} />
                        <span>{tSource(mod.title)}</span>
                      </span>
                      <span className="text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        {backlinks.length}
                      </span>
                    </div>
                    {backlinks.length === 0 ? (
                      <div className="text-[11px]" style={{ color: 'var(--yesson-text-faint)' }}>
                        {t('databases.noBacklinksYet')}
                      </div>
                    ) : (
                      <div className="space-y-1">
                        {backlinks.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            data-testid={`side-panel-backlink-${item.sourcePageId}`}
                            onClick={() =>
                              onOpenBacklink?.(item.sourcePageId, item.sourceInnerBlockId)
                            }
                            className="flex w-full flex-col rounded-[5px] px-1.5 py-1 text-left transition-colors yesson-hover cursor-pointer"
                          >
                            <span className="flex items-center gap-1 truncate text-[11px] font-medium">
                              <span>{item.sourceIcon || '📄'}</span>
                              <span className="truncate">
                                {item.sourceTitle || t('common.untitled')}
                              </span>
                            </span>
                            {item.snippet && (
                              <span
                                className="truncate text-[10px]"
                                style={{ color: 'var(--yesson-text-muted)' }}
                              >
                                {item.snippet}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }
              if (mod.type === 'comments') {
                return (
                  <div
                    key={mod.id}
                    data-testid="side-panel-module-comments"
                    className="rounded-[6px] border p-2"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg)',
                    }}
                  >
                    <div className="mb-0.5 flex items-center gap-1 font-medium">
                      <MessageSquare
                        className="h-3 w-3"
                        style={{ color: 'var(--yesson-color-yellow)' }}
                      />
                      <span>{tSource(mod.title)}</span>
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                      {t('databases.countOpenPropertyCount', { count: totalOpenComments })}
                    </div>
                  </div>
                );
              }
              const relIds =
                mod.relation_property_id &&
                Array.isArray(evalRow.row.properties[mod.relation_property_id])
                  ? (evalRow.row.properties[mod.relation_property_id] as string[])
                  : [];
              const targetCol = mod.target_collection_id
                ? store.collections[mod.target_collection_id]
                : collection;
              return (
                <div
                  key={mod.id}
                  data-testid={`side-panel-module-related-${mod.id}`}
                  className="rounded-[6px] border p-2"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg)',
                  }}
                >
                  <div className="mb-1 font-medium">{tSource(mod.title)}</div>
                  {relIds.length === 0 ? (
                    <div className="text-[11px]" style={{ color: 'var(--yesson-text-faint)' }}>
                      {t('databases.noLinkedItems')}
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {relIds.map((rid) => {
                        const relatedRow = targetCol?.rows.find((r) => r.id === rid);
                        return (
                          <button
                            key={rid}
                            type="button"
                            data-testid={`side-panel-related-row-${rid}`}
                            onClick={() => {
                              if (targetCol && relatedRow) {
                                onOpenRelatedRow?.(targetCol.id, relatedRow.id, relatedRow.title);
                              }
                            }}
                            className="flex w-full items-center gap-1 truncate rounded-[5px] px-1.5 py-1 text-left text-[11px] yesson-hover cursor-pointer"
                            style={{ color: 'var(--yesson-text)' }}
                          >
                            <ArrowUpRight className="h-3 w-3 shrink-0 opacity-60" />
                            <span className="truncate">
                              {relatedRow?.title || t('common.untitled')}
                            </span>
                          </button>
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

      {/* Portal Property Visibility Popover */}
      {openVisProp && (
        <Popover
          open={true}
          onOpenChange={(next) => {
            if (!next) setOpenVisMenuPropId(null);
          }}
          anchorRef={{ current: visBtnRefs.current[openVisProp.id] ?? null }}
          side="bottom"
          align="start"
          data-testid={`row-prop-vis-menu-${openVisProp.name.toLowerCase().replace(/\s+/g, '-')}`}
          className="w-44 p-1"
        >
          {(['always_show', 'hide_when_empty', 'always_hide'] as const).map((opt) => {
            const currentMode = collection.rowPropertyVisibility[openVisProp.id] ?? 'always_show';
            return (
              <button
                key={opt}
                type="button"
                data-testid={`row-prop-vis-opt-${opt}`}
                onClick={() => {
                  store.setRowPropertyVisibility(collection.id, openVisProp.id, opt);
                  setOpenVisMenuPropId(null);
                }}
                className="flex w-full items-center justify-between rounded-[5px] px-2 py-1 text-left text-xs yesson-hover cursor-pointer"
                style={{
                  color: currentMode === opt ? 'var(--yesson-accent)' : 'var(--yesson-text)',
                  fontWeight: currentMode === opt ? 600 : 400,
                }}
              >
                <span>{t(VISIBILITY_LABELS[opt])}</span>
                {currentMode === opt && <span>✓</span>}
              </button>
            );
          })}
        </Popover>
      )}

      {/* Portal Property Management Menu (Rename, Change Type, Edit Options, Duplicate, Delete) */}
      {openMenuProp && (
        <PropertyMenuPopover
          open={true}
          onOpenChange={(next) => {
            if (!next) setOpenPropMenuId(null);
          }}
          anchorRef={{ current: propLabelRefs.current[openMenuProp.id] ?? null }}
          collection={collection}
          allCollections={store.collections}
          property={openMenuProp}
          isLocked={isLocked || collection.isLocked}
          onUpdateProperty={(patch) => store.updateProperty(collection.id, openMenuProp.id, patch)}
          onDuplicateProperty={() => store.duplicateProperty(collection.id, openMenuProp.id)}
          onDeleteProperty={() => store.deleteProperty(collection.id, openMenuProp.id)}
          onAddSelectOption={(name, color) =>
            store.addSelectOption(collection.id, openMenuProp.id, name, color)
          }
          onUpdateSelectOption={(optId, patch) =>
            store.updateSelectOption(collection.id, openMenuProp.id, optId, patch)
          }
          onDeleteSelectOption={(optId) =>
            store.deleteSelectOption(collection.id, openMenuProp.id, optId)
          }
          onEditFormula={() =>
            setFormulaEditTarget({
              property: openMenuProp,
              anchorEl: propLabelRefs.current[openMenuProp.id] ?? null,
            })
          }
        />
      )}

      {formulaEditTarget && (
        <FormulaEditorPopover
          property={formulaEditTarget.property}
          properties={collection.properties}
          sampleRow={evalRow.row}
          anchorEl={formulaEditTarget.anchorEl}
          onSave={(expression) =>
            store.updateProperty(collection.id, formulaEditTarget.property.id, {
              config: { expression },
            })
          }
          onClose={() => setFormulaEditTarget(null)}
        />
      )}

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
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {showHidden ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
            <span>
              {showHidden
                ? t('databases.hideCountHiddenCount', { count: hiddenProps.length })
                : `${hiddenProps.length} hidden ${hiddenProps.length === 1 ? 'property' : 'properties'}`}
            </span>
          </button>
          {showHidden && (
            <div
              className="mt-0.5 space-y-0.5 border-l-2 pl-2"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              {hiddenProps.map(renderPropertyRow)}
            </div>
          )}
        </div>
      )}

      {/* Portal Add Property Popover (zero raw <select>) */}
      {!isLocked && !collection.isLocked && (
        <div className="mt-1.5 px-2">
          <button
            ref={addPropBtnRef}
            type="button"
            data-testid="row-add-property-btn"
            onClick={() => setAddPropOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] yesson-hover cursor-pointer"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <Plus className="h-3 w-3" /> {t('databases.addAProperty')}
          </button>
          <AddPropertyPopover
            open={addPropOpen}
            onOpenChange={setAddPropOpen}
            anchorRef={addPropBtnRef}
            onSelectType={(type, name) => store.addProperty(collection.id, { name, type })}
          />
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
  const { t } = useI18n();
  if (templates.length === 0) return null;
  return (
    <div
      data-testid="empty-row-template-picker"
      className="mb-4 rounded-[8px] border border-dashed p-3 text-xs"
      style={{
        borderColor: 'var(--yesson-border)',
        backgroundColor: 'var(--yesson-bg-subtle)',
      }}
    >
      <div className="mb-2 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
        {t('databases.pressEnterToContinueWithAn')}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {templates.map((tmpl) => (
          <button
            key={tmpl.id}
            type="button"
            data-testid={`apply-template-btn-${tmpl.id}`}
            onClick={() => onApplyTemplate(tmpl)}
            className="inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-xs font-medium shadow-2xs transition yesson-hover cursor-pointer"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg)',
              color: 'var(--yesson-text)',
            }}
          >
            <span>{tmpl.icon ?? <FileText className="h-3.5 w-3.5" />}</span>
            <span>{tmpl.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
