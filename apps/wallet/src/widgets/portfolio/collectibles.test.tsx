// @vitest-environment jsdom
import { once } from 'node:events';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { parseWalletReadRequest, walletReadResponseHeaders } from '@/lib/wallet-read-contract';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { KonstaRoot } from '@/theme/KonstaRoot';
import { Collectibles } from './Collectibles';
import { PortfolioWidget } from './PortfolioWidget';

const wallet = vi.hoisted(() => ({
  activeAccount: { address: `0x${'11'.repeat(20)}` },
  chainId: 125,
}));
vi.mock('@/providers/WalletProvider', () => ({
  useWalletState: () => wallet,
  useWallet: () => wallet,
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ADDRESS = wallet.activeAccount.address;
const OTHER = `0x${'33'.repeat(20)}`;
const TOKEN = `0x${'22'.repeat(20)}`;
const IMAGE = 'https://raw.githubusercontent.com/Paxeer-Network/brand/main/icon.png';
const CURSOR = {
  items_count: '1',
  token_contract_address_hash: TOKEN,
  token_id: '1',
  token_type: 'ERC-721',
};
const nft = (id: string, name = `Collectible ${id}`) => ({
  id,
  token: { address_hash: TOKEN, name: 'Test collection' },
  metadata: { name },
  image_url: IMAGE,
});
const page = (items: unknown[] = [], next: unknown = null) => ({ items, next_page_params: next });
const networkFetch = globalThis.fetch;
let server: Server;
let origin: string;
let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
let requests: URL[];
let respond: (url: URL, response: ServerResponse) => void;

function send(response: ServerResponse, body: unknown, status = 200) {
  response.statusCode = status;
  response.end(JSON.stringify(body));
}

beforeEach(async () => {
  requests = [];
  respond = (_url, response) => send(response, page());
  server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', origin);
    response.setHeader('content-type', 'application/json');
    if (/\/addresses\/[^/]+\/nft$/.test(url.pathname)) {
      requests.push(url);
      for (const [key, value] of Object.entries(
        walletReadResponseHeaders(parseWalletReadRequest(url))
      ))
        response.setHeader(key, value);
      respond(url, response);
    } else send(response, { error: 'Unavailable' }, 503);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw new Error('Collectibles service did not bind');
  origin = `http://127.0.0.1:${bound.port}`;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' || input instanceof URL ? input : input.url,
      window.location.origin
    );
    if (url.origin !== window.location.origin) throw new Error('Unexpected collectibles origin');
    return networkFetch(new URL(url.pathname + url.search, origin), init);
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-interface');
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
});

async function render(address: string | undefined = ADDRESS, chainId = 125, home = false) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <LocaleProvider>
          <KonstaRoot>
            {home ? (
              <PortfolioWidget onNavigate={() => {}} />
            ) : (
              <Collectibles address={address} chainId={chainId} />
            )}
          </KonstaRoot>
        </LocaleProvider>
      </QueryClientProvider>
    )
  );
}

async function until(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    assertion();
  });
}

