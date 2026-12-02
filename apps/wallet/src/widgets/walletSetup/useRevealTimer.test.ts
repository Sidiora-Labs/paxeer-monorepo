import { describe, expect, it } from 'vitest';
import { createRevealTimer, REVEAL_MS, type HideReason } from './useRevealTimer';

function fakeClock() {
  let now = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  let id = 0;
  return {
    setTimeout(run: () => void, ms: number) {
      id += 1;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    clearTimeout(handle: unknown) {
      timers.delete(handle as number);
    },
    advance(ms: number) {
      now += ms;
      for (const [key, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(key);
          timer.run();
        }
      }
    },
    get pending() {
      return timers.size;
    },
  };
}

function fakeTarget() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    visibilityState: 'visible',
    addEventListener(type: string, listener: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)?.add(listener);
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener);
    },
    fire(type: string) {
      for (const listener of listeners.get(type) ?? []) listener();
    },
    count(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

function setup() {
  const clock = fakeClock();
  const win = fakeTarget();
  const doc = fakeTarget();
  const changes: { revealed: boolean; reason: HideReason | null }[] = [];
  const timer = createRevealTimer({
    clock,
    win,
    doc,
    onChange: (revealed, reason) => changes.push({ revealed, reason }),
  });
  return { clock, win, doc, changes, timer };
}

describe('reveal hides again (R19)', () => {
  it('after 60 s', () => {
    const { clock, changes, timer } = setup();
    timer.reveal();
    expect(timer.revealed).toBe(true);
    clock.advance(REVEAL_MS - 1);
    expect(timer.revealed).toBe(true);
    clock.advance(1);
    expect(timer.revealed).toBe(false);
    expect(changes.at(-1)).toEqual({ revealed: false, reason: 'timer' });
  });

  it('when the window loses focus', () => {
    const { win, changes, timer, clock } = setup();
    timer.reveal();
    win.fire('blur');
    expect(changes.at(-1)).toEqual({ revealed: false, reason: 'blur' });
    expect(clock.pending).toBe(0);
  });

  it('when the page is hidden or left', () => {
    const { win, doc, changes, timer } = setup();
    timer.reveal();
    doc.visibilityState = 'hidden';
    doc.fire('visibilitychange');
    expect(changes.at(-1)).toEqual({ revealed: false, reason: 'hidden' });
    timer.reveal();
    win.fire('pagehide');
    expect(changes.at(-1)).toEqual({ revealed: false, reason: 'leave' });
  });

  it('restarts the 60 s on a new reveal and stops on the user hide', () => {
    const { clock, timer, changes } = setup();
    timer.reveal();
    clock.advance(REVEAL_MS / 2);
    timer.reveal();
    clock.advance(REVEAL_MS / 2 + 1);
    expect(timer.revealed).toBe(true);
    timer.hide();
    expect(changes.at(-1)).toEqual({ revealed: false, reason: 'user' });
    expect(clock.pending).toBe(0);
  });

  it('hides and lets go of every listener when the step unmounts', () => {
    const { clock, win, doc, timer } = setup();
    timer.reveal();
    timer.dispose();
    expect(timer.revealed).toBe(false);
    expect(clock.pending).toBe(0);
    expect(win.count('blur') + win.count('pagehide') + doc.count('visibilitychange')).toBe(0);
  });
});
