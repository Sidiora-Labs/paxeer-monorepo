import { act } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { builtinEnvironments } from 'vitest/environments';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { PassThrough } from 'node:stream';

const queryKey = ['ranking', 'trending'];
const firstPool = '0x1111111111111111111111111111111111111111';

vi.mock('@/core/backend-origins', () => ({ backendConfiguration: () => ({ origins: { data: 'http://data', gateway: 'http://gateway', metadata: 'http://metadata', stream: 'http://stream' } }) }));
vi.mock('@/core/query-keys', () => ({ queryKeys: { rankings: () => queryKey } }));
vi.mock('@/page-modules/token/market-session', () => ({ marketLimits: { rankingPage: 26 }, appendRankingPage: () => ({ rows: [firstPool], snapshot: { category: 'trending' } }) }));
vi.mock('@kindle/sdk', () => ({
  Operations: class { constructor(public client: unknown) {} call() { return Promise.resolve({ data: { snapshot: { category: 'trending' } } }); } },
  SdkClient: class { constructor(..._args: unknown[]) {} },
}));
vi.mock('@/page-modules/explore', async () => {
  function ExploreMock() {
    const query = useQuery({ queryKey, queryFn: () => Promise.resolve({ rows: [firstPool] }) });
    return <div data-explore-row={query.data?.rows[0] ?? ''}>{query.data?.rows[0] ?? 'loading'}</div>;
  }
  return { default: ExploreMock };
});

test('server-rendered explore rows hydrate without replacing the first row', async () => {
  const env = await builtinEnvironments.jsdom.setup(globalThis, { jsdom: { url: 'http://localhost/explore' } });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { TrendingBoundary } = await import('../trending-boundary');
  const { default: Explore } = await import('@/page-modules/explore');
  const page = await TrendingBoundary({ children: <Explore />, renderRows: true });
  const serverClient = new QueryClient();
  const tree = <QueryClientProvider client={serverClient}>{page}</QueryClientProvider>;
  const html = await new Promise<string>((resolve, reject) => {
    const output = new PassThrough();
    const chunks: Buffer[] = [];
    output.on('data', chunk => chunks.push(Buffer.from(chunk)));
    output.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    output.on('error', reject);
    const stream = renderToPipeableStream(tree, { onAllReady: () => stream.pipe(output), onError: reject });
  });
  const container = document.createElement('div');
  container.innerHTML = html;
  document.body.appendChild(container);
  const first = container.querySelector('[data-explore-row]');
  expect(first?.getAttribute('data-explore-row')).toBe(firstPool);

  const errors: unknown[] = [];
  const { hydrateRoot } = await import('react-dom/client');
  const browserClient = new QueryClient();
  browserClient.setQueryData(queryKey, { rows: [firstPool] });
  let root: ReturnType<typeof hydrateRoot> | undefined;
  await act(async () => {
    root = hydrateRoot(container, <QueryClientProvider client={browserClient}>{page}</QueryClientProvider>, { onRecoverableError: error => errors.push(error) });
  });
  expect(errors).toEqual([]);
  expect(container.querySelector('[data-explore-row]')).toBe(first);
  await act(async () => { root?.unmount(); });
  container.remove();
  await new Promise(resolve => setTimeout(resolve, 25));
  void env;
});
