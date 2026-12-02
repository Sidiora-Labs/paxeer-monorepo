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

async function mount(
  props: { guard?: (route: ShellRoute) => ShellRoute | null; interface?: 'phone' | 'desktop' } = {}
) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <ShellProvider config={CONFIG} guard={props.guard} interface={props.interface}>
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
  window.history.pushState(null, '', '/wallet/');
  document.documentElement.setAttribute('data-platform', 'ios');
  container = document.createElement('div');
  document.body.appendChild(container);
  shell = null;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  shell = null;
  container.remove();
  document.documentElement.removeAttribute('data-platform');
  window.history.replaceState(null, '', '/wallet/');
});

describe('shell provider history', () => {
  it('seeds a cold link with a history entry for every parent frame', async () => {
    window.history.replaceState(null, '', '/wallet/?screen=pns&page=register');
    const initialLength = window.history.length;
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
    expect(api().depth).toBe(2);
    expect(window.history.length).toBe(initialLength + 2);
    expect(currentStack(api().location).map((f) => f.route)).toEqual([
      { name: 'discover' },
      { name: 'pns' },
      { name: 'pns', page: 'register' },
    ]);
    const length = window.history.length;
    await historyStep(() => api().pop());
    expect(url()).toBe('/wallet/?screen=pns');
    await historyStep(() => api().pop());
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
    expect(window.history.length).toBe(length + 3);
    expect(api().location.sheets[0].map((f) => f.route)).toEqual([
      { name: 'accounts' },
      { name: 'settings' },
      { name: 'settings', page: 'contacts' },
    ]);
    await act(async () => root?.unmount());
    root = null;
    window.history.replaceState(null, '', '/wallet/?screen=swap&amount=1&utm=1');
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
    expect(window.history.length).toBe(length + 1);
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
          detail: {
            url: 'web+paxeer:?screen=send&to=0x2222222222222222222222222222222222222222&amount=2',
          },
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
        new CustomEvent('paxeer:deeplink', {
          detail: { url: 'https://elsewhere.invalid/wallet/?screen=swap' },
        })
      );
      window.dispatchEvent(
        new CustomEvent('paxeer:deeplink', { detail: { url: '/wallet/?screen=nope' } })
      );
      window.dispatchEvent(
        new CustomEvent('paxeer:deeplink', { detail: { route: 'token-detail' } })
      );
    });
    // A bare token-detail falls back to the Wallet tab; foreign and unknown requests do nothing.
    expect(url()).toBe('/wallet/');
    expect(before).not.toBe('/wallet/');
  });
});

async function coldTokenAndSendLinksHaveAHomeEntry() {
  for (const address of ['/wallet/?screen=token-detail&token=pax', '/wallet/?screen=send']) {
    window.history.pushState(null, '', address);
    const length = window.history.length;
    await mount();
    expect(api().depth).toBe(1);
    expect(window.history.length).toBe(length + 1);
    await historyStep(() => window.history.back());
    expect(topRoute(api().location)).toEqual({ name: 'portfolio' });
    expect(api().depth).toBe(0);
    await act(async () => root?.unmount());
    root = null;
  }
}

async function reloadRestoresTabStacksAndBothSheets() {
  await mount();
  await act(async () => api().push({ name: 'token-detail', token: 'pax' }));
  await act(async () => api().switchTab('swap'));
  await act(async () => api().push({ name: 'pns' }));
  await act(async () => api().switchTab('portfolio'));
  await act(async () => api().openSheet({ name: 'accounts' }));
  await act(async () => api().openSheet({ name: 'settings' }));
  const saved = api().location;
  const session = window.history.state.paxportSession;
  const depth = api().depth;
  const length = window.history.length;
  await act(async () => root?.unmount());
  root = null;
  await mount();
  expect(api().location).toEqual(saved);
  expect(api().depth).toBe(depth);
  expect(window.history.length).toBe(length);
  expect(window.history.state.paxportSession).toBe(session);
  await historyStep(() => window.history.back());
  expect(api().location.sheets).toHaveLength(1);
  expect(topRoute(api().location)).toEqual({ name: 'accounts' });
  expect(api().location.stacks.portfolio).toEqual(saved.stacks.portfolio);
  expect(api().location.stacks.swap).toEqual(saved.stacks.swap);
  await historyStep(() => window.history.forward());
  expect(api().location).toEqual(saved);
  await historyStep(() => api().closeSheet());
  expect(api().location.sheets).toHaveLength(1);
  expect(topRoute(api().location)).toEqual({ name: 'accounts' });
}

