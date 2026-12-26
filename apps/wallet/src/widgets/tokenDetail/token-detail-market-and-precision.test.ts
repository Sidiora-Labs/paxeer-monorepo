// @vitest-environment jsdom
import { parseWalletReadRequest, walletReadResponseHeaders } from '@/lib/wallet-read-contract';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { act, createElement, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ethers } from 'ethers';
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  initBlockscout,
  type Token,
  type TokenTransfer,
  type Address,
  type Transaction,
} from '@/lib/data';
import { TOKENS, CHAIN_ID } from '@/lib/swap/sdk/addresses';
import { IdentitySession } from '@/wallet/identity';
import {
  WalletProvider,
  WalletNetworkProvider,
  useWallet,
  type WalletContextValue,
} from '@/wallet/WalletProvider';
import {
  EMAIL,
  EMAIL_CODE,
  loadConstructions,
  startGateway,
  type TestGateway,
} from '@/wallet/test/gateway';
import { MarketStatsCard, marketDayRange } from './MarketStatsCard';
import { PositionCard } from './PositionCard';
import { LocaleProvider } from '@/providers/LocaleProvider';
import {
  formatCompactNumber,
  formatDate,
  formatNumber,
  formatPercent,
} from '@/lib/locale/formatters';
import { shortForm } from '@/components/ui/kit-styles';
import { shortenAddress } from '@/lib/format';
import { TokenDetailWidget, resolveTokenDetailIdentity } from './TokenDetailWidget';
import {
  supportedTokenDecimals,
  type TokenDetailHistory,
  type MarketSeries,
} from './detailQueries';
import type { AppRoute } from '@/widgets/shell/useAppRoute';
import { queryKeys } from '@/lib/queries/keys';
import { scopedQueryKey } from '@/lib/queries/scope';
import { SocialLinks } from './SocialLinks';
import { TokenActions } from './TokenActions';
import { tokenExplorerPath, type TokenActionRoute } from './navigation';
import { preferencesRepository } from '@/platform/storage/repositories';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOKEN_A = new ethers.Wallet(ethers.id('token-detail-zero-decimal-fixture')).address;
const TOKEN_B = new ethers.Wallet(ethers.id('token-detail-other-contract-fixture')).address;
const HASH_A = ethers.id('token-detail-transfer-a');
const HASH_B = ethers.id('token-detail-transfer-b');
const HASH_NATIVE = ethers.id('token-detail-native');
const INTERVAL = 15 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const nativeFetch = globalThis.fetch;

let gateway: TestGateway;
let server: Server;
let origin: string;
let root: Root | null;
let container: HTMLDivElement;
let client: QueryClient;
let identity: IdentitySession;
let current: WalletContextValue | null;
let routeId: string;
let metadataPrecision: number | undefined;
let chainPrecision: string | null;
let holdingPrecision: string | null;
let includeHolding: boolean;
let candleAnswer: 'ready' | 'empty' | 'unavailable';
let poolAddress: string | undefined;
let poolUnavailable: boolean;
let requests: URL[];
let sent: string[];
let navigated: AppRoute[];
let selectedTransactions: string[];
let circulatingSupply: string | number | null | undefined;
let chartClose: number[] | null;
let nativeStatus: 'ok' | 'error' | null;
let nativeBlock: number | null;

function address(hash: string): Address {
  return {
    hash,
    is_contract: false,
    is_scam: false,
    is_verified: false,
    name: null,
    ens_domain_name: null,
    metadata: null,
    proxy_type: null,
    implementations: [],
    private_tags: [],
    public_tags: [],
    watchlist_names: [],
  };
}

function token(contract: string, decimals: string | null): Token {
  return {
    address_hash: contract,
    name: 'Whole Units',
    symbol: 'SAME',
    decimals,
    type: 'ERC-20',
    holders_count: '2',
    exchange_rate: '2',
    volume_24h: null,
    total_supply: '100',
    icon_url: null,
    circulating_market_cap: null,
  };
}

function transfer(contract: string, hash: string, index: number): TokenTransfer {
  return {
    transaction_hash: hash,
    from: address(loadConstructions().address),
    to: address(TOKEN_B),
    token: token(contract, '0'),
    total: { value: '42', decimals: '0' },
    type: 'token_transfer',
    timestamp: '2026-01-01T00:00:00Z',
    method: null,
    block_hash: ethers.id('token-detail-block'),
    block_number: 1,
    log_index: index,
  };
}

function nativeTransaction(): Transaction {
  return {
    hash: HASH_NATIVE,
    result: 'success',
    status: nativeStatus,
    block_number: nativeBlock,
    timestamp: '2026-01-01T00:00:00Z',
    from: address(loadConstructions().address),
    to: address(TOKEN_B),
    created_contract: null,
    confirmations: 1,
    confirmation_duration: [],
    value: '1000000000000000000',
    fee: { type: 'actual', value: '0' },
    gas_price: '0',
    type: 2,
    gas_used: '21000',
    gas_limit: '21000',
    max_fee_per_gas: null,
    max_priority_fee_per_gas: null,
    base_fee_per_gas: null,
    priority_fee: null,
    transaction_burnt_fee: null,
    nonce: 0,
    position: 0,
    revert_reason: null,
    raw_input: '0x',
    decoded_input: null,
    token_transfers: [],
    token_transfers_overflow: false,
    actions: [],
    exchange_rate: '2',
    historic_exchange_rate: null,
    method: null,
    transaction_types: ['coin_transfer'],
    transaction_tag: null,
    has_error_in_internal_transactions: false,
    authorization_list: null,
  };
}

