import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { RankingCategory } from '@/lib/api';

const variables = [
  'POOL_RANKING_UPSTREAM_BASE',
  'POOL_STATS_UPSTREAM_BASE',
  'POOL_CHARTS_UPSTREAM_BASE',
  'POOL_METADATA_UPSTREAM_BASE',
  'SIDIORA_SDK_UPSTREAM',
] as const;
const pool = `0x${'a'.repeat(40)}`;
const computedAt = '2026-01-01T00:00:00.000Z';
const watermark = {
  chainId: '125',
  height: '10',
  blockHash: `0x${'b'.repeat(64)}`,
  projectionRevision: '1',
  observedAt: computedAt,
  integrity: 'healthy',
};
let directory: string;
let sdkGet: typeof import('./[...path]/route').GET;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'wallet-pool-contract-'));
  vi.stubEnv('RATE_LIMIT_STORE_PATH', path.join(directory, 'rates.json'));
  vi.resetModules();
  sdkGet = (await import('./[...path]/route')).GET;
  for (const variable of variables) vi.stubEnv(variable, undefined);
  vi.stubEnv('POOL_RANKING_UPSTREAM_BASE', 'https://data.example/prefix/');
  vi.stubEnv('POOL_STATS_UPSTREAM_BASE', 'https://stats.example/prefix/');
  vi.stubEnv('POOL_CHARTS_UPSTREAM_BASE', 'https://charts.example/prefix/');
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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

function snapshot(category = 'trending', count = 3) {
  return {
    data: {
      snapshot: {
        category,
        computedAt,
        modelVersion: 'model-1',
        snapshotId: '00000000-0000-4000-8000-000000000001',
        totalEligible: String(count),
        truncated: false,
        replace: true,
        watermark,
        items: Array.from({ length: count }, (_, index) => ({
          category,
          computedAt,
          modelVersion: 'model-1',
          poolAddress: `0x${(index + 1).toString(16).padStart(40, '0')}`,
          rank: index + 1,
          score: `${index + 1}.25`,
        })),
      },
    },
    generatedAt: computedAt,
    nextCursor: null,
    quality: 'partial',
    requestId: '00000000-0000-4000-8000-000000000002',
    revision: '1',
    watermark,
  };
}

function holders(count = 60, totalHolders = count) {
  return {
    coverage: 'complete',
    ownershipSource: 'canonical_transfers',
    totalHolders,
    distribution: {
      policy: 'raw_powers10_v1',
      supply: '1000000',
      inclusiveDenominator: { raw: '1000000', policy: 'indexed_supply_v1', excludedCategories: [] },
      circulatingDenominator: {
        raw: '1000000',
        policy: 'verified_external_wallets_v1',
        excludedCategories: ['unknown', 'pool_reserve', 'burn', 'treasury', 'router'],
      },
      allPositiveCount: totalHolders,
      externalWalletCount: totalHolders,
      unknownCount: 0,
      circulatingRaw: '1000000',
      bands: Array.from({ length: 10 }, (_, index) => ({
        count: index === 0 ? totalHolders : 0,
        raw: index === 0 ? '1000000' : '0',
      })),
      top10: { basisPoints: '1234' as string | null, reason: '' },
      circulatingTop10: { basisPoints: '1234', reason: '' },
      creator: { basisPoints: '0', reason: '' },
      circulatingCreator: { basisPoints: '0', reason: '' },
    },
    walletMap: Array.from({ length: count }, (_, index) => ({
      address: `0x${(index + 1).toString(16).padStart(40, '0')}`,
      balance: String(1000 - index),
      pctBps: 100 - index,
      rank: index + 1,
    })).reverse(),
    walletMapTotal: totalHolders,
    walletMapLimit: 100,
    walletMapOffset: 0,
    nextCursor: null,
    revision: '1',
  };
}

async function pool_ranking_reads_the_snapshot_path_with_the_category_of_the_source() {
  const categories: [RankingCategory, string][] = [
    ['trending', 'trending'],
    ['breakout', 'breakout'],
    ['new', 'new'],
    ['top_volume', 'volume'],
    ['unusual', 'unusual'],
    ['movers', 'movers'],
  ];
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetcher);
  for (const [category, sourceCategory] of categories) {
    fetcher.mockResolvedValueOnce(Response.json(snapshot(sourceCategory)));
    const response = await sdkRead(['ranking', 'rankings', category]);
    expect(response.status).toBe(200);
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
      `https://data.example/prefix/v2/rankings/${sourceCategory}?limit=20`
    );
    expect(await response.json()).toMatchObject({ category, limit: 20, offset: 0 });
  }
  expect(fetcher).toHaveBeenCalledTimes(6);
}

