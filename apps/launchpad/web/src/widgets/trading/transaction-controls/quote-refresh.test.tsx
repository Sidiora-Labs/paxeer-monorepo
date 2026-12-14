// @vitest-environment jsdom
import { onOrderReview } from '@/core/wallet-sdk/embedded_sdk/embedded/order-review';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { maxUint256, zeroAddress, zeroHash } from 'viem';
import { useTradePanel } from '../use-trade-panel';
import { ChainTradeProvider, productionTradeDeployment, TradeExecutionProvider } from './providers';
import { TradeJourney } from './runtime';
import { maxAge, priceUnavailable, renewAfter } from './quote-refresh';
import type { QuoteEnvelope, TradeContext } from './domain';

const sender = '0x1111111111111111111111111111111111111111';
const pool = '0x2222222222222222222222222222222222222222';
const deployment = productionTradeDeployment;
const context: TradeContext = {
  sender, recipient: sender, pool, router: deployment.router, token: deployment.usdl,
  chainId: 125, manifestRevision: deployment.revision, inputRaw: 1000000n,
  isBuy: true, opticalRevision: 'none', opticalData: '0x',
};
function price(order: TradeContext): QuoteEnvelope {
  return { context: order, quoteId: String(Date.now()), blockHeight: 42n, quotedAt: Date.now(),
    expiresAt: Date.now() + 30000, outputRaw: 2000n, feeComponents: [1n], impactBps: 5 };
}
const home = vi.fn(async () => 0n);
const client = {
  scope: () => client,
  readContract: ({ functionName }: { functionName: string }) => functionName === 'homeChainOf' ? home() : Promise.resolve(maxUint256),
  getBlockNumber: async () => 42n,
};
const wallet = { account: { address: sender }, chain: { id: 125 }, request: vi.fn() };
const sessions = {};
vi.mock('wagmi', async original => ({
  ...await original<typeof import('wagmi')>(),
  useAccount: () => ({ address: sender, isConnected: true, chainId: 125 }),
  useWalletClient: () => ({ data: wallet }), usePublicClient: () => client, useSwitchChain: () => ({}),
}));
vi.mock('@/core/wallet-sdk/runtime', () => ({ useWalletRuntime: () => ({ sessions, session: { sessionEpoch: 1 } }) }));
vi.mock('@/widgets/pnl/use-card-minter', () => ({ useCardMinter: () => ({}) }));
vi.mock('@/core/rpc', () => ({ getPaxeerRpcUrl: () => '/rpc' }));

let hidden = false;
let journey: TradeJourney;
const read = vi.fn(async (order: TradeContext, _signal?: AbortSignal) => price(order));
const hang = () => new Promise<QuoteEnvelope>(() => {});
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  read.mockReset().mockImplementation(async order => price(order));
  journey = new TradeJourney({
    readQuote: read, deployment, walletClient: wallet, swapData: () => '0x',
    checkOrder: async () => ({ blockNumber: 42n, actionGas: 100000n }),
  } as unknown as ChainTradeProvider, sender, localStorage);
});
afterEach(() => {
  journey.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  vi.useRealTimers();
});

it('keeps the exact executable quote during renewal and abandons the renewal on press', async () => {
  journey.setContext(context);
  await advance(1);
  const quote = journey.state.quote!;
  const signal = new AbortController().signal;
  const order = await journey.prepareOrder(quote, 100, maxUint256, signal);
  read.mockImplementationOnce(hang);
  await advance(renewAfter);
  expect(read).toHaveBeenCalledTimes(2);
  expect(journey.state.quote).toBe(quote);
  expect(journey.state.quoteStatus).toBe('executable');
  wallet.request.mockRejectedValueOnce(new Error('User rejected'));
  await expect(order.submit({ account: sender, signal, chainId: 125, sessionEpoch: 1 })).rejects.toThrow('User rejected');
  expect(wallet.request).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[1][1]?.aborted).toBe(true);
  await advance(5);
  expect(journey.state.quote!.quotedAt).toBeGreaterThan(quote.quotedAt);
});

