import type { EffectiveSecurityPolicy } from '@yesson/contracts';
import { IconButton, Popover, Tooltip } from '@yesson/ui';
import { Clock, Globe, Lock, MessageSquare, Star, Users } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import type { LocalPublishedPageRecord } from '../lib/publish';
import {
  type ClientGeneralAccessMode,
  type ClientShareSubjectType,
  type ClientWorkspaceGroup,
  DEFAULT_WORKSPACE_GROUPS,
  type ResolvedPageShareState,
} from '../lib/sharing';
import type { ClientPermissionLevel } from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import type { PageSettingsState } from '../types/page';
import { PageMenu } from './PageMenu';
import { type ShareInvitePayload, ShareMenu } from './ShareMenu';
import { useI18n } from '../lib/i18n/I18nProvider';

export interface PageHeaderActionsProps {
  /** When true, rendered inside the DockedRightPanel top 44px header (Share, Star, ... only). */
  inRightPanel?: boolean;
  isMobile?: boolean;
  activePageTitle: string;
  activePageUpdatedAt?: string | undefined;
  workspaceId?: string | undefined;
  activePageId?: string | undefined;
  canManageConnections?: boolean | undefined;
  isLocalOnlyMode?: boolean | undefined;
  onOpenConnectionsSettings?: (() => void) | undefined;
  pageSettings: PageSettingsState;
  isLocked: boolean;
  docStats: { words: number; chars: number; blocks: number };
  onChangeSettings: (patch: Partial<PageSettingsState>) => void;
  onToggleLock: () => void;
  onCopyLink: () => void;
  onCopyPageContents?: (() => void) | undefined;
  onDuplicatePage: () => void;
  onDuplicatePageToWorkspace?: (() => void) | undefined;
  onTranslatePage?: (() => void) | undefined;
  onOpenMoveModal: () => void;
  onOpenHistory: () => void;
  onOpenAnalytics?: (() => void) | undefined;
  onExportMarkdown: () => void;
  onExportHtml: () => void;
  onExportPdf?: (() => void) | undefined;
  pdfExportAvailable?: boolean | undefined;
  pdfExportUnavailableReason?: string | null | undefined;
  onOpenBulkExport?: (() => void) | undefined;
  onOpenImport?: (() => void) | undefined;
  onDeleteToTrash: () => void;
  splitView: boolean;
  onToggleSplitView: () => void;
  localGraphOpen?: boolean | undefined;
  onToggleLocalGraph?: (() => void) | undefined;
  currentUser?: WorkspacePerson | undefined;
  people?: readonly WorkspacePerson[] | undefined;
  permissionLevel?: ClientPermissionLevel | undefined;
  suggestingMode?: boolean | undefined;
  onToggleSuggestingMode?: (() => void) | undefined;
  commentsOpen?: boolean | undefined;
  openCommentCount?: number | undefined;
  onToggleComments?: (() => void) | undefined;
  updatesOpen?: boolean | undefined;
  onToggleUpdates?: (() => void) | undefined;
  shareState?: ResolvedPageShareState | undefined;
  groups?: readonly ClientWorkspaceGroup[] | undefined;
  onShareOpen?: (() => void) | undefined;
  onShareInvite?: ((payload: ShareInvitePayload) => void) | undefined;
  onShareUpdateEntryLevel?:
    | ((
        subjectType: ClientShareSubjectType,
        subjectId: string,
        level: ClientPermissionLevel,
      ) => void)
    | undefined;
  onShareRemoveEntry?:
    ((subjectType: ClientShareSubjectType, subjectId: string) => void) | undefined;
  onShareUpdateGeneralAccess?:
    ((mode: ClientGeneralAccessMode, level: ClientPermissionLevel | null) => void) | undefined;
  onShareToggleRestrictAccess?: ((restrict: boolean) => void) | undefined;
  securityPolicy?: EffectiveSecurityPolicy | undefined;
  isPageVerified?: boolean | undefined;
  onOpenVerifyPage?: (() => void) | undefined;
  publishState?: LocalPublishedPageRecord | null | undefined;
  onPublishUpdate?:
    | ((patch: {
        slug?: string;
        is_published?: boolean;
        include_subpages?: boolean;
        allow_editing?: boolean;
        allow_comments?: boolean;
        allow_duplicate_as_template?: boolean;
        allow_search_indexing?: boolean;
        expires_at?: string | null;
        header_config?: {
          show_icon?: boolean;
          show_breadcrumbs?: boolean;
          show_search?: boolean;
        };
      }) => void)
    | undefined;
  onUnpublish?: (() => void) | undefined;
  onOpenPublicSlug?: ((slug: string) => void) | undefined;
  isAvailableOffline?: boolean | undefined;
  includeSubpagesOffline?: boolean | undefined;
  activePageSubpageCount?: number | undefined;
  onToggleAvailableOffline?: (() => void) | undefined;
  onToggleIncludeSubpagesOffline?: (() => void) | undefined;
}

