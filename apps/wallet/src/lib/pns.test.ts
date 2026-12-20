import { afterEach, expect, test, vi } from 'vitest';
import { createNamesClient } from '@sidioralabs/paxeer-wallet-core/names';
import {
  namesPorts,
  pnsConfigured,
  readPnsContracts,
  lookup,
  lookupDomain,
  register,
  registerName,
  renew,
  renewName,
  transfer,
  transferName,
  setPrimary,
  setPrimaryName,
  PNS_CHAIN_ID,
} from './pns';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('the app validates the three public contract settings together', () => {
  vi.stubEnv('NEXT_PUBLIC_PNS_CONTROLLER', `0x${'11'.repeat(20)}`);
  vi.stubEnv('NEXT_PUBLIC_PNS_PUBLIC_RESOLVER', `0x${'22'.repeat(20)}`);
  vi.stubEnv('NEXT_PUBLIC_PNS_REVERSE_REGISTRAR', undefined);
  expect(pnsConfigured()).toBe(false);
  expect(() => readPnsContracts()).toThrow('missing reverseRegistrar');
  vi.stubEnv('NEXT_PUBLIC_PNS_REVERSE_REGISTRAR', `0x${'33'.repeat(20)}`);
  expect(pnsConfigured()).toBe(true);
  expect(readPnsContracts()).toEqual(createNamesClient(namesPorts).readPnsContracts());
  expect(namesPorts.chainId).toBe(PNS_CHAIN_ID);
});

test('the legacy lookup alias uses the same-origin names proxy', async () => {
  vi.stubEnv('NEXT_PUBLIC_PNS_API_BASE', undefined);
  const fetchIndexer = vi.fn<typeof fetch>(async () => Response.json({ items: [] }));
  vi.stubGlobal('fetch', fetchIndexer);
  await expect(lookupDomain('alice.pax')).resolves.toEqual([]);
  expect(fetchIndexer).toHaveBeenCalledExactlyOnceWith(
    '/wallet/api/pns/api/v1/domains:lookup?name=alice.pax&only_active=true'
  );
});

test('the app keeps legacy aliases for the bound package methods', async () => {
  expect(lookupDomain).toBe(lookup);
  expect(registerName).toBe(register);
  expect(renewName).toBe(renew);
  expect(transferName).toBe(transfer);
  expect(setPrimaryName).toBe(setPrimary);
  vi.stubEnv('NEXT_PUBLIC_PNS_API_BASE', undefined);
  const domains = [{ id: 'alice', name: 'alice.pax' }];
  const fetchIndexer = vi.fn<typeof fetch>(async () => Response.json({ items: domains }));
  vi.stubGlobal('fetch', fetchIndexer);
  await expect(lookup('alice.pax')).resolves.toEqual(domains);
  expect(fetchIndexer).toHaveBeenCalledExactlyOnceWith(
    '/wallet/api/pns/api/v1/domains:lookup?name=alice.pax&only_active=true'
  );
});
