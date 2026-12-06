// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, createElement, StrictMode, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseShellUrl, serializeRoute, type ShellRoute } from './index';
import { parseProtocolUri, parseProtocolUrl } from './protocol';
import { buildManifest } from '@/pwa/manifest';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { importLegacyAccounts } from '@/wallet/legacy-wallet';
import { coldLocation, ShellProvider } from '@/widgets/shell/ShellProvider';
import { ShellSessionHosts } from '@/widgets/shell/ShellSessionHosts';
import { useShellCore } from '@/widgets/shell/useShell';
import type { ShellCore } from '@/widgets/shell/context';
import { OPEN_CONFIG, rewriteProtocolLocation, topRoute } from '@/widgets/shell/navigator';
import { resetShellHosts } from '@/widgets/shell/registerShellRoute';
import { holdSetup } from '@/widgets/walletSetup/hold';

const ADDRESS = `0x${'Ab'.repeat(20)}`;
const HASH = `0x${'Cd'.repeat(32)}`;
const LINKS: readonly { uri: string; route: ShellRoute }[] = [
  {
    uri: `web+paxeer:?screen=send&token=pax&to=${ADDRESS}&amount=1.25&chain=125`,
    route: { name: 'send', token: 'pax', to: ADDRESS.toLowerCase(), amount: '1.25', chain: '125' },
  },
  { uri: 'web+paxeer:?screen=receive', route: { name: 'receive' } },
  {
    uri: `web+paxeer:?screen=token-detail&token=${ADDRESS}&symbol=TEST`,
    route: { name: 'token-detail', token: ADDRESS.toLowerCase(), symbol: 'TEST' },
  },
  {
    uri: `web+paxeer:?screen=tx-detail&hash=${HASH}`,
    route: { name: 'tx-detail', hash: HASH.toLowerCase() },
  },
];

function handlerUrl(uri: string): string {
  const handler = buildManifest().protocol_handlers.find(
    (entry) => entry.protocol === 'web+paxeer'
  );
  if (!handler) throw new Error('Wallet protocol handler is missing');
  return handler.url.replace('%s', encodeURIComponent(uri));
}

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/wallet/');
});

