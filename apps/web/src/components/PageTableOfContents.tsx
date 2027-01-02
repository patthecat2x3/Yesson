import { blockVirtualizeKey, type Editor, extractDocumentHeadings } from '@yesson/editor';
import { pushEscapeHandler } from '@yesson/ui';
import { List } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useEditorSettled } from '../hooks/useEditorSettled';
import { useI18n } from '../lib/i18n/I18nProvider';

const MAX_HEADING_LEVEL = 3;
/** A heading counts as reached once it enters this top part of the visible page. */
const ACTIVE_ZONE = 0.25;
const JUMP_TOP_OFFSET_PX = 24;
const JUMP_SETTLE_MS = 900;
const RAIL_BAR_WIDTHS = [16, 12, 8] as const;

export interface PageHeading {
  blockId: string;
  level: number;
  text: string;
}

/** Non-empty H1–H3 headings, including toggle headings, in reading order. */
export function extractPageHeadings(doc: Editor['state']['doc']): PageHeading[] {
  return extractDocumentHeadings(doc)
    .filter((h) => h.level <= MAX_HEADING_LEVEL && h.blockId !== '')
    .map(({ blockId, level, text }) => ({ blockId, level, text }));
}

/**
 * The last heading at or above `line`. `tops` holds only headings that are on the page now: long
 * documents leave out far-away blocks, so the heading before the first one present may be the answer.
 */
export function findActiveHeading(
  headings: readonly PageHeading[],
  tops: ReadonlyMap<string, number>,
  line: number,
): string | null {
  let firstPresent = -1;
  let active = -1;
  headings.forEach((heading, index) => {
    const top = tops.get(heading.blockId);
    if (top === undefined) return;
    if (firstPresent === -1) firstPresent = index;
    if (top <= line) active = index;
  });
  if (firstPresent === -1) return null;
  if (active === -1) active = Math.max(0, firstPresent - 1);
  return headings[active]?.blockId ?? null;
}

function findScrollRoot(el: HTMLElement): HTMLElement | null {
  for (let cur = el.parentElement; cur; cur = cur.parentElement) {
    const { overflowY } = window.getComputedStyle(cur);
    if (overflowY === 'auto' || overflowY === 'scroll') return cur;
  }
  return null;
}

function findHeadingElements(
  editor: Editor,
  headings: readonly PageHeading[],
): Map<string, HTMLElement> {
  const wanted = new Set(headings.map((h) => h.blockId));
  const found = new Map<string, HTMLElement>();
  for (const el of editor.view.dom.querySelectorAll<HTMLElement>('[data-block-id]')) {
    const id = el.dataset['blockId'];
    if (id && wanted.has(id) && !found.has(id)) found.set(id, el);
  }
  return found;
}

/** Scrolls to a heading, or to the closed toggle that contains it. */
function scrollToHeading(editor: Editor, blockId: string) {
  const { doc } = editor.state;
  const target = extractDocumentHeadings(doc).find((h) => h.blockId === blockId);
  if (!target) return;
  const virtualization = blockVirtualizeKey.getState(editor.state);
  if (virtualization?.enabled) {
    // Bring the block onto the page first; far-away blocks have no element to scroll to.
    editor.view.dispatch(
      editor.state.tr
        .setMeta(blockVirtualizeKey, { centerIndex: doc.resolve(target.pos).index(0) })
        .setMeta('addToHistory', false),
    );
  }
  let el = findHeadingElements(editor, [target]).get(blockId) ?? null;
  while (el && el !== editor.view.dom && el.getClientRects().length === 0) el = el.parentElement;
  if (!el || el === editor.view.dom) return;

  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const behavior = virtualization?.enabled || reduceMotion ? 'auto' : 'smooth';
  const root = findScrollRoot(editor.view.dom);
  if (!root) {
    el.scrollIntoView({ behavior, block: 'start' });
    return;
  }
  const delta = el.getBoundingClientRect().top - root.getBoundingClientRect().top;
  root.scrollTo({ top: root.scrollTop + delta - JUMP_TOP_OFFSET_PX, behavior });
}

export interface PageTableOfContentsProps {
  editor: Editor | null;
  /** `rail`: thin bars at the page edge that open on hover. `pill`: a button that opens the list. */
  variant: 'rail' | 'pill';
}

