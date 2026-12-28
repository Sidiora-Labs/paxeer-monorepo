import { useCallback, useSyncExternalStore } from 'react';
import type { Hash } from 'viem';
import { spendRefusal } from '@/core/wallet-sdk/spend-refusal';
import { isWalletRefusal, UnclearTrade, type TradeError } from '../trade-copy';
import type { PendingAttemptRecord } from './domain';

type Swap = string | { hash: Hash; approval?: string; cleanupPending: boolean };
type Pending = {
  waiting?: symbol;
  swap?: Swap;
  attempt?: PendingAttemptRecord;
  lost?: boolean;
  batch?: boolean;
};

// One synchronous admission point for every panel in this document. Only
// accepted hashes and batches use the existing durable recovery paths.
export const pendingSwaps = new Map<string, Pending>();
export const orderKey = (account: string, chainId: number) =>
  `incipio:swap:1:${chainId}:${account.toLowerCase()}`;
const listeners = new Set<(key: string, error?: TradeError) => void>();

function publish(key: string, next: Pending, error?: TradeError) {
  if (next.waiting || next.swap || next.attempt || next.lost || next.batch) pendingSwaps.set(key, next);
  else pendingSwaps.delete(key);
  for (const listener of listeners) listener(key, error);
}

export function usePageOrder(key: string | undefined, onError: (error: TradeError | null) => void) {
  const subscribe = useCallback((notify: () => void) => {
    const listener = (changed: string, error?: TradeError) => {
      if (changed !== key) return;
      if (error) onError(error);
      else if (pendingSwaps.get(key)?.waiting) onError(null);
      notify();
    };
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, [key, onError]);
  return useSyncExternalStore(subscribe, () => key ? pendingSwaps.get(key) : undefined, () => undefined);
}

export function reserveOrder(key: string) {
  if (pendingSwaps.has(key)) return;
  const waiting = Symbol();
  publish(key, { waiting });
  return (error?: unknown) => {
    const current = pendingSwaps.get(key);
    if (current?.waiting !== waiting) return;
    const spend = spendRefusal(error);
    const refused = spend || (isWalletRefusal(error) ? 'Nothing was sent.' : undefined);
    const lost = error instanceof UnclearTrade && !current.swap && !current.batch;
    publish(key, { ...current, waiting: undefined, lost }, refused ? { spend: refused } : undefined);
  };
}

export function rememberSwap(key: string, swap?: Swap) {
  publish(key, { ...pendingSwaps.get(key), swap });
}

export function rememberTrade(attempt: PendingAttemptRecord) {
  const key = orderKey(attempt.from, attempt.chainId);
  const current = pendingSwaps.get(key);
  if (current?.waiting) publish(key, { ...current, attempt });
}

export function finishTrade(account: string, hash: string) {
  const key = orderKey(account, 125);
  const current = pendingSwaps.get(key);
  if (current?.attempt?.txHash.toLowerCase() === hash.toLowerCase())
    publish(key, { ...current, attempt: undefined });
}

export function rememberBatch(account: string, batch: boolean) {
  const key = orderKey(account, 125);
  const current = pendingSwaps.get(key);
  if (current?.waiting || current?.batch) publish(key, { ...current, batch });
}
