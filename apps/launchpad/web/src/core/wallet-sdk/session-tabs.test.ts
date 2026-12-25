import { afterEach, describe, expect, it, vi } from 'vitest';

type Session = {
  sessionId: string;
  wallet: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
  revokedAt: null;
  scopes: string[];
  deviceLabel: string;
};

type Tab = {
  recovery: typeof import('./early-refresh');
  transport: typeof import('@/widgets/profile/account-transport');
  scope: import('@/widgets/profile/account-transport').AccountSession;
};

const wallet = '0x1111111111111111111111111111111111111111';
const sessionId = 'session-tabs-test';
const session = (revision = 0): Session => ({
  sessionId,
  wallet,
  accessExpiresAt: new Date(Date.now() + 15 * 60_000 + revision).toISOString(),
  refreshExpiresAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
  revokedAt: null,
  scopes: ['account'],
  deviceLabel: 'test',
});

class SharedChannel {
  static channels = new Map<string, Set<SharedChannel>>();
  onmessage: ((event: MessageEvent) => void) | null = null;
  constructor(readonly name: string) { (SharedChannel.channels.get(name) ?? SharedChannel.channels.set(name, new Set()).get(name)!).add(this); }
  postMessage(data: unknown) { for (const peer of SharedChannel.channels.get(this.name) ?? []) if (peer !== this) queueMicrotask(() => peer.onmessage?.({ data } as MessageEvent)); }
  close() { SharedChannel.channels.get(this.name)?.delete(this); }
}

function response(status: number, data?: unknown) {
  return data === undefined ? new Response(null, { status }) : Response.json({ data }, { status });
}

function setupGateway() {
  let currentToken = 'access-0';
  let renewals = 0;
  let refused = 0;
  let reads = 0;
  const readTokens: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/v2/auth/sessions:refresh')) {
      renewals++;
      currentToken = `access-${renewals}`;
      return response(200, { session: session(renewals), accessToken: currentToken });
    }
    const token = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '');
    reads++;
    readTokens.push(token ?? '');
    if (token !== currentToken) { refused++; return response(401, { code: 'AUTH_REQUIRED' }); }
    return response(200, { ok: true });
  });
  return { fetch, get currentToken() { return currentToken; }, get renewals() { return renewals; }, get refused() { return refused; }, get reads() { return reads; }, get readTokens() { return readTokens.slice(); } };
}

function createLockStandIn() {
  type Request = { mode: 'exclusive' | 'shared'; callback: (lock: unknown) => unknown; resolve: (value: unknown) => void; reject: (error: unknown) => void };
  let exclusive = false;
  let shared = 0;
  const queue: Request[] = [];
  const canGrant = (mode: Request['mode']) => !exclusive && (mode === 'shared' || shared === 0) && queue.length === 0;
  const drain = () => {
    if (exclusive || !queue.length) return;
    if (queue[0]!.mode === 'exclusive') {
      if (shared) return;
      const request = queue.shift()!;
      exclusive = true;
      run(request);
      return;
    }
    while (!exclusive && queue[0]?.mode === 'shared') {
      const request = queue.shift()!;
      shared++;
      run(request);
    }
  };
  const run = (request: Request) => {
    Promise.resolve().then(() => request.callback({ name: 'incipio-session-refresh' })).then(request.resolve, request.reject).finally(() => {
      queueMicrotask(() => {
        if (request.mode === 'exclusive') exclusive = false;
        else shared--;
        drain();
      });
    });
  };
  const request = async (_name: string, optionsOrWork: unknown, maybeWork?: (lock: unknown) => unknown) => {
    const options = typeof optionsOrWork === 'function' ? {} : optionsOrWork as { mode?: 'exclusive' | 'shared'; ifAvailable?: boolean };
    const mode = options.mode ?? 'exclusive';
    const callback = (typeof optionsOrWork === 'function' ? optionsOrWork : maybeWork)! as (lock: unknown) => unknown;
    if (options.ifAvailable && !canGrant(mode)) return callback(null);
    if (canGrant(mode)) {
      if (mode === 'exclusive') exclusive = true;
      else shared++;
      return new Promise((resolve, reject) => run({ mode, callback, resolve, reject }));
    }
    return new Promise((resolve, reject) => { queue.push({ mode, callback, resolve, reject }); drain(); });
  };
  return { request };
}

