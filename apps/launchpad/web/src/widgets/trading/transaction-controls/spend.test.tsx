// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, test, vi } from 'vitest';
import { createWalletClient, custom, type EIP1193Provider, type PublicClient, maxUint256, zeroAddress, zeroHash } from 'viem';
import { createPaxeerEIP1193Provider } from '@/core/wallet-sdk/embedded_sdk/embedded/eip1193';
import { PaxeerWallet } from '@/core/wallet-sdk/embedded_sdk/embedded/sdk';
import { PaxeerWalletError } from '@/core/wallet-sdk/embedded_sdk/embedded/sdk/types';
import { PaxeerWallet as Wallet, paxeerWalletChain } from '@/core/wallet-sdk/client';
import { nativePAX, type WalletPublicClient } from '@/core/wallet-sdk/assets';
import { WalletSessionController } from '@/core/wallet-sdk/session';
import { spendRefusal } from '@/core/wallet-sdk/spend-refusal';
import { WalletTransfer } from '../../funding/transfer';
import { plainTransferError } from '../../funding/transfer-panel';
import { pendingSwaps, useSwapQuoteExecution } from '../../swap/swap-panel';
import { plainTradeError, tradeSendError, unclearTrade } from '../trade-copy';
import TradePanel from '../trade-panel';
import { TradeJourney } from './runtime';
import { ChainTradeProvider, productionTradeDeployment, TradeExecutionProvider } from './providers';

const sender = '0x1111111111111111111111111111111111111111';
const pool = '0x2222222222222222222222222222222222222222';
const client = {
  scope: () => client, readContract: async ({ functionName }: { functionName: string }) => functionName === 'homeChainOf' ? 0n : maxUint256,
  getBlockNumber: async () => 42n, getChainId: async () => 125, getBlock: async () => ({ hash: zeroHash }),
  getTransaction: async () => ({ from: sender, to: pool, nonce: 1, input: '0x12345678', value: 0n }),
  getTransactionReceipt: async (): Promise<unknown> => { throw new Error('not found'); },
  waitForTransactionReceipt: async () => { throw new Error('timeout'); },
};
const sessions = {
  capture: () => ({ account: sender, chainId: 125, sessionEpoch: 1, signal: new AbortController().signal }),
  assertCurrent: vi.fn(),
};
function providerFor(fetchImpl: typeof fetch) {
  const wallet = Object.assign(Object.create(PaxeerWallet.prototype), {
    fetchImpl, apiUrl: '', onAuthStateChange: () => () => {},
    getSession: async () => ({ user: { id: 'fixture' }, access_token: 'fixture' }),
    getWallet: async () => ({ wallet: { address: sender, chain_id: 125 }, chain: { id: 125 } }),
  });
  return createPaxeerEIP1193Provider({
    wallet, chainId: 125, rpcUrl: '/rpc', fetchImpl: async () => Response.json({ result: null }),
  });
}
function embedded(fetchImpl: typeof fetch, address: `0x${string}` = sender) {
  return createWalletClient({ account: address, chain: paxeerWalletChain, transport: custom(providerFor(fetchImpl)) });
}
let wallet: ReturnType<typeof embedded>;
let account: string = sender;
let connectedChain = 125;
const quote = [1000n, 100n, 1n, 1n, 0n, 0n, 0n, pool, sender];
vi.mock('@/core/network/contracts', async load => ({
  ...await load<typeof import('@/core/network/contracts')>(),
  useReadQuoterQuoteMultihop: () => ({ data: quote, isSuccess: true, dataUpdatedAt: Date.now() }),
}));
vi.mock('wagmi', async original => ({
  ...await original<typeof import('wagmi')>(),
  useAccount: () => ({ address: account, isConnected: true, chainId: connectedChain }),
  useWalletClient: () => ({ data: wallet }), usePublicClient: () => client, useSwitchChain: () => ({}),
}));
vi.mock('@/core/wallet-sdk/runtime', () => ({ useWalletRuntime: () => ({ sessions, session: { sessionEpoch: 1 } }) }));
vi.mock('@/widgets/pnl/use-card-minter', () => ({ useCardMinter: () => ({ state: { kind: 'idle' } }) }));
vi.mock('@/core/rpc', () => ({ getPaxeerRpcUrl: () => '/rpc' }));
vi.mock('@/core/realtime/use-data-stream', () => ({ useMarketTopics: () => ({}) }));
vi.mock('@/core/market/use-pool-snapshot', () => ({ usePoolSnapshot: () => ({
  data: { pool: { tokenAddress: pool }, token: { symbol: 'SUN' }, stats: null },
}) }));
vi.mock('@/hooks/market/use-token-metadata', () => ({ useTokenMetadata: () => ({}) }));

