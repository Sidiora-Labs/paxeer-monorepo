'use client';
import { useEffect, useRef, useState } from 'react';
import type { Trade } from './market-presentation';

export type Preview = Pick<Trade, 'poolAddress' | 'side' | 'sender' | 'tokenAmountRaw' | 'usdlAmountRaw'> & {
  provisional: true;
  sequence: string;
  priceWad: string;
  ordinal: string;
  globalIndex: string;
  position: Omit<Trade['position'], 'blockHash'>;
  recipient: null;
  recipientAttribution: 'unavailable';
};

export function parsePreview(pool: string, data: string): Preview[] {
  return parsePreviewPools(new Set([pool]), data).filter(row => row.poolAddress === pool);
}

function parsePreviewPools(pools: ReadonlySet<string>, data: string): Preview[] {
  const rows: unknown = JSON.parse(data);
  if (!Array.isArray(rows) || rows.length > 1024) throw new Error('Invalid preview');
  return rows.map(row => {
    if (typeof row !== 'object' || row === null || typeof row.Pool !== 'string' || !pools.has(row.Pool) || !/^0x[0-9a-f]{64}$/.test(row.Hash) || !/^0x[0-9a-f]{40}$/.test(row.Sender)
      || !['buy', 'sell'].includes(row.Side)
      || ![row.Token, row.Quote, row.PriceWad, row.Seq, row.Height].every(v => typeof v === 'string' && /^[1-9]\d{0,77}$/.test(v))
      || ![row.Ord, row.Index, row.LogIndex || '0'].every(v => typeof v === 'string' && /^(0|[1-9]\d{0,19})$/.test(v))) {
      throw new Error('Invalid preview row');
    }
    const globalIndex = typeof row.LogIndex === 'string' && row.LogIndex.length > 0 ? row.LogIndex : '';
    return { provisional: true, sequence: row.Seq, priceWad: row.PriceWad, ordinal: row.Ord, globalIndex,
      poolAddress: row.Pool, sender: row.Sender, side: row.Side, tokenAmountRaw: row.Token, usdlAmountRaw: row.Quote,
      recipient: null, recipientAttribution: 'unavailable',
      position: { chainId: '125', transactionHash: row.Hash, height: row.Height, transactionIndex: row.Index, logIndex: globalIndex || row.Ord },
    };
  });
}

export function tradePreviewListsEnabled() {
  if (process.env.NEXT_PUBLIC_TRADE_PREVIEW_LISTS === '1') return true;
  try { return window.sessionStorage.getItem('trade-preview-lists') === '1'; } catch { return false; }
}

type PreviewListener = (rows: ReadonlyMap<string, Preview[]>) => void;
type Subscription = { pools: string[]; listener: PreviewListener };
const EMPTY_PREVIEW_ROWS: ReadonlyMap<string, Preview[]> = new Map();
export const EMPTY_PREVIEWS: Preview[] = [];

type PreviewStreamOptions = {
  pools: readonly string[];
  onMessage: (data: string) => void;
  onClear: () => void;
  manageExpiry?: boolean;
};

/** Owns the common EventSource lifetime rules for the coin and list hooks. */
export function openPreviewStream({ pools, onMessage, onClear, manageExpiry = true }: PreviewStreamOptions) {
  let source: EventSource | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const closeSource = () => { source?.close(); source = undefined; };
  const clear = () => {
    if (expiry !== undefined) clearTimeout(expiry);
    expiry = undefined;
    onClear();
  };
  const connect = () => {
    if (disposed || document.hidden || typeof EventSource === 'undefined') return;
    clearTimeout(retry);
    closeSource();
    const query = pools.length === 1 ? `pool=${pools[0]}` : `pools=${pools.join(',')}`;
    const next = new EventSource('/api/trade-preview?' + query);
    source = next;
    next.onerror = () => {
      clear();
      if (next.readyState === EventSource.CLOSED && !disposed && !document.hidden) {
        retry = setTimeout(connect, 10_000 + Math.random() * 5_000);
      }
    };
    next.onmessage = event => {
      try {
        onMessage(event.data);
        if (manageExpiry) {
          if (expiry !== undefined) clearTimeout(expiry);
          expiry = setTimeout(clear, 4_000);
        }
      } catch {
        clear();
      }
    };
  };
  const onVisibility = () => {
    if (document.hidden) {
      clearTimeout(retry);
      retry = undefined;
      closeSource();
      clear();
    } else connect();
  };
  document.addEventListener('visibilitychange', onVisibility);
  connect();
  return (clearFrames = true) => {
    disposed = true;
    document.removeEventListener('visibilitychange', onVisibility);
    clearTimeout(retry);
    closeSource();
    if (clearFrames) clear();
  };
}

