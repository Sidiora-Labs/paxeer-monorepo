import { getIncipioPoolEntry, getIncipioPoolEntries } from './incipioPools';

export interface AddressRegistryEntry {
  address: string;
  name: string;
  entity: string;
  kind: 'exchange' | 'official' | 'launchpad' | 'perps';
  role: string;
  logo: { mark: string; full?: string };
  addedAt: string;
  namedBy: string;
}

// Add the next exchange, official wallet or product contract with one entry and its logo files in public/static/.
// The launchpad's pools are not listed here: incipioPools holds them and learns new ones at run time.
export const ADDRESS_REGISTRY: ReadonlyArray<AddressRegistryEntry> = [
  {
    address: '0xcD58a547A6Fe6C810c0F18053c946AAb0d5016FF',
    name: 'Azbit Exchange Wallet',
    entity: 'Azbit',
    kind: 'exchange',
    role: 'exchange wallet',
    logo: {
      mark: '/explorer/static/exchanges/azbit-mark.svg',
      full: '/explorer/static/exchanges/azbit.svg',
    },
    addedAt: '2026-12-24',
    namedBy: 'Paxeer Network',
  },
  {
    address: '0x61d2aC01bFFFc700899ba3A5B01F2F6b4e18869B',
    name: 'Azbit Exchange Wallet',
    entity: 'Azbit',
    kind: 'exchange',
    role: 'exchange wallet',
    logo: {
      mark: '/explorer/static/exchanges/azbit-mark.svg',
      full: '/explorer/static/exchanges/azbit.svg',
    },
    addedAt: '2026-12-24',
    namedBy: 'Paxeer Network',
  },
  {
    address: '0x12598F221f1e645322C7665537D4Ab130281f51d',
    name: 'Official Sidiora Labs OPS Wallet',
    entity: 'Sidiora Labs',
    kind: 'official',
    role: 'operations wallet',
    logo: {
      mark: '/explorer/static/official/sidiora-labs-mark.png',
      full: '/explorer/static/official/sidiora-labs.png',
    },
    addedAt: '2026-12-24',
    namedBy: 'Sidiora Labs',
  },
  ...[
    [ '0x3993D004166738d1069B5C4e0a923f7B9D5D8830', 'incipio Factory' ],
    [ '0x78FB06f525cD964388f2305A489035263E31C6e4', 'incipio Router' ],
    [ '0x793006f4F321b8863F26DBD75b11bAa01DA181dc', 'incipio Quoter' ],
    [ '0x1dC357d2B7B850332a91F06A9E66634F46fC4Ba7', 'incipio Pool Registry' ],
    [ '0x7b14808b72f61664cDb79D25E6d1587655571a66', 'incipio Fee Collector' ],
    [ '0x05681dA6f611C2dfFD3E92611F6dE2d247647927', 'incipio Fee Claims' ],
    [ '0xe8DcC844a8006dbf64f5Bb851bCad90292a6409B', 'incipio Fee Rights NFT' ],
    [ '0xBb82d74E071e03d8E68F1d78Fae9EFe8b6b7A723', 'incipio Treasury' ],
    [ '0xF3669eDc475Cb6E1F0d7635240ABD8e8FB7E20C6', 'incipio Settings' ],
    [ '0x622E1bb90E0E2B6E6e5e9e2DbE1555389E8A3EF6', 'incipio Event Log' ],
    [ '0x0FB5E510372Bd3EddFED16A5Dd766d4473CffcF0', 'incipio Plugin Registry' ],
    [ '0x0c60Ea33B1DD602A17E1EF1875eE912F3fad71BE', 'incipio Pool Code' ],
  ].map(([ address, name ]) => ({
    address,
    name,
    entity: 'incipio',
    kind: 'launchpad' as const,
    role: name.replace('incipio ', '').toLowerCase(),
    logo: { mark: '/explorer/static/products/incipio-mark.png' },
    addedAt: '2026-12-24',
    namedBy: 'incipio',
  })),
  ...[
    [ '0x0000000000000000000000000000000000001015', 'Paxeer Xtrades Exchange' ],
    [ '0xe47d4616E2d74602c17CFB339bC4911aFC9e85C6', 'Paxeer Xtrades Collateral Vault' ],
    [ '0xFF167C03Cbd86c0DA321BEe1EE12dF573Fd606E5', 'Paxeer Xtrades Fees' ],
    [ '0xf94a9aCbB39CcbeF8274D6ebCD18fA95B20844D3', 'Paxeer Xtrades Insurance Fund' ],
    [ '0x0000000000000000000000000000000000001020', 'Paxeer Xtrades Price Feed' ],
  ].map(([ address, name ]) => ({
    address,
    name,
    entity: 'Paxeer Xtrades',
    kind: 'perps' as const,
    role: name.replace('Paxeer Xtrades ', '').toLowerCase(),
    logo: { mark: '/explorer/static/products/xtrades-mark.png' },
    addedAt: '2026-12-24',
    namedBy: 'Paxeer Xtrades',
  })),
];

