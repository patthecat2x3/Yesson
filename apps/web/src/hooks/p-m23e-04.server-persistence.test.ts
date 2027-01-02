// @vitest-environment happy-dom
import type {
  InboxNotification,
  NotificationPreferences,
  PageActivityItem,
  Reminder,
  ShareSnapshot,
  WorkspaceCustomEmoji,
} from '@yesson/contracts';
import { createUuidV7, DEFAULT_NOTIFICATION_PREFERENCES } from '@yesson/contracts';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addCustomEmoji,
  deleteCustomEmoji,
  listCustomEmojis,
  syncCustomEmojis,
  useCustomEmojiSync,
} from '../lib/custom-emoji';
import type { ClientPageActivityItem } from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import type { WorkspacePageRecord } from '../types/page';
import type { UserPreferences } from '../types/workspace';
import { useInboxSync } from './useInboxSync';
import { useNotificationPreferencesSync } from './useNotificationPreferencesSync';
import { usePageSharing } from './usePageSharing';
import { mergePageActivities, usePageUpdates } from './usePageUpdates';
import { getDefaultPreferences } from './useUserPreferences';

const WS = createUuidV7();
const PAGE = createUuidV7();
const NOW = '2027-01-02T00:00:00.000Z';
const me: WorkspacePerson = { id: createUuidV7(), name: 'Olivia', handle: 'olivia', avatar: 'O' };
const minh: WorkspacePerson = { id: createUuidV7(), name: 'Minh', handle: 'minh', avatar: 'M' };
const pages = [{ id: PAGE, title: 'Plan', parentId: null }] as unknown as WorkspacePageRecord[];

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: Record<string, unknown>;
}

let calls: Call[];
let toasts: string[];
let fail: (call: Call) => number | null;
let root: Root;
/** What the fake server has stored. It outlives a component, like a real one. */
let db: {
  rules: Array<{ id: string; type: 'user' | 'guest' | 'group'; subject: string; level: string }>;
  invites: Array<{ id: string; email: string; level: string }>;
  general: { mode: string; level: string | null };
  restricted: boolean;
  inbox: InboxNotification[];
  reminders: Reminder[];
  following: boolean;
  activity: PageActivityItem[];
  prefs: NotificationPreferences;
  emojis: WorkspaceCustomEmoji[];
};

const snapshot = () =>
  ({
    workspace_id: WS,
    block_id: PAGE,
    title: 'Plan',
    parent_id: null,
    is_top_level: true,
    restrict_access: db.restricted,
    actor_level: 'full_access',
    capabilities: { can_share: true },
    general_access: {
      ...db.general,
      source: 'explicit',
      inherited_from_block_id: null,
      inherited_from_title: null,
    },
    entries: db.rules.map((r) => ({
      rule_id: r.id,
      subject_type: r.type,
      subject_id: r.subject,
      display_name: r.subject === minh.id ? 'Minh' : 'Someone',
      email: null,
      level: r.level,
      inherited: false,
      source_block_id: PAGE,
      source_block_title: 'Plan',
    })),
    pending_invites: db.invites.map((i) => ({ ...i, created_at: NOW })),
  }) as unknown as ShareSnapshot;

