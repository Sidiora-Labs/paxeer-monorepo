// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellCore } from './context';
import { OPEN_CONFIG } from './navigator';
import {
  COARSE_POINTER_QUERY,
  FINE_POINTER_QUERY,
  InterfaceWatch,
  reloadGuardLeft,
  SETTLE_MS,
  watchDecision,
} from './InterfaceWatch';
import { ShellProvider } from './ShellProvider';
import { useShellCore } from './useShell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let matches = false;
let coarsePointer = false;
let listeners: (() => void)[] = [];
let navigationType = 'navigate';
let root: Root | null = null;
let container: HTMLDivElement;
let shell: ShellCore | null = null;
const reload = vi.fn();

function Probe() {
  const core = useShellCore();
  useLayoutEffect(() => {
    shell = core;
  });
  return null;
}

function api(): ShellCore {
  if (!shell) throw new Error('The shell has not mounted');
  return shell;
}

/** The window crosses the phone/desktop line. */
function resizeTo(phone: boolean) {
  matches = phone;
  for (const listener of [...listeners]) listener();
}

async function mount() {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <ShellProvider config={OPEN_CONFIG}>
        <Probe />
        <InterfaceWatch reload={reload} />
      </ShellProvider>
    );
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  matches = false;
  coarsePointer = false;
  listeners = [];
  navigationType = 'navigate';
  reload.mockReset();
  document.documentElement.setAttribute('data-interface', 'desktop');
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query === COARSE_POINTER_QUERY
        ? coarsePointer
        : query === FINE_POINTER_QUERY
          ? !coarsePointer
          : matches;
    },
    media: query,
    addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
    removeEventListener: (_type: string, listener: () => void) => {
      listeners = listeners.filter((l) => l !== listener);
    },
  })) as unknown as typeof window.matchMedia;
  vi.spyOn(performance, 'getEntriesByType').mockImplementation(
    () => [{ type: navigationType }] as unknown as PerformanceEntryList
  );
  vi.spyOn(performance, 'now').mockImplementation(() => 60_000);
  window.history.replaceState(null, '', '/wallet/');
  container = document.createElement('div');
  document.body.appendChild(container);
  shell = null;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('data-interface');
});

describe('interface watch (pure)', () => {
  it('decides stay, wait or reload', () => {
    expect(watchDecision({ painted: 'desktop', wanted: 'desktop', held: true, guardLeft: 5 })).toBe(
      'stay'
    );
    expect(watchDecision({ painted: null, wanted: 'phone', held: false, guardLeft: 0 })).toBe(
      'stay'
    );
    expect(watchDecision({ painted: 'desktop', wanted: 'phone', held: true, guardLeft: 0 })).toBe(
      'wait-hold'
    );
    expect(watchDecision({ painted: 'desktop', wanted: 'phone', held: false, guardLeft: 1 })).toBe(
      'wait-guard'
    );
    expect(watchDecision({ painted: 'phone', wanted: 'desktop', held: false, guardLeft: 0 })).toBe(
      'reload'
    );
  });

  it('guards only a reload younger than 30 s', () => {
    const perf = (type: string, now: number) => ({
      now: () => now,
      getEntriesByType: () => [{ type }] as unknown as PerformanceEntryList,
    });
    expect(reloadGuardLeft(perf('navigate', 1_000))).toBe(0);
    expect(reloadGuardLeft(perf('reload', 1_000))).toBe(29_000);
    expect(reloadGuardLeft(perf('reload', 31_000))).toBe(0);
    expect(reloadGuardLeft(undefined)).toBe(0);
  });
});

