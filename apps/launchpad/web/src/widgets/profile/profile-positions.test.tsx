import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { QueryClient as QueryClientType } from '@tanstack/react-query';
import { afterAll, describe, expect, it } from 'vitest';
import type { ConnectedPortfolioV3Response } from '@kindle/sdk-v2';

// Same environment recipe as portfolio-widgets.test.tsx: node fetch with the browser globals taken from a jsdom window.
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

type Responder = (url: string) => { status: number; body?: unknown };
function serve(responder: Responder): Promise<{ server: Server; origin: string; paths: string[] }> {
  const paths: string[] = [];
  const server = createServer((request, response) => {
    paths.push(request.url ?? '');
    const answer = responder(request.url ?? '');
    response.statusCode = answer.status;
    if (answer.body === undefined) { response.end(); return; }
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(answer.body));
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, paths }));
  });
}

const creator = '0x' + 'c1'.repeat(20);
const unknownCreator = '0x' + 'c2'.repeat(20);
const seller = '0x' + 'a7'.repeat(20);
const tokenC = '0x' + '55'.repeat(20);
const poolC = '0x' + '66'.repeat(20);
const tokenD = '0x' + '77'.repeat(20);
const poolD = '0x' + '78'.repeat(20);
const tokenS = '0x' + '81'.repeat(20);
const watermark = { chainId: '125', height: '4200', blockHash: '0x' + '6'.repeat(64), projectionRevision: '7', integrity: 'healthy', observedAt: '2026-12-11T09:00:00.000Z' };
type Position = ConnectedPortfolioV3Response['data']['positions'][number];

function position(wallet: string, token: string, balanceRaw: string, realizedPnlRaw: string | null, unrealizedPnlRaw: string | null): Position {
  return {
    positionId: `125:${wallet}:${token}`, chainId: '125', wallet, tokenAddress: token, balanceRaw,
    basisCoverage: { numerator: '1', denominator: '1' }, basisQuality: 'complete', knownQuantityRaw: balanceRaw,
    knownRealizedSubtotalUsdlRaw: realizedPnlRaw ?? '0', knownRemainingCostUsdlRaw: '0', markPrice: null, pricingQuality: 'unpriced',
    realizedBasisQuality: 'complete', realizedPnlRaw, remainingCostUsdlRaw: '0', sourceWatermark: watermark,
    unknownQuantityRaw: '0', unrealizedPnlRaw,
  };
}

function portfolio(wallet: string, positions: Position[], realizedPnlRaw: string | null): ConnectedPortfolioV3Response {
  return {
    algorithm: 'proportional_floor_v1', decimals: 6, quoteAsset: 'USDL', version: 3, positionErrors: {},
    data: { positions, summary: { wallet, basisQuality: 'complete', completeValueUsdlRaw: '0', pricedSubtotalUsdlRaw: '0', knownRealizedSubtotalUsdlRaw: '0', positionCount: positions.length, pricingQuality: 'priced', realizedPnlRaw, snapshotId: `snap-${wallet.slice(-4)}`, unpricedAssetCount: 0, watermark } },
  };
}

function profile(wallet: string, pools: { poolAddress: string; tokenAddress: string }[]) {
  return { data: { profile: { wallet, displayName: null, bio: '', avatarAssetId: null, bannerAssetId: null, website: null, socials: {}, revision: '1', creatorPools: pools.map(pool => ({ ...pool, createdAt: '2026-12-01T00:00:00.000Z' })) } } };
}

