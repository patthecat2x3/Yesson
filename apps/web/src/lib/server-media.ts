import { useEffect, useState } from 'react';
import { apiFetch } from './api-fetch';
import { getServerRootUrl } from './server-config';

/**
 * Turns a stored picture location into something an `<img>` can load. Pictures on a server of
 * another origin (desktop and mobile apps) need the session's credentials, which an `<img>`
 * request does not carry, so those are fetched and shown from memory.
 */
export function useServerMediaSource(url: string | null): string | null {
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
        // The placeholder stays visible while the server cannot be reached.
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [needsFetch, serverRoot, url]);

  if (!needsFetch) return url;
  return fetched?.url === url ? fetched.source : null;
}
