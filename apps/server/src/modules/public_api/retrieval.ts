import {
  type GraphEdge,
  RetrievalBlockWindowResponseSchema,
  type RetrievalGraphBacklink,
  type RetrievalGraphNode,
  RetrievalGraphResponseSchema,
  type RetrievalOutlineChildPage,
  type RetrievalOutlineHeading,
  RetrievalPageOutlineResponseSchema,
  RetrievalSearchRequestSchema,
  RetrievalSearchResponseSchema,
  type RetrievalWindowBlock,
  type RetrievalWindowBlockRelation,
} from '@yesson/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import * as Y from 'yjs';
import type { BlockRow } from '../../db/types.js';
import type { ResolvedIntegrationAuth } from '../integrations/service.js';
import {
  type ChunkableBlock,
  estimateTokens,
  extractChunkableBlocksFromYDoc,
} from '../rag/chunker.js';
import { buildRagChunkDeepLinkUri } from '../rag/hybrid-retrieval.js';
import { createReadableAclScope } from '../rag/interfaces.js';
import { assertCapability, assertPageAcl, normalizeNotionUuid } from './auth.js';
import { NotionApiError } from './errors.js';
import { collectNestedChildrenOfBlockElement } from './mappers/blocks.js';
import { serializeYessonPageToNotion } from './mappers/pages.js';
import type { PublicApiDeps } from './routes.js';
import {
  findBlockOwnerPage,
  getPrimaryXmlFragment,
  loadPageYDoc,
  locateYjsBlockById,
} from './yjs-bridge.js';

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function buildPageHttpUrl(baseUrl: string, pageId: string, blockUuid?: string): string {
  const origin = baseUrl.replace(/\/+$/, '');
  const base = `${origin}/?page=${encodeURIComponent(pageId)}`;
  return blockUuid && blockUuid.toLowerCase() !== pageId.toLowerCase()
    ? `${base}#block-${encodeURIComponent(blockUuid)}`
    : base;
}

export function buildPageDeepLinkUri(pageId: string, blockUuid?: string): string {
  if (blockUuid && blockUuid.toLowerCase() !== pageId.toLowerCase()) {
    return buildRagChunkDeepLinkUri(pageId, blockUuid);
  }
  return `yesson://page/${encodeURIComponent(pageId)}`;
}

function parseIntQueryParam(
  raw: unknown,
  fieldName: string,
  min: number,
  max: number,
  defaultValue: number,
): number {
  if (raw === undefined || raw === '') return defaultValue;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new NotionApiError(
      400,
      'validation_error',
      `${fieldName} must be an integer between ${min} and ${max}`,
    );
  }
  return parsed;
}

function parseBoolQueryParam(raw: unknown, defaultValue: boolean): boolean {
  if (raw === undefined || raw === '') return defaultValue;
  if (raw === true || raw === 'true' || raw === '1') return true;
  if (raw === false || raw === 'false' || raw === '0') return false;
  throw new NotionApiError(400, 'validation_error', `Invalid boolean parameter "${String(raw)}"`);
}

function truncateTextToTokens(text: string, maxTokens: number): { text: string; clipped: boolean } {
  if (estimateTokens(text) <= maxTokens) {
    return { text, clipped: false };
  }
  const maxChars = Math.max(16, maxTokens * 4);
  return { text: text.slice(0, maxChars).trimEnd(), clipped: true };
}

