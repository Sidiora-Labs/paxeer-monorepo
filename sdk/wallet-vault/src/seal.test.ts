import { expect, test, vi } from 'vitest';
import { createMemoryStore, getOrCreateDeviceKey } from './store.js';
import {
  addKeySlot,
  changePin,
  createLock,
  openLock,
  openLockWithKey,
  PIN_ITERATIONS,
  removeKeySlot,
  type LockRecord,
  type PinSlot,
} from './seal.js';

const PIN = '593827';
const OTHER_PIN = '684729';
const ITEM = new TextEncoder().encode('recovery entropy bytes kept within the device');
const KIND = 'entropy';
const CONTEXT = 'wallet:0';

async function deviceKey() {
  return getOrCreateDeviceKey(createMemoryStore());
}

function pinSlot(record: LockRecord): PinSlot {
  const slot = record.slots.find((entry) => entry.kind === 'pin');
  if (!slot || slot.kind !== 'pin') throw new Error('PIN_SLOT_MISSING');
  return slot;
}

async function lock_opens_with_its_pin_and_with_no_other() {
  const key = await deviceKey();
  const record = await createLock(PIN, key);
  const started = performance.now();
  const opened = await openLock(record, PIN, key);
  process.stdout.write(`Lock opening: ${(performance.now() - started).toFixed(2)} ms\n`);
  const item = await opened.seal(ITEM, KIND, CONTEXT);
  const reopened = await openLock(structuredClone(record), PIN, key);
  await reopened.withItem(item, KIND, CONTEXT, (bytes) => expect(bytes).toEqual(ITEM));
  await expect(openLock(record, OTHER_PIN, key)).rejects.toThrow('LOCK_REFUSED');
}

async function lock_takes_a_new_salt_and_new_nonces_at_every_making() {
  const key = await deviceKey();
  const first = await createLock(PIN, key);
  const second = await createLock(PIN, key);
  const firstSlot = pinSlot(first);
  const secondSlot = pinSlot(second);
  expect(firstSlot.iterations).toBe(PIN_ITERATIONS);
  expect(firstSlot.salt).toHaveLength(32);
  expect(firstSlot.nonce).toHaveLength(12);
  expect(firstSlot.deviceNonce).toHaveLength(12);
  expect(firstSlot.salt).not.toEqual(secondSlot.salt);
  const opened = await openLock(first, PIN, key);
  const itemA = await opened.seal(ITEM, KIND, CONTEXT);
  const itemB = await opened.seal(ITEM, KIND, CONTEXT);
  const nonces = [
    firstSlot.nonce,
    firstSlot.deviceNonce,
    secondSlot.nonce,
    secondSlot.deviceNonce,
    itemA.nonce,
    itemB.nonce,
  ];
  expect(new Set(nonces.map((nonce) => Array.from(nonce).join(','))).size).toBe(nonces.length);
}

async function lock_does_not_open_without_its_device_key() {
  const key = await deviceKey();
  const record = structuredClone(await createLock(PIN, key));
  await expect(openLock(record, PIN, await deviceKey())).rejects.toThrow('LOCK_REFUSED');
  const wrongSize = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 128 }, false, [
    'encrypt',
    'decrypt',
  ]);
  await expect(openLock(record, PIN, wrongSize)).rejects.toThrow('LOCK_REFUSED');
}

async function item_with_a_changed_byte_kind_or_context_is_refused() {
  const key = await deviceKey();
  const opened = await openLock(await createLock(PIN, key), PIN, key);
  const item = await opened.seal(ITEM, KIND, CONTEXT);
  let callbackCalls = 0;
  function callback() {
    callbackCalls++;
  }
  const changed = structuredClone(item);
  changed.ciphertext[0] ^= 1;
  const nonce = structuredClone(item);
  nonce.nonce[0] ^= 1;
  for (const [record, kind, context] of [
    [changed, KIND, CONTEXT],
    [nonce, KIND, CONTEXT],
    [item, 'private-key', CONTEXT],
    [item, KIND, 'wallet:1'],
    [{ ...item, version: 2 } as unknown as typeof item, KIND, CONTEXT],
    [{ ...item, cipher: 'unknown' } as unknown as typeof item, KIND, CONTEXT],
  ] as const) {
    await expect(opened.withItem(record, kind, context, callback)).rejects.toThrow(
      'ITEM_REFUSED'
    );
  }
  expect(callbackCalls).toBe(0);
  await opened.withItem(item, KIND, CONTEXT, (bytes) => expect(bytes).toEqual(ITEM));
}

