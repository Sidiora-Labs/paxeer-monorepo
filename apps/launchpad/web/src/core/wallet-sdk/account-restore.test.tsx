// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://launchpad.test/"}
import { EventEmitter } from 'node:events';
import { act, StrictMode, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cookieStorage, createConfig, createStorage, http, WagmiProvider } from 'wagmi';
import { injected } from 'wagmi/connectors';
import { paxeer } from '@/core/wagmi-config';
import { accountRequest, accountSession, requireAccount, clearAccountSession, watchlistPage, signOutAccount, refreshAccountSession } from '@/widgets/profile/account-transport';
import { windowInterval } from '@/widgets/profile/portfolio-transport';
import { usePrivateAccountQuery } from '@/widgets/profile/use-private-account-query';
import { PrincipalCacheBarrier } from '@/ui/providers/query-provider';
import { useAccountSession } from '@/widgets/profile/use-account-session';
import { beginRecovery, recoveryScript } from './early-refresh';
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
let accounts: (() => Promise<string[]>) | undefined;
const provider = Object.assign(new EventEmitter(), {
  async request({ method }: { method: string }) {
    if (method === 'eth_accounts') return accounts ? accounts() : [wallet];
    if (method === 'eth_chainId') return '0x7d';
    if (method === 'personal_sign') return sign();
    throw new Error(method);
  },
});

function Reader() {
  const { session, waitingForSigner } = useAccountSession();
  return <output data-waiting={waitingForSigner}>{session?.session.wallet}</output>;
}

function reply(address = wallet) {
  return Response.json({ data: { accessToken: 'fresh', session: {
    sessionId: 'restored', wallet: address, revokedAt: null, deviceLabel: 'Web browser', scopes: ['account'],
    accessExpiresAt: new Date(Date.now() + 900000).toISOString(),
    refreshExpiresAt: new Date(Date.now() + 86400000).toISOString(),
  } } });
}

async function mount(embedded: boolean, refresh: (init: RequestInit) => Response | Promise<Response> = () => reply(), injectedAtMount = true, profile = false) {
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
      <WalletRuntimeProvider><Reader /><WalletButton /><Reader />
        {profile && <PrincipalCacheBarrier><Route /></PrincipalCacheBarrier>}
      </WalletRuntimeProvider>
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
  accounts = undefined;
  delete window.incipioRecovery;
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

it('keeps the verified session without a signer when the scan finds no wallet', async () => {
  cookies();
  await mount(false, undefined, false);
  expect(document.querySelector('[data-account-avatar]')).toBeTruthy();
  expect(accountSession()?.session.wallet).toBe(wallet);
  expect(calls).toEqual(['/v2/auth/sessions:refresh']);
  expect(sign).not.toHaveBeenCalled();
});

it('offers reconnect after five seconds and still binds the original signer when it arrives', async () => {
  cookies();
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  accounts = async () => { await waiting; return [wallet]; };
  await mount(false);
  const original = accountSession();
  expect(original?.session.wallet).toBe(wallet);
  expect(document.body.textContent).not.toContain('Reconnect wallet');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5000)); });
  expect(document.body.textContent).toContain('Reconnect wallet');
  expect(document.querySelector('output')?.dataset.waiting).toBe('true');
  await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 100)); });
  expect(accountSession()).toBe(original);
  expect(document.querySelector('output')?.dataset.waiting).toBe('false');
  expect(document.body.textContent).not.toContain('Reconnect wallet');
  expect(sign).not.toHaveBeenCalled();
}, 10000);

