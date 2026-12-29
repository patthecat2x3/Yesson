import crypto from 'node:crypto';
import { isUuidV7 } from '@yesson/contracts';
import * as Y from 'yjs';

export const DEFAULT_MAX_TOKENS_PER_CHUNK = 512;
export const MAX_HEADING_PATH_DEPTH = 32;
export const MAX_HEADING_TEXT_LENGTH = 500;

export interface ChunkableBlock {
  readonly blockUuid: string;
  readonly blockType: string;
  readonly text: string;
  readonly headingLevel?: number | null;
  readonly headingPath?: readonly string[];
  readonly startsNewSection?: boolean;
}

export interface ChunkerOptions {
  readonly maxTokensPerChunk?: number;
}

export interface PageChunk {
  readonly pageId: string;
  readonly chunkIndex: number;
  readonly startBlockUuid: string;
  readonly endBlockUuid: string;
  readonly headingPath: readonly string[];
  readonly content: string;
  readonly contentHash: string;
  readonly tokenEstimate: number;
}

export interface ExistingRagChunkMeta {
  readonly id: string;
  readonly chunkIndex: number;
  readonly contentHash: string;
  readonly embeddingModel: string | null;
  readonly embeddingDimensions: number | null;
  readonly embedding: string | number[] | null;
  readonly embeddedAt: Date | null;
}

export interface DiffedPageChunk {
  readonly chunk: PageChunk;
  readonly reusedFromId: string | null;
  readonly reusedEmbedding: string | number[] | null;
  readonly reusedEmbeddingModel: string | null;
  readonly reusedEmbeddingDimensions: number | null;
  readonly reusedEmbeddedAt: Date | null;
  readonly needsEmbedding: boolean;
}

export interface PageChunkDiff {
  readonly items: readonly DiffedPageChunk[];
  readonly unchangedCount: number;
  readonly changedCount: number;
  readonly deletedCount: number;
}

interface HeadingStackEntry {
  level: number;
  text: string;
}

function normalizeInlineText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function clampHeadingText(value: string): string {
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= MAX_HEADING_TEXT_LENGTH) {
    return cleaned;
  }
  return cleaned.slice(0, MAX_HEADING_TEXT_LENGTH).trim();
}

function parseHeadingLevel(raw: unknown, fallback = 1): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (Number.isInteger(num) && num >= 1 && num <= 6) {
    return num;
  }
  return fallback;
}

function getValidBlockUuid(attrs: Record<string, unknown>, fallback: string): string {
  const raw = attrs['blockId'];
  if (typeof raw === 'string' && isUuidV7(raw)) {
    return raw.toLowerCase();
  }
  return fallback;
}

function extractXmlTextString(xmlText: Y.XmlText): string {
  const delta = xmlText.toDelta() as Array<{ insert?: unknown }>;
  let acc = '';
  for (const op of delta) {
    if (typeof op.insert === 'string') {
      acc += op.insert;
    }
  }
  return acc;
}

function collectElementTextRecursive(el: Y.XmlElement): string {
  const parts: string[] = [];
  const attrs = el.getAttributes() as Record<string, unknown>;
  if (typeof attrs['summary'] === 'string' && attrs['summary'].trim().length > 0) {
    parts.push(attrs['summary']);
  }
  if (el.nodeName === 'blockEquation' || el.nodeName === 'inlineEquation') {
    if (typeof attrs['latex'] === 'string' && attrs['latex'].trim().length > 0) {
      parts.push(attrs['latex']);
    }
  }
  for (let i = 0; i < el.length; i += 1) {
    const child = el.get(i);
    if (child instanceof Y.XmlText) {
      const txt = extractXmlTextString(child);
      if (txt.length > 0) {
        parts.push(txt);
      }
    } else if (child instanceof Y.XmlElement) {
      const nested = collectElementTextRecursive(child);
      if (nested.length > 0) {
        parts.push(nested);
      }
    }
  }
  return normalizeInlineText(parts.join(' '));
}