async function lock_below_the_iteration_floor_is_refused_before_a_derivation() {
  const key = await deviceKey();
  const record = await createLock(PIN, key);
  const slot = pinSlot(record);
  const invalid = [
    { ...record, slots: [{ ...slot, iterations: PIN_ITERATIONS - 1 }] },
    { ...record, version: 2 },
    { ...record, cipher: 'unknown' },
    { ...record, slots: [{ ...slot, derivation: 'unknown' }] },
    { ...record, slots: [{ ...slot, iterations: Number.NaN }] },
    { ...record, slots: [{ ...slot, salt: new Uint8Array(31) }] },
  ];
  const derivation = vi.spyOn(crypto.subtle, 'deriveKey');
  try {
    for (const entry of invalid) {
      await expect(openLock(entry as LockRecord, PIN, key)).rejects.toThrow('LOCK_REFUSED');
    }
    expect(derivation).not.toHaveBeenCalled();
  } finally {
    derivation.mockRestore();
  }
}

async function second_slot_is_added_and_removed_without_a_new_sealing_of_an_item() {
  const key = await deviceKey();
  const record = await createLock(PIN, key);
  const opened = await openLock(record, PIN, key);
  const item = await opened.seal(ITEM, KIND, CONTEXT);
  const before = structuredClone(item);
  const readyKey = crypto.getRandomValues(new Uint8Array(32));
  const extended = await addKeySlot(record, PIN, key, 'passkey', readyKey);
  expect(extended.slots[0]).toEqual(record.slots[0]);
  expect(record.slots).toHaveLength(1);
  const fromKey = await openLockWithKey(extended, 'passkey', readyKey, key);
  await fromKey.withItem(item, KIND, CONTEXT, (bytes) => expect(bytes).toEqual(ITEM));
  await expect(
    openLockWithKey(extended, 'passkey', crypto.getRandomValues(new Uint8Array(32)), key)
  ).rejects.toThrow('LOCK_REFUSED');
  await expect(addKeySlot(record, OTHER_PIN, key, 'passkey', readyKey)).rejects.toThrow(
    'LOCK_REFUSED'
  );
  const removed = removeKeySlot(extended, 'passkey');
  expect(removed).toEqual(record);
  await expect(openLockWithKey(removed, 'passkey', readyKey, key)).rejects.toThrow(
    'LOCK_REFUSED'
  );
  expect(() => removeKeySlot(extended, 'pin')).toThrow('SLOT_INVALID');
  const fromPin = await openLock(removed, PIN, key);
  await fromPin.withItem(item, KIND, CONTEXT, (bytes) => expect(bytes).toEqual(ITEM));
  expect(item).toEqual(before);
}

async function pin_change_opens_with_the_new_pin_and_no_longer_with_the_former() {
  const key = await deviceKey();
  const readyKey = crypto.getRandomValues(new Uint8Array(32));
  const original = await addKeySlot(await createLock(PIN, key), PIN, key, 'passkey', readyKey);
  const opened = await openLock(original, PIN, key);
  const item = await opened.seal(ITEM, KIND, CONTEXT);
  await expect(changePin(original, OTHER_PIN, '483729', key)).rejects.toThrow('LOCK_REFUSED');
  const changed = await changePin(original, PIN, OTHER_PIN, key);
  expect(pinSlot(changed).salt).not.toEqual(pinSlot(original).salt);
  expect(pinSlot(changed).nonce).not.toEqual(pinSlot(original).nonce);
  expect(pinSlot(changed).deviceNonce).not.toEqual(pinSlot(original).deviceNonce);
  expect(changed.slots[1]).toEqual(original.slots[1]);
  await expect(openLock(changed, PIN, key)).rejects.toThrow('LOCK_REFUSED');
  for (const handle of [
    await openLock(changed, OTHER_PIN, key),
    await openLockWithKey(changed, 'passkey', readyKey, key),
  ]) {
    await handle.withItem(item, KIND, CONTEXT, (bytes) => expect(bytes).toEqual(ITEM));
  }
}