const holder = '0x' + '36'.repeat(20);
const missingScale = '0x' + '37'.repeat(20);
const pnl = await serve(url => {
  if (url === '/v2/public-coin-exclusions') return { status: 200, body: [] };
  if (url === `/v2/leaderboards/trader/${seller}?window=24h`) return { status: 200, body: { profitRaw: '-140000', coins: [{ tokenAddress: tokenS, poolAddress: poolC, profitRaw: '-140000' }] } };
  if (url.endsWith('/portfolio/history')) return { status: 200, body: { wallet: seller, items: [] } };
  for (const wallet of [holder, missingScale]) {
    if (!url.startsWith(`/v3/wallets/${wallet}/portfolio`)) continue;
    const row = position(wallet, tokenC, '466049858609121', '0', null);
    row.pricingQuality = 'priced';
    row.markPrice = {
      numerator: '944810284369', denominator: '20000000000000000',
      baseAsset: { kind: 'erc20', chainId: '125', address: tokenC, currencyCode: null, decimals: wallet === holder ? 6 : null },
      quoteAsset: { kind: 'erc20', chainId: '125', address: '0x85fcd13735f4309833a503ee804ea32395851479', currencyCode: 'USDL', decimals: 6 },
      source: { kind: 'external_display', providerId: 'launchpad.stats', sourceReference: `pool:${poolC}`, sourceEventId: null, position: null,
        observedAt: watermark.observedAt, amountBasis: wallet === holder ? 'provider_display' : 'raw_quote_per_raw_base' },
    };
    return { status: 200, body: portfolio(wallet, [row], '0') };
  }
  // Holdings arrive with the portfolio even when the wallet has never traded.
  if (url.startsWith(`/v3/wallets/${creator}/portfolio`)) return { status: 200, body: portfolio(creator, [position(creator, tokenC, '398480000000000000000000', '0', null)], '0') };
  if (url.startsWith(`/v3/wallets/${unknownCreator}/portfolio`)) return { status: 200, body: portfolio(unknownCreator, [], '0') };
  // Bought, then sold part of it: still holds coins, with a realized loss of $0.14.
  if (url.startsWith(`/v3/wallets/${seller}/portfolio`)) return { status: 200, body: portfolio(seller, [position(seller, tokenS, '900000000000000000000', '-140000', '0')], '-140000') };
  return { status: 404 };
});
const gateway = await serve(url => {
  if (url === `/v3/profiles/${creator}`) return { status: 200, body: profile(creator, [{ poolAddress: poolC, tokenAddress: tokenC }]) };
  if (url === `/v3/profiles/${unknownCreator}`) return { status: 200, body: profile(unknownCreator, [{ poolAddress: poolD, tokenAddress: tokenD }]) };
  return { status: 404, body: { code: 'NOT_FOUND', message: 'profile not found', requestId: 'req' } };
});
const stats = await serve(url => {
  if (url.startsWith(`/stats/${poolC}/holders`)) return { status: 200, body: { holders: [{ holderAddress: creator, balance: '398480000000000000000000', pctOfSupply: '4', rank: 1 }] } };
  if (url.startsWith(`/stats/${poolD}/holders`)) return { status: 500, body: { code: 'INTERNAL' } };
  if (url.startsWith(`/v1/pools/${poolD}/holders`)) return { status: 500, body: { code: 'INTERNAL' } };
  return { status: 404, body: { code: 'NOT_FOUND', message: 'not served', requestId: 'req', retryable: false, retryAfterMs: null, fieldErrors: [], details: null } };
});
const metadata = await serve(url => {
  const match = /^\/metadata\/batch\?addresses=(.*)$/.exec(url);
  if (!match) return { status: 404 };
  const addresses = decodeURIComponent(match[1]).split(',');
  return { status: 200, body: Object.fromEntries(addresses.map(address => [address, address === tokenC ? { token_address: tokenC, pool_address: poolC, name: 'Test coin', symbol: 'test', decimals: 18 } : address === tokenS ? { token_address: tokenS, name: 'Sold coin', symbol: 'SOLD', decimals: 18 } : null])) };
});
process.env.NEXT_PUBLIC_DATA_API_URL = pnl.origin;
process.env.NEXT_PUBLIC_PNL_API_URL = pnl.origin;
process.env.NEXT_PUBLIC_GATEWAY_URL = gateway.origin;
process.env.NEXT_PUBLIC_STATS_API_URL = stats.origin;
process.env.NEXT_PUBLIC_METADATA_API_URL = metadata.origin;

const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { WagmiProvider, createConfig, http } = await import('wagmi');
const { defineChain } = await import('viem');
const { BalanceVisibilityProvider } = await import('./balance-visibility');
const { PortfolioBlock } = await import('./portfolio-block');
const { PositionsOpenClosed } = await import('./positions-open-closed');
const { TopTrades } = await import('./top-trades');
const { ActivityRow } = await import('./activity-row');

afterAll(() => { for (const host of [pnl, gateway, stats, metadata]) host.server.close(); });

const paxeer = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [paxeer], transports: { [paxeer.id]: http() }, ssr: true, multiInjectedProviderDiscovery: false });

function mount(node: React.ReactElement): { root: Root; container: HTMLDivElement; queryClient: QueryClientType } {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <WagmiProvider config={wagmiConfig}>
        <QueryClientProvider client={queryClient}>
          <BalanceVisibilityProvider>{node}</BalanceVisibilityProvider>
        </QueryClientProvider>
      </WagmiProvider>,
    );
  });
  return { root, container, queryClient };
}

function unmount({ root, container, queryClient }: ReturnType<typeof mount>) {
  act(() => root.unmount());
  queryClient.clear();
  container.remove();
}

