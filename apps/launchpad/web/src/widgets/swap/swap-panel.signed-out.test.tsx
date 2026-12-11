// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import type { TokenInfo } from './swap-token-source';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const hex = (digit: string) => `0x${digit.repeat(40)}`;
const COINS: TokenInfo[] = [
  { poolAddress: hex('a'), tokenAddress: hex('1'), name: 'Alpha Coin', symbol: 'ALPHA', logo: null, price: null, marketCap: null },
  { poolAddress: hex('b'), tokenAddress: hex('2'), name: 'Bravo Coin', symbol: 'BRAVO', logo: null, price: null, marketCap: null },
];
const ONE = 10n ** 18n;

/** The quoter as the chain answers it: every read is counted; amounts listed in `failing` revert. */
const quoter = {
  reads: [] as { tokenIn: string; tokenOut: string; amountIn: bigint }[],
  failing: new Set<bigint>(),
};
/** Two BRAVO for each ALPHA, routed through both listed pools. */
const answer = (amountIn: bigint) => [amountIn * 2n, 1_500_000n, 2_000n, 3_000n, 40n, 60n, 100n, COINS[0].poolAddress, COINS[1].poolAddress] as const;

const writes = { swap: vi.fn(), approve: vi.fn() };

vi.mock('./swap-token-source', async (load) => ({
  ...(await load<typeof import('./swap-token-source')>()),
  useSwapTokenList: () => ({ tokens: COINS, loading: false, hasMore: false, loadingMore: false, error: null, retry: vi.fn(), loadMore: vi.fn() }),
  useSwapTokenSearch: () => ({ tokens: [], status: 'idle', retry: vi.fn() }),
}));
vi.mock('@/core/market/operations', () => ({ useOperations: () => ({ call: vi.fn() }) }));
// Signed out: no account, no wallet client. The market chain client is one stable object.
const marketClient = {};
vi.mock('wagmi', async (load) => ({
  ...(await load<typeof import('wagmi')>()),
  useAccount: () => ({ address: undefined, isConnected: false, chainId: undefined }),
  usePublicClient: () => marketClient,
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
  useWalletClient: () => ({ data: undefined }),
}));
vi.mock('../trade/home-chain', async (load) => ({
  ...(await load<typeof import('../trade/home-chain')>()),
  homeChainOfPool: async () => ({ registryNumber: 0, chainId: 125, rpcUrl: 'http://chain.invalid', walletNetwork: null }),
}));
vi.mock('@/hooks/tx/use-optimistic-receipt', () => ({
  useOptimisticReceipt: () => ({ receipt: undefined, isPending: false, state: 'idle', error: undefined, retry: vi.fn(), inspectReplacement: vi.fn() }),
}));
vi.mock('@/core/network/contracts', async (load) => {
  const read = (data: unknown) => ({ data, error: null, refetch: vi.fn(), isSuccess: data !== undefined, isFetching: false, dataUpdatedAt: 0 });
  return {
    ...(await load<typeof import('@/core/network/contracts')>()),
    useReadErc20Allowance: () => read(0n),
    useReadErc20Balance: () => read(0n),
    useReadErc20Decimals: () => read(18),
    // The quote read behaves as a query: one request per enabled key, no retries in the test client.
    useReadQuoterQuoteMultihop: (args: { tokenIn: string; tokenOut: string; amountIn: bigint }, enabled = true) => useQuery({
      queryKey: ['quoteMultihop', args.tokenIn, args.tokenOut, args.amountIn.toString()],
      enabled,
      queryFn: async () => {
        quoter.reads.push({ ...args });
        if (quoter.failing.has(args.amountIn)) throw new Error('execution reverted: QUOTE_FAILED');
        return answer(args.amountIn);
      },
    }),
    useWriteRouterSwapTokenForToken: () => ({ writeContractAsync: writes.swap, error: null, reset: vi.fn(), isPending: false, data: undefined }),
    useWriteErc20Approve: () => ({ writeContractAsync: writes.approve, error: null, reset: vi.fn(), isPending: false, data: undefined }),
  };
});

const { default: SwapPanel } = await import('./swap-panel');
const { closeAuthModal, useAuthModal } = await import('@/shell/auth-modal-store');

let authOpen = false;
function AuthProbe() {
  authOpen = useAuthModal().open;
  return null;
}

let mounted: { root: Root; container: HTMLDivElement } | null = null;
function render(): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  act(() => { root.render(<QueryClientProvider client={client}><SwapPanel /><AuthProbe /></QueryClientProvider>); });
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
async function settle(ms = 600) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
}

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const payInput = (container: HTMLElement) => container.querySelector<HTMLInputElement>('input[aria-label="You pay amount"]')!;
const receiveInput = (container: HTMLElement) => container.querySelector<HTMLInputElement>('input[aria-label="You receive amount"]')!;
const mainAction = (container: HTMLElement) => container.querySelector<HTMLButtonElement>('[data-swap-action]')!;
const details = (container: HTMLElement) => Array.from(container.querySelectorAll('[data-swap-details] [data-swap-detail]')).map(line => line.textContent ?? '');

