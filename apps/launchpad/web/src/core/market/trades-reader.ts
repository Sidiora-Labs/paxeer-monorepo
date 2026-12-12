import type { SdkClient } from '@kindle/sdk';
import { marketAddress } from '@/page-modules/token/market-session';

export async function readTrades(market: SdkClient, pool: string, cursor: string | null, signal: AbortSignal) {
  const response = await market.requestV2(`/v2/pools/${pool}/trades?limit=100${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`, 'TradesResponse', { signal, idempotentRead: true });
  if (response.quality === 'quarantined' || response.watermark?.integrity === 'quarantined' || response.data.items.some(row => marketAddress(row.poolAddress) !== pool)) throw new Error('Trade history identity disagreement or integrity quarantine');
  return response;
}

