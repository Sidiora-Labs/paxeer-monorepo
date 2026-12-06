// @vitest-environment jsdom
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { parseWalletReadRequest, walletReadResponseHeaders } from '@/lib/wallet-read-contract';
import { initBlockscout } from '@/lib/data';
import { calculateWalletDailyChange, nativeValueHistory } from '@/lib/data/facades/wallet';
import { fetchPaxDayPrice, fetchPortfolioValueHistory } from '@/lib/api';
import { ValueChartCard } from '@/widgets/portfolio/PortfolioSide';
import { queryKeys } from './keys';
import { usePortfolioValueQuery } from './portfolioValue';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ADDRESS = '0x00000000000000000000000000000000000000dd';
const BALANCE_HISTORY_PATH = `/wallet/api/wallet/api/v2/addresses/${ADDRESS}/coin-balance-history-by-day`;
const PRICE_HISTORY_PATH = '/wallet/api/candle/pax/history';
const networkFetch = globalThis.fetch;
let server: Server;
let origin: string;
let client: QueryClient;
let container: HTMLDivElement;
let root: Root | null;
let balanceHistoryStatus: number;
let empty: boolean;
let historyStatus: number;
let barrier: Promise<void> | undefined;
let requests: URL[];
let observed: ReturnType<typeof usePortfolioValueQuery> | undefined;
const today = new Date().toISOString().slice(0, 10);
const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const balances = {
  days: 2,
  items: [
    { date: yesterday, value: '2000000000000000000' },
    { date: today, value: '3000000000000000000' },
  ],
};
const dailyPrices = [
  { timestamp: Date.parse(yesterday), close: 2 },
  { timestamp: Date.parse(today), close: 3 },
];

beforeEach(async () => {
  balanceHistoryStatus = 200;
  historyStatus = 200;
  empty = false;
  barrier = undefined;
  requests = [];
  observed = undefined;
  root = null;
  server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    requests.push(url);
    response.setHeader('content-type', 'application/json');
    if (url.pathname !== PRICE_HISTORY_PATH) {
      const read = parseWalletReadRequest(url);
      for (const [key, value] of Object.entries(walletReadResponseHeaders(read)))
        response.setHeader(key, value);
    }
    if (url.pathname === BALANCE_HISTORY_PATH) {
      await barrier;
      response.statusCode = balanceHistoryStatus;
      response.end(
        JSON.stringify(
          balanceHistoryStatus === 200
            ? empty
              ? { days: 0, items: [] }
              : balances
            : { message: 'Value history unavailable' }
        )
      );
    } else if (url.pathname === PRICE_HISTORY_PATH) {
      response.statusCode = historyStatus;
      const points =
        url.searchParams.get('resolution') === '60'
          ? [
              { timestamp: Math.floor((Date.now() - 86400000) / 1000) * 1000, close: 2 },
              { timestamp: Date.now(), close: 3 },
            ]
          : dailyPrices;
      response.end(
        JSON.stringify({
          s: historyStatus === 200 ? 'ok' : 'error',
          t: points.map((point) => point.timestamp / 1000),
          o: points.map((point) => point.close),
          h: points.map((point) => point.close),
          l: points.map((point) => point.close),
          c: points.map((point) => point.close),
          v: points.map(() => 0),
        })
      );
    } else {
      response.statusCode = 404;
      response.end(JSON.stringify({ message: 'Not found' }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw new Error('Value history server did not bind');
  origin = `http://127.0.0.1:${bound.port}`;
  globalThis.fetch = (input, options) => {
    const url = new URL(
      typeof input === 'string' || input instanceof URL ? input : input.url,
      window.location.origin
    );
    if (url.origin !== window.location.origin && url.origin !== origin)
      throw new Error('Value history reads must use the local service');
    return networkFetch(new URL(url.pathname + url.search, origin), options);
  };
  initBlockscout({ baseUrl: `${origin}/wallet/api/wallet` });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  client.clear();
  container.remove();
  globalThis.fetch = networkFetch;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
});

function Probe() {
  observed = usePortfolioValueQuery(ADDRESS, '30d');
  return null;
}

async function mount(card = false) {
  await act(async () => {
    root ??= createRoot(container);
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(card ? ValueChartCard : Probe, { address: ADDRESS }),
      })
    );
  });
}

async function until(check: () => boolean) {
  await expect
    .poll(
      async () => {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
        return check();
      },
      { timeout: 3000 }
    )
    .toBe(true);
}

async function portfolio_value_query_ready_empty_and_error_states() {
  await mount();
  await until(() => observed?.isSuccess === true);
  expect(observed?.data).toEqual({
    source: 'native',
    points: [
      { timestamp: Date.parse(yesterday), value: 4 },
      { timestamp: Date.parse(today), value: 9 },
    ],
  });
  expect(requests[0].searchParams.get('chain_id')).toBe('125');
  empty = true;
  await act(async () => {
    await observed!.refetch();
  });
  expect(observed?.isSuccess).toBe(true);
  await until(() => observed?.data?.points.length === 0);
  expect(observed?.data?.points).toEqual([]);
  balanceHistoryStatus = 503;
  await act(async () => {
    await observed!.refetch();
  });
  await until(() => observed?.isError === true);
  expect(observed?.isError).toBe(true);
  expect(requests.some((request) => request.pathname === BALANCE_HISTORY_PATH)).toBe(true);
  expect(requests.some((request) => request.pathname.includes('api/v1/portfolio'))).toBe(false);
}