/** Picks ALPHA to pay with and BRAVO to receive, as the tester did. */
function chooseCoins(container: HTMLElement) {
  for (const [index, coin] of [[0, 'Alpha Coin'], [1, 'Bravo Coin']] as const) {
    act(() => { container.querySelectorAll<HTMLButtonElement>('[data-coin-chip]')[index].click(); });
    const dialog = document.querySelector('dialog')!;
    act(() => { Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-coin-row]')).find(row => row.textContent?.includes(coin))!.click(); });
  }
  expect(container.textContent).toContain('ALPHA');
  expect(container.textContent).toContain('BRAVO');
}

beforeEach(() => {
  quoter.reads.length = 0;
  quoter.failing.clear();
  writes.swap.mockClear();
  writes.approve.mockClear();
  closeAuthModal();
  document.documentElement.style.setProperty('--sl-space-2', '8px');
});
afterEach(() => {
  closeAuthModal();
  if (!mounted) return;
  const { root, container } = mounted;
  act(() => { root.unmount(); });
  container.remove();
  mounted = null;
});

describe('swap signed out', () => {
  it('swapEstimatesWithoutAWallet', { timeout: 20000 }, async () => {
    const container = render();
    chooseCoins(container);
    typeInto(payInput(container), '5');
    await until(() => receiveInput(container).value !== '');

    // The estimate, the rate and the fee lines show without a wallet.
    expect(receiveInput(container).value).toBe('10');
    expect(quoter.reads).toEqual([{ tokenIn: COINS[0].tokenAddress, tokenOut: COINS[1].tokenAddress, amountIn: 5n * ONE }]);
    const lines = details(container);
    expect(lines).toContain('Rate1 ALPHA = 2.0000 BRAVO');
    expect(lines.some(line => line.startsWith('Total fees'))).toBe(true);
    expect(lines.some(line => line.startsWith('Price impact') && line.includes('1.00%'))).toBe(true);
    expect(container.textContent).not.toContain('Connect a wallet to see a price');

    // The main action stays the accent "Connect wallet"; pressing it asks for a sign-in and submits nothing.
    const action = mainAction(container);
    expect(action.textContent).toBe('Connect wallet');
    expect(action.className.split(/\s+/)).toEqual(expect.arrayContaining(['bg-accent', 'text-on-accent']));
    expect(authOpen).toBe(false);
    await act(async () => { action.click(); });
    expect(authOpen).toBe(true);
    await settle(100);
    expect(writes.swap).not.toHaveBeenCalled();
    expect(writes.approve).not.toHaveBeenCalled();
    expect(mainAction(container).textContent).toBe('Connect wallet');
  });

  it('swapSignedOutMakesOneQuotePerAmount', { timeout: 20000 }, async () => {
    const container = render();
    chooseCoins(container);
    const input = payInput(container);

    // Typing 1, 12, 125 in quick succession asks for the settled amount once.
    typeInto(input, '1');
    typeInto(input, '12');
    typeInto(input, '125');
    await until(() => receiveInput(container).value !== '');
    await settle();
    expect(quoter.reads.map(read => read.amountIn)).toEqual([125n * ONE]);
    expect(receiveInput(container).value).toBe('250');

    // A second settled amount is one more request, no more.
    typeInto(input, '3');
    typeInto(input, '30');
    await until(() => receiveInput(container).value === '60');
    await settle();
    expect(quoter.reads.map(read => read.amountIn)).toEqual([125n * ONE, 30n * ONE]);

    // A failed quote: one request, the panel's can't-price state, and no 0.00 standing in for a price.
    quoter.failing.add(7n * ONE);
    typeInto(input, '7');
    await until(() => quoter.reads.length === 3 && !container.textContent?.includes('Getting price'));
    await settle();
    expect(quoter.reads.map(read => read.amountIn)).toEqual([125n * ONE, 30n * ONE, 7n * ONE]);
    const receive = receiveInput(container);
    expect(receive.value).toBe('');
    expect(receive.placeholder).not.toBe('0.00');
    expect(container.textContent).not.toMatch(/0\.00 BRAVO/);
    expect(details(container).some(line => line.startsWith('Rate'))).toBe(false);
    const retry = Array.from(container.querySelectorAll('button')).find(button => /^(retry|try again)$/i.test(button.textContent?.trim() ?? ''));
    expect(retry, 'the quote failure offers a retry').toBeDefined();
    expect(mainAction(container).textContent).toBe('Connect wallet');
  });
});
