import { createRequire } from 'node:module';
import React, { act } from 'react';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { custom, decodeFunctionData, formatUnits, type Address, type Hex } from 'viem';
import RouterAbi from '@/core/network/abis/Router.json';
import { CORE_DEPLOYMENT } from '@/core/network/deployment';
import {
  deploySwapChain,
  swapTestChain,
  type SwapChain,
} from './swap-chain.fixture';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (
    html: string,
    options: object,
  ) => { window: Window & typeof globalThis & { close(): void } };
};
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost:3050',
  pretendToBeVisual: true,
});
const installed: string[] = [];
const globals = globalThis as unknown as Record<string, unknown>;
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globals || key.startsWith('_')) continue;
  const value = (dom.window as unknown as Record<string, unknown>)[key];
  globals[key] =
    typeof value === 'function' && !/^[A-Z]/.test(key)
      ? value.bind(dom.window)
      : value;
  installed.push(key);
}
globals.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import(
  '@tanstack/react-query'
);
const { createConfig, WagmiProvider } = await import('wagmi');
const { reconnect, disconnect } = await import('wagmi/actions');
const { injected } = await import('wagmi/connectors');
const { default: SwapPanel, useSwapQuoteExecution } = await import('./swap-panel');
let chain: SwapChain;

beforeAll(async () => {
  chain = await deploySwapChain();
}, 180000);
afterAll(async () => {
  expect(chain?.provider.errors).toEqual([]);
  await act(async () => {
    await chain?.provider.disconnect();
    await new Promise<void>((resolve) => setImmediate(resolve));
  });
  dom.window.close();
  for (const key of installed) delete globals[key];
  delete globals.IS_REACT_ACT_ENVIRONMENT;
});

async function until(check: () => boolean) {
  const deadline = Date.now() + 10000;
  while (!check() && Date.now() < deadline) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
  expect(check()).toBe(true);
}

