import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import {
  DatabaseRoomEventSchema,
  type DatabaseRoomEvent,
  createUuidV7,
  formatDatabaseRoomName,
  formatPageRoomName,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { IdentityService } from './modules/identity/service.js';
import { PermissionsService } from './modules/permissions/service.js';
import { createRealtimeBundle, type RealtimeBundle } from './realtime/hocuspocus.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';
const VALKEY_URL = process.env['VALKEY_URL'] ?? 'redis://localhost:6379';

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not allocate free port')));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 8_000,
  intervalMs = 30,
  label = 'condition',
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
}

function createProvider(options: {
  port: number;
  roomName: string;
  token: string;
  ydoc?: Y.Doc;
  onStateless?: (payload: string) => void;
  onAuthenticationFailed?: (reason: string) => void;
}): { provider: HocuspocusProvider; websocket: HocuspocusProviderWebsocket; ydoc: Y.Doc } {
  const ydoc = options.ydoc ?? new Y.Doc();
  const websocket = new HocuspocusProviderWebsocket({
    url: `ws://127.0.0.1:${options.port}`,
    WebSocketPolyfill: WebSocket,
  });
  const provider = new HocuspocusProvider({
    websocketProvider: websocket,
    name: options.roomName,
    document: ydoc,
    token: options.token,
    ...(options.onStateless
      ? {
          onStateless: ({ payload }) => {
            options.onStateless?.(payload);
          },
        }
      : {}),
    ...(options.onAuthenticationFailed
      ? {
          onAuthenticationFailed: ({ reason }) => {
            options.onAuthenticationFailed?.(reason);
          },
        }
      : {}),
  });
  return { provider, websocket, ydoc };
}

