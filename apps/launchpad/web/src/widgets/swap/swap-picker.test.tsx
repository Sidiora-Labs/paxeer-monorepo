// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '@kindle/sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { shortAddress } from '@/utils/format';
import { SheetHandle } from '@/ui/primitives/sheet';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const hex = (digit: string) => `0x${digit.repeat(40)}`;
type Coin = { pool: string; token: string; name: string; symbol: string };
const POOLS: Coin[] = [
  { pool: hex('a'), token: hex('1'), name: 'Alpha Coin', symbol: 'ALPHA' },
  { pool: hex('b'), token: hex('2'), name: 'Bravo Coin', symbol: 'BRAVO' },
  { pool: hex('c'), token: hex('3'), name: 'Charlie Coin', symbol: 'CHARLIE' },
];
/** A pool the list does not carry (older than the listed window): only a pasted address finds it. */
const UNLISTED: Coin = { pool: hex('d'), token: hex('4'), name: 'Delta Test', symbol: 'DTEST' };

/** 2,000 served pools, newest first; the coin at index 1500 has a name and ticker no other coin carries. */
const MANY: Coin[] = Array.from({ length: 2000 }, (_, index) => ({
  pool: `0x${'a'}${index.toString(16).padStart(39, '0')}`,
  token: `0x${'b'}${index.toString(16).padStart(39, '0')}`,
  name: index === 1500 ? 'Zephyr Moon' : `Market Coin ${index}`,
  symbol: index === 1500 ? 'ZEPH' : `MC${index}`,
}));
const FAR = MANY[1500];

const listed = (entry: Coin) => ({ chainId: '125', poolAddress: entry.pool, tokenAddress: entry.token, creator: hex('e') });
const stats = (pool: string) => ({ poolAddress: pool, watermark: { integrity: 'verified' }, spotPriceWad: null, supplyValuationQuality: 'unavailable' });

type Call = { op: string; params: { query?: Record<string, unknown>; path?: Record<string, string>; body?: { poolAddresses: string[] } } };

/** The served side of the picker: what the pool list, statistics, search and names answer. */
const server = {
  pools: POOLS as Coin[],
  extra: [UNLISTED] as Coin[],
  namesStatus: 200,
  /** When set, pool list pages after the first wait for this promise. */
  holdMore: null as Promise<void> | null,
  /** Pool list pages after the first that fail before answering. */
  failMore: 0,
  calls: [] as Call[],
  fetches: [] as string[],
};
const known = () => [...server.pools, ...server.extra];
const requestCount = () => server.calls.length + server.fetches.length;
const listCalls = () => server.calls.filter(call => call.op === 'IF_POOL_LIST');

/** Served reads as core/api answers them; every call is counted. */
const operations = {
  async call(op: string, params: Call['params']) {
    server.calls.push({ op, params });
    if (op === 'IF_POOL_LIST') {
      if (params.query?.sort !== 'new') return { quality: 'verified', data: { items: [] }, nextCursor: null };
      const limit = Number(params.query?.limit ?? 100);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new HttpError(400, undefined, 'LIMIT_INVALID');
      const cursor = params.query?.cursor;
      const start = cursor === undefined ? 0 : Number(String(cursor).replace('offset-', ''));
      if (cursor !== undefined) {
        if (server.holdMore) await server.holdMore;
        if (server.failMore > 0) { server.failMore -= 1; throw new HttpError(503, undefined, 'UNAVAILABLE'); }
      }
      const end = start + limit;
      return { quality: 'verified', data: { items: server.pools.slice(start, end).map(listed) }, nextCursor: end < server.pools.length ? `offset-${end}` : null };
    }
    if (op === 'IF_STATS_BATCH') return { quality: 'verified', data: { items: (params.body?.poolAddresses ?? []).map(stats) } };
    if (op === 'IF_POOL_DETAIL') {
      const entry = known().find(item => item.pool === params.path?.poolAddress);
      if (!entry) throw new HttpError(404, { code: 'NOT_FOUND' } as never);
      return {
        quality: 'verified',
        data: { pool: listed(entry), token: { address: entry.token, name: entry.name, symbol: entry.symbol }, stats: stats(entry.pool) },
      };
    }
    if (op === 'IF_SEARCH') {
      const q = String(params.query?.q ?? '').toLowerCase();
      const limit = Number(params.query?.limit ?? 10);
      const items = known()
        .filter(item => /^0x[0-9a-f]{40}$/.test(q) ? item.token === q || item.pool === q : item.name.toLowerCase().includes(q) || item.symbol.toLowerCase().includes(q))
        .slice(0, limit)
        .map(item => ({ id: `125:${item.token}`, kind: params.query?.type, label: item.name, poolAddress: item.pool, tokenAddress: item.token, wallet: null, score: '1' }));
      return { quality: 'verified', data: { items }, nextCursor: null };
    }
    throw new HttpError(404, { code: 'NOT_FOUND' } as never);
  },
};

