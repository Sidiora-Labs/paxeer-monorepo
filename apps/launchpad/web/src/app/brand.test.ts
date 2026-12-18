import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, test, vi } from 'vitest';

// The root layout pulls in the font loader and the server-side frame; neither matters to its metadata.
vi.mock('next/font/local', () => ({ default: () => ({ variable: 'font' }) }));
vi.mock('./root-layout', () => ({ default: () => null }));

const appDir = dirname(fileURLToPath(import.meta.url));
const webDir = join(appDir, '../..');
const publicDir = join(webDir, 'public');

/** The title template of the root layout, read the way the route title tests read it. */
const TEMPLATE = /template:\s*'([^']+)'/.exec(readFileSync(join(appDir, 'layout.tsx'), 'utf8'))![1];

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(path);
    return /^(page|layout|not-found)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** The `title` of a route's static `export const metadata`, if it has one. */
function staticTitle(path: string): { title?: string; absolute?: string } | null {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if (!statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== 'metadata') continue;
      const value = declaration.initializer;
      if (!value || !ts.isObjectLiteralExpression(value)) continue;
      const title = value.properties.find(
        (property): property is ts.PropertyAssignment =>
          ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && property.name.text === 'title'
      );
      if (!title) return null;
      if (ts.isStringLiteralLike(title.initializer)) return { title: title.initializer.text };
      if (ts.isObjectLiteralExpression(title.initializer)) {
        const absolute = title.initializer.properties.find(
          (property): property is ts.PropertyAssignment =>
            ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && property.name.text === 'absolute'
        );
        if (absolute && ts.isStringLiteralLike(absolute.initializer)) return { absolute: absolute.initializer.text };
      }
      return null;
    }
  }
  return null;
}

test('productNameIsIncipioInEveryTitle', async () => {
  const brand = await import('@/core/brand');
  expect(brand.PRODUCT_NAME).toBe('incipio');
  expect(TEMPLATE).toBe('%s | incipio');
  expect(TEMPLATE).toBe(brand.TITLE_TEMPLATE);

  const tabs: { route: string; tab: string }[] = [];
  for (const path of routeFiles(appDir)) {
    if (path === join(appDir, 'layout.tsx')) continue;
    const title = staticTitle(path);
    if (!title) continue;
    const tab = title.absolute ?? TEMPLATE.replace('%s', title.title!);
    tabs.push({ route: relative(appDir, path), tab });
  }
  expect(tabs.length).toBeGreaterThan(25);

  // The home page has no title of its own: it shows the layout's default.
  const { metadata } = await import('./layout');
  const root = metadata.title as { default: string; template: string };
  expect(root.default).toBe('incipio');
  expect(root.template).toBe(TEMPLATE);
  tabs.push({ route: 'page.tsx', tab: root.default });

  // The invite and shared-card landing has no static title; its generated ones carry the name as well.
  const { generateMetadata } = await import('./r/[shortCode]/page');
  for (const cardId of [undefined, 'card-1']) {
    const generated = await generateMetadata({ params: Promise.resolve({ shortCode: 'abc' }), searchParams: Promise.resolve({ cardId }) });
    const title = generated.title as string | { absolute: string };
    tabs.push({ route: `r/[shortCode] (${cardId ?? 'invite'})`, tab: typeof title === 'string' ? TEMPLATE.replace('%s', title) : title.absolute });
    expect(JSON.stringify(generated)).not.toContain('Sidiora');
  }

  for (const { route, tab } of tabs) {
    expect(tab === 'incipio' || tab.endsWith(' | incipio') || tab.endsWith(' incipio'), `${route}: ${tab}`).toBe(true);
    expect(tab, route).not.toContain('Sidiora');
    expect(tab.split('incipio').length - 1, `${route}: ${tab}`).toBe(1);
  }
}, 60_000);