afterEach(() => {
  pendingSwaps.clear();
  account = sender;
  connectedChain = 125;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  vi.useRealTimers();
});

test.each([
  [403, 'spend_tx_limit', 'One payment can be up to 1,000 dollars.'],
  [403, 'spend_daily_limit', 'Your limit is 10,000 dollars in 24 hours.'],
  [503, 'spend_price_unavailable', 'The price of SID cannot be read right now. Please try again in a minute.'],
  [422, 'spend_unreadable', 'This payment cannot be read safely, so it was not signed.'],
] as const)('buy refusal %i %s', async (status, error, message) => {
  vi.useFakeTimers();
  document.documentElement.style.setProperty('--sl-space-2', '8px');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const send = vi.fn(async () => Response.json({ error, message, request_id: 'fixture' }, { status }));
  wallet = embedded(send);
  const provider = ChainTradeProvider.prototype;
  const info: Awaited<ReturnType<typeof provider.inspectPool>> = {
    token: pool, decimals: 18, usdlDecimals: 6, opticalRevision: 'none',
    actionGas: 100000n, nextGas: 0n, blockNumber: 42n, poolId: zeroHash, optical: zeroAddress,
    restrictions: [], allowance: maxUint256, balance: 5000000000n, output: 0n, fee: 0n, impact: 0n,
  };
  vi.spyOn(provider, 'inspectPool').mockResolvedValue(info);
  vi.spyOn(provider, 'checkOrder').mockResolvedValue(info);
  vi.spyOn(provider, 'prepareSlots').mockImplementation(() => {});
  vi.spyOn(provider, 'readQuote').mockImplementation(async context => ({
    context, quoteId: '1', blockHeight: 42n, quotedAt: Date.now(), expiresAt: Date.now() + 30000,
    outputRaw: 2000n * 10n ** 18n, feeComponents: [1000000n], impactBps: 5,
  }));
  vi.spyOn(provider, 'reviewBalances').mockResolvedValue({ height: 42n, usdl: info.balance, token: 0n, combined: true });
  vi.spyOn(provider, 'readBalance').mockResolvedValue(info.balance);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={new QueryClient()}>
      <TradeExecutionProvider deployment={productionTradeDeployment}><TradePanel poolAddress={pool} /></TradeExecutionProvider>
    </QueryClientProvider>));
    const input = host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '1500');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await settle();
    const buy = async () => {
      const button = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes('Place trade'));
      expect(button, host.textContent!).toBeDefined();
      await act(async () => button!.click());
      await settle();
    };
    await buy();
    expect(send).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain(message + ' Nothing was sent.');
    expect(host.textContent).not.toContain('may have gone through');
    expect(input.value).toBe('1500');
    await buy();
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

const refused = () => Response.json({ error: 'spend_daily_limit', message: 'Daily limit reached.' }, { status: 403 });

const swapKey = 'incipio:swap:1:125:' + sender;
const otherBatch = JSON.stringify({
  action: 'swap', id: 'other', sequential: true, call: { to: productionTradeDeployment.router, data: '0x12345678' },
}, null, 2);

async function withSwap(needsApproval: boolean, check: (current: () => ReturnType<typeof useSwapQuoteExecution>, render: () => Promise<void>) => Promise<void>) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  let swap!: ReturnType<typeof useSwapQuoteExecution>;
  function Swap() {
    swap = useSwapQuoteExecution({ tokenIn: sender, tokenOut: pool, amountIn: 123456n,
      slippageBps: 100, enabled: true, needsApproval });
    return null;
  }
  try {
    const render = async () => { await act(async () => root.render(<Swap />)); };
    await render();
    await check(() => swap, render);
  } finally {
    await act(async () => root.unmount());
  }
}

