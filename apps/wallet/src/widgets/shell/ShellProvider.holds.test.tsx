// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseRouteUrl, serializeRoute, type ShellRouteName } from '@/domains/shell';
import type { Interface } from '@/theme/interface';
import type { ShellCore } from './context';
import type { NavigatorConfig } from './navigator';
import {
  addHold,
  DISCARD_OVERLAY,
  isAppPagePath,
  releaseHold,
  ShellProvider,
} from './ShellProvider';
import { useShellCore } from './useShell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PAGES: Partial<Record<ShellRouteName, string[]>> = {
  settings: ['contacts', 'appearance'],
  send: ['to', 'to/amount'],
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

let opened: string[] = [];

async function mount(iface?: Interface) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <ShellProvider config={CONFIG} interface={iface} routerPush={(path) => opened.push(path)}>
        <Probe />
      </ShellProvider>
    );
  });
}

function url(): string {
  return `${window.location.pathname}${window.location.search}`;
}

beforeEach(() => {
  window.history.replaceState(null, '', '/wallet/');
  document.documentElement.removeAttribute('data-interface');
  container = document.createElement('div');
  document.body.appendChild(container);
  shell = null;
  opened = [];
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  shell = null;
  container.remove();
  document.documentElement.removeAttribute('data-interface');
  window.history.replaceState(null, '', '/wallet/');
});

describe('shell holds', () => {
  it('counts holds per reason (pure)', () => {
    let counts = addHold(new Map(), 'send');
    counts = addHold(counts, 'send');
    counts = addHold(counts, 'swap');
    expect([...counts.entries()]).toEqual([
      ['send', 2],
      ['swap', 1],
    ]);
    counts = releaseHold(counts, 'send');
    expect(counts.get('send')).toBe(1);
    counts = releaseHold(releaseHold(counts, 'send'), 'send');
    expect(counts.has('send')).toBe(false);
    expect(releaseHold(new Map(), 'none').size).toBe(0);
  });

  it('lists one entry per reason while held and drops it on the last release', async () => {
    await mount();
    expect(api().holds).toEqual([]);
    let releaseA: () => void = () => undefined;
    let releaseB: () => void = () => undefined;
    await act(async () => {
      releaseA = api().hold('send');
      releaseB = api().hold('send');
    });
    expect(api().holds).toEqual(['send']);
    await act(async () => releaseA());
    expect(api().holds).toEqual(['send']);
    await act(async () => releaseB());
    expect(api().holds).toEqual([]);
  });

  it('makes a second release of the same hold harmless', async () => {
    await mount();
    let first: () => void = () => undefined;
    await act(async () => {
      first = api().hold('swap');
      api().hold('swap');
    });
    await act(async () => {
      first();
      first();
      first();
    });
    expect(api().holds).toEqual(['swap']);
  });

  it('keeps reasons apart', async () => {
    let release: () => void = () => undefined;
    await mount();
    await act(async () => {
      release = api().hold('sign-in');
      api().hold('approval');
    });
    expect([...api().holds].sort()).toEqual(['approval', 'sign-in']);
    await act(async () => release());
    expect(api().holds).toEqual(['approval']);
  });
});

describe('shell interface', () => {
  it('reads the interface from the root element, phone until one is written', async () => {
    await mount();
    expect(api().interface).toBe('phone');
    await act(async () => root?.unmount());
    root = null;
    document.documentElement.setAttribute('data-interface', 'desktop');
    await mount();
    expect(api().interface).toBe('desktop');
  });

  it('on the phone ignores a tab switch while Settings is open', async () => {
    await mount('phone');
    await act(async () => api().openSheet({ name: 'settings' }, { page: 'appearance' }));
    await act(async () => api().switchTab('swap'));
    expect(url()).toBe('/wallet/?screen=settings&page=appearance');
    expect(api().location.sheets.length).toBe(1);
  });

  it('on the desktop leaves Settings for the tab with a new history entry', async () => {
    await mount('desktop');
    await act(async () => api().openSheet({ name: 'settings' }, { page: 'appearance' }));
    const length = window.history.length;
    await act(async () => api().switchTab('swap'));
    expect(url()).toBe('/wallet/?screen=swap');
    expect(api().location.sheets).toEqual([]);
    expect(window.history.length).toBe(length + 1);
  });

  it('on the desktop asks before leaving a dirty Send', async () => {
    await mount('desktop');
    await act(async () => api().openSheet({ name: 'send' }, { page: 'to' }));
    const sheetId = api().location.sheets[0][0].id;
    await act(async () => api().setDirtyFor(sheetId, true));
    await act(async () => api().switchTab('transactions'));
    expect(api().location.overlay).toBe('discard');
    expect(api().location.tab).toBe('portfolio');
    await act(async () => api().resolveDiscard(true));
    expect(api().location.sheets).toEqual([]);
    expect(api().location.tab).toBe('transactions');
  });

  it('on the desktop still ignores the switch under a dialog route', async () => {
    await mount('desktop');
    await act(async () => api().openSheet({ name: 'receive' }));
    await act(async () => api().switchTab('swap'));
    expect(url()).toBe('/wallet/?screen=receive');
  });
});

