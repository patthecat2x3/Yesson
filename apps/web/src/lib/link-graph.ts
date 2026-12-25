import type {
  BacklinksDisplayMode,
  GraphDirection,
  GraphNodeType,
  LinkKind,
} from '@yesson/contracts';
import { Y } from '@yesson/editor';
import { iconToShortString, type WorkspacePageRecord } from '../types/page';

export type { BacklinksDisplayMode, GraphDirection, GraphNodeType, LinkKind };

export interface ClientExtractedLink {
  sourcePageId: string;
  sourceInnerBlockId: string | null;
  targetPageId: string;
  kind: LinkKind;
  snippet: string;
}

export interface ClientBacklinkItem {
  id: string;
  sourcePageId: string;
  sourceTitle: string;
  sourceIcon: string;
  sourceInnerBlockId: string | null;
  kind: LinkKind;
  snippet: string;
  updatedAt: string;
}

export interface ClientGraphNode {
  id: string;
  title: string;
  icon: string;
  type: GraphNodeType;
  teamspaceId: string | null;
  section: string;
  inDegree: number;
  outDegree: number;
  snippet: string;
  updatedAt: string;
}

export interface ClientGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: LinkKind;
  sourceInnerBlockId: string | null;
}

export interface ClientGraphData {
  nodes: ClientGraphNode[];
  edges: ClientGraphEdge[];
  orphanCount: number;
}

export interface ClientGraphFilterOptions {
  teamspaceId?: string | null;
  nodeTypes?: readonly GraphNodeType[];
  edgeKinds?: readonly LinkKind[];
  search?: string;
  includeOrphans?: boolean;
  centerId?: string | null;
  depth?: number;
  direction?: GraphDirection;
}