function collectSimpleTableText(tableEl: Y.XmlElement): string {
  const rowLines: string[] = [];
  for (let i = 0; i < tableEl.length; i += 1) {
    const row = tableEl.get(i);
    if (!(row instanceof Y.XmlElement)) continue;
    const cellTexts: string[] = [];
    for (let j = 0; j < row.length; j += 1) {
      const cell = row.get(j);
      if (cell instanceof Y.XmlElement) {
        cellTexts.push(collectElementTextRecursive(cell));
      } else if (cell instanceof Y.XmlText) {
        cellTexts.push(normalizeInlineText(extractXmlTextString(cell)));
      }
    }
    const line = cellTexts.filter((c) => c.length > 0).join(' | ');
    if (line.length > 0) {
      rowLines.push(line);
    }
  }
  return rowLines.join('\n');
}

function headingPathsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function snapshotHeadingPath(stack: readonly HeadingStackEntry[]): string[] {
  return stack
    .slice(0, MAX_HEADING_PATH_DEPTH)
    .map((entry) => entry.text)
    .filter((t) => t.length > 0);
}

function pushHeading(stack: HeadingStackEntry[], level: number, text: string): void {
  while (stack.length > 0 && stack[stack.length - 1]!.level >= level) {
    stack.pop();
  }
  const clamped = clampHeadingText(text);
  if (clamped.length > 0 && stack.length < MAX_HEADING_PATH_DEPTH) {
    stack.push({ level, text: clamped });
  }
}

/**
 * Deterministic ~4 chars/token estimate used for chunk budgeting and telemetry
 * without requiring an external tokenizer binary.
 */
export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return 0;
  }
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

/**
 * Deterministic 64-char SHA-256 hex digest covering both `heading_path` and
 * normalized chunk `content` so editing either a block's text or its enclosing
 * heading invalidates ONLY the affected chunks.
 */
export function computeChunkContentHash(headingPath: readonly string[], content: string): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ heading_path: headingPath, content }), 'utf8')
    .digest('hex');
}

/**
 * Walks a Yjs ProseMirror/Tiptap `Y.XmlFragment` in document order and extracts
 * ordered `ChunkableBlock` entries annotated with their live `headingPath`.
 */
