import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

const variables = [
  'POOL_RANKING_UPSTREAM_BASE',
  'POOL_STATS_UPSTREAM_BASE',
  'POOL_CHARTS_UPSTREAM_BASE',
  'POOL_METADATA_UPSTREAM_BASE',
  'SIDIORA_SDK_UPSTREAM',
] as const;
const token = `0x${'a'.repeat(40)}`;
const history = { s: 'ok', t: [100], o: [2], h: [4], l: [1], c: [3], v: [10] };
let directory: string;
let sdkGet: typeof import('./[...path]/route').GET;
let metadataGet: typeof import('../sidiora/metadata/route').GET;
let logoGet: typeof import('../sidiora/logo/[...path]/route').GET;

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'wallet-pool-routes-'));
  vi.stubEnv('RATE_LIMIT_STORE_PATH', path.join(directory, 'rates.json'));
  vi.resetModules();
  sdkGet = (await import('./[...path]/route')).GET;
  metadataGet = (await import('../sidiora/metadata/route')).GET;
  logoGet = (await import('../sidiora/logo/[...path]/route')).GET;
});

beforeEach(() => {
  for (const variable of variables) vi.stubEnv(variable, undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

function sdkRead(segments: string[], query = '') {
  return sdkGet(
    new NextRequest(`https://wallet.example/wallet/api/sdk/${segments.join('/')}${query}`),
    {
      params: Promise.resolve({ path: segments }),
    }
  );
}

function metadataRead() {
  return metadataGet(
    new NextRequest(`https://wallet.example/wallet/api/sidiora/metadata?addresses=${token}`)
  );
}

function logoRead() {
  return logoGet(new NextRequest(`https://wallet.example/wallet/api/sidiora/logo/${token}.png`), {
    params: Promise.resolve({ path: [`${token}.png`] }),
  });
}

async function pool_route_reads_each_kind_from_its_own_base() {
  const bases = [
    'https://ranking.example/service/',
    'https://stats.example/service/',
    'https://charts.example/service/',
    'https://metadata.example/service/',
  ];
  variables.slice(0, 4).forEach((variable, index) => vi.stubEnv(variable, bases[index]));
  vi.stubEnv('SIDIORA_SDK_UPSTREAM', 'https://shared.example/sdk/');
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ items: [] }));
  vi.stubGlobal('fetch', fetcher);
  const reads = [
    {
      segments: ['ranking', 'rankings', 'trending'],
      query: '?limit=20&offset=5',
      rest: 'v2/rankings/trending',
    },
    { segments: ['stats', 'stats', 'batch'], query: `?pools=${token}`, rest: 'stats/batch' },
    { segments: ['candles', 'config'], query: '', rest: 'config' },
    {
      segments: ['metadata', 'metadata', `${token}.json`],
      query: '',
      rest: `metadata/${token}.json`,
    },
  ];
  for (const [index, read] of reads.entries()) {
    if (index === 0) {
      const watermark = {
        chainId: '125',
        height: '10',
        blockHash: `0x${'b'.repeat(64)}`,
        projectionRevision: '1',
        observedAt: '2026-01-01T00:00:00.000Z',
        integrity: 'healthy',
      };
      fetcher.mockResolvedValueOnce(
        Response.json({
          data: {
            snapshot: {
              category: 'trending',
              computedAt: '2026-01-01T00:00:00.000Z',
              modelVersion: 'model-1',
              snapshotId: '00000000-0000-4000-8000-000000000001',
              totalEligible: '0',
              truncated: false,
              replace: true,
              watermark,
              items: [],
            },
          },
          generatedAt: '2026-01-01T00:00:00.000Z',
          nextCursor: null,
          quality: 'partial',
          requestId: '00000000-0000-4000-8000-000000000002',
          revision: '1',
          watermark,
        })
      );
    }
    const response = await sdkRead(read.segments, read.query);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(
      index === 0
        ? {
            category: 'trending',
            items: [],
            total: 0,
            limit: 20,
            offset: 5,
            quality: 'partial',
          }
        : { items: [] }
    );
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
      `${bases[index]}${read.rest}${index === 0 ? '?limit=25' : read.query}`
    );
    expect(fetcher.mock.calls.at(-1)?.[1]).toMatchObject({
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
    });
    vi.stubEnv(variables[index], undefined);
    const fallback = await sdkRead(read.segments, read.query);
    expect(fallback.status).toBe(200);
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
      `https://shared.example/sdk/${read.segments.join('/')}${read.query}`
    );
  }
  const holders = await sdkRead(['stats', 'stats', token, 'holders', 'distribution']);
  expect(holders.status).toBe(200);
  expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
    `https://shared.example/sdk/stats/stats/${token}/holders/distribution`
  );
  vi.stubEnv('POOL_STATS_UPSTREAM_BASE', bases[1]);
  expect((await sdkRead(['stats', 'stats', token, 'holders', 'distribution'])).status).toBe(200);
  expect(fetcher.mock.calls.at(-1)?.[0]).toBe(`${bases[1]}stats/${token}/holders/distribution`);

  for (const dedicated of [true, false]) {
    vi.stubEnv('POOL_METADATA_UPSTREAM_BASE', dedicated ? bases[3] : undefined);
    const base = dedicated ? bases[3] : 'https://shared.example/sdk/metadata/';
    expect((await metadataRead()).status).toBe(200);
    expect(String(fetcher.mock.calls.at(-1)?.[0])).toBe(`${base}metadata/batch?addresses=${token}`);
    fetcher.mockResolvedValueOnce(
      new Response(new Uint8Array([137, 80, 78, 71]), {
        headers: { 'Content-Type': 'image/png' },
      })
    );
    const logo = await logoRead();
    expect(logo.status).toBe(200);
    expect(new Uint8Array(await logo.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]));
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(`${base}logo/${token}.png`);
  }
}