it.each(['same', 'other', 'empty', 'error'])('publishes reads before a delayed %s wallet answer', async outcome => {
  cookies();
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  accounts = async () => {
    await waiting;
    if (outcome === 'error') throw new Error('Connector unavailable');
    return outcome === 'empty' ? [] : [outcome === 'same' ? wallet : other];
  };
  await mount(false);
  const original = accountSession();
  expect(original?.session.wallet).toBe(wallet);
  expect(document.querySelector('[data-account-avatar]')).toBeTruthy();
  expect(document.querySelector('output')?.dataset.waiting).toBe('true');
  await expect(watchlistPage()).resolves.toMatchObject({ data: { items: [] } });
  await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, outcome === 'error' ? 1500 : 100)); });
  if (outcome === 'same') {
    expect(accountSession()).toBe(original);
    expect(document.querySelector('output')?.dataset.waiting).toBe('false');
    expect(document.querySelector('[data-account-avatar]')).toBeTruthy();
  } else if (outcome === 'empty' || outcome === 'error') {
    expect(accountSession()).toBe(original);
  } else {
    expect(accountSession()).toBeNull();
    expect(original?.signal.aborted).toBe(true);
    expect(document.querySelector('output')?.textContent).toBe('');
    expect(document.querySelector('[data-account-avatar]')).toBeNull();
    expect(document.body.textContent).toContain('Sign in');
  }
  expect(calls).toEqual(['/v2/auth/sessions:refresh', '/v1/me/watchlist']);
  expect(sign).not.toHaveBeenCalled();
});

const routes = {
  portfolio: location.origin + '/v3/me/portfolio?limit=50',
  links: location.origin + '/v2/me/wallet-links',
  history: location.origin + '/v2/me/portfolio/history',
  rewards: location.origin + '/v2/me/rewards?programId=cashback&limit=50&summary=1',
};

function ProfileReads() {
  const links = usePrivateAccountQuery('wallet-links', () => accountRequest(routes.links));
  const portfolio = usePrivateAccountQuery('portfolio', () => accountRequest(routes.portfolio), ['']);
  const history = usePrivateAccountQuery('portfolio-history', () =>
    accountRequest(routes.history + '?' + new URLSearchParams({ ...windowInterval('1D'), limit: '1000' })), ['1D']);
  const rewards = usePrivateAccountQuery('rewards-cashback', () => accountRequest(routes.rewards));
  return <span data-status={[links.status, portfolio.status, history.status, rewards.status].join(',')} />;
}

// Mirror AppShell's keyed route under the real principal cache barrier.
function Route() {
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    const reset = (event: Event) => {
      if (!(event instanceof CustomEvent && event.detail?.restoring)) setEpoch(value => value + 1);
    };
    window.addEventListener('kindle:private-state-cleared', reset);
    return () => window.removeEventListener('kindle:private-state-cleared', reset);
  }, []);
  return <div data-route={epoch}><ProfileReads key={epoch} /></div>;
}

it.each([200, 404])('sends each GET once across a profile page recovery and signer binding (%i)', async status => {
  cookies();
  history.replaceState(null, '', '/profile');
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  accounts = async () => { await waiting; return [wallet]; };
  vi.stubGlobal('fetch', async (url: string) => {
    const path = new URL(url).pathname;
    calls.push(path);
    return path.endsWith(':refresh') ? reply() : Response.json({ data: {} }, { status });
  });
  window.incipioRecovery = beginRecovery(wallet, routes);
  await window.incipioRecovery.result;
  await mount(false, undefined, true, true);
  expect(document.querySelector('output')?.dataset.waiting).toBe('true');
  await act(async () => { release(); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 70)); });
  expect(document.querySelector('[data-route="0"]')).toBeTruthy();
  expect(document.querySelector('[data-status]')?.getAttribute('data-status')).toBe(
    status === 200 ? 'success,success,success,error' : 'error,error,error,error',
  );
  expect(calls.sort()).toEqual(['/v2/auth/sessions:refresh', '/v2/me/portfolio/history', '/v2/me/rewards', '/v2/me/wallet-links', '/v3/me/portfolio']);
  // A deliberate retry after binding must reach the network.
  await expect(accountRequest(routes.links)).rejects.toMatchObject({ status: 404 });
  expect(calls.filter(path => path === '/v2/me/wallet-links')).toHaveLength(2);
});

it('uses the head script flight once, including a refusal before hydration', async () => {
  cookies();
  const fetch = vi.fn(async () => new Response(null, { status: 401 }));
  vi.stubGlobal('fetch', fetch);
  window.incipioRecovery = beginRecovery(wallet);
  await window.incipioRecovery.result;
  await mount(false);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(calls).toEqual([]);
  expect(document.body.textContent).toContain('Sign in');
  expect(accountSession()).toBeNull();
});