function answer({ method, path, query, body }: Call): unknown {
  const last = path.split('/').pop()!;
  if (path === `/api/pages/${PAGE}/share`) return snapshot();
  if (path === '/api/permissions/rules') {
    const found = db.rules.find((r) => r.subject === body['subject_id']);
    if (found) found.level = body['level'] as string;
    else {
      db.rules.push({
        id: createUuidV7(),
        type: body['subject_type'] as 'user',
        subject: body['subject_id'] as string,
        level: body['level'] as string,
      });
    }
    return {};
  }
  if (path.startsWith('/api/permissions/rules/')) {
    db.rules = db.rules.filter((r) => r.id !== last);
    return {};
  }
  if (path.endsWith('/share/invite')) {
    db.invites.push({
      id: createUuidV7(),
      email: body['email'] as string,
      level: body['level'] as string,
    });
    return {};
  }
  if (path.includes('/guest-invites/')) {
    db.invites = db.invites.filter((i) => i.id !== last);
    return {};
  }
  if (path.endsWith('/share/general-access')) {
    db.general = { mode: body['mode'] as string, level: (body['level'] as string) ?? null };
    return snapshot();
  }
  if (path.endsWith('/restrict-access')) {
    db.restricted = body['restrict_access'] as boolean;
    return {};
  }
  if (path === '/internal/inbox') {
    const archived = query.get('filter') === 'archived';
    return { items: db.inbox.filter((n) => n.is_archived === archived), unread_count: 0 };
  }
  if (path === '/internal/inbox/mark-all-read') {
    db.inbox = db.inbox.map((n) => ({ ...n, is_read: true }));
    return {};
  }
  if (path.startsWith('/internal/inbox/')) {
    db.inbox = db.inbox.map((n) => (n.id === last ? { ...n, ...body } : n));
    return {};
  }
  if (path === '/internal/reminders' && method === 'GET') return { items: db.reminders };
  if (path === '/internal/reminders') {
    const reminder = { ...body, status: 'scheduled', delivered_at: null, created_at: NOW };
    db.reminders.push(reminder as unknown as Reminder);
    return reminder;
  }
  if (path.startsWith('/internal/reminders/')) {
    db.reminders = db.reminders.map((r) => (r.id === last ? { ...r, ...body } : r));
    return {};
  }
  if (path.endsWith('/updates')) return { is_following: db.following, items: db.activity };
  if (path.endsWith('/follow')) {
    db.following = body['following'] as boolean;
    return {};
  }
  if (path === '/api/notifications/preferences') {
    if (method === 'PATCH') db.prefs = { ...db.prefs, ...body };
    return db.prefs;
  }
  if (path === '/internal/blobs') return { id: createUuidV7(), url: '/internal/blobs/x' };
  if (path.endsWith('/emojis') && method === 'GET') return { object: 'list', results: db.emojis };
  if (path.endsWith('/emojis')) {
    const emoji = {
      id: createUuidV7(),
      workspace_id: WS,
      shortcode: body['shortcode'] as string,
      media_url: body['media_url'] as string,
      created_by: me.id,
      created_by_name: me.name,
      created_at: NOW,
    };
    db.emojis.unshift(emoji);
    return emoji;
  }
  if (path.includes('/emojis/')) {
    db.emojis = db.emojis.filter((e) => e.id !== last);
    return {};
  }
  throw new Error(`Unexpected request ${method} ${path}`);
}

function notification(patch: Partial<InboxNotification> = {}): InboxNotification {
  return {
    id: createUuidV7(),
    workspace_id: WS,
    user_id: me.id,
    kind: 'mention',
    title: 'Mentioned you',
    body: '',
    page_id: PAGE,
    block_uuid: null,
    actor_id: minh.id,
    reminder_id: null,
    is_read: false,
    is_archived: false,
    read_at: null,
    archived_at: null,
    created_at: NOW,
    ...patch,
  };
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
  });
  calls = [];
  toasts = [];
  fail = () => null;
  db = {
    rules: [],
    invites: [],
    general: { mode: 'workspace', level: 'full_access' },
    restricted: false,
    inbox: [],
    reminders: [],
    following: false,
    activity: [],
    prefs: {
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      workspace_id: WS,
      user_id: me.id,
      updated_at: null,
    },
    emojis: [],
  };
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    if (url.pathname === '/api/auth/csrf') return Response.json({ csrf_token: 'token' });
    const call: Call = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      query: url.searchParams,
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Call['body']) : {},
    };
    calls.push(call);
    const status = fail(call);
    if (status) return Response.json({ message: 'Refused' }, { status });
    return Response.json(answer(call));
  });
  root = createRoot(document.createElement('div'));
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const mutations = () => calls.filter((c) => c.method !== 'GET');
const pushToast = (input: { message: string }) => void toasts.push(input.message);

