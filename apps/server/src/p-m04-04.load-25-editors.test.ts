import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { createUuidV7, formatPageRoomName } from '@yesson/contracts';
import type { Kysely } from 'kysely';
import crypto from 'node:crypto';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import * as Y from 'yjs';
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

const EDITOR_COUNT = 50;
const LOAD_DURATION_MS = Number(process.env['YESSON_LOAD_DURATION_MS'] ?? 30_000);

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
  timeoutMs = 20_000,
  intervalMs = 50,
  label = 'condition',
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
}

function hashDocumentState(ydoc: Y.Doc): string {
  const text = ydoc.getText('content').toString();
  const opSequence = ydoc.getArray<string>('opSequence').toArray();
  const opLog = ydoc.getMap<string>('opLog');
  const sortedEntries = [...opLog.entries()].sort(([a], [b]) => a.localeCompare(b));
  const canonical = JSON.stringify({ text, opSequence, opLog: sortedEntries });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

describe('P-M04-04 / TC-M04 / ISS-02 — 50 Simultaneous Yjs Co-Editors 30-Second Load Test (Multi-Node Valkey)', () => {
  let db: Kysely<Database>;
  let identityService: IdentityService;
  let permissionsService: PermissionsService;
  let bundleA: RealtimeBundle;
  let bundleB: RealtimeBundle;
  let portA: number;
  let portB: number;

  const valkeyPrefix = `yesson:load50:${createUuidV7()}`;
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];
  let workspaceId: string;
  let pageId: string;
  const editorUserIds: string[] = [];

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    identityService = new IdentityService(db);
    permissionsService = new PermissionsService(db, identityService);

    portA = await getFreePort();
    portB = await getFreePort();

    bundleA = createRealtimeBundle({
      name: 'yesson-load-replica-a',
      db,
      permissionsService,
      valkeyUrl: VALKEY_URL,
      valkeyPrefix,
      identifier: `load-a-${createUuidV7()}`,
      port: portA,
      debounce: 500,
      maxDebounce: 2_000,
    });
    bundleB = createRealtimeBundle({
      name: 'yesson-load-replica-b',
      db,
      permissionsService,
      valkeyUrl: VALKEY_URL,
      valkeyPrefix,
      identifier: `load-b-${createUuidV7()}`,
      port: portB,
      debounce: 500,
      maxDebounce: 2_000,
    });

    await bundleA.broadcaster.start();
    await bundleB.broadcaster.start();
    await bundleA.server.listen();
    await bundleB.server.listen();

    const suffix = createUuidV7().slice(-8);
    workspaceId = createUuidV7();
    createdWorkspaceIds.push(workspaceId);
    await db
      .insertInto('workspace')
      .values({
        id: workspaceId,
        name: `Load50 WS ${suffix}`,
        slug: `load50-${suffix}`,
      })
      .execute();

    // Seed 50 distinct workspace member users
    const userRows = [];
    for (let i = 0; i < EDITOR_COUNT; i++) {
      const uid = createUuidV7();
      editorUserIds.push(uid);
      createdUserIds.push(uid);
      userRows.push({
        id: uid,
        email: `load-editor-${i}-${suffix}@yesson.local`,
        name: `Load Editor ${i}`,
        email_verified: true,
      });
    }
    await db.insertInto('user').values(userRows).execute();

    for (let i = 0; i < EDITOR_COUNT; i++) {
      await identityService.addMember({
        workspace_id: workspaceId,
        user_id: editorUserIds[i]!,
        role: i === 0 ? 'workspace_owner' : 'member',
      });
    }

    pageId = createUuidV7();
    await db
      .insertInto('block')
      .values({
        id: pageId,
        workspace_id: workspaceId,
        parent_id: null,
        type: 'page',
        title: '50-Editor Stress Test Page',
        sort_key: 'a1',
        restrict_access: false,
        created_by: editorUserIds[0]!,
        updated_by: editorUserIds[0]!,
      })
      .execute();

    // Grant workspace-wide can_edit so all 50 editors can write concurrently
    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: pageId,
        subject_type: 'workspace',
        subject_id: null,
        level: 'can_edit',
      },
      editorUserIds[0]!,
    );
  }, 40_000);

  afterAll(async () => {
    if (bundleA && bundleB) {
      await waitForCondition(
        () => bundleA.server.documents.size === 0 && bundleB.server.documents.size === 0,
        5_000,
        50,
        'Hocuspocus replicas to unload document before Redis shutdown',
      ).catch(() => {});
    }
    await bundleA?.close();
    await bundleB?.close();
    await new Promise((r) => setTimeout(r, 350));
    if (db) {
      for (const wsId of createdWorkspaceIds) {
        for (let attempt = 0; attempt < 8; attempt += 1) {
          try {
            await db.deleteFrom('yjs_update').where('workspace_id', '=', wsId).execute();
            await db.deleteFrom('yjs_doc').where('workspace_id', '=', wsId).execute();
            await db.deleteFrom('workspace').where('id', '=', wsId).execute();
            break;
          } catch (err) {
            if ((err as { code?: string }).code === '40P01' && attempt < 7) {
              await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
              continue;
            }
            throw err;
          }
        }
      }
      if (createdUserIds.length > 0) {
        await db.deleteFrom('user').where('id', 'in', createdUserIds).execute();
      }
      await db.destroy();
    }
  }, 40_000);

  it('converges 50 simultaneous Yjs editors across 2 Valkey-linked Hocuspocus replicas over 30s with identical SHA-256 hash and 0 lost operations', async () => {
    expect(bundleA.valkeyEnabled).toBe(true);
    expect(bundleB.valkeyEnabled).toBe(true);

    const roomName = formatPageRoomName(workspaceId, pageId);
    const clients: Array<{
      index: number;
      port: number;
      ydoc: Y.Doc;
      websocket: HocuspocusProviderWebsocket;
      provider: HocuspocusProvider;
    }> = [];

    // Split 50 editors evenly across Replica A (25) and Replica B (25)
    for (let i = 0; i < EDITOR_COUNT; i++) {
      const port = i % 2 === 0 ? portA : portB;
      const ydoc = new Y.Doc();
      const websocket = new HocuspocusProviderWebsocket({
        url: `ws://127.0.0.1:${port}`,
        WebSocketPolyfill: WebSocket,
      });
      const provider = new HocuspocusProvider({
        websocketProvider: websocket,
        name: roomName,
        document: ydoc,
        token: `actor:${editorUserIds[i]!}`,
      });
      clients.push({ index: i, port, ydoc, websocket, provider });
    }

    const generatedOpKeys: string[] = [];
    const timers: ReturnType<typeof setInterval>[] = [];

    try {
      // 1. Wait until all 50 clients are connected & synced
      await waitForCondition(
        () => clients.every((c) => c.provider.isSynced),
        30_000,
        50,
        `all ${EDITOR_COUNT} editors initial sync`,
      );

      // 2. Sustained 30-second concurrent editing across all 50 editors
      const startedAt = Date.now();
      const deadline = startedAt + LOAD_DURATION_MS;
      const seqByEditor = new Array<number>(EDITOR_COUNT).fill(0);

      for (const client of clients) {
        const intervalMs = 420 + (client.index % 5) * 35;
        const timer = setInterval(() => {
          if (Date.now() >= deadline) return;
          const seq = ++seqByEditor[client.index]!;
          const opKey = `e${String(client.index).padStart(2, '0')}-${String(seq).padStart(4, '0')}`;
          generatedOpKeys.push(opKey);

          client.ydoc.transact(() => {
            const text = client.ydoc.getText('content');
            // Mix appends and mid-document insertions to stress CRDT interleaving
            const pos = seq % 3 === 0 ? Math.floor(text.length / 2) : text.length;
            text.insert(pos, `[${opKey}]`);
            client.ydoc.getArray<string>('opSequence').push([opKey]);
            client.ydoc.getMap<string>('opLog').set(opKey, `ok:${seq}`);
          });

          if (seq % 4 === 0) {
            client.provider.awareness?.setLocalStateField('user', {
              id: editorUserIds[client.index]!,
              name: `Load Editor ${client.index}`,
              color: '#2383e2',
            });
          }
        }, intervalMs);
        timers.push(timer);
      }

      // Wait for the full 30-second load window
      await new Promise((r) => setTimeout(r, LOAD_DURATION_MS + 150));
      for (const t of timers) clearInterval(t);
      timers.length = 0;

      const expectedOpCount = generatedOpKeys.length;
      expect(expectedOpCount).toBeGreaterThanOrEqual(EDITOR_COUNT * 20);

      // 3. Wait for all 50 clients to receive every single operation
      await waitForCondition(
        () => clients.every((c) => c.ydoc.getMap<string>('opLog').size === expectedOpCount),
        30_000,
        100,
        `all ${EDITOR_COUNT} editors to converge on ${expectedOpCount} operations`,
      );

      // 4. Verify identical SHA-256 final state hash across all 50 clients AND both servers
      const referenceHash = hashDocumentState(clients[0]!.ydoc);
      for (const client of clients) {
        const clientHash = hashDocumentState(client.ydoc);
        expect(clientHash, `Editor ${client.index} hash mismatch`).toBe(referenceHash);
      }

      const serverADoc = bundleA.server.documents.get(roomName);
      const serverBDoc = bundleB.server.documents.get(roomName);
      expect(serverADoc).toBeDefined();
      expect(serverBDoc).toBeDefined();
      expect(hashDocumentState(serverADoc!)).toBe(referenceHash);
      expect(hashDocumentState(serverBDoc!)).toBe(referenceHash);

      // 5. Verify 0 lost operations across Y.Map, Y.Array, and exact Y.Text character conservation
      const finalMap = clients[0]!.ydoc.getMap<string>('opLog');
      const finalSeqSet = new Set(clients[0]!.ydoc.getArray<string>('opSequence').toArray());
      const finalText = clients[0]!.ydoc.getText('content').toString();
      const expectedChars = generatedOpKeys.reduce((sum, key) => sum + key.length + 2, 0);
      let lostOps = 0;
      for (const key of generatedOpKeys) {
        if (!finalMap.has(key) || !finalSeqSet.has(key)) {
          lostOps++;
        }
      }
      expect(lostOps, `Zero lost operations across ${EDITOR_COUNT} simultaneous editors`).toBe(0);
      expect(finalMap.size).toBe(expectedOpCount);
      expect(finalSeqSet.size).toBe(expectedOpCount);
      expect(finalText.length, 'Exact Y.Text character conservation across mid-doc edits').toBe(
        expectedChars,
      );
    } finally {
      for (const t of timers) clearInterval(t);
      for (const c of clients) {
        c.provider.destroy();
        c.websocket.destroy();
        c.ydoc.destroy();
      }
    }
  }, 120_000);
});
