// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { maxUint256, type PublicClient, type WalletClient } from 'viem';
import { pendingSwaps, useSwapQuoteExecution } from '../../swap/swap-panel';
import { homeChainMessage } from '../../trade/home-chain';
import { isWalletRefusal, lostTrade, plainTradeError } from '../trade-copy';
import { type TradeContext } from './domain';
import { ChainTradeProvider, productionTradeDeployment } from './providers';
import { failureReason, TradeJourney } from './runtime';

const warning = 'Your trade may have gone through. Check your balance or your trades before you try again.';
const timeout = 'Taking longer than usual. Check again in a moment';
const sender = '0x3333333333333333333333333333333333333333';
const token = '0x1111111111111111111111111111111111111111';
const pool = '0x2222222222222222222222222222222222222222';
const quote = [1000n, 100n, 1n, 1n, 0n, 0n, 0n, pool, token];
let wallet: WalletClient;

vi.mock('wagmi', async load => ({
  ...await load<typeof import('wagmi')>(),
  useAccount: () => ({ address: sender, isConnected: true, chainId: 125 }),
  useWalletClient: () => ({ data: wallet }),
  usePublicClient: () => undefined,
  useSwitchChain: () => ({}),
}));
vi.mock('@/core/network/contracts', async load => ({
  ...await load<typeof import('@/core/network/contracts')>(),
  useReadQuoterQuoteMultihop: () => ({ data: quote, isSuccess: true, dataUpdatedAt: Date.now() }),
}));