function extractRetrievalChannel(request: FastifyRequest): string {
  const raw = request.headers['x-yesson-retrieval-channel'];
  const val = (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase();
  if (val === 'mcp_http' || val === 'mcp_stdio' || val === 'mcp' || val === 'rest_api') {
    return val;
  }
  return 'rest_api';
}

async function recordRetrievalAuditEvent(
  deps: PublicApiDeps,
  request: FastifyRequest,
  auth: ResolvedIntegrationAuth,
  eventType:
    | 'retrieval.hybrid_search'
    | 'retrieval.get_outline'
    | 'retrieval.get_blocks_window'
    | 'retrieval.query_knowledge_graph'
    | 'retrieval.access_denied',
  details: Record<string, unknown>,
): Promise<void> {
  const rawUa = request.headers['user-agent'];
  const userAgent = (Array.isArray(rawUa) ? rawUa[0] : rawUa)?.slice(0, 512) ?? null;
  await deps.db
    .insertInto('event_outbox')
    .values({
      workspace_id: auth.workspaceId,
      event_type: eventType,
      actor_id: auth.botUserId,
      payload: {
        workspace_id: auth.workspaceId,
        integration_app_id: auth.integrationAppId,
        integration_name: auth.integrationName,
        token_type: auth.tokenType,
        oauth_grant_id: auth.oauthGrantId,
        channel: extractRetrievalChannel(request),
        request_id: request.id,
        ip_address: request.ip ?? null,
        user_agent: userAgent,
        ...details,
      },
    })
    .execute();
}

async function assertRetrievalCapabilityAudited(
  deps: PublicApiDeps,
  request: FastifyRequest,
  auth: ResolvedIntegrationAuth,
  toolName: 'hybrid_search' | 'get_outline' | 'get_blocks_window' | 'query_knowledge_graph',
  targetDetails: Record<string, unknown> = {},
): Promise<void> {
  try {
    assertCapability(auth, 'read_retrieval');
  } catch (err) {
    await recordRetrievalAuditEvent(deps, request, auth, 'retrieval.access_denied', {
      tool_name: toolName,
      reason: 'missing_read_retrieval_scope',
      ...targetDetails,
    }).catch(() => {});
    throw err;
  }
}

async function loadOrderedBlocksForPage(
  deps: PublicApiDeps,
  workspaceId: string,
  pageRow: BlockRow,
  targetInnerBlockUuid?: string,
): Promise<{
  blocks: ChunkableBlock[];
  targetChildUuids: Set<string>;
  targetParentUuids: Set<string>;
}> {
  const targetChildUuids = new Set<string>();
  const targetParentUuids = new Set<string>();
  const ydoc = await loadPageYDoc(deps.db, workspaceId, pageRow.id);
  let blocks: ChunkableBlock[] = [];

  try {
    const fragment = getPrimaryXmlFragment(ydoc);
    if (fragment.length > 0) {
      blocks = extractChunkableBlocksFromYDoc(ydoc, pageRow.id, pageRow.title);
      if (targetInnerBlockUuid) {
        const located = locateYjsBlockById(fragment, pageRow.id, targetInnerBlockUuid);
        if (located) {
          const nested = collectNestedChildrenOfBlockElement(located.element, located.listKind);
          for (const item of nested) {
            const childId = item.element.getAttribute('blockId');
            if (typeof childId === 'string' && childId.length > 0) {
              targetChildUuids.add(childId.toLowerCase());
            }
          }
          // Walk up enclosing Y.XmlElement ancestors to capture parent block(s)
          let cursor: unknown = located.element.parent;
          const targetLower = targetInnerBlockUuid.toLowerCase();
          while (cursor && cursor !== fragment) {
            if (cursor instanceof Y.XmlElement) {
              const ancId = cursor.getAttribute('blockId');
              if (typeof ancId === 'string' && ancId.length > 0) {
                const ancLower = ancId.toLowerCase();
                if (ancLower !== targetLower && ancLower !== pageRow.id.toLowerCase()) {
                  targetParentUuids.add(ancLower);
                }
              }
            }
            cursor = (cursor as { parent?: unknown }).parent;
          }
        }
      }
    }
  } finally {
    ydoc.destroy();
  }

  // Fallback to `block_projection` when Yjs fragment is empty or does not contain targetInnerBlockUuid
  const needsProjectionFallback =
    blocks.length === 0 ||
    (targetInnerBlockUuid !== undefined &&
      !blocks.some((b) => b.blockUuid.toLowerCase() === targetInnerBlockUuid.toLowerCase()));

  if (needsProjectionFallback) {
    const projections = await deps.db
      .selectFrom('block_projection')
      .select(['block_uuid', 'block_type', 'position', 'plain_text'])
      .where('workspace_id', '=', workspaceId)
      .where('page_block_id', '=', pageRow.id)
      .orderBy('position', 'asc')
      .execute();

    if (projections.length > 0) {
      const headingStack: Array<{ level: number; text: string }> = [];
      const fromProj: ChunkableBlock[] = [];
      for (const p of projections) {
        const text = p.plain_text.trim();
        if (!text) continue;
        const headingMatch = /^heading[_-]?([1-6])$/i.exec(p.block_type);
        const headingLevel = headingMatch ? Number(headingMatch[1]) : null;
        if (headingLevel !== null) {
          while (
            headingStack.length > 0 &&
            headingStack[headingStack.length - 1]!.level >= headingLevel
          ) {
            headingStack.pop();
          }
          headingStack.push({ level: headingLevel, text });
        }
        fromProj.push({
          blockUuid: p.block_uuid.toLowerCase(),
          blockType: p.block_type,
          text,
          headingLevel,
          headingPath: headingStack.map((h) => h.text),
          startsNewSection: headingLevel !== null,
        });
      }
      if (fromProj.length > 0) {
        blocks = fromProj;
      }
    }
  }

  return { blocks, targetChildUuids, targetParentUuids };
}

export function registerPublicRetrievalRoutes(v1: FastifyInstance, deps: PublicApiDeps): void {
  // ===========================================================================
  // 1. POST /v1/retrieval/search — Bot-ACL Hybrid / Lexical Retrieval
  // ===========================================================================
  v1.post('/v1/retrieval/search', async (request, reply) => {
    const auth = request.publicApiAuth!;
    await assertRetrievalCapabilityAudited(deps, request, auth, 'hybrid_search');

    const body = RetrievalSearchRequestSchema.parse(request.body ?? {});
    const scope = createReadableAclScope(auth.workspaceId, auth.botUserId);

    const ragRes = await deps.hybridRetrievalService.retrieve(scope, {
      workspace_id: auth.workspaceId,
      query: body.query,
      mode: body.mode,
      top_k: body.top_k,
      max_tokens: body.max_tokens,
      rrf_k: body.rrf_k,
      use_rerank: body.use_rerank,
      ...(body.filters ? { filters: body.filters } : {}),
    });

    const truncated =
      Boolean(ragRes.truncated) ||
      (ragRes.results.length > 0 && ragRes.total_tokens_estimate >= body.max_tokens);

    const response = RetrievalSearchResponseSchema.parse({
      object: 'retrieval_search_result',
      query: ragRes.query,
      mode_requested: ragRes.mode_requested,
      mode_executed: ragRes.mode_executed,
      degraded_to_lexical: ragRes.degraded_to_lexical,
      degradation_reason: ragRes.degradation_reason,
      vector_store: ragRes.vector_store,
      reranked: ragRes.reranked,
      total_tokens_estimate: ragRes.total_tokens_estimate,
      truncated,
      results: ragRes.results.map((hit) => ({
        ...hit,
        citation: {
          ...hit.citation,
          url: buildPageHttpUrl(deps.baseUrl, hit.citation.page_id, hit.citation.start_block_uuid),
        },
      })),
      provenance: {
        trust_level: 'untrusted_workspace_data',
        untrusted_content: true,
        acl_enforced: true,
        workspace_id: auth.workspaceId,
      },
      request_id: request.id,
    });

    const returnedPageIds = Array.from(new Set(response.results.map((r) => r.citation.page_id)));
    await recordRetrievalAuditEvent(deps, request, auth, 'retrieval.hybrid_search', {
      tool_name: 'hybrid_search',
      query_length: body.query.length,
      mode_requested: response.mode_requested,
      mode_executed: response.mode_executed,
      degraded_to_lexical: response.degraded_to_lexical,
      reranked: response.reranked,
      top_k: body.top_k,
      max_tokens: body.max_tokens,
      result_count: response.results.length,
      returned_page_ids: returnedPageIds.slice(0, 50),
      total_tokens_estimate: response.total_tokens_estimate,
      truncated: response.truncated,
    });

    return reply.status(200).send(response);
  });

  // ===========================================================================
  // 2. GET /v1/retrieval/pages/:id/outline — Compact Page Outline
  // ===========================================================================
  v1.get<{ Params: { id: string }; Querystring: Record<string, unknown> }>(
    '/v1/retrieval/pages/:id/outline',
    async (request, reply) => {
      const auth = request.publicApiAuth!;
      const version = request.notionVersion!;
      const pageId = normalizeNotionUuid(request.params.id, 'id');

      // Zero-leak ACL check BEFORE capability check (unconnected/private -> 404, never 403)
      await assertPageAcl(deps.permissionsService, auth, pageId, 'read', 'page');
      await assertRetrievalCapabilityAudited(deps, request, auth, 'get_outline', {
        page_id: pageId,
      });

      const q = (request.query ?? {}) as Record<string, unknown>;
      const maxHeadings = parseIntQueryParam(q['max_headings'], 'max_headings', 1, 500, 200);
      const includeProperties = parseBoolQueryParam(q['include_properties'], true);

      const pageRow = await deps.db
        .selectFrom('block')
        .selectAll()
        .where('workspace_id', '=', auth.workspaceId)
        .where('id', '=', pageId)
        .where('deleted_at', 'is', null)
        .executeTakeFirst();

      if (!pageRow) {
        throw new NotionApiError(
          404,
          'object_not_found',
          `Could not find page with ID: ${pageId}.`,
        );
      }

      const { blocks } = await loadOrderedBlocksForPage(deps, auth.workspaceId, pageRow);

      // Build heading tree with per-section block counts & estimated tokens
      const headings: RetrievalOutlineHeading[] = [];
      let totalEstimatedTokens = estimateTokens(pageRow.title);
      let activeHeadingIdx = -1;

      for (const blk of blocks) {
        const blkTokens = estimateTokens(blk.text);
        totalEstimatedTokens += blkTokens;
        const isHeading =
          blk.blockType === 'heading' ||
          blk.blockType === 'toggleHeading' ||
          (typeof blk.headingLevel === 'number' && blk.headingLevel >= 1);

        if (isHeading) {
          headings.push({
            block_id: blk.blockUuid,
            level: typeof blk.headingLevel === 'number' ? blk.headingLevel : 1,
            text: blk.text,
            heading_path: [...(blk.headingPath ?? [blk.text])],
            block_count: 0,
            estimated_tokens: blkTokens,
            url: buildPageHttpUrl(deps.baseUrl, pageRow.id, blk.blockUuid),
            deep_link_uri: buildPageDeepLinkUri(pageRow.id, blk.blockUuid),
          });
          activeHeadingIdx = headings.length - 1;
        } else if (activeHeadingIdx >= 0) {
          const current = headings[activeHeadingIdx]!;
          current.block_count += 1;
          current.estimated_tokens += blkTokens;
        }
      }

      const truncated = headings.length > maxHeadings;
      const slicedHeadings = truncated ? headings.slice(0, maxHeadings) : headings;

      // ACL-filtered direct child pages
      const rawChildren = await deps.db
        .selectFrom('block')
        .select(['id', 'title', 'type'])
        .where('workspace_id', '=', auth.workspaceId)
        .where('parent_id', '=', pageId)
        .where('deleted_at', 'is', null)
        .where('type', 'in', ['page', 'database', 'row'])
        .orderBy('sort_key', 'asc')
        .limit(200)
        .execute();

      let childPages: RetrievalOutlineChildPage[] = [];
      if (rawChildren.length > 0) {
        const readableChildIds = await deps.permissionsService.getReadableBlockIds(
          auth.workspaceId,
          auth.botUserId,
          rawChildren.map((c) => c.id),
        );
        childPages = rawChildren
          .filter((c) => readableChildIds.has(c.id))
          .map((c) => ({
            id: c.id,
            title: c.title,
            type: c.type as 'page' | 'database' | 'row',
            url: buildPageHttpUrl(deps.baseUrl, c.id),
            deep_link_uri: buildPageDeepLinkUri(c.id),
          }));
      }

      let properties: Record<string, unknown> | undefined;
      if (includeProperties) {
        const page = await deps.blocksService.getPage(auth.workspaceId, pageRow.id);
        let parentCol: {
          collection: { id: string; block_id: string };
          detail: Awaited<ReturnType<typeof deps.databasesService.getCollection>>;
        } | null = null;
        if (page.type === 'row' && page.parent_id) {
          const col = await deps.db
            .selectFrom('collection')
            .select(['id', 'block_id'])
            .where('workspace_id', '=', auth.workspaceId)
            .where('block_id', '=', page.parent_id)
            .executeTakeFirst();
          if (col) {
            const detail = await deps.databasesService.getCollection(auth.workspaceId, col.id);
            parentCol = { collection: col, detail };
          }
        }
        const notionPage = serializeYessonPageToNotion(page, {
          baseUrl: deps.baseUrl,
          version,
          ...(parentCol
            ? {
                propertyDefs: parentCol.detail.properties,
                parentCollection: parentCol.collection,
              }
            : {}),
        });
        properties = notionPage.properties;
      }

      const response = RetrievalPageOutlineResponseSchema.parse({
        object: 'retrieval_page_outline',
        page_id: pageRow.id,
        title: pageRow.title,
        type: pageRow.type as 'page' | 'database' | 'row',
        parent_id: pageRow.parent_id,
        teamspace_id: pageRow.teamspace_id,
        url: buildPageHttpUrl(deps.baseUrl, pageRow.id),
        deep_link_uri: buildPageDeepLinkUri(pageRow.id),
        updated_at: toIso(pageRow.updated_at),
        ...(properties !== undefined ? { properties } : {}),
        headings: slicedHeadings,
        child_pages: childPages,
        block_count: blocks.length,
        estimated_tokens: totalEstimatedTokens,
        truncated,
        provenance: {
          trust_level: 'untrusted_workspace_data',
          untrusted_content: true,
          acl_enforced: true,
          workspace_id: auth.workspaceId,
        },
        request_id: request.id,
      });

      await recordRetrievalAuditEvent(deps, request, auth, 'retrieval.get_outline', {
        tool_name: 'get_outline',
        page_id: pageRow.id,
        heading_count: response.headings.length,
        child_page_count: response.child_pages.length,
        block_count: response.block_count,
        estimated_tokens: response.estimated_tokens,
        truncated: response.truncated,
      });

      return reply.status(200).send(response);
    },
  );

  // ===========================================================================
  // 3. GET /v1/retrieval/blocks/:id/window — Bounded Surrounding Blocks Window
  // ===========================================================================
  v1.get<{ Params: { id: string }; Querystring: Record<string, unknown> }>(
    '/v1/retrieval/blocks/:id/window',
    async (request, reply) => {
      const auth = request.publicApiAuth!;
      const blockId = normalizeNotionUuid(request.params.id, 'id');

      const target = await findBlockOwnerPage(deps.db, auth.workspaceId, blockId);
      if (!target) {
        throw new NotionApiError(
          404,
          'object_not_found',
          `Could not find block with ID: ${blockId}.`,
        );
      }

      const pageRow = target.kind === 'top_level' ? target.blockRow : target.pageRow;
      if (pageRow.deleted_at !== null) {
        throw new NotionApiError(
          404,
          'object_not_found',
          `Could not find block with ID: ${blockId}.`,
        );
      }

      // Zero-leak ACL check BEFORE capability check
      await assertPageAcl(deps.permissionsService, auth, target.pageId, 'read', 'block');
      await assertRetrievalCapabilityAudited(deps, request, auth, 'get_blocks_window', {
        page_id: pageRow.id,
        block_id: blockId,
      });

      const q = (request.query ?? {}) as Record<string, unknown>;
      const before = parseIntQueryParam(q['before'], 'before', 0, 50, 3);
      const after = parseIntQueryParam(q['after'], 'after', 0, 50, 3);
      const includeParent = parseBoolQueryParam(q['include_parent'], true);
      const includeChildren = parseBoolQueryParam(q['include_children'], true);
      const maxTokens = parseIntQueryParam(q['max_tokens'], 'max_tokens', 100, 16_000, 2_000);

      const {
        blocks: ordered,
        targetChildUuids,
        targetParentUuids,
      } = await loadOrderedBlocksForPage(
        deps,
        auth.workspaceId,
        pageRow,
        target.kind === 'inner_block' ? target.blockUuid : undefined,
      );

      let targetIdx = 0;
      if (target.kind === 'inner_block') {
        targetIdx = ordered.findIndex(
          (b) => b.blockUuid.toLowerCase() === target.blockUuid.toLowerCase(),
        );
        if (targetIdx === -1) {
          throw new NotionApiError(
            404,
            'object_not_found',
            `Could not find block with ID: ${blockId}.`,
          );
        }
      }

      const windowStart = Math.max(0, targetIdx - before);
      let windowEnd = Math.min(ordered.length - 1, targetIdx + after);

      // Include nested child blocks of target when requested
      if (includeChildren && targetChildUuids.size > 0) {
        for (let i = targetIdx + 1; i < ordered.length; i += 1) {
          if (targetChildUuids.has(ordered[i]!.blockUuid.toLowerCase()) && i > windowEnd) {
            windowEnd = i;
          }
        }
      }

      const rawWindowIndexSet = new Set<number>();
      if (includeParent && targetParentUuids.size > 0) {
        for (let i = 0; i < targetIdx; i += 1) {
          if (targetParentUuids.has(ordered[i]!.blockUuid.toLowerCase())) {
            rawWindowIndexSet.add(i);
          }
        }
      }
      for (let i = windowStart; i <= windowEnd; i += 1) {
        const blk = ordered[i];
        if (!blk) continue;
        if (
          !includeChildren &&
          i > targetIdx &&
          targetChildUuids.has(blk.blockUuid.toLowerCase())
        ) {
          continue;
        }
        rawWindowIndexSet.add(i);
      }
      const rawWindowIndices = Array.from(rawWindowIndexSet).sort((a, b) => a - b);

      // Enforce deterministic token budget while prioritizing target, then parents, then nearest neighbors
      const selectedByIndex = new Map<number, { text: string; tokens: number }>();
      let totalTokens = 0;
      let truncated = false;

      const targetBlock = ordered[targetIdx];
      if (targetBlock) {
        const { text: clippedTargetText, clipped } = truncateTextToTokens(
          targetBlock.text,
          maxTokens,
        );
        const tokens = estimateTokens(clippedTargetText);
        selectedByIndex.set(targetIdx, { text: clippedTargetText, tokens });
        totalTokens += tokens;
        if (clipped) truncated = true;
      }

      const nonTargetSorted = rawWindowIndices
        .filter((i) => i !== targetIdx)
        .sort((a, b) => {
          const aIsParent = targetParentUuids.has(ordered[a]!.blockUuid.toLowerCase()) ? 0 : 1;
          const bIsParent = targetParentUuids.has(ordered[b]!.blockUuid.toLowerCase()) ? 0 : 1;
          if (aIsParent !== bIsParent) return aIsParent - bIsParent;
          const distDiff = Math.abs(a - targetIdx) - Math.abs(b - targetIdx);
          if (distDiff !== 0) return distDiff;
          return a - b;
        });

      for (const idx of nonTargetSorted) {
        const blk = ordered[idx]!;
        const blkTokens = estimateTokens(blk.text);
        if (totalTokens + blkTokens > maxTokens) {
          truncated = true;
          continue;
        }
        selectedByIndex.set(idx, { text: blk.text, tokens: blkTokens });
        totalTokens += blkTokens;
      }

      const finalIndices = Array.from(selectedByIndex.keys()).sort((a, b) => a - b);
      const windowBlocks: RetrievalWindowBlock[] = finalIndices.map((idx) => {
        const blk = ordered[idx]!;
        const picked = selectedByIndex.get(idx)!;
        let relation: RetrievalWindowBlockRelation;
        if (idx === targetIdx) {
          relation = 'target';
        } else if (idx < targetIdx && targetParentUuids.has(blk.blockUuid.toLowerCase())) {
          relation = 'parent';
        } else if (idx < targetIdx) {
          relation = 'before';
        } else if (targetChildUuids.has(blk.blockUuid.toLowerCase())) {
          relation = 'child';
        } else {
          relation = 'after';
        }
        return {
          block_id: blk.blockUuid,
          block_type: blk.blockType,
          position: idx,
          relation,
          heading_path: [...(blk.headingPath ?? [])],
          text: picked.text,
          token_estimate: picked.tokens,
          url: buildPageHttpUrl(deps.baseUrl, pageRow.id, blk.blockUuid),
          deep_link_uri: buildPageDeepLinkUri(pageRow.id, blk.blockUuid),
        };
      });

      const firstIncluded = finalIndices[0] ?? 0;
      const lastIncluded = finalIndices[finalIndices.length - 1] ?? -1;

      const response = RetrievalBlockWindowResponseSchema.parse({
        object: 'retrieval_block_window',
        page_id: pageRow.id,
        page_title: pageRow.title,
        target_block_id: targetBlock ? targetBlock.blockUuid : pageRow.id,
        heading_path: [...(targetBlock?.headingPath ?? [])],
        blocks: windowBlocks,
        has_more_before: firstIncluded > 0,
        has_more_after: ordered.length > 0 && lastIncluded < ordered.length - 1,
        truncated,
        total_tokens_estimate: totalTokens,
        updated_at: toIso(pageRow.updated_at),
        provenance: {
          trust_level: 'untrusted_workspace_data',
          untrusted_content: true,
          acl_enforced: true,
          workspace_id: auth.workspaceId,
        },
        request_id: request.id,
      });

      await recordRetrievalAuditEvent(deps, request, auth, 'retrieval.get_blocks_window', {
        tool_name: 'get_blocks_window',
        page_id: pageRow.id,
        block_id: response.target_block_id,
        returned_block_count: response.blocks.length,
        total_tokens_estimate: response.total_tokens_estimate,
        truncated: response.truncated,
      });

      return reply.status(200).send(response);
    },
  );

  // ===========================================================================
  // 4. GET /v1/retrieval/graph — Bot-ACL-Filtered Knowledge Graph Retrieval
  // ===========================================================================
  v1.get<{ Querystring: Record<string, unknown> }>(
    '/v1/retrieval/graph',
    async (request, reply) => {
      const auth = request.publicApiAuth!;
      const q = (request.query ?? {}) as Record<string, unknown>;

      const rawPageId =
        typeof q['page_id'] === 'string' && q['page_id'].trim().length > 0
          ? q['page_id'].trim()
          : typeof q['center_id'] === 'string' && q['center_id'].trim().length > 0
            ? q['center_id'].trim()
            : undefined;
      const rawQuery =
        typeof q['query'] === 'string' && q['query'].trim().length > 0
          ? q['query'].trim()
          : undefined;

      if (!rawPageId && !rawQuery) {
        throw new NotionApiError(
          400,
          'validation_error',
          'Either page_id (or center_id) or query parameter is required',
        );
      }

      const depth = parseIntQueryParam(q['depth'], 'depth', 1, 3, 1);
      const maxNodes = parseIntQueryParam(q['max_nodes'], 'max_nodes', 1, 200, 50);
      const maxEdges = parseIntQueryParam(q['max_edges'], 'max_edges', 1, 500, 150);
      const includeRelations = parseBoolQueryParam(q['include_relations'], true);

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

      let seedPageIds: string[] = [];
      const nodeMap = new Map<string, RetrievalGraphNode>();
      const edgeMap = new Map<string, GraphEdge>();
      let backlinks: RetrievalGraphBacklink[] = [];

      if (rawPageId) {
        const centerId = normalizeNotionUuid(rawPageId, 'page_id');
        // Zero-leak ACL check BEFORE capability check
        await assertPageAcl(deps.permissionsService, auth, centerId, 'read', 'page');
        await assertRetrievalCapabilityAudited(deps, request, auth, 'query_knowledge_graph', {
          page_id: centerId,
        });

        seedPageIds = [centerId];
        const [graphRes, backlinksRes] = await Promise.all([
          deps.graphService.getGraph({
            workspace_id: auth.workspaceId,
            actor_id: auth.botUserId,
            center_id: centerId,
            depth,
            direction,
            include_orphans: false,
          }),
          deps.graphService.getBacklinks(auth.workspaceId, centerId, auth.botUserId),
        ]);

        for (const n of graphRes.nodes) {
          nodeMap.set(n.id, {
            ...n,
            url: buildPageHttpUrl(deps.baseUrl, n.id),
            deep_link_uri: buildPageDeepLinkUri(n.id),
          });
        }
        for (const e of graphRes.edges) {
          if (!includeRelations && e.kind === 'relation') continue;
          edgeMap.set(e.id, e);
        }
        backlinks = backlinksRes.results
          .filter((bl) => includeRelations || bl.kind !== 'relation')
          .map((bl) => ({
            source_page_id: bl.source_page_id,
            source_title: bl.source_title,
            kind: bl.kind,
            snippet: bl.snippet,
            url: buildPageHttpUrl(
              deps.baseUrl,
              bl.source_page_id,
              bl.source_inner_block_id ?? undefined,
            ),
            deep_link_uri: buildPageDeepLinkUri(
              bl.source_page_id,
              bl.source_inner_block_id ?? undefined,
            ),
            updated_at: bl.updated_at,
          }));
      } else {
        await assertRetrievalCapabilityAudited(deps, request, auth, 'query_knowledge_graph');
        const scope = createReadableAclScope(auth.workspaceId, auth.botUserId);
        const searchRes = await deps.hybridRetrievalService.retrieve(scope, {
          workspace_id: auth.workspaceId,
          query: rawQuery!,
          mode: 'hybrid',
          top_k: 5,
          max_tokens: 2_000,
          rrf_k: 60,
          use_rerank: false,
        });

        seedPageIds = Array.from(new Set(searchRes.results.map((r) => r.citation.page_id)));
        const seenBacklinkKeys = new Set<string>();
        for (const seedId of seedPageIds) {
          const [graphRes, backlinksRes] = await Promise.all([
            deps.graphService.getGraph({
              workspace_id: auth.workspaceId,
              actor_id: auth.botUserId,
              center_id: seedId,
              depth,
              direction,
              include_orphans: false,
            }),
            deps.graphService.getBacklinks(auth.workspaceId, seedId, auth.botUserId),
          ]);
          for (const n of graphRes.nodes) {
            if (!nodeMap.has(n.id)) {
              nodeMap.set(n.id, {
                ...n,
                url: buildPageHttpUrl(deps.baseUrl, n.id),
                deep_link_uri: buildPageDeepLinkUri(n.id),
              });
            }
          }
          for (const e of graphRes.edges) {
            if (!includeRelations && e.kind === 'relation') continue;
            if (!edgeMap.has(e.id)) {
              edgeMap.set(e.id, e);
            }
          }
          for (const bl of backlinksRes.results) {
            if (!includeRelations && bl.kind === 'relation') continue;
            const blKey = `${bl.source_page_id}:${bl.kind}:${bl.source_inner_block_id ?? ''}`;
            if (seenBacklinkKeys.has(blKey)) continue;
            seenBacklinkKeys.add(blKey);
            backlinks.push({
              source_page_id: bl.source_page_id,
              source_title: bl.source_title,
              kind: bl.kind,
              snippet: bl.snippet,
              url: buildPageHttpUrl(
                deps.baseUrl,
                bl.source_page_id,
                bl.source_inner_block_id ?? undefined,
              ),
              deep_link_uri: buildPageDeepLinkUri(
                bl.source_page_id,
                bl.source_inner_block_id ?? undefined,
              ),
              updated_at: bl.updated_at,
            });
          }
        }
      }

      const allNodes = Array.from(nodeMap.values());
      let truncated = false;
      let finalNodes = allNodes;
      if (allNodes.length > maxNodes) {
        finalNodes = allNodes.slice(0, maxNodes);
        truncated = true;
      }
      const keptNodeIds = new Set(finalNodes.map((n) => n.id));
      const filteredEdges = Array.from(edgeMap.values()).filter(
        (e) => keptNodeIds.has(e.source) && keptNodeIds.has(e.target),
      );
      let finalEdges = filteredEdges;
      if (filteredEdges.length > maxEdges) {
        finalEdges = filteredEdges.slice(0, maxEdges);
        truncated = true;
      }

      const response = RetrievalGraphResponseSchema.parse({
        object: 'retrieval_graph',
        seed_page_ids: seedPageIds,
        depth,
        direction,
        nodes: finalNodes,
        edges: finalEdges,
        backlinks,
        truncated,
        provenance: {
          trust_level: 'untrusted_workspace_data',
          untrusted_content: true,
          acl_enforced: true,
          workspace_id: auth.workspaceId,
        },
        request_id: request.id,
      });

      await recordRetrievalAuditEvent(deps, request, auth, 'retrieval.query_knowledge_graph', {
        tool_name: 'query_knowledge_graph',
        page_id: seedPageIds[0] ?? null,
        seed_page_ids: seedPageIds.slice(0, 20),
        query_length: rawQuery ? rawQuery.length : 0,
        depth,
        direction,
        include_relations: includeRelations,
        node_count: response.nodes.length,
        edge_count: response.edges.length,
        backlink_count: response.backlinks.length,
        truncated: response.truncated,
      });

      return reply.status(200).send(response);
    },
  );
}
