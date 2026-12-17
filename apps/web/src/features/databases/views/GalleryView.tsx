import type { PropertyOptionColor } from '@yesson/contracts';
import { Check, Image as ImageIcon, MoveVertical, Plus, X } from 'lucide-react';
import { useState } from 'react';
import type { WorkspacePerson } from '../../../types/inbox';
import { PropertyEditor } from '../PropertyEditor';
import type {
  ClientCollection,
  ClientCollectionView,
  ClientPropertyDef,
  EvaluatedRow,
} from '../types';

export interface GalleryViewProps {
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  visibleProperties: readonly ClientPropertyDef[];
  people: readonly WorkspacePerson[];
  onUpdateRow: (
    rowId: string,
    patch: { title?: string; coverPosition?: number; properties?: Record<string, unknown> },
  ) => void;
  onAddRow: () => void;
  onAddSelectOption: (
    propertyId: string,
    name: string,
    color?: PropertyOptionColor,
  ) => { id: string } | null;
  onOpenRow: (rowId: string) => void;
  onEditFormula: (property: ClientPropertyDef) => void;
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
  onUpdateRow,
  onAddRow,
  onAddSelectOption,
  onOpenRow,
  onEditFormula,
}: GalleryViewProps) {
  const [repositioningRowId, setRepositioningRowId] = useState<string | null>(null);
  const [repositionDraft, setRepositionDraft] = useState<number>(50);
  const [dragStartY, setDragStartY] = useState<number | null>(null);
  const [dragStartPos, setDragStartPos] = useState<number>(50);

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

  return (
    <div
      data-testid="db-gallery-view"
      data-card-size={view.settings.cardSize}
      data-card-preview={view.settings.cardPreview}
      data-fit-image={fitImage ? 'true' : 'false'}
      className="p-4"
    >
      <div className={`grid gap-3.5 ${gridClass}`}>
        {rows.map((evalRow) => {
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
              className="group flex cursor-pointer flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-xs transition hover:border-neutral-300 hover:shadow-md dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-700"
            >
              {/* Card Preview Area */}
              {view.settings.cardPreview !== 'none' && (
                <div
                  data-testid={`gallery-card-preview-${row.id}`}
                  data-preview-mode={view.settings.cardPreview}
                  data-cover-position={activePos}
                  className={`relative w-full overflow-hidden border-b border-neutral-100 bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 ${previewHeightClass}`}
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
                    setRepositionDraft(nextPos);
                  }}
                  onPointerUp={(e) => {
                    if (!isRepositioning) return;
                    e.stopPropagation();
                    setDragStartY(null);
                  }}
                >
                  {view.settings.cardPreview === 'page_cover' && (
                    <>
                      {row.cover ? (
                        isImageCover(row.cover) ? (
                          <img
                            src={row.cover}
                            alt={row.title || 'Page cover'}
                            draggable={false}
                            data-testid={`gallery-cover-img-${row.id}`}
                            className={`h-full w-full select-none ${fitImage ? 'object-contain bg-neutral-100 dark:bg-neutral-900' : 'object-cover'}`}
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
                        <div className="flex h-full w-full items-center justify-center text-neutral-300 dark:text-neutral-700">
                          <ImageIcon className="h-7 w-7" />
                        </div>
                      )}

                      {/* Reposition Cover Controls */}
                      {row.cover && !isRepositioning && (
                        <button
                          type="button"
                          data-testid={`gallery-reposition-btn-${row.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setRepositioningRowId(row.id);
                            setRepositionDraft(row.coverPosition);
                          }}
                          className="absolute right-2 top-2 hidden items-center gap-1 rounded bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-xs hover:bg-black/80 group-hover:inline-flex"
                        >
                          <MoveVertical className="h-3 w-3" />
                          Reposition
                        </button>
                      )}

                      {isRepositioning && (
                        <div
                          data-testid={`gallery-reposition-bar-${row.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="absolute inset-x-2 bottom-2 flex items-center gap-1.5 rounded-md bg-black/75 px-2 py-1 text-[10px] text-white backdrop-blur-xs"
                        >
                          <span className="shrink-0">Y: {repositionDraft}%</span>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            data-testid={`gallery-reposition-slider-${row.id}`}
                            value={repositionDraft}
                            onChange={(e) => setRepositionDraft(Number(e.target.value))}
                            className="h-1 flex-1 accent-blue-400"
                          />
                          <button
                            type="button"
                            data-testid={`gallery-reposition-save-${row.id}`}
                            onClick={() => {
                              onUpdateRow(row.id, { coverPosition: repositionDraft });
                              setRepositioningRowId(null);
                            }}
                            className="rounded bg-blue-600 px-1.5 py-0.5 font-medium hover:bg-blue-500"
                            title="Save position"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRepositioningRowId(null)}
                            className="rounded bg-white/15 px-1 py-0.5 hover:bg-white/25"
                            title="Cancel"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </>
                  )}

                  {view.settings.cardPreview === 'page_content' && (
                    <div
                      data-testid={`gallery-content-preview-${row.id}`}
                      className="flex h-full flex-col justify-between p-3 text-xs text-neutral-600 dark:text-neutral-300"
                    >
                      <p className="line-clamp-5 leading-relaxed">
                        {row.contentSnippet || (
                          <span className="italic text-neutral-400">Empty page</span>
                        )}
                      </p>
                      <span className="text-[10px] text-neutral-400">Page content</span>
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
                            alt={firstFile.name ?? 'Attachment'}
                            className={`h-full w-full rounded ${fitImage ? 'object-contain' : 'object-cover'}`}
                          />
                        ) : (
                          <div className="truncate rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-700 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">
                            📎 {firstFile.name ?? firstFile.url ?? 'File'}
                          </div>
                        )
                      ) : (
                        <span className="text-[11px] text-neutral-400">No files attached</span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Card Body */}
              <div className="flex flex-1 flex-col gap-1.5 p-3">
                <div className="flex items-center gap-1.5 text-sm font-semibold">
                  {row.icon && <span>{row.icon}</span>}
                  <span className="truncate">{row.title || 'Untitled'}</span>
                </div>

                {cardProperties.length > 0 && (
                  <div className="mt-0.5 space-y-1" onClick={(e) => e.stopPropagation()}>
                    {cardProperties.slice(0, 4).map((prop) => (
                      <div key={prop.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="shrink-0 text-[10px] text-neutral-400">{prop.name}</span>
                        <div className="min-w-0 flex-1">
                          <PropertyEditor
                            collection={collection}
                            allCollections={allCollections}
                            evalRow={evalRow}
                            property={prop}
                            people={people}
                            compact
                            onUpdateRow={(patch) => onUpdateRow(row.id, patch)}
                            onAddSelectOption={onAddSelectOption}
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
        })}

        {/* + New Card */}
        <button
          type="button"
          data-testid="gallery-new-card-btn"
          onClick={onAddRow}
          className="flex min-h-[140px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-neutral-300 text-xs font-medium text-neutral-500 transition hover:border-blue-400 hover:bg-blue-50/40 hover:text-blue-600 dark:border-neutral-700 dark:hover:border-blue-500 dark:hover:bg-blue-950/20"
        >
          <Plus className="h-4 w-4" />
          <span>New page</span>
        </button>
      </div>
    </div>
  );
}
