// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { toHex } from 'viem';
import { observeMarketPayload, publishReceipt } from '@/core/market/live-fill';
import type { TrackedPortfolio } from './account-transport';
import { usePortfolioEvents } from './use-portfolio-events';
type Frame = { watermark: { height: string } };
const stream = vi.hoisted(() => {
  const release = vi.fn();
  return { release, subscribe: vi.fn((_client: unknown, _options: {
    topics: string[]; onEvent(frame: Frame): void; onSnapshot(value: { topics: Frame[] }): void;
  }) => release) };
});
vi.mock('@/core/market/client', () => ({ browserMarketClient: () => ({}) }));
vi.mock('@/core/realtime/data-stream', () => ({ subscribeMarketTopics: stream.subscribe }));

it('marks quantity from the stream without HTTP and stops receipt reads after four stale snapshots', async () => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement('div'));
  const [wallet, token, usdl, pool] = [1,2,3,4].map(n => toHex(n, { size: 20 }));
  const price = { baseAsset: { address: token, decimals: 6 }, quoteAsset: { address: usdl },
    numerator: '2', denominator: '1', source: { kind: 'post_swap_spot', observedAt: '2026-01-01T00:00:00Z' } };
  const book = { data: { positions: [{ tokenAddress: token, balanceRaw: '3000000', markPrice: price,
    pricingQuality: 'priced', unrealizedPnlRaw: null, remainingCostUsdlRaw: '1' }],
    summary: { wallet, watermark: { height: '10' }, positionCount: 1, pricedSubtotalUsdlRaw: '6000000',
      completeValueUsdlRaw: '6000000', realizedPnlRaw: null, knownRealizedSubtotalUsdlRaw: '0' } } } as unknown as TrackedPortfolio;
  const refetch = vi.fn(async () => ({ data: book }));
  let current: TrackedPortfolio | undefined;
  function Probe() {
    current = usePortfolioEvents(wallet, 1, book, refetch);
    return null;
  }
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => observeMarketPayload('market.price.' + pool, { ...price, numerator: '4' }));
    expect(current?.data.summary.pricedSubtotalUsdlRaw).toBe('12000000');
    expect(book.data.summary.pricedSubtotalUsdlRaw).toBe('6000000');
    expect(refetch).not.toHaveBeenCalled();
    const hash = toHex(77, { size: 32 });
    await act(async () => publishReceipt(wallet, hash, usdl, {
      token, pool, blockHeight: 12n, isBuy: true, inputRaw: 1n, outputRaw: 2n, feeRaw: 1n, tokenDecimals: 6,
      swap: { blockHash: hash, transactionIndex: 1, logIndex: 1, emitter: pool, timestamp: 1800000000n, price: 1n },
    }));
    expect(current?.data.positions[0].balanceRaw).toBe('3000002');
    expect(refetch).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    expect(refetch).toHaveBeenCalledTimes(4);
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});

it('refreshes once on a committed held-pool trade, ignores replay and recovers without a socket', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement('div'));
  const [wallet, token, pool] = [5,6,7].map(n => toHex(n, { size: 20 }));
  const snapshot = (height: number) => ({ data: {
    positions: [{ tokenAddress: token, balanceRaw: String(height),
      markPrice: { source: { sourceReference: 'pool:' + pool } } }],
    summary: { wallet, watermark: { height: String(height) } },
  } }) as unknown as TrackedPortfolio;
  const refetch = vi.fn(async () => ({ data: snapshot(12) }));
  let current: TrackedPortfolio | undefined;
  function Probe({ height }: { height: number }) {
    current = usePortfolioEvents(wallet, 1, snapshot(height), refetch);
    return null;
  }
  try {
    await act(async () => root.render(<Probe height={10} />));
    const subscription = stream.subscribe.mock.calls.at(-1)?.[1];
    expect(subscription?.topics).toEqual(['market.trades.' + pool]);
    const frame = (height: number) => ({ watermark: { height: String(height) } });
    await act(async () => {
      subscription!.onEvent(frame(12));
      subscription!.onEvent(frame(12));
      subscription!.onEvent(frame(11));
    });
    expect(refetch).toHaveBeenCalledTimes(1);
    await act(async () => root.render(<Probe height={12} />));
    await act(async () => root.render(<Probe height={11} />));
    expect(current?.data.positions[0].balanceRaw).toBe('12');
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('focus'));
    });
    expect(refetch).toHaveBeenCalledTimes(3);
    await act(async () => subscription!.onSnapshot({ topics: [frame(14), frame(13)] }));
    expect(refetch).toHaveBeenCalledTimes(4);
  } finally {
    act(() => root.unmount());
  }
  expect(stream.release).toHaveBeenCalledOnce();
});
