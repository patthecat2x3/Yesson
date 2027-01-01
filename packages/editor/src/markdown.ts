import type { JSONContent } from '@tiptap/core';
import { createUuidV7 } from '@yesson/contracts';

export interface PageFrontmatter {
  id?: string;
  title?: string;
  icon?: string;
  cover?: string;
  font?: 'default' | 'serif' | 'mono';
  small_text?: boolean;
  full_width?: boolean;
  is_locked?: boolean;
  tags?: string[];
  updated?: string;
  [key: string]: unknown;
}

export interface MarkdownSerializeOptions {
  frontmatter?: PageFrontmatter;
  includeBlockIds?: boolean;
}

export interface ParsedMarkdownDocument {
  frontmatter: PageFrontmatter;
  doc: JSONContent;
}

export interface DiffLine {
  kind: 'context' | 'added' | 'removed';
  text: string;
}

/**
 * Simple deterministic LCS line diff for Page History snapshot comparison.
 */
export function computeLineDiff(beforeText: string, afterText: string): DiffLine[] {
  const a = beforeText.replace(/\r\n/g, '\n').split('\n');
  const b = afterText.replace(/\r\n/g, '\n').split('\n');
  const m = a.length;
  const n = b.length;

  // Guard against huge tables by falling back to linear diff above 2,000 lines
  if (m * n > 4_000_000) {
    const out: DiffLine[] = [];
    const maxLen = Math.max(m, n);
    for (let i = 0; i < maxLen; i += 1) {
      if (a[i] === b[i]) {
        if (a[i] !== undefined) out.push({ kind: 'context', text: a[i]! });
      } else {
        if (a[i] !== undefined) out.push({ kind: 'removed', text: a[i]! });
        if (b[i] !== undefined) out.push({ kind: 'added', text: b[i]! });
      }
    }
    return out;
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i]![j] = (dp[i + 1]?.[j + 1] ?? 0) + 1;
      } else {
        dp[i]![j] = Math.max(dp[i + 1]?.[j] ?? 0, dp[i]?.[j + 1] ?? 0);
      }
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      result.push({ kind: 'context', text: a[i]! });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      result.push({ kind: 'removed', text: a[i]! });
      i += 1;
    } else {
      result.push({ kind: 'added', text: b[j]! });
      j += 1;
    }
  }
  while (i < m) {
    result.push({ kind: 'removed', text: a[i]! });
    i += 1;
  }
  while (j < n) {
    result.push({ kind: 'added', text: b[j]! });
    j += 1;
  }
  return result;
}

function escapeAttrValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function unescapeAttrValue(val: string): string {
  return val.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
}

function formatAttrs(attrs: Record<string, string | number | boolean | null | undefined>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === '') continue;
    if (typeof v === 'boolean' || typeof v === 'number') {
      parts.push(`${k}=${String(v)}`);
    } else {
      parts.push(`${k}="${escapeAttrValue(v)}"`);
    }
  }
  return parts.join(' ');
}

function isAttrKeyChar(code: number): boolean {
  return (
    (code >= 97 && code <= 122) ||
    (code >= 65 && code <= 90) ||
    (code >= 48 && code <= 57) ||
    code === 95 ||
    code === 45
  );
}

function parseAttrs(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  let i = 0;
  const len = raw.length;
  while (i < len) {
    while (i < len && !isAttrKeyChar(raw.charCodeAt(i))) {
      i += 1;
    }
    const keyStart = i;
    while (i < len && isAttrKeyChar(raw.charCodeAt(i))) {
      i += 1;
    }
    if (i === keyStart || i >= len || raw[i] !== '=') {
      i += 1;
      continue;
    }
    const key = raw.slice(keyStart, i);
    i += 1; // skip '='
    if (raw[i] === '"') {
      i += 1;
      const valStart = i;
      while (i < len && raw[i] !== '"') {
        if (raw[i] === '\\' && i + 1 < len) {
          i += 2;
        } else {
          i += 1;
        }
      }
      result[key] = unescapeAttrValue(raw.slice(valStart, i));
      if (i < len && raw[i] === '"') i += 1;
    } else {
      const valStart = i;
      while (i < len && raw[i] !== ' ' && raw[i] !== '\t' && raw[i] !== '\n' && raw[i] !== '\r') {
        i += 1;
      }
      result[key] = raw.slice(valStart, i);
    }
  }
  return result;
}

function serializeYamlFrontmatter(fm: PageFrontmatter): string {
  const lines: string[] = ['---'];
  for (const [key, value] of Object.entries(fm)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) continue;
      lines.push(`${key}:`);
      for (const item of value) {
        lines.push(`  - ${JSON.stringify(String(item))}`);
      }
    } else if (typeof value === 'boolean' || typeof value === 'number') {
      lines.push(`${key}: ${String(value)}`);
    } else {
      const str = String(value);
      const needsQuotes = /[:#[\]{}&*!|>'"%@`\n]/.test(str) || str.trim() !== str || str === '';
      lines.push(`${key}: ${needsQuotes ? JSON.stringify(str) : str}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

function parseYamlFrontmatter(markdown: string): { frontmatter: PageFrontmatter; body: string } {
  const normalized = markdown.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { frontmatter: {}, body: normalized };
  }
  const endIdx = normalized.indexOf('\n---', 4);
  if (endIdx === -1) {
    return { frontmatter: {}, body: normalized };
  }
  const afterClose = normalized.slice(endIdx + 4);
  if (afterClose.length > 0 && !afterClose.startsWith('\n')) {
    return { frontmatter: {}, body: normalized };
  }

  const rawYaml = normalized.slice(4, endIdx);
  const fm: PageFrontmatter = {};
  const yamlLines = rawYaml.split('\n');
  let currentListKey: string | null = null;

  for (const line of yamlLines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (currentListKey && /^\s+-\s+(.*)$/.test(line)) {
      const itemMatch = /^\s+-\s+(.*)$/.exec(line);
      const rawItem = (itemMatch?.[1] ?? '').trim();
      const parsedItem = parseYamlScalar(rawItem);
      const arr = (fm[currentListKey] as unknown[] | undefined) ?? [];
      arr.push(parsedItem);
      fm[currentListKey] = arr;
      continue;
    }

    currentListKey = null;
    const kvMatch = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kvMatch) continue;
    const key = kvMatch[1]!;
    const rawVal = (kvMatch[2] ?? '').trim();
    if (rawVal === '') {
      fm[key] = [];
      currentListKey = key;
    } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      const inner = rawVal.slice(1, -1).trim();
      fm[key] = inner ? inner.split(',').map((s) => parseYamlScalar(s.trim())) : [];
    } else {
      fm[key] = parseYamlScalar(rawVal);
    }
  }

  const body = afterClose.replace(/^\n+/, '');
  return { frontmatter: fm, body };
}

function parseYamlScalar(raw: string): string | number | boolean {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    try {
      if (raw.startsWith('"')) return JSON.parse(raw) as string;
      return raw.slice(1, -1);
    } catch {
      return raw.slice(1, -1);
    }
  }
  return raw;
}

function serializeInline(nodes: JSONContent[] | undefined): string {
  if (!nodes || nodes.length === 0) {
    return '';
  }
  return nodes
    .map((node) => {
      if (node.type === 'inlineEquation') {
        const latex = String(node.attrs?.['latex'] ?? '');
        return `$${latex}$`;
      }
      if (node.type === 'mention') {
        const kind = String(node.attrs?.['kind'] ?? 'page');
        const label = String(node.attrs?.['label'] ?? '');
        const trigger = String(node.attrs?.['trigger'] ?? '@');
        if (kind === 'page' && trigger === '[[') {
          return `[[${label}]]`;
        }
        if (kind === 'reminder') {
          return `@Remind ${label}`;
        }
        return `@${label}`;
      }
      if (node.type === 'hardBreak') {
        return '<br />';
      }
      if (node.type !== 'text') {
        return '';
      }
      let out = node.text ?? '';
      const marks = node.marks ?? [];
      for (const mark of marks) {
        if (mark.type === 'code') {
          out = `\`${out}\``;
        } else if (mark.type === 'bold') {
          out = `**${out}**`;
        } else if (mark.type === 'italic') {
          out = `*${out}*`;
        } else if (mark.type === 'strike') {
          out = `~~${out}~~`;
        } else if (mark.type === 'underline') {
          out = `<u>${out}</u>`;
        } else if (mark.type === 'link') {
          const href = String(mark.attrs?.['href'] ?? '');
          if (href.startsWith('yesson://page/')) {
            const target = decodeURIComponent(href.slice('yesson://page/'.length));
            out = target === out ? `[[${target}]]` : `[[${target}|${out}]]`;
          } else {
            out = `[${out}](${href})`;
          }
        } else if (mark.type === 'notionColor') {
          const tc = mark.attrs?.['textColor'] as string | null | undefined;
          const bg = mark.attrs?.['backgroundColor'] as string | null | undefined;
          const attrParts: string[] = [];
          if (tc) attrParts.push(`data-text-color="${escapeAttrValue(tc)}"`);
          if (bg) attrParts.push(`data-bg-color="${escapeAttrValue(bg)}"`);
          if (attrParts.length > 0) {
            out = `<span ${attrParts.join(' ')}>${out}</span>`;
          }
        }
      }
      return out;
    })
    .join('');
}

