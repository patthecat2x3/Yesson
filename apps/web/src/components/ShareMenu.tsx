import type { EffectiveSecurityPolicy } from '@yesson/contracts';
import { Select, type SelectOption } from '@yesson/ui';
import {
  Building2,
  Check,
  Globe,
  Link2,
  Lock,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  type ClientGeneralAccessMode,
  type ClientShareSubjectType,
  type ClientWorkspaceGroup,
  type ResolvedPageShareState,
  isValidEmailAddress,
  personEmail,
} from '../lib/sharing';
import {
  type ClientPermissionLevel,
  PERMISSION_LEVEL_LABELS,
} from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';

const PERMISSION_DESCRIPTIONS: Record<ClientPermissionLevel, string> = {
  full_access: 'Can edit and share with others',
  can_edit: 'Can edit, but not share',
  can_edit_content: 'Can edit content, not database schema',
  can_comment: 'Can view and comment',
  can_view: 'Cannot edit or comment',
};

const ALL_PERMISSION_LEVELS: readonly ClientPermissionLevel[] = [
  'full_access',
  'can_edit',
  'can_edit_content',
  'can_comment',
  'can_view',
];

const PERMISSION_SELECT_OPTIONS: readonly SelectOption<ClientPermissionLevel>[] =
  ALL_PERMISSION_LEVELS.map((lvl) => ({
    value: lvl,
    label: PERMISSION_LEVEL_LABELS[lvl],
    description: PERMISSION_DESCRIPTIONS[lvl],
  }));