async function portfolio_value_uses_daily_native_history_from_served_reads() {
  const value = await fetchPortfolioValueHistory(ADDRESS, 'all');
  expect(value).toEqual({
    source: 'native',
    points: [
      { timestamp: Date.parse(yesterday), value: 4 },
      { timestamp: Date.parse(today), value: 9 },
    ],
  });
  expect(requests.map((request) => request.pathname)).toEqual([
    BALANCE_HISTORY_PATH,
    PRICE_HISTORY_PATH,
  ]);
  expect(
    requests
      .find((request) => request.pathname === PRICE_HISTORY_PATH)
      ?.searchParams.get('resolution')
  ).toBe('1440');
  empty = true;
  expect(await fetchPortfolioValueHistory(ADDRESS, '1d')).toEqual({ source: 'native', points: [] });
  empty = false;
  historyStatus = 503;
  await expect(fetchPortfolioValueHistory(ADDRESS, '30d')).rejects.toThrow('History API 503');
  expect(() => nativeValueHistory(balances, [dailyPrices[1]])).toThrow('matching daily price');
}

async function daily_change_from_price_24_hours_ago() {
  const previous = await fetchPaxDayPrice();
  expect(previous).toBe(2);
  const change = calculateWalletDailyChange('2000000000000000000', 3, previous, [
    { balance_raw: '4', decimals: 0, price_usd: '5', price_usd_24h: '4' },
    { balance_raw: '8', decimals: 0, price_usd: null },
    { balance_raw: '9000000000000000000', decimals: 0, decimals_known: false, price_usd: '1' },
  ]);
  expect(change).toEqual({ usd: '6', percent: '30', excluded: 2 });
  expect(calculateWalletDailyChange('1000000000000000000', 1, previous, [])).toEqual({
    usd: '-1',
    percent: '-50',
    excluded: 0,
  });
  expect(calculateWalletDailyChange('1000000000000000000', 2, previous, [])).toEqual({
    usd: '0',
    percent: '0',
    excluded: 0,
  });
  expect(calculateWalletDailyChange('1000000000000000000', null, previous, []).usd).toBeNull();
}

async function value_card_loading_ready_empty_error_and_retry() {
  let release: () => void = () => {};
  barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  await mount(true);
  expect(container.querySelector('[data-region-state="loading"]')).not.toBeNull();
  release();
  await until(() => !!container.querySelector('[data-region-state="ready"]'));
  expect(container.querySelector('.h-plot-desktop-narrow svg')).not.toBeNull();
  expect([...container.querySelectorAll('[role="radio"]')].map((item) => item.textContent)).toEqual(
    ['1D', '1W', '1M', '1Y', 'All']
  );
  await act(async () => {
    container.querySelectorAll<HTMLButtonElement>('[role="radio"]')[4].click();
  });
  await until(
    () => requests.filter((request) => request.pathname === PRICE_HISTORY_PATH).length === 2
  );
  await until(() => !!container.querySelector('[data-region-state="ready"]'));
  balanceHistoryStatus = 503;
  await act(async () => {
    await client.invalidateQueries({ queryKey: queryKeys.portfolioChart(ADDRESS, 'all') });
  });
  await until(() => !!container.querySelector('[data-region-state="error"]'));
  expect(container.textContent).toContain('Value history did not load.');
  empty = true;
  balanceHistoryStatus = 200;
  await act(async () => {
    [...container.querySelectorAll('button')]
      .find((item) => item.textContent === 'Try again')!
      .click();
  });
  await until(() => !!container.querySelector('[data-region-state="empty"]'));
  expect(container.textContent).toContain('No value history yet');
}

test(
  portfolio_value_query_ready_empty_and_error_states.name,
  portfolio_value_query_ready_empty_and_error_states
);
test(
  portfolio_value_uses_daily_native_history_from_served_reads.name,
  portfolio_value_uses_daily_native_history_from_served_reads
);
test(daily_change_from_price_24_hours_ago.name, daily_change_from_price_24_hours_ago);
test(
  value_card_loading_ready_empty_error_and_retry.name,
  value_card_loading_ready_empty_error_and_retry
);

async function value_history_request_path_is_exact() {
  await fetchPortfolioValueHistory(ADDRESS, '30d');
  expect(requests.map((request) => request.pathname)).toEqual([
    BALANCE_HISTORY_PATH,
    PRICE_HISTORY_PATH,
  ]);
  expect(requests.some((request) => request.pathname.includes('api/v1/portfolio'))).toBe(false);
  expect(requests[0].searchParams.get('chain_id')).toBe('125');
  expect(requests[1].searchParams.get('symbol')).toBe('PAX');
  expect(requests[1].searchParams.get('resolution')).toBe('1440');
  expect(requests[1].searchParams.get('countback')).toBe('31');
}

async function value_history_failing_read_rejects_and_empty_history_is_empty() {
  balanceHistoryStatus = 400;
  await expect(fetchPortfolioValueHistory(ADDRESS, '30d')).rejects.toThrow('Blockscout API 400');
  await mount(true);
  await until(() => !!container.querySelector('[data-region-state="unavailable"]'));
  expect(container.textContent).toContain('Value history did not load.');
  const retry = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Try again'
  );
  expect(retry).toBeDefined();
  balanceHistoryStatus = 200;
  empty = true;
  await act(async () => retry!.click());
  await until(() => !!container.querySelector('[data-region-state="empty"]'));
  expect(container.textContent).toContain('No value history yet');
  await expect(fetchPortfolioValueHistory(ADDRESS, '30d')).resolves.toEqual({
    source: 'native',
    points: [],
  });
  expect(requests.map((request) => request.pathname)).toEqual(Array(4).fill(BALANCE_HISTORY_PATH));
}

test(value_history_request_path_is_exact.name, value_history_request_path_is_exact);
test(
  value_history_failing_read_rejects_and_empty_history_is_empty.name,
  value_history_failing_read_rejects_and_empty_history_is_empty
);
