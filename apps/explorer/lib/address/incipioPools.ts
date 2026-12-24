import seed from './incipio-pools-seed.json';
import type { AddressRegistryEntry } from './registry';

export interface IncipioPoolLabel {
  address: string;
  tokenAddress: string;
  symbol: string;
}

const poolLogo = { mark: '/explorer/static/products/incipio-mark.png' };
const labels = new Map<string, IncipioPoolLabel>((seed as Array<IncipioPoolLabel>).map(pool => [ pool.address, pool ]));
const entries = new Map<string, AddressRegistryEntry>();
const listeners = new Set<() => void>();
let snapshot: Array<IncipioPoolLabel> = Array.from(labels.values());

export const normalizePoolSymbol = (value: unknown) => {
  const text = typeof value === 'string' ? value.normalize('NFKC') : '';
  const clean = Array.from(text).filter(char => {
    const code = char.codePointAt(0) ?? 0;
    return !(code < 0x20 || code === 0x7F || (code >= 0x200B && code <= 0x200F) ||
      (code >= 0x202A && code <= 0x202E) || (code >= 0x2060 && code <= 0x206F) || code === 0xFEFF);
  }).join('').replace(/\s+/g, ' ').trim();
  const chars = Array.from(clean);
  return chars.slice(0, 12).join('') + (chars.length > 12 ? '…' : '');
};

export const poolName = (symbol: unknown) => {
  const normalized = normalizePoolSymbol(symbol);
  return `incipio pool${ normalized ? ` · ${ normalized }` : '' }`;
};

export function getIncipioPoolEntry(hash: string): AddressRegistryEntry | undefined {
  const address = hash.toLowerCase();
  const pool = labels.get(address);
  if (!pool) return;
  const name = poolName(pool.symbol);
  const known = entries.get(address);
  if (known?.name === name) return known;
  const entry: AddressRegistryEntry = {
    address: pool.address,
    name,
    entity: 'incipio',
    kind: 'launchpad',
    role: 'pool',
    logo: poolLogo,
    addedAt: '',
    namedBy: 'incipio',
  };
  entries.set(address, entry);
  return entry;
}

export function getIncipioPoolLabel(hash: string) {
  return labels.get(hash.toLowerCase());
}

export function getIncipioPoolEntries(): Array<AddressRegistryEntry> {
  return Array.from(labels.values(), pool => getIncipioPoolEntry(pool.address)).filter(Boolean) as Array<AddressRegistryEntry>;
}

export function getIncipioPoolLabels(): Array<IncipioPoolLabel> {
  return Array.from(labels.values());
}

export function setIncipioPoolLabels(next: ReadonlyArray<IncipioPoolLabel>) {
  let changed = false;
  for (const pool of next) {
    const address = pool.address.toLowerCase();
    if (!address || !pool.tokenAddress) continue;
    const value = { address, tokenAddress: pool.tokenAddress.toLowerCase(), symbol: normalizePoolSymbol(pool.symbol) };
    if (JSON.stringify(labels.get(address)) !== JSON.stringify(value)) {
      labels.set(address, value);
      changed = true;
    }
  }
  if (changed) {
    snapshot = Array.from(labels.values());
    listeners.forEach(listener => listener());
  }
}

export function removeIncipioPoolLabels(addresses: ReadonlySet<string>) {
  let changed = false;
  for (const address of addresses) changed = labels.delete(address.toLowerCase()) || changed;
  if (changed) {
    snapshot = Array.from(labels.values());
    listeners.forEach(listener => listener());
  }
}

// The server's answer is the whole list: a pool that is no longer in it has lost its label.
export function replaceIncipioPoolLabels(next: ReadonlyArray<IncipioPoolLabel>) {
  if (next.length === 0) return;
  const kept = new Set(next.map(pool => pool.address.toLowerCase()));
  removeIncipioPoolLabels(new Set(Array.from(labels.keys()).filter(address => !kept.has(address))));
  setIncipioPoolLabels(next);
}

export function subscribeIncipioPools(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getIncipioPoolsSnapshot() {
  return snapshot;
}