/** Runs a hook in a component. `reload` starts over with nothing but what the server stored. */
async function mount<T>(useHook: () => T) {
  const result = { current: undefined as T };
  const Probe = () => {
    result.current = useHook();
    return null;
  };
  const start = async () => {
    act(() => root.render(createElement(Probe)));
    await settle();
  };
  await start();
  return {
    get current() {
      return result.current;
    },
    async reload() {
      act(() => root.unmount());
      root = createRoot(document.createElement('div'));
      await start();
    },
  };
}

describe('page sharing', () => {
  const groups: never[] = [];
  const people = [me, minh];
  const recordPageActivity = vi.fn();
  const mountSharing = (serverSync = true) =>
    mount(() =>
      usePageSharing({
        serverSync,
        workspaceId: WS,
        activePageId: PAGE,
        peekPageId: null,
        activePages: pages,
        people,
        groups,
        currentUser: me,
        recordPageActivity,
        pushToast,
      }),
    );
  const invite = {
    subjectType: 'user' as const,
    subjectId: minh.id,
    displayName: 'Minh',
    email: null,
    avatar: 'M',
    level: 'can_edit' as const,
  };

  beforeEach(() => recordPageActivity.mockClear());

  it('saves invites, level changes, general access and removal, and shows them after a reload', async () => {
    const hook = await mountSharing();
    act(() => hook.current.handleShareInviteForPage(PAGE, invite));
    expect(hook.current.activePageShareState.entries).toMatchObject([{ subjectId: minh.id }]);
    await settle();
    expect(mutations()[0]?.body).toMatchObject({ level: 'can_edit', keep_general_access: true });

    await hook.reload();
    const { entries } = hook.current.activePageShareState;
    expect(entries).toMatchObject([{ displayName: 'Minh', avatar: 'M', level: 'can_edit' }]);

    act(() =>
      hook.current.handleShareUpdateEntryLevelForPage(PAGE, entries, 'user', minh.id, 'can_view'),
    );
    act(() => hook.current.handleShareUpdateGeneralAccessForPage(PAGE, 'private', null));
    await settle();
    await hook.reload();
    expect(hook.current.activePageShareState).toMatchObject({
      entries: [{ level: 'can_view' }],
      generalAccess: { mode: 'private', level: null },
      canShare: true,
    });

    act(() =>
      hook.current.handleShareRemoveEntryForPage(
        PAGE,
        hook.current.activePageShareState.entries,
        'user',
        minh.id,
      ),
    );
    act(() => hook.current.handleShareToggleRestrictAccessForPage(PAGE, true));
    await settle();
    expect(db.rules).toEqual([]);
    await hook.reload();
    expect(hook.current.activePageShareState.entries).toEqual([]);
    expect(hook.current.restrictedPageIds.has(PAGE)).toBe(true);
    expect(toasts).toEqual([]);
  });

  it('takes a refused change back, says so, and records no activity for it', async () => {
    const hook = await mountSharing();
    fail = (call) => (call.method === 'POST' ? 500 : null);
    act(() => hook.current.handleShareInviteForPage(PAGE, invite));
    expect(hook.current.activePageShareState.entries).toHaveLength(1);
    await settle();
    expect(hook.current.activePageShareState.entries).toEqual([]);
    expect(toasts).toEqual(['Could not save sharing changes']);
    expect(recordPageActivity).not.toHaveBeenCalled();
  });

  it('handles an invite that is changed and withdrawn before it is saved', async () => {
    const hook = await mountSharing();
    const email = 'guest@example.com';
    const id = `guest:${email}`;
    act(() =>
      hook.current.handleShareInviteForPage(PAGE, {
        ...invite,
        subjectType: 'guest',
        subjectId: id,
        displayName: email,
        email,
        pending: true,
      }),
    );
    const entries = () => hook.current.activePageShareState.entries;
    act(() =>
      hook.current.handleShareUpdateEntryLevelForPage(PAGE, entries(), 'guest', id, 'can_view'),
    );
    await settle();
    expect(db.invites).toMatchObject([{ email, level: 'can_view' }]);
    expect(entries()).toMatchObject([{ subjectId: id, level: 'can_view', pending: true }]);

    act(() =>
      hook.current.handleShareUpdateEntryLevelForPage(PAGE, entries(), 'guest', id, 'can_edit'),
    );
    act(() => hook.current.handleShareRemoveEntryForPage(PAGE, entries(), 'guest', id));
    await settle();
    expect(db.invites).toEqual([]);
    expect(entries()).toEqual([]);
  });

  it('sends nothing in Local-Only mode', async () => {
    const hook = await mountSharing(false);
    act(() => hook.current.handleShareInviteForPage(PAGE, invite));
    act(() => hook.current.handleShareToggleRestrictAccessForPage(PAGE, true));
    await settle();
    expect(calls).toEqual([]);
    expect(hook.current.activePageShareState).toMatchObject({ restrictAccess: true });
    expect(hook.current.activePageShareState.entries).toHaveLength(2);
  });
});

