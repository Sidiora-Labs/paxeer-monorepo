'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchTxDetail, fetchTxTokenTransfers } from '@/lib/api';
import { BlockscoutApiError } from '@/lib/data/client';
import { getActiveRpcUrl } from '@/lib/constants';
import { networkForChainId } from '@/lib/networks';
import { pendingSendRepository, preferencesRepository } from '@/platform/storage/repositories';
import { swapJournalStorage } from '@/platform/storage/swap-records';
import { queryKeys } from './keys';
import { useScopedQuery, useWalletQueryScope } from './scope';

type TransactionTransfers = Awaited<ReturnType<typeof fetchTxTokenTransfers>>;
export type TransferStatus = 'pending' | 'complete' | 'unavailable';

export interface TxDetailResult {
  tx: Awaited<ReturnType<typeof fetchTxDetail>>;
  tokenTransfers: TransactionTransfers['items'];
  transferStatus: TransferStatus;
  transferError: Error | null;
}

const INDEXING_GRACE_MS = 5 * 60_000;
const SLOW_PENDING_MS = 10 * 60_000;

class TxLookupError extends BlockscoutApiError {
  constructor(
    error: BlockscoutApiError,
    readonly knownTransaction: boolean
  ) {
    super(error.status, error.statusText, error.body, error.url);
  }
}

async function isKnownTransaction(hash: string, chainId: number, signal: AbortSignal) {
  const normalized = hash.toLowerCase();
  if (pendingSendRepository.read()?.txHash.toLowerCase() === normalized) return true;

  const prefix = `paxeer:swap-journal:v1:${chainId}:`;
  for (let index = 0; index < swapJournalStorage.length; index++) {
    const key = swapJournalStorage.key(index);
    if (!key?.startsWith(prefix)) continue;
    try {
      const { SwapJournal, swapProgress } = await import('@/widgets/swap/swapJournal');
      const intent = new SwapJournal(
        swapJournalStorage,
        key.slice(prefix.length),
        chainId
      ).current();
      if (
        intent &&
        ['pending', 'partial'].includes(swapProgress(intent)) &&
        intent.transactions.some((tx) => tx.hash?.toLowerCase() === normalized)
      )
        return true;
    } catch {
      // An unreadable journal cannot establish that this transaction exists.
    }
  }

  try {
    const response = await fetch(getActiveRpcUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'tx-detail',
        method: 'eth_getTransactionByHash',
        params: [hash],
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
    });
    if (!response.ok) return false;
    const body = await response.json();
    return (
      !body.error &&
      typeof body.result?.hash === 'string' &&
      body.result.hash.toLowerCase() === normalized
    );
  } catch {
    return false;
  }
}

export function useTxTokenTransfersQuery(txHash: string | undefined) {
  return useScopedQuery<TransactionTransfers>({
    queryKey: queryKeys.txTransfers(txHash ?? ''),
    queryFn: async () => {
      const result = await fetchTxTokenTransfers(txHash as string);
      if (!result || !Array.isArray(result.items)) {
        throw new TypeError('Invalid transaction token transfer response');
      }
      return result;
    },
    enabled: Boolean(txHash),
    staleTime: 30_000,
    retry: 1,
  });
}

export function useTxDetailQuery(txHash: string | undefined) {
  const scope = useWalletQueryScope();
  const network = useMemo(() => {
    const preferences = preferencesRepository.read();
    return networkForChainId(preferences.activeChainId, preferences.networks);
  }, [scope]);
  const openedAt = useMemo(() => Date.now(), [txHash, scope]);
  const [now, setNow] = useState(Date.now);
  const transaction = useScopedQuery({
    queryKey: queryKeys.txDetail(txHash ?? ''),
    queryFn: async ({ signal }) => {
      try {
        return await fetchTxDetail(txHash as string);
      } catch (error) {
        if (!(error instanceof BlockscoutApiError) || error.status !== 404) throw error;
        // Resolve existence before publishing the 404, avoiding a false Pending state.
        throw new TxLookupError(
          error,
          await isKnownTransaction(txHash as string, network.chainId, signal)
        );
      }
    },
    enabled: Boolean(txHash),
    staleTime: 30_000,
    retry: (count, error) =>
      !(error instanceof BlockscoutApiError && error.status === 404) && count < 1,
  });
  const transfers = useTxTokenTransfersQuery(txHash);
  const { refetch: refetchTransaction } = transaction;
  const { refetch: refetchTransfers } = transfers;
  const refetch = useCallback(
    () => Promise.all([refetchTransaction(), refetchTransfers()]),
    [refetchTransaction, refetchTransfers]
  );
  const age = Math.max(now, Date.now()) - openedAt;
  const isIndexing =
    !transaction.data &&
    transaction.error instanceof TxLookupError &&
    transaction.error.knownTransaction &&
    age < INDEXING_GRACE_MS;
  const isNotFound =
    !transaction.data &&
    transaction.error instanceof BlockscoutApiError &&
    transaction.error.status === 404 &&
    !isIndexing;
  const isPending =
    isIndexing ||
    Boolean(
      transaction.data &&
      (!transaction.data.status || String(transaction.data.status) === 'pending')
    );
  const slowPending = isPending && age >= SLOW_PENDING_MS;
  const pollInterval = slowPending ? 30_000 : 4_000;

  useEffect(() => {
    if (!txHash || !isPending) return;
    const timer = window.setTimeout(() => {
      setNow(Date.now());
      void refetch();
    }, pollInterval);
    return () => window.clearTimeout(timer);
  }, [
    txHash,
    isPending,
    pollInterval,
    refetch,
    now,
    transaction.dataUpdatedAt,
    transaction.errorUpdatedAt,
  ]);

  const transferStatus: TransferStatus = transfers.isError
    ? 'unavailable'
    : transfers.isPending
      ? 'pending'
      : 'complete';
  const data: TxDetailResult | undefined = transaction.data
    ? {
        tx: transaction.data,
        tokenTransfers: transfers.data?.items ?? [],
        transferStatus,
        transferError: transfers.error,
      }
    : undefined;
  return {
    ...transaction,
    network,
    data,
    refetch,
    refetchTransfers,
    isIndexing,
    isNotFound,
    isPendingTransaction: isPending,
    slowPending,
    isError: transaction.isError && !isIndexing,
    isRefetching: transaction.isRefetching || transfers.isRefetching,
  };
}
