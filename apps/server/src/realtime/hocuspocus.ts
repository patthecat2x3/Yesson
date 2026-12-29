import { Redis as HocuspocusRedisExtension } from '@hocuspocus/extension-redis';
import {
  Hocuspocus,
  type Extension,
  type onAuthenticatePayload,
  type onChangePayload,
  type onConnectPayload,
  type onLoadDocumentPayload,
  type onStoreDocumentPayload,
} from '@hocuspocus/server';
import {
  DatabaseRoomEventSchema,
  type DatabaseRoomEvent,
  type DatabaseRoomEventType,
  type EffectivePermissionLevel,
  type RealtimeRoomKind,
  createUuidV7,
  formatDatabaseRoomName,
  isUuidV7,
  parseRealtimeRoomName,
} from '@yesson/contracts';
import { Redis as IoRedis } from 'ioredis';
import type { Kysely } from 'kysely';
import * as Y from 'yjs';
import type { Database } from '../db/types.js';
import type { AuthAdapter } from '../modules/identity/auth-adapter.js';
import type { PermissionsService } from '../modules/permissions/service.js';
import {
  type SecurityPolicyService,
  evaluateSessionMfaRequirement,
} from '../modules/security/policy-service.js';
import type { RateLimitService } from '../modules/security/rate-limit-service.js';
import { type ParsedValkeyConnectionConfig, parseValkeyUrl } from '../valkey.js';
import { YjsPersistenceService, type YjsPersistenceOptions } from './yjs-persistence.js';

export { parseValkeyUrl, type ParsedValkeyConnectionConfig };

export const YESSON_PG_LOAD_ORIGIN = 'yesson-pg-load';
export const HOCUSPOCUS_REDIS_ORIGIN = '__hocuspocus__redis__origin__';

export interface RealtimeServerOptions extends YjsPersistenceOptions {
  db?: Kysely<Database>;
  persistence?: YjsPersistenceService;
  permissionsService?: PermissionsService;
  securityPolicyService?: SecurityPolicyService;
  authAdapter?: AuthAdapter;
  /**
   * When true, requires an authenticated session on every WebSocket room connection
   * (rejects anonymous connections and spoofable `actor:` tokens even on legacy-open
   * workspaces with zero members — BUG-002).
   */
  requireAuth?: boolean;
  /**
   * Permits `actor:<uuidv7>` tokens strictly in `NODE_ENV=test` non-strict test harnesses.
   * Defaults to `false` outside `NODE_ENV=test`.
   */
  allowActorSpoofing?: boolean;
  /**
   * Optional Valkey/Redis URL (`VALKEY_URL`). When provided, activates the
   * Hocuspocus Redis horizontal sync extension so edits and awareness
   * propagate seamlessly across multiple server replicas.
   */
  valkeyUrl?: string;
  /** Key/channel prefix for Valkey horizontal sync (default: `'yesson:hp'`). */
  valkeyPrefix?: string;
  /** Unique server replica identifier (defaults to a fresh UUIDv7). */
  identifier?: string;
  name?: string;
  debounce?: number;
  maxDebounce?: number;
  address?: string;
  port?: number;
  /** Optional unified RateLimitService enforcing `ws_upgrade` sliding-window limits. */
  rateLimitService?: RateLimitService;
  /**
   * Optional hook invoked right after `persistence.storeDocument` commits to PostgreSQL
   * (used to trigger `ProjectionsWorker.processPendingEvents` within <500ms per ADR-0003).
   */
  onAfterStoreDocument?: (workspaceId: string, blockId: string) => void | Promise<void>;
}

export interface HocuspocusRoomAuthContext {
  actorId: string | null;
  workspaceId: string;
  blockId: string;
  roomKind: RealtimeRoomKind;
  collectionId?: string;
  permissionLevel: EffectivePermissionLevel;
  readOnly: boolean;
}

export interface AuthenticateHocuspocusOptions {
  db?: Kysely<Database>;
  securityPolicyService?: SecurityPolicyService;
  requireAuth?: boolean;
  allowActorSpoofing?: boolean;
}

/**
 * Authenticates a Hocuspocus WebSocket room (`page:`, `sync:`, or `db:`) against
 * Yesson's inherited permission ACL engine (`permissions.can(...)`).
 *
 * - Rejects unauthorized actors (`can(..., 'read') === false`) before room join.
 * - Marks `can_view` / `can_comment` actors (`can(..., 'edit_content') === false`)
 *   as `connection.readOnly = true` so they receive live updates without being
 *   allowed to push Yjs mutations.
 * - Marks `db:` rooms `readOnly = true` for Yjs mutations (database updates flow
 *   through REST + server-side stateless room broadcasts).
 */