describe('wallet protocol links', () => {
  it.each(LINKS)('maps $uri into the route model', ({ uri, route }) => {
    expect(parseProtocolUri(uri)).toEqual({ ok: true, value: route });
    expect(parseProtocolUrl(handlerUrl(uri))).toEqual({ ok: true, value: route });
    expect(parseShellUrl(serializeRoute(route))).toEqual({
      ok: true,
      value: { route, replace: false },
    });
  });

  it.each(['web+paxeer:', 'WEB+PAXEER:', 'web+paxeer:/wallet/', 'web+paxeer:///wallet/'])(
    'accepts the wallet query after %s',
    (prefix) => {
      expect(parseProtocolUri(`${prefix}?screen=receive`)).toEqual({
        ok: true,
        value: { name: 'receive' },
      });
    }
  );

  it('uses the existing page and legacy route model', () => {
    expect(parseProtocolUri('web+paxeer:?screen=send&page=to/amount')).toEqual({
      ok: true,
      value: { name: 'send', page: 'to/amount' },
    });
    expect(parseProtocolUri('web+paxeer:?screen=contacts')).toEqual({
      ok: true,
      value: { name: 'settings', page: 'contacts' },
    });
    expect(parseProtocolUri('web+paxeer:?screen=swap&token=pax')).toEqual({
      ok: true,
      value: { name: 'swap', token: 'pax' },
    });
  });

  it.each([
    undefined,
    null,
    {},
    '',
    'web+paxeer:',
    'web+paxeer:?',
    'https://elsewhere.invalid/wallet/?screen=send',
    '/wallet/?screen=receive',
    'javascript:alert(1)',
    'paxeer:?screen=receive',
    'web+paxeer://elsewhere.invalid/wallet/?screen=receive',
    'web+paxeer://user:password@wallet/?screen=receive',
    'web+paxeer:/other/?screen=receive',
    'web+paxeer:///other/../wallet/?screen=receive',
    'web+paxeer:///wallet/%2e%2e/wallet/?screen=receive',
    'web+paxeer:\\wallet\\?screen=receive',
    ' web+paxeer:?screen=receive',
    'web+paxeer:?screen=rece\nive',
    'web+paxeer:?screen=unknown',
    'web+paxeer:?screen=receive#send',
    'web+paxeer:?screen=receive#',
    'web+paxeer:?screen=send&screen=receive',
    'web+paxeer:?screen=send&%73creen=receive',
    'web+paxeer:?screen=send&to=bad',
    `web+paxeer:?screen=send&to=${ADDRESS}&to=${ADDRESS}`,
    'web+paxeer:?screen=send&token=unknown',
    'web+paxeer:?screen=send&amount=-1',
    'web+paxeer:?screen=send&amount=1e3',
    'web+paxeer:?screen=send&amount=',
    'web+paxeer:?screen=send&chain=0',
    'web+paxeer:?screen=send&chain=1.25',
    'web+paxeer:?screen=send&chain=12345678901234567',
    'web+paxeer:?screen=send&to=%',
    'web+paxeer:?screen=send&to=%FF',
    'web+paxeer:?screen=send&to=%250x1234',
    'web+paxeer:?screen=send&page=Bad',
    'web+paxeer:?screen=receive&to=bad',
    'web+paxeer:?screen=token-detail',
    'web+paxeer:?screen=token-detail&token=0x1234',
    `web+paxeer:?screen=token-detail&token=${ADDRESS}&symbol=%3Cscript%3E`,
    'web+paxeer:?screen=tx-detail',
    'web+paxeer:?screen=tx-detail&hash=0x1234',
    'web+paxeer:?screen=receive&unknown=value',
    'web+paxeer:?screen=receive&__proto__=value',
    'web+paxeer:?screen=receive&name=send',
    'web+paxeer:?screen=send&value=pax',
    `web+paxeer:?screen=receive&${'a'.repeat(2048)}`,
  ])('refuses malformed or foreign input %s', (uri) => {
    expect(parseProtocolUri(uri)).toMatchObject({ ok: false });
    if (typeof uri === 'string') {
      expect(parseProtocolUrl(handlerUrl(uri))).toMatchObject({ ok: false });
    }
  });

  it('distinguishes an ordinary URL from an invalid protocol delivery', () => {
    expect(parseProtocolUrl('/wallet/?screen=send')).toBeNull();
    for (const url of [
      '/wallet/?uri=',
      '/wallet/?uri=%',
      '/wallet/?uri=%FF',
      `${handlerUrl(LINKS[0].uri)}&uri=${encodeURIComponent(LINKS[1].uri)}`,
      `${handlerUrl(LINKS[0].uri)}&screen=receive`,
      `${handlerUrl(LINKS[0].uri)}#send`,
      handlerUrl(LINKS[0].uri).replace('/wallet/', '/other/'),
      handlerUrl(encodeURIComponent(LINKS[0].uri)),
    ]) {
      expect(parseProtocolUrl(url), url).toMatchObject({ ok: false });
    }
  });
});

