'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Address } from 'viem';
import { PAXEER_BLOCK_MS } from '@/core/chain-timing';
import { onReceipt, onStreamTrade } from '@/core/market/live-fill';
import { boundedRead } from './transaction-controls/quote-refresh';
import { failureReason } from './transaction-controls/runtime';

export interface BalanceReader {
  reviewBalances?(usdl: Address, token: Address, account: Address, signal: AbortSignal): Promise<{height: bigint; usdl: bigint; token: bigint}>;
  readBalance(token: Address, account: Address, blockNumber?: bigint, signal?: AbortSignal): Promise<bigint>;
}

export function authenticatedFor(walletSelected: boolean, connected: string | null | undefined, sessionWallet: string | null | undefined): boolean {
  return walletSelected && !!connected && !!sessionWallet && connected.toLowerCase() === sessionWallet.toLowerCase();
}

export interface LiveBalances {
  usdl: bigint | null;
  token: bigint | null;
  observedAt: number | undefined;
  error: string | undefined;
  refresh(): void;
  reviewHead(signal: AbortSignal): Promise<bigint> | undefined;
}

export interface LiveBalanceArgs {
  reader: BalanceReader | null;
  usdl: Address | null;
  token: Address | null;
  account: Address | null;
  enabled: boolean;
  scope?: string;
  header?: boolean;
}

const empty = { usdl: null, token: null, observedAt: undefined, error: undefined };
type Reading = Omit<LiveBalances, 'refresh' | 'reviewHead'>;

// The header and panel can observe the same receipt. Share only simultaneous,
// immutable block reads on chain 125, never cache a latest balance.
const pinned = new Map<string, Promise<bigint>>();
function readPinned(reader: BalanceReader, asset: Address, owner: Address, height: bigint) {
  const key = [asset, owner, height].join('|').toLowerCase();
  const pending = pinned.get(key);
  if (pending) return pending;
  const read = reader.readBalance(asset, owner, height).finally(() => pinned.delete(key));
  pinned.set(key, read);
  return read;
}

