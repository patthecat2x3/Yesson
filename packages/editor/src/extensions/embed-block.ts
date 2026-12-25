import { mergeAttributes, Node } from '@tiptap/core';
import { createUuidV7 } from '@yesson/contracts';
import { createAtomDeleteShortcuts, createMediaBlockNodeView } from './image-block.js';

export const EMBED_PROVIDERS = [
  'youtube',
  'figma',
  'miro',
  'google_docs',
  'google_drive',
  'google_maps',
  'github_gist',
  'loom',
  'codepen',
  'generic',
] as const;

export type EmbedProvider = (typeof EMBED_PROVIDERS)[number];

export interface ResolvedEmbed {
  provider: EmbedProvider;
  embedUrl: string;
  title: string;
  aspectRatio: string;
  height: number;
}

export interface EmbedBlockAttributes {
  url: string;
  embedUrl: string;
  provider: EmbedProvider;
  title: string;
  height: number;
  aspectRatio: string;
  caption: string;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    embedBlock: {
      insertEmbedBlock: (attrs?: Partial<EmbedBlockAttributes>) => ReturnType;
      updateEmbedBlock: (pos: number, attrs: Partial<EmbedBlockAttributes>) => ReturnType;
    };
  }
}

export const EMBED_IFRAME_SANDBOX =
  'allow-scripts allow-same-origin allow-popups allow-forms allow-presentation';

/**
 * Resolves a user-supplied URL into a safe, sandboxed iframe embed definition
 * for YouTube, Figma, Miro, Google Docs/Drive/Maps, GitHub Gist, Loom, CodePen,
 * or generic http(s) iframe URLs. Rejects non-http(s) schemes (`javascript:`, `data:`).
 */
