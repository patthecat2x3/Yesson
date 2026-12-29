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
import type { FastifyInstance } from 'fastify';
import type { BlockRow } from '../../db/types.js';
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

async function loadOrderedBlocksForPage(
  deps: PublicApiDeps,
  workspaceId: string,
  pageRow: BlockRow,
  targetInnerBlockUuid?: string,
): Promise<{ blocks: ChunkableBlock[]; targetChildUuids: Set<string> }> {
  const targetChildUuids = new Set<string>();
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

  return { blocks, targetChildUuids };
}

export function registerPublicRetrievalRoutes(v1: FastifyInstance, deps: PublicApiDeps): void {
  // ===========================================================================
  // 1. POST /v1/retrieval/search — Bot-ACL Hybrid / Lexical Retrieval
  // ===========================================================================
  v1.post('/v1/retrieval/search', async (request, reply) => {
    const auth = request.publicApiAuth!;
    assertCapability(auth, 'read_retrieval');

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
      truncated: ragRes.total_tokens_estimate >= body.max_tokens,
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
      assertCapability(auth, 'read_retrieval');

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
      assertCapability(auth, 'read_retrieval');

      const q = (request.query ?? {}) as Record<string, unknown>;
      const before = parseIntQueryParam(q['before'], 'before', 0, 50, 3);
      const after = parseIntQueryParam(q['after'], 'after', 0, 50, 3);
      const includeChildren = parseBoolQueryParam(q['include_children'], true);
      const maxTokens = parseIntQueryParam(q['max_tokens'], 'max_tokens', 100, 16_000, 2_000);

      const { blocks: ordered, targetChildUuids } = await loadOrderedBlocksForPage(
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

      const rawWindowIndices: number[] = [];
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
        rawWindowIndices.push(i);
      }

      // Enforce deterministic token budget while prioritizing the target block first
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

      // Expand outward symmetrically from targetIdx (distance 1, 2, ...) to stay centered on target
      const nonTargetSorted = rawWindowIndices
        .filter((i) => i !== targetIdx)
        .sort((a, b) => {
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
        provenance: {
          trust_level: 'untrusted_workspace_data',
          untrusted_content: true,
          acl_enforced: true,
          workspace_id: auth.workspaceId,
        },
        request_id: request.id,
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
        assertCapability(auth, 'read_retrieval');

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
        assertCapability(auth, 'read_retrieval');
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
        for (const seedId of seedPageIds) {
          const graphRes = await deps.graphService.getGraph({
            workspace_id: auth.workspaceId,
            actor_id: auth.botUserId,
            center_id: seedId,
            depth,
            direction,
            include_orphans: false,
          });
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

      return reply.status(200).send(response);
    },
  );
}
