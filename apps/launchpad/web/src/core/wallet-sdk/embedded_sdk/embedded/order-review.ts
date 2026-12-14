// Keep the panel independent of wagmi's transport wrapper. Only a connected
// embedded provider for the account will act on this local notification.
const listeners = new Set<(account: string) => void>();

export function onOrderReview(refresh: (account: string) => void) {
  listeners.add(refresh);
  return () => listeners.delete(refresh);
}

export function reviewOrder(account: string) {
  for (const refresh of listeners) refresh(account.toLowerCase());
}

// Receipts can arrive through the public trade client or the embedded RPC.
// Keep no history. Only a provider still holding this hash needs the event.
type MinedListener = (chainId: number, hash: string) => void;
const minedListeners = new Set<MinedListener>();

export function onOrderMined(listener: MinedListener) {
  minedListeners.add(listener);
  return () => minedListeners.delete(listener);
}

export function orderMined(chainId: number, hash: string) {
  for (const listener of minedListeners) listener(chainId, hash.toLowerCase());
}