it('escapes script input and preloads owner reads only for the verified wallet', async () => {
  cookies();
  history.replaceState(null, '', '/profile');
  const routes = { portfolio: '/portfolio', history: '/history', links: '/links', rewards: '/rewards' };
  expect(recoveryScript('</script>', routes)).not.toContain('</script>');
  const fetch = vi.fn(async () => reply());
  vi.stubGlobal('fetch', fetch);
  const flight = beginRecovery(wallet, routes);
  await flight.result;
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(flight.reads.has('/portfolio')).toBe(true);
  expect(flight.reads.has('/links')).toBe(true);
  expect(document.documentElement.dataset.sessionVerified).toBe('');
  flight.cancel();
  expect(flight.reads.size).toBe(0);
  expect(document.documentElement.dataset.sessionVerified).toBeUndefined();
  const wrong = beginRecovery(other, routes);
  expect(await wrong.result).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(5);
  wrong.cancel();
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

describe.each(['injected', 'embedded'])('%s suspended document', kind => {
  it.each([200, 401, 503])('shares one refresh after sleeping through expiry (%i)', async status => {
    cookies();
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    await mount(kind === 'embedded', () => calls.length === 1 ? reply() : pending);
    const original = accountSession()!;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1_200_000);
    try {
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new Event('online'));
      });
      expect(() => requireAccount()).toThrow('AUTH_EXPIRED');
      const read = watchlistPage().catch(error => error);
      expect(calls).toEqual(['/v2/auth/sessions:refresh', '/v2/auth/sessions:refresh']);
      await act(async () => {
        finish(status === 200 ? reply() : new Response(null, { status }));
        await read;
      });
      if (status === 401) {
        expect(accountSession()).toBeNull();
        expect(document.body.textContent).toContain('Sign in');
      } else {
        expect(accountSession()).toBe(original);
        expect(original.signal.aborted).toBe(false);
        expect(document.querySelector('[data-account-avatar]')).toBeTruthy();
        if (status === 200) expect(await read).toMatchObject({ data: { items: [] } });
        else expect(await read).toMatchObject({ status: 503 });
      }
      expect(sign).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });
});

it('keeps in-flight reads alive when a second tab rotates the same session', async () => {
  cookies();
  await mount(false);
  const original = accountSession()!;
  const channel = new BroadcastChannel('incipio-access-' + original.session.sessionId);
  try {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const request = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal('fetch', request);
    const read = accountRequest('https://launchpad.test/v1/me/watchlist');
    await act(async () => {
      channel.postMessage({ session: original.session, accessToken: 'rotated' });
      await vi.waitFor(() => expect(original.accessToken).toBe('rotated'));
    });
    finish(new Response(null, { status: 401 }));
    await expect(read).resolves.toEqual({ ok: true });
    expect(accountSession()).toBe(original);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1]![1].headers.get('Authorization')).toBe('Bearer rotated');
  } finally {
    channel.close();
  }
});

it('retries a transient renewal failure without waiting for another focus', async () => {
  cookies();
  await mount(false, () => calls.length === 2 ? new Response(null, { status: 503 }) : reply());
  const scope = accountSession()!;
  vi.useFakeTimers();
  try {
    vi.setSystemTime(Date.now() + 1_200_000);
    await act(async () => {
      await expect(watchlistPage()).rejects.toMatchObject({ status: 503 });
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(calls).toEqual(Array(3).fill('/v2/auth/sessions:refresh'));
    expect(requireAccount()).toBe(scope);
    expect(sign).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('does not discard the session on a transient signer initialization error', async () => {
  cookies();
  let count = 0;
  accounts = async () => {
    if (++count > 2) throw new Error('Provider suspended');
    return [wallet];
  };
  await mount(false);
  expect(count).toBeGreaterThan(2);
  expect(accountSession()?.session.wallet).toBe(wallet);
  expect(sign).not.toHaveBeenCalled();
});
