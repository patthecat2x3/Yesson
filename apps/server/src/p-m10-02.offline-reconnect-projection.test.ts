import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { createUuidV7, formatPageRoomName } from '@yesson/contracts';
import type { Kysely } from 'kysely';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { IdentityService } from './modules/identity/service.js';
import { PermissionsService } from './modules/permissions/service.js';
import { ProjectionsWorker } from './modules/projections/worker.js';
import { createRealtimeBundle, type RealtimeBundle } from './realtime/hocuspocus.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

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

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 10_000,
  label = 'condition',
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
}

describe('P-M10-02: Offline Reconnect CRDT Merge & Automatic Postgres Projection Flush', () => {
  let db: Kysely<Database>;
  let bundle: RealtimeBundle;
  let port: number;
  let workspaceId: string;
  let pageId: string;

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    const identityService = new IdentityService(db);
    const permissionsService = new PermissionsService(db, identityService);
    const projectionsWorker = new ProjectionsWorker(db);

    port = await getFreePort();
    bundle = createRealtimeBundle({
      name: 'yesson-offline-merge-test',
      db,
      permissionsService,
      port,
      debounce: 200,
      maxDebounce: 800,
      onAfterStoreDocument: async (wsId) => {
        await projectionsWorker.processPendingEvents(wsId);
      },
    });
    await bundle.server.listen();

    workspaceId = createUuidV7();
    pageId = createUuidV7();
    await db
      .insertInto('workspace')
      .values({
        id: workspaceId,
        slug: `offline-proj-${workspaceId.slice(-8)}`,
        name: 'Offline Projection Test',
      })
      .execute();

    await db
      .insertInto('block')
      .values({
        id: pageId,
        workspace_id: workspaceId,
        type: 'page',
        title: 'Offline Reconnect Doc',
        sort_key: 'a0',
      })
      .execute();
  });

  afterAll(async () => {
    if (bundle) {
      await bundle.close();
      await new Promise((r) => setTimeout(r, 250));
    }
    if (db) {
      await db
        .deleteFrom('workspace')
        .where('id', '=', workspaceId)
        .execute()
        .catch(() => {});
      await db.destroy();
    }
  });

  it('merges offline edits from two disconnected clients and projects converged text to Postgres block_projection', async () => {
    const roomName = formatPageRoomName(workspaceId, pageId);
    const wsUrl = `ws://127.0.0.1:${port}`;

    const docA = new Y.Doc();
    const docB = new Y.Doc();
    let syncedA = false;
    let syncedB = false;

    const wsA = new HocuspocusProviderWebsocket({
      url: wsUrl,
      WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
    });
    const wsB = new HocuspocusProviderWebsocket({
      url: wsUrl,
      WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
    });

    const providerA = new HocuspocusProvider({
      websocketProvider: wsA,
      name: roomName,
      document: docA,
      token: 'cookie-session',
      onSynced({ state }) {
        if (state) syncedA = true;
      },
    });
    const providerB = new HocuspocusProvider({
      websocketProvider: wsB,
      name: roomName,
      document: docB,
      token: 'cookie-session',
      onSynced({ state }) {
        if (state) syncedB = true;
      },
    });

    try {
      await waitFor(() => syncedA && syncedB, 8_000, 'initial sync');

      // Baseline edit synced live
      const basePara = new Y.XmlElement('paragraph');
      basePara.setAttribute('blockId', createUuidV7());
      basePara.insert(0, [new Y.XmlText('Shared baseline')]);
      docA.getXmlFragment('prosemirror').insert(0, [basePara]);

      await waitFor(
        () => docB.getXmlFragment('prosemirror').toString().includes('Shared baseline'),
        8_000,
        'baseline propagation',
      );

      // Disconnect both clients (simulating offline state)
      syncedA = false;
      syncedB = false;
      providerA.disconnect();
      providerB.disconnect();
      await new Promise((r) => setTimeout(r, 150));

      // Concurrent offline edits on each isolated Y.Doc
      const paraA = new Y.XmlElement('paragraph');
      paraA.setAttribute('blockId', createUuidV7());
      paraA.insert(0, [new Y.XmlText('Offline change A')]);
      docA.getXmlFragment('prosemirror').insert(1, [paraA]);

      const paraB = new Y.XmlElement('paragraph');
      paraB.setAttribute('blockId', createUuidV7());
      paraB.insert(0, [new Y.XmlText('Offline change B')]);
      docB.getXmlFragment('prosemirror').insert(1, [paraB]);

      // Reconnect both clients
      void providerA.connect();
      void providerB.connect();

      await waitFor(
        () => {
          const sA = docA.getXmlFragment('prosemirror').toString();
          const sB = docB.getXmlFragment('prosemirror').toString();
          return (
            sA === sB &&
            sA.includes('Shared baseline') &&
            sA.includes('Offline change A') &&
            sA.includes('Offline change B')
          );
        },
        10_000,
        'conflict-free Yjs convergence on reconnect',
      );

      // Verify automatic Postgres projection flush via `onAfterStoreDocument`
      let projectedText = '';
      await waitFor(
        async () => {
          const rows = await db
            .selectFrom('block_projection')
            .select(['plain_text'])
            .where('workspace_id', '=', workspaceId)
            .where('page_block_id', '=', pageId)
            .execute();
          projectedText = rows.map((r) => r.plain_text).join('\n');
          return (
            projectedText.includes('Shared baseline') &&
            projectedText.includes('Offline change A') &&
            projectedText.includes('Offline change B')
          );
        },
        10_000,
        'Postgres block_projection update after reconnect',
      );

      expect(projectedText).toContain('Shared baseline');
      expect(projectedText).toContain('Offline change A');
      expect(projectedText).toContain('Offline change B');
    } finally {
      providerA.destroy();
      providerB.destroy();
      wsA.destroy();
      wsB.destroy();
      docA.destroy();
      docB.destroy();
      await new Promise((r) => setTimeout(r, 350));
    }
  });
});
