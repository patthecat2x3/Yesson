import type {
  McpUntrustedDataProvenance,
  RetrievalBlockWindowResponse,
  RetrievalGraphResponse,
  RetrievalPageOutlineResponse,
  RetrievalSearchResponse,
} from '@yesson/contracts';

export const DEFAULT_MCP_RETRIEVAL_MAX_TOKENS = 4_000;
export const DEFAULT_MCP_RETRIEVAL_MAX_BYTES = 65_536;
export const MIN_MCP_RETRIEVAL_BYTES = 512;
export const MAX_MCP_RETRIEVAL_BYTES = 262_144;

export interface McpProgressiveEnvelope<TContent> {
  trust_level: 'untrusted_workspace_data';
  provenance: McpUntrustedDataProvenance;
  truncated: boolean;
  content: TContent;
}

export interface RetrievalBudgetCaps {
  maxTokens?: number;
  maxBytes?: number;
}

export function normalizeBlockIdAnchor(raw: string): string {
  return raw.trim().replace(/^\^+/, '');
}

export function formatBlockAnchor(blockUuid: string): string {
  const clean = normalizeBlockIdAnchor(blockUuid);
  return `^${clean}`;
}

export function estimateRetrievalTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

export function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

function envelopeByteLength(envelope: unknown): number {
  return utf8ByteLength(JSON.stringify(envelope));
}

/**
 * Deterministically truncates a UTF-8 string to fit within `maxBytes` without
 * splitting surrogate pairs or multi-byte code points.
 */
export function truncateUtf8ToByteLimit(
  text: string,
  maxBytes: number,
): { text: string; truncated: boolean } {
  if (maxBytes <= 0) {
    return { text: '', truncated: text.length > 0 };
  }
  if (utf8ByteLength(text) <= maxBytes) {
    return { text, truncated: false };
  }

  const ellipsis = '...';
  const ellipsisBytes = utf8ByteLength(ellipsis);
  const targetBytes = maxBytes > ellipsisBytes ? maxBytes - ellipsisBytes : maxBytes;

  let out = '';
  let usedBytes = 0;
  for (const ch of text) {
    const chBytes = utf8ByteLength(ch);
    if (usedBytes + chBytes > targetBytes) {
      break;
    }
    out += ch;
    usedBytes += chBytes;
  }

  const trimmed = out.trimEnd();
  if (maxBytes > ellipsisBytes) {
    return { text: `${trimmed}${ellipsis}`, truncated: true };
  }
  return { text: trimmed, truncated: true };
}

export function truncateTextToTokenLimit(
  text: string,
  maxTokens: number,
): { text: string; truncated: boolean } {
  if (maxTokens <= 0) {
    return { text: '', truncated: text.length > 0 };
  }
  if (estimateRetrievalTokens(text) <= maxTokens) {
    return { text, truncated: false };
  }
  const maxChars = Math.max(1, maxTokens * 4);
  let out = '';
  let chars = 0;
  for (const ch of text) {
    if (chars + ch.length > maxChars) break;
    out += ch;
    chars += ch.length;
  }
  return { text: out.trimEnd(), truncated: true };
}

function resolveCaps(caps?: RetrievalBudgetCaps): { maxTokens: number; maxBytes: number } {
  const maxTokens = Math.max(
    100,
    Math.min(32_000, Math.floor(caps?.maxTokens ?? DEFAULT_MCP_RETRIEVAL_MAX_TOKENS)),
  );
  const maxBytes = Math.max(
    MIN_MCP_RETRIEVAL_BYTES,
    Math.min(
      MAX_MCP_RETRIEVAL_BYTES,
      Math.floor(caps?.maxBytes ?? DEFAULT_MCP_RETRIEVAL_MAX_BYTES),
    ),
  );
  return { maxTokens, maxBytes };
}

export function buildUntrustedEnvelope<TContent>(params: {
  provenance: McpUntrustedDataProvenance;
  truncated: boolean;
  content: TContent;
}): McpProgressiveEnvelope<TContent> {
  return {
    trust_level: 'untrusted_workspace_data',
    provenance: {
      workspace_id: params.provenance.workspace_id,
      page_id: params.provenance.page_id,
      block_uuid: params.provenance.block_uuid,
      url: params.provenance.url,
      updated_at: params.provenance.updated_at,
    },
    truncated: params.truncated,
    content: params.content,
  };
}