async function waitFor(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Condition not met in time: ${document.body.textContent?.slice(0, 400)}`);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
}

describe('wallet profile agrees with what the wallet holds and has sold', () => {
  it('shows the whole-coin quantity and price with the same USDL value', async () => {
    const view = mount(<PositionsOpenClosed wallet={holder} mode="open" isOwner={false} />);
    await waitFor(() => view.container.textContent?.includes('Test coin') ?? false);
    const row = view.container.querySelector('li')!;
    expect(row.textContent).toContain('466.05M');
    expect(row.querySelector('details')?.textContent).toContain('Balance466049858.609121');
    expect(row.querySelector('details')?.textContent).toContain('Price$0.00004724051421845');
    expect(row.textContent).toContain('$0.0₄4724 per coin');
    expect(row.textContent).toContain('$22,016.43');
    unmount(view);
  });

  it('keeps the raw reserve valuation without borrowing guessed decimals from metadata', async () => {
    const view = mount(<PositionsOpenClosed wallet={missingScale} mode="open" isOwner={false} />);
    await waitFor(() => view.container.textContent?.includes('Test coin') ?? false);
    expect(view.container.textContent).toContain('$22,016.43');
    expect(view.container.textContent).not.toMatch(/per coin|Quantity|466049858609121/);
    unmount(view);
  });

  it('profileOpenPositionsIncludeHeldBalance', async () => {
    const held = mount(<PositionsOpenClosed wallet={creator} mode="open" isOwner={false} />);
    await waitFor(() => held.container.textContent?.includes('Test coin') ?? false);
    const rows = held.container.querySelectorAll('ul[aria-label="Open positions"] > li');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('398.48K');
    expect(stats.paths).toHaveLength(0);
    expect(held.container.textContent).not.toContain('does not hold any coins');
    unmount(held);

    // The held balance cannot be read: the empty text must not claim the wallet holds nothing.
    const unknown = mount(<PositionsOpenClosed wallet={unknownCreator} mode="open" isOwner={false} />);
    await waitFor(() => unknown.container.querySelector('[data-profile-empty]') !== null, 6000);
    expect(unknown.container.textContent).toBe('This wallet has no open positions.');
    expect(unknown.container.textContent).not.toMatch(/does not hold any coins|holds no coins/);
    unmount(unknown);
  });

  it('profileTopTradesAgreeWithRealizedResult', async () => {
    const view = mount(<TopTrades wallet={seller} isOwner={false} />);
    await waitFor(() => view.container.textContent?.includes('Sold coin') ?? false);
    const text = view.container.textContent ?? '';
    // A realized result exists (a partial sale): the panel must not say nothing was sold.
    expect(text).toContain('-$0.14');
    expect(text).not.toContain('No closed trades yet');
    expect(text).not.toContain("Trades show up here once they're sold");
    unmount(view);
  });

  it('profitRangeWorksEvenWithoutChart', async () => {
    const view = mount(<PortfolioBlock wallet={seller} isOwner={false} />);
    await waitFor(() => view.container.textContent?.includes('No trades yet.') ?? false);
    await waitFor(() => view.container.textContent?.includes('Profit -$0.14 1D') ?? false);
    expect(view.container.querySelectorAll('[role="radio"]')).toHaveLength(3);
    unmount(view);
  });

  it('profileActivityRowReadableOnPhone', () => {
    const event = { id: 'e1', kind: 'receive' as const, source: 'transfer' as const, tokenAddress: tokenC, tokenName: null, tokenSymbol: null, tokenIcon: null, decimals: 18, amountRaw: 484_760_000_000_000_000_000_000n, value: null, txHash: '0x' + 'ab'.repeat(32), occurredAt: Date.parse('2026-12-11T08:00:00.000Z'), poolAddress: poolC };
    const identity = { name: 'Lantern Festival Coin', symbol: 'LNTRN', logo: null, decimals: 18, poolAddress: poolC };
    const view = mount(<table><tbody><ActivityRow event={event} identity={identity} now={Date.parse('2026-12-11T09:00:00.000Z')} /></tbody></table>);
    const cells = Array.from(view.container.querySelectorAll('tr > td'));
    // Phones: one cell spans the coin, action and amount columns, so the coin keeps the row's width.
    const phone = cells.find(cell => cell.hasAttribute('data-activity-phone'));
    expect(phone).toBeDefined();
    expect(phone!.getAttribute('colspan')).toBe('3');
    expect(phone!.className).toContain('sm:hidden');
    const name = Array.from(phone!.querySelectorAll('*')).find(element => element.textContent === 'Lantern Festival Coin')!;
    expect(name).toBeDefined();
    expect(name.className).not.toContain('truncate');
    expect(phone!.textContent).toContain('LNTRN');
    expect(phone!.textContent).toContain('Receive');
    expect(phone!.textContent).toContain('ago');
    const amount = phone!.querySelector('[data-activity-amount]')!;
    expect(amount.textContent).toContain('+484.76K');
    expect(amount.className).not.toContain('truncate');
    expect(amount.className).toContain('whitespace-nowrap');
    // The wide-screen cells stay as they were and are hidden on phones.
    const wide = cells.filter(cell => cell !== phone && /\bhidden\b/.test(cell.className) && cell.className.includes('sm:table-cell'));
    expect(wide.length).toBeGreaterThanOrEqual(4);
    for (const element of view.container.querySelectorAll('[class*="truncate"]')) expect(phone!.contains(element)).toBe(false);
    unmount(view);
  });
});