async function pool_route_reads_chart_history_from_the_path_of_version_2() {
  vi.stubEnv('POOL_CHARTS_UPSTREAM_BASE', 'https://charts.example/prefix/');
  const query = `?symbol=${token}&from=1&to=200&resolution=60&countback=20`;
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({ ...history, nextTime: 300, source: 'charts' })
  );
  vi.stubGlobal('fetch', fetcher);
  const response = await sdkRead(['candles', 'history'], query);
  expect(fetcher.mock.calls[0][0]).toBe(`https://charts.example/prefix/v2/udf/history${query}`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(history);

  fetcher.mockResolvedValueOnce(Response.json({ s: 'no_data', nextTime: 300 }));
  const empty = await sdkRead(['candles', 'history'], query);
  expect(empty.status).toBe(200);
  expect(await empty.json()).toEqual({ s: 'no_data', t: [], o: [], h: [], l: [], c: [], v: [] });

  fetcher.mockResolvedValueOnce(Response.json({ error: 'Unavailable' }, { status: 503 }));
  expect((await sdkRead(['candles', 'history'], query)).status).toBe(503);
  fetcher.mockResolvedValueOnce(
    new Response('plain text', { headers: { 'Content-Type': 'text/plain' } })
  );
  expect((await sdkRead(['candles', 'history'], query)).status).toBe(502);
  fetcher.mockResolvedValueOnce(Response.json({ ...history, c: [] }));
  expect((await sdkRead(['candles', 'history'], query)).status).toBe(502);

  vi.stubEnv('POOL_CHARTS_UPSTREAM_BASE', undefined);
  vi.stubEnv('SIDIORA_SDK_UPSTREAM', 'https://shared.example/sdk/');
  const legacy = await sdkRead(['candles', 'history'], query);
  expect(fetcher.mock.calls.at(-1)?.[0]).toBe(`https://shared.example/sdk/candles/history${query}`);
  expect(await legacy.json()).toEqual({ ...history, nextTime: 300, source: 'charts' });
}

async function pool_route_answers_503_for_a_kind_without_a_base() {
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetcher);
  vi.stubEnv('POOL_RANKING_UPSTREAM_BASE', 'https://ranking.example/');
  for (const kind of ['stats', 'candles', 'metadata']) {
    const response = await sdkRead([kind, 'history']);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'POOL_SOURCE_UNSET' } });
  }
  vi.stubEnv('POOL_RANKING_UPSTREAM_BASE', undefined);
  for (const kind of ['ranking', 'stats', 'candles', 'metadata']) {
    const response = await sdkRead([kind, 'history']);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'POOL_SOURCE_UNSET' } });
  }
  for (const read of [metadataRead, logoRead]) {
    const response = await read();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'POOL_SOURCE_UNSET' } });
  }
  expect(fetcher).not.toHaveBeenCalled();
}

async function pool_route_holds_no_address_literal() {
  async function routeFiles(directoryPath: string): Promise<string[]> {
    const entries = await readdir(directoryPath, { withFileTypes: true });
    const files = await Promise.all(
      entries.map((entry) => {
        const filename = path.join(directoryPath, entry.name);
        return entry.isDirectory()
          ? routeFiles(filename)
          : Promise.resolve(entry.name === 'route.ts' ? [filename] : []);
      })
    );
    return files.flat();
  }
  const files = [
    ...(await routeFiles(__dirname)),
    ...(await routeFiles(path.join(__dirname, '../sidiora'))),
  ];
  expect(files).toHaveLength(3);
  for (const filename of files) {
    expect(await readFile(filename, 'utf8')).not.toMatch(/\b[a-z][a-z\d+.-]*:\/\//i);
  }
  for (const filename of ['pool-source.ts', 'pool-contract.ts']) {
    expect(await readFile(path.join(__dirname, filename), 'utf8')).not.toMatch(
      /\b[a-z][a-z\d+.-]*:\/\//i
    );
  }
}

test(pool_route_reads_each_kind_from_its_own_base, pool_route_reads_each_kind_from_its_own_base);
test(
  pool_route_reads_chart_history_from_the_path_of_version_2,
  pool_route_reads_chart_history_from_the_path_of_version_2
);
test(
  pool_route_answers_503_for_a_kind_without_a_base,
  pool_route_answers_503_for_a_kind_without_a_base
);
test(pool_route_holds_no_address_literal, pool_route_holds_no_address_literal);
