// @vitest-environment jsdom
import React, { act } from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { compile } from 'tailwindcss';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { BountiesControls, defaultBountyListControls } from './bounties-controls';
import { BountiesTabs } from './bounties-tabs';

/** The class attribute as written in the source: the server markup escapes `&` and quotes. */
const decodeClass = (value: string) => value.replaceAll('&amp;', '&').replaceAll('&#x27;', "'").replaceAll('&quot;', '"');

const PHONES = [{ width: 390, height: 844 }, { width: 360, height: 780 }];

let browser: Browser;
beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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
 * The reward filter on a phone: its icon and its chips sit on one row that scrolls sideways like the
 * sort chips, inside the page's 16 px padding, and the page itself never scrolls sideways.
 */
async function bountiesFilterChipsScrollInOneRow() {
  const markup = renderToStaticMarkup(<BountiesControls value={{ ...defaultBountyListControls, filtersOpen: true }} onChange={() => undefined} />);
  const classes = new Set<string>();
  for (const match of markup.matchAll(/class="([^"]*)"/g)) for (const name of decodeClass(match[1]).split(/\s+/)) if (name) classes.add(name);
  const css = await compiledCss([...classes]);
  for (const viewport of PHONES) {
    const page = await browser.newPage({ viewport, isMobile: true, hasTouch: true });
    await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><div style="padding:0 16px">${markup}</div></body></html>`);
    const result = await page.evaluate(() => {
      const group = document.querySelector<HTMLElement>('[role="group"][aria-label="Reward filter"]')!;
      const icon = group.querySelector('svg')!;
      const chips = [...group.querySelectorAll('button')];
      const scroller = icon.closest<HTMLElement>('div')!;
      const centre = (element: Element) => { const box = element.getBoundingClientRect(); return Math.round(box.top + box.height / 2); };
      const sortScroller = document.querySelector('[role="group"][aria-label="Sort bounties"]')!.parentElement!;
      return {
        rows: new Set([icon, ...chips].map(centre)).size,
        iconInRow: scroller.contains(chips[0]) && getComputedStyle(scroller).overflowX,
        sortScroll: getComputedStyle(sortScroller).overflowX,
        wraps: getComputedStyle(scroller).flexWrap,
        chips: chips.length,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        groupHeight: Math.round(group.getBoundingClientRect().height),
        chipHeight: Math.round(chips[0].getBoundingClientRect().height),
      };
    });
    await page.close();
    if (process.env.INLINE_CONTROL_REPORT) console.info(`reward filter at ${viewport.width}: ${JSON.stringify(result)}`);
    expect(result.chips, `${viewport.width}: chips`).toBe(3);
    expect(result.rows, `${viewport.width}: icon and chips on one row`).toBe(1);
    expect(result.wraps, `${viewport.width}: the row does not wrap`).toBe('nowrap');
    expect(result.iconInRow, `${viewport.width}: the icon scrolls with the chips`).toBe(result.sortScroll);
    expect(result.groupHeight, `${viewport.width}: one row high`).toBe(result.chipHeight);
    expect(result.pageOverflow, `${viewport.width}: no page overflow`).toBe(0);
  }
}

/** The tab row keeps scrolling at 360 px and fades the edge that has tabs past it. */
async function bountiesTabsFadeWhileTabsAreOffScreen() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<BountiesTabs active="open" onChange={() => undefined} />);
  });
  const list = container.querySelector<HTMLElement>('[role="tablist"]')!;
  const metrics = (scrollLeft: number, clientWidth: number, scrollWidth: number) => {
    Object.defineProperty(list, 'scrollLeft', { configurable: true, value: scrollLeft });
    Object.defineProperty(list, 'clientWidth', { configurable: true, value: clientWidth });
    Object.defineProperty(list, 'scrollWidth', { configurable: true, value: scrollWidth });
  };
  const fades = () => ({ start: list.hasAttribute('data-fade-start'), end: list.hasAttribute('data-fade-end') });
  const frame = list.parentElement!;
  const fadeClasses = () => [...frame.classList].filter(name => name.includes('mask-image'));
  expect(getComputedStyle(list).overflowX === 'auto' || list.className.includes('overflow-x-auto')).toBe(true);
  metrics(0, 328, 352);
  await act(async () => { list.dispatchEvent(new Event('scroll')); });
  expect(fades()).toEqual({ start: false, end: true });
  expect(fadeClasses().length).toBeGreaterThan(0);
  metrics(24, 328, 352);
  await act(async () => { list.dispatchEvent(new Event('scroll')); });
  expect(fades()).toEqual({ start: true, end: false });
  metrics(0, 400, 352);
  await act(async () => { window.dispatchEvent(new Event('resize')); });
  expect(fades()).toEqual({ start: false, end: false });
  await act(async () => root.unmount());
  container.remove();
}

test('bountiesFilterChipsScrollInOneRow', bountiesFilterChipsScrollInOneRow, 60_000);
test('bountiesTabsFadeWhileTabsAreOffScreen', bountiesTabsFadeWhileTabsAreOffScreen, 60_000);