it('keeps the reviewed price across the freshness threshold until the retry succeeds', async () => {
  journey.setContext(context);
  await advance(1);
  const original = journey.state.quote!;
  read.mockImplementationOnce(hang).mockImplementationOnce(hang);
  await advance(maxAge);
  expect(journey.state.quote).toBe(original);
  expect(journey.state.quoteStatus).toBe('executable');
  await advance(750);
  expect(journey.state.quote!.quotedAt).toBeGreaterThan(original.quotedAt);
  expect(read).toHaveBeenCalledTimes(4);
});

it('explains a failed renewal while retries continue', async () => {
  journey.setContext(context);
  await advance(1);
  read.mockImplementation(hang);
  await advance(renewAfter + 5250);
  expect(journey.state.quote).toBeUndefined();
  expect(journey.state).toMatchObject({ quoteStatus: 'unavailable', quoteError: priceUnavailable });
});

it('starts a visible refresh immediately and retains a still valid older price', async () => {
  journey.setContext(context);
  await advance(1);
  const original = journey.state.quote!;
  hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  await advance(maxAge + 1);
  hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  expect(read).toHaveBeenCalledTimes(2);
  expect(journey.state.quote).toBe(original);
  await advance(1);
  expect(journey.state.quote!.quotedAt).toBeGreaterThan(original.quotedAt);
});

it('times out a non-cooperative first read and recovers on the first retry', async () => {
  read.mockImplementationOnce(hang);
  journey.setContext(context);
  await advance(1749);
  expect(read.mock.calls[0][1]?.aborted).toBe(true);
  expect(read).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(journey.state.quoteStatus).toBe('executable');
});

it('ends the spinner by 5250 ms and keeps the message until a slow retry succeeds', async () => {
  read.mockImplementationOnce(hang).mockImplementationOnce(hang).mockImplementationOnce(hang);
  journey.setContext(context);
  await advance(5251);
  expect(read).toHaveBeenCalledTimes(3);
  expect(journey.state).toMatchObject({ quoteStatus: 'unavailable', quoteError: priceUnavailable });
  await advance(1498);
  expect(journey.state.quoteError).toBe(priceUnavailable);
  await advance(1);
  expect(journey.state.quote).toBeDefined();
  expect(journey.state.quoteError).toBeUndefined();
});

it('does no work while hidden and starts over immediately on visibility', async () => {
  read.mockImplementationOnce(hang);
  journey.setContext(context);
  await advance(1);
  hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  expect(read.mock.calls[0][1]?.aborted).toBe(true);
  await advance(90000);
  expect(read).toHaveBeenCalledTimes(1);
  hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  await advance(1);
  expect(read).toHaveBeenCalledTimes(2);
  expect(journey.state.quoteStatus).toBe('executable');
});

it('Refresh reads one quote without resetting home, pool, balances or journey', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const explorer = vi.fn();
  vi.stubGlobal('fetch', explorer);
  const inspect = vi.spyOn(ChainTradeProvider.prototype, 'inspectPool').mockResolvedValue({
    token: pool, decimals: 18, usdlDecimals: 6, opticalRevision: 'none',
    actionGas: 0n, nextGas: 0n, blockNumber: 42n, poolId: zeroHash, optical: zeroAddress,
    restrictions: [], allowance: maxUint256, balance: 5000000n, output: 0n, fee: 0n, impact: 0n,
  });
  vi.spyOn(ChainTradeProvider.prototype, 'prepareSlots').mockImplementation(() => {});
  vi.spyOn(ChainTradeProvider.prototype, 'readQuote').mockImplementation(read);
  vi.spyOn(ChainTradeProvider.prototype, 'reviewBalances').mockResolvedValue({
    height: 42n, usdl: 5000000n, token: 5000000n, combined: true,
  });
  const balance = vi.spyOn(ChainTradeProvider.prototype, 'readBalance').mockResolvedValue(5000000n);
  let panel!: ReturnType<typeof useTradePanel>;
  function Panel() {
    panel = useTradePanel({ poolAddress: pool });
    return <button onClick={panel.retryQuote}>Refresh</button>;
  }
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={new QueryClient()}>
      <TradeExecutionProvider deployment={deployment}><Panel /></TradeExecutionProvider>
    </QueryClientProvider>));
    await act(async () => panel.setAmount('1'));
    await act(async () => { await advance(10); });
    const original = panel.journey;
    expect(panel.quote).toBeDefined();
    expect(home).toHaveBeenCalledTimes(1);
    expect(inspect).toHaveBeenCalledTimes(1);
    balance.mockClear();
    read.mockClear();
    await act(async () => host.querySelector('button')!.click());
    await act(async () => { await advance(10); });
    expect(panel.journey).toBe(original);
    expect(read).toHaveBeenCalledTimes(1);
    expect(home).toHaveBeenCalledTimes(1);
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(balance).not.toHaveBeenCalled();
    expect(explorer).not.toHaveBeenCalled();
    const warm = vi.spyOn(original!, 'warmIntent');
    panel.panelEvents.onKeyDownCapture();
    await act(async () => { await advance(19999); });
    expect(warm).toHaveBeenCalledTimes(46);
    await act(async () => { await advance(10000); });
    expect(warm).toHaveBeenCalledTimes(46);
    panel.panelEvents.onPointerDownCapture();
    expect(warm).toHaveBeenCalledTimes(47);
    hidden = true;
    await act(async () => { await advance(1000); });
    expect(warm).toHaveBeenCalledTimes(47);
    hidden = false;
    await act(async () => panel.setAmount(''));
    panel.panelEvents.onFocusCapture();
    await act(async () => { await advance(1000); });
    expect(warm).toHaveBeenCalledTimes(47);
  } finally {
    await act(async () => root.unmount());
  }
});

