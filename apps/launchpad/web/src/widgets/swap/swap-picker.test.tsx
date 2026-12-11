// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '@kindle/sdk';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const hex = (digit: string) => `0x${digit.repeat(40)}`;
const POOLS = [
  { pool: hex('a'), token: hex('1'), name: 'Alpha Coin', symbol: 'ALPHA' },
  { pool: hex('b'), token: hex('2'), name: 'Bravo Coin', symbol: 'BRAVO' },
  { pool: hex('c'), token: hex('3'), name: 'Charlie Coin', symbol: 'CHARLIE' },
];
/** A pool the list does not carry (older than the listed window): only a pasted address finds it. */
const UNLISTED = { pool: hex('d'), token: hex('4'), name: 'Delta Test', symbol: 'DTEST' };
const ALL = [...POOLS, UNLISTED];

const listed = (entry: typeof POOLS[number]) => ({ chainId: '125', poolAddress: entry.pool, tokenAddress: entry.token, creator: hex('e') });
const stats = (pool: string) => ({ poolAddress: pool, watermark: { integrity: 'verified' }, spotPriceWad: null, supplyValuationQuality: 'unavailable' });

type Call = { op: string; params: { query?: Record<string, unknown>; path?: Record<string, string>; body?: { poolAddresses: string[] } } };
const calls: Call[] = [];

/** Served reads as core/api answers them when no coin has traded recently: the trending list is empty. */
const operations = {
  async call(op: string, params: Call['params']) {
    calls.push({ op, params });
    if (op === 'IF_POOL_LIST') {
      const sort = params.query?.sort;
      if (sort !== 'new') return { quality: 'verified', data: { items: [] }, nextCursor: null };
      if (!params.query?.cursor) return { quality: 'verified', data: { items: POOLS.slice(0, 2).map(listed) }, nextCursor: 'page-2' };
      if (params.query.cursor === 'page-2') return { quality: 'verified', data: { items: POOLS.slice(2).map(listed) }, nextCursor: null };
      throw new HttpError(400, undefined, 'CURSOR_INVALID');
    }
    if (op === 'IF_STATS_BATCH') return { quality: 'verified', data: { items: (params.body?.poolAddresses ?? []).map(stats) } };
    if (op === 'IF_POOL_DETAIL') {
      const entry = ALL.find(item => item.pool === params.path?.poolAddress);
      if (!entry) throw new HttpError(404, { code: 'NOT_FOUND' } as never);
      return {
        quality: 'verified',
        data: { pool: listed(entry), token: { address: entry.token, name: entry.name, symbol: entry.symbol }, stats: stats(entry.pool) },
      };
    }
    if (op === 'IF_SEARCH') {
      const q = String(params.query?.q ?? '').toLowerCase();
      const items = ALL.filter(item => item.token === q || item.pool === q)
        .map(item => ({ kind: params.query?.type, poolAddress: item.pool, tokenAddress: item.token }));
      return { quality: 'verified', data: { items } };
    }
    throw new HttpError(404, { code: 'NOT_FOUND' } as never);
  },
};

vi.mock('@/core/market/operations', () => ({ useOperations: () => operations }));
vi.mock('@/core/clients/metadata', () => ({
  fetchTokenMetadataBatch: async (addresses: string[]) => Object.fromEntries(addresses.map(address => {
    const entry = ALL.find(item => item.token === address.toLowerCase());
    return [address.toLowerCase(), entry ? { token_address: entry.token, name: entry.name, symbol: entry.symbol, images: { logo: null } } : null];
  })),
}));
vi.mock('wagmi', async (load) => ({
  ...(await load<typeof import('wagmi')>()),
  useAccount: () => ({ address: undefined, isConnected: false, chainId: undefined }),
  usePublicClient: () => undefined,
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
  useWalletClient: () => ({ data: undefined }),
}));
vi.mock('@/hooks/tx/use-optimistic-receipt', () => ({
  useOptimisticReceipt: () => ({ receipt: undefined, isPending: false, state: 'idle', error: undefined, retry: vi.fn(), inspectReplacement: vi.fn() }),
}));
vi.mock('@/core/network/contracts', async (load) => {
  const read = () => ({ data: undefined, error: null, refetch: vi.fn(), isSuccess: false, isFetching: false, dataUpdatedAt: 0 });
  const write = () => ({ writeContractAsync: vi.fn(), error: null, reset: vi.fn(), isPending: false, data: undefined });
  return {
    ...(await load<typeof import('@/core/network/contracts')>()),
    useReadErc20Allowance: read,
    useReadErc20Balance: read,
    useReadErc20Decimals: read,
    useReadQuoterQuoteMultihop: read,
    useWriteRouterSwapTokenForToken: write,
    useWriteErc20Approve: write,
  };
});

