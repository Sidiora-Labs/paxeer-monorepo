import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { createLock, openLock } from './seal.js';
import { createMemoryStore, getOrCreateDeviceKey } from './store.js';
import { VaultHolding } from './vault.js';
import {
  SessionError,
  WalletSession,
  type IdleMinutes,
  type LockReason,
  type SessionChannel,
} from './session.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

class Clock {
  time = 0;
  sequence = 0;
  readonly timers = new Map<number, { at: number; callback: () => void }>();
  readonly now = () => this.time;
  readonly setTimeout = (callback: () => void, delay: number) => {
    const id = ++this.sequence;
    this.timers.set(id, { at: this.time + delay, callback });
    return id;
  };
  readonly clearTimeout = (id: number) => {
    this.timers.delete(id);
  };

  advance(time: number): void {
    const target = this.time + time;
    for (;;) {
      const next = [...this.timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > target) break;
      this.time = next[1].at;
      this.timers.delete(next[0]);
      next[1].callback();
    }
    this.time = target;
  }
}

class Holding {
  readonly bytes = new Uint8Array([1, 2, 3, 4]);
  clears = 0;
  clear(): void {
    ++this.clears;
    this.bytes.fill(0);
  }
}

class ChannelHub {
  readonly ports = new Set<Channel>();
  readonly messages: unknown[] = [];
  open(): Channel {
    return new Channel(this);
  }
}

class Channel extends EventTarget implements SessionChannel {
  constructor(private readonly hub: ChannelHub) {
    super();
    hub.ports.add(this);
  }
  postMessage(message: unknown): void {
    this.hub.messages.push(structuredClone(message));
    for (const port of this.hub.ports) {
      if (port !== this)
        port.dispatchEvent(new MessageEvent('message', { data: structuredClone(message) }));
    }
  }
  close(): void {
    this.hub.ports.delete(this);
  }
}

function setup(idleMinutes?: IdleMinutes, channel?: SessionChannel) {
  const clock = new Clock();
  const session = new WalletSession<Holding, number>({
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    idleMinutes,
    channel,
  });
  const reasons: LockReason[] = [];
  session.onLock((reason) => reasons.push(reason));
  return { clock, session, reasons };
}

function lock_engine_starts_locked_and_refuses_a_use() {
  const { session, clock, reasons } = setup();
  let uses = 0;
  expect(session.state).toBe('locked');
  expect(() => session.use(() => ++uses)).toThrowError(new SessionError('SESSION_LOCKED'));
  expect(uses).toBe(0);
  expect(clock.timers.size).toBe(0);
  expect(reasons).toEqual([]);
  const holding = new Holding();
  session.unlock(holding);
  expect(session.state).toBe('unlocked');
  expect(session.use((value) => value)).toBe(holding);
  expect(holding.clears).toBe(0);
  session.dispose();
}

function lock_engine_locks_at_the_idle_time_and_not_before() {
  const { session, clock, reasons } = setup();
  const holding = new Holding();
  expect(session.idleMinutes).toBe(5);
  session.unlock(holding);
  clock.advance(4 * MINUTE);
  session.activity();
  clock.advance(5 * MINUTE - 1);
  expect(session.state).toBe('unlocked');
  expect(reasons).toEqual([]);
  expect(session.use((value) => value.bytes[0])).toBe(1);
  clock.advance(1);
  expect(reasons).toEqual(['idle']);
  expect(session.state).toBe('locked');
  expect(holding.clears).toBe(1);
  expect(clock.timers.size).toBe(0);
}

function lock_engine_refuses_by_the_clock_where_no_timer_fired() {
  for (const read of ['use', 'state', 'activity', 'setting'] as const) {
    const { session, clock, reasons } = setup(1);
    const holding = new Holding();
    session.unlock(holding);
    clock.time = MINUTE - 1;
    expect(session.state).toBe('unlocked');
    clock.time = MINUTE;
    let uses = 0;
    if (read === 'use') {
      expect(() => session.use(() => ++uses)).toThrowError(new SessionError('SESSION_LOCKED'));
    } else if (read === 'state') {
      expect(session.state).toBe('locked');
    } else if (read === 'activity') {
      session.activity();
    } else {
      session.setIdleMinutes(30);
    }
    expect(uses).toBe(0);
    expect(reasons).toEqual(['idle']);
    expect(holding.clears).toBe(1);
    expect(session.state).toBe('locked');
    expect(clock.timers.size).toBe(0);
  }
}

