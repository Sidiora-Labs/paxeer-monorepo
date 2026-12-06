// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COARSE_POINTER_QUERY,
  INTERFACE_QUERY,
  readInterface,
  useInterface,
} from '@/theme/interface';
import type { ShellCore } from './context';
import { OPEN_CONFIG } from './navigator';
import { InterfaceWatch, SETTLE_MS, watchDecision } from './InterfaceWatch';
import { ShellProvider } from './ShellProvider';
import { useShellCore } from './useShell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let matches = false;
let coarsePointer = false;
let listeners: (() => void)[] = [];
let root: Root | null = null;
let container: HTMLDivElement;
let shell: ShellCore | null = null;

function Probe() {
  const core = useShellCore();
  const iface = useInterface();
  useLayoutEffect(() => {
    shell = core;
  });
  return <output>{iface}</output>;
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

async function advance(ms: number) {
  await act(async () => vi.advanceTimersByTime(ms));
}

function expectInterface(iface: 'phone' | 'desktop') {
  expect(readInterface()).toBe(iface);
  expect(container.querySelector('output')?.textContent).toBe(iface);
}

async function mount() {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <ShellProvider config={OPEN_CONFIG}>
        <Probe />
        <InterfaceWatch />
      </ShellProvider>
    );
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  matches = false;
  coarsePointer = false;
  listeners = [];
  document.documentElement.setAttribute('data-interface', 'desktop');
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query === COARSE_POINTER_QUERY ? coarsePointer : query === INTERFACE_QUERY && matches;
    },
    media: query,
    addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
    removeEventListener: (_type: string, listener: () => void) => {
      listeners = listeners.filter((l) => l !== listener);
    },
  }));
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
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-interface');
  document.documentElement.removeAttribute('data-interface-pointer');
});

describe('interface watch (pure)', () => {
  it('decides stay, wait or switch', () => {
    expect(watchDecision({ painted: 'desktop', wanted: 'desktop', held: true })).toBe('stay');
    expect(watchDecision({ painted: null, wanted: 'phone', held: false })).toBe('stay');
    expect(watchDecision({ painted: 'desktop', wanted: 'phone', held: true })).toBe('wait-hold');
    expect(watchDecision({ painted: 'desktop', wanted: 'phone', held: false })).toBe('switch');
    expect(watchDecision({ painted: 'phone', wanted: 'desktop', held: false })).toBe('switch');
    expect(watchDecision({ painted: 'phone', wanted: 'desktop', held: true })).toBe('wait-hold');
  });
});

