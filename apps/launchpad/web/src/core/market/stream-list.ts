import { replaceEqualDeep, type QueryClient, type QueryKey } from '@tanstack/react-query';
import type { V2TopicSnapshot } from '@kindle/sdk';
import { appendRankingPage } from '@/page-modules/token/market-session';
import type { RankingsResponse } from './use-rankings';
import type { StatsBatchResponse } from './use-stats-batch';

type Frame = V2TopicSnapshot['topics'][number];

type Watermark = StatsBatchResponse['data']['items'][number]['watermark'];

function older(next: Watermark, current: Watermark) {
  return BigInt(next.height) < BigInt(current.height) ||
    (next.height === current.height && BigInt(next.projectionRevision) < BigInt(current.projectionRevision));
}

// React Query calls structuralSharing at commit time, including when a REST
// read finishes after a stream write. Each pool advances independently.
export function shareStatsBatch(oldData: unknown, newData: unknown) {
  const current = oldData as StatsBatchResponse | undefined;
  const next = newData as StatsBatchResponse;
  if (!current) return next;
  const rows = new Map(current.data.items.map(row => [row.poolAddress.toLowerCase(), row]));
  const items = next.data.items.map(row => {
    const previous = rows.get(row.poolAddress.toLowerCase());
    return previous && older(row.watermark, previous.watermark) ? previous : row;
  });
  return replaceEqualDeep(current, { ...next, data: { ...next.data, items } });
}

export function shareRankings(oldData: unknown, newData: unknown) {
  const current = oldData as RankingsResponse | undefined;
  const next = newData as RankingsResponse;
  if (current && older(next.data.snapshot.watermark, current.data.snapshot.watermark)) return current;
  return replaceEqualDeep(current, next);
}

// The SDK validates stream payloads. Also check the requested identity and
// projection height before replacing any rows in an existing REST envelope.
export function installListFrame(cache: QueryClient, key: QueryKey, frame: Frame): boolean {
  const { topic, payload, watermark } = frame;
  if (!payload || watermark?.integrity === 'quarantined') return false;
  if (key[2] === 'rankings' && 'category' in payload && 'replace' in payload &&
      topic === `market.rankings.${key[3]}` && payload.category === key[3] && key[4] === null) {
    const current = cache.getQueryData<RankingsResponse>(key);
    if (!current || current.nextCursor || payload.watermark.integrity === 'quarantined') return false;
    const previous = current.data.snapshot;
    if (older(payload.watermark, previous.watermark) ||
        previous.snapshotId === payload.snapshotId) return true;
    const limit = Number(key[5]);
    const page = appendRankingPage(null, {
      ...current, generatedAt: payload.computedAt, revision: frame.revision, watermark: payload.watermark,
      data: { snapshot: payload },
    });
    if (payload.items.length > limit) {
      page.data.snapshot = { ...payload, truncated: true, items: [...payload.items].sort((a,b) => a.rank - b.rank).slice(0, limit) };
    }
    cache.setQueryData(key, page);
    return true;
  }
  if (key[2] === 'stats-batch' && 'volume24hRaw' in payload && 'poolAddress' in payload) {
    const pool = payload.poolAddress.toLowerCase();
    if (!key.slice(3).includes(pool) || topic !== 'market.stats.' + pool || payload.watermark.integrity === 'quarantined') return false;
    const current = cache.getQueryData<StatsBatchResponse>(key);
    if (!current) return false;
    const items = [...current.data.items];
    const index = items.findIndex(item => item.poolAddress.toLowerCase() === pool);
    if (index < 0) return false;
    const previous = items[index].watermark;
    if (older(payload.watermark, previous) ||
        (previous.height === payload.watermark.height && previous.projectionRevision === payload.watermark.projectionRevision)) return true;
    items[index] = payload;
    cache.setQueryData(key, { ...current, data: { ...current.data, items } });
    return true;
  }
  return false;
}