const denied = () => { throw new DOMException('Storage blocked', 'SecurityError'); };
const limitError = () => new PaxeerWalletError('Payment limit reached.', 'spend_tx_limit', 403);
const sequentialWallet = { '0x7d': { paxeerApprovalThenAction: { supported: true } } };
const finished = (id: string) => ({
  id, status: 200, chainId: '0x7d', atomic: false,
  receipts: [`0x${'1'.repeat(64)}`, zeroHash].map(transactionHash => ({ status: '0x1', transactionHash })),
});

test.each(['direct', 'refused', 'approval', 'approval quota', 'batch quota', 'timeout'])(
  'swap blocks another send after %s with recovery unavailable', async path => {
    wallet = embedded(async () => refused());
    const batch = path === 'batch quota' || path === 'timeout';
    const sends = vi.fn();
    vi.spyOn(wallet, 'request').mockImplementation(async ({ method }) => {
      if (method === 'wallet_getCapabilities') return batch ? sequentialWallet : {};
      if (method === 'wallet_getCallsStatus') throw new Error('timeout');
      if (method !== (batch ? 'wallet_sendCalls' : 'eth_sendTransaction')) throw new Error(method);
      sends();
      if (path.endsWith('quota')) {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
      } else if (path !== 'timeout') vi.spyOn(window, 'localStorage', 'get').mockImplementation(denied);
      if (path === 'refused') throw limitError();
      return batch ? { id: 'mine' } : zeroHash;
    });
    await withSwap(batch || path.startsWith('approval'), async current => {
      expect(localStorage.getItem(swapKey)).toBeNull();
      await act(async () => current().requestSwap());
      if (path === 'direct') expect(current().txHash).toBe(zeroHash);
      if (path.startsWith('approval')) expect(current().approvalHash).toBe(zeroHash);
      if (path === 'refused') expect(plainTradeError(current().homeError)).toBe('Payment limit reached. Nothing was sent.');
      if (path === 'timeout') expect(localStorage.getItem(swapKey)).toContain('"id":"mine"');
      if (path.endsWith('quota')) expect(localStorage.getItem(swapKey)).toBeNull();
      expect(current().recovered).toBe('unknown');
      expect(current().isPending).toBe(true);
      await act(async () => current().requestSwap());
      expect(sends).toHaveBeenCalledTimes(1);
    });
  },
);

