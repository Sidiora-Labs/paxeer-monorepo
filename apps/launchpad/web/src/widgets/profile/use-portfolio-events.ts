import { useEffect, useMemo, useRef, useState } from 'react';
import { PAXEER_BLOCK_MS } from '@/core/chain-timing';
import { onPortfolioUpdate, onReceipt, onStreamPrice, onStreamTrade, type LiveFill } from '@/core/market/live-fill';
import type { TrackedPortfolio } from './account-transport';
import { markPortfolio, receiptPortfolio } from './receipt-portfolio';

export function usePortfolioEvents<T>(wallet: string | undefined, epoch: number | undefined, data: T | undefined,
  refetch: (options: { cancelRefetch: boolean }) => Promise<{ data?: T }>) {
  const current = useRef(data);
  current.current = data;
  const [pending, setPending] = useState<LiveFill[]>([]);
  const [marks, setMarks] = useState<Map<string, LiveFill['price']>>(new Map());
  useEffect(() => {
    setPending([]);
    setMarks(new Map());
    if (!wallet) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let generation = 0;
    let target = 0n;
    const read = async (version: number, retries = 0) => {
      if (document.hidden || version !== generation) return;
      const result = await refetch({ cancelRefetch: false });
      if (version !== generation || !target) return;
      const book = result.data as TrackedPortfolio | undefined;
      if (book && BigInt(book.data.summary.watermark.height) >= target) {
        target = 0n;
        setPending(rows => rows.filter(fill => BigInt(fill.row.position.height) > BigInt(book.data.summary.watermark.height)));
      } else if (retries < 3) {
        timer = setTimeout(() => void read(version, retries + 1), PAXEER_BLOCK_MS);
      } else target = 0n;
    };
    const wake = () => {
      clearTimeout(timer);
      void read(++generation);
    };
    const seen = new Set<string>();
    const receipt = onReceipt(fill => {
      if (fill.row.sender.toLowerCase() !== wallet) return;
      seen.add(fill.row.position.transactionHash.toLowerCase());
      if (seen.size > 100) seen.delete(seen.values().next().value!);
      setPending(rows => [...rows.slice(-99), fill]);
      const height = BigInt(fill.row.position.height);
      if (height > target) target = height;
      wake();
    });
    const trade = onStreamTrade(row => {
      if (row.sender.toLowerCase() === wallet && !seen.has(row.position.transactionHash.toLowerCase())) wake();
    });
    const remember = (mark: LiveFill['price']) => {
      const key = mark.baseAsset.address?.toLowerCase();
      if (!key) return;
      setMarks(current => {
        const previous = current.get(key);
        if (previous && Date.parse(previous.source.observedAt) > Date.parse(mark.source.observedAt)) return current;
        const next = new Map(current);
        next.set(key, mark);
        if (next.size > 100) next.delete(next.keys().next().value!);
        return next;
      });
    };
    const price = onStreamPrice(remember);
    const portfolio = onPortfolioUpdate(update => {
      if (update.summary.wallet.toLowerCase() !== wallet) return;
      const book = current.current as TrackedPortfolio | undefined;
      let changed = false;
      for (const change of update.changes) {
        const row = change.position;
        if (row?.markPrice) remember(row.markPrice);
        const position = book?.data.positions.find(item => item.positionId === change.positionId);
        if (row ? row.balanceRaw !== position?.balanceRaw : !!position) changed = true;
      }
      if (changed && !target) wake();
    });
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      generation++;
      receipt();
      trade();
      price();
      portfolio();
      clearTimeout(timer);
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [wallet, epoch, refetch]);
  return useMemo(() => {
    if (!wallet || !data) return data;
    const book = data as unknown as TrackedPortfolio;
    return Array.from(marks.values()).reduce(markPortfolio, pending.reduce(receiptPortfolio, book)) as T;
  }, [data, wallet, pending, marks]);
}