const tabModules = [
  // Vite query imports create isolated module instances. TypeScript does not resolve those virtual ids.
  // @ts-expect-error Vite virtual module query
  { recovery: await import('./early-refresh?tab=1'), transport: await import('@/widgets/profile/account-transport?tab=1') },
  // @ts-expect-error Vite virtual module query
  { recovery: await import('./early-refresh?tab=2'), transport: await import('@/widgets/profile/account-transport?tab=2') },
  // @ts-expect-error Vite virtual module query
  { recovery: await import('./early-refresh?tab=3'), transport: await import('@/widgets/profile/account-transport?tab=3') },
];

async function makeTabs(gateway: ReturnType<typeof setupGateway>, simultaneous = false, channels = true, count = 3): Promise<Tab[]> {
  vi.stubGlobal('fetch', gateway.fetch);
  vi.stubGlobal('BroadcastChannel', channels ? SharedChannel : undefined);
  vi.stubGlobal('window', { location: { origin: 'https://launchpad.test', pathname: '/profile' }, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal('location', { origin: 'https://launchpad.test', pathname: '/profile' });
  vi.stubGlobal('document', {
    cookie: '__Host-kindle_csrf=' + 'a'.repeat(64),
    documentElement: { dataset: {} },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal('navigator', { locks: createLockStandIn() });
  const modules = tabModules.slice(0, count);
  const flights = simultaneous
    ? modules.map(({ recovery }) => recovery.beginRecovery(wallet))
    : [];
  if (simultaneous) {
    return Promise.all(modules.map(async ({ recovery, transport }, index) => {
      const data = await flights[index]!.result;
      expect(data).toBeTruthy();
      transport.installAccountSession(data!.session, data!.accessToken, transport.accountEpoch());
      return { recovery, transport, scope: transport.accountSession()! };
    }));
  }
  const tabs: Tab[] = [];
  for (const { recovery, transport } of modules) {
    const flight = recovery.beginRecovery(wallet);
    const data = await flight.result;
    expect(data).toBeTruthy();
    const expectedEpoch = transport.accountEpoch();
    transport.installAccountSession(data!.session, data!.accessToken, expectedEpoch);
    tabs.push({ recovery, transport, scope: transport.accountSession()! });
  }
  return tabs;
}

async function openTab(gateway: ReturnType<typeof setupGateway>, index: number): Promise<Tab> {
  vi.stubGlobal('fetch', gateway.fetch);
  if (typeof document === 'undefined') {
    vi.stubGlobal('BroadcastChannel', SharedChannel);
    vi.stubGlobal('window', { location: { origin: 'https://launchpad.test', pathname: '/profile' }, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    vi.stubGlobal('location', { origin: 'https://launchpad.test', pathname: '/profile' });
    vi.stubGlobal('document', { cookie: '__Host-kindle_csrf=' + 'a'.repeat(64), documentElement: { dataset: {} }, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    vi.stubGlobal('navigator', { locks: { request: async (_name: string, optionsOrWork: unknown, maybeWork?: (lock: unknown) => unknown) => typeof optionsOrWork === 'function' ? optionsOrWork() : maybeWork?.({ name: 'incipio-session-refresh' }) } });
  }
  const { recovery, transport } = tabModules[index]!;
  const flight = recovery.beginRecovery(wallet);
  const data = await flight.result;
  expect(data).toBeTruthy();
  transport.installAccountSession(data!.session, data!.accessToken, transport.accountEpoch());
  return { recovery, transport, scope: transport.accountSession()! };
}

afterEach(() => {
  for (const { transport } of tabModules) transport.clearAccountSession(false);
  vi.unstubAllGlobals();
  SharedChannel.channels.clear();
});

describe('session tabs baseline', () => {
  it('sends eight parallel private reads without waiting when no renewal is active', async () => {
    const gateway = setupGateway();
    const [tab] = await makeTabs(gateway, false, true, 1);
    const started = performance.now();
    await Promise.all(Array.from({ length: 8 }, () => tab.transport.accountRequest('/v1/me/watchlist', {}, tab.scope)));
    const elapsed = Math.round(performance.now() - started);
    console.info(`session-tabs eight-no-renewal reads=${gateway.reads} refused=${gateway.refused} renewals=${gateway.renewals} waitMs=${elapsed}`);
    expect(gateway.reads).toBe(8);
    expect(gateway.refused).toBe(0);
    expect(elapsed).toBeLessThan(500);
  });

  it('waits for one other-tab renewal and sends all reads with the new bearer', async () => {
    const gateway = setupGateway();
    const [renewingTab, readingTab] = await makeTabs(gateway, false, true, 2);
    const baseFetch = gateway.fetch;
    let release!: () => void;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/v2/auth/sessions:refresh')) return new Promise<Response>(resolve => { release = () => void baseFetch(input, init).then(resolve); });
      return baseFetch(input, init);
    }));
    const renewal = renewingTab!.transport.refreshAccountSession(renewingTab!.scope);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    const started = performance.now();
    const reads = Promise.all(Array.from({ length: 8 }, () => readingTab!.transport.accountRequest('/v1/me/watchlist', {}, readingTab!.scope)));
    await Promise.resolve();
    release();
    await Promise.all([renewal, reads]);
    const elapsed = Math.round(performance.now() - started);
    console.info(`session-tabs eight-peer-renewal reads=${gateway.reads} refused=${gateway.refused} renewals=${gateway.renewals} waitMs=${elapsed}`);
    expect(gateway.reads).toBe(8);
    expect(gateway.refused).toBe(0);
    expect(gateway.renewals).toBe(3);
    expect(new Set(gateway.readTokens)).toEqual(new Set([gateway.currentToken]));
  });

  it('releases reads after one second when the other-tab renewal fails', async () => {
    const gateway = setupGateway();
    const [renewingTab, readingTab] = await makeTabs(gateway, false, true, 2);
    const baseFetch = gateway.fetch;
    let release!: () => void;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/v2/auth/sessions:refresh')) return new Promise<Response>((_resolve, reject) => { release = () => reject(new TypeError('network down')); });
      return baseFetch(input, init);
    }));
    const renewal = renewingTab!.transport.refreshAccountSession(renewingTab!.scope).catch(() => undefined);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    const started = performance.now();
    const reads = Promise.all(Array.from({ length: 8 }, () => readingTab!.transport.accountRequest('/v1/me/watchlist', {}, readingTab!.scope)));
    release();
    await Promise.all([renewal, reads]);
    const elapsed = Math.round(performance.now() - started);
    console.info(`session-tabs eight-peer-failure reads=${gateway.reads} refused=${gateway.refused} renewals=${gateway.renewals} waitMs=${elapsed}`);
    expect(gateway.reads).toBe(8);
    expect(gateway.refused).toBe(0);
    expect(elapsed).toBeLessThan(1200);
  });

  it('wakes eight reads when this tab completes its renewal', async () => {
    const gateway = setupGateway();
    const [tab] = await makeTabs(gateway, false, true, 1);
    const baseFetch = gateway.fetch;
    let release!: () => void;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/v2/auth/sessions:refresh')) return new Promise<Response>(resolve => { release = () => void baseFetch(input, init).then(resolve); });
      return baseFetch(input, init);
    }));
    const renewal = tab.transport.refreshAccountSession(tab.scope);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    const started = performance.now();
    const reads = Promise.all(Array.from({ length: 8 }, () => tab.transport.accountRequest('/v1/me/watchlist', {}, tab.scope)));
    await Promise.resolve();
    release();
    await Promise.all([renewal, reads]);
    const elapsed = Math.round(performance.now() - started);
    console.info(`session-tabs eight-self-renewal reads=${gateway.reads} refused=${gateway.refused} renewals=${gateway.renewals} waitMs=${elapsed}`);
    expect(gateway.reads).toBe(8);
    expect(gateway.refused).toBe(0);
    expect(gateway.renewals).toBe(2);
    expect(new Set(gateway.readTokens)).toEqual(new Set([gateway.currentToken]));
  });

  it('keeps one tab to one renewal', async () => {
    const gateway = setupGateway();
    const [tab] = await makeTabs(gateway, false, true, 1);
    await expect(tab!.transport.accountRequest('/v1/me/watchlist', {}, tab!.scope)).resolves.toEqual({ data: { ok: true } });
    console.info(`session-tabs one-tab renewals=${gateway.renewals} refused=${gateway.refused}`);
    expect(gateway.renewals).toBe(1);
    expect(gateway.refused).toBe(0);
  });

  it('replays three sequential tabs and exposes the renewal storm on the base', async () => {
    const gateway = setupGateway();
    const tabs = await makeTabs(gateway);
    for (const tab of tabs) await expect(tab.transport.accountRequest('/v1/me/watchlist', {}, tab.scope)).resolves.toEqual({ data: { ok: true } });
    console.info(`session-tabs baseline renewals=${gateway.renewals} refused=${gateway.refused}`);
    expect(gateway.renewals).toBe(3);
    expect(gateway.refused).toBe(0);
  });

  it('keeps simultaneous tabs on the last live bearer', async () => {
    const gateway = setupGateway();
    const tabs = await makeTabs(gateway, true);
    await Promise.all(tabs.map(tab => tab.transport.accountRequest('/v1/me/watchlist', {}, tab.scope)));
    console.info(`session-tabs simultaneous renewals=${gateway.renewals} refused=${gateway.refused}`);
    expect(gateway.renewals).toBe(3);
    expect(gateway.refused).toBe(0);
  });

  it('retains the browser fallback when BroadcastChannel is unavailable', async () => {
    const gateway = setupGateway();
    const tabs = await makeTabs(gateway, false, false, 3);
    const results = await Promise.allSettled(tabs.map(tab => tab.transport.accountRequest('/v1/me/watchlist', {}, tab.scope)));
    console.info(`session-tabs no-channel renewals=${gateway.renewals} refused=${gateway.refused}`);
    expect(gateway.renewals).toBeGreaterThan(3);
    expect(gateway.refused).toBeGreaterThan(0);
    expect(results.some(result => result.status === 'rejected')).toBe(true);
  });

  it('retries an already in-flight stale read without starting a second renewal', async () => {
    const gateway = setupGateway();
    const first = await openTab(gateway, 0);
    let release!: (response: Response) => void;
    let heldToken = '';
    const baseFetch = gateway.fetch;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/v1/me/watchlist') && !release) {
        heldToken = new Headers(init?.headers).get('Authorization') ?? '';
        return new Promise<Response>(resolve => { release = resolve; });
      }
      return baseFetch(input, init);
    }));
    const read = first.transport.accountRequest('/v1/me/watchlist', {}, first.scope);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    const second = await openTab(gateway, 1);
    release(new Response(null, { status: heldToken === `Bearer ${gateway.currentToken}` ? 200 : 401 }));
    await expect(read).resolves.toEqual({ data: { ok: true } });
    console.info(`session-tabs in-flight renewals=${gateway.renewals} refused=${gateway.refused}`);
    expect(second.scope.accessToken).toBe(gateway.currentToken);
    expect(gateway.renewals).toBe(2);
  });

  it('does not install a late rotation after sign-out', async () => {
    const gateway = setupGateway();
    const tab = await openTab(gateway, 0);
    const channel = new SharedChannel('incipio-access-' + sessionId);
    tab.transport.clearAccountSession(false);
    channel.postMessage({ session: session(99), accessToken: 'late-token' });
    await Promise.resolve();
    expect(tab.transport.accountSession()).toBeNull();
    channel.close();
  });

  it('rejects a rotation for another wallet and works without Web Locks', async () => {
    const gateway = setupGateway();
    const tabs = await makeTabs(gateway);
    const wrong = new SharedChannel('incipio-access-' + sessionId);
    wrong.postMessage({ session: { ...session(99), wallet: '0x2222222222222222222222222222222222222222' }, accessToken: 'wrong-wallet' });
    await Promise.resolve();
    expect(tabs[0]!.scope.accessToken).toBe(gateway.currentToken);
    wrong.close();
    vi.stubGlobal('navigator', {});
    const result = await tabs[0]!.transport.accountRequest('/v1/me/watchlist', {}, tabs[0]!.scope);
    expect(result).toEqual({ data: { ok: true } });
  });

  it('ignores another session and an older expiry', async () => {
    const gateway = setupGateway();
    const tab = await openTab(gateway, 0);
    const channel = new SharedChannel('incipio-access-' + sessionId);
    channel.postMessage({ session: { ...session(99), sessionId: 'other-session' }, accessToken: 'other-session-token' });
    channel.postMessage({ session: session(-120000), accessToken: 'older-token' });
    await new Promise<void>(resolve => queueMicrotask(resolve));
    expect(tab.transport.accountSession()!.accessToken).toBe(gateway.currentToken);
    channel.close();
  });

  it('rejects a read when its tab signs out while waiting for peer rotation', async () => {
    const gateway = setupGateway();
    const [tab, signerOutTab] = await makeTabs(gateway, false, true, 2);
    tab!.transport.subscribeAccount(() => {});
    signerOutTab!.transport.subscribeAccount(() => {});
    vi.stubGlobal('navigator', { locks: { request: async (_name: string, options: unknown, callback?: (lock: unknown) => unknown) => {
      if (typeof options !== 'function' && (options as { ifAvailable?: boolean }).ifAvailable) return callback?.(null);
      return (typeof options === 'function' ? options : callback)?.({ name: 'incipio-session-refresh' });
    } } });
    const read = tab!.transport.accountRequest('/v1/me/watchlist', {}, tab!.scope);
    await Promise.resolve();
    signerOutTab!.transport.clearAccountSession(true);
    await expect(read).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED' });
  });

  it('waits at most one second for a lock holder that never publishes', async () => {
    const gateway = setupGateway();
    const tab = await openTab(gateway, 0);
    vi.stubGlobal('navigator', { locks: { request: async (_name: string, options: unknown, callback?: (lock: unknown) => unknown) => {
      if (typeof options !== 'function' && (options as { ifAvailable?: boolean }).ifAvailable) return callback?.(null);
      return (typeof options === 'function' ? options : callback)?.({ name: 'incipio-session-refresh' });
    } } });
    const started = Date.now();
    await expect(tab.transport.accountRequest('/v1/me/watchlist', {}, tab.scope)).resolves.toEqual({ data: { ok: true } });
    const elapsed = Date.now() - started;
    console.info(`session-tabs stuck-lock waitMs=${elapsed}`);
    expect(elapsed).toBeGreaterThanOrEqual(950);
    expect(elapsed).toBeLessThan(1300);
  });

  it('does not install a rotation after the tab is closed mid-renewal', async () => {
    const gateway = setupGateway();
    const tab = await openTab(gateway, 0);
    let release!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/v2/auth/sessions:refresh')) return new Promise<Response>(resolve => { release = resolve; });
      return gateway.fetch(input, init);
    }));
    const refresh = tab.transport.refreshAccountSession(tab.scope);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    tab.transport.clearAccountSession(false);
    release(response(200, { session: session(5), accessToken: 'late-renewal' }));
    await expect(refresh).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED' });
    expect(tab.transport.accountSession()).toBeNull();
  });

  it('observes a rotation that lands while the lock answer is being processed', async () => {
    const gateway = setupGateway();
    const tab = await openTab(gateway, 0);
    const next = session(2);
    vi.stubGlobal('navigator', { locks: { request: async (_name: string, options: unknown, callback?: (lock: unknown) => unknown) => {
      if (typeof options !== 'function' && (options as { ifAvailable?: boolean }).ifAvailable) {
        tab.transport.applyAccountRotation(tab.scope, next, 'access-raced');
        return callback?.({ name: 'incipio-session-refresh' });
      }
      return (typeof options === 'function' ? options : callback)?.({ name: 'incipio-session-refresh' });
    } } });
    vi.stubGlobal('fetch', vi.fn(async () => response(200, { ok: true })));
    const started = Date.now();
    await expect(tab.transport.accountRequest('/v1/me/watchlist', {}, tab.scope)).resolves.toEqual({ data: { ok: true } });
    const elapsed = Date.now() - started;
    console.info(`session-tabs lock-answer-race waitMs=${elapsed}`);
    expect(tab.scope.accessToken).toBe('access-raced');
    expect(elapsed).toBeLessThan(250);
  });

  it('adds only a small lock question when no renewal is underway', async () => {
    const gateway = setupGateway();
    const tab = await openTab(gateway, 0);
    const started = Date.now();
    await expect(tab.transport.accountRequest('/v1/me/watchlist', {}, tab.scope)).resolves.toEqual({ data: { ok: true } });
    const elapsed = Date.now() - started;
    console.info(`session-tabs free-lock waitMs=${elapsed}`);
    expect(elapsed).toBeLessThan(100);
  });
});
