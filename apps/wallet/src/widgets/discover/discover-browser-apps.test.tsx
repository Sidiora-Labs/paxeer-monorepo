// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { explorerUrl } from '@/lib/security/navigation';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useShell } from '@/widgets/shell/useShell';
import type { ShellApi } from '@/widgets/shell/context';
import { topRoute } from '@/widgets/shell/navigator';
import { takeBrowserAddress } from '@/widgets/browser/BrowserChrome';
import '@/widgets/browser/shell-route';
import { browserConfigured, useOpenInBrowser } from '@/widgets/browser/openInBrowser';
import { appLeavesWallet, DISCOVER_APPS, FEATURED_APPS } from './discoverApps';
import { FeaturedCard, useOpenApp } from './DiscoverParts';
import { useOpenDiscoverRow } from './DiscoverWidget';
import { AppCard, AppRow, TokenRankingRow } from './RankedTokenList';
import type { DiscoverViewRow } from './discoverTokens';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const token = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const ranked: DiscoverViewRow = {
  key: 'pool',
  source: 'ranking',
  tokenAddress: token,
  poolAddress: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  name: 'Amber',
  symbol: 'AMB',
  logoUrl: null,
  price: 2,
  priceChange24h: 1,
  rank: 1,
  position: 1,
  marketCap: 20,
  volume24h: 10,
};
const explorer: DiscoverViewRow = {
  ...ranked,
  key: 'explorer',
  source: 'explorer',
  poolAddress: null,
};
let root: Root;
let container: HTMLDivElement;
let shell: ShellApi;
let openInBrowser: (url: string) => boolean;

function Catalog({ phone }: { phone: boolean }) {
  const current = useShell();
  const open = useOpenApp();
  const openRow = useOpenDiscoverRow();
  const browser = useOpenInBrowser();
  useLayoutEffect(() => {
    shell = current;
    openInBrowser = browser;
  });
  const Tile = phone ? AppRow : AppCard;
  return (
    <>
      <ul data-catalog="">
        {DISCOVER_APPS.map((app) => (
          <Tile key={app.id} app={app} onOpen={open} />
        ))}
      </ul>
      <div data-featured="">
        {DISCOVER_APPS.filter((app) => ['sidiora', 'explorer'].includes(app.id)).map(
          (app, index) => (
            <FeaturedCard key={app.id} app={app} index={index} count={2} onOpen={open} />
          )
        )}
      </div>
      <ul>
        <TokenRankingRow row={ranked} onOpen={openRow} />
        <TokenRankingRow row={explorer} onOpen={openRow} />
      </ul>
    </>
  );
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_PAXEER_BROWSER_API', 'https://browse.paxportwallet.com');
  localStorage.clear();
  takeBrowserAddress();
  window.history.replaceState(null, '', '/wallet/?screen=discover');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  takeBrowserAddress();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  window.history.replaceState(null, '', '/wallet/');
});

async function render(iface: 'phone' | 'desktop') {
  await act(async () =>
    root.render(
      <LocaleProvider>
        <ShellProvider interface={iface}>
          <Catalog phone={iface === 'phone'} />
        </ShellProvider>
      </LocaleProvider>
    )
  );
}

function button(selector: string): HTMLButtonElement {
  const target = container.querySelector<HTMLButtonElement>(selector);
  if (!target) throw new Error(`Missing control: ${selector}`);
  return target;
}

async function backToDiscover() {
  await act(async () => {
    const popped = new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true })
    );
    shell.pop();
    await popped;
  });
  expect(topRoute(shell.location)).toEqual({ name: 'discover' });
}

