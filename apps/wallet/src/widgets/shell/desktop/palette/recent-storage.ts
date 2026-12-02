import { defineStorageRepository } from '@/platform/storage/registry';

export const RECENT_LIMIT = 5;

export function isRecentItemKey(key: string): boolean {
  return (
    /^[a-z][a-z0-9_.-]{0,63}:[a-z][a-z0-9_.-]{0,95}$/i.test(key) &&
    !/0x[0-9a-f]{40}|[0-9a-f]{64}/i.test(key)
  );
}

function parseRecentKeys(input: unknown): string[] {
  if (
    !Array.isArray(input) ||
    input.length > RECENT_LIMIT ||
    input.some((key) => typeof key !== 'string' || !isRecentItemKey(key)) ||
    new Set(input).size !== input.length
  ) {
    throw new TypeError('Recent item keys are invalid');
  }
  return [...input];
}

export const paletteRecentRepository = defineStorageRepository<string[]>({
  id: 'palette-recents',
  key: 'paxport:v1:palette-recents',
  owner: 'command-palette',
  schema: 'Recent item keys',
  version: 1,
  area: 'local',
  sensitivity: 'private-metadata',
  retention: 'Five most recent item keys until logout, account removal, reset or uninstall',
  quotaBytes: 2048,
  migration: 'No legacy recent items',
  resetOn: ['reset', 'logout', 'custody-switch', 'account-removal', 'uninstall'],
  corruption: 'reset-and-signal',
  prohibitedData: ['amounts', 'addresses', 'item titles', 'mnemonic', 'private key', 'credentials'],
  fallback: () => [],
  parse: parseRecentKeys,
});
