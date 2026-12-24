'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useHolders, type HoldersPage } from './use-holders';
import { projectHolderPages } from './holders-early';
import type { PoolStats } from './pool-resolver';
import type { Preview } from '@/page-modules/token/trade-preview';

const RETENTION_MS = 30_000;

export interface EarlyHolderCountState {
  count: number | null;
  activePreviews: readonly Preview[];
  retained: readonly Preview[];
  projectedCount: number | null;
}

function previewKey(preview: Preview): string {
  return `${preview.position.transactionHash.toLowerCase()}:${preview.ordinal}`;
}

function validHeight(value: unknown): value is string {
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

  const countPreviews = useMemo(() => {
    const servedHeight = validHeight(liveStats?.watermark.height) ? BigInt(liveStats.watermark.height) : null;
    return retained.filter(preview => !servedHeight || BigInt(preview.position.height) > servedHeight);
  }, [liveStats?.watermark.height, retained]);
  const watching = enabled && countPreviews.length > 0;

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
  const projected = useMemo(() => projectHolderPages(pages, countPreviews, pool), [countPreviews, pages, pool]);
  const served = servedCount(liveStats);
  const baseCount = pages.flatMap(page => page.rows).filter(row => /^(0|[1-9][0-9]*)$/.test(row.balanceRaw) && BigInt(row.balanceRaw) > 0n).length;
  const statsHeight = validHeight(liveStats?.watermark.height) ? BigInt(liveStats!.watermark.height) : null;
  const listCaughtUp = statsHeight !== null && pages.length > 0 && pages.every(page => {
    const height = page.response?.watermark?.height;
    return validHeight(height) && BigInt(height) >= statsHeight;
  });
  const listCanDecide = whole && (listCaughtUp || (served !== null && baseCount === served));
  const shouldRead = watching && !listCanDecide && (pages.length === 0 || (whole && !listCaughtUp && served !== null && baseCount !== served));
  const liveRevision = shouldRead ? liveStats?.watermark.projectionRevision : undefined;
  useHolders(pool, null, liveRevision, shouldRead ? liveStats?.watermark.height : undefined, { enabled: shouldRead });
  const projectedCount = listCanDecide && countPreviews.length > 0
    ? projected.pages.flatMap(page => page.rows).filter(row => /^(0|[1-9][0-9]*)$/.test(row.balanceRaw) && BigInt(row.balanceRaw) > 0n).length
    : null;
  return { count: projectedCount ?? served, activePreviews: retained, retained, projectedCount };
}