function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function truncateSnippet(s: string, maxLen = 150): string {
  const cleaned = normalizeWhitespace(s);
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function getStringAttr(attrs: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = attrs[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function extractElementPlainText(node: Y.XmlElement): string {
  const parts: string[] = [];
  const attrs = node.getAttributes() as Record<string, unknown>;
  if (node.nodeName === 'mention') {
    const label = typeof attrs['label'] === 'string' ? attrs['label'] : '';
    const trigger = attrs['trigger'] === '[[' ? '[[' : '@';
    if (label) {
      parts.push(trigger === '[[' ? `[[${label}]]` : `@${label}`);
    }
  } else if (node.nodeName === 'linkToPage' || node.nodeName === 'childPage') {
    const title = typeof attrs['title'] === 'string' ? attrs['title'] : '';
    if (title) parts.push(title);
  }
  for (let i = 0; i < node.length; i += 1) {
    const child = node.get(i);
    if (child instanceof Y.XmlText) {
      parts.push(child.toString());
    } else if (child instanceof Y.XmlElement) {
      const sub = extractElementPlainText(child);
      if (sub) parts.push(sub);
    }
  }
  return normalizeWhitespace(parts.join(' '));
}

/**
 * Extracts all outgoing page links (`[[wikilinks]]`, `@page` mentions,
 * Link-to-Page, Child Page, Synced Block references) and their block snippets
 * from a Yjs document.
 */
export function extractLinksFromYDoc(
  ydoc: Y.Doc,
  sourcePageId: string,
): { links: ClientExtractedLink[]; firstSnippet: string } {
  const pmFragment = ydoc.getXmlFragment('prosemirror');
  const fragment = pmFragment.length > 0 ? pmFragment : ydoc.getXmlFragment('default');

  const linkMap = new Map<string, ClientExtractedLink>();
  let firstSnippet = '';

  const addLink = (
    sourceInnerBlockId: string | null,
    targetPageId: string,
    kind: LinkKind,
    snippet: string,
  ) => {
    if (!targetPageId || targetPageId === sourcePageId) return;
    const key = `${sourceInnerBlockId ?? ''}|${targetPageId}|${kind}`;
    if (!linkMap.has(key)) {
      linkMap.set(key, {
        sourcePageId,
        sourceInnerBlockId,
        targetPageId,
        kind,
        snippet: truncateSnippet(snippet),
      });
    }
  };

  const walk = (
    node: Y.XmlElement | Y.XmlText,
    enclosingBlockId: string | null,
    enclosingBlockText: string,
  ) => {
    if (node instanceof Y.XmlText) {
      const delta = node.toDelta() as Array<{
        insert?: unknown;
        attributes?: Record<string, unknown>;
      }>;
      for (const op of delta) {
        if (op.attributes) {
          const mentionAttr = op.attributes['mention'];
          if (mentionAttr && typeof mentionAttr === 'object') {
            const rec = mentionAttr as Record<string, unknown>;
            if (rec['kind'] === undefined || rec['kind'] === 'page') {
              const target = getStringAttr(rec, ['targetId', 'targetBlockId', 'pageId', 'id']);
              if (target) {
                const kind: LinkKind = rec['trigger'] === '[[' ? 'wikilink' : 'mention';
                addLink(enclosingBlockId, target, kind, enclosingBlockText);
              }
            }
          }
        }
      }
      return;
    }

    const attrs = node.getAttributes() as Record<string, unknown>;
    const ownBlockId = getStringAttr(attrs, ['blockId']);
    const activeBlockId = ownBlockId ?? enclosingBlockId;
    const needsText =
      !firstSnippet ||
      node.nodeName === 'linkToPage' ||
      node.nodeName === 'pageLink' ||
      node.nodeName === 'childPage' ||
      node.nodeName === 'mention' ||
      node.nodeName === 'syncedBlock';
    const blockText = ownBlockId && needsText ? extractElementPlainText(node) : enclosingBlockText;

    if (ownBlockId && !firstSnippet && blockText.length > 0) {
      firstSnippet = truncateSnippet(blockText, 120);
    }

    if (
      node.nodeName === 'linkToPage' ||
      node.nodeName === 'pageLink' ||
      node.nodeName === 'childPage'
    ) {
      const target = getStringAttr(attrs, ['targetPageId', 'targetBlockId', 'pageId', 'targetId']);
      if (target) {
        addLink(activeBlockId, target, 'wikilink', blockText || `Link to page`);
      }
    } else if (node.nodeName === 'mention') {
      const kindAttr = attrs['kind'];
      if (kindAttr === undefined || kindAttr === 'page') {
        const target = getStringAttr(attrs, ['targetId', 'targetBlockId', 'pageId', 'id']);
        if (target) {
          const linkKind: LinkKind = attrs['trigger'] === '[[' ? 'wikilink' : 'mention';
          addLink(activeBlockId, target, linkKind, blockText);
        }
      }
    } else if (node.nodeName === 'syncedBlock') {
      const target = getStringAttr(attrs, [
        'sourcePageId',
        'syncedFromBlockId',
        'sourceBlockId',
        'targetBlockId',
      ]);
      if (target) {
        addLink(activeBlockId, target, 'synced_block', blockText || 'Synced block reference');
      }
    }

    // Walk Yjs linked list directly to avoid O(N²) `get(i)` scans and per-node array allocations
    let item = node._start;
    while (item !== null) {
      if (!item.deleted) {
        const content = item.content.getContent();
        for (let k = 0; k < content.length; k += 1) {
          const child = content[k];
          if (child instanceof Y.XmlElement || child instanceof Y.XmlText) {
            walk(child, activeBlockId, blockText);
          }
        }
      }
      item = item.right;
    }
  };

  let rootItem = fragment._start;
  while (rootItem !== null) {
    if (!rootItem.deleted) {
      const content = rootItem.content.getContent();
      for (let k = 0; k < content.length; k += 1) {
        const child = content[k];
        if (child instanceof Y.XmlElement || child instanceof Y.XmlText) {
          walk(child, null, '');
        }
      }
    }
    rootItem = rootItem.right;
  }

  return {
    links: Array.from(linkMap.values()),
    firstSnippet,
  };
}

/**
 * Propagates a page rename (and optional icon change) across all cached Yjs
 * documents so `[[wikilinks]]`, `@page` mentions, `LinkToPage`, and `ChildPage`
 * blocks update their displayed titles automatically everywhere.
 */
export function propagatePageRenameToYDocs(
  ydocs: ReadonlyMap<string, Y.Doc>,
  targetPageId: string,
  newTitle: string,
  newIcon?: string,
): number {
  let updatedCount = 0;

  for (const [, ydoc] of ydocs) {
    const pmFragment = ydoc.getXmlFragment('prosemirror');
    const fragment = pmFragment.length > 0 ? pmFragment : ydoc.getXmlFragment('default');
    if (fragment.length === 0) continue;

    ydoc.transact(() => {
      const visit = (node: Y.XmlElement) => {
        const attrs = node.getAttributes() as Record<string, unknown>;
        if (node.nodeName === 'mention') {
          if (attrs['kind'] === 'page' && attrs['targetId'] === targetPageId) {
            if (attrs['label'] !== newTitle) {
              node.setAttribute('label', newTitle);
              updatedCount += 1;
            }
            if (newIcon !== undefined && attrs['icon'] !== newIcon) {
              node.setAttribute('icon', newIcon);
            }
          }
        } else if (node.nodeName === 'linkToPage') {
          if (attrs['targetPageId'] === targetPageId) {
            if (attrs['title'] !== newTitle) {
              node.setAttribute('title', newTitle);
              updatedCount += 1;
            }
            if (newIcon !== undefined && attrs['icon'] !== newIcon) {
              node.setAttribute('icon', newIcon);
            }
          }
        } else if (node.nodeName === 'childPage') {
          if (attrs['pageId'] === targetPageId) {
            if (attrs['title'] !== newTitle) {
              node.setAttribute('title', newTitle);
              updatedCount += 1;
            }
            if (newIcon !== undefined && attrs['icon'] !== newIcon) {
              node.setAttribute('icon', newIcon);
            }
          }
        }

        for (let i = 0; i < node.length; i += 1) {
          const child = node.get(i);
          if (child instanceof Y.XmlElement) {
            visit(child);
          }
        }
      };

      for (let i = 0; i < fragment.length; i += 1) {
        const child = fragment.get(i);
        if (child instanceof Y.XmlElement) {
          visit(child);
        }
      }
    }, 'yesson-rename-sync');
  }

  return updatedCount;
}

/**
 * Builds the live workspace link index from active (non-trashed) pages and Yjs docs.
 */
export function buildWorkspaceLinkIndex(
  activePages: readonly WorkspacePageRecord[],
  ydocs: ReadonlyMap<string, Y.Doc>,
): {
  links: ClientExtractedLink[];
  snippetsByPage: Map<string, string>;
} {
  const activeIdSet = new Set(activePages.map((p) => p.id));
  const allLinks: ClientExtractedLink[] = [];
  const snippetsByPage = new Map<string, string>();

  for (const page of activePages) {
    const doc = ydocs.get(page.id);
    if (!doc) continue;
    const { links, firstSnippet } = extractLinksFromYDoc(doc, page.id);
    if (firstSnippet) {
      snippetsByPage.set(page.id, firstSnippet);
    }
    for (const link of links) {
      // Strictly exclude links to trashed/non-existent pages (zero broken backlinks)
      if (activeIdSet.has(link.targetPageId)) {
        allLinks.push(link);
      }
    }
  }

  return { links: allLinks, snippetsByPage };
}

/**
 * Returns live incoming backlinks for a target page, using the source page's
 * current live title and icon.
 */
export function getBacklinksForPage(
  targetPageId: string,
  activePages: readonly WorkspacePageRecord[],
  allLinks: readonly ClientExtractedLink[],
): ClientBacklinkItem[] {
  const pageMap = new Map(activePages.map((p) => [p.id, p]));
  if (!pageMap.has(targetPageId)) return [];

  const results: ClientBacklinkItem[] = [];
  for (const link of allLinks) {
    if (link.targetPageId !== targetPageId) continue;
    const sourcePage = pageMap.get(link.sourcePageId);
    if (!sourcePage) continue;
    results.push({
      id: `${link.sourcePageId}:${link.sourceInnerBlockId ?? 'root'}:${link.kind}`,
      sourcePageId: sourcePage.id,
      sourceTitle: sourcePage.title || 'Untitled',
      sourceIcon: iconToShortString(sourcePage.icon),
      sourceInnerBlockId: link.sourceInnerBlockId,
      kind: link.kind,
      snippet: link.snippet,
      updatedAt: sourcePage.updatedAt ?? new Date().toISOString(),
    });
  }

  return results;
}

/**
 * Filters and constructs Global or Local Graph data from active pages and links.
 */
export function buildFilteredGraphData(
  activePages: readonly WorkspacePageRecord[],
  allLinks: readonly ClientExtractedLink[],
  snippetsByPage: ReadonlyMap<string, string>,
  options: ClientGraphFilterOptions = {},
): ClientGraphData {
  const nodeTypeSet = new Set<GraphNodeType>(
    options.nodeTypes && options.nodeTypes.length > 0
      ? options.nodeTypes
      : ['page', 'database', 'row'],
  );
  const edgeKindSet = new Set<LinkKind>(
    options.edgeKinds && options.edgeKinds.length > 0
      ? options.edgeKinds
      : ['wikilink', 'mention', 'relation', 'synced_block', 'embed'],
  );

  const pageMap = new Map(activePages.map((p) => [p.id, p]));
  const visibleEdges: ClientGraphEdge[] = [];

  for (const link of allLinks) {
    if (
      link.sourcePageId !== link.targetPageId &&
      edgeKindSet.has(link.kind) &&
      pageMap.has(link.sourcePageId) &&
      pageMap.has(link.targetPageId)
    ) {
      visibleEdges.push({
        id: `${link.sourcePageId}->${link.targetPageId}:${link.kind}:${link.sourceInnerBlockId ?? 'root'}`,
        source: link.sourcePageId,
        target: link.targetPageId,
        kind: link.kind,
        sourceInnerBlockId: link.sourceInnerBlockId,
      });
    }
  }

  // Local graph BFS if centerId is provided
  let candidateIds = new Set<string>(pageMap.keys());
  const centerId = options.centerId ?? null;
  if (centerId && pageMap.has(centerId)) {
    const outAdj = new Map<string, string[]>();
    const inAdj = new Map<string, string[]>();
    for (const e of visibleEdges) {
      let o = outAdj.get(e.source);
      if (!o) {
        o = [];
        outAdj.set(e.source, o);
      }
      o.push(e.target);

      let i = inAdj.get(e.target);
      if (!i) {
        i = [];
        inAdj.set(e.target, i);
      }
      i.push(e.source);
    }

    const direction = options.direction ?? 'both';
    const maxDepth = Math.min(3, Math.max(1, options.depth ?? 1));
    const visited = new Set<string>([centerId]);
    let frontier = [centerId];

    for (let hop = 0; hop < maxDepth && frontier.length > 0; hop += 1) {
      const next: string[] = [];
      for (const id of frontier) {
        const neighbors: string[] = [];
        if (direction === 'both' || direction === 'outgoing') {
          const outs = outAdj.get(id);
          if (outs) neighbors.push(...outs);
        }
        if (direction === 'both' || direction === 'incoming') {
          const incs = inAdj.get(id);
          if (incs) neighbors.push(...incs);
        }
        for (const nb of neighbors) {
          if (!visited.has(nb)) {
            visited.add(nb);
            next.push(nb);
          }
        }
      }
      frontier = next;
    }
    candidateIds = visited;
  }

  const resolvePageNodeType = (p: WorkspacePageRecord): GraphNodeType =>
    p.databaseCollectionId ? 'database' : p.databaseRowMeta ? 'row' : 'page';

  const needle = (options.search ?? '').trim().toLowerCase();
  const filteredIds = new Set<string>();
  for (const id of candidateIds) {
    const p = pageMap.get(id);
    if (!p) continue;
    const nodeType = resolvePageNodeType(p);
    if (!nodeTypeSet.has(nodeType) && id !== centerId) continue;
    if (options.teamspaceId && p.teamspaceId !== options.teamspaceId && id !== centerId) {
      continue;
    }
    if (needle.length > 0 && id !== centerId) {
      const titleHit = (p.title || 'Untitled').toLowerCase().includes(needle);
      const snippetHit = (snippetsByPage.get(id) ?? '').toLowerCase().includes(needle);
      if (!titleHit && !snippetHit) continue;
    }
    filteredIds.add(id);
  }

  const finalEdges = visibleEdges.filter(
    (e) => filteredIds.has(e.source) && filteredIds.has(e.target),
  );

  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  for (const e of finalEdges) {
    outDeg.set(e.source, (outDeg.get(e.source) ?? 0) + 1);
    inDeg.set(e.target, (inDeg.get(e.target) ?? 0) + 1);
  }

  const includeOrphans = options.includeOrphans ?? true;
  let orphanCount = 0;
  const nodes: ClientGraphNode[] = [];

  for (const id of filteredIds) {
    const p = pageMap.get(id)!;
    const ind = inDeg.get(id) ?? 0;
    const outd = outDeg.get(id) ?? 0;
    const isOrphan = ind + outd === 0;
    if (isOrphan) orphanCount += 1;
    if (!includeOrphans && isOrphan && id !== centerId) continue;

    nodes.push({
      id: p.id,
      title: p.title || 'Untitled',
      icon: iconToShortString(p.icon),
      type: resolvePageNodeType(p),
      teamspaceId: p.teamspaceId ?? null,
      section: p.section ?? 'private',
      inDegree: ind,
      outDegree: outd,
      snippet: snippetsByPage.get(id) ?? '',
      updatedAt: p.updatedAt ?? new Date().toISOString(),
    });
  }

  return { nodes, edges: finalEdges, orphanCount };
}

/**
 * Generates a deterministic large-scale graph (e.g. 10,000 nodes / 50,000 edges)
 * for stress testing and WebGL FPS verification.
 */
export function generateSyntheticGraphData(nodeCount: number, edgeCount: number): ClientGraphData {
  const types: GraphNodeType[] = ['page', 'page', 'page', 'database', 'row'];
  const kinds: LinkKind[] = ['wikilink', 'mention', 'relation', 'synced_block'];
  const teamspaces = ['ts-general', 'ts-eng', 'ts-product', null];

  const inDeg = new Int32Array(nodeCount);
  const outDeg = new Int32Array(nodeCount);
  const edges: ClientGraphEdge[] = new Array(edgeCount);

  // Deterministic PRNG (Mulberry32)
  let seed = 0x5f3759df;
  const nextRand = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const seenPairs = new Set<number>();
  let generated = 0;
  let attempts = 0;
  while (generated < edgeCount && attempts < edgeCount * 5) {
    attempts += 1;
    const src = Math.floor(nextRand() * nodeCount);
    // Prefer clustered local connections + some hub connections
    let tgt =
      nextRand() < 0.7
        ? (src + 1 + Math.floor(nextRand() * Math.min(40, nodeCount - 1))) % nodeCount
        : Math.floor(nextRand() * Math.min(200, nodeCount));
    if (tgt === src) tgt = (src + 1) % nodeCount;

    const pairKey = src * nodeCount + tgt;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);

    outDeg[src] = (outDeg[src] ?? 0) + 1;
    inDeg[tgt] = (inDeg[tgt] ?? 0) + 1;

    edges[generated] = {
      id: `syn-e-${generated}`,
      source: `syn-n-${src}`,
      target: `syn-n-${tgt}`,
      kind: kinds[generated % kinds.length]!,
      sourceInnerBlockId: null,
    };
    generated += 1;
  }
  edges.length = generated;

  let orphanCount = 0;
  const nodes: ClientGraphNode[] = new Array(nodeCount);
  const nowIso = '2026-12-17T12:00:00.000Z';

  for (let i = 0; i < nodeCount; i += 1) {
    const ind = inDeg[i] ?? 0;
    const outd = outDeg[i] ?? 0;
    if (ind + outd === 0) orphanCount += 1;
    nodes[i] = {
      id: `syn-n-${i}`,
      title: `Node ${i + 1}`,
      icon: i % 5 === 3 ? '🗂️' : '📄',
      type: types[i % types.length]!,
      teamspaceId: teamspaces[i % teamspaces.length] ?? null,
      section: i % 4 === 3 ? 'private' : 'teamspace',
      inDegree: ind,
      outDegree: outd,
      snippet: `Synthetic knowledge node #${i + 1}`,
      updatedAt: nowIso,
    };
  }

  return { nodes, edges, orphanCount };
}