test('manifestAndHeadNameIncipio', async () => {
  const brand = await import('@/core/brand');
  const manifest = JSON.parse(readFileSync(join(publicDir, 'manifest.json'), 'utf8')) as {
    name: string; short_name: string; description: string; icons: { src: string; sizes: string; purpose?: string }[];
  };
  expect(manifest.name).toBe('incipio');
  expect(manifest.short_name).toBe('incipio');
  expect(JSON.stringify(manifest)).not.toMatch(/Sidiora|Kindle/);
  expect(manifest.icons).toEqual([
    { src: brand.BRAND_ICONS.app192, sizes: '192x192', type: 'image/png' },
    { src: brand.BRAND_ICONS.app512, sizes: '512x512', type: 'image/png' },
    { src: brand.BRAND_ICONS.maskable512, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ]);

  const { metadata } = await import('./layout');
  expect(metadata.applicationName).toBe('incipio');
  expect(metadata.metadataBase?.origin).toBe(new URL(process.env.NEXT_PUBLIC_CANONICAL_ORIGIN || 'https://launchpad.paxeer.app').origin);
  const openGraph = metadata.openGraph as { siteName?: string; images?: { url: string }[] };
  expect(openGraph.siteName).toBe('incipio');
  expect(openGraph.images?.map(image => image.url)).toEqual([brand.BRAND_ICONS.share]);
  expect(JSON.stringify(metadata)).not.toMatch(/Sidiora|Kindle/);
  const icons = metadata.icons as { icon: { url: string }[]; apple: { url: string }[] };
  expect(icons.icon.map(icon => icon.url)).toEqual([brand.BRAND_ICONS.favicon32]);
  expect(icons.apple.map(icon => icon.url)).toEqual([brand.BRAND_ICONS.appleTouch]);
  expect(metadata.manifest).toBe('/manifest.json');
});

/** A served path of the site as a file of the tree: `public/` or the app router's own `favicon.ico`. */
function servedFile(path: string): string {
  return path === '/favicon.ico' ? join(appDir, 'favicon.ico') : join(publicDir, path);
}

function pngSize(file: string): { width: number; height: number; colorType: number } {
  const data = readFileSync(file);
  expect(data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), file).toBe(true);
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20), colorType: data[25] };
}

const OLD_FAVICON_SHA256 = 'f516fa8ed313f148b9af';

test('brandFilesExistAndTheOldLogoIsGone', async () => {
  const brand = await import('@/core/brand');
  const named = new Set<string>();
  const visit = (value: unknown) => {
    if (typeof value === 'string' && value.startsWith('/')) named.add(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  visit(brand.BRAND_ICONS);
  visit(brand.BRAND_LOGOS);
  visit(brand.BRAND_ORIGINALS);
  const manifest = JSON.parse(readFileSync(join(publicDir, 'manifest.json'), 'utf8')) as { icons: { src: string }[] };
  manifest.icons.forEach(icon => named.add(icon.src));
  const { metadata } = await import('./layout');
  visit(metadata.icons);
  visit((metadata.openGraph as { images?: unknown }).images);
  for (const path of named) expect(existsSync(servedFile(path)), path).toBe(true);

  // Display sizes, not the originals, on screens; icons at the sizes their names promise.
  const sizes: [string, number, number][] = [
    [brand.BRAND_LOGOS.mark.src, 28, 28],
    [brand.BRAND_LOGOS.mark.src2x, 56, 56],
    [brand.BRAND_LOGOS.wordmark.dark.src, 70, 28],
    [brand.BRAND_LOGOS.wordmark.dark.src2x, 140, 56],
    [brand.BRAND_LOGOS.wordmark.light.src, 70, 28],
    [brand.BRAND_LOGOS.wordmark.light.src2x, 140, 56],
    [brand.BRAND_ICONS.favicon32, 32, 32],
    [brand.BRAND_ICONS.app192, 192, 192],
    [brand.BRAND_ICONS.app512, 512, 512],
    [brand.BRAND_ICONS.maskable512, 512, 512],
    [brand.BRAND_ICONS.appleTouch, 180, 180],
    [brand.BRAND_ICONS.share, 1200, 630],
  ];
  for (const [path, width, height] of sizes) expect(pngSize(servedFile(path)), path).toMatchObject({ width, height });
  // The Apple touch icon has no transparency: truecolour without alpha.
  expect(pngSize(servedFile(brand.BRAND_ICONS.appleTouch)).colorType).toBe(2);

  // The favicon carries the mark at 16, 32 and 48 in one file.
  const ico = readFileSync(join(appDir, 'favicon.ico'));
  expect(createHash('sha256').update(ico).digest('hex').startsWith(OLD_FAVICON_SHA256)).toBe(false);
  expect([ico.readUInt16LE(0), ico.readUInt16LE(2)]).toEqual([0, 1]);
  const count = ico.readUInt16LE(4);
  const entries = Array.from({ length: count }, (_, index) => ico[6 + index * 16] || 256);
  expect(entries.sort((a, b) => a - b)).toEqual([16, 32, 48]);

  // Nothing of the old brand is left to serve.
  const oldBrand = /^(Kindle-Launch-.*\.png|icon-\d+(-maskable)?\.png|Welcome_banner\.png)$/;
  expect(readdirSync(publicDir).filter(name => oldBrand.test(name))).toEqual([]);
  expect(readdirSync(appDir).filter(name => /^(icon|apple-icon)\.(svg|png|jpg|ico)$/.test(name))).toEqual([]);
  expect(existsSync(join(appDir, 'icon.svg'))).toBe(false);
  // The originals stay as delivered.
  for (const original of Object.values(brand.BRAND_ORIGINALS)) expect(existsSync(join(publicDir, original)), original).toBe(true);
});
