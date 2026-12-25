#!/usr/bin/env node
/**
 * Yesson Consumer Testing LAN Gateway (Zero-Dependency, 100% OSI).
 *
 * Serves the production offline-first PWA (`apps/web/dist`) on a single origin over both
 * HTTP (`:4173`) and HTTPS (`:8443`, with an auto-generated local X.509 v3 Root CA + SAN
 * server certificate), reverse-proxies REST API routes to `@yesson/server` (`:3001`),
 * pipes `/ws` WebSocket upgrades to Hocuspocus (`:1234`), and serves a `/connect` setup
 * portal with QR codes, CA certificate download, and browser web-performance testing guides.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------------------
// Minimal RFC 5280 ASN.1 DER X.509 v3 Certificate Generator (ECDSA P-256 + SHA-256)
// ---------------------------------------------------------------------------

function derLen(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.concat(content);
  return Buffer.concat([Buffer.from([tag]), derLen(buf.length), buf]);
}

function derSeq(items) {
  return derTag(0x30, items);
}

function derSet(items) {
  return derTag(0x31, items);
}

function derOctetString(buf) {
  return derTag(0x04, buf);
}

function derBitString(buf) {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function derBool(val) {
  return Buffer.from([0x01, 0x01, val ? 0xff : 0x00]);
}

function derInt(input) {
  let buf = Buffer.isBuffer(input) ? input : Buffer.from([input]);
  while (buf.length > 1 && buf[0] === 0x00 && (buf[1] & 0x80) === 0) {
    buf = buf.subarray(1);
  }
  if ((buf[0] & 0x80) !== 0) {
    buf = Buffer.concat([Buffer.from([0x00]), buf]);
  }
  return derTag(0x02, buf);
}

function derOid(oidStr) {
  const parts = oidStr.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i += 1) {
    let v = parts[i];
    const enc = [v & 0x7f];
    v >>= 7;
    while (v > 0) {
      enc.unshift((v & 0x7f) | 0x80);
      v >>= 7;
    }
    out.push(...enc);
  }
  return derTag(0x06, Buffer.from(out));
}

function derUtf8(str) {
  return derTag(0x0c, Buffer.from(str, 'utf8'));
}

function derUtcTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const yy = String(date.getUTCFullYear()).slice(-2);
  const s = `${yy}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  return derTag(0x17, Buffer.from(s, 'ascii'));
}

function derName(cn, org = 'Yesson Self-Hosted') {
  return derSeq([
    derSet([derSeq([derOid('2.5.4.10'), derUtf8(org)])]),
    derSet([derSeq([derOid('2.5.4.3'), derUtf8(cn)])]),
  ]);
}

function derExtension(oid, critical, valueBuf) {
  const items = [derOid(oid)];
  if (critical) items.push(derBool(true));
  items.push(derOctetString(valueBuf));
  return derSeq(items);
}

function encodeSanExtension(dnsNames, ipv4Addresses) {
  const entries = [];
  for (const dns of dnsNames) {
    entries.push(derTag(0x82, Buffer.from(dns, 'ascii')));
  }
  for (const ip of ipv4Addresses) {
    const octets = ip.split('.').map((p) => Number(p));
    if (octets.length === 4 && octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
      entries.push(derTag(0x87, Buffer.from(octets)));
    }
  }
  return derExtension('2.5.29.17', false, derSeq(entries));
}

function encodeCertToPem(derBuf) {
  const b64 = derBuf.toString('base64');
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

function signTbsCertificate(tbsDer, issuerPrivateKey) {
  const sigAlg = derSeq([derOid('1.2.840.10045.4.3.2')]); // ecdsa-with-SHA256
  const sig = crypto.sign('sha256', tbsDer, issuerPrivateKey);
  return derSeq([tbsDer, sigAlg, derBitString(sig)]);
}

/**
 * Generates an ephemeral or persisted local X.509 v3 Root CA + SAN Server Leaf certificate
 * using pure Node `node:crypto` (zero external OpenSSL / mkcert binary required).
 */
