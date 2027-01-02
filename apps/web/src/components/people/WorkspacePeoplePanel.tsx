import type {
  GuestInvite,
  PermissionLevel,
  WorkspaceGroup,
  WorkspaceMember,
  WorkspaceRole,
} from '@yesson/contracts';
import { Badge, Button, Callout, Dialog, Tabs } from '@yesson/ui';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  addWorkspaceGroupMember,
  createGuestInvite,
  createWorkspaceGroup,
  deleteWorkspaceGroup,
  inviteWorkspaceMember,
  listGuestInvites,
  listWorkspaceGroups,
  listWorkspaceMembers,
  removeWorkspaceGroupMember,
  removeWorkspaceMember,
  renameWorkspaceGroup,
  revokeGuestInvite,
  updateWorkspaceMemberRole,
} from '../../lib/identity-api';
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { WorkspacePerson } from '../../types/inbox';
import { GroupsSection } from './GroupsSection';
import { GuestsSection } from './GuestsSection';
import { MembersSection } from './MembersSection';
import { PersonAvatar } from './PersonAvatar';
import { useIdentityErrorText } from './use-identity-error';

export interface PeoplePageOption {
  id: string;
  title: string;
}

export interface WorkspacePeoplePanelProps {
  workspaceId: string;
  workspaceName: string;
  currentUserId: string | null;
  isConnectedToServer: boolean;
  /** People known on this device; shown when no server is connected. */
  localPeople: readonly WorkspacePerson[];
  pages: readonly PeoplePageOption[];
  guestInvitesDisabled: boolean;
  onPeopleChanged: () => void;
  onConnectServer?: (() => void) | undefined;
}

/** A change that needs a second click before it is sent. */
export interface PendingConfirmation {
  title: string;
  body: string;
  confirmLabel: string;
  action: () => Promise<unknown>;
}

/** Sends a change, then reloads. Resolves to false when the server refused it. */
export type RunPeopleAction = (action: () => Promise<unknown>) => Promise<boolean>;

export function isWorkspaceManager(role: WorkspaceRole | null | undefined): boolean {
  return role === 'workspace_owner' || role === 'membership_admin';
}

interface PeopleData {
  members: WorkspaceMember[];
  groups: WorkspaceGroup[];
  invites: GuestInvite[];
}

type PeopleTab = 'members' | 'guests' | 'groups';

export function WorkspacePeoplePanel(props: WorkspacePeoplePanelProps) {
  return props.isConnectedToServer ? (
    <ConnectedPeoplePanel key={props.workspaceId} {...props} />
  ) : (
    <LocalPeopleList {...props} />
  );
}

function LocalPeopleList({ localPeople, onConnectServer }: WorkspacePeoplePanelProps) {
  const { t } = useI18n();
  return (
    <div className="space-y-4" data-testid="people-local-panel">
      <div>
        {localPeople.map((person) => (
          <div key={person.id} className="flex items-center justify-between gap-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <PersonAvatar name={person.name} glyph={person.avatar} />
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium">{person.name}</div>
                <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  @{person.handle}
                </div>
              </div>
            </div>
            <Badge variant="neutral">
              {localPeople.length === 1 ? t('common.owner') : t('common.member')}
            </Badge>
          </div>
        ))}
      </div>
      <Callout variant="neutral">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{t('people.localOnlyHint')}</span>
          {onConnectServer && (
            <Button size="sm" variant="secondary" onClick={onConnectServer}>
              {t('common.connectServer')}
            </Button>
          )}
        </div>
      </Callout>
    </div>
  );
}

