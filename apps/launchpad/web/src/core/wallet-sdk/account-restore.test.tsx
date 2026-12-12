// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://launchpad.test/"}
import { EventEmitter } from 'node:events';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cookieStorage, createConfig, createStorage, http, WagmiProvider } from 'wagmi';
import { injected } from 'wagmi/connectors';
import { paxeer } from '@/core/wagmi-config';
import { accountSession, clearAccountSession, watchlistPage, signOutAccount, refreshAccountSession } from '@/widgets/profile/account-transport';
import { useAccountSession } from '@/widgets/profile/use-account-session';
import { WalletRuntimeProvider } from './runtime';
import { paxeerEmbeddedConnector, type PaxeerWallet } from './embedded_sdk/embedded';
import WalletButton from '@/shell/wallet-button';

vi.mock('@/core/market/use-profile', () => ({ useProfile: () => ({}) }));
vi.mock('@/widgets/trade/home-chain', () => ({ homeBalanceReader: () => ({ readBalance: async () => 0n }) }));
vi.mock('./embedded_sdk/embedded', async importOriginal => ({
  ...await importOriginal<typeof import('./embedded_sdk/embedded')>(),
  usePaxeerOptional: () => ({ publicWallet: { address: wallet } }),
}));

const wallet = '0x1111111111111111111111111111111111111111';
const other = '0x2222222222222222222222222222222222222222';
const csrf = 'a'.repeat(64);
const sign = vi.fn();
const calls: string[] = [];
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
let root: Root;
const provider = Object.assign(new EventEmitter(), {
  async request({ method }: { method: string }) {
    if (method === 'eth_accounts') return [wallet];
    if (method === 'eth_chainId') return '0x7d';
    if (method === 'personal_sign') return sign();
    throw new Error(method);
  },
});

function Reader() {
  return <output>{useAccountSession().session?.session.wallet}</output>;
}

function reply(address = wallet) {
  return Response.json({ data: { accessToken: 'fresh', session: {
    sessionId: 'restored', wallet: address, revokedAt: null, deviceLabel: 'Web browser', scopes: ['account'],
    accessExpiresAt: new Date(Date.now() + 900000).toISOString(),
    refreshExpiresAt: new Date(Date.now() + 86400000).toISOString(),
  } } });
}

async function mount(embedded: boolean, refresh: (init: RequestInit) => Response | Promise<Response> = () => reply(), injectedAtMount = true) {
  vi.stubGlobal('ethereum', injectedAtMount ? provider : undefined);
  const sdk = {
    onAuthStateChange: () => () => {},
    getSession: async () => ({ user: { id: 'user' }, access_token: 'fixture' }),
    getWallet: async () => ({ wallet: { address: wallet, chain_id: 125 }, chain: { id: 125 } }),
    signMessage: sign,
  } as unknown as PaxeerWallet;
  const config = createConfig({
    ssr: true, chains: [paxeer], transports: { 125: http('http://127.0.0.1:1') },
    storage: createStorage({ storage: cookieStorage }), multiInjectedProviderDiscovery: false,
    connectors: [embedded ? paxeerEmbeddedConnector({ wallet: sdk, chainId: 125, rpcUrl: 'http://127.0.0.1:1' }) : injected()],
  });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (path === '/v2/auth/sessions:refresh') {
      expect(init).toMatchObject({ method: 'POST', body: '{}', credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
      expect(new Headers(init.headers).get('X-CSRF-Token')).toBe(csrf);
      return refresh(init);
    }
    if (path === '/v1/me/watchlist' && new Headers(init.headers).get('Authorization') === 'Bearer fresh')
      return Response.json({ data: { items: [] } });
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    return new Response(null, { status: 404 });
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(
    <StrictMode><WagmiProvider config={config}><QueryClientProvider client={client}>
      <WalletRuntimeProvider><Reader /><WalletButton /><Reader /></WalletRuntimeProvider>
    </QueryClientProvider></WagmiProvider></StrictMode>,
  ));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 70)); });
}