describe('shell openPage', () => {
  it('accepts only origin-relative paths of the app (pure)', () => {
    expect(isAppPagePath('/surfaces/bridge/')).toBe(true);
    expect(isAppPagePath('//elsewhere/x')).toBe(false);
    expect(isAppPagePath('https://elsewhere/x')).toBe(false);
    expect(isAppPagePath('surfaces/bridge/')).toBe(false);
    expect(isAppPagePath('/a b')).toBe(false);
  });

  it('opens the page through the router', async () => {
    await mount('phone');
    await act(async () => api().openPage('/surfaces/bridge/'));
    expect(opened).toEqual(['/surfaces/bridge/']);
  });

  it('does nothing while a flow holds the shell, and opens once it is released', async () => {
    await mount('desktop');
    let release: () => void = () => undefined;
    await act(async () => {
      release = api().hold('send');
    });
    await act(async () => api().openPage('/surfaces/fees/'));
    expect(opened).toEqual([]);
    await act(async () => release());
    await act(async () => api().openPage('/surfaces/fees/'));
    expect(opened).toEqual(['/surfaces/fees/']);
  });

  it('asks before leaving a dirty sheet and opens after discard', async () => {
    await mount('desktop');
    await act(async () => api().openSheet({ name: 'send' }, { page: 'to' }));
    const sheetId = api().location.sheets[0][0].id;
    await act(async () => api().setDirtyFor(sheetId, true));
    await act(async () => api().openPage('/surfaces/launchpad/'));
    expect(api().location.overlay).toBe('discard');
    expect(opened).toEqual([]);
    await act(async () => api().resolveDiscard(true));
    expect(opened).toEqual(['/surfaces/launchpad/']);
  });

  it('keeps the page when the discard prompt is declined', async () => {
    await mount('desktop');
    await act(async () => api().openSheet({ name: 'send' }, { page: 'to' }));
    const sheetId = api().location.sheets[0][0].id;
    await act(async () => api().setDirtyFor(sheetId, true));
    await act(async () => api().openPage('/surfaces/launchpad/'));
    await act(async () => api().resolveDiscard(false));
    expect(opened).toEqual([]);
  });
});

/** A step that may go through the history: waits for its popstate (or a short while when there is none). */
async function historyStep(fn: () => void) {
  await act(async () => {
    const settled = new Promise<void>((resolve) => {
      window.addEventListener('popstate', () => resolve(), { once: true });
      setTimeout(resolve, 50);
    });
    fn();
    await settled;
  });
}
const escape = (target: EventTarget = document.body) =>
  historyStep(() =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
  );
/** Waits (up to 1 s) for the location to show `count` sheets: the close goes through the history. */
async function sheetsSettle(count: number) {
  for (let i = 0; i < 20 && api().location.sheets.length !== count; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }
  expect(api().location.sheets).toHaveLength(count);
}

describe('desktop Escape', () => {
  // A history step of an earlier case may still be under way: let it land before mounting.
  beforeEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    window.history.replaceState(null, '', '/wallet/');
  });

  it('closes the top sheet', { timeout: 5000 }, async () => {
    await mount('desktop');
    await act(async () => api().openSheet({ name: 'receive' }));
    await sheetsSettle(1);
    await escape();
    await sheetsSettle(0);
    // Nothing left: a tab page is never closed.
    await escape();
    expect(api().location.sheets).toHaveLength(0);
  });

  it(
    'asks through the discard prompt for a dirty sheet and never passes the prompt',
    { timeout: 5000 },
    async () => {
      await mount('desktop');
      await act(async () => api().openSheet({ name: 'send' }));
      await act(async () => api().setDirtyFor(api().location.sheets[0][0].id, true));
      await escape();
      expect(api().location.overlay).toBe(DISCARD_OVERLAY);
      expect(api().location.sheets).toHaveLength(1);
      await escape();
      expect(api().location.overlay).toBe(DISCARD_OVERLAY);
      expect(api().location.sheets).toHaveLength(1);
    }
  );

  it(
    'leaves Escape to a dialog, a modal layer or the window layer, and to a held flow',
    { timeout: 5000 },
    async () => {
      await mount('desktop');
      await act(async () => api().openSheet({ name: 'receive' }));
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      const field = document.createElement('input');
      dialog.appendChild(field);
      document.body.appendChild(dialog);
      await escape(field);
      expect(api().location.sheets).toHaveLength(1);
      dialog.setAttribute('aria-modal', 'true');
      await escape();
      expect(api().location.sheets).toHaveLength(1);
      dialog.remove();
      const layer = document.createElement('div');
      layer.setAttribute('data-window-layer', '');
      document.body.appendChild(layer);
      await escape();
      expect(api().location.sheets).toHaveLength(1);
      layer.remove();
      let release = () => undefined as void;
      await act(async () => {
        release = api().hold('send');
      });
      await escape();
      expect(api().location.sheets).toHaveLength(1);
      await act(async () => release());
      await escape();
      await sheetsSettle(0);
    }
  );

  it('is not the phone handler', { timeout: 5000 }, async () => {
    await mount('phone');
    await act(async () => api().openSheet({ name: 'receive' }));
    await escape();
    expect(api().location.sheets).toHaveLength(1);
  });
});

