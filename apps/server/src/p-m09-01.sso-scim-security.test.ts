import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createUuidV7 } from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { SecurityPolicyService } from './modules/security/policy-service.js';
import { buildEnvelopedRsaSha256SignatureXml } from './modules/security/saml.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

// ---------------------------------------------------------------------------
// Minimal Pure-Node DER Self-Signed X.509 v3 Certificate Generator (Zero OpenSSL)
// ---------------------------------------------------------------------------

function derLen(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
}

function derSeq(...items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(...items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items));
}

function derInt(value: Buffer | number): Buffer {
  const buf = typeof value === 'number' ? Buffer.from([value]) : value;
  const padded = buf[0]! & 0x80 ? Buffer.concat([Buffer.from([0x00]), buf]) : buf;
  return derTag(0x02, padded);
}

function derOid(oid: string): Buffer {
  const parts = oid.split('.').map(Number);
  const out: number[] = [parts[0]! * 40 + parts[1]!];
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i]!;
    const stack: number[] = [v & 0x7f];
    v >>= 7;
    while (v > 0) {
      stack.unshift((v & 0x7f) | 0x80);
      v >>= 7;
    }
    out.push(...stack);
  }
  return derTag(0x06, Buffer.from(out));
}

function derBitString(buf: Buffer): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function derUtcTime(date: Date): Buffer {
  const yy = String(date.getUTCFullYear()).slice(-2);
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mi = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return derTag(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, 'ascii'));
}

function generateSelfSignedRsaX509(cn = 'mock-idp.yesson.test'): {
  privateKeyPem: string;
  certificatePem: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

  const sha256WithRsaAlg = derSeq(derOid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00]));
  const name = derSeq(derSet(derSeq(derOid('2.5.4.3'), derTag(0x0c, Buffer.from(cn, 'utf8')))));
  const now = new Date();
  const notBefore = new Date(now.getTime() - 60_000);
  const notAfter = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);

  const tbs = derSeq(
    derTag(0xa0, derInt(2)), // v3
    derInt(crypto.randomBytes(8)),
    sha256WithRsaAlg,
    name,
    derSeq(derUtcTime(notBefore), derUtcTime(notAfter)),
    name,
    spkiDer,
  );

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(tbs);
  signer.end();
  const sig = signer.sign(privateKey);

  const certDer = derSeq(tbs, sha256WithRsaAlg, derBitString(sig));
  const b64 = certDer
    .toString('base64')
    .match(/.{1,64}/g)!
    .join('\n');
  const certificatePem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----`;

  // Sanity check with Node's X509Certificate parser
  new crypto.X509Certificate(certificatePem);
  return { privateKeyPem, certificatePem };
}

function extractCookieHeader(setCookie: string | string[] | undefined): string {
  const arr = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  return arr
    .map((c) => c.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ');
}

function signJwtRs256(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKey: crypto.KeyObject,
): string {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${h}.${p}`);
  signer.end();
  const sig = signer.sign(privateKey).toString('base64url');
  return `${h}.${p}.${sig}`;
}

