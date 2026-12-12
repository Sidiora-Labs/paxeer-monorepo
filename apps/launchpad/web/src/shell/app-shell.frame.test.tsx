import React from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { compile } from 'tailwindcss';
import { WagmiProvider, createConfig, http } from 'wagmi';
import { defineChain } from 'viem';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

let pathname = '/explore';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push() {}, replace() {}, prefetch() {}, back() {}, refresh() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

// vitest.config.ts sets deps.interopDefault: false, so CJS next/image and next/link arrive as their whole
// exports object; re-expose the real component as the default (pattern from shell-parity.test.tsx).
vi.mock('next/image', async (importOriginal) => {
  const mod = await importOriginal<{ default: unknown }>();
  const cjs = mod.default as { default?: unknown } | undefined;
  return { ...mod, default: cjs && typeof cjs === 'object' && 'default' in cjs ? cjs.default : mod.default };
});
vi.mock('next/link', async (importOriginal) => {
  const mod = await importOriginal<{ default: unknown }>();
  const cjs = mod.default as { default?: unknown } | undefined;
  return { ...mod, default: cjs && typeof cjs === 'object' && 'default' in cjs ? cjs.default : mod.default };
});

const { default: AppShell } = await import('./app-shell');
const { PageWithFooter } = await import('./platform-metrics');
const { WalletRuntimeProvider } = await import('@/core/wallet-sdk/runtime');

// Wallet hooks of the top bar read a real wagmi config with a closed local RPC port.
const chain = defineChain({ id: 125, name: 'Closed local boundary', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [chain], transports: { 125: http('http://127.0.0.1:1', { retryCount: 0, timeout: 500 }) }, ssr: true, multiInjectedProviderDiscovery: false });

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser?.close();
});

/** The class attribute as written in the source: the server markup escapes `&` and quotes. */
const decodeClass = (value: string) => value.replaceAll('&amp;', '&').replaceAll('&#x27;', "'").replaceAll('&quot;', '"');

/** The project's own stylesheet (globals.css with the real tokens.css) compiled for the given class names, with the shell's own sheets after it. */
async function compiledCss(classes: string[]) {
  const require = createRequire(join(process.cwd(), 'package.json'));
  const tailwindDir = dirname(require.resolve('tailwindcss/package.json'));
  const appDir = join(process.cwd(), 'src/app');
  const compiler = await compile(readFileSync(join(appDir, 'globals.css'), 'utf8'), {
    base: appDir,
    loadStylesheet: async (id: string, base: string) => {
      const path =
        id === 'tailwindcss'
          ? join(tailwindDir, 'index.css')
          : id.startsWith('tailwindcss/')
            ? join(tailwindDir, id.slice('tailwindcss/'.length))
            : resolve(base, id);
      return { path, base: dirname(path), content: readFileSync(path, 'utf8') };
    },
  });
  const shellSheets = ['src/core/app-foundation/design-tokens.css', 'src/shell/shell.css']
    .map(file => readFileSync(join(process.cwd(), file), 'utf8'));
  return [compiler.build(classes), ...shellSheets].join('\n');
}

/** Routes whose page brings the footer row itself (the shell leaves it out there). */
const PAGE_FOOTER_ROUTES = new Set(['/leaderboard', '/holder-rewards']);

/** The whole shell (rail, top stack, main region, footer row, bottom navigation) around a page, as the server renders it. */
function shellMarkup(route: string, contentHeight: number | null) {
  pathname = route;
  const content = contentHeight === null
    ? <section className="px-4 py-6"><h1 className="text-lg font-semibold">A short page</h1><p className="text-sm">One line of content.</p></section>
    : <section className="px-4 py-6" style={{ height: contentHeight }}><h1 className="text-lg font-semibold">A long page</h1></section>;
  return renderToStaticMarkup(
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } })}>
        <WalletRuntimeProvider>
          <AppShell>{PAGE_FOOTER_ROUTES.has(route) ? <PageWithFooter>{content}</PageWithFooter> : content}</AppShell>
        </WalletRuntimeProvider>
      </QueryClientProvider>
    </WagmiProvider>,
  );
}

interface FrameMeasure {
  scrollHeight: number;
  innerHeight: number;
  clientHeight: number;
  footerBottom: number | null;
  mainPaddingBottom: string;
  lowest: string;
  lowestBottom: number;
  navTop: number | null;
  footerLinksBottomAtEnd: number | null;
  contentBottomAtEnd: number | null;
}

