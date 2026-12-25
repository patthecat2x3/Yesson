import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateLocalLanTlsBundle, renderQrSvg, startLanGateway } from './lan-gateway.mjs';

describe('Consumer LAN Gateway (TLS X.509 v3, QR SVG, API/WS Proxy & PWA Serving)', () => {
  it('generates valid X.509 v3 Root CA and SAN leaf certs trusted by Node TLS', async () => {
    const bundle = generateLocalLanTlsBundle({
      dnsNames: ['localhost', 'yesson-host.local'],
      ipv4Addresses: ['127.0.0.1', '192.168.1.50'],
    });

    const caCert = new crypto.X509Certificate(bundle.caCertPem);
    const leafCert = new crypto.X509Certificate(bundle.leafCertPem);

    expect(caCert.ca).toBe(true);
    expect(leafCert.ca).toBe(false);
    expect(leafCert.verify(caCert.publicKey)).toBe(true);
    expect(leafCert.subjectAltName).toContain('DNS:localhost');
    expect(leafCert.subjectAltName).toContain('IP Address:127.0.0.1');
    expect(leafCert.subjectAltName).toContain('IP Address:192.168.1.50');
  });

  it('renders crisp SVG QR codes for LAN HTTP and HTTPS URLs', () => {
    const svg = renderQrSvg('https://192.168.1.14:8443/', 160);
    expect(svg).toContain('<svg');
    expect(svg).toContain('</svg>');
    expect(svg).toContain('https://192.168.1.14:8443/');
  });

  it('serves static PWA files, /connect portal, /ca.crt, and proxies /health over verified HTTPS', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yesson-gw-test-'));
    fs.writeFileSync(
      path.join(tmpDir, 'index.html'),
      '<!doctype html><html><body>Yesson PWA</body></html>',
    );
    fs.writeFileSync(path.join(tmpDir, 'sw.js'), 'self.addEventListener("install", () => {});');

    const mockApi = http.createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', version: '0.1.0' }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => mockApi.listen(0, '127.0.0.1', () => resolve()));
    const apiPort = (mockApi.address() as { port: number }).port;

    const gw = await startLanGateway({
      webDistDir: tmpDir,
      apiTarget: `http://127.0.0.1:${apiPort}`,
      wsTarget: 'ws://127.0.0.1:1234',
      httpPort: 0,
      httpsPort: 0,
      host: '127.0.0.1',
      enableHttps: true,
    });

    try {
      // 1. Verify HTTP /connect portal & /ca.crt
      const connectRes = await fetch(`http://127.0.0.1:${gw.httpPort}/connect`);
      expect(connectRes.status).toBe(200);
      const connectHtml = await connectRes.text();
      expect(connectHtml).toContain('Yesson');
      expect(connectHtml).toContain('yesson-lan-ca.crt');

      const caRes = await fetch(`http://127.0.0.1:${gw.httpPort}/ca.crt`);
      expect(caRes.status).toBe(200);
      expect(await caRes.text()).toContain('BEGIN CERTIFICATE');

      // 2. Verify HTTPS request validated strictly against our generated Root CA
      const httpsHealth = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = https.request(
          {
            hostname: '127.0.0.1',
            port: gw.httpsPort,
            path: '/health',
            method: 'GET',
            ca: gw.caCertPem ?? undefined,
            rejectUnauthorized: true,
          },
          (res) => {
            let body = '';
            res.on('data', (chunk) => {
              body += String(chunk);
            });
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
          },
        );
        req.on('error', reject);
        req.end();
      });
      expect(httpsHealth.status).toBe(200);
      expect(JSON.parse(httpsHealth.body)).toEqual({ status: 'ok', version: '0.1.0' });

      // 3. Verify /sw.js headers for PWA registration
      const swRes = await fetch(`http://127.0.0.1:${gw.httpPort}/sw.js`);
      expect(swRes.status).toBe(200);
      expect(swRes.headers.get('service-worker-allowed')).toBe('/');
    } finally {
      await gw.close();
      await new Promise<void>((resolve) => mockApi.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
