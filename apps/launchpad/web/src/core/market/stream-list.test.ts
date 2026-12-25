import { QueryClient } from '@tanstack/react-query';
import { decodeV2Contract, HttpError } from '@kindle/sdk';
import { expect, test } from 'vitest';
import { marketRetryPolicy } from '@/core/cache-policy';
import { queryKeys } from '@/core/query-keys';
import { ResourceRetryPace } from '@/core/retry-pace';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';
import { installListFrame, shareStatsBatch, shareRankings } from './stream-list';

test('committed stats replace the requested pool without regressing or accepting quarantine', () => {
  const cache = new QueryClient();
  const response = decodeV2Contract('StatsBatchResponse', v2Reads.responses.statsBatchReal.body);
  const row = response.data.items[0];
  const key = queryKeys.statsBatch('api', [row.poolAddress]);
  cache.setQueryData(key, response);
  const watermark = { ...row.watermark, height: '33963750' };
  const payload = { ...row, volume24hRaw: '987654321', watermark };
  const frame = { topic: 'market.stats.' + row.poolAddress, revision: '2', sequence: '2', watermark, payload };
  expect(installListFrame(cache, key, { ...frame, topic: 'market.stats.' + v2Reads.pools.unknown })).toBe(false);
  expect(installListFrame(cache, key, { ...frame, watermark: { ...watermark, integrity: 'quarantined' } })).toBe(false);
  expect(cache.getQueryData(key)).toBe(response);
  expect(installListFrame(cache, key, frame)).toBe(true);
  installListFrame(cache, key, { ...frame, payload: row, watermark: row.watermark });
  expect(cache.getQueryData<typeof response>(key)?.data.items[0]).toEqual(payload);
  cache.clear();
});

test('a stale snapshot cannot restore older stats after a streamed update', () => {
  const cache = new QueryClient();
  const response = decodeV2Contract('StatsBatchResponse', v2Reads.responses.statsBatchReal.body);
  const row = response.data.items[0];
  const key = queryKeys.statsBatch('api', [row.poolAddress]);
  cache.setQueryData(key, response);
  const newer = { ...row, volume24hRaw: '200000000', watermark: { ...row.watermark, projectionRevision: '3' } };
  const stale = { ...row, volume24hRaw: '100000000', watermark: { ...row.watermark, projectionRevision: '2' } };
  expect(installListFrame(cache, key, { topic: `market.stats.${row.poolAddress}`, revision: '3', sequence: '3', watermark: newer.watermark, payload: newer })).toBe(true);
  expect(installListFrame(cache, key, { topic: `market.stats.${row.poolAddress}`, revision: '2', sequence: '2', watermark: stale.watermark, payload: stale }, { snapshot: true, generatedAt: response.generatedAt })).toBe(true);
  expect(cache.getQueryData<typeof response>(key)?.data.items[0].volume24hRaw).toBe('200000000');
  cache.clear();
});

test('a ranking replacement respects the category and first page bound', () => {
  const cache = new QueryClient();
  const response = decodeV2Contract('RankingsResponse', v2Reads.responses.rankingsTrending.body);
  const key = queryKeys.rankings('api', 'trending', null, 1);
  cache.setQueryData(key, response);
  const payload = { ...response.data.snapshot, snapshotId: '7b6f2b4e-3c1d-4e2f-9a8b-1c2d3e4f5a6b' };
  const frame = { topic: 'market.rankings.trending', revision: '2', sequence: '2', watermark: payload.watermark, payload };
  expect(installListFrame(cache, key, { ...frame, topic: 'market.rankings.new' })).toBe(false);
  expect(installListFrame(cache, key, frame)).toBe(true);
  const installed = cache.getQueryData<typeof response>(key)!.data.snapshot;
  expect(installed.snapshotId).toBe(payload.snapshotId);
  expect(installed.items.length).toBeLessThanOrEqual(1);
  cache.clear();
});

test('a rate limit survives focus and invalidation until the full server delay', async () => {
  let now = 0;
  const pace = new ResourceRetryPace(() => now);
  const error = new HttpError(429, { code: 'RATE_LIMITED', message: 'Rate limited', retryAfterMs: 60000, retryable: true, requestId: '', fieldErrors: [], details: null });
  let calls = 0;
  const read = () => pace.read('rankings', async () => { if (++calls === 1) throw error; return 'recovered'; });
  await expect(read()).rejects.toBe(error);
  expect(marketRetryPolicy.retry(6, error)).toBe(true);
  expect(marketRetryPolicy.retryDelay(0, error)).toBe(60000);
  now = 59000;
  pace.resume();
  pace.retryNow(error);
  await expect(read()).rejects.toBe(error);
  expect(calls).toBe(1);
  now = 60000;
  await expect(read()).resolves.toBe('recovered');
  pace.clear();
});

test('a late REST batch keeps a streamed revision while advancing the other pool', async () => {
  const cache = new QueryClient();
  const response = decodeV2Contract('StatsBatchResponse', v2Reads.responses.statsBatchReal.body);
  const row = response.data.items[0];
  const other = { ...row, poolAddress: v2Reads.pools.unknown };
  const queryKey = queryKeys.statsBatch('api', [row.poolAddress, other.poolAddress]);
  cache.setQueryData(queryKey, { ...response, data: { items: [row, other] } });
  const watermark = { ...row.watermark, projectionRevision: String(BigInt(row.watermark.projectionRevision) + 1n) };
  const payload = { ...row, watermark, volume24hRaw: '987654321' };
  const advanced = { ...other, watermark, volume24hRaw: '123456789' };
  const pending = cache.fetchQuery({
    queryKey, structuralSharing: shareStatsBatch,
    queryFn: async () => ({ ...response, data: { items: [advanced, row] } }),
  });
  expect(installListFrame(cache, queryKey, {
    topic: 'market.stats.' + row.poolAddress, revision: '2', sequence: '2', watermark, payload,
  })).toBe(true);
  await pending;
  expect(cache.getQueryData<typeof response>(queryKey)?.data.items).toEqual([advanced, payload]);
  cache.clear();
});

test('a late ranking read cannot undo a streamed replacement at a higher block', async () => {
  const cache = new QueryClient();
  const response = decodeV2Contract('RankingsResponse', v2Reads.responses.rankingsTrending.body);
  const queryKey = queryKeys.rankings('api', 'trending', null, 1);
  cache.setQueryData(queryKey, response);
  const pending = cache.fetchQuery({ queryKey, structuralSharing: shareRankings, queryFn: async () => response });
  const snapshot = response.data.snapshot;
  const watermark = { ...snapshot.watermark, height: String(BigInt(snapshot.watermark.height) + 1n) };
  const payload = { ...snapshot, watermark, snapshotId: '7b6f2b4e-3c1d-4e2f-9a8b-1c2d3e4f5a6b' };
  expect(installListFrame(cache, queryKey, {
    topic: 'market.rankings.trending', revision: '2', sequence: '2', watermark, payload,
  })).toBe(true);
  await pending;
  expect(cache.getQueryData<typeof response>(queryKey)?.data.snapshot.snapshotId).toBe(payload.snapshotId);
  cache.clear();
});
