// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, test, vi } from 'vitest';
import { resetStorageForLifecycle } from '@/platform/storage/registry';
import { getBackgroundFailures } from '@/platform/status/background-failures';
import { paletteRecentRepository } from './recent-storage';
import type { ShellApi } from '../../context';
import {
  RECENT_LIMIT,
  closePalette,
  collectPaletteItems,
  getPaletteState,
  getRecentKeys,
  goToScreen,
  isPaletteOpen,
  openPalette,
  recordRecent,
  registerPaletteItems,
  resetPaletteForTests,
  setPaletteShell,
  subscribePalette,
  subscribePaletteSources,
  togglePalette,
  type PaletteItem,
} from './registry';

function fake(id: string, group: PaletteItem['group'] = 'tokens', title = id): PaletteItem {
  return { id, group, title, run: vi.fn() };
}

beforeEach(() => {
  resetPaletteForTests();
  localStorage.clear();
});
afterEach(() => {
  resetPaletteForTests();
  vi.restoreAllMocks();
});

describe('registerPaletteItems', () => {
  it('collects list sources in registration order with keys source:id', () => {
    registerPaletteItems('portfolio', [fake('pax'), fake('usdc')]);
    registerPaletteItems('contacts', [fake('ana', 'contacts')]);
    const items = collectPaletteItems();
    expect(items.map((i) => i.key)).toEqual(['portfolio:pax', 'portfolio:usdc', 'contacts:ana']);
    expect(items.map((i) => i.order)).toEqual([0, 1, 2]);
  });

  it('reads a function source each time the items are collected', () => {
    let accounts = [fake('a1', 'accounts')];
    registerPaletteItems('accounts', () => accounts);
    expect(collectPaletteItems().map((i) => i.id)).toEqual(['a1']);
    accounts = [fake('a1', 'accounts'), fake('a2', 'accounts')];
    expect(collectPaletteItems().map((i) => i.id)).toEqual(['a1', 'a2']);
  });

  it('returns an unregister call; a stale one does not remove a newer registration', () => {
    const first = registerPaletteItems('tokens', [fake('pax')]);
    const second = registerPaletteItems('tokens', [fake('usdc')]);
    expect(collectPaletteItems().map((i) => i.id)).toEqual(['usdc']);
    first();
    expect(collectPaletteItems().map((i) => i.id)).toEqual(['usdc']);
    second();
    expect(collectPaletteItems()).toEqual([]);
    second();
    expect(collectPaletteItems()).toEqual([]);
  });

  it('keeps the place of a source that registers again', () => {
    registerPaletteItems('a', [fake('x')]);
    registerPaletteItems('b', [fake('y')]);
    registerPaletteItems('a', [fake('z')]);
    expect(collectPaletteItems().map((i) => i.key)).toEqual(['a:z', 'b:y']);
  });

  it('keeps ids unique per source and allows the same id in another source', () => {
    registerPaletteItems('a', [fake('x', 'tokens', 'first'), fake('x', 'tokens', 'second')]);
    registerPaletteItems('b', [fake('x')]);
    const items = collectPaletteItems();
    expect(items.map((i) => i.key)).toEqual(['a:x', 'b:x']);
    expect(items[0]!.title).toBe('first');
  });

  it('drops a throwing source and an item of an unknown group', () => {
    registerPaletteItems('bad', () => {
      throw new Error('no data');
    });
    registerPaletteItems('odd', [{ ...fake('q'), group: 'unknown' as PaletteItem['group'] }]);
    registerPaletteItems('good', [fake('ok')]);
    expect(collectPaletteItems().map((i) => i.key)).toEqual(['good:ok']);
  });

  it('tells subscribers when the set of sources changes', () => {
    const listener = vi.fn();
    const off = subscribePaletteSources(listener);
    const un = registerPaletteItems('a', [fake('x')]);
    un();
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    registerPaletteItems('b', [fake('y')]);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('open state', () => {
  it('opens before any palette is mounted and counts openings', () => {
    const listener = vi.fn();
    subscribePalette(listener);
    expect(getPaletteState()).toEqual({ open: false, session: 0 });
    openPalette();
    openPalette();
    expect(getPaletteState()).toEqual({ open: true, session: 1 });
    expect(listener).toHaveBeenCalledTimes(1);
    closePalette();
    togglePalette();
    expect(getPaletteState()).toEqual({ open: true, session: 2 });
    togglePalette();
    expect(isPaletteOpen()).toBe(false);
  });

  it('returns focus to the element that had it on open', () => {
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    openPalette();
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    closePalette();
    expect(document.activeElement).toBe(button);
    button.remove();
    field.remove();
  });

  it('does not move focus when asked not to, or when the opener is gone', () => {
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    openPalette();
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    closePalette({ restoreFocus: false });
    expect(document.activeElement).toBe(field);
    button.focus();
    openPalette();
    button.remove();
    field.focus();
    closePalette();
    expect(document.activeElement).toBe(field);
    field.remove();
  });
});

describe('recent items', () => {
  it('keeps the newest first, without repeats, up to the limit, in memory only', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const get = vi.spyOn(Storage.prototype, 'getItem');
    for (const k of ['a', 'b', 'c', 'a', 'd', 'e', 'f']) recordRecent(k);
    expect(getRecentKeys()).toEqual(['f', 'e', 'd', 'a', 'c'].slice(0, RECENT_LIMIT));
    expect(set).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
    resetPaletteForTests();
    expect(getRecentKeys()).toEqual([]);
  });
});

describe('goToScreen', () => {
  it('navigates through the shell handed over by the palette, and not without one', () => {
    expect(goToScreen('swap')).toBe(false);
    const navigate = vi.fn();
    setPaletteShell({ navigate } as unknown as ShellApi);
    expect(goToScreen('swap')).toBe(true);
    expect(navigate).toHaveBeenCalledWith({ screen: 'swap' });
    setPaletteShell(null);
    expect(goToScreen('swap')).toBe(false);
  });
});

function registeredRecentKeysSurviveARegistryRestartWithoutItemData() {
  const items: PaletteItem[] = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta'].map((id) => ({
    id,
    group: 'pages',
    title: `Page ${id}`,
    hint: 'Page information',
    run(shell) {
      shell.navigate({ screen: 'portfolio' });
    },
  }));
  registerPaletteItems('pages', items);
  for (const id of ['alpha', 'beta', 'gamma', 'alpha', 'delta', 'epsilon', 'zeta']) {
    recordRecent(`pages:${id}`);
  }
  const expected = ['pages:zeta', 'pages:epsilon', 'pages:delta', 'pages:alpha', 'pages:gamma'];
  expect(getRecentKeys()).toEqual(expected);
  expect(paletteRecentRepository.read()).toEqual(expected);
  const stored = JSON.parse(localStorage.getItem(paletteRecentRepository.registration.key)!);
  expect(stored.value).toEqual(expected);
  expect(JSON.stringify(stored.value)).not.toContain('Page information');
  expect(JSON.stringify(stored.value)).not.toContain('Page alpha');
  resetPaletteForTests();
  registerPaletteItems('pages', items);
  openPalette();
  expect(getRecentKeys()).toEqual(expected);
}

