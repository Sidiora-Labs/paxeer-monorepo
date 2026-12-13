'use client';

import { useQuery } from '@tanstack/react-query';
import { readRetryFields } from '@/core/retry-fields';
import { rateLimitDelay } from '@/core/retry-pace';
import { dataApiUrl } from '@/core/sdk-config';
import { changeWindows, type ChangeWindow } from './pool-stats-display';
import type { PoolStats } from './use-stats-batch';

interface Activity {
  poolAddress: string;
  windowEnd: string;
  sourceUpperPosition: PoolStats['sourceUpperPosition'];
  usdlFeesRaw: string;
  tokenFeesRaw: string;
  windows: Record<ChangeWindow, { buys: string; sells: string; buyRaw: string; sellRaw: string }>;
}

const unsigned = (value: unknown) => typeof value === 'string' && /^(0|[1-9][0-9]{0,155})$/.test(value);

export function checkedActivity(data: Activity, stats: PoolStats) {
  const pos = stats.sourceUpperPosition;
  if (data.poolAddress !== stats.poolAddress || data.windowEnd !== stats.windowEnd ||
      !pos || !data.sourceUpperPosition ||
      (Object.keys(pos) as (keyof typeof pos)[]).some(key => pos[key] !== data.sourceUpperPosition[key]) ||
      !unsigned(data.usdlFeesRaw) || !unsigned(data.tokenFeesRaw)) throw new Error('Activity snapshot changed');
  for (const window of changeWindows) {
    const row = data.windows[window];
    if (!row || ![row.buys, row.sells, row.buyRaw, row.sellRaw].every(unsigned)) throw new Error('Incomplete activity');
  }
  const day = data.windows['24h'];
  if (day.buys !== stats.buys24h || day.sells !== stats.sells24h ||
      BigInt(day.buyRaw) + BigInt(day.sellRaw) !== BigInt(stats.volume24hRaw)) throw new Error('Activity totals changed');
  return data;
}

export function usePoolActivity(stats: PoolStats | null) {
  return useQuery({
    queryKey: ['production-market', 'activity', stats?.poolAddress, stats?.windowEnd, stats?.sourceUpperPosition],
    enabled: !!stats?.sourceUpperPosition,
    staleTime: Infinity,
    gcTime: 30_000,
    // A missing optional endpoint must not retry on every observer or focus.
    retry: (_, error) => rateLimitDelay(error) !== null,
    retryDelay: (_, error) => rateLimitDelay(error) ?? 0,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      if (!stats) throw new Error('No stats');
      const response = await fetch(dataApiUrl('/v2/pools/' + stats.poolAddress + '/activity'), { signal, headers: { 'X-Schema-Version': '2' } });
      if (response.status === 429) throw Object.assign(new Error('Activity busy'), { status: 429, ...await readRetryFields(response) });
      if (!response.ok) throw new Error('Activity unavailable');
      return checkedActivity(await response.json(), stats);
    },
  });
}

export function windowActivity(stats: PoolStats | null, data: Activity | undefined, window: ChangeWindow) {
  const row = data?.windows[window];
  const day = window === '24h' ? stats : null;
  const buy = row ? BigInt(row.buyRaw) : null;
  const sell = row ? BigInt(row.sellRaw) : null;
  return {
    buys: day?.buys24h ?? row?.buys ?? null,
    sells: day?.sells24h ?? row?.sells ?? null,
    volume: day ? BigInt(day.volume24hRaw) : buy !== null && sell !== null ? buy + sell : null,
    buy, sell, net: buy !== null && sell !== null ? buy - sell : null,
  };
}
