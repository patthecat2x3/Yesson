import {
  Server as HocuspocusServer,
  type Extension,
  type Hocuspocus,
  type onAuthenticatePayload,
  type onChangePayload,
  type onLoadDocumentPayload,
  type onStoreDocumentPayload,
} from '@hocuspocus/server';
import { type EffectivePermissionLevel, isUuidV7 } from '@yesson/contracts';
import type { Kysely } from 'kysely';
import * as Y from 'yjs';
import type { Database } from '../db/types.js';
import type { AuthAdapter } from '../modules/identity/auth-adapter.js';
import type { PermissionsService } from '../modules/permissions/service.js';
import {
  YjsPersistenceService,
  type YjsPersistenceOptions,
  parseYjsDocumentName,
} from './yjs-persistence.js';

export const YESSON_PG_LOAD_ORIGIN = 'yesson-pg-load';

export interface RealtimeServerOptions extends YjsPersistenceOptions {
  db?: Kysely<Database>;
  persistence?: YjsPersistenceService;
  permissionsService?: PermissionsService;
  authAdapter?: AuthAdapter;
  debounce?: number;
  maxDebounce?: number;
  port?: number;
}

export interface HocuspocusRoomAuthContext {
  actorId: string | null;
  workspaceId: string;
  blockId: string;
  permissionLevel: EffectivePermissionLevel;
  readOnly: boolean;
}

export async function authenticateHocuspocusRoom(
  permissionsService: PermissionsService,
  authAdapter: AuthAdapter | undefined,
  data: Pick<onAuthenticatePayload, 'documentName' | 'token' | 'requestHeaders' | 'connection'>,
): Promise<HocuspocusRoomAuthContext> {
  const { workspaceId, blockId } = parseYjsDocumentName(data.documentName);

  let actorId: string | null = null;

  // 1. Resolve session from Cookie / Authorization header via AuthAdapter
  if (authAdapter && data.requestHeaders) {
    const headers = new Headers();
    const cookie = data.requestHeaders['cookie'];
    const authz = data.requestHeaders['authorization'];
    if (typeof cookie === 'string' && cookie.length > 0) {
      headers.set('cookie', cookie);
    }
    if (typeof authz === 'string' && authz.length > 0) {
      headers.set('authorization', authz);
    }
    if (headers.has('cookie') || headers.has('authorization')) {
      const session = await authAdapter.getSession(headers);
      if (session) {
        actorId = session.user.id;
      }
    }
  }

  // 2. Resolve from Hocuspocus token (`actor:<uuidv7>` or raw session cookie/token)
  if (!actorId && typeof data.token === 'string' && data.token.length > 0) {
    if (data.token.startsWith('actor:')) {
      const candidate = data.token.slice('actor:'.length).trim();
      if (isUuidV7(candidate)) {
        actorId = candidate;
      }
    } else if (authAdapter) {
      const headers = new Headers();
      if (data.token.includes('=')) {
        headers.set('cookie', data.token);
      } else {
        headers.set('authorization', `Bearer ${data.token}`);
      }
      const session = await authAdapter.getSession(headers);
      if (session) {
        actorId = session.user.id;
      }
    }
  }

  const eff = await permissionsService.evaluate(workspaceId, blockId, actorId);
  if (eff.level === 'none') {
    throw new Error('Unauthorized: access denied to document room');
  }

  const readOnly = !eff.capabilities.can_edit_content;
  data.connection.readOnly = readOnly;

  return {
    actorId,
    workspaceId,
    blockId,
    permissionLevel: eff.level,
    readOnly,
  };
}

/**
 * Hocuspocus ACL authentication extension (`P-M04-01`).
 * Rejects unauthorized connections (`level === 'none'`) and marks `can_view` /
 * `can_comment` connections read-only so Yjs mutations cannot be pushed.
 */
export function createAclAuthExtension(
  permissionsService: PermissionsService,
  authAdapter?: AuthAdapter,
): Extension {
  return {
    extensionName: 'yesson-acl-auth',

    async onAuthenticate(data: onAuthenticatePayload): Promise<HocuspocusRoomAuthContext> {
      return authenticateHocuspocusRoom(permissionsService, authAdapter, data);
    },
  };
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
  if (options.permissionsService) {
    extensions.push(createAclAuthExtension(options.permissionsService, options.authAdapter));
  }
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
