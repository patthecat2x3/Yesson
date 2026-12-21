import {
  NOTION_COLORS,
  type NotionAnnotations,
  type NotionColor,
  type NotionRichText,
  type NotionRichTextInput,
} from '@yesson/contracts';
import * as Y from 'yjs';
import { NotionApiError } from '../errors.js';

const COLOR_SET = new Set<string>(NOTION_COLORS);

export function defaultAnnotations(): NotionAnnotations {
  return {
    bold: false,
    italic: false,
    strikethrough: false,
    underline: false,
    code: false,
    color: 'default',
  };
}

export function normalizeColor(raw: unknown): NotionColor {
  if (typeof raw === 'string' && COLOR_SET.has(raw)) {
    return raw as NotionColor;
  }
  return 'default';
}

export function plainTextToRichText(text: string): NotionRichText[] {
  if (!text) return [];
  return [
    {
      type: 'text',
      text: { content: text, link: null },
      annotations: defaultAnnotations(),
      plain_text: text,
      href: null,
    },
  ];
}

export function extractPlainTextFromRichText(
  richText: readonly (NotionRichText | NotionRichTextInput)[] | undefined,
): string {
  if (!Array.isArray(richText)) return '';
  return richText
    .map((seg) => {
      if (typeof seg.plain_text === 'string' && seg.plain_text.length > 0) return seg.plain_text;
      if (seg.text?.content !== undefined) return seg.text.content;
      if (seg.equation?.expression !== undefined) return seg.equation.expression;
      if (seg.mention) {
        if (seg.mention.type === 'date') return seg.mention.date.start;
        if (seg.mention.type === 'link_preview') return seg.mention.link_preview.url;
      }
      return '';
    })
    .join('');
}

export function normalizeRichTextInputs(raw: unknown): NotionRichText[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new NotionApiError(400, 'validation_error', 'rich_text must be an array');
  }
  if (raw.length > 100) {
    throw new NotionApiError(
      400,
      'validation_error',
      `rich_text array length (${raw.length}) exceeds maximum of 100 segments`,
    );
  }

  const out: NotionRichText[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      throw new NotionApiError(400, 'validation_error', 'Each rich_text item must be an object');
    }
    const seg = item as Record<string, unknown>;
    const rawAnn = (seg['annotations'] ?? {}) as Record<string, unknown>;
    const annotations: NotionAnnotations = {
      bold: Boolean(rawAnn['bold']),
      italic: Boolean(rawAnn['italic']),
      strikethrough: Boolean(rawAnn['strikethrough']),
      underline: Boolean(rawAnn['underline']),
      code: Boolean(rawAnn['code']),
      color: normalizeColor(rawAnn['color']),
    };

    const segType =
      typeof seg['type'] === 'string'
        ? seg['type']
        : seg['equation']
          ? 'equation'
          : seg['mention']
            ? 'mention'
            : 'text';

    if (segType === 'equation') {
      const eq = (seg['equation'] ?? {}) as Record<string, unknown>;
      const expression = typeof eq['expression'] === 'string' ? eq['expression'] : '';
      if (expression.length > 1000) {
        throw new NotionApiError(
          400,
          'validation_error',
          'equation.expression exceeds maximum length of 1000 characters',
        );
      }
      out.push({
        type: 'equation',
        equation: { expression },
        annotations,
        plain_text: expression,
        href: null,
      });
      continue;
    }

    if (segType === 'mention') {
      const mention = (seg['mention'] ?? {}) as Record<string, unknown>;
      if (mention['type'] === 'agent') {
        throw new NotionApiError(
          400,
          'validation_error',
          'AI agent mentions are not supported (R1)',
        );
      }
      const plain = typeof seg['plain_text'] === 'string' ? seg['plain_text'] : '';
      const href = typeof seg['href'] === 'string' ? seg['href'] : null;
      out.push({
        type: 'mention',
        mention: mention as NotionRichText['mention'],
        annotations,
        plain_text: plain,
        href,
      });
      continue;
    }

    const textObj = (seg['text'] ?? {}) as Record<string, unknown>;
    const content =
      typeof textObj['content'] === 'string'
        ? textObj['content']
        : typeof seg['plain_text'] === 'string'
          ? seg['plain_text']
          : '';
    if (content.length > 2000) {
      throw new NotionApiError(
        400,
        'validation_error',
        'text.content exceeds maximum length of 2000 characters',
      );
    }
    const rawLink = textObj['link'] as { url?: unknown } | null | undefined;
    const linkUrl =
      rawLink && typeof rawLink === 'object' && typeof rawLink.url === 'string'
        ? rawLink.url
        : typeof seg['href'] === 'string'
          ? seg['href']
          : null;
    if (linkUrl && linkUrl.length > 2000) {
      throw new NotionApiError(
        400,
        'validation_error',
        'text.link.url exceeds maximum length of 2000 characters',
      );
    }

    out.push({
      type: 'text',
      text: {
        content,
        link: linkUrl ? { url: linkUrl } : null,
      },
      annotations,
      plain_text: content,
      href: linkUrl,
    });
  }

  return out;
}

/**
 * Converts a Yjs `Y.XmlElement`'s inline children (`Y.XmlText`, `mention`, `inlineEquation`)
 * into a Notion-compatible `NotionRichText[]` array.
 */
