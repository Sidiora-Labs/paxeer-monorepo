// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import type { Operations } from '@kindle/sdk';
import { v2Reads } from '@/core/test-fixtures/market-production/core-api-wire.json';
import { observeMarketPayload } from './live-fill';
import { followPlatformCommits } from './platform-commits';

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('shares one read for a committed block across tabs and ignores idle ticks and replays', async () => {
  vi.useFakeTimers();
  let tail = Promise.resolve();
  vi.stubGlobal('navigator', { locks: {
    request: (_name: string, _options: unknown, work: () => Promise<void>) => (tail = tail.then(work)),
  } });
  const response = v2Reads.responses.platform24h.body;
  const call = vi.fn().mockResolvedValue(response);
  const install = vi.fn();
  const tabs = Array.from({ length: 3 }, () =>
    followPlatformCommits('test', { call } as unknown as Operations, install));
  try {
    const position = { height: '3', blockHash: 'block3' };
    observeMarketPayload('market.rankings.trending', {});
    await vi.advanceTimersByTimeAsync(60000);
    expect(call).not.toHaveBeenCalled();
    observeMarketPayload('market.trades.pool', { position });
    observeMarketPayload('market.stats.pool', { sourceUpperPosition: position });
    await vi.advanceTimersByTimeAsync(1000);
    expect(call).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledOnce();
    const key = localStorage.key(0)!;
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: localStorage.getItem(key) }));
    expect(install).toHaveBeenCalledTimes(4);
    observeMarketPayload('market.stats.pool', { sourceUpperPosition: position });
    await vi.advanceTimersByTimeAsync(60000);
    expect(call).toHaveBeenCalledTimes(1);
    observeMarketPayload('market.trades.pool', { position: { height: '4', blockHash: 'block4' } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(call).toHaveBeenCalledTimes(2);
  } finally {
    tabs.forEach(stop => stop());
  }
});

it.each(['during', 'after'])('wakes a stale footer read when stats arrive %s the first request', async timing => {
  vi.useFakeTimers();
  const response = v2Reads.responses.platform24h.body;
  const call = vi.fn()
    .mockResolvedValueOnce({ ...response, watermark: { height: '2' } })
    .mockResolvedValue({ ...response, watermark: { height: '3' } });
  const install = vi.fn();
  const stop = followPlatformCommits('test', { call } as unknown as Operations, install);
  try {
    const position = { height: '3', blockHash: 'block3' };
    observeMarketPayload('market.trades.pool', { position });
    if (timing === 'after') await vi.advanceTimersByTimeAsync(10);
    expect(call).toHaveBeenCalledOnce();
    expect(install).not.toHaveBeenCalled();
    observeMarketPayload('market.trades.pool', { position });
    observeMarketPayload('market.stats.pool', { sourceUpperPosition: position });
    await vi.advanceTimersByTimeAsync(0);
    expect(install).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(500);
    expect(call).toHaveBeenCalledTimes(2);
  } finally {
    stop();
  }
});
