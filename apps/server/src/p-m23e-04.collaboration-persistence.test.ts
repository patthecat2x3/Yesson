import {
  AuthSessionResponseSchema,
  GuestInviteSchema,
  InboxNotificationListResponseSchema,
  NotificationPreferencesSchema,
  PageUpdatesResponseSchema,
  ReminderListResponseSchema,
  ShareSnapshotSchema,
  WorkspaceCustomEmojiListResponseSchema,
  WorkspaceCustomEmojiSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import type { EmailDigestMessage } from './modules/notifications/smtp.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

interface Account {
  id: string;
  email: string;
  cookie: string;
}

describe('P-M23E-04 — Sharing, teamspaces, emoji, notifications, inbox & updates persistence', () => {
  let app: FastifyInstance;
  let db: Kysely<Database>;
  let owner: Account;
  let member: Account;
  let guest: Account;
  let outsider: Account;
  let workspaceId: string;
  const sentEmails: EmailDigestMessage[] = [];
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  const startServer = () =>
    buildServer({
      config: { nodeEnv: 'test', databaseUrl: DATABASE_URL, requireAuth: true },
      authAdapter: new BetterAuthAdapter({
        db,
        secret: 'yesson-test-auth-secret-p-m23e-04-32-bytes-minimum',
        baseUrl: 'http://localhost:3001',
      }),
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      emailDigestTransport: {
        kind: 'custom',
        send: async (message) => {
          sentEmails.push(message);
        },
      },
    });

  function send(
    account: Account | null,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    payload?: Record<string, unknown>,
  ) {
    return app.inject({
      method,
      url,
      headers: account ? { cookie: account.cookie } : {},
      ...(payload ? { payload } : {}),
    });
  }

  async function signUp(name: string): Promise<Account> {
    const email = `${name}-${createUuidV7()}@yesson.test`;
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, password: 'correct-horse-battery', name },
    });
    const setCookie = res.headers['set-cookie'];
    const cookie = (Array.isArray(setCookie) ? setCookie : [setCookie ?? ''])
      .map((c) => c.split(';')[0] ?? '')
      .filter(Boolean)
      .join('; ');
    const { user } = AuthSessionResponseSchema.parse(res.json());
    userIds.push(user.id);
    return { id: user.id, email, cookie };
  }

  async function createPage(title: string, parentId: string | null = null): Promise<string> {
    const res = await send(owner, 'POST', '/internal/pages', {
      workspace_id: workspaceId,
      parent_id: parentId,
      title,
    });
    expect(res.statusCode).toBe(201);
    return (res.json() as { id: string }).id;
  }

  async function uploadImage(account: Account, type = 'image/png', body = PNG): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${workspaceId}&filename=emoji.png`,
      headers: { cookie: account.cookie, 'content-type': type },
      payload: body,
    });
    expect(res.statusCode).toBe(201);
    return `/internal/blobs/${(res.json() as { id: string }).id}`;
  }

  async function levelOf(account: Account, blockId: string): Promise<string> {
    const res = await send(
      account,
      'GET',
      `/api/permissions/effective?workspace_id=${workspaceId}&block_id=${blockId}`,
    );
    return (res.json() as { level: string }).level;
  }

  const snapshot = async (pageId: string, account = owner) =>
    ShareSnapshotSchema.parse(
      (await send(account, 'GET', `/api/pages/${pageId}/share?workspace_id=${workspaceId}`)).json(),
    );

  const addRule = (pageId: string, userId: string, level: string, account = owner) =>
    send(account, 'POST', '/api/permissions/rules', {
      workspace_id: workspaceId,
      block_id: pageId,
      subject_type: 'user',
      subject_id: userId,
      level,
      keep_general_access: true,
    });

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    app = await startServer();
    owner = await signUp('owner');
    member = await signUp('member');
    guest = await signUp('guest');
    outsider = await signUp('outsider');
    const ws = await send(owner, 'POST', '/internal/workspaces', {
      slug: `ws-${createUuidV7()}`,
      name: 'Collaboration',
    });
    expect(ws.statusCode).toBe(201);
    workspaceId = (ws.json() as { id: string }).id;
    workspaceIds.push(workspaceId);
    for (const [account, role] of [
      [member, 'member'],
      [guest, 'guest'],
    ] as const) {
      const added = await send(owner, 'POST', `/api/workspaces/${workspaceId}/members`, {
        user_id: account.id,
        role,
      });
      expect(added.statusCode).toBeLessThan(300);
    }
  });

  afterAll(async () => {
    await db.deleteFrom('workspace').where('id', 'in', workspaceIds).execute();
    await db.deleteFrom('user').where('id', 'in', userIds).execute();
    await app.close();
    await db.destroy();
  });

  it('scopes both new tables to a workspace, one row per person and one per emoji name', async () => {
    const columns = await sql<{ table_name: string; is_nullable: string; data_type: string }>`
      SELECT table_name, is_nullable, data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'workspace_id'
        AND table_name IN ('user_notification_preferences', 'workspace_custom_emojis')
      ORDER BY table_name
    `.execute(db);
    expect(columns.rows).toEqual([
      { table_name: 'user_notification_preferences', is_nullable: 'NO', data_type: 'uuid' },
      { table_name: 'workspace_custom_emojis', is_nullable: 'NO', data_type: 'uuid' },
    ]);
    const unique = await sql<{ def: string }>`
      SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE contype = 'u' AND conrelid IN
        ('user_notification_preferences'::regclass, 'workspace_custom_emojis'::regclass)
      ORDER BY def
    `.execute(db);
    expect(unique.rows.map((r) => r.def)).toEqual([
      'UNIQUE (workspace_id, shortcode)',
      'UNIQUE (workspace_id, user_id)',
    ]);
  });

  describe('page sharing', () => {
    it('adds a person without closing the page to everyone else', async () => {
      const pageId = await createPage('Shared');
      const added = await addRule(pageId, member.id, 'can_comment');
      expect(added.statusCode).toBe(200);

      expect(await levelOf(owner, pageId)).toBe('full_access');
      expect(await levelOf(member, pageId)).toBe('full_access');
      expect(await levelOf(guest, pageId)).toBe('none');
      const share = await snapshot(pageId);
      expect(share.general_access).toMatchObject({ mode: 'workspace', level: 'full_access' });
      expect(share.entries).toMatchObject([{ subject_id: member.id, level: 'can_comment' }]);
    });

    it('keeps the first rule exclusive when general access is not kept', async () => {
      const pageId = await createPage('Exclusive');
      await send(owner, 'POST', '/api/permissions/rules', {
        workspace_id: workspaceId,
        block_id: pageId,
        subject_type: 'user',
        subject_id: owner.id,
        level: 'full_access',
      });
      expect(await levelOf(member, pageId)).toBe('none');
    });

    it('does not open private subpages when their parent is shared', async () => {
      const parentId = await createPage('Parent');
      const middleId = await createPage('Middle', parentId);
      const privateId = await createPage('Private', middleId);
      await send(owner, 'PUT', `/api/pages/${privateId}/share/general-access`, {
        workspace_id: workspaceId,
        mode: 'private',
      });
      expect(await levelOf(member, privateId)).toBe('none');

      await addRule(parentId, outsider.id, 'can_view');
      expect(await levelOf(member, privateId)).toBe('none');
      expect(await levelOf(owner, privateId)).toBe('full_access');
      expect(await levelOf(member, middleId)).toBe('full_access');
    });

    it('keeps the page open to the workspace when a guest invite is accepted', async () => {
      const pageId = await createPage('Guest page');
      const invited = await send(owner, 'POST', `/api/pages/${pageId}/share/invite`, {
        workspace_id: workspaceId,
        email: outsider.email,
        level: 'can_view',
      });
      const { invite_token: token, snapshot: share } = invited.json() as {
        invite_token: string;
        snapshot: unknown;
      };
      expect(ShareSnapshotSchema.parse(share).pending_invites).toMatchObject([
        { email: outsider.email, level: 'can_view' },
      ]);
      const accepted = await send(outsider, 'POST', '/api/guest-invites/accept', { token });
      expect(accepted.statusCode).toBe(200);
      GuestInviteSchema.parse((accepted.json() as { invite: unknown }).invite);

      expect(await levelOf(outsider, pageId)).toBe('can_view');
      expect(await levelOf(member, pageId)).toBe('full_access');
      expect(await levelOf(owner, pageId)).toBe('full_access');
    });

    it.each(['workspace', 'public_link'] as const)(
      'leaves the acting person in control after lowering %s access',
      async (mode) => {
        const pageId = await createPage(`Lowered ${mode}`);
        const res = await send(owner, 'PUT', `/api/pages/${pageId}/share/general-access`, {
          workspace_id: workspaceId,
          mode,
          level: 'can_view',
        });
        expect(ShareSnapshotSchema.parse(res.json()).actor_level).toBe('full_access');
        expect(await levelOf(member, pageId)).toBe('can_view');
      },
    );

    it('restores inherited access when a subpage stops being restricted', async () => {
      const childId = await createPage('Child', await createPage('Open parent'));
      const restrict = (restrict_access: boolean) =>
        send(owner, 'PATCH', `/api/permissions/blocks/${childId}/restrict-access`, {
          workspace_id: workspaceId,
          restrict_access,
        });
      await restrict(true);
      expect(await levelOf(member, childId)).toBe('none');
      expect((await snapshot(childId)).restrict_access).toBe(true);
      await restrict(false);
      expect(await levelOf(member, childId)).toBe('full_access');
    });

    it('refuses to drop your own full access while nobody else has it', async () => {
      const pageId = await createPage('Mine');
      await send(owner, 'PUT', `/api/pages/${pageId}/share/general-access`, {
        workspace_id: workspaceId,
        mode: 'private',
      });
      const own = (await snapshot(pageId)).entries.find((e) => e.subject_id === owner.id);
      const remove = () =>
        send(owner, 'DELETE', `/api/permissions/rules/${own?.rule_id}?workspace_id=${workspaceId}`);
      expect((await remove()).statusCode).toBe(409);
      expect((await addRule(pageId, owner.id, 'can_view')).statusCode).toBe(409);

      await addRule(pageId, member.id, 'full_access');
      expect((await remove()).statusCode).toBe(200);
      expect(await levelOf(owner, pageId)).toBe('none');
      expect(await levelOf(member, pageId)).toBe('full_access');
    });

    it('keeps rules across a server restart and removes them on request', async () => {
      const pageId = await createPage('Persistent');
      await addRule(pageId, member.id, 'can_edit');
      await app.close();
      app = await startServer();
      const entry = (await snapshot(pageId)).entries[0];
      expect(entry).toMatchObject({ subject_id: member.id, level: 'can_edit' });
      await send(
        owner,
        'DELETE',
        `/api/permissions/rules/${entry?.rule_id}?workspace_id=${workspaceId}`,
      );
      expect((await snapshot(pageId)).entries).toEqual([]);
    });
  });

  describe('teamspaces', () => {
    const q = () => `?workspace_id=${workspaceId}`;

    async function createTeamspace(): Promise<string> {
      const res = await send(owner, 'POST', '/api/teamspaces', {
        workspace_id: workspaceId,
        name: 'Design',
        visibility: 'closed',
      });
      expect(res.statusCode).toBe(201);
      return (res.json() as { id: string }).id;
    }

    it('persists the default flag and every member change', async () => {
      const id = await createTeamspace();
      const patched = await send(owner, 'PATCH', `/api/teamspaces/${id}`, {
        workspace_id: workspaceId,
        is_default: true,
      });
      expect(patched.json()).toMatchObject({ is_default: true });

      const members = `/api/teamspaces/${id}/members`;
      const added = await send(owner, 'POST', members, {
        workspace_id: workspaceId,
        user_id: member.id,
      });
      expect(added.statusCode).toBeLessThan(300);
      await send(owner, 'PATCH', `${members}/${member.id}`, {
        workspace_id: workspaceId,
        role: 'owner',
      });
      const list = (await send(member, 'GET', `${members}${q()}`)).json() as {
        results: Array<{ user_id: string; role: string }>;
      };
      expect(list.results.find((m) => m.user_id === member.id)).toMatchObject({ role: 'owner' });
      const removed = await send(owner, 'DELETE', `${members}/${member.id}${q()}`);
      expect(removed.statusCode).toBe(200);
    });

    it('rejects guests, outsiders and re-adding the last owner as a member', async () => {
      const id = await createTeamspace();
      for (const user of [guest, outsider, owner]) {
        const res = await send(owner, 'POST', `/api/teamspaces/${id}/members`, {
          workspace_id: workspaceId,
          user_id: user.id,
          role: 'member',
        });
        expect(res.statusCode).toBe(409);
      }
      const byMember = await send(member, 'POST', `/api/teamspaces/${id}/members`, {
        workspace_id: workspaceId,
        user_id: member.id,
      });
      expect(byMember.statusCode).toBe(403);
    });
  });

  describe('custom emoji', () => {
    const emojis = () => `/api/workspaces/${workspaceId}/emojis`;

    it('shares an uploaded image with every member, guests included', async () => {
      const mediaUrl = await uploadImage(member);
      expect((await send(guest, 'GET', mediaUrl)).statusCode).toBe(404);
      const created = await send(member, 'POST', emojis(), {
        shortcode: 'party-parrot',
        media_url: mediaUrl,
      });
      expect(created.statusCode).toBe(201);
      const emoji = WorkspaceCustomEmojiSchema.parse(created.json());
      expect(emoji).toMatchObject({ created_by: member.id, created_by_name: 'member' });

      const listed = WorkspaceCustomEmojiListResponseSchema.parse(
        (await send(guest, 'GET', emojis())).json(),
      );
      expect(listed.results).toContainEqual(emoji);
      expect((await send(guest, 'GET', mediaUrl)).statusCode).toBe(200);

      const removed = await send(owner, 'DELETE', `${emojis()}/${emoji.id}`);
      expect(removed.statusCode).toBe(200);
      expect((await send(guest, 'GET', mediaUrl)).statusCode).toBe(404);
    });

    it('rejects duplicate names, foreign files, non-images and unsafe locations', async () => {
      const media_url = await uploadImage(owner);
      const create = (account: Account, body: Record<string, unknown>) =>
        send(account, 'POST', emojis(), { shortcode: 'taken', media_url, ...body });
      expect((await create(owner, {})).statusCode).toBe(201);
      expect((await create(owner, {})).statusCode).toBe(409);
      // Someone else's private upload must not become readable by registering it.
      expect((await create(member, { shortcode: 'theirs' })).statusCode).toBe(404);
      const text = await uploadImage(owner, 'text/plain', Buffer.from('hello'));
      expect((await create(owner, { shortcode: 'text', media_url: text })).statusCode).toBe(400);
      for (const unsafe of ['https://evil.test/a.png', '/internal/blobs/../x', 'javascript:1']) {
        const res = await create(owner, { shortcode: 'unsafe', media_url: unsafe });
        expect(res.statusCode).toBe(400);
      }
    });

    it('lets only the creator or an administrator delete, and keeps guests from adding', async () => {
      const mine = await send(owner, 'POST', emojis(), {
        shortcode: 'owners',
        media_url: await uploadImage(owner),
      });
      const { id } = mine.json() as { id: string };
      expect((await send(member, 'DELETE', `${emojis()}/${id}`)).statusCode).toBe(403);
      expect((await send(outsider, 'DELETE', `${emojis()}/${createUuidV7()}`)).statusCode).toBe(
        403,
      );
      const byGuest = await send(guest, 'POST', emojis(), {
        shortcode: 'guests',
        media_url: `/internal/blobs/${createUuidV7()}`,
      });
      expect(byGuest.statusCode).toBe(403);
      expect((await send(null, 'GET', emojis())).statusCode).toBe(401);
    });
  });

  describe('notification preferences', () => {
    const url = '/api/notifications/preferences';
    const read = async (account: Account) =>
      NotificationPreferencesSchema.parse(
        (await send(account, 'GET', `${url}?workspace_id=${workspaceId}`)).json(),
      );
    const save = (account: Account, patch: Record<string, unknown>) =>
      send(account, 'PATCH', url, { workspace_id: workspaceId, ...patch });
    const inbox = async (account: Account) =>
      InboxNotificationListResponseSchema.parse(
        (await send(account, 'GET', `/internal/inbox?workspace_id=${workspaceId}`)).json(),
      ).items;
    const deliver = () =>
      send(owner, 'POST', '/internal/notifications/process', { workspace_id: workspaceId });
    const digest = () =>
      send(owner, 'POST', '/internal/notifications/send-digests', { workspace_id: workspaceId });

    beforeEach(async () => {
      await deliver();
      await db
        .deleteFrom('user_notification_preferences')
        .where('workspace_id', '=', workspaceId)
        .execute();
      await db.deleteFrom('inbox_notification').where('workspace_id', '=', workspaceId).execute();
      sentEmails.length = 0;
    });

    it('starts from the defaults and changes only what is sent, per person', async () => {
      expect(await read(member)).toMatchObject({
        mentions: true,
        comments: true,
        reminders: true,
        page_updates: true,
        digest_cadence: 'instant',
        desktop_enabled: true,
        updated_at: null,
      });
      expect((await save(member, { mentions: false })).statusCode).toBe(200);
      expect((await save(member, { digest_cadence: 'weekly' })).statusCode).toBe(200);
      expect(await read(member)).toMatchObject({
        mentions: false,
        comments: true,
        digest_cadence: 'weekly',
      });
      expect(await read(owner)).toMatchObject({ mentions: true, updated_at: null });
      expect((await save(member, {})).statusCode).toBe(400);
      expect((await save(member, { digest_cadence: 'hourly' })).statusCode).toBe(400);
      expect(
        (await send(outsider, 'GET', `${url}?workspace_id=${createUuidV7()}`)).statusCode,
      ).toBe(404);
    });

    it('stops muted categories from reaching the Inbox', async () => {
      const pageId = await createPage('Watched');
      await send(member, 'PUT', `/api/pages/${pageId}/follow`, {
        workspace_id: workspaceId,
        following: true,
      });
      const comment = (body: string, mentions: string[] = []) =>
        send(owner, 'POST', `/api/pages/${pageId}/comments`, {
          workspace_id: workspaceId,
          anchor_type: 'page',
          body,
          mentions,
        });
      await save(member, { comments: false });
      expect((await comment('quiet')).statusCode).toBe(201);
      expect((await comment('ping', [member.id])).statusCode).toBe(201);
      await deliver();
      expect((await inbox(member)).map((n) => n.kind)).toEqual(['mention']);

      await save(member, { comments: true, mentions: false });
      await comment('loud');
      await deliver();
      expect((await inbox(member)).map((n) => n.kind).sort()).toEqual(['comment_reply', 'mention']);
    });

    it('completes a muted reminder without a notification', async () => {
      const pageId = await createPage('Reminders');
      await save(member, { reminders: false });
      const id = createUuidV7();
      const payload = {
        id,
        workspace_id: workspaceId,
        user_id: member.id,
        page_id: pageId,
        title: 'Stand-up',
        remind_at: '2020-01-01T00:00:00.000Z',
      };
      expect((await send(member, 'POST', '/internal/reminders', payload)).json()).toMatchObject({
        id,
      });
      expect((await send(member, 'POST', '/internal/reminders', payload)).statusCode).toBe(409);
      await send(owner, 'POST', '/internal/reminders/process-due', { workspace_id: workspaceId });
      expect(await inbox(member)).toEqual([]);
      const reminders = ReminderListResponseSchema.parse(
        (await send(member, 'GET', `/internal/reminders?workspace_id=${workspaceId}`)).json(),
      );
      expect(reminders.items.find((r) => r.id === id)?.status).toBe('delivered');
    });

    it('sends digests no more often than the chosen cadence', async () => {
      const notify = (kind = 'mention') =>
        send(owner, 'POST', '/internal/inbox', {
          workspace_id: workspaceId,
          user_id: member.id,
          kind,
          title: 'Hello',
        });
      await save(member, { digest_cadence: 'off' });
      expect((await notify()).statusCode).toBe(201);
      await digest();
      expect(sentEmails).toHaveLength(0);

      await save(member, { digest_cadence: 'daily' });
      await digest();
      expect(sentEmails).toHaveLength(1);
      await notify();
      await digest();
      expect(sentEmails).toHaveLength(1);

      await db
        .updateTable('inbox_notification')
        .set({ emailed_at: new Date(Date.now() - 24 * 3_600_000) })
        .where('workspace_id', '=', workspaceId)
        .where('emailed_at', 'is not', null)
        .execute();
      await save(member, { digest_cadence: 'weekly' });
      await digest();
      expect(sentEmails).toHaveLength(1);
      await save(member, { digest_cadence: 'daily' });
      await digest();
      expect(sentEmails).toHaveLength(2);
    });

    it('reads automation notifications and keeps Inbox state', async () => {
      const id = createUuidV7();
      await db
        .insertInto('inbox_notification')
        .values({
          id,
          workspace_id: workspaceId,
          user_id: member.id,
          kind: 'automation',
          title: 'Status changed',
          body: '',
          page_id: null,
          block_uuid: null,
          actor_id: null,
          reminder_id: null,
          is_read: false,
          is_archived: false,
        })
        .execute();
      expect(await inbox(member)).toMatchObject([{ id, kind: 'automation', is_read: false }]);
      await send(member, 'PATCH', `/internal/inbox/${id}`, {
        workspace_id: workspaceId,
        is_archived: true,
        is_read: true,
      });
      expect(await inbox(member)).toEqual([]);
      const archived = await send(
        member,
        'GET',
        `/internal/inbox?workspace_id=${workspaceId}&filter=archived`,
      );
      expect(archived.json()).toMatchObject({ items: [{ id, is_read: true, is_archived: true }] });
    });
  });

  it('keeps follows and page activity', async () => {
    const pageId = await createPage('Followed');
    const follow = (following: boolean) =>
      send(member, 'PUT', `/api/pages/${pageId}/follow`, { workspace_id: workspaceId, following });
    const updates = async () =>
      PageUpdatesResponseSchema.parse(
        (
          await send(member, 'GET', `/api/pages/${pageId}/updates?workspace_id=${workspaceId}`)
        ).json(),
      );
    await follow(true);
    await send(owner, 'PUT', `/api/pages/${pageId}/share/general-access`, {
      workspace_id: workspaceId,
      mode: 'workspace',
      level: 'can_edit',
    });
    await addRule(pageId, member.id, 'can_edit');
    await send(owner, 'POST', '/internal/notifications/process', { workspace_id: workspaceId });
    const res = await updates();
    expect(res.is_following).toBe(true);
    expect(res.items.map((i) => [i.category, i.event_type, i.actor_id])).toEqual(
      expect.arrayContaining([
        ['permission', 'share.general_access_updated', owner.id],
        ['permission', 'permission_rule.upserted', owner.id],
      ]),
    );
    await follow(false);
    expect((await updates()).is_following).toBe(false);
  });
});
