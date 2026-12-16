// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchTxDetail, fetchTxTokenTransfers } from '@/lib/api';
import { BlockscoutApiError } from '@/lib/data/client';
import * as constants from '@/lib/constants';
import * as txDetailQueries from '@/lib/queries/txDetail';
import { TX_NOT_FOUND_MESSAGES } from '@/lib/locale/tx-not-found-messages';
import { pendingSendRepository } from '@/platform/storage/repositories';
import { swapJournalStorage } from '@/platform/storage/swap-records';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { SwapJournal } from '@/widgets/swap/swapJournal';
import { TOKENS } from '@/lib/swap/sdk/addresses';
import { TxDetailWidget } from './TxDetailWidget';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  fetchTxDetail: vi.fn(),
  fetchTxTokenTransfers: vi.fn(),
  fetchTokenInfo: vi.fn(),
}));
vi.mock('@/lib/queries', () => ({ usePaxPriceQuery: () => ({ data: undefined }) }));
vi.mock('@/providers/WalletProvider', () => ({
  useWalletState: () => ({ activeAccount: { address: `0x${'11'.repeat(20)}` } }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const hash = `0x${'0'.repeat(63)}1`;
const otherHash = `0x${'0'.repeat(63)}2`;
const account = `0x${'11'.repeat(20)}`;
const rpc = vi.fn<typeof fetch>();
let root: Root;
let container: HTMLDivElement;
let client: QueryClient;
let query: ReturnType<typeof txDetailQueries.useTxDetailQuery>;

async function advance(ms = 10) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function render(txHash = hash) {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <LocaleProvider>
          <TxDetailWidget txHash={txHash} />
        </LocaleProvider>
      </QueryClientProvider>
    );
  });
  await advance();
}

function button(text: string) {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent === text);
  expect(found, text).toBeDefined();
  return found!;
}

function expectNotFound() {
  expect(query.isNotFound).toBe(true);
  expect(query.isIndexing).toBe(false);
  expect(query.isPendingTransaction).toBe(false);
  expect(container.textContent).toContain("Couldn't load this transaction.");
  expect(container.textContent).toContain(TX_NOT_FOUND_MESSAGES.en.notFoundBody);
  expect(container.textContent).not.toContain('Pending');
  expect(container.querySelector('.animate-spin')).toBeNull();
  button('Try again');
  button('View in explorer');
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  const useTxDetailQuery = txDetailQueries.useTxDetailQuery;
  vi.spyOn(txDetailQueries, 'useTxDetailQuery').mockImplementation((txHash) => {
    query = useTxDetailQuery(txHash);
    return query;
  });
  vi.spyOn(constants, 'getActiveRpcUrl').mockReturnValue('http://127.0.0.1:3098/rpc');
  vi.stubGlobal('fetch', rpc);
  rpc.mockImplementation(
    async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 'tx-detail', result: null }))
  );
  vi.mocked(fetchTxDetail).mockRejectedValue(
    new BlockscoutApiError(404, 'Not Found', 'Not found', '/transactions')
  );
  vi.mocked(fetchTxTokenTransfers).mockResolvedValue({ items: [], next_page_params: null });
  client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('transaction not found', () => {
  it('shows not found for an unknown hash, stops polling, and retries both reads on demand', async () => {
    await render();
    expectNotFound();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(rpc.mock.calls[0][1]?.body))).toMatchObject({
      method: 'eth_getTransactionByHash',
      params: [hash],
    });
    await advance(20_000);
    expect(fetchTxDetail).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledTimes(1);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await act(async () => button('View in explorer').click());
    expect(open).toHaveBeenCalledWith(
      `https://paxscan.io/tx/${hash}`,
      '_blank',
      'noopener,noreferrer'
    );
    await act(async () => button('Try again').click());
    await advance();
    expectNotFound();
    expect(fetchTxDetail).toHaveBeenCalledTimes(2);
    expect(fetchTxTokenTransfers).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('keeps the session pending-send hash Pending for the existing grace window', async () => {
    pendingSendRepository.write({
      symbol: 'PAX',
      amount: '1',
      decimals: 18,
      recipient: account,
      txHash: hash,
      timestamp: Date.now(),
    });
    await render();
    expect(query.isIndexing).toBe(true);
    expect(container.textContent).toContain('Pending');
    expect(rpc).not.toHaveBeenCalled();
    await advance(4_010);
    expect(fetchTxDetail).toHaveBeenCalledTimes(2);
    await advance(5 * 60_000);
    expectNotFound();
    const calls = vi.mocked(fetchTxDetail).mock.calls.length;
    await advance(20_000);
    expect(fetchTxDetail).toHaveBeenCalledTimes(calls);
  });

  it('shows Pending when the active RPC knows the transaction and checks it once per refetch', async () => {
    rpc.mockImplementation(
      async () => new Response(JSON.stringify({ result: { hash, blockNumber: null } }))
    );
    await render();
    expect(query.isIndexing).toBe(true);
    expect(query.isNotFound).toBe(false);
    expect(container.textContent).toContain('Pending');
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe(constants.getActiveRpcUrl());
    await advance(4_010);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('treats an RPC failure as unknown', async () => {
    rpc.mockRejectedValue(new TypeError('Network unavailable'));
    await render();
    expectNotFound();
    await advance(20_000);
    expect(fetchTxDetail).toHaveBeenCalledTimes(1);
  });

  it('keeps connection wording for explorer network errors', async () => {
    vi.mocked(fetchTxDetail).mockRejectedValue(new TypeError('Network unavailable'));
    await render();
    await advance(1_100);
    expect(query.isNotFound).toBe(false);
    expect(container.textContent).toContain("Couldn't load this transaction.");
    expect(container.textContent).toContain('Check your connection and try again.');
    expect(container.textContent).not.toContain(TX_NOT_FOUND_MESSAGES.en.notFoundBody);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('does not carry known status across hashes', async () => {
    pendingSendRepository.write({
      symbol: 'PAX',
      amount: '1',
      decimals: 18,
      recipient: account,
      txHash: hash,
      timestamp: Date.now(),
    });
    await render();
    expect(query.isIndexing).toBe(true);
    await render(otherHash);
    expectNotFound();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([125, 125000001])(
    'only trusts unfinished swap journals on the active chain (%i)',
    async (chainId) => {
      const journal = new SwapJournal(swapJournalStorage, account, chainId);
      const quote = {
        protocol: 'pecor' as const,
        protocolLabel: 'PECOR',
        tokenIn: TOKENS.USDC,
        tokenOut: TOKENS.USDT,
        amountIn: '1000000',
        amountOut: '1000000',
        amountOutDisplay: '1',
        fee: '0',
        feeBps: 0,
        priceImpact: 0,
        sufficient: true,
      };
      const intent = journal.begin(quote, {
        tokenIn: quote.tokenIn,
        tokenOut: quote.tokenOut,
        amountIn: quote.amountIn,
        slippageBps: 50,
        recipient: account,
      });
      intent.transactions.push({
        kind: 'swap',
        leg: 0,
        nonce: 0,
        to: account,
        data: '0x',
        value: '0',
        startBlock: 0,
        scannedThrough: 0,
        hash,
        receipt: null,
      });
      journal.save(intent);
      await render();
      if (chainId === 125) {
        expect(query.isIndexing).toBe(true);
        expect(container.textContent).toContain('Pending');
        expect(rpc).not.toHaveBeenCalled();
      } else {
        expectNotFound();
      }
    }
  );
});
