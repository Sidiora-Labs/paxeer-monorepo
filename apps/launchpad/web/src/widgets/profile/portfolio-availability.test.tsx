// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { accountEpoch, accountRequest, accountSession, clearAccountSession, installAccountSession } from './account-transport';
import { portfolioIssue, usePortfolio } from './portfolio-transport';
import { portfolioBudgetMs, recoveryIntervalMs } from './portfolio-availability';
import { portfolioWatchScript } from './portfolio-budget';
import { usePrivateAccountQuery } from './use-private-account-query';

vi.mock('./use-account-session', () => ({ useAccountSession: () => ({ session: accountSession() }) }));
vi.mock('@/core/sdk-config', () => ({ pnlApiUrl: (path: string) => 'http://localhost' + path }));
vi.mock('@/hooks/market/use-token-metadata', () => ({ useTokenMetadataBatch: () => ({}) }));
vi.mock('@/core/wallet-sdk/client', () => ({ getPublicClient: () => ({ getBalance: async () => 2n * 10n ** 18n, readContract: async () => 7000000n }) }));

const wallet = '0x' + '1'.repeat(40);
const book = { data: { summary: { wallet, watermark: { projectionRevision: '1' } }, positions: [] } };
let client: QueryClient;
let root: Root;
let node: HTMLDivElement;
let delay: number;
let status: number;
let reads: number;
let transitions: string[];

function Public() {
  const { loadable } = usePortfolio(wallet, false);
  const state = portfolioIssue(loadable, false)?.kind ?? loadable.state;
  if (transitions.at(-1) !== state) transitions.push(state);
  return <span>{state}</span>;
}

function Private({ name }: { name: string }) {
  const query = usePrivateAccountQuery(name, signal => accountRequest('http://localhost/' + name, { signal }));
  return <span>{query.outage ? 'outage' : query.status}</span>;
}

async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await act(async () => { await vi.advanceTimersByTimeAsync(2); });
}

function signIn(initial?: Map<string, Promise<Response>>) {
  installAccountSession({
    wallet, sessionId: 'fixture', scopes: ['account'], revokedAt: null, deviceLabel: 'Web browser',
    accessExpiresAt: new Date(Date.now() + 3600000).toISOString(),
    refreshExpiresAt: new Date(Date.now() + 86400000).toISOString(),
  }, 'fixture', accountEpoch(), null, initial);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  client = new QueryClient();
  node = document.createElement('div');
  root = createRoot(node);
  reads = 0;
  transitions = [];
  status = 200;
  delay = 15800;
  vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
    reads++;
    const answer = status;
    const timer = setTimeout(() => resolve(Response.json(book, { status: answer })), delay);
    init.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); });
  })));
});