/** The metadata service: the names batch and the per-token route, both counted. */
async function metadataFetch(input: RequestInfo | URL): Promise<Response> {
  const url = new URL(String(input instanceof Request ? input.url : input));
  server.fetches.push(url.pathname);
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
  const row = (address: string) => {
    const entry = known().find(item => item.token === address);
    return entry ? { token_address: entry.token, pool_address: entry.pool, name: entry.name, symbol: entry.symbol, images: { logo: null } } : null;
  };
  if (url.pathname === '/metadata/batch') {
    if (server.namesStatus !== 200) return json({ error: 'not found' }, server.namesStatus);
    const addresses = (url.searchParams.get('addresses') ?? '').split(',').filter(Boolean);
    return json(Object.fromEntries(addresses.map(address => [address, row(address)])));
  }
  const single = /^\/metadata\/(0x[0-9a-f]{40})$/.exec(url.pathname);
  if (single) {
    const value = row(single[1]);
    return value ? json(value) : json({ error: 'not found' }, 404);
  }
  return json({ error: 'not found' }, 404);
}

vi.mock('@/core/market/operations', () => ({ useOperations: () => operations }));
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
    if (Date.now() > end) throw new Error(`Timed out; page reads: ${document.body.textContent?.slice(0, 2000)}`);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
}

/** Lets timers and pending reads run without expecting anything to change. */
async function settle(ms = 400) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
}

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const isRetry = (button: HTMLButtonElement) => /^(retry|try again)$/i.test(button.textContent?.trim() ?? '');
/** The coin rows of the picker (the close button and any retry button are not rows). */
const buttonsIn = (dialog: Element) => Array.from(dialog.querySelectorAll('button')).filter(button => button.getAttribute('aria-label') !== 'Close coin selector' && !isRetry(button) && !button.closest('[role="alert"]'));
/** Name and symbol of each coin row, as the row's titled labels read. */
const coinsIn = (dialog: Element) => buttonsIn(dialog).map(button => Array.from(button.querySelectorAll('.flex-1 span[title]')).map(span => span.textContent).join(' '));

function scrollToEnd(dialog: Element) {
  const list = dialog.querySelector<HTMLElement>('[data-coin-list]');
  expect(list, 'the picker has a scrollable coin list').not.toBeNull();
  act(() => { list!.dispatchEvent(new Event('scroll')); });
}

async function openPicker(container: HTMLElement, side: 'pay' | 'receive' = 'pay') {
  await until(() => !container.textContent?.includes('Loading tokens...'));
  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('[aria-label$=" amount"]')).map(input => input.closest('.sl-field')!.querySelector<HTMLButtonElement>('button:not([aria-label])')!);
  const select = buttons[side === 'pay' ? 0 : 1];
  act(() => { select.click(); });
  const dialog = document.querySelector('dialog')!;
  expect(dialog).not.toBeNull();
  return dialog;
}

