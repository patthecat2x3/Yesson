import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';
import { HttpError } from '../blocks/errors.js';
import {
  type OutboundEgressPolicy,
  assertEgressDomainAllowed,
} from '../security/http-hardening.js';

export interface ResolvedAddress {
  address: string;
  family: number;
}

export type DnsResolver = (hostname: string) => Promise<ResolvedAddress[]>;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return null;
  }
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (octet < 0 || octet > 255) {
      return null;
    }
    value = ((value << 8) | octet) >>> 0;
  }
  return value;
}

function isIpv4InCidr(ipNum: number, network: string, prefixLen: number): boolean {
  const netNum = parseIpv4ToUint32(network);
  if (netNum === null) {
    return false;
  }
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipNum & mask) === (netNum & mask);
}

const PRIVATE_IPV4_CIDRS: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8], // Current network (RFC 1122)
  ['10.0.0.0', 8], // Private-Use (RFC 1918)
  ['100.64.0.0', 10], // Shared Address Space / CGNAT (RFC 6598)
  ['127.0.0.0', 8], // Loopback (RFC 1122)
  ['169.254.0.0', 16], // Link-Local & Cloud Metadata (RFC 3927)
  ['172.16.0.0', 12], // Private-Use (RFC 1918)
  ['192.0.0.0', 24], // IETF Protocol Assignments
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.168.0.0', 16], // Private-Use (RFC 1918)
  ['198.18.0.0', 15], // Benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // Multicast
  ['240.0.0.0', 4], // Reserved & Broadcast (255.255.255.255)
];