it('pauses renewal, balance snapshots and intent from signing through receipt settlement', async () => {
  const hash = zeroHash;
  let settle!: () => void;
  const receipt = new Promise(resolve => {
    settle = () => resolve({ transactionHash: hash, status: 'success', blockNumber: 43n });
  });
  const warm = vi.fn();
  const balance = vi.fn(async () => 42n);
  Object.assign(journey.provider, {
    warmIntent: warm, submittedPools: new Map(), fills: new Map(), readReceipt: () => receipt,
  });
  journey.reviewHead = balance;
  read.mockImplementation(async order => {
    await journey.reviewHead?.(new AbortController().signal);
    return price(order);
  });
  journey.setContext(context);
  await advance(1);
  const signal = new AbortController().signal;
  const order = await journey.prepareOrder(journey.state.quote!, 100, maxUint256, signal);
  let sign!: () => void;
  wallet.request.mockReturnValueOnce(new Promise(resolve => { sign = () => resolve(hash); }));
  const submission = order.submit({ account: sender, signal, chainId: 125, sessionEpoch: 1 });
  await advance(renewAfter);
  expect(journey.state.signing).toBe(true);
  sign();
  await submission;
  expect(journey.state.signing).toBe(false);
  expect(journey.pending).toBe(true);
  journey.warmIntent();
  journey.requote();
  await advance(9100);
  expect(read).toHaveBeenCalledTimes(1);
  expect(balance).toHaveBeenCalledTimes(1);
  expect(warm).not.toHaveBeenCalled();
  settle();
  await advance(5);
  expect(journey.pending).toBe(false);
  expect(balance).toHaveBeenCalledTimes(2);
});

it('prepares evidence on renewal and intent without polling between blocks', async () => {
  const slots = vi.fn(), intent = vi.fn();
  Object.assign(journey.provider, { prepareSlots: slots, warmIntent: intent });
  journey.setContext(context);
  await advance(renewAfter - 1);
  expect(slots).toHaveBeenCalledTimes(1);
  journey.warmIntent();
  expect(intent).toHaveBeenCalledTimes(1);
  await advance(2);
  expect(slots).toHaveBeenCalledTimes(2);
  hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  journey.warmIntent();
  await advance(90000);
  expect(slots).toHaveBeenCalledTimes(2);
  expect(intent).toHaveBeenCalledTimes(1);
});

it('refreshes the connected account only during a visible order review', async () => {
  const refresh = vi.fn();
  const stop = onOrderReview(refresh);
  try {
    await advance(15_000);
    expect(refresh.mock.calls).toEqual([[sender]]);
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(45_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(refresh).toHaveBeenCalledTimes(2);
    journey.close();
    await advance(45_000);
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally {
    stop();
  }
});