async function mountWallet(chain: SwapChain) {
  const config = createConfig({
    chains: [swapTestChain],
    connectors: [
      injected({
        shimDisconnect: false,
        target: { id: 'swap-evm', name: 'Swap EVM', provider: chain.provider },
      }),
    ],
    transports: { 125: custom(chain.provider, { retryCount: 0 }) },
    multiInjectedProviderDiscovery: false,
    storage: null,
    batch: { multicall: false },
  });
  const query = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  async function show(child: React.ReactNode) {
    await act(async () =>
      root.render(
        React.createElement(
          WagmiProvider,
          { config, reconnectOnMount: false },
          React.createElement(QueryClientProvider, { client: query }, child),
        ),
      ),
    );
  }
  async function close() {
    await act(async () => root.unmount());
    query.clear();
    await disconnect(config);
    container.remove();
  }
  try {
    await act(async () => {
      const connected = await reconnect(config, {
        connectors: [config.connectors[0]],
      });
      expect(connected).toHaveLength(1);
    });
    return {
      container,
      query,
      show,
      disconnect: () =>
        act(async () => {
          await disconnect(config);
        }),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

async function mountTrade(amountIn: bigint) {
  const wallet = await mountWallet(chain);
  let input = {
    tokenIn: chain.tokens[0],
    tokenOut: chain.tokens[1],
    amountIn,
    enabled: true,
    slippageBps: 100,
  };
  let current: ReturnType<typeof useSwapQuoteExecution>;
  function Trade() {
    current = useSwapQuoteExecution(input);
    return React.createElement(
      React.Fragment,
      null,
      React.createElement(
        'button',
        { disabled: !current.quote, onClick: current.requestSwap },
        'Swap',
      ),
    );
  }
  async function render(patch: Partial<typeof input> = {}) {
    input = { ...input, ...patch };
    await wallet.show(React.createElement(Trade));
  }
  try {
    await render();
    await until(() => !!current?.quote);
    return {
      get current() {
        return current;
      },
      ...wallet,
      render,
    };
  } catch (error) {
    await wallet.close();
    throw error;
  }
}

async function expectNoTransaction(nonce: number) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
  expect(
    await chain.client.getTransactionCount({
      address: chain.account,
      blockTag: 'pending',
    }),
  ).toBe(nonce);
}

async function assertSwap(
  hash: Hex,
  tokenIn: Address,
  tokenOut: Address,
  amountIn: bigint,
  minAmountOut: bigint,
) {
  const receipt = await chain.client.waitForTransactionReceipt({ hash });
  const transaction = await chain.client.getTransaction({ hash });
  const block = await chain.client.getBlock({ blockNumber: receipt.blockNumber });
  expect(block.number).toBe(receipt.blockNumber);
  expect(block.hash).toBe(receipt.blockHash);
  expect(block.timestamp).toBeGreaterThan(0n);
  expect(block.transactions[receipt.transactionIndex]).toBe(hash);
  expect(
    receipt.status,
    `Swap ${hash}: used ${receipt.gasUsed} of ${transaction.gas} gas`,
  ).toBe('success');
  expect(transaction.to?.toLowerCase()).toBe(
    CORE_DEPLOYMENT.router.toLowerCase(),
  );
  const decoded = decodeFunctionData({
    abi: RouterAbi,
    data: transaction.input,
  });
  expect(decoded.functionName).toBe('swapTokenForToken');
  expect(decoded.args?.slice(0, 4)).toEqual([
    tokenIn,
    tokenOut,
    amountIn,
    minAmountOut,
  ]);
}

async function swapQuoteAmountEditsInvalidateDuringDebounce() {
  const trade = await mountTrade(1000000n);
  try {
    const previous = trade.current.quote!;
    expect(previous.identity).toEqual({
      chainId: 125,
      tokenIn: chain.tokens[0],
      tokenOut: chain.tokens[1],
      amountIn: 1000000n,
    });
    expect(previous.amountOut).toBe(
      (await chain.quote(chain.tokens[0], chain.tokens[1], 1000000n)).amountOut,
    );
    const nonce = await chain.client.getTransactionCount({
      address: chain.account,
      blockTag: 'pending',
    });
    const oldRequest = trade.current.requestSwap;
    await trade.render({ amountIn: 10000000n });
    expect(trade.current.quote).toBeNull();
    expect(trade.current.minAmountOut).toBe(0n);
    expect(trade.container.querySelector('button')?.disabled).toBe(true);
    await act(async () => oldRequest());
    await expectNoTransaction(nonce);
    await until(() => trade.current.quote?.identity.amountIn === 10000000n);
    const quoted = trade.current.quote!;
    expect(quoted.amountOut).toBe(
      (await chain.quote(chain.tokens[0], chain.tokens[1], 10000000n))
        .amountOut,
    );
    const minimum = (quoted.amountOut * 9900n) / 10000n;
    expect(trade.current.minAmountOut).toBe(minimum);
    const beforeIn = await chain.balance(chain.tokens[0]);
    const beforeOut = await chain.balance(chain.tokens[1]);
    await act(async () => trade.container.querySelector('button')!.click());
    await until(() => !!trade.current.txHash);
    await assertSwap(
      trade.current.txHash!,
      chain.tokens[0],
      chain.tokens[1],
      10000000n,
      minimum,
    );
    expect(beforeIn - (await chain.balance(chain.tokens[0]))).toBe(10000000n);
    await until(() => trade.current.swapRecovery.receipt?.status === 'success');
    expect(
      (await chain.balance(chain.tokens[1])) - beforeOut,
    ).toBeGreaterThanOrEqual(minimum);
  } finally {
    await trade.close();
  }
}

async function swapHighImpactConfirmationBindsExactQuote() {
  const amount = (await chain.balance(chain.tokens[0])) / 2n;
  const trade = await mountTrade(amount);
  try {
    expect(trade.current.quote!.combinedPriceImpactBps).toBeGreaterThan(500);
    const nonce = await chain.client.getTransactionCount({
      address: chain.account,
      blockTag: 'pending',
    });
    const oldConfirm = trade.current.requestSwap;
    await trade.render({ amountIn: amount / 2n });
    expect(trade.current.quote).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => oldConfirm());
    await expectNoTransaction(nonce);
    await until(() => trade.current.quote?.identity.amountIn === amount / 2n);
    await act(async () => oldConfirm());
    await expectNoTransaction(nonce);
    const oldSlippageConfirm = trade.current.requestSwap;
    await trade.render({ slippageBps: 300 });
    await act(async () => oldSlippageConfirm());
    await expectNoTransaction(nonce);
    const approved = { quote: trade.current.quote!, minAmountOut: trade.current.minAmountOut };
    expect(approved.quote.combinedPriceImpactBps).toBeGreaterThan(500);
    expect(approved.minAmountOut).toBe(
      (approved.quote.amountOut * 9700n) / 10000n,
    );
    const beforeOut = await chain.balance(chain.tokens[1]);
    await act(async () => trade.current.requestSwap());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await until(() => !!trade.current.txHash);
    await assertSwap(
      trade.current.txHash!,
      chain.tokens[0],
      chain.tokens[1],
      amount / 2n,
      approved.minAmountOut,
    );
    await until(() => trade.current.swapRecovery.receipt?.status === 'success');
    expect(
      (await chain.balance(chain.tokens[1])) - beforeOut,
    ).toBeGreaterThanOrEqual(approved.minAmountOut);
  } finally {
    await trade.close();
  }
}

async function swapConfirmationRejectsPairRefetchAndWalletChanges() {
  const amount = (await chain.balance(chain.tokens[0])) / 2n;
  const trade = await mountTrade(amount);
  try {
    expect(trade.current.quote!.combinedPriceImpactBps).toBeGreaterThan(500);
    const nonce = await chain.client.getTransactionCount({
      address: chain.account,
      blockTag: 'pending',
    });
    const oldPairConfirm = trade.current.requestSwap;
    await trade.render({ tokenOut: chain.tokens[2] });
    await until(
      () => trade.current.quote?.identity.tokenOut === chain.tokens[2],
    );
    await act(async () => oldPairConfirm());
    await expectNoTransaction(nonce);
    expect(trade.current.quote!.amountOut).toBe(
      (await chain.quote(chain.tokens[0], chain.tokens[2], amount)).amountOut,
    );
    const oldRefetchConfirm = trade.current.requestSwap;
    const pending = chain.holdCalls();
    try {
      let refetch: Promise<void> | undefined;
      await act(async () => {
        refetch = trade.query.invalidateQueries();
        await pending.started;
      });
      await until(() => trade.current.quote === null);
      await act(async () => {
        pending.release();
        await refetch;
      });
    } finally {
      pending.release();
    }
    await until(() => !!trade.current.quote);
    await act(async () => oldRefetchConfirm());
    await expectNoTransaction(nonce);
    const disconnectedConfirm = trade.current.requestSwap;
    await trade.disconnect();
    expect(trade.current.quote).toBeNull();
    await act(async () => disconnectedConfirm());
    await expectNoTransaction(nonce);
  } finally {
    await trade.close();
  }
}

test(swapExpiredQuoteRequiresRefresh, { timeout: 30000 }, swapExpiredQuoteRequiresRefresh);
test(swapHighSlippageInvalidatesOldMinimum, { timeout: 30000 }, swapHighSlippageInvalidatesOldMinimum);

test(
  swapQuoteAmountEditsInvalidateDuringDebounce,
  { timeout: 30000 },
  swapQuoteAmountEditsInvalidateDuringDebounce,
);
test(
  swapHighImpactConfirmationBindsExactQuote,
  { timeout: 30000 },
  swapHighImpactConfirmationBindsExactQuote,
);
test(
  swapConfirmationRejectsPairRefetchAndWalletChanges,
  { timeout: 30000 },
  swapConfirmationRejectsPairRefetchAndWalletChanges,
);

async function swapExpiredQuoteRequiresRefresh() {
  const trade = await mountTrade(1000000n);
  try {
    const quoted = trade.current.quote!;
    const nonce = await chain.client.getTransactionCount({ address: chain.account, blockTag: 'pending' });
    const oldRequest = trade.current.requestSwap;
    const reads = trade.query.getQueryCache().getAll().filter(query => query.queryKey[0] === 'readContract' && query.state.data !== undefined);
    expect(reads.length).toBeGreaterThan(0);
    await act(async () => {
      for (const query of reads) query.setData(query.state.data, { updatedAt: Date.now() - 30001, manual: true });
    });
    await until(() => trade.current.quote === null);
    expect(trade.current.quoteLoading).toBe(false);
    expect(trade.current.quoteError).toContain('expired');
    await act(async () => oldRequest());
    await expectNoTransaction(nonce);
    await act(async () => trade.current.refreshQuote());
    await until(() => !!trade.current.quote);
    expect(trade.current.quoteError).toBeNull();
    expect(trade.current.quote!.amountOut).toBe(quoted.amountOut);
  } finally {
    await trade.close();
  }
}

async function swapHighSlippageInvalidatesOldMinimum() {
  const trade = await mountTrade(1000000n);
  try {
    await trade.render({ slippageBps: 600 });
    const minimum = trade.current.quote!.amountOut * 9400n / 10000n;
    expect(trade.current.minAmountOut).toBe(minimum);
    const previous = trade.current.requestSwap;
    const nonce = await chain.client.getTransactionCount({address:chain.account, blockTag:'pending'});
    await trade.render({slippageBps: 100});
    await act(async () => previous());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await expectNoTransaction(nonce);
  } finally { await trade.close(); }
}

test('remounting Swap before the receipt cannot send a second payment', { timeout: 30000 }, async () => {
  const replay = await deploySwapChain();
  const wallet = await mountWallet(replay);
  const source = await import('./swap-token-source');
  const tokens = replay.tokens.slice(0, 2).map((tokenAddress, i) =>
    source.swapTokenInfo(replay.pools[i], tokenAddress, null, null, {
      name: `Coin ${i}`, symbol: `T${i}`,
    }),
  );
  const list = vi.spyOn(source, 'useSwapTokenList').mockReturnValue({
    tokens, loading: false, loadingMore: false, hasMore: false, error: null,
    loadMore: vi.fn(), retry: vi.fn(),
  });
  // Only the recorded RPC can deliver the receipt, without a market stream.
  vi.stubGlobal('WebSocket', undefined);
  document.documentElement.style.setProperty('--sl-space-2', '8px');
  const mine = replay.pauseMining();
  const key = `incipio:swap:1:125:${replay.account.toLowerCase()}`;
  const requests = (method: string) =>
    replay.provider.requests.filter(request => request.method === method);
  const { container } = wallet;
  const button = () => container.querySelector<HTMLButtonElement>('[data-swap-action]')!;
  const pay = () => container.querySelector<HTMLInputElement>('[aria-label="You pay amount"]')!;

  async function enterAmount(amount: string) {
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(pay(), amount);
      pay().dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    await until(() => !!container.querySelector<HTMLInputElement>('[aria-label="You receive amount"]')?.value);
  }

  async function openPanel() {
    await wallet.show(React.createElement(SwapPanel));
    const chips = container.querySelectorAll<HTMLButtonElement>('[data-coin-chip]');
    for (const chip of chips) {
      await act(async () => chip.click());
      await act(async () => document.querySelector<HTMLButtonElement>('[data-coin-row]')!.click());
    }
    await enterAmount('10');
  }

  try {
    expect(localStorage.getItem(key)).toBeNull();
    await openPanel();
    await until(() => !button().disabled);
    await act(async () => button().click());
    await until(() => requests('eth_getTransactionReceipt').length > 0);
    expect(requests('eth_sendTransaction')).toHaveLength(1);
    expect(localStorage.getItem(key)).toBeNull();

    await wallet.show(null);
    await openPanel();
    await act(async () => button().click());
    expect(requests('eth_sendTransaction')).toHaveLength(1);
    expect(button().disabled).toBe(true);
    expect(button().textContent).toBe('Confirming...');

    mine();
    await until(() => container.textContent!.includes('Swapped!'));
    expect(pay().value).toBe('');
    // Let the cleared amount reach the debounced quote before entering the next one.
    await until(() => !!wallet.query.getQueryCache().find({
      queryKey: ['readContract', { functionName: 'quoteMultihop', args: [replay.tokens[0], replay.tokens[1], 0n] }],
      exact: false,
    }));
    const next = (await replay.balance(replay.tokens[0])) / 2n;
    await enterAmount(formatUnits(next, 6));
    await until(() => !button().disabled);
    expect(button().textContent).toBe('Swap');
    expect(requests('eth_sendTransaction')).toHaveLength(1);
    expect(requests('eth_sendRawTransaction')).toHaveLength(1);
    expect(replay.provider.errors).toEqual([]);
  } finally {
    await wallet.close();
    await replay.provider.disconnect();
    list.mockRestore();
    document.documentElement.style.removeProperty('--sl-space-2');
    vi.unstubAllGlobals();
  }
});
