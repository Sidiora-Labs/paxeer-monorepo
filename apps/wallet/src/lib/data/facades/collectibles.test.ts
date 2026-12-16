import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { getWalletCollectibles } from './collectibles';
import { GET, POST } from '@/app/api/wallet/[...path]/route';
import { proxyWalletRead, walletReadRequest } from '@/server/wallet-read-proxy';

const upstream = vi.hoisted(() => ({ origin: '' }));
vi.mock('@/lib/read-upstream', () => ({
  get READ_UPSTREAM_BASE() {
    return upstream.origin;
  },
}));

const ADDRESS = `0x${'11'.repeat(20)}`;
const TOKEN = `0x${'22'.repeat(20)}`;
const PATH = `/api/v2/addresses/${ADDRESS}/nft`;
const CURSOR = {
  items_count: '50',
  token_contract_address_hash: TOKEN,
  token_id: '9',
  token_type: 'ERC-721',
};
const IMAGE = 'https://raw.githubusercontent.com/Paxeer-Network/brand/main/icon.png';
const nft = (id: string) => ({
  id,
  token: { address_hash: TOKEN, name: 'Test collection' },
  metadata: { name: `Collectible ${id}` },
  image_url: IMAGE,
});
const networkFetch = globalThis.fetch;
let server: Server;
let requests: URL[];
let status: number;
let body: unknown;

beforeEach(async () => {
  requests = [];
  status = 200;
  body = undefined;
  server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', upstream.origin);
      if (url.pathname.startsWith('/wallet/api/wallet/')) {
        const result = await GET(new NextRequest(url), {
          params: Promise.resolve({
            path: url.pathname.slice('/wallet/api/wallet/'.length).split('/'),
          }),
        });
        response.writeHead(result.status, Object.fromEntries(result.headers));
        response.end(await result.text());
        return;
      }
      requests.push(url);
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify(
          body ??
            (url.searchParams.has('token_id')
              ? { items: [nft('10')], next_page_params: null }
              : { items: [nft('9')], next_page_params: CURSOR })
        )
      );
    } catch {
      response.writeHead(500).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw new Error('Collectibles service did not bind');
  upstream.origin = `http://127.0.0.1:${bound.port}`;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' || input instanceof URL ? input : input.url,
      upstream.origin
    );
    if (url.origin !== upstream.origin) throw new Error('Unexpected collectibles origin');
    return networkFetch(input instanceof Request ? input : url, init);
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
});

test('reads two explorer pages through the real wallet route and consumes chain identity', async () => {
  const first = await getWalletCollectibles(ADDRESS);
  expect(first.items).toEqual([
    {
      id: `${TOKEN}:9`,
      tokenId: '9',
      collectionAddress: TOKEN,
      name: 'Collectible 9',
      collection: 'Test collection',
      image: `/wallet/api/media/?url=${encodeURIComponent(IMAGE)}`,
    },
  ]);
  expect(first.next_page_params).toEqual(CURSOR);
  const second = await getWalletCollectibles(ADDRESS, first.next_page_params);
  expect(second.items.map((item) => item.tokenId)).toEqual(['10']);
  expect(second.next_page_params).toBeNull();
  expect(requests.map((url) => url.pathname)).toEqual([PATH, PATH]);
  expect([...requests[0].searchParams]).toEqual([]);
  expect(Object.fromEntries(requests[1].searchParams)).toEqual(CURSOR);
});

test('named NFT proxy binds only the explorer address path, strips credentials and acknowledges chain 125', async () => {
  const url = new URL(`/wallet/api/wallet${PATH}?chain_id=125&fresh=true`, upstream.origin);
  for (const [key, value] of Object.entries(CURSOR)) url.searchParams.set(key, value);
  const incoming = new NextRequest(url, {
    headers: { Authorization: 'Bearer not-forwarded', Cookie: 'private=not-forwarded' },
  });
  const outgoing = walletReadRequest(incoming, 'address-nfts', { address: ADDRESS });
  expect(new URL(outgoing.url).pathname).toBe(PATH);
  expect(Object.fromEntries(new URL(outgoing.url).searchParams)).toEqual(CURSOR);
  expect([...outgoing.headers]).toEqual([['accept', 'application/json']]);
  expect(outgoing.credentials).toBe('omit');
  expect(outgoing.redirect).toBe('error');
  const result = await proxyWalletRead(incoming, 'address-nfts', { address: ADDRESS });
  expect(result.status).toBe(200);
  expect(result.headers.get('x-wallet-chain-id')).toBe('125');
  expect(result.headers.get('x-wallet-cache-mode')).toBe('bypass');
  expect(await result.json()).toMatchObject({ items: [{ id: '10' }], next_page_params: null });
});

