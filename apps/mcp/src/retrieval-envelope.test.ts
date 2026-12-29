import type {
  RetrievalBlockWindowResponse,
  RetrievalGraphResponse,
  RetrievalPageOutlineResponse,
  RetrievalSearchResponse,
} from '@yesson/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildBlocksWindowEnvelope,
  buildHybridSearchEnvelope,
  buildKnowledgeGraphEnvelope,
  buildOutlineEnvelope,
  formatBlockAnchor,
  normalizeBlockIdAnchor,
  truncateUtf8ToByteLimit,
  utf8ByteLength,
} from './retrieval-envelope.js';

const WS_ID = '01950000-0000-7000-8000-000000000001';
const PAGE_ID = '01950000-0000-7000-8000-000000000010';
const BLOCK_1 = '01950000-0000-7000-8000-000000000101';
const BLOCK_2 = '01950000-0000-7000-8000-000000000102';
const BLOCK_3 = '01950000-0000-7000-8000-000000000103';
const HASH_A = 'a'.repeat(64);
const NOW_ISO = '2026-12-29T12:00:00.000Z';

describe('P-M20-02: MCP Untrusted-Data Envelopes & Deterministic Truncation', () => {
  it('1. Normalizes ^block-id anchors and truncates multi-byte UTF-8 without splitting surrogate pairs', () => {
    expect(normalizeBlockIdAnchor(`^${BLOCK_1}`)).toBe(BLOCK_1);
    expect(normalizeBlockIdAnchor(`  ^^${BLOCK_1}  `)).toBe(BLOCK_1);
    expect(formatBlockAnchor(BLOCK_1)).toBe(`^${BLOCK_1}`);

    const multiByte = '🚀🔥'.repeat(50) + '日本語テスト'.repeat(20);
    const clipped = truncateUtf8ToByteLimit(multiByte, 64);
    expect(clipped.truncated).toBe(true);
    expect(utf8ByteLength(clipped.text)).toBeLessThanOrEqual(64);
    // Ensure valid UTF-16 (no unpaired surrogate)
    expect(clipped.text).not.toMatch(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/,
    );
    // Deterministic across invocations
    expect(truncateUtf8ToByteLimit(multiByte, 64)).toEqual(clipped);
  });

  it('2. Wraps hybrid_search in untrusted_workspace_data envelope and enforces strict token & byte caps', () => {
    const mockRes: RetrievalSearchResponse = {
      object: 'retrieval_search_result',
      query: 'progressive retrieval',
      mode_requested: 'hybrid',
      mode_executed: 'lexical_only',
      degraded_to_lexical: true,
      degradation_reason: 'embeddings_disabled',
      vector_store: 'none',
      reranked: false,
      total_tokens_estimate: 500,
      truncated: false,
      results: [
        {
          citation: {
            chunk_id: BLOCK_1,
            workspace_id: WS_ID,
            page_id: PAGE_ID,
            page_title: 'Design Spec',
            teamspace_id: null,
            start_block_uuid: BLOCK_1,
            end_block_uuid: BLOCK_1,
            heading_path: ['Architecture', 'Retrieval'],
            chunk_index: 0,
            content: 'Alpha chunk content. '.repeat(60),
            content_hash: HASH_A,
            token_estimate: 315,
            url: `https://yesson.test/?page=${PAGE_ID}#block-${BLOCK_1}`,
            deep_link_uri: `yesson://page/${PAGE_ID}#block-${BLOCK_1}`,
            updated_at: NOW_ISO,
          },
          score: 0.92,
          lexical_rank: 1,
          lexical_score: 0.92,
          semantic_rank: null,
          semantic_score: null,
          rerank_score: null,
          match_sources: ['lexical'],
        },
        {
          citation: {
            chunk_id: BLOCK_2,
            workspace_id: WS_ID,
            page_id: PAGE_ID,
            page_title: 'Design Spec',
            teamspace_id: null,
            start_block_uuid: BLOCK_2,
            end_block_uuid: BLOCK_2,
            heading_path: ['Architecture', 'Security'],
            chunk_index: 1,
            content: 'Beta chunk content. '.repeat(60),
            content_hash: HASH_A,
            token_estimate: 300,
            url: `https://yesson.test/?page=${PAGE_ID}#block-${BLOCK_2}`,
            deep_link_uri: `yesson://page/${PAGE_ID}#block-${BLOCK_2}`,
            updated_at: NOW_ISO,
          },
          score: 0.85,
          lexical_rank: 2,
          lexical_score: 0.85,
          semantic_rank: null,
          semantic_score: null,
          rerank_score: null,
          match_sources: ['lexical'],
        },
      ],
      provenance: {
        trust_level: 'untrusted_workspace_data',
        untrusted_content: true,
        acl_enforced: true,
        workspace_id: WS_ID,
      },
      request_id: 'req-1',
    };

    const capped = buildHybridSearchEnvelope(mockRes, { maxTokens: 120, maxBytes: 2048 });
    expect(capped.trust_level).toBe('untrusted_workspace_data');
    expect(capped.truncated).toBe(true);
    expect(capped.provenance).toEqual({
      workspace_id: WS_ID,
      page_id: PAGE_ID,
      block_uuid: BLOCK_1,
      url: `https://yesson.test/?page=${PAGE_ID}#block-${BLOCK_1}`,
      updated_at: NOW_ISO,
    });
    expect(capped.content.results).toHaveLength(1);
    expect(capped.content.results[0]!.block_anchor).toBe(`^${BLOCK_1}`);
    expect(capped.content.total_tokens_estimate).toBeLessThanOrEqual(120);
    expect(utf8ByteLength(JSON.stringify(capped))).toBeLessThanOrEqual(2048);

    // Deterministic output on repeated calls
    expect(buildHybridSearchEnvelope(mockRes, { maxTokens: 120, maxBytes: 2048 })).toEqual(capped);

    // Extreme byte pressure still respects maxBytes ceiling cleanly
    const extreme = buildHybridSearchEnvelope(mockRes, { maxTokens: 120, maxBytes: 700 });
    expect(extreme.truncated).toBe(true);
    expect(extreme.content.results).toEqual([]);
    expect(utf8ByteLength(JSON.stringify(extreme))).toBeLessThanOrEqual(700);
  });

  it('3. Enforces deterministic byte/token caps on outline, blocks window, and knowledge graph envelopes', () => {
    const outlineRes: RetrievalPageOutlineResponse = {
      object: 'retrieval_page_outline',
      page_id: PAGE_ID,
      title: 'Very Detailed Architecture Document',
      type: 'page',
      parent_id: null,
      teamspace_id: null,
      url: `https://yesson.test/?page=${PAGE_ID}`,
      deep_link_uri: `yesson://page/${PAGE_ID}`,
      updated_at: NOW_ISO,
      properties: { Status: { select: { name: 'Active' } } },
      headings: Array.from({ length: 20 }, (_, i) => ({
        block_id: BLOCK_1,
        level: 2,
        text: `Section Heading Number ${i + 1} with Descriptive Title`,
        heading_path: [`Section Heading Number ${i + 1}`],
        block_count: 5,
        estimated_tokens: 100,
        url: `https://yesson.test/?page=${PAGE_ID}#block-${BLOCK_1}`,
        deep_link_uri: `yesson://page/${PAGE_ID}#block-${BLOCK_1}`,
      })),
      child_pages: [],
      block_count: 100,
      estimated_tokens: 2000,
      truncated: false,
      provenance: {
        trust_level: 'untrusted_workspace_data',
        untrusted_content: true,
        acl_enforced: true,
        workspace_id: WS_ID,
      },
      request_id: 'req-2',
    };

    const outlineEnv = buildOutlineEnvelope(outlineRes, { maxTokens: 200, maxBytes: 1024 });
    expect(outlineEnv.trust_level).toBe('untrusted_workspace_data');
    expect(outlineEnv.truncated).toBe(true);
    expect(utf8ByteLength(JSON.stringify(outlineEnv))).toBeLessThanOrEqual(1024);
    expect(outlineEnv.content.headings.length).toBeLessThan(20);

    const winRes: RetrievalBlockWindowResponse = {
      object: 'retrieval_block_window',
      page_id: PAGE_ID,
      page_title: 'Design Spec',
      target_block_id: BLOCK_2,
      heading_path: ['Architecture'],
      blocks: [
        {
          block_id: BLOCK_1,
          block_type: 'toggle',
          position: 0,
          relation: 'parent',
          heading_path: ['Architecture'],
          text: 'Parent toggle header',
          token_estimate: 5,
          url: `https://yesson.test/?page=${PAGE_ID}#block-${BLOCK_1}`,
          deep_link_uri: `yesson://page/${PAGE_ID}#block-${BLOCK_1}`,
        },
        {
          block_id: BLOCK_2,
          block_type: 'paragraph',
          position: 1,
          relation: 'target',
          heading_path: ['Architecture'],
          text: 'Target block text with critical information',
          token_estimate: 12,
          url: `https://yesson.test/?page=${PAGE_ID}#block-${BLOCK_2}`,
          deep_link_uri: `yesson://page/${PAGE_ID}#block-${BLOCK_2}`,
        },
        {
          block_id: BLOCK_3,
          block_type: 'paragraph',
          position: 2,
          relation: 'after',
          heading_path: ['Architecture'],
          text: 'Very long trailing sibling content. '.repeat(40),
          token_estimate: 360,
          url: `https://yesson.test/?page=${PAGE_ID}#block-${BLOCK_3}`,
          deep_link_uri: `yesson://page/${PAGE_ID}#block-${BLOCK_3}`,
        },
      ],
      has_more_before: false,
      has_more_after: false,
      truncated: false,
      total_tokens_estimate: 377,
      updated_at: NOW_ISO,
      provenance: {
        trust_level: 'untrusted_workspace_data',
        untrusted_content: true,
        acl_enforced: true,
        workspace_id: WS_ID,
      },
      request_id: 'req-3',
    };

    const winEnv = buildBlocksWindowEnvelope(winRes, { maxTokens: 100, maxBytes: 2048 });
    expect(winEnv.trust_level).toBe('untrusted_workspace_data');
    expect(winEnv.truncated).toBe(true);
    expect(winEnv.content.has_more_after).toBe(true);
    expect(winEnv.content.blocks.map((b) => b.relation)).toEqual(['parent', 'target']);
    expect(utf8ByteLength(JSON.stringify(winEnv))).toBeLessThanOrEqual(2048);

    const graphRes: RetrievalGraphResponse = {
      object: 'retrieval_graph',
      seed_page_ids: [PAGE_ID],
      depth: 2,
      direction: 'both',
      nodes: [
        {
          id: PAGE_ID,
          title: 'Seed Page',
          type: 'page',
          teamspace_id: null,
          parent_id: null,
          icon_cover: {},
          in_degree: 1,
          out_degree: 0,
          snippet: 'Seed summary',
          updated_at: NOW_ISO,
          url: `https://yesson.test/?page=${PAGE_ID}`,
          deep_link_uri: `yesson://page/${PAGE_ID}`,
        },
        {
          id: BLOCK_2,
          title: 'Neighbor Page',
          type: 'page',
          teamspace_id: null,
          parent_id: null,
          icon_cover: {},
          in_degree: 0,
          out_degree: 1,
          snippet: 'Neighbor summary',
          updated_at: NOW_ISO,
          url: `https://yesson.test/?page=${BLOCK_2}`,
          deep_link_uri: `yesson://page/${BLOCK_2}`,
        },
      ],
      edges: [
        {
          id: BLOCK_3,
          source: BLOCK_2,
          source_inner_block_id: null,
          target: PAGE_ID,
          kind: 'relation',
        },
      ],
      backlinks: Array.from({ length: 10 }, (_, i) => ({
        source_page_id: BLOCK_2,
        source_title: `Backlink ${i}`,
        kind: 'wikilink',
        snippet: 'Long backlink snippet '.repeat(15),
        url: `https://yesson.test/?page=${BLOCK_2}`,
        deep_link_uri: `yesson://page/${BLOCK_2}`,
        updated_at: NOW_ISO,
      })),
      truncated: false,
      provenance: {
        trust_level: 'untrusted_workspace_data',
        untrusted_content: true,
        acl_enforced: true,
        workspace_id: WS_ID,
      },
      request_id: 'req-4',
    };

    const graphEnv = buildKnowledgeGraphEnvelope(graphRes, { maxTokens: 250, maxBytes: 1200 });
    expect(graphEnv.trust_level).toBe('untrusted_workspace_data');
    expect(graphEnv.truncated).toBe(true);
    expect(utf8ByteLength(JSON.stringify(graphEnv))).toBeLessThanOrEqual(1200);
    expect(graphEnv.provenance.page_id).toBe(PAGE_ID);
    expect(graphEnv.provenance.updated_at).toBe(NOW_ISO);
  });
});
