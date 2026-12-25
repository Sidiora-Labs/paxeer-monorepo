// the holders list reads again until it holds the trade
// @vitest-environment jsdom
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import type { HoldersPage } from './use-holders';

const fixture = vi.hoisted(() => ({
  reads: [] as Array<{ cursor: string | null }>,
  answers: [] as Array<HoldersPage | Error>,
  client: { config: { apiOrigin: 'https://stats.test' } },
}));

vi.mock('./client', () => ({ browserStatsClient: () => fixture.client }));
vi.mock('./holders-reader', () => ({
  holdersHostUnset: { state: 'unsupported', operation: 'IF_HOLDERS', status: null },
  fetchCanonicalHolders: vi.fn(),
  fetchLegacyShare: vi.fn(),
  readHoldersPage: async (_pool: string, cursor: string | null) => {
    fixture.reads.push({ cursor });
    await new Promise(resolve => setTimeout(resolve, 80)); // a real read takes time
    const answer = fixture.answers.shift();
    if (!answer) throw new Error('missing controlled holders answer');
    if (answer instanceof Error) throw answer;
    return answer;
  },
}));

const { useHolders } = await import('./use-holders');

const pool = '0xce20da50f92d21d8bee497910c782e9aa25b6263';
const wallet = '0x' + '1'.repeat(40);

function page(height: string | null, balance: string): HoldersPage {
  const response = height === null ? null : {
    data: { coverage: 'complete', excludedProtocolAddresses: [], exclusionPolicyVersion: '1', fromPosition: null, toPosition: null, items: [{ wallet, tokenAddress: pool, balanceRaw: balance, share: null }] },
    generatedAt: '2026-12-24T17:00:00.000Z', nextCursor: null, quality: 'complete' as const, requestId: 'holders', revision: '1',
    watermark: { chainId: '125', height, blockHash: '0x' + 'a'.repeat(64), projectionRevision: '1', integrity: 'healthy' as const, observedAt: '2026-12-24T17:00:00.000Z' },
  };
  return { response, rows: response?.data.items ?? [], canonical: null, legacyShare: null, legacySource: null, nextCursor: null } as HoldersPage;
}

function mount(liveRevision = '1', liveHeight?: string) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const query = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const element = document.createElement('div');
  const root = createRoot(element);
  function Probe({ poolAddress, revision, height }: { poolAddress: string; revision?: string; height?: string }) {
    const result = useHolders(poolAddress, null, revision, height);
    const balance = result.state === 'ready' ? result.data.rows[0]?.balanceRaw ?? '' : '';
    return <output data-state={result.state} data-balance={balance}>{balance}</output>;
  }
  act(() => root.render(<QueryClientProvider client={query}><Probe poolAddress={pool} revision={liveRevision} height={liveHeight} /></QueryClientProvider>));
  return {
    element,
    root,
    query,
    rerender(nextPool: string, revision?: string, height?: string) {
      act(() => root.render(<QueryClientProvider client={query}><Probe poolAddress={nextPool} revision={revision} height={height} /></QueryClientProvider>));
    },
    close() { act(() => root.unmount()); query.clear(); },
  };
}

const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

afterEach(() => {
  fixture.reads.length = 0;
  fixture.answers.length = 0;
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});


const answered = async () => { await settle(); await advance(100); await settle(); };
const reads = () => fixture.reads.length;
it('m1 a page that draws again every 100 ms keeps one row at the same pace', async () => {
  fixture.answers.push(...Array.from({ length: 9 }, () => page('9', '1')));
  const view = mount('1', '10');
  try {
    await answered(); expect(reads()).toBe(1);
    const seen: number[] = [];
    for (let i = 1; i <= 300; i++) { await advance(100); view.rerender(pool, '1', '10'); await settle(); if (reads() > seen.length + 1) seen.push(i / 10); }
    expect(seen).toHaveLength(5);
    for (const [i, at] of [1, 3, 6, 11, 19].entries()) expect(Math.abs(seen[i] - at)).toBeLessThan(0.7);
  } finally { view.close(); }
});
it('m2 the list stays drawn during every reread', async () => {
  fixture.answers.push(page('9', '1'), page('9', '1'), page('10', '2'));
  const view = mount('1', '10');
  try {
    await answered();
    for (let i = 0; i < 50; i++) { await advance(100); expect(view.element.querySelector('output')?.dataset.state).toBe('ready'); }
    expect(view.element.querySelector('output')?.dataset.balance).toBe('2');
  } finally { view.close(); }
});
it('m3 a reread that fails does not end the row: it goes on to the block', async () => {
  fixture.answers.push(page('9', '1'), Object.assign(new Error('bad gateway'), { status: 502 }), ...Array.from({ length: 6 }, () => page('10', '2')));
  const view = mount('1', '10');
  try {
    await answered(); await advance(1_200); await settle();
    for (let i = 0; i < 40; i++) await advance(1_000);
    expect(view.element.querySelector('output')?.dataset.balance).toBe('2'); expect(reads()).toBeLessThanOrEqual(6);
  } finally { view.close(); }
});
it('m4 a read by the browser focus in between starts no second row, and nothing is read after leaving', async () => {
  fixture.answers.push(...Array.from({ length: 12 }, () => page('9', '1')));
  const view = mount('1', '10');
  await answered(); await advance(1_000); await answered(); await advance(2_000); await answered(); await advance(1_000);
  const before = reads();
  await act(async () => { void view.query.refetchQueries(); }); await answered();
  expect(reads()).toBe(before + 1); await advance(500);
  view.close(); const left = reads(); await advance(60_000); expect(reads()).toBe(left);
});
it('m5 five trades in one second: the last one gets its whole row and no other row runs beside it', async () => {
  fixture.answers.push(...Array.from({ length: 30 }, () => page('9', '1')));
  const view = mount('1', '10');
  try {
    await answered();
    for (let n = 2; n <= 5; n++) { await advance(200); view.rerender(pool, String(n), String(9 + n)); await settle(); }
    const before = reads(); await advance(60_000); await settle(); expect(reads()).toBe(before + 5);
  } finally { view.close(); }
});
it('m6 the next trade while a read is still on its way: its answer is judged against the new block', async () => {
  fixture.answers.push(page('9', '1'), page('10', '2'), page('10', '2'), ...Array.from({ length: 6 }, () => page('11', '3')));
  const view = mount('1', '10');
  try {
    await answered(); await advance(960); view.rerender(pool, '2', '11'); await settle();
    await advance(5_000); expect(view.element.querySelector('output')?.dataset.balance).toBe('3');
    const n = reads(); await advance(60_000); expect(reads()).toBe(n);
  } finally { view.close(); }
});

