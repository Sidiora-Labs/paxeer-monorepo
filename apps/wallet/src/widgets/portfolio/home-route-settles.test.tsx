// @vitest-environment jsdom
import { once } from 'node:events';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { NextRequest } from 'next/server';
import { act, useMemo } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { GET } from '@/app/api/wallet/[...path]/route';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import type { ShellRoute } from '@/domains/shell';
import { initBlockscout } from '@/lib/data';
import { en } from '@/lib/locale/messages';
import { queryKeys } from '@/lib/queries/keys';
import { parseWalletReadRequest, walletReadResponseHeaders } from '@/lib/wallet-read-contract';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { KonstaRoot } from '@/theme/KonstaRoot';
import type { Interface } from '@/theme/interface';
import { FrameContext, type FrameInfo, type ShellApi } from '@/widgets/shell/context';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { getShellRoute, registryConfig } from '@/widgets/shell/registerShellRoute';
import { useShell, useShellChrome, useShellCore } from '@/widgets/shell/useShell';
import { setBalanceMasked } from './balanceMask';
import './shell-route';
import '@/widgets/tokenDetail/shell-route';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { account, wallet } = vi.hoisted(() => {
  const account = { address: '0x00000000000000000000000000000000000000dd' };
  return { account, wallet: { activeAccount: account, address: account.address, chainId: 125 } };
});
const upstream = vi.hoisted(() => ({ origin: '' }));

vi.mock('@/lib/read-upstream', () => ({
  get READ_UPSTREAM_BASE() {
    return upstream.origin;
  },
}));

vi.mock('@/providers/WalletProvider', () => ({
  useWalletState: () => wallet,
  useWallet: () => wallet,
}));

const ADDRESS_PATH = `/wallet/api/wallet/api/v2/addresses/${account.address}`;
const BALANCE_HISTORY_PATH = `${ADDRESS_PATH}/coin-balance-history-by-day`;
const NFT_PATH = `${ADDRESS_PATH}/nft`;
const NFT_UPSTREAM_PATH = `/api/v2/addresses/${account.address}/nft`;
const networkFetch = globalThis.fetch;
let server: Server;
let origin: string;
let client: QueryClient;
let root: Root | null;
let container: HTMLDivElement;
let shell: ShellApi;
let historyStatus: number;
let requests: string[];
let unexpectedRequests: string[];
let renders: Map<string, number>;
let nftRequests: URL[];
let respondNfts: (url: URL, response: ServerResponse) => void;

function sendNfts(response: ServerResponse, items: unknown[], next: unknown = null) {
  response.end(JSON.stringify({ items, next_page_params: next }));
}

const routes = new Map(
  (['portfolio', 'token-detail', 'manage-tokens'] as const).map((name) => {
    const definition = getShellRoute(name);
    if (!definition) throw new Error(`Missing wallet route: ${name}`);
    const component = new Proxy(definition.component, {
      apply(target, thisArg, args) {
        const count = (renders.get(name) ?? 0) + 1;
        renders.set(name, count);
        if (count > 20) throw new Error(`Wallet route did not settle: ${name}`);
        return Reflect.apply(target, thisArg, args);
      },
    });
    return [name, component];
  })
);

function Control() {
  shell = useShell();
  return null;
}