export async function authenticateHocuspocusRoom(
  permissionsService: PermissionsService,
  authAdapter: AuthAdapter | undefined,
  data: Pick<onAuthenticatePayload, 'documentName' | 'token' | 'requestHeaders' | 'connection'>,
  options: AuthenticateHocuspocusOptions = {},
): Promise<HocuspocusRoomAuthContext> {
  const { kind, workspaceId, resourceId } = parseRealtimeRoomName(data.documentName);

  let actorId: string | null = null;
  let sessionMfaVerifiedAt: string | null | undefined = undefined;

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
        sessionMfaVerifiedAt = session.session.mfa_verified_at ?? null;
      }
    }
  }

  // 2. Resolve from Hocuspocus token (`actor:<uuidv7>` strictly in test-only spoofing mode, or raw session cookie/token)
  const allowActorSpoofing =
    options.allowActorSpoofing ?? (process.env['NODE_ENV'] === 'test' && !options.requireAuth);
  if (
    !actorId &&
    typeof data.token === 'string' &&
    data.token.length > 0 &&
    data.token !== 'cookie-session'
  ) {
    if (data.token.startsWith('actor:')) {
      if (allowActorSpoofing && !options.requireAuth) {
        const candidate = data.token.slice('actor:'.length).trim();
        if (isUuidV7(candidate)) {
          actorId = candidate;
        }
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
        sessionMfaVerifiedAt = session.session.mfa_verified_at ?? null;
      }
    }
  }

  // Strict auth mode rejects unauthenticated WebSocket connections before ACL evaluation
  // so legacy-open workspaces (0 members) cannot be accessed or mutated anonymously.
  if (options.requireAuth && !actorId) {
    throw new Error('Unauthorized: authentication required');
  }

  // Enforce server-side MFA verification on authenticated WebSocket sessions (BUG-029)
  if (actorId && sessionMfaVerifiedAt === null) {
    const mfaCheck = options.securityPolicyService
      ? await options.securityPolicyService.evaluateUserMfaRequirement(actorId, workspaceId)
      : options.db
        ? await evaluateSessionMfaRequirement(options.db, actorId, {
            targetWorkspaceId: workspaceId,
          })
        : { mfaRequired: false, mfaEnrolled: false };
    if (mfaCheck.mfaRequired) {
      throw new Error(
        'Forbidden: mfa_required — multi-factor authentication verification is required for WebSocket access',
      );
    }
  }

  // 3. For `db:<workspaceId>:<collectionId>` rooms, resolve collection -> backing block_id
  let targetBlockId = resourceId;
  let collectionId: string | undefined;
  if (kind === 'db') {
    collectionId = resourceId;
    if (options.db) {
      const row = await options.db
        .selectFrom('collection')
        .select(['block_id'])
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', resourceId)
        .executeTakeFirst();
      if (!row) {
        throw new Error('Unauthorized: database room not found');
      }
      targetBlockId = row.block_id;
    }
  }

  // 4. Enforce read vs read-write permissions via `permissions.can(...)`
  const canRead = await permissionsService.can(workspaceId, targetBlockId, actorId, 'read');
  if (!canRead) {
    throw new Error('Unauthorized: access denied to document room');
  }

  const canEditContent = await permissionsService.can(
    workspaceId,
    targetBlockId,
    actorId,
    'edit_content',
  );
  const eff = await permissionsService.evaluate(workspaceId, targetBlockId, actorId);

  const readOnly = kind === 'db' ? true : !canEditContent;
  data.connection.readOnly = readOnly;

  return {
    actorId,
    workspaceId,
    blockId: targetBlockId,
    roomKind: kind,
    ...(collectionId !== undefined ? { collectionId } : {}),
    permissionLevel: eff.level,
    readOnly,
  };
}

/**
 * Hocuspocus WebSocket upgrade/connect rate-limiting extension (`P-M15-01`).
 * Rejects excessive WS connection upgrades per client IP using the unified
 * `RateLimitService` (`ws_upgrade` surface) before document loading.
 */
export function createWsUpgradeRateLimitExtension(rateLimitService: RateLimitService): Extension {
  return {
    extensionName: 'yesson-ws-rate-limit',

    async onConnect(data: onConnectPayload): Promise<void> {
      const remoteAddr = data.request?.socket?.remoteAddress?.trim() || '127.0.0.1';
      const decision = await rateLimitService.consume('ws_upgrade', `ip:${remoteAddr}`);
      if (!decision.allowed) {
        throw new Error(
          `Rate limit exceeded for WebSocket upgrades. Retry after ${decision.retryAfterSeconds} second(s).`,
        );
      }
    },
  };
}

