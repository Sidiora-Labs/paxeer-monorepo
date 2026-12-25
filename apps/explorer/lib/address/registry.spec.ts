import { existsSync } from 'node:fs';
import { getAddress } from 'viem';

import { describe, expect, it } from 'vitest';

import { getIncipioPoolLabels } from './incipioPools';
import {
  ADDRESS_REGISTRY,
  getRegistryEntry,
  isProductEntry,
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
    expect(ADDRESS_REGISTRY.filter(entry => entry.kind === 'exchange')).toHaveLength(2);
  });

  it('matches both Azbit wallets by name and entity, leaves misses untouched, and merges without duplicates', () => {
    const azbitAddresses = [
      '0xcD58a547A6Fe6C810c0F18053c946AAb0d5016FF',
      '0x61d2aC01bFFFc700899ba3A5B01F2F6b4e18869B',
    ];
    expect(matchesRegistrySearch('Azbit ex')).toHaveLength(2);
    expect(matchesRegistrySearch('azbit').map(entry => entry.address)).toEqual(azbitAddresses);
    expect(matchesRegistrySearch('exchange').map(entry => entry.address)).toEqual([ ...azbitAddresses, '0x0000000000000000000000000000000000001015' ]);
    for (const term of [ 'azbit' ]) {
      expect(matchesRegistrySearch(term).map(entry => entry.address)).toEqual(azbitAddresses);
    }
    expect(matchesRegistrySearch('wallet').map(entry => entry.address)).toEqual(expect.arrayContaining(azbitAddresses));
    expect(ADDRESS_REGISTRY.every(entry => !/hot wallet/i.test(`${ entry.name } ${ entry.role }`))).toBe(true);
    expect(matchesRegistrySearch('zz')).toEqual([]);

    const untouched = [ { type: 'transaction', transaction_hash: '0x1' } ];
    expect(mergeRegistrySearchResults(untouched, 'zz')).toBe(untouched);

    const merged = mergeRegistrySearchResults([
      { type: 'address', address_hash: ADDRESS_REGISTRY[0].address, name: null },
    ], 'Azbit');
    expect(merged).toHaveLength(2);
    expect(merged[0].name).toBe(ADDRESS_REGISTRY[0].name);
    expect(merged.map(item => item.address_hash).sort()).toEqual([ ...azbitAddresses ].sort());

    expect(mergeRegistrySearchResults([
      { type: 'address', address_hash: ADDRESS_REGISTRY[0].address, name: ADDRESS_REGISTRY[0].name },
    ], 'Azbit')[0].name).toBe(ADDRESS_REGISTRY[0].name);
    expect(mergeRegistrySearchResults([
      { type: 'address', address_hash: ADDRESS_REGISTRY[0].address, name: 'Private wallet' },
    ], 'Azbit').find(item => item.address_hash === ADDRESS_REGISTRY[0].address)?.name).toBe('Private wallet');
    expect(mergeRegistrySearchResults([
      { type: 'contract', address_hash: ADDRESS_REGISTRY[0].address, name: null },
    ], 'Azbit')).toHaveLength(2);

    const added = mergeRegistrySearchResults<{ type: string; address_hash?: string; name?: string | null }>([], 'Azbit');
    expect(added).toHaveLength(2);
    expect(added.map(item => item.address_hash)).toEqual(azbitAddresses);
    const serviceReturnedOne = mergeRegistrySearchResults([
      { type: 'address', address_hash: azbitAddresses[1], name: null },
    ], 'Azbit');
    expect(serviceReturnedOne.map(item => item.address_hash)).toEqual(azbitAddresses);
  });

  it('labels our products under their written names, contracts too', () => {
    const products = ADDRESS_REGISTRY.filter(isProductEntry);
    expect(products.length).toBeGreaterThan(5);
    for (const entry of products) {
      expect(entry.name).toMatch(/^(incipio|Paxeer Xtrades) /);
      expect(getRegistryEntry(entry.address, true)).toBe(entry);
    }
    expect(ADDRESS_REGISTRY.filter(entry => entry.kind === 'exchange').every(entry => entry.entity === 'Azbit')).toBe(true);
  });

  it('names our product\'s contract by its label where the search answered with the raw contract name', () => {
    const entry = ADDRESS_REGISTRY.find(item => item.name === 'incipio Pool Code');
    const found = mergeRegistrySearchResults([ { type: 'contract', address_hash: entry?.address, name: 'PoolBeacon' } ], 'pool code');
    expect(found.filter(item => item.address_hash === entry?.address).map(item => item.name)).toEqual([ 'incipio Pool Code' ]);
  });

  it('puts the contracts first, the pool with the searched symbol next, and holds the number of pools', () => {
    const pools = getIncipioPoolLabels();
    const symbol = pools[pools.length - 1].symbol;
    const none: Array<{ type: string; address_hash?: string; name?: string | null }> = [];
    const isPool = (item: { name?: string | null }) => Boolean(item.name?.startsWith('incipio pool'));

    const short = mergeRegistrySearchResults(none, 'incipio', 5);
    expect(short.filter(item => item.name?.startsWith('incipio pool ·') || item.name === 'incipio pool')).toHaveLength(5);
    expect(mergeRegistrySearchResults(none, 'incipio').filter(isPool).length).toBeGreaterThan(5);
    expect(mergeRegistrySearchResults(none, symbol, 5).find(isPool)?.name?.toLowerCase()).toBe(`incipio pool · ${ symbol }`.toLowerCase());
  });
});
