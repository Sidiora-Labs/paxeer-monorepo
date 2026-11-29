import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import React, { act } from 'react';
import type { ConnectedPortfolioV3Response } from '@kindle/sdk-v2';
import { afterAll, beforeAll, expect, test } from 'vitest';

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

let wallet = '';
const oldObservedAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
const recentObservedAt = new Date(Date.now() - 3_600_000).toISOString();
let observedAt = oldObservedAt;
const paths: string[] = [];

function portfolio(): ConnectedPortfolioV3Response {
  return {
    algorithm: 'proportional_floor_v1', decimals: 6, quoteAsset: 'USDL', version: 3, positionErrors: {},
    data: {
      positions: [],
      summary: {
        wallet, basisQuality: 'complete', completeValueUsdlRaw: '1843410000', pricedSubtotalUsdlRaw: '1843410000',
        knownRealizedSubtotalUsdlRaw: '0', positionCount: 0, pricingQuality: 'priced', realizedPnlRaw: '0',
        snapshotId: '0b7f3f4e-7a52-4c1b-9d55-5b6f1e0c2a11', unpricedAssetCount: 0,
        watermark: { chainId: '125', height: '4200', blockHash: '0x' + '6'.repeat(64), projectionRevision: '7', integrity: 'healthy', observedAt },
      },
    },
  };
}

const server = createServer((request, response) => {
  const url = request.url ?? '';
  paths.push(url);
  response.setHeader('Content-Type', 'application/json');
  if (url.startsWith(`/v3/wallets/${wallet}/portfolio`) || (url.startsWith('/v3/me/portfolio') && request.headers.authorization === 'Bearer snapshot-owner')) {
    response.end(JSON.stringify(portfolio()));
  } else if (url.startsWith('/v2/me/portfolio/history')) {
    response.end(JSON.stringify({ data: { items: [] } }));
  } else {
    response.statusCode = 404;
    response.end();
  }
});
const origin = await new Promise<string>(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
process.env.NEXT_PUBLIC_PNL_API_URL = origin;

const reservation = createServer();
const rpcPort = await new Promise<number>(resolve => reservation.listen(0, '127.0.0.1', () => resolve((reservation.address() as AddressInfo).port)));
await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
const anvil = spawn('anvil', ['--host', '127.0.0.1', '--port', String(rpcPort), '--chain-id', '125', '--silent'], { stdio: 'ignore' });
let anvilError: Error | undefined;
anvil.on('error', error => { anvilError = error; });

const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { WagmiProvider, createConfig, http } = await import('wagmi');
const { reconnect, disconnect, getAccount } = await import('wagmi/actions');
const { injected } = await import('wagmi/connectors');
const { createWalletClient, defineChain } = await import('viem');
const { BalanceVisibilityProvider } = await import('./balance-visibility');
const { PortfolioBlock } = await import('./portfolio-block');
const { snapshotDateLine } = await import('./portfolio-transport');
const { accountEpoch, clearAccountSession, installAccountSession } = await import('./account-transport');

const rpcUrl = `http://127.0.0.1:${rpcPort}`;
const rpc = http(rpcUrl, { retryCount: 0, timeout: 500 })({});
const provider = Object.assign(new EventEmitter(), { request: rpc.request });
const chain = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } });
const walletClient = createWalletClient({ chain, transport: http(rpcUrl, { retryCount: 0, timeout: 500 }) });
const wagmiConfig = createConfig({ chains: [chain], connectors: [injected({ target: { id: 'snapshot-wallet', name: 'Snapshot wallet', provider } })], transports: { 125: http(rpcUrl) }, ssr: false, multiInjectedProviderDiscovery: false });

