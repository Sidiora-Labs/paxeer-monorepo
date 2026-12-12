// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { compile } from 'tailwindcss';
import { chromium, type Browser } from 'playwright';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { ShellFooter } from './platform-metrics';

/** The class attribute as written in the source: the server markup escapes `&` and quotes. */
const decodeClass = (value: string) => value.replaceAll('&amp;', '&').replaceAll('&#x27;', "'").replaceAll('&quot;', '"');

const PHONES = [{ width: 390, height: 844 }, { width: 360, height: 780 }];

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
 * The footer's legal links on a phone: one compact block that wraps, 8 px between its lines, each
 * entry as tall as its text with a 44 px touch area that takes no room in the line.
 */
async function footerLinksWrapAsOneBlockOnPhones() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  const markup = renderToStaticMarkup(<QueryClientProvider client={client}><ShellFooter /></QueryClientProvider>);
  const classes = new Set<string>();
  for (const match of markup.matchAll(/class="([^"]*)"/g)) for (const name of decodeClass(match[1]).split(/\s+/)) if (name) classes.add(name);
  const css = await compiledCss([...classes]);
  for (const viewport of PHONES) {
    const page = await browser.newPage({ viewport, isMobile: true, hasTouch: true });
    await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body>${markup}</body></html>`);
    const result = await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>('nav[aria-label="Legal"]')!;
      const entries = [...nav.querySelectorAll<HTMLElement>('a, button')];
      const boxes = entries.map(entry => entry.getBoundingClientRect());
      const tops = [...new Set(boxes.map(box => Math.round(box.top)))].sort((a, b) => a - b);
      const rows = tops.map(top => boxes.filter(box => Math.round(box.top) === top));
      const gaps = rows.slice(1).map((row, index) => Math.round(Math.min(...row.map(box => box.top)) - Math.max(...rows[index].map(box => box.bottom))));
      const hit = (entry: HTMLElement, x: number, y: number) => document.elementFromPoint(x, y)?.closest('a, button') === entry;
      return {
        heights: boxes.map(box => Math.round(box.height)),
        lineHeight: parseFloat(getComputedStyle(nav).lineHeight),
        rows: rows.map(row => row.length),
        gaps,
        areas: entries.map(entry => { const area = getComputedStyle(entry, '::after'); return [parseFloat(area.width) || 0, parseFloat(area.height) || 0]; }),
        // A touch on an entry reaches it; 20 px above or below it, a touch still reaches a legal entry
        // (the one in the neighbouring line where the two touch areas meet), never the plain footer.
        hits: entries.map((entry, index) => {
          const box = boxes[index];
          const cx = box.left + box.width / 2;
          const cy = box.top + box.height / 2;
          const anyEntry = (y: number) => entries.includes(document.elementFromPoint(cx, y)?.closest('a, button') as HTMLElement);
          return hit(entry, cx, cy) && anyEntry(cy - 20) && anyEntry(cy + 20);
        }),
        optOut: entries.map(entry => entry.hasAttribute('data-keeps-size') && entry.classList.contains('sl-hit-area')),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    await page.close();
    if (process.env.INLINE_CONTROL_REPORT) console.info(`footer at ${viewport.width}: ${JSON.stringify(result)}`);
    expect(result.heights.length).toBe(6);
    for (const height of result.heights) expect(height, `${viewport.width}: an entry is as tall as its text`).toBeLessThan(24);
    expect(result.rows.length, `${viewport.width}: one compact block`).toBeLessThanOrEqual(2);
    if (result.rows.length > 1) expect(result.rows.at(-1)!, `${viewport.width}: no entry alone on the last line`).toBeGreaterThan(1);
    for (const gap of result.gaps) expect(gap, `${viewport.width}: 8 px between lines`).toBe(8);
    expect(result.optOut.every(Boolean), `${viewport.width}: every entry carries the opt-out`).toBe(true);
    for (const area of result.areas) expect(Math.min(...area), `${viewport.width}: 44 px touch area`).toBeGreaterThanOrEqual(44);
    expect(result.hits.every(Boolean), `${viewport.width}: touches on and around the entries land on an entry`).toBe(true);
    expect(result.overflow).toBe(0);
  }
}

test('footerLinksWrapAsOneBlockOnPhones', footerLinksWrapAsOneBlockOnPhones, 60_000);
