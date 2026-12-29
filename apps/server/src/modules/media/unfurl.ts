import {
  type OEmbedMetadata,
  OEmbedMetadataSchema,
  type UnfurlResponse,
  UnfurlResponseSchema,
} from '@yesson/contracts';
import {
  type DnsResolver,
  type FetchLike,
  safeFetchExternalUrl,
  validateExternalUrl,
} from './ssrf.js';
import type { OutboundEgressPolicy } from '../security/http-hardening.js';

export interface UnfurlOptions {
  resolveDns?: DnsResolver;
  egressPolicy?: OutboundEgressPolicy;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

const MAX_HTML_PREVIEW_BYTES = 512 * 1024;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .trim();
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  for (const match of tag.matchAll(attrRe)) {
    const key = (match[1] ?? '').toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    if (key) {
      attrs[key] = decodeHtmlEntities(val);
    }
  }
  return attrs;
}

function resolveMaybeRelativeUrl(
  candidate: string | null | undefined,
  baseUrl: string,
): string | null {
  if (!candidate) {
    return null;
  }
  try {
    const resolved = new URL(candidate, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

export function detectBuiltinOEmbed(urlString: string): OEmbedMetadata | null {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

  // YouTube
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
    let videoId: string | null = null;
    if (host === 'youtu.be') {
      videoId = parsed.pathname.split('/').filter(Boolean)[0] ?? null;
    } else if (parsed.pathname === '/watch') {
      videoId = parsed.searchParams.get('v');
    } else if (parsed.pathname.startsWith('/shorts/') || parsed.pathname.startsWith('/embed/')) {
      videoId = parsed.pathname.split('/').filter(Boolean)[1] ?? null;
    }
    if (videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
      const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}`;
      return {
        type: 'video',
        version: '1.0',
        provider_name: 'YouTube',
        provider_url: 'https://www.youtube.com',
        embed_url: embedUrl,
        thumbnail_url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        width: 560,
        height: 315,
      };
    }
  }

  // Figma
  if (host === 'figma.com' && /^\/(file|design|proto|board|slides)\//.test(parsed.pathname)) {
    return {
      type: 'rich',
      version: '1.0',
      provider_name: 'Figma',
      provider_url: 'https://www.figma.com',
      embed_url: `https://www.figma.com/embed?embed_host=yesson&url=${encodeURIComponent(urlString)}`,
      width: 800,
      height: 450,
    };
  }

  // Miro
  if (host === 'miro.com' && parsed.pathname.startsWith('/app/board/')) {
    const boardId = parsed.pathname.split('/').filter(Boolean)[2];
    if (boardId) {
      return {
        type: 'rich',
        version: '1.0',
        provider_name: 'Miro',
        provider_url: 'https://miro.com',
        embed_url: `https://miro.com/app/live-embed/${encodeURIComponent(boardId)}/`,
        width: 800,
        height: 450,
      };
    }
  }

  // Loom
  if (host === 'loom.com' && parsed.pathname.startsWith('/share/')) {
    const shareId = parsed.pathname.split('/').filter(Boolean)[1];
    if (shareId) {
      return {
        type: 'video',
        version: '1.0',
        provider_name: 'Loom',
        provider_url: 'https://www.loom.com',
        embed_url: `https://www.loom.com/embed/${encodeURIComponent(shareId)}`,
        width: 640,
        height: 360,
      };
    }
  }

  // CodePen
  if (host === 'codepen.io') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length >= 3 && (parts[1] === 'pen' || parts[1] === 'details')) {
      return {
        type: 'rich',
        version: '1.0',
        provider_name: 'CodePen',
        provider_url: 'https://codepen.io',
        embed_url: `https://codepen.io/${encodeURIComponent(parts[0]!)}/embed/${encodeURIComponent(parts[2]!)}?default-tab=result`,
        width: 800,
        height: 400,
      };
    }
  }

  // Google Drive
  if (host === 'drive.google.com') {
    const match = /^\/file\/d\/([^/]+)/.exec(parsed.pathname);
    if (match?.[1]) {
      return {
        type: 'rich',
        version: '1.0',
        provider_name: 'Google Drive',
        provider_url: 'https://drive.google.com',
        embed_url: `https://drive.google.com/file/d/${encodeURIComponent(match[1])}/preview`,
        width: 800,
        height: 480,
      };
    }
  }

  // Google Docs / Sheets / Slides
  if (host === 'docs.google.com') {
    const match = /^\/(document|spreadsheets|presentation)\/d\/([^/]+)/.exec(parsed.pathname);
    if (match?.[1] && match[2]) {
      return {
        type: 'rich',
        version: '1.0',
        provider_name: 'Google Docs',
        provider_url: 'https://docs.google.com',
        embed_url: `https://docs.google.com/${match[1]}/d/${encodeURIComponent(match[2])}/preview`,
        width: 800,
        height: 520,
      };
    }
  }

  // GitHub Gist
  if (host === 'gist.github.com') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      return {
        type: 'rich',
        version: '1.0',
        provider_name: 'GitHub Gist',
        provider_url: 'https://gist.github.com',
        embed_url: `https://gist.github.com/${encodeURIComponent(parts[0]!)}/${encodeURIComponent(parts[1]!)}.pibb`,
        width: 800,
        height: 420,
      };
    }
  }

  return null;
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      const remaining = maxBytes - total;
      if (remaining <= 0) {
        await reader.cancel();
        break;
      }
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        await reader.cancel();
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