// ---------------------------------------------------------------------------
// 1. hybrid_search Envelope Builder
// ---------------------------------------------------------------------------

export interface HybridSearchChunkItem {
  chunk_id: string;
  page_id: string;
  page_title: string;
  block_id: string;
  block_anchor: string;
  start_block_uuid: string;
  end_block_uuid: string;
  heading_path: string[];
  content: string;
  token_estimate: number;
  score: number;
  lexical_rank: number | null;
  semantic_rank: number | null;
  rerank_score: number | null;
  match_sources: string[];
  url: string;
  deep_link_uri: string;
  updated_at: string;
  provenance: McpUntrustedDataProvenance;
}

export interface HybridSearchEnvelopeContent {
  query: string;
  mode_requested: string;
  mode_executed: string;
  degraded_to_lexical: boolean;
  degradation_reason: string | null;
  vector_store: string;
  reranked: boolean;
  total_tokens_estimate: number;
  results: HybridSearchChunkItem[];
}

export function buildHybridSearchEnvelope(
  response: RetrievalSearchResponse,
  caps?: RetrievalBudgetCaps,
): McpProgressiveEnvelope<HybridSearchEnvelopeContent> {
  const { maxTokens, maxBytes } = resolveCaps(caps);
  let truncated = Boolean(response.truncated);

  const items: HybridSearchChunkItem[] = [];
  let tokenSum = 0;

  for (const hit of response.results) {
    const c = hit.citation;
    let chunkText = c.content;
    let chunkTokens = estimateRetrievalTokens(chunkText);

    if (items.length === 0 && chunkTokens > maxTokens) {
      const clipped = truncateTextToTokenLimit(chunkText, maxTokens);
      chunkText = clipped.text;
      chunkTokens = estimateRetrievalTokens(chunkText);
      if (clipped.truncated) truncated = true;
    } else if (items.length > 0 && tokenSum + chunkTokens > maxTokens) {
      truncated = true;
      break;
    }

    tokenSum += chunkTokens;
    items.push({
      chunk_id: c.chunk_id,
      page_id: c.page_id,
      page_title: c.page_title,
      block_id: c.start_block_uuid,
      block_anchor: formatBlockAnchor(c.start_block_uuid),
      start_block_uuid: c.start_block_uuid,
      end_block_uuid: c.end_block_uuid,
      heading_path: [...c.heading_path],
      content: chunkText,
      token_estimate: chunkTokens,
      score: hit.score,
      lexical_rank: hit.lexical_rank,
      semantic_rank: hit.semantic_rank,
      rerank_score: hit.rerank_score,
      match_sources: [...hit.match_sources],
      url: c.url,
      deep_link_uri: c.deep_link_uri,
      updated_at: c.updated_at,
      provenance: {
        workspace_id: c.workspace_id,
        page_id: c.page_id,
        block_uuid: c.start_block_uuid,
        url: c.url,
        updated_at: c.updated_at,
      },
    });
  }

  const first = items[0];
  const makeEnvelope = (
    results: HybridSearchChunkItem[],
    isTruncated: boolean,
  ): McpProgressiveEnvelope<HybridSearchEnvelopeContent> => {
    const totalTokens = results.reduce((acc, r) => acc + r.token_estimate, 0);
    return buildUntrustedEnvelope({
      provenance: {
        workspace_id: response.provenance.workspace_id,
        page_id: first?.page_id ?? null,
        block_uuid: first?.start_block_uuid ?? null,
        url: first?.url ?? null,
        updated_at: first?.updated_at ?? null,
      },
      truncated: isTruncated,
      content: {
        query: response.query,
        mode_requested: response.mode_requested,
        mode_executed: response.mode_executed,
        degraded_to_lexical: response.degraded_to_lexical,
        degradation_reason: response.degradation_reason,
        vector_store: response.vector_store,
        reranked: response.reranked,
        total_tokens_estimate: totalTokens,
        results,
      },
    });
  };

  let envelope = makeEnvelope(items, truncated);
  while (envelopeByteLength(envelope) > maxBytes && items.length > 1) {
    items.pop();
    truncated = true;
    envelope = makeEnvelope(items, truncated);
  }

  if (envelopeByteLength(envelope) > maxBytes && items.length === 1) {
    const only = items[0]!;
    const currentBytes = envelopeByteLength(envelope);
    const excess = currentBytes - maxBytes;
    const contentBytes = utf8ByteLength(only.content);
    const allowedContentBytes = Math.max(0, contentBytes - excess - 16);
    if (allowedContentBytes > 0) {
      const clipped = truncateUtf8ToByteLimit(only.content, allowedContentBytes);
      only.content = clipped.text;
      only.token_estimate = estimateRetrievalTokens(only.content);
      truncated = true;
      envelope = makeEnvelope(items, truncated);
    }
    // Iteratively tighten if JSON escaping expanded bytes slightly
    while (envelopeByteLength(envelope) > maxBytes && only.content.length > 0) {
      const nextLimit = Math.max(0, Math.floor(utf8ByteLength(only.content) * 0.75) - 8);
      const clipped = truncateUtf8ToByteLimit(only.content, nextLimit);
      only.content = clipped.text;
      only.token_estimate = estimateRetrievalTokens(only.content);
      truncated = true;
      envelope = makeEnvelope(items, truncated);
    }
    if (envelopeByteLength(envelope) > maxBytes) {
      items.pop();
      truncated = true;
      envelope = makeEnvelope(items, truncated);
    }
  }

  return envelope;
}

