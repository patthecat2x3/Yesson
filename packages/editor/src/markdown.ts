import type { JSONContent } from '@tiptap/core';
import { createUuidV7 } from '@yesson/contracts';

function serializeInline(nodes: JSONContent[] | undefined): string {
  if (!nodes || nodes.length === 0) {
    return '';
  }
  return nodes
    .map((node) => {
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
        }
      }
      return out;
    })
    .join('');
}

function parseInline(text: string): JSONContent[] {
  const result: JSONContent[] = [];
  const tokenRe = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let lastIndex = 0;

  for (const match of text.matchAll(tokenRe)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      result.push({ type: 'text', text: text.slice(lastIndex, idx) });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      result.push({
        type: 'text',
        text: token.slice(2, -2),
        marks: [{ type: 'bold' }],
      });
    } else if (token.startsWith('*') && token.endsWith('*')) {
      result.push({
        type: 'text',
        text: token.slice(1, -1),
        marks: [{ type: 'italic' }],
      });
    } else if (token.startsWith('`') && token.endsWith('`')) {
      result.push({
        type: 'text',
        text: token.slice(1, -1),
        marks: [{ type: 'code' }],
      });
    }
    lastIndex = idx + token.length;
  }

  if (lastIndex < text.length) {
    result.push({ type: 'text', text: text.slice(lastIndex) });
  }
  return result;
}

function serializeBlock(node: JSONContent): string {
  switch (node.type) {
    case 'heading': {
      const level = Number(node.attrs?.['level'] ?? 1);
      return `${'#'.repeat(level)} ${serializeInline(node.content)}`;
    }
    case 'paragraph':
      return serializeInline(node.content);
    case 'bulletList':
      return (node.content ?? [])
        .map((li) => `- ${serializeInline(li.content?.[0]?.content)}`)
        .join('\n');
    case 'orderedList':
      return (node.content ?? [])
        .map((li, idx) => `${idx + 1}. ${serializeInline(li.content?.[0]?.content)}`)
        .join('\n');
    case 'codeBlock': {
      const lang = String(node.attrs?.['language'] ?? '');
      const codeText = (node.content ?? []).map((n) => n.text ?? '').join('');
      return `\`\`\`${lang}\n${codeText}\n\`\`\``;
    }
    case 'callout': {
      const icon = String(node.attrs?.['icon'] ?? '💡');
      const color = String(node.attrs?.['color'] ?? 'default');
      const inner = serializeInline(node.content?.[0]?.content);
      return `> [!callout|${icon}|${color}] ${inner}`;
    }
    case 'toggle': {
      const summary = String(node.attrs?.['summary'] ?? 'Toggle');
      const open = node.attrs?.['open'] ? ' open' : '';
      const inner = serializeInline(node.content?.[0]?.content);
      return `<details${open}><summary>${summary}</summary>\n${inner}\n</details>`;
    }
    case 'horizontalRule':
      return '---';
    default:
      return serializeInline(node.content);
  }
}

/**
 * Serializes a Yesson ProseMirror/Tiptap JSON document to Markdown.
 */
export function docToMarkdown(doc: JSONContent): string {
  const blocks = doc.content ?? [];
  return blocks.map(serializeBlock).join('\n\n');
}

/**
 * Parses Yesson Markdown back into a ProseMirror/Tiptap JSON document with fresh UUIDv7s.
 */
export function markdownToDoc(markdown: string): JSONContent {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const content: JSONContent[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.trim() === '') {
      i += 1;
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

    // Toggle block (<details ...><summary>...</summary> ... </details>)
    const toggleMatch = /^<details(\s+open)?><summary>(.*)<\/summary>$/.exec(line);
    if (toggleMatch) {
      const open = Boolean(toggleMatch[1]);
      const summary = toggleMatch[2] ?? 'Toggle';
      const innerLines: string[] = [];
      i += 1;
      while (i < lines.length && (lines[i] ?? '') !== '</details>') {
        innerLines.push(lines[i] ?? '');
        i += 1;
      }
      i += 1; // consume </details>
      const innerText = innerLines.join('\n');
      content.push({
        type: 'toggle',
        attrs: { blockId: createUuidV7(), summary, open },
        content: [
          {
            type: 'paragraph',
            attrs: { blockId: createUuidV7() },
            content: parseInline(innerText),
          },
        ],
      });
      continue;
    }

    // Callout block (> [!callout|icon|color] text)
    const calloutMatch = /^> \[!callout\|([^|]+)\|([^\]]+)\]\s?(.*)$/.exec(line);
    if (calloutMatch) {
      const icon = calloutMatch[1] ?? '💡';
      const color = calloutMatch[2] ?? 'default';
      const body = calloutMatch[3] ?? '';
      content.push({
        type: 'callout',
        attrs: { blockId: createUuidV7(), icon, color },
        content: [
          {
            type: 'paragraph',
            attrs: { blockId: createUuidV7() },
            content: parseInline(body),
          },
        ],
      });
      i += 1;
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

    // Heading
    const headingMatch = /^(#{1,4})\s+(.*)$/.exec(line);
    if (headingMatch) {
      const level = (headingMatch[1] ?? '#').length;
      const body = headingMatch[2] ?? '';
      content.push({
        type: 'heading',
        attrs: { blockId: createUuidV7(), level },
        content: parseInline(body),
      });
      i += 1;
      continue;
    }

    // Bullet list
    if (line.startsWith('- ')) {
      const items: JSONContent[] = [];
      while (i < lines.length && (lines[i] ?? '').startsWith('- ')) {
        const itemText = (lines[i] ?? '').slice(2);
        items.push({
          type: 'listItem',
          attrs: { blockId: createUuidV7() },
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
      const items: JSONContent[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i] ?? '')) {
        const itemText = (lines[i] ?? '').replace(/^\d+\.\s+/, '');
        items.push({
          type: 'listItem',
          attrs: { blockId: createUuidV7() },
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
        attrs: { blockId: createUuidV7() },
        content: items,
      });
      continue;
    }

    // Default paragraph
    content.push({
      type: 'paragraph',
      attrs: { blockId: createUuidV7() },
      content: parseInline(line),
    });
    i += 1;
  }

  return { type: 'doc', content };
}

function stripBlockIds(node: JSONContent): unknown {
  const { attrs, content, ...rest } = node;
  const cleanedAttrs = attrs
    ? Object.fromEntries(Object.entries(attrs).filter(([k, v]) => k !== 'blockId' && v !== null))
    : undefined;
  return {
    ...rest,
    ...(cleanedAttrs && Object.keys(cleanedAttrs).length > 0 ? { attrs: cleanedAttrs } : {}),
    ...(content && content.length > 0 ? { content: content.map(stripBlockIds) } : {}),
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
