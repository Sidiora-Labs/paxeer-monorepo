import type { QueryClient } from '@tanstack/react-query';
const LEGACY_PRIVATE_RESOURCES = new Set(['wallet-balances', 'address-counters', 'explorer-txs', 'explorer-transfers', 'portfolio', 'pnl', 'watchlist', 'notifications', 'messages', 'sessions', 'reward-eligibility', 'private-account', 'wallet', 'balance', 'allowance', 'session']);
export function isPrivateFoundationQuery(query: { queryKey: readonly unknown[]; meta?: Record<string, unknown> }): boolean {
  const key = query.queryKey;
  return query.meta?.private === true || query.meta?.scope === 'wallet' || query.meta?.scope === 'session' || key[0] === 'foundation-v1' && (key[3] === 'wallet' || key[3] === 'session') || typeof key[0] === 'string' && LEGACY_PRIVATE_RESOURCES.has(key[0]);
}
// A verified account can already be reading while the injected wallet reconnects.
type RestoringAccount = { sessionId: string; wallet: string; epoch: number };
type WalletFilter = (query: Parameters<typeof isPrivateFoundationQuery>[0]) => boolean;
export async function clearPrivateFoundationCache(client: QueryClient, restoring?: RestoringAccount, walletFilter?: WalletFilter, firstConnection = false): Promise<void> {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('kindle:private-state-cleared', { detail: { restoring: !!restoring, firstConnection } }));
  const filters = { predicate: (query: Parameters<typeof isPrivateFoundationQuery>[0]) => {
    const [resource, session, wallet, chain, epoch] = query.queryKey;
    if (restoring && resource === 'private-account' && session === restoring.sessionId &&
        wallet === restoring.wallet && chain === '125' && epoch === String(restoring.epoch)) return false;
    return isPrivateFoundationQuery(query) || !!walletFilter?.(query);
  } };
  client.getMutationCache().clear();
  const canceled = client.cancelQueries(filters);
  client.removeQueries(filters);
  await canceled;
}
export async function changeFoundationPrincipal(client: QueryClient, publishNext: () => void, restoring?: RestoringAccount, walletFilter?: WalletFilter, firstConnection = false): Promise<void> {
  await clearPrivateFoundationCache(client, restoring, walletFilter, firstConnection);
  publishNext();
}
export async function invalidateFoundationDeployment(client: QueryClient, previousDeployment: string): Promise<void> {
  const filters = { predicate: (query: { queryKey: readonly unknown[]; meta?: Record<string, unknown> }) => query.queryKey[0] === 'foundation-v1' && query.queryKey[2] === previousDeployment };
  const canceled = client.cancelQueries(filters); client.removeQueries(filters); await canceled;
}