describe('P-M09-01 — SAML 2.0 & OIDC SSO, SCIM 2.0 Provisioning, Domain Controls & Security Toggles', () => {
  let app: FastifyInstance;
  let oidcServer: http.Server;
  let oidcIssuerUrl: string;
  let oidcKeyPair: crypto.KeyPairKeyObjectResult;
  const oidcExpectedCodes = new Map<
    string,
    {
      nonce: string;
      codeChallenge: string;
      email: string;
      name: string;
      sub: string;
      tamperSig?: boolean;
    }
  >();

  let workspaceAId: string;
  let workspaceBId: string;
  let ownerUserId: string;
  let memberUserId: string;
  let ownerEmail: string;
  let memberEmail: string;

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);

    // Spin up in-process mock OIDC IdP (supports discovery, JWKS, PKCE S256 token exchange & userinfo)
    oidcKeyPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const publicJwk = {
      ...(oidcKeyPair.publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
      kid: 'mock-oidc-key-1',
      use: 'sig',
      alg: 'RS256',
    };

    oidcServer = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/.well-known/openid-configuration') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            issuer: oidcIssuerUrl,
            authorization_endpoint: `${oidcIssuerUrl}/authorize`,
            token_endpoint: `${oidcIssuerUrl}/token`,
            userinfo_endpoint: `${oidcIssuerUrl}/userinfo`,
            jwks_uri: `${oidcIssuerUrl}/jwks`,
          }),
        );
        return;
      }

      if (req.method === 'GET' && url.pathname === '/jwks') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ keys: [publicJwk] }));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/token') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
          const code = form.get('code') ?? '';
          const codeVerifier = form.get('code_verifier') ?? '';
          const clientId = form.get('client_id') ?? '';
          const record = oidcExpectedCodes.get(code);
          if (!record) {
            res.writeHead(400, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'invalid_grant' }));
            return;
          }
          const computedChallenge = crypto
            .createHash('sha256')
            .update(codeVerifier, 'ascii')
            .digest('base64url');
          if (computedChallenge !== record.codeChallenge) {
            res.writeHead(400, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'invalid_grant', error_description: 'PKCE mismatch' }));
            return;
          }

          const nowSec = Math.floor(Date.now() / 1000);
          let idToken = signJwtRs256(
            { alg: 'RS256', typ: 'JWT', kid: 'mock-oidc-key-1' },
            {
              iss: oidcIssuerUrl,
              sub: record.sub,
              aud: clientId,
              exp: nowSec + 300,
              iat: nowSec,
              nonce: record.nonce,
              email: record.email,
              email_verified: true,
              name: record.name,
            },
            oidcKeyPair.privateKey,
          );
          if (record.tamperSig) {
            idToken = `${idToken.slice(0, -4)}AAAA`;
          }

          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              access_token: `mock-access-${code}`,
              token_type: 'Bearer',
              id_token: idToken,
            }),
          );
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/userinfo') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({ sub: 'oidc-user', email: 'fallback@acme.test', name: 'OIDC User' }),
        );
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((resolve) => {
      oidcServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = oidcServer.address() as AddressInfo;
    oidcIssuerUrl = `http://127.0.0.1:${addr.port}`;

    app = await buildServer({
      config: {
        databaseUrl: DATABASE_URL,
        enableHocuspocus: false,
        enablePgBoss: false,
        authBaseUrl: 'http://localhost:3001',
        authSecret: 'yesson-p-m09-01-test-secret-32-chars-minimum',
        requireAuth: false,
      },
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      allowPrivateSsoUrls: true,
    });

    // Seed owner + regular member, then create two workspaces with authenticated owner session
    const suffix = createUuidV7().slice(-8);
    ownerEmail = `owner-${suffix}@security.test`;
    memberEmail = `member-${suffix}@security.test`;

    const signUpOwner = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email: ownerEmail, password: 'Password123!', name: 'Owner Admin' },
    });
    expect(signUpOwner.statusCode).toBe(201);
    ownerUserId = (signUpOwner.json() as { user: { id: string } }).user.id;
    const ownerCookies = signUpOwner.headers['set-cookie'];
    const ownerCookie = (Array.isArray(ownerCookies) ? ownerCookies : [ownerCookies ?? ''])
      .map((c) => c.split(';')[0] ?? '')
      .filter(Boolean)
      .join('; ');

    const signUpMember = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email: memberEmail, password: 'Password123!', name: 'Regular Member' },
    });
    expect(signUpMember.statusCode).toBe(201);
    memberUserId = (signUpMember.json() as { user: { id: string } }).user.id;

    const wsSuffix = createUuidV7().slice(-8);
    const wsA = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: ownerCookie },
      payload: { name: 'MS09 Security Workspace A', slug: `ms09-a-${wsSuffix}` },
    });
    expect(wsA.statusCode).toBe(201);
    workspaceAId = (wsA.json() as { id: string }).id;

    const wsB = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: ownerCookie },
      payload: { name: 'MS09 Target Workspace B', slug: `ms09-b-${wsSuffix}` },
    });
    expect(wsB.statusCode).toBe(201);
    workspaceBId = (wsB.json() as { id: string }).id;

    // Add member to Workspace A and Workspace B (owner was auto-enrolled as workspace_owner)
    for (const wsId of [workspaceAId, workspaceBId]) {
      await app.inject({
        method: 'POST',
        url: `/api/workspaces/${wsId}/members`,
        headers: { cookie: ownerCookie },
        payload: { user_id: memberUserId, role: 'member' },
      });
    }

    // Bind verified corporate domain `acme.test` exclusively to Workspace A for SSO & SCIM (BUG-031)
    const bindDomainRes = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceAId}/security/policy`,
      headers: { cookie: ownerCookie },
      payload: {
        allowed_email_domains: [{ domain: 'acme.test', auto_join: false, verified: true }],
      },
    });
    expect(bindDomainRes.statusCode, bindDomainRes.body).toBe(200);
  });

  afterAll(async () => {
    if (workspaceAId || workspaceBId) {
      const cleanupDb = createDatabase(DATABASE_URL);
      try {
        const wsIds = [workspaceAId, workspaceBId].filter(Boolean);
        if (wsIds.length > 0) {
          await cleanupDb.deleteFrom('workspace').where('id', 'in', wsIds).execute();
        }
      } finally {
        await cleanupDb.destroy();
      }
    }
    await app?.close();
    await new Promise<void>((resolve) => oidcServer?.close(() => resolve()));
  });

  // -------------------------------------------------------------------------
  // 1. SAML 2.0 SSO (Metadata XML, ACS Callback, Certificate Validation, XSW/XXE/Replay)
  // -------------------------------------------------------------------------

  it('supports SAML 2.0 IdP metadata XML import, SP metadata, signed ACS callback -> session, and blocks tampered/XSW/XXE/expired/replayed assertions', async () => {
    const { privateKeyPem, certificatePem } = generateSelfSignedRsaX509('idp.acme.test');
    const certBody = certificatePem
      .replace(/-----BEGIN CERTIFICATE-----/g, '')
      .replace(/-----END CERTIFICATE-----/g, '')
      .replace(/\s+/g, '');

    const idpMetadataXml = `<?xml version="1.0" encoding="UTF-8"?>
<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" entityID="https://idp.acme.test/saml">
  <md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <md:KeyDescriptor use="signing">
      <ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certBody}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>
    </md:KeyDescriptor>
    <md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>
    <md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://idp.acme.test/sso/redirect"/>
  </md:IDPSSODescriptor>
