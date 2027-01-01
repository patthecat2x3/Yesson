export interface InlineDiffToken {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

export interface BlockVisualDiff {
  blockIndex: number;
  kind: 'unchanged' | 'modified' | 'added' | 'removed';
  blockType: 'h1' | 'h2' | 'h3' | 'quote' | 'bullet' | 'code' | 'paragraph';
  tokens: InlineDiffToken[];
  rawText: string;
}

/**
 * Splits text into word + whitespace/punctuation tokens so inline diffs read naturally
 * like Notion's word-and-token visual diff without O(N^2) blowups on huge lines.
 */
function tokenizeForDiff(text: string): string[] {
  if (!text) return [];
  const matches = text.match(/(\s+|[^\s\w]+|[A-Za-z0-9_]+)/g);
  return matches ?? [text];
}

/**
 * Computes an inline word/token diff between `before` and `after`.
 * Falls back to a simple removed+added pair for extremely long strings (> 400 tokens).
 */
export function computeInlineTokenDiff(before: string, after: string): InlineDiffToken[] {
  if (before === after) {
    return before ? [{ kind: 'same', text: before }] : [];
  }
  if (!before) return [{ kind: 'added', text: after }];
  if (!after) return [{ kind: 'removed', text: before }];

  const a = tokenizeForDiff(before);
  const b = tokenizeForDiff(after);

  // Guard against quadratic memory/CPU on pathological huge single-line paragraphs
  if (a.length * b.length > 160_000) {
    return [
      { kind: 'removed', text: before },
      { kind: 'added', text: after },
    ];
  }

  const m = a.length;
  const n = b.length;
  const dp = new Uint16Array((m + 1) * (n + 1));
  const cols = n + 1;

  for (let i = m - 1; i >= 0; i -= 1) {
    const rowOff = i * cols;
    const nextRowOff = (i + 1) * cols;
    const tokA = a[i];
    for (let j = n - 1; j >= 0; j -= 1) {
      if (tokA === b[j]) {
        dp[rowOff + j] = (dp[nextRowOff + j + 1] ?? 0) + 1;
      } else {
        const down = dp[nextRowOff + j] ?? 0;
        const right = dp[rowOff + j + 1] ?? 0;
        dp[rowOff + j] = down >= right ? down : right;
      }
    }
  }

  const rawTokens: InlineDiffToken[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      rawTokens.push({ kind: 'same', text: a[i]! });
      i += 1;
      j += 1;
    } else if ((dp[(i + 1) * cols + j] ?? 0) >= (dp[i * cols + j + 1] ?? 0)) {
      rawTokens.push({ kind: 'removed', text: a[i]! });
      i += 1;
    } else {
      rawTokens.push({ kind: 'added', text: b[j]! });
      j += 1;
    }
  }
  while (i < m) {
    rawTokens.push({ kind: 'removed', text: a[i]! });
    i += 1;
  }
  while (j < n) {
    rawTokens.push({ kind: 'added', text: b[j]! });
    j += 1;
  }

  // Merge adjacent tokens of the same kind for clean DOM rendering
  const merged: InlineDiffToken[] = [];
  for (const tok of rawTokens) {
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === tok.kind) {
      prev.text += tok.text;
    } else {
      merged.push({ ...tok });
    }
  }
  return merged;
}

