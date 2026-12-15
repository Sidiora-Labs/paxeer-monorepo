export const EXPLORER_BASE = 'https://paxscan.io/explorer';

const address = /^0x[0-9a-fA-F]{40}$/;
const transaction = /^0x[0-9a-fA-F]{64}$/;
const height = /^(0|[1-9][0-9]*)$/;

export function explorerTransactionUrl(hash: string) {
  return transaction.test(hash) ? `${EXPLORER_BASE}/tx/${hash}` : null;
}

export function explorerAddressUrl(value: string) {
  return address.test(value) ? `${EXPLORER_BASE}/address/${value}` : null;
}

export function explorerTokenUrl(value: string) {
  return address.test(value) ? `${EXPLORER_BASE}/token/${value}` : null;
}

export function explorerBlockUrl(value: string | bigint | number) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  return height.test(String(value)) ? `${EXPLORER_BASE}/block/${value}` : null;
}

// Compare the original input so URL normalization cannot hide extra path segments.
export function isExplorerUrl(value: string) {
  if (value === EXPLORER_BASE) return true;
  if (!value.startsWith(EXPLORER_BASE + '/')) return false;
  const id = value.slice(value.lastIndexOf('/') + 1);
  return value === explorerTransactionUrl(id) || value === explorerAddressUrl(id)
    || value === explorerTokenUrl(id) || value === explorerBlockUrl(id);
}