/**
 * Hocuspocus ACL authentication extension (`P-M04-01` / `P-M04-02`).
 * Rejects unauthorized connections (`level === 'none'`) and marks `can_view` /
 * `can_comment` connections read-only so Yjs mutations cannot be pushed.
 */
export function createAclAuthExtension(
  permissionsService: PermissionsService,
  authAdapter?: AuthAdapter,
  db?: Kysely<Database>,
  options: {
    requireAuth?: boolean;
    allowActorSpoofing?: boolean;
    securityPolicyService?: SecurityPolicyService;
  } = {},
): Extension {
  return {
    extensionName: 'yesson-acl-auth',

    async onAuthenticate(data: onAuthenticatePayload): Promise<HocuspocusRoomAuthContext> {
      return authenticateHocuspocusRoom(permissionsService, authAdapter, data, {
        ...(db ? { db } : {}),
        ...(options.securityPolicyService
          ? { securityPolicyService: options.securityPolicyService }
          : {}),
        ...(options.requireAuth !== undefined ? { requireAuth: options.requireAuth } : {}),
        ...(options.allowActorSpoofing !== undefined
          ? { allowActorSpoofing: options.allowActorSpoofing }
          : {}),
      });
    },

    async onChange(data: onChangePayload): Promise<void> {
      const origin = data.transactionOrigin;
      if (origin === YESSON_PG_LOAD_ORIGIN || origin === HOCUSPOCUS_REDIS_ORIGIN) {
        return;
      }
      const ctx = data.context as Partial<HocuspocusRoomAuthContext> | undefined;
      if (ctx?.readOnly === true) {
        throw new Error('Forbidden: read-only connection cannot mutate document');
      }
    },
  };
}

/**
 * Hocuspocus persistence extension backed by PostgreSQL (`yjs_doc`, `yjs_update`,
 * `page_snapshot`, and `event_outbox`). Skips `db:` rooms and remote Redis-replicated
 * transactions (which were already persisted on the originating server).
 */
export function createPostgresPersistenceExtension(
  persistence: YjsPersistenceService,
  onAfterStoreDocument?: (workspaceId: string, blockId: string) => void | Promise<void>,
): Extension {
  // Per-document serializing coalescer: guarantees at most 1 in-flight `appendUpdate`
  // DB query per room even under 25+ concurrent editors while preserving immediate
  // crash-recovery durability when `onChange` resolves.
  const pendingByDoc = new Map<string, Uint8Array[]>();
  const activeFlushByDoc = new Map<string, Promise<void>>();

  const flushDoc = (docKey: string, workspaceId: string, blockId: string): Promise<void> => {
    const existing = activeFlushByDoc.get(docKey);
    if (existing) {
      return existing;
    }

    const runner = (async () => {
      try {
        while (true) {
          const batch = pendingByDoc.get(docKey);
          if (!batch || batch.length === 0) {
            pendingByDoc.delete(docKey);
            break;
          }
          pendingByDoc.delete(docKey);
          const merged = batch.length === 1 ? batch[0]! : Y.mergeUpdates(batch);
          await persistence.appendUpdate(workspaceId, blockId, merged);
        }
      } finally {
        activeFlushByDoc.delete(docKey);
      }
    })();

    activeFlushByDoc.set(docKey, runner);
    return runner;
  };

  return {
    extensionName: 'yesson-postgres-persistence',

    async onLoadDocument(data: onLoadDocumentPayload): Promise<void> {
      const parsed = parseRealtimeRoomName(data.documentName);
      if (parsed.kind === 'db') {
        return;
      }
      const state = await persistence.loadDocument(parsed.workspaceId, parsed.resourceId);
      if (state && state.byteLength > 0) {
        Y.applyUpdate(data.document, state, YESSON_PG_LOAD_ORIGIN);
      }
    },

    async onChange(data: onChangePayload): Promise<void> {
      if (
        data.transactionOrigin === YESSON_PG_LOAD_ORIGIN ||
        data.transactionOrigin === HOCUSPOCUS_REDIS_ORIGIN
      ) {
        return;
      }
      const parsed = parseRealtimeRoomName(data.documentName);
      if (parsed.kind === 'db') {
        return;
      }
      const docKey = `${parsed.workspaceId}:${parsed.resourceId}`;
      const queue = pendingByDoc.get(docKey);
      if (queue) {
        queue.push(data.update);
      } else {
        pendingByDoc.set(docKey, [data.update]);
      }
      await flushDoc(docKey, parsed.workspaceId, parsed.resourceId);
    },

    async onStoreDocument(data: onStoreDocumentPayload): Promise<void> {
      const parsed = parseRealtimeRoomName(data.documentName);
      if (parsed.kind === 'db') {
        return;
      }
      const docKey = `${parsed.workspaceId}:${parsed.resourceId}`;
      const inflight = activeFlushByDoc.get(docKey);
      if (inflight) {
        await inflight.catch(() => {});
      }
      const fullState = Y.encodeStateAsUpdate(data.document);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          await persistence.storeDocument(parsed.workspaceId, parsed.resourceId, fullState);
          break;
        } catch (err: unknown) {
          const code =
            typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined;
          // Ignore stale debounced writes if the backing block/workspace was permanently deleted
          if (code === '23503') {
            return;
          }
          // Retry once on transient Postgres deadlock (40P01); ignore if workspace is being torn down
          if (code === '40P01') {
            if (attempt === 0) {
              await new Promise((r) => setTimeout(r, 50));
              continue;
            }
            return;
          }
          throw err;
        }
      }
      if (onAfterStoreDocument) {
        await onAfterStoreDocument(parsed.workspaceId, parsed.resourceId);
      }
    },
  };
}

