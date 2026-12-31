import { Redis as HocuspocusRedisExtension } from '@hocuspocus/extension-redis';
import {
  Hocuspocus,
  type Extension,
  type beforeHandleMessagePayload,
  type onAuthenticatePayload,
  type onChangePayload,
  type onConnectPayload,
  type onDisconnectPayload,
  type onLoadDocumentPayload,
  type onStoreDocumentPayload,
  type onUpgradePayload,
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
  levelSatisfiesAction,
  parseRealtimeRoomName,
} from '@yesson/contracts';
import type { IncomingMessage } from 'node:http';
import { Redis as IoRedis } from 'ioredis';
import type { Kysely } from 'kysely';
import * as Y from 'yjs';
import type { Database } from '../db/types.js';
import { HttpError } from '../modules/blocks/errors.js';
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
export const DEFAULT_WS_MAX_PAYLOAD_BYTES = 4 * 1024 * 1024; // 4 MiB (BUG-039)
export const DEFAULT_WS_MAX_MESSAGES_PER_WINDOW = 2_000;
export const DEFAULT_WS_MESSAGE_WINDOW_MS = 10_000;
export const DEFAULT_WS_MAX_TOTAL_ROOMS = 5_000;
export const DEFAULT_WS_MAX_ROOMS_PER_USER = 100;

export type WsTrustProxyOption = boolean | number | string | string[];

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
  /** Allowed browser `Origin` headers (matches `CORS_ALLOWED_ORIGINS`). */
  allowedOrigins?: readonly string[];
  /** Matches `TRUST_PROXY` configuration so client IP resolution never blindly trusts `X-Forwarded-For`. */
  trustProxy?: WsTrustProxyOption;
  /** Maximum WebSocket frame/payload size in bytes (default: 4 MiB). */
  maxPayloadBytes?: number;
  /** Per-connection WebSocket message rate limit configuration. */
  messageRateLimit?: { maxMessages?: number; windowMs?: number };
  /** Maximum total active document rooms on this replica (default: 5000). */
  maxTotalRooms?: number;
  /** Maximum concurrent room connections per authenticated user (default: 100). */
  maxRoomsPerUser?: number;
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
  isLocked: boolean;
}

export interface AuthenticateHocuspocusOptions {
  db?: Kysely<Database>;
  securityPolicyService?: SecurityPolicyService;
  requireAuth?: boolean;
  allowActorSpoofing?: boolean;
}

function normalizeWsOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed === '*') {
    return null;
  }
  const lower = trimmed.toLowerCase();
  if (
    lower === 'tauri://localhost' ||
    lower === 'http://tauri.localhost' ||
    lower === 'https://tauri.localhost'
  ) {
    return lower;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== 'http:' &&
      parsed.protocol !== 'https:' &&
      parsed.protocol !== 'tauri:'
    ) {
      return null;
    }
    return parsed.protocol === 'tauri:'
      ? `tauri://${parsed.host.toLowerCase()}`
      : parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Validates the WebSocket `Origin` header against the configured CORS allowlist (BUG-039).
 * Non-browser clients omitting `Origin` are permitted; browser requests with an `Origin`
 * must match an entry in `allowedOrigins` when configured.
 */
export function validateWsOrigin(
  originHeader: string | string[] | undefined,
  allowedOrigins: readonly string[] | undefined,
): { allowed: boolean; reason?: string } {
  if (!allowedOrigins || allowedOrigins.length === 0) {
    return { allowed: true };
  }
  const rawOrigin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  if (!rawOrigin || rawOrigin.trim().length === 0) {
    return { allowed: true };
  }
  const normalized = normalizeWsOrigin(rawOrigin);
  if (!normalized) {
    return { allowed: false, reason: `Forbidden WebSocket Origin: ${rawOrigin}` };
  }
  const allowedSet = new Set(
    allowedOrigins.map((o) => normalizeWsOrigin(o)).filter((o): o is string => Boolean(o)),
  );
  if (!allowedSet.has(normalized)) {
    return { allowed: false, reason: `Forbidden WebSocket Origin: ${rawOrigin}` };
  }
  return { allowed: true };
}