export function extractChunkableBlocksFromYDoc(
  ydoc: Y.Doc,
  pageId: string,
  pageTitle: string,
): ChunkableBlock[] {
  const normalizedPageId = pageId.toLowerCase();
  const blocks: ChunkableBlock[] = [];
  const headingStack: HeadingStackEntry[] = [];
  let nextStartsNewSection = false;

  const pmFragment = ydoc.getXmlFragment('prosemirror');
  const fragment = pmFragment.length > 0 ? pmFragment : ydoc.getXmlFragment('default');

  const emitBlock = (
    blockUuid: string,
    blockType: string,
    text: string,
    headingLevel: number | null,
    startsNewSection: boolean,
  ): void => {
    const cleaned = normalizeInlineText(text);
    if (cleaned.length === 0) {
      return;
    }
    blocks.push({
      blockUuid,
      blockType,
      text: cleaned,
      headingLevel,
      headingPath: snapshotHeadingPath(headingStack),
      startsNewSection: startsNewSection || nextStartsNewSection,
    });
    nextStartsNewSection = false;
  };

  const walkElement = (el: Y.XmlElement, enclosingBlockId: string): void => {
    const attrs = el.getAttributes() as Record<string, unknown>;
    const blockUuid = getValidBlockUuid(attrs, enclosingBlockId);
    const nodeName = el.nodeName;

    // 1. Standard Heading (H1–H4)
    if (nodeName === 'heading') {
      const level = parseHeadingLevel(attrs['level'], 1);
      const headingText = collectElementTextRecursive(el);
      if (headingText.length > 0) {
        pushHeading(headingStack, level, headingText);
        emitBlock(blockUuid, nodeName, headingText, level, true);
      }
      return;
    }

    // 2. Toggle Heading (H1–H4): scopes its heading path to its summary + children,
    //    then restores the parent heading stack for following sibling blocks.
    if (nodeName === 'toggleHeading') {
      const level = parseHeadingLevel(attrs['level'], 1);
      const savedStack = headingStack.map((item) => ({ ...item }));

      let summaryText = '';
      const childElements: Y.XmlElement[] = [];
      for (let i = 0; i < el.length; i += 1) {
        const child = el.get(i);
        if (child instanceof Y.XmlElement && child.nodeName === 'toggleSummary') {
          summaryText = collectElementTextRecursive(child);
        } else if (child instanceof Y.XmlElement) {
          childElements.push(child);
        } else if (child instanceof Y.XmlText && summaryText.length === 0) {
          summaryText = normalizeInlineText(extractXmlTextString(child));
        }
      }
      if (summaryText.length === 0 && typeof attrs['summary'] === 'string') {
        summaryText = normalizeInlineText(attrs['summary']);
      }

      if (summaryText.length > 0) {
        pushHeading(headingStack, level, summaryText);
        emitBlock(blockUuid, nodeName, summaryText, level, true);
      }

      for (const childEl of childElements) {
        walkElement(childEl, blockUuid);
      }

      headingStack.length = 0;
      headingStack.push(...savedStack);
      nextStartsNewSection = true;
      return;
    }

    // 3. Simple Table (atomic block text preserving row structure)
    if (nodeName === 'simpleTable') {
      const tableText = collectSimpleTableText(el);
      if (tableText.length > 0) {
        emitBlock(blockUuid, nodeName, tableText, null, false);
      }
      return;
    }

    // 4. Code Block (preserve newlines inside code)
    if (nodeName === 'codeBlock') {
      const rawParts: string[] = [];
      for (let i = 0; i < el.length; i += 1) {
        const child = el.get(i);
        if (child instanceof Y.XmlText) {
          rawParts.push(extractXmlTextString(child));
        }
      }
      const codeText = rawParts.join('\n').replace(/\r\n?/g, '\n').trim();
      if (codeText.length > 0) {
        const lang = typeof attrs['language'] === 'string' ? attrs['language'].trim() : '';
        const formatted = lang ? `\`\`\`${lang}\n${codeText}\n\`\`\`` : codeText;
        emitBlock(blockUuid, nodeName, formatted, null, false);
      }
      return;
    }

    // 5. Leaf metadata blocks (equation, bookmark, childPage, linkToPage)
    if (nodeName === 'blockEquation') {
      const latex = typeof attrs['latex'] === 'string' ? attrs['latex'] : '';
      emitBlock(blockUuid, nodeName, latex, null, false);
      return;
    }
    if (nodeName === 'bookmarkBlock') {
      const parts = [attrs['title'], attrs['description'], attrs['url']].filter(
        (v): v is string => typeof v === 'string' && v.trim().length > 0,
      );
      emitBlock(blockUuid, nodeName, parts.join(' — '), null, false);
      return;
    }
    if (nodeName === 'childPage' || nodeName === 'linkToPage' || nodeName === 'pageLink') {
      const title = typeof attrs['title'] === 'string' ? attrs['title'] : '';
      emitBlock(blockUuid, nodeName, title, null, false);
      return;
    }

    // 6. Toggle / TabPanel / Callout / Generic blocks & containers
    const directTextParts: string[] = [];
    if (nodeName === 'tabPanel' && typeof attrs['title'] === 'string' && attrs['title'].trim()) {
      directTextParts.push(attrs['title']);
    }

    let hasToggleSummaryChild = false;
    const childElements: Y.XmlElement[] = [];
    for (let i = 0; i < el.length; i += 1) {
      const child = el.get(i);
      if (child instanceof Y.XmlText) {
        const txt = extractXmlTextString(child);
        if (txt.length > 0) {
          directTextParts.push(txt);
        }
      } else if (child instanceof Y.XmlElement) {
        if (child.nodeName === 'toggleSummary') {
          hasToggleSummaryChild = true;
          const summaryText = collectElementTextRecursive(child);
          if (summaryText.length > 0) {
            directTextParts.push(summaryText);
          }
        } else if (child.nodeName === 'inlineEquation') {
          const latex = (child.getAttributes() as Record<string, unknown>)['latex'];
          if (typeof latex === 'string' && latex.trim().length > 0) {
            directTextParts.push(latex);
          }
        } else if (child.nodeName === 'mention') {
          const label = (child.getAttributes() as Record<string, unknown>)['label'];
          if (typeof label === 'string' && label.trim().length > 0) {
            directTextParts.push(label);
          }
        } else {
          childElements.push(child);
        }
      }
    }

    if (
      !hasToggleSummaryChild &&
      typeof attrs['summary'] === 'string' &&
      attrs['summary'].trim().length > 0
    ) {
      directTextParts.unshift(attrs['summary']);
    }

    const directText = normalizeInlineText(directTextParts.join(' '));
    if (directText.length > 0) {
      emitBlock(blockUuid, nodeName, directText, null, false);
    }

    for (const childEl of childElements) {
      walkElement(childEl, blockUuid);
    }
  };

  for (let i = 0; i < fragment.length; i += 1) {
    const child = fragment.get(i);
    if (child instanceof Y.XmlElement) {
      walkElement(child, normalizedPageId);
    } else if (child instanceof Y.XmlText) {
      const txt = normalizeInlineText(extractXmlTextString(child));
      if (txt.length > 0) {
        emitBlock(normalizedPageId, 'text', txt, null, false);
      }
    }
  }

  // Title-only page fallback: preserve at least one searchable/embeddable chunk
  if (blocks.length === 0) {
    const normalizedTitle = normalizeInlineText(pageTitle);
    if (normalizedTitle.length > 0) {
      blocks.push({
        blockUuid: normalizedPageId,
        blockType: 'page',
        text: normalizedTitle,
        headingLevel: null,
        headingPath: [],
        startsNewSection: true,
      });
    }
  }

  return blocks;
}