export function resolveEmbedProvider(rawUrl: string): ResolvedEmbed | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

  // YouTube
  if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtu.be' ||
    host === 'youtube-nocookie.com'
  ) {
    let videoId: string | null = null;
    if (host === 'youtu.be') {
      videoId = parsed.pathname.split('/').filter(Boolean)[0] ?? null;
    } else if (parsed.pathname === '/watch') {
      videoId = parsed.searchParams.get('v');
    } else if (parsed.pathname.startsWith('/shorts/') || parsed.pathname.startsWith('/embed/')) {
      videoId = parsed.pathname.split('/').filter(Boolean)[1] ?? null;
    }
    if (videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
      return {
        provider: 'youtube',
        embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
        title: 'YouTube Video',
        aspectRatio: '16 / 9',
        height: 400,
      };
    }
  }

  // Figma
  if (host === 'figma.com' && /^\/(file|design|proto|board|slides)\//.test(parsed.pathname)) {
    return {
      provider: 'figma',
      embedUrl: `https://www.figma.com/embed?embed_host=yesson&url=${encodeURIComponent(parsed.toString())}`,
      title: 'Figma Design',
      aspectRatio: '16 / 10',
      height: 480,
    };
  }

  // Miro
  if (host === 'miro.com' && parsed.pathname.startsWith('/app/')) {
    if (parsed.pathname.startsWith('/app/live-embed/')) {
      return {
        provider: 'miro',
        embedUrl: parsed.toString(),
        title: 'Miro Board',
        aspectRatio: '16 / 10',
        height: 480,
      };
    }
    const parts = parsed.pathname.split('/').filter(Boolean);
    const boardId = parts[1] === 'board' ? parts[2] : undefined;
    if (boardId) {
      return {
        provider: 'miro',
        embedUrl: `https://miro.com/app/live-embed/${encodeURIComponent(boardId)}/`,
        title: 'Miro Board',
        aspectRatio: '16 / 10',
        height: 480,
      };
    }
  }

  // Google Docs / Sheets / Slides
  if (host === 'docs.google.com') {
    const match = /^\/(document|spreadsheets|presentation)\/d\/([^/]+)/.exec(parsed.pathname);
    if (match?.[1] && match[2]) {
      return {
        provider: 'google_docs',
        embedUrl: `https://docs.google.com/${match[1]}/d/${encodeURIComponent(match[2])}/preview`,
        title: 'Google Docs',
        aspectRatio: '4 / 3',
        height: 520,
      };
    }
  }

  // Google Drive
  if (host === 'drive.google.com') {
    const match = /^\/file\/d\/([^/]+)/.exec(parsed.pathname);
    if (match?.[1]) {
      return {
        provider: 'google_drive',
        embedUrl: `https://drive.google.com/file/d/${encodeURIComponent(match[1])}/preview`,
        title: 'Google Drive',
        aspectRatio: '16 / 10',
        height: 480,
      };
    }
  }

  // Google Maps
  if (
    (host === 'google.com' || host.startsWith('google.')) &&
    parsed.pathname.startsWith('/maps')
  ) {
    const query =
      parsed.searchParams.get('q') ?? /^\/maps\/place\/([^/]+)/.exec(parsed.pathname)?.[1] ?? '';
    const embedUrl = parsed.pathname.startsWith('/maps/embed')
      ? parsed.toString()
      : query
        ? `https://maps.google.com/maps?q=${encodeURIComponent(decodeURIComponent(query))}&output=embed`
        : `${parsed.origin}${parsed.pathname}?output=embed`;
    return {
      provider: 'google_maps',
      embedUrl,
      title: 'Google Maps',
      aspectRatio: '16 / 9',
      height: 420,
    };
  }

  // GitHub Gist
  if (host === 'gist.github.com') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      return {
        provider: 'github_gist',
        embedUrl: `https://gist.github.com/${encodeURIComponent(parts[0]!)}/${encodeURIComponent(parts[1]!.replace(/\.pibb$/, ''))}.pibb`,
        title: 'GitHub Gist',
        aspectRatio: '16 / 10',
        height: 420,
      };
    }
  }

  // Loom
  if (
    host === 'loom.com' &&
    (parsed.pathname.startsWith('/share/') || parsed.pathname.startsWith('/embed/'))
  ) {
    const shareId = parsed.pathname.split('/').filter(Boolean)[1];
    if (shareId) {
      return {
        provider: 'loom',
        embedUrl: `https://www.loom.com/embed/${encodeURIComponent(shareId)}`,
        title: 'Loom Video',
        aspectRatio: '16 / 9',
        height: 400,
      };
    }
  }

  // CodePen
  if (host === 'codepen.io') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (
      parts.length >= 3 &&
      (parts[1] === 'pen' || parts[1] === 'embed' || parts[1] === 'details')
    ) {
      return {
        provider: 'codepen',
        embedUrl: `https://codepen.io/${encodeURIComponent(parts[0]!)}/embed/${encodeURIComponent(parts[2]!)}?default-tab=result`,
        title: 'CodePen',
        aspectRatio: '16 / 10',
        height: 420,
      };
    }
  }

  // Generic safe http(s) iframe
  return {
    provider: 'generic',
    embedUrl: parsed.toString(),
    title: parsed.hostname,
    aspectRatio: '16 / 9',
    height: 420,
  };
}

/**
 * Web Embed Block (`div[data-type="embed-block"]`, SDD-01 §2.3):
 * Responsive sandboxed iframe embeds for YouTube, Figma, Miro, Google Docs/Drive/Maps,
 * GitHub Gist, Loom, CodePen, and generic http(s) URLs.
 */
