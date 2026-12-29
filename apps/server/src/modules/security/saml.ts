import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { HttpError } from '../blocks/errors.js';

// ---------------------------------------------------------------------------
// Strict Zero-DTD / Zero-ENTITY XML Parser (XXE-Immune, Pure TypeScript)
// ---------------------------------------------------------------------------

export interface XmlElement {
  tag: string;
  localName: string;
  prefix: string;
  attrs: Record<string, string>;
  children: Array<XmlElement | string>;
}

const ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

const MAX_XML_LENGTH = 512 * 1024; // 512 KiB
const MAX_XML_NESTING_DEPTH = 64;
const MAX_XML_ELEMENTS = 4096;

function decodeNumericCodePoint(raw: string, radix: 10 | 16): string {
  const code = Number.parseInt(raw, radix);
  if (
    !Number.isInteger(code) ||
    code < 0 ||
    code > 0x10ffff ||
    (code >= 0xd800 && code <= 0xdfff)
  ) {
    throw new HttpError(
      400,
      'validation_error',
      'Invalid XML numeric character reference (out of Unicode scalar range)',
      { reason: 'invalid_xml_codepoint' },
    );
  }
  return String.fromCodePoint(code);
}

function decodeXmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z0-9_]+);/g, (full, ent: string) => {
    if (ent.startsWith('#x') || ent.startsWith('#X')) {
      return decodeNumericCodePoint(ent.slice(2), 16);
    }
    if (ent.startsWith('#')) {
      return decodeNumericCodePoint(ent.slice(1), 10);
    }
    return ENTITY_MAP[ent] ?? full;
  });
}

function splitTagName(tag: string): { prefix: string; localName: string } {
  const idx = tag.indexOf(':');
  if (idx === -1) {
    return { prefix: '', localName: tag };
  }
  return { prefix: tag.slice(0, idx), localName: tag.slice(idx + 1) };
}

export function assertNoXxe(xml: string): void {
  if (/<!\s*DOCTYPE\b/i.test(xml) || /<!\s*ENTITY\b/i.test(xml)) {
    throw new HttpError(
      400,
      'validation_error',
      'XML DTD and ENTITY declarations are not permitted',
      { reason: 'xxe_blocked' },
    );
  }
}