function ConnectedPeoplePanel({
  workspaceId,
  workspaceName,
  currentUserId,
  pages,
  guestInvitesDisabled,
  onPeopleChanged,
}: WorkspacePeoplePanelProps) {
  const { t } = useI18n();
  const describeError = useIdentityErrorText();
  const confirmTitleId = useId();
  const [tab, setTab] = useState<PeopleTab>('members');
  const [data, setData] = useState<PeopleData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(null);
  const loadEpochRef = useRef(0);

  const load = useCallback(async () => {
    const epoch = ++loadEpochRef.current;
    const [members, groups, invites] = await Promise.all([
      listWorkspaceMembers(workspaceId),
      listWorkspaceGroups(workspaceId),
      listGuestInvites(workspaceId),
    ]);
    if (epoch === loadEpochRef.current) setData({ members, groups, invites });
  }, [workspaceId]);

  const describeErrorRef = useRef(describeError);
  describeErrorRef.current = describeError;
  useEffect(() => {
    let cancelled = false;
    load().catch((err: unknown) => {
      if (!cancelled) setError(describeErrorRef.current(err));
    });
    return () => {
      cancelled = true;
      loadEpochRef.current += 1;
    };
  }, [load]);

  const run = useCallback<RunPeopleAction>(
    async (action) => {
      setBusy(true);
      setError(null);
      let succeeded = false;
      try {
        await action();
        succeeded = true;
        onPeopleChanged();
      } catch (err) {
        setError(describeError(err));
      }
      // Reload after a refusal too: it usually means someone else changed the list meanwhile.
      try {
        await load();
      } catch (err) {
        if (succeeded) setError(describeError(err));
      } finally {
        setBusy(false);
      }
      return succeeded;
    },
    [describeError, load, onPeopleChanged],
  );

  if (!data) {
    return error ? (
      <div role="alert">
        <Callout variant="critical" data-testid="people-error">
          {error}
        </Callout>
      </div>
    ) : (
      <p className="py-3" style={{ color: 'var(--yesson-text-muted)' }}>
        {t('people.loading')}
      </p>
    );
  }

  const viewerRole =
    data.members.find((m) => m.user_id === currentUserId && m.status === 'active')?.role ?? null;
  const canManage = isWorkspaceManager(viewerRole);
  const members = data.members.filter((m) => m.role !== 'guest');
  const guests = data.members.filter((m) => m.role === 'guest');
  const pendingInvites = data.invites.filter((invite) => invite.status === 'pending');
  const sectionProps = {
    busy,
    canManage,
    viewerRole,
    currentUserId,
    workspaceName,
    run,
    onConfirm: setConfirmation,
    onChangeRole: (member: WorkspaceMember, role: WorkspaceRole) =>
      updateWorkspaceMemberRole(workspaceId, member.user_id, role),
    onRemove: (member: WorkspaceMember) => removeWorkspaceMember(workspaceId, member.user_id),
  };

  return (
    <div className="space-y-4" data-testid="people-panel">
      <Tabs<PeopleTab>
        value={tab}
        onValueChange={setTab}
        ariaLabel={t('settings.people')}
        options={[
          {
            value: 'members',
            label: t('people.membersCount', { count: members.length }),
            'data-testid': 'people-tab-members',
          },
          {
            value: 'guests',
            label: t('people.guestsCount', { count: guests.length }),
            'data-testid': 'people-tab-guests',
          },
          {
            value: 'groups',
            label: t('people.groupsCount', { count: data.groups.length }),
            'data-testid': 'people-tab-groups',
          },
        ]}
      />

      {error && (
        <div role="alert">
          <Callout variant="critical" data-testid="people-error">
            {error}
          </Callout>
        </div>
      )}

      {tab === 'members' && (
        <MembersSection
          {...sectionProps}
          members={members}
          onInvite={(email, role) => inviteWorkspaceMember(workspaceId, email, role)}
        />
      )}
      {tab === 'guests' && (
        <GuestsSection
          {...sectionProps}
          guests={guests}
          invites={pendingInvites}
          pages={pages}
          invitesDisabled={guestInvitesDisabled}
          onInvite={(input: { email: string; blockId: string; level: PermissionLevel }) =>
            createGuestInvite(workspaceId, input)
          }
          onRevoke={(inviteId) => revokeGuestInvite(workspaceId, inviteId)}
        />
      )}
      {tab === 'groups' && (
        <GroupsSection
          busy={busy}
          canManage={canManage}
          groups={data.groups}
          members={data.members}
          run={run}
          onConfirm={setConfirmation}
          onCreate={(name) => createWorkspaceGroup(workspaceId, name)}
          onRename={(groupId, name) => renameWorkspaceGroup(workspaceId, groupId, name)}
          onDelete={(groupId) => deleteWorkspaceGroup(workspaceId, groupId)}
          onAddMember={(groupId, userId) => addWorkspaceGroupMember(workspaceId, groupId, userId)}
          onRemoveMember={(groupId, userId) =>
            removeWorkspaceGroupMember(workspaceId, groupId, userId)
          }
        />
      )}

      {confirmation && (
        <Dialog
          open={true}
          onOpenChange={(open) => {
            if (!open) setConfirmation(null);
          }}
          ariaLabelledBy={confirmTitleId}
          data-testid="people-confirm-dialog"
          className="w-full max-w-[360px] space-y-3 p-4"
        >
          <h3 id={confirmTitleId} className="text-sm font-semibold">
            {confirmation.title}
          </h3>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
            {confirmation.body}
          </p>
          <div className="flex justify-end gap-2">
            <Button size="md" variant="ghost" onClick={() => setConfirmation(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              size="md"
              variant="destructive"
              data-testid="people-confirm-btn"
              onClick={() => {
                const { action } = confirmation;
                setConfirmation(null);
                void run(action);
              }}
            >
              {confirmation.confirmLabel}
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
