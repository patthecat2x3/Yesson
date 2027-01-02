// @vitest-environment happy-dom
import type { GuestInvite, User, WorkspaceGroup, WorkspaceMember } from '@yesson/contracts';
import { createUuidV7 } from '@yesson/contracts';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureGuestInviteFromUrl,
  clearPendingGuestInvite,
  readPendingGuestInvite,
} from '../../lib/identity-api';
import { I18nProvider } from '../../lib/i18n/I18nProvider';
import { PersonAvatar } from './PersonAvatar';
import { SignedInProfileRows } from './SignedInProfileRows';
import { WorkspacePeoplePanel } from './WorkspacePeoplePanel';

const WORKSPACE_ID = createUuidV7();
const PAGE_ID = createUuidV7();
const NOW = '2027-01-02T00:00:00.000Z';

function makeUser(name: string): User {
  return {
    id: createUuidV7(),
    email: `${name.toLowerCase()}@example.com`,
    email_verified: true,
    name,
    avatar_url: null,
    created_at: NOW,
    updated_at: NOW,
  };
}

function makeMember(user: User, role: WorkspaceMember['role']): WorkspaceMember {
  return {
    id: createUuidV7(),
    workspace_id: WORKSPACE_ID,
    user_id: user.id,
    role,
    status: 'active',
    scim_managed: false,
    external_id: null,
    invited_by: null,
    joined_at: NOW,
    created_at: NOW,
    updated_at: NOW,
    user,
  };
}

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

const owner = makeUser('Olivia');
const colleague = makeUser('Minh');
const guest = makeUser('Gita');

let root: Root;
let container: HTMLElement;
let calls: Call[];
let members: WorkspaceMember[];
let groups: WorkspaceGroup[];
let invites: GuestInvite[];
let respond: (call: Call) => { status: number; body: unknown } | null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  calls = [];
  groups = [];
  invites = [];
  members = [makeMember(owner, 'workspace_owner'), makeMember(colleague, 'member')];
  respond = () => null;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const call: Call = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Call['body']) : null,
    };
    if (call.path === '/api/auth/csrf') return Response.json({ csrf_token: 'token' });
    calls.push(call);
    const custom = respond(call);
    if (custom) return Response.json(custom.body, { status: custom.status });
    if (call.method === 'GET') {
      const results = call.path.endsWith('/members')
        ? members
        : call.path.endsWith('/groups')
          ? groups
          : invites;
      return Response.json({ object: 'list', results });
    }
    return Response.json({});
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

async function render(node: ReactNode) {
  act(() => root.render(createElement(I18nProvider, null, node)));
  await settle();
}

const find = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

async function click(target: HTMLElement | null | undefined) {
  expect(target).toBeTruthy();
  act(() => target!.click());
  await settle();
}

async function type(testId: string, value: string) {
  const input = find(testId) as HTMLInputElement;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
}

async function choose(selectTestId: string, label: string) {
  await click(find(selectTestId));
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (el) => el.textContent?.trim() === label,
  );
  await click(option);
}

const mutations = () => calls.filter((call) => call.method !== 'GET');
const onPeopleChanged = vi.fn();

const renderPanel = (currentUserId: string, connected = true) =>
  render(
    createElement(WorkspacePeoplePanel, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      currentUserId,
      isConnectedToServer: connected,
      localPeople: [{ id: 'local-user', name: 'You', handle: 'you', avatar: 'Y' }],
      pages: [{ id: PAGE_ID, title: 'Roadmap' }],
      guestInvitesDisabled: false,
      onPeopleChanged,
    }),
  );