function quotaBatch(atomic = false) {
  wallet = embedded(async () => refused());
  const send = vi.fn(() => ({ id: 'mine' }));
  const status = vi.fn((id: string): ReturnType<typeof finished> => { throw new Error(id + ' not found'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
  vi.spyOn(wallet, 'request').mockImplementation(async ({ method, params }) => {
    if (method === 'wallet_getCapabilities') return atomic ? { '0x7d': { atomic: { status: 'supported' } } } : sequentialWallet;
    if (method === 'wallet_sendCalls') return send();
    if (method === 'wallet_getCallsStatus') return status(params[0]);
    throw new Error(method);
  });
  return { send, status };
}

test.each([false, true])('swap checks the accepted batch after quota, atomic=%s', async atomic => {
  const { send, status } = quotaBatch(atomic);
  await withSwap(true, async current => {
    await act(async () => current().requestSwap());
    expect(current().recovered).toBe('unknown');
    expect(localStorage.getItem(swapKey)).toBeNull();
    status.mockClear();
    await act(async () => current().retryPending());
    await act(async () => current().requestSwap());
    expect(send).toHaveBeenCalledTimes(1);
    expect(status).toHaveBeenCalledWith('mine');
    expect(current().recovered).toBe('unknown');
  });
});

test.each(['finished', 'refused', 'failed'])('swap releases a %s batch after quota', async outcome => {
  const { send, status } = quotaBatch();
  await withSwap(true, async current => {
    await act(async () => current().requestSwap());
    await act(async () => current().retryPending());
    expect(current().recovered).toBe('unknown');
    status.mockImplementationOnce(id => {
      if (outcome === 'refused') throw limitError();
      return { ...finished(id), status: outcome === 'failed' ? 400 : 200 };
    });
    await act(async () => current().retryPending());
    if (outcome === 'finished') expect(current().txHash).toBe(zeroHash);
    if (outcome === 'refused') expect(plainTradeError(current().homeError)).toBe('Payment limit reached. Spending is still enabled, but no order was sent. Try again to send only the order.');
    if (outcome === 'failed') expect(current().recovered).toBe('failed');
    expect(current().isPending).toBe(false);
    await act(async () => current().requestSwap());
    expect(send).toHaveBeenCalledTimes(2);
  });
});

test('swap resumes its own batch before a different stored batch', async () => {
  const write = Storage.prototype.setItem;
  const { status, send } = quotaBatch();
  await withSwap(true, async current => {
    await act(async () => current().requestSwap());
    write.call(localStorage, swapKey, otherBatch);
    status.mockImplementation(finished);
    await act(async () => current().retryPending());
    expect(status).toHaveBeenLastCalledWith('mine');
    expect(current().recovered).toBe('unknown');
    expect(localStorage.getItem(swapKey)).toBe(otherBatch);
    await act(async () => current().requestSwap());
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => current().retryPending());
    expect(status).toHaveBeenLastCalledWith('other');
    expect(current().isPending).toBe(false);
  });
});

test('swap checks the accepted batch on remount with empty storage', async () => {
  const { send, status } = quotaBatch();
  await withSwap(true, async current => { await act(async () => current().requestSwap()); });
  expect(localStorage.getItem(swapKey)).toBeNull();
  status.mockClear();
  await withSwap(true, async current => {
    expect(status).toHaveBeenCalledWith('mine');
    await act(async () => current().requestSwap());
    expect(send).toHaveBeenCalledTimes(1);
  });
});

test('swap resumes the accepted batch only for its account', async () => {
  const { send, status } = quotaBatch();
  const first = wallet;
  await withSwap(true, async (current, render) => {
    await act(async () => current().requestSwap());
    account = pool;
    wallet = embedded(async () => refused(), pool);
    const other = vi.spyOn(wallet, 'request').mockImplementation(async ({ method }) => {
      if (method === 'wallet_getCapabilities') return sequentialWallet;
      throw limitError();
    });
    await render();
    expect(current().isPending).toBe(false);
    await act(async () => current().requestSwap());
    expect(other).toHaveBeenCalledWith(expect.objectContaining({ method: 'wallet_sendCalls' }), expect.anything());
    wallet = first;
    account = sender;
  connectedChain = 125;
    await render();
    expect(status).toHaveBeenCalledWith('mine');
    expect(current().recovered).toBe('unknown');
    await act(async () => current().requestSwap());
    expect(send).toHaveBeenCalledTimes(1);
  });
});

test('swap retries the approval hash after quota without approving again', async () => {
  wallet = embedded(async () => refused());
  const send = vi.fn();
  vi.spyOn(wallet, 'request').mockImplementation(async ({ method }) => {
    if (method === 'wallet_getCapabilities') return {};
    if (method !== 'eth_sendTransaction') throw new Error(method);
    send();
    return zeroHash;
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(denied);
  const lookup = vi.spyOn(client, 'waitForTransactionReceipt');
  await withSwap(true, async current => {
    await act(async () => current().requestSwap());
    lookup.mockClear();
    await act(async () => current().retryPending());
    expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ hash: zeroHash }));
    expect(current().recovered).toBe('unknown');
    await act(async () => current().requestSwap());
    expect(send).toHaveBeenCalledTimes(1);
  });
});

test('swap follows a direct hash through a storage outage until its receipt', async () => {
  wallet = embedded(async () => refused());
  const storage = vi.spyOn(window, 'localStorage', 'get');
  const send = vi.spyOn(wallet, 'request').mockImplementation(async ({ method }) => {
    if (method !== 'eth_sendTransaction') throw new Error(method);
    storage.mockImplementation(denied);
    return zeroHash;
  });
  const receipt = { transactionHash: zeroHash, blockHash: zeroHash, blockNumber: 42n, status: 'success' };
  let confirm!: (value: typeof receipt) => void;
  const open = new Promise<typeof receipt>(resolve => { confirm = resolve; });
  const lookup = vi.spyOn(client, 'getTransactionReceipt').mockImplementation(() => open);
  await withSwap(false, async current => {
    await act(async () => current().requestSwap());
    storage.mockRestore();
    await act(async () => current().retryPending());
    expect(current().txHash).toBe(zeroHash);
    expect(lookup).toHaveBeenCalledWith({ hash: zeroHash });
    await act(async () => current().requestSwap());
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => confirm(receipt));
    expect(current().swapRecovery.receipt).toEqual(receipt);
    expect(current().isPending).toBe(false);
    await act(async () => current().requestSwap());
    expect(send).toHaveBeenCalledTimes(2);
  });
});