export function parseStrictXml(xml: string): XmlElement {
  if (xml.length > MAX_XML_LENGTH) {
    throw new HttpError(
      400,
      'validation_error',
      `XML payload exceeds maximum allowed size (${MAX_XML_LENGTH} characters)`,
      { reason: 'xml_size_exceeded' },
    );
  }
  assertNoXxe(xml);
  const src = xml.replace(/^\uFEFF/, '');
  let pos = 0;
  let elementCount = 0;
  const len = src.length;

  function skipIgnored(): void {
    while (pos < len) {
      while (pos < len && /\s/.test(src[pos]!)) pos++;
      if (src.startsWith('<?', pos)) {
        const end = src.indexOf('?>', pos + 2);
        if (end === -1)
          throw new HttpError(400, 'validation_error', 'Unterminated XML processing instruction');
        pos = end + 2;
      } else if (src.startsWith('<!--', pos)) {
        const end = src.indexOf('-->', pos + 4);
        if (end === -1) throw new HttpError(400, 'validation_error', 'Unterminated XML comment');
        pos = end + 3;
      } else {
        break;
      }
    }
  }

  function readName(): string {
    const start = pos;
    while (pos < len && /[A-Za-z0-9_.:-]/.test(src[pos]!)) pos++;
    if (pos === start) {
      throw new HttpError(400, 'validation_error', `Expected XML name at offset ${pos}`);
    }
    return src.slice(start, pos);
  }

  function parseElement(depth: number): XmlElement {
    if (depth > MAX_XML_NESTING_DEPTH) {
      throw new HttpError(
        400,
        'validation_error',
        `XML nesting depth exceeds maximum allowed (${MAX_XML_NESTING_DEPTH})`,
        { reason: 'xml_depth_exceeded' },
      );
    }
    elementCount += 1;
    if (elementCount > MAX_XML_ELEMENTS) {
      throw new HttpError(
        400,
        'validation_error',
        `XML element count exceeds maximum allowed (${MAX_XML_ELEMENTS})`,
        { reason: 'xml_element_limit_exceeded' },
      );
    }
    if (src[pos] !== '<') {
      throw new HttpError(400, 'validation_error', `Expected '<' at offset ${pos}`);
    }
    pos++; // skip '<'
    const tag = readName();
    const { prefix, localName } = splitTagName(tag);
    const attrs: Record<string, string> = {};

    while (pos < len) {
      while (pos < len && /\s/.test(src[pos]!)) pos++;
      if (src.startsWith('/>', pos)) {
        pos += 2;
        return { tag, localName, prefix, attrs, children: [] };
      }
      if (src[pos] === '>') {
        pos++;
        break;
      }
      const attrName = readName();
      while (pos < len && /\s/.test(src[pos]!)) pos++;
      if (src[pos] !== '=') {
        throw new HttpError(400, 'validation_error', `Expected '=' after attribute ${attrName}`);
      }
      pos++;
      while (pos < len && /\s/.test(src[pos]!)) pos++;
      const quote = src[pos];
      if (quote !== '"' && quote !== "'") {
        throw new HttpError(400, 'validation_error', `Expected quote for attribute ${attrName}`);
      }
      pos++;
      const valStart = pos;
      const valEnd = src.indexOf(quote, valStart);
      if (valEnd === -1) {
        throw new HttpError(400, 'validation_error', `Unterminated attribute ${attrName}`);
      }
      attrs[attrName] = decodeXmlEntities(src.slice(valStart, valEnd));
      pos = valEnd + 1;
    }

    const children: Array<XmlElement | string> = [];
    while (pos < len) {
      if (src.startsWith('<!--', pos)) {
        const end = src.indexOf('-->', pos + 4);
        if (end === -1) throw new HttpError(400, 'validation_error', 'Unterminated XML comment');
        pos = end + 3;
        continue;
      }
      if (src.startsWith('<![CDATA[', pos)) {
        const end = src.indexOf(']]>', pos + 9);
        if (end === -1) throw new HttpError(400, 'validation_error', 'Unterminated CDATA section');
        children.push(src.slice(pos + 9, end));
        pos = end + 3;
        continue;
      }
      if (src.startsWith('</', pos)) {
        pos += 2;
        const closeTag = readName();
        while (pos < len && /\s/.test(src[pos]!)) pos++;
        if (src[pos] !== '>') {
          throw new HttpError(400, 'validation_error', `Expected '>' closing tag ${closeTag}`);
        }
        pos++;
        if (closeTag !== tag) {
          throw new HttpError(
            400,
            'validation_error',
            `Mismatched XML closing tag </${closeTag}> for <${tag}>`,
          );
        }
        return { tag, localName, prefix, attrs, children };
      }
      if (src[pos] === '<') {
        children.push(parseElement(depth + 1));
        continue;
      }
      const nextLt = src.indexOf('<', pos);
      if (nextLt === -1) {
        throw new HttpError(400, 'validation_error', `Unclosed XML element <${tag}>`);
      }
      const text = decodeXmlEntities(src.slice(pos, nextLt));
      if (text.length > 0) {
        children.push(text);
      }
      pos = nextLt;
    }

    throw new HttpError(400, 'validation_error', `Unexpected EOF inside <${tag}>`);
  }

  skipIgnored();
  const root = parseElement(1);
  skipIgnored();
  return root;
}

function getElementText(el: XmlElement): string {
  let out = '';
  for (const child of el.children) {
    if (typeof child === 'string') {
      out += child;
    } else {
      out += getElementText(child);
    }
  }
  return out;
}

function findDirectChildren(el: XmlElement, localName: string): XmlElement[] {
  return el.children.filter(
    (c): c is XmlElement => typeof c !== 'string' && c.localName === localName,
  );
}

function findAllDescendants(
  el: XmlElement,
  localName: string,
  out: XmlElement[] = [],
): XmlElement[] {
  for (const child of el.children) {
    if (typeof child !== 'string') {
      if (child.localName === localName) {
        out.push(child);
      }
      findAllDescendants(child, localName, out);
    }
  }
  return out;
}

