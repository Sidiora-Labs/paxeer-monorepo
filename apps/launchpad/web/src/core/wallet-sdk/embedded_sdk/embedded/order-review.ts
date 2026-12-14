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
