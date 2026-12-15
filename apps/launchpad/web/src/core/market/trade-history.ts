import type { SdkClient } from '@kindle/sdk';

/** Use the same page and retry key for the table, chart and receipt check. */
export async function readTradePage(client: SdkClient, pool: string, cursor: string | null, signal: AbortSignal) {
  const address = pool.toLowerCase();
  const query = new URLSearchParams({ limit: '50' });
  if (cursor) query.set('cursor', cursor);
  const response = await client.requestV2(`/v2/pools/${address}/trades?${query}`, 'TradesResponse', { signal, idempotentRead: true });
  if (response.quality === 'quarantined' || response.watermark?.integrity === 'quarantined' ||
      response.data.items.some(row => row.poolAddress.toLowerCase() !== address)) {
    throw new Error('Trade history identity disagreement or integrity quarantine');
  }
  return response;
}