test.each(['phone', 'desktop'] as const)(
  '%s catalog tiles and featured cards open Browser inside the wallet',
  async (iface) => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    const pushed = vi.spyOn(window.history, 'pushState');
    await render(iface);
    for (const section of ['data-catalog', 'data-featured']) {
      for (const [id, address] of [
        ['sidiora', 'https://app.hyperpax.xyz/'],
        ['explorer', explorerUrl('')!],
      ]) {
        const tile = button(`[${section}] [data-discover-app="${id}"]`);
        expect(tile.querySelector('.lucide-chevron-right')).not.toBeNull();
        expect(tile.querySelector('.lucide-external-link')).toBeNull();
        pushed.mockClear();
        await act(async () => tile.click());
        expect(topRoute(shell.location)).toEqual({ name: 'browser' });
        expect(window.location.search).toContain('screen=browser');
        expect(pushed).toHaveBeenCalledOnce();
        expect(pushed.mock.calls[0][2]).toContain('screen=browser');
        expect(takeBrowserAddress()).toBe(address);
        expect(opened).not.toHaveBeenCalled();
        expect(container.querySelector('iframe, frame, object, embed')).toBeNull();
        await backToDiscover();
      }
    }
    for (const id of ['kindlelaunch', 'colosseum']) {
      expect(container.querySelector(`[data-discover-app="${id}"]`)).toBeNull();
      expect([...DISCOVER_APPS, ...FEATURED_APPS].some((app) => app.id === id)).toBe(false);
    }
  }
);

test.each(['phone', 'desktop'] as const)(
  '%s ranked pool rows carry the token to Swap with or without Browser',
  async (iface) => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    await render(iface);
    for (const configured of [true, false]) {
      vi.stubEnv(
        'NEXT_PUBLIC_PAXEER_BROWSER_API',
        configured ? 'https://browse.paxportwallet.com' : ''
      );
      await act(async () => button('[data-source="ranking"]').click());
      expect(topRoute(shell.location)).toEqual({ name: 'swap', token });
      expect(takeBrowserAddress()).toBeNull();
      expect(opened).not.toHaveBeenCalled();
      await act(async () => shell.navigate({ name: 'discover' }));
      await act(async () => shell.openTrade(token));
      expect(topRoute(shell.location)).toEqual({ name: 'swap', token });
      await act(async () => shell.navigate({ name: 'discover' }));
    }
  }
);

test.each(['phone', 'desktop'] as const)(
  '%s explorer-only rows hand the token page to Browser and retain the external fallback',
  async (iface) => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    await render(iface);
    await act(async () => button('[data-source="explorer"]').click());
    expect(topRoute(shell.location)).toEqual({ name: 'browser' });
    expect(takeBrowserAddress()).toBe(explorerUrl(`/token/${token}`));
    expect(opened).not.toHaveBeenCalled();
    await backToDiscover();
    vi.stubEnv('NEXT_PUBLIC_PAXEER_BROWSER_API', '');
    await act(async () => button('[data-source="explorer"]').click());
    expect(topRoute(shell.location)).toEqual({ name: 'discover' });
    expect(opened).toHaveBeenCalledExactlyOnceWith(
      explorerUrl(`/token/${token}`),
      '_blank',
      'noopener,noreferrer'
    );
  }
);

test.each(['', 'not-an-origin', 'https://browse.paxportwallet.com/path'])(
  'invalid or absent browser configuration keeps catalog navigation external: %s',
  async (origin) => {
    vi.stubEnv('NEXT_PUBLIC_PAXEER_BROWSER_API', origin);
    expect(browserConfigured()).toBe(false);
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    await render('phone');
    for (const id of ['sidiora', 'explorer']) {
      const tile = button(`[data-catalog] [data-discover-app="${id}"]`);
      expect(tile.querySelector('.lucide-external-link')).not.toBeNull();
      await act(async () => tile.click());
    }
    expect(opened).toHaveBeenCalledTimes(2);
    expect(topRoute(shell.location)).toEqual({ name: 'discover' });
    expect(takeBrowserAddress()).toBeNull();
  }
);

test('browser handoff rejects invalid addresses and leaves internal app glyphs unchanged', async () => {
  await render('phone');
  for (const address of [
    'http://example.com',
    'javascript:alert(1)',
    'https://user:pass@example.com',
    'not a website',
  ]) {
    expect(openInBrowser(address)).toBe(false);
    expect(takeBrowserAddress()).toBeNull();
    expect(topRoute(shell.location)).toEqual({ name: 'discover' });
  }
  for (const app of DISCOVER_APPS) {
    expect(appLeavesWallet(app, true)).toBe(false);
    expect(appLeavesWallet(app, false)).toBe(
      app.target.kind === 'external' || app.target.kind === 'explorer'
    );
  }
});
