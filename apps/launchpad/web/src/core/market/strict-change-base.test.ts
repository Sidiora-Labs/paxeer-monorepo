import { describe, expect, it } from 'vitest';
import type { V2ContractTypes } from '@kindle/sdk';
import { projectStats, type StatsProjectionFill } from './live-fill';

type Stats = V2ContractTypes['PoolStats'];
const at = (height: string) => ({ chainId: '125' as const, height, blockHash: '0x' + 'a'.repeat(64), transactionHash: '0x' + 'b'.repeat(64), transactionIndex: '0', logIndex: '4' });
// Production, 2026-12-24 16:00Z: three buys of 1 USDL; the confirmed 24h change was 109, 110 and 112.
const base24 = '13772400000000';
const served = (extra: Record<string, unknown> = {}) => ({
  poolAddress: '0xf75c73290060c73a321e7ec6b18c070fcf02fb55', buys24h: '38', sells24h: '5', txCount24h: '43',
  changeBaselineQuality: 'complete', changeBaselineQuality5m: 'complete', changeBaselineQuality1h: 'complete', changeBaselineQuality6h: 'complete',
  priceChangeBps5m: '0', priceChangeBps1h: '1', priceChangeBps6h: '-3', priceChangeBps24h: '107',
  spotPriceWad: '13920426578048', spotPriceUsdlRaw: '13', totalSupplyRaw: '1000000000000000', circulatingSupplyRaw: '100000000000000',
  circulatingMarketCapUsdlRaw: '1392042657', totalSupplyValuationUsdlRaw: '13920426578', valuationChangeUsdlRaw: null, valuationMethod: null,
  realUsdlBalanceRaw: '90000000', volume24hRaw: '97040000', sourceUpperPosition: at('56352121'), supplyValuationQuality: 'verified',
  ...extra,
}) as unknown as Stats;
const buy = (height: string, spotWad: bigint): StatsProjectionFill => ({
  row: { position: at(height), side: 'buy', tokenAmountRaw: '71000000000', usdlAmountRaw: '1000000', feeRaw: '10000' },
  price: { baseAsset: { address: '0x10106372999aca106d8c0c4d191e0f8a9cf04b87', chainId: '125', currencyCode: null, decimals: 6, kind: 'erc20' } } as StatsProjectionFill['price'],
  spotWad,
});
const bases = { priceChangeBaseWad5m: '13920426578048', priceChangeBaseWad1h: '13919000000000', priceChangeBaseWad6h: '13925000000000', priceChangeBaseWad24h: base24 };
/** The service's own rule (priceChangeBps in public_stats.go): the quotient is cut toward zero. */
const rule = (base: string, wad: bigint) => String((wad - BigInt(base)) * 10000n / BigInt(base));

describe('24h change from the uncut base price', () => {
  it('c1 the three production buys give the confirmed figure', () => {
    for (const [wad, want] of [[13922776506005n, '109'], [13925126632293n, '110'], [13927476956912n, '112']] as const) {
      expect(projectStats(served(bases), buy('56364602', wad)).priceChangeBps24h).toBe(want);
    }
  });
  it('c2 one after the other gives the same as at once, and the base stays on the row', () => {
    let row = projectStats(served(bases), buy('56364602', 13922776506005n));
    row = projectStats(row, buy('56364757', 13925126632293n));
    row = projectStats(row, buy('56364901', 13927476956912n));
    expect(row.priceChangeBps24h).toBe('112');
    expect(row).toMatchObject(bases);
  });
  it('c3 every window uses its own base', () => {
    const wad = 13922776506005n;
    const row = projectStats(served(bases), buy('56364602', wad));
    expect(row.priceChangeBps5m).toBe(rule(bases.priceChangeBaseWad5m, wad));
    expect(row.priceChangeBps1h).toBe(rule(bases.priceChangeBaseWad1h, wad));
    expect(row.priceChangeBps6h).toBe(rule(bases.priceChangeBaseWad6h, wad));
  });
  it('c4 a small loss is cut toward zero, as the service does', () => {
    const row = served({ ...bases, priceChangeBps24h: '0', priceChangeBaseWad24h: '13920426578048' });
    expect(projectStats(row, buy('56364602', 13919800000000n)).priceChangeBps24h).toBe('0');
    expect(projectStats(row, buy('56364602', 13918900000000n)).priceChangeBps24h).toBe('-1');
  });
  it('c5 a frame without the base (an older one still in the store) is projected as before', () => {
    const row = projectStats(served(), buy('56364602', 13922776506005n));
    expect(row.priceChangeBps24h).toBe('108');
    expect(row.priceChangeBps6h).toBe('-2');
  });
  it('c6 a base that is no positive integer is treated as absent and never throws', () => {
    for (const bad of ['0', '', '-5', 'abc', '1.5', null, 7, {}]) {
      expect(projectStats(served({ priceChangeBaseWad24h: bad }), buy('56364602', 13922776506005n)).priceChangeBps24h).toBe('108');
    }
  });
  it('c7 a change the service does not serve stays not served', () => {
    const row = served({ ...bases, priceChangeBps24h: null, changeBaselineQuality: 'insufficient_history' });
    expect(projectStats(row, buy('56364602', 13922776506005n)).priceChangeBps24h).toBeNull();
  });
  it('c8 a very large rise stays exact', () => {
    const row = served({ ...bases, priceChangeBps24h: '99', priceChangeBaseWad24h: '3' });
    expect(projectStats(row, buy('56364602', 10n ** 30n)).priceChangeBps24h).toBe(rule('3', 10n ** 30n));
  });
});
