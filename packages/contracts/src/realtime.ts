import { z } from 'zod';
import { isUuidV7, uuidV7Schema } from './uuidv7.js';

export const PresenceUserSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  color: z.string().min(3).max(32),
  avatar_url: z.string().url().nullable().optional(),
  active_block_id: z.string().nullable().optional(),
});
export type PresenceUserContract = z.infer<typeof PresenceUserSchema>;

export const DatabaseRoomEventTypeSchema = z.enum([
  'collection.updated',
  'property.created',
  'property.updated',
  'property.deleted',
  'view.created',
  'view.updated',
  'view.deleted',
  'row.created',
  'row.updated',
  'row.deleted',
  'collection.bulk_changed',
]);
export type DatabaseRoomEventType = z.infer<typeof DatabaseRoomEventTypeSchema>;

export const DatabaseRoomEventSchema = z.object({
  kind: z.literal('yesson.database.event'),
  type: DatabaseRoomEventTypeSchema,
  workspace_id: uuidV7Schema,
  collection_id: uuidV7Schema,
  actor_id: uuidV7Schema.nullable().default(null),
  resource_id: uuidV7Schema.optional(),
  timestamp: z.string().datetime(),
  payload: z.record(z.string(), z.unknown()).optional(),
});
export type DatabaseRoomEvent = z.infer<typeof DatabaseRoomEventSchema>;

export const REALTIME_ROOM_KINDS = ['page', 'sync', 'db'] as const;
export type RealtimeRoomKind = (typeof REALTIME_ROOM_KINDS)[number];

export interface ParsedRealtimeRoomName {
  kind: RealtimeRoomKind;
  workspaceId: string;
  resourceId: string;
}

export function formatPageRoomName(workspaceId: string, blockId: string): string {
  return `page:${workspaceId}:${blockId}`;
}

export function formatSyncedBlockRoomName(workspaceId: string, syncGroupId: string): string {
  return `sync:${workspaceId}:${syncGroupId}`;
}

export function formatDatabaseRoomName(workspaceId: string, collectionId: string): string {
  return `db:${workspaceId}:${collectionId}`;
}

/**
 * Parses Hocuspocus room names:
 * - `page:<workspaceUuidV7>:<blockUuidV7>`
 * - `sync:<workspaceUuidV7>:<syncGroupUuidV7>`
 * - `db:<workspaceUuidV7>:<collectionUuidV7>`
 * - `<workspaceUuidV7>:<blockUuidV7>` (legacy page shorthand)
 */
export function parseRealtimeRoomName(documentName: string): ParsedRealtimeRoomName {
  const parts = documentName.split(':');
  let kind: RealtimeRoomKind = 'page';
  let workspaceId: string | undefined;
  let resourceId: string | undefined;

  if (parts.length === 3 && (parts[0] === 'page' || parts[0] === 'sync' || parts[0] === 'db')) {
    kind = parts[0];
    workspaceId = parts[1];
    resourceId = parts[2];
  } else if (parts.length === 2) {
    kind = 'page';
    workspaceId = parts[0];
    resourceId = parts[1];
  }

  if (!workspaceId || !resourceId || !isUuidV7(workspaceId) || !isUuidV7(resourceId)) {
    throw new Error(
      `Invalid realtime room name "${documentName}": expected "(page|sync|db):<workspaceUuidV7>:<resourceUuidV7>"`,
    );
  }

  return { kind, workspaceId, resourceId };
}