export function generateLocalLanTlsBundle({
  dnsNames = ['localhost'],
  ipv4Addresses = ['127.0.0.1'],
} = {}) {
  const now = new Date();
  const notBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const caNotAfter = new Date(now.getTime() + 1825 * 24 * 60 * 60 * 1000); // 5 years
  const leafNotAfter = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000); // 1 year

  const sigAlg = derSeq([derOid('1.2.840.10045.4.3.2')]);
  const caKeys = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const leafKeys = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });

  const caSpki = caKeys.publicKey.export({ type: 'spki', format: 'der' });
  const leafSpki = leafKeys.publicKey.export({ type: 'spki', format: 'der' });

  const caKeyId = crypto.createHash('sha1').update(caSpki).digest();
  const leafKeyId = crypto.createHash('sha1').update(leafSpki).digest();

  const caSubject = derName('Yesson Local Testing Root CA');
  const caSerial = crypto.randomBytes(12);
  caSerial[0] &= 0x7f;
  caSerial[0] |= 0x01;

  // BasicConstraints: CA:TRUE, KeyUsage: keyCertSign(5) + cRLSign(6) -> bitmask 0x06 (unused bits 1)
  const caExtensions = derTag(
    0xa3,
    derSeq([
      derExtension('2.5.29.19', true, derSeq([derBool(true)])),
      derExtension('2.5.29.15', true, Buffer.from([0x03, 0x02, 0x01, 0x06])),
      derExtension('2.5.29.14', false, derOctetString(caKeyId)),
    ]),
  );

  const caTbs = derSeq([
    derTag(0xa0, derInt(2)), // v3
    derInt(caSerial),
    sigAlg,
    caSubject,
    derSeq([derUtcTime(notBefore), derUtcTime(caNotAfter)]),
    caSubject,
    caSpki,
    caExtensions,
  ]);
  const caCertDer = signTbsCertificate(caTbs, caKeys.privateKey);
  const caCertPem = encodeCertToPem(caCertDer);

  const leafSubject = derName('Yesson LAN Testing Server');
  const leafSerial = crypto.randomBytes(12);
  leafSerial[0] &= 0x7f;
  leafSerial[0] |= 0x01;

  const uniqueDns = Array.from(new Set(['localhost', ...dnsNames]));
  const uniqueIps = Array.from(new Set(['127.0.0.1', ...ipv4Addresses]));

  // KeyUsage: digitalSignature(0) + keyEncipherment(2) -> 0xa0 (unused bits 5)
  // ExtendedKeyUsage: serverAuth (1.3.6.1.5.5.7.3.1)
  const leafExtensions = derTag(
    0xa3,
    derSeq([
      derExtension('2.5.29.19', true, derSeq([])),
      derExtension('2.5.29.15', true, Buffer.from([0x03, 0x02, 0x05, 0xa0])),
      derExtension('2.5.29.37', false, derSeq([derOid('1.3.6.1.5.5.7.3.1')])),
      derExtension('2.5.29.14', false, derOctetString(leafKeyId)),
      derExtension('2.5.29.35', false, derSeq([derTag(0x80, caKeyId)])),
      encodeSanExtension(uniqueDns, uniqueIps),
    ]),
  );

  const leafTbs = derSeq([
    derTag(0xa0, derInt(2)), // v3
    derInt(leafSerial),
    sigAlg,
    caSubject,
    derSeq([derUtcTime(notBefore), derUtcTime(leafNotAfter)]),
    leafSubject,
    leafSpki,
    leafExtensions,
  ]);
  const leafCertDer = signTbsCertificate(leafTbs, caKeys.privateKey);
  const leafCertPem = encodeCertToPem(leafCertDer);
  const leafKeyPem = leafKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  return {
    caCertPem,
    leafCertPem,
    leafKeyPem,
    dnsNames: uniqueDns,
    ipv4Addresses: uniqueIps,
  };
}

// ---------------------------------------------------------------------------
// Network Interface Discovery
// ---------------------------------------------------------------------------

export function detectLanIpv4Addresses() {
  const nets = os.networkInterfaces();
  const preferred = [];
  const secondary = [];

  for (const [ifaceName, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    const isVirtual = /vEthernet|WSL|Hyper-V|Loopback|VirtualBox|VMware|Docker/i.test(ifaceName);
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (addr.address.startsWith('169.254.')) continue; // link-local APIPA
      if (isVirtual) {
        secondary.push({ iface: ifaceName, ip: addr.address });
      } else {
        preferred.push({ iface: ifaceName, ip: addr.address });
      }
    }
  }
  return [...preferred, ...secondary];
}