async function startReadServer(): Promise<void> {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/v2/')) {
      const read = parseWalletReadRequest(url);
      for (const [key, value] of Object.entries(walletReadResponseHeaders(read)))
        res.setHeader(key, value);
    }
    requests.push(url);
    const path = url.pathname;
    let body: unknown;
    if (
      (path.includes('/candle/') || path.includes('/sdk/candles/')) &&
      candleAnswer === 'unavailable'
    ) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Price history is not available' }));
      return;
    }
    if (path.includes('/stats/') && poolUnavailable) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Pool data is not available' }));
      return;
    }
    if (path === '/api/v2/stats/charts/market') {
      body = { available_supply: circulatingSupply, chart_data: [] };
    } else if (path.endsWith('/holders/distribution')) {
      body = {
        totalHolders: 12345,
        brackets: [],
        top10: [],
        top10Pct: '1250',
        top20Pct: '0',
        top50Pct: '0',
      };
    } else if (path.includes('/stats/')) {
      body = {
        poolAddress,
        tokenAddress: TOKEN_A,
        price: '2000000000000000000',
        volume24h: '4000000',
        buyCount24h: 1234,
        sellCount24h: 56,
        uniqueTraders24h: 1234,
        high24h: '7000000000000000000',
        low24h: '2000000000000000000',
        holderCount: 12345,
        riskRating: 42,
        top10Concentration: '1250',
        createdAt: 1767225600,
      };
    } else if (path.includes('/sdk/candles/history')) {
      body = { s: 'no_data' };
    } else if (path === '/wallet/api/candle/pax/history') {
      const end = Math.floor((Number(url.searchParams.get('to')) * 1000) / INTERVAL) * INTERVAL;
      const fullDay = url.searchParams.get('countback') === '97';
      const timestamps =
        candleAnswer === 'empty'
          ? []
          : fullDay
            ? [
                end - DAY - INTERVAL,
                ...Array.from({ length: 96 }, (_, i) => end - DAY + i * INTERVAL),
                end + INTERVAL,
              ]
            : chartClose
              ? chartClose.map((_, i) => end - (chartClose!.length - i) * INTERVAL)
              : [end - INTERVAL];
      body = {
        s: 'ok',
        t: timestamps.map((t) => t / 1000),
        o: timestamps.map(() => 3),
        h: timestamps.map((t) => (t < end - DAY || t >= end || !fullDay ? 999 : 7)),
        l: timestamps.map((t) => (t < end - DAY || t >= end || !fullDay ? 0.01 : 2)),
        c: timestamps.map((_, i) => (!fullDay && chartClose ? chartClose[i] : 3)),
        v: timestamps.map(() => 1),
      };
    } else if (path.endsWith('/token-balances')) {
      body = includeHolding
        ? [
            {
              value: '42',
              token: token(TOKEN_A, holdingPrecision),
              token_id: null,
              token_instance: null,
            },
          ]
        : [];
    } else if (path.endsWith('/counters')) {
      body = {
        transactions_count: '1',
        token_transfers_count: '2',
        gas_usage_count: '0',
        validations_count: '0',
      };
    } else if (path.endsWith('/token-transfers')) {
      body = {
        items: [transfer(TOKEN_A, HASH_A, 0), transfer(TOKEN_B, HASH_B, 1)],
        next_page_params: null,
      };
    } else if (path.endsWith('/transactions')) {
      body = { items: [nativeTransaction()], next_page_params: null };
    } else if (path.startsWith('/api/v2/addresses/')) {
      body = {
        ...address(loadConstructions().address),
        coin_balance: '1000000000000000000',
        exchange_rate: '2',
      };
    } else if (path.startsWith('/api/v2/tokens/')) {
      body = token(path.split('/').at(-1) ?? TOKEN_A, chainPrecision);
    } else if (path.startsWith('/wallet/api/sdk/metadata/metadata/')) {
      body = {
        token_address: path.split('/').at(-1)?.replace('.json', ''),
        decimals: metadataPrecision,
        pool_address: poolAddress,
      };
    } else {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: `Unrecorded read: ${path}` }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  initBlockscout({ baseUrl: origin });
  // Node fetch lacks the browser's same-origin URL resolution. This bridge
  // resolves URLs only; every response still crosses a real loopback socket.
  globalThis.fetch = (input, init) => {
    const target = typeof input === 'string' ? new URL(input, origin).href : input;
    return nativeFetch(target, init);
  };
}

function Harness() {
  const wallet = useWallet();
  useLayoutEffect(() => {
    current = wallet;
  });
  return wallet.status === 'ready'
    ? createElement(TokenDetailWidget, {
        tokenId: routeId,
        onNavigate: (route) => navigated.push(route),
        onSendToken: (id) => sent.push(id),
        onTxDetail: (hash) => selectedTransactions.push(hash),
      })
    : null;
}

function renderHarness() {
  root!.render(
    createElement(QueryClientProvider, {
      client,
      children: createElement(LocaleProvider, {
        children: createElement(WalletProvider, {
          config: gateway.config,
          identity,
          eventTarget: window,
          children: createElement(Harness),
        }),
      }),
    })
  );
}

async function until(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (check()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error(
    `Condition not reached. Wallet: ${current?.status}; DOM: ${container.textContent}`
  );
}

// An invalid precision or a filtered transfer can leave the DOM unchanged.
// Let React receive the cache write before checking that invariant.
function flushQueryNotifications() {
  return new Promise<void>((resolve) => notifyManager.schedule(resolve));
}

async function mount(id: string): Promise<void> {
  routeId = id;
  root = createRoot(container);
  await act(async () => renderHarness());
  await until(() => current?.status === 'signed-out');
  await act(async () => {
    await current!.verifyEmailCode(EMAIL, EMAIL_CODE);
  });
  await until(() => current?.status === 'ready' && client.isFetching() === 0);
}

async function openToken(id: string): Promise<void> {
  routeId = id;
  await act(async () => renderHarness());
  await until(() => client.isFetching() === 0);
}

function button(label: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent === label
  );
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
}

function balanceCard(): string | null {
  const heading = Array.from(container.querySelectorAll('h2')).find(
    (h) => h.textContent === 'Your balance'
  );
  return heading?.closest('section')?.textContent ?? null;
}

function tileEnabled(label: string): boolean {
  const tile = button(label);
  expect(tile.disabled).toBe(tile.getAttribute('aria-disabled') === 'true');
  return !tile.disabled;
}

function metric(label: string): string | null {
  const found = Array.from(container.querySelectorAll('p, span, dt')).find(
    (p) => p.textContent === label
  );
  const value = found?.parentElement?.lastElementChild;
  // A fitted figure shows its text once; the kit's hidden measuring copy is not read.
  return value?.querySelector('[data-role="fact"]')?.textContent ?? value?.textContent ?? null;
}