function RouteFrame() {
  const core = useShellCore();
  const chrome = useShellChrome();
  const sheet = core.location.sheets.at(-1);
  const frame = (sheet ?? core.location.stacks[core.location.tab]).at(-1)!;
  const info = useMemo<FrameInfo>(
    () => ({
      id: frame.id,
      kind: sheet ? 'sheet-root' : frame.route.name === 'portfolio' ? 'tab-root' : 'pushed',
      isTop: true,
      sheetId: sheet?.[0].id ?? null,
      route: frame.route,
      scrollRef: { current: null },
    }),
    [frame, sheet]
  );
  const Route = routes.get(frame.route.name as 'portfolio' | 'token-detail' | 'manage-tokens');
  if (!Route) throw new Error(`Unexpected wallet route: ${frame.route.name}`);
  return (
    <FrameContext.Provider value={info}>
      <output data-header>{chrome.headers[frame.id]?.title}</output>
      <div data-route={frame.route.name}>
        <Route route={frame.route} />
      </div>
    </FrameContext.Provider>
  );
}

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  setBalanceMasked(false);
  window.history.replaceState(null, '', '/wallet/');
  historyStatus = 200;
  requests = [];
  unexpectedRequests = [];
  renders = new Map();
  nftRequests = [];
  respondNfts = (_url, response) => sendNfts(response, []);
  root = null;
  server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const path = url.pathname;
    response.setHeader('content-type', 'application/json');
    if (path === NFT_UPSTREAM_PATH) {
      nftRequests.push(url);
      expect(request.method).toBe('GET');
      respondNfts(url, response);
      return;
    }
    requests.push(path);
    if (path === NFT_PATH) {
      const result = await GET(new NextRequest(new URL(url.pathname + url.search, origin)), {
        params: Promise.resolve({ path: NFT_UPSTREAM_PATH.slice(1).split('/') }),
      });
      response.writeHead(result.status, Object.fromEntries(result.headers));
      response.end(await result.text());
      return;
    }
    if (path.startsWith('/wallet/api/wallet/')) {
      const read = parseWalletReadRequest(url);
      for (const [key, value] of Object.entries(walletReadResponseHeaders(read)))
        response.setHeader(key, value);
    }
    let body: unknown;
    switch (path) {
      case ADDRESS_PATH:
        body = { hash: account.address, coin_balance: '0', exchange_rate: '1' };
        break;
      case `${ADDRESS_PATH}/token-balances`:
        body = [];
        break;
      case `${ADDRESS_PATH}/counters`:
        body = { transactions_count: '0', token_transfers_count: '0' };
        break;
      case `${ADDRESS_PATH}/transactions`:
      case `${ADDRESS_PATH}/token-transfers`:
        body = { items: [], next_page_params: null };
        break;
      case BALANCE_HISTORY_PATH:
        response.statusCode = historyStatus;
        body = historyStatus === 200 ? { days: 0, items: [] } : { message: 'History unavailable' };
        break;
      case '/wallet/api/wallet/api/v2/stats':
        body = { coin_price: '1' };
        break;
      case '/wallet/api/wallet/api/v2/stats/charts/market':
        body = { available_supply: '1000' };
        break;
      case '/wallet/api/market/pax/price/':
        body = { symbol: 'PAX', price: 1, timestamp: new Date().toISOString() };
        break;
      case '/wallet/api/candle/pax/history':
        body = { s: 'no_data', t: [], o: [], h: [], l: [], c: [], v: [] };
        break;
      default:
        unexpectedRequests.push(path);
        response.statusCode = 404;
        body = { message: 'Not found' };
    }
    response.end(JSON.stringify(body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw new Error('Wallet read server did not bind');
  origin = `http://127.0.0.1:${bound.port}`;
  upstream.origin = origin;
  globalThis.fetch = (input, options) => {
    const url = new URL(
      typeof input === 'string' || input instanceof URL ? input : input.url,
      window.location.origin
    );
    if (url.origin !== window.location.origin && url.origin !== origin)
      throw new Error('Wallet reads must use the local service');
    return networkFetch(new URL(url.pathname + url.search, origin), options);
  };
  initBlockscout({ baseUrl: '/wallet/api/wallet' });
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
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.removeAttribute('data-interface');
  window.history.replaceState(null, '', '/wallet/');
});

async function render(iface: Interface, showRoute: boolean) {
  await act(async () => {
    root ??= createRoot(container);
    root.render(
      <QueryClientProvider client={client}>
        <LocaleProvider>
          <KonstaRoot>
            <ShellProvider config={registryConfig} interface={iface}>
              <Control />
              <ErrorBoundary>{showRoute && <RouteFrame />}</ErrorBoundary>
            </ShellProvider>
          </KonstaRoot>
        </LocaleProvider>
      </QueryClientProvider>
    );
  });
}

async function mount(route: ShellRoute, iface: Interface) {
  document.documentElement.setAttribute('data-interface', iface);
  await render(iface, false);
  await act(async () => shell.navigate(route));
  await render(iface, true);
}

async function settle(name: string) {
  await expect
    .poll(
      async () => {
        await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
        return client.isFetching();
      },
      { timeout: 5_000 }
    )
    .toBe(0);
  const count = renders.get(name)!;
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThanOrEqual(5);
  await act(async () => new Promise((resolve) => setTimeout(resolve, 25)));
  expect(renders.get(name)).toBe(count);
  expect(container.textContent).not.toContain('Something broke');
  expect(container.querySelector(`[data-route="${name}"]`)).not.toBeNull();
  expect(unexpectedRequests).toEqual([]);
  expect(requests.some((path) => path.includes('api/v1/portfolio'))).toBe(false);
  expect(client.getQueryState(queryKeys.portfolio(account.address))?.status).toBe('success');
}

test.each([400, 200])(
  'home_route_settles_with_empty_account_and_failing_value_history (%s)',
  async (status) => {
    historyStatus = status;
    await mount({ name: 'portfolio' }, 'desktop');
    await settle('portfolio');
    expect(container.querySelector('[data-region="total"]')?.textContent).toContain('$0.00');
    const card = container.querySelector(`section[aria-label="${en.portfolio.valueTitle}"]`);
    expect(card).not.toBeNull();
    expect(
      card!.querySelector(`[data-region-state="${status === 400 ? 'unavailable' : 'empty'}"]`)
    ).not.toBeNull();
    expect(requests).toContain(BALANCE_HISTORY_PATH);
    expect(container.querySelector('section[aria-label="Collectibles"]')?.textContent).toContain(
      'No collectibles yet.'
    );
    expect(requests).toContain(NFT_PATH);
    if (status === 400) {
      expect(card!.textContent).toContain('Value history did not load.');
      expect(card!.textContent).toContain(en.portfolio.tryAgain);
    } else {
      expect(card!.textContent).toContain('No value history yet');
    }
  }
);

