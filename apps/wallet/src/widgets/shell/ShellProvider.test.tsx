// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ShellRoute, ShellRouteName } from '@/domains/shell';
import type { ShellCore } from './context';
import { currentStack, topRoute, type NavigatorConfig } from './navigator';
import { DISCARD_OVERLAY, ShellProvider } from './ShellProvider';
import { useShellCore } from './useShell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PAGES: Partial<Record<ShellRouteName, string[]>> = {
  pns: ['register'],
  settings: ['contacts', 'account'],
  send: ['to', 'to/amount', 'to/amount/review', 'result'],
};
const CONFIG: NavigatorConfig = {
  hasRoute: () => true,
  hasPage: (name, path) => (PAGES[name] ?? []).includes(path),
};

let root: Root | null = null;
let container: HTMLDivElement;
let shell: ShellCore | null = null;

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

async function mount(props: { guard?: (route: ShellRoute) => ShellRoute | null } = {}) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <ShellProvider config={CONFIG} guard={props.guard}>
        <Probe />
      </ShellProvider>
    );
  });
}

async function historyStep(step: () => void) {
  await act(async () => {
    const popped = new Promise<void>((resolve) => {
      window.addEventListener('popstate', () => resolve(), { once: true });
    });
    step();
    await popped;
  });
}

function url(): string {
  return `${window.location.pathname}${window.location.search}`;
}

beforeEach(() => {
  window.history.replaceState(null, '', '/wallet/');
  container = document.createElement('div');
  document.body.appendChild(container);
  shell = null;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  shell = null;
  container.remove();
  window.history.replaceState(null, '', '/wallet/');
});

