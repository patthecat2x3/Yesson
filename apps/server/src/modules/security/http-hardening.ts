import crypto from 'node:crypto';
import net from 'node:net';
import cors from '@fastify/cors';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import {
  NATIVE_TAURI_ORIGINS,
  buildTrustedOrigins,
  isNativeTauriOrigin,
} from '../identity/auth-adapter.js';

export const CSRF_COOKIE_NAME = 'yesson_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';
const CSRF_TOKEN_DOMAIN = 'yesson:csrf:v1';
const DEFAULT_CSRF_TTL_SECONDS = 24 * 60 * 60;
const DEFAULT_HSTS_MAX_AGE_SECONDS = 31_536_000;

export type TrustProxyConfig = boolean | number | string | string[];

export interface OutboundEgressPolicy {
  allowedDomains: readonly string[];
  deniedDomains: readonly string[];
}

export interface ParsedCidrRule {
  raw: string;
  family: 4 | 6;
  network: bigint;
  prefixLen: number;
}

export type BearerTokenVerifier = (request: FastifyRequest) => Promise<boolean>;

export interface HttpHardeningOptions {
  authSecret: string;
  authBaseUrl: string;
  nodeEnv: string;
  corsAllowedOrigins?: readonly string[];
  authTrustedOrigins?: readonly string[];
  allowNativeClients?: boolean;
  ipAllowlist?: readonly string[];
  ipDenylist?: readonly string[];
  csrfRequireDoubleSubmit: boolean;
  hstsMaxAgeSeconds?: number;
  usercontentOrigin?: string;
  verifyBearerToken?: BearerTokenVerifier;
  now?: () => number;
}

// ---------------------------------------------------------------------------
// 1. Origin Normalization & Strict CORS Allowlist
// ---------------------------------------------------------------------------

export function normalizeOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Origin entry must not be empty');
  }
  if (trimmed === '*') {
    throw new Error(
      'Wildcard "*" is forbidden in CORS_ALLOWED_ORIGINS when credentials are enabled',
    );
  }
  const lower = trimmed.toLowerCase();
  if (
    lower === 'tauri://localhost' ||
    lower === 'http://tauri.localhost' ||
    lower === 'https://tauri.localhost'
  ) {
    return lower;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid origin "${raw}" in CORS allowlist`);
  }
  if (parsed.protocol === 'tauri:') {
    return `tauri://${parsed.host.toLowerCase()}`;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported origin protocol "${parsed.protocol}" for "${raw}"`);
  }
  return parsed.origin.toLowerCase();
}

export function parseOriginAllowlistEnv(raw: string | undefined): string[] {
  if (!raw || raw.trim() === '') {
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const normalized = normalizeOrigin(trimmed);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

export function resolveCorsAllowedOrigins(params: {
  configuredOrigins?: readonly string[];
  authBaseUrl: string;
  authTrustedOrigins?: readonly string[];
  nodeEnv: string;
  allowNativeClients?: boolean;
}): string[] {
  const allowNative = params.allowNativeClients !== false;
  if (params.configuredOrigins && params.configuredOrigins.length > 0) {
    const merged = [
      ...params.configuredOrigins,
      ...(params.authBaseUrl ? [params.authBaseUrl] : []),
      ...(allowNative ? NATIVE_TAURI_ORIGINS : []),
    ];
    return Array.from(new Set(merged.map((o) => normalizeOrigin(o))));
  }
  const defaults = buildTrustedOrigins({
    baseUrl: params.authBaseUrl,
    nodeEnv: params.nodeEnv,
    allowNativeClients: allowNative,
    ...(params.authTrustedOrigins ? { extraOrigins: [...params.authTrustedOrigins] } : {}),
  });
  return Array.from(new Set(defaults.map((o) => normalizeOrigin(o))));
}

function tryNormalizeOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed === '*') {
    return null;
  }
  try {
    return normalizeOrigin(trimmed);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 2. TRUST_PROXY & IPv4/IPv6 CIDR Allowlist / Denylist Middleware
// ---------------------------------------------------------------------------

function parseIpv4ToBigInt(ip: string): bigint | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = (value << 8n) | BigInt(octet);
  }
  return value;
}