/**
 * Resolves the client IP for WebSocket connections respecting `TRUST_PROXY` (BUG-039).
 * When `trustProxy` is disabled/falsy, `X-Forwarded-For` is ignored to prevent spoofing.
 */
export function resolveWsClientIp(
  request: Partial<Pick<IncomingMessage, 'headers' | 'socket'>> | undefined,
  trustProxy: WsTrustProxyOption = false,
): string {
  const remoteAddr = request?.socket?.remoteAddress?.trim() || '127.0.0.1';
  if (!trustProxy) {
    return remoteAddr;
  }
  const rawXff = request?.headers?.['x-forwarded-for'];
  const xffStr = Array.isArray(rawXff) ? rawXff.join(',') : rawXff;
  if (!xffStr || xffStr.trim().length === 0) {
    return remoteAddr;
  }
  const parts = xffStr
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length === 0) {
    return remoteAddr;
  }
  if (typeof trustProxy === 'number' && trustProxy > 0) {
    const idx = Math.max(0, parts.length - trustProxy);
    return parts[idx] ?? remoteAddr;
  }
  return parts[0] ?? remoteAddr;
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
      const trimmedToken = data.token.trim();
      const hasBearerPrefix = trimmedToken.toLowerCase().startsWith('bearer ');
      const rawCredential = hasBearerPrefix ? trimmedToken.slice(7).trim() : trimmedToken;
      const looksLikeSessionCookie =
        !hasBearerPrefix &&
        /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(rawCredential);
      const headers = new Headers();
      if (looksLikeSessionCookie) {
        headers.set('cookie', rawCredential);
      } else if (rawCredential.length > 0) {
        headers.set('authorization', `Bearer ${rawCredential}`);
      }
      if (headers.has('cookie') || headers.has('authorization')) {
        const session = await authAdapter.getSession(headers);
        if (session) {
          actorId = session.user.id;
          sessionMfaVerifiedAt = session.session.mfa_verified_at ?? null;
        }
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

  // 4. Enforce read vs read-write permissions in ONE evaluate() CTE call (BUG-039)
  const eff = await permissionsService.evaluate(workspaceId, targetBlockId, actorId);
  if (!levelSatisfiesAction(eff.level, 'read')) {
    throw new Error('Unauthorized: access denied to document room');
  }

  const canEditContent = levelSatisfiesAction(eff.level, 'edit_content');

  // 5. Enforce block.is_locked at room authentication so locked pages are always read-only (BUG-039)
  let isLocked = false;
  if (options.db) {
    const blockLock = await options.db
      .selectFrom('block')
      .select(['is_locked'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', targetBlockId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    if (blockLock?.is_locked) {
      isLocked = true;
    }
  }

  const readOnly = kind === 'db' ? true : !canEditContent || isLocked;
  data.connection.readOnly = readOnly;

  return {
    actorId,
    workspaceId,
    blockId: targetBlockId,
    roomKind: kind,
    ...(collectionId !== undefined ? { collectionId } : {}),
    permissionLevel: eff.level,
    readOnly,
    isLocked,
  };
}

export interface WsSecurityExtensionOptions {
  rateLimitService?: RateLimitService;
  allowedOrigins?: readonly string[];
  trustProxy?: WsTrustProxyOption;
  maxPayloadBytes?: number;
  messageRateLimit?: { maxMessages?: number; windowMs?: number };
  maxTotalRooms?: number;
}

/**
 * Hocuspocus WebSocket security & DoS protection extension (`P-M15-01`, `BUG-039`):
 * - Enforces `Origin` allowlist check on upgrade & connect.
 * - Uses `TRUST_PROXY`-aware IP resolution for `ws_upgrade` rate limits.
 * - Enforces server-wide active room cap (`maxTotalRooms`).
 * - Enforces per-message payload size cap (`maxPayloadBytes`) & sliding-window message rate limit.
 */
export function createWsUpgradeRateLimitExtension(
  rateLimitServiceOrOptions: RateLimitService | WsSecurityExtensionOptions,
): Extension {
  const opts: WsSecurityExtensionOptions =
    'consume' in rateLimitServiceOrOptions
      ? { rateLimitService: rateLimitServiceOrOptions }
      : rateLimitServiceOrOptions;

  const maxPayloadBytes = opts.maxPayloadBytes ?? DEFAULT_WS_MAX_PAYLOAD_BYTES;
  const maxMessages = opts.messageRateLimit?.maxMessages ?? DEFAULT_WS_MAX_MESSAGES_PER_WINDOW;
  const messageWindowMs = opts.messageRateLimit?.windowMs ?? DEFAULT_WS_MESSAGE_WINDOW_MS;
  const maxTotalRooms = opts.maxTotalRooms ?? DEFAULT_WS_MAX_TOTAL_ROOMS;
  const msgBuckets = new Map<string, number[]>();

  return {
    extensionName: 'yesson-ws-rate-limit',

    async onUpgrade(data: onUpgradePayload): Promise<void> {
      const originCheck = validateWsOrigin(data.request?.headers?.['origin'], opts.allowedOrigins);
      if (!originCheck.allowed) {
        throw new Error(originCheck.reason ?? 'Forbidden WebSocket Origin');
      }
    },

    async onConnect(data: onConnectPayload): Promise<void> {
      const originCheck = validateWsOrigin(
        data.requestHeaders?.['origin'] ?? data.request?.headers?.['origin'],
        opts.allowedOrigins,
      );
      if (!originCheck.allowed) {
        throw new Error(originCheck.reason ?? 'Forbidden WebSocket Origin');
      }

      if (
        data.instance &&
        !data.instance.documents.has(data.documentName) &&
        data.instance.documents.size >= maxTotalRooms
      ) {
        throw new Error(`Room capacity exceeded (${maxTotalRooms} active rooms)`);
      }

      if (opts.rateLimitService) {
        const clientIp = resolveWsClientIp(data.request, opts.trustProxy ?? false);
        const decision = await opts.rateLimitService.consume('ws_upgrade', `ip:${clientIp}`);
        if (!decision.allowed) {
          throw new Error(
            `Rate limit exceeded for WebSocket upgrades. Retry after ${decision.retryAfterSeconds} second(s).`,
          );
        }
      }
    },

    async beforeHandleMessage(data: beforeHandleMessagePayload): Promise<void> {
      if (data.update && data.update.byteLength > maxPayloadBytes) {
        throw new Error(
          `WebSocket message size ${data.update.byteLength} exceeds maxPayloadBytes (${maxPayloadBytes})`,
        );
      }
      const now = Date.now();
      const cutoff = now - messageWindowMs;
      const existing = msgBuckets.get(data.socketId);
      const recent = existing ? existing.filter((ts) => ts > cutoff) : [];
      if (recent.length >= maxMessages) {
        msgBuckets.set(data.socketId, recent);
        throw new Error('Rate limit exceeded for WebSocket messages on this connection');
      }
      recent.push(now);
      msgBuckets.set(data.socketId, recent);
    },

    async onDisconnect(data: onDisconnectPayload): Promise<void> {
      msgBuckets.delete(data.socketId);
    },
  };
}

/**
 * Hocuspocus ACL authentication extension (`P-M04-01` / `P-M04-02` / `BUG-039`).
 * Rejects unauthorized connections (`level === 'none'`), marks `can_view` /
 * `can_comment` / locked pages read-only, enforces per-user active room caps,
 * and rejects read-only or locked-page mutations before Redis broadcast.
 */
export function createAclAuthExtension(
  permissionsService: PermissionsService,
  authAdapter?: AuthAdapter,
  db?: Kysely<Database>,
  options: {
    requireAuth?: boolean;
    allowActorSpoofing?: boolean;
    securityPolicyService?: SecurityPolicyService;
    maxRoomsPerUser?: number;
  } = {},
): Extension {
  const maxRoomsPerUser = options.maxRoomsPerUser ?? DEFAULT_WS_MAX_ROOMS_PER_USER;
  const userSockets = new Map<string, Set<string>>();
  const socketToUser = new Map<string, string>();

  return {
    extensionName: 'yesson-acl-auth',

    async onAuthenticate(data: onAuthenticatePayload): Promise<HocuspocusRoomAuthContext> {
      const ctx = await authenticateHocuspocusRoom(permissionsService, authAdapter, data, {
        ...(db ? { db } : {}),
        ...(options.securityPolicyService
          ? { securityPolicyService: options.securityPolicyService }
          : {}),
        ...(options.requireAuth !== undefined ? { requireAuth: options.requireAuth } : {}),
        ...(options.allowActorSpoofing !== undefined
          ? { allowActorSpoofing: options.allowActorSpoofing }
          : {}),
      });

      if (ctx.actorId) {
        let sockets = userSockets.get(ctx.actorId);
        if (!sockets) {
          sockets = new Set<string>();
          userSockets.set(ctx.actorId, sockets);
        }
        if (!sockets.has(data.socketId) && sockets.size >= maxRoomsPerUser) {
          throw new Error(`Concurrent WebSocket room cap exceeded (${maxRoomsPerUser} rooms)`);
        }
        sockets.add(data.socketId);
        socketToUser.set(data.socketId, ctx.actorId);
      }

      return ctx;
    },

    async onChange(data: onChangePayload): Promise<void> {
      const origin = data.transactionOrigin;
      if (origin === YESSON_PG_LOAD_ORIGIN || origin === HOCUSPOCUS_REDIS_ORIGIN) {
        return;
      }
      const ctx = data.context as Partial<HocuspocusRoomAuthContext> | undefined;
      if (ctx?.readOnly === true || ctx?.isLocked === true) {
        throw new Error('Forbidden: read-only or locked connection cannot mutate document');
      }
    },

    async onDisconnect(data: onDisconnectPayload): Promise<void> {
      const userId = socketToUser.get(data.socketId);
      if (userId) {
        socketToUser.delete(data.socketId);
        const sockets = userSockets.get(userId);
        if (sockets) {
          sockets.delete(data.socketId);
          if (sockets.size === 0) {
            userSockets.delete(userId);
          }
        }
      }
    },
  };
}

/**
 * Hocuspocus persistence extension backed by PostgreSQL (`yjs_doc`, `yjs_update`,
 * `page_snapshot`, and `event_outbox`). Skips `db:` rooms and remote Redis-replicated
 * transactions (which were already persisted on the originating server).
 *
 * Registered BEFORE Valkey Redis broadcast so locked-page rejections fail before replication (BUG-039).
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
  // Track last authenticated writer per document so debounced `onStoreDocument` records accurate `actor_id` (BUG-039)
  const lastWriterActorByDoc = new Map<string, string | null>();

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
      const ctx = data.context as Partial<HocuspocusRoomAuthContext> | undefined;
      if (ctx?.actorId) {
        lastWriterActorByDoc.set(docKey, ctx.actorId);
      }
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
      const ctx = data.context as Partial<HocuspocusRoomAuthContext> | undefined;
      const actorId = lastWriterActorByDoc.get(docKey) ?? ctx?.actorId ?? null;
      const fullState = Y.encodeStateAsUpdate(data.document);

      const maxAttempts = 4;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          await persistence.storeDocument(parsed.workspaceId, parsed.resourceId, fullState, {
            actorId,
          });
          break;
        } catch (err: unknown) {
          const code =
            typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined;
          // Ignore stale debounced writes if the backing block/workspace was permanently deleted
          if (code === '23503' || (err instanceof HttpError && err.statusCode === 404)) {
            return;
          }
          // Ignore stale debounced writes if the page was locked before debounce fired
          if (err instanceof HttpError && err.statusCode === 423) {
            return;
          }
          // Retry transient Postgres deadlocks (40P01) with exponential backoff; surface if retries exhaust (BUG-039)
          if (code === '40P01' && attempt < maxAttempts - 1) {
            await new Promise((r) => setTimeout(r, 50 * Math.pow(2, attempt)));
            continue;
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
  options: { prefix?: string; identifier?: string; disconnectDelay?: number } = {},
): HocuspocusRedisExtension {
  const conn = parseValkeyUrl(valkeyUrl);
  const ext = new HocuspocusRedisExtension({
    host: conn.host,
    port: conn.port,
    options: conn.options,
    prefix: options.prefix ?? 'yesson:hp',
    identifier: options.identifier ?? createUuidV7(),
    ...(options.disconnectDelay !== undefined ? { disconnectDelay: options.disconnectDelay } : {}),
  });

  // Upstream @hocuspocus/extension-redis does not clear pendingDisconnects or
  // pendingAfterStoreDocumentResolves timers in onDestroy(), allowing delayed
  // lock.unlock() / pub calls to fire after redlock.quit() closes Redis.
  const origOnDestroy = ext.onDestroy.bind(ext);
  ext.onDestroy = async () => {
    const internal = ext as unknown as {
      pendingDisconnects?: Map<string, ReturnType<typeof setTimeout>>;
      pendingAfterStoreDocumentResolves?: Map<
        string,
        { timeout: ReturnType<typeof setTimeout>; resolve: () => void }
      >;
      locks?: Map<string, { unlock: () => Promise<unknown> }>;
    };
    if (internal.pendingDisconnects) {
      for (const timer of internal.pendingDisconnects.values()) {
        clearTimeout(timer);
      }
      internal.pendingDisconnects.clear();
    }
    if (internal.pendingAfterStoreDocumentResolves) {
      for (const entry of internal.pendingAfterStoreDocumentResolves.values()) {
        clearTimeout(entry.timeout);
        entry.resolve();
      }
      internal.pendingAfterStoreDocumentResolves.clear();
    }
    if (internal.locks && internal.locks.size > 0) {
      const locks = Array.from(internal.locks.values());
      internal.locks.clear();
      await Promise.allSettled(locks.map((l) => Promise.resolve(l.unlock()).catch(() => {})));
    }
    try {
      await origOnDestroy();
    } catch {
      // Ignore transient "Connection is closed." errors during shutdown
    }
  };

  return ext;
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

export interface RealtimeRevocationFilter {
  workspaceId?: string;
  userId?: string;
  blockId?: string;
  /** When true (e.g., on page lock), disconnect only write-enabled connections (or force read-only). */
  onlyWriters?: boolean;
  reason?: string;
}

