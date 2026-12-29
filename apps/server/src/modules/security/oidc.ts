import crypto from 'node:crypto';
import type { SsoPreset } from '@yesson/contracts';
import { HttpError } from '../blocks/errors.js';
import { type DnsResolver, type FetchLike, validateExternalUrl } from '../media/ssrf.js';
import { type OutboundEgressPolicy, assertEgressDomainAllowed } from './http-hardening.js';

export interface OidcDiscoveryDocument {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string | undefined;
  jwks_uri: string;
}

export interface OidcRuntimeOptions {
  fetchFn?: FetchLike;
  resolveDns?: DnsResolver;
  egressPolicy?: OutboundEgressPolicy;
  allowPrivateSsoUrls?: boolean;
}

export interface VerifiedOidcClaims {
  sub: string;
  email: string;
  name: string;
  avatar_url: string | null;
  email_verified: boolean;
}

export function resolveDefaultIssuerForPreset(preset: SsoPreset): string | null {
  switch (preset) {
    case 'google_workspace':
      return 'https://accounts.google.com';
    default:
      return null;
  }
}

const MAX_OIDC_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

async function validateOidcEndpointUrl(
  url: string,
  opts: OidcRuntimeOptions,
  label: string,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new HttpError(400, 'validation_error', `Invalid OIDC ${label} URL format`, {
      reason: 'invalid_url',
    });
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new HttpError(400, 'validation_error', `OIDC ${label} must use http: or https: scheme`, {
      reason: 'invalid_url_scheme',
    });
  }
  if (!opts.allowPrivateSsoUrls) {
    await validateExternalUrl(url, {
      ...(opts.resolveDns ? { resolveDns: opts.resolveDns } : {}),
      ...(opts.egressPolicy ? { egressPolicy: opts.egressPolicy } : {}),
      ...(opts.fetchFn && !opts.resolveDns ? { skipDnsLookup: true } : {}),
    });
  } else if (opts.egressPolicy) {
    assertEgressDomainAllowed(parsed.hostname, opts.egressPolicy);
  }
  return parsed;
}

async function guardedFetch(
  url: string,
  init: RequestInit | undefined,
  opts: OidcRuntimeOptions,
): Promise<Response> {
  const fetchFn: FetchLike = opts.fetchFn ?? ((u, i) => fetch(u, i));
  let currentUrl = url;
  let currentInit: RequestInit = { ...(init ?? {}), redirect: 'manual' };

  for (let hop = 0; hop <= MAX_OIDC_REDIRECTS; hop += 1) {
    const currentParsed = await validateOidcEndpointUrl(currentUrl, opts, 'endpoint');
    const response = await fetchFn(currentUrl, currentInit);

    if (!REDIRECT_STATUSES.has(response.status)) {
      return response;
    }

    const location = response.headers.get('location');
    if (!location) {
      throw new HttpError(
        502,
        'service_unavailable',
        'OIDC endpoint returned redirect without Location header',
      );
    }

    if (hop >= MAX_OIDC_REDIRECTS) {
      throw new HttpError(
        502,
        'service_unavailable',
        `OIDC endpoint exceeded maximum redirects (${MAX_OIDC_REDIRECTS})`,
      );
    }

    let nextParsed: URL;
    try {
      nextParsed = new URL(location, currentParsed);
    } catch {
      throw new HttpError(400, 'validation_error', 'Invalid OIDC redirect Location URL', {
        reason: 'invalid_url',
      });
    }

    const nextHeaders = new Headers(currentInit.headers);
    if (nextParsed.origin !== currentParsed.origin) {
      nextHeaders.delete('authorization');
    }

    const method = (currentInit.method ?? 'GET').toUpperCase();
    const shouldSwitchToGet =
      (response.status === 301 || response.status === 302 || response.status === 303) &&
      method !== 'GET' &&
      method !== 'HEAD';

    currentInit = {
      ...currentInit,
      redirect: 'manual',
      headers: nextHeaders,
      ...(shouldSwitchToGet ? { method: 'GET', body: null } : {}),
    };
    currentUrl = nextParsed.toString();
  }

  throw new HttpError(502, 'service_unavailable', 'OIDC redirect resolution failed');
}