describe('P-M04-02 — Real-Time Co-Editing, ACL Socket Enforcement & Valkey Horizontal Sync', () => {
  let db: Kysely<Database>;
  let identityService: IdentityService;
  let permissionsService: PermissionsService;
  let appA: FastifyInstance;
  let bundleA: RealtimeBundle;
  let bundleB: RealtimeBundle;
  let portA: number;
  let portB: number;

  const valkeyPrefix = `yesson:test:${createUuidV7()}`;
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  let workspaceId: string;
  let editorAId: string;
  let editorBId: string;
  let viewerId: string;
  let commenterId: string;
  let outsiderId: string;
  let pageId: string;
  let collectionId: string;

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    identityService = new IdentityService(db);
    permissionsService = new PermissionsService(db, identityService);

    portA = await getFreePort();
    portB = await getFreePort();

    bundleA = createRealtimeBundle({
      name: 'yesson-replica-a',
      db,
      permissionsService,
      valkeyUrl: VALKEY_URL,
      valkeyPrefix,
      identifier: `replica-a-${createUuidV7()}`,
      port: portA,
      debounce: 250,
      maxDebounce: 1_000,
    });
    bundleB = createRealtimeBundle({
      name: 'yesson-replica-b',
      db,
      permissionsService,
      valkeyUrl: VALKEY_URL,
      valkeyPrefix,
      identifier: `replica-b-${createUuidV7()}`,
      port: portB,
      debounce: 250,
      maxDebounce: 1_000,
    });

    await bundleA.broadcaster.start();
    await bundleB.broadcaster.start();
    await bundleA.server.listen();
    await bundleB.server.listen();

    appA = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        valkeyUrl: VALKEY_URL,
        enableHocuspocus: false,
        enablePgBoss: false,
        requireAuth: false,
      },
      enableReminderScheduler: false,
      databaseBroadcaster: bundleA.broadcaster,
    });

    // Seed users + workspace
    editorAId = createUuidV7();
    editorBId = createUuidV7();
    viewerId = createUuidV7();
    commenterId = createUuidV7();
    outsiderId = createUuidV7();
    createdUserIds.push(editorAId, editorBId, viewerId, commenterId, outsiderId);

    const suffix = createUuidV7().slice(-8);
    await db
      .insertInto('user')
      .values([
        {
          id: editorAId,
          email: `editor-a-${suffix}@yesson.local`,
          name: 'Alice Editor',
          email_verified: true,
        },
        {
          id: editorBId,
          email: `editor-b-${suffix}@yesson.local`,
          name: 'Bob Editor',
          email_verified: true,
        },
        {
          id: viewerId,
          email: `viewer-${suffix}@yesson.local`,
          name: 'Charlie Viewer',
          email_verified: true,
        },
        {
          id: commenterId,
          email: `commenter-${suffix}@yesson.local`,
          name: 'Dana Commenter',
          email_verified: true,
        },
        {
          id: outsiderId,
          email: `outsider-${suffix}@yesson.local`,
          name: 'Eve Outsider',
          email_verified: true,
        },
      ])
      .execute();

    workspaceId = createUuidV7();
    createdWorkspaceIds.push(workspaceId);
    await db
      .insertInto('workspace')
      .values({
        id: workspaceId,
        name: `Realtime Valkey WS ${suffix}`,
        slug: `realtime-valkey-${suffix}`,
      })
      .execute();

    await identityService.addMember({
      workspace_id: workspaceId,
      user_id: editorAId,
      role: 'workspace_owner',
    });
    await identityService.addMember({
      workspace_id: workspaceId,
      user_id: editorBId,
      role: 'member',
    });
    await identityService.addMember({
      workspace_id: workspaceId,
      user_id: viewerId,
      role: 'member',
    });
    await identityService.addMember({
      workspace_id: workspaceId,
      user_id: commenterId,
      role: 'member',
    });

    // Create restricted page with explicit per-user roles
    pageId = createUuidV7();
    await db
      .insertInto('block')
      .values({
        id: pageId,
        workspace_id: workspaceId,
        parent_id: null,
        type: 'page',
        title: 'Multiplayer Co-Editing Spec',
        sort_key: 'a1',
        restrict_access: true,
        created_by: editorAId,
        updated_by: editorAId,
      })
      .execute();

    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: pageId,
        subject_type: 'user',
        subject_id: editorAId,
        level: 'full_access',
      },
      editorAId,
      { skipAclCheck: true },
    );
    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: pageId,
        subject_type: 'user',
        subject_id: editorBId,
        level: 'can_edit',
      },
      editorAId,
    );
    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: pageId,
        subject_type: 'user',
        subject_id: viewerId,
        level: 'can_view',
      },
      editorAId,
    );
    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: pageId,
        subject_type: 'user',
        subject_id: commenterId,
        level: 'can_comment',
      },
      editorAId,
    );

    // Create database collection on appA and grant viewer read access
    const createDbRes = await appA.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { 'x-actor-id': editorAId },
      payload: {
        workspace_id: workspaceId,
        title: 'Live Roadmap DB',
      },
    });
    if (createDbRes.statusCode !== 201) {
      throw new Error(
        `POST /api/databases failed (${createDbRes.statusCode}): ${createDbRes.body}`,
      );
    }
    const createdDb = createDbRes.json() as {
      id: string;
      block_id: string;
    };
    collectionId = createdDb.id;

    // Restrict database block so only explicit users can access it (outsider denied)
    await db
      .updateTable('block')
      .set({ restrict_access: true })
      .where('id', '=', createdDb.block_id)
      .execute();
    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: createdDb.block_id,
        subject_type: 'user',
        subject_id: editorAId,
        level: 'full_access',
      },
      editorAId,
      { skipAclCheck: true },
    );
    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: createdDb.block_id,
        subject_type: 'user',
        subject_id: viewerId,
        level: 'can_view',
      },
      editorAId,
    );
  }, 30_000);

  afterAll(async () => {
    await appA?.close();
    await bundleA?.close();
    await bundleB?.close();
    await new Promise((r) => setTimeout(r, 150));
    if (db) {
      for (const wsId of createdWorkspaceIds) {
        await db.deleteFrom('workspace').where('id', '=', wsId).execute();
      }
      if (createdUserIds.length > 0) {
        await db.deleteFrom('user').where('id', 'in', createdUserIds).execute();
      }
      await db.destroy();
    }
  }, 30_000);

  it('converges concurrent edits and propagates awareness identically across two Hocuspocus instances via Valkey', async () => {
    expect(bundleA.valkeyEnabled).toBe(true);
    expect(bundleB.valkeyEnabled).toBe(true);

    const roomName = formatPageRoomName(workspaceId, pageId);
    const clientA = createProvider({
      port: portA,
      roomName,
      token: `actor:${editorAId}`,
    });
    const clientB = createProvider({
      port: portB,
      roomName,
      token: `actor:${editorBId}`,
    });

    try {
      await waitForCondition(
        () => clientA.provider.isSynced && clientB.provider.isSynced,
        8_000,
        30,
        'initial sync for Client A and Client B',
      );

      // Concurrent edits on two different Hocuspocus server replicas
      clientA.ydoc.transact(() => {
        clientA.ydoc.getText('content').insert(0, 'Hello from Replica A! ');
        const map = clientA.ydoc.getMap<string>('meta');
        map.set('authorA', 'Alice');
      });

      clientB.ydoc.transact(() => {
        clientB.ydoc.getText('content').insert(0, 'Greetings from Replica B! ');
        const map = clientB.ydoc.getMap<string>('meta');
        map.set('authorB', 'Bob');
      });

      await waitForCondition(
        () => {
          const textA = clientA.ydoc.getText('content').toString();
          const textB = clientB.ydoc.getText('content').toString();
          return (
            textA === textB &&
            textA.includes('Hello from Replica A!') &&
            textA.includes('Greetings from Replica B!') &&
            clientA.ydoc.getMap('meta').get('authorB') === 'Bob' &&
            clientB.ydoc.getMap('meta').get('authorA') === 'Alice'
          );
        },
        8_000,
        40,
        'cross-replica CRDT convergence via Valkey',
      );

      // Verify byte-for-byte state equivalence (both docs have identical text and map state)
      expect(clientA.ydoc.getText('content').toString()).toBe(
        clientB.ydoc.getText('content').toString(),
      );
      expect(clientA.ydoc.getMap('meta').toJSON()).toEqual({
        authorA: 'Alice',
        authorB: 'Bob',
      });
      expect(clientB.ydoc.getMap('meta').toJSON()).toEqual({
        authorA: 'Alice',
        authorB: 'Bob',
      });

      // Verify awareness (presence user + activeBlockId) propagates across Valkey replicas
      const activeBlockId = createUuidV7();
      clientA.provider.awareness?.setLocalStateField('user', {
        id: editorAId,
        name: 'Alice Editor',
        color: '#2383e2',
      });
      clientA.provider.awareness?.setLocalStateField('activeBlockId', activeBlockId);

      await waitForCondition(
        () => {
          const states = Array.from(clientB.provider.awareness?.getStates().values() ?? []);
          return states.some(
            (s) =>
              (s['user'] as { id?: string } | undefined)?.id === editorAId &&
              s['activeBlockId'] === activeBlockId,
          );
        },
        8_000,
        40,
        'awareness propagation across Valkey',
      );
    } finally {
      clientA.provider.destroy();
      clientB.provider.destroy();
      clientA.websocket.destroy();
      clientB.websocket.destroy();
      clientA.ydoc.destroy();
      clientB.ydoc.destroy();
    }
  }, 20_000);

  it('allows can_view and can_comment users to receive live updates while rejecting their WS write attempts server-side, and rejects unauthorized actors', async () => {
    const roomName = formatPageRoomName(workspaceId, pageId);

    const editorClient = createProvider({
      port: portA,
      roomName,
      token: `actor:${editorAId}`,
    });
    const viewerClient = createProvider({
      port: portB,
      roomName,
      token: `actor:${viewerId}`,
    });
    const commenterClient = createProvider({
      port: portA,
      roomName,
      token: `actor:${commenterId}`,
    });

    let outsiderRejectedReason: string | null = null;
    const outsiderClient = createProvider({
      port: portB,
      roomName,
      token: `actor:${outsiderId}`,
      onAuthenticationFailed: (reason) => {
        outsiderRejectedReason = reason;
      },
    });

    try {
      await waitForCondition(
        () =>
          editorClient.provider.isSynced &&
          viewerClient.provider.isSynced &&
          commenterClient.provider.isSynced,
        8_000,
        30,
        'editor, viewer, and commenter sync',
      );

      // 1. Unauthorized outsider must be rejected by onAuthenticate
      await waitForCondition(
        () => outsiderRejectedReason !== null,
        5_000,
        30,
        'outsider auth failure',
      );
      expect(outsiderClient.provider.isSynced).toBe(false);

      // 2. Editor writes an authorized update -> Viewer and Commenter receive it live
      editorClient.ydoc.transact(() => {
        editorClient.ydoc.getMap<string>('aclCheck').set('authorized', 'yes');
      });

      await waitForCondition(
        () =>
          viewerClient.ydoc.getMap('aclCheck').get('authorized') === 'yes' &&
          commenterClient.ydoc.getMap('aclCheck').get('authorized') === 'yes',
        8_000,
        40,
        'live update delivery to read-only viewer and commenter',
      );

      // 3. Viewer (`can_view`) attempts to push a Yjs mutation over the open WebSocket
      viewerClient.ydoc.transact(() => {
        viewerClient.ydoc.getMap<string>('aclCheck').set('viewerHack', 'FORBIDDEN');
      });

      // 4. Commenter (`can_comment`) attempts to push a Yjs mutation over the open WebSocket
      commenterClient.ydoc.transact(() => {
        commenterClient.ydoc.getMap<string>('aclCheck').set('commenterHack', 'FORBIDDEN');
      });

      // Wait briefly for any unauthorized messages to be processed (and rejected) by both servers
      await new Promise((r) => setTimeout(r, 600));

      // Verify neither server nor the authorized editor ever accepted the read-only writes
      expect(editorClient.ydoc.getMap('aclCheck').get('viewerHack')).toBeUndefined();
      expect(editorClient.ydoc.getMap('aclCheck').get('commenterHack')).toBeUndefined();

      const serverADoc = bundleA.server.documents.get(roomName);
      const serverBDoc = bundleB.server.documents.get(roomName);
      expect(serverADoc?.getMap('aclCheck').get('viewerHack')).toBeUndefined();
      expect(serverADoc?.getMap('aclCheck').get('commenterHack')).toBeUndefined();
      expect(serverBDoc?.getMap('aclCheck').get('viewerHack')).toBeUndefined();
      expect(serverBDoc?.getMap('aclCheck').get('commenterHack')).toBeUndefined();
    } finally {
      editorClient.provider.destroy();
      viewerClient.provider.destroy();
      commenterClient.provider.destroy();
      outsiderClient.provider.destroy();
      editorClient.websocket.destroy();
      viewerClient.websocket.destroy();
      commenterClient.websocket.destroy();
      outsiderClient.websocket.destroy();
      editorClient.ydoc.destroy();
      viewerClient.ydoc.destroy();
      commenterClient.ydoc.destroy();
      outsiderClient.ydoc.destroy();
    }
  }, 20_000);

  it('broadcasts database property, view, and row mutations live across Valkey replicas to connected WebSocket viewers', async () => {
    const dbRoomName = formatDatabaseRoomName(workspaceId, collectionId);
    const receivedEvents: DatabaseRoomEvent[] = [];

    // Viewer connects to Server B while REST mutations hit App A (connected to Server A)
    const dbViewer = createProvider({
      port: portB,
      roomName: dbRoomName,
      token: `actor:${viewerId}`,
      onStateless: (payload) => {
        const parsed = DatabaseRoomEventSchema.safeParse(JSON.parse(payload));
        if (parsed.success) {
          receivedEvents.push(parsed.data);
        }
      },
    });

    let outsiderDbRejected = false;
    const dbOutsider = createProvider({
      port: portB,
      roomName: dbRoomName,
      token: `actor:${outsiderId}`,
      onAuthenticationFailed: () => {
        outsiderDbRejected = true;
      },
    });

    try {
      await waitForCondition(
        () => dbViewer.provider.isSynced,
        8_000,
        30,
        'dbViewer synced to db room on Replica B',
      );
      await waitForCondition(() => outsiderDbRejected, 5_000, 30, 'outsider rejected from db room');

      // 1. Add a property on App A
      const addPropRes = await appA.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/properties`,
        headers: { 'x-actor-id': editorAId },
        payload: {
          workspace_id: workspaceId,
          name: 'Priority Score',
          type: 'number',
        },
      });
      expect(addPropRes.statusCode).toBe(201);

      // 2. Create a Board view on App A
      const addViewRes = await appA.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/views`,
        headers: { 'x-actor-id': editorAId },
        payload: {
          workspace_id: workspaceId,
          name: 'Kanban Live',
          type: 'board',
        },
      });
      expect(addViewRes.statusCode).toBe(201);

      // 3. Create a row on App A
      const addRowRes = await appA.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/rows`,
        headers: { 'x-actor-id': editorAId },
        payload: {
          workspace_id: workspaceId,
          title: 'Ship Real-Time Sync',
        },
      });
      expect(addRowRes.statusCode).toBe(201);
      const createdRow = addRowRes.json() as { id: string };

      // 4. Update the row on App A
      const patchRowRes = await appA.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}/rows/${createdRow.id}`,
        headers: { 'x-actor-id': editorAId },
        payload: {
          workspace_id: workspaceId,
          title: 'Ship Real-Time Sync (Done)',
        },
      });
      expect(patchRowRes.statusCode).toBe(200);

      await waitForCondition(
        () =>
          receivedEvents.some((e) => e.type === 'property.created') &&
          receivedEvents.some((e) => e.type === 'view.created') &&
          receivedEvents.some((e) => e.type === 'row.created') &&
          receivedEvents.some((e) => e.type === 'row.updated'),
        8_000,
        40,
        'all 4 live database events delivered across Valkey to Replica B viewer',
      );

      expect(receivedEvents.find((e) => e.type === 'property.created')?.collection_id).toBe(
        collectionId,
      );
      expect(receivedEvents.find((e) => e.type === 'view.created')?.collection_id).toBe(
        collectionId,
      );
      expect(receivedEvents.find((e) => e.type === 'row.updated')?.resource_id).toBe(createdRow.id);
    } finally {
      dbViewer.provider.destroy();
      dbOutsider.provider.destroy();
      dbViewer.websocket.destroy();
      dbOutsider.websocket.destroy();
      dbViewer.ydoc.destroy();
      dbOutsider.ydoc.destroy();
    }
  }, 20_000);

  it('runs cleanly in single-node mode when VALKEY_URL is omitted', async () => {
    const singlePort = await getFreePort();
    const singleBundle = createRealtimeBundle({
      name: 'yesson-single-node',
      db,
      permissionsService,
      port: singlePort,
    });
    expect(singleBundle.valkeyEnabled).toBe(false);

    await singleBundle.broadcaster.start();
    await singleBundle.server.listen();

    const roomName = formatPageRoomName(workspaceId, pageId);
    const c1 = createProvider({ port: singlePort, roomName, token: `actor:${editorAId}` });
    const c2 = createProvider({ port: singlePort, roomName, token: `actor:${editorBId}` });

    try {
      await waitForCondition(
        () => c1.provider.isSynced && c2.provider.isSynced,
        5_000,
        30,
        'single-node sync',
      );
      c1.ydoc.transact(() => {
        c1.ydoc.getMap<string>('singleNode').set('ok', 'true');
      });
      await waitForCondition(
        () => c2.ydoc.getMap('singleNode').get('ok') === 'true',
        5_000,
        30,
        'single-node replication',
      );
    } finally {
      c1.provider.destroy();
      c2.provider.destroy();
      c1.websocket.destroy();
      c2.websocket.destroy();
      c1.ydoc.destroy();
      c2.ydoc.destroy();
      await singleBundle.close();
    }
  }, 15_000);
});