beforeEach(() => {
  server.pools = POOLS;
  server.extra = [UNLISTED];
  server.namesStatus = 200;
  server.holdMore = null;
  server.failMore = 0;
  server.calls.length = 0;
  server.fetches.length = 0;
  vi.stubGlobal('fetch', vi.fn(metadataFetch));
  document.documentElement.style.setProperty('--sl-space-2', '8px');
});
afterEach(() => {
  vi.unstubAllGlobals();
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
    // Every pool of the first page is listed, in the order the list serves them.
    expect(coinsIn(dialog)).toEqual(POOLS.map(entry => `${entry.name} ${entry.symbol}`));
    expect(dialog.textContent).not.toContain('No coins to swap yet');
    // One page of the full pool list (newest first) is read, not the trending list.
    const pages = listCalls().map(call => call.params.query);
    expect(pages.map(query => query?.sort)).toEqual(['new']);
    expect(pages.map(query => query?.cursor ?? null)).toEqual([null]);
    expect(Number(pages[0]?.limit)).toBeLessThanOrEqual(100);
    // Its statistics and names in one request each.
    expect(server.calls.filter(call => call.op === 'IF_STATS_BATCH')).toHaveLength(1);
    expect(server.fetches).toEqual(['/metadata/batch']);

    const search = dialog.querySelector<HTMLInputElement>('#swap-coin-search')!;
    typeInto(search, 'charlie');
    expect(coinsIn(dialog)).toEqual(['Charlie Coin CHARLIE']);
  });

  it('pickerOpensWithOnePage', async () => {
    server.pools = MANY;
    const container = render();
    const dialog = await openPicker(container);
    await until(() => buttonsIn(dialog).length > 0);
    await settle();
    // 2,000 served pools: opening the picker reads one page with its statistics and names.
    expect(requestCount()).toBeLessThanOrEqual(3);
    expect(listCalls()).toHaveLength(1);
    expect(listCalls()[0].params.query).toMatchObject({ sort: 'new' });
    const limit = Number(listCalls()[0].params.query?.limit);
    expect(buttonsIn(dialog)).toHaveLength(limit);
    expect(coinsIn(dialog)[0]).toBe(`${MANY[0].name} ${MANY[0].symbol}`);
    expect(coinsIn(dialog)[limit - 1]).toBe(`${MANY[limit - 1].name} ${MANY[limit - 1].symbol}`);
  });

  it('pickerLoadsTheNextPageOnScroll', async () => {
    server.pools = MANY;
    const container = render();
    const dialog = await openPicker(container);
    await until(() => buttonsIn(dialog).length > 0);
    await settle();
    const first = listCalls()[0];
    const limit = Number(first.params.query?.limit);
    const before = requestCount();

    // Two scroll events while the next page loads ask for it once.
    scrollToEnd(dialog);
    scrollToEnd(dialog);
    await until(() => buttonsIn(dialog).length === 2 * limit);
    await settle();
    expect(requestCount() - before).toBeLessThanOrEqual(3);
    expect(listCalls()).toHaveLength(2);
    expect(listCalls()[1].params.query).toMatchObject({ sort: 'new', cursor: `offset-${limit}` });
    expect(coinsIn(dialog)[limit]).toBe(`${MANY[limit].name} ${MANY[limit].symbol}`);
    // Rows already held are not read again.
    const statsPools = server.calls.filter(call => call.op === 'IF_STATS_BATCH').flatMap(call => call.params.body?.poolAddresses ?? []);
    expect(new Set(statsPools).size).toBe(statsPools.length);
  });

  it('pickerSearchAsksTheServer', async () => {
    server.pools = MANY;
    const container = render();
    const dialog = await openPicker(container);
    await until(() => buttonsIn(dialog).length > 0);
    await settle();
    const search = dialog.querySelector<HTMLInputElement>('#swap-coin-search')!;

    // Typing is debounced: only the settled text is asked for.
    typeInto(search, 'z');
    typeInto(search, 'zep');
    typeInto(search, 'zephyr');
    await until(() => coinsIn(dialog).includes(`${FAR.name} ${FAR.symbol}`));
    const asked = () => server.calls.filter(call => call.op === 'IF_SEARCH').map(call => call.params.query?.q);
    expect(asked()).toEqual(['zephyr']);

    // By ticker as well.
    typeInto(search, 'ZEPH');
    await until(() => asked().length === 2 && coinsIn(dialog).includes(`${FAR.name} ${FAR.symbol}`));
    expect(asked()).toEqual(['zephyr', 'ZEPH']);
    // The search did not read the pool list page after page.
    expect(listCalls()).toHaveLength(1);

    // A text the server has no coin for reads as no match.
    typeInto(search, 'nothing like this');
    await until(() => /No coins match/.test(dialog.textContent ?? ''));
    expect(listCalls()).toHaveLength(1);
  });

  it('pickerFindsAPastedAddress', async () => {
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

  it('pickerKeepsTheChosenCoinWhileLoading', async () => {
    server.pools = MANY;
    const container = render();
    const dialog = await openPicker(container);
    await until(() => buttonsIn(dialog).length > 0);
    const limit = buttonsIn(dialog).length;

    // A coin found through the server search, not on the loaded page, is chosen to pay with.
    typeInto(dialog.querySelector<HTMLInputElement>('#swap-coin-search')!, 'zeph');
    await until(() => coinsIn(dialog).includes(`${FAR.name} ${FAR.symbol}`));
    act(() => { buttonsIn(dialog).find(button => button.textContent?.includes(FAR.name))!.click(); });
    expect(document.querySelector('dialog')).toBeNull();
    const paySide = () => container.querySelector('.sl-field')!.textContent ?? '';
    expect(paySide()).toContain(FAR.symbol);

    // The receive picker loads more rows: while the page is on its way and after it lands, the pay coin stays.
    let release!: () => void;
    server.holdMore = new Promise<void>(resolve => { release = resolve; });
    const receive = await openPicker(container, 'receive');
    expect(buttonsIn(receive)).toHaveLength(limit);
    scrollToEnd(receive);
    await until(() => /Loading more coins/.test(receive.textContent ?? ''));
    expect(paySide()).toContain(FAR.symbol);
    expect(buttonsIn(receive)).toHaveLength(limit);
    act(() => release());
    await until(() => buttonsIn(receive).length === 2 * limit);
    expect(paySide()).toContain(FAR.symbol);
    act(() => { buttonsIn(receive)[limit].click(); });
    expect(paySide()).toContain(FAR.symbol);
    expect(container.textContent).toContain(MANY[limit].symbol);
  });

  it('pickerRetriesOnlyTheFailedPage', async () => {
    server.pools = MANY;
    server.failMore = 1;
    const container = render();
    const dialog = await openPicker(container);
    await until(() => buttonsIn(dialog).length > 0);
    const limit = buttonsIn(dialog).length;
    scrollToEnd(dialog);
    await until(() => /More coins can't load right now/.test(dialog.textContent ?? ''));
    // The rows already held stay listed.
    expect(buttonsIn(dialog)).toHaveLength(limit);
    const retry = Array.from(dialog.querySelectorAll('button')).find(isRetry)!;
    expect(retry).toBeDefined();
    act(() => { retry.click(); });
    await until(() => buttonsIn(dialog).length === 2 * limit);
    // The retry asks for the failed page only; the first page is not read again.
    expect(listCalls().map(call => call.params.query?.cursor ?? null)).toEqual([null, `offset-${limit}`, `offset-${limit}`]);
  });

  it('pickerNamesBatchFailureDoesNotFanOut', async () => {
    server.pools = MANY;
    server.namesStatus = 404;
    const container = render();
    const dialog = await openPicker(container);
    await until(() => buttonsIn(dialog).length > 0);
    await settle();
    const limit = buttonsIn(dialog).length;
    // Rows show without names: the short form of the token address.
    expect(coinsIn(dialog)[0]).toBe(`${shortAddress(MANY[0].token)} ${shortAddress(MANY[0].token)}`);
    expect(requestCount()).toBeLessThanOrEqual(3);
    // No per-token reads.
    expect(server.fetches.filter(path => path !== '/metadata/batch')).toEqual([]);

    scrollToEnd(dialog);
    await until(() => buttonsIn(dialog).length === 2 * limit);
    await settle();
    // At most one names request per page, and still none per token.
    expect(server.fetches.length).toBeLessThanOrEqual(2);
    expect(server.fetches.filter(path => path !== '/metadata/batch')).toEqual([]);
  });

  it('swapPickerSheetHasTheSharedHandle', async () => {
    const container = render();
    const dialog = await openPicker(container);
    // On a phone the picker is a bottom sheet: it draws the one shared handle above its title, as
    // every phone sheet does, and hides it from md up where the picker is a centred dialog.
    const handle = dialog.querySelector<HTMLElement>('[data-sheet-handle]');
    expect(handle, 'the picker draws a sheet handle').not.toBeNull();
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<SheetHandle phoneOnly />);
    expect(handle!.outerHTML).toBe(host.innerHTML);
    expect(handle!.getAttribute('aria-hidden')).toBe('true');
    const title = dialog.querySelector('#swap-selector-title')!;
    expect(handle!.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(dialog.querySelectorAll('[data-sheet-handle]')).toHaveLength(1);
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
