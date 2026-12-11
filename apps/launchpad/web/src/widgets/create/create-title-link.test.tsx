// @vitest-environment jsdom
import React, { act } from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createRoot, type Root } from 'react-dom/client';
import { compile } from 'tailwindcss';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider, createConfig, http } from 'wagmi';
import { defineChain } from 'viem';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { adaptForAppRouterInstance } from 'next/dist/shared/lib/router/adapters';
import singletonRouter from 'next/router';
import CreateWizard from './create-wizard';

const PHONE = { width: 390, height: 844 };

let browser: Browser;
beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser?.close();
});

// Real wagmi, react-query and router contexts; the RPC is a closed local port.
const appRouter = adaptForAppRouterInstance(singletonRouter);
const chain = defineChain({ id: 125, name: 'Closed local boundary', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [chain], transports: { 125: http('http://127.0.0.1:1', { retryCount: 0, timeout: 500 }) }, ssr: true, multiInjectedProviderDiscovery: false });

/** The title block of the create screen as the wizard renders it. */
function titleBlockMarkup() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => root.render(
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <AppRouterContext.Provider value={appRouter}>
          <SearchParamsContext.Provider value={new URLSearchParams()}>
            <CreateWizard />
          </SearchParamsContext.Provider>
        </AppRouterContext.Provider>
      </QueryClientProvider>
    </WagmiProvider>,
  ));
  const block = container.querySelector('h1')!.parentElement!;
  const wrapper = block.closest('[data-create-text]')!;
  const markup = `<div class="${wrapper.getAttribute('class')}">${block.outerHTML}</div>`;
  act(() => root.unmount());
  container.remove();
  queryClient.clear();
  window.localStorage.clear();
  return markup;
}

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

async function createTitleLinkKeepsItsLine() {
  const markup = titleBlockMarkup();
  const classes = new Set<string>();
  for (const match of markup.matchAll(/class="([^"]*)"/g)) for (const name of match[1].split(/\s+/)) if (name) classes.add(name);
  const css = await compiledCss([...classes]);
  const page = await browser.newPage({ viewport: PHONE, isMobile: true, hasTouch: true });
  await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body>${markup}</body></html>`);
  const result = await page.evaluate(() => {
    const title = document.querySelector('h1')!;
    const link = title.nextElementSibling as HTMLAnchorElement;
    const titleBox = title.getBoundingClientRect();
    const box = link.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const hit = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('a') === link;
    return {
      href: link.getAttribute('href'),
      optOut: link.hasAttribute('data-keeps-size') && link.classList.contains('sl-hit-area'),
      gap: box.top - titleBox.bottom,
      height: box.height,
      lineHeight: parseFloat(getComputedStyle(link).lineHeight),
      hits: [hit(cx, cy + 20), hit(cx, cy - 20)],
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  await page.close();
  expect(result.href).toBe('/create/chain');
  expect(result.optOut).toBe(true);
  // The quiet link is one text line, close under the title.
  expect(result.height).toBe(result.lineHeight);
  expect(result.gap).toBeGreaterThanOrEqual(4);
  expect(result.gap).toBeLessThanOrEqual(8);
  // It is still easy to hit: 20 px above and below its centre lands on it.
  expect(result.hits).toEqual([true, true]);
  expect(result.overflow).toBe(0);
}

test('createTitleLinkKeepsItsLine', createTitleLinkKeepsItsLine, 60_000);
