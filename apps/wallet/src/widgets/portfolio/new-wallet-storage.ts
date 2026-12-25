import { defineStorageNamespace } from '@/platform/storage/registry';

const CHOICE_KEY = 'paxeer.newWallet';
const OPENED_KEY = 'paxeer.newWallet.opened';
const CARD_KEY = 'paxeer.newWalletCard.dismissed';
const SESSION_PREFIX = 'paxeer.newWallet.';
const SESSION_KEYS = ['classic', 'handoff', 'bounced', 'prompted'].map((flag) => SESSION_PREFIX + flag);
const PAGE_RETURN_KEY = 'paxport:v1:page-return';

// Only the key is checked: the readers judge the value, and one they cannot read counts as no value
// (newWalletChoice.ts, ShellHeader.tsx), without a notice to the person.
function knownKey(...keys: string[]): (key: string) => void {
  return (key) => {
    if (!keys.includes(key)) throw new TypeError('Key is not part of the registered namespace');
  };
}

const base = {
  owner: 'wallet-shell',
  version: 1,
  sensitivity: 'public' as const,
  retention: 'Until dismissed or the browser session ends',
  quotaBytes: 16_384,
  migration: 'Keep the existing raw browser storage bytes in place',
  resetOn: ['reset', 'uninstall'] as const,
  corruption: 'fail-closed' as const,
  prohibitedData: ['mnemonic', 'private key'] as const,
  maxRecords: 16,
};

export const newWalletLocalStorage = defineStorageNamespace({
  ...base,
  id: 'new-wallet-local',
  key: CHOICE_KEY,
  schema: 'Raw new-wallet choice, opened marker, and card dismissal marker',
  area: 'local' as const,
  parse: knownKey(CHOICE_KEY, OPENED_KEY, CARD_KEY),
});

export const newWalletSessionStorage = defineStorageNamespace({
  ...base,
  id: 'new-wallet-session',
  key: SESSION_PREFIX,
  schema: 'Raw new-wallet session flags',
  area: 'session' as const,
  parse: knownKey(...SESSION_KEYS),
});

export const pageReturnStorage = defineStorageNamespace({
  ...base,
  id: 'page-return',
  key: PAGE_RETURN_KEY,
  schema: 'Raw shell page return record',
  area: 'session' as const,
  parse: knownKey(PAGE_RETURN_KEY),
});

export const newWalletStorageKeys = { CHOICE_KEY, OPENED_KEY, CARD_KEY, SESSION_PREFIX } as const;