/**
 * Fetches OpenGraph, standard HTML metadata, and oEmbed definitions for a URL
 * using the SSRF-hardened fetcher.
 */
export async function unfurlUrl(
  rawUrl: string,
  options: UnfurlOptions = {},
): Promise<UnfurlResponse> {
  // Always run SSRF + unified egress policy check before any network activity
  await validateExternalUrl(rawUrl, {
    ...(options.resolveDns ? { resolveDns: options.resolveDns } : {}),
    ...(options.egressPolicy ? { egressPolicy: options.egressPolicy } : {}),
  });

  const { response, finalUrl } = await safeFetchExternalUrl(rawUrl, {
    ...(options.resolveDns ? { resolveDns: options.resolveDns } : {}),
    ...(options.egressPolicy ? { egressPolicy: options.egressPolicy } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  });

  const contentType = response.headers.get('content-type');
  const parsedFinal = new URL(finalUrl);
  const builtinOEmbed = detectBuiltinOEmbed(finalUrl);

  let title: string | null = null;
  let description: string | null = null;
  let siteName: string | null = null;
  let imageUrl: string | null = null;
  let faviconUrl: string | null = resolveMaybeRelativeUrl('/favicon.ico', finalUrl);
  let oembedEndpointUrl: string | null = null;

  if (contentType && /text\/html|application\/xhtml\+xml/i.test(contentType)) {
    const html = await readBoundedText(response, MAX_HTML_PREVIEW_BYTES);

    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    if (titleMatch?.[1]) {
      title = decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' '));
    }

    const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];
    for (const tag of metaTags) {
      const attrs = parseAttributes(tag);
      const prop = (attrs['property'] ?? attrs['name'] ?? '').toLowerCase();
      const content = attrs['content'];
      if (!prop || !content) {
        continue;
      }

      if (prop === 'og:title') {
        title = content;
      } else if (prop === 'twitter:title' && !title) {
        title = content;
      } else if (prop === 'og:description') {
        description = content;
      } else if ((prop === 'twitter:description' || prop === 'description') && !description) {
        description = content;
      } else if (prop === 'og:site_name') {
        siteName = content;
      } else if (prop === 'og:image') {
        imageUrl = resolveMaybeRelativeUrl(content, finalUrl);
      } else if (prop === 'twitter:image' && !imageUrl) {
        imageUrl = resolveMaybeRelativeUrl(content, finalUrl);
      }
    }

    const linkTags = html.match(/<link\b[^>]*>/gi) ?? [];
    for (const tag of linkTags) {
      const attrs = parseAttributes(tag);
      const rel = (attrs['rel'] ?? '').toLowerCase();
      const type = (attrs['type'] ?? '').toLowerCase();
      const href = attrs['href'];
      if (!href) {
        continue;
      }

      if (rel.includes('icon') && !rel.includes('mask-icon')) {
        const resolvedIcon = resolveMaybeRelativeUrl(href, finalUrl);
        if (resolvedIcon) {
          faviconUrl = resolvedIcon;
        }
      } else if (rel === 'alternate' && type === 'application/json+oembed' && !oembedEndpointUrl) {
        oembedEndpointUrl = resolveMaybeRelativeUrl(href, finalUrl);
      }
    }
  }

  let oembed: OEmbedMetadata | null = builtinOEmbed;
  if (oembedEndpointUrl) {
    try {
      const { response: oembedRes } = await safeFetchExternalUrl(oembedEndpointUrl, {
        ...(options.resolveDns ? { resolveDns: options.resolveDns } : {}),
        ...(options.egressPolicy ? { egressPolicy: options.egressPolicy } : {}),
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        timeoutMs: Math.min(options.timeoutMs ?? 5000, 3000),
        headers: { Accept: 'application/json' },
      });
      if (oembedRes.ok) {
        // Bound oEmbed JSON response size (BUG-034) — never buffer unbounded bodies
        const MAX_OEMBED_BYTES = 256 * 1024;
        const contentLenHeader = oembedRes.headers.get('content-length');
        if (contentLenHeader && Number(contentLenHeader) > MAX_OEMBED_BYTES) {
          throw new Error('oEmbed response exceeds maximum allowed size');
        }
        const rawOembed = await readBoundedText(oembedRes, MAX_OEMBED_BYTES + 1);
        if (Buffer.byteLength(rawOembed, 'utf8') > MAX_OEMBED_BYTES) {
          throw new Error('oEmbed response exceeds maximum allowed size');
        }
        const json = JSON.parse(rawOembed) as Record<string, unknown>;
        const sanitizeOembedHttpUrl = (val: unknown): string | null => {
          if (typeof val !== 'string' || !val.trim()) return null;
          return resolveMaybeRelativeUrl(val, oembedEndpointUrl);
        };
        const parsedOEmbed = OEmbedMetadataSchema.safeParse({
          type: typeof json['type'] === 'string' ? json['type'] : 'rich',
          version: typeof json['version'] === 'string' ? json['version'] : '1.0',
          title: typeof json['title'] === 'string' ? json['title'] : null,
          author_name: typeof json['author_name'] === 'string' ? json['author_name'] : null,
          author_url: sanitizeOembedHttpUrl(json['author_url']),
          provider_name: typeof json['provider_name'] === 'string' ? json['provider_name'] : null,
          provider_url: sanitizeOembedHttpUrl(json['provider_url']),
          thumbnail_url: sanitizeOembedHttpUrl(json['thumbnail_url']),
          width:
            typeof json['width'] === 'number' && json['width'] > 0
              ? Math.round(json['width'])
              : null,
          height:
            typeof json['height'] === 'number' && json['height'] > 0
              ? Math.round(json['height'])
              : null,
          embed_url: builtinOEmbed?.embed_url ?? null,
          html: typeof json['html'] === 'string' ? json['html'] : null,
        });
        if (parsedOEmbed.success) {
          oembed = parsedOEmbed.data;
        }
      }
    } catch {
      // Ignore oEmbed discovery failure and fall back to OpenGraph / builtin oEmbed
    }
  }

  return UnfurlResponseSchema.parse({
    url: rawUrl,
    final_url: finalUrl,
    title: title ?? oembed?.title ?? parsedFinal.hostname,
    description,
    site_name: siteName ?? oembed?.provider_name ?? parsedFinal.hostname,
    favicon_url: faviconUrl,
    image_url: imageUrl ?? oembed?.thumbnail_url ?? null,
    content_type: contentType,
    oembed,
  });
}
