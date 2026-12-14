// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { toHex, type Address } from 'viem';
import { observeMarketPayload, publishReceipt } from '@/core/market/live-fill';
import { useLiveBalances } from './use-live-balances';

const [account, usdl, token, pool] = [1, 2, 3, 4].map(n => toHex(n, { size: 20 }));

it.each([0, 1, 10])('projects a fill immediately and bounds pinned reconciliation with %i lagging blocks', async lag => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement('div'));
  const readBalance = vi.fn(async (asset: Address, _owner: Address, height?: bigint): Promise<bigint> => {
    if (height === undefined || readBalance.mock.calls.length <= 2 + lag * 2) return 100n;
    return asset === usdl ? 90n : 120n;
  });
  const reader = { readBalance };
  let current: ReturnType<typeof useLiveBalances> | undefined;
  function Probe() {
    current = useLiveBalances({ account, usdl, token, reader, enabled: true });
    return null;
  }
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    expect(readBalance).toHaveBeenCalledTimes(2);
    const hash = toHex(lag + 1, { size: 32 });
    await act(async () => {
      publishReceipt(account, hash, usdl, { pool, token, tokenDecimals: 6, blockHeight: 88n, isBuy: true,
        inputRaw: 10n, outputRaw: 20n, feeRaw: 1n,
        swap: { blockHash: hash, transactionIndex: 1, logIndex: 2, emitter: pool, timestamp: 1n, price: 1n } });
    });
    expect(current).toMatchObject({ usdl: 90n, token: 120n });
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    expect(current).toMatchObject(lag === 10 ? { usdl: 100n, token: 100n } : { usdl: 90n, token: 120n });
    expect(readBalance).toHaveBeenCalledTimes(2 + 2 * Math.min(lag + 1, 4));
    expect(readBalance.mock.calls.slice(2).every(call => call[2] === 88n)).toBe(true);
    readBalance.mockClear();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
    expect(readBalance).not.toHaveBeenCalled();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(readBalance).toHaveBeenCalledTimes(6);
    await act(async () => observeMarketPayload('market.trades.' + pool, { sender: account, position: { transactionHash: hash } }));
    expect(readBalance).toHaveBeenCalledTimes(6);
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});

it('does not debit a balance review that already contains the receipt', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement('div'));
  const reader = {
    readBalance: vi.fn(async () => 0n),
    reviewBalances: async () => ({ height: 90n, usdl: 90n, token: 120n }),
  };
  let current: ReturnType<typeof useLiveBalances> | undefined;
  function Probe() {
    current = useLiveBalances({ account, usdl, token, reader, enabled: true });
    return null;
  }
  try {
    await act(async () => root.render(<Probe />));
    const hash = toHex(90, { size: 32 });
    await act(async () => publishReceipt(account, hash, usdl, {
      pool, token, tokenDecimals: 6, blockHeight: 90n, isBuy: true,
      inputRaw: 10n, outputRaw: 20n, feeRaw: 1n,
      swap: { blockHash: hash, transactionIndex: 1, logIndex: 2, emitter: pool, timestamp: 1n, price: 1n },
    }));
    expect(current).toMatchObject({ usdl: 90n, token: 120n });
    expect(reader.readBalance).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});
