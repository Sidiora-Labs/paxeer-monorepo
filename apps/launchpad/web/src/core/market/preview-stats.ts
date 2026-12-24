import type { PoolStats } from './use-stats-batch';
import { later, projectStats, type StatsProjectionFill, type StatsProjectionTrade } from './live-fill';
import type { Preview } from '@/page-modules/token/trade-preview';

type CountedPosition = Pick<StatsProjectionTrade['position'], 'height' | 'transactionIndex' | 'logIndex' | 'transactionHash'> & { spotWad?: bigint; previewSequence?: string; previewOrdinal?: string };

export function previewFill(preview: Preview, token: string, decimals: number): StatsProjectionFill {
  const row: StatsProjectionTrade = {
    position: preview.position,
    side: preview.side,
    tokenAmountRaw: preview.tokenAmountRaw,
    usdlAmountRaw: preview.usdlAmountRaw,
    feeRaw: undefined,
  };
  return {
    row,
    price: { baseAsset: { address: token, decimals, chainId: '125', currencyCode: null, kind: 'erc20' } },
    spotWad: BigInt(preview.priceWad),
    bypassWatermark: true,
  };
}

function streamOrder(a: Pick<Preview, 'sequence' | 'ordinal'>, b: Pick<Preview, 'sequence' | 'ordinal'>): number {
  const sequence = BigInt(a.sequence) - BigInt(b.sequence);
  if (sequence !== 0n) return sequence < 0n ? -1 : 1;
  const ordinal = BigInt(a.ordinal) - BigInt(b.ordinal);
  return ordinal < 0n ? -1 : ordinal > 0n ? 1 : 0;
}

function samePosition(preview: Preview, b: CountedPosition): boolean {
  // A preview without a global log index can only identify its trade by hash.
  return preview.position.transactionHash.toLowerCase() === b.transactionHash.toLowerCase()
    && (preview.globalIndex === '' || preview.globalIndex === b.logIndex);
}

export function compareProjectionFills(a: StatsProjectionFill, b: StatsProjectionFill): number {
  const height = BigInt(a.row.position.height) - BigInt(b.row.position.height);
  if (height !== 0n) return height < 0n ? -1 : 1;
  if (a.row.position.transactionHash.toLowerCase() === b.row.position.transactionHash.toLowerCase()) {
    const log = BigInt(a.row.position.logIndex) - BigInt(b.row.position.logIndex);
    if (log !== 0n) return log < 0n ? -1 : 1;
    return 0;
  }
  if (a.previewSequence !== undefined && a.previewOrdinal !== undefined && b.previewSequence !== undefined && b.previewOrdinal !== undefined) {
    return streamOrder({ sequence: a.previewSequence, ordinal: a.previewOrdinal }, { sequence: b.previewSequence, ordinal: b.previewOrdinal });
  }
  return later(a.row.position, b.row.position) ? 1 : later(b.row.position, a.row.position) ? -1 : 0;
}

/** Compare an early trade with a committed position when their order is knowable. */
function comparePreviewPosition(preview: Preview, committed: CountedPosition, earlyTrades: readonly Preview[]): number | undefined {
  const height = BigInt(preview.position.height) - BigInt(committed.height);
  if (height !== 0n) return height < 0n ? -1 : 1;
  if (preview.globalIndex !== '') {
    const log = BigInt(preview.globalIndex) - BigInt(committed.logIndex);
    if (log !== 0n) return log < 0n ? -1 : 1;
  }
  if (samePosition(preview, committed)) return 0;
  const committedEarly = earlyTrades.find(item => item.position.transactionHash.toLowerCase() === committed.transactionHash.toLowerCase());
  if (committedEarly) return streamOrder(preview, committedEarly);
  if (committed.previewSequence !== undefined && committed.previewOrdinal !== undefined) {
    return streamOrder(preview, { sequence: committed.previewSequence, ordinal: committed.previewOrdinal });
  }
  return undefined;
}

export function previewAlreadyCounted(
  preview: Preview,
  upper: PoolStats['sourceUpperPosition'],
  earlyTrades: readonly Preview[] = [],
  counted: readonly CountedPosition[] = [],
): boolean {
  if (counted.some(row => row.spotWad !== undefined && samePosition(preview, row))) return true;
  const height = BigInt(preview.position.height) - BigInt(upper.height);
  if (height !== 0n) return height < 0n;
  if (preview.globalIndex !== '') return BigInt(preview.globalIndex) <= BigInt(upper.logIndex);
  if (preview.position.transactionHash.toLowerCase() === upper.transactionHash.toLowerCase()) return true;
  const upperEarly = earlyTrades.find(item => item.position.transactionHash.toLowerCase() === upper.transactionHash.toLowerCase());
  return upperEarly === undefined || streamOrder(preview, upperEarly) <= 0;
}

/** Apply the same ordered early-trade projection used by explore rows to a coin-page stats frame. */
export function projectPreviewStats(
  stats: PoolStats,
  previews: readonly Preview[],
  token: string | null | undefined,
  decimals: number | null | undefined,
  counted: readonly CountedPosition[] = [],
  protectedFills: readonly StatsProjectionFill[] = [],
): PoolStats {
  if (!token || decimals === null || decimals === undefined || !Number.isInteger(decimals) || decimals < 0 || decimals > 77 || previews.length === 0) return stats;
  let next = stats;
  const ordered = [...previews].sort((a, b) => {
    const height = BigInt(a.position.height) - BigInt(b.position.height);
    return height === 0n ? streamOrder(a, b) : height < 0n ? -1 : 1;
  });
  const newestPreview = ordered.at(-1);
  const newestProtected = protectedFills.reduce<StatsProjectionFill | undefined>((newest, fill) =>
    !newest || compareProjectionFills(fill, newest) > 0 ? fill : newest, undefined);
  const previewOrder = newestProtected && newestPreview
    ? comparePreviewPosition(newestPreview, {
      ...newestProtected.row.position,
      previewSequence: newestProtected.previewSequence,
      previewOrdinal: newestProtected.previewOrdinal,
    }, previews) : undefined;
  const preserveSpotWad = newestProtected?.spotWad !== undefined &&
    (!newestPreview || previewOrder === undefined || previewOrder <= 0)
    ? newestProtected.spotWad : undefined;
  for (const preview of ordered) {
    if (!previewAlreadyCounted(preview, next.sourceUpperPosition, previews, counted)) {
      next = projectStats(next, { ...previewFill(preview, token, decimals), preserveSpotWad });
    }
  }
  return next;
}