/**
 * Splits a single oversized block text into segments that each stay within
 * `maxTokens` (preferring paragraph, sentence, then whitespace boundaries).
 */
function splitOversizedText(text: string, maxTokens: number): string[] {
  const maxChars = Math.max(16, maxTokens * 4);
  if (text.length <= maxChars) {
    return [text];
  }

  const segments: string[] = [];
  let remaining = text.trim();

  while (remaining.length > maxChars) {
    const window = remaining.slice(0, maxChars);
    let splitAt = window.lastIndexOf('\n\n');
    if (splitAt < Math.floor(maxChars * 0.4)) {
      splitAt = window.lastIndexOf('\n');
    }
    if (splitAt < Math.floor(maxChars * 0.4)) {
      const sentenceMatch = /[.!?]\s+[^.!?]*$/.exec(window);
      if (sentenceMatch && sentenceMatch.index >= Math.floor(maxChars * 0.4)) {
        splitAt = sentenceMatch.index + 1;
      }
    }
    if (splitAt < Math.floor(maxChars * 0.4)) {
      splitAt = window.lastIndexOf(' ');
    }
    if (splitAt <= 0) {
      splitAt = maxChars;
    }

    const piece = remaining.slice(0, splitAt).trim();
    if (piece.length > 0) {
      segments.push(piece);
    }
    remaining = remaining.slice(splitAt).trim();
  }

  if (remaining.length > 0) {
    segments.push(remaining);
  }

  return segments;
}

/**
 * Groups contiguous blocks under their live heading hierarchy (`heading_path`)
 * into deterministic token-bounded `PageChunk` records preserving
 * `pageId`, `startBlockUuid`, `endBlockUuid`, `contentHash`, and `tokenEstimate`.
 */
