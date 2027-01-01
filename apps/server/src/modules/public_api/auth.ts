import { type PermissionAction, levelSatisfiesAction } from '@yesson/contracts';
import type { ResolvedIntegrationAuth } from '../integrations/service.js';
import type { PermissionsService } from '../permissions/service.js';
import { NotionApiError } from './errors.js';

const DASHED_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMPACT_UUID_RE = /^[0-9a-f]{32}$/i;

/**
 * Accepts both canonical dashed UUIDs and Notion 32-hex undashed UUIDs.
 */
export function normalizeNotionUuid(raw: string, fieldName = 'id'): string {
  const trimmed = raw.trim().toLowerCase();
  if (DASHED_UUID_RE.test(trimmed)) {
    return trimmed;
  }
  if (COMPACT_UUID_RE.test(trimmed)) {
    return `${trimmed.slice(0, 8)}-${trimmed.slice(8, 12)}-${trimmed.slice(12, 16)}-${trimmed.slice(16, 20)}-${trimmed.slice(20)}`;
  }
  throw new NotionApiError(
    400,
    'validation_error',
    `path failed validation: ${fieldName} should be a valid uuid, instead was \`"${raw}"\`.`,
  );
}

export type RequiredCapability =
  | 'read_content'
  | 'insert_content'
  | 'update_content'
  | 'read_comments'
  | 'insert_comments'
  | 'read_retrieval'
  | 'read_user_info';

export function assertCapability(auth: ResolvedIntegrationAuth, cap: RequiredCapability): void {
  const ok =
    cap === 'read_user_info'
      ? auth.capabilities.read_user_info !== 'none'
      : auth.capabilities[cap] === true;

  if (!ok) {
    throw new NotionApiError(
      403,
      'restricted_resource',
      `Integration "${auth.integrationName}" does not have the required "${cap}" capability.`,
    );
  }
}

/**
 * Enforces strict zero-leak ACLs on any block/page/database resource (BUG-040):
 * - Unconnected or nonexistent objects ALWAYS throw `404 object_not_found` (NEVER `403` leakage).
 * - If the bot lacks `read_content` (on read paths) or cannot read the object at all, returns
 *   uniform error status so no 404/403 existence oracle exists.
 * - Connected readable objects with insufficient permission level throw `403 restricted_resource`.
 */
export async function assertPageAcl(
  permissionsService: PermissionsService,
  auth: ResolvedIntegrationAuth,
  blockId: string,
  action: PermissionAction,
  objectLabel = 'page',
): Promise<void> {
  // If reading content without `read_content` capability, fail uniformly with 403 BEFORE probing
  // object existence so a read-denied bot cannot enumerate connected vs unconnected UUIDs.
  if (action === 'read' && !auth.capabilities.read_content) {
    throw new NotionApiError(
      403,
      'restricted_resource',
      `Integration "${auth.integrationName}" does not have the required "read_content" capability.`,
    );
  }
  const eff = await permissionsService.evaluate(auth.workspaceId, blockId, auth.botUserId);
  if (eff.level === 'none' || !levelSatisfiesAction(eff.level, 'read')) {
    throw new NotionApiError(
      404,
      'object_not_found',
      `Could not find ${objectLabel} with ID: ${blockId}. Make sure the relevant pages and databases are shared with your integration.`,
    );
  }
  if (!levelSatisfiesAction(eff.level, action)) {
    throw new NotionApiError(
      403,
      'restricted_resource',
      `Integration "${auth.integrationName}" has "${eff.level}" access on ${objectLabel} ${blockId} and cannot perform "${action}".`,
    );
  }
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const trimmed = authHeader.trim();
  if (trimmed.length <= 7 || trimmed.slice(0, 6).toLowerCase() !== 'bearer') {
    return null;
  }
  const sep = trimmed.charCodeAt(6);
  if (sep !== 32 && sep !== 9) return null;
  const token = trimmed.slice(7).trim();
  return token.length > 0 ? token : null;
}

export function encodeOffsetCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset }), 'utf8').toString('base64url');
}

export function decodeOffsetCursor(raw: string | undefined): number {
  if (!raw) return 0;
  try {
    const decoded = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { o?: unknown };
    if (typeof decoded.o === 'number' && Number.isInteger(decoded.o) && decoded.o >= 0) {
      return decoded.o;
    }
  } catch {
    // fall through to validation error
  }
  throw new NotionApiError(400, 'validation_error', `Invalid start_cursor "${raw}"`);
}