/**
 * Creates the `@hocuspocus/extension-redis` horizontal scaling extension wired
 * to Valkey (`VALKEY_URL`).
 */
export function createValkeyRedisExtension(
  valkeyUrl: string,
  options: { prefix?: string; identifier?: string } = {},
): HocuspocusRedisExtension {
  const conn = parseValkeyUrl(valkeyUrl);
  return new HocuspocusRedisExtension({
    host: conn.host,
    port: conn.port,
    options: conn.options,
    prefix: options.prefix ?? 'yesson:hp',
    identifier: options.identifier ?? createUuidV7(),
  });
}

interface ValkeyDatabaseEventEnvelope {
  originId: string;
  event: DatabaseRoomEvent;
}

export interface RealtimeDatabaseBroadcasterOptions {
  valkeyUrl?: string;
  valkeyPrefix?: string;
  originId?: string;
}

/**
 * Broadcasts database property/view/row change events to connected WebSocket
 * viewers in room `db:<workspaceId>:<collectionId>`.
 *
 * - Single-node mode: delivers directly to local Hocuspocus room connections.
 * - Multi-node mode (`valkeyUrl` configured): also publishes on Valkey Pub/Sub
 *   so viewers connected to any other server replica receive live updates even
 *   when the mutating replica has zero local WebSocket viewers for that room.
 */
export class RealtimeDatabaseBroadcaster {
  private readonly originId: string;
  private readonly channel: string;
  private pub: IoRedis | null = null;
  private sub: IoRedis | null = null;
  private started = false;

  constructor(
    private readonly hocuspocus: Hocuspocus | null,
    private readonly options: RealtimeDatabaseBroadcasterOptions = {},
  ) {
    this.originId = options.originId ?? createUuidV7();
    const prefix = options.valkeyPrefix ?? 'yesson:hp';
    this.channel = `${prefix}:db-events`;
  }

  get valkeyEnabled(): boolean {
    return Boolean(this.options.valkeyUrl);
  }

  async start(): Promise<void> {
    if (this.started || !this.options.valkeyUrl) {
      return;
    }
    this.started = true;
    const conn = parseValkeyUrl(this.options.valkeyUrl);
    this.pub = new IoRedis({
      host: conn.host,
      port: conn.port,
      ...conn.options,
      lazyConnect: false,
      maxRetriesPerRequest: 3,
    });
    this.sub = new IoRedis({
      host: conn.host,
      port: conn.port,
      ...conn.options,
      lazyConnect: false,
      maxRetriesPerRequest: 3,
    });

    this.sub.on('message', (channel, raw) => {
      if (channel !== this.channel) {
        return;
      }
      try {
        const envelope = JSON.parse(raw) as ValkeyDatabaseEventEnvelope;
        if (!envelope || envelope.originId === this.originId) {
          return;
        }
        const validated = DatabaseRoomEventSchema.parse(envelope.event);
        this.deliverLocally(validated);
      } catch {
        // Ignore malformed pub/sub payloads
      }
    });

    await this.sub.subscribe(this.channel);
  }