describe('Inbox and reminders', () => {
  const people = [me, minh];
  const mountInbox = (serverSync = true) =>
    mount(() =>
      useInboxSync({
        serverSync,
        workspaceId: WS,
        pages,
        people,
        currentUser: me,
        notificationPrefs: undefined,
        pushToast,
      }),
    );

  it('loads the Inbox and keeps read and archived state after a reload', async () => {
    db.inbox = [notification(), notification({ kind: 'automation' })];
    const hook = await mountInbox();
    expect(hook.current.workspaceNotifications[0]).toMatchObject({
      pageTitle: 'Plan',
      actorName: 'Minh',
    });
    expect(hook.current.inboxUnreadCount).toBe(2);

    act(() => hook.current.handleSetNotificationRead(db.inbox[0]!.id, true));
    await settle();
    await hook.reload();
    expect(hook.current.inboxUnreadCount).toBe(1);

    act(() => hook.current.handleArchiveAllNotifications());
    await settle();
    await hook.reload();
    expect(hook.current.workspaceNotifications.every((n) => n.isArchived)).toBe(true);
    expect(hook.current.workspaceNotifications).toHaveLength(2);
  });

  it('takes back a refused Inbox change', async () => {
    db.inbox = [notification()];
    const hook = await mountInbox();
    fail = (call) => (call.path.endsWith('/mark-all-read') ? 500 : null);
    act(() => hook.current.handleMarkAllNotificationsRead());
    expect(hook.current.inboxUnreadCount).toBe(0);
    await settle();
    expect(hook.current.inboxUnreadCount).toBe(1);
    expect(toasts).toEqual(['Could not update your Inbox']);
  });

  it('stores reminders under the ID the page already uses and never delivers them itself', async () => {
    const hook = await mountInbox();
    let id = '';
    act(() => {
      ({ id } = hook.current.handleScheduleReminder({
        pageId: PAGE,
        title: 'Stand-up',
        remindAtIso: '2020-01-01T00:00:00.000Z',
        blockUuid: null,
      }));
    });
    await settle();
    expect(db.reminders).toMatchObject([{ id, page_id: PAGE, user_id: me.id }]);
    expect(hook.current.notifications).toEqual([]);
    act(() => hook.current.handleDismissReminder(id));
    await settle();
    await hook.reload();
    expect(hook.current.workspaceReminders).toMatchObject([
      { id, status: 'dismissed', pageTitle: 'Plan' },
    ]);
  });

  it('removes a reminder that could not be saved', async () => {
    const hook = await mountInbox();
    fail = (call) => (call.method === 'POST' ? 404 : null);
    act(() => {
      hook.current.handleScheduleReminder({
        pageId: PAGE,
        title: 'Lost',
        remindAtIso: '2099-01-01T00:00:00.000Z',
        blockUuid: null,
      });
    });
    expect(hook.current.workspaceReminders).toHaveLength(1);
    await settle();
    expect(hook.current.workspaceReminders).toEqual([]);
    expect(toasts).toEqual(['Could not save this reminder']);
  });

  it('delivers due reminders on this device in Local-Only mode', async () => {
    const hook = await mountInbox(false);
    act(() => {
      hook.current.handleScheduleReminder({
        pageId: PAGE,
        title: 'Now',
        remindAtIso: new Date(Date.now() + 5).toISOString(),
        blockUuid: null,
      });
    });
    await settle();
    expect(hook.current.workspaceNotifications).toMatchObject([{ kind: 'reminder' }]);
    expect(calls).toEqual([]);
  });
});

