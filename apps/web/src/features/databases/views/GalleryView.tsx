import { useVirtualizer } from '@tanstack/react-virtual';
import type { PropertyOptionColor } from '@yesson/contracts';
import { DropdownMenu, DropdownMenuItem, Tooltip } from '@yesson/ui';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Image as ImageIcon,
  MoreHorizontal,
  MoveVertical,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { WorkspacePerson } from '../../../types/inbox';
import { PropertyEditor } from '../PropertyEditor';
import { groupEvaluatedRows } from '../query-client';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientGroupBucket,
  type ClientPropertyDef,
  type EvaluatedRow,
  OPTION_COLOR_CLASSES,
} from '../types';
import { useI18n } from '../../../lib/i18n/I18nProvider';
import { groupLabel } from './group-label';

const GALLERY_VIRTUAL_THRESHOLD = 40;

type GalleryVirtualRow =
  | { kind: 'group-header'; bucket: ClientGroupBucket; collapsed: boolean }
  | {
      kind: 'card-row';
      key: string;
      cards: readonly EvaluatedRow[];
      appendAddButton?: { label: string; initialProps?: Record<string, unknown> | undefined };
    };

function resolveGalleryColumns(width: number, cardSize: 'small' | 'medium' | 'large'): number {
  if (cardSize === 'small') {
    if (width >= 768) return 4;
    if (width >= 640) return 3;
    return 2;
  }
  if (cardSize === 'large') {
    return width >= 640 ? 2 : 1;
  }
  if (width >= 1024) return 3;
  if (width >= 640) return 2;
  return 1;
}