function lock_engine_locks_after_a_hidden_time_beyond_the_idle_time() {
  const { session, clock, reasons } = setup(1);
  session.unlock(new Holding());
  session.setHidden(true);
  clock.time = MINUTE - 1;
  session.setHidden(false);
  expect(session.state).toBe('unlocked');
  session.activity();
  session.setHidden(true);
  clock.time += MINUTE - 1;
  session.setHidden(true);
  session.activity();
  expect(session.state).toBe('unlocked');
  clock.time += 2;
  session.setHidden(false);
  expect(session.state).toBe('locked');
  expect(reasons).toEqual(['hidden']);

  const timed = setup(1);
  timed.session.setHidden(true);
  timed.session.unlock(new Holding());
  timed.clock.advance(MINUTE);
  expect(timed.reasons).toEqual(['hidden']);
  expect(timed.session.state).toBe('locked');
}

function lock_engine_ends_a_session_at_its_longest_age() {
  for (const timersFire of [true, false]) {
    const { session, clock, reasons } = setup(30);
    const holding = new Holding();
    clock.time = 1234;
    const start = clock.time;
    session.unlock(holding);
    for (let elapsed = 29 * MINUTE; elapsed < 8 * HOUR; elapsed += 29 * MINUTE) {
      if (timersFire) clock.advance(start + elapsed - clock.time);
      else clock.time = start + elapsed;
      session.activity();
    }
    clock.time = start + 8 * HOUR - 1;
    session.activity();
    expect(session.state).toBe('unlocked');
    if (timersFire) clock.advance(1);
    else clock.time += 1;
    expect(session.state).toBe('locked');
    expect(reasons).toEqual(['age']);
    expect(holding.clears).toBe(1);
    session.unlock(new Holding());
    expect(session.state).toBe('unlocked');
    session.dispose();
  }
}

function lock_engine_sends_a_lock_to_the_other_pages_and_never_an_unlock() {
  const hub = new ChannelHub();
  const first = setup(5, hub.open());
  const second = setup(5, hub.open());
  first.session.unlock(new Holding());
  expect(second.session.state).toBe('locked');
  expect(hub.messages).toEqual([]);
  const secondHolding = new Holding();
  second.session.unlock(secondHolding);
  first.session.setIdleMinutes(15);
  expect(second.session.idleMinutes).toBe(15);
  expect(hub.messages).toEqual([{ type: 'idle', minutes: 15 }]);
  first.session.lock('manual');
  expect(first.reasons).toEqual(['manual']);
  expect(second.reasons).toEqual(['another-page']);
  expect(second.session.state).toBe('locked');
  expect(secondHolding.clears).toBe(1);
  expect(hub.messages).toEqual([
    { type: 'idle', minutes: 15 },
    { type: 'lock', reason: 'manual' },
  ]);
  first.session.unlock(new Holding());
  expect(second.session.state).toBe('locked');
  expect(hub.messages).toHaveLength(2);
  const outsider = hub.open();
  for (const message of [
    null,
    'unlock',
    { type: 'unlock' },
    { type: 'idle', minutes: 2 },
    { type: 'lock', reason: 'invalid' },
  ]) {
    outsider.postMessage(message);
  }
  expect(first.session.state).toBe('unlocked');
  expect(second.session.state).toBe('locked');
  expect(first.session.idleMinutes).toBe(15);
  first.session.dispose();
  second.session.dispose();
}

function lock_engine_clears_what_it_held_at_every_kind_of_lock() {
  const kinds: LockReason[] = [
    'idle',
    'hidden',
    'age',
    'manual',
    'sign-out',
    'another-page',
    'pagehide',
  ];
  for (const reason of kinds) {
    const hub = new ChannelHub();
    const { session, clock, reasons } = setup(30, hub.open());
    const holding = new Holding();
    session.unlock(holding);
    let observedState: string | undefined;
    const remove = session.onLock(() => {
      observedState = session.state;
    });
    if (reason === 'idle') clock.advance(30 * MINUTE);
    else if (reason === 'hidden') {
      session.setHidden(true);
      clock.time = 30 * MINUTE + 1;
      session.setHidden(false);
    } else if (reason === 'age') {
      clock.time = 8 * HOUR;
      expect(() => session.use(() => holding.bytes[0])).toThrowError(
        new SessionError('SESSION_LOCKED')
      );
    } else if (reason === 'another-page') {
      const other = setup(30, hub.open());
      other.session.unlock(new Holding());
      other.session.lock();
    } else session.lock(reason);
    expect(reasons).toEqual([reason]);
    expect(observedState).toBe('locked');
    expect(holding.bytes).toEqual(new Uint8Array(4));
    expect(holding.clears).toBe(1);
    expect(clock.timers.size).toBe(0);
    expect(() => session.use(() => holding)).toThrowError(new SessionError('SESSION_LOCKED'));
    session.lock();
    expect(holding.clears).toBe(1);
    remove();
    session.unlock(new Holding());
    session.dispose();
    expect(reasons).toEqual([reason, 'manual']);
  }

  const { session } = setup();
  const previous = new Holding();
  session.unlock(previous);
  session.unlock(new Holding());
  expect(previous.clears).toBe(1);
  session.dispose();

  const clock = new Clock();
  const failing = new WalletSession({
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  });
  let notified = false;
  failing.onLock(() => {
    notified = true;
  });
  failing.unlock({
    clear() {
      throw new Error('caller content');
    },
  });
  expect(() => failing.lock()).toThrowError(new SessionError('SESSION_CLEAR_FAILED'));
  expect(failing.state).toBe('locked');
  expect(notified).toBe(true);
  expect(clock.timers.size).toBe(0);
}

