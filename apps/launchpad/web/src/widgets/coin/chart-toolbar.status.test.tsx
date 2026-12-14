// @vitest-environment jsdom
import React from 'react';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { ChartFreshness } from '@/widgets/trading/udf-datafeed';
import { ChartToolbar } from './chart-toolbar';

const HEIGHT = '48161711';
const live: ChartFreshness = { sourceObservedAt: '2026-12-11T12:00:00.000Z', lastReceivedAt: Date.parse('2026-12-11T12:00:00.000Z'), lastSourceHeight: HEIGHT, connectionStatus: 'degraded', lagReason: null };
const noop = () => {};

/** The app's compiled styles for the classes in `markup`, plus the coin stylesheet the toolbar imports. */
async function stylesFor(markup: string): Promise<string> {
  const nodeEntry = createRequire(createRequire(import.meta.url).resolve('@tailwindcss/postcss')).resolve('@tailwindcss/node');
  const { compile } = (await import(pathToFileURL(nodeEntry).href)) as {
    compile(css: string, options: { base: string; onDependency(path: string): void }): Promise<{ build(candidates: string[]): string }>;
  };
  const appDirectory = join(process.cwd(), 'src/app');
  const compiler = await compile(readFileSync(join(appDirectory, 'globals.css'), 'utf8'), { base: appDirectory, onDependency() {} });
  const candidates = [...markup.matchAll(/class="([^"]+)"/g)].flatMap(match => match[1].replaceAll('&#x27;', "'").replaceAll('&amp;', '&').split(/\s+/));
  return compiler.build(candidates) + readFileSync(join(process.cwd(), 'src/widgets/coin/coin-market.css'), 'utf8');
}

test('chartStatusFitsWithoutHeights', async () => {
  const markup = renderToStaticMarkup(
    <ChartToolbar interval="5" onIntervalChange={noop} mode="price" onModeChange={noop} mcapDisabledReason={null} markers onMarkersChange={noop} markerActors={[]} freshness={live} onRetry={noop} />,
  );
  const css = await stylesFor(markup);
  const browser = await chromium.launch();
  try {
    const measure = async (viewport: number, column: number) => {
      const page = await browser.newPage({ viewport: { width: viewport, height: 600 } });
      await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body><div style="width:${column}px">${markup}</div></body></html>`);
      const result = await page.evaluate(() => {
        const toolbar = document.querySelector('[data-chart-toolbar]') as HTMLElement;
        const status = toolbar.querySelector('[role="status"]') as HTMLElement;
        const label = status.querySelector<HTMLElement>('[data-freshness-label]')!;
        const toolbarBox = toolbar.getBoundingClientRect();
        const statusBox = status.getBoundingClientRect();
        return {
          label: label.textContent,
          clipped: label.scrollWidth > label.clientWidth,
          status: status.textContent,
          toolbarScrolls: toolbar.scrollWidth > toolbar.clientWidth + 1,
          statusInside: statusBox.right <= toolbarBox.right + 0.5,
        };
      });
      await page.close();
      return result;
    };

    for (const [viewport, column] of [[1440, 1100], [1440, 640], [1024, 700], [1024, 640]] as const) {
      const seen = await measure(viewport, column);
      expect(seen.label).toBe('May be out of date');
      expect(seen.status).not.toContain(HEIGHT);
      expect(seen.clipped).toBe(false);
      expect(seen.toolbarScrolls).toBe(false);
      expect(seen.statusInside).toBe(true);
    }
  } finally {
    await browser.close();
  }
}, 60_000);