beforeEach(async () => {
  localStorage.clear();
  requests = [];
  sent = [];
  navigated = [];
  selectedTransactions = [];
  circulatingSupply = undefined;
  chartClose = null;
  nativeStatus = 'ok';
  nativeBlock = 1;
  metadataPrecision = 0;
  chainPrecision = '0';
  holdingPrecision = '0';
  includeHolding = true;
  candleAnswer = 'ready';
  poolAddress = undefined;
  poolUnavailable = false;
  document.documentElement.dataset.interface = 'phone';
  current = null;
  root = null;
  gateway = await startGateway();
  await startReadServer();
  identity = IdentitySession.create(gateway.config, {
    persistSession: false,
    detectSessionInUrl: false,
  });
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
  });
  client.setQueryData(queryKeys.paxPrice('PAX'), { latest: 3 });
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  client.clear();
  await identity.client.auth.stopAutoRefresh();
  await gateway.close();
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
  globalThis.fetch = nativeFetch;
  container.remove();
  localStorage.clear();
});

async function market_stats_window_is_independent_of_chart_period() {
  await mount('pax');
  const rangeReady = () => metric('24h high') === '$7.00' && metric('24h low') === '$2.00';
  await until(rangeReady);
  expect(metric('24h high')).toBe('$7.00');
  expect(metric('24h low')).toBe('$2.00');
  const market = client.getQueryData<MarketSeries>([
    'tokenDetailMarketDay',
    CHAIN_ID,
    'pax',
    'PAX',
  ]);
  expect(market?.window.to! - market?.window.from!).toBe(DAY);
  expect(market?.candles).toHaveLength(98);
  for (const period of ['1H', '1W', 'All']) {
    await act(async () => button(period).click());
    await until(() => client.isFetching() === 0 && rangeReady());
    expect(metric('24h high')).toBe('$7.00');
    expect(metric('24h low')).toBe('$2.00');
  }
  expect(requests.filter((r) => r.searchParams.get('countback') === '97')).toHaveLength(1);
  expect(requests.some((r) => r.searchParams.get('resolution') === '1')).toBe(true);
  expect(requests.some((r) => r.searchParams.get('resolution') === '1440')).toBe(true);
}

async function market_stats_window_reports_missing_coverage() {
  const to = Math.floor(Date.now() / INTERVAL) * INTERVAL;
  const window = { from: to - DAY, to, intervalMs: INTERVAL };
  const candles = Array.from({ length: 96 }, (_, i) => ({
    timestamp: window.from + i * INTERVAL,
    open: 3,
    high: 7,
    low: 2,
    close: 3,
    volume: 1,
  }));
  root = createRoot(container);
  for (const incomplete of [
    [],
    candles.slice(17),
    candles.slice(0, -17),
    candles.filter((_, i) => i > 8 && i < 87),
  ]) {
    await act(async () =>
      root!.render(createElement(MarketStatsCard, { paxPrice: 3, ohlcData: incomplete, window }))
    );
    expect(container.textContent).not.toContain('incomplete coverage');
    expect(metric('24h high')).toBe('—');
    expect(metric('24h low')).toBe('—');
  }
}

async function wpax_address_detection_uses_active_chain_and_exact_alias() {
  await mount(ethers.getAddress(TOKENS.WPAX9.address));
  await until(
    () =>
      metric('Symbol') === 'WPAX' &&
      metric('Name') === 'Wrapped PAX' &&
      metric('24h high') === '$7.00' &&
      metric('24h low') === '$2.00' &&
      container.textContent!.includes('$3.00')
  );
  expect(metric('Symbol')).toBe('WPAX');
  expect(metric('Name')).toBe('Wrapped PAX');
  expect(metric('24h high')).toBe('$7.00');
  expect(metric('24h low')).toBe('$2.00');
  expect(container.textContent).toContain('$3.00');
  expect(requests.some((r) => r.searchParams.get('symbol') === 'WPAX')).toBe(true);
  expect(requests.some((r) => r.pathname.includes('/metadata/'))).toBe(false);
  await act(async () => button('Send').click());
  expect(sent).toEqual([TOKENS.WPAX9.address.toLowerCase()]);
  expect(resolveTokenDetailIdentity(' WPAX ', CHAIN_ID)).toEqual({
    tokenId: TOKENS.WPAX9.address.toLowerCase(),
    isPax: false,
    isWpax: true,
  });
  expect(resolveTokenDetailIdentity(TOKENS.WPAX9.address, 125000001).isWpax).toBe(false);
  expect(resolveTokenDetailIdentity('wpax', 125000001).isWpax).toBe(false);
  expect(resolveTokenDetailIdentity('not-wpax', CHAIN_ID).isWpax).toBe(false);
  expect(resolveTokenDetailIdentity(TOKENS.WPAX9.address, null).isWpax).toBe(false);
  const provider = walletContext().wallet?.provider;
  if (!(provider instanceof WalletNetworkProvider))
    throw new Error('Expected the real network provider');
  // Seed the persisted network through its production validator. Registering
  // a virtual network derives a root RPC from environment configuration;
  // switching an already saved network needs no environment or live RPC.
  preferencesRepository.update((preferences) => ({
    ...preferences,
    networks: [
      ...preferences.networks,
      {
        chainId: 125000001,
        name: 'Fixture Network',
        kind: 'virtual',
        rpcUrl: 'https://rpc.example.test/chain/1',
        explorerUrl: 'https://explorer.example.test/chains/1',
      },
    ],
  }));
  await act(async () => {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: ethers.toQuantity(125000001) }],
    });
  });
  await until(
    () =>
      walletContext().chainId === 125000001 &&
      client.getQueryState(
        scopedQueryKey(['tokenMeta', 125000001, TOKENS.WPAX9.address.toLowerCase(), false])
      )?.status === 'success' &&
      client.isFetching() === 0 &&
      metric('Symbol') === 'SAME' &&
      metric('Network') === 'Fixture Network' &&
      container.textContent!.includes('Activity unavailable for this network')
  );
  expect(metric('Symbol')).toBe('SAME');
  expect(metric('Network')).toBe('Fixture Network');
  expect(metric('24h high')).toBeNull();
  expect(container.textContent).toContain('Activity unavailable for this network');
  expect(
    client.getQueryData([
      'tokenDetailHistory',
      125000001,
      loadConstructions().address.toLowerCase(),
    ])
  ).toBeUndefined();
}