const { default: SwapPanel } = await import('./swap-panel');

let mounted: { root: Root; container: HTMLDivElement } | null = null;

function render(): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(<SwapPanel />); });
  mounted = { root, container };
  return container;
}

async function until(check: () => boolean, timeoutMs = 4000) {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out; page reads: ${document.body.textContent}`);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
}

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const buttonsIn = (dialog: Element) => Array.from(dialog.querySelectorAll('button')).filter(button => button.getAttribute('aria-label') !== 'Close coin selector');
/** Name and symbol of each coin row, as the row's titled labels read. */
const coinsIn = (dialog: Element) => buttonsIn(dialog).map(button => Array.from(button.querySelectorAll('.flex-1 span[title]')).map(span => span.textContent).join(' '));

async function openPicker(container: HTMLElement) {
  await until(() => !container.textContent?.includes('Loading tokens...'));
  const select = Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Select coin')!;
  act(() => { select.click(); });
  const dialog = document.querySelector('dialog')!;
  expect(dialog).not.toBeNull();
  return dialog;
}

beforeEach(() => {
  calls.length = 0;
  document.documentElement.style.setProperty('--sl-space-2', '8px');
});
afterEach(() => {
  if (!mounted) return;
  const { root, container } = mounted;
  act(() => { root.unmount(); });
  container.remove();
  mounted = null;
});

describe('swap coin picker', () => {
  it('swapPickerListsEveryPool', async () => {
    const container = render();
    const dialog = await openPicker(container);
    await until(() => buttonsIn(dialog).length === POOLS.length);
    expect(coinsIn(dialog)).toEqual(POOLS.map(entry => `${entry.name} ${entry.symbol}`));
    expect(dialog.textContent).not.toContain('No coins to swap yet');
    // Every page of the full pool list is read, not the trending list alone.
    const pages = calls.filter(call => call.op === 'IF_POOL_LIST').map(call => call.params.query);
    expect(pages.map(query => query?.sort)).toEqual(['new', 'new']);
    expect(pages.map(query => query?.cursor ?? null)).toEqual([null, 'page-2']);

    const search = dialog.querySelector<HTMLInputElement>('#swap-coin-search')!;
    typeInto(search, 'charlie');
    expect(coinsIn(dialog)).toEqual(['Charlie Coin CHARLIE']);
  });

  it('swapPickerFindsPastedAddress', async () => {
    const container = render();
    const dialog = await openPicker(container);
    await until(() => buttonsIn(dialog).length === POOLS.length);
    const search = dialog.querySelector<HTMLInputElement>('#swap-coin-search')!;

    // A pasted token address of a coin outside the listed window resolves through the pool resolver.
    typeInto(search, `  ${UNLISTED.token.toUpperCase().replace('0X', '0x')} `);
    await until(() => buttonsIn(dialog).some(button => button.textContent?.includes(UNLISTED.name)));
    expect(dialog.textContent).not.toMatch(/No coins match/);
    expect(coinsIn(dialog)).toEqual([`${UNLISTED.name} ${UNLISTED.symbol}`]);

    // A pasted pool address resolves as well.
    typeInto(search, UNLISTED.pool);
    await until(() => buttonsIn(dialog).some(button => button.textContent?.includes(UNLISTED.name)));

    // Choosing it fills the pay side with that coin.
    act(() => { buttonsIn(dialog)[0].click(); });
    expect(document.querySelector('dialog')).toBeNull();
    expect(container.textContent).toContain(UNLISTED.symbol);

    // An address no pool or token answers to still reads as no match.
    const again = await openPicker(container);
    const box = again.querySelector<HTMLInputElement>('#swap-coin-search')!;
    typeInto(box, hex('9'));
    await until(() => /No coins match/.test(again.textContent ?? ''));
  });
});

describe('swap amount', () => {
  it('swapAmountBeforeCoinAsksForCoin', async () => {
    const container = render();
    await until(() => !container.textContent?.includes('Loading tokens...'));
    const input = container.querySelector<HTMLInputElement>('input[aria-label="You pay amount"]')!;
    typeInto(input, '5');
    expect(container.textContent).toContain('Choose a coin first');
    expect(container.textContent).not.toContain('Loading...');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(Array.from(container.querySelectorAll('[role="alert"]')).map(node => node.textContent)).toEqual([]);
  });
});