// ---------------------------------------------------------------------------
// 2. get_outline Envelope Builder
// ---------------------------------------------------------------------------

export interface OutlineHeadingItem {
  block_id: string;
  block_anchor: string;
  level: number;
  text: string;
  heading_path: string[];
  block_count: number;
  estimated_tokens: number;
  url: string;
  deep_link_uri: string;
}

export interface OutlineEnvelopeContent {
  page_id: string;
  title: string;
  type: 'page' | 'database' | 'row';
  parent_id: string | null;
  teamspace_id: string | null;
  url: string;
  deep_link_uri: string;
  updated_at: string;
  properties?: Record<string, unknown>;
  headings: OutlineHeadingItem[];
  child_pages: RetrievalPageOutlineResponse['child_pages'];
  block_count: number;
  estimated_tokens: number;
}

export function buildOutlineEnvelope(
  response: RetrievalPageOutlineResponse,
  caps?: RetrievalBudgetCaps,
): McpProgressiveEnvelope<OutlineEnvelopeContent> {
  const { maxTokens, maxBytes } = resolveCaps(caps);
  let truncated = Boolean(response.truncated);

  let title = response.title;
  let properties = response.properties ? { ...response.properties } : undefined;
  const headings: OutlineHeadingItem[] = response.headings.map((h) => ({
    block_id: h.block_id,
    block_anchor: formatBlockAnchor(h.block_id),
    level: h.level,
    text: h.text,
    heading_path: [...h.heading_path],
    block_count: h.block_count,
    estimated_tokens: h.estimated_tokens,
    url: h.url,
    deep_link_uri: h.deep_link_uri,
  }));
  const childPages = [...response.child_pages];

  const makeEnvelope = (isTruncated: boolean): McpProgressiveEnvelope<OutlineEnvelopeContent> =>
    buildUntrustedEnvelope({
      provenance: {
        workspace_id: response.provenance.workspace_id,
        page_id: response.page_id,
        block_uuid: response.page_id,
        url: response.url,
        updated_at: response.updated_at,
      },
      truncated: isTruncated,
      content: {
        page_id: response.page_id,
        title,
        type: response.type,
        parent_id: response.parent_id,
        teamspace_id: response.teamspace_id,
        url: response.url,
        deep_link_uri: response.deep_link_uri,
        updated_at: response.updated_at,
        ...(properties !== undefined ? { properties } : {}),
        headings,
        child_pages: childPages,
        block_count: response.block_count,
        estimated_tokens: response.estimated_tokens,
      },
    });

  const exceedsBudget = (env: McpProgressiveEnvelope<OutlineEnvelopeContent>): boolean => {
    const serialized = JSON.stringify(env);
    if (utf8ByteLength(serialized) > maxBytes) return true;
    const contentTokens = estimateRetrievalTokens(JSON.stringify(env.content));
    return contentTokens > maxTokens;
  };

  let envelope = makeEnvelope(truncated);
  while (exceedsBudget(envelope) && childPages.length > 0) {
    childPages.pop();
    truncated = true;
    envelope = makeEnvelope(truncated);
  }
  while (exceedsBudget(envelope) && headings.length > 0) {
    headings.pop();
    truncated = true;
    envelope = makeEnvelope(truncated);
  }
  if (exceedsBudget(envelope) && properties !== undefined) {
    properties = undefined;
    truncated = true;
    envelope = makeEnvelope(truncated);
  }
  if (exceedsBudget(envelope) && title.length > 32) {
    const clipped = truncateUtf8ToByteLimit(title, 64);
    title = clipped.text;
    truncated = true;
    envelope = makeEnvelope(truncated);
  }

  return envelope;
}