export async function discoverOidcConfiguration(
  issuerUrl: string,
  opts: OidcRuntimeOptions = {},
): Promise<OidcDiscoveryDocument> {
  const trimmed = issuerUrl.replace(/\/+$/, '');
  const discoveryUrl = `${trimmed}/.well-known/openid-configuration`;

  const response = await guardedFetch(
    discoveryUrl,
    { headers: { accept: 'application/json' } },
    opts,
  );
  if (!response.ok) {
    throw new HttpError(
      502,
      'service_unavailable',
      `OIDC discovery failed with HTTP ${response.status} at ${discoveryUrl}`,
    );
  }

  const doc = (await response.json()) as Record<string, unknown>;
  const issuer = typeof doc['issuer'] === 'string' ? doc['issuer'] : trimmed;
  const authEndpoint = doc['authorization_endpoint'];
  const tokenEndpoint = doc['token_endpoint'];
  const jwksUri = doc['jwks_uri'];
  const userinfoEndpoint =
    typeof doc['userinfo_endpoint'] === 'string' ? doc['userinfo_endpoint'] : undefined;

  if (
    typeof authEndpoint !== 'string' ||
    typeof tokenEndpoint !== 'string' ||
    typeof jwksUri !== 'string'
  ) {
    throw new HttpError(
      502,
      'service_unavailable',
      'OIDC discovery document is missing required endpoints (authorization_endpoint, token_endpoint, jwks_uri)',
    );
  }

  // Validate all discovered OIDC endpoints (including authorization_endpoint) against SSRF & scheme rules (BUG-031)
  await validateOidcEndpointUrl(authEndpoint, opts, 'authorization_endpoint');
  await validateOidcEndpointUrl(tokenEndpoint, opts, 'token_endpoint');
  await validateOidcEndpointUrl(jwksUri, opts, 'jwks_uri');
  if (userinfoEndpoint) {
    await validateOidcEndpointUrl(userinfoEndpoint, opts, 'userinfo_endpoint');
  }

  return {
    issuer,
    authorization_endpoint: authEndpoint,
    token_endpoint: tokenEndpoint,
    userinfo_endpoint: userinfoEndpoint,
    jwks_uri: jwksUri,
  };
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier, 'ascii')
    .digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function buildOidcAuthorizationUrl(params: {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  scopes: string;
  state: string;
  nonce: string;
  codeChallenge: string;
}): string {
  let url: URL;
  try {
    url = new URL(params.authorizationEndpoint);
  } catch {
    throw new HttpError(400, 'validation_error', 'Invalid OIDC authorization_endpoint URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new HttpError(
      400,
      'validation_error',
      'OIDC authorization_endpoint must use http: or https: scheme',
    );
  }
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', params.scopes);
  url.searchParams.set('state', params.state);
  url.searchParams.set('nonce', params.nonce);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

const ALLOWED_ASYMMETRIC_ALGS: Record<
  string,
  { nodeAlg: string; isEcdsa: boolean; isPss: boolean }
> = {
  RS256: { nodeAlg: 'RSA-SHA256', isEcdsa: false, isPss: false },
  RS384: { nodeAlg: 'RSA-SHA384', isEcdsa: false, isPss: false },
  RS512: { nodeAlg: 'RSA-SHA512', isEcdsa: false, isPss: false },
  PS256: { nodeAlg: 'SHA256', isEcdsa: false, isPss: true },
  PS384: { nodeAlg: 'SHA384', isEcdsa: false, isPss: true },
  PS512: { nodeAlg: 'SHA512', isEcdsa: false, isPss: true },
  ES256: { nodeAlg: 'SHA256', isEcdsa: true, isPss: false },
  ES384: { nodeAlg: 'SHA384', isEcdsa: true, isPss: false },
  ES512: { nodeAlg: 'SHA512', isEcdsa: true, isPss: false },
};

function decodeBase64UrlJson<T>(segment: string, label: string): T {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as T;
  } catch {
    throw new HttpError(401, 'unauthorized', `Malformed OIDC JWT ${label}`);
  }
}

