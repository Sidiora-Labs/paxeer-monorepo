// @vitest-environment jsdom
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
    await new Promise(resolve => setTimeout(resolve, 80));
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
const answered = async () => { await settle(); await advance(100); await settle(); };

afterEach(() => {
  fixture.reads.length = 0;
  fixture.answers.length = 0;
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useHolders rereads the first page until its transfer watermark', () => {
  it('rereads a below-trade answer and stops when the trade block is present', async () => {
    fixture.answers.push(page('9', '1'), page('10', '2'));
    const view = mount('1', '10');
    try {
      await answered();
      expect(fixture.reads).toHaveLength(1);
      await advance(1_000);
      await answered();
      expect(fixture.reads).toHaveLength(2);
      expect(view.element.querySelector('output')?.dataset.balance).toBe('2');
      await advance(60_000);
      expect(fixture.reads).toHaveLength(2);
    } finally { view.close(); }
  });

  it('reads once when the first answer already reaches the trade block', async () => {
    fixture.answers.push(page('10', '2'));
    const view = mount('1', '10');
    try { await answered(); await advance(60_000); expect(fixture.reads).toHaveLength(1); } finally { view.close(); }
  });

  it('makes five rereads and then stops when the trade never appears', async () => {
    fixture.answers.push(...Array.from({ length: 6 }, () => page('9', '1')));
    const view = mount('1', '10');
    try {
      await answered();
      for (const delay of [1_000, 2_000, 3_000, 5_000, 8_000]) { await advance(delay); await answered(); }
      expect(fixture.reads).toHaveLength(6);
      await advance(60_000);
      expect(fixture.reads).toHaveLength(6);
    } finally { view.close(); }
  });

  it('replaces the row when a newer trade revision arrives', async () => {
    fixture.answers.push(page('9', '1'), page('11', '3'));
    const view = mount('1', '10');
    try {
      await answered();
      view.rerender(pool, '2', '11');
      await answered();
      expect(fixture.reads).toHaveLength(2);
      expect(view.element.querySelector('output')?.dataset.balance).toBe('3');
      await advance(60_000);
      expect(fixture.reads).toHaveLength(2);
    } finally { view.close(); }
  });

  it('cancels a waiting reread on pool change and unmount', async () => {
    fixture.answers.push(page('9', '1'), page('11', '3'));
    const view = mount('1', '10');
    await answered();
    view.rerender('0x' + '2'.repeat(40), '2', '11');
    await answered();
    await advance(60_000);
    expect(fixture.reads).toHaveLength(2);
    view.close();
    await advance(60_000);
    expect(fixture.reads).toHaveLength(2);
  });

  it('does not reread while hidden and resumes on visibility', async () => {
    fixture.answers.push(page('9', '1'), page('10', '2'));
    const view = mount('1', '10');
    try {
      await answered();
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      await advance(10_000);
      expect(fixture.reads).toHaveLength(1);
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
      await advance(1);
      await answered();
      expect(fixture.reads).toHaveLength(2);
    } finally { view.close(); }
  });

  it.each([
    ['missing live height', undefined, page('9', '1')],
    ['malformed live height', 'not-a-height', page('9', '1')],
    ['missing answer height', '10', page(null, '1')],
    ['malformed answer height', '10', { ...page('9', '1'), response: { ...page('9', '1').response!, watermark: { ...page('9', '1').response!.watermark!, height: 'bad' } } } as HoldersPage],
  ])('%s keeps BASE one-read behavior', async (_name, height, answer) => {
    fixture.answers.push(answer);
    const view = mount('1', height);
    try { await answered(); await advance(60_000); expect(fixture.reads).toHaveLength(1); } finally { view.close(); }
  });

  it('does not make a reread before a 429 retry time', async () => {
    const error = Object.assign(new Error('rate limited'), { status: 429, retryAfterMs: 5_000 });
    fixture.answers.push(error, page('10', '2'));
    const view = mount('1', '10');
    try {
      await answered();
      await advance(4_899);
      expect(fixture.reads).toHaveLength(1);
      await advance(101);
      await answered();
      expect(fixture.reads).toHaveLength(2);
    } finally { view.close(); }
  });
});