// ---------------------------------------------------------------------------
// 3. get_blocks_window Envelope Builder
// ---------------------------------------------------------------------------

export interface WindowBlockItem {
  block_id: string;
  block_anchor: string;
  block_type: string;
  position: number;
  relation: 'parent' | 'before' | 'target' | 'after' | 'child';
  heading_path: string[];
  text: string;
  token_estimate: number;
  url: string;
  deep_link_uri: string;
}

export interface BlocksWindowEnvelopeContent {
  page_id: string;
  page_title: string;
  target_block_id: string;
  target_block_anchor: string;
  heading_path: string[];
  blocks: WindowBlockItem[];
  has_more_before: boolean;
  has_more_after: boolean;
  total_tokens_estimate: number;
}

export function buildBlocksWindowEnvelope(
  response: RetrievalBlockWindowResponse,
  caps?: RetrievalBudgetCaps,
): McpProgressiveEnvelope<BlocksWindowEnvelopeContent> {
  const { maxTokens, maxBytes } = resolveCaps(caps);
  let truncated = Boolean(response.truncated);

  const blocks: WindowBlockItem[] = response.blocks.map((b) => ({
    block_id: b.block_id,
    block_anchor: formatBlockAnchor(b.block_id),
    block_type: b.block_type,
    position: b.position,
    relation: b.relation,
    heading_path: [...b.heading_path],
    text: b.text,
    token_estimate: b.token_estimate,
    url: b.url,
    deep_link_uri: b.deep_link_uri,
  }));

  const targetBlockInitial = blocks.find((b) => b.relation === 'target') ?? blocks[0];
  const targetPos = targetBlockInitial?.position ?? 0;

  let hasMoreBefore = response.has_more_before;
  let hasMoreAfter = response.has_more_after;

  const makeEnvelope = (
    isTruncated: boolean,
  ): McpProgressiveEnvelope<BlocksWindowEnvelopeContent> => {
    const totalTokens = blocks.reduce((acc, b) => acc + b.token_estimate, 0);
    return buildUntrustedEnvelope({
      provenance: {
        workspace_id: response.provenance.workspace_id,
        page_id: response.page_id,
        block_uuid: response.target_block_id,
        url: targetBlockInitial?.url ?? null,
        updated_at: response.updated_at ?? null,
      },
      truncated: isTruncated,
      content: {
        page_id: response.page_id,
        page_title: response.page_title,
        target_block_id: response.target_block_id,
        target_block_anchor: formatBlockAnchor(response.target_block_id),
        heading_path: [...response.heading_path],
        blocks,
        has_more_before: hasMoreBefore,
        has_more_after: hasMoreAfter,
        total_tokens_estimate: totalTokens,
      },
    });
  };

  const dropFarthestNonTarget = (): boolean => {
    let worstIdx = -1;
    let worstScore = -1;
    for (let i = 0; i < blocks.length; i += 1) {
      const b = blocks[i]!;
      if (b.relation === 'target') continue;
      // Preserve parent longer than distant siblings
      const dist = Math.abs(b.position - targetPos);
      const priorityPenalty = b.relation === 'parent' ? 0 : 1000;
      const score = priorityPenalty + dist;
      if (score >= worstScore) {
        worstScore = score;
        worstIdx = i;
      }
    }
    if (worstIdx === -1) return false;
    const [removed] = blocks.splice(worstIdx, 1);
    if (removed) {
      if (removed.position < targetPos) hasMoreBefore = true;
      if (removed.position > targetPos) hasMoreAfter = true;
    }
    return true;
  };

  // 1. Enforce maxTokens
  while (blocks.reduce((acc, b) => acc + b.token_estimate, 0) > maxTokens) {
    if (dropFarthestNonTarget()) {
      truncated = true;
      continue;
    }
    const target = blocks[0];
    if (!target) break;
    const clipped = truncateTextToTokenLimit(target.text, maxTokens);
    target.text = clipped.text;
    target.token_estimate = estimateRetrievalTokens(target.text);
    truncated = true;
    break;
  }

  // 2. Enforce maxBytes
  let envelope = makeEnvelope(truncated);
  while (envelopeByteLength(envelope) > maxBytes) {
    if (dropFarthestNonTarget()) {
      truncated = true;
      envelope = makeEnvelope(truncated);
      continue;
    }
    const target = blocks[0];
    if (!target || target.text.length === 0) {
      if (blocks.length > 0) {
        blocks.pop();
        truncated = true;
        envelope = makeEnvelope(truncated);
      }
      break;
    }
    const excess = envelopeByteLength(envelope) - maxBytes;
    const nextLimit = Math.max(0, utf8ByteLength(target.text) - excess - 16);
    const clipped = truncateUtf8ToByteLimit(target.text, nextLimit);
    target.text = clipped.text;
    target.token_estimate = estimateRetrievalTokens(target.text);
    truncated = true;
    envelope = makeEnvelope(truncated);
    if (nextLimit === 0 && envelopeByteLength(envelope) > maxBytes) {
      blocks.pop();
      envelope = makeEnvelope(truncated);
      break;
    }
  }

  return envelope;
}