function VirtualizedGalleryGrid({
  virtualRows,
  gridClass,
  estimatedRowHeight,
  renderCard,
  onToggleGroup,
  onAddRow,
}: {
  virtualRows: readonly GalleryVirtualRow[];
  gridClass: string;
  estimatedRowHeight: number;
  renderCard: (evalRow: EvaluatedRow) => React.ReactNode;
  onToggleGroup: (key: string) => void;
  onAddRow: (initialProps?: Record<string, unknown>) => void;
}) {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const virtualizer = useVirtualizer({
    count: virtualRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) =>
      virtualRows[index]?.kind === 'group-header' ? 38 : estimatedRowHeight,
    overscan: 3,
    initialRect: { width: 960, height: 640 },
  });

  return (
    <div
      ref={scrollRef}
      data-testid="gallery-virtual-scroll-container"
      className="max-h-[680px] overflow-y-auto pr-1"
    >
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((vItem) => {
          const item = virtualRows[vItem.index];
          if (!item) return null;
          return (
            <div
              key={vItem.key}
              data-index={vItem.index}
              ref={virtualizer.measureElement}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${vItem.start}px)`,
              }}
            >
              {item.kind === 'group-header' ? (
                <div className="mb-2.5 flex items-center gap-2 pt-1 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => onToggleGroup(item.bucket.key)}
                    className="rounded p-0.5 yesson-hover cursor-pointer"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {item.collapsed ? (
                      <ChevronRight className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 ${OPTION_COLOR_CLASSES[item.bucket.color].bg} ${OPTION_COLOR_CLASSES[item.bucket.color].text}`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${OPTION_COLOR_CLASSES[item.bucket.color].dot}`}
                    />
                    {groupLabel(item.bucket, t)}
                  </span>
                  <span
                    className="font-mono text-[11px]"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {item.bucket.rows.length}
                  </span>
                </div>
              ) : (
                <div className={`grid gap-3.5 pb-3.5 ${gridClass}`}>
                  {item.cards.map(renderCard)}
                  {item.appendAddButton && (
                    <button
                      type="button"
                      data-testid="gallery-new-card-btn"
                      onClick={() => onAddRow(item.appendAddButton?.initialProps)}
                      className="flex min-h-[140px] flex-col items-center justify-center gap-1.5 rounded-[10px] border border-dashed text-xs font-medium transition yesson-hover cursor-pointer"
                      style={{
                        borderColor: 'var(--yesson-border-strong)',
                        color: 'var(--yesson-text-muted)',
                      }}
                    >
                      <Plus className="h-4 w-4" />
                      <span>{item.appendAddButton.label}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface GalleryViewProps {
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  visibleProperties: readonly ClientPropertyDef[];
  people: readonly WorkspacePerson[];
  startOfWeek?: 'monday' | 'sunday';
  workspaceId?: string;
  apiBaseUrl?: string;
  onUpdateRow: (
    rowId: string,
    patch: { title?: string; coverPosition?: number; properties?: Record<string, unknown> },
  ) => void;
  onAddRow: (initialProps?: Record<string, unknown>) => void;
  onDuplicateRow?: ((rowId: string) => void) | undefined;
  onDeleteRow?: ((rowId: string) => void) | undefined;
  onAddSelectOption: (
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string } | null;
  onOpenRow: (rowId: string) => void;
  onOpenRelatedRow?: ((collectionId: string, rowId: string, title: string) => void) | undefined;
  onEditFormula: (property: ClientPropertyDef, anchorEl?: HTMLElement | null) => void;
}

function isImageCover(cover: string): boolean {
  return (
    cover.startsWith('http://') ||
    cover.startsWith('https://') ||
    cover.startsWith('data:image/') ||
    cover.startsWith('/') ||
    cover.startsWith('blob:')
  );
}

export function GalleryView({
  collection,
  allCollections,
  view,
  rows,
  visibleProperties,
  people,
  startOfWeek = 'monday',
  workspaceId = '',
  apiBaseUrl = '',
  onUpdateRow,
  onAddRow,
  onDuplicateRow,
  onDeleteRow,
  onAddSelectOption,
  onOpenRow,
  onOpenRelatedRow,
  onEditFormula,
}: GalleryViewProps) {
  const { t } = useI18n();
  const [repositioningRowId, setRepositioningRowId] = useState<string | null>(null);
  const [repositionDraft, setRepositionDraft] = useState<number>(50);
  const [dragStartY, setDragStartY] = useState<number | null>(null);
  const [dragStartPos, setDragStartPos] = useState<number>(50);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [cardMenuRowId, setCardMenuRowId] = useState<string | null>(null);
  const cardMenuRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const dragRafRef = useRef<number | null>(null);
  const galleryRootRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(960);

  const shouldVirtualize = rows.length > GALLERY_VIRTUAL_THRESHOLD;

  useEffect(() => {
    if (!shouldVirtualize) return;
    const el = galleryRootRef.current;
    if (!el) return;
    const updateWidth = () => {
      if (el.clientWidth > 0) setContainerWidth(el.clientWidth);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [shouldVirtualize]);

  const gridClass =
    view.settings.cardSize === 'small'
      ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4'
      : view.settings.cardSize === 'large'
        ? 'grid-cols-1 sm:grid-cols-2'
        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';

  const previewHeightClass =
    view.settings.cardSize === 'small'
      ? 'h-28'
      : view.settings.cardSize === 'large'
        ? 'h-48'
        : 'h-36';

  const cardProperties = visibleProperties.filter((p) => !p.isPrimary);
  const filesProp = collection.properties.find((p) => p.type === 'files');
  const fitImage = view.settings.fitImage;

  const groupedBuckets = useMemo(() => {
    if (!view.groupBy) return null;
    return groupEvaluatedRows(rows, view.groupBy, null, collection.properties);
  }, [rows, view.groupBy, collection.properties]);

  const virtualGalleryRows = useMemo<GalleryVirtualRow[]>(() => {
    if (!shouldVirtualize) return [];
    const cols = resolveGalleryColumns(containerWidth, view.settings.cardSize);
    const out: GalleryVirtualRow[] = [];
    const pushChunked = (
      prefix: string,
      list: readonly EvaluatedRow[],
      initialProps?: Record<string, unknown>,
    ) => {
      for (let i = 0; i < list.length; i += cols) {
        const chunk = list.slice(i, i + cols);
        const isLast = i + cols >= list.length;
        const fitsInRow = isLast && chunk.length < cols;
        out.push({
          kind: 'card-row',
          key: `${prefix}-${i}`,
          cards: chunk,
          ...(fitsInRow ? { appendAddButton: { label: t('common.newPage'), initialProps } } : {}),
        });
      }
      if (list.length === 0 || list.length % cols === 0) {
        out.push({
          kind: 'card-row',
          key: `${prefix}-add`,
          cards: [],
          appendAddButton: { label: t('common.newPage'), initialProps },
        });
      }
    };

    if (groupedBuckets) {
      for (const bucket of groupedBuckets) {
        const collapsed = Boolean(collapsedGroups[bucket.key]);
        out.push({ kind: 'group-header', bucket, collapsed });
        if (!collapsed) {
          pushChunked(
            bucket.key,
            bucket.rows,
            view.groupBy ? { [view.groupBy.property_id]: bucket.value } : undefined,
          );
        }
      }
    } else {
      pushChunked('all', rows);
    }
    return out;
  }, [
    shouldVirtualize,
    containerWidth,
    view.settings.cardSize,
    view.groupBy,
    groupedBuckets,
    collapsedGroups,
    rows,
    t,
  ]);

  const renderCard = (evalRow: EvaluatedRow) => {
    const { row } = evalRow;
    const isRepositioning = repositioningRowId === row.id;
    const activePos = isRepositioning ? repositionDraft : row.coverPosition;
    const firstFile =
      filesProp && Array.isArray(row.properties[filesProp.id])
        ? (row.properties[filesProp.id] as Array<{ name?: string; url?: string }>)[0]
        : null;

    return (
      <div
        key={row.id}
        data-testid={`gallery-card-${row.id}`}
        onClick={() => {
          if (!isRepositioning) onOpenRow(row.id);
        }}
        className="group relative flex cursor-pointer flex-col overflow-hidden rounded-[10px] border shadow-2xs transition hover:shadow-md"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg)',
          color: 'var(--yesson-text)',
        }}
      >
        {/* Hover ··· menu */}
        {!isRepositioning && (
          <button
            ref={(el) => {
              cardMenuRefs.current[row.id] = el;
            }}
            type="button"
            aria-label={t('databases.cardActions')}
            onClick={(e) => {
              e.stopPropagation();
              setCardMenuRowId((prev) => (prev === row.id ? null : row.id));
            }}
            className="absolute left-2 top-2 z-10 hidden rounded-[5px] border p-1 shadow-xs yesson-hover group-hover:inline-flex cursor-pointer"
            style={{
              backgroundColor: 'var(--yesson-bg-elevated)',
              borderColor: 'var(--yesson-border)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        )}

        {/* Card Preview Area */}
        {view.settings.cardPreview !== 'none' && (
          <div
            data-testid={`gallery-card-preview-${row.id}`}
            data-preview-mode={view.settings.cardPreview}
            data-cover-position={activePos}
            className={`relative w-full overflow-hidden border-b ${previewHeightClass}`}
            style={{
              borderColor: 'var(--yesson-border-subtle)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
            onPointerDown={(e) => {
              if (!isRepositioning) return;
              e.stopPropagation();
              setDragStartY(e.clientY);
              setDragStartPos(repositionDraft);
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!isRepositioning || dragStartY === null) return;
              e.stopPropagation();
              const dy = e.clientY - dragStartY;
              const nextPos = Math.max(0, Math.min(100, Math.round(dragStartPos - dy * 0.6)));
              if (dragRafRef.current === null) {
                dragRafRef.current = window.requestAnimationFrame(() => {
                  dragRafRef.current = null;
                  setRepositionDraft(nextPos);
                });
              }
            }}
            onPointerUp={(e) => {
              if (!isRepositioning) return;
              e.stopPropagation();
              if (dragRafRef.current !== null) {
                window.cancelAnimationFrame(dragRafRef.current);
                dragRafRef.current = null;
              }
              setDragStartY(null);
            }}
          >
            {view.settings.cardPreview === 'page_cover' && (
              <>
                {row.cover ? (
                  isImageCover(row.cover) ? (
                    <img
                      src={row.cover}
                      alt={row.title || t('databases.pageCover')}
                      draggable={false}
                      data-testid={`gallery-cover-img-${row.id}`}
                      className={`h-full w-full select-none ${fitImage ? 'object-contain' : 'object-cover'}`}
                      style={{ objectPosition: `50% ${activePos}%` }}
                    />
                  ) : (
                    <div
                      data-testid={`gallery-cover-banner-${row.id}`}
                      className="h-full w-full"
                      style={{
                        background: row.cover,
                        backgroundSize: fitImage ? 'contain' : 'cover',
                        backgroundRepeat: 'no-repeat',
                        backgroundPosition: `50% ${activePos}%`,
                      }}
                    />
                  )
                ) : (
                  <div
                    className="flex h-full w-full items-center justify-center"
                    style={{ color: 'var(--yesson-text-faint)' }}
                  >
                    <ImageIcon className="h-7 w-7" />
                  </div>
                )}

                {row.cover && !isRepositioning && (
                  <button
                    type="button"
                    data-testid={`gallery-reposition-btn-${row.id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setRepositioningRowId(row.id);
                      setRepositionDraft(row.coverPosition);
                    }}
                    className="absolute right-2 top-2 hidden items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium backdrop-blur-xs transition-opacity hover:opacity-90 group-hover:inline-flex cursor-pointer"
                    style={{
                      backgroundColor: 'rgba(0, 0, 0, 0.65)',
                      color: 'var(--yesson-accent-fg)',
                    }}
                  >
                    <MoveVertical className="h-3 w-3" />
                    {t('page.reposition')}
                  </button>
                )}

                {isRepositioning && (
                  <div
                    data-testid={`gallery-reposition-bar-${row.id}`}
                    onClick={(e) => e.stopPropagation()}
                    className="absolute inset-x-2 bottom-2 flex items-center gap-1.5 rounded-md px-2 py-1 text-[10px] backdrop-blur-xs"
                    style={{
                      backgroundColor: 'rgba(0, 0, 0, 0.75)',
                      color: 'var(--yesson-accent-fg)',
                    }}
                  >
                    <span className="shrink-0">Y: {repositionDraft}%</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      data-testid={`gallery-reposition-slider-${row.id}`}
                      value={repositionDraft}
                      onChange={(e) => setRepositionDraft(Number(e.target.value))}
                      className="h-1 flex-1 accent-[#2383e2]"
                    />
                    <Tooltip content={t('page.savePosition')} side="top">
                      <button
                        type="button"
                        data-testid={`gallery-reposition-save-${row.id}`}
                        onClick={() => {
                          onUpdateRow(row.id, { coverPosition: repositionDraft });
                          setRepositioningRowId(null);
                        }}
                        className="rounded px-1.5 py-0.5 font-medium cursor-pointer"
                        style={{
                          backgroundColor: 'var(--yesson-accent-bg)',
                          color: 'var(--yesson-accent-fg)',
                        }}
                        aria-label={t('page.savePosition')}
                      >
                        <Check className="h-3 w-3" />
                      </button>
                    </Tooltip>
                    <Tooltip content={t('common.cancel')} side="top">
                      <button
                        type="button"
                        onClick={() => setRepositioningRowId(null)}
                        className="rounded px-1 py-0.5 transition-opacity hover:opacity-85 cursor-pointer"
                        style={{
                          backgroundColor: 'rgba(255, 255, 255, 0.15)',
                          color: 'var(--yesson-accent-fg)',
                        }}
                        aria-label={t('common.cancel')}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Tooltip>
                  </div>
                )}
              </>
            )}

            {/* Clean page content preview — removed literal "Page content" dev label! */}
            {view.settings.cardPreview === 'page_content' && (
              <div
                data-testid={`gallery-content-preview-${row.id}`}
                className="flex h-full flex-col justify-start p-3 text-xs"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <p className="line-clamp-6 leading-relaxed">
                  {row.contentSnippet || (
                    <span className="italic" style={{ color: 'var(--yesson-text-faint)' }}>
                      {t('databases.emptyPage')}
                    </span>
                  )}
                </p>
              </div>
            )}

            {view.settings.cardPreview === 'files' && (
              <div
                data-testid={`gallery-files-preview-${row.id}`}
                className="flex h-full w-full items-center justify-center p-2"
              >
                {firstFile ? (
                  firstFile.url && isImageCover(firstFile.url) ? (
                    <img
                      src={firstFile.url}
                      alt={firstFile.name ?? t('databases.attachment')}
                      className={`h-full w-full rounded ${fitImage ? 'object-contain' : 'object-cover'}`}
                    />
                  ) : (
                    <div
                      className="truncate rounded-md border px-2.5 py-1.5 text-xs font-medium"
                      style={{
                        borderColor: 'var(--yesson-border)',
                        backgroundColor: 'var(--yesson-bg)',
                        color: 'var(--yesson-text)',
                      }}
                    >
                      📎 {firstFile.name ?? firstFile.url ?? t('databases.file')}
                    </div>
                  )
                ) : (
                  <span className="text-[11px]" style={{ color: 'var(--yesson-text-faint)' }}>
                    {t('databases.noFilesAttached')}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* Card Body — ALL visible properties (removed .slice(0, 4) cap!) */}
        <div className="flex flex-1 flex-col gap-1.5 p-3">
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            {row.icon && <span>{row.icon}</span>}
            <span className="truncate">{row.title || t('common.untitled')}</span>
          </div>

          {cardProperties.length > 0 && (
            <div className="mt-0.5 space-y-1" onClick={(e) => e.stopPropagation()}>
              {cardProperties.map((prop) => (
                <div key={prop.id} className="flex items-center justify-between gap-2 text-xs">
                  <span
                    className="shrink-0 text-[10px]"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {prop.name}
                  </span>
                  <div className="min-w-0 flex-1">
                    <PropertyEditor
                      collection={collection}
                      allCollections={allCollections}
                      evalRow={evalRow}
                      property={prop}
                      people={people}
                      compact
                      startOfWeek={startOfWeek}
                      workspaceId={workspaceId}
                      apiBaseUrl={apiBaseUrl}
                      onUpdateRow={(patch) => onUpdateRow(row.id, patch)}
                      onAddSelectOption={onAddSelectOption}
                      onOpenRelatedRow={onOpenRelatedRow}
                      onEditFormula={onEditFormula}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      ref={galleryRootRef}
      data-testid="db-gallery-view"
      data-card-size={view.settings.cardSize}
      data-card-preview={view.settings.cardPreview}
      data-fit-image={fitImage ? 'true' : 'false'}
      className="p-4"
    >
      {shouldVirtualize ? (
        <VirtualizedGalleryGrid
          virtualRows={virtualGalleryRows}
          gridClass={gridClass}
          estimatedRowHeight={
            (view.settings.cardPreview === 'none'
              ? 0
              : view.settings.cardSize === 'small'
                ? 112
                : view.settings.cardSize === 'large'
                  ? 192
                  : 144) +
            60 +
            cardProperties.length * 24
          }
          renderCard={renderCard}
          onToggleGroup={(key) => setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }))}
          onAddRow={onAddRow}
        />
      ) : groupedBuckets ? (
        <div className="space-y-5">
          {groupedBuckets.map((bucket) => {
            const collapsed = Boolean(collapsedGroups[bucket.key]);
            const cls = OPTION_COLOR_CLASSES[bucket.color];
            return (
              <div key={bucket.key}>
                <div className="mb-2.5 flex items-center gap-2 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedGroups((prev) => ({ ...prev, [bucket.key]: !collapsed }))
                    }
                    className="rounded p-0.5 yesson-hover cursor-pointer"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {collapsed ? (
                      <ChevronRight className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 ${cls.bg} ${cls.text}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${cls.dot}`} />
                    {groupLabel(bucket, t)}
                  </span>
                  <span
                    className="font-mono text-[11px]"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {bucket.rows.length}
                  </span>
                </div>
                {!collapsed && (
                  <div className={`grid gap-3.5 ${gridClass}`}>
                    {bucket.rows.map(renderCard)}
                    <button
                      type="button"
                      onClick={() =>
                        onAddRow(
                          view.groupBy ? { [view.groupBy.property_id]: bucket.value } : undefined,
                        )
                      }
                      className="flex min-h-[140px] flex-col items-center justify-center gap-1.5 rounded-[10px] border border-dashed text-xs font-medium transition yesson-hover cursor-pointer"
                      style={{
                        borderColor: 'var(--yesson-border-strong)',
                        color: 'var(--yesson-text-muted)',
                      }}
                    >
                      <Plus className="h-4 w-4" />
                      <span>{t('common.newPage')}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className={`grid gap-3.5 ${gridClass}`}>
          {rows.map(renderCard)}
          <button
            type="button"
            data-testid="gallery-new-card-btn"
            onClick={() => onAddRow()}
            className="flex min-h-[140px] flex-col items-center justify-center gap-1.5 rounded-[10px] border border-dashed text-xs font-medium transition yesson-hover cursor-pointer"
            style={{
              borderColor: 'var(--yesson-border-strong)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            <Plus className="h-4 w-4" />
            <span>{t('common.newPage')}</span>
          </button>
        </div>
      )}

      {cardMenuRowId && (
        <DropdownMenu
          open={true}
          onOpenChange={(next) => {
            if (!next) setCardMenuRowId(null);
          }}
          anchorRef={{ current: cardMenuRefs.current[cardMenuRowId] ?? null }}
          align="start"
        >
          <DropdownMenuItem
            onClick={() => {
              onOpenRow(cardMenuRowId);
              setCardMenuRowId(null);
            }}
          >
            {t('databases.openInPeek')}
          </DropdownMenuItem>
          {onDuplicateRow && (
            <DropdownMenuItem
              icon={<Copy className="h-3.5 w-3.5" />}
              onClick={() => {
                onDuplicateRow(cardMenuRowId);
                setCardMenuRowId(null);
              }}
            >
              {t('common.duplicate')}
            </DropdownMenuItem>
          )}
          {onDeleteRow && (
            <DropdownMenuItem
              destructive
              icon={<Trash2 className="h-3.5 w-3.5" />}
              onClick={() => {
                onDeleteRow(cardMenuRowId);
                setCardMenuRowId(null);
              }}
            >
              {t('databases.delete')}
            </DropdownMenuItem>
          )}
        </DropdownMenu>
      )}
    </div>
  );
}