// ---------------------------------------------------------------------------
// Minimal Pure-JS QR Code SVG Encoder (Versions 1..6, Byte Mode, ECC-L)
// ---------------------------------------------------------------------------

const QR_VERSIONS_L = [
  null,
  { size: 21, totalCodewords: 26, ecCodewords: 7, dataCodewords: 19, align: [] },
  { size: 25, totalCodewords: 44, ecCodewords: 10, dataCodewords: 34, align: [6, 18] },
  { size: 29, totalCodewords: 70, ecCodewords: 15, dataCodewords: 55, align: [6, 22] },
  { size: 33, totalCodewords: 100, ecCodewords: 20, dataCodewords: 80, align: [6, 26] },
  { size: 37, totalCodewords: 134, ecCodewords: 26, dataCodewords: 108, align: [6, 30] },
  { size: 41, totalCodewords: 172, ecCodewords: 36, dataCodewords: 136, align: [6, 34] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
}

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Array(ecLen).fill(0);
  for (const b of data) {
    const factor = b ^ rem[0];
    rem.shift();
    rem.push(0);
    for (let i = 0; i < ecLen; i += 1) {
      rem[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return rem;
}

function buildQrMatrix(text) {
  const bytes = Buffer.from(text, 'utf8');
  let ver = 0;
  for (let v = 1; v < QR_VERSIONS_L.length; v += 1) {
    // 4-bit mode + 8-bit length + bytes*8 + 4-bit terminator
    if (bytes.length + 2 <= QR_VERSIONS_L[v].dataCodewords) {
      ver = v;
      break;
    }
  }
  if (ver === 0) return null;
  const spec = QR_VERSIONS_L[ver];

  const bits = [];
  const pushBits = (val, count) => {
    for (let i = count - 1; i >= 0; i -= 1) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const maxDataBits = spec.dataCodewords * 8;
  for (let i = 0; i < 4 && bits.length < maxDataBits; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let b = 0; b < 8; b += 1) v = (v << 1) | bits[i + b];
    dataBytes.push(v);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (dataBytes.length < spec.dataCodewords) {
    dataBytes.push(padBytes[padIdx % 2]);
    padIdx += 1;
  }

  // Version 6 ECC-L uses 2 blocks of 68 data + 18 ec; versions 1..5 use 1 block
  let codewords;
  if (ver === 6) {
    const b1 = dataBytes.slice(0, 68);
    const b2 = dataBytes.slice(68, 136);
    const e1 = rsComputeEcc(b1, 18);
    const e2 = rsComputeEcc(b2, 18);
    codewords = [];
    for (let i = 0; i < 68; i += 1) codewords.push(b1[i], b2[i]);
    for (let i = 0; i < 18; i += 1) codewords.push(e1[i], e2[i]);
  } else {
    const ec = rsComputeEcc(dataBytes, spec.ecCodewords);
    codewords = [...dataBytes, ...ec];
  }

  const size = spec.size;
  const grid = Array.from({ length: size }, () => new Int8Array(size));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));

  const setModule = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    grid[r][c] = dark ? 1 : 0;
    reserved[r][c] = 1;
  };

  const drawFinder = (top, left) => {
    for (let r = -1; r <= 7; r += 1) {
      for (let c = -1; c <= 7; c += 1) {
        const dark =
          r >= 0 &&
          r <= 6 &&
          c >= 0 &&
          c <= 6 &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        setModule(top + r, left + c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i += 1) {
    setModule(6, i, i % 2 === 0);
    setModule(i, 6, i % 2 === 0);
  }
  setModule(size - 8, 8, true); // Dark module

  if (spec.align.length > 0) {
    const pos = spec.align[1];
    for (let r = -2; r <= 2; r += 1) {
      for (let c = -2; c <= 2; c += 1) {
        const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
        setModule(pos + r, pos + c, dark);
      }
    }
  }

  // Reserve format info areas
  for (let i = 0; i < 9; i += 1) {
    reserved[8][i] = 1;
    reserved[i][8] = 1;
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8][size - 1 - i] = 1;
    reserved[size - 1 - i][8] = 1;
  }

  // Place data bits (mask 0: (r + c) % 2 === 0)
  const cwBits = [];
  for (const b of codewords) {
    for (let i = 7; i >= 0; i -= 1) cwBits.push((b >> i) & 1);
  }
  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = col - dx;
        if (reserved[r][c]) continue;
        const bit = bitIdx < cwBits.length ? cwBits[bitIdx] : 0;
        bitIdx += 1;
        const mask = (r + c) % 2 === 0 ? 1 : 0;
        grid[r][c] = bit ^ mask;
      }
    }
    upward = !upward;
  }

  // Write format info for ECC-L (01) + Mask 0 (000) -> 15-bit BCH + XOR 0x5412 = 0x77c4
  const fmt = 0x77c4;
  for (let i = 0; i <= 5; i += 1) grid[8][i] = (fmt >> (14 - i)) & 1;
  grid[8][7] = (fmt >> 8) & 1;
  grid[8][8] = (fmt >> 7) & 1;
  grid[7][8] = (fmt >> 6) & 1;
  for (let i = 0; i <= 5; i += 1) grid[5 - i][8] = (fmt >> (5 - i)) & 1;

  for (let i = 0; i < 8; i += 1) grid[8][size - 1 - i] = (fmt >> i) & 1;
  for (let i = 0; i < 7; i += 1) grid[size - 7 + i][8] = (fmt >> (14 - i)) & 1;

  return grid;
}