function findElementsById(
  el: XmlElement,
  id: string,
  inheritedNs: Record<string, string> = {},
  out: Array<{ element: XmlElement; inheritedNs: Record<string, string> }> = [],
): Array<{ element: XmlElement; inheritedNs: Record<string, string> }> {
  const nextNs = { ...inheritedNs };
  for (const [k, v] of Object.entries(el.attrs)) {
    if (k === 'xmlns') nextNs[''] = v;
    else if (k.startsWith('xmlns:')) nextNs[k.slice(6)] = v;
  }

  if (el.attrs['ID'] === id || el.attrs['Id'] === id || el.attrs['id'] === id) {
    out.push({ element: el, inheritedNs });
  }
  for (const child of el.children) {
    if (typeof child !== 'string') {
      findElementsById(child, id, nextNs, out);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Exclusive XML Canonicalization (http://www.w3.org/2001/10/xml-exc-c14n#)
// ---------------------------------------------------------------------------

function escapeC14nText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeC14nAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#x9;')
    .replace(/\n/g, '&#xA;')
    .replace(/\r/g, '&#xD;');
}

export function exclusiveC14n(
  el: XmlElement,
  inheritedNs: Record<string, string> = {},
  renderedNs: Record<string, string> = {},
  options: { inclusivePrefixes?: Set<string>; omitSignatureElement?: XmlElement | null } = {},
): string {
  const inScopeNs: Record<string, string> = { ...inheritedNs };
  for (const [k, v] of Object.entries(el.attrs)) {
    if (k === 'xmlns') inScopeNs[''] = v;
    else if (k.startsWith('xmlns:')) inScopeNs[k.slice(6)] = v;
  }

  // Determine visibly utilized namespace prefixes on this element
  const utilized = new Set<string>();
  utilized.add(el.prefix);
  const nonNsAttrs: Array<{
    name: string;
    prefix: string;
    localName: string;
    nsUri: string;
    value: string;
  }> = [];

  for (const [k, v] of Object.entries(el.attrs)) {
    if (k === 'xmlns' || k.startsWith('xmlns:')) {
      continue;
    }
    const { prefix, localName } = splitTagName(k);
    if (prefix) {
      utilized.add(prefix);
    }
    nonNsAttrs.push({
      name: k,
      prefix,
      localName,
      nsUri: prefix ? (inScopeNs[prefix] ?? '') : '',
      value: v,
    });
  }

  if (options.inclusivePrefixes) {
    for (const p of options.inclusivePrefixes) {
      const normalized = p === '#default' ? '' : p;
      if (inScopeNs[normalized] !== undefined) {
        utilized.add(normalized);
      }
    }
  }

  const nextRenderedNs: Record<string, string> = { ...renderedNs };
  const nsDecls: Array<[string, string]> = [];

  for (const prefix of Array.from(utilized).sort()) {
    const uri = inScopeNs[prefix];
    if (uri === undefined) {
      continue;
    }
    if (prefix === '' && uri === '' && renderedNs[''] === undefined) {
      continue;
    }
    if (renderedNs[prefix] !== uri) {
      nsDecls.push([prefix === '' ? 'xmlns' : `xmlns:${prefix}`, uri]);
      nextRenderedNs[prefix] = uri;
    }
  }

  nonNsAttrs.sort((a, b) => {
    if (a.nsUri !== b.nsUri) return a.nsUri < b.nsUri ? -1 : 1;
    return a.localName < b.localName ? -1 : a.localName > b.localName ? 1 : 0;
  });

  let out = `<${el.tag}`;
  for (const [k, v] of nsDecls) {
    out += ` ${k}="${escapeC14nAttr(v)}"`;
  }
  for (const attr of nonNsAttrs) {
    out += ` ${attr.name}="${escapeC14nAttr(attr.value)}"`;
  }
  out += '>';

  for (const child of el.children) {
    if (typeof child === 'string') {
      out += escapeC14nText(child);
    } else if (options.omitSignatureElement && child === options.omitSignatureElement) {
      continue;
    } else {
      out += exclusiveC14n(child, inScopeNs, nextRenderedNs, options);
    }
  }

  out += `</${el.tag}>`;
  return out;
}

// ---------------------------------------------------------------------------
// Certificate Normalization & Validation
// ---------------------------------------------------------------------------

export function normalizeX509Pem(rawCert: string): {
  pem: string;
  subject: string;
  validTo: string;
  cert: crypto.X509Certificate;
} {
  const cleaned = rawCert.trim();
  const base64Body = cleaned
    .replace(/-----BEGIN CERTIFICATE-----/g, '')
    .replace(/-----END CERTIFICATE-----/g, '')
    .replace(/\s+/g, '');

  if (!base64Body) {
    throw new HttpError(400, 'validation_error', 'X.509 certificate cannot be empty');
  }

  const lines = base64Body.match(/.{1,64}/g) ?? [base64Body];
  const pem = `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----`;

  try {
    const cert = new crypto.X509Certificate(pem);
    return {
      pem,
      subject: cert.subject,
      validTo: cert.validTo,
      cert,
    };
  } catch (err) {
    throw new HttpError(
      400,
      'validation_error',
      `Invalid X.509 certificate: ${err instanceof Error ? err.message : 'parse failed'}`,
    );
  }
}

// ---------------------------------------------------------------------------
// SAML 2.0 IdP Metadata Parser & SP Metadata / AuthnRequest Builders
// ---------------------------------------------------------------------------

export interface ParsedSamlIdpMetadata {
  idp_entity_id: string;
  sso_url: string;
  certificate_pem: string;
  certificate_subject: string;
  certificate_valid_to: string;
  name_id_format: string | null;
}

export function parseSamlIdpMetadataXml(xml: string): ParsedSamlIdpMetadata {
  const root = parseStrictXml(xml);
  const entityDescriptor =
    root.localName === 'EntityDescriptor' ? root : findAllDescendants(root, 'EntityDescriptor')[0];

  if (!entityDescriptor || !entityDescriptor.attrs['entityID']) {
    throw new HttpError(
      400,
      'validation_error',
      'SAML IdP metadata XML is missing EntityDescriptor@entityID',
    );
  }

  const idpDescriptor = findAllDescendants(entityDescriptor, 'IDPSSODescriptor')[0];
  if (!idpDescriptor) {
    throw new HttpError(
      400,
      'validation_error',
      'SAML IdP metadata XML is missing IDPSSODescriptor',
    );
  }

  const ssoServices = findAllDescendants(idpDescriptor, 'SingleSignOnService');
  const preferredSso =
    ssoServices.find((s) => (s.attrs['Binding'] ?? '').includes('HTTP-Redirect')) ??
    ssoServices.find((s) => (s.attrs['Binding'] ?? '').includes('HTTP-POST')) ??
    ssoServices[0];

  const ssoUrl = preferredSso?.attrs['Location'];
  if (!ssoUrl) {
    throw new HttpError(
      400,
      'validation_error',
      'SAML IdP metadata XML is missing SingleSignOnService@Location',
    );
  }

  const keyDescriptors = findAllDescendants(idpDescriptor, 'KeyDescriptor');
  const signingKey =
    keyDescriptors.find((k) => !k.attrs['use'] || k.attrs['use'] === 'signing') ??
    keyDescriptors[0];

  const certNode = signingKey
    ? findAllDescendants(signingKey, 'X509Certificate')[0]
    : findAllDescendants(idpDescriptor, 'X509Certificate')[0];

  if (!certNode) {
    throw new HttpError(
      400,
      'validation_error',
      'SAML IdP metadata XML is missing signing X509Certificate',
    );
  }

  const certInfo = normalizeX509Pem(getElementText(certNode));
  const nameIdFormatNode = findAllDescendants(idpDescriptor, 'NameIDFormat')[0];

  return {
    idp_entity_id: entityDescriptor.attrs['entityID'],
    sso_url: ssoUrl,
    certificate_pem: certInfo.pem,
    certificate_subject: certInfo.subject,
    certificate_valid_to: certInfo.validTo,
    name_id_format: nameIdFormatNode ? getElementText(nameIdFormatNode).trim() || null : null,
  };
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildSamlSpMetadataXml(params: {
  spEntityId: string;
  acsUrl: string;
  nameIdFormat?: string | null;
}): string {
  const nameIdFormat =
    params.nameIdFormat ?? 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress';
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${escapeXmlAttr(params.spEntityId)}">`,
    '  <md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">',
    `    <md:NameIDFormat>${escapeXmlAttr(nameIdFormat)}</md:NameIDFormat>`,
    `    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${escapeXmlAttr(params.acsUrl)}" index="0" isDefault="true"/>`,
    '  </md:SPSSODescriptor>',
    '</md:EntityDescriptor>',
  ].join('\n');
}

export function buildSamlAuthnRequest(params: {
  requestId: string;
  spEntityId: string;
  acsUrl: string;
  idpSsoUrl: string;
  relayState: string;
  nameIdFormat?: string | null;
  issueInstant?: Date;
}): { xml: string; redirectUrl: string } {
  const instant = (params.issueInstant ?? new Date()).toISOString();
  const nameIdFormat =
    params.nameIdFormat ?? 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress';

  const xml =
    `<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ` +
    `xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ` +
    `ID="${escapeXmlAttr(params.requestId)}" Version="2.0" ` +
    `IssueInstant="${escapeXmlAttr(instant)}" ` +
    `Destination="${escapeXmlAttr(params.idpSsoUrl)}" ` +
    `ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" ` +
    `AssertionConsumerServiceURL="${escapeXmlAttr(params.acsUrl)}">` +
    `<saml:Issuer>${escapeXmlAttr(params.spEntityId)}</saml:Issuer>` +
    `<samlp:NameIDPolicy Format="${escapeXmlAttr(nameIdFormat)}" AllowCreate="true"/>` +
    `</samlp:AuthnRequest>`;

  const deflated = zlib.deflateRawSync(Buffer.from(xml, 'utf8'));
  const encoded = deflated.toString('base64');
  const url = new URL(params.idpSsoUrl);
  url.searchParams.set('SAMLRequest', encoded);
  url.searchParams.set('RelayState', params.relayState);

  return { xml, redirectUrl: url.toString() };
}

// ---------------------------------------------------------------------------
// XML-DSig Verification & Signing Helper (RSA-SHA256/512, ECDSA-SHA256)
// ---------------------------------------------------------------------------

function resolveDigestAlgorithm(uri: string): string {
  switch (uri) {
    case 'http://www.w3.org/2001/04/xmlenc#sha256':
      return 'sha256';
    case 'http://www.w3.org/2001/04/xmlenc#sha512':
      return 'sha512';
    case 'http://www.w3.org/2000/09/xmldsig#sha1':
      return 'sha1';
    default:
      throw new HttpError(401, 'unauthorized', `Unsupported XML-DSig digest algorithm: ${uri}`);
  }
}

function resolveSignatureAlgorithm(uri: string): {
  nodeAlg: string;
  isEcdsa: boolean;
} {
  switch (uri) {
    case 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256':
      return { nodeAlg: 'RSA-SHA256', isEcdsa: false };
    case 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha512':
      return { nodeAlg: 'RSA-SHA512', isEcdsa: false };
    case 'http://www.w3.org/2000/09/xmldsig#rsa-sha1':
      return { nodeAlg: 'RSA-SHA1', isEcdsa: false };
    case 'http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256':
      return { nodeAlg: 'SHA256', isEcdsa: true };
    default:
      throw new HttpError(401, 'unauthorized', `Unsupported XML-DSig signature algorithm: ${uri}`);
  }
}

function verifyXmlSignatureNode(
  docRoot: XmlElement,
  signatureEl: XmlElement,
  signatureInheritedNs: Record<string, string>,
  idpCert: crypto.X509Certificate,
): XmlElement {
  const signedInfo = findDirectChildren(signatureEl, 'SignedInfo')[0];
  const sigValEl = findDirectChildren(signatureEl, 'SignatureValue')[0];
  if (!signedInfo || !sigValEl) {
    throw new HttpError(401, 'unauthorized', 'Malformed SAML ds:Signature block');
  }

  const sigMethodEl = findDirectChildren(signedInfo, 'SignatureMethod')[0];
  const sigAlgUri = sigMethodEl?.attrs['Algorithm'] ?? '';
  const { nodeAlg, isEcdsa } = resolveSignatureAlgorithm(sigAlgUri);

  const referenceEl = findDirectChildren(signedInfo, 'Reference')[0];
  if (!referenceEl) {
    throw new HttpError(401, 'unauthorized', 'SAML ds:SignedInfo missing ds:Reference');
  }

  const uri = referenceEl.attrs['URI'] ?? '';
  if (!uri.startsWith('#') || uri.length < 2) {
    throw new HttpError(401, 'unauthorized', 'SAML ds:Reference must use an explicit #ID URI');
  }
  const refId = uri.slice(1);

  const matches = findElementsById(docRoot, refId);
  if (matches.length !== 1) {
    throw new HttpError(
      401,
      'unauthorized',
      `SAML signature reference #${refId} matched ${matches.length} elements (XSW rejected)`,
    );
  }
  const { element: referencedEl, inheritedNs: refInheritedNs } = matches[0]!;

  // Collect InclusiveNamespaces PrefixList if present on Reference Transform
  const inclusivePrefixes = new Set<string>();
  const refIncNs = findAllDescendants(referenceEl, 'InclusiveNamespaces')[0];
  if (refIncNs?.attrs['PrefixList']) {
    for (const p of refIncNs.attrs['PrefixList'].trim().split(/\s+/)) {
      if (p) inclusivePrefixes.add(p);
    }
  }

  const digestMethodEl = findDirectChildren(referenceEl, 'DigestMethod')[0];
  const digestValEl = findDirectChildren(referenceEl, 'DigestValue')[0];
  if (!digestMethodEl?.attrs['Algorithm'] || !digestValEl) {
    throw new HttpError(
      401,
      'unauthorized',
      'SAML ds:Reference missing DigestMethod or DigestValue',
    );
  }

  const digestAlg = resolveDigestAlgorithm(digestMethodEl.attrs['Algorithm']);
  const canonicalReferenced = exclusiveC14n(
    referencedEl,
    refInheritedNs,
    {},
    {
      inclusivePrefixes,
      omitSignatureElement: signatureEl,
    },
  );

  const actualDigest = crypto.createHash(digestAlg).update(canonicalReferenced, 'utf8').digest();
  const expectedDigest = Buffer.from(getElementText(digestValEl).replace(/\s+/g, ''), 'base64');

  if (
    actualDigest.length !== expectedDigest.length ||
    !crypto.timingSafeEqual(actualDigest, expectedDigest)
  ) {
    throw new HttpError(401, 'unauthorized', 'SAML XML digest verification failed');
  }

  // Canonicalize ds:SignedInfo with inherited namespaces from root -> Signature -> SignedInfo
  const sigNs: Record<string, string> = { ...signatureInheritedNs };
  for (const [k, v] of Object.entries(signatureEl.attrs)) {
    if (k === 'xmlns') sigNs[''] = v;
    else if (k.startsWith('xmlns:')) sigNs[k.slice(6)] = v;
  }

  const c14nMethod = findDirectChildren(signedInfo, 'CanonicalizationMethod')[0];
  const siIncPrefixes = new Set<string>();
  const siIncNs = c14nMethod ? findAllDescendants(c14nMethod, 'InclusiveNamespaces')[0] : undefined;
  if (siIncNs?.attrs['PrefixList']) {
    for (const p of siIncNs.attrs['PrefixList'].trim().split(/\s+/)) {
      if (p) siIncPrefixes.add(p);
    }
  }

  const canonicalSignedInfo = exclusiveC14n(
    signedInfo,
    sigNs,
    {},
    {
      inclusivePrefixes: siIncPrefixes,
    },
  );

  const signatureBytes = Buffer.from(getElementText(sigValEl).replace(/\s+/g, ''), 'base64');
  let validSig = false;
  if (isEcdsa) {
    validSig = crypto.verify(
      nodeAlg,
      Buffer.from(canonicalSignedInfo, 'utf8'),
      { key: idpCert.publicKey, dsaEncoding: 'ieee-p1363' },
      signatureBytes,
    );
  } else {
    const verifier = crypto.createVerify(nodeAlg);
    verifier.update(canonicalSignedInfo, 'utf8');
    verifier.end();
    validSig = verifier.verify(idpCert.publicKey, signatureBytes);
  }

  if (!validSig) {
    throw new HttpError(
      401,
      'unauthorized',
      'SAML XML cryptographic signature verification failed',
    );
  }

  return referencedEl;
}

function collectInheritedNsForChild(
  parent: XmlElement,
  parentInherited: Record<string, string>,
): Record<string, string> {
  const next = { ...parentInherited };
  for (const [k, v] of Object.entries(parent.attrs)) {
    if (k === 'xmlns') next[''] = v;
    else if (k.startsWith('xmlns:')) next[k.slice(6)] = v;
  }
  return next;
}

export interface VerifiedSamlAssertion {
  assertionId: string;
  nameId: string;
  email: string;
  name: string;
  groups: string[];
  notOnOrAfter: Date;
}

export function verifySamlResponse(params: {
  samlResponseBase64: string;
  idpCertificatePem: string;
  expectedAcsUrl: string;
  expectedSpEntityId: string;
  expectedInResponseTo?: string | null;
  wantAssertionsSigned?: boolean;
  clockSkewSeconds?: number;
  now?: Date;
}): VerifiedSamlAssertion {
  let xml: string;
  try {
    xml = Buffer.from(params.samlResponseBase64.trim(), 'base64').toString('utf8');
  } catch {
    throw new HttpError(400, 'validation_error', 'Invalid Base64 SAMLResponse');
  }
  if (!xml.includes('<')) {
    throw new HttpError(400, 'validation_error', 'Decoded SAMLResponse is not valid XML');
  }

  const root = parseStrictXml(xml);
  if (root.localName !== 'Response') {
    throw new HttpError(400, 'validation_error', 'SAMLResponse root element must be Response');
  }

  const { cert: idpCert } = normalizeX509Pem(params.idpCertificatePem);
  const now = params.now ?? new Date();
  const skewMs = (params.clockSkewSeconds ?? 120) * 1000;

  // Check StatusCode
  const statusEl = findDirectChildren(root, 'Status')[0];
  const statusCodeEl = statusEl ? findDirectChildren(statusEl, 'StatusCode')[0] : undefined;
  if (statusCodeEl?.attrs['Value'] !== 'urn:oasis:names:tc:SAML:2.0:status:Success') {
    throw new HttpError(
      401,
      'unauthorized',
      `SAML authentication failed with status: ${statusCodeEl?.attrs['Value'] ?? 'unknown'}`,
    );
  }

  // Destination check if present on Response
  if (root.attrs['Destination'] && root.attrs['Destination'] !== params.expectedAcsUrl) {
    throw new HttpError(401, 'unauthorized', 'SAML Response Destination mismatch');
  }

  // Verify signature: prefer direct signature on Assertion, or direct signature on Response
  const rootChildNs = collectInheritedNsForChild(root, {});
  const directAssertions = findDirectChildren(root, 'Assertion');
  let verifiedAssertion: XmlElement | null = null;

  for (const assertion of directAssertions) {
    const assertionSig = findDirectChildren(assertion, 'Signature')[0];
    if (assertionSig) {
      const assertionChildNs = collectInheritedNsForChild(assertion, rootChildNs);
      const signedEl = verifyXmlSignatureNode(root, assertionSig, assertionChildNs, idpCert);
      if (signedEl === assertion) {
        verifiedAssertion = assertion;
        break;
      }
    }
  }

  if (!verifiedAssertion) {
    const responseSig = findDirectChildren(root, 'Signature')[0];
    if (responseSig) {
      const signedEl = verifyXmlSignatureNode(root, responseSig, rootChildNs, idpCert);
      if (signedEl === root) {
        if (directAssertions.length !== 1) {
          throw new HttpError(
            401,
            'unauthorized',
            'Signed SAML Response must contain exactly one direct Assertion',
          );
        }
        verifiedAssertion = directAssertions[0]!;
      }
    }
  }

  if (!verifiedAssertion) {
    if (params.wantAssertionsSigned !== false) {
      throw new HttpError(401, 'unauthorized', 'SAML Assertion signature is missing or invalid');
    }
    if (directAssertions.length !== 1) {
      throw new HttpError(401, 'unauthorized', 'SAML Response must contain one Assertion');
    }
    verifiedAssertion = directAssertions[0]!;
  }

  const assertionId = verifiedAssertion.attrs['ID'];
  if (!assertionId) {
    throw new HttpError(401, 'unauthorized', 'SAML Assertion missing ID attribute');
  }

  // Validate SubjectConfirmationData (Recipient, InResponseTo, NotOnOrAfter)
  const subjectEl = findDirectChildren(verifiedAssertion, 'Subject')[0];
  const nameIdEl = subjectEl ? findDirectChildren(subjectEl, 'NameID')[0] : undefined;
  const nameId = nameIdEl ? getElementText(nameIdEl).trim() : '';

  const subjConfData = subjectEl
    ? findAllDescendants(subjectEl, 'SubjectConfirmationData')[0]
    : undefined;

  if (
    subjConfData?.attrs['Recipient'] &&
    subjConfData.attrs['Recipient'] !== params.expectedAcsUrl
  ) {
    throw new HttpError(401, 'unauthorized', 'SAML SubjectConfirmationData Recipient mismatch');
  }

  const inResponseTo = subjConfData?.attrs['InResponseTo'] ?? root.attrs['InResponseTo'] ?? null;
  if (params.expectedInResponseTo && inResponseTo !== params.expectedInResponseTo) {
    throw new HttpError(
      401,
      'unauthorized',
      'SAML InResponseTo does not match pending AuthnRequest',
    );
  }

  if (subjConfData?.attrs['NotOnOrAfter']) {
    const exp = Date.parse(subjConfData.attrs['NotOnOrAfter']);
    if (!Number.isFinite(exp) || now.getTime() > exp + skewMs) {
      throw new HttpError(401, 'unauthorized', 'SAML SubjectConfirmationData has expired');
    }
  }

  // Validate Conditions (NotBefore, NotOnOrAfter, Audience)
  const conditionsEl = findDirectChildren(verifiedAssertion, 'Conditions')[0];
  let notOnOrAfter = new Date(now.getTime() + 10 * 60 * 1000);
  if (conditionsEl) {
    if (conditionsEl.attrs['NotBefore']) {
      const nb = Date.parse(conditionsEl.attrs['NotBefore']);
      if (!Number.isFinite(nb) || now.getTime() + skewMs < nb) {
        throw new HttpError(401, 'unauthorized', 'SAML Assertion is not yet valid (NotBefore)');
      }
    }
    if (conditionsEl.attrs['NotOnOrAfter']) {
      const noa = Date.parse(conditionsEl.attrs['NotOnOrAfter']);
      if (!Number.isFinite(noa) || now.getTime() > noa + skewMs) {
        throw new HttpError(401, 'unauthorized', 'SAML Assertion has expired (NotOnOrAfter)');
      }
      notOnOrAfter = new Date(noa);
    }

    const audiences = findAllDescendants(conditionsEl, 'Audience').map((a) =>
      getElementText(a).trim(),
    );
    if (audiences.length > 0 && !audiences.includes(params.expectedSpEntityId)) {
      throw new HttpError(
        401,
        'unauthorized',
        'SAML Audience does not match Service Provider Entity ID',
      );
    }
  }

  // Extract Attributes exclusively from the verified Assertion
  const attrs = new Map<string, string[]>();
  const attrStatement = findDirectChildren(verifiedAssertion, 'AttributeStatement')[0];
  if (attrStatement) {
    for (const attr of findDirectChildren(attrStatement, 'Attribute')) {
      const key = (attr.attrs['Name'] ?? attr.attrs['FriendlyName'] ?? '').toLowerCase();
      if (!key) continue;
      const values = findDirectChildren(attr, 'AttributeValue')
        .map((v) => getElementText(v).trim())
        .filter(Boolean);
      attrs.set(key, values);
    }
  }

  const pickAttr = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      const found = attrs.get(k.toLowerCase());
      if (found && found[0]) return found[0];
    }
    return undefined;
  };

  const email = (
    pickAttr(
      'email',
      'mail',
      'emailaddress',
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress',
      'urn:oid:0.9.2342.19200300.100.1.3',
    ) ?? (nameId.includes('@') ? nameId : '')
  )
    .trim()
    .toLowerCase();

  if (!email || !email.includes('@')) {
    throw new HttpError(
      401,
      'unauthorized',
      'SAML Assertion did not include a valid email address',
    );
  }

  const givenName = pickAttr(
    'givenname',
    'firstname',
    'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname',
  );
  const familyName = pickAttr(
    'sn',
    'surname',
    'lastname',
    'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname',
  );
  const displayName =
    pickAttr(
      'displayname',
      'name',
      'cn',
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name',
    ) ??
    ([givenName, familyName].filter(Boolean).join(' ').trim() || email.split('@')[0] || 'SSO User');

  const groups =
    attrs.get('groups') ??
    attrs.get('group') ??
    attrs.get('http://schemas.xmlsoap.org/claims/group') ??
    [];

  return {
    assertionId,
    nameId: nameId || email,
    email,
    name: displayName,
    groups,
    notOnOrAfter,
  };
}

/**
 * Generates an enveloped XML-DSig `<ds:Signature>` for a parsed SAML element (used by tests/IdP mocks).
 */
export function buildEnvelopedRsaSha256SignatureXml(params: {
  targetXml: string;
  targetId: string;
  privateKeyPem: string;
  certificatePem?: string;
  inheritedNs?: Record<string, string>;
}): string {
  const el = parseStrictXml(params.targetXml);
  const inherited = params.inheritedNs ?? {};
  const canonicalTarget = exclusiveC14n(el, inherited, {});
  const digestB64 = crypto.createHash('sha256').update(canonicalTarget, 'utf8').digest('base64');

  const signedInfoXml =
    `<ds:SignedInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">` +
    `<ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>` +
    `<ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>` +
    `<ds:Reference URI="#${escapeXmlAttr(params.targetId)}">` +
    `<ds:Transforms>` +
    `<ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/>` +
    `<ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>` +
    `</ds:Transforms>` +
    `<ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>` +
    `<ds:DigestValue>${digestB64}</ds:DigestValue>` +
    `</ds:Reference>` +
    `</ds:SignedInfo>`;

  const signedInfoEl = parseStrictXml(signedInfoXml);
  const canonicalSignedInfo = exclusiveC14n(
    signedInfoEl,
    { ...inherited, ds: 'http://www.w3.org/2000/09/xmldsig#' },
    {},
  );
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(canonicalSignedInfo, 'utf8');
  signer.end();
  const sigB64 = signer.sign(params.privateKeyPem, 'base64');

  const certBody = params.certificatePem
    ? params.certificatePem
        .replace(/-----BEGIN CERTIFICATE-----/g, '')
        .replace(/-----END CERTIFICATE-----/g, '')
        .replace(/\s+/g, '')
    : null;

  const keyInfo = certBody
    ? `<ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certBody}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>`
    : '';

  return `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">${signedInfoXml}<ds:SignatureValue>${sigB64}</ds:SignatureValue>${keyInfo}</ds:Signature>`;
}
