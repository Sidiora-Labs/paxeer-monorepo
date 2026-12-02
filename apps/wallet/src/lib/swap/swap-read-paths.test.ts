import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { expect, test, vi } from 'vitest';
import { SWAP_READ_PATHS, swapReadUrl } from './network';

function swapReadRouteFile(key: keyof typeof SWAP_READ_PATHS): string {
  return path.resolve(
    __dirname,
    '../../app',
    SWAP_READ_PATHS[key].slice('/wallet/'.length),
    key === 'indexerUrl' ? '[...path]/route.ts' : 'route.ts'
  );
}

async function swap_read_paths_name_route_files_of_the_app() {
  expect(SWAP_READ_PATHS).toEqual({
    indexerUrl: '/wallet/api/wallet/',
    metadataUrl: '/wallet/api/sidiora/metadata/',
  });
  for (const key of ['indexerUrl', 'metadataUrl'] as const) {
    expect(SWAP_READ_PATHS[key].startsWith('/wallet/')).toBe(true);
    for (const query of ['', '?addresses=0x123', '?page=2&limit=10']) {
      const url = new URL(`${SWAP_READ_PATHS[key]}${query}`, 'https://wallet.example');
      expect(url.pathname.endsWith('/')).toBe(true);
      expect(url.search).toBe(query);
    }
    expect((await stat(swapReadRouteFile(key))).isFile()).toBe(true);
  }
}

async function swap_metadata_path_answers_the_batch_map_through_its_route() {
  const directory = await mkdtemp(path.join(tmpdir(), 'wallet-swap-read-paths-'));
  try {
    vi.stubEnv('RATE_LIMIT_STORE_PATH', path.join(directory, 'rates.json'));
    vi.stubEnv('POOL_METADATA_UPSTREAM_BASE', 'https://metadata.example/service/');
    vi.resetModules();

    const addresses = [`0x${'aB'.repeat(20)}`, `0x${'Cd'.repeat(20)}`];
    const normalized = addresses.map((address) => address.toLowerCase());
    const metadata = {
      [normalized[0]]: { name: 'Amber', symbol: 'AMB', decimals: 18 },
      [normalized[1]]: { name: 'Cedar', symbol: 'CDR', decimals: 6 },
    };
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      return url.pathname.endsWith('/metadata/batch')
        ? Response.json(metadata)
        : Response.json({ error: 'Not found' }, { status: 404 });
    });
    vi.stubGlobal('fetch', fetcher);
    const route: typeof import('../../app/api/sidiora/metadata/route') = await import(
      swapReadRouteFile('metadataUrl')
    );
    const addrList = addresses.join(',');
    const requestUrl = new URL(
      `${SWAP_READ_PATHS.metadataUrl}?addresses=${addrList}`,
      'https://wallet.example'
    );
    const response = await route.GET(new NextRequest(requestUrl));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(metadata);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const upstream = new URL(String(fetcher.mock.calls[0][0]));
    expect(upstream.origin).toBe('https://metadata.example');
    expect(upstream.pathname).toBe('/service/metadata/batch');
    expect([...upstream.searchParams.entries()]).toEqual([['addresses', normalized.join(',')]]);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  }
}

async function swap_view_takes_both_read_paths_from_the_network_module() {
  const widget = await readFile(
    path.resolve(__dirname, '../../widgets/swap/SwapWidget.tsx'),
    'utf8'
  );
  expect(widget).toContain('SWAP_READ_PATHS');
  expect(widget).toContain('indexerUrl: SWAP_READ_PATHS.indexerUrl');
  expect(widget).toContain('metadataUrl: SWAP_READ_PATHS.metadataUrl');
  expect(widget).not.toContain('/wallet/api/');
}

test(swap_read_paths_name_route_files_of_the_app, swap_read_paths_name_route_files_of_the_app);
test(
  swap_metadata_path_answers_the_batch_map_through_its_route,
  swap_metadata_path_answers_the_batch_map_through_its_route
);
test(
  swap_view_takes_both_read_paths_from_the_network_module,
  swap_view_takes_both_read_paths_from_the_network_module
);

function swap_read_urls_end_the_path_before_the_query() {
  for (const base of [SWAP_READ_PATHS.indexerUrl, SWAP_READ_PATHS.metadataUrl]) {
    for (const suffix of ['', '/api/v2/tokens']) {
      const query = new URLSearchParams({ addresses: '0x123,0x456', page: '2' });
      const url = new URL(swapReadUrl(base, suffix, query), 'https://wallet.example');
      expect(url.pathname.endsWith('/')).toBe(true);
      expect(url.pathname).not.toContain('//');
      expect(url.searchParams.get('addresses')).toBe('0x123,0x456');
      expect(url.searchParams.get('page')).toBe('2');
    }
  }
}
test(swap_read_urls_end_the_path_before_the_query, swap_read_urls_end_the_path_before_the_query);