afterEach(async () => {
  await act(async () => root.unmount());
  delete window.incipioPublicPortfolio;
  delete window.incipioRecovery;
  delete document.documentElement.dataset.portfolioWaiting;
  clearAccountSession(false);
  client.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([1500, 4000])('uses the original %i ms response and changes state once per answer', async ms => {
  delay = ms;
  await act(async () => root.render(<QueryClientProvider client={client}><Public /></QueryClientProvider>));
  await tick(portfolioBudgetMs - 10);
  expect(node.textContent).toBe(ms === 1500 ? 'ready' : 'loading');
  await tick(10);
  expect(node.textContent).toBe(ms === 1500 ? 'ready' : 'outage');
  await tick(2000);
  expect(transitions).toEqual(ms === 1500 ? ['loading', 'ready'] : ['loading', 'outage', 'loading', 'ready']);
  expect(reads).toBe(1);
});

it('shares recovery across panels and ignores the old 502 after the service returns', async () => {
  status = 502;
  await act(async () => root.render(<QueryClientProvider client={client}><Public /><Public /></QueryClientProvider>));
  await tick(2990);
  expect(node.textContent).toBe('outageoutage');
  status = 200;
  delay = 1;
  await tick(recoveryIntervalMs - 2980);
  expect(node.textContent).toBe('readyready');
  await tick(16000);
  expect(transitions).toEqual(['loading', 'outage', 'loading', 'ready']);
  expect(reads).toBe(2);
});

it('shows each failed attempt immediately and clears it for a new read', async () => {
  delay = 1;
  status = 502;
  await act(async () => root.render(<QueryClientProvider client={client}><Public /></QueryClientProvider>));
  await tick(3000);
  await tick(3000);
  expect(reads).toBe(2);
  expect(node.textContent).toBe('outage');
  status = 200;
  await tick(recoveryIntervalMs);
  expect(transitions).toEqual(['loading', 'outage', 'loading', 'outage', 'loading', 'ready']);
  status = 502;
  await act(async () => { void client.invalidateQueries(); });
  await tick(50);
  status = 200;
  await tick(recoveryIntervalMs);
  expect(transitions).toEqual(['loading', 'outage', 'loading', 'outage', 'loading', 'ready', 'outage', 'ready']);
});

it.each(['portfolio', 'portfolio-history', 'history', 'rewards', 'rewards-cashback', 'referrals'])('keeps the owner session and heals a held %s read', async name => {
  signIn();
  const scope = accountSession();
  status = 502;
  await act(async () => root.render(<QueryClientProvider client={client}><Private name={name} /></QueryClientProvider>));
  await tick(2990);
  expect(node.textContent).toBe('outage');
  delay = 1;
  status = 200;
  await tick(2100);
  expect(node.textContent).toBe('success');
  expect(accountSession()).toBe(scope);
});

it('retains private GET backoff and the session through actual 502s', async () => {
  signIn();
  const scope = accountSession();
  delay = 1;
  status = 502;
  await act(async () => root.render(<QueryClientProvider client={client}><Private name="rewards" /></QueryClientProvider>));
  await tick(2990);
  expect(reads).toBe(3);
  expect(node.textContent).toBe('outage');
  status = 200;
  await tick(recoveryIntervalMs);
  expect(node.textContent).toBe('success');
  expect(accountSession()).toBe(scope);
});

it('leaves other account reads alone and stops recovery when unmounted', async () => {
  signIn();
  await act(async () => root.render(<QueryClientProvider client={client}><Private name="preferences" /><Private name="history" /></QueryClientProvider>));
  await tick(3000);
  expect(node.textContent).toBe('pendingoutage');
  await act(async () => root.render(null));
  await tick(10000);
  expect(reads).toBe(2);
});

it('shows the outage in the owner panels with chain cash and no remaining skeleton', async () => {
  signIn();
  const { PortfolioBlock } = await import('./portfolio-block');
  const { PositionsOpenClosed } = await import('./positions-open-closed');
  const { PnlSummary } = await import('./pnl-summary');
  const { TopTrades } = await import('./top-trades');
  const { BalanceVisibilityProvider } = await import('./balance-visibility');
  const { CashbackLedger } = await import('../rewards/cashback-ledger');
  const { default: ReferralsTab } = await import('./referrals-tab');
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <BalanceVisibilityProvider>
        <PortfolioBlock wallet={wallet} isOwner />
        <PositionsOpenClosed mode="open" wallet={wallet} isOwner />
        <PositionsOpenClosed mode="closed" wallet={wallet} isOwner />
        <PnlSummary wallet={wallet} isOwner />
        <TopTrades wallet={wallet} isOwner />
        <CashbackLedger headingLevel={2} />
        <ReferralsTab walletAddress={wallet} />
      </BalanceVisibilityProvider>
    </QueryClientProvider>
  ));
  await tick(2100);
  await tick(100);
  expect(node.querySelector('.sl-skeleton')).toBeNull();
  expect(node.textContent?.match(/Portfolio service unavailable/g)).toHaveLength(8);
  expect(node.textContent).toContain('2 PAX');
  expect(node.textContent).toContain('7 USDL');
  expect(reads).toBe(4);
});

const deadlines = [
  { start: 300, due: 2000, quick: false },
  { start: 1900, due: 2700, quick: false },
  { start: 1900, due: 2700, quick: true },
];

