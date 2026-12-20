import { afterEach, expect, test, vi } from 'vitest';
import { bindSessionBrowser as packageBinder } from '@sidioralabs/paxeer-wallet-vault';
import { bindSessionBrowser } from './session-browser';
import { createLocalWalletEngine } from '../local';
import { createMemoryStore } from './store';
import { KEPT_SESSION_KEY } from './session-keep';

const PIN = '593827';
const PHRASE = `${'test '.repeat(11)}junk`;
class Page extends EventTarget {
  BroadcastChannel = BroadcastChannel;
}
class PageDocument extends EventTarget {
  hidden = false;
}
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function device() {
  const store = createMemoryStore();
  let now = 1_000;
  const open = () => {
    const page = new Page();
    const document = new PageDocument();
    const engine = createLocalWalletEngine(
      {
        store,
        now: () => now,
        timers: { setTimeout: () => 0, clearTimeout: () => {} },
      },
      {
        chainId: 125,
        read: async () => {
          throw new Error('No network');
        },
        fee: async () => ({ gasPrice: 1n }),
        confirm: () => true,
      }
    );
    const unbind = bindSessionBrowser(engine, page, document, engine.now);
    cleanups.push(unbind);
    return { engine, page, document, unbind };
  };
  return { store, open, advance: (milliseconds: number) => (now += milliseconds) };
}

test('session_browser_reexports_the_vault_package_binder', () => {
  expect(bindSessionBrowser).toBe(packageBinder);
});

test('session_pagehide_and_unmount_do_not_lock', async () => {
  const d = device();
  const first = d.open();
  await (await first.engine.vault()).restore(PHRASE, PIN);
  const second = d.open();
  const vault = await second.engine.vault();
  expect((await vault.state()).locked).toBe(false);
  const locks = vi.fn();
  first.engine.session.onLock(locks);
  second.engine.session.onLock(locks);
  const kept = await d.store.get(KEPT_SESSION_KEY);

  first.page.dispatchEvent(new Event('pagehide'));
  expect(first.engine.session.state).toBe('locked');
  expect(second.engine.session.state).toBe('unlocked');
  expect(await d.store.get(KEPT_SESSION_KEY)).toEqual(kept);
  first.page.dispatchEvent(new Event('pageshow'));
  await vi.waitFor(() => expect(first.engine.session.state).toBe('unlocked'));
  first.unbind();
  expect(first.engine.session.state).toBe('locked');
  expect(second.engine.session.state).toBe('unlocked');
  expect(locks).not.toHaveBeenCalled();
  expect(await d.store.get(KEPT_SESSION_KEY)).toEqual(kept);
  const reopened = d.open();
  expect((await (await reopened.engine.vault()).state()).locked).toBe(false);
});

test('activity_in_one_tab_keeps_the_other_unlocked', async () => {
  const d = device();
  const first = d.open();
  await (await first.engine.vault()).restore(PHRASE, PIN);
  const second = d.open();
  await second.engine.vault();
  d.advance(14 * 60_000);
  first.page.dispatchEvent(new Event('pointerdown'));
  await vi.waitFor(() =>
    expect(second.engine.session.snapshot()?.lastActivity).toBe(first.engine.now())
  );
  d.advance(2 * 60_000);
  expect(first.engine.session.state).toBe('unlocked');
  expect(second.engine.session.state).toBe('unlocked');
  await second.engine.restore();
  expect((await (await second.engine.vault()).state()).locked).toBe(false);
  expect(await d.store.get(KEPT_SESSION_KEY)).toBeDefined();
});

test('keep_manual_lock_in_another_tab_ends_both_and_erases', async () => {
  const d = device();
  const first = d.open();
  await (await first.engine.vault()).restore(PHRASE, PIN);
  const second = d.open();
  await second.engine.vault();
  expect(first.engine.session.state).toBe('unlocked');
  expect(second.engine.session.state).toBe('unlocked');
  second.engine.session.lock();
  await second.engine.flush();
  await vi.waitFor(() => expect(first.engine.session.state).toBe('locked'));
  expect(second.engine.session.state).toBe('locked');
  expect(await d.store.get(KEPT_SESSION_KEY)).toBeUndefined();
  const reopened = d.open();
  expect((await (await reopened.engine.vault()).state()).locked).toBe(true);
});

test('hidden_browser_activity_does_not_extend_the_kept_session', async () => {
  const d = device();
  const tab = d.open();
  await (await tab.engine.vault()).restore(PHRASE, PIN);
  d.advance(10 * 60_000);
  tab.document.hidden = true;
  tab.document.dispatchEvent(new Event('visibilitychange'));
  d.advance(4 * 60_000);
  tab.page.dispatchEvent(new Event('keydown'));
  expect(tab.engine.session.snapshot()?.lastActivity).toBe(1_000);
  d.advance(60_000);
  tab.document.hidden = false;
  tab.document.dispatchEvent(new Event('visibilitychange'));
  await vi.waitFor(async () => expect(await d.store.get(KEPT_SESSION_KEY)).toBeUndefined());
  expect(tab.engine.session.state).toBe('locked');
});
