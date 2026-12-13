import { afterEach, expect, it, vi } from 'vitest';
import { decodeFunctionData, erc20Abi, maxUint256, type Address, type Hex, type WalletClient } from 'viem';
import { approvalCall, batchOptions, sendAtomic, sendOrder, withOrderGas } from './order-wallet';
import { TradeJourney } from './runtime';
import type { ChainTradeProvider } from './providers';
import type { TradeContext } from './domain';

const sender = '0x1111111111111111111111111111111111111111';
const token = '0x2222222222222222222222222222222222222222';
const spender = '0x3333333333333333333333333333333333333333';
const router = '0x4444444444444444444444444444444444444444';
const hash = '0x' + 'ab'.repeat(32);
const chain = { id: 125 };
const account = { address: sender };

afterEach(() => { vi.useRealTimers(); });

it.each([false, true])('stops after a slow approval without changing the minimum (buy %s)', async isBuy => {
  vi.useFakeTimers();
  const context: TradeContext = {
    sender, token, router, recipient: sender, pool: router, isBuy, inputRaw: 123456n,
    chainId: 125, manifestRevision: 'v1', opticalRevision: '1', opticalData: '0x',
  };
  const quote = {
    context, quotedAt: Date.now(), expiresAt: Date.now() + 30000, quoteId: '1',
    outputRaw: 10001n, blockHeight: 10n, feeComponents: [1n], impactBps: 1,
  };
  const sends: { to: Address; data: Hex }[] = [];
  const request = vi.fn(({ method, params }) => {
    if (method === 'wallet_getCapabilities') return {};
    sends.push(params[0]);
    return hash;
  });
  const swapData = vi.fn(() => '0x1234');
  const provider = {
    // A token without EIP-2612 must retain the mined-approval path.
    publicClient: { scope: () => ({ readContract: async () => { throw new Error('execution reverted'); } }) },
    deployment: { spender, router }, checkOrder: async () => ({ blockNumber: 10n }),
    walletClient: { request, account, chain }, readQuote: async () => quote, swapData,
    readAllowance: async () => { vi.setSystemTime(quote.expiresAt); return maxUint256; },
  } as unknown as ChainTradeProvider;
  const journey = new TradeJourney(provider, sender, { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
  try {
    journey.setContext(context);
    await vi.advanceTimersByTimeAsync(300);
    const signal = new AbortController().signal;
    const order = await journey.prepareOrder(journey.state.quote!, 100, 0n, signal);
    expect(swapData).toHaveBeenCalledWith(context, 9900n, expect.any(BigInt));
    // Isolate wallet dispatch from the receipt scheduler.
    Object.assign(journey, { register: async () => ({}), wait: async () => ({ blockNumber: 11n }) });
    await expect(order.submit({ account: sender, signal, chainId: 125, sessionEpoch: 1 })).rejects.toThrow(/Refresh/);
    expect(sends).toHaveLength(1);
    expect(sends[0].to).toBe(token);
    expect(decodeFunctionData({ abi: erc20Abi, data: sends[0].data }).args).toEqual([spender, maxUint256]);
  } finally {
    journey.close();
  }
});

it('requires an exact atomic approval and never retries an ambiguous batch', async () => {
  const request = vi.fn().mockRejectedValue(new Error('lost reply'));
  const wallet = { chain, account, request } as unknown as WalletClient;
  const approval = approvalCall(token, spender, 123456n);
  expect(decodeFunctionData({ abi: erc20Abi, data: approval.data }).args).toEqual([spender, 123456n]);
  const calls = [approval, { to: router, data: '0x1234' } as const];
  await expect(sendAtomic(wallet, sender, calls)).rejects.toThrow('lost reply');
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith({ method: 'wallet_sendCalls', params: [
    expect.objectContaining({ from: sender, chainId: '0x7d', calls, atomicRequired: true }),
  ] }, { retryCount: 0 });
});

it('backs off and stops checking a pending batch without resubmitting', async () => {
  vi.useFakeTimers();
  const request = vi.fn().mockResolvedValueOnce({ id: 'pending' }).mockResolvedValue({ status: 100 });
  const wallet = { chain, account, request } as unknown as WalletClient;
  const done = expect(sendAtomic(wallet, sender, [approvalCall(token, spender)])).rejects.toThrow(/pending/);
  await vi.advanceTimersByTimeAsync(440);
  expect(request).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(879);
  expect(request).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(60000);
  await done;
  expect(request).toHaveBeenCalledTimes(7);
  expect(request.mock.calls.filter(([call]) => call.method === 'wallet_sendCalls')).toHaveLength(1);
});

it('bounds an unresponsive wallet status lookup', async () => {
  vi.useFakeTimers();
  const request = vi.fn().mockResolvedValueOnce({ id: 'pending' }).mockReturnValue(new Promise(() => {}));
  const wallet = { chain, account, request } as unknown as WalletClient;
  const done = expect(sendAtomic(wallet, sender, [approvalCall(token, spender)])).rejects.toThrow(/pending/);
  await vi.advanceTimersByTimeAsync(5000);
  await done;
  expect(request).toHaveBeenCalledTimes(2);
});

it('sends a hex gas limit including cold state, calldata and rounded-up execution headroom', async () => {
  const request = vi.fn().mockResolvedValue(hash);
  const wallet = { chain, account, request } as unknown as WalletClient;
  const trade = { to: router, data: '0x1234' } as const;
  await sendOrder(wallet, sender, withOrderGas(trade, 120001n));
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0].params[0]).toMatchObject({
    ...trade, gas: '0x' + (21000 + 32 + 25000 + 180002).toString(16),
  });
});

it.each([true, false])('respects the wallet per-call gas capability (%s)', async perCallGas => {
  const request = vi.fn().mockResolvedValue({
    '0x7d': { paxeerApprovalThenAction: { supported: true, ...(perCallGas && { perCallGas }) } },
  });
  const wallet = { chain, account, request } as unknown as WalletClient;
  expect(await batchOptions(wallet, sender)).toEqual({ mode: 'sequential', gas: perCallGas });
});