  private deliverLocally(event: DatabaseRoomEvent): void {
    if (!this.hocuspocus) {
      return;
    }
    const roomName = formatDatabaseRoomName(event.workspace_id, event.collection_id);
    const doc = this.hocuspocus.documents.get(roomName);
    if (!doc) {
      return;
    }
    const serialized = JSON.stringify(event);
    for (const connection of doc.getConnections()) {
      connection.sendStateless(serialized);
    }
  }

  async emit(input: {
    type: DatabaseRoomEventType;
    workspaceId: string;
    collectionId: string;
    actorId?: string | null;
    resourceId?: string;
    payload?: Record<string, unknown>;
  }): Promise<DatabaseRoomEvent> {
    const event = DatabaseRoomEventSchema.parse({
      kind: 'yesson.database.event',
      type: input.type,
      workspace_id: input.workspaceId,
      collection_id: input.collectionId,
      actor_id: input.actorId ?? null,
      ...(input.resourceId ? { resource_id: input.resourceId } : {}),
      timestamp: new Date().toISOString(),
      ...(input.payload ? { payload: input.payload } : {}),
    });

    this.deliverLocally(event);

    if (this.pub) {
      const envelope: ValkeyDatabaseEventEnvelope = {
        originId: this.originId,
        event,
      };
      await this.pub.publish(this.channel, JSON.stringify(envelope));
    }

    return event;
  }

  async close(): Promise<void> {
    if (this.sub) {
      try {
        await this.sub.unsubscribe(this.channel);
      } catch {
        // ignore
      }
      this.sub.disconnect(false);
      this.sub = null;
    }
    if (this.pub) {
      this.pub.disconnect(false);
      this.pub = null;
    }
    this.started = false;
  }
}

export function createRealtimeServer(options: RealtimeServerOptions = {}): Hocuspocus {
  const persistence =
    options.persistence ??
    (options.db ? new YjsPersistenceService(options.db, options) : undefined);

  const extensions: Extension[] = [];
  if (options.rateLimitService) {
    extensions.push(createWsUpgradeRateLimitExtension(options.rateLimitService));
  }
  if (options.permissionsService) {
    extensions.push(
      createAclAuthExtension(options.permissionsService, options.authAdapter, options.db, {
        ...(options.securityPolicyService
          ? { securityPolicyService: options.securityPolicyService }
          : {}),
        ...(options.requireAuth !== undefined ? { requireAuth: options.requireAuth } : {}),
        ...(options.allowActorSpoofing !== undefined
          ? { allowActorSpoofing: options.allowActorSpoofing }
          : {}),
      }),
    );
  }
  if (options.valkeyUrl && options.valkeyUrl.trim().length > 0) {
    extensions.push(
      createValkeyRedisExtension(options.valkeyUrl, {
        ...(options.valkeyPrefix ? { prefix: options.valkeyPrefix } : {}),
        ...(options.identifier ? { identifier: options.identifier } : {}),
      }),
    );
  }
  if (persistence) {
    extensions.push(createPostgresPersistenceExtension(persistence, options.onAfterStoreDocument));
  }

  return new Hocuspocus({
    name: options.name ?? 'yesson-hocuspocus',
    quiet: true,
    debounce: options.debounce ?? 2_000,
    maxDebounce: options.maxDebounce ?? 10_000,
    ...(options.address !== undefined ? { address: options.address } : {}),
    ...(options.port !== undefined ? { port: options.port } : {}),
    extensions,
  });
}

export interface RealtimeBundle {
  server: Hocuspocus;
  broadcaster: RealtimeDatabaseBroadcaster;
  valkeyEnabled: boolean;
  close: () => Promise<void>;
}

/**
 * Convenience helper creating both a configured Hocuspocus server (with ACL,
 * Postgres persistence, and optional Valkey Redis extension) and its paired
 * `RealtimeDatabaseBroadcaster`.
 */
export function createRealtimeBundle(options: RealtimeServerOptions = {}): RealtimeBundle {
  const server = createRealtimeServer(options);
  const broadcaster = new RealtimeDatabaseBroadcaster(server, {
    ...(options.valkeyUrl ? { valkeyUrl: options.valkeyUrl } : {}),
    ...(options.valkeyPrefix ? { valkeyPrefix: options.valkeyPrefix } : {}),
    ...(options.identifier ? { originId: options.identifier } : {}),
  });

  return {
    server,
    broadcaster,
    valkeyEnabled: Boolean(options.valkeyUrl && options.valkeyUrl.trim().length > 0),
    async close() {
      await broadcaster.close();
      await server.destroy();
    },
  };
}