describe('WorkspacePeoplePanel', () => {
  const base = `/api/workspaces/${WORKSPACE_ID}`;

  it('shows real roles and locks the last owner', async () => {
    await renderPanel(owner.id);
    expect(find(`people-role-badge-${owner.id}`)?.textContent).toBe('Owner');
    expect(find(`people-remove-${owner.id}`)).toBeNull();
    expect(find(`people-role-${colleague.id}`)?.textContent).toContain('Member');
  });

  it('gives plain members a read-only list', async () => {
    await renderPanel(colleague.id);
    expect(find(`people-role-badge-${owner.id}`)?.textContent).toBe('Owner');
    expect(find('people-invite-email')).toBeNull();
    expect(find(`people-role-${colleague.id}`)).toBeNull();
    await click(find('people-tab-groups'));
    expect(find('people-group-name')).toBeNull();
  });

  it('adds a member by email with the chosen role', async () => {
    await renderPanel(owner.id);
    await type('people-invite-email', 'new@example.com');
    await choose('people-invite-role', 'Admin');
    await click(find('people-invite-btn'));
    expect(mutations()).toEqual([
      {
        method: 'POST',
        path: `${base}/members`,
        body: { email: 'new@example.com', role: 'membership_admin' },
      },
    ]);
    expect((find('people-invite-email') as HTMLInputElement).value).toBe('');
    expect(onPeopleChanged).toHaveBeenCalled();
  });

  it('explains a refused invite and keeps the typed email', async () => {
    respond = (call) =>
      call.method === 'POST'
        ? { status: 404, body: { message: 'x', details: { reason: 'user_not_registered' } } }
        : null;
    await renderPanel(owner.id);
    await type('people-invite-email', 'new@example.com');
    await click(find('people-invite-btn'));
    expect(find('people-error')?.textContent).toContain('Ask them to sign up first');
    expect((find('people-invite-email') as HTMLInputElement).value).toBe('new@example.com');
  });

  it('changes a role at once but asks before removing someone', async () => {
    await renderPanel(owner.id);
    await choose(`people-role-${colleague.id}`, 'Admin');
    await click(find(`people-remove-${colleague.id}`));
    expect(mutations()).toHaveLength(1);
    await click(find('people-confirm-btn'));
    expect(mutations()).toEqual([
      {
        method: 'PATCH',
        path: `${base}/members/${colleague.id}`,
        body: { role: 'membership_admin' },
      },
      { method: 'DELETE', path: `${base}/members/${colleague.id}`, body: null },
    ]);
  });

  it('does not let admins touch owners or hand out ownership', async () => {
    members = [makeMember(owner, 'workspace_owner'), makeMember(colleague, 'membership_admin')];
    await renderPanel(colleague.id);
    expect(find(`people-role-${owner.id}`)).toBeNull();
    await click(find('people-invite-role'));
    const labels = [...document.querySelectorAll('[role="option"]')].map((el) => el.textContent);
    expect(labels).toEqual(['Admin', 'Member']);
  });

  it('invites a guest to a page and revokes a pending invite', async () => {
    members.push(makeMember(guest, 'guest'));
    invites = [
      {
        id: createUuidV7(),
        workspace_id: WORKSPACE_ID,
        email: 'waiting@example.com',
        block_id: PAGE_ID,
        permission_level: 'can_view',
        token: 'gst_token',
        status: 'pending',
        invited_by: owner.id,
        accepted_by_user_id: null,
        expires_at: null,
        created_at: NOW,
        updated_at: NOW,
      },
    ];
    await renderPanel(owner.id);
    await click(find('people-tab-guests'));
    expect(find(`people-role-${guest.id}`)?.textContent).toContain('Guest');
    await type('people-guest-email', 'visitor@example.com');
    await type('people-guest-page', 'road');
    await click(find('people-guest-page-matches')?.querySelector('button'));
    await click(find('people-guest-invite-btn'));
    await click(find(`people-invite-revoke-${invites[0]!.id}`));
    expect(mutations()).toEqual([
      {
        method: 'POST',
        path: `${base}/guest-invites`,
        body: { email: 'visitor@example.com', block_id: PAGE_ID, permission_level: 'can_view' },
      },
      { method: 'DELETE', path: `${base}/guest-invites/${invites[0]!.id}`, body: null },
    ]);
  });

  it('creates, renames, fills, empties and deletes a group', async () => {
    const group: WorkspaceGroup = {
      id: createUuidV7(),
      workspace_id: WORKSPACE_ID,
      name: 'Design',
      description: '',
      icon: '👥',
      created_by: owner.id,
      created_at: NOW,
      updated_at: NOW,
      member_ids: [owner.id],
    };
    groups = [group];
    await renderPanel(owner.id);
    await click(find('people-tab-groups'));
    await type('people-group-name', 'Product');
    await click(find('people-group-create-btn'));
    await click(find(`people-group-rename-${group.id}`));
    await type(`people-group-rename-input-${group.id}`, 'Brand');
    await click(find(`people-group-rename-save-${group.id}`));
    await click(find(`people-group-toggle-${group.id}`));
    await choose(`people-group-add-${group.id}`, 'Minh');
    await click(find(`people-group-${group.id}-remove-${owner.id}`));
    await click(find(`people-group-delete-${group.id}`));
    await click(find('people-confirm-btn'));
    const groupUrl = `${base}/groups/${group.id}`;
    expect(mutations()).toEqual([
      { method: 'POST', path: `${base}/groups`, body: { name: 'Product' } },
      { method: 'PATCH', path: groupUrl, body: { name: 'Brand' } },
      { method: 'POST', path: `${groupUrl}/members`, body: { user_id: colleague.id } },
      { method: 'DELETE', path: `${groupUrl}/members/${owner.id}`, body: null },
      { method: 'DELETE', path: groupUrl, body: null },
    ]);
  });

  it('sends nothing without a server', async () => {
    await renderPanel('local-user', false);
    expect(find('people-local-panel')?.textContent).toContain('Owner');
    expect(calls).toEqual([]);
  });
});