export function PageTableOfContents({ editor, variant }: PageTableOfContentsProps) {
  const { t } = useI18n();
  const [headings, setHeadings] = useState<readonly PageHeading[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const containerRef = useRef<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);
  const headingsRef = useRef(headings);
  const elementsRef = useRef<Map<string, HTMLElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const jumpUntilRef = useRef(0);

  const updateActive = useCallback(() => {
    if (!editor || editor.isDestroyed || performance.now() < jumpUntilRef.current) return;
    const root = findScrollRoot(editor.view.dom);
    const rootTop = root ? root.getBoundingClientRect().top : 0;
    const rootHeight = root ? root.clientHeight : window.innerHeight;
    const tops = new Map<string, number>();
    for (const [id, el] of elementsRef.current) {
      if (el.getClientRects().length > 0) tops.set(id, el.getBoundingClientRect().top);
    }
    const next = findActiveHeading(headingsRef.current, tops, rootTop + rootHeight * ACTIVE_ZONE);
    if (next) setActiveId(next);
  }, [editor]);

  useEffect(
    () => () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      elementsRef.current = new Map();
    },
    [editor],
  );

  useEditorSettled(editor, (docChanged) => {
    if (!editor) return;
    if (docChanged) {
      const next = extractPageHeadings(editor.state.doc);
      const prev = headingsRef.current;
      const same =
        next.length === prev.length &&
        next.every((h, i) => {
          const p = prev[i]!;
          return h.blockId === p.blockId && h.level === p.level && h.text === p.text;
        });
      if (!same) {
        headingsRef.current = next;
        setHeadings(next);
      }
    }
    const elements = findHeadingElements(editor, headingsRef.current);
    const prevElements = elementsRef.current;
    const sameElements =
      elements.size === prevElements.size &&
      [...elements].every(([id, el]) => prevElements.get(id) === el);
    if (!sameElements) {
      elementsRef.current = elements;
      observerRef.current?.disconnect();
      observerRef.current = null;
      if (typeof IntersectionObserver !== 'undefined' && elements.size > 0) {
        observerRef.current = new IntersectionObserver(updateActive, {
          root: findScrollRoot(editor.view.dom),
          rootMargin: `0px 0px -${(1 - ACTIVE_ZONE) * 100}% 0px`,
        });
        for (const el of elements.values()) observerRef.current.observe(el);
      }
    }
    updateActive();
  });

  useEffect(() => {
    if (!open) return;
    const releaseEscape = pushEscapeHandler(
      `page-toc-${panelId}`,
      () => {
        if (containerRef.current?.contains(document.activeElement)) triggerRef.current?.focus();
        setOpen(false);
      },
      { modal: false },
    );
    const onPointerDown = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    activeItemRef.current?.scrollIntoView?.({ block: 'nearest' });
    return () => {
      releaseEscape();
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open, panelId]);

  if (!editor || headings.length === 0) return null;

  const currentId = headings.some((h) => h.blockId === activeId) ? activeId : headings[0]!.blockId;
  const minLevel = Math.min(...headings.map((h) => h.level));
  const isRail = variant === 'rail';

  const handleJump = (blockId: string) => {
    // The clicked heading stays marked while the page moves, and at the end of a page where it
    // cannot reach the top.
    jumpUntilRef.current = performance.now() + JUMP_SETTLE_MS;
    setActiveId(blockId);
    scrollToHeading(editor, blockId);
    if (!isRail) setOpen(false);
  };

  return (
    <div className="pointer-events-none sticky top-0 z-[var(--yesson-z-sticky)] h-0 print:hidden">
      <nav
        ref={containerRef}
        aria-label={t('pageMenu.tableOfContents')}
        data-testid="page-toc"
        data-variant={variant}
        data-open={open ? 'true' : 'false'}
        className="pointer-events-auto absolute right-2"
        style={{ top: isRail ? 'min(140px, 18vh)' : 8 }}
        onPointerEnter={(e) => {
          if (isRail && e.pointerType === 'mouse') setOpen(true);
        }}
        onPointerLeave={(e) => {
          if (isRail && e.pointerType === 'mouse') setOpen(false);
        }}
        onBlur={(e) => {
          if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
        }}
      >
        <button
          ref={triggerRef}
          type="button"
          data-testid="page-toc-trigger"
          aria-label={t('pageMenu.tableOfContentsCount', { count: headings.length })}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => setOpen((v) => (isRail ? true : !v))}
          className={
            isRail
              ? 'flex max-h-[50vh] min-h-6 min-w-6 cursor-pointer flex-col items-end justify-start gap-2 overflow-hidden rounded-[6px] p-1.5'
              : 'flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2 text-[12px] font-medium'
          }
          style={
            isRail
              ? undefined
              : {
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-elevated)',
                  color: 'var(--yesson-text-muted)',
                }
          }
        >
          {isRail ? (
            headings.map((h) => (
              <span
                key={h.blockId}
                aria-hidden="true"
                data-active={h.blockId === currentId ? 'true' : undefined}
                className="block h-0.5 shrink-0 rounded-full transition-colors"
                style={{
                  width: RAIL_BAR_WIDTHS[Math.min(h.level - minLevel, 2)],
                  backgroundColor:
                    h.blockId === currentId ? 'var(--yesson-text)' : 'var(--yesson-text-faint)',
                }}
              />
            ))
          ) : (
            <>
              <List size={13} aria-hidden="true" />
              <span aria-hidden="true">{headings.length}</span>
            </>
          )}
        </button>

        {open && (
          <div
            id={panelId}
            data-testid="page-toc-panel"
            className={`yesson-animate-fade-in absolute right-0 max-h-[60vh] w-60 max-w-[calc(100vw-16px)] overflow-y-auto rounded-[10px] p-1.5 ${
              isRail ? 'top-0' : 'top-full mt-1'
            }`}
            style={{
              backgroundColor: 'var(--yesson-bg-elevated)',
              boxShadow: 'var(--yesson-shadow-popover)',
            }}
          >
            <ul>
              {headings.map((h) => {
                const active = h.blockId === currentId;
                return (
                  <li key={h.blockId}>
                    <button
                      ref={active ? activeItemRef : undefined}
                      type="button"
                      data-testid={`page-toc-item-${h.blockId}`}
                      data-heading-level={h.level}
                      aria-current={active ? 'location' : undefined}
                      onClick={() => handleJump(h.blockId)}
                      className={`yesson-hover block w-full cursor-pointer truncate rounded-[4px] py-1 pr-2 text-left text-[13px] leading-5 ${
                        active ? 'font-medium' : ''
                      }`}
                      style={{
                        paddingLeft: 8 + (h.level - minLevel) * 12,
                        color: active ? 'var(--yesson-accent)' : 'var(--yesson-text-muted)',
                      }}
                    >
                      {h.text}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </nav>
    </div>
  );
}
