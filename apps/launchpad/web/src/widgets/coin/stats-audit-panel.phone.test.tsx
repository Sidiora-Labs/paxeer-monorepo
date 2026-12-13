// @vitest-environment jsdom
/** The coin page's Stats and Audit sections at phone widths, laid out by a real browser with the project's own stylesheet. */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { decodeV2Contract } from '@kindle/sdk';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { compile } from 'tailwindcss';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import wire from '@/core/test-fixtures/market-production/core-api-wire.json';
import type { PoolSnapshot } from '@/core/market/pool-resolver';
import { queryKeys } from '@/core/query-keys';
import StatsAuditPanel from './stats-audit-panel';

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


const detail = decodeV2Contract('PoolDetailResponse', wire.v2Reads.responses.poolDetailReal.body);
const candles = decodeV2Contract('CandlesResponse', wire.candles.body);
const pool = detail.data.pool.poolAddress;
const now = Date.parse('2026-10-13T07:15:00.000Z');
const snapshot: PoolSnapshot = {
  pool: { chainId: '125', poolAddress: pool, tokenAddress: detail.data.token.address },
  token: detail.data.token,
  stats: detail.data.stats,
  metadata: null,
  creator: detail.data.pool.creator,
  createdAt: detail.data.pool.createdAt ?? null,
  generatedAt: detail.generatedAt,
  resolvedBy: 'detail',
  unavailable: { stats: null, metadata: null, registry: null },
};

/** The panel as the coin page renders it (served pool statistics, the given candles), as markup. */
function panelMarkup(stats: PoolSnapshot['stats'], trades: boolean): string {
  // Exercise the pool-stat fallback. Offline, a configured risk query would stay pending.
  vi.stubEnv('NEXT_PUBLIC_STATS_API_URL', '');
  vi.useFakeTimers();
  vi.setSystemTime(now);
  const online = onlineManager.isOnline();
  onlineManager.setOnline(false);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const client = new QueryClient();
  client.setQueryData(queryKeys.poolSnapshot(pool), { ...snapshot, stats });
  for (const [interval, milliseconds, limit] of [['1m', 5 * 60_000, 10], ['5m', 60 * 60_000, 20], ['1h', 24 * 60 * 60_000, 40]] as const) {
    client.setQueryData(queryKeys.candles(pool, interval, new Date(now - milliseconds).toISOString(), new Date(now).toISOString(), limit), {
      ...candles,
      data: { ...candles.data, items: trades ? candles.data.items.map(candle => ({ ...candle, interval })) : [] },
    });
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    act(() => root.render(<QueryClientProvider client={client}><div className="w-full rounded-md bg-surface-1"><StatsAuditPanel poolAddress={pool} liveStats={null} /></div></QueryClientProvider>));
    return host.innerHTML;
  } finally {
    act(() => root.unmount());
    host.remove();
    client.clear();
    onlineManager.setOnline(online);
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
}

const frame = (markup: string) => `<div class="px-4 py-4">${markup}</div>`;

async function auditLabelsSitOnTheirValues() {
  const served = frame(panelMarkup(snapshot.stats, true));
  // A new coin: no statistics row yet and no trades in the window, so nothing serves a change.
  const quiet = frame(panelMarkup(null, false));
  for (const viewport of PHONES) {
    const view = await phonePage(served, viewport, 'coin-audit');
    const result = await view.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-audit-check]')].map(check => {
      const label = check.querySelector('dt')!;
      const value = check.querySelector('dd')!;
      const help = label.querySelector('button');
      return {
        label: check.dataset.auditCheck,
        line: Math.round(label.getBoundingClientRect().height),
        gap: Math.round(value.getBoundingClientRect().top - label.getBoundingClientRect().bottom),
        help: help ? Math.round(help.getBoundingClientRect().height) : null,
        optOut: !!help && help.hasAttribute('data-keeps-size') && help.classList.contains('sl-hit-area'),
        area: help ? parseFloat(getComputedStyle(help, '::after').height) || 0 : 0,
      };
    }));
    const overflow = await view.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await view.close();
    report(`coin audit ${viewport.width}`, result);
    expect(overflow).toBe(0);
    expect(result.map(check => check.label)).toEqual(expect.arrayContaining(['Top 10 holders', 'Creator holdings', 'Holders', 'Age']));
    for (const check of result) {
      expect(check.optOut, `${check.label} help mark carries the opt-out`).toBe(true);
      expect(check.line, `${check.label} line`).toBeLessThan(24);
      expect(check.gap, `${check.label} to its value`).toBeGreaterThanOrEqual(2);
      expect(check.gap, `${check.label} to its value`).toBeLessThanOrEqual(4);
      expect(check.area, `${check.label} help touch area`).toBeGreaterThanOrEqual(44);
    }

    const still = await phonePage(quiet, viewport);
    const header = await still.evaluate(() => document.querySelector('#coin-stats-title')!.parentElement!.textContent);
    await still.close();
    report(`coin stats header ${viewport.width}`, header);
    // An unknown mark has a dash in the change slot, never an invented zero.
    expect(header).toContain('Price change\u2014');
    expect(header).not.toContain('%');
  }
}

test('auditLabelsSitOnTheirValues', auditLabelsSitOnTheirValues, 90_000);
