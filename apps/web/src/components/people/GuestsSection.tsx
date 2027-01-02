import type { GuestInvite, PermissionLevel, WorkspaceMember } from '@yesson/contracts';
import { Button, Callout, IconButton, Input, Select, SettingSection, Tooltip } from '@yesson/ui';
import { X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { buildGuestInviteLink } from '../../lib/identity-api';
import { useI18n } from '../../lib/i18n/I18nProvider';
import { MemberRow, type PeopleSectionProps, PersonLine } from './MemberRow';
import type { PeoplePageOption } from './WorkspacePeoplePanel';

const GUEST_LEVELS: readonly PermissionLevel[] = [
  'can_view',
  'can_comment',
  'can_edit_content',
  'can_edit',
  'full_access',
];

const MAX_PAGE_MATCHES = 6;

export function GuestsSection({
  guests,
  invites,
  pages,
  invitesDisabled,
  onInvite,
  onRevoke,
  ...shared
}: PeopleSectionProps & {
  guests: readonly WorkspaceMember[];
  invites: readonly GuestInvite[];
  pages: readonly PeoplePageOption[];
  invitesDisabled: boolean;
  onInvite: (input: { email: string; blockId: string; level: PermissionLevel }) => Promise<unknown>;
  onRevoke: (inviteId: string) => Promise<unknown>;
}) {
  const { t } = useI18n();
  const { busy, canManage, run } = shared;
  const [email, setEmail] = useState('');
  const [level, setLevel] = useState<PermissionLevel>('can_view');
  const [pageQuery, setPageQuery] = useState('');
  const [page, setPage] = useState<PeoplePageOption | null>(null);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);

  const titleOf = (option: PeoplePageOption) => option.title.trim() || t('common.newPage');
  const titlesById = useMemo(() => new Map(pages.map((p) => [p.id, p.title])), [pages]);
  const normalizedQuery = pageQuery.trim().toLowerCase();
  const pageMatches =
    page || !normalizedQuery
      ? []
      : pages
          .filter((p) => titleOf(p).toLowerCase().includes(normalizedQuery))
          .slice(0, MAX_PAGE_MATCHES);

  const copyLink = async (invite: GuestInvite) => {
    try {
      await navigator.clipboard.writeText(buildGuestInviteLink(invite.token));
      setCopiedInviteId(invite.id);
    } catch {
      setCopiedInviteId(null);
    }
  };

  return (
    <>
      <SettingSection title={t('people.guests')} description={t('people.guestsDescription')}>
        {canManage && invitesDisabled && (
          <div className="py-3">
            <Callout variant="neutral" data-testid="people-guest-invites-disabled">
              {t('people.guestInvitesDisabled')}
            </Callout>
          </div>
        )}
        {canManage && !invitesDisabled && (
          <form
            className="space-y-2 py-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!page) return;
              void run(() => onInvite({ email: email.trim(), blockId: page.id, level })).then(
                (ok) => {
                  if (!ok) return;
                  setEmail('');
                  setPage(null);
                  setPageQuery('');
                },
              );
            }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="email"
                required
                inputSize="md"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t('people.emailPlaceholder')}
                aria-label={t('people.guestEmail')}
                data-testid="people-guest-email"
                className="min-w-[180px] flex-1"
              />
              <Input
                required
                inputSize="md"
                value={page ? titleOf(page) : pageQuery}
                onChange={(e) => {
                  setPage(null);
                  setPageQuery(e.target.value);
                }}
                placeholder={t('people.searchPage')}
                aria-label={t('people.guestPage')}
                data-testid="people-guest-page"
                className="min-w-[150px] flex-1"
              />
              <Select<PermissionLevel>
                size="md"
                value={level}
                onValueChange={setLevel}
                ariaLabel={t('people.guestAccess')}
                data-testid="people-guest-level"
                options={GUEST_LEVELS.map((option) => ({
                  value: option,
                  label: t(`share.level.${option}`),
                }))}
              />
              <Button
                type="submit"
                size="md"
                disabled={busy || !page || email.trim().length === 0}
                data-testid="people-guest-invite-btn"
              >
                {t('people.inviteGuest')}
              </Button>
            </div>
            {pageMatches.length > 0 && (
              <div data-testid="people-guest-page-matches">
                {pageMatches.map((match) => (
                  <button
                    key={match.id}
                    type="button"
                    className="block w-full truncate rounded-[var(--yesson-radius-sm,6px)] px-2.5 py-1.5 text-left text-xs yesson-hover cursor-pointer"
                    onClick={() => setPage(match)}
                  >
                    {titleOf(match)}
                  </button>
                ))}
              </div>
            )}
            {!page && normalizedQuery && pageMatches.length === 0 && (
              <p className="px-2.5 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('people.noMatchingPages')}
              </p>
            )}
          </form>
        )}
        {guests.length === 0 ? (
          <p className="py-3" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('people.noGuests')}
          </p>
        ) : (
          <div>
            {guests.map((guest) => (
              <MemberRow key={guest.id} {...shared} member={guest} />
            ))}
          </div>
        )}
      </SettingSection>

      {canManage && invites.length > 0 && (
        <SettingSection
          title={t('people.pendingInvites')}
          description={t('people.pendingInvitesDescription')}
        >
          {invites.map((invite) => (
            <PersonLine
              key={invite.id}
              testId={`people-invite-${invite.id}`}
              name={invite.email}
              detail={`${titlesById.get(invite.block_id)?.trim() || t('common.newPage')} · ${t(
                `share.level.${invite.permission_level}`,
              )}`}
            >
              <Button
                size="sm"
                variant="secondary"
                data-testid={`people-invite-copy-${invite.id}`}
                onClick={() => void copyLink(invite)}
              >
                {copiedInviteId === invite.id ? t('common.copied') : t('common.copyLink')}
              </Button>
              <Tooltip content={t('people.revokeInvite')} asChild>
                <IconButton
                  size="md"
                  disabled={busy}
                  aria-label={t('people.revokeInviteFor', { email: invite.email })}
                  data-testid={`people-invite-revoke-${invite.id}`}
                  onClick={() => void run(() => onRevoke(invite.id))}
                >
                  <X size={14} />
                </IconButton>
              </Tooltip>
            </PersonLine>
          ))}
        </SettingSection>
      )}
    </>
  );
}