function lock_engine_takes_only_the_listed_idle_times() {
  for (const minutes of [1, 5, 15, 30] as const) {
    const { session, clock } = setup(minutes);
    expect(session.idleMinutes).toBe(minutes);
    session.unlock(new Holding());
    clock.advance(minutes * MINUTE - 1);
    expect(session.state).toBe('unlocked');
    clock.advance(1);
    expect(session.state).toBe('locked');
  }
  const { session, clock, reasons } = setup(30);
  session.unlock(new Holding());
  for (const minutes of [0, -1, 2, 10, 60, 1.5, NaN, Infinity]) {
    expect(() => session.setIdleMinutes(minutes)).toThrowError(
      new SessionError('SESSION_IDLE_INVALID')
    );
    expect(() => setup(minutes as IdleMinutes)).toThrowError(
      new SessionError('SESSION_IDLE_INVALID')
    );
    expect(session.idleMinutes).toBe(30);
    expect(session.state).toBe('unlocked');
  }
  expect(() => setup(null as unknown as IdleMinutes)).toThrowError(
    new SessionError('SESSION_IDLE_INVALID')
  );
  for (const minutes of [1, 5, 15, 30] as const) {
    session.setIdleMinutes(minutes);
    expect(session.idleMinutes).toBe(minutes);
  }
  clock.time = 2 * MINUTE;
  session.setIdleMinutes(1);
  expect(session.state).toBe('locked');
  expect(reasons).toEqual(['idle']);

  const hub = new ChannelHub();
  const first = setup(30, hub.open());
  const second = setup(30, hub.open());
  second.session.unlock(new Holding());
  second.clock.time = MINUTE;
  first.session.setIdleMinutes(1);
  expect(second.session.state).toBe('locked');
  expect(second.reasons).toEqual(['idle']);
}

test(
  lock_engine_starts_locked_and_refuses_a_use.name,
  lock_engine_starts_locked_and_refuses_a_use
);
test(
  lock_engine_locks_at_the_idle_time_and_not_before.name,
  lock_engine_locks_at_the_idle_time_and_not_before
);
test(
  lock_engine_refuses_by_the_clock_where_no_timer_fired.name,
  lock_engine_refuses_by_the_clock_where_no_timer_fired
);
test(
  lock_engine_locks_after_a_hidden_time_beyond_the_idle_time.name,
  lock_engine_locks_after_a_hidden_time_beyond_the_idle_time
);
test(
  lock_engine_ends_a_session_at_its_longest_age.name,
  lock_engine_ends_a_session_at_its_longest_age
);
test(
  lock_engine_sends_a_lock_to_the_other_pages_and_never_an_unlock.name,
  lock_engine_sends_a_lock_to_the_other_pages_and_never_an_unlock
);
test(
  lock_engine_clears_what_it_held_at_every_kind_of_lock.name,
  lock_engine_clears_what_it_held_at_every_kind_of_lock
);
test(
  lock_engine_takes_only_the_listed_idle_times.name,
  lock_engine_takes_only_the_listed_idle_times
);

async function signing_out_locks_the_other_page_over_the_browser_channel() {
  const name = randomUUID();
  const channels = [new BroadcastChannel(name), new BroadcastChannel(name)];
  const sessions = channels.map(
    (channel) =>
      new WalletSession<VaultHolding, ReturnType<typeof setTimeout>>({
        now: Date.now,
        setTimeout,
        clearTimeout,
        channel,
      })
  );
  try {
    const device = await getOrCreateDeviceKey(createMemoryStore());
    const lock = await createLock('593827', device);
    const holdings = await Promise.all(
      sessions.map(async (session) => {
        const holding = new VaultHolding('device', await openLock(lock, '593827', device));
        session.unlock(holding);
        return holding;
      })
    );
    const remote = new Promise<LockReason>((resolve) => sessions[1].onLock(resolve));
    sessions[0].lock('sign-out');
    expect(await remote).toBe('another-page');
    for (const session of sessions) expect(session.state).toBe('locked');
    for (const holding of holdings)
      expect(() => holding.use(() => {})).toThrow('SESSION_LOCKED');
  } finally {
    for (const session of sessions) session.dispose();
    for (const channel of channels) channel.close();
  }
}

test(
  signing_out_locks_the_other_page_over_the_browser_channel.name,
  signing_out_locks_the_other_page_over_the_browser_channel
);