export function renderQrSvg(url, pixelSize = 160) {
  const matrix = buildQrMatrix(url);
  if (!matrix) {
    return `<div style="font-size:12px;color:#666">URL too long for compact QR</div>`;
  }
  const n = matrix.length;
  const quiet = 2;
  const view = n + quiet * 2;
  let pathD = '';
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (matrix[r][c] === 1) {
        pathD += `M${c + quiet},${r + quiet}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pixelSize}" height="${pixelSize}" viewBox="0 0 ${view} ${view}" shape-rendering="crispEdges" role="img" aria-label="QR code for ${escapeHtml(url)}"><rect width="${view}" height="${view}" fill="#ffffff"/><path d="${pathD}" fill="#111111"/></svg>`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ---------------------------------------------------------------------------
// MIME Types & HTTP/WS Reverse Proxy Gateway
// ---------------------------------------------------------------------------

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.crt': 'application/x-x509-ca-cert',
};

const API_PROXY_PREFIXES = [
  '/api/',
  '/api',
  '/internal/',
  '/internal',
  '/v1/',
  '/v1',
  '/health',
  '/oauth/',
  '/scim/',
  '/docs',
  '/openapi.json',
];

function shouldProxyToApi(pathname) {
  return API_PROXY_PREFIXES.some((prefix) =>
    prefix.endsWith('/')
      ? pathname.startsWith(prefix)
      : pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function renderConnectPortalHtml({ httpPort, httpsPort, lanIps, hasHttps }) {
  const primaryIp = lanIps[0]?.ip ?? '127.0.0.1';
  const httpUrl = `http://${primaryIp}:${httpPort}/`;
  const httpsUrl = `https://${primaryIp}:${httpsPort}/`;
  const certUrl = `http://${primaryIp}:${httpPort}/ca.crt`;

  const ipRows =
    lanIps.length > 0
      ? lanIps
          .map(
            (item) => `
          <div class="card">
            <div class="iface">${escapeHtml(item.iface)} — <code>${escapeHtml(item.ip)}</code></div>
            <div class="qr-grid">
              ${
                hasHttps
                  ? `<div class="qr-box">
                      <div class="badge green">HTTPS (Mobile PWA Offline + Install)</div>
                      <a href="https://${escapeHtml(item.ip)}:${httpsPort}/" target="_blank" rel="noopener">https://${escapeHtml(item.ip)}:${httpsPort}/</a>
                      <div class="qr">${renderQrSvg(`https://${item.ip}:${httpsPort}/`, 164)}</div>
                    </div>`
                  : ''
              }
              <div class="qr-box">
                <div class="badge blue">HTTP (Fast Browser / Desktop / Flag Mode)</div>
                <a href="http://${escapeHtml(item.ip)}:${httpPort}/" target="_blank" rel="noopener">http://${escapeHtml(item.ip)}:${httpPort}/</a>
                <div class="qr">${renderQrSvg(`http://${item.ip}:${httpPort}/`, 164)}</div>
              </div>
            </div>
          </div>`,
          )
          .join('\n')
      : `<div class="card">No non-loopback LAN IPv4 detected. Use <a href="http://127.0.0.1:${httpPort}/">http://127.0.0.1:${httpPort}/</a>.</div>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Yesson — Consumer Testing &amp; Device Setup Portal</title>
  <style>
    :root { color-scheme: light dark; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    body { margin: 0; padding: 24px 16px 48px; background: #f7f7f5; color: #2f2f2f; line-height: 1.5; }
    @media (prefers-color-scheme: dark) {
      body { background: #191919; color: #e6e6e4; }
      .card, .step { background: #232323 !important; border-color: #363636 !important; }
      code, pre { background: #151515 !important; }
    }
    .wrap { max-width: 920px; margin: 0 auto; }
    h1 { margin: 0 0 6px; font-size: 26px; }
    h2 { margin: 28px 0 10px; font-size: 18px; }
    .sub { opacity: 0.78; margin: 0 0 20px; }
    .card, .step { background: #fff; border: 1px solid #e5e5e3; border-radius: 12px; padding: 16px 18px; margin-bottom: 14px; }
    .iface { font-weight: 600; margin-bottom: 12px; }
    .qr-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; }
    .qr-box { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
    .qr { padding: 8px; background: #fff; border-radius: 8px; border: 1px solid #ddd; display: inline-flex; }
    .badge { font-size: 11px; font-weight: 600; padding: 3px 8px; border-radius: 999px; }
    .badge.green { background: #dcfce7; color: #166534; }
    .badge.blue { background: #dbeafe; color: #1e40af; }
    a { color: #2383e2; word-break: break-all; }
    .btn { display: inline-block; background: #2383e2; color: #fff !important; text-decoration: none; padding: 9px 14px; border-radius: 8px; font-weight: 600; font-size: 14px; margin-right: 8px; margin-top: 6px; }
    .btn.secondary { background: #444; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; background: #efefec; padding: 2px 5px; border-radius: 4px; }
    pre { overflow-x: auto; padding: 12px; border-radius: 8px; background: #efefec; font-size: 12.5px; }
    ol { padding-left: 20px; margin: 8px 0; }
    li { margin-bottom: 6px; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>✦ Yesson — Real-User Testing Portal</h1>
    <p class="sub">Single-origin LAN host serving the Production Offline PWA, REST API, and Hocuspocus Yjs WebSocket sync (<code>/ws</code>).</p>

    <div class="step">
      <strong>Quick Links (This Host):</strong><br/>
      <a class="btn" href="/">Open Yesson App Now</a>
      ${hasHttps ? `<a class="btn secondary" href="/ca.crt" download="yesson-lan-ca.crt">Download Local Root CA (yesson-lan-ca.crt)</a>` : ''}
      <a class="btn secondary" href="/health" target="_blank">Check /health JSON</a>
    </div>

    <h2>1. Connect Android &amp; Windows Devices on Same Wi-Fi / LAN</h2>
    ${ipRows}

    <h2>2. Android Mobile App (Installable Offline PWA + Auto-Resync)</h2>
    <div class="step">
      <p><strong>Option A — Full HTTPS Offline Mobile App (Recommended, Permanent Home-Screen Install):</strong></p>
      <ol>
        <li>On Android, download the local test certificate: <a href="${escapeHtml(certUrl)}">${escapeHtml(certUrl)}</a></li>
        <li>Open Android <strong>Settings → Security &amp; privacy → More security → Encryption &amp; credentials → Install a certificate → CA certificate</strong> and pick <code>yesson-lan-ca.crt</code>.</li>
        <li>Open <strong>${escapeHtml(httpsUrl)}</strong> in Chrome → tap the install banner (or Chrome menu <strong>⋮ → Install app</strong>) to install Yesson to your Home Screen.</li>
        <li><strong>Offline Resync Test:</strong> Open a page, toggle <em>Page Menu (⋯) → Available offline</em>, turn on <strong>Airplane Mode</strong>, reopen Yesson from your Home Screen, edit the page offline, then turn Airplane Mode OFF → edits automatically merge via Yjs CRDT with Desktop &amp; Web!</li>
      </ol>
      <p><strong>Option B — Zero-Certificate Fast Test (Chrome Flag on HTTP):</strong></p>
      <ol>
        <li>Open <code>chrome://flags/#unsafely-treat-insecure-origin-as-secure</code> in Android or Windows Chrome.</li>
        <li>Enable the flag, paste <code>${escapeHtml(httpUrl.replace(/\/$/, ''))}</code>, and relaunch Chrome.</li>
        <li>Open <strong>${escapeHtml(httpUrl)}</strong> — Service Worker offline caching &amp; PWA install activate immediately over HTTP.</li>
      </ol>
    </div>

    <h2>3. Windows Desktop App (Tauri v2 — Offline + Auto-Resync)</h2>
    <div class="step">
      <ol>
        <li>Install <code>desktop/Yesson_0.1.0_x64-setup.exe</code> (or run portable <code>desktop/yesson-desktop.exe</code>).</li>
        <li>In the <strong>Connect Your Yesson Server</strong> dialog, enter <code>${escapeHtml(httpUrl.replace(/\/$/, ''))}</code> (HTTP single-origin gateway, auto-derives <code>/ws</code>) — or <code>http://${escapeHtml(primaryIp)}:3001</code> (auto-derives <code>:1234</code>).</li>
        <li>Click <strong>Test Connection → Save &amp; Connect</strong>.</li>
        <li><strong>Offline Resync Test:</strong> Edit a page, disconnect Wi-Fi/Ethernet (or stop the host), keep editing &amp; restart Desktop offline (all pages stay readable/editable via IndexedDB), then reconnect → edits automatically sync back to Postgres &amp; Android!</li>
      </ol>
    </div>

    <h2>4. Browser Web Performance Testing (Windows &amp; Android Chrome/Firefox/Edge)</h2>
    <div class="step">
      <p>Open Yesson in any browser, press <code>F12</code> (or use Android remote DevTools via <code>chrome://inspect</code>), and run either live benchmark directly in the Console:</p>
      <pre>// 1) 5,000-block Editor Typing Frame Rate Test (Budget: ~60 FPS / 0 dropped)
(async () =&gt; {
  const b = window.__YESSON_EDITOR_BENCH__;
  const loaded = b.loadSyntheticBlocks(5000);
  b.focusMiddleBlock();
  for (let w = 0; w &lt; 5; w++) await new Promise(r =&gt; requestAnimationFrame(r));
  const samples = []; let prev = await new Promise(r =&gt; requestAnimationFrame(r));
  for (const ch of '0123456789abcdefghij') {
    b.typeCharViaEditor(ch);
    const now = await new Promise(r =&gt; requestAnimationFrame(r));
    samples.push(now - prev); prev = now;
  }
  const avg = samples.reduce((a, c) =&gt; a + c, 0) / samples.length;
  console.table({ hydrateMs: loaded.hydrateMs, fps: +(1000 / avg).toFixed(1), avgFrameMs: +avg.toFixed(2), maxFrameMs: +Math.max(...samples).toFixed(2), droppedOver20ms: samples.filter(d =&gt; d &gt; 20).length });
})();</pre>
      <pre>// 2) 100,000-row Virtualized Table Scroll Test (Insert /database inline first, then run)
(() =&gt; {
  const seeded = window.__yessonSeedRows?.(100000);
  console.log('Seeded rows:', seeded, '| Now scroll the table rapidly on Windows or Android touch!');
})();</pre>
    </div>
  </div>
</body>
</html>`;
}

function handleApiProxy(req, res, apiTarget) {
  const proxyReq = http.request(
    {
      hostname: apiTarget.hostname,
      port: apiTarget.port,
      path: req.url,
      method: req.method,
      headers: {
        ...req.headers,
        host: apiTarget.host,
      },
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
    }
    res.end(JSON.stringify({ error: 'upstream_unavailable', detail: err.message }));
  });
  req.pipe(proxyReq);
}

function handleWsUpgrade(req, socket, head, wsTarget) {
  const upstream = net.connect(wsTarget.port, wsTarget.hostname, () => {
    const reqHeaders = [];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      const v = req.rawHeaders[i + 1];
      if (k.toLowerCase() === 'host') {
        reqHeaders.push(`Host: ${wsTarget.hostname}:${wsTarget.port}`);
      } else {
        reqHeaders.push(`${k}: ${v}`);
      }
    }
    const targetPath = (req.url ?? '/').replace(/^\/ws(\/|$)/, '/');
    const handshake = `GET ${targetPath} HTTP/1.1\r\n${reqHeaders.join('\r\n')}\r\n\r\n`;
    upstream.write(handshake);
    if (head && head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on('error', () => {
    socket.destroy();
  });
  socket.on('error', () => {
    upstream.destroy();
  });
}

function serveStaticFile(filePath, res, { isSw = false, isHtml = false } = {}) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_BY_EXT[ext] ?? 'application/octet-stream';
  const headers = { 'Content-Type': mime };
  if (isSw) {
    headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
    headers['Service-Worker-Allowed'] = '/';
  } else if (isHtml || ext === '.webmanifest') {
    headers['Cache-Control'] = 'no-cache';
  } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
    headers['Cache-Control'] = 'public, max-age=31536000, immutable';
  }
  res.writeHead(200, headers);
  fs.createReadStream(filePath).pipe(res);
}

export async function startLanGateway(options = {}) {
  const webDistDir = path.resolve(
    options.webDistDir ??
      path.join(path.dirname(fileURLToPath(import.meta.url)), '../../apps/web/dist'),
  );
  const apiUrl = new URL(
    options.apiTarget ?? process.env['YESSON_API_TARGET'] ?? 'http://127.0.0.1:3001',
  );
  const wsUrl = new URL(
    options.wsTarget ?? process.env['YESSON_WS_TARGET'] ?? 'ws://127.0.0.1:1234',
  );
  const httpPort = Number(options.httpPort ?? process.env['YESSON_GATEWAY_HTTP_PORT'] ?? 4173);
  const httpsPort = Number(options.httpsPort ?? process.env['YESSON_GATEWAY_HTTPS_PORT'] ?? 8443);
  const host = options.host ?? process.env['YESSON_GATEWAY_HOST'] ?? '0.0.0.0';
  const tlsDir = options.tlsDir ? path.resolve(options.tlsDir) : null;
  const enableHttps = options.enableHttps !== false;

  const lanIps = detectLanIpv4Addresses();
  const extraIps = options.extraIps ?? [];
  const allIpv4s = Array.from(new Set(['127.0.0.1', ...lanIps.map((x) => x.ip), ...extraIps]));

  let tlsBundle = null;
  if (enableHttps) {
    tlsBundle = generateLocalLanTlsBundle({
      dnsNames: ['localhost', os.hostname()],
      ipv4Addresses: allIpv4s,
    });
    if (tlsDir) {
      fs.mkdirSync(tlsDir, { recursive: true });
      fs.writeFileSync(path.join(tlsDir, 'yesson-lan-ca.crt'), tlsBundle.caCertPem, 'utf8');
      fs.writeFileSync(path.join(tlsDir, 'server.crt'), tlsBundle.leafCertPem, 'utf8');
      fs.writeFileSync(path.join(tlsDir, 'server.key'), tlsBundle.leafKeyPem, 'utf8');
    }
  }

  const requestHandler = (req, res) => {
    const parsedUrl = new URL(req.url ?? '/', 'http://localhost');
    const pathname = decodeURIComponent(parsedUrl.pathname);

    if (pathname === '/connect' || pathname === '/connect/') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(
        renderConnectPortalHtml({
          httpPort,
          httpsPort,
          lanIps,
          hasHttps: Boolean(tlsBundle),
        }),
      );
      return;
    }

    if (pathname === '/ca.crt' && tlsBundle) {
      res.writeHead(200, {
        'Content-Type': 'application/x-x509-ca-cert',
        'Content-Disposition': 'attachment; filename="yesson-lan-ca.crt"',
        'Cache-Control': 'no-cache',
      });
      res.end(tlsBundle.caCertPem);
      return;
    }

    if (shouldProxyToApi(pathname)) {
      handleApiProxy(req, res, {
        hostname: apiUrl.hostname,
        port: Number(apiUrl.port || (apiUrl.protocol === 'https:' ? 443 : 80)),
        host: apiUrl.host,
      });
      return;
    }

    // Serve static production PWA files from webDistDir
    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const candidate = path.resolve(webDistDir, relPath);
    if (
      candidate.startsWith(webDistDir) &&
      fs.existsSync(candidate) &&
      fs.statSync(candidate).isFile()
    ) {
      serveStaticFile(candidate, res, {
        isSw: pathname === '/sw.js',
        isHtml: pathname.endsWith('.html') || pathname === '/',
      });
      return;
    }

    // SPA fallback to index.html
    const indexPath = path.join(webDistDir, 'index.html');
    if (fs.existsSync(indexPath)) {
      serveStaticFile(indexPath, res, { isHtml: true });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(
      `Yesson web dist not found at ${webDistDir}. Run pnpm --filter @yesson/web build first.`,
    );
  };

  const wsTarget = {
    hostname: wsUrl.hostname,
    port: Number(wsUrl.port || (wsUrl.protocol === 'wss:' ? 443 : 80)),
  };

  const httpServer = http.createServer(requestHandler);
  httpServer.on('upgrade', (req, socket, head) => handleWsUpgrade(req, socket, head, wsTarget));

  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(httpPort, host, () => resolve());
  });

  let httpsServer = null;
  if (tlsBundle) {
    httpsServer = https.createServer(
      {
        key: tlsBundle.leafKeyPem,
        cert: `${tlsBundle.leafCertPem}\n${tlsBundle.caCertPem}`,
      },
      requestHandler,
    );
    httpsServer.on('upgrade', (req, socket, head) => handleWsUpgrade(req, socket, head, wsTarget));
    await new Promise((resolve, reject) => {
      httpsServer.once('error', reject);
      httpsServer.listen(httpsPort, host, () => resolve());
    });
  }

  const actualHttpPort = httpServer.address().port;
  const actualHttpsPort = httpsServer ? httpsServer.address().port : null;

  return {
    httpServer,
    httpsServer,
    httpPort: actualHttpPort,
    httpsPort: actualHttpsPort,
    lanIps,
    caCertPem: tlsBundle?.caCertPem ?? null,
    async close() {
      await Promise.all([
        new Promise((r) => httpServer.close(() => r())),
        httpsServer ? new Promise((r) => httpsServer.close(() => r())) : Promise.resolve(),
      ]);
    },
  };
}

// CLI entrypoint
const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };
  const gw = await startLanGateway({
    webDistDir: getArg('--web-dist'),
    apiTarget: getArg('--api-target'),
    wsTarget: getArg('--ws-target'),
    httpPort: getArg('--http-port') ? Number(getArg('--http-port')) : undefined,
    httpsPort: getArg('--https-port') ? Number(getArg('--https-port')) : undefined,
    tlsDir: getArg('--tls-dir'),
  });

  const primaryIp = gw.lanIps[0]?.ip ?? '127.0.0.1';
  console.log('\n==============================================================');
  console.log('  Yesson Consumer Testing LAN Gateway is LIVE');
  console.log('==============================================================');
  console.log(`  Setup & QR Portal : http://${primaryIp}:${gw.httpPort}/connect`);
  console.log(`  HTTP App (LAN)    : http://${primaryIp}:${gw.httpPort}/`);
  if (gw.httpsPort) {
    console.log(`  HTTPS PWA (LAN)   : https://${primaryIp}:${gw.httpsPort}/`);
    console.log(`  Root CA Download  : http://${primaryIp}:${gw.httpPort}/ca.crt`);
  }
  console.log(`  Localhost App     : http://127.0.0.1:${gw.httpPort}/`);
  console.log('==============================================================\n');

  const shutdown = async () => {
    await gw.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}
