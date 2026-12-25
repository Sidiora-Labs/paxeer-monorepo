'use client';

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { readRetryFields } from '@/core/retry-fields';
import { rateLimitDelay } from '@/core/retry-pace';
import { dataApiUrl } from '@/core/sdk-config';
import { changeWindows, type ChangeWindow } from './pool-stats-display';
import type { PoolStats } from './use-stats-batch';
import type { Preview } from '@/page-modules/token/trade-preview';
import { previewAlreadyCounted } from './preview-stats';
import { later, type LiveFill } from './live-fill';

interface Activity {
  poolAddress: string;
  windowEnd: string;
  sourceUpperPosition: PoolStats['sourceUpperPosition'];
  usdlFeesRaw: string;
  tokenFeesRaw: string;
  windows: Record<ChangeWindow, { buys: string; sells: string; buyRaw: string; sellRaw: string }>;
}

export interface PoolActivityProjection {
  servedStats: PoolStats | null;
  previews: readonly Preview[];
  overlays: readonly LiveFill[];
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

interface Retained { data: Activity; checkedAt: number }
const retainedByClient = new WeakMap<object, Map<string, Retained>>();
const expiryMs = 60_000;

function retained(client: object, pool: string): Retained | undefined {
  const row = retainedByClient.get(client)?.get(pool.toLowerCase());
  return row && Date.now() - row.checkedAt < expiryMs ? row : undefined;
}

function record(client: object, pool: string, data: Activity) {
  let rows = retainedByClient.get(client);
  if (!rows) { rows = new Map(); retainedByClient.set(client, rows); }
  rows.set(pool.toLowerCase(), { data, checkedAt: Date.now() });
}

export function usePoolActivity(stats: PoolStats | null, projection?: PoolActivityProjection) {
  const client = useQueryClient();
  const served = projection?.servedStats ?? stats;
  const [clock, setClock] = useState(() => Date.now());
  const query = useQuery({
    queryKey: ['production-market', 'activity', stats?.poolAddress, stats?.windowEnd, stats?.sourceUpperPosition],
    enabled: !!stats?.sourceUpperPosition,
    staleTime: Infinity,
    gcTime: 30_000,
    retry: (_, error) => rateLimitDelay(error) !== null,
    retryDelay: (_, error) => rateLimitDelay(error) ?? 0,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      if (!stats || !served) throw new Error('No stats');
      const response = await fetch(dataApiUrl('/v2/pools/' + stats.poolAddress + '/activity'), { signal, headers: { 'X-Schema-Version': '2' } });
      if (response.status === 429) throw Object.assign(new Error('Activity busy'), { status: 429, ...await readRetryFields(response) });
      if (!response.ok) throw new Error('Activity unavailable');
      return checkedActivity(await response.json(), served);
    },
  });
  if (query.data && stats?.poolAddress) record(client, stats.poolAddress, query.data);
  const saved = stats?.poolAddress ? retained(client, stats.poolAddress) : undefined;
  useEffect(() => {
    if (!saved || query.data) return;
    const remaining = Math.max(1, expiryMs - (Date.now() - saved.checkedAt));
    const timer = window.setTimeout(() => setClock(Date.now()), remaining);
    return () => window.clearTimeout(timer);
  }, [query.data, saved]);
  void clock;
  return { ...query, data: query.data ?? saved?.data };
}

function identity(position: { transactionHash: string; logIndex: string }) {
  return position.transactionHash.toLowerCase() + ':' + position.logIndex;
}

const displayedByAnswer = new WeakMap<object, Map<ChangeWindow, { buy: bigint; sell: bigint }>>();
type ActivityResult = { buys: string | null; sells: string | null; volume: bigint | null; buy: bigint | null; sell: bigint | null; net: bigint | null };
const resultByAnswer = new WeakMap<object, Map<ChangeWindow, ActivityResult>>();

