// @vitest-environment jsdom
import React, { act } from 'react';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import type { ActivityEvent, ActivityQuery } from './activity-transport';

const ledger = vi.hoisted(() => ({ current: null as ActivityQuery | null }));
vi.mock('./activity-transport', async original => ({
  ...await original<typeof import('./activity-transport')>(),
  useActivityLedger: () => ledger.current,
}));
vi.mock('@/hooks/market/use-token-metadata', () => ({ useTokenMetadataBatch: () => ({ data: {}, isError: false }) }));

const { ActivityTab } = await import('./activity-tab');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let mounted: { root: Root; container: HTMLDivElement } | null = null;
afterEach(() => {
  if (!mounted) return;
  act(() => mounted!.root.unmount());
  mounted.container.remove();
  mounted = null;
});

const wallet = '0x1dae78b53c9f39930a2ff2b6b7aac12ec75fb154';
const token = '0x00000000000000000000000000000000000000c8';
const pool = '0x00000000000000000000000000000000000000b7';
function event(id: string, amountRaw: bigint): ActivityEvent {
  return {
    id, kind: amountRaw < 0n ? 'send' : 'receive', source: 'transfer', tokenAddress: token, tokenName: 'Kindle Coin', tokenSymbol: 'KNDL', tokenIcon: null,
    decimals: 18, amountRaw, value: null, txHash: `0x${'ab'.repeat(32)}`, occurredAt: Date.parse('2026-12-01T00:00:00Z'), poolAddress: pool,
  };
}

/** The ledger's table, with the app's compiled styles for its classes. */
async function tableDocument(): Promise<string> {
  ledger.current = { state: 'ready', ledger: { events: [event('e1', -242_380n * 10n ** 18n), event('e2', 5n * 10n ** 18n)], hasMore: false, next: undefined }, unavailable: null, error: null, loadingMore: false, moreError: false, loadMore: () => undefined, retry: () => undefined };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<ActivityTab wallet={wallet} />));
  mounted = { root, container };
  const markup = container.querySelector('table')!.parentElement!.outerHTML;
  const nodeEntry = createRequire(createRequire(import.meta.url).resolve('@tailwindcss/postcss')).resolve('@tailwindcss/node');
  const { compile } = (await import(pathToFileURL(nodeEntry).href)) as {
    compile(css: string, options: { base: string; onDependency(path: string): void }): Promise<{ build(candidates: string[]): string }>;
  };
  const appDirectory = join(process.cwd(), 'src/app');
  const compiler = await compile(readFileSync(join(appDirectory, 'globals.css'), 'utf8'), { base: appDirectory, onDependency() {} });
  const candidates = [...markup.matchAll(/class="([^"]+)"/g)].flatMap(match => match[1].replaceAll('&#x27;', "'").replaceAll('&amp;', '&').split(/\s+/));
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${compiler.build(candidates)}</style></head><body><div style="padding:4px">${markup}</div></body></html>`;
}

test('phoneActivityHeaderMatchesItsRows', async () => {
  const html = await tableDocument();
  const browser = await chromium.launch();
  try {
    const measure = async (width: number) => {
      const page = await browser.newPage({ viewport: { width, height: 800 }, isMobile: width < 640, hasTouch: width < 640 });
      await page.setContent(html);
      const result = await page.evaluate(() => {
        const textBox = (element: Element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          const box = range.getBoundingClientRect();
          return { left: box.left, right: box.right, width: box.width };
        };
        const header = (name: string) => [...document.querySelectorAll('thead th')].find(th => th.textContent === name)!;
        const visible = (element: Element) => [...element.querySelectorAll('*')].concat(element).every(node => {
          const style = getComputedStyle(node);
          return style.display !== 'none' && style.position !== 'absolute';
        });
        const row = document.querySelector('tbody tr')!;
        const phone = row.querySelector('[data-activity-phone]')!;
        const desktopCoin = row.querySelector('td:not([data-activity-phone])')!;
        const coinCell = getComputedStyle(phone).display === 'none' ? desktopCoin : phone;
        const logo = coinCell.querySelector('.flex')!.firstElementChild!;
        const amounts = [...row.querySelectorAll('[data-activity-amount]')].filter(node => node.getBoundingClientRect().width > 0);
        const actionHeader = header('Action');
        return {
          coin: textBox(header('Coin')),
          amount: textBox(header('Amount')),
          action: textBox(actionHeader),
          actionVisible: visible(actionHeader) && textBox(actionHeader).width > 1,
          actionHeaderWidth: actionHeader.getBoundingClientRect().width,
          logoLeft: logo.getBoundingClientRect().left,
          amountRight: amounts.length ? amounts[0].getBoundingClientRect().right : null,
          name: (coinCell.querySelector('.font-semibold') as HTMLElement).getBoundingClientRect(),
        };
      });
      await page.close();
      return result;
    };

    const phone = await measure(390);
    // "Coin" stands over the logo and name, "Amount" over the amounts.
    expect(Math.abs(phone.coin.left - phone.logoLeft)).toBeLessThanOrEqual(1);
    expect(phone.amountRight).not.toBeNull();
    expect(Math.abs(phone.amount.right - phone.amountRight!)).toBeLessThanOrEqual(1);
    expect(phone.amount.left).toBeGreaterThan(phone.name.left + phone.name.width / 2);
    // "Action" is for screen readers only: nothing visible stands over the coin's name.
    expect(phone.actionVisible).toBe(false);
    expect(phone.actionHeaderWidth).toBeLessThanOrEqual(1);

    // In wide panels the three headers are visible as before.
    const wide = await measure(1024);
    expect(wide.actionVisible).toBe(true);
    expect(wide.action.left).toBeGreaterThan(wide.coin.right);
    expect(wide.amount.left).toBeGreaterThan(wide.action.right);
  } finally {
    await browser.close();
  }
}, 60_000);