describe('page updates', () => {
  const people = [me, minh];
  const mountUpdates = (serverSync = true) =>
    mount(() =>
      usePageUpdates({
        serverSync,
        workspaceId: WS,
        activePageId: PAGE,
        people,
        currentUser: me,
        pushToast,
      }),
    );
  const serverEdit = (patch: Partial<PageActivityItem> = {}): PageActivityItem => ({
    id: createUuidV7(),
    workspace_id: WS,
    page_id: PAGE,
    category: 'edit',
    event_type: 'block.updated',
    actor_id: me.id,
    summary: 'Edited "Plan"',
    metadata: {},
    created_at: NOW,
    ...patch,
  });
  const localEdit = (createdAt: string): ClientPageActivityItem => ({
    id: createUuidV7(),
    pageId: PAGE,
    category: 'edit',
    eventType: 'title.changed',
    actorId: me.id,
    actorName: 'Olivia',
    actorAvatar: 'O',
    summary: 'Renamed',
    createdAt,
    titleDiff: { before: 'Draft', after: 'Plan' },
  });

  it('keeps following after a reload and undoes a refused change', async () => {
    const hook = await mountUpdates();
    act(() => hook.current.handleToggleFollow(PAGE));
    await settle();
    await hook.reload();
    expect(hook.current.followedPageIds[PAGE]).toBe(true);
    fail = (call) => (call.method === 'PUT' ? 403 : null);
    act(() => hook.current.handleToggleFollow(PAGE));
    expect(hook.current.followedPageIds[PAGE]).toBe(false);
    await settle();
    expect(hook.current.followedPageIds[PAGE]).toBe(true);
  });

  it("shows other people's activity from the server", async () => {
    db.activity = [serverEdit({ actor_id: minh.id })];
    const hook = await mountUpdates();
    expect(hook.current.activitiesByPage[PAGE]).toMatchObject([{ actorName: 'Minh' }]);
  });

  it('shows an edit once, with the details only this device has', () => {
    const local = [localEdit('2027-01-02T00:00:02.000Z'), localEdit('2027-01-02T00:00:01.000Z')];
    const merged = mergePageActivities([serverEdit()], local, people, me);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ titleDiff: { before: 'Draft' }, actorName: 'Olivia' });

    const later = mergePageActivities(
      [serverEdit()],
      [localEdit('2027-01-02T00:05:00.000Z')],
      people,
      me,
    );
    expect(later).toHaveLength(2);
  });

  it('stays on this device in Local-Only mode', async () => {
    const hook = await mountUpdates(false);
    act(() => hook.current.recordPageActivity(PAGE, 'edit', 'title.changed', 'Renamed'));
    act(() => hook.current.handleToggleFollow(PAGE));
    await settle();
    expect(hook.current.activitiesByPage[PAGE]).toHaveLength(1);
    expect(hook.current.followedPageIds[PAGE]).toBe(true);
    expect(calls).toEqual([]);
  });
});

