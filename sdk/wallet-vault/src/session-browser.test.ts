import { expect, test } from 'vitest';
import { bindSessionBrowser, SESSION_CHANNEL_NAME } from './session-browser.js';
import {
  SessionError,
  WalletSession,
  type LockReason,
  type SessionChannel,
} from './session.js';

class BrowserChannel extends EventTarget implements SessionChannel {
  static opened: BrowserChannel[] = [];
  readonly messages: unknown[] = [];
  closed = false;
  constructor(readonly name: string) {
    super();
    BrowserChannel.opened.push(this);
  }
  postMessage(message: unknown): void {
    this.messages.push(structuredClone(message));
  }
  close(): void {
    this.closed = true;
  }
}

class BrowserWindow extends EventTarget {
  readonly BroadcastChannel = BrowserChannel;
}

class BrowserDocument extends EventTarget {
  hidden = false;
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

function setup() {
  let time = 0;
  let scheduled = 0;
  const timers = new Map<number, () => void>();
  const now = () => time;
  const session = new WalletSession({
    now,
    setTimeout(callback) {
      timers.set(++scheduled, callback);
      return scheduled;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    idleMinutes: 1,
  });
  const window = new BrowserWindow();
  const document = new BrowserDocument();
  const reasons: LockReason[] = [];
  session.onLock((reason) => reasons.push(reason));
  const clearTimes: number[] = [];
  const unlock = () =>
    session.unlock({
      clear() {
        clearTimes.push(time);
      },
    });
  const bind = () => bindSessionBrowser(session, window, document, now);
  return {
    session,
    window,
    document,
    reasons,
    clearTimes,
    unlock,
    bind,
    timers,
    setTime(value: number) {
      time = value;
    },
    schedules: () => scheduled,
  };
}

function browser_binding_locks_when_the_page_is_put_away() {
  const browser = setup();
  browser.unlock();
  const unbind = browser.bind();
  const channel = BrowserChannel.opened[BrowserChannel.opened.length - 1];
  expect(channel.name).toBe(SESSION_CHANNEL_NAME);
  expect(channel.name.startsWith('paxeer-wallet-v2')).toBe(true);
  expect(channel.messages).toEqual([]);
  browser.window.dispatchEvent(new Event('pagehide'));
  expect(browser.reasons).toEqual(['pagehide']);
  expect(browser.clearTimes).toHaveLength(1);
  expect(browser.session.state).toBe('locked');
  expect(browser.timers.size).toBe(0);
  expect(() => browser.session.use(() => true)).toThrowError(
    new SessionError('SESSION_LOCKED')
  );
  expect(channel.messages).toEqual([{ type: 'lock', reason: 'pagehide' }]);

  browser.unlock();
  browser.document.setHidden(true);
  browser.setTime(59_999);
  browser.document.setHidden(false);
  expect(browser.session.state).toBe('unlocked');
  browser.window.dispatchEvent(new Event('pointerdown'));
  browser.document.setHidden(true);
  browser.setTime(120_000);
  browser.document.setHidden(false);
  expect(browser.session.state).toBe('locked');
  expect(browser.reasons).toEqual(['pagehide', 'hidden']);
  expect(browser.clearTimes).toHaveLength(2);

  unbind();
  unbind();
  expect(channel.closed).toBe(true);
  browser.unlock();
  const schedules = browser.schedules();
  browser.window.dispatchEvent(new Event('pagehide'));
  browser.window.dispatchEvent(new Event('keydown'));
  browser.document.setHidden(true);
  browser.setTime(120_500);
  browser.document.setHidden(false);
  expect(browser.session.state).toBe('unlocked');
  expect(browser.schedules()).toBe(schedules);
  expect(browser.clearTimes).toHaveLength(2);
  expect(channel.messages).toHaveLength(2);
  channel.dispatchEvent(
    new MessageEvent('message', { data: { type: 'lock', reason: 'manual' } })
  );
  expect(browser.session.state).toBe('unlocked');
  const secondUnbind = browser.bind();
  secondUnbind();
  browser.session.dispose();

  const hidden = setup();
  hidden.document.hidden = true;
  hidden.unlock();
  const undoHidden = hidden.bind();
  hidden.setTime(60_001);
  hidden.document.setHidden(false);
  expect(hidden.reasons).toEqual(['hidden']);
  undoHidden();
}

function browser_binding_counts_input_as_activity_once_a_second() {
  const browser = setup();
  const unbind = browser.bind();
  browser.unlock();
  const schedules = browser.schedules();
  browser.window.dispatchEvent(new Event('pointerdown'));
  expect(browser.schedules()).toBe(schedules + 1);
  browser.window.dispatchEvent(new Event('keydown'));
  browser.window.dispatchEvent(new Event('touchstart'));
  browser.setTime(999);
  browser.window.dispatchEvent(new Event('keydown'));
  expect(browser.schedules()).toBe(schedules + 1);
  browser.setTime(1000);
  browser.window.dispatchEvent(new Event('keydown'));
  expect(browser.schedules()).toBe(schedules + 2);
  browser.setTime(1999);
  browser.window.dispatchEvent(new Event('touchstart'));
  expect(browser.schedules()).toBe(schedules + 2);
  browser.setTime(2000);
  browser.window.dispatchEvent(new Event('touchstart'));
  expect(browser.schedules()).toBe(schedules + 3);
  browser.setTime(3000);
  browser.window.dispatchEvent(new Event('mousemove'));
  expect(browser.schedules()).toBe(schedules + 3);
  browser.setTime(61_999);
  expect(browser.session.state).toBe('unlocked');
  browser.setTime(62_000);
  expect(browser.session.state).toBe('locked');
  expect(browser.reasons).toEqual(['idle']);
  expect(browser.clearTimes).toEqual([62_000]);
  unbind();
}

test(
  browser_binding_locks_when_the_page_is_put_away.name,
  browser_binding_locks_when_the_page_is_put_away
);
test(
  browser_binding_counts_input_as_activity_once_a_second.name,
  browser_binding_counts_input_as_activity_once_a_second
);
