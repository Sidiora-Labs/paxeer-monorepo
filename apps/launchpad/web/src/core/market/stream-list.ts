import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { V2TopicSnapshot } from '@kindle/sdk';
import { appendRankingPage } from '@/page-modules/token/market-session';
import type { RankingsResponse } from './use-rankings';
import type { StatsBatchResponse } from './use-stats-batch';

type Frame = V2TopicSnapshot['topics'][number];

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
    if (BigInt(previous.watermark.height) > BigInt(payload.watermark.height) ||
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
    if (BigInt(previous.height) > BigInt(payload.watermark.height) ||
        (previous.height === payload.watermark.height && BigInt(previous.projectionRevision) >= BigInt(payload.watermark.projectionRevision))) return true;
    items[index] = payload;
    cache.setQueryData(key, { ...current, data: { ...current.data, items } });
    return true;
  }
  return false;
}