function applyMarkToInline(
  nodes: JSONContent[],
  mark: { type: string; attrs?: Record<string, unknown> },
): JSONContent[] {
  return nodes.map((n) => {
    if (n.type !== 'text') return n;
    const existing = n.marks ?? [];
    return {
      ...n,
      marks: [...existing, mark],
    };
  });
}

function isAllowedSpanAttrSegment(attrStr: string): boolean {
  let i = 0;
  const len = attrStr.length;
  let seen = 0;
  while (i < len) {
    while (i < len && (attrStr[i] === ' ' || attrStr[i] === '\t')) i += 1;
    if (i >= len) break;
    if (attrStr.startsWith('data-text-color="', i)) {
      const close = attrStr.indexOf('"', i + 17);
      if (close === -1) return false;
      i = close + 1;
      seen += 1;
    } else if (attrStr.startsWith('data-bg-color="', i)) {
      const close = attrStr.indexOf('"', i + 15);
      if (close === -1) return false;
      i = close + 1;
      seen += 1;
    } else {
      return false;
    }
  }
  return seen > 0;
}

function parseInline(text: string): JSONContent[] {
  if (!text) return [];
  const result: JSONContent[] = [];
  let plainStart = 0;
  let i = 0;
  const len = text.length;

  const flushPlain = (end: number): void => {
    if (end > plainStart) {
      result.push({ type: 'text', text: text.slice(plainStart, end) });
    }
  };

  while (i < len) {
    const ch = text[i];

    // <span data-text-color="..." data-bg-color="...">...</span> | <u>...</u> | <br/>
    if (ch === '<') {
      if (text.startsWith('<span ', i) || text.startsWith('<span\t', i)) {
        const gt = text.indexOf('>', i + 6);
        if (gt > i + 6) {
          const attrStr = text.slice(i + 6, gt);
          if (isAllowedSpanAttrSegment(attrStr)) {
            const closeSpan = text.indexOf('</span>', gt + 1);
            if (closeSpan !== -1) {
              flushPlain(i);
              const attrs = parseAttrs(attrStr);
              const inner = parseInline(text.slice(gt + 1, closeSpan));
              const colorAttrs: Record<string, unknown> = {};
              if (attrs['data-text-color']) colorAttrs['textColor'] = attrs['data-text-color'];
              if (attrs['data-bg-color']) colorAttrs['backgroundColor'] = attrs['data-bg-color'];
              result.push(...applyMarkToInline(inner, { type: 'notionColor', attrs: colorAttrs }));
              i = closeSpan + 7;
              plainStart = i;
              continue;
            }
          }
        }
      } else if (text.startsWith('<u>', i)) {
        const closeU = text.indexOf('</u>', i + 3);
        if (closeU !== -1) {
          flushPlain(i);
          const inner = parseInline(text.slice(i + 3, closeU));
          result.push(...applyMarkToInline(inner, { type: 'underline' }));
          i = closeU + 4;
          plainStart = i;
          continue;
        }
      } else if (text.startsWith('<br', i)) {
        let j = i + 3;
        while (j < len && (text[j] === ' ' || text[j] === '\t')) j += 1;
        if (text[j] === '/') j += 1;
        if (text[j] === '>') {
          flushPlain(i);
          result.push({ type: 'hardBreak' });
          i = j + 1;
          plainStart = i;
          continue;
        }
      }
    }

    // [[target|label]] or [[target]]
    if (ch === '[' && text[i + 1] === '[') {
      const closeWiki = text.indexOf(']]', i + 2);
      if (closeWiki > i + 2) {
        const inner = text.slice(i + 2, closeWiki);
        if (!inner.includes(']')) {
          const pipeIdx = inner.indexOf('|');
          const target = pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner;
          const label = pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : inner;
          if (target.length > 0 && (pipeIdx === -1 || label.length > 0)) {
            flushPlain(i);
            result.push({
              type: 'text',
              text: label,
              marks: [
                { type: 'link', attrs: { href: `yesson://page/${encodeURIComponent(target)}` } },
              ],
            });
            i = closeWiki + 2;
            plainStart = i;
            continue;
          }
        }
      }
    }

    // [label](href)
    if (ch === '[') {
      const closeBracket = text.indexOf(']', i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          flushPlain(i);
          const inner = parseInline(text.slice(i + 1, closeBracket));
          result.push(
            ...applyMarkToInline(inner, {
              type: 'link',
              attrs: { href: text.slice(closeBracket + 2, closeParen) },
            }),
          );
          i = closeParen + 1;
          plainStart = i;
          continue;
        }
      }
    }

    // **bold**
    if (ch === '*' && text[i + 1] === '*') {
      const nextStar = text.indexOf('*', i + 2);
      if (nextStar > i + 2 && text[nextStar + 1] === '*') {
        flushPlain(i);
        const inner = parseInline(text.slice(i + 2, nextStar));
        result.push(...applyMarkToInline(inner, { type: 'bold' }));
        i = nextStar + 2;
        plainStart = i;
        continue;
      }
    }

    // ~~strike~~
    if (ch === '~' && text[i + 1] === '~') {
      const nextTilde = text.indexOf('~', i + 2);
      if (nextTilde > i + 2 && text[nextTilde + 1] === '~') {
        flushPlain(i);
        const inner = parseInline(text.slice(i + 2, nextTilde));
        result.push(...applyMarkToInline(inner, { type: 'strike' }));
        i = nextTilde + 2;
        plainStart = i;
        continue;
      }
    }

    // *italic*
    if (ch === '*') {
      const closeStar = text.indexOf('*', i + 1);
      if (closeStar > i + 1) {
        flushPlain(i);
        const inner = parseInline(text.slice(i + 1, closeStar));
        result.push(...applyMarkToInline(inner, { type: 'italic' }));
        i = closeStar + 1;
        plainStart = i;
        continue;
      }
    }

    // `code`
    if (ch === '`') {
      const closeTick = text.indexOf('`', i + 1);
      if (closeTick > i + 1) {
        flushPlain(i);
        result.push({
          type: 'text',
          text: text.slice(i + 1, closeTick),
          marks: [{ type: 'code' }],
        });
        i = closeTick + 1;
        plainStart = i;
        continue;
      }
    }

    // $equation$
    if (ch === '$') {
      const closeDollar = text.indexOf('$', i + 1);
      const nextNewline = text.indexOf('\n', i + 1);
      if (closeDollar > i + 1 && (nextNewline === -1 || closeDollar < nextNewline)) {
        flushPlain(i);
        result.push({
          type: 'inlineEquation',
          attrs: { latex: text.slice(i + 1, closeDollar) },
        });
        i = closeDollar + 1;
        plainStart = i;
        continue;
      }
    }

    i += 1;
  }

  flushPlain(len);
  return result;
}

