// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, test, vi} from 'vitest';
import {useRewardRefresh} from './use-reward-refresh';

const pool = '0x' + 'a'.repeat(40);
const subscribe = vi.fn();
vi.mock('@/core/realtime/use-data-stream', () => ({
  useMarketTopics: (...args: unknown[]) => subscribe(...args),
}));

test('only fee-bearing trades on this page and receipts wake the visible page, coalesced across pools', async () => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  const root = createRoot(document.createElement('div'));
  const session = new AbortController();
  const read = vi.fn(async () => ({data: {watermark: {height: '20'}}}));
  let receipt!: (height: bigint, immediate?: boolean) => void;
  const lastRead = {current: 0};
  function Page() {
    receipt = useRewardRefresh([pool], '10', session.signal, read, lastRead);
    return null;
  }
  vi.useFakeTimers();
  try {
    await act(async () => root.render(<Page/>));
    const [topics, listener] = subscribe.mock.calls[0];
    expect(topics).toEqual(['market.trades.' + pool]);
    const trade = (height: number, poolAddress = pool, feeDisposition = 'distributed_usdl') =>
      listener.onEvent({payload: {position: {height:String(height)}, poolAddress, feeDisposition}});
    trade(10);
    trade(11, '0x' + 'b'.repeat(40));
    trade(11, pool, 'retained_token_reserve');
    await vi.advanceTimersByTimeAsync(60000);
    expect(read).not.toHaveBeenCalled();
    trade(11);
    await vi.advanceTimersByTimeAsync(500);
    trade(12);
    receipt(13n);
    await vi.advanceTimersByTimeAsync(1499);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(2);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    trade(14);
    await vi.advanceTimersByTimeAsync(60000);
    expect(read).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(read).toHaveBeenCalledTimes(3);
    trade(15);
    receipt(16n, true);
    // The visibility read is still in flight. Start the queued receipt
    // read as soon as it settles, without advancing the interval.
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(4);
    trade(17);
    session.abort();
    await vi.advanceTimersByTimeAsync(60000);
    expect(read).toHaveBeenCalledTimes(4);
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});