describe('interface watch', () => {
  it('cancels a pending interface change when the shell leaves the page', async () => {
    await mount();
    act(() => resizeTo(true));
    await act(async () => root?.unmount());
    root = null;
    act(() => vi.advanceTimersByTime(SETTLE_MS));
    expect(reload).not.toHaveBeenCalled();
    expect(listeners).toHaveLength(0);
  });

  for (const initial of ['phone', 'desktop'] as const) {
    it(`keeps the initial ${initial} interface on a coarse-pointer device after rotation`, async () => {
      coarsePointer = true;
      matches = initial === 'phone';
      document.documentElement.setAttribute('data-interface', initial);
      await mount();
      act(() => resizeTo(!matches));
      act(() => vi.advanceTimersByTime(5_000));
      act(() => resizeTo(initial === 'phone'));
      act(() => vi.advanceTimersByTime(5_000));
      expect(reload).not.toHaveBeenCalled();
      expect(document.documentElement.getAttribute('data-interface')).toBe(initial);
    });
  }

  it('waits for the latest resize to settle when a hold ends', async () => {
    await mount();
    let release: () => void = () => undefined;
    await act(async () => {
      release = api().hold('send');
    });
    act(() => resizeTo(true));
    act(() => vi.advanceTimersByTime(SETTLE_MS));
    expect(reload).not.toHaveBeenCalled();
    act(() => resizeTo(true));
    await act(async () => release());
    expect(reload).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(SETTLE_MS - 1));
    expect(reload).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads 400 ms after the last change into the other interface', async () => {
    await mount();
    act(() => resizeTo(true));
    act(() => vi.advanceTimersByTime(SETTLE_MS - 50));
    act(() => resizeTo(true));
    act(() => vi.advanceTimersByTime(SETTLE_MS - 50));
    expect(reload).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(60));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload when the answer returns before it settles', async () => {
    await mount();
    act(() => resizeTo(true));
    act(() => vi.advanceTimersByTime(200));
    act(() => resizeTo(false));
    act(() => vi.advanceTimersByTime(1_000));
    expect(reload).not.toHaveBeenCalled();
  });

  it('waits while a hold exists and reloads when it ends', async () => {
    await mount();
    let release: () => void = () => undefined;
    await act(async () => {
      release = api().hold('send');
    });
    act(() => resizeTo(true));
    act(() => vi.advanceTimersByTime(5_000));
    expect(reload).not.toHaveBeenCalled();
    await act(async () => release());
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('waits while the first-run frame holds and reloads when its hold ends', async () => {
    const frame = document.createElement('main');
    frame.setAttribute('data-first-run-hold', '');
    document.body.appendChild(frame);
    await mount();
    act(() => resizeTo(true));
    act(() => vi.advanceTimersByTime(5_000));
    expect(reload).not.toHaveBeenCalled();
    await act(async () => frame.removeAttribute('data-first-run-hold'));
    expect(reload).toHaveBeenCalledTimes(1);
    frame.remove();
  });

  it('waits while a sheet is dirty and reloads when it is clean', async () => {
    await mount();
    await act(async () => api().openSheet({ name: 'send' }));
    const id = api().location.sheets[0][0].id;
    await act(async () => api().setDirtyFor(id, true));
    act(() => resizeTo(true));
    act(() => vi.advanceTimersByTime(1_000));
    expect(reload).not.toHaveBeenCalled();
    await act(async () => api().setDirtyFor(id, false));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload a page that came from a reload less than 30 s ago, then does', async () => {
    navigationType = 'reload';
    let now = 10_000;
    vi.mocked(performance.now).mockImplementation(() => now);
    await mount();
    act(() => resizeTo(true));
    act(() => vi.advanceTimersByTime(SETTLE_MS));
    expect(reload).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(19_000));
    expect(reload).not.toHaveBeenCalled();
    now = 30_001;
    act(() => vi.advanceTimersByTime(2_000));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('stays when the answer goes back to the painted interface during the guard', async () => {
    navigationType = 'reload';
    let now = 10_000;
    vi.mocked(performance.now).mockImplementation(() => now);
    await mount();
    act(() => resizeTo(true));
    act(() => vi.advanceTimersByTime(SETTLE_MS));
    act(() => resizeTo(false));
    act(() => vi.advanceTimersByTime(SETTLE_MS));
    now = 31_000;
    act(() => vi.advanceTimersByTime(25_000));
    expect(reload).not.toHaveBeenCalled();
  });
});