export async function verifyOidcIdToken(params: {
  idToken: string;
  jwksUri: string;
  expectedIssuer: string;
  expectedClientId: string;
  expectedNonce: string;
  now?: Date;
  opts?: OidcRuntimeOptions;
}): Promise<Record<string, unknown>> {
  const parts = params.idToken.split('.');
  if (parts.length !== 3) {
    throw new HttpError(401, 'unauthorized', 'Invalid OIDC id_token JWT format');
  }
  const [headerB64, payloadB64, signatureB64] = parts as [string, string, string];
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64, 'header');
  const payload = decodeBase64UrlJson<Record<string, unknown>>(payloadB64, 'payload');

  const algSpec = header.alg ? ALLOWED_ASYMMETRIC_ALGS[header.alg] : undefined;
  if (!algSpec) {
    throw new HttpError(
      401,
      'unauthorized',
      `Unsupported or disallowed OIDC id_token signing algorithm: ${header.alg ?? 'none'}`,
    );
  }

  const jwksRes = await guardedFetch(
    params.jwksUri,
    { headers: { accept: 'application/json' } },
    params.opts ?? {},
  );
  if (!jwksRes.ok) {
    throw new HttpError(
      502,
      'service_unavailable',
      `Failed to fetch OIDC JWKS (${jwksRes.status})`,
    );
  }

  const jwksBody = (await jwksRes.json()) as { keys?: Array<Record<string, unknown>> };
  const keys = Array.isArray(jwksBody.keys) ? jwksBody.keys : [];
  if (keys.length === 0) {
    throw new HttpError(401, 'unauthorized', 'OIDC JWKS returned no signing keys');
  }

  const candidateKeys = header.kid
    ? keys.filter((k) => k['kid'] === header.kid)
    : keys.filter((k) => !k['use'] || k['use'] === 'sig');

  if (candidateKeys.length === 0) {
    throw new HttpError(401, 'unauthorized', 'No matching signing key found in OIDC JWKS');
  }

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'ascii');
  const signature = Buffer.from(signatureB64, 'base64url');

  let verified = false;
  for (const jwk of candidateKeys) {
    try {
      const publicKey = crypto.createPublicKey({
        key: jwk as unknown as crypto.JsonWebKey,
        format: 'jwk',
      });
      if (algSpec.isEcdsa) {
        verified = crypto.verify(
          algSpec.nodeAlg,
          signingInput,
          { key: publicKey, dsaEncoding: 'ieee-p1363' },
          signature,
        );
      } else if (algSpec.isPss) {
        verified = crypto.verify(
          algSpec.nodeAlg,
          signingInput,
          { key: publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING },
          signature,
        );
      } else {
        const verifier = crypto.createVerify(algSpec.nodeAlg);
        verifier.update(signingInput);
        verifier.end();
        verified = verifier.verify(publicKey, signature);
      }
      if (verified) break;
    } catch {
      continue;
    }
  }

  if (!verified) {
    throw new HttpError(401, 'unauthorized', 'OIDC id_token signature verification failed');
  }

  // Validate standard claims: iss, aud, exp, nbf, nonce
  const normExpectedIss = params.expectedIssuer.replace(/\/+$/, '');
  const actualIss = typeof payload['iss'] === 'string' ? payload['iss'].replace(/\/+$/, '') : '';
  if (actualIss !== normExpectedIss) {
    throw new HttpError(401, 'unauthorized', 'OIDC id_token issuer mismatch');
  }

  const aud = payload['aud'];
  const audMatch =
    aud === params.expectedClientId ||
    (Array.isArray(aud) && aud.includes(params.expectedClientId));
  if (!audMatch) {
    throw new HttpError(401, 'unauthorized', 'OIDC id_token audience mismatch');
  }

  const nowSec = Math.floor((params.now ?? new Date()).getTime() / 1000);
  const skewSec = 60;
  if (typeof payload['exp'] !== 'number' || nowSec > payload['exp'] + skewSec) {
    throw new HttpError(401, 'unauthorized', 'OIDC id_token has expired');
  }
  if (typeof payload['nbf'] === 'number' && nowSec + skewSec < payload['nbf']) {
    throw new HttpError(401, 'unauthorized', 'OIDC id_token is not yet valid');
  }
  if (payload['nonce'] !== params.expectedNonce) {
    throw new HttpError(401, 'unauthorized', 'OIDC id_token nonce mismatch');
  }

  return payload;
}

