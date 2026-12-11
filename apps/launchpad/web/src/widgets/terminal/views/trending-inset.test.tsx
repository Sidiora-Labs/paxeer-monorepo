import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { chromium } from 'playwright';
import { createConfig, http, WagmiProvider } from 'wagmi';
import { expect, it, vi } from 'vitest';
import { paxeer } from '@/core/wagmi-config';
import { buildExploreRow } from '@/widgets/explore/use-explore-rows';

vi.mock('next/navigation', () => ({
  usePathname: () => '/terminal',
  useRouter: () => ({ push() {}, replace() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));
const rows = Array.from({ length: 3 }, (_, index) =>
  buildExploreRow({ poolAddress: `0x${(index + 1).toString(16).padStart(40, '0')}`, rank: index + 1, stats: null, metadata: null, now: 0 }),
);
const ready = { state: 'ready' } as const;
vi.mock('@/widgets/explore/trending-or-newest', () => ({
  newestPairsNotice: '',
  useTrendingOrNewest: () => ({
    explore: { rows, loading: false, hasMore: false, loadingMore: false, moreError: null, loadMore() {}, retryMore() {}, reload() {}, ranking: ready, stats: ready, metadata: ready },
    showingNewest: false,
    newestWaiting: false,
  }),
}));

const { default: TerminalFrame } = await import('../frame');
const { default: TerminalTrendingView } = await import('./trending');

const signedOut = createConfig({ chains: [paxeer], connectors: [], transports: { [paxeer.id]: http('http://127.0.0.1:1') }, multiInjectedProviderDiscovery: false, ssr: true });

async function compiledCss(html: string) {
  const require = createRequire(import.meta.url);
  const nodeEntry = createRequire(require.resolve('@tailwindcss/postcss')).resolve('@tailwindcss/node');
  const { compile } = (await import(pathToFileURL(nodeEntry).href)) as {
    compile(css: string, options: { base: string; onDependency(path: string): void }): Promise<{ build(candidates: string[]): string }>;
  };
  const appDirectory = join(process.cwd(), 'src/app');
  const compiler = await compile(readFileSync(join(appDirectory, 'globals.css'), 'utf8'), { base: appDirectory, onDependency() {} });
  const candidates = [...html.matchAll(/class="([^"]+)"/g)].flatMap((match) => match[1].replaceAll('&#x27;', "'").replaceAll('&amp;', '&').split(/\s+/));
  return compiler.build(candidates);
}

async function r124TrendingHeadingSharesTheTableInset() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  const html = renderToStaticMarkup(
    <WagmiProvider config={signedOut}>
      <QueryClientProvider client={client}>
        <TerminalFrame center={<TerminalTrendingView />} />
      </QueryClientProvider>
    </WagmiProvider>,
  );
  client.clear();
  const css = await compiledCss(html);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    for (const [width, height] of [[390, 844], [1440, 900]] as const) {
      await page.setViewportSize({ width, height });
      await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body>${html}</body></html>`);
      const measured = await page.evaluate(() => {
        const contentLeft = (element: Element) => element.getBoundingClientRect().left + parseFloat(getComputedStyle(element).paddingLeft);
        const heading = [...document.querySelectorAll('h2')].find((node) => node.textContent === 'Trending pairs')!;
        // The first header cell with a visible label sets the table's inset (the frame body stays
        // hidden from lg up until it has measured itself, so read the markup, not the rendered text).
        const header = [...document.querySelectorAll('thead th')].find((cell) =>
          [...cell.querySelectorAll('span')].some((span) => !span.classList.contains('sr-only') && (span.textContent ?? '').trim() !== ''),
        )!;
        return { headingFromEdge: Math.round(contentLeft(heading)), headerFromEdge: Math.round(contentLeft(header)) };
      });
      expect({ width, inset: measured.headingFromEdge }).toEqual({ width, inset: measured.headerFromEdge });
    }
  } finally {
    await browser.close();
  }
}

it('r124TrendingHeadingSharesTheTableInset', r124TrendingHeadingSharesTheTableInset, 60_000);