export function PageHeaderActions({
  inRightPanel = false,
  isMobile = false,
  activePageTitle,
  activePageUpdatedAt,
  workspaceId,
  activePageId,
  canManageConnections = true,
  isLocalOnlyMode = false,
  onOpenConnectionsSettings,
  pageSettings,
  isLocked,
  docStats,
  onChangeSettings,
  onToggleLock,
  onCopyLink,
  onCopyPageContents,
  onDuplicatePage,
  onDuplicatePageToWorkspace,
  onTranslatePage,
  onOpenMoveModal,
  onOpenHistory,
  onOpenAnalytics,
  onExportMarkdown,
  onExportHtml,
  onExportPdf,
  pdfExportAvailable = true,
  pdfExportUnavailableReason = null,
  onOpenBulkExport,
  onOpenImport,
  onDeleteToTrash,
  splitView,
  onToggleSplitView,
  localGraphOpen = false,
  onToggleLocalGraph,
  currentUser,
  people = [],
  permissionLevel = 'full_access',
  suggestingMode = false,
  onToggleSuggestingMode,
  commentsOpen = false,
  openCommentCount = 0,
  onToggleComments,
  updatesOpen = false,
  onToggleUpdates,
  shareState,
  groups = DEFAULT_WORKSPACE_GROUPS,
  onShareOpen,
  onShareInvite,
  onShareUpdateEntryLevel,
  onShareRemoveEntry,
  onShareUpdateGeneralAccess,
  onShareToggleRestrictAccess,
  securityPolicy,
  isPageVerified = false,
  onOpenVerifyPage,
  publishState = null,
  onPublishUpdate,
  onUnpublish,
  onOpenPublicSlug,
  isAvailableOffline = false,
  includeSubpagesOffline = false,
  activePageSubpageCount = 0,
  onToggleAvailableOffline,
  onToggleIncludeSubpagesOffline,
}: PageHeaderActionsProps) {
  const { t } = useI18n();
  const actionsId = useId();
  const sharePopoverId = `${actionsId}-share-popover`;
  const [shareOpen, setShareOpen] = useState(false);
  const shareTriggerRef = useRef<HTMLButtonElement | null>(null);

  const ShareIcon = (() => {
    if (!shareState) return Lock;
    if (shareState.generalAccess.mode === 'public_link') return Globe;
    if (shareState.generalAccess.mode === 'workspace' || shareState.entries.length > 1)
      return Users;
    return Lock;
  })();

  const isFavorite = Boolean(pageSettings.isFavorite);

  return (
    <div
      data-testid={inRightPanel ? 'right-panel-header-actions' : 'topbar-header-actions'}
      className="flex shrink-0 items-center gap-0.5"
    >
      {/* Share button with Notion-style leading access icon */}
      <button
        ref={shareTriggerRef}
        type="button"
        data-testid="topbar-share-btn"
        aria-haspopup="dialog"
        aria-expanded={shareOpen}
        aria-controls={shareOpen ? sharePopoverId : undefined}
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-[5px] px-2 text-[13.5px] font-normal yesson-hover cursor-pointer"
        style={{ color: 'var(--yesson-text)' }}
        onClick={() => setShareOpen((v) => !v)}
      >
        <ShareIcon size={14} className="opacity-75" />
        <span>{t('common.share')}</span>
      </button>

      {shareOpen && Boolean(shareState) && (
        <Popover
          id={sharePopoverId}
          open={true}
          onOpenChange={setShareOpen}
          anchorRef={shareTriggerRef}
          side="bottom"
          align="end"
          sideOffset={6}
          ariaLabel={t('pageMenu.sharePage')}
          ariaModal={true}
          trapFocus={true}
          autoFocus={true}
          returnFocus={true}
          className="p-0"
        >
          {shareState && (
            <ShareMenu
              embedded
              pageTitle={activePageTitle}
              shareState={shareState}
              canShare={permissionLevel === 'full_access' && shareState.canShare !== false}
              onOpen={onShareOpen}
              people={people}
              groups={groups}
              onInvite={(payload) => onShareInvite?.(payload)}
              onUpdateEntryLevel={(st, sid, lvl) => onShareUpdateEntryLevel?.(st, sid, lvl)}
              onRemoveEntry={(st, sid) => onShareRemoveEntry?.(st, sid)}
              onUpdateGeneralAccess={(mode, lvl) => onShareUpdateGeneralAccess?.(mode, lvl)}
              onToggleRestrictAccess={(restrict) => onShareToggleRestrictAccess?.(restrict)}
              onCopyLink={onCopyLink}
              securityPolicy={securityPolicy}
              publishState={publishState}
              onPublishUpdate={onPublishUpdate}
              onUnpublish={onUnpublish}
              onOpenPublicSlug={onOpenPublicSlug}
            />
          )}
        </Popover>
      )}

      {/* Comments & Updates/Analytics Clock — shown in TopBar when right panel is closed */}
      {!inRightPanel && onToggleComments && (
        <Tooltip content={t('common.comments')} asChild>
          <IconButton
            data-testid="topbar-comments-btn"
            active={commentsOpen}
            aria-label={t('pageMenu.toggleCommentsSidebar')}
            onClick={onToggleComments}
          >
            <span className="relative inline-flex items-center">
              <MessageSquare size={15} className="opacity-75" />
              {openCommentCount > 0 && (
                <span
                  data-testid="topbar-comments-badge"
                  className="ml-0.5 text-[11px] font-medium tabular-nums"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {openCommentCount}
                </span>
              )}
            </span>
          </IconButton>
        </Tooltip>
      )}

      {!inRightPanel && onToggleUpdates && (
        <Tooltip content={t('pageMenu.updatesAndAnalytics')} asChild>
          <IconButton
            data-testid="topbar-updates-btn"
            active={updatesOpen}
            aria-label={t('pageMenu.viewPageUpdatesAndAnalytics')}
            onClick={onToggleUpdates}
          >
            <Clock size={15} className="opacity-75" />
          </IconButton>
        </Tooltip>
      )}

      {/* Favorite Star */}
      {!isMobile && (
        <Tooltip
          content={isFavorite ? t('pageMenu.removeFromFavorites') : t('pageMenu.addToFavorites')}
          asChild
        >
          <IconButton
            data-testid="page-favorite-toggle"
            aria-label={
              isFavorite ? t('pageMenu.removeFromFavorites') : t('pageMenu.addToFavorites')
            }
            aria-pressed={isFavorite}
            onClick={() => onChangeSettings({ isFavorite: !isFavorite })}
          >
            <Star
              size={15.5}
              className={isFavorite ? 'opacity-100' : 'opacity-75'}
              style={
                isFavorite
                  ? {
                      color: 'var(--yesson-color-yellow)',
                      fill: 'var(--yesson-color-yellow)',
                    }
                  : undefined
              }
            />
          </IconButton>
        </Tooltip>
      )}

      {/* Page Menu (...) */}
      <PageMenu
        settings={pageSettings}
        isLocked={isLocked}
        wordCount={docStats.words}
        charCount={docStats.chars}
        blockCount={docStats.blocks}
        lastEditedBy={currentUser?.name}
        lastEditedAt={activePageUpdatedAt}
        onChangeSettings={onChangeSettings}
        onToggleLock={onToggleLock}
        onCopyLink={onCopyLink}
        onCopyContents={onCopyPageContents}
        onDuplicate={onDuplicatePage}
        onDuplicateToWorkspace={onDuplicatePageToWorkspace}
        onTranslate={onTranslatePage}
        onMoveTo={onOpenMoveModal}
        onOpenHistory={onOpenHistory}
        onOpenUpdates={onToggleUpdates}
        onOpenAnalytics={onOpenAnalytics}
        onExportMarkdown={onExportMarkdown}
        onExportHtml={onExportHtml}
        onExportPdf={onExportPdf}
        pdfExportAvailable={pdfExportAvailable}
        pdfExportUnavailableReason={pdfExportUnavailableReason}
        onOpenBulkExport={onOpenBulkExport}
        onOpenImport={onOpenImport}
        onDeleteToTrash={onDeleteToTrash}
        suggestingMode={suggestingMode}
        onToggleSuggestingMode={onToggleSuggestingMode}
        canSuggest={permissionLevel !== 'can_view'}
        localGraphOpen={localGraphOpen}
        onToggleLocalGraph={onToggleLocalGraph}
        splitView={splitView}
        onToggleSplitView={onToggleSplitView}
        workspaceId={workspaceId}
        activePageId={activePageId}
        actorId={currentUser?.id}
        canManageConnections={canManageConnections}
        isLocalOnlyMode={isLocalOnlyMode}
        onOpenConnectionsSettings={onOpenConnectionsSettings}
        securityPolicy={securityPolicy}
        isVerified={isPageVerified}
        onOpenVerify={onOpenVerifyPage}
        isAvailableOffline={isAvailableOffline}
        includeSubpagesOffline={includeSubpagesOffline}
        subpageCount={activePageSubpageCount}
        onToggleAvailableOffline={onToggleAvailableOffline}
        onToggleIncludeSubpagesOffline={onToggleIncludeSubpagesOffline}
      />
    </div>
  );
}
