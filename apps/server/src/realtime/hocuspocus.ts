import {
  Server as HocuspocusServer,
  type Extension,
  type Hocuspocus,
  type onChangePayload,
  type onLoadDocumentPayload,
  type onStoreDocumentPayload,
} from '@hocuspocus/server';
import type { Kysely } from 'kysely';
import * as Y from 'yjs';
import type { Database } from '../db/types.js';
import {
  YjsPersistenceService,
  type YjsPersistenceOptions,
  parseYjsDocumentName,
} from './yjs-persistence.js';

export const YESSON_PG_LOAD_ORIGIN = 'yesson-pg-load';

export interface RealtimeServerOptions extends YjsPersistenceOptions {
  db?: Kysely<Database>;
  persistence?: YjsPersistenceService;
  debounce?: number;
  maxDebounce?: number;
  port?: number;
}

/**
 * Hocuspocus persistence extension backed by PostgreSQL (`yjs_doc`, `yjs_update`,
 * `page_snapshot`, and `event_outbox`).
 */
export function createPostgresPersistenceExtension(
  persistence: YjsPersistenceService,
): Extension {
  return {
    extensionName: 'yesson-postgres-persistence',

    async onLoadDocument(data: onLoadDocumentPayload): Promise<void> {
      const { workspaceId, blockId } = parseYjsDocumentName(data.documentName);
      const state = await persistence.loadDocument(workspaceId, blockId);
      if (state && state.byteLength > 0) {
        Y.applyUpdate(data.document, state, YESSON_PG_LOAD_ORIGIN);
      }
    },

    async onChange(data: onChangePayload): Promise<void> {
      if (data.transactionOrigin === YESSON_PG_LOAD_ORIGIN) {
        return;
      }
      const { workspaceId, blockId } = parseYjsDocumentName(data.documentName);
      await persistence.appendUpdate(workspaceId, blockId, data.update);
    },

    async onStoreDocument(data: onStoreDocumentPayload): Promise<void> {
      const { workspaceId, blockId } = parseYjsDocumentName(data.documentName);
      const fullState = Y.encodeStateAsUpdate(data.document);
      await persistence.storeDocument(workspaceId, blockId, fullState);
    },
  };
}

export function createRealtimeServer(options: RealtimeServerOptions = {}): Hocuspocus {
  const persistence =
    options.persistence ?? (options.db ? new YjsPersistenceService(options.db, options) : undefined);

  const extensions: Extension[] = [];
  if (persistence) {
    extensions.push(createPostgresPersistenceExtension(persistence));
  }

  return HocuspocusServer.configure({
    name: 'yesson-hocuspocus',
    quiet: true,
    debounce: options.debounce ?? 2_000,
    maxDebounce: options.maxDebounce ?? 10_000,
    ...(options.port !== undefined ? { port: options.port } : {}),
    extensions,
  });
}
