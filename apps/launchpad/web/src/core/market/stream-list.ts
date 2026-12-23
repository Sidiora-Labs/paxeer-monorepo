import { replaceEqualDeep, type QueryClient, type QueryKey } from '@tanstack/react-query';
import type { V2TopicSnapshot } from '@kindle/sdk';
import { appendRankingPage } from '@/page-modules/token/market-session';
import type { RankingsResponse } from './use-rankings';
import type { StatsBatchResponse } from './use-stats-batch';

type Frame = V2TopicSnapshot['topics'][number];

type Watermark = StatsBatchResponse['data']['items'][number]['watermark'];
type InstallFrameOptions = { snapshot?: boolean; generatedAt?: string };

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
  if (Date.parse(next.generatedAt) < Date.parse(current.generatedAt)) return current;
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
export function installListFrame(cache: QueryClient, key: QueryKey, frame: Frame, options: InstallFrameOptions = {}): boolean {
  const { topic, payload, watermark } = frame;
  if (!payload || watermark?.chainId !== '125' || watermark?.integrity === 'quarantined') return false;
  if (key[2] === 'rankings' && 'category' in payload && 'replace' in payload &&
      topic === `market.rankings.${key[3]}` && payload.category === key[3] && key[4] === null) {
    const current = cache.getQueryData<RankingsResponse>(key);
    if (!current || current.nextCursor || payload.watermark.integrity === 'quarantined') return false;
    const previous = current.data.snapshot;
    if (options.snapshot && options.generatedAt && Date.parse(options.generatedAt) < Date.parse(current.generatedAt)) return false;
    if (BigInt(payload.watermark.height) < BigInt(previous.watermark.height)) return false;
    if (previous.watermark.height === payload.watermark.height && previous.watermark.blockHash.toLowerCase() !== payload.watermark.blockHash.toLowerCase()) return false;
    if ((older(payload.watermark, previous.watermark) && !options.snapshot) || (!options.snapshot && previous.snapshotId === payload.snapshotId)) return true;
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
    if (options.snapshot && options.generatedAt && Date.parse(options.generatedAt) < Date.parse(current.generatedAt)) return false;
    const sameBlock = previous.height === payload.watermark.height;
    if (older(payload.watermark, previous) && !options.snapshot) return true;
    if (sameBlock && previous.blockHash.toLowerCase() !== payload.watermark.blockHash.toLowerCase()) return false;
    if (older(payload.watermark, previous) && BigInt(payload.watermark.height) < BigInt(previous.height)) return false;
    if (!options.snapshot && sameBlock && previous.projectionRevision === payload.watermark.projectionRevision) return true;
    items[index] = payload;
    cache.setQueryData(key, { ...current, generatedAt: options.generatedAt ?? current.generatedAt, revision: frame.revision, watermark: frame.watermark, data: { ...current.data, items } });
    return true;
  }
  return false;
}