test(
  registeredRecentKeysSurviveARegistryRestartWithoutItemData.name,
  registeredRecentKeysSurviveARegistryRestartWithoutItemData
);

function recentStorageRejectsAddressesAndNonKeyPayloads() {
  for (const value of [
    ['contacts:0x' + 'a'.repeat(40)],
    ['contacts:person-0x' + 'a'.repeat(40)],
    ['pages:page 120 PAX'],
    ['pages:wallet', 'pages:wallet'],
    Array.from({ length: RECENT_LIMIT + 1 }, (_, i) => `pages:page-${i}`),
  ]) {
    expect(() => paletteRecentRepository.write(value)).toThrow('Recent item keys are invalid');
  }
  expect(localStorage.getItem(paletteRecentRepository.registration.key)).toBeNull();
}

test(
  recentStorageRejectsAddressesAndNonKeyPayloads.name,
  recentStorageRejectsAddressesAndNonKeyPayloads
);

function invalidSavedRecentKeysResetWithAStorageSignal() {
  localStorage.setItem(
    paletteRecentRepository.registration.key,
    JSON.stringify({
      version: 1,
      writtenAt: Date.now(),
      value: ['contacts:0x' + 'b'.repeat(40)],
    })
  );
  openPalette();
  expect(getRecentKeys()).toEqual([]);
  expect(localStorage.getItem(paletteRecentRepository.registration.key)).toBeNull();
  expect(getBackgroundFailures().some((failure) => failure.code === 'STORAGE_CORRUPT')).toBe(true);
}

test(
  invalidSavedRecentKeysResetWithAStorageSignal.name,
  invalidSavedRecentKeysResetWithAStorageSignal
);

function recentKeysAreRemovedWhenTheAccountLeavesTheDevice() {
  paletteRecentRepository.write(['palette:page-names']);
  resetStorageForLifecycle('logout');
  resetPaletteForTests();
  openPalette();
  expect(getRecentKeys()).toEqual([]);
  expect(localStorage.getItem(paletteRecentRepository.registration.key)).toBeNull();
}

test(
  recentKeysAreRemovedWhenTheAccountLeavesTheDevice.name,
  recentKeysAreRemovedWhenTheAccountLeavesTheDevice
);
