import {
  type DuplicatePublicPageRequest,
  type DuplicatePublicPageResponse,
  type EditPublicPageContentRequest,
  type EffectiveSecurityPolicy,
  PUBLIC_SLUG_RESERVED,
  type PublicBreadcrumbItem,
  type PublicCommentRequest,
  type PublicPageHeaderConfig,
  type PublicPageViewResponse,
  type PublicSubpageSummary,
  type PublicSubtreeSearchHit,
  type PublicSubtreeSearchResponse,
  type PublishPageRequest,
  type PublishedPage,
  createUuidV7,
} from '@yesson/contracts';
import { type Kysely, type Transaction, sql } from 'kysely';
import * as Y from 'yjs';
import type { BlockRow, Database, PublishedPageRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { buildSignedBlobUrl, signBlobAccessToken } from '../media/blobs.js';
import type { PermissionsService } from '../permissions/service.js';
import {
  collectEmbeddedCollectionIdsFromYDoc,
  escapeHtml,
  extractBlockIconAndCover,
  loadHydratedYDoc,
  renderCollectionSnapshotHtml,
  renderPrintHtmlDocument,
  renderYDocToHtmlBody,
} from '../portability/yjs-html-renderer.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import { toIso } from '../../lib/helpers.js';

function toNullableIso(value: Date | string | null): string | null {
  return value === null ? null : toIso(value);
}

function parseHeaderConfig(raw: unknown): PublicPageHeaderConfig {
  const obj =
    typeof raw === 'string'
      ? (() => {
          try {
            return JSON.parse(raw) as Record<string, unknown>;
          } catch {
            return {};
          }
        })()
      : raw && typeof raw === 'object'
        ? (raw as Record<string, unknown>)
        : {};
  return {
    show_icon: obj['show_icon'] !== false,
    show_breadcrumbs: obj['show_breadcrumbs'] !== false,
    show_search: obj['show_search'] !== false,
  };
}

function slugifyTitle(title: string, blockId: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 56);
  const suffix = blockId.replace(/-/g, '').slice(-6).toLowerCase();
  const candidate = base.length >= 2 ? `${base}-${suffix}` : `page-${suffix}`;
  return PUBLIC_SLUG_RESERVED.has(candidate) ? `p-${candidate}` : candidate;
}

