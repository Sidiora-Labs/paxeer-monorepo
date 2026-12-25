import { describe, expect, it, vi } from 'vitest';
import { TradePreviewLayer } from './trade-preview-layer';
import type { Preview } from '@/page-modules/token/trade-preview';

const make = (hash: string, ordinal: string, sequence: string, price: string, height = '10', globalIndex = ''): Preview => ({
  provisional: true, sequence, priceWad: price, ordinal, globalIndex,
  poolAddress: '0x' + '1'.repeat(40), side: 'buy', sender: '0x' + '2'.repeat(40),
  tokenAmountRaw: '1', usdlAmountRaw: '1000000', recipient: null, recipientAttribution: 'unavailable',
  position: { chainId: '125', transactionHash: hash, height, transactionIndex: '0', logIndex: globalIndex || ordinal },
});
const candle = (start: string, hash = '0x' + 'f'.repeat(64), height = '10', logIndex = '0') => ({ start, lastPosition: { transactionHash: hash, height, logIndex } });
const base = { time: 60_000, open: 2, high: 3, low: 1, close: 2.5, volume: 4 };

describe('TradePreviewLayer', () => {
  it('keeps identity when globalIndex is filled and expires each withdrawal independently', () => {
    vi.useFakeTimers();
    const layer = new TradePreviewLayer();
    const first = make('0x' + 'a'.repeat(64), '1', '1', '4000000000000000000');
    const second = make('0x' + 'b'.repeat(64), '1', '2', '5000000000000000000');
    layer.set([first, second], 1000);
    layer.set([{ ...first, globalIndex: '7' }], 1200);
    expect(layer.previews(1200)).toHaveLength(2);
    layer.set([], 2000);
    expect(layer.nextDue()).toBe(2700);
    layer.expire(2700);
    expect(layer.previews(2700).map((item) => item.position.transactionHash)).toEqual([first.position.transactionHash]);
    vi.useRealTimers();
  });

  it('widens the committed candle, then starts a later bucket from its close', () => {
    const layer = new TradePreviewLayer({ now: () => 65_000 });
    const early = make('0x' + 'a'.repeat(64), '1', '1', '4000000000000000000');
    layer.set([early], 65_000);
    const bars = layer.bars(candle('1970-01-01T00:01:00.000Z', undefined, '9'), base, '1m', 65_000, (item) => Number(BigInt(item.priceWad)) / 1e18);
    expect(bars[0]).toEqual({ time: 60_000, open: 2, high: 4, low: 1, close: 4, volume: 5 });
    const later = make('0x' + 'b'.repeat(64), '1', '2', '5000000000000000000');
    layer.set([early, later], 125_000);
    const next = layer.bars(candle('1970-01-01T00:01:00.000Z', undefined, '9'), base, '1m', 125_000, (item) => Number(BigInt(item.priceWad)) / 1e18);
    expect(next.at(-1)?.time).toBe(120_000);
    expect(next.at(-1)?.open).toBe(4);
  });

  it('leaves a preview out when its bucket is older than the latest candle', () => {
    const layer = new TradePreviewLayer();
    const old = make('0x' + 'a'.repeat(64), '1', '1', '4000000000000000000');
    layer.set([old], 65_000);
    expect(layer.bars(candle('1970-01-01T00:02:00.000Z'), base, '1m', 65_000, () => 4)).toEqual([]);
  });

  it('keeps the later provisional close when an older row leaves first', () => {
    const layer = new TradePreviewLayer();
    const older = make('0x' + 'a'.repeat(64), '1', '1', '4000000000000000000');
    const newer = make('0x' + 'b'.repeat(64), '1', '2', '5000000000000000000');
    layer.set([older, newer], 65_000);
    layer.set([newer], 66_000);
    expect(layer.bars(candle('1970-01-01T00:01:00.000Z'), base, '1m', 66_000, item => Number(BigInt(item.priceWad)) / 1e18)[0]?.close).toBe(5);
  });

  it('orders two same-block rows by sequence and ordinal without global indexes', () => {
    const layer = new TradePreviewLayer();
    const first = make('0x' + 'a'.repeat(64), '1', '1', '4000000000000000000');
    const second = make('0x' + 'a'.repeat(64), '2', '2', '5000000000000000000');
    layer.set([first, second], 65_000);
    expect(layer.contains({ lastPosition: { height: '10', logIndex: '0', transactionHash: first.position.transactionHash } }, second)).toBe(false);
  });

  it('does not count volume for a preview whose value cannot be displayed', () => {
    const layer = new TradePreviewLayer();
    const good = make('0x' + 'a'.repeat(64), '1', '1', '4000000000000000000');
    const bad = make('0x' + 'b'.repeat(64), '2', '2', '5000000000000000000');
    layer.set([good, bad], 65_000);
    const bar = layer.bars(candle('1970-01-01T00:01:00.000Z'), base, '1m', 65_000, item => item === bad ? undefined : 4)[0];
    expect(bar?.volume).toBe(5);
  });
});