beforeAll(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); });
afterEach(async () => {
  await act(async () => root.unmount());
  clearAccountSession(false);
  client.clear();
  document.body.replaceChildren();
  for (const item of document.cookie.split(';')) document.cookie = item.split('=')[0]!.trim() + '=; Max-Age=0; Path=/; Secure';
  provider.removeAllListeners();
  calls.length = 0;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function cookies() {
  document.cookie = '__Host-kindle_csrf=' + csrf + '; Secure; Path=/';
  document.cookie = 'wagmi.injected.connected=true; Secure; Path=/';
}

describe.each(['injected', 'embedded'])('%s wallet', kind => {
  const embedded = kind === 'embedded';
  it.each(['reload', 'address navigation', 'second tab', 'next day'])('restores after %s', async scenario => {
    cookies();
    history.replaceState(null, '', scenario === 'address navigation' ? '/terminal' : '/watchlist');
    // The access cookie is HttpOnly in every scenario. A cold launch also
    // lacks wagmi's browser-session cookies.
    if (scenario !== 'next day') document.cookie = 'wagmi.recentConnectorId="' +
      (embedded ? 'paxeer-embedded' : 'injected') + '"; Secure; Path=/';
    await mount(embedded);
    expect(calls.filter(path => path === '/v2/auth/sessions:refresh')).toHaveLength(1);
    expect(document.querySelector('[data-account-avatar]')).toBeTruthy();
    if (scenario === 'second tab') {
      // The new document already has its own live scope, even when the other
      // document closes. A normal pagehide must not broadcast revocation.
      const post = vi.spyOn(BroadcastChannel.prototype, 'postMessage');
      await act(async () => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); });
      expect(post).not.toHaveBeenCalled();
      post.mockRestore();
      expect(document.cookie).toContain('kindle_csrf');
      expect(accountSession()).toBeNull();
      await act(async () => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
      expect(calls.filter(path => path === '/v2/auth/sessions:refresh')).toHaveLength(2);
    }
    expect(document.querySelector('output')?.textContent).toBe(wallet);
    await expect(watchlistPage()).resolves.toMatchObject({ data: { items: [] } });
    expect(calls).not.toContain('/v2/auth/challenges');
    expect(sign).not.toHaveBeenCalled();
    expect(document.cookie + JSON.stringify(localStorage) + JSON.stringify(sessionStorage)).not.toContain('fresh');
  });

  it('holds the account space during refresh and stays signed out after refusal', async () => {
    cookies();
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    await mount(embedded, () => pending);
    expect(document.querySelector('[aria-label="Restoring account"]')).toBeTruthy();
    expect(document.body.textContent).not.toContain('Sign in');
    await act(async () => finish(new Response(null, { status: 401 })));
    expect(document.body.textContent).toContain('Sign in');
    expect(accountSession()).toBeNull();
    expect(document.cookie).not.toContain('kindle_csrf');
    expect(calls).toEqual(['/v2/auth/sessions:refresh']);
  });

  it('never publishes another wallet or automatically signs a replacement', async () => {
    cookies();
    await mount(embedded, () => reply(other));
    expect(accountSession()).toBeNull();
    expect(document.body.textContent).toContain('Sign in');
    expect(calls).toEqual(['/v2/auth/sessions:refresh']);
    expect(document.cookie).not.toContain('kindle_csrf');
  });
});

it('sign-out cannot start a second restore', async () => {
  cookies();
  await mount(false);
  await act(async () => signOutAccount());
  expect(calls).toContain('/v2/auth/sessions/restored');
  expect(accountSession()).toBeNull();
  expect(document.body.textContent).toContain('Sign in');
  expect(document.cookie).not.toContain('kindle_csrf');
});

it('drops an installed account when the injected wallet switches', async () => {
  cookies();
  await mount(false);
  expect(accountSession()?.session.wallet).toBe(wallet);
  await act(async () => { provider.emit('accountsChanged', [other]); });
  expect(accountSession()).toBeNull();
  expect(document.body.textContent).toContain('Sign in');
  expect(document.cookie).not.toContain('kindle_csrf');
});

it('discards an in-flight refresh across an account switch', async () => {
  cookies();
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  await mount(false, () => pending);
  expect(calls).toEqual(['/v2/auth/sessions:refresh']);
  await act(async () => { provider.emit('accountsChanged', [other]); });
  await act(async () => finish(reply()));
  expect(accountSession()).toBeNull();
  expect(document.cookie).not.toContain('kindle_csrf');
  expect(document.body.textContent).toContain('Sign in');
  expect(calls).toEqual(['/v2/auth/sessions:refresh']);
});

it('does not refresh a guest with an authorized wallet', async () => {
  document.cookie = 'wagmi.injected.connected=true; Secure; Path=/';
  await mount(false);
  expect(document.body.textContent).toContain('Sign in');
  expect(calls).toHaveLength(0);
});

it('keeps the header neutral through disconnected and restores on injection', async () => {
  cookies();
  await mount(false, undefined, false);
  expect(document.querySelector('[aria-label="Restoring account"]')).toBeTruthy();
  expect(calls).toHaveLength(0);
  await act(async () => {
    vi.stubGlobal('ethereum', provider);
    window.dispatchEvent(new Event('ethereum#initialized'));
  });
  expect(accountSession()?.session.wallet).toBe(wallet);
  expect(calls).toEqual(['/v2/auth/sessions:refresh']);
  expect(sign).not.toHaveBeenCalled();
});

it('finishes a rotation across a repeated account announcement', async () => {
  cookies();
  let finish!: (value: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  let request!: RequestInit;
  await mount(false, init => { request = init; return pending; });
  await act(async () => { provider.emit('accountsChanged', [wallet]); });
  expect(request.signal?.aborted).not.toBe(true);
  expect(document.body.textContent).not.toContain('Sign in');
  await act(async () => {
    finish(reply());
    await new Promise(resolve => setTimeout(resolve, 75));
  });
  expect(accountSession()?.session.wallet).toBe(wallet);
  expect(calls).toEqual(['/v2/auth/sessions:refresh']);
  expect(sign).not.toHaveBeenCalled();
});

it('uses one origin lock for both bootstrap and scheduled token rotations', async () => {
  cookies();
  const names: string[] = [];
  const locks = { request: async (name: string, ...args: unknown[]) => {
    names.push(name);
    return (args.at(-1) as () => Promise<void>)();
  } };
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
  try {
    await mount(false);
    await act(async () => { await refreshAccountSession(); });
    expect(names).toEqual(['incipio-session-refresh', 'incipio-session-refresh']);
    expect(calls).toEqual(['/v2/auth/sessions:refresh', '/v2/auth/sessions:refresh']);
  } finally {
    Reflect.deleteProperty(navigator, 'locks');
  }
});

it('keeps an installed session through unchanged account and chain events', async () => {
  cookies();
  await mount(false);
  await act(async () => {
    provider.emit('accountsChanged', [wallet]);
    provider.emit('chainChanged', '0x7d');
  });
  expect(accountSession()?.session.wallet).toBe(wallet);
  expect(calls).toEqual(['/v2/auth/sessions:refresh']);
});