function byteFields(value: unknown): Uint8Array[] {
  if (value instanceof Uint8Array) return [value];
  if (value !== null && typeof value === 'object')
    return Object.values(value).flatMap(byteFields);
  return [];
}

async function records_hold_no_byte_run_of_an_item_or_of_the_pin() {
  const key = await deviceKey();
  const record = await createLock(PIN, key);
  const opened = await openLock(record, PIN, key);
  const item = await opened.seal(ITEM, KIND, CONTEXT);
  const fields = byteFields([record, item]);
  expect(fields).toHaveLength(6);
  for (const secret of [ITEM, new TextEncoder().encode(PIN)]) {
    for (let start = 0; start <= secret.length - 4; start++) {
      const run = secret.subarray(start, start + 4);
      for (const field of fields) {
        for (let offset = 0; offset <= field.length - 4; offset++) {
          expect(field.subarray(offset, offset + 4)).not.toEqual(run);
        }
      }
    }
  }
}

async function item_bytes_are_zero_after_the_call_that_used_them() {
  const key = await deviceKey();
  const record = await createLock(PIN, key);
  const imported = vi.spyOn(crypto.subtle, 'importKey');
  let opened;
  try {
    opened = await openLock(record, PIN, key);
    const dataImports = imported.mock.calls.filter((args) => args[2] === 'AES-GCM');
    expect(dataImports).toHaveLength(1);
    const raw = dataImports[0][1];
    expect(raw).toBeInstanceOf(Uint8Array);
    expect(Array.from(raw as Uint8Array)).toEqual(Array(32).fill(0));
    expect(dataImports[0][3]).toBe(false);
  } finally {
    imported.mockRestore();
  }
  const decryption = vi.spyOn(crypto.subtle, 'decrypt');
  try {
    await expect(addKeySlot(record, PIN, key, 'passkey', new Uint8Array(31))).rejects.toThrow(
      'LOCK_REFUSED'
    );
    const buffers = await Promise.all(
      decryption.mock.results.map((result) => result.value as Promise<ArrayBuffer>)
    );
    expect(buffers).toHaveLength(2);
    for (const buffer of buffers)
      expect(new Uint8Array(buffer)).toEqual(new Uint8Array(buffer.byteLength));
  } finally {
    decryption.mockRestore();
  }
  const item = await opened.seal(ITEM, KIND, CONTEXT);
  let retained: Uint8Array | undefined;
  await opened.withItem(item, KIND, CONTEXT, async (bytes) => {
    retained = bytes;
    await Promise.resolve();
    expect(bytes).toEqual(ITEM);
  });
  expect(retained).toEqual(new Uint8Array(ITEM.length));
  await expect(
    opened.withItem(item, KIND, CONTEXT, (bytes) => {
      retained = bytes;
      throw new Error('CALLBACK_FAILED');
    })
  ).rejects.toThrow('ITEM_USE_FAILED');
  expect(retained).toEqual(new Uint8Array(ITEM.length));
  await expect(
    opened.withItem(item, KIND, CONTEXT, async (bytes) => {
      retained = bytes;
      await Promise.resolve();
      throw new Error('CALLBACK_FAILED');
    })
  ).rejects.toThrow('ITEM_USE_FAILED');
  expect(retained).toEqual(new Uint8Array(ITEM.length));
}