export function chunkBlocks(
  pageId: string,
  blocks: readonly ChunkableBlock[],
  options: ChunkerOptions = {},
): PageChunk[] {
  const normalizedPageId = pageId.toLowerCase();
  const maxTokens = Math.max(
    16,
    Math.trunc(options.maxTokensPerChunk ?? DEFAULT_MAX_TOKENS_PER_CHUNK),
  );

  // Normalize incoming heading paths if callers provided flat blocks with `headingLevel`
  const headingStack: HeadingStackEntry[] = [];
  const resolvedBlocks: Array<{
    blockUuid: string;
    text: string;
    headingPath: readonly string[];
    startsNewSection: boolean;
  }> = [];

  for (const raw of blocks) {
    const cleaned = normalizeInlineText(raw.text);
    if (cleaned.length === 0) continue;

    let headingPath: readonly string[];
    let startsNewSection = Boolean(raw.startsNewSection);

    if (raw.headingPath !== undefined) {
      headingPath = raw.headingPath
        .slice(0, MAX_HEADING_PATH_DEPTH)
        .map(clampHeadingText)
        .filter(Boolean);
    } else if (typeof raw.headingLevel === 'number' && raw.headingLevel >= 1) {
      pushHeading(headingStack, raw.headingLevel, cleaned);
      headingPath = snapshotHeadingPath(headingStack);
      startsNewSection = true;
    } else {
      headingPath = snapshotHeadingPath(headingStack);
    }

    resolvedBlocks.push({
      blockUuid: raw.blockUuid.toLowerCase(),
      text: cleaned,
      headingPath,
      startsNewSection,
    });
  }

  const chunks: PageChunk[] = [];
  let curBlocks: Array<{ blockUuid: string; text: string }> = [];
  let curHeadingPath: readonly string[] = [];
  let curTokens = 0;

  const flush = (): void => {
    if (curBlocks.length === 0) return;
    const content = curBlocks
      .map((b) => b.text)
      .join('\n\n')
      .trim();
    if (content.length === 0) {
      curBlocks = [];
      curTokens = 0;
      return;
    }
    const startBlockUuid = curBlocks[0]!.blockUuid;
    const endBlockUuid = curBlocks[curBlocks.length - 1]!.blockUuid;
    const headingPath = [...curHeadingPath];
    chunks.push({
      pageId: normalizedPageId,
      chunkIndex: chunks.length,
      startBlockUuid,
      endBlockUuid,
      headingPath,
      content,
      contentHash: computeChunkContentHash(headingPath, content),
      tokenEstimate: estimateTokens(content),
    });
    curBlocks = [];
    curTokens = 0;
  };

  for (const blk of resolvedBlocks) {
    const pathChanged =
      curBlocks.length > 0 &&
      (blk.startsNewSection || !headingPathsEqual(curHeadingPath, blk.headingPath));

    if (pathChanged) {
      flush();
    }

    const blkTokens = estimateTokens(blk.text);
    if (blkTokens > maxTokens) {
      // Flush current group first, then split oversized block while preserving its blockUuid
      flush();
      const parts = splitOversizedText(blk.text, maxTokens);
      for (const part of parts) {
        const headingPath = [...blk.headingPath];
        chunks.push({
          pageId: normalizedPageId,
          chunkIndex: chunks.length,
          startBlockUuid: blk.blockUuid,
          endBlockUuid: blk.blockUuid,
          headingPath,
          content: part,
          contentHash: computeChunkContentHash(headingPath, part),
          tokenEstimate: estimateTokens(part),
        });
      }
      curHeadingPath = blk.headingPath;
      continue;
    }

    if (curBlocks.length > 0 && curTokens + blkTokens > maxTokens) {
      flush();
    }

    if (curBlocks.length === 0) {
      curHeadingPath = blk.headingPath;
    }
    curBlocks.push({ blockUuid: blk.blockUuid, text: blk.text });
    curTokens += blkTokens;
  }

  flush();
  return chunks;
}