export const EmbedBlockNode = Node.create({
  name: 'embedBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      url: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-url') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-url': String(attrs['url'] ?? ''),
        }),
      },
      embedUrl: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-embed-url') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-embed-url': String(attrs['embedUrl'] ?? ''),
        }),
      },
      provider: {
        default: 'generic',
        parseHTML: (el) => {
          const val = el.getAttribute('data-provider') as EmbedProvider | null;
          return val && (EMBED_PROVIDERS as readonly string[]).includes(val) ? val : 'generic';
        },
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-provider': String(attrs['provider'] ?? 'generic'),
        }),
      },
      title: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-title') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-title': String(attrs['title'] ?? ''),
        }),
      },
      height: {
        default: 420,
        parseHTML: (el) => {
          const raw = Number(el.getAttribute('data-height'));
          return Number.isFinite(raw) && raw >= 200 && raw <= 1200 ? Math.round(raw) : 420;
        },
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-height': String(attrs['height'] ?? 420),
        }),
      },
      aspectRatio: {
        default: '16 / 9',
        parseHTML: (el) => el.getAttribute('data-aspect-ratio') ?? '16 / 9',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-aspect-ratio': String(attrs['aspectRatio'] ?? '16 / 9'),
        }),
      },
      caption: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-caption') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-caption': String(attrs['caption'] ?? ''),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="embed-block"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const rawUrl = String(node.attrs['url'] ?? '');
    const rawEmbedUrl = String(node.attrs['embedUrl'] ?? '');
    const resolved = resolveEmbedProvider(rawEmbedUrl || rawUrl);
    const embedUrl = resolved?.embedUrl ?? '';
    const title = String(node.attrs['title'] ?? '') || resolved?.title || 'Embedded content';
    const height = Number(node.attrs['height'] ?? resolved?.height ?? 420);
    const provider = String(node.attrs['provider'] ?? resolved?.provider ?? 'generic');
    const caption = String(node.attrs['caption'] ?? '');

    const children: unknown[] = [];
    if (embedUrl) {
      children.push([
        'div',
        { class: 'yesson-embed-frame-wrapper', style: `height: ${height}px;` },
        [
          'iframe',
          {
            src: embedUrl,
            title,
            sandbox: EMBED_IFRAME_SANDBOX,
            referrerpolicy: 'no-referrer',
            loading: 'lazy',
            allowfullscreen: 'true',
            class: 'yesson-embed-iframe',
          },
        ],
      ]);
    } else {
      children.push([
        'div',
        { class: 'yesson-media-placeholder' },
        '🌐 Embed a link (YouTube, Figma, Miro, Google Docs, Loom, CodePen, Gist...)',
      ]);
    }

    if (caption) {
      children.push(['div', { class: 'yesson-media-caption' }, caption]);
    }

    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'embed-block',
        'data-provider': provider,
        class: 'yesson-embed-block',
      }),
      ...children,
    ];
  },

  addNodeView() {
    return createMediaBlockNodeView('embedBlock', 'div');
  },

  addKeyboardShortcuts: createAtomDeleteShortcuts('embedBlock'),

  addCommands() {
    return {
      insertEmbedBlock:
        (attrs = {}) =>
        ({ commands }) => {
          const resolved = attrs.url ? resolveEmbedProvider(attrs.url) : null;
          return commands.insertContent({
            type: this.name,
            attrs: {
              blockId: createUuidV7(),
              url: attrs.url ?? '',
              embedUrl: attrs.embedUrl ?? resolved?.embedUrl ?? '',
              provider: attrs.provider ?? resolved?.provider ?? 'generic',
              title: attrs.title ?? resolved?.title ?? '',
              height: Math.min(
                1200,
                Math.max(200, Math.round(attrs.height ?? resolved?.height ?? 420)),
              ),
              aspectRatio: attrs.aspectRatio ?? resolved?.aspectRatio ?? '16 / 9',
              caption: attrs.caption ?? '',
            },
          });
        },

      updateEmbedBlock:
        (pos, attrs) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          const resolved = attrs.url !== undefined ? resolveEmbedProvider(attrs.url) : null;
          const nextAttrs = {
            ...node.attrs,
            ...attrs,
            ...(resolved && attrs.embedUrl === undefined ? { embedUrl: resolved.embedUrl } : {}),
            ...(resolved && attrs.provider === undefined ? { provider: resolved.provider } : {}),
            ...(resolved && attrs.title === undefined ? { title: resolved.title } : {}),
            ...(attrs.height !== undefined
              ? { height: Math.min(1200, Math.max(200, Math.round(attrs.height))) }
              : {}),
          };
          if (dispatch) {
            dispatch(state.tr.setNodeMarkup(pos, undefined, nextAttrs));
          }
          return true;
        },
    };
  },
});