async function token_detail_zero_decimals_preserves_units_through_display_and_actions() {
  await mount(TOKEN_A);
  await until(
    () =>
      client.getQueryState(queryKeys.portfolio(loadConstructions().address))?.status ===
        'success' &&
      metric('Decimals') === '0' &&
      balanceCard()?.includes('42 SAME') === true &&
      balanceCard()?.includes('$84.00') === true &&
      container.textContent!.includes('−42 SAME')
  );
  expect(metric('Decimals')).toBe('0');
  expect(balanceCard()).toContain('42 SAME');
  expect(balanceCard()).toContain('$84.00');
  expect(tileEnabled('Send')).toBe(true);
  await act(async () => {
    button('Send').click();
    button('Swap').click();
  });
  expect(sent).toEqual([TOKEN_A.toLowerCase()]);
  expect(navigated).toEqual(['swap']);
  expect(
    client.getQueryData<{ token_holdings: Array<{ balance_raw: string; decimals: number }> }>(
      queryKeys.portfolio(loadConstructions().address)
    )?.token_holdings[0]
  ).toMatchObject({ balance_raw: '42', decimals: 0 });
  expect(container.textContent).toContain('−42 SAME');
}

async function token_detail_precision_is_null_aware_and_validated() {
  // Each metadata source may be the one that explicitly reports zero.
  for (const [pub, holding, chain] of [
    [0, '6', '18'],
    [undefined, '0', '18'],
    [undefined, null, '0'],
  ] as const) {
    metadataPrecision = pub;
    holdingPrecision = holding;
    chainPrecision = chain;
    includeHolding = holding !== null;
    if (root) {
      await act(async () => root!.unmount());
      root = null;
    }
    client.clear();
    client.setQueryData(queryKeys.paxPrice('PAX'), { latest: 3 });
    current = null;
    // Reuse the real signed-in identity; the fresh provider restores it.
    routeId = TOKEN_A;
    root = createRoot(container);
    await act(async () => renderHarness());
    await until(() => current?.status === 'signed-out' || current?.status === 'ready');
    if (walletContext().status === 'signed-out')
      await act(async () => {
        await walletContext().verifyEmailCode(EMAIL, EMAIL_CODE);
      });
    await until(
      () =>
        current?.status === 'ready' &&
        client.getQueryState(scopedQueryKey(['tokenMeta', CHAIN_ID, TOKEN_A.toLowerCase(), false]))
          ?.status === 'success' &&
        client.isFetching() === 0 &&
        metric('Decimals') === '0'
    );
    expect(metric('Decimals')).toBe('0');
    expect(tileEnabled('Send')).toBe(true);
  }
  expect(supportedTokenDecimals(80)).toBe(80);
  for (const invalid of [null, undefined, -1, 1.5, 81, 256, NaN, Infinity, '0']) {
    expect(supportedTokenDecimals(invalid)).toBeNull();
  }
  for (const invalid of [undefined, -1, 1.5, 81]) {
    const key = ['tokenMeta', CHAIN_ID, TOKEN_A.toLowerCase(), false];
    await act(async () => {
      client.setQueryData(scopedQueryKey(key), {
        public: { token_address: TOKEN_A, decimals: invalid },
        chain: null,
      });
      await flushQueryNotifications();
    });
    await until(
      () =>
        metric('Decimals') === 'Unknown' && balanceCard()?.includes('Amount unavailable') === true
    );
    // The final loop iteration has no holding, so missing precision stays unknown.
    expect(metric('Decimals')).toBe('Unknown');
    expect(balanceCard()).toContain('Amount unavailable');
    expect(balanceCard()).toContain('—');
    expect(balanceCard()).not.toContain('$');
    expect(button('Send').getAttribute('aria-disabled')).toBe('true');
    expect(button('Swap').getAttribute('aria-disabled')).toBe('true');
    expect(tileEnabled('Send')).toBe(false);
    expect(tileEnabled('Swap')).toBe(false);
    expect(tileEnabled('Receive')).toBe(true);
    await act(async () => {
      button('Send').click();
      button('Swap').click();
    });
    expect(sent).toEqual([]);
    expect(navigated).toEqual([]);
  }
}

async function token_detail_zero_balance_with_known_precision_keeps_send_enabled() {
  await mount(TOKEN_B);
  await until(
    () =>
      client.getQueryState(queryKeys.portfolio(loadConstructions().address))?.status ===
        'success' &&
      metric('Decimals') === '0' &&
      balanceCard()?.includes('0 ') === true &&
      balanceCard()?.includes('$0.00') === true &&
      container.querySelector('[data-role="token-price"]')?.textContent === '$2.00' &&
      container.querySelector('[data-ui="price-chart"]')?.getAttribute('data-state') === 'unsupported'
  );
  expect(balanceCard()).toContain('0 ');
  expect(balanceCard()).toContain('$0.00');
  expect(container.querySelector('[data-role="token-price"]')?.textContent).toBe('$2.00');
  expect(container.textContent).toContain('Price history is not supported for this token');
  expect(container.querySelector('[data-ui="price-chart"]')?.getAttribute('data-state')).toBe(
    'unsupported'
  );
  expect(tileEnabled('Send')).toBe(true);
  await act(async () => button('Send').click());
  expect(sent).toEqual([TOKEN_B.toLowerCase()]);
}

async function token_activity_symbol_identity_survives_transport_and_filters_contract_and_chain() {
  await mount(TOKEN_A);
  const key = ['tokenDetailHistory', CHAIN_ID, loadConstructions().address.toLowerCase()];
  await until(() => client.getQueryState(key)?.status === 'success');
  const history = client.getQueryData<TokenDetailHistory>(key)!;
  expect(history.transfers).toHaveLength(2);
  expect(history.transfers[0]).toMatchObject({
    chainId: CHAIN_ID,
    tokenAddress: TOKEN_A.toLowerCase(),
    decimals: 0,
    amountRaw: '42',
  });
  expect(history.transfers[1]).toMatchObject({
    chainId: CHAIN_ID,
    tokenAddress: TOKEN_B.toLowerCase(),
    symbol: 'SAME',
  });
  expect(history.transactions[0]).toMatchObject({
    chainId: CHAIN_ID,
    tokenAddress: null,
    symbol: 'PAX',
  });
  const sentRows = () =>
    Array.from(container.querySelectorAll('button')).filter((b) =>
      b.textContent?.startsWith('Sent')
    );
  // The activity rows draw after the history query settles; wait for them, then count.
  await until(() => sentRows().length > 0);
  expect(container.querySelectorAll('button').length).toBeGreaterThan(3);
  expect(sentRows()).toHaveLength(1);
  await act(async () => sentRows()[0].click());
  expect(selectedTransactions).toEqual([HASH_A]);
  await act(async () => {
    client.setQueryData(key, {
      ...history,
      transfers: [
        ...history.transfers,
        { ...history.transfers[0], chainId: 125000001, hash: ethers.id('wrong-chain') },
      ],
    });
    await flushQueryNotifications();
  });
  expect(sentRows()).toHaveLength(1);
  await openToken(TOKEN_B);
  // The activity rows draw after the history query settles; wait for them, then count.
  await until(() => sentRows().length > 0);
  expect(sentRows()).toHaveLength(1);
  await act(async () => sentRows()[0].click());
  expect(selectedTransactions).toEqual([HASH_A, HASH_B]);
  await openToken('pax');
  // The activity rows draw after the history query settles; wait for them, then count.
  await until(() => sentRows().length > 0);
  expect(sentRows()).toHaveLength(1);
  await act(async () => sentRows()[0].click());
  expect(selectedTransactions).toEqual([HASH_A, HASH_B, HASH_NATIVE]);
  await openToken(TOKEN_A);
  await act(async () => {
    client.setQueryData(key, {
      ...history,
      transfers: [{ ...history.transfers[0], decimals: null }],
    });
  });
  await until(() => sentRows()[0]?.textContent?.includes('Unknown amount SAME') === true);
  expect(sentRows()).toHaveLength(1);
  expect(sentRows()[0].textContent).toContain('Unknown amount SAME');
}