const registryByAddress = new Map(ADDRESS_REGISTRY.map((entry) => [ entry.address.toLowerCase(), entry ]));

export function getRegistryEntry(hash?: string | null, isContract = false): AddressRegistryEntry | undefined {
  const entry = hash ? registryByAddress.get(hash.toLowerCase()) : undefined;
  if (!entry) return hash ? getIncipioPoolEntry(hash) : undefined;
  return isProductEntry(entry) || !isContract ? entry : undefined;
}

// Our products' own contracts and accounts: their name stands before the raw contract name.
export function isProductEntry(entry?: AddressRegistryEntry): boolean {
  return entry?.kind === 'launchpad' || entry?.kind === 'perps';
}

export function isRegistryName(entry: AddressRegistryEntry | undefined, name?: string | null): boolean {
  return Boolean(entry && name && entry.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase());
}

export function matchesRegistrySearch(term: string): Array<AddressRegistryEntry> {
  const query = term.trim().toLocaleLowerCase();
  if (query.length < 2) return [];

  const entries = [ ...ADDRESS_REGISTRY, ...getIncipioPoolEntries() ];
  return entries.filter((entry) => {
    if (entry.address.toLowerCase() === query) return true;
    // from the start of any word on, so that "fee collector" finds the incipio Fee Collector
    return ` ${ entry.name } ${ entry.entity }`.toLocaleLowerCase().includes(` ${ query }`);
  });
}

export function mergeRegistrySearchResults<T extends { type: string; address_hash?: string | null; name?: string | null }>(
  items: ReadonlyArray<T>,
  term: string,
  maxPools = 25,
): Array<T> {
  const matches = matchesRegistrySearch(term);
  if (matches.length === 0) return items as Array<T>;

  const byAddress = new Map(matches.map(entry => [ entry.address.toLowerCase(), entry ]));
  const seen = new Set<string>();
  const merged = items.map((item) => {
    const entry = item.address_hash ? byAddress.get(item.address_hash.toLowerCase()) : undefined;
    if (!entry) return item;
    seen.add(entry.address.toLowerCase());
    const eligibleEntry = getRegistryEntry(item.address_hash, item.type === 'contract');
    return eligibleEntry && (isProductEntry(eligibleEntry) || !item.name) ? { ...item, name: eligibleEntry.name } : item;
  });

  const query = term.trim().toLocaleLowerCase();
  const isExactPool = (entry: AddressRegistryEntry) => entry.name.toLocaleLowerCase().endsWith(` · ${ query }`);
  const missing = matches.filter(entry => !seen.has(entry.address.toLowerCase()));
  const pools = missing.filter(entry => entry.role === 'pool')
    .sort((a, b) => Number(isExactPool(b)) - Number(isExactPool(a)))
    .slice(0, maxPools);
  const toItem = (entry: AddressRegistryEntry) => ({
    type: 'address',
    name: entry.name,
    address_hash: entry.address,
    is_smart_contract_verified: false,
    is_smart_contract_address: isProductEntry(entry),
  } as unknown as T);

  return [ ...missing.filter(entry => entry.role !== 'pool').map(toItem), ...merged, ...pools.map(toItem) ];
}
