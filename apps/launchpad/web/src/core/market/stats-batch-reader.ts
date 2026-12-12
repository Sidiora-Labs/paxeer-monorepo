import type { Operations, V2ContractTypes } from '@kindle/sdk';
import { marketAddress, marketLimits } from '@/page-modules/token/market-session';

type StatsBatchResponse = V2ContractTypes['StatsBatchResponse'];

/**
 * One IF_STATS_BATCH request for up to `marketLimits.rankingPage` pools with
 * the identity guards: a quarantined response, a row for a pool that was not
 * requested, a duplicate row or a quarantined row rejects the whole batch.
 */
export async function fetchStatsBatch(operations: Operations, addresses: readonly string[], signal?: AbortSignal): Promise<StatsBatchResponse> {
  const pools = [...new Set(addresses.map(marketAddress))];
  if (pools.length === 0 || pools.length > marketLimits.rankingPage) throw new RangeError('Stats batch bound exceeded');
  const response = await operations.call('IF_STATS_BATCH', { body: { poolAddresses: pools } }, { signal });
  if (response.quality === 'quarantined' || response.watermark?.integrity === 'quarantined') throw new Error('Statistics integrity quarantined');
  const seen = new Set<string>();
  for (const item of response.data.items) {
    const address = marketAddress(item.poolAddress);
    if (!pools.includes(address) || seen.has(address) || item.watermark.integrity === 'quarantined') throw new Error('Statistics batch identity disagreement');
    seen.add(address);
  }
  return response;
}