test(
  market_stats_window_is_independent_of_chart_period.name,
  market_stats_window_is_independent_of_chart_period
);
test(
  market_stats_window_reports_missing_coverage.name,
  market_stats_window_reports_missing_coverage
);
test(
  wpax_address_detection_uses_active_chain_and_exact_alias.name,
  wpax_address_detection_uses_active_chain_and_exact_alias
);
test(
  token_detail_zero_decimals_preserves_units_through_display_and_actions.name,
  token_detail_zero_decimals_preserves_units_through_display_and_actions
);
test(
  token_detail_precision_is_null_aware_and_validated.name,
  token_detail_precision_is_null_aware_and_validated
);
test(
  token_detail_zero_balance_with_known_precision_keeps_send_enabled.name,
  token_detail_zero_balance_with_known_precision_keeps_send_enabled
);
test(
  token_activity_symbol_identity_survives_transport_and_filters_contract_and_chain.name,
  token_activity_symbol_identity_survives_transport_and_filters_contract_and_chain
);

function walletContext(): WalletContextValue {
  if (!current) throw new Error('The wallet context has not rendered');
  return current;
}

async function candle_fetch_failure_is_distinct_and_retry_recovers() {
  candleAnswer = 'unavailable';
  await mount('pax');
  await until(
    () =>
      container.textContent!.includes('Chart unavailable') &&
      balanceCard()?.includes('1 PAX') === true
  );
  const key = scopedQueryKey(['tokenSeries', CHAIN_ID, 'pax', '1D', null]);
  expect(client.getQueryData(key)).toMatchObject({ state: 'failed' });
  expect(container.querySelector('[data-ui="price-chart"]')?.getAttribute('data-state')).toBe(
    'failed'
  );
  expect(container.textContent).toContain('Source: Price history');
  expect(balanceCard()).toContain('1 PAX');
  expect(tileEnabled('Send')).toBe(true);
  candleAnswer = 'ready';
  await act(async () => button('Try again').click());
  await until(
    () =>
      client.getQueryData<{ state: string }>(key)?.state === 'ok' &&
      container.querySelector('[data-ui="price-chart"]')?.getAttribute('data-state') === 'ok'
  );
  expect(container.textContent).not.toContain('Chart unavailable');
}

async function empty_candle_answer_shows_no_price_data_without_retry() {
  candleAnswer = 'empty';
  await mount('pax');
  await until(() => container.textContent!.includes('No price data'));
  expect(
    client.getQueryData(scopedQueryKey(['tokenSeries', CHAIN_ID, 'pax', '1D', null]))
  ).toMatchObject({ state: 'empty', points: [] });
  expect(container.querySelector('[data-ui="price-chart"]')?.getAttribute('data-state')).toBe(
    'empty'
  );
  expect(container.textContent).not.toContain('Chart unavailable');
  expect(container.textContent).not.toContain('Try again');
}

async function pool_fetch_rejects_shows_unavailable_and_retry_recovers() {
  poolAddress = TOKEN_B;
  poolUnavailable = true;
  await mount(TOKEN_A);
  await until(() => container.textContent!.includes('Pool data is not available'));
  const key = scopedQueryKey(['tokenPoolData', TOKEN_B.toLowerCase()]);
  expect(client.getQueryState(key)?.status).toBe('error');
  expect(container.textContent).toContain('Source: Token market data');
  expect(tileEnabled('Send')).toBe(true);
  poolUnavailable = false;
  await act(async () => button('Try again').click());
  await until(() => client.getQueryState(key)?.status === 'success' && metric('Volume') === '$4.00');
  expect(container.textContent).not.toContain('Pool data is not available');
  expect(metric('Volume')).toBe('$4.00');
}

async function decimals_unknown_hides_base_units_value_and_disables_send() {
  metadataPrecision = undefined;
  chainPrecision = null;
  holdingPrecision = null;
  await mount(TOKEN_A);
  await until(
    () => metric('Decimals') === 'Unknown' && balanceCard()?.includes('Amount unavailable') === true
  );
  expect(balanceCard()).toContain('Amount unavailable');
  expect(balanceCard()).toContain('—');
  expect(balanceCard()).not.toContain('42');
  expect(balanceCard()).not.toContain('$');
  expect(container.textContent).toContain(
    "This token's precision is unknown, so it cannot be sent or swapped yet."
  );
  expect(tileEnabled('Send')).toBe(false);
  expect(tileEnabled('Swap')).toBe(false);
  expect(tileEnabled('Receive')).toBe(true);
}

async function token_logos_try_bundled_then_route_then_letter_disc() {
  await mount('pax');
  const logo = () => container.querySelector('[data-ui="token-logo"]');
  await until(() => logo()?.querySelector('img')?.getAttribute('src') === '/wallet/tokens/PAX.png');
  expect(logo()?.querySelector('img')?.getAttribute('src')).toBe('/wallet/tokens/PAX.png');
  await openToken(TOKEN_A);
  await until(
    () =>
      logo()?.querySelector('img')?.getAttribute('src') ===
      `/wallet/api/token-icon/${TOKEN_A.toLowerCase()}/`
  );
  expect(logo()?.querySelector('img')?.getAttribute('src')).toBe(
    `/wallet/api/token-icon/${TOKEN_A.toLowerCase()}/`
  );
  await act(async () => logo()!.querySelector('img')!.dispatchEvent(new Event('error')));
  expect(logo()?.querySelector('img')).toBeNull();
  expect(logo()?.querySelector('[data-ui="token-monogram"]')?.textContent).toBe('SA');
  expect(container.querySelector('img[src*="default_icon"]')).toBeNull();
}

