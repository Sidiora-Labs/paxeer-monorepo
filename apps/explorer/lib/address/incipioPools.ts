import seed from './incipio-pools-seed.json';
import type { AddressRegistryEntry } from './registry';

export interface IncipioPoolLabel {
  address: string;
  tokenAddress: string;
  symbol: string;
}

export interface IncipioContractOrigin {
  transactionHash: string;
  creator: string;
}

export interface FirstSeenOrigin {
  kind: 'first_seen' | 'unknown';
  transactionHash?: string;
}

export interface IncipioPoolsServerState {
  labels: Map<string, IncipioPoolLabel>;
  entries: Map<string, AddressRegistryEntry>;
  listeners: Set<() => void>;
  snapshot: Array<IncipioPoolLabel>;
  lastRefresh: number;
  lastAttempt: number;
  refreshPromise?: Promise<void>;
  hasGoodRead: boolean;
  retryIndex: number;
  nextRetryAt: number;
  hiddenAddresses: Set<string>;
  retryTimer?: ReturnType<typeof setTimeout>;
  origins: Map<string, IncipioContractOrigin>;
  firstSeen: Map<string, FirstSeenOrigin>;
  firstSeenReads: Map<string, Promise<FirstSeenOrigin>>;
  firstSeenActive: number;
}

declare global {
  // The server bundle and page-route bundle share this state in one process.
  var INCIPIO_POOLS_SERVER_STATE: IncipioPoolsServerState | undefined;
}

const poolLogo = { mark: '/explorer/static/products/incipio-mark.png' };

const createState = (): IncipioPoolsServerState => {
  const labels = new Map<string, IncipioPoolLabel>((seed as Array<IncipioPoolLabel>).map(pool => [ pool.address, pool ]));
  return {
    labels,
    entries: new Map<string, AddressRegistryEntry>(),
    listeners: new Set<() => void>(),
    snapshot: Array.from(labels.values()),
    lastRefresh: 0,
    lastAttempt: 0,
    hasGoodRead: false,
    retryIndex: 0,
    nextRetryAt: 0,
    hiddenAddresses: new Set<string>(),
    origins: new Map<string, IncipioContractOrigin>(),
    firstSeen: new Map<string, FirstSeenOrigin>(),
    firstSeenReads: new Map<string, Promise<FirstSeenOrigin>>(),
    firstSeenActive: 0,
  };
};

const state = typeof window === 'undefined' ?
  (globalThis.INCIPIO_POOLS_SERVER_STATE ??= createState()) :
  createState();
const { labels, entries, listeners } = state;

export function getIncipioPoolsServerState() {
  return state;
}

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
    state.snapshot = Array.from(labels.values());
    listeners.forEach(listener => listener());
  }
}

export function removeIncipioPoolLabels(addresses: ReadonlySet<string>) {
  let changed = false;
  for (const address of addresses) {
    const normalized = address.toLowerCase();
    changed = labels.delete(normalized) || changed;
    state.origins.delete(normalized);
  }
  if (changed) {
    state.snapshot = Array.from(labels.values());
    listeners.forEach(listener => listener());
  }
}

export function getIncipioContractOrigin(address: string) {
  return state.origins.get(address.toLowerCase());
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
  return state.snapshot;
}
