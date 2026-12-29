import { lookup as dnsLookup } from 'node:dns/promises';
import net from 'node:net';
import type { RagEgressPolicy, RagEmbeddingProviderMode } from '@yesson/contracts';
import { HttpError } from '../blocks/errors.js';
import { type DnsResolver, type ResolvedAddress, validateExternalUrl } from '../media/ssrf.js';
import {
  type OutboundEgressPolicy,
  type ParsedCidrRule,
  ipMatchesAnyCidr,
  matchesDomainPattern,
  parseCidrRule,
} from '../security/http-hardening.js';

const BLOCKED_METADATA_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

// Strictly allowlisted local/LAN targets for self-hosted OpenAI-compatible servers
// (Ollama, llama.cpp, HuggingFace TEI, vLLM). Link-local / Cloud IMDS (169.254.0.0/16,
// fe80::/10), 0.0.0.0/8, multicast, broadcast, and public internet IPs are strictly excluded.
const LOCAL_AND_LAN_ALLOWED_CIDRS: readonly ParsedCidrRule[] = [
  parseCidrRule('127.0.0.0/8'), // IPv4 Loopback
  parseCidrRule('10.0.0.0/8'), // RFC 1918 Private LAN
  parseCidrRule('172.16.0.0/12'), // RFC 1918 Private LAN
  parseCidrRule('192.168.0.0/16'), // RFC 1918 Private LAN
  parseCidrRule('::1/128'), // IPv6 Loopback
  parseCidrRule('fc00::/7'), // IPv6 Unique Local Address (ULA)
];

// Always blocked even if a caller misconfigures custom CIDRs: Cloud IMDS & link-local
const ALWAYS_BLOCKED_CIDRS: readonly ParsedCidrRule[] = [
  parseCidrRule('0.0.0.0/8'),
  parseCidrRule('169.254.0.0/16'), // AWS/GCP/Azure IMDS & IPv4 link-local
  parseCidrRule('224.0.0.0/4'), // IPv4 multicast
  parseCidrRule('240.0.0.0/4'), // IPv4 reserved/broadcast
  parseCidrRule('::/128'), // IPv6 unspecified
  parseCidrRule('fe80::/10'), // IPv6 link-local
  parseCidrRule('ff00::/8'), // IPv6 multicast
  parseCidrRule('64:ff9b::/96'), // NAT64 well-known prefix
];

