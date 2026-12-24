import type { V2ContractTypes } from '@kindle/sdk';

type Trade = V2ContractTypes['Trade'];
type Stats = V2ContractTypes['PoolStats'] & {
  priceChangeBaseWad5m?: string;
  priceChangeBaseWad1h?: string;
  priceChangeBaseWad6h?: string;
  priceChangeBaseWad24h?: string;
};
type Price = V2ContractTypes['Price'];
export type StatsProjectionTrade = {
  position: Omit<Trade['position'], 'blockHash'>;
  side: Trade['side'];
  tokenAmountRaw: Trade['tokenAmountRaw'];
  usdlAmountRaw: Trade['usdlAmountRaw'];
  feeRaw?: string | null;
};
export type StatsProjectionFill = {
  row: StatsProjectionTrade;
  price: Pick<Price, 'baseAsset'>;
  spotWad?: bigint;
  /** Keep a newer display mark while this older row contributes counters. */
  preserveSpotWad?: bigint;
  previewSequence?: string;
  previewOrdinal?: string;
  /** The list watermark decision already accounts for the preview's stream order. */
  bypassWatermark?: boolean;
};
export type LiveFill = { row: Trade; price: V2ContractTypes['Price']; spotWad?: bigint; previewSequence?: string; previewOrdinal?: string };
export type SwapEvidence = {
  blockHash: string; transactionIndex: number; logIndex: number; emitter: string;
  timestamp: bigint; price: bigint;
};

type Position = Pick<Trade['position'], 'height' | 'transactionIndex' | 'logIndex'>;
export function later(a: Position, b: Position) {
  for (const key of ['height', 'transactionIndex', 'logIndex'] as const) {
    const diff = BigInt(a[key]) - BigInt(b[key]);
    if (diff !== 0n) return diff > 0n;
  }
  return false;
}

export function execution(row: Trade, observedAt: string, token: string, decimals: number, usdl: string): LiveFill {
  const asset = (address: string, decimals: number) => ({
    address, decimals, chainId: '125', currencyCode: null, kind: 'erc20' as const,
  });
  return { row, price: {
    baseAsset: asset(token, decimals), quoteAsset: asset(usdl, 6),
    numerator: String(BigInt(row.usdlAmountRaw) * 10n ** BigInt(decimals)),
    denominator: String(BigInt(row.tokenAmountRaw) * 1000000n),
    source: { kind: 'gross_execution', amountBasis: 'paid_input', observedAt, position: row.position,
      sourceEventId: row.eventId, providerId: null, sourceReference: null },
  } };
}

export function markPrice(price: LiveFill['price'], wad: string): LiveFill['price'] {
  return {
    ...price,
    numerator: String(BigInt(wad) * 10n ** BigInt(price.baseAsset.decimals!)),
    denominator: String(10n ** 24n),
    source: { ...price.source, kind: 'post_swap_spot', amountBasis: 'effective_reserves' },
  };
}

// Keep the display mark separate from the immutable SDK row used in revision checks.
const marks = new WeakMap<Trade, Stats>();
export function rememberMark(row: Trade, stats: Stats) {
  marks.set(row, stats);
}
export function tradeMark(row: Trade) {
  return marks.get(row);
}