export function useLiveBalances({ reader, usdl, token, account, enabled, scope = '', header = false }: LiveBalanceArgs): LiveBalances {
  const [state, setState] = useState<Reading & { key?: string; reader?: BalanceReader }>(empty);
  const reviewRef = useRef<LiveBalances['reviewHead']>(() => undefined);
  const refreshRef = useRef<() => void>(() => {});
  const key = enabled && account && usdl && (token || header) ? [account, usdl, token, scope].join('|').toLowerCase() : '';

  useEffect(() => {
    setState(empty);
    if (!key || !reader || !account || !usdl) return;
    let held: Reading = empty;
    let observedHeight: bigint | undefined;
    const commit = (next: Reading) => {
      held = next;
      setState({ ...next, key, reader });
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    let review: Promise<bigint> | undefined;
    let proof: { height: bigint; expected: Reading; tries: number } | undefined;
    const stop = () => {
      clearTimeout(timer);
      controller?.abort();
      review = undefined;
      controller = undefined;
    };
    const visible = () => document.visibilityState !== 'hidden';
    const refresh = async () => {
      if (controller || !visible()) return;
      clearTimeout(timer);
      controller = new AbortController();
      const { signal } = controller;
      const check = proof;
      const read = (asset: Address) => check
        ? readPinned(reader, asset, account, check.height)
        : reader.readBalance(asset, account, undefined, signal);
      try {
        const results = await Promise.allSettled([read(usdl), token ? read(token) : null]);
        if (signal.aborted) return;
        const [quote, base] = results;
        if (quote.status === 'rejected') throw quote.reason;
        if (base.status === 'rejected') throw base.reason;
        const expected = check?.expected;
        if (expected && ((expected.usdl !== null && quote.value !== expected.usdl) ||
            (expected.token !== null && base.value !== expected.token))) {
          // Never qualify an unconfirmed projection for the next order.
          if (check.tries < 3) return;
          // A persistent difference can include another transfer in this block.
          // Prefer the pinned balances over the receipt projection.
        }
        proof = undefined;
        observedHeight = check?.height;
        commit({ usdl: quote.value, token: base.value, observedAt: Date.now(), error: undefined });
      } catch (error) {
        if (signal.aborted || (check && check.tries < 3)) return;
        proof = undefined;
        commit({ ...held, error: failureReason(error) });
      } finally {
        if (!signal.aborted) {
          controller = undefined;
          if (proof && visible()) {
            proof.tries++;
            timer = setTimeout(refresh, PAXEER_BLOCK_MS);
          }
        }
      }
    };
    const wake = () => {
      if (!visible()) stop();
      else if (!proof || !controller) void refresh();
    };
    const confirmed = new Set<string>();
    const release = onReceipt(({ row, price }) => {
      if (row.sender.toLowerCase() !== account.toLowerCase() || price.quoteAsset.address?.toLowerCase() !== usdl.toLowerCase()) return;
      stop();
      confirmed.add(row.position.transactionHash.toLowerCase());
      if (confirmed.size > 100) confirmed.delete(confirmed.values().next().value!);
      // An in-flight review can already include the order when the wallet
      // returns its receipt. Never apply that delta twice.
      const height = BigInt(row.position.height);
      if (observedHeight !== undefined && observedHeight >= height) return;
      const sign = row.side === 'buy' ? 1n : -1n;
      const quote = held.usdl === null ? null : held.usdl - sign * BigInt(row.usdlAmountRaw);
      const base = held.token === null ? null : held.token + (price.baseAsset.address?.toLowerCase() === token?.toLowerCase() ? sign * BigInt(row.tokenAmountRaw) : 0n);
      commit({ usdl: quote !== null && quote < 0n ? null : quote, token: base !== null && base < 0n ? null : base, observedAt: undefined, error: undefined });
      proof = { height, expected: held, tries: 0 };
      void refresh();
    });
    const stream = onStreamTrade(row => {
      if (row.sender.toLowerCase() !== account.toLowerCase() || confirmed.has(row.position.transactionHash.toLowerCase())) return;
      if (!proof) void refresh();
    });
    // Share the renewal's head read with both balance hints. A pinned
    // receipt reconciliation always takes priority over a latest snapshot.
    reviewRef.current = signal => {
      if (!reader.reviewBalances || !token || proof || !visible() || signal.aborted) return;
      if (controller) return review;
      const current = controller = new AbortController();
      const abort = () => current.abort();
      signal.addEventListener('abort', abort, { once: true });
      const sample = reader.reviewBalances.bind(reader);
      review = boundedRead(current.signal, scope => sample(usdl, token, account, scope)).then(snapshot => {
        current.signal.throwIfAborted();
        observedHeight = snapshot.height;
        commit({ usdl: snapshot.usdl, token: snapshot.token, observedAt: Date.now(), error: undefined });
        return snapshot.height;
      }).finally(() => {
        signal.removeEventListener('abort', abort);
        if (controller === current) {
          controller = undefined;
          review = undefined;
        }
      });
      return review;
    };
    refreshRef.current = wake;
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    window.addEventListener('incipio:fees-claimed', wake);
    // A preset, an initial quote and the first balance display share one head.
    const initial = new AbortController();
    const first = reviewRef.current(initial.signal);
    if (first) void first.catch(() => { if (!initial.signal.aborted) wake(); });
    else wake();
    return () => {
      initial.abort();
      stop();
      release();
      stream();
      refreshRef.current = () => {};
      reviewRef.current = () => undefined;
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
      window.removeEventListener('incipio:fees-claimed', wake);
    };
  }, [key, reader, account, token, usdl]);

  const refresh = useCallback(() => refreshRef.current(), []);
  const reviewHead = useCallback((signal: AbortSignal) => reviewRef.current(signal), []);
  return { ...(key && state.key === key && state.reader === reader ? state : empty), refresh, reviewHead };
}