const defaultDnsResolver: DnsResolver = async (hostname: string) => {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

/**
 * Returns true ONLY when `ip` is a loopback (`127.0.0.0/8`, `::1`) or private LAN
 * address (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`), while
 * strictly rejecting cloud metadata (`169.254.0.0/16`), link-local (`fe80::/10`),
 * multicast, broadcast, unspecified, NAT64, and all public internet IPs.
 */
export function isAllowedLocalOrLanIp(
  ip: string,
  extraAllowedCidrs: readonly ParsedCidrRule[] = [],
): boolean {
  const clean = ip.trim().replace(/^\[|\]$/g, '');
  if (net.isIP(clean) === 0) {
    return false;
  }
  if (ipMatchesAnyCidr(clean, ALWAYS_BLOCKED_CIDRS)) {
    return false;
  }
  if (ipMatchesAnyCidr(clean, LOCAL_AND_LAN_ALLOWED_CIDRS)) {
    return true;
  }
  if (extraAllowedCidrs.length > 0 && ipMatchesAnyCidr(clean, extraAllowedCidrs)) {
    return true;
  }
  return false;
}

export interface LocalUrlValidationOptions {
  readonly resolveDns?: DnsResolver;
  readonly extraAllowedCidrs?: readonly string[];
}

/**
 * Validates a self-hosted / local OpenAI-compatible endpoint URL (Ollama, llama.cpp,
 * TEI, vLLM, or local Qdrant) ensuring:
 * - Zero external internet egress (public IPs/domains are rejected)
 * - Strict SSRF protection against cloud IMDS (`169.254.169.254`, `metadata.google.internal`),
 *   link-local (`fe80::/10`), embedded credentials, non-http(s) protocols, and DNS rebinding.
 */
export async function validateLocalProviderUrl(
  rawUrl: string,
  options: LocalUrlValidationOptions = {},
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new HttpError(400, 'validation_error', 'Invalid provider URL format', {
      reason: 'invalid_url',
    });
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(
      400,
      'validation_error',
      `Protocol "${parsed.protocol}" is not allowed for local RAG providers`,
      { reason: 'local_provider_ssrf_blocked' },
    );
  }

  if (parsed.username || parsed.password) {
    throw new HttpError(
      400,
      'validation_error',
      'Provider URLs with embedded credentials are not allowed',
      { reason: 'local_provider_ssrf_blocked' },
    );
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname) {
    throw new HttpError(400, 'validation_error', 'Provider URL hostname is required', {
      reason: 'invalid_url',
    });
  }

  if (BLOCKED_METADATA_HOSTNAMES.has(hostname)) {
    throw new HttpError(
      400,
      'validation_error',
      `Host "${hostname}" is blocked by local provider SSRF policy`,
      { reason: 'local_provider_ssrf_blocked' },
    );
  }

  const extraCidrs = (options.extraAllowedCidrs ?? []).map(parseCidrRule);
  const bareHost = hostname.replace(/^\[|\]$/g, '');

  if (net.isIP(bareHost) !== 0) {
    if (ipMatchesAnyCidr(bareHost, ALWAYS_BLOCKED_CIDRS)) {
      throw new HttpError(
        400,
        'validation_error',
        `IP address "${bareHost}" is blocked by local provider SSRF policy`,
        { reason: 'local_provider_ssrf_blocked' },
      );
    }
    if (!isAllowedLocalOrLanIp(bareHost, extraCidrs)) {
      throw new HttpError(
        400,
        'validation_error',
        `Local provider cannot target public/external IP "${bareHost}" (zero external egress enforced)`,
        { reason: 'local_provider_external_egress_blocked' },
      );
    }
    return parsed;
  }

  const resolver = options.resolveDns ?? defaultDnsResolver;
  let addresses: ResolvedAddress[];
  try {
    addresses = await resolver(hostname);
  } catch {
    throw new HttpError(
      400,
      'validation_error',
      `Failed to resolve local provider host "${hostname}"`,
      {
        reason: 'dns_resolution_failed',
      },
    );
  }

  if (addresses.length === 0) {
    throw new HttpError(
      400,
      'validation_error',
      `Local provider host "${hostname}" resolved to no addresses`,
      { reason: 'dns_resolution_failed' },
    );
  }

  for (const addr of addresses) {
    if (ipMatchesAnyCidr(addr.address, ALWAYS_BLOCKED_CIDRS)) {
      throw new HttpError(
        400,
        'validation_error',
        `Local provider host "${hostname}" resolves to blocked metadata/link-local IP "${addr.address}"`,
        { reason: 'local_provider_ssrf_blocked' },
      );
    }
    if (!isAllowedLocalOrLanIp(addr.address, extraCidrs)) {
      throw new HttpError(
        400,
        'validation_error',
        `Local provider host "${hostname}" resolves to non-local IP "${addr.address}" (zero external egress enforced)`,
        { reason: 'local_provider_external_egress_blocked' },
      );
    }
  }

  return parsed;
}

export interface ByoExternalUrlValidationOptions {
  readonly resolveDns?: DnsResolver;
  readonly hostEgressPolicy?: OutboundEgressPolicy;
  readonly skipDnsLookup?: boolean;
  readonly allowInsecureHttp?: boolean;
  readonly purpose?: 'embedding' | 'rerank' | 'vector_store';
}

/**
 * Enforces strict ADR-0012 BYO external API egress guardrails:
 * 1. Explicit admin consent (`allow_external_egress` + `admin_consent_acknowledged`)
 * 2. Workspace-level `disable_external_embeddings` opt-out check
 * 3. Non-empty workspace `allowed_domains` match
 * 4. HTTPS requirement (unless explicitly overridden for local tests)
 * 5. Full external SSRF validation (`validateExternalUrl` blocking loopback, RFC1918,
 *    cloud IMDS, DNS rebinding, and host-level denied domains)
 */