beforeAll(async () => {
  const deadline = Date.now() + 10_000;
  while (true) {
    if (anvilError) throw anvilError;
    if (anvil.exitCode !== null) throw new Error('Portfolio wallet RPC exited');
    try {
      const accounts = await walletClient.getAddresses();
      wallet = accounts[0].toLowerCase();
      break;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  await reconnect(wagmiConfig);
  expect(getAccount(wagmiConfig).isConnected).toBe(true);
});

afterAll(async () => {
  clearAccountSession(false);
  await disconnect(wagmiConfig);
  server.close();
  anvil.kill();
  dom.window.close();
});

function mount(isOwner: boolean) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<WagmiProvider config={wagmiConfig}><QueryClientProvider client={queryClient}><BalanceVisibilityProvider><PortfolioBlock wallet={wallet} isOwner={isOwner} /></BalanceVisibilityProvider></QueryClientProvider></WagmiProvider>);
  });
  return { root, container, queryClient };
}

function unmount(view: ReturnType<typeof mount>) {
  act(() => view.root.unmount());
  view.queryClient.clear();
  view.container.remove();
}

async function waitForValue(container: HTMLElement) {
  const deadline = Date.now() + 4000;
  while (!container.textContent?.includes('1,843')) {
    if (Date.now() > deadline) throw new Error(`Portfolio value did not load: ${container.textContent}`);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
}

async function visitorHoldingsCarryTheirSnapshotDate() {
  const now = Date.parse('2026-01-02T01:07:00.000Z');
  expect(snapshotDateLine('2026-01-01T00:07:00.000Z', now)).toBe('As of 1 Jan 2026, 00:07 UTC');
  expect(snapshotDateLine('2026-01-01T02:07:00.000+02:00', now)).toBe('As of 1 Jan 2026, 00:07 UTC');
  observedAt = oldObservedAt;
  const view = mount(false);
  try {
    await waitForValue(view.container);
    const date = view.container.querySelector('p.text-xs.text-text-muted');
    expect(date?.textContent).toBe(snapshotDateLine(oldObservedAt, Date.now()));
    expect(date?.tagName).toBe('P');
    expect(date?.previousElementSibling?.textContent).toContain('1,843.41');
    expect(paths.some(path => path.startsWith(`/v3/wallets/${wallet}/portfolio`))).toBe(true);
  } finally { unmount(view); }
}

async function visitorHoldingsWithinADayCarryNoDate() {
  const now = Date.parse('2026-01-02T01:07:00.000Z');
  for (const value of [new Date(now - 23 * 3_600_000).toISOString(), new Date(now - 24 * 3_600_000).toISOString(), new Date(now + 3_600_000).toISOString(), 'no date']) {
    expect(snapshotDateLine(value, now)).toBeUndefined();
  }
  observedAt = recentObservedAt;
  const visitor = mount(false);
  try {
    await waitForValue(visitor.container);
    expect(visitor.container.textContent).not.toContain('As of');
  } finally { unmount(visitor); }

  observedAt = oldObservedAt;
  const owner = mount(true);
  try {
    const deadline = Date.now() + 4000;
    while (getAccount(wagmiConfig).status !== 'connected') {
      if (Date.now() > deadline) throw new Error('Portfolio wallet is not connected');
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    }
    expect(getAccount(wagmiConfig).address?.toLowerCase()).toBe(wallet);
    expect(getAccount(wagmiConfig).chainId).toBe(125);
    act(() => {
      installAccountSession({ accessExpiresAt: new Date(Date.now() + 3_600_000).toISOString(), deviceLabel: 'Web browser', refreshExpiresAt: new Date(Date.now() + 86_400_000).toISOString(), revokedAt: null, scopes: ['account'], sessionId: 'snapshot-owner', wallet }, 'snapshot-owner', accountEpoch());
    });
    await waitForValue(owner.container);
    expect(owner.container.textContent).not.toContain('As of');
    expect(owner.container.textContent).toContain('Deposit');
    expect(paths.some(path => path.startsWith('/v3/me/portfolio'))).toBe(true);
  } finally { unmount(owner); }
}

test(visitorHoldingsCarryTheirSnapshotDate, visitorHoldingsCarryTheirSnapshotDate);
test(visitorHoldingsWithinADayCarryNoDate, visitorHoldingsWithinADayCarryNoDate);