async function desktopPagesHaveBackAndForwardHistory() {
  await mount({ interface: 'desktop' });
  const length = window.history.length;
  await act(async () => api().switchTab('transactions'));
  await act(async () => api().navigate({ name: 'swap' }));
  expect(window.history.length).toBe(length + 2);
  expect(topRoute(api().location)).toEqual({ name: 'swap' });
  await historyStep(() => window.history.back());
  expect(topRoute(api().location)).toEqual({ name: 'transactions' });
  await historyStep(() => window.history.back());
  expect(topRoute(api().location)).toEqual({ name: 'portfolio' });
  await historyStep(() => window.history.forward());
  expect(topRoute(api().location)).toEqual({ name: 'transactions' });
}

async function androidTabsShareOneHomeHistoryEntry() {
  document.documentElement.setAttribute('data-platform', 'android');
  await mount({ interface: 'phone' });
  await act(async () => api().push({ name: 'token-detail', token: 'pax' }));
  const home = api().location.stacks.portfolio;
  const length = window.history.length;
  await act(async () => api().switchTab('swap'));
  await act(async () => api().navigate({ name: 'transactions' }));
  expect(window.history.length).toBe(length + 1);
  await historyStep(() => window.history.back());
  expect(api().location.tab).toBe('portfolio');
  expect(api().location.stacks.portfolio).toEqual(home);
}

async function tokenNavigationReplacesTheSheetWithoutAQueuedClose() {
  for (const iface of ['phone', 'desktop'] as const) {
    await mount({ interface: iface });
    await act(async () => api().openSheet({ name: 'tx-detail', hash: `0x${'1'.repeat(64)}` }));
    const length = window.history.length;
    await act(async () => {
      api().closeSheet();
      api().push({ name: 'token-detail', token: 'pax', symbol: 'Wrapped PAX 2' });
    });
    expect(topRoute(api().location)).toEqual({ name: 'token-detail', token: 'pax' });
    expect(api().location.sheets).toHaveLength(0);
    expect(window.history.length).toBe(length);
    await historyStep(() => window.history.back());
    expect(topRoute(api().location)).toEqual({ name: 'portfolio' });
    await act(async () => root?.unmount());
    root = null;
    window.history.replaceState(null, '', '/wallet/');
  }
}

async function activeTabRetapPopsThenScrollsTheRoot() {
  await mount();
  const rootScroll = document.createElement('div');
  rootScroll.scrollTop = 300;
  api().registerFrame('root:portfolio', rootScroll);
  await act(async () => api().push({ name: 'token-detail', token: 'pax' }));
  const pushedScroll = document.createElement('div');
  pushedScroll.scrollTop = 300;
  api().registerFrame(currentStack(api().location).at(-1)!.id, pushedScroll);
  await historyStep(() => api().retap('portfolio'));
  expect(topRoute(api().location)).toEqual({ name: 'portfolio' });
  expect(rootScroll.scrollTop).toBe(0);
  rootScroll.scrollTop = 200;
  await act(async () => api().retap('portfolio'));
  expect(rootScroll.scrollTop).toBe(0);
}

it(coldTokenAndSendLinksHaveAHomeEntry.name, coldTokenAndSendLinksHaveAHomeEntry);
it(reloadRestoresTabStacksAndBothSheets.name, reloadRestoresTabStacksAndBothSheets);
it(desktopPagesHaveBackAndForwardHistory.name, desktopPagesHaveBackAndForwardHistory);
it(androidTabsShareOneHomeHistoryEntry.name, androidTabsShareOneHomeHistoryEntry);
it(
  tokenNavigationReplacesTheSheetWithoutAQueuedClose.name,
  tokenNavigationReplacesTheSheetWithoutAQueuedClose
);
it(activeTabRetapPopsThenScrollsTheRoot.name, activeTabRetapPopsThenScrollsTheRoot);
