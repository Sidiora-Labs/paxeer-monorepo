// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '@kindle/sdk';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const hex = (digit: string) => `0x${digit.repeat(40)}`;
const COIN = { pool: hex('a'), token: hex('1'), name: 'Launch Test', symbol: 'LTEST' };
const ACCOUNT = hex('7');

const listed = { chainId: '125', poolAddress: COIN.pool, tokenAddress: COIN.token, creator: hex('e') };
const operations = {
  async call(op: string, params: { body?: { poolAddresses: string[] } }) {
    if (op === 'IF_POOL_LIST') return { quality: 'verified', data: { items: [listed] }, nextCursor: null };
    if (op === 'IF_STATS_BATCH') return { quality: 'verified', data: { items: (params.body?.poolAddresses ?? []).map(poolAddress => ({ poolAddress, watermark: { integrity: 'verified' }, spotPriceWad: null, supplyValuationQuality: 'unavailable' })) } };
    throw new HttpError(404, { code: 'NOT_FOUND' } as never);
  },
};

/** The visitor's wallet: none (signed out) or a connected account holding one LTEST. */
const wallet: { address: string | undefined; isConnected: boolean; chainId: number | undefined } = { address: undefined, isConnected: false, chainId: undefined };
/** Balance reads by account; a signed-out read asks about the zero address, which holds nothing. */
const balanceOf = (account: string) => account.toLowerCase() === ACCOUNT ? 10n ** 18n : 0n;

vi.mock('@/core/market/operations', () => ({ useOperations: () => operations }));
/** The metadata service's names batch: LTEST has a name, any other token none. */
async function metadataFetch(input: RequestInfo | URL): Promise<Response> {
  const url = new URL(String(input instanceof Request ? input.url : input));
  if (url.pathname !== '/metadata/batch') return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
  const addresses = (url.searchParams.get('addresses') ?? '').split(',').filter(Boolean);
  return new Response(JSON.stringify(Object.fromEntries(addresses.map(address => [address, address === COIN.token ? { token_address: COIN.token, name: COIN.name, symbol: COIN.symbol, images: { logo: null } } : null]))), { status: 200, headers: { 'content-type': 'application/json' } });
}
vi.mock('wagmi', async (load) => ({
  ...(await load<typeof import('wagmi')>()),
  useAccount: () => wallet,
  usePublicClient: () => undefined,
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
  useWalletClient: () => ({ data: undefined }),
}));
vi.mock('@/hooks/tx/use-optimistic-receipt', () => ({
  useOptimisticReceipt: () => ({ receipt: undefined, isPending: false, state: 'idle', error: undefined, retry: vi.fn(), inspectReplacement: vi.fn() }),
}));
vi.mock('@/core/network/contracts', async (load) => {
  const answer = (data: unknown) => ({ data, error: null, refetch: vi.fn(), isSuccess: data !== undefined, isFetching: false, dataUpdatedAt: 0 });
  const write = () => ({ writeContractAsync: vi.fn(), error: null, reset: vi.fn(), isPending: false, data: undefined });
  const isCoin = (token: string) => token.toLowerCase() === COIN.token;
  return {
    ...(await load<typeof import('@/core/network/contracts')>()),
    useReadErc20Allowance: () => answer(0n),
    useReadErc20Balance: ({ token, account }: { token: string; account: string }) => answer(isCoin(token) ? balanceOf(account) : 0n),
    useReadErc20Decimals: ({ token }: { token: string }) => answer(isCoin(token) ? 18 : undefined),
    useReadQuoterQuoteMultihop: () => answer(undefined),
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

/** Types 5 in "You pay" and picks LTEST as the coin to pay with, as the reviewer did. */
async function payFiveLtest() {
  const container = render();
  await until(() => !container.textContent?.includes('Loading tokens...'));
  const input = container.querySelector<HTMLInputElement>('input[aria-label="You pay amount"]')!;
  typeInto(input, '5');
  const select = Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Select coin')!;
  act(() => { select.click(); });
  const dialog = document.querySelector('dialog')!;
  await until(() => Array.from(dialog.querySelectorAll('button')).some(button => button.textContent?.includes(COIN.name)));
  act(() => { Array.from(dialog.querySelectorAll('button')).find(button => button.textContent?.includes(COIN.name))!.click(); });
  await until(() => container.querySelector('input[aria-label="You pay amount"]')?.closest('.sl-field')?.textContent?.includes(COIN.symbol) === true);
  return { container, input, field: input.closest('.sl-field')! };
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(metadataFetch));
  document.documentElement.style.setProperty('--sl-space-2', '8px');
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(wallet, { address: undefined, isConnected: false, chainId: undefined });
  if (!mounted) return;
  const { root, container } = mounted;
  act(() => { root.unmount(); });
  container.remove();
  mounted = null;
});

describe('swap balance statements', () => {
  it('signedOutSwapMakesNoBalanceClaim', async () => {
    const { container, input, field } = await payFiveLtest();
    expect(container.textContent).not.toMatch(/Not enough/);
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(field.className.split(/\s+/)).not.toContain('border-danger');
    expect(container.querySelector('.text-danger')).toBeNull();
    expect(Array.from(container.querySelectorAll('[role="alert"]')).map(node => node.textContent)).toEqual([]);
    // No balance line and no Max control without an account.
    expect(container.textContent).not.toMatch(/Balance:|Use Max|Using Max/);
    // The action still asks the visitor to connect.
    const action = Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Connect wallet');
    expect(action).toBeDefined();
  });

  it('signedInSwapStillSaysNotEnough', async () => {
    Object.assign(wallet, { address: ACCOUNT, isConnected: true, chainId: 125 });
    const { container, input, field } = await payFiveLtest();
    expect(container.textContent).toContain('Not enough LTEST');
    expect(container.querySelector('.text-danger')?.textContent?.trim()).toBe('Not enough LTEST');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(field.className.split(/\s+/)).toContain('border-danger');
    expect(field.textContent).toContain('Balance: 1');
  });
});
