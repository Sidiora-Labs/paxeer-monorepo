import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import { queryKeys } from '@/core/query-keys';
import type { PlatformMetricsV2 } from '@/core/market/platform-metrics';
import { platformFooterItems, ShellFooter } from './platform-metrics';

const figures: PlatformMetricsV2 = {
  window: '24h',
  volumeUsdlRaw: '20010000000',
  totalMarketCapUsdlRaw: '20010000000',
  trades: '12345',
  activeWallets: '1234',
  pools: '2',
  newPools: '1',
  generatedAt: '2026-10-12T15:00:01.000Z',
};

function footerMarkup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.platformStats(), figures);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ShellFooter />
    </QueryClientProvider>,
  );
  client.clear();
  return html;
}

/** The real globals.css (with tokens.css) compiled for the classes the markup uses. */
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

async function r003FooterLabelsStayWholeOnPhones() {
  const html = footerMarkup();
  const css = await compiledCss(html);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    for (const [width, height] of [[390, 844], [360, 740], [1440, 900]] as const) {
      await page.setViewportSize({ width, height });
      await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body>${html}</body></html>`);
      const measured = await page.evaluate(() => {
        const footer = document.querySelector('footer')!;
        const box = footer.getBoundingClientRect();
        const labels = [...footer.querySelectorAll('a, button, p, dt, dd')].map((element) => {
          const rect = element.getBoundingClientRect();
          // Clipped when the label ends past the footer or past any ancestor that hides or scrolls its overflow.
          let clipRight = box.right;
          for (let node = element.parentElement; node && node !== footer.parentElement; node = node.parentElement) {
            if (getComputedStyle(node).overflowX !== 'visible') clipRight = Math.min(clipRight, node.getBoundingClientRect().right);
          }
          return { text: element.textContent ?? '', overhang: Math.round(rect.right - clipRight) };
        });
        return { clipped: labels.filter((label) => label.overhang > 0) };
      });
      expect({ width, clipped: measured.clipped }).toEqual({ width, clipped: [] });
    }
  } finally {
    await browser.close();
  }
}

it('r003FooterLabelsStayWholeOnPhones', r003FooterLabelsStayWholeOnPhones, 60_000);

it('r118FooterNamesItsMarketCapAsThePlatformTotal', () => {
  const labels = platformFooterItems(figures).map((item) => item.label);
  // The figure is the sum over every coin, so its label says so beside "Coins launched".
  expect(labels).toContain('Total market cap');
  expect(labels).not.toContain('Market cap');
  const html = footerMarkup();
  expect(html).toContain('>Total market cap</dt>');
});