async function swap_and_receive_carry_the_resolved_token() {
  const routes: TokenActionRoute[] = [];
  root = createRoot(container);
  await act(async () =>
    root!.render(
      createElement(TokenActions, {
        tokenId: TOKENS.WPAX9.address.toLowerCase(),
        onNavigate: (route) => navigated.push(route),
        onTokenNavigate: (route) => routes.push(route),
      })
    )
  );
  await act(async () => {
    button('Swap').click();
    button('Receive').click();
  });
  expect(routes).toEqual([
    { name: 'swap', token: TOKENS.WPAX9.address.toLowerCase() },
    { name: 'receive', token: TOKENS.WPAX9.address.toLowerCase() },
  ]);
  expect(navigated).toEqual([]);
}

async function explorer_uses_resolved_wpax_contract_and_native_home() {
  const wrapped = resolveTokenDetailIdentity('wpax', CHAIN_ID);
  expect(tokenExplorerPath(wrapped.tokenId, CHAIN_ID)).toBe(
    `/token/${TOKENS.WPAX9.address.toLowerCase()}`
  );
  expect(tokenExplorerPath('pax', CHAIN_ID)).toBe('');
  expect(tokenExplorerPath('wpax', CHAIN_ID)).toBeNull();
  expect(tokenExplorerPath(TOKEN_A, null)).toBeNull();
  expect(tokenExplorerPath(TOKEN_A, 125000002, { chainId: 125000002, explorerUrl: '' })).toBeNull();
  expect(tokenExplorerPath(TOKEN_A, 125000002)).toBeNull();
  document.documentElement.dataset.interface = 'desktop';
  await mount('wpax');
  await until(() => container.textContent!.includes('Explorer ↗'));
  expect(button('Explorer ↗')).toBeDefined();
  expect(container.querySelector('h1')).toBeNull();
}

async function social_links_show_https_project_and_hide_unsafe_destinations() {
  root = createRoot(container);
  for (const website of [
    'http://project.example.test',
    'javascript:alert(1)',
    'invalid',
    'https://user:password@project.example.test',
  ]) {
    await act(async () =>
      root!.render(
        createElement(SocialLinks, {
          website,
          twitter: 'javascript:alert(1)',
          telegram: 'http://t.me/project',
        })
      )
    );
    expect(container.querySelectorAll('a, button')).toHaveLength(0);
  }
  await act(async () =>
    root!.render(
      createElement(SocialLinks, {
        website: 'https://project.example.test/docs',
        twitter: '@project',
        telegram: 'project',
      })
    )
  );
  const links = Array.from(container.querySelectorAll('a'));
  expect(links.map((link) => link.href)).toEqual([
    'https://project.example.test/docs',
    'https://x.com/project',
    'https://t.me/project',
  ]);
  for (const link of links) {
    expect(link.target).toBe('_blank');
    expect(link.rel).toBe('noopener noreferrer');
  }
}

async function contract_copy_control_exposes_full_address_and_polite_status() {
  await mount(TOKEN_A);
  await until(() => container.querySelector('[aria-label="Copy contract address"]') !== null);
  const copy = container.querySelector(`[aria-label="Copy contract address"]`);
  expect(copy?.tagName).toBe('BUTTON');
  expect(container.querySelector(`[aria-label="${TOKEN_A.toLowerCase()}"]`)).not.toBeNull();
  expect(copy?.parentElement?.querySelector('[role="status"][aria-live="polite"]')).not.toBeNull();
}

test(
  candle_fetch_failure_is_distinct_and_retry_recovers.name,
  candle_fetch_failure_is_distinct_and_retry_recovers
);
test(
  empty_candle_answer_shows_no_price_data_without_retry.name,
  empty_candle_answer_shows_no_price_data_without_retry
);
test(
  pool_fetch_rejects_shows_unavailable_and_retry_recovers.name,
  pool_fetch_rejects_shows_unavailable_and_retry_recovers
);
test(
  decimals_unknown_hides_base_units_value_and_disables_send.name,
  decimals_unknown_hides_base_units_value_and_disables_send
);
test(
  token_logos_try_bundled_then_route_then_letter_disc.name,
  token_logos_try_bundled_then_route_then_letter_disc
);
test(swap_and_receive_carry_the_resolved_token.name, swap_and_receive_carry_the_resolved_token);
test(
  explorer_uses_resolved_wpax_contract_and_native_home.name,
  explorer_uses_resolved_wpax_contract_and_native_home
);
test(
  social_links_show_https_project_and_hide_unsafe_destinations.name,
  social_links_show_https_project_and_hide_unsafe_destinations
);
test(
  contract_copy_control_exposes_full_address_and_polite_status.name,
  contract_copy_control_exposes_full_address_and_polite_status
);

