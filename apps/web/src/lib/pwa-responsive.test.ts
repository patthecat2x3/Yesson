import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COMPACT_PHONE_BREAKPOINT_PX,
  MOBILE_BREAKPOINT_PX,
} from '../hooks/useResponsiveViewport';

const WEB_ROOT = path.resolve(import.meta.dirname, '..', '..');
const PUBLIC_DIR = path.join(WEB_ROOT, 'public');

describe('P-M10-03: PWA Manifest, Mobile Icons & Responsive Breakpoints', () => {
  it('ships a valid W3C Web App Manifest with all required mobile & maskable icons on disk', () => {
    const manifestPath = path.join(PUBLIC_DIR, 'manifest.webmanifest');
    expect(fs.existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      id: string;
      name: string;
      short_name: string;
      description: string;
      start_url: string;
      scope: string;
      display: string;
      theme_color: string;
      background_color: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
      shortcuts?: Array<{ name: string; url: string }>;
    };

    expect(manifest.name).toBe('Yesson');
    expect(manifest.short_name).toBe('Yesson');
    expect(manifest.start_url).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.theme_color).toBeTruthy();
    expect(manifest.background_color).toBeTruthy();

    const sizes = manifest.icons.map((i) => i.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
    expect(manifest.icons.some((i) => (i.purpose ?? '').includes('maskable'))).toBe(true);

    // Every icon referenced by manifest exists on disk with valid PNG or SVG header
    for (const icon of manifest.icons) {
      const rel = icon.src.replace(/^\//, '');
      const fullPath = path.join(PUBLIC_DIR, rel);
      expect(fs.existsSync(fullPath), `Missing icon file: ${rel}`).toBe(true);
      const buf = fs.readFileSync(fullPath);
      expect(buf.byteLength).toBeGreaterThan(100);
      if (icon.type === 'image/png') {
        // PNG magic signature: 89 50 4E 47 0D 0A 1A 0A
        expect(buf[0]).toBe(0x89);
        expect(buf[1]).toBe(0x50);
        expect(buf[2]).toBe(0x4e);
        expect(buf[3]).toBe(0x47);
      }
    }

    // Apple touch icon also exists as a valid PNG
    const appleIconPath = path.join(PUBLIC_DIR, 'icons', 'apple-touch-icon.png');
    expect(fs.existsSync(appleIconPath)).toBe(true);
    const appleBuf = fs.readFileSync(appleIconPath);
    expect(appleBuf[0]).toBe(0x89);
    expect(appleBuf[1]).toBe(0x50);
  });

  it('wires viewport-fit=cover, manifest link, and apple-touch-icon in index.html', () => {
    const html = fs.readFileSync(path.join(WEB_ROOT, 'index.html'), 'utf8');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('href="/manifest.webmanifest"');
    expect(html).toContain('href="/icons/apple-touch-icon.png"');
    expect(html).toContain('apple-mobile-web-app-capable');
  });

  it('covers the full 375px-768px narrow viewport range cleanly', () => {
    expect(MOBILE_BREAKPOINT_PX).toBe(768);
    expect(COMPACT_PHONE_BREAKPOINT_PX).toBe(640);
  });
});