export async function exchangeOidcCodeAndVerify(params: {
  tokenEndpoint: string;
  jwksUri: string;
  userinfoEndpoint?: string | null;
  issuer: string;
  clientId: string;
  clientSecret?: string | null;
  redirectUri: string;
  code: string;
  codeVerifier: string;
  expectedNonce: string;
  opts?: OidcRuntimeOptions;
}): Promise<VerifiedOidcClaims> {
  const form = new URLSearchParams();
  form.set('grant_type', 'authorization_code');
  form.set('code', params.code);
  form.set('redirect_uri', params.redirectUri);
  form.set('client_id', params.clientId);
  form.set('code_verifier', params.codeVerifier);
  if (params.clientSecret) {
    form.set('client_secret', params.clientSecret);
  }

  const tokenRes = await guardedFetch(
    params.tokenEndpoint,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: form.toString(),
    },
    params.opts ?? {},
  );

  if (!tokenRes.ok) {
    throw new HttpError(
      401,
      'unauthorized',
      `OIDC token exchange failed with HTTP ${tokenRes.status}`,
    );
  }

  const tokenData = (await tokenRes.json()) as {
    id_token?: string;
    access_token?: string;
  };

  if (!tokenData.id_token) {
    throw new HttpError(401, 'unauthorized', 'OIDC token endpoint did not return an id_token');
  }

  const claims = await verifyOidcIdToken({
    idToken: tokenData.id_token,
    jwksUri: params.jwksUri,
    expectedIssuer: params.issuer,
    expectedClientId: params.clientId,
    expectedNonce: params.expectedNonce,
    ...(params.opts ? { opts: params.opts } : {}),
  });

  let email = typeof claims['email'] === 'string' ? claims['email'].trim().toLowerCase() : '';
  let name = typeof claims['name'] === 'string' ? claims['name'].trim() : '';
  let avatarUrl = typeof claims['picture'] === 'string' ? claims['picture'] : null;
  let emailVerified = claims['email_verified'] === true;

  if ((!email || !name) && params.userinfoEndpoint && tokenData.access_token) {
    const uiRes = await guardedFetch(
      params.userinfoEndpoint,
      {
        headers: {
          authorization: `Bearer ${tokenData.access_token}`,
          accept: 'application/json',
        },
      },
      params.opts ?? {},
    );
    if (uiRes.ok) {
      const ui = (await uiRes.json()) as Record<string, unknown>;
      if (!email && typeof ui['email'] === 'string') {
        email = ui['email'].trim().toLowerCase();
      }
      if (!name && typeof ui['name'] === 'string') {
        name = ui['name'].trim();
      }
      if (!avatarUrl && typeof ui['picture'] === 'string') {
        avatarUrl = ui['picture'];
      }
      if (!emailVerified && ui['email_verified'] === true) {
        emailVerified = true;
      }
    }
  }

  const sub = typeof claims['sub'] === 'string' ? claims['sub'] : '';
  if (!sub || !email) {
    throw new HttpError(401, 'unauthorized', 'OIDC claims are missing sub or email');
  }

  return {
    sub,
    email,
    name: name || email.split('@')[0] || 'SSO User',
    avatar_url: avatarUrl,
    email_verified: emailVerified,
  };
}
