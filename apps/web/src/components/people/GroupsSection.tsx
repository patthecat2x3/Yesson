import type { WorkspaceGroup, WorkspaceMember } from '@yesson/contracts';
import { Button, IconButton, Input, Select, SettingSection, Tooltip } from '@yesson/ui';
import { ChevronDown, ChevronRight, Pencil, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '../../lib/i18n/I18nProvider';
import { PersonLine } from './MemberRow';
import type { PendingConfirmation, RunPeopleAction } from './WorkspacePeoplePanel';

export interface GroupsSectionProps {
  busy: boolean;
  canManage: boolean;
  groups: readonly WorkspaceGroup[];
  members: readonly WorkspaceMember[];
  run: RunPeopleAction;
  onConfirm: (confirmation: PendingConfirmation) => void;
  onCreate: (name: string) => Promise<unknown>;
  onRename: (groupId: string, name: string) => Promise<unknown>;
  onDelete: (groupId: string) => Promise<unknown>;
  onAddMember: (groupId: string, userId: string) => Promise<unknown>;
  onRemoveMember: (groupId: string, userId: string) => Promise<unknown>;
}

export function GroupsSection({ groups, onCreate, ...rest }: GroupsSectionProps) {
  const { t } = useI18n();
  const { busy, canManage, run } = rest;
  const [name, setName] = useState('');

  return (
    <SettingSection title={t('people.groups')} description={t('people.groupsDescription')}>
      {canManage && (
        <form
          className="flex flex-wrap items-center gap-2 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => onCreate(name.trim())).then((ok) => {
              if (ok) setName('');
            });
          }}
        >
          <Input
            required
            inputSize="md"
            maxLength={200}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('people.groupName')}
            aria-label={t('people.groupName')}
            data-testid="people-group-name"
            className="min-w-[180px] flex-1"
          />
          <Button
            type="submit"
            size="md"
            disabled={busy || name.trim().length === 0}
            data-testid="people-group-create-btn"
          >
            {t('people.createGroup')}
          </Button>
        </form>
      )}
      {groups.length === 0 ? (
        <p className="py-3" style={{ color: 'var(--yesson-text-muted)' }}>
          {t('people.noGroups')}
        </p>
      ) : (
        <div>
          {groups.map((group) => (
            <GroupRow key={group.id} {...rest} group={group} />
          ))}
        </div>
      )}
    </SettingSection>
  );
}

function GroupRow({
  group,
  members,
  busy,
  canManage,
  run,
  onConfirm,
  onRename,
  onDelete,
  onAddMember,
  onRemoveMember,
}: Omit<GroupsSectionProps, 'groups' | 'onCreate'> & { group: WorkspaceGroup }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [renameDraft, setRenameDraft] = useState<string | null>(null);

  const memberIds = new Set(group.member_ids ?? []);
  const groupMembers = members.filter((m) => memberIds.has(m.user_id));
  const candidates = members.filter((m) => !memberIds.has(m.user_id) && m.status === 'active');
  const nameOf = (m: WorkspaceMember) => m.user?.name || m.user?.email || m.user_id;

  return (
    <div
      data-testid={`people-group-${group.id}`}
      className="border-b last:border-b-0"
      style={{ borderColor: 'var(--yesson-border-subtle)' }}
    >
      {renameDraft !== null ? (
        <form
          className="flex items-center gap-2 py-2"
          onSubmit={(e) => {
            e.preventDefault();
            const next = renameDraft.trim();
            if (!next || next === group.name) {
              setRenameDraft(null);
              return;
            }
            void run(() => onRename(group.id, next)).then((ok) => {
              if (ok) setRenameDraft(null);
            });
          }}
        >
          <Input
            autoFocus
            required
            inputSize="md"
            maxLength={200}
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            aria-label={t('people.groupName')}
            data-testid={`people-group-rename-input-${group.id}`}
            className="flex-1"
          />
          <Button size="md" variant="ghost" onClick={() => setRenameDraft(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            size="md"
            variant="secondary"
            disabled={busy || renameDraft.trim().length === 0}
            data-testid={`people-group-rename-save-${group.id}`}
          >
            {t('common.save')}
          </Button>
        </form>
      ) : (
        <div className="flex items-center justify-between gap-3 py-2">
          <button
            type="button"
            aria-expanded={expanded}
            data-testid={`people-group-toggle-${group.id}`}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-[var(--yesson-radius-sm,6px)] px-1 py-1 text-left yesson-hover cursor-pointer"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <span aria-hidden="true">{group.icon}</span>
            <span className="truncate text-[13px] font-medium">{group.name}</span>
            <span className="shrink-0 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('people.peopleCount', { count: groupMembers.length })}
            </span>
          </button>
          {canManage && (
            <div className="flex shrink-0 items-center gap-1">
              <Tooltip content={t('people.renameGroup')} asChild>
                <IconButton
                  size="md"
                  disabled={busy}
                  aria-label={t('people.renameGroupName', { name: group.name })}
                  data-testid={`people-group-rename-${group.id}`}
                  onClick={() => setRenameDraft(group.name)}
                >
                  <Pencil size={13} />
                </IconButton>
              </Tooltip>
              <Tooltip content={t('people.deleteGroup')} asChild>
                <IconButton
                  size="md"
                  disabled={busy}
                  aria-label={t('people.deleteGroupName', { name: group.name })}
                  data-testid={`people-group-delete-${group.id}`}
                  onClick={() =>
                    onConfirm({
                      title: t('people.deleteGroupTitle', { name: group.name }),
                      body: t('people.deleteGroupBody'),
                      confirmLabel: t('people.deleteGroup'),
                      action: () => onDelete(group.id),
                    })
                  }
                >
                  <Trash2 size={13} />
                </IconButton>
              </Tooltip>
            </div>
          )}
        </div>
      )}
      {expanded && (
        <div className="pb-2 pl-6">
          {canManage && candidates.length > 0 && (
            <div className="py-1.5">
              <Select<string>
                size="sm"
                value=""
                disabled={busy}
                onValueChange={(userId) => void run(() => onAddMember(group.id, userId))}
                placeholder={t('people.addPerson')}
                ariaLabel={t('people.addPersonToGroup', { name: group.name })}
                data-testid={`people-group-add-${group.id}`}
                options={candidates.map((m) => ({ value: m.user_id, label: nameOf(m) }))}
              />
            </div>
          )}
          {groupMembers.length === 0 && (
            <p className="py-1.5" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('people.emptyGroup')}
            </p>
          )}
          {groupMembers.map((m) => (
            <PersonLine
              key={m.id}
              name={nameOf(m)}
              detail={m.user?.email ?? ''}
              avatarUrl={m.user?.avatar_url}
            >
              {canManage && (
                <Tooltip content={t('people.removeFromGroup')} asChild>
                  <IconButton
                    size="md"
                    disabled={busy}
                    aria-label={t('people.removeNameFromGroup', {
                      name: nameOf(m),
                      group: group.name,
                    })}
                    data-testid={`people-group-${group.id}-remove-${m.user_id}`}
                    onClick={() => void run(() => onRemoveMember(group.id, m.user_id))}
                  >
                    <X size={14} />
                  </IconButton>
                </Tooltip>
              )}
            </PersonLine>
          ))}
        </div>
      )}
    </div>
  );
}
