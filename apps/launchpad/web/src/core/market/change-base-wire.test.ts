import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { decodeV2Contract, type V2ContractTypes } from '@kindle/sdk';
import wire from '@/core/test-fixtures/market-production/core-api-wire.json';
import { installListFrame } from './stream-list';
import { statsByPool } from './use-stats-batch';
import { projectPreviewStats } from './preview-stats';
import { buildExploreRow } from '@/widgets/explore/use-explore-rows';

type PoolStats = V2ContractTypes['PoolStats'] & {
  priceChangeBaseWad5m?: string;
  priceChangeBaseWad1h?: string;
  priceChangeBaseWad6h?: string;
  priceChangeBaseWad24h?: string;
};

const bases = {
  priceChangeBaseWad5m: '10000000000000',
  priceChangeBaseWad1h: '10000000000000',
  priceChangeBaseWad6h: '10000000000000',
  priceChangeBaseWad24h: '10000000000000',
};

function withBases(stats: V2ContractTypes['PoolStats']): PoolStats {
  return { ...stats, ...bases };
}

describe('price change bases stay on every stats path', () => {
  it('keeps the four fields through SDK frames, snapshots, batches, list cache and ranking joins', () => {
    const source = decodeV2Contract('PoolStats', wire.stats.body.data.stats);
    const row = withBases(source);
    const decodedFrame = decodeV2Contract('StreamEvent', {
      topic: `market.stats.${row.poolAddress}`,
      eventId: 'base-frame',
      occurredAt: '2026-10-14T08:12:36.000Z',
      coalesced: false,
      sourceSequenceFirst: null,
      sourceSequenceLast: null,
      revision: '2',
      sequence: '2',
      watermark: row.watermark,
      payload: row,
    });
    expect(decodedFrame.payload).toMatchObject(bases);

    const snapshot = decodeV2Contract('TopicSnapshot', {
      ...wire.snapshot.body.data.snapshot,
      topics: wire.snapshot.body.data.snapshot.topics.map(topic => topic.topic === `market.stats.${row.poolAddress}`
        ? { ...topic, payload: row }
        : topic),
    });
    expect(snapshot.topics.find(topic => topic.topic === `market.stats.${row.poolAddress}`)?.payload).toMatchObject(bases);

    const batch = decodeV2Contract('StatsBatchResponse', {
      ...wire.v2Reads.responses.statsBatch.body,
      data: { ...wire.v2Reads.responses.statsBatch.body.data, items: [row] },
    });
    const byPool = statsByPool(batch);
    expect((byPool.get(row.poolAddress) as PoolStats | undefined)?.priceChangeBaseWad24h).toBe(bases.priceChangeBaseWad24h);

    const cache = new QueryClient();
    const key = ['production-market', 'http://fixture.invalid', 'stats-batch', row.poolAddress] as const;
    cache.setQueryData(key, batch);
    installListFrame(cache, key, {
      topic: `market.stats.${row.poolAddress}`,
      revision: '3',
      sequence: '3',
      watermark: row.watermark,
      payload: row,
    });
    expect(cache.getQueryData<typeof batch>(key)?.data.items[0]).toMatchObject(bases);

    const ranking = decodeV2Contract('RankingsResponse', {
      ...wire.v2Reads.responses.rankingsTrending.body,
      data: { snapshot: { ...wire.v2Reads.responses.rankingsTrending.body.data.snapshot, items: [{ ...wire.v2Reads.responses.rankingsTrending.body.data.snapshot.items[0], poolAddress: row.poolAddress }] } },
    });
    const ranked = ranking.data.snapshot.items[0];
    const exploreRow = buildExploreRow({ poolAddress: ranked.poolAddress, rank: ranked.rank, stats: byPool.get(ranked.poolAddress) ?? null, metadata: null, now: Date.parse(row.windowEnd) });
    expect(exploreRow.poolAddress).toBe(row.poolAddress);
    expect(byPool.get(ranked.poolAddress)).toMatchObject(bases);
  });

  it('does not move a list preview change when the served frame for that trade arrives', () => {
    const served = withBases(decodeV2Contract('PoolStats', wire.stats.body.data.stats));
    const height = (BigInt(served.sourceUpperPosition.height) + 1n).toString();
    const preview = {
      provisional: true as const,
      sequence: '10',
      ordinal: '0',
      globalIndex: '0',
      poolAddress: served.poolAddress,
      side: 'buy' as const,
      sender: '0x' + '1'.repeat(40),
      tokenAmountRaw: '1',
      usdlAmountRaw: '1',
      recipient: null,
      recipientAttribution: 'unavailable' as const,
      priceWad: '11000000000000',
      position: {
        chainId: '125' as const,
        height,
        transactionHash: '0x' + '2'.repeat(64),
        transactionIndex: '0',
        logIndex: '0',
      },
    };
    const token = '0x' + '3'.repeat(40);
    const projected = projectPreviewStats(served, [preview], token, 18);
    const servedAfter = {
      ...served,
      spotPriceWad: preview.priceWad,
      sourceUpperPosition: { ...preview.position, blockHash: '0x' + '4'.repeat(64) },
      priceChangeBps24h: projected.priceChangeBps24h,
    } as PoolStats;
    const reconciled = projectPreviewStats(servedAfter, [preview], token, 18);
    expect(reconciled.priceChangeBps24h).toBe(projected.priceChangeBps24h);
    expect(reconciled).toMatchObject(bases);
  });
});
