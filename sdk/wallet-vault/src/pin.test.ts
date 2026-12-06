import { expect, test } from 'vitest';
import { attemptPin, isValidPin, readPinAttempts, type PinAttempts } from './pin.js';
import { createLock, openLock } from './seal.js';
import { createMemoryStore, getOrCreateDeviceKey } from './store.js';

const PIN = '593827';

function pin_rule_takes_six_to_twelve_digits_and_refuses_runs_and_repeats() {
  for (const pin of [
    '593827',
    '5938274',
    '59382746',
    '593827461',
    '5938274610',
    '59382746102',
    '593827461028',
    '012340',
    '890123',
  ]) {
    expect(isValidPin(pin)).toBe(true);
  }
  for (const pin of [
    '',
    '59382',
    '5938274610284',
    ' 593827',
    '593827\n',
    '59a827',
    '５９３８２７',
    '123456',
    '987654',
    '0123456789',
    '9876543210',
  ]) {
    expect(isValidPin(pin)).toBe(false);
  }
  for (let digit = 0; digit <= 9; digit++) {
    for (let length = 6; length <= 12; length++)
      expect(isValidPin(String(digit).repeat(length))).toBe(false);
  }
}

async function attempt_count_is_written_before_the_derivation_runs() {
  const store = createMemoryStore();
  const key = await getOrCreateDeviceKey(store);
  const lock = await createLock(PIN, key);
  let now = 1000;
  const rejected = await attemptPin(
    store,
    () => now,
    async () => {
      expect(await store.get('pin-attempts')).toEqual({
        failures: 1,
        lastFailure: now,
      });
      return openLock(lock, '684729', key);
    }
  );
  expect(rejected).toEqual({ status: 'refused' });
  expect(await store.get('pin-attempts')).toEqual({
    failures: 1,
    lastFailure: now,
  });
  now += 1;
  const accepted = await attemptPin(
    store,
    () => now,
    async () => {
      expect(await store.get('pin-attempts')).toEqual({
        failures: 2,
        lastFailure: now,
      });
      return openLock(lock, PIN, key);
    }
  );
  expect(accepted.status).toBe('opened');
  expect(await store.get('pin-attempts')).toEqual({
    failures: 0,
    lastFailure: 0,
  });
}

async function attempt_wait_rises_after_the_fifth_failure_up_to_sixty_minutes() {
  const store = createMemoryStore();
  const key = await getOrCreateDeviceKey(store);
  const lock = await createLock(PIN, key);
  let now = 10_000;
  let derivations = 0;
  async function wrongPin() {
    derivations++;
    return openLock(lock, '684729', key);
  }
  for (let failures = 1; failures <= 10; failures++) {
    expect(await attemptPin(store, () => now, wrongPin)).toEqual({
      status: 'refused',
    });
    expect(derivations).toBe(failures);
    const wait = [0, 0, 0, 0, 30, 60, 300, 900, 3600, 3600][failures - 1];
    expect(await store.get<PinAttempts>('pin-attempts')).toEqual({
      failures,
      lastFailure: now,
    });
    if (wait) {
      expect(await attemptPin(store, () => now, wrongPin)).toEqual({
        status: 'waiting',
        remainingSeconds: wait,
      });
      now += wait * 1000 - 1;
      expect(await attemptPin(store, () => now, wrongPin)).toEqual({
        status: 'waiting',
        remainingSeconds: 1,
      });
      expect(derivations).toBe(failures);
      now += 1;
    }
  }
  expect(await store.get('device-key')).toBeInstanceOf(CryptoKey);
  expect(
    await attemptPin(
      store,
      () => now,
      () => openLock(lock, PIN, key)
    )
  ).toMatchObject({ status: 'opened' });
  expect(await store.get('pin-attempts')).toEqual({
    failures: 0,
    lastFailure: 0,
  });
}

async function attempt_wait_holds_across_a_new_start_and_a_clock_set_back() {
  const first = createMemoryStore();
  const key = await getOrCreateDeviceKey(first);
  const lock = await createLock(PIN, key);
  await first.write([
    ['lock', lock],
    ['pin-attempts', { failures: 5, lastFailure: 100_000 }],
  ]);
  const restarted = createMemoryStore();
  await restarted.write([
    ['device-key', await first.get('device-key')],
    ['lock', await first.get('lock')],
    ['pin-attempts', await first.get('pin-attempts')],
  ]);
  let now = 90_000;
  let derivations = 0;
  async function unlock() {
    derivations++;
    const recovered = await restarted.get<typeof lock>('lock');
    expect(recovered).toBeDefined();
    return openLock(recovered!, PIN, await getOrCreateDeviceKey(restarted));
  }
  expect(await attemptPin(restarted, () => now, unlock)).toEqual({
    status: 'waiting',
    remainingSeconds: 30,
  });
  now = 129_001;
  expect(await attemptPin(restarted, () => now, unlock)).toEqual({
    status: 'waiting',
    remainingSeconds: 1,
  });
  expect(derivations).toBe(0);
  now = 130_000;
  expect(await attemptPin(restarted, () => now, unlock)).toMatchObject({
    status: 'opened',
  });
  expect(derivations).toBe(1);
}

test(
  pin_rule_takes_six_to_twelve_digits_and_refuses_runs_and_repeats.name,
  pin_rule_takes_six_to_twelve_digits_and_refuses_runs_and_repeats
);
test(
  attempt_count_is_written_before_the_derivation_runs.name,
  attempt_count_is_written_before_the_derivation_runs
);
test(
  attempt_wait_rises_after_the_fifth_failure_up_to_sixty_minutes.name,
  attempt_wait_rises_after_the_fifth_failure_up_to_sixty_minutes,
  15_000
);
test(
  attempt_wait_holds_across_a_new_start_and_a_clock_set_back.name,
  attempt_wait_holds_across_a_new_start_and_a_clock_set_back
);

async function remaining_pin_attempts_follow_the_persisted_wait_schedule() {
  const store = createMemoryStore();
  const device = await getOrCreateDeviceKey(store);
  const lock = await createLock(PIN, device);
  let now = 1000;
  expect(await readPinAttempts(store, () => now)).toMatchObject({
    remaining: 5,
    waitSeconds: 0,
  });
  expect(await store.get('pin-attempts')).toBeUndefined();
  for (let failures = 1; failures <= 6; failures++) {
    const before = await readPinAttempts(store, () => now);
    now += before.waitSeconds * 1000;
    expect(
      await attemptPin(
        store,
        () => now,
        () => openLock(lock, '684729', device)
      )
    ).toEqual({ status: 'refused' });
    expect(await readPinAttempts(store, () => now)).toMatchObject({
      failures,
      remaining: Math.max(0, 5 - failures),
      waitSeconds: failures < 5 ? 0 : failures === 5 ? 30 : 60,
    });
  }
  now += 60_000;
  expect(await readPinAttempts(store, () => now)).toMatchObject({
    remaining: 1,
    waitSeconds: 0,
  });
  expect(
    await attemptPin(
      store,
      () => now,
      () => openLock(lock, PIN, device)
    )
  ).toMatchObject({ status: 'opened' });
  expect(await readPinAttempts(store, () => now)).toMatchObject({
    remaining: 5,
    waitSeconds: 0,
  });
  await expect(readPinAttempts(store, () => NaN)).rejects.toThrow('ATTEMPTS_INVALID');
}

test(
  remaining_pin_attempts_follow_the_persisted_wait_schedule.name,
  remaining_pin_attempts_follow_the_persisted_wait_schedule
);
