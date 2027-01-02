import { type EffectiveSecurityPolicy, PublishSlugSchema } from '@yesson/contracts';
import {
  Checkbox,
  computeRovingIndex,
  Select,
  type SelectOption,
  Switch,
  Tooltip,
} from '@yesson/ui';
import {
  Building2,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Link2,
  Lock,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { LocalPublishedPageRecord } from '../lib/publish';
import {
  type ClientGeneralAccessMode,
  type ClientShareSubjectType,
  type ClientWorkspaceGroup,
  type ResolvedPageShareState,
  isValidEmailAddress,
  personEmail,
} from '../lib/sharing';
import type { ClientPermissionLevel } from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';

const PERMISSION_DESCRIPTIONS: Record<ClientPermissionLevel, MessageKey> = {
  full_access: 'share.canEditAndShareWithOthers',
  can_edit: 'share.canEditButNotShare',
  can_edit_content: 'share.canEditContentNotDatabaseSchema',
  can_comment: 'share.canViewAndComment',
  can_view: 'share.cannotEditOrComment',
};

const ALL_PERMISSION_LEVELS: readonly ClientPermissionLevel[] = [
  'full_access',
  'can_edit',
  'can_edit_content',
  'can_comment',
  'can_view',
];

const GENERAL_ACCESS_OPTIONS: ReadonlyArray<{
  value: ClientGeneralAccessMode;
  label: MessageKey;
  description: MessageKey;
}> = [
  {
    value: 'private',
    label: 'share.privateOnlyPeopleInvited',
    description: 'share.onlyInvitedPeopleAndGroupsCan',
  },
  {
    value: 'workspace',
    label: 'share.anyoneInWorkspace',
    description: 'share.allWorkspaceMembersCanAccess',
  },
  {
    value: 'public_link',
    label: 'share.anyoneWithLink',
    description: 'share.anyoneWithThePageLinkCan',
  },
];

export interface ShareInvitePayload {
  subjectType: ClientShareSubjectType;
  subjectId: string;
  displayName: string;
  email: string | null;
  avatar: string;
  level: ClientPermissionLevel;
  pending?: boolean;
}

export interface ShareMenuProps {
  pageTitle: string;
  shareState: ResolvedPageShareState;
  canShare: boolean;
  people: readonly WorkspacePerson[];
  groups: readonly ClientWorkspaceGroup[];
  onInvite: (payload: ShareInvitePayload) => void;
  onUpdateEntryLevel: (
    subjectType: ClientShareSubjectType,
    subjectId: string,
    level: ClientPermissionLevel,
  ) => void;
  onRemoveEntry: (subjectType: ClientShareSubjectType, subjectId: string) => void;
  onUpdateGeneralAccess: (
    mode: ClientGeneralAccessMode,
    level: ClientPermissionLevel | null,
  ) => void;
  onToggleRestrictAccess: (restrict: boolean) => void;
  onCopyLink: () => void;
  /** Called when the menu opens, to load changes other people made. */
  onOpen?: (() => void) | undefined;
  embedded?: boolean;
  securityPolicy?: EffectiveSecurityPolicy | undefined;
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
}

type InviteSuggestion =
  | { kind: 'user'; person: WorkspacePerson; email: string }
  | { kind: 'group'; group: ClientWorkspaceGroup }
  | { kind: 'guest'; email: string };

export function ShareMenu({
  pageTitle,
  shareState,
  canShare,
  people,
  groups,
  onInvite,
  onUpdateEntryLevel,
  onRemoveEntry,
  onUpdateGeneralAccess,
  onToggleRestrictAccess,
  onCopyLink,
  onOpen,
  embedded = false,
  securityPolicy,
  publishState = null,
  onPublishUpdate,
  onUnpublish,
  onOpenPublicSlug,
}: ShareMenuProps) {
  const { t } = useI18n();
  const baseId = useId();
  const shareTabId = `${baseId}-tab-share`;
  const publishTabId = `${baseId}-tab-publish`;
  const sharePanelId = `${baseId}-panel-share`;
  const publishPanelId = `${baseId}-panel-publish`;
  const suggestionsId = `${baseId}-suggestions`;
  const shareTabRef = useRef<HTMLButtonElement | null>(null);
  const publishTabRef = useRef<HTMLButtonElement | null>(null);
  const [activeTab, setActiveTab] = useState<'share' | 'publish'>('share');
  const [slugDraft, setSlugDraft] = useState(publishState?.slug ?? '');
  const [slugError, setSlugError] = useState<string | null>(null);
  const [copiedPublicUrl, setCopiedPublicUrl] = useState(false);

  useEffect(() => {
    setSlugDraft(publishState?.slug ?? '');
    setSlugError(null);
  }, [publishState?.slug]);

  const isPublished = Boolean(publishState?.is_published);
  const duplicateDisabledByPolicy = Boolean(securityPolicy?.disable_duplicate_to_other_workspaces);
  const publicUrl =
    publishState?.slug && typeof window !== 'undefined'
      ? `${window.location.origin}/public/${publishState.slug}`
      : publishState?.slug
        ? `/public/${publishState.slug}`
        : '';

  const handleSaveSlug = () => {
    const normalized = slugDraft.trim().toLowerCase();
    const parsed = PublishSlugSchema.safeParse(normalized);
    if (!parsed.success) {
      setSlugError(parsed.error.issues[0]?.message ?? t('share.invalidPublicSlug'));
      return;
    }
    setSlugError(null);
    onPublishUpdate?.({ slug: parsed.data, is_published: true });
  };
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  useEffect(() => {
    onOpenRef.current?.();
  }, []);

  const publicSharingDisabled = Boolean(securityPolicy?.disable_public_page_sharing);
  const guestInvitesDisabled = Boolean(securityPolicy?.disable_guest_invites);
  const permissionSelectOptions = useMemo<readonly SelectOption<ClientPermissionLevel>[]>(
    () =>
      ALL_PERMISSION_LEVELS.map((lvl) => ({
        value: lvl,
        label: t(`share.level.${lvl}`),
        description: t(PERMISSION_DESCRIPTIONS[lvl]),
      })),
    [t],
  );
  const generalAccessOptions = useMemo<readonly SelectOption<ClientGeneralAccessMode>[]>(
    () =>
      GENERAL_ACCESS_OPTIONS.map((opt) => {
        const blocked = opt.value === 'public_link' && publicSharingDisabled;
        return {
          value: opt.value,
          label: t(blocked ? 'share.anyoneWithLinkDisabledByPolicy' : opt.label),
          description: t(opt.description),
          ...(blocked ? { disabled: true } : {}),
        };
      }),
    [publicSharingDisabled, t],
  );
  const [query, setQuery] = useState('');
  const [selectedSuggestion, setSelectedSuggestion] = useState<InviteSuggestion | null>(null);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [inviteLevel, setInviteLevel] = useState<ClientPermissionLevel>('can_edit');
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const suggestions = useMemo<InviteSuggestion[]>(() => {
    const q = query.trim().toLowerCase();
    const matchedPeople: InviteSuggestion[] = people
      .filter((p) => {
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.handle.toLowerCase().includes(q) ||
          personEmail(p).toLowerCase().includes(q)
        );
      })
      .map((person) => ({ kind: 'user', person, email: personEmail(person) }));

    const matchedGroups: InviteSuggestion[] = groups
      .filter((g) => !q || g.name.toLowerCase().includes(q))
      .map((group) => ({ kind: 'group', group }));

    const list: InviteSuggestion[] = [...matchedGroups, ...matchedPeople];
    if (
      q &&
      !guestInvitesDisabled &&
      isValidEmailAddress(q) &&
      !people.some((p) => personEmail(p).toLowerCase() === q)
    ) {
      list.unshift({ kind: 'guest', email: q });
    }
    return list;
  }, [groups, guestInvitesDisabled, people, query]);

  useEffect(() => {
    setHighlightedIdx((prev) =>
      suggestions.length === 0 ? 0 : Math.min(prev, suggestions.length - 1),
    );
  }, [suggestions.length]);

  const applySuggestionChoice = (item: InviteSuggestion) => {
    setSelectedSuggestion(item);
    setQuery(item.kind === 'group' ? item.group.name : item.email);
    setSuggestionsOpen(false);
  };

  const commitInvite = (target: InviteSuggestion | null) => {
    if (!canShare) return;
    setInviteError(null);

    let resolved = target;
    if (!resolved) {
      const trimmed = query.trim().toLowerCase();
      if (!trimmed) {
        setInviteError(t('share.enterAnEmailMemberNameOr'));
        return;
      }
      const exactGroup = groups.find((g) => g.name.toLowerCase() === trimmed);
      const exactPerson = people.find(
        (p) =>
          personEmail(p).toLowerCase() === trimmed ||
          p.name.toLowerCase() === trimmed ||
          p.handle.toLowerCase() === trimmed,
      );
      if (exactGroup) {
        resolved = { kind: 'group', group: exactGroup };
      } else if (exactPerson) {
        resolved = { kind: 'user', person: exactPerson, email: personEmail(exactPerson) };
      } else if (isValidEmailAddress(trimmed)) {
        if (guestInvitesDisabled) {
          setInviteError(t('share.externalGuestInvitesAreDisabledBy'));
          return;
        }
        resolved = { kind: 'guest', email: trimmed };
      } else {
        setInviteError(t('share.enterAValidEmailAddressOr'));
        return;
      }
    }

    if (resolved.kind === 'group') {
      onInvite({
        subjectType: 'group',
        subjectId: resolved.group.id,
        displayName: resolved.group.name,
        email: null,
        avatar: resolved.group.icon,
        level: inviteLevel,
      });
    } else if (resolved.kind === 'user') {
      onInvite({
        subjectType: 'user',
        subjectId: resolved.person.id,
        displayName: resolved.person.name,
        email: resolved.email,
        avatar: resolved.person.avatar,
        level: inviteLevel,
      });
    } else {
      if (guestInvitesDisabled) {
        setInviteError(t('share.externalGuestInvitesAreDisabledBy'));
        return;
      }
      onInvite({
        subjectType: 'guest',
        subjectId: `guest:${resolved.email}`,
        displayName: resolved.email,
        email: resolved.email,
        avatar: '✉️',
        level: inviteLevel,
        pending: true,
      });
    }

    setQuery('');
    setSelectedSuggestion(null);
    setSuggestionsOpen(false);
  };

  const generalIcon =
    shareState.generalAccess.mode === 'public_link' ? (
      <Globe size={14} className="shrink-0" style={{ color: 'var(--yesson-accent)' }} />
    ) : shareState.generalAccess.mode === 'workspace' ? (
      <Building2 size={14} className="shrink-0" style={{ color: 'var(--yesson-status-ok-fg)' }} />
    ) : (
      <Lock size={14} className="opacity-70 shrink-0" />
    );

  return (
    <div
      data-testid="share-popover"
      className={
        embedded
          ? 'w-[min(440px,calc(100vw-16px))] max-w-[calc(100vw-16px)] max-h-[min(80vh,580px)] overflow-y-auto overflow-x-hidden text-xs select-text'
          : 'absolute right-0 top-8 z-[var(--yesson-z-popover,65)] w-[min(440px,calc(100vw-16px))] max-w-[calc(100vw-16px)] max-h-[min(80vh,580px)] overflow-y-auto overflow-x-hidden rounded-xl border text-xs select-text'
      }
      style={
        embedded
          ? undefined
          : {
              backgroundColor: 'var(--yesson-bg-elevated)',
              borderColor: 'var(--yesson-border)',
              boxShadow: 'var(--yesson-shadow-popover)',
            }
      }
      onClick={(e) => e.stopPropagation()}
    >
      {/* Two-Tab Header: Share | Publish */}
      <div
        className="flex items-center justify-between border-b px-3.5 pt-2"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div
          role="tablist"
          aria-label={t('share.shareOrPublish')}
          className="flex items-center gap-4"
        >
          <button
            ref={shareTabRef}
            id={shareTabId}
            type="button"
            role="tab"
            tabIndex={activeTab === 'share' ? 0 : -1}
            aria-selected={activeTab === 'share'}
            aria-controls={sharePanelId}
            data-testid="share-tab-share"
            onClick={() => setActiveTab('share')}
            onKeyDown={(e) => {
              const next = computeRovingIndex(0, 2, e.key, 'horizontal');
              if (next === null) return;
              e.preventDefault();
              if (next === 1) {
                setActiveTab('publish');
                publishTabRef.current?.focus();
              } else {
                setActiveTab('share');
                shareTabRef.current?.focus();
              }
            }}
            className={`border-b-2 pb-2 text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'share' ? '' : 'border-transparent hover:opacity-100'
            }`}
            style={
              activeTab === 'share'
                ? { borderColor: 'var(--yesson-text)', color: 'var(--yesson-text)' }
                : { color: 'var(--yesson-text-muted)' }
            }
          >
            {t('common.share')}
          </button>
          <button
            ref={publishTabRef}
            id={publishTabId}
            type="button"
            role="tab"
            tabIndex={activeTab === 'publish' ? 0 : -1}
            aria-selected={activeTab === 'publish'}
            aria-controls={publishPanelId}
            data-testid="share-tab-publish"
            onClick={() => setActiveTab('publish')}
            onKeyDown={(e) => {
              const next = computeRovingIndex(1, 2, e.key, 'horizontal');
              if (next === null) return;
              e.preventDefault();
              if (next === 0) {
                setActiveTab('share');
                shareTabRef.current?.focus();
              } else {
                setActiveTab('publish');
                publishTabRef.current?.focus();
              }
            }}
            className={`border-b-2 pb-2 text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'publish' ? '' : 'border-transparent hover:opacity-100'
            }`}
            style={
              activeTab === 'publish'
                ? { borderColor: 'var(--yesson-text)', color: 'var(--yesson-text)' }
                : { color: 'var(--yesson-text-muted)' }
            }
          >
            {t('share.publish')}
          </button>
        </div>

        {shareState.restrictAccess && activeTab === 'share' && (
          <span
            data-testid="share-restricted-pill"
            className="mb-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold shrink-0"
            style={{
              backgroundColor: 'var(--yesson-status-warn-bg)',
              color: 'var(--yesson-status-warn-fg)',
            }}
          >
            <ShieldAlert size={11} />
            {t('share.restricted')}
          </span>
        )}
      </div>

      {activeTab === 'publish' ? (
        <div
          id={publishPanelId}
          role="tabpanel"
          aria-labelledby={publishTabId}
          data-testid="share-publish-pane"
          className="p-3.5 space-y-3 text-[12px]"
        >
          <div className="flex items-start gap-2.5">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <Globe size={16} className="opacity-75" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="font-semibold text-[13px]">{t('share.publishToWeb')}</div>
              <p className="text-[11px] leading-snug" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('share.sharePageTitleAsALiveRead', {
                  pageTitle: pageTitle || t('common.untitled'),
                })}
              </p>
            </div>
          </div>

          {publicSharingDisabled ? (
            <div
              data-testid="publish-disabled-banner"
              className="flex items-start gap-2 rounded-lg border p-2.5 text-[11.5px]"
              style={{
                borderColor: 'var(--yesson-status-warn-border)',
                backgroundColor: 'var(--yesson-status-warn-bg)',
                color: 'var(--yesson-status-warn-fg)',
              }}
            >
              <ShieldAlert size={14} className="mt-0.5 shrink-0" />
              <div>{t('share.publicPageSharingIsDisabledBy')}</div>
            </div>
          ) : !isPublished ? (
            <div className="space-y-2.5">
              <button
                type="button"
                data-testid="publish-toggle-btn"
                disabled={!canShare}
                onClick={() => onPublishUpdate?.({ is_published: true })}
                className="w-full rounded-md px-3 py-2 text-[12.5px] font-medium hover:brightness-95 disabled:opacity-50 cursor-pointer"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                {t('share.publishToWeb')}
              </button>
              {!canShare && (
                <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('share.fullAccessIsRequiredToPublish')}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {/* Live Public URL */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                  <input
                    type="text"
                    readOnly
                    aria-label={t('share.publishedPublicUrl')}
                    data-testid="publish-url-input"
                    value={publicUrl}
                    className="min-w-[140px] flex-1 rounded-md border bg-transparent px-2 py-1 font-mono text-[11px] outline-none"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  />
                  <button
                    type="button"
                    data-testid="publish-copy-url-btn"
                    onClick={() => {
                      void navigator.clipboard?.writeText(publicUrl).catch(() => {});
                      setCopiedPublicUrl(true);
                      window.setTimeout(() => setCopiedPublicUrl(false), 1500);
                    }}
                    className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium yesson-hover cursor-pointer"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    {copiedPublicUrl ? <Check size={12} /> : <Copy size={12} />}
                    {copiedPublicUrl ? t('common.copied') : t('common.copy')}
                  </button>
                  <button
                    type="button"
                    data-testid="publish-open-site-btn"
                    onClick={() => publishState?.slug && onOpenPublicSlug?.(publishState.slug)}
                    className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium hover:brightness-95 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--yesson-accent-bg)',
                      color: 'var(--yesson-accent-fg)',
                    }}
                  >
                    <ExternalLink size={12} />
                    {t('share.view')}
                  </button>
                </div>

                {/* Custom Slug Editor */}
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                  <span
                    className="text-[11px] font-mono shrink-0"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    /public/
                  </span>
                  <input
                    type="text"
                    aria-label={t('share.customPublicUrlSlug')}
                    data-testid="publish-slug-input"
                    value={slugDraft}
                    disabled={!canShare}
                    onChange={(e) => {
                      setSlugDraft(e.target.value);
                      setSlugError(null);
                    }}
                    placeholder="custom-slug"
                    className="min-w-[110px] flex-1 rounded-md border bg-transparent px-2 py-1 font-mono text-[11px] outline-none"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  />
                  <button
                    type="button"
                    data-testid="publish-slug-save-btn"
                    disabled={!canShare || slugDraft.trim().toLowerCase() === publishState?.slug}
                    onClick={handleSaveSlug}
                    className="rounded-md border px-2 py-1 text-[11px] font-medium yesson-hover disabled:opacity-40 cursor-pointer"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    {t('common.save')}
                  </button>
                </div>
                {slugError && (
                  <p
                    data-testid="publish-slug-error"
                    className="text-[11px]"
                    style={{ color: 'var(--yesson-danger)' }}
                  >
                    {slugError}
                  </p>
                )}
              </div>

              {/* Publish Options Toggles */}
              <div
                className="space-y-2 rounded-lg border p-2.5"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span>{t('share.includeSubPages')}</span>
                  <Switch
                    data-testid="publish-toggle-subpages"
                    checked={Boolean(publishState?.include_subpages)}
                    disabled={!canShare}
                    onCheckedChange={(v) => onPublishUpdate?.({ include_subpages: v })}
                    ariaLabel={t('share.includeSubPages')}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div>{t('share.allowEditing')}</div>
                    <div className="text-[10.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
                      {t('share.loggedInUsersOnly')}
                    </div>
                  </div>
                  <Switch
                    data-testid="publish-toggle-editing"
                    checked={Boolean(publishState?.allow_editing)}
                    disabled={!canShare}
                    onCheckedChange={(v) => onPublishUpdate?.({ allow_editing: v })}
                    ariaLabel={t('share.allowEditing')}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>{t('share.allowComments')}</span>
                  <Switch
                    data-testid="publish-toggle-comments"
                    checked={Boolean(publishState?.allow_comments)}
                    disabled={!canShare}
                    onCheckedChange={(v) => onPublishUpdate?.({ allow_comments: v })}
                    ariaLabel={t('share.allowComments')}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div>{t('share.allowDuplicateAsTemplate')}</div>
                    {duplicateDisabledByPolicy && (
                      <div
                        className="text-[10.5px]"
                        style={{ color: 'var(--yesson-status-warn-fg)' }}
                      >
                        {t('share.blockedBySecurityPolicy')}
                      </div>
                    )}
                  </div>
                  <Switch
                    data-testid="publish-toggle-duplicate"
                    checked={Boolean(publishState?.allow_duplicate_as_template)}
                    disabled={!canShare || duplicateDisabledByPolicy}
                    onCheckedChange={(v) => onPublishUpdate?.({ allow_duplicate_as_template: v })}
                    ariaLabel={t('share.allowDuplicateAsTemplate')}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>{t('share.searchEngineIndexing')}</span>
                  <Switch
                    data-testid="publish-toggle-indexing"
                    checked={Boolean(publishState?.allow_search_indexing)}
                    disabled={!canShare}
                    onCheckedChange={(v) => onPublishUpdate?.({ allow_search_indexing: v })}
                    ariaLabel={t('share.searchEngineIndexing')}
                  />
                </div>
              </div>

              {/* Optional Expiration Date */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="publish-expires-input" className="text-[11.5px]">
                  {t('share.linkExpiration')}
                </label>
                <div className="flex items-center gap-1">
                  <input
                    id="publish-expires-input"
                    data-testid="publish-expires-input"
                    type="datetime-local"
                    disabled={!canShare}
                    value={
                      publishState?.expires_at
                        ? new Date(publishState.expires_at).toISOString().slice(0, 16)
                        : ''
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      onPublishUpdate?.({
                        expires_at: val ? new Date(val).toISOString() : null,
                      });
                    }}
                    className="rounded-md border bg-transparent px-1.5 py-0.5 text-[11px]"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  />
                  {publishState?.expires_at && (
                    <button
                      type="button"
                      data-testid="publish-expires-clear-btn"
                      onClick={() => onPublishUpdate?.({ expires_at: null })}
                      className="rounded border px-1.5 py-0.5 text-[10.5px] yesson-hover cursor-pointer"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      {t('share.clear')}
                    </button>
                  )}
                </div>
              </div>

              {/* Header Customization */}
              <div
                className="flex flex-wrap items-center gap-3 rounded-lg border px-2.5 py-2 text-[11px]"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <Checkbox
                  data-testid="publish-header-icon"
                  checked={publishState?.header_config.show_icon ?? true}
                  disabled={!canShare}
                  onCheckedChange={(checked) =>
                    onPublishUpdate?.({ header_config: { show_icon: checked } })
                  }
                  label={<span className="text-[11px]">{t('share.icon')}</span>}
                />
                <Checkbox
                  data-testid="publish-header-breadcrumbs"
                  checked={publishState?.header_config.show_breadcrumbs ?? true}
                  disabled={!canShare}
                  onCheckedChange={(checked) =>
                    onPublishUpdate?.({
                      header_config: { show_breadcrumbs: checked },
                    })
                  }
                  label={<span className="text-[11px]">{t('share.breadcrumbs')}</span>}
                />
                <Checkbox
                  data-testid="publish-header-search"
                  checked={publishState?.header_config.show_search ?? true}
                  disabled={!canShare}
                  onCheckedChange={(checked) =>
                    onPublishUpdate?.({ header_config: { show_search: checked } })
                  }
                  label={<span className="text-[11px]">{t('share.pageSearch')}</span>}
                />
              </div>

              {/* Unpublish */}
              <div className="flex justify-end">
                <button
                  type="button"
                  data-testid="publish-unpublish-btn"
                  disabled={!canShare}
                  onClick={() => onUnpublish?.()}
                  className="rounded-md border px-2.5 py-1 text-[11.5px] font-medium yesson-hover disabled:opacity-40 cursor-pointer"
                  style={{
                    borderColor: 'var(--yesson-status-critical-border)',
                    color: 'var(--yesson-danger)',
                  }}
                >
                  {t('common.unpublish')}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div
          id={sharePanelId}
          role="tabpanel"
          aria-labelledby={shareTabId}
          className="p-3.5 space-y-3"
        >
          {/* Header */}
          <div className="min-w-0">
            <div className="font-semibold text-[13px] truncate">
              {t('share.sharePageTitle', { pageTitle: pageTitle || t('common.untitled') })}
            </div>
            {!canShare && (
              <div
                data-testid="share-readonly-notice"
                className="text-[11px] mt-0.5"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('share.onlyPeopleWithFullAccessCan')}
              </div>
            )}
          </div>

          {/* Invite members, groups, or external guests by email */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
              <div className="relative flex-1 min-w-[150px]">
                <input
                  type="text"
                  role="combobox"
                  aria-label={t('share.invitePeopleGroupsOrGuestsBy')}
                  aria-expanded={suggestionsOpen && canShare && suggestions.length > 0}
                  aria-autocomplete="list"
                  aria-controls={
                    suggestionsOpen && canShare && suggestions.length > 0
                      ? suggestionsId
                      : undefined
                  }
                  aria-activedescendant={
                    suggestionsOpen && canShare && suggestions[highlightedIdx]
                      ? `${suggestionsId}-opt-${highlightedIdx}`
                      : undefined
                  }
                  data-testid="share-invite-input"
                  disabled={!canShare}
                  value={query}
                  placeholder={t('share.emailMemberNameOrGroup')}
                  className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-[var(--yesson-accent)] disabled:opacity-50"
                  style={{ borderColor: 'var(--yesson-control-border, var(--yesson-border))' }}
                  onFocus={() => setSuggestionsOpen(true)}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setSelectedSuggestion(null);
                    setHighlightedIdx(0);
                    setInviteError(null);
                    setSuggestionsOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (suggestionsOpen && suggestions.length > 0) {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setHighlightedIdx((i) => (i + 1) % suggestions.length);
                        return;
                      }
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setHighlightedIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
                        return;
                      }
                      if (e.key === 'Enter' && !selectedSuggestion) {
                        e.preventDefault();
                        const chosen = suggestions[highlightedIdx];
                        if (chosen) {
                          applySuggestionChoice(chosen);
                        } else {
                          commitInvite(null);
                        }
                        return;
                      }
                    }
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitInvite(selectedSuggestion);
                    } else if (e.key === 'Escape') {
                      e.stopPropagation();
                      setSuggestionsOpen(false);
                    }
                  }}
                />

                {suggestionsOpen && canShare && suggestions.length > 0 && (
                  <div
                    id={suggestionsId}
                    data-testid="share-invite-suggestions"
                    role="listbox"
                    aria-label={t('share.inviteSuggestions')}
                    className="absolute left-0 right-0 top-full mt-1 z-[var(--yesson-z-popover,65)] max-h-44 overflow-y-auto rounded-lg border py-1"
                    style={{
                      backgroundColor: 'var(--yesson-bg-elevated)',
                      borderColor: 'var(--yesson-border)',
                      boxShadow: 'var(--yesson-shadow-popover)',
                    }}
                  >
                    {suggestions.map((item, idx) => {
                      const isHighlighted = idx === highlightedIdx;
                      const rowStyle = isHighlighted
                        ? { backgroundColor: 'var(--yesson-bg-active)' }
                        : undefined;

                      if (item.kind === 'group') {
                        return (
                          <button
                            key={`g-${item.group.id}`}
                            type="button"
                            role="option"
                            aria-selected={isHighlighted}
                            data-testid={`share-suggest-group-${item.group.id}`}
                            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left yesson-hover cursor-pointer"
                            style={rowStyle}
                            onMouseEnter={() => setHighlightedIdx(idx)}
                            onClick={() => applySuggestionChoice(item)}
                          >
                            <span className="text-sm">{item.group.icon}</span>
                            <span className="flex-1 truncate font-medium">{item.group.name}</span>
                            <span
                              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px]"
                              style={{
                                backgroundColor: 'var(--yesson-bg-subtle)',
                                color: 'var(--yesson-text-muted)',
                              }}
                            >
                              <Users size={10} />{' '}
                              {t('share.groupMemberCount', { memberCount: item.group.memberCount })}
                            </span>
                          </button>
                        );
                      }
                      if (item.kind === 'user') {
                        return (
                          <button
                            key={`u-${item.person.id}`}
                            type="button"
                            role="option"
                            aria-selected={isHighlighted}
                            data-testid={`share-suggest-user-${item.person.id}`}
                            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left yesson-hover cursor-pointer"
                            style={rowStyle}
                            onMouseEnter={() => setHighlightedIdx(idx)}
                            onClick={() => applySuggestionChoice(item)}
                          >
                            <span className="text-sm">{item.person.avatar}</span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium">{item.person.name}</div>
                              <div
                                className="truncate text-[10px]"
                                style={{ color: 'var(--yesson-text-muted)' }}
                              >
                                {item.email}
                              </div>
                            </div>
                            <span
                              className="text-[10px]"
                              style={{ color: 'var(--yesson-text-muted)' }}
                            >
                              {t('common.member')}
                            </span>
                          </button>
                        );
                      }
                      return (
                        <button
                          key={`guest-${item.email}`}
                          type="button"
                          role="option"
                          aria-selected={isHighlighted}
                          data-testid="share-suggest-guest"
                          className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left yesson-hover cursor-pointer"
                          style={rowStyle}
                          onMouseEnter={() => setHighlightedIdx(idx)}
                          onClick={() => applySuggestionChoice(item)}
                        >
                          <UserPlus
                            size={13}
                            className="shrink-0"
                            style={{ color: 'var(--yesson-accent)' }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">{item.email}</div>
                            <div
                              className="text-[10px]"
                              style={{ color: 'var(--yesson-text-muted)' }}
                            >
                              {t('share.inviteExternalGuest')}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <Select
                data-testid="share-invite-level"
                ariaLabel={t('share.invitePermissionLevel')}
                disabled={!canShare}
                value={inviteLevel}
                onValueChange={setInviteLevel}
                className="h-7 shrink-0 text-[11px]"
                contentClassName="w-60"
                options={permissionSelectOptions}
              />

              <button
                type="button"
                data-testid="share-invite-submit"
                disabled={!canShare}
                onClick={() => commitInvite(selectedSuggestion)}
                className="h-7 rounded-md px-3 text-xs font-medium hover:brightness-95 disabled:opacity-50 cursor-pointer shrink-0"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                {t('share.invite')}
              </button>
            </div>

            {inviteError && (
              <div
                data-testid="share-invite-error"
                className="text-[11px]"
                style={{ color: 'var(--yesson-danger)' }}
              >
                {inviteError}
              </div>
            )}
          </div>

          {/* Restrict Access toggle (child pages only) */}
          {shareState.isChildPage && (
            <div
              className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <div className="min-w-0">
                <div className="font-medium flex items-center gap-1.5">
                  <Lock size={12} className="opacity-75" />
                  {t('share.restrictAccess')}
                </div>
                <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('share.breakInheritedPermissionsFromParentPages')}
                </div>
              </div>
              <Checkbox
                ariaLabel={t('share.restrictAccess')}
                data-testid="share-restrict-toggle"
                disabled={!canShare}
                checked={shareState.restrictAccess}
                onCheckedChange={(checked) => onToggleRestrictAccess(checked)}
              />
            </div>
          )}

          {/* People, groups & guests list */}
          <div className="space-y-1.5">
            <div
              className="text-[11px] font-semibold uppercase tracking-wide"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('share.peopleGroupsAndGuestsWithAccess')}
            </div>
            {shareState.entries.length === 0 ? (
              <div
                data-testid="share-entries-empty"
                className="rounded-md border border-dashed px-2.5 py-2 text-[11px]"
                style={{
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text-muted)',
                }}
              >
                {t('share.noIndividualPeopleGroupsOrGuests')}
              </div>
            ) : (
              <div data-testid="share-entries-list" className="max-h-44 overflow-y-auto space-y-1">
                {shareState.entries.map((entry) => (
                  <div
                    key={`${entry.subjectType}:${entry.subjectId}`}
                    data-testid={`share-entry-${entry.subjectId}`}
                    className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 rounded-md px-2 py-1.5 yesson-hover"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="text-sm shrink-0">{entry.avatar}</span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="truncate font-medium">{entry.displayName}</span>
                          {entry.subjectType === 'group' && (
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                              style={{
                                backgroundColor: 'var(--yesson-status-info-bg)',
                                color: 'var(--yesson-status-info-fg)',
                              }}
                            >
                              {t('common.group')}
                            </span>
                          )}
                          {entry.subjectType === 'guest' && (
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                              style={{
                                backgroundColor: 'var(--yesson-status-warn-bg)',
                                color: 'var(--yesson-status-warn-fg)',
                              }}
                            >
                              {entry.pending ? t('share.guestPending') : t('share.guest')}
                            </span>
                          )}
                          {entry.inherited && (
                            <span
                              data-testid={`share-inherited-badge-${entry.subjectId}`}
                              className="rounded px-1.5 py-0.5 text-[10px]"
                              style={{
                                backgroundColor: 'var(--yesson-bg-subtle)',
                                color: 'var(--yesson-text-muted)',
                              }}
                              title={t('share.inheritedFromSourcePageTitle', {
                                sourcePageTitle: entry.sourcePageTitle,
                              })}
                            >
                              {t('share.inheritedFromSourcePageTitle2', {
                                sourcePageTitle: entry.sourcePageTitle,
                              })}
                            </span>
                          )}
                        </div>
                        {entry.email && entry.email !== entry.displayName && (
                          <div
                            className="truncate text-[10px]"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            {entry.email}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <Select
                        data-testid={`share-entry-level-${entry.subjectId}`}
                        ariaLabel={t('share.permissionForDisplayName', {
                          displayName: entry.displayName,
                        })}
                        disabled={!canShare}
                        value={entry.level}
                        onValueChange={(lvl) =>
                          onUpdateEntryLevel(entry.subjectType, entry.subjectId, lvl)
                        }
                        className="h-6 px-2 text-[11px]"
                        contentClassName="w-60"
                        options={permissionSelectOptions}
                      />

                      {canShare && !entry.inherited && (
                        <Tooltip content={t('share.removeAccess')} side="top">
                          <button
                            type="button"
                            data-testid={`share-entry-remove-${entry.subjectId}`}
                            aria-label={t('share.removeDisplayName', {
                              displayName: entry.displayName,
                            })}
                            onClick={() => onRemoveEntry(entry.subjectType, entry.subjectId)}
                            className="rounded p-1 yesson-hover cursor-pointer"
                            style={{ color: 'var(--yesson-danger)' }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </Tooltip>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* General Access */}
          <div
            className="border-t pt-2.5 space-y-2"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className="text-[11px] font-semibold uppercase tracking-wide"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('share.generalAccess')}
              </span>
              {shareState.generalAccess.source === 'inherited' &&
                shareState.generalAccess.inheritedFromTitle && (
                  <span
                    data-testid="share-general-inherited-badge"
                    className="rounded px-1.5 py-0.5 text-[10px]"
                    style={{
                      backgroundColor: 'var(--yesson-bg-subtle)',
                      color: 'var(--yesson-text-muted)',
                    }}
                  >
                    {t('share.inheritedFromInheritedFromTitle', {
                      inheritedFromTitle: shareState.generalAccess.inheritedFromTitle,
                    })}
                  </span>
                )}
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-[160px] flex-1">
                {generalIcon}
                <Select
                  data-testid="share-general-mode"
                  ariaLabel={t('share.generalAccessMode')}
                  disabled={!canShare}
                  value={shareState.generalAccess.mode}
                  onValueChange={(nextMode) => {
                    if (nextMode === 'public_link' && publicSharingDisabled) {
                      return;
                    }
                    onUpdateGeneralAccess(
                      nextMode,
                      nextMode === 'private'
                        ? null
                        : (shareState.generalAccess.level ?? 'can_view'),
                    );
                  }}
                  className="h-7 flex-1 min-w-0 text-xs"
                  contentClassName="w-64"
                  options={generalAccessOptions}
                />
              </div>

              {shareState.generalAccess.mode !== 'private' && (
                <Select
                  data-testid="share-general-level"
                  ariaLabel={t('share.generalAccessLevel')}
                  disabled={!canShare}
                  value={shareState.generalAccess.level ?? 'can_view'}
                  onValueChange={(lvl) => onUpdateGeneralAccess(shareState.generalAccess.mode, lvl)}
                  className="h-7 shrink-0 text-[11px]"
                  contentClassName="w-60"
                  options={permissionSelectOptions}
                />
              )}
            </div>
          </div>

          {/* Footer: Copy Link */}
          <div
            className="flex items-center justify-between gap-2 border-t pt-2.5"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <span className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {shareState.generalAccess.mode === 'public_link'
                ? t('share.linkViewersRespectTheLevelAbove')
                : t('share.onlyPeopleWithAccessCanOpen')}
            </span>
            <button
              type="button"
              data-testid="share-copy-link-btn"
              className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-medium yesson-hover cursor-pointer shrink-0"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => {
                onCopyLink();
                setCopiedLink(true);
                window.setTimeout(() => setCopiedLink(false), 1800);
              }}
            >
              {copiedLink ? (
                <Check size={13} style={{ color: 'var(--yesson-status-ok-fg)' }} />
              ) : (
                <Link2 size={13} />
              )}
              {copiedLink ? t('common.linkCopied') : t('common.copyLink')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
