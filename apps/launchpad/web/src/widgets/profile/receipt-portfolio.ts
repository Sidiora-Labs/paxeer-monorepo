import type { ConnectedPortfolioV3Response } from '@kindle/sdk-v2';
import type { LiveFill } from '@/core/market/live-fill';

/** Keep the authenticated snapshot and its watermark intact. Project only the display copy. */
export function receiptPortfolio(book: ConnectedPortfolioV3Response, { row, price }: LiveFill) {
  const { positions, summary } = book.data;
  const token = price.baseAsset.address;
  if (!token || summary.wallet.toLowerCase() !== row.sender.toLowerCase() ||
      BigInt(summary.watermark.height) >= BigInt(row.position.height)) return book;
  const old = positions.find(p => p.tokenAddress.toLowerCase() === token.toLowerCase());
  const before = BigInt(old?.balanceRaw ?? 0);
  const quantity = BigInt(row.tokenAmountRaw);
  const paid = BigInt(row.usdlAmountRaw);
  const buy = row.side === 'buy';
  const balance = before + (buy ? quantity : -quantity);
  if (balance < 0n || (!old && book.data.next)) return book;
  const basis = BigInt(old?.knownRemainingCostUsdlRaw ?? 0);
  const removed = buy ? 0n : basis * quantity / before;
  const cost = basis + (buy ? paid : -removed);
  const realized = buy ? 0n : paid - removed;
  const known = BigInt(old?.knownRealizedSubtotalUsdlRaw ?? 0) + realized;
  const complete = !old || old.remainingCostUsdlRaw !== null;
  const value = balance * BigInt(price.numerator) * 1000000n /
    (BigInt(price.denominator) * 10n ** BigInt(price.baseAsset.decimals!));
  const previous = old?.markPrice;
  const previousValue = previous && previous.baseAsset.decimals !== null
    ? before * BigInt(previous.numerator) * 1000000n / (BigInt(previous.denominator) * 10n ** BigInt(previous.baseAsset.decimals)) : 0n;
  const delta = value - previousValue;
  const position = {
    ...old, wallet: row.sender, tokenAddress: token, chainId: '125', positionId: old?.positionId ?? row.eventId,
    balanceRaw: String(balance), markPrice: price, pricingQuality: 'receipt',
    knownQuantityRaw: String(complete ? balance : BigInt(old!.knownQuantityRaw) + (buy ? quantity : 0n)),
    unknownQuantityRaw: old?.unknownQuantityRaw ?? '0',
    basisQuality: old?.basisQuality ?? 'complete', realizedBasisQuality: old?.realizedBasisQuality ?? 'complete',
    basisCoverage: old?.basisCoverage ?? { numerator: '1', denominator: '1' },
    sourceWatermark: old?.sourceWatermark ?? summary.watermark,
    knownRemainingCostUsdlRaw: String(cost), remainingCostUsdlRaw: complete ? String(cost) : null,
    knownRealizedSubtotalUsdlRaw: String(known), realizedPnlRaw: complete && old?.realizedPnlRaw !== null ? String(known) : null,
    unrealizedPnlRaw: complete ? String(value - cost) : null,
  };
  return { ...book, data: { ...book.data,
    positions: [position, ...positions.filter(p => p !== old)],
    summary: { ...summary, positionCount: summary.positionCount + (old ? 0 : 1),
      completeValueUsdlRaw: summary.completeValueUsdlRaw === null ? null : String(BigInt(summary.completeValueUsdlRaw) + delta),
      pricedSubtotalUsdlRaw: String(BigInt(summary.pricedSubtotalUsdlRaw) + delta),
      realizedPnlRaw: complete && summary.realizedPnlRaw !== null ? String(BigInt(summary.realizedPnlRaw) + realized) : null,
      knownRealizedSubtotalUsdlRaw: String(BigInt(summary.knownRealizedSubtotalUsdlRaw) + realized) },
  } };
}

/** Reprice only the matching asset and preserve incomplete accounting. */
export function markPortfolio(book: ConnectedPortfolioV3Response, price: LiveFill['price']) {
  const { positions, summary } = book.data;
  const token = price.baseAsset.address?.toLowerCase();
  const decimals = price.baseAsset.decimals;
  const row = positions.find(p => p.tokenAddress.toLowerCase() === token);
  const old = row?.markPrice;
  if (!row || !old || decimals == null || old.baseAsset.decimals !== decimals ||
      !price.quoteAsset.address || price.quoteAsset.address.toLowerCase() !== old.quoteAsset.address?.toLowerCase() ||
      row.pricingQuality === 'stale' || price.source.kind === 'gross_execution' ||
      Date.parse(old.source.observedAt) > Date.parse(price.source.observedAt)) return book;
  const quantity = BigInt(row.balanceRaw);
  const value = (mark: { numerator: string; denominator: string }) => quantity * BigInt(mark.numerator) * 1000000n /
    (BigInt(mark.denominator) * 10n ** BigInt(decimals));
  const delta = value(price) - value(old);
  const add = (amount: string | null) => amount === null ? null : String(BigInt(amount) + delta);
  return { ...book, data: { ...book.data,
    positions: positions.map(p => p !== row ? p : { ...p, markPrice: price, unrealizedPnlRaw: add(p.unrealizedPnlRaw) }),
    summary: { ...summary, pricedSubtotalUsdlRaw: add(summary.pricedSubtotalUsdlRaw)!,
      completeValueUsdlRaw: add(summary.completeValueUsdlRaw) },
  } };
}
