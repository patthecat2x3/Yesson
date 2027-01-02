import type {
  PublicBreadcrumbItem,
  PublicPageViewResponse,
  PublicSubtreeSearchHit,
  WorkspaceSecurityPolicy,
} from '@yesson/contracts';
import { Button } from '@yesson/ui';
import {
  ChevronRight,
  Copy,
  FileText,
  Globe,
  MessageSquare,
  Pencil,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import {
  type LocalPublishedPageRecord,
  duplicatePublicPageApi,
  fetchPublicPageApi,
  loadLocalPublishedPages,
  searchPublicSubtreeApi,
} from '../lib/publish';
import { type WorkspacePageRecord, iconToShortString } from '../types/page';
import { useI18n } from '../lib/i18n/I18nProvider';

export interface PublicPageViewProps {
  slug: string;
  initialPageId?: string | null;
  resolvedTheme: 'light' | 'dark';
  pages: readonly WorkspacePageRecord[];
  getPagePlainText?: (pageId: string) => string;
  getPageDatabaseHtml?: (page: WorkspacePageRecord) => string | null;
  preferServerFetch?: boolean;
  publishedPages: Record<string, LocalPublishedPageRecord>;
  securityPoliciesByWorkspace: Record<string, WorkspaceSecurityPolicy>;
  currentUserId?: string;
  activeWorkspaceId: string;
  restrictedPageIds?: ReadonlySet<string>;
  onDuplicateLocally?: (sourcePageId: string, includeSubpages: boolean) => string | null;
  onExitPublicView: () => void;
}

function escapeSimpleHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function PublicPageView({
  slug,
  initialPageId = null,
  resolvedTheme,
  pages,
  getPagePlainText,
  getPageDatabaseHtml,
  preferServerFetch = false,
  publishedPages,
  securityPoliciesByWorkspace,
  currentUserId,
  activeWorkspaceId,
  restrictedPageIds,
  onDuplicateLocally,
  onExitPublicView,
}: PublicPageViewProps) {
  const { t, tSource } = useI18n();
  const searchPopoverId = useId();
  const [viewedPageId, setViewedPageId] = useState<string | null>(initialPageId);
  const [serverData, setServerData] = useState<PublicPageViewResponse | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<PublicSubtreeSearchHit[]>([]);
  const [duplicateStatus, setDuplicateStatus] = useState<string | null>(null);
  const [commentInput, setCommentInput] = useState('');
  const [commentsList, setCommentsList] = useState<Array<{ id: string; text: string }>>([]);

  // Resolve local published record by slug (case-insensitive)
  const localRecord = useMemo(() => {
    const lower = slug.trim().toLowerCase();
    const merged = { ...loadLocalPublishedPages(), ...publishedPages };
    return (
      Object.values(merged).find((rec) => rec.slug.toLowerCase() === lower && rec.is_published) ??
      null
    );
  }, [slug, publishedPages]);

  // Compute strictly isolated local published subtree (zero leak of restricted/deleted/unrelated pages)
  const localResolved = useMemo(() => {
    if (!localRecord) return null;

    // Enforce expiration
    if (localRecord.expires_at && new Date(localRecord.expires_at).getTime() <= Date.now()) {
      return { error: t('publicPage.thisPublicPageLinkHasExpired') } as const;
    }

    // Enforce workspace Disable public page sharing policy
    const wsPolicy = securityPoliciesByWorkspace[localRecord.workspace_id];
    if (wsPolicy?.disable_public_page_sharing) {
      return { error: t('publicPage.publicPageNotFound') } as const;
    }

    const activePages = pages.filter((p) => !p.deletedAt);
    const rootPage = activePages.find((p) => p.id === localRecord.block_id);
    if (!rootPage) return null;

    const subtree: WorkspacePageRecord[] = [rootPage];
    const subtreeMap = new Map<string, WorkspacePageRecord>([[rootPage.id, rootPage]]);

    if (localRecord.include_subpages) {
      const queue: WorkspacePageRecord[] = [rootPage];
      while (queue.length > 0) {
        const curr = queue.shift()!;
        for (const candidate of activePages) {
          if (candidate.parentId !== curr.id) continue;
          if (restrictedPageIds?.has(candidate.id)) continue;
          if (subtreeMap.has(candidate.id)) continue;
          subtreeMap.set(candidate.id, candidate);
          subtree.push(candidate);
          queue.push(candidate);
        }
      }
    }

    const targetId = viewedPageId ?? rootPage.id;
    const targetPage = subtreeMap.get(targetId);
    if (!targetPage) {
      return { error: t('publicPage.publicPageNotFound') } as const;
    }

    // Breadcrumbs strictly from rootPage down to targetPage
    const breadcrumbs: PublicBreadcrumbItem[] = [];
    let cursor: WorkspacePageRecord | undefined = targetPage;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      breadcrumbs.unshift({
        id: cursor.id,
        title: cursor.title,
        icon: cursor.icon ? iconToShortString(cursor.icon) : null,
      });
      if (cursor.id === rootPage.id) break;
      cursor = cursor.parentId ? subtreeMap.get(cursor.parentId) : undefined;
    }

    const nowIso = new Date().toISOString();
    const children = subtree
      .filter((p) => p.parentId === targetPage.id)
      .map((p) => ({
        id: p.id,
        title: p.title,
        icon: p.icon ? iconToShortString(p.icon) : null,
        updated_at: p.updatedAt ?? nowIso,
      }));

    const robotsMeta: 'index, follow' | 'noindex, nofollow' = localRecord.allow_search_indexing
      ? 'index, follow'
      : 'noindex, nofollow';

    const targetPlain = getPagePlainText?.(targetPage.id) ?? '';
    const bodyParagraphs = targetPlain
      .split(/\n+/)
      .filter((line: string) => line.trim().length > 0)
      .map((line: string) => `<p>${escapeSimpleHtml(line)}</p>`)
      .join('');
    const dbHtml = getPageDatabaseHtml?.(targetPage) ?? '';
    const combinedHtml = [dbHtml, bodyParagraphs].filter(Boolean).join('\n');

    const payload: PublicPageViewResponse = {
      publish: {
        slug: localRecord.slug,
        root_block_id: localRecord.block_id,
        include_subpages: localRecord.include_subpages,
        allow_editing: localRecord.allow_editing,
        allow_comments: localRecord.allow_comments,
        allow_duplicate_as_template: localRecord.allow_duplicate_as_template,
        allow_search_indexing: localRecord.allow_search_indexing,
        expires_at: localRecord.expires_at,
        header_config: localRecord.header_config,
      },
      page: {
        id: targetPage.id,
        title: targetPage.title,
        icon_cover: { icon: targetPage.icon ? iconToShortString(targetPage.icon) : null },
        page_settings: {},
        html:
          combinedHtml ||
          `<p>Published read-only view of <strong>${escapeSimpleHtml(targetPage.title)}</strong>.</p>`,
        updated_at: targetPage.updatedAt ?? nowIso,
      },
      breadcrumbs,
      children,
      robots_meta: robotsMeta,
      viewer_capabilities: {
        can_edit: Boolean(localRecord.allow_editing && currentUserId && !targetPage.isLocked),
        can_comment: Boolean(localRecord.allow_comments && currentUserId),
        can_duplicate: Boolean(
          localRecord.allow_duplicate_as_template &&
          !wsPolicy?.disable_duplicate_to_other_workspaces,
        ),
      },
    };

    return { payload, subtree, subtreeMap } as const;
  }, [
    localRecord,
    pages,
    getPagePlainText,
    getPageDatabaseHtml,
    viewedPageId,
    securityPoliciesByWorkspace,
    currentUserId,
    restrictedPageIds,
    t,
  ]);

  // Fetch from server when connected to a live server or when no local record matches
  useEffect(() => {
    if (localRecord && !preferServerFetch) {
      setServerData(null);
      setServerError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setServerError(null);
    fetchPublicPageApi(slug, viewedPageId, currentUserId)
      .then((res) => {
        if (!cancelled) setServerData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setServerData(null);
          if (!localRecord) {
            setServerError(err instanceof Error ? err.message : t('publicPage.publicPageNotFound'));
          }
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, viewedPageId, currentUserId, localRecord, preferServerFetch, t]);

  const activeData: PublicPageViewResponse | null =
    preferServerFetch && serverData
      ? serverData
      : localResolved && 'payload' in localResolved
        ? localResolved.payload
        : serverData;
  const activeError: string | null =
    preferServerFetch && serverData
      ? null
      : localResolved && 'error' in localResolved
        ? localResolved.error
        : serverError;

  // Synchronize <meta name="robots"> in document.head whenever activeData updates
  useEffect(() => {
    const robotsValue = activeData?.robots_meta ?? 'noindex, nofollow';
    let meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'robots';
      document.head.appendChild(meta);
    }
    meta.content = robotsValue;
    if (activeData?.page.title) {
      document.title = activeData.page.title;
    }
    return () => {
      if (meta && meta.parentNode) {
        meta.content = 'noindex, nofollow';
      }
    };
  }, [activeData?.robots_meta, activeData?.page.title]);

  // Run subtree-scoped search
  useEffect(() => {
    const q = searchQuery.trim();
    if (!searchOpen || !q) {
      setSearchHits([]);
      return;
    }
    if (localResolved && 'subtree' in localResolved && localResolved.payload) {
      const needle = q.toLowerCase();
      const hits: PublicSubtreeSearchHit[] = [];
      const rootBreadcrumbTitle = localResolved.payload.breadcrumbs[0]?.title;
      for (const page of localResolved.subtree) {
        const plain = getPagePlainText?.(page.id) ?? '';
        const titleHit = page.title.toLowerCase().includes(needle);
        const contentHit = plain.toLowerCase().includes(needle);
        if (!titleHit && !contentHit) continue;
        hits.push({
          block_id: page.id,
          title: page.title,
          snippet: (plain || page.title).slice(0, 120),
          breadcrumb_titles: [rootBreadcrumbTitle ?? page.title],
        });
      }
      setSearchHits(hits);
      return;
    }
    let cancelled = false;
    searchPublicSubtreeApi(slug, q)
      .then((res) => {
        if (!cancelled) setSearchHits(res.hits);
      })
      .catch(() => {
        if (!cancelled) setSearchHits([]);
      });
    return () => {
      cancelled = true;
    };
  }, [searchOpen, searchQuery, localResolved, slug, getPagePlainText]);

  const navigateToSubpage = (pageId: string) => {
    setViewedPageId(pageId);
    setSearchOpen(false);
    setSearchQuery('');
    const url = new URL(window.location.href);
    if (activeData && pageId === activeData.publish.root_block_id) {
      url.searchParams.delete('page_id');
    } else {
      url.searchParams.set('page_id', pageId);
    }
    window.history.pushState({}, '', url.toString());
  };

  const handleDuplicate = async () => {
    if (!activeData) return;
    setDuplicateStatus(null);
    if (localResolved && 'payload' in localResolved && onDuplicateLocally) {
      const newId = onDuplicateLocally(
        activeData.publish.root_block_id,
        activeData.publish.include_subpages,
      );
      if (newId) {
        setDuplicateStatus(t('publicPage.duplicatedTemplateIntoYourWorkspace'));
        return;
      }
    }
    try {
      await duplicatePublicPageApi(slug, activeWorkspaceId, currentUserId);
      setDuplicateStatus(t('publicPage.duplicatedTemplateIntoYourWorkspace'));
    } catch (err) {
      setDuplicateStatus(
        err instanceof Error ? err.message : t('publicPage.unableToDuplicatePage'),
      );
    }
  };

  const headerConfig = activeData?.publish.header_config ?? {
    show_icon: true,
    show_breadcrumbs: true,
    show_search: true,
  };
  const pageIcon =
    typeof activeData?.page.icon_cover?.['icon'] === 'string'
      ? (activeData.page.icon_cover['icon'] as string)
      : null;

  return (
    <div
      data-testid="public-page-view"
      data-theme={resolvedTheme}
      data-robots-meta={activeData?.robots_meta ?? 'noindex, nofollow'}
      className="flex min-h-screen flex-col"
      style={{
        backgroundColor: 'var(--yesson-bg)',
        color: 'var(--yesson-text)',
      }}
    >
      {/* Clean Read-Only Public Header */}
      <header
        data-testid="public-page-header"
        className="sticky top-0 z-20 flex h-12 items-center justify-between gap-3 border-b px-4"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg)',
        }}
      >
        <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
          <Globe size={15} className="shrink-0 opacity-70" />
          {headerConfig.show_breadcrumbs && activeData ? (
            <nav
              aria-label={t('publicPage.publishedPageBreadcrumbs')}
              data-testid="public-breadcrumbs"
              className="flex min-w-0 items-center gap-1 overflow-hidden"
            >
              {activeData.breadcrumbs.map((crumb, idx) => (
                <span key={crumb.id} className="flex min-w-0 items-center gap-1">
                  {idx > 0 && <ChevronRight size={13} className="shrink-0 opacity-50" />}
                  <button
                    type="button"
                    data-testid={`public-breadcrumb-${crumb.id}`}
                    onClick={() => navigateToSubpage(crumb.id)}
                    className="truncate rounded px-1.5 py-0.5 text-left yesson-hover cursor-pointer"
                  >
                    {headerConfig.show_icon && crumb.icon ? `${crumb.icon} ` : ''}
                    {crumb.title}
                  </button>
                </span>
              ))}
            </nav>
          ) : (
            <span className="truncate font-medium">
              {activeData?.page.title ?? t('publicPage.publishedPage')}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {activeData && headerConfig.show_search && (
            <div className="relative">
              <button
                type="button"
                data-testid="public-search-btn"
                aria-haspopup="dialog"
                aria-expanded={searchOpen}
                aria-controls={searchOpen ? searchPopoverId : undefined}
                onClick={() => setSearchOpen((v) => !v)}
                className="flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] yesson-hover cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <Search size={13} />
                <span>{t('common.search')}</span>
              </button>

              {searchOpen && (
                <div
                  id={searchPopoverId}
                  role="dialog"
                  aria-label={t('publicPage.searchPublishedPages')}
                  data-testid="public-search-popover"
                  className="absolute right-0 top-9 z-30 w-80 rounded-lg border p-2.5 shadow-lg space-y-2"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg)',
                  }}
                >
                  <div
                    className="flex items-center gap-1.5 rounded-md border px-2 py-1"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    <Search size={13} className="opacity-65" aria-hidden="true" />
                    <input
                      type="text"
                      aria-label={t('publicPage.searchPublishedPages')}
                      autoFocus
                      data-testid="public-search-input"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={t('publicPage.searchPublishedPages2')}
                      className="w-full bg-transparent text-[12.5px] outline-none"
                    />
                    <button
                      type="button"
                      aria-label={t('common.closeSearch')}
                      onClick={() => setSearchOpen(false)}
                      className="opacity-70 hover:opacity-100 cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  </div>

                  <div
                    data-testid="public-search-results"
                    className="max-h-56 overflow-y-auto space-y-1"
                  >
                    {searchQuery.trim().length === 0 ? (
                      <div
                        className="px-2 py-2 text-[11.5px]"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        {t('publicPage.searchesStrictlyWithinThisPublishedSubtree')}
                      </div>
                    ) : searchHits.length === 0 ? (
                      <div
                        className="px-2 py-2 text-[11.5px]"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        {t('publicPage.noMatchingPublishedPages')}
                      </div>
                    ) : (
                      searchHits.map((hit) => (
                        <button
                          key={hit.block_id}
                          type="button"
                          data-testid={`public-search-hit-${hit.block_id}`}
                          onClick={() => navigateToSubpage(hit.block_id)}
                          className="flex w-full flex-col rounded-md px-2 py-1.5 text-left yesson-hover cursor-pointer"
                        >
                          <span className="text-[12.5px] font-medium truncate">{hit.title}</span>
                          <span
                            className="text-[11px] truncate"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            {hit.snippet}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeData?.viewer_capabilities.can_duplicate && (
            <Button
              variant="secondary"
              data-testid="public-duplicate-btn"
              onClick={() => void handleDuplicate()}
            >
              <Copy size={13} className="mr-1.5" />
              {t('common.duplicate')}
            </Button>
          )}

          {activeData?.viewer_capabilities.can_edit && (
            <Button variant="secondary" data-testid="public-edit-btn" onClick={onExitPublicView}>
              <Pencil size={13} className="mr-1.5" />
              {t('databases.edit')}
            </Button>
          )}

          <button
            type="button"
            data-testid="public-back-to-workspace-btn"
            onClick={onExitPublicView}
            className="rounded-md border px-2.5 py-1 text-[12px] yesson-hover cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            {t('common.backToWorkspace')}
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-10">
        {loading ? (
          <div className="text-center text-sm" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('publicPage.loadingPublishedPage')}
          </div>
        ) : activeError || !activeData ? (
          <div
            data-testid="public-page-unavailable"
            className="mx-auto max-w-md rounded-xl border p-8 text-center space-y-3"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <Globe size={28} className="mx-auto opacity-50" />
            <h1 className="text-base font-semibold">{t('publicPage.pageUnavailable')}</h1>
            <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              {activeError ? tSource(activeError) : t('publicPage.thisPublicPageDoesNotExist')}
            </p>
          </div>
        ) : (
          <article className="space-y-6">
            {duplicateStatus && (
              <div
                data-testid="public-duplicate-status"
                className="rounded-lg border px-3.5 py-2 text-xs font-medium"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-accent-subtle)',
                  color: 'var(--yesson-accent)',
                }}
              >
                {duplicateStatus}
              </div>
            )}

            <div className="space-y-2">
              {headerConfig.show_icon && pageIcon && (
                <div className="text-4xl leading-none">{pageIcon}</div>
              )}
              <h1 data-testid="public-page-title" className="text-3xl font-bold tracking-tight">
                {activeData.page.title}
              </h1>
            </div>

            <div
              data-testid="public-page-content"
              className="prose prose-sm max-w-none leading-relaxed"
              dangerouslySetInnerHTML={{ __html: activeData.page.html }}
            />

            {activeData.children.length > 0 && (
              <section
                data-testid="public-subpages-list"
                className="border-t pt-5 space-y-2"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <div
                  className="text-xs font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('publicPage.subPages')}
                </div>
                <div className="space-y-1">
                  {activeData.children.map((child) => (
                    <button
                      key={child.id}
                      type="button"
                      data-testid={`public-subpage-${child.id}`}
                      onClick={() => navigateToSubpage(child.id)}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm yesson-hover cursor-pointer"
                    >
                      <FileText size={14} className="opacity-60" />
                      <span>
                        {child.icon ? `${child.icon} ` : ''}
                        {child.title}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {activeData.publish.allow_comments && (
              <section
                data-testid="public-comments-section"
                className="border-t pt-5 space-y-3"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <div
                  className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  <MessageSquare size={13} />
                  {t('common.comments')}
                </div>
                {commentsList.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-lg border px-3 py-2 text-xs"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    {c.text}
                  </div>
                ))}
                <div className="flex gap-2">
                  <input
                    type="text"
                    aria-label={t('publicPage.addAComment')}
                    value={commentInput}
                    onChange={(e) => setCommentInput(e.target.value)}
                    placeholder={t('publicPage.addAComment2')}
                    className="flex-1 rounded-md border bg-transparent px-3 py-1.5 text-xs outline-none"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  />
                  <Button
                    variant="secondary"
                    onClick={() => {
                      const trimmed = commentInput.trim();
                      if (!trimmed) return;
                      setCommentsList((prev) => [
                        ...prev,
                        { id: String(Date.now()), text: trimmed },
                      ]);
                      setCommentInput('');
                    }}
                  >
                    {t('comments.post')}
                  </Button>
                </div>
              </section>
            )}
          </article>
        )}
      </main>
    </div>
  );
}