</md:EntityDescriptor>`;

    // Non-admin member cannot parse metadata or create SSO provider
    const nonAdminRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceAId}/sso/saml/parse-metadata`,
      headers: { 'x-actor-id': memberUserId },
      payload: { metadata_xml: idpMetadataXml },
    });
    expect(nonAdminRes.statusCode).toBe(403);

    // XXE DTD/ENTITY payload rejected with 400
    const xxeRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceAId}/sso/saml/parse-metadata`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        metadata_xml: `<!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]><EntityDescriptor entityID="&xxe;"/>`,
      },
    });
    expect(xxeRes.statusCode).toBe(400);

    // Owner parses valid IdP metadata XML
    const parsedMeta = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceAId}/sso/saml/parse-metadata`,
      headers: { 'x-actor-id': ownerUserId },
      payload: { metadata_xml: idpMetadataXml },
    });
    expect(parsedMeta.statusCode).toBe(200);
    expect((parsedMeta.json() as { idp_entity_id: string }).idp_entity_id).toBe(
      'https://idp.acme.test/saml',
    );

    // Create SAML 2.0 provider from IdP metadata XML
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceAId}/sso/providers`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        protocol: 'saml',
        name: 'Acme SAML IdP',
        saml_metadata_xml: idpMetadataXml,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const provider = createRes.json() as {
      id: string;
      sp_acs_url: string;
      sp_metadata_url: string;
      saml_sp_entity_id: string;
    };

    // Fetch SP Metadata XML
    const spMetaRes = await app.inject({
      method: 'GET',
      url: `/api/auth/sso/saml/${provider.id}/metadata`,
    });
    expect(spMetaRes.statusCode).toBe(200);
    expect(spMetaRes.body).toContain('SPSSODescriptor');
    expect(spMetaRes.body).toContain(provider.sp_acs_url);

    // Initiate SAML AuthnRequest
    const initRes = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/${provider.id}/initiate`,
      payload: { redirect_to: '/app' },
    });
    expect(initRes.statusCode).toBe(200);
    const initBody = initRes.json() as {
      redirect_url: string;
      state: string;
      request_id: string;
    };
    expect(initBody.redirect_url).toContain('SAMLRequest=');
    expect(initBody.redirect_url).toContain(`RelayState=${encodeURIComponent(initBody.state)}`);

    // Build validly signed SAMLResponse
    const samlEmail = `saml-user-${createUuidV7().slice(-6)}@acme.test`;
    const buildSignedResponse = (opts: {
      assertionId: string;
      inResponseTo: string;
      email: string;
      notOnOrAfter: string;
      tamperEmailAfterSign?: boolean;
      injectUnsignedXswAssertion?: boolean;
    }): string => {
      const nowIso = new Date().toISOString();
      const notBefore = new Date(Date.now() - 30_000).toISOString();
      const unsignedAssertion =
        `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${opts.assertionId}" Version="2.0" IssueInstant="${nowIso}">` +
        `<saml:Issuer>https://idp.acme.test/saml</saml:Issuer>` +
        `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${opts.email}</saml:NameID>` +
        `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">` +
        `<saml:SubjectConfirmationData InResponseTo="${opts.inResponseTo}" Recipient="${provider.sp_acs_url}" NotOnOrAfter="${opts.notOnOrAfter}"/>` +
        `</saml:SubjectConfirmation></saml:Subject>` +
        `<saml:Conditions NotBefore="${notBefore}" NotOnOrAfter="${opts.notOnOrAfter}">` +
        `<saml:AudienceRestriction><saml:Audience>${provider.saml_sp_entity_id}</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
        `<saml:AttributeStatement><saml:Attribute Name="displayName"><saml:AttributeValue>SAML Alice</saml:AttributeValue></saml:Attribute></saml:AttributeStatement>` +
        `</saml:Assertion>`;

      const sigXml = buildEnvelopedRsaSha256SignatureXml({
        targetXml: unsignedAssertion,
        targetId: opts.assertionId,
        privateKeyPem,
        certificatePem,
      });

      let signedAssertion = unsignedAssertion.replace('</saml:Issuer>', `</saml:Issuer>${sigXml}`);
      if (opts.tamperEmailAfterSign) {
        signedAssertion = signedAssertion.replace(opts.email, 'attacker@evil.test');
      }

      const xswFakeAssertion = opts.injectUnsignedXswAssertion
        ? `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_fake_xsw" Version="2.0" IssueInstant="${nowIso}">` +
          `<saml:Subject><saml:NameID>evil@evil.test</saml:NameID></saml:Subject></saml:Assertion>`
        : '';

      const responseXml =
        `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="_resp_${opts.assertionId}" Version="2.0" ` +
        `IssueInstant="${nowIso}" Destination="${provider.sp_acs_url}" InResponseTo="${opts.inResponseTo}">` +
        `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>` +
        `${xswFakeAssertion}${signedAssertion}</samlp:Response>`;

      return Buffer.from(responseXml, 'utf8').toString('base64');
    };

    const validAssertionId = `_assert_${createUuidV7().slice(-8)}`;
    const validSamlB64 = buildSignedResponse({
      assertionId: validAssertionId,
      inResponseTo: initBody.request_id,
      email: samlEmail,
      notOnOrAfter: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    });

    // POST to ACS callback (form-urlencoded, Accept: application/json)
    const acsRes = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/saml/${provider.id}/acs`,
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      payload: new URLSearchParams({
        SAMLResponse: validSamlB64,
        RelayState: initBody.state,
      }).toString(),
    });
    expect(acsRes.statusCode).toBe(200);
    const acsJson = acsRes.json() as { user: { email: string; name: string } };
    expect(acsJson.user.email).toBe(samlEmail);
    expect(acsJson.user.name).toBe('SAML Alice');

    // Verify Better Auth session cookie works natively on /api/auth/session
    const cookie = extractCookieHeader(acsRes.headers['set-cookie']);
    expect(cookie).toContain('better-auth.session_token=');
    const sessionCheck = await app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: { cookie },
    });
    expect(sessionCheck.statusCode).toBe(200);
    expect((sessionCheck.json() as { user: { email: string } }).user.email).toBe(samlEmail);

    // Replay of the exact same Assertion ID (even without RelayState) must be rejected with 401
    const replayRes = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/saml/${provider.id}/acs`,
      headers: { accept: 'application/json' },
      payload: { SAMLResponse: validSamlB64 },
    });
    expect(replayRes.statusCode).toBe(401);

    // Tampered assertion digest must be rejected with 401
    const tamperedB64 = buildSignedResponse({
      assertionId: `_tamper_${createUuidV7().slice(-8)}`,
      inResponseTo: initBody.request_id,
      email: samlEmail,
      notOnOrAfter: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      tamperEmailAfterSign: true,
    });
    const tamperRes = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/saml/${provider.id}/acs`,
      headers: { accept: 'application/json' },
      payload: { SAMLResponse: tamperedB64 },
    });
    expect(tamperRes.statusCode).toBe(401);

    // Expired assertion must be rejected with 401
    const expiredB64 = buildSignedResponse({
      assertionId: `_exp_${createUuidV7().slice(-8)}`,
      inResponseTo: initBody.request_id,
      email: samlEmail,
      notOnOrAfter: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    });
    const expRes = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/saml/${provider.id}/acs`,
      headers: { accept: 'application/json' },
      payload: { SAMLResponse: expiredB64 },
    });
    expect(expRes.statusCode).toBe(401);

    // XSW test: if an unsigned evil assertion precedes a signed assertion, only the signed assertion is trusted
    const xswB64 = buildSignedResponse({
      assertionId: `_xsw_${createUuidV7().slice(-8)}`,
      inResponseTo: initBody.request_id,
      email: samlEmail,
      notOnOrAfter: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      injectUnsignedXswAssertion: true,
    });
    const xswRes = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/saml/${provider.id}/acs`,
      headers: { accept: 'application/json' },
      payload: { SAMLResponse: xswB64 },
    });
    expect(xswRes.statusCode).toBe(200);
    expect((xswRes.json() as { user: { email: string } }).user.email).toBe(samlEmail);
  });

  // -------------------------------------------------------------------------
  // 2. Generic OIDC SSO (Keycloak / Authentik / Google Workspace) + PKCE + Nonce + JWKS
  // -------------------------------------------------------------------------

  it('supports generic OIDC discovery, PKCE S256, nonce & JWKS signature verification -> Better Auth session', async () => {
    const createOidc = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceAId}/sso/providers`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        protocol: 'oidc',
        preset: 'keycloak',
        name: 'Corporate Keycloak',
        oidc_issuer_url: oidcIssuerUrl,
        oidc_client_id: 'yesson-client',
        oidc_client_secret: 'super-secret-client-val',
      },
    });
    expect(createOidc.statusCode).toBe(201);
    const oidcProv = createOidc.json() as {
      id: string;
      oidc_has_client_secret: boolean;
      oidc_client_secret_prefix: string;
    };
    expect(oidcProv.oidc_has_client_secret).toBe(true);
    expect(oidcProv.oidc_client_secret_prefix).toBe('supe***');

    // Initiate OIDC
    const initRes = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/${oidcProv.id}/initiate`,
      payload: {},
    });
    expect(initRes.statusCode).toBe(200);
    const { redirect_url, state } = initRes.json() as { redirect_url: string; state: string };
    const authUrl = new URL(redirect_url);
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
    const nonce = authUrl.searchParams.get('nonce')!;
    const codeChallenge = authUrl.searchParams.get('code_challenge')!;
    expect(nonce).toBeTruthy();
    expect(codeChallenge).toBeTruthy();

    const oidcEmail = `oidc-user-${createUuidV7().slice(-6)}@acme.test`;
    const code = `code-${createUuidV7().slice(-6)}`;
    oidcExpectedCodes.set(code, {
      nonce,
      codeChallenge,
      email: oidcEmail,
      name: 'OIDC Bob',
      sub: `sub-${oidcEmail}`,
    });

    const cbRes = await app.inject({
      method: 'GET',
      url: `/api/auth/sso/oidc/${oidcProv.id}/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}&format=json`,
    });
    expect(cbRes.statusCode).toBe(200);
    expect((cbRes.json() as { user: { email: string; name: string } }).user.email).toBe(oidcEmail);

    const cookie = extractCookieHeader(cbRes.headers['set-cookie']);
    const sessRes = await app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: { cookie },
    });
    expect(sessRes.statusCode).toBe(200);
    expect((sessRes.json() as { user: { email: string } }).user.email).toBe(oidcEmail);

    // Reusing consumed state fails with 401
    const replayStateRes = await app.inject({
      method: 'GET',
      url: `/api/auth/sso/oidc/${oidcProv.id}/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}&format=json`,
    });
    expect(replayStateRes.statusCode).toBe(401);

    // Wrong nonce fails with 401
    const initBadNonce = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/${oidcProv.id}/initiate`,
      payload: {},
    });
    const bn = initBadNonce.json() as { redirect_url: string; state: string };
    const bnUrl = new URL(bn.redirect_url);
    const badNonceCode = `badnonce-${createUuidV7().slice(-6)}`;
    oidcExpectedCodes.set(badNonceCode, {
      nonce: 'wrong-nonce',
      codeChallenge: bnUrl.searchParams.get('code_challenge')!,
      email: oidcEmail,
      name: 'OIDC Bob',
      sub: 'sub-badnonce',
    });
    const badNonceRes = await app.inject({
      method: 'GET',
      url: `/api/auth/sso/oidc/${oidcProv.id}/callback?code=${badNonceCode}&state=${bn.state}&format=json`,
    });
    expect(badNonceRes.statusCode).toBe(401);

    // Tampered JWT signature fails with 401
    const initBadSig = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/${oidcProv.id}/initiate`,
      payload: {},
    });
    const bs = initBadSig.json() as { redirect_url: string; state: string };
    const bsUrl = new URL(bs.redirect_url);
    const badSigCode = `badsig-${createUuidV7().slice(-6)}`;
    oidcExpectedCodes.set(badSigCode, {
      nonce: bsUrl.searchParams.get('nonce')!,
      codeChallenge: bsUrl.searchParams.get('code_challenge')!,
      email: oidcEmail,
      name: 'OIDC Bob',
      sub: 'sub-badsig',
      tamperSig: true,
    });
    const badSigRes = await app.inject({
      method: 'GET',
      url: `/api/auth/sso/oidc/${oidcProv.id}/callback?code=${badSigCode}&state=${bs.state}&format=json`,
    });
    expect(badSigRes.statusCode).toBe(401);
  });

  // -------------------------------------------------------------------------
  // 3. Enforce SSO & Owner Break-Glass Recovery
  // -------------------------------------------------------------------------

  it('enforces SSO on password sign-in and allows Workspace Owner break-glass recovery', async () => {
    // Workspace B has 0 SSO providers -> cannot enable enforce_sso
    const failEnforceB = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceBId}/security/policy`,
      headers: { 'x-actor-id': ownerUserId },
      payload: { enforce_sso: true },
    });
    expect(failEnforceB.statusCode).toBe(400);

    // Workspace A has enabled SSO providers -> enable enforce_sso + owner_break_glass_enabled
    const enforceA = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceAId}/security/policy`,
      headers: { 'x-actor-id': ownerUserId },
      payload: { enforce_sso: true, owner_break_glass_enabled: true },
    });
    expect(enforceA.statusCode).toBe(200);

    // Regular member blocked on email/password sign-in (even with break_glass: true)
    const memberDenied = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email: memberEmail, password: 'Password123!', break_glass: true },
    });
    expect(memberDenied.statusCode).toBe(403);
    expect((memberDenied.json() as { details?: { reason?: string } }).details?.reason).toBe(
      'sso_required',
    );

    // Owner blocked without break_glass: true
    const ownerNormalDenied = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email: ownerEmail, password: 'Password123!' },
    });
    expect(ownerNormalDenied.statusCode).toBe(403);
    expect(
      (ownerNormalDenied.json() as { details?: { owner_break_glass_available?: boolean } }).details
        ?.owner_break_glass_available,
    ).toBe(true);

    // Owner succeeds with break_glass: true and logs sso.break_glass_login to event_outbox
    const ownerBreakGlass = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email: ownerEmail, password: 'Password123!', break_glass: true },
    });
    expect(ownerBreakGlass.statusCode).toBe(200);

    const db = createDatabase(DATABASE_URL);
    try {
      const evt = await db
        .selectFrom('event_outbox')
        .selectAll()
        .where('workspace_id', '=', workspaceAId)
        .where('event_type', '=', 'sso.break_glass_login')
        .where('actor_id', '=', ownerUserId)
        .executeTakeFirst();
      expect(evt).toBeDefined();
    } finally {
      await db.destroy();
    }

    // Turn enforce_sso back off for clean subsequent tests
    await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceAId}/security/policy`,
      headers: { 'x-actor-id': ownerUserId },
      payload: { enforce_sso: false },
    });
  });

  // -------------------------------------------------------------------------
  // 4. SCIM 2.0 Provisioning (/scim/v2/Users & /scim/v2/Groups Lifecycle)
  // -------------------------------------------------------------------------

  it('executes full SCIM 2.0 Users & Groups CRUD lifecycle, suspension/session revocation, ACL sync & tenant isolation', async () => {
    // Missing Bearer token -> SCIM 401
    const noAuth = await app.inject({ method: 'GET', url: '/scim/v2/Users' });
    expect(noAuth.statusCode).toBe(401);
    expect(noAuth.headers['content-type']).toContain('application/scim+json');

    // Create SCIM Bearer token for Workspace A
    const tokRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceAId}/scim/tokens`,
      headers: { 'x-actor-id': ownerUserId },
      payload: { name: 'Okta SCIM' },
    });
    expect(tokRes.statusCode).toBe(201);
    const { token: tokSummary, bearer_token: scimBearer } = tokRes.json() as {
      token: { id: string };
      bearer_token: string;
    };
    const scimHeaders = {
      authorization: `Bearer ${scimBearer}`,
      'content-type': 'application/scim+json',
    };

    // Discovery
    const spc = await app.inject({
      method: 'GET',
      url: '/scim/v2/ServiceProviderConfig',
      headers: scimHeaders,
    });
    expect(spc.statusCode).toBe(200);
    expect((spc.json() as { patch: { supported: boolean } }).patch.supported).toBe(true);

    // Create a private page in Workspace A to verify ACL & suspension enforcement
    const privPageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceAId,
        title: 'SCIM Group Restricted Page',
        restrict_access: true,
      },
    });
    expect(privPageRes.statusCode).toBe(201);
    const privPageId = (privPageRes.json() as { id: string }).id;

    // POST /scim/v2/Users
    const scimEmail = `scim-carol-${createUuidV7().slice(-6)}@acme.test`;
    const createUserRes = await app.inject({
      method: 'POST',
      url: '/scim/v2/Users',
      headers: scimHeaders,
      payload: {
        userName: scimEmail,
        externalId: `ext-${createUuidV7().slice(-6)}`,
        displayName: 'Carol SCIM',
        active: true,
      },
    });
    expect(createUserRes.statusCode).toBe(201);
    const scimUser = createUserRes.json() as { id: string; userName: string; active: boolean };
    expect(scimUser.userName).toBe(scimEmail);
    expect(scimUser.active).toBe(true);

    // Duplicate POST -> 409 uniqueness
    const dupUserRes = await app.inject({
      method: 'POST',
      url: '/scim/v2/Users',
      headers: scimHeaders,
      payload: { userName: scimEmail, displayName: 'Carol Dup' },
    });
    expect(dupUserRes.statusCode).toBe(409);

    // Filter GET /scim/v2/Users
    const filterUserRes = await app.inject({
      method: 'GET',
      url: `/scim/v2/Users?filter=${encodeURIComponent(`userName eq "${scimEmail}"`)}`,
      headers: scimHeaders,
    });
    expect(filterUserRes.statusCode).toBe(200);
    expect((filterUserRes.json() as { totalResults: number }).totalResults).toBe(1);

    // POST /scim/v2/Groups with Carol as member + grant group permission on private page
    const createGroupRes = await app.inject({
      method: 'POST',
      url: '/scim/v2/Groups',
      headers: scimHeaders,
      payload: {
        displayName: 'SCIM Security Team',
        externalId: `grp-${createUuidV7().slice(-6)}`,
        members: [{ value: scimUser.id }],
      },
    });
    expect(createGroupRes.statusCode).toBe(201);
    const scimGroup = createGroupRes.json() as { id: string; members: Array<{ value: string }> };
    expect(scimGroup.members).toHaveLength(1);

    // Grant group `can_view` on privPageId -> Carol can read it
    const ruleRes = await app.inject({
      method: 'POST',
      url: '/api/permissions/rules',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceAId,
        block_id: privPageId,
        subject_type: 'group',
        subject_id: scimGroup.id,
        level: 'can_view',
      },
    });
    expect(ruleRes.statusCode).toBe(200);

    const carolCanRead = await app.inject({
      method: 'GET',
      url: `/internal/pages/${privPageId}?workspace_id=${workspaceAId}`,
      headers: { 'x-actor-id': scimUser.id },
    });
    expect(carolCanRead.statusCode).toBe(200);

    // PATCH /scim/v2/Users/:id active=false -> suspends member & blocks read (404 zero-leak)
    const suspendRes = await app.inject({
      method: 'PATCH',
      url: `/scim/v2/Users/${scimUser.id}`,
      headers: scimHeaders,
      payload: {
        Operations: [{ op: 'replace', path: 'active', value: false }],
      },
    });
    expect(suspendRes.statusCode).toBe(200);
    expect((suspendRes.json() as { active: boolean }).active).toBe(false);

    const suspendedRead = await app.inject({
      method: 'GET',
      url: `/internal/pages/${privPageId}?workspace_id=${workspaceAId}`,
      headers: { 'x-actor-id': scimUser.id },
    });
    expect(suspendedRead.statusCode).toBe(404);

    // PATCH /scim/v2/Users/:id active=true -> reactivates access
    const reactivateRes = await app.inject({
      method: 'PATCH',
      url: `/scim/v2/Users/${scimUser.id}`,
      headers: scimHeaders,
      payload: {
        Operations: [{ op: 'replace', value: { active: true, displayName: 'Carol Reactivated' } }],
      },
    });
    expect(reactivateRes.statusCode).toBe(200);
    expect((reactivateRes.json() as { displayName: string }).displayName).toBe('Carol Reactivated');

    const restoredRead = await app.inject({
      method: 'GET',
      url: `/internal/pages/${privPageId}?workspace_id=${workspaceAId}`,
      headers: { 'x-actor-id': scimUser.id },
    });
    expect(restoredRead.statusCode).toBe(200);

    // PATCH /scim/v2/Groups/:id remove Carol via filter path -> Carol loses group ACL immediately
    const removeMemberRes = await app.inject({
      method: 'PATCH',
      url: `/scim/v2/Groups/${scimGroup.id}`,
      headers: scimHeaders,
      payload: {
        Operations: [{ op: 'remove', path: `members[value eq "${scimUser.id}"]` }],
      },
    });
    expect(removeMemberRes.statusCode).toBe(200);
    expect((removeMemberRes.json() as { members: unknown[] }).members).toHaveLength(0);

    const afterGroupRemovalRead = await app.inject({
      method: 'GET',
      url: `/internal/pages/${privPageId}?workspace_id=${workspaceAId}`,
      headers: { 'x-actor-id': scimUser.id },
    });
    expect(afterGroupRemovalRead.statusCode).toBe(404);

    // DELETE /scim/v2/Groups/:id & DELETE /scim/v2/Users/:id
    const delGroup = await app.inject({
      method: 'DELETE',
      url: `/scim/v2/Groups/${scimGroup.id}`,
      headers: scimHeaders,
    });
    expect(delGroup.statusCode).toBe(204);

    const delUser = await app.inject({
      method: 'DELETE',
      url: `/scim/v2/Users/${scimUser.id}`,
      headers: scimHeaders,
    });
    expect(delUser.statusCode).toBe(204);

    const getDeletedUser = await app.inject({
      method: 'GET',
      url: `/scim/v2/Users/${scimUser.id}`,
      headers: scimHeaders,
    });
    expect(getDeletedUser.statusCode).toBe(404);

    // Revoking SCIM token immediately rejects further requests with 401
    const revokeRes = await app.inject({
      method: 'DELETE',
      url: `/api/workspaces/${workspaceAId}/scim/tokens/${tokSummary.id}`,
      headers: { 'x-actor-id': ownerUserId },
    });
    expect(revokeRes.statusCode).toBe(200);

    const afterRevoke = await app.inject({
      method: 'GET',
      url: '/scim/v2/Users',
      headers: scimHeaders,
    });
    expect(afterRevoke.statusCode).toBe(401);
  });

  // -------------------------------------------------------------------------
  // 5. Domain Controls & Auto-Join
  // -------------------------------------------------------------------------

  it('auto-joins new users whose email matches an allowed domain with auto_join enabled', async () => {
    const autoDomain = `auto-${createUuidV7().slice(-6)}.test`;

    // Create a default open teamspace in Workspace A
    const tsRes = await app.inject({
      method: 'POST',
      url: '/api/teamspaces',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceAId,
        name: 'General AutoJoin',
        visibility: 'open',
        is_default: true,
      },
    });
    expect(tsRes.statusCode).toBe(201);

    const updateDomain = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceAId}/security/policy`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        allowed_email_domains: [{ domain: autoDomain, auto_join: true }],
      },
    });
    expect(updateDomain.statusCode).toBe(200);

    // Sign up matching domain user (unverified email MUST NOT auto-join — BUG-029)
    const matchingEmail = `newjoiner@${autoDomain}`;
    const matchingSignUp = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: {
        email: matchingEmail,
        password: 'Password123!',
        name: 'Auto Joiner',
      },
    });
    expect(matchingSignUp.statusCode).toBe(201);
    const matchingUserId = (matchingSignUp.json() as { user: { id: string } }).user.id;

    // Sign up non-matching domain user
    const outsiderSignUp = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: {
        email: `outsider-${createUuidV7().slice(-6)}@other.test`,
        password: 'Password123!',
        name: 'Outsider',
      },
    });
    expect(outsiderSignUp.statusCode).toBe(201);
    const outsiderUserId = (outsiderSignUp.json() as { user: { id: string } }).user.id;

    // Before email verification, matching user is NOT auto-joined (BUG-029)
    const membersBeforeVerify = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceAId}/members`,
      headers: { 'x-actor-id': ownerUserId },
    });
    expect(membersBeforeVerify.statusCode).toBe(200);
    const memberIdsBefore = (
      membersBeforeVerify.json() as { results: Array<{ user_id: string }> }
    ).results.map((m) => m.user_id);
    expect(memberIdsBefore).not.toContain(matchingUserId);
    expect(memberIdsBefore).not.toContain(outsiderUserId);

    // Once email ownership is verified (`email_verified = true`), applyDomainAutoJoin succeeds
    const db = createDatabase(DATABASE_URL);
    try {
      await db
        .updateTable('user')
        .set({ email_verified: true })
        .where('id', '=', matchingUserId)
        .execute();
      const policySvc = new SecurityPolicyService(db);
      const joined = await policySvc.applyDomainAutoJoin(matchingUserId, matchingEmail, {
        emailVerified: true,
      });
      expect(joined).toContain(workspaceAId);
    } finally {
      await db.destroy();
    }

    // Check workspace members list
    const membersRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceAId}/members`,
      headers: { 'x-actor-id': ownerUserId },
    });
    expect(membersRes.statusCode).toBe(200);
    const memberIds = (membersRes.json() as { results: Array<{ user_id: string }> }).results.map(
      (m) => m.user_id,
    );
    expect(memberIds).toContain(matchingUserId);
    expect(memberIds).not.toContain(outsiderUserId);
  });

  // -------------------------------------------------------------------------
  // 6. Workspace-Level & Teamspace-Level Security Toggles (Server Enforcement)
  // -------------------------------------------------------------------------

  it('enforces all 4 security toggles at workspace and teamspace levels with hard-floor OR precedence', async () => {
    // Create two teamspaces: TS-Locked (teamspace overrides ON) and TS-Open (default)
    const tsLockedRes = await app.inject({
      method: 'POST',
      url: '/api/teamspaces',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceAId,
        name: 'Locked Teamspace',
        visibility: 'open',
        security_policy: {
          disable_public_page_sharing: true,
          disable_guest_invites: true,
          disable_export: true,
          disable_duplicate_to_other_workspaces: true,
        },
      },
    });
    expect(tsLockedRes.statusCode).toBe(201);
    const tsLockedId = (tsLockedRes.json() as { id: string }).id;

    const tsOpenRes = await app.inject({
      method: 'POST',
      url: '/api/teamspaces',
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        workspace_id: workspaceAId,
        name: 'Open Teamspace',
        visibility: 'open',
        security_policy: {
          disable_public_page_sharing: false,
          disable_guest_invites: false,
          disable_export: false,
          disable_duplicate_to_other_workspaces: false,
        },
      },
    });
    expect(tsOpenRes.statusCode).toBe(201);
    const tsOpenId = (tsOpenRes.json() as { id: string }).id;

    // Create pages & databases in both teamspaces
    const lockedPageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceAId, teamspace_id: tsLockedId, title: 'Locked TS Page' },
    });
    expect(lockedPageRes.statusCode).toBe(201);
    const lockedPageId = (lockedPageRes.json() as { id: string }).id;

    const openPageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceAId, teamspace_id: tsOpenId, title: 'Open TS Page' },
    });
    expect(openPageRes.statusCode).toBe(201);
    const openPageId = (openPageRes.json() as { id: string }).id;

    // Databases under lockedPageId vs openPageId
    const lockedDbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceAId, parent_id: lockedPageId, title: 'Locked DB' },
    });
    expect(lockedDbRes.statusCode).toBe(201);
    const lockedDbBody = lockedDbRes.json() as { id: string; block_id: string };
    const lockedDbId = lockedDbBody.id;
    const lockedDbBlockId = lockedDbBody.block_id;
    // Move DB block into tsLockedId so its teamspace_id is set
    await app.inject({
      method: 'POST',
      url: `/internal/blocks/${lockedDbBlockId}/move`,
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceAId, parent_id: lockedPageId, teamspace_id: tsLockedId },
    });

    const openDbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceAId, parent_id: openPageId, title: 'Open DB' },
    });
    expect(openDbRes.statusCode).toBe(201);
    const openDbId = (openDbRes.json() as { id: string }).id;

    // Effective policy endpoint reflects teamspace vs default sources
    const effLocked = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceAId}/security/effective-policy?teamspace_id=${tsLockedId}`,
      headers: { 'x-actor-id': ownerUserId },
    });
    expect(effLocked.statusCode).toBe(200);
    expect(effLocked.json()).toMatchObject({
      disable_public_page_sharing: true,
      disable_guest_invites: true,
      disable_export: true,
      disable_duplicate_to_other_workspaces: true,
      sources: {
        disable_public_page_sharing: 'teamspace',
        disable_guest_invites: 'teamspace',
        disable_export: 'teamspace',
        disable_duplicate_to_other_workspaces: 'teamspace',
      },
    });

    // --- Teamspace-level enforcement: Locked TS blocked, Open TS allowed ---
    // 1. Public page sharing
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `/api/pages/${lockedPageId}/share/general-access`,
          headers: { 'x-actor-id': ownerUserId },
          payload: { workspace_id: workspaceAId, mode: 'public_link', level: 'can_view' },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `/api/pages/${openPageId}/share/general-access`,
          headers: { 'x-actor-id': ownerUserId },
          payload: { workspace_id: workspaceAId, mode: 'public_link', level: 'can_view' },
        })
      ).statusCode,
    ).toBe(200);

    // Anonymous public_link read on openPageId currently works
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/internal/pages/${openPageId}?workspace_id=${workspaceAId}&public_link=true`,
        })
      ).statusCode,
    ).toBe(200);

    // 2. Guest invites
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/pages/${lockedPageId}/share/invite`,
          headers: { 'x-actor-id': ownerUserId },
          payload: {
            workspace_id: workspaceAId,
            email: 'ext-guest@outside.test',
            level: 'can_view',
          },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/workspaces/${workspaceAId}/guest-invites`,
          headers: { 'x-actor-id': ownerUserId },
          payload: {
            block_id: lockedPageId,
            email: 'ext-guest2@outside.test',
            permission_level: 'can_view',
          },
        })
      ).statusCode,
    ).toBe(403);

    // 3. Export (CSV)
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/databases/${lockedDbId}/export/csv`,
          headers: { 'x-actor-id': ownerUserId },
          payload: { workspace_id: workspaceAId, scope: 'full' },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/databases/${openDbId}/export/csv?workspace_id=${workspaceAId}&scope=full`,
          headers: { 'x-actor-id': ownerUserId },
        })
      ).statusCode,
    ).toBe(200);

    // 4. Duplicate to other workspaces (same-workspace allowed; cross-workspace blocked in TS-Locked, allowed in TS-Open)
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/internal/pages/${lockedPageId}/duplicate`,
          headers: { 'x-actor-id': ownerUserId },
          payload: { workspace_id: workspaceAId },
        })
      ).statusCode,
    ).toBe(201);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/internal/pages/${lockedPageId}/duplicate`,
          headers: { 'x-actor-id': ownerUserId },
          payload: { workspace_id: workspaceAId, target_workspace_id: workspaceBId },
        })
      ).statusCode,
    ).toBe(403);

    const allowedCrossDup = await app.inject({
      method: 'POST',
      url: `/internal/pages/${openPageId}/duplicate`,
      headers: { 'x-actor-id': ownerUserId },
      payload: { workspace_id: workspaceAId, target_workspace_id: workspaceBId },
    });
    expect(allowedCrossDup.statusCode).toBe(201);
    expect((allowedCrossDup.json() as { workspace_id: string }).workspace_id).toBe(workspaceBId);

    // --- Workspace-level hard floor overrides TS-Open's `false` ---
    const wsLockRes = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceAId}/security/policy`,
      headers: { 'x-actor-id': ownerUserId },
      payload: {
        disable_public_page_sharing: true,
        disable_guest_invites: true,
        disable_export: true,
        disable_duplicate_to_other_workspaces: true,
      },
    });
    expect(wsLockRes.statusCode).toBe(200);

    // Read-time suppression immediately revokes openPageId's existing public_link access!
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/internal/pages/${openPageId}?workspace_id=${workspaceAId}&public_link=true`,
        })
      ).statusCode,
    ).toBe(404);

    // Permission rule upsert for public_link & guest blocked on openPageId
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/permissions/rules',
          headers: { 'x-actor-id': ownerUserId },
          payload: {
            workspace_id: workspaceAId,
            block_id: openPageId,
            subject_type: 'public_link',
            level: 'can_view',
          },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/permissions/rules',
          headers: { 'x-actor-id': ownerUserId },
          payload: {
            workspace_id: workspaceAId,
            block_id: openPageId,
            subject_type: 'guest',
            subject_id: memberUserId,
            level: 'can_view',
          },
        })
      ).statusCode,
    ).toBe(403);

    // Export CSV and Export Mirror blocked even for TS-Open
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/databases/${openDbId}/export/csv?workspace_id=${workspaceAId}&scope=full`,
          headers: { 'x-actor-id': ownerUserId },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/export/mirror',
          headers: { 'x-actor-id': ownerUserId },
          payload: {
            workspace_id: workspaceAId,
            out_dir: path.join(os.tmpdir(), `yesson-blocked-mirror-${Date.now()}`),
          },
        })
      ).statusCode,
    ).toBe(403);

    // Cross-workspace duplicate now blocked even for TS-Open
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/internal/pages/${openPageId}/duplicate`,
          headers: { 'x-actor-id': ownerUserId },
          payload: { workspace_id: workspaceAId, target_workspace_id: workspaceBId },
        })
      ).statusCode,
    ).toBe(403);
  });
});