test.each(['finished', 'refused'])('resuming a %s swap retains the result when removal fails', async outcome => {
  localStorage.setItem(swapKey, otherBatch);
  wallet = embedded(async () => refused());
  vi.spyOn(wallet, 'request').mockImplementation(async ({ method }) => {
    if (method !== 'wallet_getCallsStatus') throw new Error(method);
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(denied);
    if (outcome === 'refused') throw limitError();
    return finished('other');
  });
  await withSwap(false, async current => {
    if (outcome === 'finished') expect(current().txHash).toBe(zeroHash);
    else expect(plainTradeError(current().homeError)).toBe('Payment limit reached. Spending is still enabled, but no order was sent. Try again to send only the order.');
    expect(current().recovered).toBe('unknown');
    expect(current().isPending).toBe(true);
    expect(localStorage.getItem(swapKey)).toBe(otherBatch);
  });
});

test.each([false, true])('successful swap clears only its own batch, replaced=%s', async replaced => {
  wallet = embedded(async () => refused());
  const sends = vi.fn();
  vi.spyOn(wallet, 'request').mockImplementation(async ({ method }) => {
    if (method === 'wallet_getCapabilities') return sequentialWallet;
    if (method === 'wallet_sendCalls') { sends(); return { id: 'mine' }; }
    if (method !== 'wallet_getCallsStatus') throw new Error(method);
    expect(localStorage.getItem(swapKey)).toContain('"id":"mine"');
    if (replaced) localStorage.setItem(swapKey, otherBatch);
    return finished('mine');
  });
  await withSwap(true, async current => {
    await act(async () => current().requestSwap());
    expect(current().txHash).toBe(zeroHash);
    expect(localStorage.getItem(swapKey)).toBe(replaced ? otherBatch : null);
    expect(current().isPending).toBe(replaced);
    await act(async () => current().requestSwap());
    expect(sends).toHaveBeenCalledTimes(replaced ? 1 : 2);
  });
});

test.each([
  { needsApproval: false, replaced: true },
  { needsApproval: false, replaced: false },
  { needsApproval: true, replaced: false },
  { needsApproval: true, replaced: true },
])('swap spend refusal with approval=$needsApproval and replacement=$replaced', async ({ needsApproval, replaced }) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const before: (string | null)[] = [];
  const duringSend = () => {
    before.push(localStorage.getItem(swapKey));
    if (replaced) localStorage.setItem(swapKey, otherBatch);
  };
  wallet = embedded(async () => {
    duringSend();
    return Response.json({ error: 'spend_tx_limit', message: 'Payment limit reached.' }, { status: 403 });
  });
  if (needsApproval) {
    vi.spyOn(wallet, 'request').mockImplementation(async ({ method }) => {
      if (method === 'wallet_getCapabilities') return { '0x7d': { paxeerApprovalThenAction: { supported: true } } };
      if (method === 'wallet_sendCalls') return { id: 'mine' };
      if (method === 'wallet_getCallsStatus') {
        duringSend();
        throw new PaxeerWalletError('Payment limit reached.', 'spend_tx_limit', 403);
      }
      throw new Error(method);
    });
  }
  const root = createRoot(document.createElement('div'));
  let swap!: ReturnType<typeof useSwapQuoteExecution>;
  function Swap() {
    swap = useSwapQuoteExecution({ tokenIn: sender, tokenOut: pool, amountIn: 123456n,
      slippageBps: 100, enabled: true, needsApproval });
    return null;
  }
  try {
    await act(async () => root.render(<Swap />));
    await act(async () => swap.requestSwap());
    expect(before).toEqual([needsApproval ? expect.stringContaining('"id":"mine"') : null]);
    expect(plainTradeError(swap.homeError)).toBe(needsApproval
      ? 'Payment limit reached. Spending is still enabled, but no order was sent. Try again to send only the order.'
      : 'Payment limit reached. Nothing was sent.');
    expect(localStorage.getItem(swapKey)).toBe(replaced ? otherBatch : null);
    expect(swap.isPending).toBe(replaced);
    await act(async () => swap.requestSwap());
    expect(before).toHaveLength(replaced ? 1 : 2);
  } finally {
    await act(async () => root.unmount());
  }
});