async function measureFrame(route: string, viewport: { width: number; height: number }, phone = false, contentHeight: number | null = null): Promise<FrameMeasure> {
  const html = shellMarkup(route, contentHeight);
  const classes = new Set<string>();
  for (const match of html.matchAll(/class="([^"]*)"/g)) for (const name of decodeClass(match[1]).split(/\s+/)) if (name) classes.add(name);
  classes.add('bg-canvas').add('text-text');
  const css = await compiledCss([...classes]);
  const page = await browser.newPage({ viewport, isMobile: phone, hasTouch: phone });
  await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>${css}</style></head><body class="bg-canvas text-text">${html}</body></html>`);
  // What the shell's layout effect does once mounted: --shell-top becomes the fixed top stack's measured height.
  await page.evaluate(() => {
    const shell = document.querySelector<HTMLElement>('.foundation-shell')!;
    const top = shell.querySelector<HTMLElement>('[data-shell-main]')!.previousElementSibling as HTMLElement;
    shell.style.setProperty('--shell-top', `${top.offsetHeight}px`);
  });
  const result = await page.evaluate(() => {
    const describe = (element: Element) => `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}`;
    let lowest = 'none';
    let lowestBottom = -Infinity;
    for (const element of document.querySelectorAll('body *')) {
      if (element.getClientRects().length === 0 || getComputedStyle(element).position === 'fixed') continue;
      const bottom = element.getBoundingClientRect().bottom + window.scrollY;
      if (bottom > lowestBottom + 0.01) {
        lowestBottom = bottom;
        lowest = describe(element);
      }
    }
    const footer = document.querySelector('[data-shell-main] footer');
    const main = document.querySelector('[data-shell-main]')!;
    const nav = document.querySelector('nav[aria-label="Mobile navigation"]');
    const navShown = nav !== null && nav.getClientRects().length > 0;
    const measured = {
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
      clientHeight: document.documentElement.clientHeight,
      footerBottom: footer ? footer.getBoundingClientRect().bottom + window.scrollY : null,
      mainPaddingBottom: getComputedStyle(main).paddingBottom,
      lowest,
      lowestBottom,
      navTop: null as number | null,
      footerLinksBottomAtEnd: null as number | null,
      contentBottomAtEnd: null as number | null,
    };
    if (navShown) {
      window.scrollTo(0, document.documentElement.scrollHeight);
      measured.navTop = nav.getBoundingClientRect().top;
      const links = footer ? [...footer.querySelectorAll('a, button')].filter(link => link.getClientRects().length > 0) : [];
      measured.footerLinksBottomAtEnd = links.length ? Math.max(...links.map(link => link.getBoundingClientRect().bottom)) : null;
      measured.contentBottomAtEnd = document.querySelector('[data-shell-content]')!.getBoundingClientRect().bottom;
    }
    return measured;
  });
  await page.close();
  return result;
}

async function shortPagesDoNotScroll() {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1440, height: 938 }]) {
    for (const route of ['/', '/explore', '/leaderboard', '/live', '/bounties', '/holder-rewards', '/docs']) {
      const frame = await measureFrame(route, viewport);
      const where = `${route} at ${viewport.width}x${viewport.height} (lowest box: ${frame.lowest} at ${frame.lowestBottom})`;
      // No vertical scroll at all: the document is exactly the window's height.
      expect(frame.scrollHeight, where).toBe(frame.clientHeight);
      expect(frame.clientHeight, where).toBe(frame.innerHeight);
      // The footer row sits on the window's bottom edge.
      expect(frame.footerBottom, where).not.toBeNull();
      expect(Math.abs(frame.footerBottom! - frame.innerHeight), where).toBeLessThanOrEqual(0.5);
    }
    // A long page still scrolls, and the document ends with the footer row after its content.
    const long = await measureFrame('/explore', viewport, false, 2000);
    expect(long.scrollHeight).toBeGreaterThan(long.innerHeight + 1000);
    expect(Math.abs(long.footerBottom! - long.scrollHeight)).toBeLessThanOrEqual(0.5);
  }
}
it(shortPagesDoNotScroll.name, shortPagesDoNotScroll, 180_000);

async function phoneFrameKeepsItsBottomRoom() {
  // The phone frame as measured before the desktop fix (390x844, no safe area, no cookie banner): the main
  // region keeps the bottom navigation's 56 px as bottom room, so at the end of the page the footer row ends
  // on the navigation's top (whose 1 px hairline overlaps it) and the footer's links stay 60 px clear of it.
  const frame = await measureFrame('/explore', { width: 390, height: 844 }, true);
  expect(frame.mainPaddingBottom).toBe('56px');
  expect(frame.scrollHeight).toBe(844);
  expect(frame.footerBottom).toBe(788);
  expect(frame.navTop).toBe(787);
  expect(frame.footerLinksBottomAtEnd).toBe(728);
  expect(frame.contentBottomAtEnd).toBe(658);
}
it(phoneFrameKeepsItsBottomRoom.name, phoneFrameKeepsItsBottomRoom, 90_000);
