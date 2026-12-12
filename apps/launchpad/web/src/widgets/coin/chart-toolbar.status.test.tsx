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
const FULL = `Last update at block ${HEIGHT}`;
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

test('chartStatusTruncatesWithItsFullTitle', async () => {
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
        const shown = [...status.querySelectorAll<HTMLElement>('[title]')].filter(node => getComputedStyle(node).display !== 'none');
        const toolbarBox = toolbar.getBoundingClientRect();
        const statusBox = status.getBoundingClientRect();
        return {
          shown: shown.map(node => ({
            text: node.textContent, title: node.getAttribute('title'), overflow: getComputedStyle(node).textOverflow,
            clipped: node.scrollWidth > node.clientWidth,
          })),
          toolbarScrolls: toolbar.scrollWidth > toolbar.clientWidth + 1,
          statusInside: statusBox.right <= toolbarBox.right + 0.5,
        };
      });
      await page.close();
      return result;
    };

    // Wide: the full sentence, fully visible.
    const wide = await measure(1440, 1100);
    expect(wide.shown).toEqual([{ text: FULL, title: FULL, overflow: 'ellipsis', clipped: false }]);
    expect(wide.toolbarScrolls).toBe(false);

    // A tight chart column at 1440: the status shrinks, the sentence ends in an ellipsis and keeps its full title.
    const tight = await measure(1440, 640);
    expect(tight.shown).toHaveLength(1);
    expect(tight.shown[0]).toMatchObject({ text: FULL, title: FULL, overflow: 'ellipsis', clipped: true });
    expect(tight.toolbarScrolls).toBe(false);
    expect(tight.statusInside).toBe(true);

    // Below xl: the shorter form, with the full sentence as its title; it too may shrink with an ellipsis.
    for (const [viewport, column, clipped] of [[1024, 700, false], [1024, 640, true]] as const) {
      const narrow = await measure(viewport, column);
      expect(narrow.shown).toHaveLength(1);
      expect(narrow.shown[0]).toEqual({ text: `Block ${HEIGHT}`, title: FULL, overflow: 'ellipsis', clipped });
      expect(narrow.toolbarScrolls).toBe(false);
      expect(narrow.statusInside).toBe(true);
    }
  } finally {
    await browser.close();
  }
}, 60_000);
