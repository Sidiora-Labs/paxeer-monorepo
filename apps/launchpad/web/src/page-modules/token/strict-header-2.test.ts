import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { SdkClient, decodeV2Contract, type StreamTransportV2, type V2ContractTypes } from '@kindle/sdk';
import { projectPreviewStats } from '@/core/market/preview-stats';
import { MarketSession } from './market-session';
import type { Preview } from './trade-preview';
type Stats = V2ContractTypes['PoolStats']; type Trade = V2ContractTypes['Trade'];
const wire = JSON.parse(readFileSync(new URL('../../core/test-fixtures/market-production/core-api-wire.json', import.meta.url), 'utf8')) as { snapshot: { body: V2ContractTypes['TopicSnapshotReadResponse'] } };
const snapshot = decodeV2Contract('TopicSnapshot', wire.snapshot.body.data.snapshot);
const servedRow = decodeV2Contract('PoolStats', snapshot.topics.find(e => e.topic.includes('.stats.'))!.payload);
const tradeRow = decodeV2Contract('Trade', snapshot.topics.find(e => e.topic.includes('.trades.'))!.payload);
const pool = servedRow.poolAddress, token = '0x' + '2'.repeat(40), usdl = '0x' + '3'.repeat(40), H = (c: string) => '0x' + c.repeat(64);
const SUPPLY = 10n ** 27n, S0 = '13860000000000', S1 = '13870000000000', S2 = '13880000000000';
const position = (height: string, hash: string, logIndex: string) => ({ chainId: '125', height, blockHash: '0x' + height.padStart(64, '0'), transactionHash: hash, transactionIndex: '0', logIndex });
const stats = (height: string, hash: string, log: string, n: number, spot: string, index = '0'): Stats => decodeV2Contract('PoolStats', { ...servedRow, volume24hRaw: String(n * 1000000), buys24h: String(n), sells24h: '0', txCount24h: String(n), spotPriceWad: spot, spotPriceUsdlRaw: String(BigInt(spot) / 10n ** 12n), totalSupplyRaw: String(SUPPLY), circulatingSupplyRaw: String(SUPPLY / 2n), totalSupplyValuationUsdlRaw: String(BigInt(spot) * SUPPLY / 10n ** 30n), circulatingMarketCapUsdlRaw: '1', sourceUpperPosition: { ...position(height, hash, log), transactionIndex: index }, watermark: { ...servedRow.watermark, height, blockHash: '0x' + height.padStart(64, '0') } });
const row = (height: string, hash: string, log: string): Trade => decodeV2Contract('Trade', { ...tradeRow, eventId: `125:${hash}:${log}`, poolAddress: pool, side: 'buy', tokenAmountRaw: '70000000000000000000000', usdlAmountRaw: '1000000', position: position(height, hash, log) });
const early = (r: Trade, sequence: string, ordinal: string, priceWad: string, globalIndex = ''): Preview => ({ provisional: true, sequence, ordinal, globalIndex, poolAddress: pool, side: 'buy', sender: token, tokenAmountRaw: r.tokenAmountRaw, usdlAmountRaw: r.usdlAmountRaw, priceWad, recipient: null, recipientAttribution: 'unavailable', position: { ...r.position, logIndex: globalIndex || ordinal } } as Preview);
const source: StreamTransportV2 = { snapshot: async () => snapshot, connect: async () => ({ send() {}, close() {} }) };
const S = (p: ReturnType<typeof stats>) => `${Number(p.volume24hRaw) / 1e6}/${p.txCount24h}@${p.spotPriceWad!.slice(0, 4)}`;
const Q1 = row('101', H('b'), '3'), Q2 = row('101', H('d'), '7'), Q3 = row('101', H('e'), '9');
const q1 = early(Q1, '11', '1', S1, '3'), q2 = early(Q2, '11', '2', S2, '7'), q3 = early(Q3, '11', '3', S2, '9');
// The early transaction index is not the committed one (measured: early 1, committed 0). The global log index is.
test('t1 served up to Q1 (committed transaction 4, log 3): early Q2 with log 7 and early transaction 0 is not counted yet', () => {
  expect(S(projectPreviewStats(stats('101', H('b'), '3', 31, S1, '4'), [q2], token, 18))).toBe('32/32@1388'); });
test('t2 served up to Q2 (committed transaction 0, log 7): early Q1 with log 3 and early transaction 1 is counted already', () => {
  const e = { ...q1, position: { ...q1.position, transactionIndex: '1' } };
  expect(S(projectPreviewStats(stats('101', H('d'), '7', 32, S2, '0'), [e], token, 18))).toBe('32/32@1388'); });
test('t3 the stream saw Q2 before Q1, the block has Q1 (log 3) before Q2 (log 7), served up to Q1: Q2 is not counted yet', () => {
  const a = { ...q2, ordinal: '1' }, b = { ...q1, ordinal: '2' };
  expect(S(projectPreviewStats(stats('101', H('b'), '3', 31, S1, '4'), [a, b], token, 18))).toBe('32/32@1388'); });
test('t4 served up to Q2: Q1, Q2 counted, Q3 not', () => {
  expect(S(projectPreviewStats(stats('101', H('d'), '7', 32, S2, '5'), [q1, q2, q3], token, 18))).toBe('33/33@1388'); });
test('t5 every memory of early trades in the session is bounded', () => {
  const s = new MarketSession({} as SdkClient, pool, source);
  for (let i = 1; i <= 2500; i += 1) s.setProjectionPreviews([early(row(String(100 + i), '0x' + i.toString(16).padStart(64, '0'), '3'), String(i), '1', S1, '3')], true);
  for (const [name, value] of Object.entries(s)) if (value instanceof Map || value instanceof Set) expect([name, value.size <= 1000]).toEqual([name, true]); });
