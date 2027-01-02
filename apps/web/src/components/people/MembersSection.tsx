import type { WorkspaceMember, WorkspaceRole } from '@yesson/contracts';
import { Button, Input, Select, SettingSection } from '@yesson/ui';
import { useState } from 'react';
import { useI18n } from '../../lib/i18n/I18nProvider';
import { assignableRoles, MemberRow, type PeopleSectionProps } from './MemberRow';

export function MembersSection({
  members,
  onInvite,
  ...shared
}: PeopleSectionProps & {
  members: readonly WorkspaceMember[];
  onInvite: (email: string, role: WorkspaceRole) => Promise<unknown>;
}) {
  const { t } = useI18n();
  const { busy, canManage, run, viewerRole } = shared;
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<WorkspaceRole>('member');
  const activeOwnerCount = members.filter(
    (m) => m.role === 'workspace_owner' && m.status === 'active',
  ).length;

  return (
    <SettingSection
      title={t('settings.members')}
      description={
        canManage
          ? t('people.membersManageDescription')
          : t('people.membersDescription', { name: shared.workspaceName })
      }
    >
      {canManage && (
        <form
          className="flex flex-wrap items-center gap-2 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => onInvite(email.trim(), role)).then((ok) => {
              if (ok) setEmail('');
            });
          }}
        >
          <Input
            type="email"
            required
            inputSize="md"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={t('people.emailPlaceholder')}
            aria-label={t('people.memberEmail')}
            data-testid="people-invite-email"
            className="min-w-[180px] flex-1"
          />
          <Select<WorkspaceRole>
            size="md"
            value={role}
            onValueChange={setRole}
            ariaLabel={t('people.inviteRole')}
            data-testid="people-invite-role"
            options={assignableRoles(viewerRole)
              .filter((option) => option !== 'guest')
              .map((option) => ({ value: option, label: t(`people.role.${option}`) }))}
          />
          <Button
            type="submit"
            size="md"
            disabled={busy || email.trim().length === 0}
            data-testid="people-invite-btn"
          >
            {t('people.addMember')}
          </Button>
        </form>
      )}
      <div>
        {members.map((member) => (
          <MemberRow
            key={member.id}
            {...shared}
            member={member}
            isLastOwner={
              member.role === 'workspace_owner' &&
              member.status === 'active' &&
              activeOwnerCount === 1
            }
          />
        ))}
      </div>
    </SettingSection>
  );
}