async function pool_ranking_maps_the_snapshot_to_the_rows_of_the_client() {
  const answer = snapshot('volume');
  answer.data.snapshot.items[1].score = '-2.50';
  answer.data.snapshot.totalEligible = '300';
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async () => Response.json(answer))
  );
  const response = await sdkRead(['ranking', 'rankings', 'top_volume'], '?limit=3&offset=0');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    category: 'top_volume',
    items: [
      { poolAddress: answer.data.snapshot.items[0].poolAddress, rank: 1, score: 1.25 },
      { poolAddress: answer.data.snapshot.items[1].poolAddress, rank: 2, score: -2.5 },
      { poolAddress: answer.data.snapshot.items[2].poolAddress, rank: 3, score: 3.25 },
    ],
    total: 300,
    limit: 3,
    offset: 0,
    quality: 'partial',
  });
}

async function pool_ranking_cuts_limit_and_offset_out_of_one_bounded_read() {
  const answer = snapshot('trending', 25);
  answer.data.snapshot.totalEligible = '150';
  answer.data.snapshot.truncated = true;
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(answer));
  vi.stubGlobal('fetch', fetcher);
  const response = await sdkRead(['ranking', 'rankings', 'trending'], '?limit=20&offset=5');
  expect(response.status).toBe(200);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toBe(
    'https://data.example/prefix/v2/rankings/trending?limit=25'
  );
  expect(await response.json()).toEqual({
    category: 'trending',
    items: answer.data.snapshot.items.slice(5).map((entry) => ({
      poolAddress: entry.poolAddress,
      rank: entry.rank,
      score: Number(entry.score),
    })),
    total: 150,
    limit: 20,
    offset: 5,
    quality: 'partial',
  });
  const bounded = snapshot('trending', 100);
  bounded.data.snapshot.totalEligible = '150';
  bounded.data.snapshot.truncated = true;
  fetcher.mockResolvedValueOnce(Response.json(bounded));
  const second = await sdkRead(['ranking', 'rankings', 'trending'], '?limit=100&offset=50');
  expect(second.status).toBe(200);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][0]).toBe(
    'https://data.example/prefix/v2/rankings/trending?limit=100'
  );
  expect(await second.json()).toEqual({
    category: 'trending',
    items: bounded.data.snapshot.items.slice(50).map((entry) => ({
      poolAddress: entry.poolAddress,
      rank: entry.rank,
      score: Number(entry.score),
    })),
    total: 150,
    limit: 100,
    offset: 50,
    quality: 'partial',
  });
}

async function pool_ranking_refuses_a_category_or_a_query_outside_its_bounds() {
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetcher);
  for (const category of ['gainers', 'losers', 'unknown', 'toString']) {
    const response = await sdkRead(['ranking', 'rankings', category]);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: 'POOL_CATEGORY_UNKNOWN' } });
  }
  for (const query of [
    '?limit=0',
    '?limit=101',
    '?offset=100',
    '?limit=1&limit=2',
    '?cursor=x',
    '?limit=',
    '?limit=-1',
    '?limit=1.5',
    '?limit=1e1',
    '?offset=-1',
    '?offset=0&offset=1',
  ]) {
    const response = await sdkRead(['ranking', 'rankings', 'trending'], query);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'QUERY_INVALID' } });
  }
  expect(fetcher).not.toHaveBeenCalled();
}

async function pool_ranking_gives_502_for_a_snapshot_it_cannot_map() {
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetcher);
  const wrongCategory = snapshot('volume');
  const noRank = snapshot();
  const { rank: _rank, ...withoutRank } = noRank.data.snapshot.items[0];
  const noRankAnswer = {
    ...noRank,
    data: { snapshot: { ...noRank.data.snapshot, items: [withoutRank] } },
  };
  const badScore = snapshot();
  badScore.data.snapshot.items[0].score = 'no-number';
  const quarantined = { ...snapshot(), quality: 'quarantined' };
  const badAddress = snapshot();
  badAddress.data.snapshot.items[0].poolAddress = 'not-an-address';
  const infiniteScore = snapshot();
  infiniteScore.data.snapshot.items[0].score = '9'.repeat(400);
  const badTotal = snapshot();
  badTotal.data.snapshot.totalEligible = '9007199254740992';
  const invalid = [
    wrongCategory,
    noRankAnswer,
    badScore,
    quarantined,
    badAddress,
    infiniteScore,
    badTotal,
    { ...snapshot(), data: {} },
    { ...snapshot(), data: { snapshot: { ...snapshot().data.snapshot, items: {} } } },
    { ...snapshot(), data: { snapshot: { ...snapshot().data.snapshot, totalEligible: -1 } } },
    { ...snapshot(), data: { snapshot: { ...snapshot().data.snapshot, totalEligible: '1.5' } } },
  ];
  for (const answer of invalid) {
    fetcher.mockResolvedValueOnce(Response.json(answer));
    const response = await sdkRead(['ranking', 'rankings', 'trending']);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: { code: 'UPSTREAM_UNAVAILABLE' } });
  }
  const numericTotal = {
    ...snapshot(),
    data: { snapshot: { ...snapshot().data.snapshot, totalEligible: 3 } },
  };
  fetcher.mockResolvedValueOnce(Response.json(numericTotal));
  const numericResponse = await sdkRead(['ranking', 'rankings', 'trending']);
  expect(numericResponse.status).toBe(200);
  expect(await numericResponse.json()).toMatchObject({ total: 3 });
  const refused = { code: 'FIELD_INVALID', message: 'Ranking query is invalid' };
  fetcher.mockResolvedValueOnce(Response.json(refused, { status: 422 }));
  const refusedResponse = await sdkRead(['ranking', 'rankings', 'trending']);
  expect(refusedResponse.status).toBe(422);
  expect(await refusedResponse.json()).toEqual(refused);
}

