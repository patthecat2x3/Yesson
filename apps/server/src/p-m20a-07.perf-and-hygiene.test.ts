import fs from 'node:fs';
import path from 'node:path';
import { createUuidV7 } from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { parseOrThrow, toIso } from './lib/helpers.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  if (!setCookieHeader) return '';
  const arr = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  return arr.map((c) => c.split(';')[0]!.trim()).join('; ');
}

async function signUpAndGetAuthHeaders(
  app: FastifyInstance,
  email: string,
  name: string,
): Promise<{ userId: string; headers: Record<string, string> }> {
  const signUpRes = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-up/email',
    payload: { email, password: 'StrongTestPassword!2026', name },
  });
  expect(signUpRes.statusCode).toBe(201);
  const cookie = extractCookieHeader(signUpRes.headers['set-cookie']);
  const userId = (signUpRes.json() as { user: { id: string } }).user.id;
  const csrfRes = await app.inject({
    method: 'GET',
    url: '/api/auth/csrf',
    headers: { cookie },
  });
  expect(csrfRes.statusCode).toBe(200);
  const csrfToken = (csrfRes.json() as { csrf_token: string }).csrf_token;
  return {
    userId,
    headers: { cookie, 'x-csrf-token': csrfToken },
  };
}

describe('P-M20A-07 — PERF-005 Batched ACL/Scan Caps & BUG-042 Synced Persistence/Helpers', () => {
  let db: Kysely<Database>;
  const createdWorkspaces: string[] = [];
  const createdUsers: string[] = [];

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
  }, 30_000);

  afterAll(async () => {
    for (const wsId of createdWorkspaces) {
      await db.deleteFrom('workspace').where('id', '=', wsId).execute();
    }
    for (const uid of createdUsers) {
      await db.deleteFrom('user').where('id', '=', uid).execute();
    }
    await db.destroy();
  });

  it('BUG-042: consolidates parseOrThrow and toIso into lib/helpers.ts with 0 duplicated module definitions', () => {
    expect(toIso(new Date('2026-12-30T10:00:00.000Z'))).toBe('2026-12-30T10:00:00.000Z');
    expect(toIso('2026-12-30T10:00:00Z')).toBe('2026-12-30T10:00:00.000Z');
    expect(() =>
      parseOrThrow(
        {
          safeParse: () => ({ success: false, error: { issues: [{ message: 'bad' }] } }),
        },
        null,
      ),
    ).toThrow(/Request validation failed/);

    const modulesRoot = path.resolve(import.meta.dirname, 'modules');
    const duplicateHits: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
          const content = fs.readFileSync(full, 'utf8');
          if (/^function (parseOrThrow|toIso)\b/m.test(content)) {
            duplicateHits.push(path.relative(modulesRoot, full));
          }
        }
      }
    };
    walk(modulesRoot);
    expect(duplicateHits).toEqual([]);
  });

  it('BUG-042: persists synced_block_state unsynced flag in Postgres across server restarts', async () => {
    const wsId = createUuidV7();
    const syncGroupId = createUuidV7();
    createdWorkspaces.push(wsId);

    const baseConfig = {
      ...loadConfig({
        NODE_ENV: 'test',
        DATABASE_URL,
        ENABLE_HOCUSPOCUS: 'false',
        ENABLE_PG_BOSS: 'false',
        REQUIRE_AUTH: 'true',
      }),
      requireAuth: true,
    };

    const ydoc = new Y.Doc();
    ydoc.getText('body').insert(0, 'Persistent synced content');
    const stateBase64 = Buffer.from(Y.encodeStateAsUpdate(ydoc)).toString('base64');

    let authHeaders: Record<string, string> = {};

    // Boot server #1, sign up real authenticated owner, store synced block and mark unsync-all
    const app1: FastifyInstance = await buildServer({ config: baseConfig });
    try {
      const auth = await signUpAndGetAuthHeaders(
        app1,
        `sync-admin-${wsId.slice(-8)}@yesson.test`,
        'Sync Admin',
      );
      createdUsers.push(auth.userId);
      authHeaders = auth.headers;

      await db
        .insertInto('workspace')
        .values({ id: wsId, slug: `sync-persist-${wsId.slice(-8)}`, name: 'Sync Persist WS' })
        .execute();
      await db
        .insertInto('workspace_member')
        .values({
          id: createUuidV7(),
          workspace_id: wsId,
          user_id: auth.userId,
          role: 'workspace_owner',
        })
        .execute();
      await db
        .insertInto('block')
        .values({
          id: syncGroupId,
          workspace_id: wsId,
          type: 'page',
          title: 'Synced Container',
          sort_key: 'a0',
          created_by: auth.userId,
          updated_by: auth.userId,
        })
        .execute();

      const putRes = await app1.inject({
        method: 'PUT',
        url: `/internal/synced-blocks/${syncGroupId}`,
        headers: authHeaders,
        payload: { workspace_id: wsId, state_base64: stateBase64 },
      });
      expect(putRes.statusCode).toBe(200);
      expect(putRes.json().unsynced).toBe(false);

      const unsyncRes = await app1.inject({
        method: 'POST',
        url: `/internal/synced-blocks/${syncGroupId}/unsync-all?workspace_id=${wsId}`,
        headers: authHeaders,
      });
      expect(unsyncRes.statusCode).toBe(200);
      expect(unsyncRes.json().unsynced).toBe(true);
    } finally {
      await app1.close();
    }

    // Boot brand-new server #2 (fresh process memory) and verify unsynced === true persisted in Postgres
    const app2: FastifyInstance = await buildServer({ config: baseConfig });
    try {
      const getRes = await app2.inject({
        method: 'GET',
        url: `/internal/synced-blocks/${syncGroupId}?workspace_id=${wsId}`,
        headers: authHeaders,
      });
      expect(getRes.statusCode).toBe(200);
      expect(getRes.json().unsynced).toBe(true);
    } finally {
      await app2.close();
    }
  });

  it('PERF-005: filters guest invites using single batched ACL query without leaking restricted pages', async () => {
    const wsId = createUuidV7();
    const pageShareable1 = createUuidV7();
    const pageShareable2 = createUuidV7();
    const pageRestricted = createUuidV7();
    createdWorkspaces.push(wsId);

    const app = await buildServer({
      config: {
        ...loadConfig({
          NODE_ENV: 'test',
          DATABASE_URL,
          ENABLE_HOCUSPOCUS: 'false',
          ENABLE_PG_BOSS: 'false',
          REQUIRE_AUTH: 'true',
        }),
        requireAuth: true,
      },
    });
    try {
      const ownerAuth = await signUpAndGetAuthHeaders(
        app,
        `owner-${wsId.slice(-8)}@yesson.test`,
        'Owner',
      );
      const memberAuth = await signUpAndGetAuthHeaders(
        app,
        `member-${wsId.slice(-8)}@yesson.test`,
        'Member',
      );
      const ownerId = ownerAuth.userId;
      const memberId = memberAuth.userId;
      createdUsers.push(ownerId, memberId);

      await db
        .insertInto('workspace')
        .values({ id: wsId, slug: `acl-batch-${wsId.slice(-8)}`, name: 'ACL Batch WS' })
        .execute();
      await db
        .insertInto('workspace_member')
        .values([
          { id: createUuidV7(), workspace_id: wsId, user_id: ownerId, role: 'workspace_owner' },
          { id: createUuidV7(), workspace_id: wsId, user_id: memberId, role: 'member' },
        ])
        .execute();
      await db
        .insertInto('block')
        .values([
          {
            id: pageShareable1,
            workspace_id: wsId,
            type: 'page',
            title: 'Open 1',
            sort_key: 'a0',
            restrict_access: true,
            created_by: ownerId,
            updated_by: ownerId,
          },
          {
            id: pageShareable2,
            workspace_id: wsId,
            type: 'page',
            title: 'Open 2',
            sort_key: 'a1',
            restrict_access: true,
            created_by: ownerId,
            updated_by: ownerId,
          },
          {
            id: pageRestricted,
            workspace_id: wsId,
            type: 'page',
            title: 'Secret',
            sort_key: 'a2',
            restrict_access: true,
            created_by: ownerId,
            updated_by: ownerId,
          },
        ])
        .execute();
      // Grant member full_access on pageShareable1 & pageShareable2, and only can_view on pageRestricted
      await db
        .insertInto('permission_rule')
        .values([
          {
            id: createUuidV7(),
            workspace_id: wsId,
            block_id: pageShareable1,
            subject_type: 'user',
            subject_id: memberId,
            level: 'full_access',
            created_by: ownerId,
          },
          {
            id: createUuidV7(),
            workspace_id: wsId,
            block_id: pageShareable2,
            subject_type: 'user',
            subject_id: memberId,
            level: 'full_access',
            created_by: ownerId,
          },
          {
            id: createUuidV7(),
            workspace_id: wsId,
            block_id: pageRestricted,
            subject_type: 'user',
            subject_id: memberId,
            level: 'can_view',
            created_by: ownerId,
          },
        ])
        .execute();
      await db
        .insertInto('guest_invite')
        .values([
          {
            id: createUuidV7(),
            workspace_id: wsId,
            block_id: pageShareable1,
            email: 'g1@ext.test',
            permission_level: 'can_view',
            token: `tok-1-${createUuidV7()}`,
            invited_by: ownerId,
          },
          {
            id: createUuidV7(),
            workspace_id: wsId,
            block_id: pageShareable2,
            email: 'g2@ext.test',
            permission_level: 'can_comment',
            token: `tok-2-${createUuidV7()}`,
            invited_by: ownerId,
          },
          {
            id: createUuidV7(),
            workspace_id: wsId,
            block_id: pageRestricted,
            email: 'secret-guest@ext.test',
            permission_level: 'can_view',
            token: `tok-3-${createUuidV7()}`,
            invited_by: ownerId,
          },
        ])
        .execute();

      const res = await app.inject({
        method: 'GET',
        url: `/api/workspaces/${wsId}/guest-invites`,
        headers: memberAuth.headers,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { results: Array<{ block_id: string; email: string }> };
      const returnedBlockIds = body.results.map((r) => r.block_id).sort();
      expect(returnedBlockIds).toEqual([pageShareable1, pageShareable2].sort());
      expect(body.results.some((r) => r.email === 'secret-guest@ext.test')).toBe(false);
    } finally {
      await app.close();
    }
  });
});