test('swap reports a final refusal and is immediately available again', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const send = vi.fn(async () => refused());
  wallet = embedded(send);
  const root = createRoot(document.createElement('div'));
  let swap!: ReturnType<typeof useSwapQuoteExecution>;
  function Swap() {
    swap = useSwapQuoteExecution({ tokenIn: sender, tokenOut: pool, amountIn: 123456n,
      slippageBps: 100, enabled: true, needsApproval: false });
    return null;
  }
  try {
    await act(async () => root.render(<Swap />));
    await act(async () => swap.requestSwap());
    expect(plainTradeError(swap.homeError)).toBe('Daily limit reached. Nothing was sent.');
    expect(send).toHaveBeenCalledTimes(1);
    expect(swap.isPending).toBe(false);
    await act(async () => swap.requestSwap());
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
  }
});

test('send releases the draft and preserves the wallet sentence through viem', async () => {
  const send = vi.fn(async () => refused());
  const rpc = {
    transport: {}, getChainId: async () => 125, getBlockNumber: async () => 1n,
    getGasPrice: async () => 1n, getBalance: async () => 50000n, estimateGas: async () => 21000n,
  } as unknown as WalletPublicClient;
  const session = new WalletSessionController(() => {});
  session.select('injected', 'injected', sender, 125, ['injected']);
  try {
    const transfer = new WalletTransfer(rpc, new Wallet(providerFor(send) as EIP1193Provider), session);
    for (const count of [1, 2]) {
      const review = await transfer.preview('send', nativePAX, pool, '100');
      const result = await transfer.submit(review, async () => true).catch(plainTransferError);
      expect(result).toBe('Daily limit reached. Nothing was sent.');
      expect(send).toHaveBeenCalledTimes(count);
      expect(transfer.state).toBe('draft');
      expect(transfer.hash).toBeUndefined();
    }
  } finally {
    session.dispose();
  }
});

test('a timeout or an extension impersonating the wallet remains ambiguous', () => {
  for (const error of [new Error('timeout'), Object.assign(new Error('spend_tx_limit'), {
    name: 'PaxeerWalletError', code: 'spend_tx_limit', status: 403,
  })]) {
    expect(spendRefusal(error)).toBeUndefined();
    expect(tradeSendError(error)).toHaveProperty('message', unclearTrade);
  }
});

test('missing and overlong messages use safe defaults, including future spend codes', () => {
  const limit = "This payment is over your wallet's limit. Nothing was sent.";
  expect(spendRefusal(new PaxeerWalletError('request failed: 403', 'spend_tx_limit', 403, {}))).toBe(limit);
  expect(spendRefusal(new PaxeerWalletError('x'.repeat(201), 'spend_daily_limit'))).toBe(limit);
  expect(spendRefusal(new PaxeerWalletError('', 'spend_future'))).toBe('This payment was not signed. Nothing was sent.');
  const cycle: { cause?: unknown } = {};
  cycle.cause = cycle;
  expect(spendRefusal(cycle)).toBeUndefined();
});