describe('shell provider history', () => {
  it('opens a cold link at depth 0 and backs out through the parent frames in place', async () => {
    window.history.replaceState(null, '', '/wallet/?screen=pns&page=register');
    // jsdom has no scrollRestoration; give it a plain one so the setting can be read back.
    if (!('scrollRestoration' in window.history)) {
      Object.defineProperty(window.history, 'scrollRestoration', {
        value: 'auto',
        writable: true,
        configurable: true,
      });
    }
    await mount();
    expect(window.history.scrollRestoration).toBe('manual');
    expect(api().depth).toBe(0);
    expect(currentStack(api().location).map((f) => f.route)).toEqual([
      { name: 'discover' },
      { name: 'pns' },
      { name: 'pns', page: 'register' },
    ]);
    const length = window.history.length;
    await act(async () => api().pop());
    expect(url()).toBe('/wallet/?screen=pns');
    await act(async () => api().pop());
    expect(url()).toBe('/wallet/?screen=discover');
    await act(async () => api().pop());
    expect(url()).toBe('/wallet/?screen=discover');
    expect(window.history.length).toBe(length);
    expect(window.history.state.paxportDepth).toBe(0);
  });

  it('pushes one entry per page and pops back through history', async () => {
    await mount();
    const length = window.history.length;
    await act(async () => api().push({ name: 'token-detail', token: 'pax' }));
    expect(window.history.length).toBe(length + 1);
    expect(window.history.state.paxportDepth).toBe(1);
    expect(window.history.state.paxportRoute).toBe('token-detail');
    expect(url()).toBe('/wallet/?screen=token-detail&token=pax');
    await historyStep(() => api().pop());
    expect(api().depth).toBe(0);
    expect(url()).toBe('/wallet/');
    expect(topRoute(api().location)).toEqual({ name: 'portfolio' });
  });

  it('pops to the root through every pushed entry at once', async () => {
    await mount();
    await act(async () => api().push({ name: 'token-detail', token: 'pax' }));
    await act(async () => api().push({ name: 'pns' }));
    await act(async () =>
      api().push({ name: 'token-detail', token: '0x1111111111111111111111111111111111111111' })
    );
    expect(api().depth).toBe(3);
    await historyStep(() => api().popToRoot());
    expect(api().depth).toBe(0);
    expect(currentStack(api().location)).toHaveLength(1);
    expect(url()).toBe('/wallet/');
  });

  it('switches tabs with replaceState and keeps each stack', async () => {
    await mount();
    await act(async () => api().push({ name: 'token-detail', token: 'pax' }));
    const length = window.history.length;
    await act(async () => api().switchTab('swap'));
    expect(window.history.length).toBe(length);
    expect(url()).toBe('/wallet/?screen=swap');
    await act(async () => api().switchTab('portfolio'));
    expect(url()).toBe('/wallet/?screen=token-detail&token=pax');
  });

  it('replaces the legacy contacts address and URLs with dropped keys on load', async () => {
    window.history.replaceState(null, '', '/wallet/?screen=contacts');
    const length = window.history.length;
    await mount();
    expect(url()).toBe('/wallet/?screen=settings&page=contacts');
    expect(window.history.length).toBe(length);
    expect(api().location.sheets[0].map((f) => f.route)).toEqual([
      { name: 'accounts' },
      { name: 'settings' },
      { name: 'settings', page: 'contacts' },
    ]);
    await act(async () => root?.unmount());
    root = null;
    window.history.replaceState(null, '', '/wallet/?screen=swap&token=pax&utm=1');
    await mount();
    expect(url()).toBe('/wallet/?screen=swap');
    window.history.replaceState(null, '', '/wallet/?screen=settings&page=unknown');
    await act(async () => root?.unmount());
    root = null;
    await mount();
    expect(url()).toBe('/wallet/?screen=settings');
  });

  it('keeps the send steps as history entries and writes the result in place', async () => {
    await mount();
    await act(async () => api().openSheet({ name: 'send' }));
    await act(async () => api().pushSheetPage('to'));
    await act(async () => api().pushSheetPage('to/amount'));
    await act(async () => api().pushSheetPage('to/amount/review'));
    expect(api().depth).toBe(4);
    const length = window.history.length;
    await act(async () => api().replace({ name: 'send', page: 'result' }));
    expect(window.history.length).toBe(length);
    expect(api().depth).toBe(4);
    expect(url()).toBe('/wallet/?screen=send&page=result');
    expect(api().location.sheets[0]).toHaveLength(4);
  });

  it('keeps overlays in history state only and closes the top overlay on back', async () => {
    await mount();
    await act(async () => api().openSheet({ name: 'receive' }));
    const before = url();
    let close: () => void = () => undefined;
    await act(async () => {
      close = api().openOverlay('share');
    });
    expect(url()).toBe(before);
    expect(window.history.state.paxportLocation.overlay).toBe('share');
    await historyStep(() => window.history.back());
    expect(api().location.overlay).toBeNull();
    expect(api().location.sheets).toHaveLength(1);
    await act(async () => {
      close = api().openOverlay('share');
    });
    await historyStep(() => close());
    expect(api().location.overlay).toBeNull();
  });

  it('asks before a dirty sheet is dismissed', async () => {
    await mount();
    await act(async () => api().openSheet({ name: 'send' }));
    const sheetId = api().location.sheets[0][0].id;
    await act(async () => api().setDirtyFor(sheetId, true));
    await act(async () => api().closeSheet());
    expect(api().location.overlay).toBe(DISCARD_OVERLAY);
    expect(api().location.sheets).toHaveLength(1);
    // Keep editing.
    await historyStep(() => api().resolveDiscard(false));
    expect(api().location.overlay).toBeNull();
    expect(api().location.sheets).toHaveLength(1);
    // Discard.
    await act(async () => api().closeSheet());
    expect(api().location.overlay).toBe(DISCARD_OVERLAY);
    await historyStep(() => api().resolveDiscard(true));
    expect(api().location.sheets).toHaveLength(0);
    expect(api().location.overlay).toBeNull();
    expect(url()).toBe('/wallet/');
  });

  it('puts a dirty sheet back and asks when the browser goes back past it', async () => {
    await mount();
    await act(async () => api().openSheet({ name: 'send' }));
    const sheetId = api().location.sheets[0][0].id;
    await act(async () => api().setDirtyFor(sheetId, true));
    await historyStep(() => window.history.back());
    expect(api().location.sheets).toHaveLength(1);
    expect(api().location.overlay).toBe(DISCARD_OVERLAY);
  });

  it('applies a guard recovery with replaceState', async () => {
    window.history.replaceState(null, '', '/wallet/?screen=send');
    const length = window.history.length;
    await mount({ guard: (route) => (route.name === 'send' ? { name: 'transactions' } : null) });
    expect(url()).toBe('/wallet/?screen=transactions');
    expect(window.history.length).toBe(length);
    expect(api().location.sheets).toEqual([]);
  });

  it('applies external navigation requests and ignores foreign or malformed ones', async () => {
    await mount();
    await act(async () => {
      window.dispatchEvent(new CustomEvent('paxeer:push-navigate', { detail: { route: 'pns' } }));
    });
    expect(api().location.tab).toBe('discover');
    expect(url()).toBe('/wallet/?screen=pns');
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('paxeer:deeplink', {
          detail: { url: 'web+paxeer:?screen=send&to=0x2222222222222222222222222222222222222222&amount=2' },
        })
      );
    });
    expect(topRoute(api().location)).toEqual({
      name: 'send',
      to: '0x2222222222222222222222222222222222222222',
      amount: '2',
    });
    const before = url();
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('paxeer:deeplink', { detail: { url: 'https://elsewhere.invalid/wallet/?screen=swap' } })
      );
      window.dispatchEvent(new CustomEvent('paxeer:deeplink', { detail: { url: '/wallet/?screen=nope' } }));
      window.dispatchEvent(new CustomEvent('paxeer:deeplink', { detail: { route: 'token-detail' } }));
    });
    // A bare token-detail falls back to the Wallet tab; foreign and unknown requests do nothing.
    expect(url()).toBe('/wallet/');
    expect(before).not.toBe('/wallet/');
  });
});