const GENERAL_ACCESS_OPTIONS: readonly SelectOption<ClientGeneralAccessMode>[] = [
  {
    value: 'private',
    label: 'Private — only people invited',
    description: 'Only invited people and groups can open',
  },
  {
    value: 'workspace',
    label: 'Anyone in workspace',
    description: 'All workspace members can access',
  },
  {
    value: 'public_link',
    label: 'Anyone with link',
    description: 'Anyone with the page link can access',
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
  embedded?: boolean;
  securityPolicy?: EffectiveSecurityPolicy | undefined;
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
  embedded = false,
  securityPolicy,
}: ShareMenuProps) {
  const [activeTab, setActiveTab] = useState<'share' | 'publish'>('share');
  const publicSharingDisabled = Boolean(securityPolicy?.disable_public_page_sharing);
  const guestInvitesDisabled = Boolean(securityPolicy?.disable_guest_invites);
  const generalAccessOptions = useMemo<readonly SelectOption<ClientGeneralAccessMode>[]>(
    () =>
      GENERAL_ACCESS_OPTIONS.map((opt) =>
        opt.value === 'public_link' && publicSharingDisabled
          ? {
              ...opt,
              label: 'Anyone with link (Disabled by policy)',
              disabled: true,
            }
          : opt,
      ),
    [publicSharingDisabled],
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
        setInviteError('Enter an email, member name, or pick a group.');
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
          setInviteError('External guest invites are disabled by security policy.');
          return;
        }
        resolved = { kind: 'guest', email: trimmed };
      } else {
        setInviteError('Enter a valid email address or select a workspace member or group.');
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
        setInviteError('External guest invites are disabled by security policy.');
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
      <Globe size={14} className="text-sky-500 shrink-0" />
    ) : shareState.generalAccess.mode === 'workspace' ? (
      <Building2 size={14} className="text-emerald-500 shrink-0" />
    ) : (
      <Lock size={14} className="opacity-70 shrink-0" />
    );

  return (
    <div
      data-testid="share-popover"
      className={
        embedded
          ? 'w-[440px] max-w-[92vw] text-xs select-text'
          : 'absolute right-0 top-8 z-50 w-[440px] max-w-[92vw] rounded-xl border text-xs select-text'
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
        <div role="tablist" aria-label="Share or Publish" className="flex items-center gap-4">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'share'}
            data-testid="share-tab-share"
            onClick={() => setActiveTab('share')}
            className={`border-b-2 pb-2 text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'share' ? '' : 'border-transparent opacity-60 hover:opacity-100'
            }`}
            style={
              activeTab === 'share'
                ? { borderColor: 'var(--yesson-text)', color: 'var(--yesson-text)' }
                : undefined
            }
          >
            Share
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'publish'}
            data-testid="share-tab-publish"
            onClick={() => setActiveTab('publish')}
            className={`border-b-2 pb-2 text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'publish' ? '' : 'border-transparent opacity-60 hover:opacity-100'
            }`}
            style={
              activeTab === 'publish'
                ? { borderColor: 'var(--yesson-text)', color: 'var(--yesson-text)' }
                : undefined
            }
          >
            Publish
          </button>
        </div>

        {shareState.restrictAccess && activeTab === 'share' && (
          <span
            data-testid="share-restricted-pill"
            className="mb-1.5 inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400 shrink-0"
          >
            <ShieldAlert size={11} />
            Restricted
          </span>
        )}
      </div>

      {activeTab === 'publish' ? (
        <div data-testid="share-publish-pane" className="p-4 space-y-4">
          <div className="flex items-start gap-3">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <Globe size={18} className="opacity-75" />
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-[13px]">Publish to web</div>
              <p className="text-[11px] leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
                Publish &ldquo;{pageTitle || 'Untitled'}&rdquo; as a read-only public webpage with
                custom slugs, link expiration, and search-engine visibility controls.
              </p>
            </div>
          </div>

          <div
            className="rounded-lg border p-3 space-y-2 text-[11px]"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex items-center justify-between">
              <span className="font-medium">Public web publishing</span>
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                style={{
                  backgroundColor: 'var(--yesson-accent-subtle)',
                  color: 'var(--yesson-accent)',
                }}
              >
                Coming in MS-09
              </span>
            </div>
            <p style={{ color: 'var(--yesson-text-muted)' }}>
              In the meantime, switch <strong>General access</strong> on the <strong>Share</strong>{' '}
              tab to <strong>Anyone with link</strong> to share a link immediately.
            </p>
          </div>
        </div>
      ) : (
        <div className="p-3.5 space-y-3">
          {/* Header */}
          <div className="min-w-0">
            <div className="font-semibold text-[13px] truncate">
              Share &ldquo;{pageTitle || 'Untitled'}&rdquo;
            </div>
            {!canShare && (
              <div
                data-testid="share-readonly-notice"
                className="text-[11px] mt-0.5"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                Only people with Full access can change sharing settings.
              </div>
            )}
          </div>

          {/* Invite members, groups, or external guests by email */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <input
                  type="text"
                  data-testid="share-invite-input"
                  disabled={!canShare}
                  value={query}
                  placeholder="Email, member name, or group..."
                  className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-[#2383e2] disabled:opacity-50"
                  style={{ borderColor: 'var(--yesson-border)' }}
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
                    data-testid="share-invite-suggestions"
                    role="listbox"
                    className="absolute left-0 right-0 top-full mt-1 z-50 max-h-44 overflow-y-auto rounded-lg border py-1"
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
                            <span className="inline-flex items-center gap-0.5 rounded bg-neutral-500/15 px-1.5 py-0.5 text-[10px] opacity-75">
                              <Users size={10} /> Group ({item.group.memberCount})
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
                              Member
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
                          <UserPlus size={13} className="text-sky-500 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">{item.email}</div>
                            <div
                              className="text-[10px]"
                              style={{ color: 'var(--yesson-text-muted)' }}
                            >
                              Invite external guest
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
                ariaLabel="Invite permission level"
                disabled={!canShare}
                value={inviteLevel}
                onValueChange={setInviteLevel}
                className="h-7 shrink-0 text-[11px]"
                contentClassName="w-60"
                options={PERMISSION_SELECT_OPTIONS}
              />

              <button
                type="button"
                data-testid="share-invite-submit"
                disabled={!canShare}
                onClick={() => commitInvite(selectedSuggestion)}
                className="h-7 rounded-md px-3 text-xs font-medium text-white disabled:opacity-50 cursor-pointer shrink-0"
                style={{ backgroundColor: 'var(--yesson-accent)' }}
              >
                Invite
              </button>
            </div>

            {inviteError && (
              <div data-testid="share-invite-error" className="text-[11px] text-rose-500">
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
                  Restrict access
                </div>
                <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  Break inherited permissions from parent pages
                </div>
              </div>
              <label className="inline-flex items-center cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  data-testid="share-restrict-toggle"
                  disabled={!canShare}
                  checked={shareState.restrictAccess}
                  onChange={(e) => onToggleRestrictAccess(e.target.checked)}
                  className="h-4 w-4 accent-amber-500 cursor-pointer disabled:opacity-50"
                />
              </label>
            </div>
          )}

          {/* People, groups & guests list */}
          <div className="space-y-1.5">
            <div
              className="text-[11px] font-semibold uppercase tracking-wide"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              People, groups &amp; guests with access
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
                No individual people, groups, or guests added yet.
              </div>
            ) : (
              <div data-testid="share-entries-list" className="max-h-44 overflow-y-auto space-y-1">
                {shareState.entries.map((entry) => (
                  <div
                    key={`${entry.subjectType}:${entry.subjectId}`}
                    data-testid={`share-entry-${entry.subjectId}`}
                    className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 yesson-hover"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="text-sm shrink-0">{entry.avatar}</span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="truncate font-medium">{entry.displayName}</span>
                          {entry.subjectType === 'group' && (
                            <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-600 dark:text-indigo-300">
                              Group
                            </span>
                          )}
                          {entry.subjectType === 'guest' && (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-300">
                              {entry.pending ? 'Guest · Pending' : 'Guest'}
                            </span>
                          )}
                          {entry.inherited && (
                            <span
                              data-testid={`share-inherited-badge-${entry.subjectId}`}
                              className="rounded bg-neutral-500/15 px-1.5 py-0.5 text-[10px] opacity-80"
                              title={`Inherited from "${entry.sourcePageTitle}"`}
                            >
                              Inherited from {entry.sourcePageTitle}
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
                        ariaLabel={`Permission for ${entry.displayName}`}
                        disabled={!canShare}
                        value={entry.level}
                        onValueChange={(lvl) =>
                          onUpdateEntryLevel(entry.subjectType, entry.subjectId, lvl)
                        }
                        className="h-6 px-2 text-[11px]"
                        contentClassName="w-60"
                        options={PERMISSION_SELECT_OPTIONS}
                      />

                      {canShare && !entry.inherited && (
                        <button
                          type="button"
                          data-testid={`share-entry-remove-${entry.subjectId}`}
                          aria-label={`Remove ${entry.displayName}`}
                          title="Remove access"
                          onClick={() => onRemoveEntry(entry.subjectType, entry.subjectId)}
                          className="rounded p-1 opacity-60 hover:opacity-100 hover:bg-rose-500/10 hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 size={12} />
                        </button>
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
                General access
              </span>
              {shareState.generalAccess.source === 'inherited' &&
                shareState.generalAccess.inheritedFromTitle && (
                  <span
                    data-testid="share-general-inherited-badge"
                    className="rounded bg-neutral-500/15 px-1.5 py-0.5 text-[10px] opacity-80"
                  >
                    Inherited from {shareState.generalAccess.inheritedFromTitle}
                  </span>
                )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {generalIcon}
                <Select
                  data-testid="share-general-mode"
                  ariaLabel="General access mode"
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
                  ariaLabel="General access level"
                  disabled={!canShare}
                  value={shareState.generalAccess.level ?? 'can_view'}
                  onValueChange={(lvl) =>
                    onUpdateGeneralAccess(shareState.generalAccess.mode, lvl)
                  }
                  className="h-7 shrink-0 text-[11px]"
                  contentClassName="w-60"
                  options={PERMISSION_SELECT_OPTIONS}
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
                ? 'Link viewers respect the level above'
                : 'Only people with access can open this link'}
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
              {copiedLink ? <Check size={13} className="text-emerald-500" /> : <Link2 size={13} />}
              {copiedLink ? 'Link copied' : 'Copy link'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
