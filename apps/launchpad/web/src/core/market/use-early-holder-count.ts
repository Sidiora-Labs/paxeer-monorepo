'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useHolders, type HoldersPage } from './use-holders';
import { projectHolderPages } from './holders-early';
import type { PoolStats } from './pool-resolver';
import type { Preview } from '@/page-modules/token/trade-preview';

const RETENTION_MS = 30_000;
const CARRIED_TIMEOUT_MS = 10_000;

export interface EarlyHolderCountState {
  count: number | null;
  activePreviews: readonly Preview[];
  retained: readonly Preview[];
  projectedCount: number | null;
}

function previewKey(preview: Preview): string {
  return `${preview.position.transactionHash.toLowerCase()}:${preview.ordinal}`;
}

function validDecimal(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value);
}

function servedCount(stats: PoolStats | null): number | null {
  const raw = stats?.holderCount;
  if (typeof raw !== 'string' || !/^(0|[1-9][0-9]*)$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

function cachedPages(cache: ReturnType<typeof useQueryClient>, pool: string): HoldersPage[] {
  const pages = new Map<string | null, HoldersPage>();
  for (const query of cache.getQueryCache().getAll()) {
    const key = query.queryKey;
    if (key[0] !== 'production-market' || key[2] !== 'holders' || key[3] !== pool) continue;
    const page = query.state.data as HoldersPage | undefined;
    if (page) pages.set(typeof key[4] === 'string' ? key[4] : null, page);
  }
  const result: HoldersPage[] = [];
  const seen = new Set<string | null>();
  let cursor: string | null = null;
  while (!seen.has(cursor)) {
    seen.add(cursor);
    const page = pages.get(cursor);
    if (!page) break;
    result.push(page);
    cursor = page.nextCursor;
  }
  return result;
}

type HolderTracking = {
  pool: string;
  baseSupply: bigint | null;
  frameKey: string | null;
  seenStats: boolean;
  knownTrades: ReadonlySet<string>;
  contained: ReadonlySet<string>;
};

function emptyTracking(pool: string): HolderTracking {
  return { pool, baseSupply: null, frameKey: null, seenStats: false, knownTrades: new Set(), contained: new Set() };
}

function orderedTrades(retained: readonly Preview[], pool: string): Preview[] {
  const compare = (left: string, right: string) => {
    const x = BigInt(left), y = BigInt(right);
    return x === y ? 0 : x < y ? -1 : 1;
  };
  return [...retained].filter(preview => preview.poolAddress.toLowerCase() === pool).sort((a, b) => (
    compare(a.position.height, b.position.height)
    || compare(a.sequence, b.sequence)
    || compare(a.ordinal, b.ordinal)
  ));
}

function advanceTracking(
  before: HolderTracking,
  pool: string,
  statsHeight: bigint | null,
  supply: bigint | null,
  frameKey: string | null,
  trades: readonly Preview[],
  timedOut: ReadonlySet<string>,
): HolderTracking {
  if (before.pool !== pool) before = emptyTracking(pool);
  const ordered = orderedTrades(trades, pool);
  const knownTrades = new Set(before.knownTrades);
  const contained = new Set(before.contained);
  for (const preview of ordered) {
    const key = previewKey(preview);
    if (knownTrades.has(key)) continue;
    knownTrades.add(key);
    if (before.seenStats && statsHeight !== null && BigInt(preview.position.height) <= statsHeight) contained.add(key);
  }
  for (const key of timedOut) contained.add(key);

  let baseSupply = before.baseSupply;
  let nextFrameKey = before.frameKey;
  let seenStats = before.seenStats;
  if (statsHeight !== null && supply !== null && frameKey !== null && frameKey !== before.frameKey) {
    const pending = ordered.filter(preview => {
      const key = previewKey(preview);
      return BigInt(preview.position.height) <= statsHeight && !contained.has(key);
    });
    if (baseSupply === null) {
      baseSupply = supply;
      for (const preview of pending) contained.add(previewKey(preview));
    } else {
      const delta = supply - baseSupply;
      if (delta !== 0n) {
        let sum = 0n;
        let prefix = -1;
        for (let index = 0; index < pending.length; index += 1) {
          const preview = pending[index]!;
          const amount = BigInt(preview.tokenAmountRaw);
          sum += preview.side === 'buy' ? amount : -amount;
          if (sum === delta) {
            prefix = index;
            break;
          }
        }
        const end = prefix >= 0 ? prefix : pending.length - 1;
        for (let index = 0; index <= end; index += 1) contained.add(previewKey(pending[index]!));
        baseSupply = supply;
      }
    }
    nextFrameKey = frameKey;
    seenStats = true;
  }
  if (
    before.pool === pool
    && before.baseSupply === baseSupply
    && before.frameKey === nextFrameKey
    && before.seenStats === seenStats
    && before.knownTrades.size === knownTrades.size
    && before.contained.size === contained.size
    && [...knownTrades].every(key => before.knownTrades.has(key))
    && [...contained].every(key => before.contained.has(key))
  ) return before;
  return { pool, baseSupply, frameKey: nextFrameKey, seenStats, knownTrades, contained };
}

/** Shares one retained preview set and one projected count across the coin page surfaces. */
export function useEarlyHolderCount({ pool, liveStats, previews, enabled }: {
  pool: string;
  liveStats: PoolStats | null;
  previews: readonly Preview[];
  enabled: boolean;
}): EarlyHolderCountState {
  const cache = useQueryClient();
  const [cacheVersion, setCacheVersion] = useState(0);
  const [retained, setRetained] = useState<Preview[]>([]);
  const [retentionVersion, setRetentionVersion] = useState(0);
  const [missingAt] = useState(() => new Map<string, number>());
  const poolRef = useState(() => ({ value: pool.toLowerCase() }))[0];
  const observedData = useState(() => new WeakMap<object, unknown>())[0];
  const trackingRef = useState(() => ({ value: emptyTracking(pool.toLowerCase()) }))[0];
  const [timedOut, setTimedOut] = useState<ReadonlySet<string>>(() => new Set());

  const candidates = useMemo(() => {
    if (!enabled) return [];
    return previews.filter(preview => preview.poolAddress.toLowerCase() === pool.toLowerCase());
  }, [enabled, pool, previews]);

  useEffect(() => {
    const currentPool = pool.toLowerCase();
    if (poolRef.value !== currentPool) {
      poolRef.value = currentPool;
      missingAt.clear();
      setRetained([]);
      setTimedOut(new Set());
      return;
    }
    if (!enabled) {
      missingAt.clear();
      setRetained(current => current.length ? [] : current);
      return;
    }
    const now = Date.now();
    const next = new Map(retained.map(preview => [previewKey(preview), preview]));
    const seen = new Set<string>();
    let changed = false;
    let timingChanged = false;
    for (const preview of candidates) {
      const key = previewKey(preview);
      seen.add(key);
      if (next.get(key) !== preview) changed = true;
      next.set(key, preview);
      missingAt.delete(key);
    }
    for (const preview of retained) {
      const key = previewKey(preview);
      if (!seen.has(key) && !missingAt.has(key)) {
        missingAt.set(key, now);
        timingChanged = true;
      }
    }
    const values = [...next.values()];
    if (changed || values.length !== retained.length) setRetained(values);
    if (timingChanged) setRetentionVersion(version => version + 1);
  }, [candidates, enabled, missingAt, pool, poolRef, retained]);

  useEffect(() => {
    const due = [...missingAt.values()].reduce<number | null>((soonest, at) => soonest === null || at + RETENTION_MS < soonest ? at + RETENTION_MS : soonest, null);
    if (due === null) return;
    const timer = setTimeout(() => {
      const now = Date.now();
      const values = retained.filter(preview => {
        const at = missingAt.get(previewKey(preview));
        if (at !== undefined && now - at >= RETENTION_MS) {
          missingAt.delete(previewKey(preview));
          return false;
        }
        return true;
      });
      if (values.length !== retained.length) setRetained(values);
      else setRetentionVersion(version => version + 1);
    }, Math.max(0, due - Date.now()));
    return () => clearTimeout(timer);
  }, [missingAt, retained, retentionVersion]);

  const currentPool = pool.toLowerCase();
  const statsHeight = validDecimal(liveStats?.watermark.height) ? BigInt(liveStats.watermark.height) : null;
  const supply = validDecimal(liveStats?.circulatingSupplyRaw) ? BigInt(liveStats.circulatingSupplyRaw) : null;
  const frameKey = liveStats && validDecimal(liveStats.watermark.height) && validDecimal(liveStats.circulatingSupplyRaw)
    ? `${liveStats.watermark.height}:${liveStats.watermark.projectionRevision}:${liveStats.circulatingSupplyRaw}`
    : null;
  const nextTracking = useMemo(
    () => enabled
      ? advanceTracking(trackingRef.value, currentPool, statsHeight, supply, frameKey, retained, trackingRef.value.pool === currentPool ? timedOut : new Set())
      : trackingRef.value.pool === currentPool ? trackingRef.value : emptyTracking(currentPool),
    [currentPool, enabled, frameKey, retained, statsHeight, supply, timedOut, trackingRef],
  );
  trackingRef.value = nextTracking;

  const containedTrades = useMemo(
    () => retained.filter(preview => nextTracking.contained.has(previewKey(preview))),
    [nextTracking, retained],
  );
  const openTrades = useMemo(
    () => retained.filter(preview => !nextTracking.contained.has(previewKey(preview))),
    [nextTracking, retained],
  );
  const watching = enabled && openTrades.length > 0;

  const pendingTimeoutKeys = useMemo(() => {
    if (!watching || statsHeight === null) return '';
    return openTrades
      .filter(preview => BigInt(preview.position.height) <= statsHeight)
      .map(previewKey)
      .sort()
      .join(',');
  }, [openTrades, statsHeight, watching]);
  useEffect(() => {
    if (!pendingTimeoutKeys) return;
    const keys = pendingTimeoutKeys.split(',');
    const timer = setTimeout(() => {
      setTimedOut(previous => {
        const next = new Set(previous);
        for (const key of keys) next.add(key);
        return next;
      });
    }, CARRIED_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [pendingTimeoutKeys]);

  useEffect(() => {
    if (!watching) return;
    return cache.getQueryCache().subscribe(event => {
      const query = event.query;
      const key = query.queryKey;
      if (key[0] !== 'production-market' || key[2] !== 'holders' || key[3] !== pool.toLowerCase()) return;
      const data = query.state.data;
      if (data === undefined || observedData.get(query) === data) return;
      observedData.set(query, data);
      setCacheVersion(version => version + 1);
    });
  }, [cache, observedData, pool, watching]);

  const pages = useMemo(() => {
    void cacheVersion;
    void watching;
    return cachedPages(cache, pool.toLowerCase());
  }, [cache, cacheVersion, pool, watching]);
  const whole = pages.length > 0 && pages.at(-1)?.response?.data.coverage === 'complete' && pages.at(-1)?.nextCursor === null;
  const served = servedCount(liveStats);
  const listCaughtUp = statsHeight !== null && pages.length > 0 && pages.every(page => {
    const height = page.response?.watermark?.height;
    return validDecimal(height) && BigInt(height) >= statsHeight;
  });
  const containedProjection = useMemo(() => projectHolderPages(pages, containedTrades, pool), [containedTrades, pages, pool]);
  const containedCount = containedProjection.pages.flatMap(page => page.rows)
    .filter(row => /^(0|[1-9][0-9]*)$/.test(row.balanceRaw) && BigInt(row.balanceRaw) > 0n).length;
  const listCanDecide = whole && (listCaughtUp || (served !== null && containedCount === served));
  const shouldRead = watching && !listCanDecide && (pages.length === 0 || (whole && !listCaughtUp && served !== null && containedCount !== served));
  const liveRevision = shouldRead ? liveStats?.watermark.projectionRevision : undefined;
  useHolders(pool, null, liveRevision, shouldRead ? liveStats?.watermark.height : undefined, { enabled: shouldRead });
  const projectedCount = openTrades.length > 0 && served !== null && listCanDecide
    ? projectHolderPages(pages, retained, pool).pages.flatMap(page => page.rows)
      .filter(row => /^(0|[1-9][0-9]*)$/.test(row.balanceRaw) && BigInt(row.balanceRaw) > 0n).length
    : null;
  return { count: projectedCount ?? served, activePreviews: retained, retained, projectedCount };
}
