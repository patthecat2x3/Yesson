import {
  NotionAppendBlockChildrenRequestSchema,
  NotionCreateCommentRequestSchema,
  NotionCreateDatabaseRequestSchema,
  NotionCreatePageRequestSchema,
  NotionMovePageRequestSchema,
  NotionQueryDatabaseRequestSchema,
  NotionSearchRequestSchema,
  NotionUpdateDatabaseRequestSchema,
  NotionUpdatePageRequestSchema,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { BlockRow, CollectionRow, Database } from '../../db/types.js';
import type { BlocksService } from '../blocks/service.js';
import type { CommentsService } from '../comments/service.js';
import type { DatabasesService } from '../databases/service.js';
import type { GraphService } from '../graph/service.js';
import type { IntegrationsService, ResolvedIntegrationAuth } from '../integrations/service.js';
import type { PermissionsService } from '../permissions/service.js';
import type { HybridRetrievalService } from '../rag/hybrid-retrieval.js';
import type { SearchAdapter } from '../search/adapter.js';
import {
  assertCapability,
  assertPageAcl,
  decodeOffsetCursor,
  encodeOffsetCursor,
  extractBearerToken,
  normalizeNotionUuid,
} from './auth.js';
import { NotionApiError, sendNotionError } from './errors.js';
import { registerPublicRetrievalRoutes } from './retrieval.js';
import { topLevelBlockRowToNotionBlock, yjsElementToNotionBlock } from './mappers/blocks.js';
import {
  serializeCollectionToNotionDataSource,
  serializeCollectionToNotionDatabase,
} from './mappers/databases.js';
import { notionIconCoverToYesson, serializeYessonPageToNotion } from './mappers/pages.js';
import {
  buildPropertyItemResponse,
  extractTitleFromNotionPropertyValue,
  notionPagePropertiesToYessonValues,
  notionSchemaEntryToYessonProperty,
} from './mappers/properties.js';
import {
  applyFallbackTimestampFiltersAndSorts,
  translateNotionQuery,
} from './mappers/query-translator.js';
import { extractPlainTextFromRichText, normalizeRichTextInputs } from './mappers/rich-text.js';
import {
  serializeCommentMessageToNotion,
  serializeUserRowToNotionUser,
} from './mappers/users-comments.js';
import type { PublicApiRateLimiter } from './rate-limit.js';
import { type NegotiatedNotionVersion, negotiateNotionVersion } from './version.js';
import {
  appendYjsChildren,
  buildBlockMetadataContext,
  deleteInnerYjsBlock,
  findBlockOwnerPage,
  getPrimaryXmlFragment,
  listYjsChildrenAsNotionBlocks,
  loadPageYDoc,
  locateYjsBlockById,
  updateInnerYjsBlock,
} from './yjs-bridge.js';

declare module 'fastify' {
  interface FastifyRequest {
    publicApiAuth?: ResolvedIntegrationAuth;
    notionVersion?: NegotiatedNotionVersion;
  }
}

export interface PublicApiDeps {
  db: Kysely<Database>;
  baseUrl: string;
  integrationsService: IntegrationsService;
  permissionsService: PermissionsService;
  blocksService: BlocksService;
  databasesService: DatabasesService;
  commentsService: CommentsService;
  searchAdapter: SearchAdapter;
  graphService: GraphService;
  hybridRetrievalService: HybridRetrievalService;
  rateLimiter: PublicApiRateLimiter;
}

function parsePaginationQuery(raw: unknown): { start_cursor?: string; page_size: number } {
  const q = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const startCursor =
    typeof q['start_cursor'] === 'string' && q['start_cursor'].length > 0
      ? q['start_cursor'].slice(0, 4096)
      : undefined;
  let pageSize = 100;
  if (q['page_size'] !== undefined && q['page_size'] !== '') {
    const parsed = Number(q['page_size']);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      throw new NotionApiError(
        400,
        'validation_error',
        'page_size must be an integer between 1 and 100',
      );
    }
    pageSize = parsed;
  }
  return {
    ...(startCursor !== undefined ? { start_cursor: startCursor } : {}),
    page_size: pageSize,
  };
}

function findTitlePropertyValue(properties: Record<string, unknown>): unknown {
  if (properties['title'] !== undefined) return properties['title'];
  if (properties['Name'] !== undefined) return properties['Name'];
  for (const val of Object.values(properties)) {
    if (val && typeof val === 'object') {
      const rec = val as Record<string, unknown>;
      if (rec['type'] === 'title' || Array.isArray(rec['title'])) {
        return val;
      }
    }
  }
  return undefined;
}

function parseFilterPropertiesParam(raw: unknown): string[] | undefined {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return [raw.trim()];
  }
  if (Array.isArray(raw)) {
    const items = raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
    return items.length > 0 ? items : undefined;
  }
  return undefined;
}

async function resolveCollectionByAnyId(
  db: Kysely<Database>,
  workspaceId: string,
  rawId: string,
): Promise<CollectionRow | null> {
  const id = normalizeNotionUuid(rawId, 'database_id');
  const row = await db
    .selectFrom('collection')
    .selectAll()
    .where('workspace_id', '=', workspaceId)
    .where((eb) => eb.or([eb('block_id', '=', id), eb('id', '=', id)]))
    .executeTakeFirst();
  return row ?? null;
}

async function loadParentCollectionForRow(
  db: Kysely<Database>,
  databasesService: DatabasesService,
  workspaceId: string,
  parentId: string | null,
) {
  if (!parentId) return null;
  const col = await db
    .selectFrom('collection')
    .select(['id', 'block_id'])
    .where('workspace_id', '=', workspaceId)
    .where('block_id', '=', parentId)
    .executeTakeFirst();
  if (!col) return null;
  const detail = await databasesService.getCollection(workspaceId, col.id);
  return { collection: col, detail };
}

