import {
  type BacklinkItem,
  type BacklinksResponse,
  type BlockType,
  type GraphEdge,
  type GraphNode,
  type GraphQuery,
  type GraphResponse,
  type IconCover,
  type LinkKind,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { PermissionsService } from '../permissions/service.js';

export type GraphPermissionPredicate = (
  block: {
    id: string;
    workspace_id: string;
    teamspace_id: string | null;
    restrict_access: boolean;
    created_by: string | null;
  },
  actorId: string | null,
) => boolean;

/**
 * Default permission filter (strictly enforces workspace isolation and
 * `restrict_access` ownership; designed to be extended by MS-04 ACL engine).
 */
export const defaultGraphPermissionPredicate: GraphPermissionPredicate = (block, actorId) => {
  if (!block.restrict_access) {
    return true;
  }
  return Boolean(actorId && block.created_by && block.created_by === actorId);
};

function normalizeIconCover(raw: Record<string, unknown> | null | undefined): IconCover {
  if (!raw || typeof raw !== 'object') {
    return {};
  }
  return raw as IconCover;
}

function toIso(d: Date | string): string {
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString();
}

function truncateSnippet(text: string, maxLen = 180): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

export class GraphService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly canAccessBlock: GraphPermissionPredicate = defaultGraphPermissionPredicate,
    private readonly permissionsService?: PermissionsService,
  ) {}

  async getBacklinks(
    workspaceId: string,
    targetPageId: string,
    actorId: string | null = null,
  ): Promise<BacklinksResponse> {
    const targetBlock = await this.db
      .selectFrom('block')
      .select(['id', 'workspace_id', 'teamspace_id', 'restrict_access', 'created_by', 'deleted_at'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', targetPageId)
      .executeTakeFirst();

    if (!targetBlock || targetBlock.deleted_at !== null) {
      throw new HttpError(404, 'not_found', 'Target page not found');
    }

    if (this.permissionsService) {
      const canReadTarget = await this.permissionsService.can(
        workspaceId,
        targetPageId,
        actorId,
        'read',
      );
      if (!canReadTarget) {
        throw new HttpError(404, 'not_found', 'Target page not found');
      }
    } else if (!this.canAccessBlock(targetBlock, actorId)) {
      throw new HttpError(404, 'not_found', 'Target page not found');
    }

    const rows = await this.db
      .selectFrom('link')
      .innerJoin('block as src', (join) =>
        join
          .onRef('src.id', '=', 'link.source_block_id')
          .onRef('src.workspace_id', '=', 'link.workspace_id'),
      )
      .select([
        'link.id as link_id',
        'link.source_block_id as source_page_id',
        'link.source_inner_block_id as source_inner_block_id',
        'link.kind as kind',
        'src.workspace_id as src_workspace_id',
        'src.title as src_title',
        'src.icon_cover as src_icon_cover',
        'src.teamspace_id as src_teamspace_id',
        'src.parent_id as src_parent_id',
        'src.restrict_access as src_restrict_access',
        'src.created_by as src_created_by',
        'src.updated_at as src_updated_at',
      ])
      .where('link.workspace_id', '=', workspaceId)
      .where('link.target_block_id', '=', targetPageId)
      .where('src.deleted_at', 'is', null)
      .orderBy('src.updated_at', 'desc')
      .orderBy('link.id', 'asc')
      .execute();

    let visibleRows = rows;
    if (this.permissionsService && rows.length > 0) {
      const readableSourceIds = await this.permissionsService.getReadableBlockIds(
        workspaceId,
        actorId,
        Array.from(new Set(rows.map((r) => r.source_page_id))),
      );
      visibleRows = rows.filter((r) => readableSourceIds.has(r.source_page_id));
    } else {
      visibleRows = rows.filter((r) =>
        this.canAccessBlock(
          {
            id: r.source_page_id,
            workspace_id: r.src_workspace_id,
            teamspace_id: r.src_teamspace_id,
            restrict_access: r.src_restrict_access,
            created_by: r.src_created_by,
          },
          actorId,
        ),
      );
    }

    if (visibleRows.length === 0) {
      return {
        object: 'list',
        target_page_id: targetPageId,
        total: 0,
        results: [],
      };
    }

    const sourcePageIds = Array.from(new Set(visibleRows.map((r) => r.source_page_id)));
    const projections = await this.db
      .selectFrom('block_projection')
      .select(['page_block_id', 'block_uuid', 'block_type', 'position', 'plain_text'])
      .where('workspace_id', '=', workspaceId)
      .where('page_block_id', 'in', sourcePageIds)
      .orderBy('position', 'asc')
      .execute();

    const byInnerKey = new Map<string, string>();
    const fallbackByPage = new Map<string, string>();
    for (const proj of projections) {
      byInnerKey.set(`${proj.page_block_id}:${proj.block_uuid}`, proj.plain_text);
      if (
        proj.block_type !== 'page' &&
        proj.plain_text.trim().length > 0 &&
        !fallbackByPage.has(proj.page_block_id)
      ) {
        fallbackByPage.set(proj.page_block_id, proj.plain_text);
      }
    }

    const results: BacklinkItem[] = visibleRows.map((row) => {
      const innerSnippet = row.source_inner_block_id
        ? byInnerKey.get(`${row.source_page_id}:${row.source_inner_block_id}`)
        : undefined;
      const rawSnippet =
        innerSnippet && innerSnippet.trim().length > 0
          ? innerSnippet
          : (fallbackByPage.get(row.source_page_id) ?? '');

      return {
        link_id: row.link_id,
        source_page_id: row.source_page_id,
        source_title: row.src_title,
        source_icon_cover: normalizeIconCover(row.src_icon_cover),
        source_teamspace_id: row.src_teamspace_id,
        source_parent_id: row.src_parent_id,
        source_inner_block_id: row.source_inner_block_id,
        kind: row.kind as LinkKind,
        snippet: truncateSnippet(rawSnippet),
        updated_at: toIso(row.src_updated_at),
      };
    });

    return {
      object: 'list',
      target_page_id: targetPageId,
      total: results.length,
      results,
    };
  }

  async getGraph(query: GraphQuery): Promise<GraphResponse> {
    const startedAt = performance.now();
    const actorId = query.actor_id ?? null;
    const allowedNodeTypes: readonly string[] =
      query.node_types && query.node_types.length > 0
        ? query.node_types
        : ['page', 'database', 'row'];
    const centerId = query.center_id ?? null;
    const depth = centerId ? query.depth : null;

    const filterReadableBatched = async (candidateIds: readonly string[]): Promise<Set<string>> => {
      const readable = new Set<string>();
      if (!this.permissionsService || candidateIds.length === 0) {
        return readable;
      }
      const BATCH_SIZE = 5_000;
      for (let i = 0; i < candidateIds.length; i += BATCH_SIZE) {
        const batch = candidateIds.slice(i, i + BATCH_SIZE);
        const batchReadable = await this.permissionsService.getReadableBlockIds(
          query.workspace_id,
          actorId,
          batch,
        );
        for (const id of batchReadable) {
          readable.add(id);
        }
      }
      return readable;
    };

    const loadBlocksByIds = async (ids: readonly string[]) => {
      if (ids.length === 0) return [];
      const rows = [];
      const BATCH_SIZE = 5_000;
      for (let i = 0; i < ids.length; i += BATCH_SIZE) {
        const batch = ids.slice(i, i + BATCH_SIZE);
        const part = await this.db
          .selectFrom('block')
          .select([
            'id',
            'workspace_id',
            'teamspace_id',
            'parent_id',
            'type',
            'title',
            'icon_cover',
            'restrict_access',
            'created_by',
            'updated_at',
          ])
          .where('workspace_id', '=', query.workspace_id)
          .where('deleted_at', 'is', null)
          .where('type', 'in', allowedNodeTypes)
          .where('id', 'in', batch)
          .execute();
        rows.push(...part);
      }
      return rows;
    };

    const visibleBlockMap = new Map<
      string,
      {
        id: string;
        workspace_id: string;
        teamspace_id: string | null;
        parent_id: string | null;
        type: string;
        title: string;
        icon_cover: Record<string, unknown> | null;
        restrict_access: boolean;
        created_by: string | null;
        updated_at: Date;
      }
    >();
    const visibleEdges: GraphEdge[] = [];
    let candidateNodeIds = new Set<string>();

    if (centerId) {
      // Bounded local-graph BFS: O(neighborhood) instead of loading all workspace blocks.
      // Verifies ACLs at every hop BEFORE expanding so unauthorized nodes never bridge paths.
      const centerRows = await loadBlocksByIds([centerId]);
      const centerBlk = centerRows[0];
      if (!centerBlk) {
        return {
          object: 'graph',
          workspace_id: query.workspace_id,
          center_id: centerId,
          depth,
          nodes: [],
          edges: [],
          stats: {
            total_nodes: 0,
            total_edges: 0,
            orphan_count: 0,
            query_ms: Number((performance.now() - startedAt).toFixed(2)),
          },
        };
      }
      const centerReadable = this.permissionsService
        ? await this.permissionsService.can(query.workspace_id, centerId, actorId, 'read')
        : this.canAccessBlock(centerBlk, actorId);
      if (!centerReadable) {
        return {
          object: 'graph',
          workspace_id: query.workspace_id,
          center_id: centerId,
          depth,
          nodes: [],
          edges: [],
          stats: {
            total_nodes: 0,
            total_edges: 0,
            orphan_count: 0,
            query_ms: Number((performance.now() - startedAt).toFixed(2)),
          },
        };
      }

      visibleBlockMap.set(centerBlk.id, centerBlk);
      const visited = new Set<string>([centerId]);
      const seenEdgeIds = new Set<string>();
      const collectedRawEdges: Array<{
        id: string;
        source_block_id: string;
        target_block_id: string;
        source_inner_block_id: string | null;
        kind: string;
      }> = [];

      let frontier: string[] = [centerId];
      for (let hop = 0; hop < query.depth && frontier.length > 0; hop += 1) {
        const hopEdges: typeof collectedRawEdges = [];
        const fetchSide = async (col: 'source_block_id' | 'target_block_id') => {
          const BATCH_SIZE = 5_000;
          for (let i = 0; i < frontier.length; i += BATCH_SIZE) {
            const batch = frontier.slice(i, i + BATCH_SIZE);
            let q = this.db
              .selectFrom('link')
              .select(['id', 'source_block_id', 'target_block_id', 'source_inner_block_id', 'kind'])
              .where('workspace_id', '=', query.workspace_id)
              .where(col, 'in', batch);
            if (query.edge_kinds && query.edge_kinds.length > 0) {
              q = q.where('kind', 'in', query.edge_kinds);
            }
            const rows = await q.execute();
            hopEdges.push(...rows);
          }
        };

        if (query.direction === 'both' || query.direction === 'outgoing') {
          await fetchSide('source_block_id');
        }
        if (query.direction === 'both' || query.direction === 'incoming') {
          await fetchSide('target_block_id');
        }

        const discoveredIds = new Set<string>();
        for (const e of hopEdges) {
          if (e.source_block_id === e.target_block_id) continue;
          if (!seenEdgeIds.has(e.id)) {
            seenEdgeIds.add(e.id);
            collectedRawEdges.push(e);
          }
          if (!visited.has(e.source_block_id)) discoveredIds.add(e.source_block_id);
          if (!visited.has(e.target_block_id)) discoveredIds.add(e.target_block_id);
        }

        if (discoveredIds.size === 0) break;

        const candidateBlocks = await loadBlocksByIds(Array.from(discoveredIds));
        let readableBlocks = candidateBlocks;
        if (this.permissionsService && candidateBlocks.length > 0) {
          const readableSet = await filterReadableBatched(candidateBlocks.map((b) => b.id));
          readableBlocks = candidateBlocks.filter((b) => readableSet.has(b.id));
        } else {
          readableBlocks = candidateBlocks.filter((b) => this.canAccessBlock(b, actorId));
        }

        const nextFrontier: string[] = [];
        for (const blk of readableBlocks) {
          visibleBlockMap.set(blk.id, blk);
          if (!visited.has(blk.id)) {
            visited.add(blk.id);
            nextFrontier.push(blk.id);
          }
        }
        frontier = nextFrontier;
      }

      // Also include any edges between already-discovered visited nodes (e.g. triangles at the boundary)
      const visitedList = Array.from(visited);
      if (visitedList.length > 1) {
        const BATCH_SIZE = 5_000;
        for (let i = 0; i < visitedList.length; i += BATCH_SIZE) {
          const batch = visitedList.slice(i, i + BATCH_SIZE);
          let q = this.db
            .selectFrom('link')
            .select(['id', 'source_block_id', 'target_block_id', 'source_inner_block_id', 'kind'])
            .where('workspace_id', '=', query.workspace_id)
            .where('source_block_id', 'in', batch);
          if (query.edge_kinds && query.edge_kinds.length > 0) {
            q = q.where('kind', 'in', query.edge_kinds);
          }
          const rows = await q.execute();
          for (const e of rows) {
            if (
              e.source_block_id !== e.target_block_id &&
              visibleBlockMap.has(e.source_block_id) &&
              visibleBlockMap.has(e.target_block_id) &&
              !seenEdgeIds.has(e.id)
            ) {
              seenEdgeIds.add(e.id);
              collectedRawEdges.push(e);
            }
          }
        }
      }

      for (const e of collectedRawEdges) {
        if (
          e.source_block_id !== e.target_block_id &&
          visibleBlockMap.has(e.source_block_id) &&
          visibleBlockMap.has(e.target_block_id)
        ) {
          visibleEdges.push({
            id: e.id,
            source: e.source_block_id,
            target: e.target_block_id,
            source_inner_block_id: e.source_inner_block_id,
            kind: e.kind as LinkKind,
          });
        }
      }
      candidateNodeIds = visited;
    } else {
      // Global graph: load all non-deleted candidate blocks in workspace & batch ACL checks
      const rawBlocks = await this.db
        .selectFrom('block')
        .select([
          'id',
          'workspace_id',
          'teamspace_id',
          'parent_id',
          'type',
          'title',
          'icon_cover',
          'restrict_access',
          'created_by',
          'updated_at',
        ])
        .where('workspace_id', '=', query.workspace_id)
        .where('deleted_at', 'is', null)
        .where('type', 'in', allowedNodeTypes)
        .execute();

      let visibleBlocks = rawBlocks;
      if (this.permissionsService && rawBlocks.length > 0) {
        const readableIds = await filterReadableBatched(rawBlocks.map((b) => b.id));
        visibleBlocks = rawBlocks.filter((b) => readableIds.has(b.id));
      } else {
        visibleBlocks = rawBlocks.filter((b) => this.canAccessBlock(b, actorId));
      }
      for (const b of visibleBlocks) {
        visibleBlockMap.set(b.id, b);
      }

      let edgeQuery = this.db
        .selectFrom('link')
        .select(['id', 'source_block_id', 'target_block_id', 'source_inner_block_id', 'kind'])
        .where('workspace_id', '=', query.workspace_id);

      if (query.edge_kinds && query.edge_kinds.length > 0) {
        edgeQuery = edgeQuery.where('kind', 'in', query.edge_kinds);
      }

      const rawEdges = await edgeQuery.execute();
      for (const e of rawEdges) {
        if (
          e.source_block_id !== e.target_block_id &&
          visibleBlockMap.has(e.source_block_id) &&
          visibleBlockMap.has(e.target_block_id)
        ) {
          visibleEdges.push({
            id: e.id,
            source: e.source_block_id,
            target: e.target_block_id,
            source_inner_block_id: e.source_inner_block_id,
            kind: e.kind as LinkKind,
          });
        }
      }
      candidateNodeIds = new Set<string>(visibleBlockMap.keys());
    }

    // 4. Filter by teamspace and search query
    const searchNeedle = query.search?.trim().toLowerCase() ?? '';
    const filteredNodeIds = new Set<string>();
    for (const id of candidateNodeIds) {
      const blk = visibleBlockMap.get(id);
      if (!blk) continue;
      if (query.teamspace_id && blk.teamspace_id !== query.teamspace_id) {
        if (!centerId || id !== centerId) continue;
      }
      if (searchNeedle.length > 0) {
        const titleMatch = blk.title.toLowerCase().includes(searchNeedle);
        if (!titleMatch && (!centerId || id !== centerId)) continue;
      }
      filteredNodeIds.add(id);
    }

    // 5. Filter edges to the remaining node set and compute degrees
    const finalEdges = visibleEdges.filter(
      (e) => filteredNodeIds.has(e.source) && filteredNodeIds.has(e.target),
    );

    const inDegree = new Map<string, number>();
    const outDegree = new Map<string, number>();
    for (const e of finalEdges) {
      outDegree.set(e.source, (outDegree.get(e.source) ?? 0) + 1);
      inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
    }

    let orphanCount = 0;
    const finalNodeIds: string[] = [];
    for (const id of filteredNodeIds) {
      const deg = (inDegree.get(id) ?? 0) + (outDegree.get(id) ?? 0);
      const isOrphan = deg === 0;
      if (isOrphan) orphanCount += 1;
      if (!query.include_orphans && isOrphan && id !== centerId) {
        continue;
      }
      finalNodeIds.push(id);
    }

    // 6. Fetch brief preview snippets for nodes (batch query; skipped if >2,500 nodes for 10k speed)
    const snippetByPage = new Map<string, string>();
    if (finalNodeIds.length > 0 && finalNodeIds.length <= 2500) {
      const projRows = await this.db
        .selectFrom('block_projection')
        .select(['page_block_id', 'plain_text'])
        .where('workspace_id', '=', query.workspace_id)
        .where('page_block_id', 'in', finalNodeIds)
        .where('position', '=', 1)
        .execute();
      for (const row of projRows) {
        if (row.plain_text.trim().length > 0) {
          snippetByPage.set(row.page_block_id, truncateSnippet(row.plain_text, 140));
        }
      }
    }

    const nodes: GraphNode[] = finalNodeIds.map((id) => {
      const blk = visibleBlockMap.get(id)!;
      return {
        id: blk.id,
        title: blk.title,
        type: blk.type as BlockType,
        teamspace_id: blk.teamspace_id,
        parent_id: blk.parent_id,
        icon_cover: normalizeIconCover(blk.icon_cover),
        in_degree: inDegree.get(id) ?? 0,
        out_degree: outDegree.get(id) ?? 0,
        snippet: snippetByPage.get(id) ?? '',
        updated_at: toIso(blk.updated_at),
      };
    });

    return {
      object: 'graph',
      workspace_id: query.workspace_id,
      center_id: centerId,
      depth,
      nodes,
      edges: finalEdges,
      stats: {
        total_nodes: nodes.length,
        total_edges: finalEdges.length,
        orphan_count: orphanCount,
        query_ms: Number((performance.now() - startedAt).toFixed(2)),
      },
    };
  }
}
