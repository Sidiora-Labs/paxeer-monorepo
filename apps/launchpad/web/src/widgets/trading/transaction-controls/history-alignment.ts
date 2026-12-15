import type { V2ContractTypes } from '@kindle/sdk';

/**
 * True when an IF_TRADES page proves a confirmed swap reached authoritative
 * history: a healthy watermark at or past the receipt height and a row for the
 * transaction. core/api serves every IF_TRADES page with quality 'partial'
 * (core/api/internal/rest/accounting_v2.go EncodeCachePage), so only stale or
 * quarantined pages are refused.
 */
export function tradeHistoryAligned(history: V2ContractTypes['TradesResponse'], receiptHeight: bigint, txHash: string): boolean {
  if (history.quality === 'stale' || history.quality === 'quarantined' || history.watermark?.integrity !== 'healthy') return false;
  if (BigInt(history.watermark.height) < receiptHeight) return false;
  const hash = txHash.toLowerCase();
  return history.data.items.some(trade => trade.position.transactionHash.toLowerCase() === hash);
}

/** Search the original 100-fill window, stopping once the receipt block is past. */
export async function findReceiptPage(
  height: bigint, hash: string,
  read: (cursor: string | null) => Promise<V2ContractTypes['TradesResponse']>,
) {
  let cursor: string | null = null;
  const seen = new Set<string>();
  let remaining = 100;
  while (remaining > 0) {
    const page = await read(cursor);
    if (tradeHistoryAligned(page, height, hash)) return page;
    const rows = page.data.items;
    if (page.quality === 'stale' || page.quality === 'quarantined' || page.watermark?.integrity !== 'healthy' ||
        BigInt(page.watermark.height) < height || !rows.length || BigInt(rows[rows.length - 1].position.height) < height ||
        !page.nextCursor || seen.has(page.nextCursor)) break;
    remaining -= rows.length;
    cursor = page.nextCursor;
    seen.add(cursor);
  }
  return null;
}