// ---------------------------------------------------------------------------
// 4. query_knowledge_graph Envelope Builder
// ---------------------------------------------------------------------------

export interface KnowledgeGraphEnvelopeContent {
  seed_page_ids: string[];
  depth: number;
  direction: 'both' | 'incoming' | 'outgoing';
  nodes: RetrievalGraphResponse['nodes'];
  edges: RetrievalGraphResponse['edges'];
  backlinks: RetrievalGraphResponse['backlinks'];
}

export function buildKnowledgeGraphEnvelope(
  response: RetrievalGraphResponse,
  caps?: RetrievalBudgetCaps,
): McpProgressiveEnvelope<KnowledgeGraphEnvelopeContent> {
  const { maxTokens, maxBytes } = resolveCaps(caps);
  let truncated = Boolean(response.truncated);

  const seedSet = new Set(response.seed_page_ids);
  const nodes = [...response.nodes];
  let edges = [...response.edges];
  const backlinks = response.backlinks.map((b) => ({ ...b }));

  const seedPageId = response.seed_page_ids[0] ?? nodes[0]?.id ?? null;
  const seedNode =
    (seedPageId ? nodes.find((n) => n.id === seedPageId) : undefined) ?? nodes[0] ?? null;

  const makeEnvelope = (
    isTruncated: boolean,
  ): McpProgressiveEnvelope<KnowledgeGraphEnvelopeContent> =>
    buildUntrustedEnvelope({
      provenance: {
        workspace_id: response.provenance.workspace_id,
        page_id: seedPageId,
        block_uuid: seedPageId,
        url: seedNode?.url ?? null,
        updated_at: seedNode?.updated_at ?? backlinks[0]?.updated_at ?? null,
      },
      truncated: isTruncated,
      content: {
        seed_page_ids: [...response.seed_page_ids],
        depth: response.depth,
        direction: response.direction,
        nodes,
        edges,
        backlinks,
      },
    });

  const exceedsBudget = (env: McpProgressiveEnvelope<KnowledgeGraphEnvelopeContent>): boolean => {
    const serialized = JSON.stringify(env);
    if (utf8ByteLength(serialized) > maxBytes) return true;
    const contentTokens = estimateRetrievalTokens(JSON.stringify(env.content));
    return contentTokens > maxTokens;
  };

  let envelope = makeEnvelope(truncated);
  while (exceedsBudget(envelope) && backlinks.length > 0) {
    backlinks.pop();
    truncated = true;
    envelope = makeEnvelope(truncated);
  }
  while (exceedsBudget(envelope) && edges.length > 0) {
    edges.pop();
    truncated = true;
    envelope = makeEnvelope(truncated);
  }
  while (exceedsBudget(envelope) && nodes.length > 0) {
    // Prefer dropping non-seed nodes first
    let dropIdx = nodes.length - 1;
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      if (!seedSet.has(nodes[i]!.id)) {
        dropIdx = i;
        break;
      }
    }
    nodes.splice(dropIdx, 1);
    const keptIds = new Set(nodes.map((n) => n.id));
    edges = edges.filter((e) => keptIds.has(e.source) && keptIds.has(e.target));
    truncated = true;
    envelope = makeEnvelope(truncated);
  }

  return envelope;
}