/**
 * Live revocation disconnect hook for active Hocuspocus room connections (BUG-039).
 * Immediately terminates WebSocket connections affected by permission, membership,
 * session, or page-lock changes so revoked users cannot keep live read/write access.
 */
export function revokeHocuspocusConnections(
  hocuspocus: Hocuspocus | null,
  filter: RealtimeRevocationFilter,
): number {
  if (!hocuspocus) {
    return 0;
  }
  const reason = filter.reason ?? 'Access revoked';
  let closed = 0;

  for (const [, doc] of hocuspocus.documents.entries()) {
    for (const connection of doc.getConnections()) {
      const ctx = (connection.context ?? {}) as Partial<HocuspocusRoomAuthContext>;
      if (filter.workspaceId && ctx.workspaceId !== filter.workspaceId) {
        continue;
      }
      if (filter.userId && ctx.actorId !== filter.userId) {
        continue;
      }
      if (filter.blockId && ctx.blockId !== filter.blockId) {
        continue;
      }
      if (filter.onlyWriters && (ctx.readOnly === true || connection.readOnly === true)) {
        continue;
      }
      connection.readOnly = true;
      connection.close({ code: 4403, reason });
      closed += 1;
    }
  }
  return closed;
}

export function createRealtimeServer(options: RealtimeServerOptions = {}): Hocuspocus {
  const persistence =
    options.persistence ??
    (options.db ? new YjsPersistenceService(options.db, options) : undefined);

  const maxPayloadBytes = options.maxPayloadBytes ?? DEFAULT_WS_MAX_PAYLOAD_BYTES;

  const extensions: Extension[] = [];
  // 1. Always register WS security/Origin/room-cap/payload/message-rate-limit extension first (BUG-039)
  extensions.push(
    createWsUpgradeRateLimitExtension({
      ...(options.rateLimitService ? { rateLimitService: options.rateLimitService } : {}),
      ...(options.allowedOrigins ? { allowedOrigins: options.allowedOrigins } : {}),
      ...(options.trustProxy !== undefined ? { trustProxy: options.trustProxy } : {}),
      maxPayloadBytes,
      ...(options.messageRateLimit ? { messageRateLimit: options.messageRateLimit } : {}),
      ...(options.maxTotalRooms !== undefined ? { maxTotalRooms: options.maxTotalRooms } : {}),
    }),
  );
  // 2. Register ACL & lock authentication guard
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
        ...(options.maxRoomsPerUser !== undefined
          ? { maxRoomsPerUser: options.maxRoomsPerUser }
          : {}),
      }),
    );
  }
  // 3. Register Postgres persistence BEFORE Valkey Redis broadcast so locked-page rejections
  // fail before updates ever replicate across replicas (BUG-039)
  if (persistence) {
    extensions.push(createPostgresPersistenceExtension(persistence, options.onAfterStoreDocument));
  }
  // 4. Register Valkey Redis horizontal sync LAST
  if (options.valkeyUrl && options.valkeyUrl.trim().length > 0) {
    extensions.push(
      createValkeyRedisExtension(options.valkeyUrl, {
        ...(options.valkeyPrefix ? { prefix: options.valkeyPrefix } : {}),
        ...(options.identifier ? { identifier: options.identifier } : {}),
      }),
    );
  }

  const server = new Hocuspocus({
    name: options.name ?? 'yesson-hocuspocus',
    quiet: true,
    debounce: options.debounce ?? 2_000,
    maxDebounce: options.maxDebounce ?? 10_000,
    ...(options.address !== undefined ? { address: options.address } : {}),
    ...(options.port !== undefined ? { port: options.port } : {}),
    extensions,
  });

  // Enforce bounded `ws` maxPayload on every `.listen()` call by default (BUG-039)
  const originalListen = server.listen.bind(server);
  server.listen = ((portOrCallback?: unknown, callback?: unknown, websocketOptions?: unknown) => {
    const mergedWsOpts = {
      maxPayload: maxPayloadBytes,
      ...(websocketOptions && typeof websocketOptions === 'object'
        ? (websocketOptions as Record<string, unknown>)
        : {}),
    };
    return originalListen(
      portOrCallback as Parameters<Hocuspocus['listen']>[0],
      callback as Parameters<Hocuspocus['listen']>[1],
      mergedWsOpts as Parameters<Hocuspocus['listen']>[2],
    );
  }) as Hocuspocus['listen'];

  return server;
}

export interface RealtimeBundle {
  server: Hocuspocus;
  broadcaster: RealtimeDatabaseBroadcaster;
  valkeyEnabled: boolean;
  revokeConnections: (filter: RealtimeRevocationFilter) => number;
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
    revokeConnections: (filter: RealtimeRevocationFilter) =>
      revokeHocuspocusConnections(server, filter),
    async close() {
      await broadcaster.close();
      await server.destroy();
    },
  };
}
