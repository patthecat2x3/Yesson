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
import { useMemo, useState } from 'react';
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

const ALL_PERMISSION_LEVELS: readonly ClientPermissionLevel[] = [
  'full_access',
  'can_edit',
  'can_edit_content',
  'can_comment',
  'can_view',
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
}: ShareMenuProps) {
  const [query, setQuery] = useState('');
  const [selectedSuggestion, setSelectedSuggestion] = useState<InviteSuggestion | null>(null);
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
      isValidEmailAddress(q) &&
      !people.some((p) => personEmail(p).toLowerCase() === q)
    ) {
      list.unshift({ kind: 'guest', email: q });
    }
    return list;
  }, [groups, people, query]);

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
          ? 'w-[420px] max-w-[92vw] p-3.5 text-xs space-y-3 select-text'
          : 'absolute right-0 top-8 z-50 w-[420px] max-w-[92vw] rounded-xl border p-3.5 text-xs space-y-3 select-text'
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
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold text-[13px] truncate">
            Share &ldquo;{pageTitle || 'Untitled'}&rdquo;
          </div>
          {!canShare && (
            <div data-testid="share-readonly-notice" className="text-[11px] opacity-65 mt-0.5">
              Only people with Full access can change sharing settings.
            </div>
          )}
        </div>
        {shareState.restrictAccess && (
          <span
            data-testid="share-restricted-pill"
            className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400 shrink-0"
          >
            <ShieldAlert size={11} />
            Restricted
          </span>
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
              className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50"
              style={{ borderColor: 'var(--yesson-border)' }}
              onFocus={() => setSuggestionsOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setSelectedSuggestion(null);
                setInviteError(null);
                setSuggestionsOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitInvite(selectedSuggestion);
                } else if (e.key === 'Escape') {
                  setSuggestionsOpen(false);
                }
              }}
            />

            {suggestionsOpen && canShare && suggestions.length > 0 && (
              <div
                data-testid="share-invite-suggestions"
                className="absolute left-0 right-0 top-full mt-1 z-50 max-h-44 overflow-y-auto rounded-lg border py-1"
                style={{
                  backgroundColor: 'var(--yesson-bg-elevated)',
                  borderColor: 'var(--yesson-border)',
                  boxShadow: 'var(--yesson-shadow-popover)',
                }}
              >
                {suggestions.map((item) => {
                  if (item.kind === 'group') {
                    return (
                      <button
                        key={`g-${item.group.id}`}
                        type="button"
                        data-testid={`share-suggest-group-${item.group.id}`}
                        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
                        onClick={() => {
                          setSelectedSuggestion(item);
                          setQuery(item.group.name);
                          setSuggestionsOpen(false);
                        }}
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
                        data-testid={`share-suggest-user-${item.person.id}`}
                        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
                        onClick={() => {
                          setSelectedSuggestion(item);
                          setQuery(item.email);
                          setSuggestionsOpen(false);
                        }}
                      >
                        <span className="text-sm">{item.person.avatar}</span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{item.person.name}</div>
                          <div className="truncate text-[10px] opacity-60">{item.email}</div>
                        </div>
                        <span className="text-[10px] opacity-60">Member</span>
                      </button>
                    );
                  }
                  return (
                    <button
                      key={`guest-${item.email}`}
                      type="button"
                      data-testid="share-suggest-guest"
                      className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-neutral-500/10 cursor-pointer"
                      onClick={() => {
                        setSelectedSuggestion(item);
                        setQuery(item.email);
                        setSuggestionsOpen(false);
                      }}
                    >
                      <UserPlus size={13} className="text-sky-500 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{item.email}</div>
                        <div className="text-[10px] opacity-65">Invite external guest (unlimited)</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <select
            data-testid="share-invite-level"
            aria-label="Invite permission level"
            disabled={!canShare}
            value={inviteLevel}
            onChange={(e) => setInviteLevel(e.target.value as ClientPermissionLevel)}
            className="rounded-md border bg-transparent px-2 py-1.5 text-xs outline-none cursor-pointer disabled:opacity-50"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-elevated)',
            }}
          >
            {ALL_PERMISSION_LEVELS.map((lvl) => (
              <option key={lvl} value={lvl}>
                {PERMISSION_LEVEL_LABELS[lvl]}
              </option>
            ))}
          </select>

          <button
            type="button"
            data-testid="share-invite-submit"
            disabled={!canShare}
            onClick={() => commitInvite(selectedSuggestion)}
            className="rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer shrink-0"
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
            <div className="text-[11px] opacity-65">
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
        <div className="text-[11px] font-semibold uppercase tracking-wide opacity-60">
          People, groups &amp; guests with access
        </div>
        {shareState.entries.length === 0 ? (
          <div
            data-testid="share-entries-empty"
            className="rounded-md border border-dashed px-2.5 py-2 text-[11px] opacity-65"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            No individual people, groups, or guests added yet.
          </div>
        ) : (
          <div data-testid="share-entries-list" className="max-h-44 overflow-y-auto space-y-1">
            {shareState.entries.map((entry) => (
              <div
                key={`${entry.subjectType}:${entry.subjectId}`}
                data-testid={`share-entry-${entry.subjectId}`}
                className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-neutral-500/5"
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
                      <div className="truncate text-[10px] opacity-60">{entry.email}</div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <select
                    data-testid={`share-entry-level-${entry.subjectId}`}
                    aria-label={`Permission for ${entry.displayName}`}
                    disabled={!canShare}
                    value={entry.level}
                    onChange={(e) =>
                      onUpdateEntryLevel(
                        entry.subjectType,
                        entry.subjectId,
                        e.target.value as ClientPermissionLevel,
                      )
                    }
                    className="rounded border bg-transparent px-1.5 py-0.5 text-[11px] outline-none cursor-pointer disabled:opacity-50"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg-elevated)',
                    }}
                  >
                    {ALL_PERMISSION_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {PERMISSION_LEVEL_LABELS[lvl]}
                      </option>
                    ))}
                  </select>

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
          <span className="text-[11px] font-semibold uppercase tracking-wide opacity-60">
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
            <select
              data-testid="share-general-mode"
              aria-label="General access mode"
              disabled={!canShare}
              value={shareState.generalAccess.mode}
              onChange={(e) => {
                const nextMode = e.target.value as ClientGeneralAccessMode;
                onUpdateGeneralAccess(
                  nextMode,
                  nextMode === 'private' ? null : (shareState.generalAccess.level ?? 'can_view'),
                );
              }}
              className="flex-1 min-w-0 rounded border bg-transparent px-2 py-1 text-xs outline-none cursor-pointer disabled:opacity-50"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-elevated)',
              }}
            >
              <option value="private">Private — only people invited</option>
              <option value="workspace">Anyone in workspace</option>
              <option value="public_link">Anyone with link</option>
            </select>
          </div>

          {shareState.generalAccess.mode !== 'private' && (
            <select
              data-testid="share-general-level"
              aria-label="General access level"
              disabled={!canShare}
              value={shareState.generalAccess.level ?? 'can_view'}
              onChange={(e) =>
                onUpdateGeneralAccess(
                  shareState.generalAccess.mode,
                  e.target.value as ClientPermissionLevel,
                )
              }
              className="rounded border bg-transparent px-1.5 py-1 text-[11px] outline-none cursor-pointer disabled:opacity-50"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-elevated)',
              }}
            >
              {ALL_PERMISSION_LEVELS.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {PERMISSION_LEVEL_LABELS[lvl]}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Footer: Copy Link */}
      <div
        className="flex items-center justify-between gap-2 border-t pt-2.5"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <span className="text-[11px] opacity-60">
          {shareState.generalAccess.mode === 'public_link'
            ? 'Link viewers respect the level above'
            : 'Only people with access can open this link'}
        </span>
        <button
          type="button"
          data-testid="share-copy-link-btn"
          className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-medium hover:bg-neutral-500/10 cursor-pointer shrink-0"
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
  );
}