export function extractRichTextFromYjsElement(el: Y.XmlElement): NotionRichText[] {
  const result: NotionRichText[] = [];

  for (let i = 0; i < el.length; i += 1) {
    const child = el.get(i);
    if (child instanceof Y.XmlText) {
      const delta = child.toDelta() as Array<{
        insert?: unknown;
        attributes?: Record<string, unknown>;
      }>;
      for (const op of delta) {
        if (typeof op.insert !== 'string' || op.insert.length === 0) continue;
        const attrs = op.attributes ?? {};
        const annotations = defaultAnnotations();
        if (attrs['bold']) annotations.bold = true;
        if (attrs['italic']) annotations.italic = true;
        if (attrs['strike'] || attrs['strikethrough']) annotations.strikethrough = true;
        if (attrs['underline']) annotations.underline = true;
        if (attrs['code']) annotations.code = true;

        const highlight = attrs['highlight'] as { color?: unknown } | undefined;
        const textStyle = attrs['textStyle'] as { color?: unknown } | undefined;
        if (highlight?.color) {
          annotations.color = normalizeColor(highlight.color);
        } else if (textStyle?.color) {
          annotations.color = normalizeColor(textStyle.color);
        }

        const linkAttr = attrs['link'] as { href?: unknown } | undefined;
        const href = typeof linkAttr?.href === 'string' ? linkAttr.href : null;

        result.push({
          type: 'text',
          text: {
            content: op.insert,
            link: href ? { url: href } : null,
          },
          annotations,
          plain_text: op.insert,
          href,
        });
      }
    } else if (child instanceof Y.XmlElement) {
      if (child.nodeName === 'inlineEquation') {
        const expr = String(child.getAttribute('expression') ?? '');
        result.push({
          type: 'equation',
          equation: { expression: expr },
          annotations: defaultAnnotations(),
          plain_text: expr,
          href: null,
        });
      } else if (child.nodeName === 'mention') {
        const kind = String(child.getAttribute('kind') ?? 'page');
        const targetId = String(child.getAttribute('targetId') ?? '');
        const label = String(child.getAttribute('label') ?? targetId);
        if (kind === 'person' || kind === 'user') {
          result.push({
            type: 'mention',
            mention: { type: 'user', user: { object: 'user', id: targetId } },
            annotations: defaultAnnotations(),
            plain_text: label,
            href: null,
          });
        } else if (kind === 'date') {
          result.push({
            type: 'mention',
            mention: { type: 'date', date: { start: targetId, end: null, time_zone: null } },
            annotations: defaultAnnotations(),
            plain_text: label,
            href: null,
          });
        } else {
          result.push({
            type: 'mention',
            mention: { type: 'page', page: { id: targetId } },
            annotations: defaultAnnotations(),
            plain_text: label,
            href: null,
          });
        }
      }
    }
  }

  return result;
}

/**
 * Replaces or appends Notion rich-text items inside a Yjs `Y.XmlElement`.
 */
export function writeRichTextToYjsElement(
  el: Y.XmlElement,
  richText: readonly NotionRichText[],
): void {
  let activeText: Y.XmlText | null = null;
  const ensureText = (): Y.XmlText => {
    if (!activeText) {
      activeText = new Y.XmlText();
      el.insert(el.length, [activeText]);
    }
    return activeText;
  };
  const closeText = (): void => {
    activeText = null;
  };

  for (const seg of richText) {
    if (seg.type === 'equation' && seg.equation) {
      closeText();
      const eqEl = new Y.XmlElement('inlineEquation');
      el.insert(el.length, [eqEl]);
      eqEl.setAttribute('expression', seg.equation.expression);
      continue;
    }

    if (seg.type === 'mention' && seg.mention) {
      closeText();
      const m = seg.mention;
      const mentionEl = new Y.XmlElement('mention');
      el.insert(el.length, [mentionEl]);
      mentionEl.setAttribute('trigger', '@');
      mentionEl.setAttribute('label', seg.plain_text || '');
      if (m.type === 'page') {
        mentionEl.setAttribute('kind', 'page');
        mentionEl.setAttribute('targetId', m.page.id);
      } else if (m.type === 'database') {
        mentionEl.setAttribute('kind', 'page');
        mentionEl.setAttribute('targetId', m.database.id);
      } else if (m.type === 'date') {
        mentionEl.setAttribute('kind', 'date');
        mentionEl.setAttribute('targetId', m.date.start);
      } else if (m.type === 'user') {
        mentionEl.setAttribute('kind', 'person');
        mentionEl.setAttribute('targetId', String((m.user as { id?: unknown }).id ?? ''));
      }
      continue;
    }

    const content = seg.text?.content ?? seg.plain_text ?? '';
    if (!content) continue;
    const attrs: Record<string, unknown> = {};
    const ann = seg.annotations;
    if (ann?.bold) attrs['bold'] = {};
    if (ann?.italic) attrs['italic'] = {};
    if (ann?.strikethrough) attrs['strike'] = {};
    if (ann?.underline) attrs['underline'] = {};
    if (ann?.code) attrs['code'] = {};
    if (ann?.color && ann.color !== 'default') {
      if (ann.color.endsWith('_background')) {
        attrs['highlight'] = { color: ann.color };
      } else {
        attrs['textStyle'] = { color: ann.color };
      }
    }
    const href = seg.text?.link?.url ?? seg.href;
    if (href) {
      attrs['link'] = { href };
    }
    const textNode = ensureText();
    textNode.insert(textNode.length, content, attrs);
  }
}
