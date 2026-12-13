import { useEffect, useMemo, useRef, useState } from 'react';
import { PAXEER_BLOCK_MS } from '@/core/chain-timing';
import { browserMarketClient } from '@/core/market/client';
import { subscribeMarketTopics, TopicConnectionPolicyError } from '@/core/realtime/data-stream';
import { later, onPortfolioUpdate, onReceipt, onStreamPrice, onStreamTrade, type LiveFill } from '@/core/market/live-fill';
import type { TrackedPortfolio } from './account-transport';
import { markPortfolio, receiptPortfolio } from './receipt-portfolio';

export function usePortfolioEvents<T>(wallet: string | undefined, epoch: number | undefined, data: T | undefined,
  refetch: (options: { cancelRefetch: boolean }) => Promise<{ data?: T }>) {
  const incoming = wallet ? data as TrackedPortfolio | undefined : undefined;
  const accepted = useRef<{ wallet: string; epoch?: number; book: TrackedPortfolio } | undefined>(undefined);
  const previous = accepted.current;
  const book = incoming && previous && previous.wallet === wallet && previous.epoch === epoch &&
    BigInt(previous.book.data.summary.watermark.height) > BigInt(incoming.data.summary.watermark.height)
    ? previous.book : incoming;
  useEffect(() => {
    accepted.current = wallet && book ? { wallet, epoch, book } : undefined;
  }, [wallet, epoch, book]);
  const current = useRef(book);
  current.current = book;
  const [pending, setPending] = useState<LiveFill[]>([]);
  const [marks, setMarks] = useState<Map<string, LiveFill['price']>>(new Map());
  const topics = book?.data.positions.flatMap(row => {
    const reference = row.markPrice?.source.sourceReference;
    if (!reference || !/^pool:0x[0-9a-f]{40}$/i.test(reference)) return [];
    return ['market.trades.' + reference.slice(5).toLowerCase()];
  }).sort().join(',') ?? '';
  const commit = useRef<(height: bigint) => void>(() => {});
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
    // A trade frame is emitted after the indexed fill becomes readable. A
    // receipt read may still be in flight or have returned an older head.
    let latest = 0n;
    commit.current = height => {
      if (height <= latest || height <= BigInt(current.current?.data.summary.watermark.height ?? 0)) return;
      latest = height;
      wake();
    };
    const seen = new Set<string>();
    const receipt = onReceipt(fill => {
      if (fill.row.sender.toLowerCase() !== wallet) return;
      if (seen.has(fill.row.eventId)) return;
      seen.add(fill.row.eventId);
      if (seen.size > 100) seen.delete(seen.values().next().value!);
      setPending(rows => [...rows.slice(-99), fill].sort((a, b) =>
        later(a.row.position, b.row.position) ? 1 : later(b.row.position, a.row.position) ? -1 : 0));
      const height = BigInt(fill.row.position.height);
      if (height > target) target = height;
      wake();
    });
    const trade = onStreamTrade(row => {
      if (row.sender.toLowerCase() === wallet) commit.current(BigInt(row.position.height));
    });
    const remember = (mark: LiveFill['price']) => {
      const key = mark.baseAsset.address?.toLowerCase();
      if (!key) return;
      setMarks(current => {
        const previous = current.get(key);
        if (previous && (previous.source.position && mark.source.position
          ? !later(mark.source.position, previous.source.position)
          : Date.parse(previous.source.observedAt) > Date.parse(mark.source.observedAt))) return current;
        const next = new Map(current);
        next.set(key, mark);
        if (next.size > 100) next.delete(next.keys().next().value!);
        return next;
      });
    };
    const price = onStreamPrice(remember);
    const portfolio = onPortfolioUpdate(update => {
      if (update.summary.wallet.toLowerCase() !== wallet) return;
      const book = current.current;
      const height = BigInt(update.summary.watermark.height);
      if (book && height < BigInt(book.data.summary.watermark.height)) return;
      let changed = false;
      for (const change of update.changes) {
        const row = change.position;
        if (row?.markPrice) remember(row.markPrice);
        const position = book?.data.positions.find(item => item.positionId === change.positionId);
        if (row ? row.balanceRaw !== position?.balanceRaw : !!position) changed = true;
      }
      if (changed || target) commit.current(height);
    });
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      generation++;
      commit.current = () => {};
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
  useEffect(() => {
    if (!wallet || !topics || typeof WebSocket === 'undefined') return;
    // Share the public stream. Only the portfolio service knows the full
    // accounting and spot mark, including trades by a different holder.
    const wanted = [...new Set(topics.split(','))].slice(0, 20);
    try {
      return subscribeMarketTopics(browserMarketClient(), {
        topics: wanted,
        onEvent: event => {
          if (event.watermark) commit.current(BigInt(event.watermark.height));
        },
        onSnapshot: snapshot => {
          let height = 0n;
          for (const entry of snapshot.topics) {
            if (!entry.watermark) continue;
            const next = BigInt(entry.watermark.height);
            if (next > height) height = next;
          }
          commit.current(height);
        },
      });
    } catch (error) {
      if (!(error instanceof TopicConnectionPolicyError)) throw error;
    }
  }, [wallet, epoch, topics]);
  return useMemo(() => {
    if (!wallet || !book) return data;
    return Array.from(marks.values()).reduce(markPortfolio, pending.reduce(receiptPortfolio, book)) as T;
  }, [data, book, wallet, pending, marks]);
}
