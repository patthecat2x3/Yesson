import type { WorkspaceMember, WorkspaceRole } from '@yesson/contracts';
import { Badge, IconButton, Select, Tooltip } from '@yesson/ui';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useI18n } from '../../lib/i18n/I18nProvider';
import { PersonAvatar } from './PersonAvatar';
import type { PendingConfirmation, RunPeopleAction } from './WorkspacePeoplePanel';

const ROLE_ORDER: readonly WorkspaceRole[] = [
  'workspace_owner',
  'membership_admin',
  'member',
  'guest',
];

/** Roles `viewerRole` may hand out. Only owners can create other owners. */
export function assignableRoles(viewerRole: WorkspaceRole | null): readonly WorkspaceRole[] {
  return viewerRole === 'workspace_owner'
    ? ROLE_ORDER
    : ROLE_ORDER.filter((role) => role !== 'workspace_owner');
}

/** What the people sections share: who is looking, and how to send a change. */
export interface PeopleSectionProps {
  busy: boolean;
  canManage: boolean;
  viewerRole: WorkspaceRole | null;
  currentUserId: string | null;
  workspaceName: string;
  run: RunPeopleAction;
  onConfirm: (confirmation: PendingConfirmation) => void;
  onChangeRole: (member: WorkspaceMember, role: WorkspaceRole) => Promise<unknown>;
  onRemove: (member: WorkspaceMember) => Promise<unknown>;
}

export function PersonLine({
  name,
  detail,
  avatarUrl,
  children,
  testId,
}: {
  name: ReactNode;
  detail: ReactNode;
  avatarUrl?: string | null | undefined;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className="flex items-center justify-between gap-3 border-b py-2.5 last:border-b-0"
      style={{ borderColor: 'var(--yesson-border-subtle)' }}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <PersonAvatar name={typeof name === 'string' ? name : ''} url={avatarUrl} />
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium">{name}</div>
          <div className="truncate text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {detail}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

export function MemberRow({
  member,
  isLastOwner = false,
  busy,
  canManage,
  viewerRole,
  currentUserId,
  workspaceName,
  run,
  onConfirm,
  onChangeRole,
  onRemove,
}: PeopleSectionProps & { member: WorkspaceMember; isLastOwner?: boolean }) {
  const { t } = useI18n();
  const isSelf = member.user_id === currentUserId;
  const displayName = member.user?.name || member.user?.email || member.user_id;
  const email = member.user?.email ?? '';
  const canEdit =
    canManage &&
    !isLastOwner &&
    (viewerRole === 'workspace_owner' || member.role !== 'workspace_owner');

  const changeRole = (role: WorkspaceRole) => {
    if (role === member.role) return;
    if (!isSelf) {
      void run(() => onChangeRole(member, role));
      return;
    }
    onConfirm({
      title: t('people.changeOwnRoleTitle'),
      body: t('people.changeOwnRoleBody', { role: t(`people.role.${role}`) }),
      confirmLabel: t('people.changeRole'),
      action: () => onChangeRole(member, role),
    });
  };

  return (
    <PersonLine
      testId={`people-member-${member.user_id}`}
      name={isSelf ? t('people.nameYou', { name: displayName }) : displayName}
      detail={isLastOwner && canManage ? `${email} · ${t('people.lastOwnerHint')}` : email}
      avatarUrl={member.user?.avatar_url}
    >
      {member.status === 'suspended' && <Badge variant="warn">{t('people.suspended')}</Badge>}
      {canEdit ? (
        <Select<WorkspaceRole>
          size="sm"
          value={member.role}
          onValueChange={changeRole}
          disabled={busy}
          ariaLabel={t('people.roleOfName', { name: displayName })}
          data-testid={`people-role-${member.user_id}`}
          options={assignableRoles(viewerRole).map((role) => ({
            value: role,
            label: t(`people.role.${role}`),
          }))}
        />
      ) : (
        <Badge variant="neutral" data-testid={`people-role-badge-${member.user_id}`}>
          {t(`people.role.${member.role}`)}
        </Badge>
      )}
      {canEdit && !isSelf && (
        <Tooltip content={t('people.removeFromWorkspace')} asChild>
          <IconButton
            size="md"
            disabled={busy}
            aria-label={t('common.removeName', { name: displayName })}
            data-testid={`people-remove-${member.user_id}`}
            onClick={() =>
              onConfirm({
                title: t('people.removeTitle', { name: displayName }),
                body: t('people.removeBody', { workspace: workspaceName }),
                confirmLabel: t('common.remove'),
                action: () => onRemove(member),
              })
            }
          >
            <X size={14} />
          </IconButton>
        </Tooltip>
      )}
    </PersonLine>
  );
}
