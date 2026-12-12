/**
 * The four signed-in portfolio readers (status-bar PnL panel, status-bar
 * balances, PnL details tab, holdings ticker) share one query key, so mounting
 * them together reads GET /v3/me/portfolio once. While the owner's first
 * snapshot is being built pnl-tracker answers 200 with both qualities
 * "pending" and no positions; every reader shows that state instead of an
 * empty portfolio or a "not available" marker.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ConnectedPortfolioV3Response } from '@kindle/sdk-v2';

interface BrowserDom { window: Window & typeof globalThis }
type JsdomModule = { JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => BrowserDom };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as JsdomModule;
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost:3000', pretendToBeVisual: true });
const browserGlobals = globalThis as unknown as Record<string, unknown>;
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globalThis || key.startsWith('_')) continue;
  const value = (dom.window as unknown as Record<string, unknown>)[key];
  browserGlobals[key] = typeof value === 'function' && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value;
}
browserGlobals.window = dom.window;
browserGlobals.document = dom.window.document;
browserGlobals.IS_REACT_ACT_ENVIRONMENT = true;

const me = '0x1111111111111111111111111111111111111111';
/** The body l17 PendingPortfolio writes for an enrolled owner without a snapshot. */
const pending: ConnectedPortfolioV3Response = {
  version: 3, algorithm: 'proportional_floor_v1', decimals: 6, quoteAsset: 'USDL', positionErrors: {},
  data: {
    positions: [],
    summary: {
      wallet: me, pricedSubtotalUsdlRaw: '0', completeValueUsdlRaw: null, realizedPnlRaw: null, knownRealizedSubtotalUsdlRaw: '0',
      basisQuality: 'pending', pricingQuality: 'pending', unpricedAssetCount: 0, positionCount: 0, snapshotId: '',
      watermark: { chainId: '125', height: '0', blockHash: '', projectionRevision: '0', observedAt: '2026-12-11T09:00:00.000Z', integrity: 'pending' },
    },
  },
};

const portfolioReads: string[] = [];
const server = createServer((request, response) => {
  const url = request.url ?? '';
  response.setHeader('Access-Control-Allow-Origin', '*');
  if (request.method === 'OPTIONS') { response.setHeader('Access-Control-Allow-Headers', '*'); response.statusCode = 204; response.end(); return; }
  response.setHeader('Content-Type', 'application/json');
  if (url.startsWith('/v3/me/portfolio?') && request.headers.authorization === 'Bearer access-pending') {
    portfolioReads.push(url);
    response.statusCode = 200;
    response.end(JSON.stringify(pending));
    return;
  }
  response.statusCode = 404;
  response.end(JSON.stringify({ code: 'NOT_FOUND', message: 'Not found', requestId: 'AAAAAAAAAAAAAAAAAAAAAA', retryable: false, fieldErrors: [], details: null, retryAfterMs: null }));
});
const origin = await new Promise<string>(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
for (const name of ['PNL_API_URL', 'METADATA_API_URL', 'GATEWAY_URL', 'DATA_API_URL']) process.env[`NEXT_PUBLIC_${name}`] = origin;

const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { WagmiProvider, createConfig, http } = await import('wagmi');
const { connect, disconnect } = await import('wagmi/actions');
const { injected } = await import('wagmi/connectors');
const { defineChain } = await import('viem');
const { accountEpoch, clearAccountSession, installAccountSession } = await import('./account-transport');
const { BalanceVisibilityProvider } = await import('./balance-visibility');
const { default: PositionsTab } = await import('./positions-tab');
const { PnlPanel } = await import('@/widgets/terminal/status-bar/panels');
const { BalancesCluster } = await import('@/widgets/terminal/status-bar/balances');
const { useHoldingsTicker } = await import('@/shell/use-ticker');

class TestBrowserWallet {
  private readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  async request({ method }: { method: string }): Promise<unknown> {
    if (method === 'eth_chainId') return '0x7d';
    if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [me];
    if (method === 'wallet_requestPermissions') return [{ parentCapability: 'eth_accounts' }];
    throw Object.assign(new Error(`Unsupported method ${method}`), { code: 4200 });
  }
  on(event: string, listener: (...args: unknown[]) => void) { (this.listeners.get(event) ?? this.listeners.set(event, new Set()).get(event)!).add(listener); return this; }
  removeListener(event: string, listener: (...args: unknown[]) => void) { this.listeners.get(event)?.delete(listener); return this; }
}
(window as unknown as { ethereum: unknown }).ethereum = new TestBrowserWallet();
const chain = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [chain], connectors: [injected()], transports: { 125: http('http://127.0.0.1:1', { retryCount: 0, timeout: 500 }) }, ssr: false, multiInjectedProviderDiscovery: false });

const { PortfolioBlock } = await import('./portfolio-block');

function HoldingsTicker() {
  const feed = useHoldingsTicker();
  return <p data-testid="holdings">{feed.state === 'ready' ? feed.emptyText ?? `${feed.chips.length} coins` : feed.state}</p>;
}

function signIn(accessToken: string) {
  installAccountSession({ accessExpiresAt: new Date(Date.now() + 3_600_000).toISOString(), deviceLabel: 'Web browser', refreshExpiresAt: new Date(Date.now() + 86_400_000).toISOString(), revokedAt: null, scopes: ['account'], sessionId: `sess-${accessToken}`, wallet: me }, accessToken, accountEpoch());
}
async function waitFor(check: () => boolean, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Condition not met in time: ${document.body.textContent?.slice(0, 600)}`);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
}

beforeAll(async () => { await connect(wagmiConfig, { connector: wagmiConfig.connectors[0]! }); });
beforeEach(() => { portfolioReads.length = 0; });
afterAll(async () => { clearAccountSession(false); await disconnect(wagmiConfig).catch(() => undefined); server.close(); });

describe('pending portfolio shared by the four readers', () => {
  it('reads GET /v3/me/portfolio once for four mounts and shows the pending state in each', async () => {
    signIn('access-pending');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    act(() => {
      root.render(
        <WagmiProvider config={wagmiConfig}>
          <QueryClientProvider client={queryClient}>
            <BalanceVisibilityProvider>
              <section data-reader="value"><PortfolioBlock wallet={me} isOwner /></section>
              <section data-reader="panel"><PnlPanel /></section>
              <section data-reader="balances"><BalancesCluster /></section>
              <section data-reader="positions"><PositionsTab walletAddress={me} canShare={false} defaultOpen /></section>
              <section data-reader="ticker"><HoldingsTicker /></section>
            </BalanceVisibilityProvider>
          </QueryClientProvider>
        </WagmiProvider>,
      );
    });
    const reader = (name: string) => container.querySelector(`[data-reader="${name}"]`)?.textContent ?? '';
    await waitFor(() => ['panel', 'positions', 'ticker'].every(name => reader(name).includes('Your portfolio is being built')));
    await waitFor(() => container.querySelector('[data-reader="balances"] [aria-label="Portfolio value being built"]') !== null);
    // Let any late reader settle before counting.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    expect(portfolioReads).toEqual(['/v3/me/portfolio?limit=50']);
    expect(reader('value')).toContain('No portfolio value yet');
    expect(reader('value')).not.toContain('0 coins have no price');
    expect(reader('positions')).not.toContain('No trades yet');
    expect(reader('positions')).not.toContain('Export CSV');
    expect(reader('panel')).not.toMatch(/not available|NOT_FOUND|404/);
    expect(reader('ticker')).not.toContain('No coins held yet');
    act(() => root.unmount());
    queryClient.clear();
    container.remove();
  });
});