function section() {
  return container.querySelector('section[aria-label="Collectibles"]')!;
}
async function click(label: string) {
  const button = [...section().querySelectorAll('button')].find(
    (item) => item.textContent === label
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

test('shows loading before the empty result', async () => {
  let pending: ServerResponse | undefined;
  respond = (_url, response) => {
    pending = response;
  };
  await render();
  expect(section().querySelector('[aria-label="Loading collectibles"]')).not.toBeNull();
  expect(section().textContent).not.toContain('No collectibles yet.');
  await until(() => expect(pending).toBeDefined());
  send(pending!, page());
  await until(() => expect(section().textContent).toContain('No collectibles yet.'));
  expect(section().getAttribute('aria-busy')).toBe('false');
});

test('failed reads show a retry and never an empty success', async () => {
  respond = (_url, response) => send(response, { error: 'Unavailable' }, 503);
  await render();
  await until(() =>
    expect(section().querySelector('[role="alert"]')?.textContent).toContain(
      'Collectibles did not load.'
    )
  );
  expect(section().textContent).not.toContain('No collectibles yet.');
  respond = (_url, response) => send(response, page([nft('1')]));
  await click('Try again');
  await until(() => expect(section().textContent).toContain('Collectible 1'));
  expect(section().querySelector('[role="alert"]')).toBeNull();
});

test('lists names, collections and proxied images without NFT actions or active metadata', async () => {
  const name = '<script>alert(1)</script>';
  respond = (_url, response) =>
    send(
      response,
      page([
        {
          ...nft('1', name),
          animation_url: 'https://untrusted.example/run.html',
          external_app_url: 'javascript:alert(1)',
        },
        { ...nft('2'), image_url: 'data:image/svg+xml,<svg onload="alert(1)"/>' },
      ])
    );
  await render();
  await until(() => expect(section().querySelectorAll('li')).toHaveLength(2));
  expect(section().textContent).toContain(name);
  expect(section().textContent).toContain('Test collection');
  expect(section().querySelector('script, iframe, object, embed, video, a, button')).toBeNull();
  const image = section().querySelector('img')!;
  expect(image.getAttribute('src')).toBe(`/wallet/api/media/?url=${encodeURIComponent(IMAGE)}`);
  expect(image.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(section().querySelectorAll('[aria-label="Image unavailable"]')).toHaveLength(1);
  await act(async () => image.dispatchEvent(new Event('error')));
  expect(section().querySelectorAll('[aria-label="Image unavailable"]')).toHaveLength(2);
});

test('pages on demand, preserves rows on failure and retries the same cursor', async () => {
  let fail = true;
  respond = (url, response) => {
    if (!url.searchParams.has('token_id')) send(response, page([nft('1')], CURSOR));
    else if (fail) send(response, { error: 'Unavailable' }, 503);
    else send(response, page([nft('1'), nft('2')]));
  };
  await render();
  await until(() => expect(section().textContent).toContain('Show more'));
  expect(requests).toHaveLength(1);
  await click('Show more');
  await until(() => expect(section().querySelector('[role="alert"]')).not.toBeNull());
  expect(section().textContent).toContain('Collectible 1');
  fail = false;
  await click('Try again');
  await until(() => expect(section().querySelectorAll('li')).toHaveLength(2));
  expect(section().textContent).not.toContain('Show more');
  expect(requests.slice(1).map((url) => url.searchParams.get('token_id'))).toEqual(['1', '1']);
});

test('an account switch ignores a late response from the previous account', async () => {
  let pending: ServerResponse | undefined;
  respond = (url, response) => {
    if (url.pathname.includes(ADDRESS)) pending = response;
    else send(response, page([nft('2', 'Other account collectible')]));
  };
  await render();
  await until(() => expect(pending).toBeDefined());
  await render(OTHER);
  await until(() => expect(section().textContent).toContain('Other account collectible'));
  send(pending!, page([nft('1', 'Previous account collectible')]));
  await until(() => expect(client.isFetching()).toBe(0));
  expect(section().textContent).not.toContain('Previous account collectible');
  await render(OTHER, 1000000001);
  expect(section().textContent).toContain('unavailable on this network');
  expect(section().textContent).not.toContain('Other account collectible');
  expect(requests).toHaveLength(2);
});

test('stops a pagination cycle, retains collectibles and can reload after recovery', async () => {
  const secondCursor = { ...CURSOR, token_id: '2' };
  respond = (url, response) => {
    const tokenId = url.searchParams.get('token_id');
    if (tokenId === null) send(response, page([nft('1')], CURSOR));
    else if (tokenId === '1') send(response, page([nft('2')], secondCursor));
    else {
      const repeated = Object.fromEntries(Object.entries(CURSOR).reverse());
      send(response, page([nft('3')], repeated));
    }
  };
  await render();
  await until(() => expect(section().querySelectorAll('li')).toHaveLength(1));
  await click('Show more');
  await until(() => expect(section().querySelectorAll('li')).toHaveLength(2));
  await click('Show more');
  await until(() => expect(section().querySelectorAll('li')).toHaveLength(3));
  expect(section().querySelector('[role="alert"]')?.textContent).toContain(
    'More collectibles did not load.'
  );
  expect(section().textContent).not.toContain('Show more');
  expect(requests.map((url) => url.searchParams.get('token_id'))).toEqual([null, '1', '2']);

  respond = (_url, response) => send(response, page([nft('4')]));
  await click('Try again');
  await until(() => expect(section().textContent).toContain('Collectible 4'));
  expect(section().querySelectorAll('li')).toHaveLength(1);
  expect(section().querySelector('[role="alert"]')).toBeNull();
  expect(section().textContent).not.toContain('Show more');
  expect(requests).toHaveLength(4);
});

test('an empty intermediate page still offers the next page without claiming an empty account', async () => {
  respond = (url, response) => {
    if (!url.searchParams.has('token_id')) send(response, page([], CURSOR));
    else send(response, page([nft('2')]));
  };
  await render();
  await until(() => expect(section().textContent).toContain('Show more'));
  expect(section().textContent).toContain('No collectibles on this page.');
  expect(section().textContent).not.toContain('No collectibles yet.');
  await click('Show more');
  await until(() => expect(section().textContent).toContain('Collectible 2'));
  expect(section().textContent).not.toContain('Show more');
  expect(requests).toHaveLength(2);
});

test('a disconnected account does not request NFTs', async () => {
  await render('');
  expect(section().textContent).toContain('Connect an account');
  expect(requests).toEqual([]);
});

test.each(['phone', 'desktop'])(
  'home includes collectibles on %s even when balances fail',
  async (iface) => {
    document.documentElement.setAttribute('data-interface', iface);
    respond = (_url, response) => send(response, page([nft('1')]));
    await render(ADDRESS, 125, true);
    await until(() => expect(section()?.textContent).toContain('Collectible 1'));
    expect(requests[0].pathname).toBe(`/wallet/api/wallet/api/v2/addresses/${ADDRESS}/nft`);
    expect(requests[0].searchParams.get('chain_id')).toBe('125');
  }
);
