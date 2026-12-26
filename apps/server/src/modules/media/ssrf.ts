import { lookup as dnsLookup } from 'node:dns/promises';
import net from 'node:net';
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

    // ::/128 (unspecified) and ::1/128 (loopback)
    const firstSevenZero =
      g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0;
    if (firstSevenZero && (g7 === 0 || g7 === 1)) {
      return true;
    }

    // ::ffff:0:0/96 (IPv4-mapped IPv6) -> check embedded IPv4
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
      const embeddedV4 = ((g6 << 16) | g7) >>> 0;
      return PRIVATE_IPV4_CIDRS.some(([network, prefix]) =>
        isIpv4InCidr(embeddedV4, network, prefix),
      );
    }

    // 64:ff9b::/96 (NAT64 well-known prefix) -> check embedded IPv4
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      const embeddedV4 = ((g6 << 16) | g7) >>> 0;
      return PRIVATE_IPV4_CIDRS.some(([network, prefix]) =>
        isIpv4InCidr(embeddedV4, network, prefix),
      );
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

/**
 * Validates that a URL uses http/https and resolves exclusively to public
 * (non-loopback, non-private, non-metadata) IP addresses.
 */
export async function validateExternalUrl(
  rawUrl: string,
  options: ValidateUrlOptions = {},
): Promise<URL> {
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
  if (net.isIP(bareHost) !== 0) {
    if (isPrivateOrReservedIp(bareHost)) {
      throw new HttpError(
        400,
        'validation_error',
        `IP address "${bareHost}" is in a private or reserved CIDR`,
        { reason: 'ssrf_blocked' },
      );
    }
    return parsed;
  }

  if (options.skipDnsLookup && !options.resolveDns) {
    return parsed;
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

  return parsed;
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
 * Fetches an external URL with SSRF validation on every redirect hop.
 */
export async function safeFetchExternalUrl(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<{ response: Response; finalUrl: string }> {
  const maxRedirects = options.maxRedirects ?? 5;
  const timeoutMs = options.timeoutMs ?? 5000;
  const fetchImpl: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init));

  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const validated = await validateExternalUrl(currentUrl, {
      ...(options.resolveDns ? { resolveDns: options.resolveDns } : {}),
      ...(options.egressPolicy ? { egressPolicy: options.egressPolicy } : {}),
      ...(options.skipDnsLookup !== undefined ? { skipDnsLookup: options.skipDnsLookup } : {}),
    });

    const response = await fetchImpl(validated.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': 'YessonUnfurler/1.0 (+https://yesson.local)',
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        ...(options.headers ?? {}),
      },
    });

    if (response.status >= 300 && response.status < 400) {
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