test('home_route_settles_on_phone_with_empty_account', async () => {
  await mount({ name: 'portfolio' }, 'phone');
  await settle('portfolio');
  expect(container.querySelector('[data-region="total"]')?.textContent).toContain('$0.00');
  expect(container.querySelector(`section[aria-label="${en.portfolio.valueTitle}"]`)).toBeNull();
  expect(requests).not.toContain(BALANCE_HISTORY_PATH);
  expect(container.querySelector('section[aria-label="Collectibles"]')?.textContent).toContain(
    'No collectibles yet.'
  );
  expect(requests).toContain(NFT_PATH);
});

test.each(['phone', 'desktop'] as const)(
  'home collectibles settle after loading, failure, retry and paging (%s)',
  async (iface) => {
    const token = `0x${'22'.repeat(20)}`;
    const image = 'https://raw.githubusercontent.com/Paxeer-Network/brand/main/icon.png';
    const name = '<script>alert(1)</script>';
    const cursor = {
      items_count: '1',
      token_contract_address_hash: token,
      token_id: '1',
      token_type: 'ERC-721',
    };
    const nft = (id: string, title: string, source: string) => ({
      id,
      token: { address_hash: token, name: 'Home collection' },
      metadata: { name: title, image: source },
      animation_url: 'https://untrusted.example/run.html',
      external_app_url: 'javascript:alert(1)',
    });
    let pending: ServerResponse | undefined;
    respondNfts = (_url, response) => {
      pending = response;
    };
    await mount({ name: 'portfolio' }, iface);
    const section = container.querySelector('section[aria-label="Collectibles"]')!;
    expect(section).not.toBeNull();
    expect(section.querySelector('[aria-label="Loading collectibles"]')).not.toBeNull();
    expect(section.getAttribute('aria-busy')).toBe('true');
    expect(section.textContent).not.toContain('No collectibles yet.');
    await expect.poll(() => pending).toBeDefined();
    pending!.writeHead(503).end(JSON.stringify({ message: 'Collectibles unavailable' }));
    await settle('portfolio');
    expect(section.querySelector('[role="alert"]')?.textContent).toContain(
      'Collectibles did not load.'
    );
    expect(section.textContent).not.toContain('No collectibles yet.');
    expect(container.querySelector('[data-region="total"]')?.textContent).toContain('$0.00');

    respondNfts = (url, response) => {
      if (url.searchParams.has('token_id')) {
        sendNfts(response, [
          nft('1', name, image),
          nft('2', 'Second collectible', 'data:image/svg+xml,<svg onload="alert(1)"/>'),
        ]);
      } else sendNfts(response, [nft('1', name, image)], cursor);
    };
    const click = async (label: string) => {
      const button = [...section.querySelectorAll('button')].find(
        (item) => item.textContent === label
      );
      expect(button).toBeDefined();
      await act(async () => button!.click());
      await settle('portfolio');
    };
    await click('Try again');
    expect(section.querySelector('[role="alert"]')).toBeNull();
    expect(section.querySelectorAll('li')).toHaveLength(1);
    expect(section.textContent).toContain(name);
    expect(section.textContent).toContain('Home collection');
    expect(nftRequests).toHaveLength(2);
    await click('Show more');
    expect(section.querySelectorAll('li')).toHaveLength(2);
    expect(section.textContent).toContain('Second collectible');
    expect(section.querySelector('script, iframe, object, embed, video, a, button')).toBeNull();
    expect(section.querySelectorAll('img')).toHaveLength(1);
    expect(section.querySelector('img')?.getAttribute('src')).toBe(
      `/wallet/api/media/?url=${encodeURIComponent(image)}`
    );
    expect(section.querySelector('img')?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(section.querySelector('[aria-label="Image unavailable"]')).not.toBeNull();
    expect(section.getAttribute('aria-busy')).toBe('false');
    expect(nftRequests.map((url) => Object.fromEntries(url.searchParams))).toEqual([
      {},
      {},
      cursor,
    ]);
  }
);

test.each(['phone', 'desktop'] as const)(
  'token_route_and_manage_tokens_settle (%s)',
  async (iface) => {
    await mount({ name: 'token-detail', token: 'pax', symbol: 'PAX' }, iface);
    await settle('token-detail');
    expect(container.querySelector('[data-header]')?.textContent).toBe('Paxeer');
    expect(container.querySelector('section[aria-label="Paxeer"]')).not.toBeNull();
    await act(async () => shell.openSheet({ name: 'manage-tokens' }));
    await settle('manage-tokens');
    expect(container.querySelector('[data-header]')?.textContent).toBe(en.portfolio.manageTokens);
    expect(container.textContent).toContain(en.portfolio.noTokensToManage);
  }
);