it.each(deadlines)('React waits for both deadlines ($start ms start, quick=$quick)', async ({ start, due, quick }) => {
  await vi.advanceTimersByTimeAsync(start);
  const url = `http://localhost/v3/wallets/${wallet}/portfolio?limit=50`;
  delay = quick ? 250 : 4000;
  window.incipioPublicPortfolio = {
    url, startedAt: performance.now(), controller: new AbortController(), response: fetch(url, {}),
  };
  await act(async () => root.render(<QueryClientProvider client={client}><Public /></QueryClientProvider>));
  await act(async () => { await vi.advanceTimersByTimeAsync(due - start - 1); });
  expect(node.textContent).toBe(quick ? 'ready' : 'loading');
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(transitions).toEqual(['loading', quick ? 'ready' : 'outage']);
  expect(reads).toBe(1);
});

it.each(deadlines)('verified HTML watcher waits for both deadlines ($start ms start, quick=$quick)', async ({ start, due, quick }) => {
  const reads = new Map();
  let verify!: () => void;
  const result = new Promise<undefined>(resolve => {
    verify = () => resolve(undefined);
  });
  window.incipioRecovery = { reads, result: result.then(() => ({
    accessToken: 'fixture', session: accountSession()!.session,
  })), cancel: () => {} };
  signIn();
  new Function(portfolioWatchScript(true))();
  await vi.advanceTimersByTimeAsync(start);
  expect(document.documentElement.dataset.portfolioWaiting).toBeUndefined();
  const url = 'http://localhost/v3/me/portfolio?limit=50';
  delay = quick ? 250 : 4000;
  reads.set(url, Object.assign(fetch(url, {}), { startedAt: performance.now() }));
  verify();
  await vi.advanceTimersByTimeAsync(due - start - 1);
  expect(document.documentElement.dataset.portfolioWaiting).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);
  expect(document.documentElement.dataset.portfolioWaiting).toBe(quick ? undefined : '');
  await vi.advanceTimersByTimeAsync(4000);
  expect(document.documentElement.dataset.portfolioWaiting).toBeUndefined();
});

it.each([1400, 2400])('counts %i ms before the verified owner handoff, then heals', async elapsed => {
  let answer!: (value: Response) => void;
  const response = Object.assign(new Promise<Response>(resolve => { answer = resolve; }), { startedAt: 300 });
  await tick(elapsed);
  signIn(new Map([['http://localhost/v3/me/portfolio?limit=50', response]]));
  function Owner() {
    const { loadable } = usePortfolio(wallet, true);
    return <span>{portfolioIssue(loadable, true)?.kind ?? loadable.state}</span>;
  }
  await act(async () => root.render(<QueryClientProvider client={client}><Owner /></QueryClientProvider>));
  if (elapsed < portfolioBudgetMs) {
    expect(node.textContent).toBe('loading');
    await tick(portfolioBudgetMs - elapsed);
  }
  expect(node.textContent).toBe('outage');
  answer(Response.json(book));
  await tick(10);
  expect(node.textContent).toBe('ready');
  expect(reads).toBe(0);
  await act(async () => { void client.invalidateQueries(); });
  await tick(500);
  expect(node.textContent).toBe('ready');
  expect(reads).toBe(1);
});

it('shares the anonymous document read once and fetches fresh data on invalidation', async () => {
  window.incipioPublicPortfolio = {
    url: `http://localhost/v3/wallets/${wallet}/portfolio?limit=50`,
    startedAt: 0, controller: new AbortController(),
    response: Promise.resolve(Response.json(book)),
  };
  await act(async () => root.render(<QueryClientProvider client={client}><Public /><Public /></QueryClientProvider>));
  await tick(10);
  expect(node.textContent).toBe('readyready');
  expect(window.incipioPublicPortfolio).toBeUndefined();
  expect(reads).toBe(0);
  await act(async () => { void client.invalidateQueries(); });
  expect(reads).toBe(1);
});