function expandIpv6(ip: string): number[] | null {
  let clean = ip.toLowerCase();
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx !== -1) {
    clean = clean.slice(0, zoneIdx);
  }

  // Handle embedded IPv4 tail (e.g. ::ffff:127.0.0.1)
  const lastColon = clean.lastIndexOf(':');
  if (lastColon !== -1 && clean.slice(lastColon + 1).includes('.')) {
    const ipv4Part = clean.slice(lastColon + 1);
    const v4 = parseIpv4ToUint32(ipv4Part);
    if (v4 === null) {
      return null;
    }
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    clean = `${clean.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = clean.split('::');
  if (halves.length > 2) {
    return null;
  }

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];

  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) {
    return null;
  }
  if (halves.length === 2 && missing < 1) {
    return null;
  }

  const groups = [...left, ...Array.from({ length: Math.max(0, missing) }, () => '0'), ...right];
  if (groups.length !== 8) {
    return null;
  }

  const parsed: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) {
      return null;
    }
    parsed.push(parseInt(g, 16));
  }
  return parsed;
}

/**
 * Returns true if the given IPv4 or IPv6 address belongs to a loopback,
 * private, link-local, metadata, multicast, or otherwise non-public CIDR.
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const trimmed = ip.trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(trimmed);

  if (version === 4) {
    const v4 = parseIpv4ToUint32(trimmed);
    if (v4 === null) {
      return true;
    }
    return PRIVATE_IPV4_CIDRS.some(([network, prefix]) => isIpv4InCidr(v4, network, prefix));
  }

  if (version === 6) {
    const groups = expandIpv6(trimmed);
    if (!groups) {
      return true;
    }
    const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups;

    // ::/96 (IPv4-compatible IPv6 — deprecated RFC 4291 transition range; includes :: and ::1)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return true;
    }

    // ::ffff:0:0/96 (IPv4-mapped IPv6) -> check embedded IPv4
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
      const embeddedV4 = ((g6 << 16) | g7) >>> 0;
      return PRIVATE_IPV4_CIDRS.some(([network, prefix]) =>
        isIpv4InCidr(embeddedV4, network, prefix),
      );
    }

    // ::ffff:0:0:0/96 (IPv4-translated IPv6 — RFC 2765 SIIT)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
      return true;
    }

    // 64:ff9b::/96 (NAT64 well-known prefix) -> check embedded IPv4
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      const embeddedV4 = ((g6 << 16) | g7) >>> 0;
      return PRIVATE_IPV4_CIDRS.some(([network, prefix]) =>
        isIpv4InCidr(embeddedV4, network, prefix),
      );
    }

    // 64:ff9b:1::/48 (Local-Use IPv4/IPv6 Translation — RFC 8215)
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) {
      return true;
    }

    // 100::/64 (Discard-Only Address Block — RFC 6666)
    if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) {
      return true;
    }

    // 2001::/32 (Teredo tunneling — RFC 4380)
    if (g0 === 0x2001 && g1 === 0x0000) {
      return true;
    }

    // 2002::/16 (6to4 tunneling — RFC 3056)
    if (g0 === 0x2002) {
      return true;
    }

    // fc00::/7 (Unique Local Address: fc00:: - fdff::)
    if ((g0 & 0xfe00) === 0xfc00) {
      return true;
    }

    // fe80::/10 (Link-Local)
    if ((g0 & 0xffc0) === 0xfe80) {
      return true;
    }

    // fec0::/10 (Deprecated Site-Local)
    if ((g0 & 0xffc0) === 0xfec0) {
      return true;
    }

    // ff00::/8 (Multicast)
    if ((g0 & 0xff00) === 0xff00) {
      return true;
    }

    // 2001:db8::/32 (Documentation)
    if (g0 === 0x2001 && g1 === 0x0db8) {
      return true;
    }

    return false;
  }

  // Unrecognized IP format: fail closed
  return true;
}

const defaultDnsResolver: DnsResolver = async (hostname: string) => {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

export interface ValidateUrlOptions {
  resolveDns?: DnsResolver;
  egressPolicy?: OutboundEgressPolicy;
  skipDnsLookup?: boolean;
}

export interface ValidatedExternalTarget {
  url: URL;
  addresses: ResolvedAddress[];
}

/**
 * Validates that a URL uses http/https and resolves exclusively to public
 * (non-loopback, non-private, non-metadata) IP addresses, returning both the
 * normalized URL and the resolved IP list so callers can pin TCP sockets and
 * eliminate DNS rebinding TOCTOU (BUG-032 / BUG-034).
 */
export async function validateExternalUrlWithAddresses(
  rawUrl: string,
  options: ValidateUrlOptions = {},
): Promise<ValidatedExternalTarget> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new HttpError(400, 'validation_error', 'Invalid URL format', { reason: 'invalid_url' });
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(
      400,
      'validation_error',
      `Protocol "${parsed.protocol}" is not allowed; only http: and https: are permitted`,
      { reason: 'ssrf_blocked' },
    );
  }

  if (parsed.username || parsed.password) {
    throw new HttpError(400, 'validation_error', 'URLs with embedded credentials are not allowed', {
      reason: 'ssrf_blocked',
    });
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname) {
    throw new HttpError(400, 'validation_error', 'URL hostname is required', {
      reason: 'invalid_url',
    });
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new HttpError(400, 'validation_error', `Host "${hostname}" is blocked by SSRF policy`, {
      reason: 'ssrf_blocked',
    });
  }

  assertEgressDomainAllowed(hostname, options.egressPolicy);

  const bareHost = hostname.replace(/^\[|\]$/g, '');
  const ipFamily = net.isIP(bareHost);
  if (ipFamily !== 0) {
    if (isPrivateOrReservedIp(bareHost)) {
      throw new HttpError(
        400,
        'validation_error',
        `IP address "${bareHost}" is in a private or reserved CIDR`,
        { reason: 'ssrf_blocked' },
      );
    }
    return { url: parsed, addresses: [{ address: bareHost, family: ipFamily }] };
  }

  if (options.skipDnsLookup && !options.resolveDns) {
    return { url: parsed, addresses: [] };
  }

  const resolver = options.resolveDns ?? defaultDnsResolver;
  let addresses: ResolvedAddress[];
  try {
    addresses = await resolver(hostname);
  } catch {
    throw new HttpError(400, 'validation_error', `Failed to resolve host "${hostname}"`, {
      reason: 'dns_resolution_failed',
    });
  }

  if (addresses.length === 0) {
    throw new HttpError(400, 'validation_error', `Host "${hostname}" resolved to no addresses`, {
      reason: 'dns_resolution_failed',
    });
  }

  for (const addr of addresses) {
    if (isPrivateOrReservedIp(addr.address)) {
      throw new HttpError(
        400,
        'validation_error',
        `Host "${hostname}" resolves to private or reserved IP "${addr.address}"`,
        { reason: 'ssrf_blocked' },
      );
    }
  }

  return { url: parsed, addresses };
}

/**
 * Validates that a URL uses http/https and resolves exclusively to public
 * (non-loopback, non-private, non-metadata) IP addresses.
 */
export async function validateExternalUrl(
  rawUrl: string,
  options: ValidateUrlOptions = {},
): Promise<URL> {
  const { url } = await validateExternalUrlWithAddresses(rawUrl, options);
  return url;
}

const NULL_BODY_STATUS_CODES = new Set([101, 204, 205, 304]);

/**
 * Performs an HTTP(S) request pinned strictly to pre-validated DNS IP addresses
 * (preventing DNS rebinding TOCTOU) while preserving TLS SNI and certificate
 * hostname verification.
 */
export function pinnedHttpFetch(
  targetUrl: URL,
  pinnedAddresses: readonly ResolvedAddress[],
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Buffer | Uint8Array;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {},
): Promise<Response> {
  if (pinnedAddresses.length === 0) {
    return Promise.reject(
      new HttpError(
        400,
        'validation_error',
        `No validated IP addresses for "${targetUrl.hostname}"`,
        {
          reason: 'dns_resolution_failed',
        },
      ),
    );
  }

  const isHttps = targetUrl.protocol === 'https:';
  const transport = isHttps ? https : http;
  const port = targetUrl.port ? Number(targetUrl.port) : isHttps ? 443 : 80;
  const bodyBuf =
    init.body === undefined
      ? undefined
      : typeof init.body === 'string'
        ? Buffer.from(init.body, 'utf8')
        : Buffer.from(init.body);

  const reqHeaders: Record<string, string> = {
    Host: targetUrl.host,
    ...(init.headers ?? {}),
  };
  if (
    bodyBuf !== undefined &&
    !Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-length')
  ) {
    reqHeaders['Content-Length'] = String(bodyBuf.byteLength);
  }

  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    const finishError = (err: unknown): void => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const customLookup = (
      _hostname: string,
      opts: unknown,
      cb: (...args: unknown[]) => void,
    ): void => {
      if (typeof opts === 'function') {
        const first = pinnedAddresses[0]!;
        (opts as (err: null, address: string, family: number) => void)(
          null,
          first.address,
          first.family,
        );
        return;
      }
      const reqOpts =
        typeof opts === 'object' && opts !== null
          ? (opts as { all?: boolean; family?: number })
          : {};
      const filtered =
        reqOpts.family === 4 || reqOpts.family === 6
          ? pinnedAddresses.filter((a) => a.family === reqOpts.family)
          : pinnedAddresses;
      const candidates = filtered.length > 0 ? filtered : pinnedAddresses;
      if (reqOpts.all) {
        cb(
          null,
          candidates.map((a) => ({ address: a.address, family: a.family })),
        );
        return;
      }
      const first = candidates[0]!;
      cb(null, first.address, first.family);
    };

    const bareHostname = targetUrl.hostname.replace(/^\[|\]$/g, '');
    const isIpLiteral = net.isIP(bareHostname) !== 0;

    const reqOptions: https.RequestOptions = {
      protocol: targetUrl.protocol,
      hostname: bareHostname,
      port,
      path: `${targetUrl.pathname}${targetUrl.search}`,
      method: init.method ?? 'GET',
      headers: reqHeaders,
      lookup: customLookup as unknown as http.RequestOptions['lookup'],
      // RFC 6066: only send TLS SNI servername for DNS hostnames, never IP literals
      ...(isHttps && !isIpLiteral ? { servername: bareHostname } : {}),
    };

    const req = transport.request(reqOptions, (res) => {
      if (settled) {
        res.destroy();
        return;
      }
      settled = true;
      const status = res.statusCode ?? 502;
      const responseHeaders = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        if (v === undefined) continue;
        if (Array.isArray(v)) {
          for (const item of v) {
            responseHeaders.append(k, item);
          }
        } else {
          responseHeaders.set(k, v);
        }
      }

      if (NULL_BODY_STATUS_CODES.has(status)) {
        res.resume();
        resolve(
          new Response(null, {
            status,
            statusText: res.statusMessage ?? '',
            headers: responseHeaders,
          }),
        );
        return;
      }

      const webStream = Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>;
      resolve(
        new Response(webStream, {
          status,
          statusText: res.statusMessage ?? '',
          headers: responseHeaders,
        }),
      );
    });

    if (init.timeoutMs !== undefined && init.timeoutMs > 0) {
      req.setTimeout(init.timeoutMs, () => {
        const abortErr = new Error(`Request timed out after ${init.timeoutMs}ms`);
        abortErr.name = 'AbortError';
        req.destroy(abortErr);
      });
    }

    const onAbort = (): void => {
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      req.destroy(abortErr);
    };

    if (init.signal) {
      if (init.signal.aborted) {
        onAbort();
        return;
      }
      init.signal.addEventListener('abort', onAbort, { once: true });
      req.once('close', () => {
        init.signal?.removeEventListener('abort', onAbort);
      });
    }

    req.on('error', (err) => finishError(err));

    if (bodyBuf !== undefined) {
      req.write(bodyBuf);
    }
    req.end();
  });
}

export interface SafeFetchOptions {
  resolveDns?: DnsResolver;
  egressPolicy?: OutboundEgressPolicy;
  skipDnsLookup?: boolean;
  fetchImpl?: FetchLike;
  maxRedirects?: number;
  timeoutMs?: number;
  headers?: Record<string, string>;
}

/**
 * Fetches an external URL with SSRF validation and DNS IP pinning on every redirect hop.
 */
export async function safeFetchExternalUrl(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<{ response: Response; finalUrl: string }> {
  const maxRedirects = options.maxRedirects ?? 5;
  const timeoutMs = options.timeoutMs ?? 5000;

  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const { url: validated, addresses } = await validateExternalUrlWithAddresses(currentUrl, {
      ...(options.resolveDns ? { resolveDns: options.resolveDns } : {}),
      ...(options.egressPolicy ? { egressPolicy: options.egressPolicy } : {}),
      ...(options.skipDnsLookup !== undefined ? { skipDnsLookup: options.skipDnsLookup } : {}),
    });

    const headers: Record<string, string> = {
      'User-Agent': 'YessonUnfurler/1.0 (+https://yesson.local)',
      Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
      ...(options.headers ?? {}),
    };

    const response = options.fetchImpl
      ? await options.fetchImpl(validated.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
          headers,
        })
      : await pinnedHttpFetch(validated, addresses, {
          method: 'GET',
          timeoutMs,
          signal: AbortSignal.timeout(timeoutMs),
          headers,
        });

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined);
      const location = response.headers.get('location');
      if (!location) {
        return { response, finalUrl: validated.toString() };
      }
      if (hop === maxRedirects) {
        throw new HttpError(400, 'validation_error', 'Exceeded maximum redirect hops', {
          reason: 'too_many_redirects',
        });
      }
      currentUrl = new URL(location, validated).toString();
      continue;
    }

    return { response, finalUrl: validated.toString() };
  }

  throw new HttpError(400, 'validation_error', 'Exceeded maximum redirect hops', {
    reason: 'too_many_redirects',
  });
}
