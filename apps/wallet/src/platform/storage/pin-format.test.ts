// @vitest-environment jsdom

import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as pinFormat from './pin-format';
import { resetStorageForLifecycle, storageCatalog } from './registry';

const KEY = 'paxport:v1:pin-format';
const TIME = 1_010_101_010_101;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function pin_format_marker_reads_free_where_nothing_is_stored() {
  expect(pinFormat.readPinFormat()).toBe('free');
}

function pin_format_marker_reads_six_after_the_mark_and_free_after_the_clear() {
  pinFormat.markPinFormatSix();
  expect(pinFormat.readPinFormat()).toBe('six');
  pinFormat.clearPinFormat();
  expect(pinFormat.readPinFormat()).toBe('free');
  expect(localStorage.getItem(KEY)).toBeNull();

  pinFormat.markPinFormatSix();
  const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
    throw new Error('Storage unavailable');
  });
  expect(() => pinFormat.clearPinFormat()).not.toThrow();
  expect(pinFormat.readPinFormat()).toBe('free');
  remove.mockRestore();
  expect(pinFormat.readPinFormat()).toBe('free');
}

function pin_format_marker_reads_free_and_does_not_throw_where_the_store_cannot_be_read() {
  pinFormat.markPinFormatSix();
  const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('Storage unavailable');
  });
  expect(pinFormat.readPinFormat()).toBe('free');
  get.mockRestore();
  pinFormat.markPinFormatSix();
  vi.stubGlobal('localStorage', undefined);
  expect(pinFormat.readPinFormat()).toBe('free');
}

function pin_format_marker_removes_a_stored_text_that_is_not_its_one_value_and_reads_free() {
  for (const raw of [
    'not an envelope',
    JSON.stringify({ version: 1, writtenAt: TIME, value: 'eight' }),
  ]) {
    pinFormat.markPinFormatSix();
    localStorage.setItem(KEY, raw);
    expect(pinFormat.readPinFormat()).toBe('free');
    expect(localStorage.getItem(KEY)).toBeNull();
  }
}

function pin_format_marker_stores_one_fixed_text_apart_from_the_time_of_the_write() {
  vi.spyOn(Date, 'now').mockReturnValue(TIME);
  pinFormat.markPinFormatSix();
  const first = localStorage.getItem(KEY);
  pinFormat.markPinFormatSix();
  expect(localStorage.getItem(KEY)).toBe(first);
  expect(first).toBe('{"version":1,"writtenAt":1010101010101,"value":"six"}');
  expect(JSON.parse(first!)).toEqual({ version: 1, writtenAt: TIME, value: 'six' });
}

function pin_format_marker_is_in_the_catalogue_with_every_field_of_a_registration() {
  const entry = storageCatalog().find((record) => record.id === 'pin-format');
  expect(entry).toEqual({
    id: 'pin-format',
    key: KEY,
    owner: 'local-wallet',
    schema: 'The literal six',
    version: 1,
    area: 'local',
    sensitivity: 'security-relevant',
    retention: 'Until the device PIN changes, the wallet is removed, reset or uninstall',
    quotaBytes: 256,
    migration: 'No legacy record; absent records use free entry',
    resetOn: ['reset', 'uninstall'],
    corruption: 'reset-and-signal',
    prohibitedData: ['mnemonic', 'private key', 'unlock secret', 'authentication credential'],
  });
  expect(Object.keys(pinFormat).sort()).toEqual([
    'clearPinFormat',
    'markPinFormatSix',
    'readPinFormat',
  ]);
  for (const exported of Object.values(pinFormat)) {
    expect(exported).toBeTypeOf('function');
    expect(exported.length).toBe(0);
  }
  for (const lifecycle of ['logout', 'custody-switch', 'account-removal'] as const) {
    pinFormat.markPinFormatSix();
    resetStorageForLifecycle(lifecycle);
    expect(pinFormat.readPinFormat()).toBe('six');
  }
  for (const lifecycle of ['reset', 'uninstall'] as const) {
    pinFormat.markPinFormatSix();
    resetStorageForLifecycle(lifecycle);
    expect(pinFormat.readPinFormat()).toBe('free');
    expect(localStorage.getItem(KEY)).toBeNull();
  }
}

for (const caseFunction of [
  pin_format_marker_reads_free_where_nothing_is_stored,
  pin_format_marker_reads_free_and_does_not_throw_where_the_store_cannot_be_read,
  pin_format_marker_removes_a_stored_text_that_is_not_its_one_value_and_reads_free,
  pin_format_marker_stores_one_fixed_text_apart_from_the_time_of_the_write,
  pin_format_marker_is_in_the_catalogue_with_every_field_of_a_registration,
  pin_format_marker_reads_six_after_the_mark_and_free_after_the_clear,
])
  test(caseFunction.name, caseFunction);