describe('interface watch', () => {
  it('cancels a pending interface change when the shell leaves the page', async () => {
    await mount();
    act(() => resizeTo(true));
    await act(async () => root?.unmount());
    root = null;
    await advance(SETTLE_MS);
    expect(readInterface()).toBe('desktop');
    expect(listeners).toHaveLength(0);
  });

  for (const initial of ['phone', 'desktop'] as const) {
    it(`switches from ${initial} and back on a coarse-pointer device after rotation`, async () => {
      coarsePointer = true;
      matches = initial === 'phone';
      document.documentElement.setAttribute('data-interface', initial);
      document.documentElement.setAttribute('data-interface-pointer', 'coarse');
      await mount();
      expect(listeners).toHaveLength(1);
      act(() => resizeTo(initial !== 'phone'));
      await advance(SETTLE_MS - 1);
      expectInterface(initial);
      await advance(1);
      expectInterface(initial === 'phone' ? 'desktop' : 'phone');
      expect(document.documentElement.getAttribute('data-interface-pointer')).toBe('coarse');
      act(() => resizeTo(initial === 'phone'));
      await advance(SETTLE_MS);
      expectInterface(initial);
    });
  }

  it('waits for the latest resize to settle when a hold ends', async () => {
    await mount();
    let release: () => void = () => undefined;
    await act(async () => {
      release = api().hold('send');
    });
    act(() => resizeTo(true));
    await advance(SETTLE_MS);
    expectInterface('desktop');
    act(() => resizeTo(true));
    await act(async () => release());
    expectInterface('desktop');
    await advance(SETTLE_MS - 1);
    expectInterface('desktop');
    await advance(1);
    expectInterface('phone');
  });

  it('switches in place 400 ms after the last change and keeps the route and shell state', async () => {
    await mount();
    await act(async () => api().openSheet({ name: 'receive' }));
    const location = api().location;
    const url = window.location.href;
    act(() => resizeTo(true));
    await advance(SETTLE_MS - 50);
    act(() => resizeTo(true));
    await advance(SETTLE_MS - 1);
    expectInterface('desktop');
    await advance(1);
    expectInterface('phone');
    expect(api().location).toBe(location);
    expect(window.location.href).toBe(url);
    act(() => resizeTo(false));
    await advance(SETTLE_MS);
    expectInterface('desktop');
    expect(api().location).toBe(location);
    expect(window.location.href).toBe(url);
  });

  it('stays when the answer returns before it settles', async () => {
    await mount();
    act(() => resizeTo(true));
    await advance(200);
    act(() => resizeTo(false));
    await advance(1_000);
    expectInterface('desktop');
  });

  it.each([false, true])(
    'waits while a hold exists and switches when it ends (coarse: %s)',
    async (coarse) => {
      coarsePointer = coarse;
      await mount();
      let release: () => void = () => undefined;
      await act(async () => {
        release = api().hold('send');
      });
      act(() => resizeTo(true));
      await advance(5_000);
      expectInterface('desktop');
      await act(async () => release());
      expectInterface('phone');
    }
  );

  it('waits while the first-run frame holds and switches when its hold ends', async () => {
    const frame = document.createElement('main');
    frame.setAttribute('data-first-run-hold', '');
    document.body.appendChild(frame);
    try {
      await mount();
      act(() => resizeTo(true));
      await advance(5_000);
      expectInterface('desktop');
      await act(async () => frame.removeAttribute('data-first-run-hold'));
      expectInterface('phone');
    } finally {
      frame.remove();
    }
  });

  it('switches when the held first-run frame is removed', async () => {
    const frame = document.createElement('main');
    frame.setAttribute('data-first-run-hold', '');
    document.body.appendChild(frame);
    try {
      await mount();
      act(() => resizeTo(true));
      await advance(SETTLE_MS);
      expectInterface('desktop');
      await act(async () => frame.remove());
      expectInterface('phone');
    } finally {
      frame.remove();
    }
  });

  it('waits while a sheet is dirty and switches when it is clean', async () => {
    await mount();
    await act(async () => api().openSheet({ name: 'send' }));
    const id = api().location.sheets[0][0].id;
    await act(async () => api().setDirtyFor(id, true));
    act(() => resizeTo(true));
    await advance(1_000);
    expectInterface('desktop');
    await act(async () => api().setDirtyFor(id, false));
    expectInterface('phone');
  });

  it('switches after settling even when the page was just reloaded', async () => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      { type: 'reload' },
    ] as unknown as PerformanceEntryList);
    vi.spyOn(performance, 'now').mockReturnValue(1_000);
    await mount();
    act(() => resizeTo(true));
    await advance(SETTLE_MS - 1);
    expectInterface('desktop');
    await advance(1);
    expectInterface('phone');
    act(() => resizeTo(false));
    await advance(SETTLE_MS);
    expectInterface('desktop');
  });

  it('stays when the answer goes back to the painted interface during a hold', async () => {
    await mount();
    let release: () => void = () => undefined;
    await act(async () => {
      release = api().hold('send');
    });
    act(() => resizeTo(true));
    await advance(SETTLE_MS);
    expectInterface('desktop');
    act(() => resizeTo(false));
    await advance(SETTLE_MS);
    await act(async () => release());
    await advance(5_000);
    expectInterface('desktop');
  });
});