afterEach(() => {
  pendingSwaps.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

type Stage = 'single' | 'batch' | 'status' | 'failed' | 'approval' | 'simulation' | 'swap' | 'permit';

function play(stage: Stage, error: unknown) {
  const calls: string[] = [];
  const batch = ['batch', 'status', 'failed'].includes(stage);
  const request = async ({ method }: { method: string }) => {
    if (method === 'wallet_getCapabilities') return batch ? { '0x7d': { atomic: { status: 'ready' } } } : {};
    calls.push(method);
    if (method === 'wallet_sendCalls' && stage !== 'batch') return { id: 'sent' };
    if (method === 'wallet_getCallsStatus' && stage === 'failed') return { id: 'sent', chainId: '0x7d', status: 500 };
    throw error;
  };
  wallet = {
    account: { address: sender }, chain: { id: 125 }, request,
    getChainId: async () => 125, getAddresses: async () => [sender],
    sendTransaction: () => request({ method: 'sendTransaction' }),
    signTypedData: () => request({ method: 'signTypedData' }),
  } as unknown as WalletClient;
  return calls;
}

async function order(isBuy: boolean, stage: Stage, error: unknown) {
  vi.useFakeTimers();
  const calls = play(stage, error);
  const deployment = { ...productionTradeDeployment, callerPayment: false };
  const reads = { name: 'Sun', nonces: 3n, DOMAIN_SEPARATOR: '0x8a935bbdc37111d19b9e0fbe1f7ab73d6be755de5bf057aca8f20e0da4e1486d' };
  const client = { scope: () => ({ readContract: async ({ functionName }: { functionName: keyof typeof reads }) => reads[functionName] }) };
  const provider = new ChainTradeProvider(client as unknown as PublicClient, wallet, deployment);
  Object.assign(provider, {
    checkOrder: async () => {
      if (stage === 'simulation') throw error;
      return { blockNumber: 10n, allowance: 0n };
    },
    readQuote: async (context: TradeContext) => ({
      context, quotedAt: Date.now(), expiresAt: Date.now() + 30000, quoteId: '1',
      outputRaw: 10001n, blockHeight: 10n, feeComponents: [1n], impactBps: 1,
    }),
  });
  const journey = new TradeJourney(provider, sender, localStorage);
  const scope = { account: sender, signal: new AbortController().signal, chainId: 125, sessionEpoch: 1 } as const;
  try {
    journey.setContext({
      sender, token: isBuy ? deployment.usdl : token, router: deployment.router, recipient: sender,
      pool, isBuy, inputRaw: 123456n, chainId: 125, manifestRevision: deployment.revision,
      opticalRevision: 'none', opticalData: '0x',
    });
    await vi.advanceTimersByTimeAsync(300);
    const prepared = await journey.prepareOrder(journey.state.quote!, 100,
      stage === 'single' || stage === 'simulation' ? maxUint256 : 0n, scope.signal);
    const result = stage === 'swap' ? journey.swap(scope) : prepared.submit(scope);
    return await result.catch(caught => ({
      calls, copy: plainTradeError(isWalletRefusal(caught) ? failureReason(caught) : homeChainMessage(caught)),
      reason: plainTradeError(failureReason(caught)), quoteError: journey.state.quoteError,
    }));
  } finally {
    journey.close();
  }
}

for (const buy of [true, false]) {
  test.each([
    ['single', ['eth_sendTransaction']],
    ['batch', ['wallet_sendCalls']],
    ['status', ['wallet_sendCalls', 'wallet_getCallsStatus']],
  ] as const)('%s uncertain ' + (buy ? 'buy' : 'sell'), async (stage, calls) => {
    expect(await order(buy, stage, new Error('context canceled'))).toMatchObject({ calls, copy: warning, reason: warning });
  });
}

test.each([
  ['timeout', undefined, warning],
  ['canceled', undefined, warning],
  ['cancelled', undefined, warning],
  ['unknown problem', undefined, warning],
  ['already known', undefined, warning],
  ['internal error', -32603, warning],
  ['nonce too low', undefined, warning],
  ['replacement underpriced', undefined, warning],
  ['declined', 4001, 'You cancelled in your wallet'],
  ['User denied transaction', undefined, 'You cancelled in your wallet'],
  ['User rejected the request', undefined, 'You cancelled in your wallet'],
  ['Request rejected', undefined, 'Something went wrong, try again'],
  ['invalid params', -32602, 'Something went wrong, try again'],
  ['insufficient funds', undefined, 'Not enough balance for this trade'],
  ['estimate execution reverted', 3, "Your trade didn't go through. Try again"],
] as const)('single send %s', async (message, code, copy) => {
  expect(await order(true, 'single', Object.assign(new Error(message), { code }))).toMatchObject({ copy, calls: ['eth_sendTransaction'] });
});

test('chain mismatch keeps the switch-in-wallet message', async () => {
  const error = Object.assign(new Error('Chain mismatch'), { name: 'ChainMismatchError' });
  expect(await order(true, 'single', error)).toMatchObject({
    calls: ['eth_sendTransaction'], copy: "Your wallet didn't switch to Paxeer. Switch in your wallet and try again",
  });
});

test('approval, signature and simulation timeouts keep their words', async () => {
  const error = new Error('timeout');
  expect(await order(true, 'approval', error)).toMatchObject({ calls: ['eth_sendTransaction'], copy: timeout });
  expect(await order(false, 'permit', error)).toMatchObject({ calls: ['signTypedData'], copy: timeout });
  expect(await order(true, 'simulation', error)).toMatchObject({ calls: [], copy: timeout });
});

test('definitive batch failure stays distinct', async () => {
  expect(await order(true, 'failed', new Error())).toMatchObject({
    calls: ['wallet_sendCalls', 'wallet_getCallsStatus'], copy: 'Something went wrong, try again',
  });
});

test('provider swap warning has no refresh suffix', async () => {
  expect(await order(true, 'swap', new Error('timeout'))).toMatchObject({
    calls: ['sendTransaction'], copy: warning, quoteError: warning,
  });
});

test.each(['single', 'batch', 'status'] as const)('swap panel %s', async stage => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const calls = play(stage, new Error('context canceled'));
  const root = createRoot(document.createElement('div'));
  let swap!: ReturnType<typeof useSwapQuoteExecution>;
  function Swap() {
    swap = useSwapQuoteExecution({ tokenIn: token, tokenOut: pool, amountIn: 123456n,
      slippageBps: 100, enabled: true, needsApproval: stage !== 'single' });
    return null;
  }
  try {
    await act(async () => root.render(<Swap />));
    await act(async () => swap.requestSwap());
    expect(calls.at(-1)).toBe(stage === 'single' ? 'eth_sendTransaction' : stage === 'batch' ? 'wallet_sendCalls' : 'wallet_getCallsStatus');
    expect(plainTradeError(swap.homeError)).toBe(stage === 'status' ? warning : lostTrade);
  } finally {
    await act(async () => root.unmount());
  }
});