async function token_page_renders_in_a_second_locale_without_English_literals() {
  preferencesRepository.update((preferences) => ({ ...preferences, language: 'es' }));
  poolAddress = TOKEN_B;
  await mount(TOKEN_A);
  await until(
    () =>
      metric('Nombre') === 'Whole Units' &&
      metric('Titulares') === formatNumber(12345, 'es') &&
      metric('Operaciones') === formatNumber(1290, 'es') &&
      metric('Operadores únicos') === formatNumber(1234, 'es') &&
      metric('Creado') === formatDate(1767225600000, 'es', { timeStyle: 'short' }) &&
      metric('Los 10 mayores titulares') === formatPercent(12.5, 'es') &&
      container.textContent!.includes('Sin datos de precio')
  );
  expect(metric('Nombre')).toBe('Whole Units');
  expect(metric('Símbolo')).toBe('SAME');
  expect(metric('Red')).toBe('Paxeer');
  expect(metric('Titulares')).toBe(formatNumber(12345, 'es'));
  expect(metric('Operaciones')).toBe(formatNumber(1290, 'es'));
  expect(metric('Operadores únicos')).toBe(formatNumber(1234, 'es'));
  expect(metric('Los 10 mayores titulares')).toBe(formatPercent(12.5, 'es'));
  expect(metric('Creado')).toBe(formatDate(1767225600000, 'es', { timeStyle: 'short' }));
  for (const label of [
    'Name',
    'Symbol',
    'Network',
    'Contract',
    'Decimals',
    'Total supply',
    'Holders',
    'Created',
    'Volume',
    'Trades',
    'Unique traders',
    'Top 10 holders',
    'Risk score',
  ]) {
    expect(metric(label)).toBeNull();
  }
  expect(
    Array.from(container.querySelectorAll('h2')).map((heading) => heading.textContent)
  ).toEqual(['Tu saldo', 'Rendimiento de 24 h', 'Seguridad', 'Información', 'Actividad']);
  expect(container.querySelector('[aria-label="Copiar dirección del contrato"]')).not.toBeNull();
  expect(container.textContent).toContain('Sin datos de precio');
  expect(container.textContent).not.toContain('No price data');
  expect(button('Recibir')).toBeDefined();
  expect(button('1 sem')).toBeDefined();
  expect(button('Todo')).toBeDefined();
  await openToken('pax');
  const usd = new Intl.NumberFormat('es', { style: 'currency', currency: 'USD' });
  await until(
    () => metric('Máximo de 24 h') === usd.format(7) && metric('Mínimo de 24 h') === usd.format(2)
  );
  expect(metric('Máximo de 24 h')).toBe(
    new Intl.NumberFormat('es', { style: 'currency', currency: 'USD' }).format(7)
  );
  expect(metric('Mínimo de 24 h')).toBe(
    new Intl.NumberFormat('es', { style: 'currency', currency: 'USD' }).format(2)
  );
  expect(container.textContent).toContain('Periodo');
  expect(container.textContent).not.toContain('Window');

  await act(async () => root!.unmount());
  root = createRoot(container);
  await act(async () =>
    root!.render(
      createElement(LocaleProvider, {
        children: createElement(SocialLinks, {
          website: 'https://project.example.test',
          twitter: '@project',
          telegram: 'project',
        }),
      })
    )
  );
  expect(container.querySelector('a')?.textContent).toBe('Sitio web');

  await act(async () =>
    root!.render(
      createElement(LocaleProvider, {
        children: createElement(TokenActions, {
          tokenId: TOKEN_A,
          precisionKnown: false,
          onNavigate: (route) => navigated.push(route),
        }),
      })
    )
  );
  expect(container.textContent).toContain(
    'La precisión de este token es desconocida, por lo que aún no se puede enviar ni intercambiar.'
  );
  expect(tileEnabled('Enviar')).toBe(false);
  expect(tileEnabled('Recibir')).toBe(true);
}

async function network_from_chain_record() {
  await mount(TOKEN_A);
  await until(() => metric('Network') === 'Paxeer');
  expect(metric('Network')).toBe('Paxeer');
  preferencesRepository.update((preferences) => ({
    ...preferences,
    networks: [
      ...preferences.networks,
      {
        chainId: 125000002,
        name: 'Garden',
        kind: 'virtual',
        rpcUrl: 'https://rpc.example.test/chain/2',
        explorerUrl: 'https://explorer.example.test/chains/2',
      },
    ],
  }));
  const provider = walletContext().wallet?.provider;
  if (!(provider instanceof WalletNetworkProvider))
    throw new Error('Expected the network provider');
  await act(async () => {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: ethers.toQuantity(125000002) }],
    });
  });
  await until(
    () =>
      walletContext().chainId === 125000002 &&
      client.isFetching() === 0 &&
      metric('Network') === 'Garden'
  );
  expect(metric('Network')).toBe('Garden');
  expect(
    requests.filter((request) => request.pathname === '/api/v2/stats/charts/market')
  ).toHaveLength(0);
}

async function market_cap_compact_hidden_without_supply() {
  circulatingSupply = '743164390';
  await mount('pax');
  await until(
    () =>
      metric('Market cap') === '$2.23B' &&
      metric('Circulating') === `${formatCompactNumber(743164390, 'en')} PAX`
  );
  expect(metric('Market cap')).toBe('$2.23B');
  expect(metric('Circulating')).toBe(`${formatCompactNumber(743164390, 'en')} PAX`);
  const supplyReads = () =>
    requests.filter((request) => request.pathname === '/api/v2/stats/charts/market');
  expect(supplyReads()).toHaveLength(1);
  expect(supplyReads()[0].searchParams.get('chain_id')).toBe(String(CHAIN_ID));
  for (const absent of [undefined, null, 0]) {
    circulatingSupply = absent;
    await act(async () => {
      await client.invalidateQueries({ queryKey: scopedQueryKey(['tokenMarketSupply', CHAIN_ID]) });
    });
    await until(
      () =>
        metric('Market cap') === null &&
        metric('Circulating') === null &&
        metric('24h high') === '$7.00'
    );
    expect(metric('Market cap')).toBeNull();
    expect(metric('Circulating')).toBeNull();
    expect(metric('24h high')).toBe('$7.00');
  }
}

async function range_with_sparse_buckets() {
  const window = { from: Date.UTC(2026, 0, 1), to: Date.UTC(2026, 0, 2), intervalMs: INTERVAL };
  const candles = Array.from({ length: 96 }, (_, i) => ({
    timestamp: window.from + i * INTERVAL,
    open: 3,
    high: i === 12 ? 8 : 7,
    low: i === 80 ? 1 : 2,
    close: 3,
    volume: 1,
  }));
  root = createRoot(container);
  for (const sparse of [
    candles.filter((_, i) => i !== 40),
    candles.slice(1),
    candles.slice(0, -1),
    candles.slice(8, 88),
  ]) {
    await act(async () =>
      root!.render(createElement(MarketStatsCard, { paxPrice: 3, ohlcData: sparse, window }))
    );
    expect(metric('24h high')).toBe('$8.00');
    expect(metric('24h low')).toBe('$1.00');
    expect(container.textContent).not.toContain('unavailable');
    expect(container.textContent).toContain('Window');
  }
  const extremes = [
    { ...candles[0], timestamp: window.from - INTERVAL, high: 999, low: 0.01 },
    { ...candles[0], timestamp: window.to, high: 999, low: 0.01 },
  ];
  expect(marketDayRange([...extremes, ...candles], window)).toEqual({ high: 8, low: 1 });
  expect(marketDayRange(candles.slice(8, 87), window)).toBeNull();
  expect(marketDayRange(candles, null)).toBeNull();
  expect(marketDayRange(candles, { ...window, intervalMs: 0 })).toBeNull();
}

