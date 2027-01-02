import { useEffect, useState } from 'react';
import { apiFetch } from '../../lib/api-fetch';
import { getServerRootUrl } from '../../lib/server-config';

const SIZE_CLASSES = {
  xs: 'h-5 w-5 text-[10.5px]',
  sm: 'h-6 w-6 text-[11px]',
  md: 'h-7 w-7 text-xs',
  lg: 'h-12 w-12 text-lg',
} as const;

export interface PersonAvatarProps {
  name: string;
  /** Picture location. Anything else, such as initials or an emoji, belongs in `glyph`. */
  url?: string | null | undefined;
  glyph?: string | null | undefined;
  size?: keyof typeof SIZE_CLASSES;
}

export function isAvatarImageUrl(value: string | null | undefined): value is string {
  return Boolean(
    value && /^(?:https?:\/\/|data:image\/|\/(?:internal\/blobs|api\/media)\/)/i.test(value),
  );
}

/**
 * Turns a stored avatar location into something an `<img>` can load. Pictures on a server of
 * another origin (desktop and mobile apps) need the session's credentials, which an `<img>`
 * request does not carry, so those are fetched and shown from memory.
 */
function useAvatarSource(url: string | null): string | null {
  const serverRoot = getServerRootUrl();
  const needsFetch =
    url !== null &&
    url.startsWith('/') &&
    serverRoot !== '' &&
    serverRoot !== window.location.origin;
  const [fetched, setFetched] = useState<{ url: string; source: string } | null>(null);

  useEffect(() => {
    if (!needsFetch || url === null) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    void apiFetch(`${serverRoot}${url}`)
      .then(async (res) => {
        if (!res.ok) return;
        const blob = await res.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setFetched({ url, source: objectUrl });
      })
      .catch(() => {
        // The initial stays visible while the server cannot be reached.
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [needsFetch, serverRoot, url]);

  if (!needsFetch) return url;
  return fetched?.url === url ? fetched.source : null;
}

export function PersonAvatar({ name, url, glyph, size = 'md' }: PersonAvatarProps) {
  const source = useAvatarSource(isAvatarImageUrl(url) ? url : null);
  const [failedSource, setFailedSource] = useState<string | null>(null);

  if (source && failedSource !== source) {
    return (
      <img
        src={source}
        alt=""
        data-testid="person-avatar-image"
        className={`shrink-0 rounded-full object-cover ${SIZE_CLASSES[size]}`}
        onError={() => setFailedSource(source)}
      />
    );
  }
  const shortGlyph = glyph?.trim();
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold ${SIZE_CLASSES[size]}`}
      style={{ backgroundColor: 'var(--yesson-bg-active)', color: 'var(--yesson-text)' }}
    >
      {shortGlyph && shortGlyph.length <= 8
        ? shortGlyph
        : (name.trim().charAt(0) || 'Y').toUpperCase()}
    </span>
  );
}
