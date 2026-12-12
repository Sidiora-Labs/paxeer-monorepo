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

vi.mock('next/navigation', () => ({
  usePathname: () => '/terminal',
  useRouter: () => ({ push() {}, replace() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const { default: TerminalFrame } = await import('./frame');
const { default: TerminalStatusBar } = await import('./status-bar');

// Wallet hooks of the bar read a real wagmi config with a closed local RPC port.
const chain = defineChain({ id: 125, name: 'Closed local boundary', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [chain], transports: { 125: http('http://127.0.0.1:1', { retryCount: 0, timeout: 500 }) }, ssr: true, multiInjectedProviderDiscovery: false });

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser?.close();
});

/** The project's own stylesheet (globals.css with the real tokens.css) compiled for the given class names. */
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
  return compiler.build(classes);
}

/**
 * The shell around the terminal as app-shell lays it out: a fixed top stack, the main region with the
 * top stack and the bottom navigation as padding, the route content wrapper, the terminal page's own
 * wrapper, and the fixed bottom navigation (hidden from md up).
 */
function shellPage(terminal: string) {
  return `<div class="fixed inset-x-0 top-0 h-[var(--sl-shell-top-total)] bg-surface-1"></div>
<main id="main-content" class="flex min-h-dvh min-w-0 flex-1 flex-col pt-[var(--sl-shell-top-total)] pb-[calc(var(--sl-bottom-nav-height)+env(safe-area-inset-bottom,0rem)+var(--sl-cookie-banner-height,0px))] md:pb-[var(--sl-cookie-banner-height,0px)]">
<div data-shell-content class="flex min-w-0 flex-1 flex-col"><div class="min-w-0">${terminal}</div></div></main>
<nav data-bottom-nav class="fixed inset-x-0 bottom-0 h-[var(--sl-bottom-nav-height)] bg-surface-1 md:hidden"></nav>`;
}

async function measure(viewport: { width: number; height: number }, centerRows: number) {
  const center = <div>{Array.from({ length: centerRows }, (_, index) => <p key={index} className="h-10">Row {index}</p>)}</div>;
  const html = shellPage(renderToStaticMarkup(
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={new QueryClient()}>
        <TerminalFrame center={center} status={<TerminalStatusBar poolAddress={null} />} />
      </QueryClientProvider>
    </WagmiProvider>,
  ));
  const classes = new Set<string>();
  for (const match of html.matchAll(/class="([^"]*)"/g)) for (const name of match[1].split(/\s+/)) if (name) classes.add(name);
  const css = await compiledCss([...classes]);
  const page = await browser.newPage({ viewport });
  await page.setContent(`<!doctype html><html class="dark"><head><style>${css}</style></head><body class="bg-canvas">${html}</body></html>`);
  // What the frame's layout effect does once mounted: the shell top stack's height from the main region's padding.
  await page.evaluate(() => {
    const top = getComputedStyle(document.getElementById('main-content')!).paddingTop;
    document.querySelector<HTMLElement>('[data-terminal-frame]')!.style.setProperty('--terminal-top', top);
  });
  const read = () => page.evaluate(() => {
    const bar = document.querySelector('[role="toolbar"][aria-label="Terminal status bar"]')!.getBoundingClientRect();
    const nav = document.querySelector('[data-bottom-nav]')!.getBoundingClientRect();
    const header = document.querySelector('[data-terminal-frame] > header')!.getBoundingClientRect();
    return { barTop: bar.top, barBottom: bar.bottom, barHeight: bar.height, navTop: nav.top, navHeight: nav.height, headerTop: header.top, height: window.innerHeight };
  });
  const first = await read();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const scrolled = await read();
  await page.close();
  return { first, scrolled };
}

async function terminalStatusBarSitsAboveThePhoneNavigation() {
  const phone = { width: 390, height: 844 };
  // A short view: the content fills the height and the bar sits right on the navigation, not mid-screen.
  const short = await measure(phone, 2);
  expect(short.first.navHeight).toBeGreaterThan(0);
  expect(Math.abs(short.first.barBottom - short.first.navTop)).toBeLessThanOrEqual(1);
  // One row (the phone's 44 px touch targets) whose tools scroll sideways, not a wrapped block.
  expect(short.first.barHeight).toBeLessThanOrEqual(48);
  // A long view: the bar stays on the navigation while the page scrolls, and at the end too.
  const long = await measure(phone, 40);
  expect(Math.abs(long.first.barBottom - long.first.navTop)).toBeLessThanOrEqual(1);
  expect(Math.abs(long.scrolled.barBottom - long.scrolled.navTop)).toBeLessThanOrEqual(1);
  // From md up nothing changes: with a short view the bar follows the content, high above the window's bottom.
  const tablet = await measure({ width: 834, height: 1112 }, 2);
  expect(tablet.first.navHeight).toBe(0);
  expect(tablet.first.barBottom).toBeLessThan(tablet.first.height / 2);
}
it(terminalStatusBarSitsAboveThePhoneNavigation.name, terminalStatusBarSitsAboveThePhoneNavigation, 90_000);
