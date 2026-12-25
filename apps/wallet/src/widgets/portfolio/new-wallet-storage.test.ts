// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NEW_WALLET_BOOT_SCRIPT } from './newWalletBoot';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.resetModules();
});

describe('raw new-wallet storage boundaries', () => {
  it('writes raw values that the real boot script reads for both choices and all flags', async () => {
    const { newWalletLocalStorage, newWalletSessionStorage, newWalletStorageKeys } = await import('./new-wallet-storage');
    const { readChoice, newWalletChosen, sessionFlag } = await import('./newWalletChoice');
    const at = Date.now();
    newWalletLocalStorage.setItem(newWalletStorageKeys.CHOICE_KEY, JSON.stringify({ choice: 'new', at }));
    newWalletLocalStorage.setItem(newWalletStorageKeys.OPENED_KEY, String(at));
    expect(localStorage.getItem(newWalletStorageKeys.CHOICE_KEY)).toBe(JSON.stringify({ choice: 'new', at }));
    expect(readChoice()).toEqual({ choice: 'new', at });
    expect(newWalletChosen()).toBe(true);
    newWalletLocalStorage.setItem(newWalletStorageKeys.CHOICE_KEY, JSON.stringify({ choice: 'later', at }));
    expect(readChoice()).toEqual({ choice: 'later', at });
    for (const flag of ['classic', 'handoff', 'bounced', 'prompted'] as const) {
      newWalletSessionStorage.setItem(`${newWalletStorageKeys.SESSION_PREFIX}${flag}`, '1');
      expect(sessionFlag(flag)).toBe(true);
      expect(sessionStorage.getItem(`${newWalletStorageKeys.SESSION_PREFIX}${flag}`)).toBe('1');
    }
    const fakeWindow = {
      location: { pathname: '/wallet/', search: '', hash: '', replace: vi.fn() },
      localStorage,
      sessionStorage,
      navigator: { onLine: true },
      __paxeerNewWallet: undefined,
    } as any;
    new Function('window', NEW_WALLET_BOOT_SCRIPT)(fakeWindow);
    expect(fakeWindow.__paxeerNewWallet).toBeDefined();
  });

  it('reads old raw values and leaves corrupt values in place', async () => {
    const { readChoice } = await import('./newWalletChoice');
    localStorage.setItem('paxeer.newWallet', JSON.stringify({ choice: 'later', at: 42 }));
    expect(readChoice()).toEqual({ choice: 'later', at: 42 });
    localStorage.setItem('paxeer.newWallet', '{broken');
    expect(readChoice()).toBeNull();
    expect(localStorage.getItem('paxeer.newWallet')).toBe('{broken');
  });

  it('round trips page-return bytes and refuses overlapping namespaces only within one area', async () => {
    const { pageReturnStorage } = await import('./new-wallet-storage');
    const record = JSON.stringify({ path: '/wallet/account', shellUrl: '/wallet/' });
    pageReturnStorage.setItem('paxport:v1:page-return', record);
    expect(pageReturnStorage.getItem('paxport:v1:page-return')).toBe(record);
    const { defineStorageNamespace } = await import('@/platform/storage/registry');
    const common = {
      owner: 'test', schema: 'test', version: 1, sensitivity: 'public' as const, retention: 'test', quotaBytes: 1000,
      migration: 'test', resetOn: ['reset'] as const, corruption: 'fail-closed' as const,
      prohibitedData: ['mnemonic', 'private key'] as const, maxRecords: 2,
      parse: () => undefined,
    };
    defineStorageNamespace({ ...common, id: 'overlap-local-a', key: 'test-overlap:', area: 'local' });
    expect(() => defineStorageNamespace({ ...common, id: 'overlap-local-b', key: 'test-overlap:item', area: 'local' })).toThrow(/Duplicate/);
    expect(() => defineStorageNamespace({ ...common, id: 'overlap-session', key: 'test-overlap:', area: 'session' })).not.toThrow();
  });
});
