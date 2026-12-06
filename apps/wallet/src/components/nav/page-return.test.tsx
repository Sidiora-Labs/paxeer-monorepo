// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { OPEN_CONFIG } from '@/widgets/shell/navigator';
import { useShellCore } from '@/widgets/shell/useShell';
import type { ShellCore } from '@/widgets/shell/context';
import { fallbackBackTarget, standaloneBack } from './ShellHeader';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = 'paxport:v1:page-return';
const PAGE = '/surfaces/bridge/';
const FALLBACK = '/wallet/?screen=discover';
let root: Root | null;
let container: HTMLDivElement;
let shell: ShellCore;

function Probe() {
  const core = useShellCore();
  useLayoutEffect(() => {
    shell = core;
  });
  return null;
}

beforeEach(() => {
  window.history.replaceState(null, '', '/wallet/');
  window.sessionStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = null;
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  container.remove();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/wallet/');
});

async function mount(routerPush: (path: string) => void) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <ShellProvider config={OPEN_CONFIG} interface="phone" routerPush={routerPush}>
        <Probe />
      </ShellProvider>
    );
  });
}

function navigation(length: number, pathname = '/wallet/surfaces/bridge/', state: unknown = null) {
  const back = vi.fn();
  const replace = vi.fn();
  vi.stubGlobal('window', {
    sessionStorage: window.sessionStorage,
    history: { length, state, back },
    location: { pathname, origin: window.location.origin, replace },
  });
  return { back, replace };
}

it.each([1, 2])(
  'returns using the record written by openPage with history length %s',
  async (length) => {
    const routerPush = vi.fn(() => {
      expect(window.sessionStorage.getItem(KEY)).not.toBeNull();
    });
    await mount(routerPush);
    await act(async () => shell.switchTab('discover'));
    await act(async () => shell.openSheet({ name: 'receive' }));
    const shellUrl = window.location.pathname + window.location.search;
    expect(shellUrl).toContain('screen=');
    await act(async () => shell.openPage(PAGE));
    expect(routerPush).toHaveBeenCalledWith(PAGE);
    expect(JSON.parse(window.sessionStorage.getItem(KEY)!)).toEqual({ path: PAGE, shellUrl });
    await act(async () => root?.unmount());
    root = null;

    const { back, replace } = navigation(length);
    standaloneBack(FALLBACK);
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
    if (length === 2) {
      expect(back).toHaveBeenCalledOnce();
      expect(replace).not.toHaveBeenCalled();
    } else {
      expect(back).not.toHaveBeenCalled();
      expect(replace).toHaveBeenCalledWith(shellUrl);
    }
  }
);

it('returns through real history to the shell URL with its sheet', async () => {
  await mount((path) => window.history.pushState(null, '', path));
  await act(async () => shell.openSheet({ name: 'receive' }));
  const shellUrl = window.location.pathname + window.location.search;
  await act(async () => shell.openPage(PAGE));
  await act(async () => root?.unmount());
  root = null;
  expect(window.history.state).toBeNull();
  const returned = new Promise<void>((resolve) => {
    window.addEventListener('popstate', () => resolve(), { once: true });
  });
  standaloneBack(fallbackBackTarget(window.location.pathname));
  await returned;
  expect(window.location.pathname + window.location.search).toBe(shellUrl);
  expect(window.sessionStorage.getItem(KEY)).toBeNull();
});

it.each([
  null,
  JSON.stringify({ path: '/surfaces/exchange/', shellUrl: '/wallet/' }),
  '{',
  JSON.stringify({ path: PAGE, shellUrl: 'https://other.example/' }),
])('keeps the fallback for an absent, unrelated or invalid record: %s', (record) => {
  if (record !== null) window.sessionStorage.setItem(KEY, record);
  const { back, replace } = navigation(2);
  standaloneBack(FALLBACK);
  expect(back).not.toHaveBeenCalled();
  expect(replace).toHaveBeenCalledWith(FALLBACK);
  expect(window.sessionStorage.getItem(KEY)).toBe(record);
});

it.each(['getItem', 'removeItem'] as const)(
  'keeps the fallback when storage %s throws',
  (method) => {
    window.sessionStorage.setItem(KEY, JSON.stringify({ path: PAGE, shellUrl: '/wallet/' }));
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new Error('Storage unavailable');
    });
    const { back, replace } = navigation(2);
    standaloneBack(FALLBACK);
    expect(back).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith(FALLBACK);
  }
);

it('still opens a page when storing its return URL throws', async () => {
  const routerPush = vi.fn();
  await mount(routerPush);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('Storage unavailable');
  });
  await act(async () => shell.openPage(PAGE));
  expect(routerPush).toHaveBeenCalledWith(PAGE);
});

it.each(['referrer', 'session'] as const)(
  'keeps the existing %s history behavior without a record',
  (source) => {
    if (source === 'referrer')
      vi.spyOn(document, 'referrer', 'get').mockReturnValue(window.location.origin);
    const { back, replace } = navigation(
      2,
      PAGE,
      source === 'session' ? { paxportSession: 'session' } : null
    );
    standaloneBack(FALLBACK);
    expect(back).toHaveBeenCalledOnce();
    expect(replace).not.toHaveBeenCalled();
  }
);
