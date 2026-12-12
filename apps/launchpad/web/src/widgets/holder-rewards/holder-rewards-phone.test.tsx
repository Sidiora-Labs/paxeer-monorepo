// @vitest-environment jsdom
/** Holder rewards at phone widths, laid out by a real browser with the project's own stylesheet. */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { compile } from 'tailwindcss';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';

const PHONES = [{ width: 390, height: 844 }, { width: 360, height: 780 }];

let browser: Browser;
beforeAll(async () => {
  browser = await (process.env.PHONE_CHECK_ENGINE === 'webkit' ? webkit : chromium).launch({ headless: true });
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

/** Opens the markup at a phone viewport; `PHONE_CHECK_SHOTS` names a folder for a frame of it. */
async function phonePage(markup: string, viewport: (typeof PHONES)[number], shot?: string): Promise<Page> {
  const classes = new Set<string>();
  for (const match of markup.matchAll(/class="([^"]*)"/g)) for (const name of match[1].split(/\s+/)) if (name) classes.add(name);
  const css = await compiledCss([...classes]);
  const page = await browser.newPage({ viewport, isMobile: true, hasTouch: true });
  await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body class="bg-canvas text-text">${markup}</body></html>`);
  const folder = process.env.PHONE_CHECK_SHOTS;
  if (folder && shot) {
    mkdirSync(folder, { recursive: true });
    await page.screenshot({ path: join(folder, `${shot}-${viewport.width}.png`), fullPage: true });
  }
  return page;
}

function report(name: string, value: unknown) {
  if (process.env.PHONE_CHECK_REPORT) console.info(`${name} ${process.env.PHONE_CHECK_ENGINE ?? 'chromium'} ${JSON.stringify(value)}`);
}


const { default: HolderRewardsTable } = await import('./holder-rewards-table');
const { default: HolderRewardTokenCard } = await import('./holder-reward-token-card');
const { buildRows, defaultOrder } = await import('./holder-rewards-presentation');
type HolderRewardPool = import('./holder-rewards-contract').HolderRewardPool;

const noop = () => {};
const poolA = '0x' + 'a1'.repeat(20);
const poolB = '0x' + 'b2'.repeat(20);
const tokenA = '0x' + 'c3'.repeat(20);
const tokenB = '0x' + 'd4'.repeat(20);
const items: HolderRewardPool[] = [
  { poolAddress: poolA, tokenAddress: tokenA, distributedRaw: '504967000000', holdersPaid: 14648, strategyActive: true, createdAt: '2026-09-14T10:00:00.000Z' },
  { poolAddress: poolB, tokenAddress: tokenB, distributedRaw: '498048000000', holdersPaid: 26093, strategyActive: false, createdAt: '2026-09-01T10:00:00.000Z' },
];
const rows = buildRows(items, new Map(), {
  [tokenA]: { token_address: tokenA, name: 'Pill', symbol: 'PILL', website: 'https://example.com' },
  [tokenB]: { token_address: tokenB, name: 'Tulip', symbol: 'TULIP' },
} as never);

/** The holder rewards page's own frame (padding and column). */
function page(children: React.ReactNode) {
  return <div className="rewards-presentation mx-auto flex min-w-0 w-full max-w-content-narrow-max-width flex-col gap-6 px-4 py-6 sm:px-6">{children}</div>;
}

/** Mounts the table in this test's document with the scroller's geometry faked, and reads the edge cue. */
function cueWhile(scrollWidth: number, clientWidth: number, scrollLeft: number) {
  const proto = window.HTMLElement.prototype;
  const saved = (['scrollWidth', 'clientWidth'] as const).map(key => [key, Object.getOwnPropertyDescriptor(proto, key)] as const);
  Object.defineProperty(proto, 'scrollWidth', { configurable: true, get: () => scrollWidth });
  Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => clientWidth });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    act(() => root.render(<HolderRewardsTable rows={rows} order={defaultOrder} onOrderChange={noop} hasMore={false} onLoadMore={noop} />));
    const scroller = container.querySelector<HTMLElement>('table')!.parentElement!;
    scroller.scrollLeft = scrollLeft;
    act(() => { scroller.dispatchEvent(new window.Event('scroll')); });
    const cue = container.querySelector<HTMLElement>('[data-scroll-cue]');
    return cue !== null && !cue.hidden;
  } finally {
    act(() => root.unmount());
    container.remove();
    for (const [key, descriptor] of saved) if (descriptor) Object.defineProperty(proto, key, descriptor);
  }
}

async function holderRewardsPhoneShowsRewardsBesideTheCoin() {
  const markup = renderToStaticMarkup(page(<HolderRewardsTable rows={rows} order={defaultOrder} onOrderChange={noop} hasMore={false} onLoadMore={noop} />));
  const blank = renderToStaticMarkup(page(<HolderRewardsTable rows={[]} order={defaultOrder} onOrderChange={noop} hasMore={false} onLoadMore={noop} />));
  for (const viewport of PHONES) {
    const view = await phonePage(markup, viewport, 'holder-rewards');
    const result = await view.evaluate(() => {
      const table = document.querySelector('table')!;
      const scroller = table.parentElement!;
      const frame = scroller.getBoundingClientRect();
      const cells = [...table.querySelectorAll('tbody tr')[0].querySelectorAll('td')].map(cell => cell.getBoundingClientRect());
      const figure = table.querySelector('[data-figure="rewards"]')!.getBoundingClientRect();
      const amount = table.querySelector('[data-figure="rewards-amount"]')!.getBoundingClientRect();
      return {
        coinToRewards: Math.round(cells[2].left - cells[1].right),
        rewardsInside: Math.round(frame.right - cells[2].right),
        figureInside: Math.round(frame.right - Math.max(figure.right, amount.right)),
        moreColumns: scroller.scrollWidth - scroller.clientWidth,
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        cue: document.querySelector('[data-scroll-cue]') !== null,
      };
    });
    await view.close();
    report(`holder rewards ${viewport.width}`, result);
    expect(result.page).toBe(0);
    // The rewards column comes right after the coin and ends inside the scroller: no figure is cut.
    expect(result.coinToRewards).toBe(0);
    expect(result.rewardsInside).toBeGreaterThanOrEqual(0);
    expect(result.figureInside).toBeGreaterThanOrEqual(0);
    // The other columns are still there, past the edge, with the edge fade.
    expect(result.moreColumns).toBeGreaterThan(0);
    expect(result.cue).toBe(true);

    const empty = await phonePage(blank, viewport);
    const scrollers = await empty.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-holder-rewards-table-card], [data-holder-rewards-table-card] *')]
      .filter(node => /auto|scroll/.test(getComputedStyle(node).overflowX))
      .map(node => node.scrollWidth - node.clientWidth));
    const emptyPage = await empty.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await empty.close();
    report(`holder rewards empty ${viewport.width}`, { scrollers, emptyPage });
    expect(emptyPage).toBe(0);
    // With no rows nothing in the card scrolls sideways.
    expect(scrollers.filter(width => width > 0)).toEqual([]);
  }
  // The fade shows while columns sit past the right edge and goes at the last one.
  expect(cueWhile(680, 356, 0)).toBe(true);
  expect(cueWhile(680, 356, 324)).toBe(false);
}

async function holderRewardsBadgeWrapsAndLinkDoesNotShrink() {
  const table = renderToStaticMarkup(page(<HolderRewardsTable rows={rows} order={defaultOrder} onOrderChange={noop} hasMore={false} onLoadMore={noop} />));
  const card = renderToStaticMarkup(page(
    <HolderRewardTokenCard rank={1} name="Pill" symbol="PILL" image={null} tokenAddress={tokenA} href={`/coin/${poolA}`} createdAt="2026-09-14T10:00:00.000Z" links={[{ kind: 'website', href: 'https://example.com' }, { kind: 'twitter', href: 'https://example.com/x' }, { kind: 'telegram', href: 'https://example.com/t' }]} strategyActive={false} distributedRaw="504967000000" mcapRaw="61000000000" holdersPaid={875} />
  ));
  for (const viewport of PHONES) {
    for (const [name, markup] of [['table', table], ['card', card]] as const) {
      const view = await phonePage(markup, viewport);
      const result = await view.evaluate(() => {
        // The nearest ancestor that clips, and how far an element runs past it.
        const cut = (node: Element) => {
          const box = node.getBoundingClientRect();
          let clip = node.parentElement;
          while (clip && getComputedStyle(clip).overflowX === 'visible') clip = clip.parentElement;
          if (!clip) return 0;
          const edge = clip.getBoundingClientRect();
          // Inside a sideways scroller the edge is the scrolled content's.
          const right = /auto|scroll/.test(getComputedStyle(clip).overflowX) ? edge.left + clip.scrollWidth : edge.right;
          return Math.max(0, Math.round(box.right - right), Math.round(edge.left - box.left));
        };
        const badge = [...document.querySelectorAll('span')].find(node => node.textContent === 'Strategy changed')!;
        const rowWithBadge = badge.closest('tr, article')!;
        const nameLink = rowWithBadge.querySelector<HTMLElement>('a[href^="/coin/"]')!;
        const nameText = nameLink.querySelector('span')!;
        const copy = rowWithBadge.querySelector<HTMLElement>('button[aria-label^="Copy address"]')!;
        const explorer = rowWithBadge.querySelector<HTMLElement>('a[aria-label^="View on explorer"]');
        const head = document.querySelector('thead tr');
        const sort = document.querySelector<HTMLElement>('thead button');
        const range = document.createRange();
        range.selectNodeContents(nameText);
        const text = range.getBoundingClientRect();
        return {
          // Past its own clipping ancestor, or past the text column of its cell.
          badgeCut: Math.max(cut(badge), Math.round(badge.getBoundingClientRect().right - badge.parentElement!.parentElement!.getBoundingClientRect().right)),
          badgeOwnLine: badge.parentElement!.children.length === 1 && Math.round(badge.getBoundingClientRect().top - nameText.getBoundingClientRect().bottom) >= 0,
          explorerCut: explorer ? cut(explorer) : null,
          explorerWidth: explorer ? Math.round(explorer.getBoundingClientRect().width) : null,
          copyAfterName: Math.round((copy.getBoundingClientRect().left - text.right) * 10) / 10,
          copyOptOut: copy.hasAttribute('data-keeps-size') && copy.classList.contains('sl-hit-area'),
          head: head ? Math.round(head.getBoundingClientRect().height) : null,
          sort: sort ? { height: Math.round(sort.getBoundingClientRect().height), optOut: sort.hasAttribute('data-keeps-size') && sort.classList.contains('sl-hit-area') } : null,
          page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      await view.close();
      report(`holder rewards ${name} ${viewport.width}`, result);
      expect(result.page).toBe(0);
      expect(result.badgeCut, `${name} badge`).toBe(0);
      expect(result.badgeOwnLine, `${name} badge on its own line`).toBe(true);
      expect(result.copyOptOut).toBe(true);
      expect(result.copyAfterName, `${name} copy control after the name`).toBe(6);
      if (name === 'card') {
        expect(result.explorerCut, 'explorer link').toBe(0);
        expect(result.explorerWidth).toBeGreaterThanOrEqual(20);
      } else {
        expect(result.head, 'head row').toBe(32);
        expect(result.sort).toEqual({ height: 32, optOut: true });
      }
    }
  }
}

test('holderRewardsPhoneShowsRewardsBesideTheCoin', holderRewardsPhoneShowsRewardsBesideTheCoin, 90_000);
test('holderRewardsBadgeWrapsAndLinkDoesNotShrink', holderRewardsBadgeWrapsAndLinkDoesNotShrink, 90_000);