describe('protocol delivery while the wallet settles', () => {
  it.each([1, 2, 3, 4, 5])(
    'opens Receive once after legacy import and readiness (run %i)',
    async () => {
      const bytes = structuredClone(new Uint8Array());
      vi.stubGlobal('Uint8Array', bytes.constructor);
      vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
      vi.stubGlobal('crypto', webcrypto);
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      localStorage.clear();
      sessionStorage.clear();
      resetShellHosts();
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      const releaseSetup = holdSetup('first-run');
      let wallet!: WalletContextValue;
      let shell!: ShellCore;

      function Observe() {
        const walletValue = useWallet();
        const shellValue = useShellCore();
        useLayoutEffect(() => {
          wallet = walletValue;
          shell = shellValue;
        });
        return createElement('output', null, topRoute(shellValue.location).name);
      }

      try {
        window.history.replaceState(null, '', handlerUrl('web+paxeer:?screen=receive'));
        expect(rewriteProtocolLocation(window)).toBe(true);
        await act(async () => {
          root.render(
            createElement(
              StrictMode,
              null,
              createElement(WalletProvider, {
                config: null,
                identity: null,
                local: { store: createMemoryStore() },
                children: createElement(ShellProvider, {
                  config: OPEN_CONFIG,
                  interface: 'desktop',
                  children: [
                    createElement(ShellSessionHosts, { key: 'hosts' }),
                    createElement(Observe, { key: 'observe' }),
                  ],
                }),
              })
            )
          );
        });
        expect(wallet.status).toBe('signed-out');
        // The import's landing replaces the cold link before the wallet is ready.
        await act(async () => shell.replace({ name: 'portfolio' }));
        expect(container.textContent).toBe('portfolio');
        await act(async () => {
          const key = new Uint8Array(32);
          key[31] = 1;
          await importLegacyAccounts(
            { accounts: [{ kind: 'imported', bytes: key, name: 'Main' }] },
            wallet,
            '593827',
            new Map()
          );
          key.fill(0);
        });
        expect(wallet.status).toBe('ready');
        expect(wallet.activeAccount).not.toBeNull();
        expect(container.textContent).toBe('portfolio');
        const length = window.history.length;
        const replace = vi.spyOn(window.history, 'replaceState');
        await act(async () => releaseSetup());
        expect(container.textContent).toBe('receive');
        expect(window.location.search).toBe('?screen=receive');
        expect(window.history.length).toBe(length);
        const deliveries = () =>
          replace.mock.calls.filter((call) => call[2] === '/wallet/?screen=receive');
        expect(deliveries()).toHaveLength(1);

        await act(async () => shell.replace({ name: 'portfolio' }));
        await act(async () => wallet.lockLocal());
        await act(async () => wallet.unlockLocalPin('593827'));
        expect(wallet.status).toBe('ready');
        expect(container.textContent).toBe('portfolio');
        expect(window.location.search).toBe('');
        expect(deliveries()).toHaveLength(1);
      } finally {
        await act(async () => {
          root.unmount();
          releaseSetup();
        });
        container.remove();
        resetShellHosts();
        vi.unstubAllGlobals();
      }
    }
  );
});

describe('protocol cold start', () => {
  it.each(LINKS)(
    'rewrites $uri before the shell reads its cold location',
    async ({ uri, route }) => {
      window.history.replaceState({ paxportSession: 'previous' }, '', handlerUrl(uri));
      const length = window.history.length;
      vi.resetModules();
      const nav = await import('@/widgets/shell/navigator');
      expect(`${window.location.pathname}${window.location.search}`).toBe(serializeRoute(route));
      expect(window.history.length).toBe(length);
      expect(window.history.state).toBeNull();
      const cold = coldLocation(window.location.href, nav.OPEN_CONFIG);
      expect(nav.topRoute(cold.location)).toEqual(route);
      expect(cold.rewrite).toBe(false);
      expect(nav.toUrl(cold.location)).toBe(serializeRoute(route));
      expect(nav.pop(cold.location).tab).toBe(
        route.name === 'tx-detail' ? 'transactions' : 'portfolio'
      );
      expect(nav.rewriteProtocolLocation(window)).toBe(false);
    }
  );

  it.each([
    handlerUrl('https://elsewhere.invalid/wallet/?screen=send'),
    handlerUrl('web+paxeer:?screen=send&to=bad'),
    `${handlerUrl(LINKS[0].uri)}&screen=send`,
    `${handlerUrl(LINKS[0].uri)}&uri=bad`,
  ])('replaces an invalid delivery with portfolio: %s', async (url) => {
    window.history.replaceState(null, '', url);
    vi.resetModules();
    const nav = await import('@/widgets/shell/navigator');
    expect(`${window.location.pathname}${window.location.search}`).toBe('/wallet/');
    expect(coldLocation(window.location.href, nav.OPEN_CONFIG).location).toEqual(
      nav.initialLocation()
    );
  });

  it('leaves ordinary cold links and saved history intact', async () => {
    const url = '/wallet/?screen=receive';
    const state = { paxportSession: 'current' };
    window.history.replaceState(state, '', url);
    const replace = vi.spyOn(window.history, 'replaceState');
    vi.resetModules();
    const nav = await import('@/widgets/shell/navigator');
    expect(nav.rewriteProtocolLocation(window)).toBe(false);
    expect(replace).not.toHaveBeenCalled();
    expect(window.history.state).toEqual(state);
    expect(`${window.location.pathname}${window.location.search}`).toBe(url);
  });
});