const exactByAnswer = new WeakMap<object, Map<ChangeWindow, { buy: bigint; sell: bigint }>>();

function calculate(stats: PoolStats | null, data: Activity | undefined, window: ChangeWindow, projection?: PoolActivityProjection) {
  const row = data?.windows[window];
  const day = window === '24h' ? stats : null;
  let buy = row ? BigInt(row.buyRaw) : null;
  let sell = row ? BigInt(row.sellRaw) : null;
  let addedLater = false;
  if (row && data && projection) {
    const counted = projection.overlays.map(fill => ({ ...fill.row.position, spotWad: fill.spotWad }));
    const seen = new Set<string>();
    for (const preview of projection.previews) {
      if (previewAlreadyCounted(preview, data.sourceUpperPosition, projection.previews, counted)) continue;
      const id = identity(preview.position);
      if (seen.has(id)) continue;
      seen.add(id);
      addedLater = true;
      if (preview.side === 'buy') buy! += BigInt(preview.usdlAmountRaw);
      else sell! += BigInt(preview.usdlAmountRaw);
    }
    for (const fill of projection.overlays) {
      if (!later(fill.row.position, data.sourceUpperPosition)) continue;
      const id = identity(fill.row.position);
      if (seen.has(id)) continue;
      seen.add(id);
      addedLater = true;
      if (fill.row.side === 'buy') buy! += BigInt(fill.row.usdlAmountRaw);
      else sell! += BigInt(fill.row.usdlAmountRaw);
    }
  }
  const volume = day ? BigInt(day.volume24hRaw) : buy !== null && sell !== null ? buy + sell : null;
  if (data && stats && window !== '24h' && later(stats.sourceUpperPosition, data.sourceUpperPosition) && !addedLater) {
    const previous = resultByAnswer.get(data)?.get(window);
    if (previous) return previous;
  }
  if (data && stats && later(stats.sourceUpperPosition, data.sourceUpperPosition) && !addedLater && buy !== null && sell !== null) {
    const previous = displayedByAnswer.get(data)?.get(window);
    if (previous) { buy = previous.buy; sell = previous.sell; }
  }
  if (buy !== null && sell !== null && volume !== null && data) {
    let exactRows = exactByAnswer.get(data);
    if (!exactRows) { exactRows = new Map(); exactByAnswer.set(data, exactRows); }
    if (buy + sell === volume) exactRows.set(window, { buy, sell });
    else if (day && exactRows.has(window)) {
      const exact = exactRows.get(window)!;
      buy = exact.buy;
      sell = exact.sell;
    }
  }
  if (data && buy !== null && sell !== null) {
    let rows = displayedByAnswer.get(data);
    if (!rows) { rows = new Map(); displayedByAnswer.set(data, rows); }
    rows.set(window, { buy, sell });
  }
  const result: ActivityResult = {
    buys: day?.buys24h ?? row?.buys ?? null,
    sells: day?.sells24h ?? row?.sells ?? null,
    volume,
    buy,
    sell,
    net: buy !== null && sell !== null ? buy - sell : null,
  };
  if (data) {
    let rows = resultByAnswer.get(data);
    if (!rows) { rows = new Map(); resultByAnswer.set(data, rows); }
    rows.set(window, result);
  }
  return result;
}

const activityResults: Array<{ stats: PoolStats | null; data: Activity | undefined; window: ChangeWindow; projection?: PoolActivityProjection; result: ReturnType<typeof calculate> }> = [];

export function windowActivity(stats: PoolStats | null, data: Activity | undefined, window: ChangeWindow, projection?: PoolActivityProjection) {
  const cached = activityResults.find(item => item.stats === stats && item.data === data && item.window === window && item.projection === projection);
  if (cached) return cached.result;
  const result = calculate(stats, data, window, projection);
  activityResults.unshift({ stats, data, window, projection, result });
  if (activityResults.length > 64) activityResults.pop();
  return result;
}