const BLOCK_ID_SUFFIX_RE = /^[a-zA-Z0-9_-]{6,64}$/;

function extractBlockIdSuffix(line: string): { text: string; blockId: string | null } {
  const caretIdx = line.lastIndexOf('^');
  if (caretIdx <= 0) return { text: line, blockId: null };
  const prev = line.charCodeAt(caretIdx - 1);
  if (prev !== 32 && prev !== 9) return { text: line, blockId: null };
  const candidate = line.slice(caretIdx + 1);
  if (!BLOCK_ID_SUFFIX_RE.test(candidate)) return { text: line, blockId: null };
  let textEnd = caretIdx - 1;
  while (
    textEnd > 0 &&
    (line.charCodeAt(textEnd - 1) === 32 || line.charCodeAt(textEnd - 1) === 9)
  ) {
    textEnd -= 1;
  }
  return { text: line.slice(0, textEnd), blockId: candidate };
}

function appendBlockId(line: string, node: JSONContent, includeBlockIds: boolean): string {
  if (!includeBlockIds) return line;
  const id = node.attrs?.['blockId'];
  if (typeof id === 'string' && id.length > 0) {
    return `${line} ^${id}`;
  }
  return line;
}

function serializeListItems(
  items: JSONContent[],
  ordered: boolean,
  indent: string,
  includeBlockIds: boolean,
  startNum = 1,
): string {
  return items
    .map((li, idx) => {
      const prefix = ordered ? `${indent}${startNum + idx}. ` : `${indent}- `;
      const children = li.content ?? [];
      const firstPara = children[0];
      const firstLine = appendBlockId(
        `${prefix}${serializeInline(firstPara?.content)}`,
        li,
        includeBlockIds,
      );
      const restLines = children.slice(1).map((child) => {
        if (child.type === 'bulletList') {
          return serializeListItems(child.content ?? [], false, `${indent}  `, includeBlockIds);
        }
        if (child.type === 'orderedList') {
          return serializeListItems(
            child.content ?? [],
            true,
            `${indent}  `,
            includeBlockIds,
            Number(child.attrs?.['start'] ?? 1),
          );
        }
        return `${indent}  ${serializeBlock(child, includeBlockIds)}`;
      });
      return [firstLine, ...restLines].join('\n');
    })
    .join('\n');
}

