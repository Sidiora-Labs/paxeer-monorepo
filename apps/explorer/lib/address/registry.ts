export interface AddressRegistryEntry {
  address: string;
  name: string;
  entity: string;
  kind: 'exchange' | 'official';
  role: string;
  logo: { mark: string; full?: string };
  addedAt: string;
  namedBy: string;
}

// Add the next exchange or official wallet with one registry entry and its logo files in public/static/.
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
];

const registryByAddress = new Map(ADDRESS_REGISTRY.map((entry) => [ entry.address.toLowerCase(), entry ]));

export function getRegistryEntry(hash?: string | null, isContract = false): AddressRegistryEntry | undefined {
  const entry = hash ? registryByAddress.get(hash.toLowerCase()) : undefined;
  return entry && !isContract ? entry : undefined;
}

export function isRegistryName(entry: AddressRegistryEntry | undefined, name?: string | null): boolean {
  return Boolean(entry && name && entry.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase());
}

export function matchesRegistrySearch(term: string): Array<AddressRegistryEntry> {
  const query = term.trim().toLocaleLowerCase();
  if (query.length < 2) return [];

  return ADDRESS_REGISTRY.filter((entry) => {
    if (entry.address.toLowerCase() === query) return true;
    const words = `${ entry.name } ${ entry.entity }`.toLocaleLowerCase().split(/\s+/);
    return `${ entry.name } ${ entry.entity }`.toLocaleLowerCase().startsWith(query) || words.some(word => word.startsWith(query));
  });
}

export function mergeRegistrySearchResults<T extends { type: string; address_hash?: string | null; name?: string | null }>(
  items: ReadonlyArray<T>,
  term: string,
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
    return eligibleEntry && !item.name ? { ...item, name: eligibleEntry.name } : item;
  });

  return [
    ...matches.filter(entry => !seen.has(entry.address.toLowerCase())).map((entry) => ({
      type: 'address',
      name: entry.name,
      address_hash: entry.address,
      is_smart_contract_verified: false,
      is_smart_contract_address: false,
    } as unknown as T)),
    ...merged,
  ];
}