test(lock_opens_with_its_pin_and_with_no_other.name, lock_opens_with_its_pin_and_with_no_other);
test(
  lock_takes_a_new_salt_and_new_nonces_at_every_making.name,
  lock_takes_a_new_salt_and_new_nonces_at_every_making
);
test(lock_does_not_open_without_its_device_key.name, lock_does_not_open_without_its_device_key);
test(
  item_with_a_changed_byte_kind_or_context_is_refused.name,
  item_with_a_changed_byte_kind_or_context_is_refused
);
test(
  lock_below_the_iteration_floor_is_refused_before_a_derivation.name,
  lock_below_the_iteration_floor_is_refused_before_a_derivation
);
test(
  second_slot_is_added_and_removed_without_a_new_sealing_of_an_item.name,
  second_slot_is_added_and_removed_without_a_new_sealing_of_an_item
);
test(
  pin_change_opens_with_the_new_pin_and_no_longer_with_the_former.name,
  pin_change_opens_with_the_new_pin_and_no_longer_with_the_former
);
test(
  records_hold_no_byte_run_of_an_item_or_of_the_pin.name,
  records_hold_no_byte_run_of_an_item_or_of_the_pin
);
test(
  item_bytes_are_zero_after_the_call_that_used_them.name,
  item_bytes_are_zero_after_the_call_that_used_them
);

async function key_slot_proof_changes_the_pin_and_preserves_the_item_and_key_slot() {
  const { changePinWithKey } = await import('./seal.js');
  const device = await deviceKey();
  const proof = crypto.getRandomValues(new Uint8Array(32));
  const initial = await createLock(PIN, device);
  const opened = await openLock(initial, PIN, device);
  const item = await opened.seal(ITEM, KIND, CONTEXT);
  const record = await addKeySlot(initial, PIN, device, 'passkey', proof);
  await expect(
    changePinWithKey(record, 'passkey', new Uint8Array(32), device, OTHER_PIN)
  ).rejects.toThrow('LOCK_REFUSED');
  await expect(changePinWithKey(record, 'passkey', proof, device, '123456')).rejects.toThrow(
    'PIN_INVALID'
  );
  const changed = await changePinWithKey(record, 'passkey', proof, device, OTHER_PIN);
  await expect(openLock(changed, PIN, device)).rejects.toThrow('LOCK_REFUSED');
  for (const handle of [
    await openLock(changed, OTHER_PIN, device),
    await openLockWithKey(changed, 'passkey', proof, device),
  ]) {
    await handle.withItem(item, KIND, CONTEXT, (bytes) => expect(bytes).toEqual(ITEM));
  }
  proof.fill(0);
}

async function key_slot_proof_adds_a_slot_without_changing_the_item_or_pin() {
  const { addKeySlotWithKey } = await import('./seal.js');
  const device = await deviceKey();
  const proof = crypto.getRandomValues(new Uint8Array(32));
  const next = crypto.getRandomValues(new Uint8Array(32));
  const initial = await createLock(PIN, device);
  const opened = await openLock(initial, PIN, device);
  const item = await opened.seal(ITEM, KIND, CONTEXT);
  const record = await addKeySlot(initial, PIN, device, 'passkey', proof);
  await expect(
    addKeySlotWithKey(record, 'passkey', new Uint8Array(32), device, 'next', next)
  ).rejects.toThrow('LOCK_REFUSED');
  await expect(
    addKeySlotWithKey(record, 'passkey', proof, device, 'passkey', next)
  ).rejects.toThrow('LOCK_REFUSED');
  const added = await addKeySlotWithKey(record, 'passkey', proof, device, 'next', next);
  expect(added.slots).toHaveLength(3);
  for (const handle of [
    await openLock(added, PIN, device),
    await openLockWithKey(added, 'passkey', proof, device),
    await openLockWithKey(added, 'next', next, device),
  ]) {
    await handle.withItem(item, KIND, CONTEXT, (bytes) => expect(bytes).toEqual(ITEM));
  }
  proof.fill(0);
  next.fill(0);
}

test(
  key_slot_proof_changes_the_pin_and_preserves_the_item_and_key_slot.name,
  key_slot_proof_changes_the_pin_and_preserves_the_item_and_key_slot
);
test(
  key_slot_proof_adds_a_slot_without_changing_the_item_or_pin.name,
  key_slot_proof_adds_a_slot_without_changing_the_item_or_pin
);