function serializeBlock(node: JSONContent, includeBlockIds: boolean): string {
  switch (node.type) {
    case 'heading': {
      const level = Number(node.attrs?.['level'] ?? 1);
      return appendBlockId(
        `${'#'.repeat(level)} ${serializeInline(node.content)}`,
        node,
        includeBlockIds,
      );
    }
    case 'paragraph': {
      const text = serializeInline(node.content);
      if (text === '' && includeBlockIds) {
        return appendBlockId('<p />', node, includeBlockIds);
      }
      return appendBlockId(text, node, includeBlockIds);
    }
    case 'bulletList':
      return serializeListItems(node.content ?? [], false, '', includeBlockIds);
    case 'orderedList':
      return serializeListItems(
        node.content ?? [],
        true,
        '',
        includeBlockIds,
        Number(node.attrs?.['start'] ?? 1),
      );
    case 'taskList':
      return (node.content ?? [])
        .map((ti) => {
          const checked = Boolean(ti.attrs?.['checked']);
          const text = serializeInline(ti.content?.[0]?.content);
          return appendBlockId(`- [${checked ? 'x' : ' '}] ${text}`, ti, includeBlockIds);
        })
        .join('\n');
    case 'blockquote': {
      const size = String(node.attrs?.['size'] ?? 'standard');
      const innerLines = (node.content ?? [])
        .map((child) => serializeBlock(child, includeBlockIds))
        .join('\n')
        .split('\n');
      if (size === 'large') {
        return [`> [!quote|large]`, ...innerLines.map((l) => `> ${l}`)].join('\n');
      }
      return innerLines.map((l) => `> ${l}`).join('\n');
    }
    case 'codeBlock': {
      const lang = String(node.attrs?.['language'] ?? '');
      const codeText = (node.content ?? []).map((n) => n.text ?? '').join('');
      return `\`\`\`${lang}\n${codeText}\n\`\`\``;
    }
    case 'callout': {
      const icon = String(node.attrs?.['icon'] ?? '💡');
      const color = String(node.attrs?.['color'] ?? 'default');
      const children = node.content ?? [];
      if (children.length <= 1 && (!children[0] || children[0].type === 'paragraph')) {
        const inner = serializeInline(children[0]?.content);
        return `> [!callout|${icon}|${color}] ${inner}`;
      }
      const firstLine = `> [!callout|${icon}|${color}]`;
      const bodyLines = children
        .map((c) => serializeBlock(c, includeBlockIds))
        .join('\n\n')
        .split('\n')
        .map((l) => `> ${l}`);
      return [firstLine, ...bodyLines].join('\n');
    }
    case 'toggle': {
      const rawChildren = node.content ?? [];
      const hasSummaryNode = rawChildren[0]?.type === 'toggleSummary';
      const summary = hasSummaryNode
        ? serializeInline(rawChildren[0]?.content) || String(node.attrs?.['summary'] ?? 'Toggle')
        : String(node.attrs?.['summary'] ?? 'Toggle');
      const open = node.attrs?.['open'] ? ' open' : '';
      const children = hasSummaryNode ? rawChildren.slice(1) : rawChildren;
      if (children.length === 1 && children[0]?.type === 'paragraph') {
        const inner = serializeInline(children[0].content);
        return `<details${open}><summary>${summary}</summary>\n${inner}\n</details>`;
      }
      const innerMd = children.map((c) => serializeBlock(c, includeBlockIds)).join('\n\n');
      return `<details${open}><summary>${summary}</summary>\n${innerMd}\n</details>`;
    }
    case 'toggleHeading': {
      const level = Number(node.attrs?.['level'] ?? 1);
      const rawChildren = node.content ?? [];
      const hasSummaryNode = rawChildren[0]?.type === 'toggleSummary';
      const summary = hasSummaryNode
        ? serializeInline(rawChildren[0]?.content) ||
          String(node.attrs?.['summary'] ?? `Toggle Heading ${level}`)
        : String(node.attrs?.['summary'] ?? `Toggle Heading ${level}`);
      const open = Boolean(node.attrs?.['open']);
      const children = hasSummaryNode ? rawChildren.slice(1) : rawChildren;
      const innerMd = children.map((c) => serializeBlock(c, includeBlockIds)).join('\n\n');
      const header = formatAttrs({ level, open, summary });
      return `:::toggle-heading ${header}\n${innerMd}\n:::`;
    }
    case 'tabsBlock': {
      const activeTabId = String(node.attrs?.['activeTabId'] ?? '');
      const panels = (node.content ?? []).map((panel) => {
        const tabId = String(panel.attrs?.['tabId'] ?? '');
        const label = String(panel.attrs?.['label'] ?? 'Tab');
        const icon = String(panel.attrs?.['icon'] ?? '');
        const inner = (panel.content ?? [])
          .map((c) => serializeBlock(c, includeBlockIds))
          .join('\n\n');
        const attrMap: Record<string, string | number | boolean | null | undefined> = {
          id: tabId,
          label,
          ...(icon ? { icon } : {}),
        };
        return `:::tab ${formatAttrs(attrMap)}\n${inner}\n:::`;
      });
      const header = activeTabId ? `:::tabs ${formatAttrs({ active: activeTabId })}` : ':::tabs';
      return `${header}\n${panels.join('\n')}\n:::`;
    }
    case 'htmlBlock': {
      const html = String(node.attrs?.['html'] ?? '');
      const title = String(node.attrs?.['title'] ?? 'HTML Block');
      const height = Number(node.attrs?.['height'] ?? 360);
      const viewMode = String(node.attrs?.['viewMode'] ?? 'preview');
      const preset = String(node.attrs?.['preset'] ?? '');
      // Choose a fence longer than any backtick run inside the HTML payload
      let maxRun = 2;
      for (const m of html.matchAll(/`+/g)) {
        if (m[0].length > maxRun) maxRun = m[0].length;
      }
      const fence = '`'.repeat(maxRun + 1);
      const header = formatAttrs({
        title,
        height,
        viewMode,
        ...(preset ? { preset } : {}),
      });
      return `${fence}yesson-html ${header}\n${html}\n${fence}`;
    }
    case 'nestedBlock': {
      const innerMd = (node.content ?? [])
        .map((c) => serializeBlock(c, includeBlockIds))
        .join('\n\n');
      return `:::nested-block\n${innerMd}\n:::`;
    }
    case 'nestedChildren': {
      const innerMd = (node.content ?? [])
        .map((c) => serializeBlock(c, includeBlockIds))
        .join('\n\n');
      return `:::nested-children\n${innerMd}\n:::`;
    }
    case 'horizontalRule':
      return '---';
    case 'simpleTable': {
      const rows = node.content ?? [];
      if (rows.length === 0) return '';
      const serializedRows = rows.map((row) =>
        (row.content ?? []).map((cell) => {
          const text = serializeInline(cell.content?.[0]?.content)
            .replace(/\\/g, '\\\\')
            .replace(/\|/g, '\\|');
          return text;
        }),
      );
      const colCount = Math.max(1, ...serializedRows.map((r) => r.length));
      const padRow = (r: string[]) => {
        const padded = [...r];
        while (padded.length < colCount) padded.push('');
        return `| ${padded.join(' | ')} |`;
      };
      const lines: string[] = [];
      const headerRow = node.attrs?.['headerRow'] !== false;
      const headerColumn = Boolean(node.attrs?.['headerColumn']);
      const fitToWidth = node.attrs?.['fitToWidth'] !== false;
      if (!headerRow || headerColumn || !fitToWidth) {
        lines.push(`<!-- yesson:table ${formatAttrs({ headerRow, headerColumn, fitToWidth })} -->`);
      }
      lines.push(padRow(serializedRows[0] ?? []));
      lines.push(`| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`);
      for (const r of serializedRows.slice(1)) {
        lines.push(padRow(r));
      }
      return lines.join('\n');
    }
    case 'columnList': {
      const cols = (node.content ?? []).map((col) => {
        const width = Number(col.attrs?.['width'] ?? 50);
        const inner = (col.content ?? [])
          .map((c) => serializeBlock(c, includeBlockIds))
          .join('\n\n');
        return `:::column width=${width}\n${inner}\n:::`;
      });
      return `:::columns\n${cols.join('\n')}\n:::`;
    }
    case 'blockEquation': {
      const latex = String(node.attrs?.['latex'] ?? '');
      return `$$\n${latex}\n$$`;
    }
    case 'syncedBlock': {
      const syncGroupId = String(node.attrs?.['syncGroupId'] ?? '');
      const isOriginal = node.attrs?.['isOriginal'] !== false;
      const inner = (node.content ?? [])
        .map((c) => serializeBlock(c, includeBlockIds))
        .join('\n\n');
      return `:::synced ${formatAttrs({ group: syncGroupId, original: isOriginal })}\n${inner}\n:::`;
    }
    case 'tableOfContents':
      return ':::toc';
    case 'breadcrumb':
      return ':::breadcrumb';
    case 'childPage':
      return `:::child-page ${formatAttrs({
        id: String(node.attrs?.['pageId'] ?? ''),
        icon: String(node.attrs?.['icon'] ?? '📄'),
        title: String(node.attrs?.['title'] ?? 'Untitled'),
      })}`;
    case 'linkToPage': {
      const targetId = String(node.attrs?.['targetPageId'] ?? '');
      const title = String(node.attrs?.['title'] ?? 'Untitled');
      return targetId ? `[[${targetId}|${title}]]` : `[[${title}]]`;
    }
    case 'imageBlock': {
      const src = String(node.attrs?.['src'] ?? '');
      const caption = String(node.attrs?.['caption'] ?? '');
      const alignment = String(node.attrs?.['alignment'] ?? 'center');
      const width = node.attrs?.['width'] as number | null | undefined;
      if (alignment === 'center' && (width === null || width === undefined)) {
        return `![${caption}](${src})`;
      }
      return `:::image ${formatAttrs({ src, caption, alignment, width })}`;
    }
    case 'videoBlock':
      return `:::video ${formatAttrs({
        src: String(node.attrs?.['src'] ?? ''),
        caption: String(node.attrs?.['caption'] ?? ''),
        provider: String(node.attrs?.['provider'] ?? 'upload'),
      })}`;
    case 'audioBlock':
      return `:::audio ${formatAttrs({
        src: String(node.attrs?.['src'] ?? ''),
        caption: String(node.attrs?.['caption'] ?? ''),
      })}`;
    case 'fileBlock':
      return `:::file ${formatAttrs({
        src: String(node.attrs?.['src'] ?? ''),
        filename: String(node.attrs?.['filename'] ?? 'Attachment'),
        mimeType: String(node.attrs?.['mimeType'] ?? 'application/octet-stream'),
        byteSize: Number(node.attrs?.['byteSize'] ?? 0),
      })}`;
    case 'pdfBlock':
      return `:::pdf ${formatAttrs({
        src: String(node.attrs?.['src'] ?? ''),
        filename: String(node.attrs?.['filename'] ?? 'Document.pdf'),
      })}`;
    case 'bookmarkBlock':
      return `:::bookmark ${formatAttrs({
        url: String(node.attrs?.['url'] ?? ''),
        title: String(node.attrs?.['title'] ?? ''),
        description: String(node.attrs?.['description'] ?? ''),
        siteName: String(node.attrs?.['siteName'] ?? ''),
      })}`;
    case 'embedBlock':
      return `:::embed ${formatAttrs({
        url: String(node.attrs?.['url'] ?? ''),
        provider: String(node.attrs?.['provider'] ?? 'generic'),
        height: Number(node.attrs?.['height'] ?? 400),
      })}`;
    default:
      return serializeInline(node.content);
  }
}

/**
 * Serializes a Yesson ProseMirror/Tiptap JSON document to Canonical Markdown
 * (CommonMark + GFM + optional YAML frontmatter + [[wikilinks]] + ^block-id + custom block fences).
 */
export function docToMarkdown(doc: JSONContent, options: MarkdownSerializeOptions = {}): string {
  const includeBlockIds = options.includeBlockIds ?? false;
  const blocks = doc.content ?? [];
  const body = blocks.map((b) => serializeBlock(b, includeBlockIds)).join('\n\n');

  if (options.frontmatter && Object.keys(options.frontmatter).length > 0) {
    const fm = serializeYamlFrontmatter(options.frontmatter);
    return body ? `${fm}\n\n${body}` : fm;
  }
  return body;
}

const OBSIDIAN_CALLOUT_MAP: Record<string, { icon: string; color: string }> = {
  note: { icon: '📝', color: 'blue' },
  tip: { icon: '💡', color: 'green' },
  important: { icon: '📌', color: 'purple' },
  warning: { icon: '⚠️', color: 'yellow' },
  caution: { icon: '🔥', color: 'red' },
  danger: { icon: '🚨', color: 'red' },
  info: { icon: 'ℹ️', color: 'blue' },
};

function parseBlocks(lines: string[]): JSONContent[] {
  const content: JSONContent[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.trim() === '') {
      i += 1;
      continue;
    }

    // Empty paragraph spacer
    if (/^<p\s*\/>(\s+\^[a-zA-Z0-9_-]{6,64})?$/.test(line.trim())) {
      const { blockId } = extractBlockIdSuffix(line.trim());
      content.push({
        type: 'paragraph',
        attrs: { blockId: blockId ?? createUuidV7() },
        content: [],
      });
      i += 1;
      continue;
    }

    // Display KaTeX equation block ($$ ... $$)
    if (line.trim() === '$$') {
      const eqLines: string[] = [];
      i += 1;
      while (i < lines.length && (lines[i] ?? '').trim() !== '$$') {
        eqLines.push(lines[i] ?? '');
        i += 1;
      }
      i += 1; // consume closing $$
      content.push({
        type: 'blockEquation',
        attrs: { blockId: createUuidV7(), latex: eqLines.join('\n') },
      });
      continue;
    }

    // Fenced interactive HTML block (```yesson-html ... or ````yesson-html ...)
    const htmlFenceMatch = /^(`{3,})yesson-html(?:\s+(.*))?$/.exec(line);
    if (htmlFenceMatch) {
      const fence = htmlFenceMatch[1]!;
      const attrs = parseAttrs(htmlFenceMatch[2] ?? '');
      const htmlLines: string[] = [];
      i += 1;
      while (i < lines.length && (lines[i] ?? '').trim() !== fence) {
        htmlLines.push(lines[i] ?? '');
        i += 1;
      }
      i += 1; // consume closing fence
      const rawHeight = Number(attrs['height'] ?? 360);
      const height = Number.isFinite(rawHeight)
        ? Math.max(160, Math.min(1200, Math.round(rawHeight)))
        : 360;
      const rawMode = attrs['viewMode'];
      const viewMode =
        rawMode === 'code' || rawMode === 'split' || rawMode === 'preview' ? rawMode : 'preview';
      content.push({
        type: 'htmlBlock',
        attrs: {
          blockId: createUuidV7(),
          title: attrs['title'] ?? 'HTML Block',
          height,
          viewMode,
          ...(attrs['preset'] ? { preset: attrs['preset'] } : {}),
          html: htmlLines.join('\n'),
        },
      });
      continue;
    }

    // Fenced code block
    if (line.startsWith('```')) {
      const language = line.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      i += 1; // consume closing ```
      const codeBody = codeLines.join('\n');
      content.push({
        type: 'codeBlock',
        attrs: { blockId: createUuidV7(), language: language || null },
        content: codeBody.length > 0 ? [{ type: 'text', text: codeBody }] : [],
      });
      continue;
    }

    // Custom block fences (`:::...`)
    if (line.startsWith(':::')) {
      if (line.trim() === ':::toc') {
        content.push({ type: 'tableOfContents', attrs: { blockId: createUuidV7() } });
        i += 1;
        continue;
      }
      if (line.trim() === ':::breadcrumb') {
        content.push({ type: 'breadcrumb', attrs: { blockId: createUuidV7() } });
        i += 1;
        continue;
      }
      if (line.startsWith(':::child-page ')) {
        const attrs = parseAttrs(line.slice(':::child-page '.length));
        content.push({
          type: 'childPage',
          attrs: {
            blockId: createUuidV7(),
            pageId: attrs['id'] || createUuidV7(),
            icon: attrs['icon'] || '📄',
            title: attrs['title'] || 'Untitled',
          },
        });
        i += 1;
        continue;
      }
      if (line.startsWith(':::image ')) {
        const attrs = parseAttrs(line.slice(':::image '.length));
        content.push({
          type: 'imageBlock',
          attrs: {
            blockId: createUuidV7(),
            src: attrs['src'] ?? '',
            caption: attrs['caption'] ?? '',
            alignment: attrs['alignment'] ?? 'center',
            width: attrs['width'] ? Number(attrs['width']) : null,
          },
        });
        i += 1;
        continue;
      }
      if (line.startsWith(':::video ')) {
        const attrs = parseAttrs(line.slice(':::video '.length));
        content.push({
          type: 'videoBlock',
          attrs: {
            blockId: createUuidV7(),
            src: attrs['src'] ?? '',
            caption: attrs['caption'] ?? '',
            provider: attrs['provider'] ?? 'upload',
          },
        });
        i += 1;
        continue;
      }
      if (line.startsWith(':::audio ')) {
        const attrs = parseAttrs(line.slice(':::audio '.length));
        content.push({
          type: 'audioBlock',
          attrs: {
            blockId: createUuidV7(),
            src: attrs['src'] ?? '',
            caption: attrs['caption'] ?? '',
          },
        });
        i += 1;
        continue;
      }
      if (line.startsWith(':::file ')) {
        const attrs = parseAttrs(line.slice(':::file '.length));
        content.push({
          type: 'fileBlock',
          attrs: {
            blockId: createUuidV7(),
            src: attrs['src'] ?? '',
            filename: attrs['filename'] ?? 'Attachment',
            mimeType: attrs['mimeType'] ?? 'application/octet-stream',
            byteSize: attrs['byteSize'] ? Number(attrs['byteSize']) : 0,
          },
        });
        i += 1;
        continue;
      }
      if (line.startsWith(':::pdf ')) {
        const attrs = parseAttrs(line.slice(':::pdf '.length));
        content.push({
          type: 'pdfBlock',
          attrs: {
            blockId: createUuidV7(),
            src: attrs['src'] ?? '',
            filename: attrs['filename'] ?? 'Document.pdf',
          },
        });
        i += 1;
        continue;
      }
      if (line.startsWith(':::bookmark ')) {
        const attrs = parseAttrs(line.slice(':::bookmark '.length));
        content.push({
          type: 'bookmarkBlock',
          attrs: {
            blockId: createUuidV7(),
            url: attrs['url'] ?? '',
            title: attrs['title'] ?? '',
            description: attrs['description'] ?? '',
            siteName: attrs['siteName'] ?? '',
          },
        });
        i += 1;
        continue;
      }
      if (line.startsWith(':::embed ')) {
        const attrs = parseAttrs(line.slice(':::embed '.length));
        content.push({
          type: 'embedBlock',
          attrs: {
            blockId: createUuidV7(),
            url: attrs['url'] ?? '',
            provider: attrs['provider'] ?? 'generic',
            height: attrs['height'] ? Number(attrs['height']) : 400,
          },
        });
        i += 1;
        continue;
      }
      if (line.startsWith(':::toggle-heading')) {
        const attrs = parseAttrs(line.slice(':::toggle-heading'.length));
        const innerLines: string[] = [];
        let depth = 1;
        i += 1;
        while (i < lines.length && depth > 0) {
          const cur = lines[i] ?? '';
          if (
            /^:::(toggle-heading|columns|column|synced|nested-block|nested-children|tabs|tab\b)/.test(
              cur,
            )
          ) {
            depth += 1;
            innerLines.push(cur);
          } else if (cur.trim() === ':::') {
            depth -= 1;
            if (depth > 0) innerLines.push(cur);
          } else {
            innerLines.push(cur);
          }
          i += 1;
        }
        const innerBlocks = parseBlocks(innerLines);
        const summaryRaw = attrs['summary'] ?? 'Toggle Heading';
        const parsedSummaryInline = parseInline(summaryRaw);
        const plainSummary =
          parsedSummaryInline.map((n) => (n.type === 'text' ? (n.text ?? '') : '')).join('') ||
          summaryRaw;
        content.push({
          type: 'toggleHeading',
          attrs: {
            blockId: createUuidV7(),
            level: Number(attrs['level'] ?? 1),
            open: attrs['open'] === 'true',
            summary: plainSummary,
          },
          content: [
            { type: 'toggleSummary', content: parsedSummaryInline },
            ...(innerBlocks.length > 0
              ? innerBlocks
              : [{ type: 'paragraph', attrs: { blockId: createUuidV7() }, content: [] }]),
          ],
        });
        continue;
      }
      if (line.startsWith(':::tabs')) {
        const tabsAttrs = parseAttrs(line.slice(':::tabs'.length));
        const panels: JSONContent[] = [];
        i += 1;
        while (i < lines.length && (lines[i] ?? '').trim() !== ':::') {
          const cur = lines[i] ?? '';
          if (cur.startsWith(':::tab ') || cur.trim() === ':::tab') {
            const tabAttrs = parseAttrs(cur.slice(':::tab'.length));
            const tabLines: string[] = [];
            let depth = 1;
            i += 1;
            while (i < lines.length && depth > 0) {
              const inner = lines[i] ?? '';
              if (
                /^:::(toggle-heading|columns|column|synced|nested-block|nested-children|tabs|tab\b)/.test(
                  inner,
                )
              ) {
                depth += 1;
                tabLines.push(inner);
              } else if (inner.trim() === ':::') {
                depth -= 1;
                if (depth > 0) tabLines.push(inner);
              } else {
                tabLines.push(inner);
              }
              i += 1;
            }
            const tabBlocks = parseBlocks(tabLines);
            panels.push({
              type: 'tabPanel',
              attrs: {
                blockId: createUuidV7(),
                tabId: tabAttrs['id'] || createUuidV7(),
                label: tabAttrs['label'] || 'Tab',
                ...(tabAttrs['icon'] ? { icon: tabAttrs['icon'] } : {}),
              },
              content:
                tabBlocks.length > 0
                  ? tabBlocks
                  : [{ type: 'paragraph', attrs: { blockId: createUuidV7() }, content: [] }],
            });
          } else {
            i += 1;
          }
        }
        i += 1; // consume closing :::
        if (panels.length > 0) {
          content.push({
            type: 'tabsBlock',
            attrs: {
              blockId: createUuidV7(),
              activeTabId: tabsAttrs['active'] || String(panels[0]!.attrs?.['tabId'] ?? ''),
            },
            content: panels,
          });
        }
        continue;
      }
      if (line.startsWith(':::synced')) {
        const attrs = parseAttrs(line.slice(':::synced'.length));
        const innerLines: string[] = [];
        let depth = 1;
        i += 1;
        while (i < lines.length && depth > 0) {
          const cur = lines[i] ?? '';
          if (
            /^:::(toggle-heading|columns|column|synced|nested-block|nested-children|tabs|tab\b)/.test(
              cur,
            )
          ) {
            depth += 1;
            innerLines.push(cur);
          } else if (cur.trim() === ':::') {
            depth -= 1;
            if (depth > 0) innerLines.push(cur);
          } else {
            innerLines.push(cur);
          }
          i += 1;
        }
        const innerBlocks = parseBlocks(innerLines);
        content.push({
          type: 'syncedBlock',
          attrs: {
            blockId: createUuidV7(),
            syncGroupId: attrs['group'] || createUuidV7(),
            isOriginal: attrs['original'] !== 'false',
          },
          content:
            innerBlocks.length > 0
              ? innerBlocks
              : [{ type: 'paragraph', attrs: { blockId: createUuidV7() }, content: [] }],
        });
        continue;
      }
      if (line.trim() === ':::nested-block' || line.trim() === ':::nested-children') {
        const isWrapper = line.trim() === ':::nested-block';
        const innerLines: string[] = [];
        let depth = 1;
        i += 1;
        while (i < lines.length && depth > 0) {
          const cur = lines[i] ?? '';
          if (
            /^:::(toggle-heading|columns|column|synced|nested-block|nested-children|tabs|tab\b)/.test(
              cur,
            )
          ) {
            depth += 1;
            innerLines.push(cur);
          } else if (cur.trim() === ':::') {
            depth -= 1;
            if (depth > 0) innerLines.push(cur);
          } else {
            innerLines.push(cur);
          }
          i += 1;
        }
        const innerBlocks = parseBlocks(innerLines);
        if (innerBlocks.length > 0) {
          content.push({
            type: isWrapper ? 'nestedBlock' : 'nestedChildren',
            content: innerBlocks,
          });
        }
        continue;
      }
      if (line.trim() === ':::columns') {
        const columns: JSONContent[] = [];
        i += 1;
        while (i < lines.length && (lines[i] ?? '').trim() !== ':::') {
          const cur = lines[i] ?? '';
          if (cur.startsWith(':::column')) {
            const colAttrs = parseAttrs(cur.slice(':::column'.length));
            const colLines: string[] = [];
            let depth = 1;
            i += 1;
            while (i < lines.length && depth > 0) {
              const inner = lines[i] ?? '';
              if (
                /^:::(toggle-heading|columns|column|synced|nested-block|nested-children|tabs|tab\b)/.test(
                  inner,
                )
              ) {
                depth += 1;
                colLines.push(inner);
              } else if (inner.trim() === ':::') {
                depth -= 1;
                if (depth > 0) colLines.push(inner);
              } else {
                colLines.push(inner);
              }
              i += 1;
            }
            const colBlocks = parseBlocks(colLines);
            columns.push({
              type: 'column',
              attrs: {
                blockId: createUuidV7(),
                width: Number(colAttrs['width'] ?? 50),
              },
              content:
                colBlocks.length > 0
                  ? colBlocks
                  : [{ type: 'paragraph', attrs: { blockId: createUuidV7() }, content: [] }],
            });
          } else {
            i += 1;
          }
        }
        i += 1; // consume closing :::
        if (columns.length > 0) {
          content.push({
            type: 'columnList',
            attrs: { blockId: createUuidV7() },
            content: columns,
          });
        }
        continue;
      }
    }

    // Toggle block (<details ...><summary>...</summary> ... </details>)
    const toggleMatch = /^<details(\s+open)?><summary>(.*)<\/summary>$/.exec(line);
    if (toggleMatch) {
      const open = Boolean(toggleMatch[1]);
      const summary = toggleMatch[2] ?? 'Toggle';
      const innerLines: string[] = [];
      let depth = 1;
      i += 1;
      while (i < lines.length && depth > 0) {
        const cur = lines[i] ?? '';
        if (/^<details(\s+open)?><summary>.*<\/summary>$/.test(cur)) {
          depth += 1;
          innerLines.push(cur);
        } else if (cur === '</details>') {
          depth -= 1;
          if (depth > 0) innerLines.push(cur);
        } else {
          innerLines.push(cur);
        }
        i += 1;
      }
      const parsedInner = parseBlocks(innerLines);
      const parsedSummaryInline = parseInline(summary);
      const plainSummary =
        parsedSummaryInline.map((n) => (n.type === 'text' ? (n.text ?? '') : '')).join('') ||
        summary;
      content.push({
        type: 'toggle',
        attrs: { blockId: createUuidV7(), summary: plainSummary, open },
        content: [
          { type: 'toggleSummary', content: parsedSummaryInline },
          ...(parsedInner.length > 0
            ? parsedInner
            : [{ type: 'paragraph', attrs: { blockId: createUuidV7() }, content: [] }]),
        ],
      });
      continue;
    }

    // Callout block (> [!callout|icon|color] text) OR Obsidian callout (> [!note] text)
    const calloutMatch = /^> \[!callout\|([^|]+)\|([^\]]+)\]\s?(.*)$/.exec(line);
    const obsidianCalloutMatch = !calloutMatch ? /^> \[!([a-zA-Z]+)\]\s?(.*)$/.exec(line) : null;
    if (calloutMatch || obsidianCalloutMatch) {
      let icon = '💡';
      let color = 'default';
      let firstBody = '';
      if (calloutMatch) {
        icon = calloutMatch[1] ?? '💡';
        color = calloutMatch[2] ?? 'default';
        firstBody = calloutMatch[3] ?? '';
      } else if (obsidianCalloutMatch) {
        const kind = (obsidianCalloutMatch[1] ?? 'note').toLowerCase();
        const mapped = OBSIDIAN_CALLOUT_MAP[kind] ?? { icon: '💡', color: 'default' };
        icon = mapped.icon;
        color = mapped.color;
        firstBody = obsidianCalloutMatch[2] ?? '';
      }
      const extraLines: string[] = [];
      i += 1;
      while (i < lines.length && (lines[i] ?? '').startsWith('> ')) {
        extraLines.push((lines[i] ?? '').slice(2));
        i += 1;
      }
      const calloutContent: JSONContent[] =
        extraLines.length > 0
          ? parseBlocks(firstBody ? [firstBody, ...extraLines] : extraLines)
          : [
              {
                type: 'paragraph',
                attrs: { blockId: createUuidV7() },
                content: parseInline(firstBody),
              },
            ];
      content.push({
        type: 'callout',
        attrs: { blockId: createUuidV7(), icon, color },
        content: calloutContent,
      });
      continue;
    }

    // Quote block (> ... or > [!quote|large])
    if (line.startsWith('> ')) {
      let size: 'standard' | 'large' = 'standard';
      const quoteLines: string[] = [];
      if (line.trim() === '> [!quote|large]') {
        size = 'large';
        i += 1;
      }
      while (i < lines.length && (lines[i] ?? '').startsWith('> ')) {
        quoteLines.push((lines[i] ?? '').slice(2));
        i += 1;
      }
      const quoteInner = parseBlocks(quoteLines);
      content.push({
        type: 'blockquote',
        attrs: { blockId: createUuidV7(), size },
        content:
          quoteInner.length > 0
            ? quoteInner
            : [{ type: 'paragraph', attrs: { blockId: createUuidV7() }, content: [] }],
      });
      continue;
    }

    // Optional table metadata comment + GFM table
    let tableMeta: Record<string, string> | null = null;
    if (line.startsWith('<!-- yesson:table ') && line.endsWith('-->')) {
      tableMeta = parseAttrs(line.slice('<!-- yesson:table '.length, -3));
      i += 1;
    }
    const tableStartLine = lines[i] ?? '';
    const tableSepLine = lines[i + 1] ?? '';
    if (tableStartLine.trim().startsWith('|') && /^\s*\|[\s:|-]+\|\s*$/.test(tableSepLine)) {
      const parseTableRow = (rowLine: string): string[] => {
        const trimmed = rowLine.trim().replace(/^\|/, '').replace(/\|$/, '');
        const cells: string[] = [];
        let cur = '';
        for (let c = 0; c < trimmed.length; c += 1) {
          if (trimmed[c] === '\\' && trimmed[c + 1] === '\\') {
            cur += '\\';
            c += 1;
          } else if (trimmed[c] === '\\' && trimmed[c + 1] === '|') {
            cur += '|';
            c += 1;
          } else if (trimmed[c] === '|') {
            cells.push(cur.trim());
            cur = '';
          } else {
            cur += trimmed[c];
          }
        }
        cells.push(cur.trim());
        return cells;
      };

      const rows: string[][] = [parseTableRow(tableStartLine)];
      i += 2; // skip header + separator
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('|')) {
        rows.push(parseTableRow(lines[i]!));
        i += 1;
      }

      content.push({
        type: 'simpleTable',
        attrs: {
          blockId: createUuidV7(),
          headerRow: tableMeta ? tableMeta['headerRow'] !== 'false' : true,
          headerColumn: tableMeta ? tableMeta['headerColumn'] === 'true' : false,
          fitToWidth: tableMeta ? tableMeta['fitToWidth'] !== 'false' : true,
        },
        content: rows.map((cells) => ({
          type: 'simpleTableRow',
          content: cells.map((cellText) => ({
            type: 'simpleTableCell',
            attrs: { backgroundColor: null },
            content: [
              {
                type: 'paragraph',
                attrs: { blockId: createUuidV7() },
                content: parseInline(cellText),
              },
            ],
          })),
        })),
      });
      continue;
    }

    // Divider
    if (line === '---') {
      content.push({
        type: 'horizontalRule',
        attrs: { blockId: createUuidV7() },
      });
      i += 1;
      continue;
    }

    // Standalone image (![caption](src))
    const imageMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(line.trim());
    if (imageMatch) {
      content.push({
        type: 'imageBlock',
        attrs: {
          blockId: createUuidV7(),
          src: imageMatch[2] ?? '',
          caption: imageMatch[1] ?? '',
          alignment: 'center',
          width: null,
        },
      });
      i += 1;
      continue;
    }

    // Standalone wikilink block ([[target|title]] or [[title]])
    const standaloneWiki = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(line.trim());
    if (standaloneWiki) {
      const target = standaloneWiki[1] ?? '';
      const title = standaloneWiki[2] ?? target;
      content.push({
        type: 'linkToPage',
        attrs: {
          blockId: createUuidV7(),
          targetPageId: standaloneWiki[2] ? target : '',
          title,
        },
      });
      i += 1;
      continue;
    }

    // Heading (H1-H4)
    const headingMatch = /^(#{1,4})\s+(.*)$/.exec(line);
    if (headingMatch) {
      const level = (headingMatch[1] ?? '#').length;
      const { text: body, blockId } = extractBlockIdSuffix(headingMatch[2] ?? '');
      content.push({
        type: 'heading',
        attrs: { blockId: blockId ?? createUuidV7(), level },
        content: parseInline(body),
      });
      i += 1;
      continue;
    }

    // Task list (- [ ] / - [x])
    if (/^- \[[ xX]\] /.test(line)) {
      const items: JSONContent[] = [];
      while (i < lines.length && /^- \[[ xX]\] /.test(lines[i] ?? '')) {
        const cur = lines[i] ?? '';
        const checked = cur[3] === 'x' || cur[3] === 'X';
        const { text: itemText, blockId } = extractBlockIdSuffix(cur.slice(6));
        items.push({
          type: 'taskItem',
          attrs: { blockId: blockId ?? createUuidV7(), checked },
          content: [
            {
              type: 'paragraph',
              attrs: { blockId: createUuidV7() },
              content: parseInline(itemText),
            },
          ],
        });
        i += 1;
      }
      content.push({
        type: 'taskList',
        attrs: { blockId: createUuidV7() },
        content: items,
      });
      continue;
    }

    // Bullet list
    if (line.startsWith('- ')) {
      const items: JSONContent[] = [];
      while (i < lines.length && (lines[i] ?? '').startsWith('- ')) {
        const { text: itemText, blockId } = extractBlockIdSuffix((lines[i] ?? '').slice(2));
        items.push({
          type: 'listItem',
          attrs: { blockId: blockId ?? createUuidV7() },
          content: [
            {
              type: 'paragraph',
              attrs: { blockId: createUuidV7() },
              content: parseInline(itemText),
            },
          ],
        });
        i += 1;
      }
      content.push({
        type: 'bulletList',
        attrs: { blockId: createUuidV7() },
        content: items,
      });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(line)) {
      const firstNumMatch = /^(\d+)\.\s+/.exec(line);
      const start = firstNumMatch ? Number(firstNumMatch[1]) : 1;
      const items: JSONContent[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i] ?? '')) {
        const rawText = (lines[i] ?? '').replace(/^\d+\.\s+/, '');
        const { text: itemText, blockId } = extractBlockIdSuffix(rawText);
        items.push({
          type: 'listItem',
          attrs: { blockId: blockId ?? createUuidV7() },
          content: [
            {
              type: 'paragraph',
              attrs: { blockId: createUuidV7() },
              content: parseInline(itemText),
            },
          ],
        });
        i += 1;
      }
      content.push({
        type: 'orderedList',
        attrs: { blockId: createUuidV7(), ...(start !== 1 ? { start } : {}) },
        content: items,
      });
      continue;
    }

    // Default paragraph
    const { text: paraText, blockId } = extractBlockIdSuffix(line);
    content.push({
      type: 'paragraph',
      attrs: { blockId: blockId ?? createUuidV7() },
      content: parseInline(paraText),
    });
    i += 1;
  }

  return content;
}