/**
 * End-to-end deterministic Yjs document chunker used by `ProjectionsWorker`.
 */
export function chunkYDoc(
  ydoc: Y.Doc,
  pageId: string,
  pageTitle: string,
  options: ChunkerOptions = {},
): PageChunk[] {
  const blocks = extractChunkableBlocksFromYDoc(ydoc, pageId, pageTitle);
  return chunkBlocks(pageId, blocks, options);
}

/**
 * Incremental `content_hash` diff between previously stored `rag_chunk` rows
 * and newly chunked `PageChunk`s.
 *
 * Preserves existing embeddings for every chunk whose `content_hash` is unchanged
 * (and matches the active embedding model/dimensions when specified), marking
 * ONLY changed/new chunks for re-embedding.
 */
export function diffPageChunks(
  existing: readonly ExistingRagChunkMeta[],
  next: readonly PageChunk[],
  activeEmbedding?: { model: string; dimensions: number } | null,
): PageChunkDiff {
  // Index existing rows by content_hash (preferring rows that already carry a matching embedding)
  const existingByHash = new Map<string, ExistingRagChunkMeta[]>();
  for (const row of existing) {
    const bucket = existingByHash.get(row.contentHash) ?? [];
    bucket.push(row);
    existingByHash.set(row.contentHash, bucket);
  }

  // Sort buckets so rows with matching active embeddings are matched first
  for (const bucket of existingByHash.values()) {
    bucket.sort((a, b) => {
      const aHasMatching =
        a.embedding !== null &&
        (!activeEmbedding ||
          (a.embeddingModel === activeEmbedding.model &&
            a.embeddingDimensions === activeEmbedding.dimensions));
      const bHasMatching =
        b.embedding !== null &&
        (!activeEmbedding ||
          (b.embeddingModel === activeEmbedding.model &&
            b.embeddingDimensions === activeEmbedding.dimensions));
      if (aHasMatching !== bHasMatching) return aHasMatching ? -1 : 1;
      const aHasAny = a.embedding !== null;
      const bHasAny = b.embedding !== null;
      if (aHasAny !== bHasAny) return aHasAny ? -1 : 1;
      return a.chunkIndex - b.chunkIndex;
    });
  }

  const matchedExistingIds = new Set<string>();
  const items: DiffedPageChunk[] = [];
  let unchangedCount = 0;
  let changedCount = 0;

  for (const chunk of next) {
    const bucket = existingByHash.get(chunk.contentHash);
    const match = bucket?.find((row) => !matchedExistingIds.has(row.id)) ?? null;

    if (match) {
      matchedExistingIds.add(match.id);
      const embeddingReusable =
        match.embedding !== null &&
        (!activeEmbedding ||
          (match.embeddingModel === activeEmbedding.model &&
            match.embeddingDimensions === activeEmbedding.dimensions));

      const needsEmbedding = activeEmbedding ? !embeddingReusable : false;
      unchangedCount += 1;
      items.push({
        chunk,
        reusedFromId: match.id,
        reusedEmbedding: embeddingReusable ? match.embedding : null,
        reusedEmbeddingModel: embeddingReusable ? match.embeddingModel : null,
        reusedEmbeddingDimensions: embeddingReusable ? match.embeddingDimensions : null,
        reusedEmbeddedAt: embeddingReusable ? match.embeddedAt : null,
        needsEmbedding,
      });
    } else {
      changedCount += 1;
      items.push({
        chunk,
        reusedFromId: null,
        reusedEmbedding: null,
        reusedEmbeddingModel: null,
        reusedEmbeddingDimensions: null,
        reusedEmbeddedAt: null,
        needsEmbedding: Boolean(activeEmbedding),
      });
    }
  }

  const deletedCount = existing.filter((row) => !matchedExistingIds.has(row.id)).length;

  return {
    items,
    unchangedCount,
    changedCount,
    deletedCount,
  };
}