function selectedPools(subscriptions: Iterable<Subscription>): string[] {
  const lists = [...subscriptions].map(item => [...new Set(item.pools.map(pool => pool.toLowerCase()))]);
  const selected: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; selected.length < 50; index += 1) {
    let added = false;
    for (const list of lists) {
      const pool = list[index];
      if (pool && !seen.has(pool)) {
        seen.add(pool);
        selected.push(pool);
        added = true;
        if (selected.length === 50) break;
      }
    }
    if (!added) break;
  }
  return selected;
}

// One EventSource is shared by all list hooks on a page. Pool order is excluded
// from the key so ranking reorders do not reconnect the stream.
const listHub = {
  subscriptions: new Set<Subscription>(),
  source: undefined as EventSource | undefined,
  pools: [] as string[],
  rows: EMPTY_PREVIEW_ROWS,
  lastMessage: undefined as string | undefined,
  expiryTimer: undefined as ReturnType<typeof setTimeout> | undefined,
  reconnectTimer: undefined as ReturnType<typeof setTimeout> | undefined,
  closeStream: undefined as ((clearFrames?: boolean) => void) | undefined,
  subscribe(subscription: Subscription) {
    this.subscriptions.add(subscription);
    this.scheduleReconnect();
    subscription.listener(this.rows);
    return () => {
      this.subscriptions.delete(subscription);
      if (this.subscriptions.size === 0) {
        this.scheduleReconnect();
      } else this.scheduleReconnect();
    };
  },
  scheduleReconnect() {
    if (this.reconnectTimer !== undefined) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.reconnectIfNeeded();
    }, 1000);
  },
  reconnectIfNeeded() {
    const next = selectedPools(this.subscriptions);
    const nextKey = [...next].sort().join(',');
    if (nextKey === [...this.pools].sort().join(',')) return;
    const retained = new Set(next);
    const retainedRows = new Map([...this.rows].filter(([pool]) => retained.has(pool)));
    this.rows = retainedRows.size === 0 ? EMPTY_PREVIEW_ROWS : retainedRows;
    this.closeStream?.(false);
    this.closeStream = undefined;
    this.lastMessage = undefined;
    this.pools = next;
    if (this.rows.size > 0 || next.length === 0) {
      for (const item of this.subscriptions) item.listener(this.rows);
    }
    if (next.length === 0 || typeof EventSource === 'undefined') {
      if (next.length === 0 && this.expiryTimer !== undefined) {
        clearTimeout(this.expiryTimer);
        this.expiryTimer = undefined;
      }
      return;
    }
    const streamPools = [...next];
    this.closeStream = openPreviewStream({
      pools: streamPools,
      manageExpiry: false,
      onMessage: data => {
        if (this.pools.join(',') !== streamPools.join(',')) return;
        if (this.expiryTimer !== undefined) clearTimeout(this.expiryTimer);
        this.expiryTimer = setTimeout(() => {
          this.expiryTimer = undefined;
          this.lastMessage = undefined;
          if (this.rows.size === 0) return;
          this.rows = EMPTY_PREVIEW_ROWS;
          for (const item of this.subscriptions) item.listener(this.rows);
        }, 4_000);
        if (data === this.lastMessage) return;
        this.lastMessage = data;
        const parsed = parsePreviewPools(new Set(streamPools), data);
        const nextRows = new Map<string, Preview[]>();
        for (const pool of streamPools) {
          const rows = parsed.filter(row => row.poolAddress === pool);
          if (rows.length > 0) nextRows.set(pool, rows);
        }
        this.rows = nextRows.size === 0 ? EMPTY_PREVIEW_ROWS : nextRows;
        for (const item of this.subscriptions) item.listener(this.rows);
      },
      onClear: () => {
        if (this.pools.join(',') !== streamPools.join(',')) return;
        if (this.expiryTimer !== undefined) clearTimeout(this.expiryTimer);
        this.expiryTimer = undefined;
        this.lastMessage = undefined;
        if (this.rows.size === 0) return;
        this.rows = EMPTY_PREVIEW_ROWS;
        for (const item of this.subscriptions) item.listener(this.rows);
      },
    });
  },
};