describe('notification preferences', () => {
  let prefs: UserPreferences;
  const updatePreferences = (patch: Partial<UserPreferences>) => {
    prefs = { ...prefs, ...patch };
  };
  const mountPrefs = (serverSync = true) =>
    mount(() =>
      useNotificationPreferencesSync({
        serverSync,
        workspaceId: WS,
        prefs,
        updatePreferences,
        pushToast,
      }),
    );
  beforeEach(() => {
    prefs = getDefaultPreferences();
  });

  it('uses the stored choices, sends only what changed, and undoes a refused change', async () => {
    db.prefs = { ...db.prefs, comments: false, digest_cadence: 'weekly' };
    const hook = await mountPrefs();
    expect(prefs.notifications).toMatchObject({ replies: false, mentions: true });
    expect(hook.current.serverPrefs?.digest_cadence).toBe('weekly');

    act(() => hook.current.updateNotificationPreferences({ mentions: false }));
    await settle();
    expect(mutations()[0]?.body).toEqual({ workspace_id: WS, mentions: false });
    prefs = getDefaultPreferences();
    await hook.reload();
    expect(prefs.notifications).toMatchObject({ mentions: false, replies: false });

    fail = (call) => (call.method === 'PATCH' ? 500 : null);
    act(() => hook.current.updateNotificationPreferences({ page_updates: false }));
    expect(prefs.notifications?.pageUpdates).toBe(false);
    await settle();
    expect(prefs.notifications?.pageUpdates).toBe(true);
    expect(toasts).toEqual(['Could not save notification preferences']);
  });

  it('changes only this device in Local-Only mode', async () => {
    const hook = await mountPrefs(false);
    act(() => hook.current.updateNotificationPreferences({ comments: false }));
    expect(prefs.notifications).toMatchObject({ replies: false, mentions: true });
    expect(hook.current.serverPrefs).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe('custom emoji', () => {
  const file = new File(['x'], 'parrot.png', { type: 'image/png' });
  const connect = (connected = true) => mount(() => useCustomEmojiSync(WS, connected));
  const names = () => listCustomEmojis(WS).map((e) => e.shortcode);
  const store = (items: unknown[]) =>
    window.localStorage.setItem('yesson.customEmoji.v1', JSON.stringify(items));

  it('adds to and deletes from the server, and replaces what this browser remembered', async () => {
    store([
      { id: createUuidV7(), workspaceId: WS, shortcode: 'deleted-elsewhere', url: '/x' },
      { id: 'cemoji-9', workspaceId: 'other', shortcode: 'other', url: '/y' },
    ]);
    await connect();
    expect(names()).toEqual([]);
    expect(listCustomEmojis('other')).toHaveLength(1);

    await addCustomEmoji({ workspaceId: WS, shortcode: ':Parrot:', file, createdBy: 'me' });
    expect(db.emojis).toMatchObject([{ shortcode: 'parrot' }]);
    expect(db.emojis[0]?.media_url).toMatch(/^\/internal\/blobs\/[0-9a-f-]{36}$/);
    store([]);
    await syncCustomEmojis(WS);
    expect(names()).toEqual(['parrot']);

    fail = (call) => (call.method === 'DELETE' ? 403 : null);
    await expect(deleteCustomEmoji(WS, db.emojis[0]!.id)).rejects.toThrow();
    expect(names()).toEqual(['parrot']);
    fail = () => null;
    await deleteCustomEmoji(WS, db.emojis[0]!.id);
    expect(db.emojis).toEqual([]);
    expect(names()).toEqual([]);
  });

  it('sends emoji made before the server stored them, unless the name is taken', async () => {
    const blob = `/internal/blobs/${createUuidV7()}`;
    store([
      { id: 'cemoji-1', workspaceId: WS, shortcode: 'mine', url: blob },
      { id: 'cemoji-2', workspaceId: WS, shortcode: 'taken', url: blob },
      { id: 'cemoji-3', workspaceId: WS, shortcode: 'refused', url: blob },
    ]);
    fail = (call) =>
      call.body['shortcode'] === 'taken' ? 409 : call.body['shortcode'] === 'refused' ? 500 : null;
    await connect();
    expect(db.emojis).toMatchObject([{ shortcode: 'mine', media_url: blob }]);
    expect(names()).toEqual(['mine', 'refused']);
  });

  it('does not add an emoji nobody else could see', async () => {
    await connect();
    fail = (call) => (call.path === '/internal/blobs' ? 413 : null);
    await expect(
      addCustomEmoji({ workspaceId: WS, shortcode: 'big', file, createdBy: 'me' }),
    ).rejects.toThrow();
    expect(names()).toEqual([]);
  });

  it('contacts no emoji route in Local-Only mode', async () => {
    store([{ id: 'cemoji-1', workspaceId: WS, shortcode: 'mine', url: 'local-blob://a' }]);
    await connect(false);
    await deleteCustomEmoji(WS, 'cemoji-1');
    expect(names()).toEqual([]);
    expect(calls).toEqual([]);
  });
});