test.each([
  '',
  'chain_id=1',
  'chain_id=1000000001',
  'chain_id=125&chain_id=125',
  'chain_id=125&url=https://invalid.example',
  'chain_id=125&token_id=1&token_id=2',
])('named proxy rejects invalid identity or query: %s', async (query) => {
  const result = await proxyWalletRead(
    new NextRequest(`${upstream.origin}/wallet/api/wallet${PATH}?${query}`),
    'address-nfts',
    { address: ADDRESS }
  );
  expect(result.status).toBe(400);
  expect(requests).toEqual([]);
});

test('both proxy paths refuse writes and the served path refuses another chain', async () => {
  expect(
    (
      await proxyWalletRead(
        new NextRequest(`${upstream.origin}/wallet/api/wallet${PATH}?chain_id=125`, {
          method: 'POST',
        }),
        'address-nfts',
        { address: ADDRESS }
      )
    ).status
  ).toBe(405);
  expect(POST().status).toBe(405);
  const result = await GET(
    new NextRequest(`${upstream.origin}/wallet/api/wallet${PATH}?chain_id=1000000001`),
    { params: Promise.resolve({ path: PATH.slice(1).split('/') }) }
  );
  expect(result.status).toBe(400);
  expect(requests).toEqual([]);
});

test.each([
  ['items_count', '-1'],
  ['items_count', '1.5'],
  ['items_count', '10000000000'],
  ['token_contract_address_hash', '../tokens'],
  ['token_id', ''],
  ['token_id', '1e10'],
  ['token_id', '1'.repeat(79)],
  ['token_type', 'ERC-20'],
])('NFT proxy refuses malformed cursor %s=%s before fetching', async (key, value) => {
  const url = new URL(`/wallet/api/wallet${PATH}?chain_id=125`, upstream.origin);
  url.searchParams.set(key, value);
  const result = await proxyWalletRead(new NextRequest(url), 'address-nfts', {
    address: ADDRESS,
  });
  expect(result.status).toBe(400);
  expect(await result.json()).toMatchObject({ error: { code: 'QUERY_INVALID' } });
  expect(requests).toEqual([]);
});

test('NFT proxy preserves large token IDs without rounding', async () => {
  const tokenId = (2n ** 256n - 1n).toString();
  const url = new URL(`/wallet/api/wallet${PATH}?chain_id=125`, upstream.origin);
  url.searchParams.set('token_id', tokenId);
  url.searchParams.set('token_type', 'ERC-1155');
  const result = await proxyWalletRead(new NextRequest(url), 'address-nfts', {
    address: ADDRESS,
  });
  expect(result.status).toBe(200);
  expect(requests).toHaveLength(1);
  expect(requests[0].searchParams.get('token_id')).toBe(tokenId);
  expect(requests[0].searchParams.get('token_type')).toBe('ERC-1155');
});

test('invalid addresses, chains and reserved cursor fields never issue a read', async () => {
  await expect(getWalletCollectibles('../admin')).rejects.toThrow('address');
  await expect(getWalletCollectibles(ADDRESS, null, { chainId: 1 })).rejects.toThrow('network');
  await expect(getWalletCollectibles(ADDRESS, { chain_id: '125' })).rejects.toThrow('pagination');
  expect(requests).toEqual([]);
});

test('keeps empty, failed, malformed and non-advancing pages distinct', async () => {
  body = { items: [], next_page_params: null };
  expect(await getWalletCollectibles(ADDRESS, null, { fresh: true })).toEqual(body);
  status = 503;
  await expect(getWalletCollectibles(ADDRESS, null, { fresh: true })).rejects.toThrow('503');
  status = 200;
  body = { items: null, next_page_params: null };
  await expect(getWalletCollectibles(ADDRESS, null, { fresh: true })).rejects.toThrow('response');
  body = { items: [], next_page_params: CURSOR };
  await expect(getWalletCollectibles(ADDRESS, CURSOR, { fresh: true })).rejects.toThrow('advance');
});

test.each([
  'javascript:alert(1)',
  'data:image/svg+xml,<svg onload="alert(1)"/>',
  '/wallet/api/read',
  '//untrusted.example/image.png',
  'https://untrusted.example/image.png',
])('untrusted media cannot select a resource: %s', async (source) => {
  body = {
    items: [
      {
        ...nft('9'),
        image_url: source,
        metadata: { name: '<script>text only</script>', image: source },
        animation_url: 'https://untrusted.example/run.html',
      },
    ],
    next_page_params: null,
  };
  const result = await getWalletCollectibles(ADDRESS, null, { fresh: true });
  expect(result.items[0].image).toBeNull();
  expect(result.items[0].name).toBe('<script>text only</script>');
});

test('missing metadata uses token identity and collection address', async () => {
  body = {
    items: [{ id: '9007199254740993', token: { address_hash: TOKEN }, metadata: null }],
    next_page_params: null,
  };
  const result = await getWalletCollectibles(ADDRESS);
  expect(result.items[0]).toMatchObject({
    name: '#9007199254740993',
    collection: TOKEN,
    image: null,
  });
});