export function useTradePreviewLists(pools: readonly string[], enabled: boolean) {
  const [rows, setRows] = useState<ReadonlyMap<string, Preview[]>>(EMPTY_PREVIEW_ROWS);
  const wantedPools = [...new Set(pools.map(pool => pool.toLowerCase()))];
  const wantedPoolsRef = useRef(wantedPools);
  wantedPoolsRef.current = wantedPools;
  const subscriptionRef = useRef<Subscription | null>(null);
  if (subscriptionRef.current) subscriptionRef.current.pools = wantedPools;
  const poolKey = [...wantedPools].sort().join(',');
  useEffect(() => {
    if (!enabled || !tradePreviewListsEnabled() || !poolKey) {
      setRows(current => current.size === 0 ? current : EMPTY_PREVIEW_ROWS);
      return;
    }
    const subscription = { pools: wantedPoolsRef.current, listener: setRows };
    subscriptionRef.current = subscription;
    const unsubscribe = listHub.subscribe(subscription);
    return () => {
      subscriptionRef.current = null;
      unsubscribe();
    };
  }, [enabled, poolKey]);
  return rows;
}

export function pendingRows(previews: readonly Preview[], rows: readonly Trade[]) {
  return previews.filter(p => !rows.some(r => r.position.transactionHash.toLowerCase() === p.position.transactionHash
    && (!p.globalIndex || p.globalIndex === r.position.logIndex)));
}

// The build flag shows provisional rows to everyone; one browser session can opt in to compare both.
export function tradePreviewEnabled() {
  if (process.env.NEXT_PUBLIC_TRADE_PREVIEW === '1') return true;
  try { return window.sessionStorage.getItem('trade-preview') === '1'; } catch { return false; }
}

export function tradePreviewChartEnabled() {
  if (process.env.NEXT_PUBLIC_TRADE_PREVIEW_CHART === '1') return true;
  try { return window.sessionStorage.getItem('trade-preview-chart') === '1'; } catch { return false; }
}

export function tradePreviewStatsEnabled() {
  if (process.env.NEXT_PUBLIC_TRADE_PREVIEW_STATS === '1') return true;
  try { return window.sessionStorage.getItem('trade-preview-stats') === '1'; } catch { return false; }
}

export function useTradePreview(pool: string, live: boolean, rows: readonly Trade[]) {
  const [frames, setFrames] = useState<Preview[]>(EMPTY_PREVIEWS);
  useEffect(() => {
    if (!live || typeof EventSource === 'undefined' || (!tradePreviewEnabled() && !tradePreviewChartEnabled() && !tradePreviewStatsEnabled())) return;
    return openPreviewStream({
      pools: [pool],
      onMessage: data => {
        const next = parsePreview(pool, data);
        setFrames(old => next.length || old.length ? next : old);
      },
      onClear: () => setFrames(old => old.length ? [] : old),
    });
  }, [pool, live]);
  const allPreviews = live && frames[0]?.poolAddress === pool ? frames : EMPTY_PREVIEWS;
  return { previews: tradePreviewEnabled() ? pendingRows(allPreviews, rows) : [], allPreviews };
}
