import { expect, test } from 'vitest';
import { WalletSession } from './session';

test('session_hidden_time_counts_as_idle', () => {
  let now = 0;
  let cleared = 0;
  const session = new WalletSession({
    now: () => now,
    setTimeout: () => 0,
    clearTimeout: () => {},
  });
  expect(session.idleMinutes).toBe(15);
  session.unlock({
    clear: () => {
      cleared++;
    },
  });
  now = 10 * 60_000;
  session.setHidden(true);
  now = 14 * 60_000;
  session.activity();
  expect(session.state).toBe('unlocked');
  now = 15 * 60_000;
  session.setHidden(false);
  expect(session.state).toBe('locked');
  expect(cleared).toBe(1);
});

test('release clears the page holding without publishing a lock', () => {
  let cleared = 0;
  let locks = 0;
  const session = new WalletSession({ now: () => 0, setTimeout: () => 0, clearTimeout: () => {} });
  session.onLock(() => {
    locks++;
  });
  session.unlock({
    clear: () => {
      cleared++;
    },
  });
  session.release();
  expect(cleared).toBe(1);
  expect(locks).toBe(0);
  expect(session.state).toBe('locked');
});