function parseIpv6ToBigInt(ip: string): bigint | null {
  let clean = ip.toLowerCase();
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx !== -1) {
    clean = clean.slice(0, zoneIdx);
  }

  const lastColon = clean.lastIndexOf(':');
  if (lastColon !== -1 && clean.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4ToBigInt(clean.slice(lastColon + 1));
    if (v4 === null) return null;
    const hi = Number((v4 >> 16n) & 0xffffn).toString(16);
    const lo = Number(v4 & 0xffffn).toString(16);
    clean = `${clean.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = clean.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 1) return null;

  const groups = [...left, ...Array.from({ length: Math.max(0, missing) }, () => '0'), ...right];
  if (groups.length !== 8) return null;

  let value = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    value = (value << 16n) | BigInt(parseInt(g, 16));
  }
  return value;
}

function extractMappedIpv4FromIpv6(v6: bigint): bigint | null {
  // ::ffff:0:0/96
  if (v6 >> 32n === 0xffffn) {
    return v6 & 0xffffffffn;
  }
  return null;
}

function normalizeRawIp(ip: string): string {
  let clean = ip.trim();
  if (clean.startsWith('[') && clean.endsWith(']')) {
    clean = clean.slice(1, -1);
  }
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx !== -1) {
    clean = clean.slice(0, zoneIdx);
  }
  return clean;
}

export function parseCidrRule(raw: string): ParsedCidrRule {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('CIDR rule must not be empty');
  }
  const slashIdx = trimmed.indexOf('/');
  const addrPart = normalizeRawIp(slashIdx === -1 ? trimmed : trimmed.slice(0, slashIdx));
  const prefixPart = slashIdx === -1 ? null : trimmed.slice(slashIdx + 1).trim();

  const family = net.isIP(addrPart);
  if (family === 4) {
    const v4 = parseIpv4ToBigInt(addrPart);
    if (v4 === null) throw new Error(`Invalid IPv4 CIDR "${raw}"`);
    const prefixLen = prefixPart === null ? 32 : Number(prefixPart);
    if (!Number.isInteger(prefixLen) || prefixLen < 0 || prefixLen > 32) {
      throw new Error(`Invalid IPv4 CIDR prefix length in "${raw}"`);
    }
    return { raw: trimmed, family: 4, network: v4, prefixLen };
  }

  if (family === 6) {
    const v6 = parseIpv6ToBigInt(addrPart);
    if (v6 === null) throw new Error(`Invalid IPv6 CIDR "${raw}"`);
    const prefixLen = prefixPart === null ? 128 : Number(prefixPart);
    if (!Number.isInteger(prefixLen) || prefixLen < 0 || prefixLen > 128) {
      throw new Error(`Invalid IPv6 CIDR prefix length in "${raw}"`);
    }
    return { raw: trimmed, family: 6, network: v6, prefixLen };
  }

  throw new Error(`Invalid IP or CIDR "${raw}"`);
}

export function parseCidrListEnv(raw: string | undefined): string[] {
  if (!raw || raw.trim() === '') {
    return [];
  }
  const entries = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  for (const entry of entries) {
    parseCidrRule(entry);
  }
  return entries;
}

export function ipMatchesCidr(ip: string, rule: ParsedCidrRule): boolean {
  const clean = normalizeRawIp(ip);
  const family = net.isIP(clean);
  if (family === 4) {
    const v4 = parseIpv4ToBigInt(clean);
    if (v4 === null) return false;
    if (rule.family === 4) {
      if (rule.prefixLen === 0) return true;
      const shift = BigInt(32 - rule.prefixLen);
      return v4 >> shift === rule.network >> shift;
    }
    // Match IPv4 against ::ffff:0:0/96 IPv6 CIDR
    const mappedV6 = (0xffffn << 32n) | v4;
    if (rule.prefixLen === 0) return true;
    const shift = BigInt(128 - rule.prefixLen);
    return mappedV6 >> shift === rule.network >> shift;
  }

  if (family === 6) {
    const v6 = parseIpv6ToBigInt(clean);
    if (v6 === null) return false;
    if (rule.family === 6) {
      if (rule.prefixLen === 0) return true;
      const shift = BigInt(128 - rule.prefixLen);
      return v6 >> shift === rule.network >> shift;
    }
    // Match IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1) against IPv4 CIDR
    const mappedV4 = extractMappedIpv4FromIpv6(v6);
    if (mappedV4 === null) return false;
    if (rule.prefixLen === 0) return true;
    const shift = BigInt(32 - rule.prefixLen);
    return mappedV4 >> shift === rule.network >> shift;
  }

  return false;
}

export function ipMatchesAnyCidr(ip: string, rules: readonly ParsedCidrRule[]): boolean {
  return rules.some((rule) => ipMatchesCidr(ip, rule));
}

const TRUST_PROXY_KEYWORDS = new Set(['loopback', 'linklocal', 'uniquelocal']);

export function parseTrustProxyEnv(raw: string | undefined): TrustProxyConfig {
  if (!raw || raw.trim() === '') {
    return false;
  }
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'false' || lower === '0') return false;
  if (lower === 'true') return true;
  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    if (!Number.isSafeInteger(hops) || hops < 1) {
      throw new Error(`Invalid TRUST_PROXY hop count "${raw}"`);
    }
    return hops;
  }
  if (TRUST_PROXY_KEYWORDS.has(lower)) {
    return lower;
  }
  const parts = trimmed
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return false;
  for (const part of parts) {
    if (!TRUST_PROXY_KEYWORDS.has(part.toLowerCase())) {
      parseCidrRule(part);
    }
  }
  return parts.length === 1 ? parts[0]! : parts;
}

// ---------------------------------------------------------------------------
// 3. Unified Outbound Egress Domain Allowlist / Denylist Policy
// ---------------------------------------------------------------------------

export function normalizeDomainPattern(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\.+$/, '');
  if (!cleaned) {
    throw new Error('Egress domain pattern must not be empty');
  }
  if (cleaned.includes('/') || cleaned.includes(' ') || cleaned.includes(':')) {
    throw new Error(`Invalid egress domain pattern "${raw}"`);
  }
  return cleaned;
}

export function parseDomainListEnv(raw: string | undefined): string[] {
  if (!raw || raw.trim() === '') {
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const normalized = normalizeDomainPattern(trimmed);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

function stripTrailingDots(raw: string): string {
  let end = raw.length;
  while (end > 0 && raw.charCodeAt(end - 1) === 46) {
    end -= 1;
  }
  return end === raw.length ? raw : raw.slice(0, end);
}

export function matchesDomainPattern(hostname: string, pattern: string): boolean {
  const normalizedHost = stripTrailingDots(hostname.trim().toLowerCase());
  const normalizedPattern = stripTrailingDots(pattern.trim().toLowerCase());
  if (!normalizedHost || !normalizedPattern) return false;

  if (normalizedPattern === '*') {
    return true;
  }
  if (normalizedPattern.startsWith('*.')) {
    const suffix = normalizedPattern.slice(1); // ".example.com"
    return normalizedHost.endsWith(suffix) && normalizedHost.length > suffix.length;
  }
  return normalizedHost === normalizedPattern;
}

export function assertEgressDomainAllowed(
  hostname: string,
  policy: OutboundEgressPolicy | undefined,
): void {
  if (!policy) return;
  const normalizedHost = stripTrailingDots(hostname.trim().toLowerCase());
  if (!normalizedHost) return;

  if (policy.deniedDomains.some((pattern) => matchesDomainPattern(normalizedHost, pattern))) {
    throw new HttpError(
      400,
      'validation_error',
      `Host "${normalizedHost}" is blocked by outbound egress denylist`,
      { reason: 'egress_denied', hostname: normalizedHost },
    );
  }

  if (
    policy.allowedDomains.length > 0 &&
    !policy.allowedDomains.some((pattern) => matchesDomainPattern(normalizedHost, pattern))
  ) {
    throw new HttpError(
      400,
      'validation_error',
      `Host "${normalizedHost}" is not permitted by outbound egress allowlist`,
      { reason: 'egress_denied', hostname: normalizedHost },
    );
  }
}

// ---------------------------------------------------------------------------
// 4. Signed Double-Submit CSRF Tokens & Multi-Layer CSRF Guard
// ---------------------------------------------------------------------------

export function signCsrfToken(
  secret: string,
  options: { ttlSeconds?: number; nowMs?: number } = {},
): string {
  const nonce = crypto.randomBytes(16).toString('base64url');
  const ttl = Math.max(60, Math.floor(options.ttlSeconds ?? DEFAULT_CSRF_TTL_SECONDS));
  const exp = Math.floor((options.nowMs ?? Date.now()) / 1000) + ttl;
  const payload = `${nonce}.${exp}`;
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${CSRF_TOKEN_DOMAIN}:${payload}`)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyCsrfToken(
  token: string | undefined,
  secret: string,
  nowMs: number = Date.now(),
): boolean {
  if (!token || !secret) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [nonce, expStr, providedSig] = parts as [string, string, string];
  if (!nonce || !expStr || !providedSig) return false;
  const exp = Number(expStr);
  if (!Number.isInteger(exp)) return false;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${CSRF_TOKEN_DOMAIN}:${nonce}.${expStr}`)
    .digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return false;
  }

  const nowSec = Math.floor(nowMs / 1000);
  return exp > nowSec;
}

export function parseCookieHeader(cookieHeader: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      map.set(key, decodeURIComponent(rawVal));
    } catch {
      map.set(key, rawVal);
    }
  }
  return map;
}

export function buildCsrfCookieHeader(
  token: string,
  options: { secure: boolean; maxAgeSeconds?: number },
): string {
  const maxAge = Math.max(60, Math.floor(options.maxAgeSeconds ?? DEFAULT_CSRF_TTL_SECONDS));
  const secureAttr = options.secure ? '; Secure' : '';
  return `${CSRF_COOKIE_NAME}=${token}; Max-Age=${maxAge}; Path=/; SameSite=Lax${secureAttr}`;
}

function appendSetCookieHeader(reply: FastifyReply, cookieHeader: string): void {
  const existing = reply.getHeader('set-cookie');
  if (!existing) {
    reply.header('set-cookie', cookieHeader);
    return;
  }
  if (Array.isArray(existing)) {
    reply.header('set-cookie', [...existing.map(String), cookieHeader]);
    return;
  }
  reply.header('set-cookie', [String(existing), cookieHeader]);
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isCsrfExemptPath(url: string): boolean {
  const pathOnly = url.split('?')[0] ?? url;
  // Dedicated Bearer-token / OAuth2 client-credential endpoints do not use cookie auth
  if (
    pathOnly.startsWith('/v1/') ||
    pathOnly === '/scim/v2' ||
    pathOnly.startsWith('/scim/v2/') ||
    pathOnly === '/oauth/token' ||
    pathOnly === '/oauth/revoke' ||
    pathOnly === '/host-admin' ||
    pathOnly.startsWith('/host-admin/')
  ) {
    return true;
  }
  // SAML 2.0 ACS receives cross-site IdP POSTs authenticated by XML-DSig + assertion replay guard
  if (/^\/api\/auth\/sso\/saml\/[^/]+\/acs$/.test(pathOnly)) {
    return true;
  }
  return false;
}

function hasSessionCookie(cookies: Map<string, string>): boolean {
  return (
    cookies.has('better-auth.session_token') || cookies.has('__Secure-better-auth.session_token')
  );
}

function isRequestHttps(request: FastifyRequest, authBaseUrl: string): boolean {
  if (request.protocol === 'https') return true;
  const socket = request.raw.socket as { encrypted?: boolean } | undefined;
  if (socket?.encrypted) return true;
  if (authBaseUrl.trim().toLowerCase().startsWith('https://')) {
    const proto = request.headers['x-forwarded-proto'];
    if (typeof proto === 'string' && proto.split(',')[0]?.trim().toLowerCase() === 'https') {
      return true;
    }
  }
  return false;
}

function getRequestSelfOrigin(request: FastifyRequest): string | null {
  const host = request.headers.host;
  if (!host || typeof host !== 'string') return null;
  const proto = request.protocol === 'https' ? 'https' : 'http';
  return tryNormalizeOrigin(`${proto}://${host}`);
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function buildDefaultCspForPath(pathOnly: string, usercontentOrigin?: string): string {
  if (pathOnly === '/docs/api' || pathOnly.startsWith('/docs/api/')) {
    return "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'";
  }
  if (pathOnly.startsWith('/public/')) {
    const mediaExtra = usercontentOrigin ? ` ${usercontentOrigin}` : '';
    return `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:${mediaExtra}; media-src 'self' blob:${mediaExtra}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`;
  }
  return "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
}

// ---------------------------------------------------------------------------
// 5. Fastify Registration (`registerHttpHardening`)
// ---------------------------------------------------------------------------

export async function registerHttpHardening(
  app: FastifyInstance,
  options: HttpHardeningOptions,
): Promise<{
  allowedOrigins: readonly string[];
  setBearerVerifier: (verifier: BearerTokenVerifier) => void;
}> {
  const allowNativeClients = options.allowNativeClients !== false;
  let bearerVerifier: BearerTokenVerifier | undefined = options.verifyBearerToken;

  const allowedOrigins = resolveCorsAllowedOrigins({
    ...(options.corsAllowedOrigins ? { configuredOrigins: options.corsAllowedOrigins } : {}),
    authBaseUrl: options.authBaseUrl,
    ...(options.authTrustedOrigins ? { authTrustedOrigins: options.authTrustedOrigins } : {}),
    nodeEnv: options.nodeEnv,
    allowNativeClients,
  });
  const allowedOriginSet = new Set<string>(allowedOrigins);

  const allowCidrs = (options.ipAllowlist ?? []).map(parseCidrRule);
  const denyCidrs = (options.ipDenylist ?? []).map(parseCidrRule);
  const hstsMaxAge = options.hstsMaxAgeSeconds ?? DEFAULT_HSTS_MAX_AGE_SECONDS;
  const nowFn = options.now ?? (() => Date.now());
  const useSecureCookies = options.authBaseUrl.trim().toLowerCase().startsWith('https://');

  // 1. Strict CORS Allowlist (replaces permissive `origin: true, credentials: true`)
  await app.register(cors, {
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-CSRF-Token',
      'X-Host-Admin-Token',
      'X-Yesson-Host-Ipc',
      'X-Workspace-Id',
      'X-Block-Id',
      'X-Filename',
      'X-Public-Link',
      'X-Actor-Id',
      'Notion-Version',
      'If-None-Match',
      'Range',
    ],
    exposedHeaders: ['X-CSRF-Token', 'ETag', 'Content-Range', 'Accept-Ranges'],
    origin: (origin, cb) => {
      if (!origin) {
        cb(null, false);
        return;
      }
      const normalized = tryNormalizeOrigin(origin);
      if (normalized && allowedOriginSet.has(normalized)) {
        cb(null, true);
        return;
      }
      cb(null, false);
    },
  });

  // 2. IP Allowlist / Denylist CIDR middleware (uses Fastify `request.ip`, honoring `TRUST_PROXY`)
  if (allowCidrs.length > 0 || denyCidrs.length > 0) {
    app.addHook('onRequest', async (request) => {
      const clientIp = request.ip;
      if (denyCidrs.length > 0 && ipMatchesAnyCidr(clientIp, denyCidrs)) {
        throw new HttpError(403, 'forbidden', 'Client IP address is blocked by denylist', {
          reason: 'ip_blocked',
        });
      }
      if (allowCidrs.length > 0 && !ipMatchesAnyCidr(clientIp, allowCidrs)) {
        throw new HttpError(403, 'forbidden', 'Client IP address is not in allowlist', {
          reason: 'ip_not_allowed',
        });
      }
    });
  }

  // 3. Dedicated CSRF token endpoint (issues signed double-submit cookie + JSON token)
  app.get('/api/auth/csrf', async (request, reply) => {
    const cookies = parseCookieHeader(request.headers.cookie);
    const existing = cookies.get(CSRF_COOKIE_NAME);
    const token =
      existing && verifyCsrfToken(existing, options.authSecret, nowFn())
        ? existing
        : signCsrfToken(options.authSecret, { nowMs: nowFn() });

    const secure = useSecureCookies || isRequestHttps(request, options.authBaseUrl);
    appendSetCookieHeader(reply, buildCsrfCookieHeader(token, { secure }));
    reply.header('X-CSRF-Token', token);
    reply.header('Cache-Control', 'no-store');
    return reply.status(200).send({ csrf_token: token });
  });

  // 4. Multi-Layer CSRF Enforcement on cookie-authenticated mutating routes
  app.addHook('preHandler', async (request) => {
    const method = request.method.toUpperCase();
    if (!MUTATING_METHODS.has(method)) {
      return;
    }
    if (isCsrfExemptPath(request.url)) {
      return;
    }

    const cookies = parseCookieHeader(request.headers.cookie);
    const hasCookieSession = hasSessionCookie(cookies);
    const cookieAuthenticated = hasCookieSession;

    const rawSecFetchSite = request.headers['sec-fetch-site'];
    const secFetchSite =
      typeof rawSecFetchSite === 'string' ? rawSecFetchSite.trim().toLowerCase() : undefined;
    const rawOrigin = request.headers.origin;
    const originHeader = typeof rawOrigin === 'string' ? rawOrigin.trim() : undefined;
    const rawReferer = request.headers.referer;
    const refererHeader = typeof rawReferer === 'string' ? rawReferer.trim() : undefined;
    const rawCsrfHeader = request.headers[CSRF_HEADER_NAME];
    const csrfHeader =
      typeof rawCsrfHeader === 'string'
        ? rawCsrfHeader.trim()
        : Array.isArray(rawCsrfHeader)
          ? rawCsrfHeader[0]?.trim()
          : undefined;
    const rawAuthorization = request.headers.authorization;
    const hasBearerHeader =
      typeof rawAuthorization === 'string' &&
      rawAuthorization.trim().toLowerCase().startsWith('bearer ') &&
      rawAuthorization.trim().length > 7;

    const selfOrigin = getRequestSelfOrigin(request);
    const isOriginTrusted = (candidate: string | null): boolean => {
      if (!candidate) return false;
      if (allowedOriginSet.has(candidate)) return true;
      if (selfOrigin && candidate === selfOrigin) return true;
      return false;
    };

    // Layer A: Sec-Fetch-Site validation (always enforced when header is present)
    if (secFetchSite) {
      if (secFetchSite === 'cross-site') {
        const normalizedOrigin = tryNormalizeOrigin(originHeader);
        const isAllowlistedNativeOrigin =
          allowNativeClients &&
          normalizedOrigin !== null &&
          isNativeTauriOrigin(normalizedOrigin) &&
          allowedOriginSet.has(normalizedOrigin);
        let hasVerifiedBearer = false;
        if (!hasCookieSession && hasBearerHeader) {
          if (request.authSession) {
            hasVerifiedBearer = true;
          } else if (bearerVerifier) {
            hasVerifiedBearer = await bearerVerifier(request);
          }
        }
        const allowCrossSiteNativeOrBearer =
          !hasCookieSession && (hasVerifiedBearer || isAllowlistedNativeOrigin);
        if (!allowCrossSiteNativeOrBearer) {
          throw new HttpError(
            403,
            'forbidden',
            'Cross-site state-changing request rejected (CSRF)',
            {
              reason: 'csrf_sec_fetch_site',
            },
          );
        }
      }
      if (secFetchSite === 'same-site') {
        const normalizedOrigin = tryNormalizeOrigin(originHeader);
        if (!isOriginTrusted(normalizedOrigin)) {
          throw new HttpError(
            403,
            'forbidden',
            'Same-site request from non-allowlisted origin rejected (CSRF)',
            { reason: 'csrf_sec_fetch_site' },
          );
        }
      }
    }

    // Layer B: Origin / Referer validation (always enforced when header is present)
    if (originHeader !== undefined) {
      const normalizedOrigin = tryNormalizeOrigin(originHeader);
      if (!isOriginTrusted(normalizedOrigin)) {
        throw new HttpError(403, 'forbidden', 'Origin header is not allowed (CSRF)', {
          reason: 'csrf_origin_mismatch',
        });
      }
    } else if (refererHeader !== undefined) {
      let refererOrigin: string | null = null;
      try {
        refererOrigin = tryNormalizeOrigin(new URL(refererHeader).origin);
      } catch {
        refererOrigin = null;
      }
      if (!isOriginTrusted(refererOrigin)) {
        throw new HttpError(403, 'forbidden', 'Referer origin is not allowed (CSRF)', {
          reason: 'csrf_referer_mismatch',
        });
      }
    }

    // Layer C: Signed double-submit CSRF token on cookie-authenticated mutations
    if (!cookieAuthenticated) {
      return;
    }

    const hasBrowserOrCsrfContext =
      originHeader !== undefined ||
      refererHeader !== undefined ||
      secFetchSite !== undefined ||
      csrfHeader !== undefined;

    if (!options.csrfRequireDoubleSubmit && !hasBrowserOrCsrfContext) {
      return;
    }

    const csrfCookie = cookies.get(CSRF_COOKIE_NAME);
    if (
      !csrfCookie ||
      !csrfHeader ||
      !constantTimeEquals(csrfCookie, csrfHeader) ||
      !verifyCsrfToken(csrfCookie, options.authSecret, nowFn())
    ) {
      throw new HttpError(403, 'forbidden', 'Missing or invalid CSRF token', {
        reason: 'csrf_token_invalid',
      });
    }
  });

  // 5. Global Security Headers + Automatic Signed CSRF Cookie Issuance
  app.addHook('onSend', async (request, reply, payload) => {
    const pathOnly = request.url.split('?')[0] ?? request.url;

    // Preserve route-specific headers (such as blobs.ts sandbox CSP)
    if (!reply.getHeader('x-content-type-options')) {
      reply.header('X-Content-Type-Options', 'nosniff');
    }
    if (!reply.getHeader('x-frame-options')) {
      reply.header('X-Frame-Options', 'DENY');
    }
    if (!reply.getHeader('referrer-policy')) {
      reply.header(
        'Referrer-Policy',
        pathOnly.startsWith('/internal/blobs/') ? 'no-referrer' : 'strict-origin-when-cross-origin',
      );
    }
    if (!reply.getHeader('permissions-policy')) {
      reply.header(
        'Permissions-Policy',
        'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()',
      );
    }
    if (!reply.getHeader('content-security-policy')) {
      reply.header(
        'Content-Security-Policy',
        buildDefaultCspForPath(pathOnly, options.usercontentOrigin),
      );
    }

    // HSTS strictly on HTTPS
    if (
      isRequestHttps(request, options.authBaseUrl) &&
      !reply.getHeader('strict-transport-security')
    ) {
      reply.header('Strict-Transport-Security', `max-age=${hstsMaxAge}; includeSubDomains`);
    }

    // Always append Vary: Origin so intermediaries never cache CORS responses across origins
    const existingVary = reply.getHeader('vary');
    if (!existingVary) {
      reply.header('Vary', 'Origin');
    } else {
      const varyStr = Array.isArray(existingVary) ? existingVary.join(', ') : String(existingVary);
      if (!varyStr.toLowerCase().includes('origin')) {
        reply.header('Vary', `${varyStr}, Origin`);
      }
    }

    // Automatically mint/refresh the signed double-submit CSRF cookie on session/auth responses
    if (pathOnly !== '/api/auth/csrf') {
      const cookies = parseCookieHeader(request.headers.cookie);
      const existingCsrf = cookies.get(CSRF_COOKIE_NAME);
      const hasValidCsrf =
        existingCsrf !== undefined && verifyCsrfToken(existingCsrf, options.authSecret, nowFn());

      const setCookieRaw = reply.getHeader('set-cookie');
      const settingSessionCookie =
        typeof setCookieRaw === 'string'
          ? setCookieRaw.includes('better-auth.session_token=')
          : Array.isArray(setCookieRaw)
            ? setCookieRaw.some((v) => String(v).includes('better-auth.session_token='))
            : false;

      const isSafeSessionProbe =
        request.method === 'GET' &&
        (pathOnly === '/api/auth/session' ||
          pathOnly === '/api/auth/bootstrap/status' ||
          hasSessionCookie(cookies));

      if (!hasValidCsrf && (settingSessionCookie || isSafeSessionProbe)) {
        const token = signCsrfToken(options.authSecret, { nowMs: nowFn() });
        const secure = useSecureCookies || isRequestHttps(request, options.authBaseUrl);
        appendSetCookieHeader(reply, buildCsrfCookieHeader(token, { secure }));
        reply.header('X-CSRF-Token', token);
      }
    }

    return payload;
  });

  return {
    allowedOrigins,
    setBearerVerifier: (verifier: BearerTokenVerifier) => {
      bearerVerifier = verifier;
    },
  };
}
