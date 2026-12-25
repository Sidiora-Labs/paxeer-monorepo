import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { SdkClient, decodeV2Contract, type StreamTransportV2, type V2ContractTypes } from '@kindle/sdk';
import { execution, markPrice } from '@/core/market/live-fill';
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
class Page {
  s = new MarketSession({} as SdkClient, pool, source); log: string[] = []; list: Preview[] = []; renders = 0;
  constructor() { this.s.subscribe(() => { this.renders += 1; }); this.up({ stats: stats('100', H('a'), '5', 30, S0) }); this.snap(); }
  up(c: unknown) { (this.s as unknown as { update(c: unknown): void }).update(c); }
  // exactly what token-market-layout does
  snap() { const st = this.s.getSnapshot().stats!; const o = this.s.getProjectionOverlays();
    const p = projectPreviewStats(st, this.list, token, 18, o.map(f => ({ ...f.row.position, spotWad: f.spotWad })), o);
    const line = `${Number(p.volume24hRaw) / 1e6}/${p.txCount24h}@${p.spotPriceWad!.slice(0, 4)}`; if (this.log.at(-1) !== line) this.log.push(line); }
  early(...l: Preview[]) { this.list = l; this.snap(); this.s.setProjectionPreviews(l, true); this.snap(); return this; }
  commit(r: Trade) { this.up({ rows: [r, ...this.s.getSnapshot().rows], fill: execution(r, '2026-12-24T07:00:00.000Z', token, 18, usdl) }); this.snap(); return this; }
  receipt(r: Trade, wad: string) { const f = execution(r, '2026-12-24T07:00:00.000Z', token, 18, usdl); f.spotWad = BigInt(wad); f.price = markPrice(f.price, wad); this.s.receipt(f); this.snap(); return this; }
  stats(...a: Parameters<typeof stats>) { this.up({ stats: stats(...a) }); this.snap(); return this; }
}
const P1 = row('101', H('b'), '3'), P2 = row('102', H('c'), '0'), Q1 = row('101', H('b'), '3'), Q2 = row('101', H('d'), '7');
const e1 = early(P1, '11', '1', S1), e2 = early(P2, '12', '1', S2), q1 = early(Q1, '11', '1', S1), q2 = early(Q2, '11', '2', S2);
const start = '30/30@1386';

test('s1 early, committed row, early gone, stats 6 s later', () => {
  expect(new Page().early(e1).commit(P1).early().stats('101', H('b'), '3', 31, S1).log).toEqual([start, '31/31@1387']); });
test('s2 committed row first, then early, early gone, stats', () => {
  expect(new Page().commit(P1).early(e1).early().stats('101', H('b'), '3', 31, S1).log).toEqual([start, '31/31@1387']); });
test('s3 own receipt P2, then early P1 and P2 with an early index unlike the log index', () => {
  expect(new Page().receipt(P2, S2).early(e1, e2).commit(P1).early().stats('102', H('c'), '0', 32, S2).log).toEqual([start, '31/31@1388', '32/32@1388']); });
test('s4 early P1 and P2, then the own receipt of P2', () => {
  expect(new Page().early(e1, e2).receipt(P2, S2).log).toEqual([start, '32/32@1388']); });
test('s5 one block: early Q1 Q2, commit Q1, commit Q2, early gone, stats', () => {
  expect(new Page().early(q1, q2).commit(Q1).commit(Q2).early().stats('101', H('d'), '7', 32, S2).log).toEqual([start, '32/32@1388']); });
test('s6 two blocks: early P1 P2, commit P1, stats P1, commit P2, early gone, stats P2', () => {
  expect(new Page().early(e1, e2).commit(P1).stats('101', H('b'), '3', 31, S1).commit(P2).early().stats('102', H('c'), '0', 32, S2).log).toEqual([start, '32/32@1388']); });
test('s7 early, gone, never committed', () => { expect(new Page().early(e1).early().log).toEqual([start, '31/31@1387', start]); });
test('s8 globalIndex filled before and after the commit', () => {
  const g = early(P1, '11', '1', S1, '3');
  expect(new Page().early(e1).early(g).commit(P1).early(g).early().stats('101', H('b'), '3', 31, S1).log).toEqual([start, '31/31@1387']);
  expect(new Page().early(e1).commit(P1).early(g).early().stats('101', H('b'), '3', 31, S1).log).toEqual([start, '31/31@1387']); });
test('s9 an equal set of early trades renders nothing new', () => {
  const p = new Page().early(e1); const st = p.s.getSnapshot(), n = p.renders; p.s.setProjectionPreviews([{ ...e1 }], true); expect(p.renders).toBe(n); expect(p.s.getSnapshot()).toBe(st); });
test('s10 flag off: the same stats object and no early price in a committed row', () => {
  const p = new Page(); const st = p.s.getSnapshot().stats; p.s.setProjectionPreviews([e1], false); expect(p.s.getSnapshot().stats).toBe(st); p.commit(P1); expect(p.s.getSnapshot().stats!.volume24hRaw).toBe('30000000'); });
// The stream's transaction index and the committed one need not agree.
const at = (r: Trade, transactionIndex: string): Trade => ({ ...r, position: { ...r.position, transactionIndex } });
test('s11 as s5, the committed rows carry transaction index 4 and 5, the early ones 0', () => {
  expect(new Page().early(q1, q2).commit(at(Q1, '4')).commit(at(Q2, '5')).early().stats('101', H('d'), '7', 32, S2, '5').log).toEqual([start, '32/32@1388']); });
test('s12 as s5, one early trade leaves the list as soon as its row is committed', () => {
  expect(new Page().early(q1, q2).commit(at(Q1, '4')).early(q2).commit(at(Q2, '5')).early().stats('101', H('b'), '3', 31, S1, '4').stats('101', H('d'), '7', 32, S2, '5').log).toEqual([start, '32/32@1388']); });