export async function validateByoExternalProviderUrl(
  rawUrl: string,
  egressPolicy: RagEgressPolicy,
  options: ByoExternalUrlValidationOptions = {},
): Promise<URL> {
  const purpose = options.purpose ?? 'embedding';

  if (!egressPolicy.allow_external_egress || !egressPolicy.admin_consent_acknowledged) {
    throw new HttpError(
      403,
      'forbidden',
      'External AI/embedding egress requires explicit allow_external_egress and admin_consent_acknowledged',
      { reason: 'external_egress_consent_required' },
    );
  }

  if (purpose === 'embedding' && egressPolicy.disable_external_embeddings) {
    throw new HttpError(
      403,
      'forbidden',
      'External embeddings are disabled for this workspace (egress_policy.disable_external_embeddings = true)',
      { reason: 'external_embeddings_disabled_workspace' },
    );
  }

  if (!egressPolicy.allowed_domains || egressPolicy.allowed_domains.length === 0) {
    throw new HttpError(
      403,
      'forbidden',
      'BYO external egress requires at least one domain in egress_policy.allowed_domains',
      { reason: 'external_egress_allowlist_empty' },
    );
  }

  const validated = await validateExternalUrl(rawUrl, {
    ...(options.resolveDns ? { resolveDns: options.resolveDns } : {}),
    ...(options.hostEgressPolicy ? { egressPolicy: options.hostEgressPolicy } : {}),
    ...(options.skipDnsLookup !== undefined ? { skipDnsLookup: options.skipDnsLookup } : {}),
  });

  if (validated.protocol !== 'https:' && !options.allowInsecureHttp) {
    throw new HttpError(
      400,
      'validation_error',
      'BYO external provider endpoints must use https://',
      { reason: 'external_egress_https_required' },
    );
  }

  const hostname = validated.hostname.toLowerCase().replace(/\.$/, '');
  const domainAllowed = egressPolicy.allowed_domains.some((pattern) =>
    matchesDomainPattern(hostname, pattern),
  );
  if (!domainAllowed) {
    throw new HttpError(
      403,
      'forbidden',
      `Host "${hostname}" is not in workspace RAG egress_policy.allowed_domains`,
      { reason: 'external_egress_domain_not_allowed', hostname },
    );
  }

  return validated;
}

export interface PageExternalEmbeddingOptOutResult {
  readonly optedOut: boolean;
  readonly reason?: 'workspace_opt_out' | 'teamspace_opt_out';
}

/**
 * Checks whether sending a page's chunks to an external (`byo_external`) embedding
 * API is opted out at either the workspace or teamspace level.
 *
 * Note: Self-hosted local providers (`local_openai_compatible`) have zero external
 * egress and are NOT blocked by external-egress opt-outs.
 */
export function isExternalEmbeddingOptedOutForPage(
  egressPolicy: RagEgressPolicy,
  teamspaceId: string | null | undefined,
): PageExternalEmbeddingOptOutResult {
  if (egressPolicy.disable_external_embeddings) {
    return { optedOut: true, reason: 'workspace_opt_out' };
  }
  if (
    teamspaceId &&
    egressPolicy.opted_out_teamspace_ids.some(
      (id) => id.toLowerCase() === teamspaceId.toLowerCase(),
    )
  ) {
    return { optedOut: true, reason: 'teamspace_opt_out' };
  }
  return { optedOut: false };
}

export interface RagEndpointValidationOptions {
  readonly resolveDns?: DnsResolver;
  readonly hostEgressPolicy?: OutboundEgressPolicy;
  readonly extraLocalAllowedCidrs?: readonly string[];
  readonly skipDnsLookup?: boolean;
  readonly allowInsecureHttpExternal?: boolean;
  readonly purpose?: 'embedding' | 'rerank' | 'vector_store';
}

/**
 * Dispatches endpoint validation according to provider mode (`local_openai_compatible`
 * vs `byo_external`). Throws immediately when mode is `disabled`.
 */
export async function validateRagProviderEndpoint(
  mode: RagEmbeddingProviderMode,
  rawUrl: string,
  egressPolicy: RagEgressPolicy,
  options: RagEndpointValidationOptions = {},
): Promise<URL> {
  if (mode === 'disabled') {
    throw new HttpError(409, 'conflict', 'RAG provider is disabled', {
      reason: 'embeddings_disabled',
    });
  }
  if (mode === 'local_openai_compatible') {
    return validateLocalProviderUrl(rawUrl, {
      ...(options.resolveDns ? { resolveDns: options.resolveDns } : {}),
      ...(options.extraLocalAllowedCidrs
        ? { extraAllowedCidrs: options.extraLocalAllowedCidrs }
        : {}),
    });
  }
  return validateByoExternalProviderUrl(rawUrl, egressPolicy, {
    ...(options.resolveDns ? { resolveDns: options.resolveDns } : {}),
    ...(options.hostEgressPolicy ? { hostEgressPolicy: options.hostEgressPolicy } : {}),
    ...(options.skipDnsLookup !== undefined ? { skipDnsLookup: options.skipDnsLookup } : {}),
    ...(options.allowInsecureHttpExternal !== undefined
      ? { allowInsecureHttp: options.allowInsecureHttpExternal }
      : {}),
    ...(options.purpose ? { purpose: options.purpose } : {}),
  });
}
