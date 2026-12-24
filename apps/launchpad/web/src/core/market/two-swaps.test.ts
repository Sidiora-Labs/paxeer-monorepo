// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { SdkClient, decodeV2Contract, type StreamTransportV2, type V2ContractTypes } from '@kindle/sdk';
import type { Preview } from '@/page-modules/token/trade-preview';
import { MarketSession } from '@/page-modules/token/market-session';
import { execution, type StatsProjectionFill } from './live-fill';
import { compareProjectionFills, previewFill, projectPreviewStats } from './preview-stats';
import type { PoolStats } from './use-stats-batch';

type Trade = V2ContractTypes['Trade'];
const wire = JSON.parse(readFileSync('src/core/test-fixtures/market-production/core-api-wire.json', 'utf8')) as { snapshot: { body: V2ContractTypes['TopicSnapshotReadResponse'] } };
const snapshot = decodeV2Contract('TopicSnapshot', wire.snapshot.body.data.snapshot);
const servedRow = decodeV2Contract('PoolStats', snapshot.topics.find(entry => entry.topic.includes('.stats.'))!.payload);
const pool = servedRow.poolAddress, token = '0x' + '2'.repeat(40), usdl = '0x' + '3'.repeat(40);
const hash = '0x' + 'a'.repeat(64), otherHash = '0x' + 'b'.repeat(64);
const position = (logIndex: string, transactionHash = hash) => ({ chainId: '125', height: '101', blockHash: '0x' + '6'.repeat(64), transactionHash, transactionIndex: '0', logIndex });
const trade = (logIndex: string, transactionHash = hash): Trade => decodeV2Contract('Trade', { ...decodeV2Contract('Trade', snapshot.topics.find(entry => entry.topic.includes('.trades.'))!.payload), poolAddress: pool, tokenAmountRaw: '1', usdlAmountRaw: '1', position: position(logIndex, transactionHash) });
const preview = (row: Trade, priceWad: string, sequence: string): Preview => ({ provisional: true, sequence, ordinal: row.position.logIndex, globalIndex: row.position.logIndex, poolAddress: pool, side: 'buy', sender: token, tokenAmountRaw: row.tokenAmountRaw, usdlAmountRaw: row.usdlAmountRaw, priceWad, recipient: null, recipientAttribution: 'unavailable', position: row.position });
const stats = (spotPriceWad = '1000000000000000000'): PoolStats => ({ ...servedRow, sourceUpperPosition: position('0', otherHash), spotPriceWad, spotPriceUsdlRaw: String(BigInt(spotPriceWad) / 10n ** 12n), totalSupplyValuationUsdlRaw: '1000000000000000000000000000000000000', circulatingMarketCapUsdlRaw: '1000000000000000000000000000000000000' } as PoolStats);
const source: StreamTransportV2 = { snapshot: async () => snapshot, connect: async () => ({ send() {}, close() {} }) };
const session = () => {
  const value = new MarketSession({} as SdkClient, pool, source);
  (value as unknown as { waitingForTopics: boolean }).waitingForTopics = true;
  value.setPoolDetail(stats(), '2026-12-24T07:00:00.000Z');
  const reference = execution(trade('0', otherHash), '2026-12-24T07:00:00.000Z', token, 18, usdl);
  (value as unknown as { update(change: unknown): void }).update({ price: reference.price });
  return value;
};
const fill = (row: Trade, priceWad: string): StatsProjectionFill => {
  const value = previewFill(preview(row, priceWad, row.position.logIndex), token, 18);
  return { ...value, spotWad: BigInt(priceWad) };
};

test('same transaction fills compare by numeric log index and other transactions retain base ordering', () => {
  const first = fill(trade('9'), '900000000000000000'), second = fill(trade('10'), '1000000000000000000');
  expect(compareProjectionFills(first, second)).toBeLessThan(0);
  expect(compareProjectionFills(second, first)).toBeGreaterThan(0);
  expect(compareProjectionFills(first, first)).toBe(0);
  expect(compareProjectionFills(fill(trade('9', otherHash), '900000000000000000'), first)).toBe(0);
});

test.each([
  { order: ['10', '9'] as const, expected: '1000000000000000000' },
  { order: ['9', '10'] as const, expected: '1000000000000000000' },
])('MarketSession uses the second swap price for arrival order $order', ({ order, expected }) => {
  const value = session();
  const rows = order.map(log => trade(log));
  (value as unknown as { update(change: unknown): void }).update({ rows, stats: stats() });
  value.setProjectionPreviews(rows.map((row, index) => preview(row, row.position.logIndex === '9' ? '900000000000000000' : '1000000000000000000', String(index + 1))), true);
  const state = value.getSnapshot();
  expect(state.stats?.spotPriceWad).toBe(expected);
  expect(state.stats?.spotPriceUsdlRaw).toBe(expected);
  expect(state.stats?.circulatingMarketCapUsdlRaw).not.toBe(stats().circulatingMarketCapUsdlRaw);
});

test.each([
  { order: ['10', '9'] as const, expected: '1000000000000000000' },
  { order: ['9', '10'] as const, expected: '1000000000000000000' },
])('protected fills use the second swap spot price for order $order', ({ order, expected }) => {
  const rows = order.map(log => trade(log));
  // An earlier early trade of the same block, so the protected fills decide the price.
  const early = preview(trade('5', otherHash), '800000000000000000', '1');
  const result = projectPreviewStats(stats('700000000000000000'), [early], token, 18, [], rows.map(row => fill(row, row.position.logIndex === '9' ? '900000000000000000' : '1000000000000000000')));
  expect(result.spotPriceWad).toBe(expected);
});