export function registerPublicApiRoutes(app: FastifyInstance, deps: PublicApiDeps): void {
  app.register(async (v1) => {
    v1.setErrorHandler((err, request, reply) => sendNotionError(reply, request, err));

    v1.addHook('preHandler', async (request, reply) => {
      // 1. Validate Notion-Version header
      const version = negotiateNotionVersion(request.headers['notion-version']);

      // 2. Authenticate Bearer token (internal secret or OAuth access token)
      const bearer = extractBearerToken(request.headers.authorization);
      if (!bearer) {
        throw new NotionApiError(401, 'unauthorized', 'API token is invalid.');
      }
      const auth = await deps.integrationsService.resolveBearerToken(bearer);
      if (!auth) {
        throw new NotionApiError(401, 'unauthorized', 'API token is invalid.');
      }

      // 3. Enforce per-integration fair-use sliding-window rate limit (Valkey + fallback)
      const decision = await deps.rateLimiter.consumeAsync(auth.integrationAppId);
      reply.header('X-RateLimit-Limit', String(decision.limit));
      reply.header('X-RateLimit-Remaining', String(decision.remaining));
      reply.header('X-RateLimit-Reset', String(Math.ceil(decision.resetAtMs / 1_000)));

      request.publicApiAuth = auth;
      request.notionVersion = version;
    });

    // =========================================================================
    // USERS (`/v1/users/me`, `/v1/users`, `/v1/users/:user_id`)
    // =========================================================================

    v1.get('/v1/users/me', async (request, reply) => {
      const auth = request.publicApiAuth!;
      const [botRow, workspace] = await Promise.all([
        deps.db
          .selectFrom('user')
          .selectAll()
          .where('id', '=', auth.botUserId)
          .executeTakeFirstOrThrow(),
        deps.db
          .selectFrom('workspace')
          .select(['name'])
          .where('id', '=', auth.workspaceId)
          .executeTakeFirst(),
      ]);

      return reply.status(200).send(
        serializeUserRowToNotionUser(botRow, {
          userInfoCapability: auth.capabilities.read_user_info,
          workspaceId: auth.workspaceId,
          workspaceName: workspace?.name ?? null,
        }),
      );
    });

    v1.get('/v1/users', async (request, reply) => {
      const auth = request.publicApiAuth!;
      assertCapability(auth, 'read_user_info');

      const query = parsePaginationQuery(request.query);
      const offset = decodeOffsetCursor(query.start_cursor);

      const [memberUsers, botUsers, workspace] = await Promise.all([
        deps.db
          .selectFrom('workspace_member as wm')
          .innerJoin('user as u', 'u.id', 'wm.user_id')
          .selectAll('u')
          .where('wm.workspace_id', '=', auth.workspaceId)
          .orderBy('u.created_at', 'asc')
          .execute(),
        deps.db
          .selectFrom('integration_app as app')
          .innerJoin('user as u', 'u.id', 'app.bot_user_id')
          .selectAll('u')
          .where('app.workspace_id', '=', auth.workspaceId)
          .orderBy('u.created_at', 'asc')
          .execute(),
        deps.db
          .selectFrom('workspace')
          .select(['name'])
          .where('id', '=', auth.workspaceId)
          .executeTakeFirst(),
      ]);

      const seen = new Set<string>();
      const combined = [...memberUsers, ...botUsers].filter((u) => {
        if (seen.has(u.id)) return false;
        seen.add(u.id);
        return true;
      });

      const slice = combined.slice(offset, offset + query.page_size);
      const hasMore = offset + query.page_size < combined.length;

      return reply.status(200).send({
        object: 'list',
        results: slice.map((u) =>
          serializeUserRowToNotionUser(u, {
            userInfoCapability: auth.capabilities.read_user_info,
            workspaceId: auth.workspaceId,
            workspaceName: workspace?.name ?? null,
          }),
        ),
        next_cursor: hasMore ? encodeOffsetCursor(offset + query.page_size) : null,
        has_more: hasMore,
        type: 'user',
        user: {},
        request_id: request.id,
      });
    });

    v1.get<{ Params: { user_id: string } }>('/v1/users/:user_id', async (request, reply) => {
      const auth = request.publicApiAuth!;
      assertCapability(auth, 'read_user_info');

      const userId = normalizeNotionUuid(request.params.user_id, 'user_id');

      const [memberRow, botApp, workspace] = await Promise.all([
        deps.db
          .selectFrom('workspace_member')
          .select('user_id')
          .where('workspace_id', '=', auth.workspaceId)
          .where('user_id', '=', userId)
          .executeTakeFirst(),
        deps.db
          .selectFrom('integration_app')
          .select('bot_user_id')
          .where('workspace_id', '=', auth.workspaceId)
          .where('bot_user_id', '=', userId)
          .executeTakeFirst(),
        deps.db
          .selectFrom('workspace')
          .select(['name'])
          .where('id', '=', auth.workspaceId)
          .executeTakeFirst(),
      ]);

      if (!memberRow && !botApp) {
        throw new NotionApiError(
          404,
          'object_not_found',
          `Could not find user with ID: ${userId}.`,
        );
      }

      const userRow = await deps.db
        .selectFrom('user')
        .selectAll()
        .where('id', '=', userId)
        .executeTakeFirst();
      if (!userRow) {
        throw new NotionApiError(
          404,
          'object_not_found',
          `Could not find user with ID: ${userId}.`,
        );
      }

      return reply.status(200).send(
        serializeUserRowToNotionUser(userRow, {
          userInfoCapability: auth.capabilities.read_user_info,
          workspaceId: auth.workspaceId,
          workspaceName: workspace?.name ?? null,
        }),
      );
    });

    // =========================================================================
    // PAGES (`/v1/pages`, `/:page_id`, `/properties/:property_id`, `/move`)
    // =========================================================================

    v1.post('/v1/pages', async (request, reply) => {
      const auth = request.publicApiAuth!;
      const version = request.notionVersion!;
      const body = NotionCreatePageRequestSchema.parse(request.body);
      const iconCover = notionIconCoverToYesson(body.icon, body.cover);

      // Case 1: Parent is a database / data_source -> create database row
      if ('database_id' in body.parent || 'data_source_id' in body.parent) {
        const rawTargetId =
          'database_id' in body.parent ? body.parent.database_id : body.parent.data_source_id;
        const col = await resolveCollectionByAnyId(deps.db, auth.workspaceId, rawTargetId);
        if (!col) {
          throw new NotionApiError(
            404,
            'object_not_found',
            `Could not find database with ID: ${rawTargetId}.`,
          );
        }
        await assertPageAcl(deps.permissionsService, auth, col.block_id, 'edit', 'database');
        assertCapability(auth, 'insert_content');

        const detail = await deps.databasesService.getCollection(auth.workspaceId, col.id);
        const mapped = notionPagePropertiesToYessonValues(body.properties, detail.properties);
        const createdRow = await deps.databasesService.createRow(col.id, {
          workspace_id: auth.workspaceId,
          title: mapped.title ?? '',
          icon_cover: iconCover,
          page_settings: {},
          skip_default_template: false,
          properties: mapped.values,
          actor_id: auth.botUserId,
        });

        if (body.children && body.children.length > 0) {
          const rowBlock = await deps.db
            .selectFrom('block')
            .selectAll()
            .where('id', '=', createdRow.id)
            .executeTakeFirstOrThrow();
          await appendYjsChildren(
            deps.db,
            auth.workspaceId,
            rowBlock,
            createdRow.id,
            body.children,
            undefined,
            auth.botUserId,
            version,
          );
        }

        const freshRow = await deps.databasesService.getRow(
          auth.workspaceId,
          col.id,
          createdRow.id,
        );
        return reply.status(200).send(
          serializeYessonPageToNotion(freshRow, {
            baseUrl: deps.baseUrl,
            version,
            propertyDefs: detail.properties,
            parentCollection: { id: col.id, block_id: col.block_id },
          }),
        );
      }

      // Case 2: Parent is a page_id
      if ('page_id' in body.parent) {
        const parentId = normalizeNotionUuid(body.parent.page_id, 'parent.page_id');
        await assertPageAcl(deps.permissionsService, auth, parentId, 'edit', 'page');
        assertCapability(auth, 'insert_content');

        const titleProp = findTitlePropertyValue(body.properties);
        const title = titleProp ? extractTitleFromNotionPropertyValue(titleProp) : 'Untitled';

        const createdPage = await deps.blocksService.createPage({
          workspace_id: auth.workspaceId,
          parent_id: parentId,
          type: 'page',
          title,
          icon_cover: iconCover,
          page_settings: {},
          actor_id: auth.botUserId,
        });

        if (body.children && body.children.length > 0) {
          const pageRow = await deps.db
            .selectFrom('block')
            .selectAll()
            .where('id', '=', createdPage.id)
            .executeTakeFirstOrThrow();
          await appendYjsChildren(
            deps.db,
            auth.workspaceId,
            pageRow,
            createdPage.id,
            body.children,
            undefined,
            auth.botUserId,
            version,
          );
        }

        const fresh = await deps.blocksService.getPage(auth.workspaceId, createdPage.id);
        return reply.status(200).send(
          serializeYessonPageToNotion(fresh, {
            baseUrl: deps.baseUrl,
            version,
          }),
        );
      }

      // Case 3: Parent is workspace root
      // Page-scoped external OAuth grants cannot self-grant root workspace pages (BUG-040)
      if (auth.tokenType !== 'internal_secret' || auth.oauthGrantId !== null) {
        throw new NotionApiError(
          403,
          'restricted_resource',
          'OAuth integrations cannot create pages at workspace root; specify a connected parent page_id or database_id.',
        );
      }
      assertCapability(auth, 'insert_content');
      const titleProp = findTitlePropertyValue(body.properties);
      const title = titleProp ? extractTitleFromNotionPropertyValue(titleProp) : 'Untitled';

      const createdPage = await deps.blocksService.createPage({
        workspace_id: auth.workspaceId,
        parent_id: null,
        type: 'page',
        title,
        icon_cover: iconCover,
        page_settings: {},
        actor_id: auth.botUserId,
      });

      // Explicitly connect the integration bot user to the workspace-level page it created
      await deps.permissionsService.upsertRule(
        {
          workspace_id: auth.workspaceId,
          block_id: createdPage.id,
          subject_type: 'user',
          subject_id: auth.botUserId,
          level: 'can_edit',
        },
        auth.botUserId,
        { skipAclCheck: true },
      );

      if (body.children && body.children.length > 0) {
        const pageRow = await deps.db
          .selectFrom('block')
          .selectAll()
          .where('id', '=', createdPage.id)
          .executeTakeFirstOrThrow();
        await appendYjsChildren(
          deps.db,
          auth.workspaceId,
          pageRow,
          createdPage.id,
          body.children,
          undefined,
          auth.botUserId,
          version,
        );
      }

      const fresh = await deps.blocksService.getPage(auth.workspaceId, createdPage.id);
      return reply.status(200).send(
        serializeYessonPageToNotion(fresh, {
          baseUrl: deps.baseUrl,
          version,
        }),
      );
    });

    v1.get<{ Params: { page_id: string }; Querystring: Record<string, unknown> }>(
      '/v1/pages/:page_id',
      async (request, reply) => {
        const auth = request.publicApiAuth!;
        const version = request.notionVersion!;
        const pageId = normalizeNotionUuid(request.params.page_id, 'page_id');

        // Zero-leak ACL check BEFORE capability check
        await assertPageAcl(deps.permissionsService, auth, pageId, 'read', 'page');
        assertCapability(auth, 'read_content');

        const block = await deps.blocksService.getPage(auth.workspaceId, pageId);
        if (block.type === 'database') {
          throw new NotionApiError(
            400,
            'validation_error',
            `Block ${pageId} is a database, not a page. Use GET /v1/databases/${pageId}.`,
          );
        }

        const filterProps = parseFilterPropertiesParam(request.query['filter_properties']);
        if (block.type === 'row') {
          const parentCol = await loadParentCollectionForRow(
            deps.db,
            deps.databasesService,
            auth.workspaceId,
            block.parent_id,
          );
          if (parentCol) {
            const row = await deps.databasesService.getRow(
              auth.workspaceId,
              parentCol.collection.id,
              pageId,
            );
            return reply.status(200).send(
              serializeYessonPageToNotion(row, {
                baseUrl: deps.baseUrl,
                version,
                propertyDefs: parentCol.detail.properties,
                parentCollection: parentCol.collection,
                filterProperties: filterProps,
              }),
            );
          }
        }

        return reply.status(200).send(
          serializeYessonPageToNotion(block, {
            baseUrl: deps.baseUrl,
            version,
            filterProperties: filterProps,
          }),
        );
      },
    );

    v1.patch<{ Params: { page_id: string } }>('/v1/pages/:page_id', async (request, reply) => {
      const auth = request.publicApiAuth!;
      const version = request.notionVersion!;
      const pageId = normalizeNotionUuid(request.params.page_id, 'page_id');

      await assertPageAcl(deps.permissionsService, auth, pageId, 'edit', 'page');
      assertCapability(auth, 'update_content');

      const body = NotionUpdatePageRequestSchema.parse(request.body);
      const existing = await deps.blocksService.getPage(auth.workspaceId, pageId);

      const wantsTrash = body.in_trash ?? body.archived;
      if (wantsTrash === true && existing.deleted_at === null) {
        await deps.blocksService.trashBlock(pageId, auth.workspaceId, auth.botUserId);
      } else if (wantsTrash === false && existing.deleted_at !== null) {
        await deps.blocksService.restoreBlock(pageId, auth.workspaceId, auth.botUserId);
      }

      const nextIconCover =
        body.icon !== undefined || body.cover !== undefined
          ? notionIconCoverToYesson(body.icon, body.cover, existing.icon_cover)
          : undefined;

      if (existing.type === 'row') {
        const parentCol = await loadParentCollectionForRow(
          deps.db,
          deps.databasesService,
          auth.workspaceId,
          existing.parent_id,
        );
        if (parentCol) {
          const mapped = notionPagePropertiesToYessonValues(
            body.properties,
            parentCol.detail.properties,
          );
          if (
            mapped.title !== undefined ||
            Object.keys(mapped.values).length > 0 ||
            nextIconCover !== undefined ||
            body.is_locked !== undefined
          ) {
            await deps.databasesService.updateRow(parentCol.collection.id, pageId, {
              workspace_id: auth.workspaceId,
              ...(mapped.title !== undefined ? { title: mapped.title } : {}),
              ...(nextIconCover !== undefined ? { icon_cover: nextIconCover } : {}),
              ...(body.is_locked !== undefined ? { is_locked: body.is_locked } : {}),
              ...(Object.keys(mapped.values).length > 0 ? { properties: mapped.values } : {}),
              actor_id: auth.botUserId,
            });
          }

          // Re-read raw block row so trashed rows still serialize cleanly
          const freshBlock = await deps.blocksService.getPage(auth.workspaceId, pageId);
          return reply.status(200).send(
            serializeYessonPageToNotion(freshBlock, {
              baseUrl: deps.baseUrl,
              version,
              propertyDefs: parentCol.detail.properties,
              parentCollection: parentCol.collection,
            }),
          );
        }
      }

      let nextTitle: string | undefined;
      if (body.properties) {
        const titleProp = findTitlePropertyValue(body.properties);
        if (titleProp !== undefined) {
          nextTitle = extractTitleFromNotionPropertyValue(titleProp);
        }
      }

      if (nextTitle !== undefined || nextIconCover !== undefined || body.is_locked !== undefined) {
        await deps.blocksService.updatePage(pageId, {
          workspace_id: auth.workspaceId,
          ...(nextTitle !== undefined ? { title: nextTitle } : {}),
          ...(nextIconCover !== undefined ? { icon_cover: nextIconCover } : {}),
          ...(body.is_locked !== undefined ? { is_locked: body.is_locked } : {}),
          actor_id: auth.botUserId,
        });
      }

      const fresh = await deps.blocksService.getPage(auth.workspaceId, pageId);
      return reply.status(200).send(
        serializeYessonPageToNotion(fresh, {
          baseUrl: deps.baseUrl,
          version,
        }),
      );
    });

    v1.get<{ Params: { page_id: string; property_id: string } }>(
      '/v1/pages/:page_id/properties/:property_id',
      async (request, reply) => {
        const auth = request.publicApiAuth!;
        const pageId = normalizeNotionUuid(request.params.page_id, 'page_id');
        let propKey: string;
        try {
          propKey = decodeURIComponent(request.params.property_id);
        } catch {
          throw new NotionApiError(
            400,
            'validation_error',
            `Invalid URL-encoded property_id "${request.params.property_id}".`,
          );
        }

        await assertPageAcl(deps.permissionsService, auth, pageId, 'read', 'page');
        assertCapability(auth, 'read_content');

        const query = parsePaginationQuery(request.query);
        const offset = decodeOffsetCursor(query.start_cursor);
        const block = await deps.blocksService.getPage(auth.workspaceId, pageId);

        if (block.type === 'row') {
          const parentCol = await loadParentCollectionForRow(
            deps.db,
            deps.databasesService,
            auth.workspaceId,
            block.parent_id,
          );
          if (parentCol) {
            const def = parentCol.detail.properties.find(
              (p) => p.id === propKey || p.name.toLowerCase() === propKey.toLowerCase(),
            );
            if (!def) {
              throw new NotionApiError(
                404,
                'object_not_found',
                `Could not find property "${propKey}" on page ${pageId}.`,
              );
            }
            const row = await deps.databasesService.getRow(
              auth.workspaceId,
              parentCol.collection.id,
              pageId,
            );
            const rawVal = def.type === 'title' ? row.title : row.properties[def.id];
            return reply.status(200).send(
              buildPropertyItemResponse(
                def,
                rawVal,
                {
                  title: row.title,
                  createdAt: row.created_at,
                  updatedAt: row.updated_at,
                  createdBy: row.created_by,
                  updatedBy: row.updated_by,
                },
                offset,
                query.page_size,
                encodeOffsetCursor,
                request.id,
              ),
            );
          }
        }

        // Standalone page only exposes `title`
        if (propKey.toLowerCase() !== 'title') {
          throw new NotionApiError(
            404,
            'object_not_found',
            `Could not find property "${propKey}" on page ${pageId}.`,
          );
        }
        return reply.status(200).send(
          buildPropertyItemResponse(
            {
              id: 'title',
              workspace_id: auth.workspaceId,
              collection_id: pageId,
              name: 'title',
              type: 'title',
              config: {},
              sort_key: 'a0',
              is_primary: true,
              is_visible: true,
              created_at: block.created_at,
              updated_at: block.updated_at,
            },
            block.title,
            {
              title: block.title,
              createdAt: block.created_at,
              updatedAt: block.updated_at,
              createdBy: block.created_by ?? null,
              updatedBy: block.created_by ?? null,
            },
            offset,
            query.page_size,
            encodeOffsetCursor,
            request.id,
          ),
        );
      },
    );

    v1.post<{ Params: { page_id: string } }>('/v1/pages/:page_id/move', async (request, reply) => {
      const auth = request.publicApiAuth!;
      const version = request.notionVersion!;
      const pageId = normalizeNotionUuid(request.params.page_id, 'page_id');

      await assertPageAcl(deps.permissionsService, auth, pageId, 'edit', 'page');
      assertCapability(auth, 'update_content');

      const body = NotionMovePageRequestSchema.parse(request.body);
      let newParentId: string | null = null;
      if ('page_id' in body.parent) {
        newParentId = normalizeNotionUuid(body.parent.page_id, 'parent.page_id');
        await assertPageAcl(deps.permissionsService, auth, newParentId, 'edit', 'page');
      } else if ('database_id' in body.parent || 'data_source_id' in body.parent) {
        const rawDbId =
          'database_id' in body.parent ? body.parent.database_id : body.parent.data_source_id;
        const col = await resolveCollectionByAnyId(deps.db, auth.workspaceId, rawDbId);
        if (!col) {
          throw new NotionApiError(404, 'object_not_found', `Could not find database ${rawDbId}.`);
        }
        await assertPageAcl(deps.permissionsService, auth, col.block_id, 'edit', 'database');
        newParentId = col.block_id;
      } else if (auth.tokenType !== 'internal_secret' || auth.oauthGrantId !== null) {
        throw new NotionApiError(
          403,
          'restricted_resource',
          'OAuth integrations cannot move pages to workspace root; specify a connected parent page_id or database_id.',
        );
      }

      const moved = await deps.blocksService.moveBlock(pageId, {
        workspace_id: auth.workspaceId,
        parent_id: newParentId,
        actor_id: auth.botUserId,
      });

      return reply.status(200).send(
        serializeYessonPageToNotion(moved, {
          baseUrl: deps.baseUrl,
          version,
        }),
      );
    });

    v1.delete<{ Params: { page_id: string } }>('/v1/pages/:page_id', async (request, reply) => {
      const auth = request.publicApiAuth!;
      const version = request.notionVersion!;
      const pageId = normalizeNotionUuid(request.params.page_id, 'page_id');

      await assertPageAcl(deps.permissionsService, auth, pageId, 'edit', 'page');
      assertCapability(auth, 'update_content');

      const trashed = await deps.blocksService.trashBlock(pageId, auth.workspaceId, auth.botUserId);
      return reply.status(200).send(
        serializeYessonPageToNotion(trashed, {
          baseUrl: deps.baseUrl,
          version,
        }),
      );
    });

    // =========================================================================
    // BLOCKS (`/v1/blocks/:block_id`, `/:block_id/children`)
    // =========================================================================

    v1.get<{ Params: { block_id: string } }>('/v1/blocks/:block_id', async (request, reply) => {
      const auth = request.publicApiAuth!;
      const version = request.notionVersion!;
      const blockId = normalizeNotionUuid(request.params.block_id, 'block_id');

      const target = await findBlockOwnerPage(deps.db, auth.workspaceId, blockId);
      if (!target) {
        throw new NotionApiError(
          404,
          'object_not_found',
          `Could not find block with ID: ${blockId}.`,
        );
      }

      await assertPageAcl(deps.permissionsService, auth, target.pageId, 'read', 'block');
      assertCapability(auth, 'read_content');

      if (target.kind === 'top_level') {
        const ydoc = await loadPageYDoc(deps.db, auth.workspaceId, target.pageId);
        try {
          const frag = getPrimaryXmlFragment(ydoc);
          const hasChildRows = await deps.db
            .selectFrom('block')
            .select('id')
            .where('workspace_id', '=', auth.workspaceId)
            .where('parent_id', '=', target.pageId)
            .where('deleted_at', 'is', null)
            .limit(1)
            .executeTakeFirst();
          const hasChildren = frag.length > 0 || hasChildRows !== undefined;
          return reply
            .status(200)
            .send(topLevelBlockRowToNotionBlock(target.blockRow, hasChildren, version));
        } finally {
          ydoc.destroy();
        }
      }

      const ydoc = await loadPageYDoc(deps.db, auth.workspaceId, target.pageId);
      try {
        const frag = getPrimaryXmlFragment(ydoc);
        const located = locateYjsBlockById(frag, target.pageId, blockId);
        if (!located) {
          throw new NotionApiError(
            404,
            'object_not_found',
            `Could not find block with ID: ${blockId}.`,
          );
        }
        const ctx = buildBlockMetadataContext(target.pageRow, version);
        return reply
          .status(200)
          .send(
            yjsElementToNotionBlock(located.element, located.parentNotion, ctx, located.listKind),
          );
      } finally {
        ydoc.destroy();
      }
    });

    v1.patch<{ Params: { block_id: string } }>('/v1/blocks/:block_id', async (request, reply) => {
      const auth = request.publicApiAuth!;
      const version = request.notionVersion!;
      const blockId = normalizeNotionUuid(request.params.block_id, 'block_id');

      const target = await findBlockOwnerPage(deps.db, auth.workspaceId, blockId);
      if (!target) {
        throw new NotionApiError(
          404,
          'object_not_found',
          `Could not find block with ID: ${blockId}.`,
        );
      }

      await assertPageAcl(deps.permissionsService, auth, target.pageId, 'edit', 'block');
      assertCapability(auth, 'update_content');

      const body =
        request.body && typeof request.body === 'object'
          ? (request.body as Record<string, unknown>)
          : {};

      if (target.kind === 'top_level') {
        const wantsTrash = body['in_trash'] === true || body['archived'] === true;
        if (wantsTrash) {
          await deps.blocksService.trashBlock(target.pageId, auth.workspaceId, auth.botUserId);
        }
        const childPage = body['child_page'] as { title?: unknown } | undefined;
        if (childPage && typeof childPage.title === 'string') {
          await deps.blocksService.updatePage(target.pageId, {
            workspace_id: auth.workspaceId,
            title: childPage.title,
            actor_id: auth.botUserId,
          });
        }
        const freshRow = await deps.db
          .selectFrom('block')
          .selectAll()
          .where('id', '=', target.pageId)
          .executeTakeFirstOrThrow();
        return reply.status(200).send(topLevelBlockRowToNotionBlock(freshRow, false, version));
      }

      const updated = await updateInnerYjsBlock(
        deps.db,
        auth.workspaceId,
        target.pageRow,
        blockId,
        body,
        auth.botUserId,
        version,
      );
      return reply.status(200).send(updated);
    });

    v1.delete<{ Params: { block_id: string } }>('/v1/blocks/:block_id', async (request, reply) => {
      const auth = request.publicApiAuth!;
      const version = request.notionVersion!;
      const blockId = normalizeNotionUuid(request.params.block_id, 'block_id');

      const target = await findBlockOwnerPage(deps.db, auth.workspaceId, blockId);
      if (!target) {
        throw new NotionApiError(
          404,
          'object_not_found',
          `Could not find block with ID: ${blockId}.`,
        );
      }

      await assertPageAcl(deps.permissionsService, auth, target.pageId, 'edit', 'block');
      assertCapability(auth, 'update_content');

      if (target.kind === 'top_level') {
        await deps.blocksService.trashBlock(target.pageId, auth.workspaceId, auth.botUserId);
        const freshRow = await deps.db
          .selectFrom('block')
          .selectAll()
          .where('id', '=', target.pageId)
          .executeTakeFirstOrThrow();
        return reply.status(200).send(topLevelBlockRowToNotionBlock(freshRow, false, version));
      }

      const deleted = await deleteInnerYjsBlock(
        deps.db,
        auth.workspaceId,
        target.pageRow,
        blockId,
        auth.botUserId,
        version,
      );
      return reply.status(200).send(deleted);
    });

    v1.get<{ Params: { block_id: string } }>(
      '/v1/blocks/:block_id/children',
      async (request, reply) => {
        const auth = request.publicApiAuth!;
        const version = request.notionVersion!;
        const blockId = normalizeNotionUuid(request.params.block_id, 'block_id');

        const target = await findBlockOwnerPage(deps.db, auth.workspaceId, blockId);
        if (!target) {
          throw new NotionApiError(
            404,
            'object_not_found',
            `Could not find block with ID: ${blockId}.`,
          );
        }

        await assertPageAcl(deps.permissionsService, auth, target.pageId, 'read', 'block');
        assertCapability(auth, 'read_content');

        const query = parsePaginationQuery(request.query);
        const offset = decodeOffsetCursor(query.start_cursor);

        const pageRow = target.kind === 'top_level' ? target.blockRow : target.pageRow;
        const ydoc = await loadPageYDoc(deps.db, auth.workspaceId, pageRow.id);
        let allChildren = listYjsChildrenAsNotionBlocks(ydoc, pageRow, blockId, version);
        ydoc.destroy();

        // For top-level pages, also include readable direct child pages/databases not already listed as childPage Yjs nodes
        if (target.kind === 'top_level' && pageRow.type !== 'database') {
          const directChildRows = await deps.db
            .selectFrom('block')
            .selectAll()
            .where('workspace_id', '=', auth.workspaceId)
            .where('parent_id', '=', pageRow.id)
            .where('deleted_at', 'is', null)
            .where('type', 'in', ['page', 'database'])
            .orderBy('sort_key', 'asc')
            .execute();

          if (directChildRows.length > 0) {
            const readableSet = await deps.permissionsService.getReadableBlockIds(
              auth.workspaceId,
              auth.botUserId,
              directChildRows.map((r) => r.id),
            );
            const existingIds = new Set(allChildren.map((b) => b.id));
            const childBlocks = directChildRows
              .filter((r) => readableSet.has(r.id) && !existingIds.has(r.id))
              .map((r) => topLevelBlockRowToNotionBlock(r, false, version));
            allChildren = [...allChildren, ...childBlocks];
          }
        }

        const slice = allChildren.slice(offset, offset + query.page_size);
        const hasMore = offset + query.page_size < allChildren.length;

        return reply.status(200).send({
          object: 'list',
          results: slice,
          next_cursor: hasMore ? encodeOffsetCursor(offset + query.page_size) : null,
          has_more: hasMore,
          type: 'block',
          block: {},
          request_id: request.id,
        });
      },
    );

    v1.patch<{ Params: { block_id: string } }>(
      '/v1/blocks/:block_id/children',
      async (request, reply) => {
        const auth = request.publicApiAuth!;
        const version = request.notionVersion!;
        const blockId = normalizeNotionUuid(request.params.block_id, 'block_id');

        const target = await findBlockOwnerPage(deps.db, auth.workspaceId, blockId);
        if (!target) {
          throw new NotionApiError(
            404,
            'object_not_found',
            `Could not find block with ID: ${blockId}.`,
          );
        }

        await assertPageAcl(deps.permissionsService, auth, target.pageId, 'edit', 'block');
        assertCapability(auth, 'insert_content');

        const body = NotionAppendBlockChildrenRequestSchema.parse(request.body);
        const afterId = body.after ? normalizeNotionUuid(body.after, 'after') : undefined;
        const pageRow = target.kind === 'top_level' ? target.blockRow : target.pageRow;

        const appended = await appendYjsChildren(
          deps.db,
          auth.workspaceId,
          pageRow,
          blockId,
          body.children,
          afterId,
          auth.botUserId,
          version,
        );

        return reply.status(200).send({
          object: 'list',
          results: appended,
          next_cursor: null,
          has_more: false,
          type: 'block',
          block: {},
          request_id: request.id,
        });
      },
    );

    // =========================================================================
    // DATABASES & DATA SOURCES (`/v1/databases*`, `/v1/data_sources*`)
    // =========================================================================

    v1.post('/v1/databases', async (request, reply) => {
      const auth = request.publicApiAuth!;
      const version = request.notionVersion!;
      const body = NotionCreateDatabaseRequestSchema.parse(request.body);

      let parentId: string | null = null;
      if ('page_id' in body.parent) {
        parentId = normalizeNotionUuid(body.parent.page_id, 'parent.page_id');
        await assertPageAcl(deps.permissionsService, auth, parentId, 'edit', 'page');
      } else if (auth.tokenType !== 'internal_secret' || auth.oauthGrantId !== null) {
        throw new NotionApiError(
          403,
          'restricted_resource',
          'OAuth integrations cannot create databases at workspace root; specify a connected parent page_id.',
        );
      }
      assertCapability(auth, 'insert_content');

      const title =
        extractPlainTextFromRichText(normalizeRichTextInputs(body.title)) || 'Untitled Database';
      const description = body.description
        ? extractPlainTextFromRichText(normalizeRichTextInputs(body.description))
        : '';

      const rawPropsMap = body.initial_data_source?.properties ?? body.properties ?? {};
      let titlePropertyName = 'Name';
      const initialProperties = [];
      for (const [propName, propSpec] of Object.entries(rawPropsMap)) {
        const parsed = notionSchemaEntryToYessonProperty(propName, propSpec);
        if (parsed.isTitle && parsed.titleName) {
          titlePropertyName = parsed.titleName;
        } else if (parsed.input) {
          initialProperties.push(parsed.input);
        }
      }

      const iconCover = notionIconCoverToYesson(body.icon, body.cover);
      const created = await deps.databasesService.createCollection({
        workspace_id: auth.workspaceId,
        parent_id: parentId,
        title,
        description,
        icon_cover: iconCover,
        is_inline: body.is_inline,
        title_property_name: titlePropertyName,
        properties: initialProperties,
        default_view_name: 'Table',
        default_view_type: 'table',
        actor_id: auth.botUserId,
      });

      // If created at workspace root, grant bot user explicit connection
      if (parentId === null) {
        await deps.permissionsService.upsertRule(
          {
            workspace_id: auth.workspaceId,
            block_id: created.block_id,
            subject_type: 'user',
            subject_id: auth.botUserId,
            level: 'can_edit',
          },
          auth.botUserId,
          { skipAclCheck: true },
        );
      }

      return reply.status(200).send(
        serializeCollectionToNotionDatabase(created, {
          baseUrl: deps.baseUrl,
          version,
        }),
      );
    });

    v1.get<{ Params: { database_id: string } }>(
      '/v1/databases/:database_id',
      async (request, reply) => {
        const auth = request.publicApiAuth!;
        const version = request.notionVersion!;
        const col = await resolveCollectionByAnyId(
          deps.db,
          auth.workspaceId,
          request.params.database_id,
        );
        if (!col) {
          throw new NotionApiError(
            404,
            'object_not_found',
            `Could not find database with ID: ${request.params.database_id}.`,
          );
        }
        await assertPageAcl(deps.permissionsService, auth, col.block_id, 'read', 'database');
        assertCapability(auth, 'read_content');

        const detail = await deps.databasesService.getCollection(auth.workspaceId, col.id);
        return reply.status(200).send(
          serializeCollectionToNotionDatabase(detail, {
            baseUrl: deps.baseUrl,
            version,
          }),
        );
      },
    );

    const handlePatchDatabaseOrDataSource = async (
      rawId: string,
      rawBody: unknown,
      auth: ResolvedIntegrationAuth,
      version: NegotiatedNotionVersion,
      asDataSource: boolean,
    ) => {
      const col = await resolveCollectionByAnyId(deps.db, auth.workspaceId, rawId);
      if (!col) {
        throw new NotionApiError(
          404,
          'object_not_found',
          `Could not find ${asDataSource ? 'data_source' : 'database'} with ID: ${rawId}.`,
        );
      }
      await assertPageAcl(deps.permissionsService, auth, col.block_id, 'edit', 'database');
      assertCapability(auth, 'update_content');

      const body = NotionUpdateDatabaseRequestSchema.parse(rawBody);
      const existing = await deps.databasesService.getCollection(auth.workspaceId, col.id);

      const wantsTrash = body.in_trash ?? body.archived;
      if (wantsTrash === true) {
        await deps.blocksService.trashBlock(col.block_id, auth.workspaceId, auth.botUserId);
      } else if (wantsTrash === false) {
        await deps.blocksService.restoreBlock(col.block_id, auth.workspaceId, auth.botUserId);
      }

      const nextTitle = body.title
        ? extractPlainTextFromRichText(normalizeRichTextInputs(body.title))
        : undefined;
      const nextDescription = body.description
        ? extractPlainTextFromRichText(normalizeRichTextInputs(body.description))
        : undefined;
      const nextIconCover =
        body.icon !== undefined || body.cover !== undefined
          ? notionIconCoverToYesson(body.icon, body.cover, existing.icon_cover)
          : undefined;

      if (
        nextTitle !== undefined ||
        nextDescription !== undefined ||
        nextIconCover !== undefined ||
        body.is_inline !== undefined ||
        body.is_locked !== undefined
      ) {
        await deps.databasesService.updateCollection(col.id, {
          workspace_id: auth.workspaceId,
          ...(nextTitle !== undefined ? { title: nextTitle } : {}),
          ...(nextDescription !== undefined ? { description: nextDescription } : {}),
          ...(nextIconCover !== undefined ? { icon_cover: nextIconCover } : {}),
          ...(body.is_inline !== undefined ? { is_inline: body.is_inline } : {}),
          ...(body.is_locked !== undefined ? { is_locked: body.is_locked } : {}),
          actor_id: auth.botUserId,
        });
      }

      if (body.properties) {
        const byName = new Map(existing.properties.map((p) => [p.name.toLowerCase(), p]));
        const byId = new Map(existing.properties.map((p) => [p.id, p]));
        for (const [key, spec] of Object.entries(body.properties)) {
          const existingProp = byId.get(key) ?? byName.get(key.toLowerCase());
          if (spec === null) {
            if (existingProp && !existingProp.is_primary) {
              await deps.databasesService.deleteProperty(
                auth.workspaceId,
                col.id,
                existingProp.id,
                auth.botUserId,
              );
            }
            continue;
          }
          if (existingProp) {
            const newName =
              typeof spec['name'] === 'string' && spec['name'].trim().length > 0
                ? spec['name'].trim()
                : undefined;
            if (newName && newName !== existingProp.name) {
              await deps.databasesService.updateProperty(col.id, existingProp.id, {
                workspace_id: auth.workspaceId,
                name: newName,
                actor_id: auth.botUserId,
              });
            }
          } else {
            const parsed = notionSchemaEntryToYessonProperty(key, spec);
            if (!parsed.isTitle && parsed.input) {
              await deps.databasesService.addProperty(col.id, {
                workspace_id: auth.workspaceId,
                name: parsed.input.name,
                type: parsed.input.type,
                ...(parsed.input.config ? { config: parsed.input.config } : {}),
                is_visible: true,
                actor_id: auth.botUserId,
              });
            }
          }
        }
      }

      const fresh = await deps.databasesService.getCollection(auth.workspaceId, col.id);
      const blockRow = await deps.db
        .selectFrom('block')
        .select(['deleted_at', 'archived_at'])
        .where('id', '=', col.block_id)
        .executeTakeFirst();
      const inTrash = Boolean(blockRow?.deleted_at || blockRow?.archived_at);

      return asDataSource
        ? serializeCollectionToNotionDataSource(fresh, {
            baseUrl: deps.baseUrl,
            version,
            inTrash,
          })
        : serializeCollectionToNotionDatabase(fresh, {
            baseUrl: deps.baseUrl,
            version,
            inTrash,
          });
    };

    v1.patch<{ Params: { database_id: string } }>(
      '/v1/databases/:database_id',
      async (request, reply) => {
        const res = await handlePatchDatabaseOrDataSource(
          request.params.database_id,
          request.body,
          request.publicApiAuth!,
          request.notionVersion!,
          false,
        );
        return reply.status(200).send(res);
      },
    );

    const handleQueryDatabaseOrDataSource = async (
      rawId: string,
      rawBody: unknown,
      rawQuery: Record<string, unknown>,
      auth: ResolvedIntegrationAuth,
      version: NegotiatedNotionVersion,
      requestId: string,
      isDataSourceEndpoint: boolean,
    ) => {
      const col = await resolveCollectionByAnyId(deps.db, auth.workspaceId, rawId);
      if (!col) {
        throw new NotionApiError(
          404,
          'object_not_found',
          `Could not find ${isDataSourceEndpoint ? 'data_source' : 'database'} with ID: ${rawId}.`,
        );
      }
      await assertPageAcl(deps.permissionsService, auth, col.block_id, 'read', 'database');
      assertCapability(auth, 'read_content');

      const body = NotionQueryDatabaseRequestSchema.parse(rawBody ?? {});
      const detail = await deps.databasesService.getCollection(auth.workspaceId, col.id);
      const translated = translateNotionQuery(body.filter, body.sorts, detail.properties);
      const filterProps =
        body.filter_properties ?? parseFilterPropertiesParam(rawQuery['filter_properties']);

      const titleOnly =
        isDataSourceEndpoint &&
        version.defaultsToTitleOnlyOnQuery &&
        (!filterProps || filterProps.length === 0);

      const needsFallbackTimestamp =
        translated.fallbackTimestampFilters.length > 0 ||
        translated.fallbackTimestampSorts.length > 0;

      const listType =
        isDataSourceEndpoint && version.version !== '2022-06-28'
          ? 'page_or_data_source'
          : 'page_or_database';

      if (needsFallbackTimestamp) {
        const offset = decodeOffsetCursor(body.start_cursor);
        const rawRes = await deps.databasesService.queryCollection(
          col.id,
          {
            workspace_id: auth.workspaceId,
            ...(translated.filter ? { filter: translated.filter } : {}),
            ...(translated.sorts ? { sorts: translated.sorts } : {}),
            page_size: 1000,
            include_total: false,
            actor_id: auth.botUserId,
            timezone: 'UTC',
          },
          { actorId: auth.botUserId, enforceAcl: true },
        );
        const processed = applyFallbackTimestampFiltersAndSorts(
          rawRes.results,
          translated.fallbackTimestampFilters,
          translated.fallbackTimestampSorts,
        );
        const slice = processed.slice(offset, offset + body.page_size);
        const hasMore = offset + body.page_size < processed.length;
        return {
          object: 'list',
          results: slice.map((row) =>
            serializeYessonPageToNotion(row, {
              baseUrl: deps.baseUrl,
              version,
              propertyDefs: detail.properties,
              parentCollection: { id: col.id, block_id: col.block_id },
              filterProperties: filterProps,
              titleOnly,
            }),
          ),
          next_cursor: hasMore ? encodeOffsetCursor(offset + body.page_size) : null,
          has_more: hasMore,
          type: listType,
          [listType]: {},
          request_id: requestId,
        };
      }

      const queryRes = await deps.databasesService.queryCollection(
        col.id,
        {
          workspace_id: auth.workspaceId,
          ...(translated.filter ? { filter: translated.filter } : {}),
          ...(translated.sorts ? { sorts: translated.sorts } : {}),
          ...(body.start_cursor ? { cursor: body.start_cursor } : {}),
          page_size: body.page_size,
          include_total: false,
          actor_id: auth.botUserId,
          timezone: 'UTC',
        },
        { actorId: auth.botUserId, enforceAcl: true },
      );

      return {
        object: 'list',
        results: queryRes.results.map((row) =>
          serializeYessonPageToNotion(row, {
            baseUrl: deps.baseUrl,
            version,
            propertyDefs: detail.properties,
            parentCollection: { id: col.id, block_id: col.block_id },
            filterProperties: filterProps,
            titleOnly,
          }),
        ),
        next_cursor: queryRes.next_cursor,
        has_more: queryRes.has_more,
        type: listType,
        [listType]: {},
        request_id: requestId,
      };
    };

    v1.post<{ Params: { database_id: string }; Querystring: Record<string, unknown> }>(
      '/v1/databases/:database_id/query',
      async (request, reply) => {
        const res = await handleQueryDatabaseOrDataSource(
          request.params.database_id,
          request.body,
          request.query,
          request.publicApiAuth!,
          request.notionVersion!,
          request.id,
          false,
        );
        return reply.status(200).send(res);
      },
    );

    v1.get<{ Params: { data_source_id: string } }>(
      '/v1/data_sources/:data_source_id',
      async (request, reply) => {
        const auth = request.publicApiAuth!;
        const version = request.notionVersion!;
        const col = await resolveCollectionByAnyId(
          deps.db,
          auth.workspaceId,
          request.params.data_source_id,
        );
        if (!col) {
          throw new NotionApiError(
            404,
            'object_not_found',
            `Could not find data_source with ID: ${request.params.data_source_id}.`,
          );
        }
        await assertPageAcl(deps.permissionsService, auth, col.block_id, 'read', 'data_source');
        assertCapability(auth, 'read_content');

        const detail = await deps.databasesService.getCollection(auth.workspaceId, col.id);
        return reply.status(200).send(
          serializeCollectionToNotionDataSource(detail, {
            baseUrl: deps.baseUrl,
            version,
          }),
        );
      },
    );

    v1.patch<{ Params: { data_source_id: string } }>(
      '/v1/data_sources/:data_source_id',
      async (request, reply) => {
        const res = await handlePatchDatabaseOrDataSource(
          request.params.data_source_id,
          request.body,
          request.publicApiAuth!,
          request.notionVersion!,
          true,
        );
        return reply.status(200).send(res);
      },
    );

    v1.post<{ Params: { data_source_id: string }; Querystring: Record<string, unknown> }>(
      '/v1/data_sources/:data_source_id/query',
      async (request, reply) => {
        const res = await handleQueryDatabaseOrDataSource(
          request.params.data_source_id,
          request.body,
          request.query,
          request.publicApiAuth!,
          request.notionVersion!,
          request.id,
          true,
        );
        return reply.status(200).send(res);
      },
    );

    v1.get<{ Params: { data_source_id: string } }>(
      '/v1/data_sources/:data_source_id/templates',
      async (request, reply) => {
        const auth = request.publicApiAuth!;
        const col = await resolveCollectionByAnyId(
          deps.db,
          auth.workspaceId,
          request.params.data_source_id,
        );
        if (!col) {
          throw new NotionApiError(
            404,
            'object_not_found',
            `Could not find data_source with ID: ${request.params.data_source_id}.`,
          );
        }
        await assertPageAcl(deps.permissionsService, auth, col.block_id, 'read', 'data_source');
        assertCapability(auth, 'read_content');

        const query = parsePaginationQuery(request.query);
        const offset = decodeOffsetCursor(query.start_cursor);
        const templates = await deps.databasesService.listTemplates(auth.workspaceId, col.id);
        const slice = templates.slice(offset, offset + query.page_size);
        const hasMore = offset + query.page_size < templates.length;

        return reply.status(200).send({
          object: 'list',
          results: slice.map((t) => ({
            id: t.id,
            name: t.name,
            is_default: t.is_default,
          })),
          next_cursor: hasMore ? encodeOffsetCursor(offset + query.page_size) : null,
          has_more: hasMore,
          type: 'template',
          request_id: request.id,
        });
      },
    );

    // =========================================================================
    // SEARCH (`POST /v1/search`)
    // =========================================================================

    v1.post('/v1/search', async (request, reply) => {
      const auth = request.publicApiAuth!;
      const version = request.notionVersion!;
      assertCapability(auth, 'read_content');

      const body = NotionSearchRequestSchema.parse(request.body ?? {});
      const offset = decodeOffsetCursor(body.start_cursor);
      const sort = body.sort?.direction === 'ascending' ? 'edited_asc' : 'edited_desc';

      const filterValue = body.filter?.value;
      const blockTypes: Array<'page' | 'database' | 'row'> =
        filterValue === 'page'
          ? ['page', 'row']
          : filterValue === 'database' || filterValue === 'data_source'
            ? ['database']
            : ['page', 'database', 'row'];

      // Search strictly with `actorId: auth.botUserId, enforceAcl: true` so ZERO unauthorized objects leak
      const searchRes = await deps.searchAdapter.search(
        {
          workspace_id: auth.workspaceId,
          query: body.query,
          title_only: true,
          block_types: blockTypes,
          sort,
          limit: 500,
          offset: 0,
        },
        { actorId: auth.botUserId, enforceAcl: true },
      );

      const searchListType =
        version.version === '2022-06-28' ? 'page_or_database' : 'page_or_data_source';

      const candidateIds = searchRes.items.map((item) => item.page_id);
      if (candidateIds.length === 0) {
        return reply.status(200).send({
          object: 'list',
          results: [],
          next_cursor: null,
          has_more: false,
          type: searchListType,
          [searchListType]: {},
          request_id: request.id,
        });
      }

      const blocks = await deps.db
        .selectFrom('block')
        .selectAll()
        .where('workspace_id', '=', auth.workspaceId)
        .where('id', 'in', candidateIds)
        .where('deleted_at', 'is', null)
        .execute();

      const blockById = new Map<string, BlockRow>(blocks.map((b) => [b.id, b]));
      const orderedBlocks = candidateIds
        .map((id) => blockById.get(id))
        .filter((b): b is BlockRow => b !== undefined);

      const filteredBlocks = orderedBlocks.filter((b) => {
        if (!filterValue) return b.type === 'page' || b.type === 'row' || b.type === 'database';
        if (filterValue === 'page') return b.type === 'page' || b.type === 'row';
        return b.type === 'database';
      });

      const slice = filteredBlocks.slice(offset, offset + body.page_size);
      const hasMore = offset + body.page_size < filteredBlocks.length;
      const titleOnly =
        version.defaultsToTitleOnlyOnQuery &&
        (!body.filter_properties || body.filter_properties.length === 0);

      const results: unknown[] = [];
      for (const b of slice) {
        if (b.type === 'database') {
          const col = await resolveCollectionByAnyId(deps.db, auth.workspaceId, b.id);
          if (!col) continue;
          const detail = await deps.databasesService.getCollection(auth.workspaceId, col.id);
          results.push(
            filterValue === 'database'
              ? serializeCollectionToNotionDatabase(detail, { baseUrl: deps.baseUrl, version })
              : filterValue === 'data_source' || version.version !== '2022-06-28'
                ? serializeCollectionToNotionDataSource(detail, { baseUrl: deps.baseUrl, version })
                : serializeCollectionToNotionDatabase(detail, { baseUrl: deps.baseUrl, version }),
          );
        } else {
          const page = await deps.blocksService.getPage(auth.workspaceId, b.id);
          if (page.type === 'row') {
            const parentCol = await loadParentCollectionForRow(
              deps.db,
              deps.databasesService,
              auth.workspaceId,
              page.parent_id,
            );
            results.push(
              serializeYessonPageToNotion(page, {
                baseUrl: deps.baseUrl,
                version,
                ...(parentCol
                  ? {
                      propertyDefs: parentCol.detail.properties,
                      parentCollection: parentCol.collection,
                    }
                  : {}),
                filterProperties: body.filter_properties,
                titleOnly,
              }),
            );
          } else {
            results.push(
              serializeYessonPageToNotion(page, {
                baseUrl: deps.baseUrl,
                version,
                filterProperties: body.filter_properties,
                titleOnly,
              }),
            );
          }
        }
      }

      return reply.status(200).send({
        object: 'list',
        results,
        next_cursor: hasMore ? encodeOffsetCursor(offset + body.page_size) : null,
        has_more: hasMore,
        type: searchListType,
        [searchListType]: {},
        request_id: request.id,
      });
    });

    // =========================================================================
    // COMMENTS (`GET /v1/comments`, `POST /v1/comments`)
    // =========================================================================

    v1.get<{ Querystring: Record<string, unknown> }>('/v1/comments', async (request, reply) => {
      const auth = request.publicApiAuth!;
      const rawBlockId = request.query['block_id'] ?? request.query['page_id'];
      if (typeof rawBlockId !== 'string' || !rawBlockId.trim()) {
        throw new NotionApiError(400, 'validation_error', 'block_id query parameter is required');
      }
      const blockId = normalizeNotionUuid(rawBlockId, 'block_id');

      const target = await findBlockOwnerPage(deps.db, auth.workspaceId, blockId);
      if (!target) {
        throw new NotionApiError(
          404,
          'object_not_found',
          `Could not find block with ID: ${blockId}.`,
        );
      }

      // Zero-leak ACL check BEFORE capability check
      await assertPageAcl(deps.permissionsService, auth, target.pageId, 'read', 'block');
      assertCapability(auth, 'read_comments');

      const query = parsePaginationQuery(request.query);
      const offset = decodeOffsetCursor(query.start_cursor);

      const threadsRes = await deps.commentsService.listThreads(auth.workspaceId, target.pageId, {
        status: 'open',
        actorId: auth.botUserId,
        enforceAcl: true,
      });

      const relevantThreads =
        target.kind === 'inner_block'
          ? threadsRes.items.filter((t) => t.block_id === blockId)
          : threadsRes.items;

      const allComments = relevantThreads.flatMap((t) =>
        t.messages
          .filter((m) => m.deleted_at === null)
          .map((m) => serializeCommentMessageToNotion(t, m)),
      );

      const slice = allComments.slice(offset, offset + query.page_size);
      const hasMore = offset + query.page_size < allComments.length;

      return reply.status(200).send({
        object: 'list',
        results: slice,
        next_cursor: hasMore ? encodeOffsetCursor(offset + query.page_size) : null,
        has_more: hasMore,
        type: 'comment',
        comment: {},
        request_id: request.id,
      });
    });

    v1.post('/v1/comments', async (request, reply) => {
      const auth = request.publicApiAuth!;
      const body = NotionCreateCommentRequestSchema.parse(request.body);
      const plainBody = extractPlainTextFromRichText(normalizeRichTextInputs(body.rich_text));

      if (!plainBody.trim()) {
        throw new NotionApiError(400, 'validation_error', 'Comment rich_text cannot be empty');
      }

      if (body.discussion_id) {
        const discussionId = normalizeNotionUuid(body.discussion_id, 'discussion_id');
        const thread = await deps.db
          .selectFrom('comment_thread')
          .selectAll()
          .where('workspace_id', '=', auth.workspaceId)
          .where('id', '=', discussionId)
          .executeTakeFirst();
        if (!thread) {
          throw new NotionApiError(
            404,
            'object_not_found',
            `Could not find discussion with ID: ${discussionId}.`,
          );
        }

        await assertPageAcl(deps.permissionsService, auth, thread.page_id, 'comment', 'discussion');
        assertCapability(auth, 'insert_comments');

        const msg = await deps.commentsService.addReply(
          discussionId,
          {
            workspace_id: auth.workspaceId,
            body: plainBody,
            author_id: auth.botUserId,
            mentions: [],
            attachments: [],
          },
          auth.botUserId,
          true,
        );

        return reply
          .status(200)
          .send(
            serializeCommentMessageToNotion(
              { id: thread.id, page_id: thread.page_id, block_id: thread.block_id },
              msg,
            ),
          );
      }

      const pageId = normalizeNotionUuid(body.parent!.page_id, 'parent.page_id');
      await assertPageAcl(deps.permissionsService, auth, pageId, 'comment', 'page');
      assertCapability(auth, 'insert_comments');

      const createdThread = await deps.commentsService.createThread(
        pageId,
        {
          workspace_id: auth.workspaceId,
          anchor_type: 'page',
          quoted_text: '',
          body: plainBody,
          author_id: auth.botUserId,
          mentions: [],
          attachments: [],
        },
        auth.botUserId,
        true,
      );

      const firstMsg = createdThread.messages[0]!;
      return reply.status(200).send(serializeCommentMessageToNotion(createdThread, firstMsg));
    });

    // =========================================================================
    // BACKLINKS & LOCAL GRAPH NEIGHBORS (`/v1/pages/:page_id/backlinks`, `/v1/graph/neighbors`)
    // =========================================================================

    v1.get<{ Params: { page_id: string } }>(
      '/v1/pages/:page_id/backlinks',
      async (request, reply) => {
        const auth = request.publicApiAuth!;
        const pageId = normalizeNotionUuid(request.params.page_id, 'page_id');

        await assertPageAcl(deps.permissionsService, auth, pageId, 'read', 'page');
        assertCapability(auth, 'read_content');

        const backlinks = await deps.graphService.getBacklinks(
          auth.workspaceId,
          pageId,
          auth.botUserId,
        );

        return reply.status(200).send({
          object: 'list',
          target_page_id: backlinks.target_page_id,
          total: backlinks.total,
          results: backlinks.results,
          request_id: request.id,
        });
      },
    );

    v1.get<{ Querystring: Record<string, unknown> }>(
      '/v1/graph/neighbors',
      async (request, reply) => {
        const auth = request.publicApiAuth!;
        assertCapability(auth, 'read_content');

        const q = (request.query ?? {}) as Record<string, unknown>;
        const rawCenter = typeof q['center_id'] === 'string' ? q['center_id'] : '';
        if (!rawCenter) {
          throw new NotionApiError(
            400,
            'validation_error',
            'center_id query parameter is required',
          );
        }
        const centerId = normalizeNotionUuid(rawCenter, 'center_id');
        await assertPageAcl(deps.permissionsService, auth, centerId, 'read', 'page');

        let depth = 1;
        if (q['depth'] !== undefined && q['depth'] !== '') {
          const parsed = Number(q['depth']);
          if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3) {
            throw new NotionApiError(
              400,
              'validation_error',
              'depth must be an integer between 1 and 3',
            );
          }
          depth = parsed;
        }

        const rawDir =
          typeof q['direction'] === 'string' ? q['direction'].trim().toLowerCase() : 'both';
        let direction: 'both' | 'incoming' | 'outgoing' = 'both';
        if (rawDir === 'in' || rawDir === 'incoming') {
          direction = 'incoming';
        } else if (rawDir === 'out' || rawDir === 'outgoing') {
          direction = 'outgoing';
        } else if (rawDir !== 'both' && rawDir !== '') {
          throw new NotionApiError(
            400,
            'validation_error',
            `Invalid direction "${rawDir}". Expected both, in/incoming, or out/outgoing.`,
          );
        }

        const graph = await deps.graphService.getGraph({
          workspace_id: auth.workspaceId,
          actor_id: auth.botUserId,
          center_id: centerId,
          depth,
          direction,
          include_orphans: false,
        });

        return reply.status(200).send({
          ...graph,
          request_id: request.id,
        });
      },
    );

    // =========================================================================
    // PROGRESSIVE RETRIEVAL (`/v1/retrieval/*` — MS-20 Part 1)
    // =========================================================================
    registerPublicRetrievalRoutes(v1, deps);
  });
}