/**
 * Parses Canonical Markdown including YAML frontmatter into `{ frontmatter, doc }`.
 */
export function parseMarkdownWithFrontmatter(markdown: string): ParsedMarkdownDocument {
  const { frontmatter, body } = parseYamlFrontmatter(markdown);
  const lines = body.split('\n');
  return {
    frontmatter,
    doc: { type: 'doc', content: parseBlocks(lines) },
  };
}

/**
 * Parses Yesson Canonical Markdown back into a ProseMirror/Tiptap JSON document.
 */
export function markdownToDoc(markdown: string): JSONContent {
  return parseMarkdownWithFrontmatter(markdown).doc;
}

function stripBlockIds(node: JSONContent): unknown {
  const { attrs, content, ...rest } = node;
  let normalizedContent = content;
  if (
    (node.type === 'toggle' || node.type === 'toggleHeading') &&
    (!content || content[0]?.type !== 'toggleSummary')
  ) {
    const summaryText = String(attrs?.['summary'] ?? '');
    normalizedContent = [
      { type: 'toggleSummary', content: summaryText ? parseInline(summaryText) : [] },
      ...(content ?? []),
    ];
  }
  const cleanedAttrs = attrs
    ? Object.fromEntries(
        Object.entries(attrs)
          .filter(([k, v]) => k !== 'blockId' && v !== null && v !== undefined && v !== '')
          .sort(([ka], [kb]) => ka.localeCompare(kb)),
      )
    : undefined;
  return {
    ...rest,
    ...(cleanedAttrs && Object.keys(cleanedAttrs).length > 0 ? { attrs: cleanedAttrs } : {}),
    ...(normalizedContent && normalizedContent.length > 0
      ? { content: normalizedContent.map(stripBlockIds) }
      : {}),
  };
}

export interface RoundTripReport {
  totalBlocks: number;
  exactMatches: number;
  accuracyPercent: number;
  mismatches: number[];
}

/**
 * Compares two ProseMirror/Tiptap JSON documents ignoring ephemeral UUIDs to measure
 * deterministic Markdown round-trip structural & text fidelity.
 */
export function compareDocumentStructure(
  original: JSONContent,
  roundTripped: JSONContent,
): RoundTripReport {
  const origBlocks = original.content ?? [];
  const rtBlocks = roundTripped.content ?? [];
  const totalBlocks = Math.max(origBlocks.length, rtBlocks.length);
  let exactMatches = 0;
  const mismatches: number[] = [];

  for (let i = 0; i < totalBlocks; i += 1) {
    const a = origBlocks[i];
    const b = rtBlocks[i];
    if (a && b && JSON.stringify(stripBlockIds(a)) === JSON.stringify(stripBlockIds(b))) {
      exactMatches += 1;
    } else {
      mismatches.push(i);
    }
  }

  return {
    totalBlocks,
    exactMatches,
    accuracyPercent: totalBlocks === 0 ? 100 : (exactMatches / totalBlocks) * 100,
    mismatches,
  };
}
