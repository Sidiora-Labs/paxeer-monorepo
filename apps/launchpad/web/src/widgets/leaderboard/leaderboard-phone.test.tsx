// @vitest-environment jsdom
/** Leaderboard at phone widths, laid out by a real browser with the project's own stylesheet. */
import React from 'react';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { compile } from 'tailwindcss';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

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

let board: Record<string, unknown> = { state: 'ready', data: null };
vi.mock('@/core/market/use-leaderboard', () => ({ leaderboardLimit: 100, useLeaderboard: () => board }));
vi.mock('@/core/market/use-wallet-identities', () => ({ useWalletIdentities: () => ({ identities: {}, isPending: false, label: (wallet: string) => wallet }) }));
vi.mock('@/widgets/social/follow-button', () => ({ FollowButton: () => <button type="button" aria-label="Follow" className="size-8">+</button> }));
vi.mock('wagmi', () => ({ useAccount: () => ({ address: undefined }) }));
vi.mock('@tanstack/react-query', async original => ({ ...(await original<object>()), useQueryClient: () => ({ invalidateQueries: () => Promise.resolve() }) }));

const { TradersBoard } = await import('./traders-board');
const { RankingTable } = await import('./ranking-table');
const { RankRow } = await import('./rank-row');

const wallet = '0x' + 'a1'.repeat(20);
const snapshot = (entries: unknown[]) => ({
  generatedAt: '2026-10-12T15:00:01.000Z',
  nextCursor: null,
  data: { snapshot: { entries } },
});

/** The leaderboard page's own frame around the standings (padding, grid, main column, tab panel). */
function page(children: React.ReactNode, narrow = false) {
  return (
    <div className="rewards-presentation @container/leaderboard mx-auto w-full max-w-content-narrow-max-width px-4 pb-16 pt-4 sm:px-6">
      <div className="grid gap-6">
        <div data-leaderboard-main className="min-w-0">
          <div className={narrow ? 'mt-3 px-4' : 'mt-3'}><div className="flex flex-col gap-3">{children}</div></div>
        </div>
      </div>
    </div>
  );
}

async function leaderboardEmptyStateDoesNotWidenThePage() {
  const states: Array<[string, Record<string, unknown>]> = [
    ['empty', { state: 'ready', data: snapshot([]) }],
    ['failed', { state: 'error', error: new Error('DEPENDENCY_UNAVAILABLE'), retry: () => {} }],
    ['unavailable', { state: 'unsupported', operation: 'IF_LEADERBOARDS GET /v2/leaderboards/trader?window=24h&limit=100', status: 503, notServed: false, error: new Error('DEPENDENCY_UNAVAILABLE'), retry: () => {} }],
    ['loading', { state: 'loading' }],
    ['rows', { state: 'ready', data: snapshot([{ rank: 1, wallet, metricRaw: '2500000', metricSigned: '2500000', quality: 'complete' }]) }],
  ];
  for (const [name, state] of states) {
    board = state;
    // The page as it is, and the standings in a column narrower than the table's 20 rem minimum.
    for (const narrow of [false, true]) {
    const markup = renderToStaticMarkup(page(<TradersBoard period="1d" />, narrow));
    for (const viewport of PHONES) {
      const view = await phonePage(markup, viewport, name === 'empty' && !narrow ? 'leaderboard-empty' : undefined);
      const overflow = await view.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      const card = await view.evaluate(() => {
        const table = document.querySelector('table')!;
        const card = document.querySelector('[data-card]')!;
        return { table: table.getBoundingClientRect().width, card: card.getBoundingClientRect().width };
      });
      await view.close();
      const where = `${name} at ${viewport.width}${narrow ? ' in a narrow column' : ''}`;
      report(`leaderboard ${where}`, { overflow, ...card });
      expect(overflow, where).toBe(0);
      // With no rows the table takes the card's width: nothing pans inside the card either.
      if (name !== 'rows') expect(card.table, `${where}: table within its card`).toBeLessThanOrEqual(card.card);
    }
    }
  }
}

async function leaderboardRowNameIsNoSeparateTouchTarget() {
  const identity = { displayName: 'Satoshi', shortAddress: '0xa1a1…a1a1', avatarUrl: null } as never;
  const markup = renderToStaticMarkup(page(
    <RankingTable label="Top traders">
      <RankRow rank={1} wallet={wallet} identity={identity} metricSigned="2500000" actions={<button type="button" aria-label="Follow" className="size-8">+</button>} />
    </RankingTable>
  ));
  for (const viewport of PHONES) {
    const view = await phonePage(markup, viewport);
    const result = await view.evaluate(() => {
      const row = document.querySelector<HTMLElement>('tr[data-rank]')!;
      const links = [...row.querySelectorAll<HTMLAnchorElement>('a[href]')];
      const spans = [...row.querySelectorAll<HTMLElement>('span')];
      const name = spans.find(node => node.textContent === 'Satoshi')!;
      const second = spans.find(node => node.textContent === '0xa1a1…a1a1')!;
      const rowBox = row.getBoundingClientRect();
      const nameBox = name.getBoundingClientRect();
      const secondBox = second.getBoundingClientRect();
      const link = links[0];
      const own = link.getBoundingClientRect();
      // Touches across the whole row (name, avatar, figure) reach the one link.
      const opens = (x: number) => document.elementFromPoint(x, rowBox.top + rowBox.height / 2)?.closest('a') === link;
      return {
        links: links.length,
        // The link's own box is the text it holds, not a 44 px target of its own.
        own: Math.round(own.height),
        text: Math.round(secondBox.bottom - nameBox.top),
        gap: Math.round((secondBox.top - nameBox.bottom) * 10) / 10,
        fills: [opens(nameBox.left + 4), opens(rowBox.left + 60), opens(rowBox.right - 90)],
        row: Math.round(rowBox.height),
      };
    });
    await view.close();
    report(`leaderboard row ${viewport.width}`, result);
    expect(result.links, 'one link per row').toBe(1);
    expect(result.fills, 'the link fills the row').toEqual([true, true, true]);
    expect(result.own, 'the name lines set no 44 px line').toBe(result.text);
    expect(result.gap).toBeGreaterThanOrEqual(2);
    expect(result.gap).toBeLessThanOrEqual(4);
    expect(result.row).toBe(56);
  }
}

test('leaderboardEmptyStateDoesNotWidenThePage', leaderboardEmptyStateDoesNotWidenThePage, 90_000);
test('leaderboardRowNameIsNoSeparateTouchTarget', leaderboardRowNameIsNoSeparateTouchTarget, 90_000);
