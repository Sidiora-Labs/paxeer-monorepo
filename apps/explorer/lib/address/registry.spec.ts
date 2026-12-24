import { existsSync } from 'node:fs';
import { getAddress } from 'viem';

import { describe, expect, it } from 'vitest';

import {
  ADDRESS_REGISTRY,
  getRegistryEntry,
  matchesRegistrySearch,
  mergeRegistrySearchResults,
} from './registry';

describe('address registry', () => {
  it('looks up entries case-insensitively and handles missing hashes', () => {
    const entry = ADDRESS_REGISTRY[0];
    expect(getRegistryEntry(entry.address.toLowerCase())).toEqual(entry);
    expect(getRegistryEntry(entry.address, true)).toBeUndefined();
    expect(getRegistryEntry('0x0000000000000000000000000000000000000000')).toBeUndefined();
    expect(getRegistryEntry()).toBeUndefined();
  });

  it('keeps checksummed unique addresses and existing logo files', () => {
    const addresses = ADDRESS_REGISTRY.map(entry => entry.address.toLowerCase());
    expect(new Set(addresses).size).toBe(addresses.length);
    for (const entry of ADDRESS_REGISTRY) {
      expect(getAddress(entry.address)).toBe(entry.address);
      expect(existsSync(new URL(`../../public${ entry.logo.mark.replace('/explorer', '') }`, import.meta.url))).toBe(true);
      if (entry.logo.full) {
        expect(existsSync(new URL(`../../public${ entry.logo.full.replace('/explorer', '') }`, import.meta.url))).toBe(true);
      }
    }
  });

  it('finds the official wallet by its name and excludes it from exchange wallets', () => {
    const official = ADDRESS_REGISTRY.find(entry => entry.kind === 'official');
    expect(official?.address).toBe('0x12598F221f1e645322C7665537D4Ab130281f51d');
    expect(matchesRegistrySearch('sidiora')).toContainEqual(official);
    expect(matchesRegistrySearch('ops')).toContainEqual(official);
    expect(matchesRegistrySearch('official')).toContainEqual(official);
    expect(matchesRegistrySearch('exchange')).not.toContainEqual(official);
    expect(ADDRESS_REGISTRY.filter(entry => entry.kind === 'exchange')).toEqual([ ADDRESS_REGISTRY[0] ]);
  });

  it('matches names and entities, leaves misses untouched, and merges without duplicates', () => {
    expect(matchesRegistrySearch('Azbit ex')).toHaveLength(1);
    expect(matchesRegistrySearch('exchange')[0]?.entity).toBe('Azbit');
    expect(matchesRegistrySearch('zz')).toEqual([]);

    const untouched = [ { type: 'transaction', transaction_hash: '0x1' } ];
    expect(mergeRegistrySearchResults(untouched, 'zz')).toBe(untouched);

    const merged = mergeRegistrySearchResults([
      { type: 'address', address_hash: ADDRESS_REGISTRY[0].address, name: null },
    ], 'Azbit');
    expect(merged).toHaveLength(1);
    expect(merged[0].name).toBe(ADDRESS_REGISTRY[0].name);

    expect(mergeRegistrySearchResults([
      { type: 'address', address_hash: ADDRESS_REGISTRY[0].address, name: ADDRESS_REGISTRY[0].name },
    ], 'Azbit')[0].name).toBe(ADDRESS_REGISTRY[0].name);
    expect(mergeRegistrySearchResults([
      { type: 'address', address_hash: ADDRESS_REGISTRY[0].address, name: 'Private wallet' },
    ], 'Azbit')[0].name).toBe('Private wallet');
    expect(mergeRegistrySearchResults([
      { type: 'contract', address_hash: ADDRESS_REGISTRY[0].address, name: null },
    ], 'Azbit')).toHaveLength(1);

    const added = mergeRegistrySearchResults<{ type: string; address_hash?: string; name?: string | null }>([], 'Azbit');
    expect(added).toHaveLength(1);
    expect(added[0].address_hash).toBe(ADDRESS_REGISTRY[0].address);
  });
});
