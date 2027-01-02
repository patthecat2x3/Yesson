import { lookup } from 'node:dns/promises';
import net from 'node:net';
import { HttpError } from '../blocks/errors.js';
import {
  type DnsResolver,
  type FetchLike,
  type ResolvedAddress,
  type ValidatedExternalTarget,
  pinnedHttpFetch,
  validateExternalUrlWithAddresses,
} from '../media/ssrf.js';
import type { OutboundEgressPolicy } from '../security/http-hardening.js';
import { isLoopbackHostname, isLoopbackIpAddress } from '../security/local-only-guard.js';

export interface TranslationEgressContext {
  isLocalOnlyActive: () => boolean;
  egressPolicy?: OutboundEgressPolicy | undefined;
  resolveDns?: DnsResolver | undefined;
}

const blocked = (message: string, reason: string): HttpError =>
  new HttpError(400, 'validation_error', message, { reason });

const resolveWithSystemDns: DnsResolver = async (hostname) => {
  const results = await lookup(hostname, { all: true, verbatim: true });
  return results.map(({ address, family }) => ({ address, family }));
};

/** Local-only mode: the address must be this computer, both by name and once resolved. */
async function validateLoopbackEndpoint(
  rawUrl: string,
  resolveDns: DnsResolver,
): Promise<ValidatedExternalTarget> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw blocked('Invalid URL format', 'invalid_url');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw blocked('Only http: and https: addresses are permitted', 'ssrf_blocked');
  }
  if (url.username || url.password) {
    throw blocked('URLs with embedded credentials are not allowed', 'ssrf_blocked');
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  const notLoopback = () =>
    blocked(
      'Local-only mode allows translation services on this computer only',
      'local_only_non_loopback_endpoint',
    );
  if (!isLoopbackHostname(hostname)) throw notLoopback();

  const bareHost = hostname.replace(/^\[|\]$/g, '');
  const family = net.isIP(bareHost);
  let addresses: ResolvedAddress[];
  if (family !== 0) {
    addresses = [{ address: bareHost, family }];
  } else {
    try {
      addresses = await resolveDns(bareHost);
    } catch {
      throw blocked(`Failed to resolve host "${bareHost}"`, 'dns_resolution_failed');
    }
  }
  // A hosts file can point "localhost" somewhere else.
  if (addresses.length === 0 || addresses.some((a) => !isLoopbackIpAddress(a.address))) {
    throw notLoopback();
  }
  return { url, addresses };
}

/**
 * Decides whether a translation service may be contacted, and at which IP addresses.
 * Used when settings are saved and again before every request, so a later policy change or DNS
 * change cannot open a path that was closed when the settings were saved.
 */
export async function validateTranslationEndpoint(
  rawUrl: string,
  context: TranslationEgressContext,
): Promise<ValidatedExternalTarget> {
  if (context.isLocalOnlyActive()) {
    return validateLoopbackEndpoint(rawUrl, context.resolveDns ?? resolveWithSystemDns);
  }
  // Applies the outbound domain policy, then refuses private, link-local and metadata addresses.
  const target = await validateExternalUrlWithAddresses(rawUrl, {
    ...(context.egressPolicy ? { egressPolicy: context.egressPolicy } : {}),
    ...(context.resolveDns ? { resolveDns: context.resolveDns } : {}),
  });
  if (target.url.protocol !== 'https:') {
    throw blocked('Translation services must use https://', 'https_required');
  }
  return target;
}

/** Sends one request to a translation service. */
export type TranslationFetch = (
  url: string,
  init: {
    method: 'POST' | 'DELETE';
    headers: Record<string, string>;
    body?: string;
    signal: AbortSignal;
  },
) => Promise<Response>;

/**
 * Validates the address on every call and connects only to the addresses that were validated.
 * Redirects are returned to the caller as they are, never followed.
 */
export function createGuardedTranslationFetch(
  context: TranslationEgressContext,
  fetchImpl?: FetchLike,
): TranslationFetch {
  return async (rawUrl, init) => {
    const { url, addresses } = await validateTranslationEndpoint(rawUrl, context);
    return fetchImpl
      ? fetchImpl(url.toString(), { ...init, redirect: 'manual' })
      : pinnedHttpFetch(url, addresses, init);
  };
}
