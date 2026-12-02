import {
  defineStorageRepository,
  registerStorageAccountRemoval,
  resetStorageForLifecycle,
  selectStorageAccount,
  storageAccountAddress,
} from './registry';
import './swap-records';

const accountIndexRepository = defineStorageRepository<string[]>({
  id: 'storage-account-index',
  key: 'paxport:v1:storage-account-index',
  owner: 'accounts',
  schema: 'Lowercase local account addresses',
  version: 1,
  area: 'local',
  sensitivity: 'private-metadata',
  retention: 'Until account removal, reset, or uninstall',
  quotaBytes: 16_384,
  migration: 'Track the provider account list without reading vault records',
  resetOn: ['reset', 'uninstall'],
  corruption: 'fail-closed',
  prohibitedData: ['mnemonic', 'private key', 'unlock secret', 'authentication credential'],
  fallback: () => [],
  parse: (input) => {
    if (!Array.isArray(input) || input.some((entry) => typeof entry !== 'string'))
      throw new TypeError('Storage account index is invalid');
    return [...new Set(input.map(storageAccountAddress))].sort();
  },
});

registerStorageAccountRemoval('notification-delivery', (value, address) => {
  if (
    !value ||
    typeof value !== 'object' ||
    !('accounts' in value) ||
    !value.accounts ||
    typeof value.accounts !== 'object'
  )
    throw new TypeError('Notification account cursors are invalid');
  return {
    ...value,
    accounts: Object.fromEntries(
      Object.entries(value.accounts).filter(([key]) => key.split(':')[1] !== address)
    ),
  };
});

export function synchronizeAccountStorage(
  accounts: readonly { address: string; kind: string }[],
  activeAddress: string | null
): void {
  const addresses = [
    ...new Set(
      accounts
        .filter((account) => account.kind === 'local')
        .map((account) => storageAccountAddress(account.address))
    ),
  ].sort();
  const previous = accountIndexRepository.read();
  for (const address of previous) {
    if (!addresses.includes(address)) resetStorageForLifecycle('account-removal', address);
  }
  if (JSON.stringify(previous) !== JSON.stringify(addresses))
    accountIndexRepository.write(addresses);
  selectStorageAccount(activeAddress);
}