async function pool_holders_maps_the_distribution_of_the_source_to_the_type_of_the_client() {
  const answer = holders();
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(answer));
  vi.stubGlobal('fetch', fetcher);
  const segments = ['stats', 'stats', pool, 'holders', 'distribution'];
  const response = await sdkRead(segments, '?limit=60&offset=0');
  expect(response.status).toBe(200);
  expect(fetcher.mock.calls[0][0]).toBe(
    `https://stats.example/prefix/stats/${pool}/holders/distribution?limit=60&offset=0`
  );
  expect(await response.json()).toEqual({
    totalHolders: 60,
    top10: answer.walletMap.slice(-10).reverse(),
    top10Pct: '1234',
    top20Pct: '1810',
    top50Pct: '3775',
    brackets: [],
    bracketsReason: 'source_bands_differ',
    coverage: 'complete',
  });
  const partial = holders(12, 60);
  fetcher.mockResolvedValueOnce(Response.json(partial));
  const partialResponse = await sdkRead(segments);
  expect(partialResponse.status).toBe(200);
  expect(await partialResponse.json()).toEqual({
    totalHolders: 60,
    top10: partial.walletMap.slice(-10).reverse(),
    top10Pct: '1234',
    top20Pct: '',
    top50Pct: '',
    brackets: [],
    bracketsReason: 'source_bands_differ',
    coverage: 'complete',
  });
  const unknownShare = holders(12);
  unknownShare.coverage = 'partial';
  unknownShare.distribution.top10 = { basisPoints: null, reason: 'partial' };
  fetcher.mockResolvedValueOnce(Response.json(unknownShare));
  const unknownResponse = await sdkRead(segments);
  expect(unknownResponse.status).toBe(200);
  expect(await unknownResponse.json()).toEqual({
    totalHolders: 12,
    top10: unknownShare.walletMap.slice(-10).reverse(),
    top10Pct: '',
    top20Pct: '1134',
    top50Pct: '1134',
    brackets: [],
    bracketsReason: 'source_bands_differ',
    coverage: 'partial',
  });
  for (const answer of [
    { ...holders(), totalHolders: -1 },
    { ...holders(), walletMap: null },
    { ...holders(), walletMap: [{ address: pool, balance: '100', pctBps: 10 }] },
    { ...holders(), distribution: null },
  ]) {
    fetcher.mockResolvedValueOnce(Response.json(answer));
    const invalid = await sdkRead(segments);
    expect(invalid.status).toBe(502);
    expect(await invalid.json()).toMatchObject({ error: { code: 'UPSTREAM_UNAVAILABLE' } });
  }
}

async function pool_holders_passes_an_answer_in_the_form_of_the_client_unchanged() {
  const client = {
    totalHolders: 1,
    brackets: [{ label: 'large', count: 1, totalBalancePctBps: 10000 }],
    top10: [{ address: pool, balance: '100', pctBps: 10000, rank: 1 }],
    top10Pct: '10000',
    top20Pct: '10000',
    top50Pct: '10000',
  };
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(client));
  vi.stubGlobal('fetch', fetcher);
  const segments = ['stats', 'stats', pool, 'holders', 'distribution'];
  const response = await sdkRead(segments);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(client);
  const missing = { code: 'NOT_FOUND', message: 'Pool not found' };
  fetcher.mockResolvedValueOnce(Response.json(missing, { status: 404 }));
  const unknown = await sdkRead(segments);
  expect(unknown.status).toBe(404);
  expect(await unknown.json()).toEqual(missing);
  vi.stubEnv('POOL_STATS_UPSTREAM_BASE', undefined);
  vi.stubEnv('SIDIORA_SDK_UPSTREAM', 'https://shared.example/sdk/');
  const source = holders();
  fetcher.mockResolvedValueOnce(Response.json(source));
  const shared = await sdkRead(segments);
  expect(shared.status).toBe(200);
  expect(await shared.json()).toEqual(source);
}

