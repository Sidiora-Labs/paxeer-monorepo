import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { themeCatalogue } from '@/theme/catalogue';
import { buildPwa } from './build';
import {
  APPLE_TOUCH_ICON,
  FAVICON_ICON,
  ICON_FILES,
  MANIFEST_URL,
  buildManifest,
  serializeManifest,
} from './manifest';

const APP = path.resolve(__dirname, '..', '..');
const PUBLIC = path.join(APP, 'public');
const BASE = '/wallet/';
const PROTOCOL_HANDLERS = [{ protocol: 'web+paxeer', url: '/wallet/?uri=%s' }];

function publicFile(url: string): string {
  expect(url.startsWith(BASE), url).toBe(true);
  return path.join(PUBLIC, url.slice(BASE.length));
}

function pngSize(file: string): { width: number; height: number } {
  const bytes = readFileSync(file);
  expect(
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ).toBe(true);
  expect(bytes.toString('latin1', 12, 16)).toBe('IHDR');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe('web app manifest', () => {
  const committed = readFileSync(publicFile(MANIFEST_URL), 'utf8');
  let outDir: string;
  let generated: string;
  let manifest: ReturnType<typeof buildManifest>;

  beforeAll(async () => {
    const cache = path.join(APP, 'node_modules', '.cache');
    mkdirSync(cache, { recursive: true });
    outDir = mkdtempSync(path.join(cache, 'pwa-manifest-'));
    const result = await buildPwa({ appDir: APP, outDir, env: {} });
    expect(result.manifestPath).toBe(path.join(outDir, 'manifest.json'));
    generated = readFileSync(result.manifestPath, 'utf8');
    manifest = JSON.parse(generated) as ReturnType<typeof buildManifest>;
  }, 120_000);

  afterAll(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  it('builds the exact serialized manifest', () => {
    expect(generated).toBe(serializeManifest());
    expect(manifest).toEqual(buildManifest());
  });

  it('adds protocol handling without changing the existing manifest fields', () => {
    expect(manifest).toEqual({
      ...JSON.parse(committed),
      protocol_handlers: PROTOCOL_HANDLERS,
    });
    expect(readFileSync(publicFile(MANIFEST_URL), 'utf8')).toBe(committed);
  });

  it('carries every field an installable application needs', () => {
    expect(manifest.name).toBe('Paxeer Wallet');
    expect(manifest.short_name).toBe('Paxeer');
    expect(MANIFEST_URL).toBe('/wallet/manifest.json');
    expect(manifest.id).toBe('/wallet/');
    expect(manifest.start_url).toBe('/wallet/');
    expect(manifest.scope).toBe('/wallet/');
    expect(manifest.display).toBe('standalone');
    expect(manifest).not.toHaveProperty('orientation');
    expect(buildManifest()).not.toHaveProperty('orientation');
    expect(manifest.prefer_related_applications).toBe(false);
    expect(manifest.description.length).toBeGreaterThan(0);
  });

  it('registers web+paxeer links with the wallet route', () => {
    expect(manifest.protocol_handlers).toEqual(PROTOCOL_HANDLERS);
    expect(buildManifest().protocol_handlers).toEqual(PROTOCOL_HANDLERS);
    expect(JSON.parse(serializeManifest()).protocol_handlers).toEqual(PROTOCOL_HANDLERS);
  });

  it('takes its theme and background colours from the theme tokens', () => {
    const base = themeCatalogue.themes.dark.canvas;
    expect(themeCatalogue.defaults.theme).toBe('system');
    expect(manifest.theme_color).toBe(base);
    expect(manifest.background_color).toBe(base);
  });

  it('declares any and maskable icons at 192 and 512 pixels', () => {
    for (const size of ['192x192', '512x512']) {
      for (const purpose of ['any', 'maskable']) {
        expect(
          manifest.icons.filter((icon) => icon.sizes === size && icon.purpose === purpose)
        ).toHaveLength(1);
      }
    }
    for (const icon of manifest.icons) {
      expect(icon.type).toBe('image/png');
      expect(icon.src.startsWith('/wallet/icons/app/')).toBe(true);
    }
  });

  it('references no origin other than its own', () => {
    expect(generated).not.toMatch(/https?:\/\//);
    expect(committed).not.toMatch(/https?:\/\//);
  });
});

describe('icon files', () => {
  it('exist under public at the size each one declares', () => {
    expect(ICON_FILES.length).toBe(6);
    for (const icon of ICON_FILES) {
      const file = publicFile(icon.src);
      expect(existsSync(file), icon.src).toBe(true);
      expect(pngSize(file), icon.src).toEqual({ width: icon.size, height: icon.size });
    }
  });

  it('include the apple touch icon and favicon the layout links', () => {
    expect(APPLE_TOUCH_ICON).toEqual({
      src: '/wallet/icons/app/apple-touch-icon-180.png',
      sizes: '180x180',
    });
    expect(FAVICON_ICON).toEqual({ src: '/wallet/icons/app/favicon-32.png', sizes: '32x32' });
    const layout = readFileSync(path.join(APP, 'src', 'app', 'layout.tsx'), 'utf8');
    expect(layout).toContain('manifest: MANIFEST_URL');
    expect(layout).toContain(
      'rel="apple-touch-icon" sizes={APPLE_TOUCH_ICON.sizes} href={APPLE_TOUCH_ICON.src}'
    );
    expect(layout).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />');
    expect(layout).toContain("statusBarStyle: 'black-translucent'");
  });
});