const listeners = new Set<(fill: LiveFill) => void>();
export function onReceipt(listener: (fill: LiveFill) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const seen = new Set<string>();

/** Called only after the trade provider has checked the swap log against the submitted action. */
export function publishReceipt(wallet: string, hash: string, usdl: string, fill: {
  pool: string; token: string; tokenDecimals: number; blockHeight: bigint; isBuy: boolean;
  inputRaw: bigint; outputRaw: bigint; feeRaw: bigint; swap?: SwapEvidence;
}) {
  const { swap, isBuy } = fill;
  if (!swap || fill.outputRaw <= 0n || fill.inputRaw <= 0n) return;
  const eventId = '125:' + hash.toLowerCase() + ':' + swap.logIndex;
  if (seen.has(eventId)) return;
  const row: Trade = {
    position: { chainId: '125', height: String(fill.blockHeight), blockHash: swap.blockHash,
      transactionHash: hash, transactionIndex: String(swap.transactionIndex), logIndex: String(swap.logIndex) },
    eventId, emittingContract: swap.emitter, codeEpoch: '', sender: wallet, recipient: wallet,
    recipientAttribution: 'qualified_calldata', recipientEvidenceRefs: [], poolAddress: fill.pool.toLowerCase(),
    side: isBuy ? 'buy' : 'sell', tokenAmountRaw: String(isBuy ? fill.outputRaw : fill.inputRaw),
    usdlAmountRaw: String(isBuy ? fill.inputRaw : fill.outputRaw), paidInputRaw: String(fill.inputRaw),
    feeRaw: String(fill.feeRaw), feeAssetAddress: isBuy ? usdl : fill.token,
    feeAssetDecimals: isBuy ? 6 : fill.tokenDecimals, feeDisposition: isBuy ? 'distributed_usdl' : 'retained_token_reserve',
    inputDerivationQuality: 'receipt_incomplete', ammInputAfterFeeRaw: null, pricedInputRaw: null,
  };
  const live = execution(row, new Date(Number(swap.timestamp) * 1000).toISOString(), fill.token, fill.tokenDecimals, usdl);
  live.spotWad = swap.price;
  live.price = markPrice(live.price, String(swap.price));
  seen.add(eventId);
  if (seen.size > 1000) seen.delete(seen.values().next().value!);
  for (const listener of listeners) listener(live);
}

/** A display overlay only. Leave the service watermark unchanged for reconciliation. */
export function projectStats(stats: Stats, { row, price, spotWad, bypassWatermark, preserveSpotWad }: StatsProjectionFill): Stats {
  if (!bypassWatermark && !later(row.position, stats.sourceUpperPosition)) return stats;
  const decimals = 10n ** BigInt(price.baseAsset.decimals!);
  const buy = row.side === 'buy';
  const signed = buy ? 1n : -1n;
  const circulating = stats.circulatingSupplyRaw == null ? null : BigInt(stats.circulatingSupplyRaw) + signed * BigInt(row.tokenAmountRaw);
  // List previews do not carry a qualified fee. Keep the served reserve until
  // the committed stats row supplies that fee-bearing figure.
  const reserve = row.feeRaw == null
    ? BigInt(stats.realUsdlBalanceRaw)
    : BigInt(stats.realUsdlBalanceRaw) + signed * BigInt(row.usdlAmountRaw) - (buy ? BigInt(row.feeRaw) : 0n);
  const scale = 10n ** 18n;
  // Recover the integer effective quote from the last floored mark only
  // when there is exactly one possible reserve. Never use execution price.
  let wad = spotWad;
  if (wad == null && stats.spotPriceWad && stats.totalSupplyRaw && circulating !== null) {
    const before = BigInt(stats.totalSupplyRaw) - BigInt(stats.circulatingSupplyRaw!);
    const after = BigInt(stats.totalSupplyRaw) - circulating;
    const mark = BigInt(stats.spotPriceWad);
    const effective = (mark * before + scale - 1n) / scale;
    const updated = effective + reserve - BigInt(stats.realUsdlBalanceRaw);
    if (before > 0n && after > 0n && updated > 0n &&
        effective * scale / before === mark && (effective + 1n) * scale / before !== mark) {
      wad = updated * scale / after;
    }
  }
  wad = preserveSpotWad ?? wad;
  if (wad == null) return stats;
  const value = (supply?: string | null) => supply == null ? null : String(BigInt(supply) * wad / scale);
  const validBase = (value: unknown): bigint | null => {
    if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
    const base = BigInt(value);
    return base > 0n ? base : null;
  };
  const change = (bps: string | null | undefined, baseValue: unknown) => {
    if (bps == null || !stats.spotPriceWad || BigInt(stats.spotPriceWad) === 0n) return null;
    const base = validBase(baseValue);
    return base === null
      ? String((10000n + BigInt(bps)) * wad / BigInt(stats.spotPriceWad) - 10000n)
      : String((wad - base) * 10000n / base);
  };
  return { ...stats, spotPriceWad: String(wad), spotPriceUsdlRaw: String(wad * decimals / scale),
    circulatingSupplyRaw: circulating !== null && circulating >= 0n ? String(circulating) : null,
    circulatingMarketCapUsdlRaw: circulating !== null && circulating >= 0n ? value(String(circulating)) : null,
    totalSupplyValuationUsdlRaw: value(stats.totalSupplyRaw),
    realUsdlBalanceRaw: reserve >= 0n ? String(reserve) : stats.realUsdlBalanceRaw,
    volume24hRaw: String(BigInt(stats.volume24hRaw) + BigInt(row.usdlAmountRaw)),
    buys24h: String(BigInt(stats.buys24h) + BigInt(buy)), sells24h: String(BigInt(stats.sells24h) + BigInt(!buy)),
    txCount24h: stats.txCount24h && String(BigInt(stats.txCount24h) + 1n),
    priceChangeBps5m: change(stats.priceChangeBps5m, stats.priceChangeBaseWad5m), priceChangeBps1h: change(stats.priceChangeBps1h, stats.priceChangeBaseWad1h),
    priceChangeBps6h: change(stats.priceChangeBps6h, stats.priceChangeBaseWad6h), priceChangeBps24h: change(stats.priceChangeBps24h, stats.priceChangeBaseWad24h) };
}

// Piggyback on topics already admitted to the shared stream. No extra socket or snapshot.
const prices = new Set<(price: LiveFill['price']) => void>();
const trades = new Set<(trade: Trade) => void>();
export function onStreamPrice(listener: (price: LiveFill['price']) => void) {
  prices.add(listener);
  return () => { prices.delete(listener); };
}
export function onStreamTrade(listener: (trade: Trade) => void) {
  trades.add(listener);
  return () => { trades.delete(listener); };
}
const positions = new Set<(position: Trade['position']) => void>();
export function onMarketCommit(listener: (position: Trade['position']) => void) {
  positions.add(listener);
  return () => { positions.delete(listener); };
}
export function observeMarketPayload(topic: string, payload: unknown) {
  if (!payload || typeof payload !== 'object') return;
  if (topic.startsWith('market.stats.') && 'sourceUpperPosition' in payload) {
    for (const listener of positions) listener((payload as Stats).sourceUpperPosition);
  }
  if (topic.startsWith('market.price.') && 'baseAsset' in payload) {
    for (const listener of prices) listener(payload as LiveFill['price']);
  }
  if (topic.startsWith('market.trades.') && 'position' in payload) {
    for (const listener of positions) listener((payload as Trade).position);
    for (const listener of trades) listener(payload as Trade);
  }
}

type PortfolioUpdate = V2ContractTypes['PortfolioUpdate'];
const portfolioListeners = new Set<(update: PortfolioUpdate) => void>();
export function onPortfolioUpdate(listener: (update: PortfolioUpdate) => void) {
  portfolioListeners.add(listener);
  return () => { portfolioListeners.delete(listener); };
}
export function notifyPortfolio(update: PortfolioUpdate) {
  for (const listener of portfolioListeners) listener(update);
}