async function heldFlowsKeepTheirHistoryAndNavigationOnBothInterfaces() {
  for (const iface of ['phone', 'desktop'] as const) {
    await mount(iface);
    await act(async () => api().openSheet({ name: 'send' }));
    await act(async () => api().pushSheetPage('to'));
    const before = api().location;
    const beforeUrl = url();
    let release: () => void = () => undefined;
    await act(async () => {
      release = api().hold('send');
      api().pop();
      api().closeSheet();
      api().switchTab('swap');
      api().popToRoot();
      api().retap('portfolio');
      api().navigate({ name: 'transactions' });
    });
    expect(api().location).toEqual(before);
    expect(url()).toBe(beforeUrl);
    await escape();
    expect(api().location).toEqual(before);
    await historyStep(() => window.history.back());
    expect(api().location).toEqual(before);
    expect(url()).toBe(beforeUrl);
    const { stack, ...stored } = before;
    expect(window.history.state.paxportLocation).toEqual(stored);
    expect(stack).toEqual(stored.stacks[stored.tab].map((frame) => frame.route));
    await act(async () => release());
    await historyStep(() => api().pop());
    expect(api().location.sheets[0]).toHaveLength(1);
    await act(async () => root?.unmount());
    root = null;
    window.history.replaceState(null, '', '/wallet/');
  }
}

async function swapHoldsAlsoKeepPushedFramesAndRetaps() {
  await mount('phone');
  await act(async () => api().switchTab('swap'));
  await act(async () => api().push({ name: 'pns' }));
  const before = api().location;
  await act(async () => {
    api().hold('swap');
    api().switchTab('portfolio');
    api().retap('swap');
    api().popToRoot();
    api().pop();
  });
  expect(api().location).toEqual(before);
  await historyStep(() => window.history.back());
  expect(api().location).toEqual(before);
}

async function desktopEscapeWalksTheSendStepsBeforeDiscarding() {
  await mount('desktop');
  await act(async () => api().openSheet({ name: 'send' }));
  await act(async () => api().setDirtyFor(api().location.sheets[0][0].id, true));
  await act(async () => api().pushSheetPage('to'));
  await act(async () => api().pushSheetPage('to/amount'));
  await escape();
  expect(api().location.sheets[0].at(-1)?.route).toEqual({ name: 'send', page: 'to' });
  expect(api().location.overlay).toBeNull();
  await escape();
  expect(api().location.sheets[0].at(-1)?.route).toEqual({ name: 'send' });
  await escape();
  expect(api().location.overlay).toBe(DISCARD_OVERLAY);
  expect(api().location.sheets).toHaveLength(1);
}

it(
  heldFlowsKeepTheirHistoryAndNavigationOnBothInterfaces.name,
  heldFlowsKeepTheirHistoryAndNavigationOnBothInterfaces
);
it(swapHoldsAlsoKeepPushedFramesAndRetaps.name, swapHoldsAlsoKeepPushedFramesAndRetaps);
it(
  desktopEscapeWalksTheSendStepsBeforeDiscarding.name,
  desktopEscapeWalksTheSendStepsBeforeDiscarding
);

async function recipientNavigationKeepsTheHeldSheetAndResumesAfterRelease() {
  await mount('phone');
  await act(async () =>
    api().openSheet({ name: 'send', to: '0x2222222222222222222222222222222222222222' })
  );
  const before = api().location;
  let release: () => void = () => undefined;
  await act(async () => {
    release = api().hold('send');
  });
  const parsed = parseRouteUrl(serializeRoute({ name: 'pns' }));
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error('The names route must parse');
  await act(async () => api().navigate(parsed.value));
  expect(api().location).toEqual(before);
  expect(url()).toBe('/wallet/?screen=send&to=0x2222222222222222222222222222222222222222');
  await act(async () => release());
  await act(async () => api().navigate(parsed.value));
  expect(api().location.sheets).toEqual([]);
  expect(api().location.stack.at(-1)).toEqual({ name: 'pns' });
}
it(
  recipientNavigationKeepsTheHeldSheetAndResumesAfterRelease.name,
  recipientNavigationKeepsTheHeldSheetAndResumesAfterRelease
);