test('trade recovery keeps a batch replaced during a sequential spend refusal', async () => {
  const key = 'sidiora:pending:1:125:' + sender + ':batch';
  const batch = { id: 'mine', action: 'buy', sequential: true, call: { to: productionTradeDeployment.router, data: '0x12345678' } };
  const replacement = JSON.stringify({ ...batch, id: 'other' });
  localStorage.setItem(key, JSON.stringify(batch));
  wallet = embedded(async () => refused());
  vi.spyOn(wallet, 'request').mockImplementation(async ({ method }) => {
    if (method !== 'wallet_getCallsStatus') throw new Error(method);
    localStorage.setItem(key, replacement);
    throw new PaxeerWalletError('Limit reached.', 'spend_tx_limit', 403);
  });
  const provider = new ChainTradeProvider(client as unknown as PublicClient, wallet, productionTradeDeployment);
  const journey = new TradeJourney(provider, sender, localStorage);
  try {
    await vi.waitFor(() => expect(journey.state.quoteError).toBe('Limit reached. Spending is still enabled, but no order was sent. Try again to send only the order.'));
    expect(localStorage.getItem(key)).toBe(replacement);
    expect(journey.state.batch).toBe('pending');
  } finally {
    journey.close();
  }
});

test.each(['remount', 'account', 'chain', 'reverted', 'different record', 'replacement'])(
  'direct swap with readable storage survives %s until a terminal receipt', async path => {
    wallet = embedded(async () => refused());
    const send = vi.spyOn(wallet, 'request').mockImplementation(async ({ method }) => {
      if (method !== 'eth_sendTransaction') throw new Error(method);
      return zeroHash;
    });
    const receipt = { transactionHash: zeroHash, blockHash: zeroHash, blockNumber: 42n,
      status: path === 'reverted' ? 'reverted' : 'success' };
    let settle!: (value: typeof receipt) => void;
    const open = new Promise<typeof receipt>(resolve => { settle = resolve; });
    const lookup = vi.spyOn(client, 'getTransactionReceipt').mockImplementation(() => open);
    const submit = async (current: () => ReturnType<typeof useSwapQuoteExecution>) => {
      expect(localStorage.getItem(swapKey)).toBeNull();
      await act(async () => current().requestSwap());
      expect(current().txHash).toBe(zeroHash);
      expect(localStorage.getItem(swapKey)).toBeNull();
      if (path === 'different record') localStorage.setItem(swapKey, otherBatch);
    };
    const resume = async (current: () => ReturnType<typeof useSwapQuoteExecution>) => {
      await act(async () => current().requestSwap());
      expect(send).toHaveBeenCalledTimes(1);
      expect(current().txHash).toBe(zeroHash);
      expect(current().isPending).toBe(true);
      expect(current().recovered).not.toBe('unknown');
      expect(lookup).toHaveBeenCalledWith({ hash: zeroHash });
      if (path === 'replacement') {
        const hash = `0x${'1'.repeat(64)}` as const;
        vi.spyOn(client, 'getTransaction').mockResolvedValueOnce({
          ...await client.getTransaction(), hash, to: sender, input: '0x',
        } as Awaited<ReturnType<typeof client.getTransaction>>);
        lookup.mockResolvedValueOnce({ ...receipt, transactionHash: hash });
        await act(async () => current().swapRecovery.inspectReplacement(hash));
        expect(current().swapRecovery.state).toBe('cancelled');
      } else {
        await act(async () => settle(receipt));
        expect(current().swapRecovery.receipt).toEqual(receipt);
      }
      expect(pendingSwaps.has(swapKey)).toBe(false);
      const other = path === 'different record';
      expect(localStorage.getItem(swapKey)).toBe(other ? otherBatch : null);
      expect(current().isPending).toBe(other);
      await act(async () => current().requestSwap());
      expect(send).toHaveBeenCalledTimes(other ? 1 : 2);
    };
    if (path === 'chain' || path === 'account') {
      await withSwap(false, async (current, render) => {
        await submit(current);
        if (path === 'chain') connectedChain = 1;
        else account = pool;
        await render();
        expect(current().txHash).toBeUndefined();
        account = sender;
        connectedChain = 125;
        await render();
        await resume(current);
      });
    } else {
      await withSwap(false, submit);
      await withSwap(false, resume);
    }
  },
);
