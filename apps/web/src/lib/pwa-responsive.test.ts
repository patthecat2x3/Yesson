import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COMPACT_DESKTOP_BREAKPOINT_PX,
  COMPACT_PHONE_BREAKPOINT_PX,
  MIN_EDITOR_CANVAS_PX,
  MOBILE_BREAKPOINT_PX,
  MUTUAL_EXCLUSION_BREAKPOINT_PX,
  resolveViewportTier,
  shouldAutoOverlayRightPanel,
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

  it('covers the full 3-tier responsive viewport range and auto-overlay math cleanly', () => {
    expect(MOBILE_BREAKPOINT_PX).toBe(768);
    expect(COMPACT_PHONE_BREAKPOINT_PX).toBe(640);
    expect(COMPACT_DESKTOP_BREAKPOINT_PX).toBe(1120);
    expect(MUTUAL_EXCLUSION_BREAKPOINT_PX).toBe(960);
    expect(MIN_EDITOR_CANVAS_PX).toBe(520);

    expect(resolveViewportTier(375)).toBe('mobile');
    expect(resolveViewportTier(683)).toBe('mobile');
    expect(resolveViewportTier(768)).toBe('mobile');
    expect(resolveViewportTier(769)).toBe('compactDesktop');
    expect(resolveViewportTier(960)).toBe('compactDesktop');
    expect(resolveViewportTier(1120)).toBe('compactDesktop');
    expect(resolveViewportTier(1121)).toBe('wideDesktop');
    expect(resolveViewportTier(1280)).toBe('wideDesktop');
    expect(resolveViewportTier(2560)).toBe('wideDesktop');

    // Auto-overlay whenever remaining canvas would fall below 520px
    expect(
      shouldAutoOverlayRightPanel({
        viewportWidth: 1280,
        sidebarWidth: 240,
        sidebarVisible: true,
        panelWidth: 360,
      }),
    ).toBe(false); // 1280 - 240 - 360 = 680 >= 520

    expect(
      shouldAutoOverlayRightPanel({
        viewportWidth: 1080,
        sidebarWidth: 240,
        sidebarVisible: true,
        panelWidth: 360,
      }),
    ).toBe(true); // 1080 - 240 - 360 = 480 < 520

    expect(
      shouldAutoOverlayRightPanel({
        viewportWidth: 960,
        sidebarWidth: 240,
        sidebarVisible: false,
        panelWidth: 360,
      }),
    ).toBe(false); // 960 - 0 - 360 = 600 >= 520

    expect(
      shouldAutoOverlayRightPanel({
        viewportWidth: 960,
        sidebarWidth: 240,
        sidebarVisible: false,
        panelWidth: 520,
      }),
    ).toBe(true); // 960 - 0 - 520 = 440 < 520

    expect(
      shouldAutoOverlayRightPanel({
        viewportWidth: 768,
        sidebarWidth: 0,
        sidebarVisible: false,
        panelWidth: 360,
      }),
    ).toBe(true); // mobile tier always auto-overlays
  });

  it('sets Tauri desktop minWidth/minHeight to 480x500 for 50% Windows Snap support', () => {
    const tauriConfPath = path.resolve(
      WEB_ROOT,
      '..',
      'desktop',
      'src-tauri',
      'tauri.conf.json',
    );
    const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8')) as {
      app: { windows: Array<{ minWidth: number; minHeight: number }> };
    };
    const mainWin = tauriConf.app.windows[0];
    expect(mainWin?.minWidth).toBe(480);
    expect(mainWin?.minHeight).toBe(500);
  });
});
