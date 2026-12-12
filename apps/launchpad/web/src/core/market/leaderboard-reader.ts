import { OPERATION_READ_TIMEOUT_FLOOR_MS, type OperationInput, type SdkClient, type V2ContractTypes } from '@kindle/sdk';

export type LeaderboardsResponse = V2ContractTypes['LeaderboardsResponse'];
export type LeaderboardCategory = OperationInput<'IF_LEADERBOARDS'>['path']['category'];
export type LeaderboardWindow = OperationInput<'IF_LEADERBOARDS'>['query']['window'];

export const leaderboardLimit = 100;

/** Quarantine, category/window and wallet/rank identity guards for an IF_LEADERBOARDS response. */
export function validateLeaderboard(response: LeaderboardsResponse, category: LeaderboardCategory, window: LeaderboardWindow, limit: number): LeaderboardsResponse {
  const snapshot = response.data.snapshot;
  const rows = snapshot.entries;
  if (response.quality === 'quarantined' || response.watermark?.integrity === 'quarantined' || snapshot.watermark.integrity === 'quarantined') throw new Error('Leaderboard integrity quarantined');
  if (snapshot.category !== category || snapshot.window !== window) throw new Error('Leaderboard category or window disagreement');
  if (rows.length > limit || new Set(rows.map(row => row.wallet.toLowerCase())).size !== rows.length || new Set(rows.map(row => row.rank)).size !== rows.length) throw new Error('Leaderboard identity or rank disagreement');
  for (const row of rows) if (!/^0x[0-9a-fA-F]{40}$/.test(row.wallet) || !/^(0|[1-9][0-9]{0,77})$/.test(row.metricRaw)) throw new Error('Leaderboard entry shape disagreement');
  return response;
}

export async function readLeaderboard(client: SdkClient, category: LeaderboardCategory, window: LeaderboardWindow, limit: number, cursor?: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ window, limit: String(limit), ...(cursor ? { cursor } : {}) });
  const response = await client.requestV2(`/v2/leaderboards/${category}?${params}`, 'LeaderboardsResponse', {
    signal, idempotentRead: false, timeoutMs: OPERATION_READ_TIMEOUT_FLOOR_MS,
  });
  return validateLeaderboard(response, category, window, limit);
}
