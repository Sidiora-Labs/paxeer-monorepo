import { expect, test } from 'vitest';
import {
  bindSessionBrowser,
  createKeptSession,
  createMemoryStore,
  createVault,
  KEPT_SESSION_KEY,
} from '../src/index.js';

function device() {
  const peers = new Set<Channel>();
  class Channel extends EventTarget {
    constructor(readonly name: string) {
      super();
      peers.add(this);
    }
    postMessage(data: unknown) {
      for (const peer of peers)
        if (peer !== this && peer.name === this.name)
          peer.dispatchEvent(new MessageEvent('message', { data: structuredClone(data) }));
    }
    close() {
      peers.delete(this);
    }
  }
  class Page extends EventTarget {
    BroadcastChannel = Channel;
  }
  class Document extends EventTarget {
    hidden = false;
  }
  const store = createMemoryStore();
  let now = 0;
  let nextTimer = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  function open() {
    const kept = createKeptSession({
      store,
      crypto,
      clock: {
        now: () => now,
        setTimeout(callback, delay) {
          timers.set(++nextTimer, { at: now + delay, callback });
          return nextTimer;
        },
        clearTimeout(timer) {
          timers.delete(timer as number);
        },
      },
    });
    const vault = createVault({
      store,
      crypto,
      session: kept.session,
      keepSession: true,
      beforeOperation: kept.beforeOperation,
      afterOperation: kept.persist,
      clock: () => now,
      chainId: 125,
      read: async () => {
        throw new Error('No network');
      },
      fee: async () => ({ gasPrice: 1n }),
      confirm: () => true,
    });
    let ready: Promise<void> | undefined;
    const engine = {
      ...kept,
      async vault() {
        await (ready ??= kept.restore());
        return vault;
      },
    };
    const page = new Page();
    const document = new Document();
    const close = bindSessionBrowser(engine, page, document, () => now);
    return { engine, page, document, close };
  }
  return {
    store,
    open,
    get timerCount() {
      return timers.size;
    },
    async fireTimers() {
      for (const [id, timer] of [...timers]) {
        if (timer.at > now || !timers.has(id)) continue;
        timers.delete(id);
        await timer.callback();
      }
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}
const PHRASE = `${'test '.repeat(11)}junk`;

test('session_pagehide_and_unmount_do_not_lock', async () => {
  const d = device();
  const first = d.open();
  await (await first.engine.vault()).restore(PHRASE, '593827');
  const saved = await d.store.get(KEPT_SESSION_KEY);
  first.page.dispatchEvent(new Event('pagehide'));
  expect(await d.store.get(KEPT_SESSION_KEY)).toEqual(saved);
  await first.engine.restore();
  expect(first.engine.session.state).toBe('unlocked');
  first.close();
  expect(await d.store.get(KEPT_SESSION_KEY)).toEqual(saved);
  const second = d.open();
  expect((await (await second.engine.vault()).state()).locked).toBe(false);
  second.close();
});

test('pagehide_does_not_lock_a_kept_session', async () => {
  const d = device();
  const first = d.open();
  await (await first.engine.vault()).restore(PHRASE, '593827');
  const second = d.open();
  await second.engine.vault();
  const saved = await d.store.get(KEPT_SESSION_KEY);
  const reasons: string[] = [];
  first.engine.view.onLock((reason) => reasons.push(reason));

  first.page.dispatchEvent(new Event('pagehide'));
  await first.engine.flush();
  expect(reasons).toEqual([]);
  expect(await d.store.get(KEPT_SESSION_KEY)).toEqual(saved);
  expect(second.engine.session.state).toBe('unlocked');
  expect(d.timerCount).toBe(1);

  first.page.dispatchEvent(new Event('pageshow'));
  await expect.poll(() => first.engine.session.state).toBe('unlocked');
  expect(reasons).toEqual([]);
  expect(d.timerCount).toBe(2);
  first.close();
  second.close();
});

test('activity_in_one_tab_keeps_the_other_unlocked', async () => {
  const d = device();
  const first = d.open();
  await (await first.engine.vault()).restore(PHRASE, '593827');
  const second = d.open();
  await second.engine.vault();
  first.document.hidden = true;
  first.document.dispatchEvent(new Event('visibilitychange'));
  // A background page may not receive activity messages before its timer fires.
  first.engine.attachChannel(undefined);
  d.advance(14 * 60_000);
  await second.engine.activity();
  d.advance(60_000);
  await d.fireTimers();
  expect(d.timerCount).toBe(2);
  expect((await (await first.engine.vault()).state()).locked).toBe(false);
  expect((await (await second.engine.vault()).state()).locked).toBe(false);
  d.advance(14 * 60_000);
  await d.fireTimers();
  expect((await (await first.engine.vault()).state()).locked).toBe(true);
  expect((await (await second.engine.vault()).state()).locked).toBe(true);
  expect(await d.store.get(KEPT_SESSION_KEY)).toBeUndefined();
  expect(d.timerCount).toBe(0);
  first.close();
  second.close();
});

test('keep_manual_lock_in_another_tab_ends_both_and_erases', async () => {
  const d = device();
  const first = d.open();
  await (await first.engine.vault()).restore(PHRASE, '593827');
  const second = d.open();
  await second.engine.vault();
  expect(second.engine.session.state).toBe('unlocked');
  first.engine.session.lock();
  await first.engine.flush();
  expect(first.engine.session.state).toBe('locked');
  expect(second.engine.session.state).toBe('locked');
  expect(await d.store.get(KEPT_SESSION_KEY)).toBeUndefined();
  first.close();
  second.close();
});