function parseMarkdownBlock(rawLine: string): {
  blockType: BlockVisualDiff['blockType'];
  text: string;
} {
  const line = rawLine.trimEnd();
  if (line.startsWith('### ')) return { blockType: 'h3', text: line.slice(4) };
  if (line.startsWith('## ')) return { blockType: 'h2', text: line.slice(3) };
  if (line.startsWith('# ')) return { blockType: 'h1', text: line.slice(2) };
  if (line.startsWith('> ')) return { blockType: 'quote', text: line.slice(2) };
  if (/^[-*+]\s+/.test(line)) return { blockType: 'bullet', text: line.replace(/^[-*+]\s+/, '') };
  if (line.startsWith('```')) return { blockType: 'code', text: line.replace(/^```/, '') };
  return { blockType: 'paragraph', text: line };
}

/**
 * Aligns markdown blocks between an older version (`baseMarkdown`) and a newer/selected version
 * (`targetMarkdown`) to produce Notion-style inline visual diffs per block.
 */
export function computeBlockVisualDiffs(
  baseMarkdown: string,
  targetMarkdown: string,
): BlockVisualDiff[] {
  const baseLines = baseMarkdown
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0 && !l.trim().startsWith('```'));
  const targetLines = targetMarkdown
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0 && !l.trim().startsWith('```'));

  const result: BlockVisualDiff[] = [];
  const maxLen = Math.max(baseLines.length, targetLines.length);

  // Simple line-level alignment with LCS on trimmed lines for accurate pairing
  const m = baseLines.length;
  const n = targetLines.length;
  if (m === 0 && n === 0) return [];

  if (m * n <= 40_000) {
    const cols = n + 1;
    const dp = new Uint16Array((m + 1) * cols);
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (baseLines[i] === targetLines[j]) {
          dp[i * cols + j] = (dp[(i + 1) * cols + j + 1] ?? 0) + 1;
        } else {
          const down = dp[(i + 1) * cols + j] ?? 0;
          const right = dp[i * cols + j + 1] ?? 0;
          dp[i * cols + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    let idx = 0;
    while (i < m || j < n) {
      if (i < m && j < n && baseLines[i] === targetLines[j]) {
        const parsed = parseMarkdownBlock(targetLines[j]!);
        result.push({
          blockIndex: idx++,
          kind: 'unchanged',
          blockType: parsed.blockType,
          tokens: [{ kind: 'same', text: parsed.text }],
          rawText: parsed.text,
        });
        i += 1;
        j += 1;
        continue;
      }

      // Collect adjacent removed/added run until next exact match and pair modified blocks
      const removedRun: string[] = [];
      const addedRun: string[] = [];
      while (i < m || j < n) {
        if (i < m && j < n && baseLines[i] === targetLines[j]) break;
        if (i < m && (j >= n || (dp[(i + 1) * cols + j] ?? 0) >= (dp[i * cols + j + 1] ?? 0))) {
          removedRun.push(baseLines[i]!);
          i += 1;
        } else if (j < n) {
          addedRun.push(targetLines[j]!);
          j += 1;
        }
      }

      const pairedCount = Math.min(removedRun.length, addedRun.length);
      for (let k = 0; k < pairedCount; k += 1) {
        const prevParsed = parseMarkdownBlock(removedRun[k]!);
        const nextParsed = parseMarkdownBlock(addedRun[k]!);
        result.push({
          blockIndex: idx++,
          kind: 'modified',
          blockType: nextParsed.blockType,
          tokens: computeInlineTokenDiff(prevParsed.text, nextParsed.text),
          rawText: nextParsed.text,
        });
      }
      for (let k = pairedCount; k < removedRun.length; k += 1) {
        const prevParsed = parseMarkdownBlock(removedRun[k]!);
        result.push({
          blockIndex: idx++,
          kind: 'removed',
          blockType: prevParsed.blockType,
          tokens: [{ kind: 'removed', text: prevParsed.text }],
          rawText: prevParsed.text,
        });
      }
      for (let k = pairedCount; k < addedRun.length; k += 1) {
        const nextParsed = parseMarkdownBlock(addedRun[k]!);
        result.push({
          blockIndex: idx++,
          kind: 'added',
          blockType: nextParsed.blockType,
          tokens: [{ kind: 'added', text: nextParsed.text }],
          rawText: nextParsed.text,
        });
      }
    }
    return result;
  }

  for (let k = 0; k < maxLen; k += 1) {
    const a = baseLines[k];
    const b = targetLines[k];
    if (a === b && b !== undefined) {
      const parsed = parseMarkdownBlock(b);
      result.push({
        blockIndex: k,
        kind: 'unchanged',
        blockType: parsed.blockType,
        tokens: [{ kind: 'same', text: parsed.text }],
        rawText: parsed.text,
      });
    } else if (a !== undefined && b !== undefined) {
      const pa = parseMarkdownBlock(a);
      const pb = parseMarkdownBlock(b);
      result.push({
        blockIndex: k,
        kind: 'modified',
        blockType: pb.blockType,
        tokens: computeInlineTokenDiff(pa.text, pb.text),
        rawText: pb.text,
      });
    } else if (b !== undefined) {
      const pb = parseMarkdownBlock(b);
      result.push({
        blockIndex: k,
        kind: 'added',
        blockType: pb.blockType,
        tokens: [{ kind: 'added', text: pb.text }],
        rawText: pb.text,
      });
    } else if (a !== undefined) {
      const pa = parseMarkdownBlock(a);
      result.push({
        blockIndex: k,
        kind: 'removed',
        blockType: pa.blockType,
        tokens: [{ kind: 'removed', text: pa.text }],
        rawText: pa.text,
      });
    }
  }
  return result;
}