async function pool_history_answers_an_empty_series_where_the_source_has_no_history() {
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetcher);
  const query = `?symbol=${pool}&from=1&to=200&resolution=60&countback=20`;
  for (const [status, code, reason] of [
    [503, 'DEPENDENCY_UNAVAILABLE', 'source_unavailable'],
    [404, 'NOT_FOUND', 'pool_unknown'],
  ] as const) {
    fetcher.mockResolvedValueOnce(
      Response.json({ code, message: 'History unavailable' }, { status })
    );
    const response = await sdkRead(['candles', 'history'], query);
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
      `https://charts.example/prefix/v2/udf/history${query}`
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      s: 'no_data',
      t: [],
      o: [],
      h: [],
      l: [],
      c: [],
      v: [],
      reason,
    });
  }
  for (const [status, code] of [
    [503, 'INTEGRITY_QUARANTINED'],
    [503, 'OTHER'],
    [404, 'DEPENDENCY_UNAVAILABLE'],
    [503, 'NOT_FOUND'],
  ] as const) {
    const body = { code, message: 'History unavailable' };
    fetcher.mockResolvedValueOnce(Response.json(body, { status }));
    const response = await sdkRead(['candles', 'history'], query);
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual(body);
  }
  vi.stubEnv('POOL_CHARTS_UPSTREAM_BASE', undefined);
  vi.stubEnv('SIDIORA_SDK_UPSTREAM', 'https://shared.example/sdk/');
  const body = { code: 'DEPENDENCY_UNAVAILABLE', message: 'History unavailable' };
  fetcher.mockResolvedValueOnce(Response.json(body, { status: 503 }));
  const shared = await sdkRead(['candles', 'history'], query);
  expect(shared.status).toBe(503);
  expect(await shared.json()).toEqual(body);
}

test(
  pool_ranking_reads_the_snapshot_path_with_the_category_of_the_source,
  pool_ranking_reads_the_snapshot_path_with_the_category_of_the_source
);
test(
  pool_ranking_maps_the_snapshot_to_the_rows_of_the_client,
  pool_ranking_maps_the_snapshot_to_the_rows_of_the_client
);
test(
  pool_ranking_cuts_limit_and_offset_out_of_one_bounded_read,
  pool_ranking_cuts_limit_and_offset_out_of_one_bounded_read
);
test(
  pool_ranking_refuses_a_category_or_a_query_outside_its_bounds,
  pool_ranking_refuses_a_category_or_a_query_outside_its_bounds
);
test(
  pool_ranking_gives_502_for_a_snapshot_it_cannot_map,
  pool_ranking_gives_502_for_a_snapshot_it_cannot_map
);
test(
  pool_holders_maps_the_distribution_of_the_source_to_the_type_of_the_client,
  pool_holders_maps_the_distribution_of_the_source_to_the_type_of_the_client
);
test(
  pool_holders_passes_an_answer_in_the_form_of_the_client_unchanged,
  pool_holders_passes_an_answer_in_the_form_of_the_client_unchanged
);
test(
  pool_history_answers_an_empty_series_where_the_source_has_no_history,
  pool_history_answers_an_empty_series_where_the_source_has_no_history
);

test('pool reads retain the request count after the route is reopened', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(snapshot()));
  vi.stubGlobal('fetch', fetcher);
  const segments = ['ranking', 'rankings', 'trending'];
  const filePath = path.join(directory, 'rates.json');
  const startedAt = Date.now();
  const response = await sdkRead(segments);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ category: 'trending', total: 3 });
  expect(fetcher).toHaveBeenCalledTimes(1);
  const saved = JSON.parse(await readFile(filePath, 'utf8'));
  expect(saved).toEqual({
    version: 1,
    buckets: expect.any(Object),
  });
  const entries = Object.entries(saved.buckets);
  expect(entries).toHaveLength(1);
  const [key, entry] = entries[0] as [string, { count: number; resetAt: number }];
  expect(key).toMatch(/^[a-f0-9]{64}$/);
  expect(entry.count).toBe(1);
  expect(entry.resetAt).toBeGreaterThanOrEqual(startedAt + 60_000);
  expect(entry.resetAt).toBeLessThanOrEqual(Date.now() + 60_000);

  vi.resetModules();
  sdkGet = (await import('./[...path]/route')).GET;
  const reopened = await sdkRead(segments);
  expect(reopened.status).toBe(200);
  expect(await reopened.json()).toMatchObject({ category: 'trending', total: 3 });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(JSON.parse(await readFile(filePath, 'utf8'))).toEqual({
    version: 1,
    buckets: { [key]: { count: 2, resetAt: entry.resetAt } },
  });
});
