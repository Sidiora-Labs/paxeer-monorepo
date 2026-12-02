// @vitest-environment jsdom
// @vitest-environment-options {"storageQuota":100000}

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const FIRST = '0x1111111111111111111111111111111111111111';
const SECOND = '0x2222222222222222222222222222222222222222';
const TOKEN = '0x00000000000000000000000000000000000000ab';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.resetModules();
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

async function account_storage_assigns_legacy_records_to_the_first_selected_address_once() {
  const repositories = await import('./repositories');
  const { selectStorageAccount } = await import('./registry');
  const portfolio = { hideDust: true, hiddenTokens: [TOKEN] };
  const recipients = [{ address: SECOND, label: 'Savings', timestamp: 1 }];
  const notifications = { lastTxCount: 91, lastActive: 1, seenFeatures: 2 };
  repositories.portfolioFiltersRepository.write(portfolio);
  repositories.recentRecipientsRepository.write(recipients);
  repositories.notificationStateRepository.write(notifications);
  selectStorageAccount(FIRST);
  selectStorageAccount(SECOND);
  expect(repositories.portfolioFiltersRepository.read()).toEqual({
    hideDust: false,
    hiddenTokens: [],
  });
  expect(repositories.recentRecipientsRepository.read()).toEqual([]);
  expect(repositories.notificationStateRepository.read().lastTxCount).toBeNull();
  vi.resetModules();
  const reopened = await import('./repositories');
  const registry = await import('./registry');
  registry.selectStorageAccount(FIRST.toUpperCase().replace('0X', '0x'));
  expect(reopened.portfolioFiltersRepository.read()).toEqual(portfolio);
  expect(reopened.recentRecipientsRepository.read()).toEqual(recipients);
  expect(reopened.notificationStateRepository.read()).toEqual(notifications);
  for (const repository of [
    reopened.portfolioFiltersRepository,
    reopened.recentRecipientsRepository,
    reopened.notificationStateRepository,
  ]) {
    expect(localStorage.getItem(repository.registration.key)).toBeNull();
    expect(localStorage.getItem(`${repository.registration.key}:${FIRST}`)).not.toBeNull();
  }
}

async function account_storage_migration_retains_its_source_when_the_device_is_full() {
  let repositories = await import('./repositories');
  let registry = await import('./registry');
  const portfolio = { hideDust: true, hiddenTokens: [TOKEN] };
  repositories.portfolioFiltersRepository.write(portfolio);
  const key = repositories.portfolioFiltersRepository.registration.key;
  const original = localStorage.getItem(key);
  let used = 0;
  for (let index = 0; index < localStorage.length; index += 1) {
    const current = localStorage.key(index)!;
    used += current.length + localStorage.getItem(current)!.length;
  }
  localStorage.setItem('space', 'x'.repeat(100000 - used - 'space'.length));
  expect(() => registry.selectStorageAccount(FIRST)).toThrow(
    expect.objectContaining({ code: 'STORAGE_WRITE_FAILED' })
  );
  expect(localStorage.getItem(key)).toBe(original);
  expect(localStorage.getItem(`${key}:${FIRST}`)).toBeNull();
  vi.resetModules();
  repositories = await import('./repositories');
  registry = await import('./registry');
  expect(() => registry.selectStorageAccount(FIRST)).toThrow(
    expect.objectContaining({ code: 'STORAGE_WRITE_FAILED' })
  );
  expect(localStorage.getItem(key)).toBe(original);
  localStorage.removeItem('space');
  registry.selectStorageAccount(FIRST);
  expect(repositories.portfolioFiltersRepository.read()).toEqual(portfolio);
  expect(localStorage.getItem(key)).toBeNull();
  registry.selectStorageAccount(SECOND);
  expect(repositories.portfolioFiltersRepository.read().hiddenTokens).toEqual([]);
}

async function account_storage_reset_clears_all_addresses_and_global_preferences_stay_on_switch() {
  const { portfolioFiltersRepository, preferencesRepository } = await import('./repositories');
  const { selectStorageAccount, resetStorageForLifecycle } = await import('./registry');
  preferencesRepository.update((preferences) => ({ ...preferences, currency: 'EUR' }));
  selectStorageAccount(FIRST);
  portfolioFiltersRepository.write({ hideDust: true, hiddenTokens: [TOKEN] });
  selectStorageAccount(SECOND);
  portfolioFiltersRepository.write({ hideDust: false, hiddenTokens: [TOKEN] });
  resetStorageForLifecycle('custody-switch');
  expect(preferencesRepository.read().currency).toBe('EUR');
  expect(portfolioFiltersRepository.read(FIRST).hideDust).toBe(true);
  expect(portfolioFiltersRepository.read(SECOND).hiddenTokens).toEqual([TOKEN]);
  resetStorageForLifecycle('reset');
  expect(portfolioFiltersRepository.read(FIRST).hiddenTokens).toEqual([]);
  expect(portfolioFiltersRepository.read(SECOND).hiddenTokens).toEqual([]);
  expect(
    localStorage.getItem(`${portfolioFiltersRepository.registration.key}:${FIRST}`)
  ).toBeNull();
  expect(
    localStorage.getItem(`${portfolioFiltersRepository.registration.key}:${SECOND}`)
  ).toBeNull();
}

test(
  account_storage_assigns_legacy_records_to_the_first_selected_address_once.name,
  account_storage_assigns_legacy_records_to_the_first_selected_address_once
);
test(
  account_storage_migration_retains_its_source_when_the_device_is_full.name,
  account_storage_migration_retains_its_source_when_the_device_is_full
);
test(
  account_storage_reset_clears_all_addresses_and_global_preferences_stay_on_switch.name,
  account_storage_reset_clears_all_addresses_and_global_preferences_stay_on_switch
);