function serializePublishedPage(row: PublishedPageRow, pageTitle?: string): PublishedPage {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    block_id: row.block_id,
    ...(pageTitle !== undefined ? { page_title: pageTitle } : {}),
    slug: row.slug,
    public_url: `/public/${row.slug}`,
    is_published: row.is_published,
    include_subpages: row.include_subpages,
    allow_editing: row.allow_editing,
    allow_comments: row.allow_comments,
    allow_duplicate_as_template: row.allow_duplicate_as_template,
    allow_search_indexing: row.allow_search_indexing,
    expires_at: toNullableIso(row.expires_at),
    header_config: parseHeaderConfig(row.header_config),
    published_by: row.published_by,
    published_at: toIso(row.published_at),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

interface ResolvedPublishedSubtree {
  publish: PublishedPageRow;
  effectivePolicy: EffectiveSecurityPolicy;
  rootBlock: BlockRow;
  blocksById: Map<string, BlockRow>;
  orderedBlocks: BlockRow[];
  targetBlock: BlockRow;
}

export interface PublishServiceOptions {
  usercontentOrigin?: string;
  blobSignedUrlTtlSeconds?: number;
}

export class PublishService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly permissionsService: PermissionsService,
    private readonly securityPolicyService: SecurityPolicyService,
    private readonly authSecret?: string,
    private readonly options: PublishServiceOptions = {},
  ) {}

  private async appendOutbox(
    workspaceId: string,
    eventType: string,
    payload: Record<string, unknown>,
    db: Kysely<Database> = this.db,
  ): Promise<void> {
    await db
      .insertInto('event_outbox')
      .values({
        workspace_id: workspaceId,
        event_type: eventType,
        actor_id: typeof payload['actor_id'] === 'string' ? payload['actor_id'] : null,
        payload: JSON.stringify(payload),
      })
      .execute();
  }

  async getPagePublishState(
    workspaceId: string,
    blockId: string,
    actorId: string | null,
  ): Promise<{ published: PublishedPage | null; effective_policy: EffectiveSecurityPolicy }> {
    await this.permissionsService.assertCan(workspaceId, blockId, actorId, 'read');

    const block = await this.db
      .selectFrom('block')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', blockId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();

    if (!block) {
      throw new HttpError(404, 'not_found', `Page ${blockId} not found`);
    }

    const [row, effectivePolicy] = await Promise.all([
      this.db
        .selectFrom('published_page')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('block_id', '=', blockId)
        .executeTakeFirst(),
      this.securityPolicyService.resolveEffectivePolicyForBlock(workspaceId, blockId),
    ]);

    return {
      published: row ? serializePublishedPage(row, block.title) : null,
      effective_policy: effectivePolicy,
    };
  }

  async publishOrUpdatePage(
    workspaceId: string,
    blockId: string,
    input: PublishPageRequest,
    actorId: string | null,
  ): Promise<PublishedPage> {
    await this.permissionsService.assertCan(workspaceId, blockId, actorId, 'share');

    const block = await this.db
      .selectFrom('block')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', blockId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();

    if (!block) {
      throw new HttpError(404, 'not_found', `Page ${blockId} not found`);
    }

    const nextIsPublished = input.is_published ?? true;
    if (nextIsPublished) {
      await this.securityPolicyService.assertPublicSharingAllowed(workspaceId, blockId);
    }

    try {
      return await this.db
        .transaction()
        .execute((trx) => this.savePublishedPage(trx, block, input, actorId, nextIsPublished));
    } catch (err) {
      // Another page took the same address between the check and the save
      const pgError = err as { code?: string; constraint?: string };
      if (pgError.code === '23505' && pgError.constraint === 'uq_published_page_slug_lower') {
        throw new HttpError(409, 'conflict', 'Public URL slug is already in use');
      }
      throw err;
    }
  }

  /** Requests for the same page run one at a time, so each one sees what the previous one saved. */
  private async savePublishedPage(
    trx: Transaction<Database>,
    block: BlockRow,
    input: PublishPageRequest,
    actorId: string | null,
    nextIsPublished: boolean,
  ): Promise<PublishedPage> {
    const workspaceId = block.workspace_id;
    const blockId = block.id;
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`published_page:${blockId}`}))`.execute(trx);

    const existing = await trx
      .selectFrom('published_page')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', blockId)
      .executeTakeFirst();

    const desiredSlug = (
      input.slug ??
      existing?.slug ??
      slugifyTitle(block.title, block.id)
    ).toLowerCase();

    if (PUBLIC_SLUG_RESERVED.has(desiredSlug)) {
      throw new HttpError(400, 'validation_error', `Slug "${desiredSlug}" is reserved`);
    }

    const slugConflict = await trx
      .selectFrom('published_page')
      .select(['id'])
      .where(sql<boolean>`lower(slug) = ${desiredSlug}`)
      .executeTakeFirst();

    if (slugConflict && slugConflict.id !== existing?.id) {
      throw new HttpError(409, 'conflict', `Public URL slug "${desiredSlug}" is already in use`);
    }

    const now = new Date();
    const prevHeader = existing ? parseHeaderConfig(existing.header_config) : parseHeaderConfig({});
    const mergedHeader: PublicPageHeaderConfig = {
      show_icon: input.header_config?.show_icon ?? prevHeader.show_icon,
      show_breadcrumbs: input.header_config?.show_breadcrumbs ?? prevHeader.show_breadcrumbs,
      show_search: input.header_config?.show_search ?? prevHeader.show_search,
    };

    const nextExpiresAt =
      input.expires_at === undefined
        ? (existing?.expires_at ?? null)
        : input.expires_at === null
          ? null
          : new Date(input.expires_at);

    let saved: PublishedPageRow;
    let eventType: 'public_page.published' | 'public_page.updated' | 'public_page.unpublished';

    if (existing) {
      saved = await trx
        .updateTable('published_page')
        .set({
          slug: desiredSlug,
          is_published: nextIsPublished,
          include_subpages: input.include_subpages ?? existing.include_subpages,
          allow_editing: input.allow_editing ?? existing.allow_editing,
          allow_comments: input.allow_comments ?? existing.allow_comments,
          allow_duplicate_as_template:
            input.allow_duplicate_as_template ?? existing.allow_duplicate_as_template,
          allow_search_indexing: input.allow_search_indexing ?? existing.allow_search_indexing,
          expires_at: nextExpiresAt,
          header_config: JSON.stringify(mergedHeader),
          ...(nextIsPublished && !existing.is_published ? { published_at: now } : {}),
          updated_at: now,
        })
        .where('id', '=', existing.id)
        .returningAll()
        .executeTakeFirstOrThrow();

      eventType = !nextIsPublished
        ? 'public_page.unpublished'
        : !existing.is_published
          ? 'public_page.published'
          : 'public_page.updated';
    } else {
      const id = createUuidV7();
      saved = await trx
        .insertInto('published_page')
        .values({
          id,
          workspace_id: workspaceId,
          block_id: blockId,
          slug: desiredSlug,
          is_published: nextIsPublished,
          include_subpages: input.include_subpages ?? true,
          allow_editing: input.allow_editing ?? false,
          allow_comments: input.allow_comments ?? false,
          allow_duplicate_as_template: input.allow_duplicate_as_template ?? false,
          allow_search_indexing: input.allow_search_indexing ?? false,
          expires_at: nextExpiresAt,
          header_config: JSON.stringify(mergedHeader),
          published_by: actorId,
          published_at: now,
          created_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      eventType = nextIsPublished ? 'public_page.published' : 'public_page.unpublished';
    }

    await this.appendOutbox(
      workspaceId,
      eventType,
      {
        workspace_id: workspaceId,
        block_id: blockId,
        slug: saved.slug,
        actor_id: actorId,
        is_published: saved.is_published,
        allow_search_indexing: saved.allow_search_indexing,
        allow_duplicate_as_template: saved.allow_duplicate_as_template,
      },
      trx,
    );

    return serializePublishedPage(saved, block.title);
  }

  async unpublishPage(
    workspaceId: string,
    blockId: string,
    actorId: string | null,
  ): Promise<PublishedPage> {
    await this.permissionsService.assertCan(workspaceId, blockId, actorId, 'share');

    const existing = await this.db
      .selectFrom('published_page')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', blockId)
      .executeTakeFirst();

    if (!existing) {
      throw new HttpError(404, 'not_found', `No published page record found for block ${blockId}`);
    }

    const updated = await this.db
      .updateTable('published_page')
      .set({
        is_published: false,
        updated_at: new Date(),
      })
      .where('id', '=', existing.id)
      .returningAll()
      .executeTakeFirstOrThrow();

    await this.appendOutbox(workspaceId, 'public_page.unpublished', {
      workspace_id: workspaceId,
      block_id: blockId,
      slug: updated.slug,
      actor_id: actorId,
    });

    const block = await this.db
      .selectFrom('block')
      .select(['title'])
      .where('id', '=', blockId)
      .executeTakeFirst();

    return serializePublishedPage(updated, block?.title);
  }

  async listWorkspacePublishedPages(
    workspaceId: string,
    actorId: string | null,
  ): Promise<PublishedPage[]> {
    const actor = await this.permissionsService.resolveActor(workspaceId, actorId);
    if (!actor.isLegacyOpenWorkspace && !actor.workspaceRole) {
      throw new HttpError(403, 'forbidden', 'Workspace membership required');
    }

    const rows = await this.db
      .selectFrom('published_page')
      .innerJoin('block', 'block.id', 'published_page.block_id')
      .select([
        'published_page.id',
        'published_page.workspace_id',
        'published_page.block_id',
        'published_page.slug',
        'published_page.is_published',
        'published_page.include_subpages',
        'published_page.allow_editing',
        'published_page.allow_comments',
        'published_page.allow_duplicate_as_template',
        'published_page.allow_search_indexing',
        'published_page.expires_at',
        'published_page.header_config',
        'published_page.published_by',
        'published_page.published_at',
        'published_page.created_at',
        'published_page.updated_at',
        'block.title as page_title',
      ])
      .where('published_page.workspace_id', '=', workspaceId)
      .where('published_page.is_published', '=', true)
      .where('block.deleted_at', 'is', null)
      .orderBy('published_page.updated_at', 'desc')
      .execute();

    if (rows.length === 0) return [];
    const readable = await this.permissionsService.getReadableBlockIds(
      workspaceId,
      actorId,
      rows.map((r) => r.block_id),
    );

    return rows
      .filter((r) => readable.has(r.block_id))
      .map((r) => serializePublishedPage(r, r.page_title));
  }

  /**
   * Resolves a public slug and computes the STRICT zero-leak published subtree.
   * Never leaks trashed pages, restricted children (`restrict_access = true`),
   * children in private/public-disabled teamspaces, expired slugs, or workspace-disabled shares.
   */
  async resolvePublishedSubtree(
    slug: string,
    requestedPageId?: string | null,
  ): Promise<ResolvedPublishedSubtree> {
    const normalizedSlug = slug.trim().toLowerCase();
    const pub = await this.db
      .selectFrom('published_page')
      .selectAll()
      .where(sql<boolean>`lower(slug) = ${normalizedSlug}`)
      .where('is_published', '=', true)
      .executeTakeFirst();

    if (!pub) {
      throw new HttpError(404, 'not_found', 'Public page not found');
    }

    if (pub.expires_at !== null && new Date(pub.expires_at).getTime() <= Date.now()) {
      throw new HttpError(410, 'not_found', 'This public page link has expired', {
        reason: 'public_page_expired',
      });
    }

    const effectivePolicy = await this.securityPolicyService.resolveEffectivePolicyForBlock(
      pub.workspace_id,
      pub.block_id,
    );
    if (effectivePolicy.disable_public_page_sharing) {
      // Strictly return 404 with zero metadata so disabled public pages never leak existence
      throw new HttpError(404, 'not_found', 'Public page not found');
    }

    const rootBlock = await this.db
      .selectFrom('block')
      .selectAll()
      .where('workspace_id', '=', pub.workspace_id)
      .where('id', '=', pub.block_id)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();

    if (!rootBlock) {
      throw new HttpError(404, 'not_found', 'Public page not found');
    }

    const blocksById = new Map<string, BlockRow>();
    const orderedBlocks: BlockRow[] = [rootBlock];
    blocksById.set(rootBlock.id, rootBlock);

    if (pub.include_subpages) {
      // Fetch candidate subtree strictly excluding deleted and restrict_access=true branches
      const cteResult = await sql<BlockRow>`
        WITH RECURSIVE pub_tree AS (
          SELECT b.*
          FROM block b
          WHERE b.workspace_id = ${pub.workspace_id}::uuid
            AND b.id = ${rootBlock.id}::uuid
            AND b.deleted_at IS NULL
          UNION ALL
          SELECT c.*
          FROM block c
          INNER JOIN pub_tree p ON c.parent_id = p.id
          WHERE c.workspace_id = ${pub.workspace_id}::uuid
            AND c.deleted_at IS NULL
            AND c.restrict_access = false
        )
        SELECT * FROM pub_tree
        ORDER BY sort_key ASC, created_at ASC
      `.execute(this.db);

      // Load teamspace policies/visibility to filter out any private or public-disabled child teamspaces
      const teamspaceIds = Array.from(
        new Set(
          cteResult.rows
            .map((r) => r.teamspace_id)
            .filter((id): id is string => Boolean(id) && id !== rootBlock.teamspace_id),
        ),
      );
      const blockedTeamspaces = new Set<string>();
      if (teamspaceIds.length > 0) {
        const tsRows = await this.db
          .selectFrom('teamspace')
          .select(['id', 'visibility', 'security_policy'])
          .where('workspace_id', '=', pub.workspace_id)
          .where('id', 'in', teamspaceIds)
          .execute();
        for (const ts of tsRows) {
          const tsPol =
            ts.security_policy && typeof ts.security_policy === 'object'
              ? (ts.security_policy as Record<string, unknown>)
              : {};
          if (ts.visibility === 'private' || tsPol['disable_public_page_sharing'] === true) {
            blockedTeamspaces.add(ts.id);
          }
        }
      }

      // BFS from rootBlock so blocking any child also blocks all of its descendants
      const childrenByParent = new Map<string, BlockRow[]>();
      for (const row of cteResult.rows) {
        if (row.id === rootBlock.id) continue;
        if (!row.parent_id) continue;
        const list = childrenByParent.get(row.parent_id) ?? [];
        list.push(row);
        childrenByParent.set(row.parent_id, list);
      }

      const queue: BlockRow[] = [rootBlock];
      while (queue.length > 0) {
        const current = queue.shift()!;
        const kids = childrenByParent.get(current.id) ?? [];
        for (const child of kids) {
          if (child.restrict_access) continue;
          if (child.teamspace_id && blockedTeamspaces.has(child.teamspace_id)) continue;
          if (blocksById.has(child.id)) continue;
          blocksById.set(child.id, child);
          orderedBlocks.push(child);
          queue.push(child);
        }
      }
    }

    const targetId = requestedPageId ?? rootBlock.id;
    const targetBlock = blocksById.get(targetId);
    if (!targetBlock) {
      throw new HttpError(404, 'not_found', 'Public page not found');
    }

    return {
      publish: pub,
      effectivePolicy,
      rootBlock,
      blocksById,
      orderedBlocks,
      targetBlock,
    };
  }

  private buildBreadcrumbs(
    rootBlock: BlockRow,
    targetBlock: BlockRow,
    blocksById: Map<string, BlockRow>,
  ): PublicBreadcrumbItem[] {
    const chain: PublicBreadcrumbItem[] = [];
    let cursor: BlockRow | undefined = targetBlock;
    const visited = new Set<string>();
    while (cursor && !visited.has(cursor.id)) {
      visited.add(cursor.id);
      const { icon } = extractBlockIconAndCover(cursor);
      chain.unshift({
        id: cursor.id,
        title: cursor.title,
        icon,
      });
      if (cursor.id === rootBlock.id) break;
      cursor = cursor.parent_id ? blocksById.get(cursor.parent_id) : undefined;
    }
    return chain;
  }

  private async loadPublicDatabaseSnapshots(
    workspaceId: string,
    embeddedCollectionIds: readonly string[],
    fullPageBlockId: string | null,
    publishedBlocksById: ReadonlyMap<string, BlockRow>,
  ): Promise<{ byCollectionId: Map<string, string>; fullPageDbHtml: string | null }> {
    const byCollectionId = new Map<string, string>();
    let fullPageDbHtml: string | null = null;
    if (embeddedCollectionIds.length === 0 && !fullPageBlockId) {
      return { byCollectionId, fullPageDbHtml };
    }

    const matchedCollections = await this.db
      .selectFrom('collection')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where((eb) => {
        const clauses = [];
        if (embeddedCollectionIds.length > 0) {
          clauses.push(eb('id', 'in', embeddedCollectionIds as string[]));
        }
        if (fullPageBlockId) {
          clauses.push(eb('block_id', '=', fullPageBlockId));
        }
        return eb.or(clauses);
      })
      .execute();

    if (matchedCollections.length === 0) {
      return { byCollectionId, fullPageDbHtml };
    }

    // Load container blocks for all matched collections to enforce subtree/publish/teamspace/restrict_access ACLs (BUG-035)
    const containerBlockIds = matchedCollections.map((c) => c.block_id);
    const containerBlocks = await this.db
      .selectFrom('block')
      .select(['id', 'parent_id', 'teamspace_id', 'restrict_access', 'deleted_at'])
      .where('workspace_id', '=', workspaceId)
      .where('id', 'in', containerBlockIds)
      .where('deleted_at', 'is', null)
      .execute();
    const containerById = new Map(containerBlocks.map((b) => [b.id, b]));

    // Check private/public-sharing-disabled teamspaces
    const tsIds = Array.from(
      new Set(
        containerBlocks
          .map((b) => b.teamspace_id)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    );
    const blockedTeamspaces = new Set<string>();
    if (tsIds.length > 0) {
      const tsRows = await this.db
        .selectFrom('teamspace')
        .select(['id', 'visibility', 'security_policy'])
        .where('workspace_id', '=', workspaceId)
        .where('id', 'in', tsIds)
        .execute();
      for (const ts of tsRows) {
        const tsPol =
          ts.security_policy && typeof ts.security_policy === 'object'
            ? (ts.security_policy as Record<string, unknown>)
            : {};
        if (ts.visibility === 'private' || tsPol['disable_public_page_sharing'] === true) {
          blockedTeamspaces.add(ts.id);
        }
      }
    }

    // Check which collections outside the current published subtree are explicitly published themselves
    const outsideSubtreeBlockIds = containerBlocks
      .filter(
        (b) =>
          !publishedBlocksById.has(b.id) &&
          !(b.parent_id !== null && publishedBlocksById.has(b.parent_id)),
      )
      .map((b) => b.id);
    const independentlyPublishedBlockIds = new Set<string>();
    if (outsideSubtreeBlockIds.length > 0) {
      const pubRows = await this.db
        .selectFrom('published_page')
        .select(['block_id', 'expires_at'])
        .where('workspace_id', '=', workspaceId)
        .where('block_id', 'in', outsideSubtreeBlockIds)
        .where('is_published', '=', true)
        .execute();
      const nowMs = Date.now();
      for (const pr of pubRows) {
        if (pr.expires_at === null || new Date(pr.expires_at).getTime() > nowMs) {
          independentlyPublishedBlockIds.add(pr.block_id);
        }
      }
    }

    for (const col of matchedCollections) {
      const container = containerById.get(col.block_id);
      if (!container) continue;

      const isInSubtree =
        publishedBlocksById.has(container.id) ||
        (container.parent_id !== null && publishedBlocksById.has(container.parent_id));
      const isIndependentlyPublished = independentlyPublishedBlockIds.has(container.id);
      if (!isInSubtree && !isIndependentlyPublished) {
        continue;
      }

      // Never expose restricted container blocks or collections inside private/sharing-disabled teamspaces
      if (container.restrict_access && container.id !== fullPageBlockId) {
        continue;
      }
      if (container.teamspace_id && blockedTeamspaces.has(container.teamspace_id)) {
        continue;
      }

      const colPolicy = await this.securityPolicyService.resolveEffectivePolicyForBlock(
        workspaceId,
        container.id,
      );
      if (colPolicy.disable_public_page_sharing) {
        continue;
      }

      const [propDefs, rowBlocks] = await Promise.all([
        this.db
          .selectFrom('property_def')
          .selectAll()
          .where('workspace_id', '=', workspaceId)
          .where('collection_id', '=', col.id)
          .where('is_visible', '=', true)
          .orderBy(sql`sort_key COLLATE "C"`, 'asc')
          .orderBy('id', 'asc')
          .execute(),
        this.db
          .selectFrom('block')
          .select(['id', 'title', 'properties'])
          .where('workspace_id', '=', workspaceId)
          .where('parent_id', '=', col.block_id)
          .where('type', '=', 'row')
          .where('deleted_at', 'is', null)
          .where('restrict_access', '=', false)
          .orderBy(sql`sort_key COLLATE "C"`, 'asc')
          .orderBy('id', 'asc')
          .limit(500)
          .execute(),
      ]);

      const snapshotHtml = renderCollectionSnapshotHtml({
        title: col.title,
        properties: propDefs.map((p) => ({
          id: p.id,
          name: p.name,
          type: p.type,
          config: (p.config as Record<string, unknown>) ?? {},
        })),
        rows: rowBlocks.map((r) => ({
          id: r.id,
          title: r.title,
          properties: (r.properties as Record<string, unknown>) ?? {},
        })),
      });

      byCollectionId.set(col.id, snapshotHtml);
      if (fullPageBlockId && col.block_id === fullPageBlockId) {
        fullPageDbHtml = snapshotHtml;
      }
    }

    return { byCollectionId, fullPageDbHtml };
  }

  async getPublicPageBySlug(
    slug: string,
    options: { pageId?: string | null; actorId?: string | null } = {},
  ): Promise<PublicPageViewResponse> {
    const resolved = await this.resolvePublishedSubtree(slug, options.pageId);
    const { publish, effectivePolicy, rootBlock, blocksById, orderedBlocks, targetBlock } =
      resolved;

    const ydoc = await loadHydratedYDoc(this.db, publish.workspace_id, targetBlock.id);
    const embeddedCollectionIds = collectEmbeddedCollectionIdsFromYDoc(ydoc);
    const dbSnapshots = await this.loadPublicDatabaseSnapshots(
      publish.workspace_id,
      embeddedCollectionIds,
      targetBlock.type === 'database' ? targetBlock.id : null,
      blocksById,
    );

    const bodyHtml = renderYDocToHtmlBody(ydoc, {
      redactUnpublishedLinks: true,
      resolvePageLink: (linkedBlockId) => {
        const match = blocksById.get(linkedBlockId);
        if (!match) return null;
        const href =
          match.id === rootBlock.id
            ? `/public/${publish.slug}`
            : `/public/${publish.slug}?page_id=${match.id}`;
        return { href, label: match.title };
      },
      resolveBlobSrc: (blobId) => {
        if (!this.authSecret) {
          return `/internal/blobs/${blobId}`;
        }
        if (this.options.usercontentOrigin) {
          return buildSignedBlobUrl(
            {
              blobId,
              workspaceId: publish.workspace_id,
              usercontentOrigin: this.options.usercontentOrigin,
              ...(this.options.blobSignedUrlTtlSeconds !== undefined
                ? { expiresInSeconds: this.options.blobSignedUrlTtlSeconds }
                : {}),
            },
            this.authSecret,
          );
        }
        return `/internal/blobs/${blobId}?token=${encodeURIComponent(
          signBlobAccessToken({ blobId, workspaceId: publish.workspace_id }, this.authSecret),
        )}`;
      },
      resolveDatabaseHtml: (cid) => dbSnapshots.byCollectionId.get(cid) ?? null,
    });
    const html = [dbSnapshots.fullPageDbHtml, bodyHtml].filter(Boolean).join('\n');

    const breadcrumbs = this.buildBreadcrumbs(rootBlock, targetBlock, blocksById);
    const children: PublicSubpageSummary[] = orderedBlocks
      .filter((b) => b.parent_id === targetBlock.id)
      .map((b) => {
        const { icon } = extractBlockIconAndCover(b);
        return {
          id: b.id,
          title: b.title,
          icon,
          updated_at: toIso(b.updated_at),
        };
      });

    const isLoggedIn = Boolean(options.actorId);
    const robotsMeta = publish.allow_search_indexing ? 'index, follow' : 'noindex, nofollow';

    return {
      publish: {
        slug: publish.slug,
        root_block_id: publish.block_id,
        include_subpages: publish.include_subpages,
        allow_editing: publish.allow_editing,
        allow_comments: publish.allow_comments,
        allow_duplicate_as_template: publish.allow_duplicate_as_template,
        allow_search_indexing: publish.allow_search_indexing,
        expires_at: toNullableIso(publish.expires_at),
        header_config: parseHeaderConfig(publish.header_config),
      },
      page: {
        id: targetBlock.id,
        title: targetBlock.title,
        icon_cover: (targetBlock.icon_cover as Record<string, unknown>) ?? {},
        page_settings: (targetBlock.page_settings as Record<string, unknown>) ?? {},
        html,
        updated_at: toIso(targetBlock.updated_at),
      },
      breadcrumbs,
      children,
      robots_meta: robotsMeta,
      viewer_capabilities: {
        can_edit: Boolean(publish.allow_editing && isLoggedIn && !targetBlock.is_locked),
        can_comment: Boolean(publish.allow_comments && isLoggedIn),
        can_duplicate: Boolean(
          publish.allow_duplicate_as_template &&
          !effectivePolicy.disable_duplicate_to_other_workspaces,
        ),
      },
    };
  }

  async renderPublicPageHtmlDocument(
    slug: string,
    options: { pageId?: string | null; actorId?: string | null } = {},
  ): Promise<{ html: string; robotsMeta: 'index, follow' | 'noindex, nofollow' }> {
    const data = await this.getPublicPageBySlug(slug, options);
    const headerConfig = data.publish.header_config;
    const iconRaw =
      typeof data.page.icon_cover['icon'] === 'string' ? data.page.icon_cover['icon'] : null;
    const breadcrumbHtml =
      headerConfig.show_breadcrumbs && data.breadcrumbs.length > 0
        ? `<nav aria-label="Breadcrumb" style="padding:10px 24px;border-bottom:1px solid #ececec;font-size:13px;color:#555;">${data.breadcrumbs
            .map((b, idx) => {
              const href =
                idx === 0
                  ? `/public/${data.publish.slug}`
                  : `/public/${data.publish.slug}?page_id=${b.id}`;
              return `<a href="${escapeHtml(href)}" style="color:inherit;text-decoration:none;">${escapeHtml(b.title)}</a>`;
            })
            .join(' / ')}</nav>`
        : '';

    const childrenHtml =
      data.children.length > 0
        ? `<section style="margin-top:28px;padding-top:16px;border-top:1px solid #ececec;"><h3 style="font-size:14px;color:#6b7280;margin:0 0 8px;">Sub-pages</h3><ul style="list-style:none;padding:0;margin:0;">${data.children
            .map(
              (c) =>
                `<li style="margin:6px 0;"><a href="/public/${escapeHtml(data.publish.slug)}?page_id=${escapeHtml(c.id)}">📄 ${escapeHtml(c.title)}</a></li>`,
            )
            .join('')}</ul></section>`
        : '';

    const html = renderPrintHtmlDocument({
      title: data.page.title,
      icon: headerConfig.show_icon ? iconRaw : null,
      bodyHtml: `${data.page.html}${childrenHtml}`,
      robotsMeta: data.robots_meta,
      extraHeaderHtml: breadcrumbHtml,
    });

    return { html, robotsMeta: data.robots_meta };
  }

  async searchPublicSubtree(
    slug: string,
    query: string,
    limit = 20,
  ): Promise<PublicSubtreeSearchResponse> {
    const resolved = await this.resolvePublishedSubtree(slug);
    const headerConfig = parseHeaderConfig(resolved.publish.header_config);
    if (!headerConfig.show_search) {
      throw new HttpError(403, 'forbidden', 'Search is disabled for this public page');
    }

    const subtreeIds = resolved.orderedBlocks.map((b) => b.id);
    if (subtreeIds.length === 0) {
      return { slug: resolved.publish.slug, query, total: 0, hits: [] };
    }

    const projections = await this.db
      .selectFrom('block_projection')
      .select(['page_block_id', 'plain_text'])
      .where('workspace_id', '=', resolved.publish.workspace_id)
      .where('page_block_id', 'in', subtreeIds)
      .orderBy('position', 'asc')
      .execute();

    const textByBlockId = new Map<string, string>();
    for (const p of projections) {
      const prev = textByBlockId.get(p.page_block_id) ?? '';
      textByBlockId.set(p.page_block_id, prev ? `${prev}\n${p.plain_text}` : p.plain_text);
    }
    const needle = query.trim().toLowerCase();
    const hits: PublicSubtreeSearchHit[] = [];

    for (const block of resolved.orderedBlocks) {
      const plain = textByBlockId.get(block.id) ?? '';
      const titleIdx = block.title.toLowerCase().indexOf(needle);
      const bodyIdx = plain.toLowerCase().indexOf(needle);
      if (titleIdx === -1 && bodyIdx === -1) continue;

      let snippet = plain.slice(0, 140);
      if (bodyIdx >= 0) {
        const start = Math.max(0, bodyIdx - 40);
        const end = Math.min(plain.length, bodyIdx + needle.length + 80);
        snippet = `${start > 0 ? '...' : ''}${plain.slice(start, end)}${end < plain.length ? '...' : ''}`;
      }

      const breadcrumbs = this.buildBreadcrumbs(resolved.rootBlock, block, resolved.blocksById);
      hits.push({
        block_id: block.id,
        title: block.title,
        snippet: snippet || block.title,
        breadcrumb_titles: breadcrumbs.map((b) => b.title),
      });
    }

    const sliced = hits.slice(0, limit);
    return {
      slug: resolved.publish.slug,
      query,
      total: hits.length,
      hits: sliced,
    };
  }

  async duplicatePublicPageAsTemplate(
    slug: string,
    input: DuplicatePublicPageRequest,
    actorId: string | null,
  ): Promise<DuplicatePublicPageResponse> {
    if (!actorId) {
      throw new HttpError(401, 'unauthorized', 'Sign in to duplicate a public page as a template');
    }

    const resolved = await this.resolvePublishedSubtree(slug);
    const { publish, orderedBlocks } = resolved;

    if (!publish.allow_duplicate_as_template) {
      throw new HttpError(
        403,
        'forbidden',
        'Duplicating as a template is not enabled for this public page',
      );
    }

    const targetWorkspaceId = input.target_workspace_id;
    if (targetWorkspaceId !== publish.workspace_id) {
      await this.securityPolicyService.assertCrossWorkspaceDuplicateAllowed(
        publish.workspace_id,
        publish.block_id,
      );
    }

    const targetWs = await this.db
      .selectFrom('workspace')
      .select('id')
      .where('id', '=', targetWorkspaceId)
      .executeTakeFirst();
    if (!targetWs) {
      throw new HttpError(404, 'not_found', `Target workspace ${targetWorkspaceId} not found`);
    }

    const targetActor = await this.permissionsService.resolveActor(targetWorkspaceId, actorId);
    if (!targetActor.isLegacyOpenWorkspace && !targetActor.workspaceRole) {
      throw new HttpError(403, 'forbidden', 'You do not have access to the target workspace');
    }

    if (input.target_parent_id) {
      await this.permissionsService.assertCan(
        targetWorkspaceId,
        input.target_parent_id,
        actorId,
        'edit',
      );
    } else if (!targetActor.isLegacyOpenWorkspace && !targetActor.isNonGuestMember) {
      throw new HttpError(
        403,
        'forbidden',
        'Workspace member access required to duplicate a template into workspace root',
      );
    }

    // Load all source Yjs docs + projections before starting transaction
    const sourceDocs = new Map<string, Uint8Array>();
    const sourceProjections = new Map<string, string>();
    for (const block of orderedBlocks) {
      const ydoc = await loadHydratedYDoc(this.db, publish.workspace_id, block.id);
      sourceDocs.set(block.id, Y.encodeStateAsUpdate(ydoc));
    }
    const projRows = await this.db
      .selectFrom('block_projection')
      .select(['page_block_id', 'plain_text'])
      .where('workspace_id', '=', publish.workspace_id)
      .where(
        'page_block_id',
        'in',
        orderedBlocks.map((b) => b.id),
      )
      .orderBy('position', 'asc')
      .execute();
    for (const row of projRows) {
      const prev = sourceProjections.get(row.page_block_id) ?? '';
      sourceProjections.set(
        row.page_block_id,
        prev ? `${prev}\n${row.plain_text}` : row.plain_text,
      );
    }

    const idMap = new Map<string, string>();
    for (const block of orderedBlocks) {
      idMap.set(block.id, createUuidV7());
    }

    const now = new Date();
    const clonedIds: string[] = [];

    await this.db.transaction().execute(async (trx) => {
      for (const source of orderedBlocks) {
        const newId = idMap.get(source.id)!;
        const isRoot = source.id === resolved.rootBlock.id;
        const newParentId = isRoot
          ? (input.target_parent_id ?? null)
          : source.parent_id
            ? (idMap.get(source.parent_id) ?? null)
            : null;

        await trx
          .insertInto('block')
          .values({
            id: newId,
            workspace_id: targetWorkspaceId,
            parent_id: newParentId,
            teamspace_id: null,
            type: source.type,
            title: isRoot ? `${source.title} (Copy)` : source.title,
            sort_key: source.sort_key,
            icon_cover: JSON.stringify(source.icon_cover ?? {}),
            page_settings: JSON.stringify(source.page_settings ?? {}),
            properties: JSON.stringify(source.properties ?? {}),
            is_locked: false,
            restrict_access: false,
            created_by: actorId,
            created_at: now,
            updated_at: now,
          })
          .execute();

        const encoded = sourceDocs.get(source.id);
        if (encoded && encoded.length > 0) {
          await trx
            .insertInto('yjs_doc')
            .values({
              block_id: newId,
              workspace_id: targetWorkspaceId,
              snapshot: Buffer.from(encoded),
              state_vector_version: 1,
              updated_at: now,
            })
            .execute();
        }

        const plain = sourceProjections.get(source.id) ?? '';
        if (plain) {
          await trx
            .insertInto('block_projection')
            .values({
              page_block_id: newId,
              block_uuid: createUuidV7(),
              workspace_id: targetWorkspaceId,
              block_type: 'paragraph',
              position: 0,
              plain_text: plain,
              updated_at: now,
            })
            .execute();
        }

        clonedIds.push(newId);
      }

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: publish.workspace_id,
          event_type: 'public_page.duplicated',
          actor_id: actorId,
          payload: JSON.stringify({
            workspace_id: publish.workspace_id,
            block_id: publish.block_id,
            slug: publish.slug,
            target_workspace_id: targetWorkspaceId,
            cloned_root_id: idMap.get(resolved.rootBlock.id),
            cloned_count: clonedIds.length,
            actor_id: actorId,
          }),
        })
        .execute();
    });

    return {
      root_block_id: idMap.get(resolved.rootBlock.id)!,
      target_workspace_id: targetWorkspaceId,
      cloned_block_count: clonedIds.length,
      cloned_block_ids: clonedIds,
    };
  }

  async editPublicPageContent(
    slug: string,
    input: EditPublicPageContentRequest,
    actorId: string | null,
  ): Promise<PublicPageViewResponse> {
    if (!actorId) {
      throw new HttpError(401, 'unauthorized', 'Sign in to edit a published page');
    }

    const resolved = await this.resolvePublishedSubtree(slug, input.page_id);
    if (!resolved.publish.allow_editing) {
      throw new HttpError(403, 'forbidden', 'Editing is disabled for this public page');
    }
    if (resolved.targetBlock.is_locked) {
      throw new HttpError(403, 'forbidden', 'This page is locked and cannot be edited');
    }

    const now = new Date();
    const blockId = resolved.targetBlock.id;
    const workspaceId = resolved.publish.workspace_id;

    await this.db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${blockId}))`.execute(trx);

      const currentBlock = await trx
        .selectFrom('block')
        .select(['id', 'title', 'is_locked'])
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', blockId)
        .where('deleted_at', 'is', null)
        .forUpdate()
        .executeTakeFirst();

      if (!currentBlock) {
        throw new HttpError(404, 'not_found', 'Public page not found');
      }
      if (currentBlock.is_locked) {
        throw new HttpError(403, 'forbidden', 'This page is locked and cannot be edited');
      }

      if (input.title !== undefined) {
        await trx
          .updateTable('block')
          .set({ title: input.title, updated_by: actorId, updated_at: now })
          .where('workspace_id', '=', workspaceId)
          .where('id', '=', blockId)
          .execute();
      }

      if (input.markdown !== undefined) {
        // Hydrate existing CRDT state inside the transaction so we preserve CRDT lineage & rich non-paragraph blocks (BUG-035)
        const existingDoc = await trx
          .selectFrom('yjs_doc')
          .select(['snapshot', 'state_vector_version'])
          .where('workspace_id', '=', workspaceId)
          .where('block_id', '=', blockId)
          .forUpdate()
          .executeTakeFirst();

        const pendingUpdates = await trx
          .selectFrom('yjs_update')
          .select(['id', 'update_blob'])
          .where('workspace_id', '=', workspaceId)
          .where('block_id', '=', blockId)
          .where('compacted', '=', false)
          .orderBy('id', 'asc')
          .execute();

        const ydoc = new Y.Doc();
        try {
          if (existingDoc && existingDoc.snapshot.byteLength > 0) {
            Y.applyUpdate(ydoc, new Uint8Array(existingDoc.snapshot));
          }
          for (const u of pendingUpdates) {
            if (u.update_blob.byteLength > 0) {
              Y.applyUpdate(ydoc, new Uint8Array(u.update_blob));
            }
          }

          // Preserve existing non-text/rich embedded blocks while replacing plain paragraph nodes
          const fragment = ydoc.getXmlFragment('prosemirror');
          const preservedRichNodes: Array<{
            nodeName: string;
            attrs: Record<string, unknown>;
          }> = [];
          const RICH_NON_TEXT_NODES = new Set([
            'inlineDatabase',
            'linkedDatabase',
            'imageBlock',
            'videoBlock',
            'audioBlock',
            'fileBlock',
            'pdfBlock',
            'bookmarkBlock',
            'embedBlock',
            'syncedBlock',
            'htmlBlock',
            'tabsBlock',
            'buttonBlock',
          ]);

          for (let i = 0; i < fragment.length; i += 1) {
            const child = fragment.get(i);
            if (child instanceof Y.XmlElement && RICH_NON_TEXT_NODES.has(child.nodeName)) {
              preservedRichNodes.push({
                nodeName: child.nodeName,
                attrs: { ...child.getAttributes() },
              });
            }
          }

          if (fragment.length > 0) {
            fragment.delete(0, fragment.length);
          }

          const lines = input.markdown.split(/\r?\n/);
          const projectionRows: Array<{
            page_block_id: string;
            block_uuid: string;
            workspace_id: string;
            block_type: string;
            position: number;
            plain_text: string;
            updated_at: Date;
          }> = [];

          let position = 0;
          for (const line of lines) {
            const blockUuid = createUuidV7();
            let headingLevel = 0;
            while (headingLevel < line.length && headingLevel < 5 && line[headingLevel] === '#') {
              headingLevel += 1;
            }
            let headingTextStart = headingLevel;
            if (headingLevel >= 1 && headingLevel <= 4) {
              while (
                headingTextStart < line.length &&
                (line[headingTextStart] === ' ' || line[headingTextStart] === '\t')
              ) {
                headingTextStart += 1;
              }
            }
            if (headingLevel >= 1 && headingLevel <= 4 && headingTextStart > headingLevel) {
              const level = headingLevel;
              const headingText = line.slice(headingTextStart);
              const el = new Y.XmlElement('heading');
              el.setAttribute('level', String(level));
              el.setAttribute('blockId', blockUuid);
              if (headingText.length > 0) {
                const text = new Y.XmlText();
                text.insert(0, headingText);
                el.insert(0, [text]);
              }
              fragment.insert(fragment.length, [el]);
              if (headingText.trim().length > 0) {
                projectionRows.push({
                  page_block_id: blockId,
                  block_uuid: blockUuid,
                  workspace_id: workspaceId,
                  block_type: 'heading',
                  position: position++,
                  plain_text: headingText,
                  updated_at: now,
                });
              }
            } else {
              const p = new Y.XmlElement('paragraph');
              p.setAttribute('blockId', blockUuid);
              if (line.length > 0) {
                const text = new Y.XmlText();
                text.insert(0, line);
                p.insert(0, [text]);
              }
              fragment.insert(fragment.length, [p]);
              if (line.trim().length > 0) {
                projectionRows.push({
                  page_block_id: blockId,
                  block_uuid: blockUuid,
                  workspace_id: workspaceId,
                  block_type: 'paragraph',
                  position: position++,
                  plain_text: line,
                  updated_at: now,
                });
              }
            }
          }

          for (const rich of preservedRichNodes) {
            const el = new Y.XmlElement(rich.nodeName);
            for (const [k, v] of Object.entries(rich.attrs)) {
              el.setAttribute(k, v as string);
            }
            fragment.insert(fragment.length, [el]);
          }

          const snapshot = Buffer.from(Y.encodeStateAsUpdate(ydoc));
          const nextVersion = (existingDoc?.state_vector_version ?? 0) + 1;

          await trx
            .insertInto('yjs_doc')
            .values({
              block_id: blockId,
              workspace_id: workspaceId,
              snapshot,
              state_vector_version: nextVersion,
              updated_at: now,
            })
            .onConflict((oc) =>
              oc.column('block_id').doUpdateSet({
                snapshot,
                state_vector_version: nextVersion,
                updated_at: now,
              }),
            )
            .execute();

          if (pendingUpdates.length > 0) {
            const maxId = pendingUpdates[pendingUpdates.length - 1]!.id;
            await trx
              .deleteFrom('yjs_update')
              .where('workspace_id', '=', workspaceId)
              .where('block_id', '=', blockId)
              .where('id', '<=', maxId)
              .execute();
          }

          await trx
            .insertInto('page_snapshot')
            .values({
              id: createUuidV7(),
              workspace_id: workspaceId,
              block_id: blockId,
              title: input.title ?? currentBlock.title,
              yjs_state: snapshot,
              state_vector_version: nextVersion,
              actor_id: actorId,
              created_at: now,
            })
            .execute();

          await trx
            .deleteFrom('block_projection')
            .where('workspace_id', '=', workspaceId)
            .where('page_block_id', '=', blockId)
            .execute();

          if (projectionRows.length > 0) {
            await trx.insertInto('block_projection').values(projectionRows).execute();
          }
        } finally {
          ydoc.destroy();
        }
      }
    });

    return this.getPublicPageBySlug(slug, { pageId: blockId, actorId });
  }

  async commentOnPublicPage(
    slug: string,
    input: PublicCommentRequest,
    actorId: string | null,
  ): Promise<{ thread_id: string; message_id: string; page_id: string; body: string }> {
    if (!actorId) {
      throw new HttpError(401, 'unauthorized', 'Sign in to comment on a published page');
    }

    const resolved = await this.resolvePublishedSubtree(slug, input.page_id);
    if (!resolved.publish.allow_comments) {
      throw new HttpError(403, 'forbidden', 'Comments are disabled for this public page');
    }

    const threadId = createUuidV7();
    const messageId = createUuidV7();
    const now = new Date();

    await this.db.transaction().execute(async (trx) => {
      await trx
        .insertInto('comment_thread')
        .values({
          id: threadId,
          workspace_id: resolved.publish.workspace_id,
          page_id: resolved.targetBlock.id,
          anchor_type: 'page',
          block_id: resolved.targetBlock.id,
          status: 'open',
          created_by: actorId,
          created_at: now,
          updated_at: now,
        })
        .execute();

      await trx
        .insertInto('comment_message')
        .values({
          id: messageId,
          workspace_id: resolved.publish.workspace_id,
          thread_id: threadId,
          author_id: actorId,
          body: input.body,
          mentions: JSON.stringify([]),
          attachments: JSON.stringify([]),
          created_at: now,
          updated_at: now,
        })
        .execute();
    });

    return {
      thread_id: threadId,
      message_id: messageId,
      page_id: resolved.targetBlock.id,
      body: input.body,
    };
  }
}
