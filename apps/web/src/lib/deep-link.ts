export type YessonDeepLinkTarget =
  | {
      kind: 'page';
      pageId: string;
      blockId: string | null;
      openInNewTab: boolean;
    }
  | {
      kind: 'block';
      blockId: string;
      pageId: string | null;
      openInNewTab: boolean;
    }
  | {
      kind: 'database';
      collectionId: string;
      openInNewTab: boolean;
    }
  | {
      kind: 'view';
      view: 'home' | 'inbox' | 'graph';
      openInNewTab: boolean;
    }
  | {
      kind: 'search';
      query: string;
    }
  | {
      kind: 'quick-capture';
      title: string;
      body: string;
    };

function extractBlockIdFromHash(hash: string): string | null {
  const clean = hash.replace(/^#/, '').trim();
  if (!clean) return null;
  if (clean.startsWith('block-')) {
    const id = clean.slice('block-'.length).trim();
    return id.length > 0 ? id : null;
  }
  return clean;
}

/**
 * Parses `yesson://` desktop deep-link URIs:
 * - `yesson://page/<pageId>[#block-<blockId>][?block=<blockId>&tab=new]`
 * - `yesson://block/<blockId>[?page=<pageId>&tab=new]`
 * - `yesson://database/<collectionId>[?tab=new]`
 * - `yesson://home` | `yesson://inbox` | `yesson://graph`
 * - `yesson://search[?q=<query>]`
 * - `yesson://quick-capture[?title=<title>&body=<body>]`
 */
export function parseYessonDeepLink(rawUrl: string): YessonDeepLinkTarget | null {
  const trimmed = rawUrl.trim();
  if (!/^yesson:\/\//i.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const pathSegments = parsed.pathname
    .split('/')
    .map((s) => decodeURIComponent(s.trim()))
    .filter((s) => s.length > 0);
  const openInNewTab =
    parsed.searchParams.get('tab') === 'new' || parsed.searchParams.get('newTab') === '1';

  // Support both `yesson://page/<id>` (host = "page", path = ["<id>"])
  // and `yesson:///page/<id>` (host = "", path = ["page", "<id>"])
  const route = host || (pathSegments[0]?.toLowerCase() ?? '');
  const rest = host ? pathSegments : pathSegments.slice(1);

  switch (route) {
    case 'page':
    case 'pages': {
      const pageId = rest[0] ?? parsed.searchParams.get('p') ?? parsed.searchParams.get('id');
      if (!pageId) return null;
      const blockId =
        parsed.searchParams.get('block')?.trim() ||
        extractBlockIdFromHash(parsed.hash) ||
        null;
      return { kind: 'page', pageId, blockId, openInNewTab };
    }
    case 'block':
    case 'blocks': {
      const blockId = rest[0] ?? parsed.searchParams.get('id');
      if (!blockId) return null;
      const pageId = parsed.searchParams.get('page')?.trim() || parsed.searchParams.get('p')?.trim() || null;
      return { kind: 'block', blockId, pageId, openInNewTab };
    }
    case 'database':
    case 'databases':
    case 'db': {
      const collectionId = rest[0] ?? parsed.searchParams.get('id');
      if (!collectionId) return null;
      return { kind: 'database', collectionId, openInNewTab };
    }
    case 'home':
    case 'inbox':
    case 'graph':
      return { kind: 'view', view: route, openInNewTab };
    case 'search':
      return { kind: 'search', query: parsed.searchParams.get('q') ?? '' };
    case 'quick-capture':
    case 'capture':
      return {
        kind: 'quick-capture',
        title: parsed.searchParams.get('title') ?? '',
        body: parsed.searchParams.get('body') ?? '',
      };
    default:
      return null;
  }
}

export function buildYessonDeepLink(pageId: string, blockId?: string | null): string {
  const encodedPage = encodeURIComponent(pageId);
  if (blockId && blockId.trim().length > 0) {
    return `yesson://page/${encodedPage}#block-${encodeURIComponent(blockId.trim())}`;
  }
  return `yesson://page/${encodedPage}`;
}