describe('SignedInProfileRows', () => {
  const onProfileUpdated = vi.fn();
  const renderProfile = (user: User) =>
    render(
      createElement(SignedInProfileRows, { user, workspaceId: WORKSPACE_ID, onProfileUpdated }),
    );

  beforeEach(() => onProfileUpdated.mockClear());

  it('saves the display name and passes on the updated user', async () => {
    const updated = { ...owner, name: 'Olivia Tran' };
    respond = () => ({ status: 200, body: updated });
    await renderProfile(owner);
    expect((find('profile-name-save-btn') as HTMLButtonElement).disabled).toBe(true);
    await type('profile-name-input', ' Olivia Tran ');
    await click(find('profile-name-save-btn'));
    expect(calls).toEqual([
      { method: 'PATCH', path: '/api/users/me', body: { name: 'Olivia Tran' } },
    ]);
    expect(onProfileUpdated).toHaveBeenCalledWith(updated);
  });

  async function pickPicture() {
    const input = find('profile-avatar-file-input') as HTMLInputElement;
    const file = new File(['x'], 'me.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    act(() => void input.dispatchEvent(new Event('change', { bubbles: true })));
    await vi.waitFor(async () => {
      await settle();
      expect(find('profile-avatar-upload-btn')?.textContent).toBe('Upload photo');
    });
  }

  it('uploads a picture and stores its media path', async () => {
    const blobId = createUuidV7();
    respond = (call) =>
      call.path === '/internal/blobs'
        ? { status: 201, body: { id: blobId, url: `/internal/blobs/${blobId}?exp=1&sig=a` } }
        : { status: 200, body: owner };
    await renderProfile(owner);
    await pickPicture();
    expect(calls.at(-1)).toEqual({
      method: 'PATCH',
      path: '/api/users/me',
      body: { avatar_url: `/internal/blobs/${blobId}` },
    });
  });

  it('reports a failed upload instead of saving an on-device picture', async () => {
    respond = () => ({ status: 403, body: { message: 'no' } });
    await renderProfile(owner);
    await pickPicture();
    expect(find('profile-error')?.textContent).toContain('Could not upload this picture');
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false);
  });

  it('removes the current picture', async () => {
    respond = () => ({ status: 200, body: owner });
    await renderProfile({ ...owner, avatar_url: 'https://cdn.example.com/a.png' });
    await click(find('profile-avatar-remove-btn'));
    expect(calls[0]?.body).toEqual({ avatar_url: null });
  });
});

describe('PersonAvatar', () => {
  it('falls back to the initial when the picture cannot load', async () => {
    await render(createElement(PersonAvatar, { name: 'Linh', url: 'https://cdn.example.com/a' }));
    const image = find('person-avatar-image');
    expect(image?.getAttribute('src')).toBe('https://cdn.example.com/a');
    act(() => void image!.dispatchEvent(new Event('error')));
    expect(find('person-avatar-image')).toBeNull();
    expect(container.textContent).toBe('L');
  });
});

describe('guest invite links', () => {
  it('moves the token out of the address bar and keeps it for after sign-in', () => {
    window.history.replaceState(null, '', '/?guest_invite=gst_abc&ws=1');
    captureGuestInviteFromUrl();
    expect(window.location.search).toBe('?ws=1');
    expect(readPendingGuestInvite()).toBe('gst_abc');
    clearPendingGuestInvite();
    expect(readPendingGuestInvite()).toBeNull();
  });
});