async function zero_change_has_no_sign() {
  root = createRoot(container);
  for (const changeUsd of [0, -0, 0.004, -0.004, 1, -1]) {
    await act(async () =>
      root!.render(
        createElement(PositionCard, {
          name: 'Paxeer',
          symbol: 'PAX',
          amount: '10',
          valueUsd: 30,
          changeUsd,
        })
      )
    );
    const change = container.querySelector('span.ms-2');
    expect(change?.textContent).toBe(
      changeUsd === 0
        ? '$0.00'
        : Math.abs(changeUsd) < 0.005
          ? `${changeUsd < 0 ? '−' : '+'}$0.004`
          : changeUsd < 0
            ? '−$1.00'
            : '+$1.00'
    );
    expect(
      change?.classList.contains(
        changeUsd === 0
          ? 'text-pax-secondary'
          : changeUsd < 0
            ? 'text-pax-danger'
            : 'text-pax-success'
      )
    ).toBe(true);
  }
}

async function token_actions_match_home_order_and_receive_keeps_token() {
  const routes: TokenActionRoute[] = [];
  root = createRoot(container);
  await act(async () =>
    root!.render(
      createElement(TokenActions, {
        tokenId: 'pax',
        onNavigate: (route) => navigated.push(route),
        onTokenNavigate: (route) => routes.push(route),
        precisionKnown: false,
      })
    )
  );
  const group = container.querySelector('[data-action-band]');
  expect(Array.from(group!.querySelectorAll('button')).map((item) => item.textContent)).toEqual([
    'Receive',
    'Send',
    'Swap',
  ]);
  expect(tileEnabled('Receive')).toBe(true);
  expect(tileEnabled('Send')).toBe(false);
  expect(tileEnabled('Swap')).toBe(false);
  await act(async () => button('Receive').click());
  expect(routes).toEqual([{ name: 'receive', token: 'pax' }]);
  expect(navigated).toEqual([]);
  expect(container.textContent).toContain(
    "This token's precision is unknown, so it cannot be sent or swapped yet."
  );
}

async function chart_change_names_selected_range_and_uses_desktop_heights() {
  chartClose = [1, 4938272.56];
  document.documentElement.dataset.interface = 'desktop';
  await mount('pax');
  const change = () => container.querySelector('[data-role="token-change"]');
  await until(
    () =>
      change()?.textContent?.includes('+$4.94M') === true &&
      change()?.textContent?.endsWith(' · 1D') === true
  );
  expect(change()?.textContent).toContain('+$4.94M');
  expect(change()?.textContent?.endsWith(' · 1D')).toBe(true);
  expect(change()?.classList.contains('text-body')).toBe(true);
  const chart = container.querySelector('[data-ui="price-chart"]');
  for (const size of ['h-plot', 'desktop:h-plot-desktop-narrow', 'lg:h-plot-desktop'])
    expect(chart?.classList.contains(size)).toBe(true);
  await act(async () => button('1W').click());
  await until(() => client.isFetching() === 0 && change()?.textContent?.endsWith(' · 1W') === true);
  expect(change()?.textContent?.endsWith(' · 1W')).toBe(true);
}

async function token_activity_uses_grouped_kit_rows_and_short_mono_addresses() {
  await mount(TOKEN_A);
  await until(
    () =>
      container
        .querySelector('[data-ui="row-group"] [data-ui="row-card"]')
        ?.textContent?.includes('−42 SAME') === true
  );
  const group = container.querySelector('[data-ui="row-group"]');
  const row = group?.querySelector<HTMLButtonElement>('[data-ui="row-card"]');
  expect(row?.tagName).toBe('BUTTON');
  expect(row?.textContent).toContain('Sent');
  expect(row?.textContent).toContain('−42 SAME');
  const address = row?.querySelector('.font-mono');
  expect(address?.textContent).toContain(shortForm(TOKEN_B));
  expect(address?.getAttribute('aria-label')).toBe(TOKEN_B);
  expect(shortenAddress('0x' + '1234567890'.repeat(4))).toBe('0x1234…7890');
  const contract = container.querySelector(`[aria-label="${TOKEN_A.toLowerCase()}"]`);
  expect(contract?.textContent).toBe(shortForm(TOKEN_A.toLowerCase()));
  expect(contract?.classList.contains('font-mono')).toBe(true);
  await act(async () => row!.click());
  expect(selectedTransactions).toEqual([HASH_A]);
}

async function token_activity_preserves_pending_and_failed_status() {
  nativeStatus = null;
  nativeBlock = null;
  await mount('pax');
  const row = () => container.querySelector('[data-ui="row-group"] [data-ui="row-card"]');
  await until(() => row()?.textContent?.includes('Pending') === true);
  expect(row()?.textContent).toContain('Pending');
  expect(
    Array.from(row()!.querySelectorAll('.text-pax-warning')).map((element) => element.textContent)
  ).toContain('Pending');
  nativeStatus = 'error';
  nativeBlock = 1;
  await act(async () => {
    await client.invalidateQueries({
      queryKey: ['tokenDetailHistory', CHAIN_ID, loadConstructions().address.toLowerCase()],
    });
  });
  await until(() => row()?.textContent?.includes('Failed') === true);
  expect(row()?.textContent).toContain('Failed');
  expect(row()?.querySelector('.text-pax-danger')?.textContent).toBe('Failed');
  expect(row()?.querySelector('.text-pax-tertiary')?.textContent).toContain('−1 PAX');
}

test(
  token_page_renders_in_a_second_locale_without_English_literals.name,
  token_page_renders_in_a_second_locale_without_English_literals
);
test(network_from_chain_record.name, network_from_chain_record);
test(market_cap_compact_hidden_without_supply.name, market_cap_compact_hidden_without_supply);
test(range_with_sparse_buckets.name, range_with_sparse_buckets);
test(zero_change_has_no_sign.name, zero_change_has_no_sign);
test(
  token_actions_match_home_order_and_receive_keeps_token.name,
  token_actions_match_home_order_and_receive_keeps_token
);
test(
  chart_change_names_selected_range_and_uses_desktop_heights.name,
  chart_change_names_selected_range_and_uses_desktop_heights
);
test(
  token_activity_uses_grouped_kit_rows_and_short_mono_addresses.name,
  token_activity_uses_grouped_kit_rows_and_short_mono_addresses
);
test(
  token_activity_preserves_pending_and_failed_status.name,
  token_activity_preserves_pending_and_failed_status
);
