import {
  AuthSessionResponseSchema,
  GuestInviteSchema,
  UserSchema,
  WorkspaceGroupSchema,
  WorkspaceMemberListResponseSchema,
  WorkspaceMemberSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';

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

describe('P-M23E-03 — Signed-in profile & Workspace People', () => {
  let app: FastifyInstance;
  let db: Kysely<Database>;
  let owner: Account;
  let admin: Account;
  let member: Account;
  let outsider: Account;
  let workspaceId: string;
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  async function signUp(name: string): Promise<Account> {
    const email = `${name}-${createUuidV7()}@yesson.test`;
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, password: 'correct-horse-battery', name },
    });
    expect(res.statusCode).toBeLessThan(300);
    const setCookie = res.headers['set-cookie'];
    const cookie = (Array.isArray(setCookie) ? setCookie : [setCookie ?? ''])
      .map((c) => c.split(';')[0] ?? '')
      .filter(Boolean)
      .join('; ');
    const { user } = AuthSessionResponseSchema.parse(res.json());
    userIds.push(user.id);
    return { id: user.id, email, cookie };
  }

  async function createWorkspace(account: Account): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: account.cookie },
      payload: { slug: `ws-${createUuidV7()}`, name: 'People' },
    });
    expect(res.statusCode).toBe(201);
    const { id } = res.json() as { id: string };
    workspaceIds.push(id);
    return id;
  }

  function send(
    account: Account | null,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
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

  const people = (path = '') => `/api/workspaces/${workspaceId}${path}`;

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    app = await buildServer({
      config: { nodeEnv: 'test', databaseUrl: DATABASE_URL, requireAuth: true },
      authAdapter: new BetterAuthAdapter({
        db,
        secret: 'yesson-test-auth-secret-p-m23e-03-32-bytes-minimum',
        baseUrl: 'http://localhost:3001',
      }),
      enableReminderScheduler: false,
    });
    owner = await signUp('owner');
    admin = await signUp('admin');
    member = await signUp('member');
    outsider = await signUp('outsider');
    workspaceId = await createWorkspace(owner);
  });

  afterAll(async () => {
    await db.deleteFrom('workspace').where('id', 'in', workspaceIds).execute();
    await db.deleteFrom('user').where('id', 'in', userIds).execute();
    await app.close();
    await db.destroy();
  });

  describe('PATCH /api/users/me', () => {
    it.each(['/api/users/me', '/internal/users/me'])(
      'updates only the caller through %s',
      async (url) => {
        const name = `Renamed ${url}`;
        const res = await send(owner, 'PATCH', url, {
          name: `  ${name}  `,
          avatar_url: 'https://cdn.example.com/me.png',
          email: 'hijack@yesson.test',
          id: outsider.id,
        });
        expect(res.statusCode).toBe(200);
        expect(UserSchema.parse(res.json())).toMatchObject({
          id: owner.id,
          email: owner.email,
          name,
          avatar_url: 'https://cdn.example.com/me.png',
        });

        const session = await send(owner, 'GET', '/api/auth/session');
        expect(AuthSessionResponseSchema.parse(session.json()).user.name).toBe(name);
      },
    );

    it('keeps fields that are not sent and clears the avatar with null', async () => {
      await send(owner, 'PATCH', '/api/users/me', { name: 'Kept', avatar_url: 'http://a.test/p' });
      const cleared = await send(owner, 'PATCH', '/api/users/me', { avatar_url: null });
      expect(cleared.json()).toMatchObject({ name: 'Kept', avatar_url: null });
    });

    it.each(['/internal/blobs/0190-abc', '/api/media/users/a.png', '/internal/blobs/a?v=1'])(
      'accepts the media path %s and still returns a valid session',
      async (avatar_url) => {
        const res = await send(owner, 'PATCH', '/api/users/me', { avatar_url });
        expect(res.statusCode).toBe(200);
        const session = await send(owner, 'GET', '/api/auth/session');
        expect(session.statusCode).toBe(200);
        expect(session.json()).toMatchObject({ user: { avatar_url } });
      },
    );

    it.each([
      'javascript:alert(1)',
      'data:image/svg+xml,<svg onload=alert(1)>',
      'file:///etc/passwd',
      '//evil.example.com/a.png',
      'https://user:secret@example.com/a.png',
      '/api/auth/sign-out',
      '/internal/blobs/../../api/auth/sign-out',
      '/internal/blobs/%2e%2e/secret',
      '/internal/blobs/',
      '',
    ])('rejects the avatar URL %j', async (avatar_url) => {
      const res = await send(owner, 'PATCH', '/api/users/me', { avatar_url });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: 'validation_error' });
    });

    it('rejects an empty name and an empty patch', async () => {
      expect((await send(owner, 'PATCH', '/api/users/me', { name: '   ' })).statusCode).toBe(400);
      expect((await send(owner, 'PATCH', '/api/users/me', {})).statusCode).toBe(400);
    });

    it('rejects anonymous callers', async () => {
      for (const url of ['/api/users/me', '/internal/users/me']) {
        expect((await send(null, 'PATCH', url, { name: 'Nobody' })).statusCode).toBe(401);
      }
    });
  });

  describe('Workspace People', () => {
    it('adds registered accounts by email and never changes an existing role that way', async () => {
      const added = await send(owner, 'POST', people('/members'), {
        email: admin.email.toUpperCase(),
        role: 'membership_admin',
      });
      expect(added.statusCode).toBe(201);
      expect(WorkspaceMemberSchema.parse(added.json())).toMatchObject({
        user_id: admin.id,
        role: 'membership_admin',
        user: { email: admin.email },
      });
      expect(
        (await send(admin, 'POST', people('/members'), { email: member.email })).statusCode,
      ).toBe(201);

      const again = await send(admin, 'POST', people('/members'), { email: owner.email });
      expect(again.statusCode).toBe(409);
      expect(again.json()).toMatchObject({ details: { reason: 'already_member' } });

      const unknown = await send(owner, 'POST', people('/members'), { email: 'no@yesson.test' });
      expect(unknown.statusCode).toBe(404);
      expect(unknown.json()).toMatchObject({ details: { reason: 'user_not_registered' } });

      const roles = WorkspaceMemberListResponseSchema.parse(
        (await send(member, 'GET', people('/members'))).json(),
      ).results.map((m) => [m.user_id, m.role]);
      expect(Object.fromEntries(roles)).toEqual({
        [owner.id]: 'workspace_owner',
        [admin.id]: 'membership_admin',
        [member.id]: 'member',
      });
    });

    it('keeps people management away from members and outsiders', async () => {
      for (const account of [member, outsider]) {
        const attempts = await Promise.all([
          send(account, 'POST', people('/members'), { email: outsider.email }),
          send(account, 'PATCH', people(`/members/${account.id}`), { role: 'workspace_owner' }),
          send(account, 'DELETE', people(`/members/${admin.id}`)),
          send(account, 'POST', people('/groups'), { name: 'Nope' }),
        ]);
        expect(attempts.map((res) => res.statusCode)).toEqual([403, 403, 403, 403]);
      }
    });

    it('stops admins from creating or changing owners', async () => {
      const attempts = await Promise.all([
        send(admin, 'POST', people('/members'), { email: outsider.email, role: 'workspace_owner' }),
        send(admin, 'PATCH', people(`/members/${admin.id}`), { role: 'workspace_owner' }),
        send(admin, 'PATCH', people(`/members/${owner.id}`), { role: 'member' }),
        send(admin, 'DELETE', people(`/members/${owner.id}`)),
      ]);
      expect(attempts.map((res) => res.statusCode)).toEqual([403, 403, 403, 403]);
    });

    it('protects the last owner until someone else owns the workspace', async () => {
      const demote = await send(owner, 'PATCH', people(`/members/${owner.id}`), { role: 'member' });
      const remove = await send(owner, 'DELETE', people(`/members/${owner.id}`));
      for (const res of [demote, remove]) {
        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({ details: { reason: 'last_workspace_owner' } });
      }

      const promote = (role: string) =>
        send(owner, 'PATCH', people(`/members/${admin.id}`), { role });
      expect((await promote('workspace_owner')).statusCode).toBe(200);
      const stepDown = await send(owner, 'PATCH', people(`/members/${owner.id}`), {
        role: 'member',
      });
      expect(stepDown.statusCode).toBe(200);
      await send(admin, 'PATCH', people(`/members/${owner.id}`), { role: 'workspace_owner' });
      expect((await promote('membership_admin')).statusCode).toBe(200);
    });

    it('creates, renames, fills, empties and deletes permission groups', async () => {
      const create = (name: string) => send(admin, 'POST', people('/groups'), { name });
      const design = WorkspaceGroupSchema.parse((await create('Design')).json());
      await create('Product');
      const groupUrl = people(`/groups/${design.id}`);

      expect((await send(admin, 'PATCH', groupUrl, { name: 'Product' })).statusCode).toBe(409);
      expect((await send(admin, 'PATCH', groupUrl, { name: 'Brand' })).json()).toMatchObject({
        name: 'Brand',
      });
      const add = await send(admin, 'POST', `${groupUrl}/members`, { user_id: member.id });
      expect(add.statusCode).toBe(201);

      const findGroup = async () =>
        (
          (await send(member, 'GET', people('/groups'))).json() as {
            results: Array<{ id: string; member_ids: string[] }>;
          }
        ).results.find((g) => g.id === design.id);
      expect((await findGroup())?.member_ids).toEqual([member.id]);
      await send(admin, 'DELETE', `${groupUrl}/members/${member.id}`);
      expect((await findGroup())?.member_ids).toEqual([]);
      expect((await send(admin, 'DELETE', groupUrl)).statusCode).toBe(200);
      expect(await findGroup()).toBeUndefined();
    });

    it('invites a guest to a page, lists the invite, and lets the guest accept it once', async () => {
      const page = await send(owner, 'POST', '/internal/pages', {
        workspace_id: workspaceId,
        title: 'Shared',
      });
      expect(page.statusCode).toBe(201);
      const created = await send(owner, 'POST', people('/guest-invites'), {
        email: outsider.email,
        block_id: (page.json() as { id: string }).id,
        permission_level: 'can_comment',
      });
      expect(created.statusCode).toBe(201);
      const invite = GuestInviteSchema.parse(created.json());
      const listed = (await send(owner, 'GET', people('/guest-invites'))).json();
      expect(listed).toMatchObject({ results: [{ id: invite.id, status: 'pending' }] });

      const accept = () =>
        send(outsider, 'POST', '/api/guest-invites/accept', { token: invite.token });
      expect((await accept()).json()).toMatchObject({ member: { role: 'guest' } });
      expect((await accept()).statusCode).toBe(409);

      expect((await send(owner, 'DELETE', people(`/members/${outsider.id}`))).statusCode).toBe(200);
    });
  });

  describe('uploaded profile pictures', () => {
    async function upload(account: Account, wsId: string): Promise<string> {
      const res = await app.inject({
        method: 'POST',
        url: `/internal/blobs?workspace_id=${wsId}&filename=me.png`,
        headers: { cookie: account.cookie, 'content-type': 'image/png' },
        payload: PNG,
      });
      expect(res.statusCode).toBe(201);
      return `/internal/blobs/${(res.json() as { id: string }).id}`;
    }

    it('shows a picture to co-members only while it is in use', async () => {
      const picture = await upload(owner, workspaceId);
      expect((await send(member, 'GET', picture)).statusCode).toBe(404);

      await send(owner, 'PATCH', '/api/users/me', { avatar_url: picture });
      expect((await send(member, 'GET', picture)).statusCode).toBe(200);
      expect((await send(outsider, 'GET', picture)).statusCode).toBe(404);
      expect((await send(null, 'GET', picture)).statusCode).toBe(401);

      await send(owner, 'PATCH', '/api/users/me', { avatar_url: null });
      expect((await send(member, 'GET', picture)).statusCode).toBe(404);
    });

    it("does not reveal another person's file to someone who sets it as their avatar", async () => {
      const privateFile = await upload(owner, workspaceId);
      const set = await send(member, 'PATCH', '/api/users/me', { avatar_url: privateFile });
      expect(set.statusCode).toBe(200);
      expect((await send(member, 'GET', privateFile)).statusCode).toBe(404);
    });
  });
});
