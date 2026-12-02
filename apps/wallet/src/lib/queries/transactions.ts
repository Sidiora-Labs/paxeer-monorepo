'use client';

/**
 * Transaction-history queries.
 *
 * Backed by `fetchPortfolioTransactions`, which returns both native txns and
 * token transfers in one call. We split the response into two derived shapes
 * the UI consumes directly so widgets don't have to re-shape on render.
 */

import { type UseQueryOptions } from '@tanstack/react-query';
import { useScopedQuery } from './scope';
import { fetchPortfolioTransactions } from '@/lib/api';
import type { WalletTransactionsResponse } from '../data';
import { queryKeys } from './keys';
import type { WalletTransaction, WalletTokenTransferItem, WalletTxType } from '@/lib/data';

export interface TxHistoryDetails {
  status: boolean | null;
  kind: WalletTxType | 'swap';
  method: string | null;
  fee: string | null;
  approvalSymbol: string | null;
  swapIn: string | null;
  swapOut: string | null;
}

export interface TxHistoryRow {
  hash: string;
  fromAddress: string;
  toAddress: string;
  amountRaw: string;
  decimals: number;
  symbol: string;
  timestamp: string | null;
  details?: TxHistoryDetails;
}

export interface TxHistoryResult {
  transactions: TxHistoryRow[];
  transfers: TxHistoryRow[];
  nextPageParams: WalletTransactionsResponse['next_page_params'];
  nextTransferPageParams: WalletTransactionsResponse['next_transfer_page_params'];
}

const PAX_DECIMALS = 18;
const PAX_SYMBOL = 'PAX';

function integerAmount(raw: string): string {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new TypeError('Transaction amount_raw must be an unsigned integer string');
  }
  return raw;
}

function transferDecimals(decimals: number | null | undefined): number {
  if (decimals == null) return PAX_DECIMALS;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    throw new TypeError('Token decimals must be an integer from 0 to 255');
  }
  return decimals;
}

export function normalizeTx(tx: WalletTransaction): TxHistoryRow {
  const method = tx.method?.split('(')[0] ?? null;
  const approval = tx.tx_type === 'approval' || method === 'approve';
  const swap = !approval && !!method && /^(swap|buy$|sell$)/i.test(method);
  const outgoing = tx.token_transfers.find(
    (transfer) =>
      transfer.from_address.toLowerCase() === tx.from_address.toLowerCase() &&
      transfer.to_address.toLowerCase() !== tx.from_address.toLowerCase()
  );
  const incoming = tx.token_transfers.find(
    (transfer) =>
      transfer.to_address.toLowerCase() === tx.from_address.toLowerCase() &&
      transfer.from_address.toLowerCase() !== tx.from_address.toLowerCase()
  );
  return {
    hash: tx.tx_hash,
    fromAddress: tx.from_address,
    toAddress: tx.to_address ?? '',
    amountRaw: integerAmount(tx.value_raw),
    decimals: PAX_DECIMALS,
    symbol: PAX_SYMBOL,
    timestamp: tx.timestamp || null,
    details: {
      status: tx.status,
      kind: approval ? 'approval' : swap ? 'swap' : tx.tx_type,
      method,
      fee: tx.gas_fee,
      approvalSymbol: approval
        ? (tx.token_transfers.find(
            (transfer) => transfer.token_address.toLowerCase() === tx.to_address?.toLowerCase()
          )?.token_symbol ?? null)
        : null,
      swapIn: swap
        ? (outgoing?.token_symbol ?? (BigInt(tx.value_raw) > 0n ? PAX_SYMBOL : null))
        : null,
      swapOut: swap
        ? (incoming?.token_symbol ??
          (/ToNative|ForETH|^sell$/i.test(method ?? '') ? PAX_SYMBOL : null))
        : null,
    },
  };
}

export function normalizeTransfer(
  transfer: WalletTokenTransferItem,
  transaction?: WalletTransaction
): TxHistoryRow {
  return {
    hash: transfer.tx_hash,
    fromAddress: transfer.from_address,
    toAddress: transfer.to_address,
    amountRaw: integerAmount(transfer.amount_raw),
    decimals: transferDecimals(transfer.token_decimals),
    symbol: transfer.token_symbol || '???',
    timestamp: transfer.timestamp || null,
    details: {
      status: transaction?.status ?? null,
      kind: 'token_transfer',
      method: transaction?.method ?? null,
      fee: transaction?.gas_fee ?? null,
      approvalSymbol: null,
      swapIn: null,
      swapOut: null,
    },
  };
}

export function normalizeHistory(data: WalletTransactionsResponse): TxHistoryResult {
  const transactions = new Map(data.transactions.map((tx) => [tx.tx_hash.toLowerCase(), tx]));
  return {
    transactions: data.transactions.map(normalizeTx),
    transfers: data.token_transfers.map((transfer) =>
      normalizeTransfer(transfer, transactions.get(transfer.tx_hash.toLowerCase()))
    ),
    nextPageParams: data.next_page_params,
    nextTransferPageParams: data.next_transfer_page_params,
  };
}

/**
 * Native transactions + token transfers for the active wallet.
 * Disabled when no address is connected.
 */
export function useTxHistoryQuery(
  address: string | undefined,
  limit: number = 50,
  options?: Partial<UseQueryOptions<TxHistoryResult>>
) {
  return useScopedQuery<TxHistoryResult>({
    queryKey: queryKeys.txHistory(address ?? '', limit),
    queryFn: async () => {
      const data = await fetchPortfolioTransactions(address as string, limit);
      return normalizeHistory(data);
    },
    enabled: Boolean(address),
    ...options,
  });
}