it.each([1400, 2400])('uses the original %i ms handoff and a fresh refetch deadline', async elapsed => {
  await act(async () => root.unmount());
  node.innerHTML = '<span>loading</span>';
  delay = 4000;
  const url = `http://localhost/v3/wallets/${wallet}/portfolio?limit=50`;
  window.incipioPublicPortfolio = {
    url, startedAt: performance.now(), controller: new AbortController(), response: fetch(url, {}),
  };
  await tick(elapsed);
  await act(async () => {
    root = hydrateRoot(node, <QueryClientProvider client={client}><Public /></QueryClientProvider>);
  });
  await tick(Math.max(0, portfolioBudgetMs - elapsed));
  expect(node.textContent).toBe('outage');
  await tick(4000);
  expect(transitions).toEqual(['loading', 'outage', 'loading', 'ready']);
  expect(reads).toBe(1);

  delay = 750;
  await act(async () => { void client.invalidateQueries(); });
  await tick(500);
  expect(node.textContent).toBe('ready');
  await tick(600);
  expect(transitions).toEqual(['loading', 'outage', 'loading', 'ready']);
  expect(reads).toBe(2);
});

it('announces a shared outage once on a profile and keeps wallet cash visible', async () => {
  signIn();
  const { PortfolioBlock } = await import('./portfolio-block');
  const { PositionsOpenClosed } = await import('./positions-open-closed');
  const { PnlSummary } = await import('./pnl-summary');
  const { TopTrades } = await import('./top-trades');
  const { ProfileIssuesProvider } = await import('./profile-issues');
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <ProfileIssuesProvider>
        <PortfolioBlock wallet={wallet} isOwner />
        <PositionsOpenClosed mode="open" wallet={wallet} isOwner />
        <PnlSummary wallet={wallet} isOwner />
        <TopTrades wallet={wallet} isOwner />
      </ProfileIssuesProvider>
    </QueryClientProvider>
  ));
  await tick(2100);
  await tick(100);
  expect(node.querySelector('.sl-skeleton')).toBeNull();
  expect(node.textContent?.match(/Portfolio service unavailable/g)).toHaveLength(1);
  expect(node.textContent).toContain('2 PAX');
  expect(node.textContent).toContain('7 USDL');
});

it('hands answered headers to React even when drawing waits another two seconds', async () => {
  const url = `http://localhost/v3/wallets/${wallet}/portfolio?limit=50`;
  let draw!: () => void;
  const body = new Promise<typeof book>(resolve => { draw = () => resolve(book); });
  const response = Response.json(book);
  vi.spyOn(response, 'json').mockReturnValue(body);
  window.incipioPublicPortfolio = {
    url, startedAt: performance.now(), controller: new AbortController(), response: Promise.resolve(response),
  };
  new Function(portfolioWatchScript(false))();
  await tick(2300);
  await act(async () => root.render(<QueryClientProvider client={client}><Public /></QueryClientProvider>));
  await tick(2000);
  expect(transitions).toEqual(['loading']);
  expect(document.documentElement.dataset.portfolioWaiting).toBeUndefined();
  draw();
  await tick(10);
  expect(transitions).toEqual(['loading', 'ready']);
  expect(reads).toBe(0);
});

it.each(['status', 'network', 'body'])('reports %s failure immediately', async failure => {
  vi.mocked(fetch).mockImplementationOnce(async () => {
    if (failure === 'network') throw new TypeError('Failed to fetch');
    return failure === 'status' ? new Response(null, { status: 500 }) : new Response('{');
  });
  await act(async () => root.render(<QueryClientProvider client={client}><Public /></QueryClientProvider>));
  await tick(1);
  expect(node.textContent).toBe('outage');
});

it('clears on headers before decoding and gives the next read its own 800 ms', async () => {
  let answer!: (value: Response) => void;
  let draw!: () => void;
  const body = new Promise<typeof book>(resolve => { draw = () => resolve(book); });
  const response = Response.json(book);
  vi.spyOn(response, 'json').mockReturnValue(body);
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  await act(async () => root.render(<QueryClientProvider client={client}><Public /></QueryClientProvider>));
  await tick(2000);
  expect(node.textContent).toBe('outage');
  await act(async () => answer(response));
  expect(node.textContent).toBe('loading');
  await tick(2000);
  expect(node.textContent).toBe('loading');
  draw();
  await tick(10);
  expect(node.textContent).toBe('ready');
  await act(async () => { void client.invalidateQueries(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(799); });
  expect(node.textContent).toBe('ready');
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(node.textContent).toBe('outage');
});
