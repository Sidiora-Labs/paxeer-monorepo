'use client';
import { useEffect, useState } from 'react';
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
  const rows: unknown = JSON.parse(data);
  if (!Array.isArray(rows) || rows.length > 1024) throw new Error('Invalid preview');
  return rows.map(row => {
    if (row.Pool !== pool || !/^0x[0-9a-f]{64}$/.test(row.Hash) || !/^0x[0-9a-f]{40}$/.test(row.Sender)
      || !['buy', 'sell'].includes(row.Side)
      || ![row.Token, row.Quote, row.PriceWad, row.Seq, row.Height].every(v => typeof v === 'string' && /^[1-9]\d{0,77}$/.test(v))
      || ![row.Ord, row.Index, row.LogIndex || '0'].every(v => typeof v === 'string' && /^(0|[1-9]\d{0,19})$/.test(v))) {
      throw new Error('Invalid preview row');
    }
    return { provisional: true, sequence: row.Seq, priceWad: row.PriceWad, ordinal: row.Ord, globalIndex: row.LogIndex,
      poolAddress: pool, sender: row.Sender, side: row.Side, tokenAmountRaw: row.Token, usdlAmountRaw: row.Quote,
      recipient: null, recipientAttribution: 'unavailable',
      position: { chainId: '125', transactionHash: row.Hash, height: row.Height, transactionIndex: row.Index, logIndex: row.LogIndex || row.Ord },
    };
  });
}

export function pendingRows(previews: Preview[], rows: readonly Trade[]) {
  return previews.filter(p => !rows.some(r => r.position.transactionHash.toLowerCase() === p.position.transactionHash
    && (!p.globalIndex || p.globalIndex === r.position.logIndex)));
}

// The build flag shows provisional rows to everyone; one browser session can opt in to compare both.
export function tradePreviewEnabled() {
  if (process.env.NEXT_PUBLIC_TRADE_PREVIEW === '1') return true;
  try { return window.sessionStorage.getItem('trade-preview') === '1'; } catch { return false; }
}

export function useTradePreview(pool: string, live: boolean, rows: readonly Trade[]) {
  const [frames, setFrames] = useState<Preview[]>([]);
  useEffect(() => {
    if (!live || typeof EventSource === 'undefined' || !tradePreviewEnabled()) return;
    let stream: EventSource | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    function clear() { clearTimeout(expiry); setFrames(old => old.length ? [] : old); }
    function connect() {
      clearTimeout(retry);
      stream?.close();
      clear();
      if (document.hidden) return;
      const source = new EventSource('/api/trade-preview?pool=' + pool);
      stream = source;
      // The browser reopens a dropped stream itself, but gives up for good on an answer that is not a stream.
      source.onerror = () => {
        clear();
        clearTimeout(retry);
        if (source.readyState === EventSource.CLOSED) retry = setTimeout(connect, 10_000 + Math.random() * 5_000);
      };
      source.onmessage = event => {
        clearTimeout(expiry);
        try { const next = parsePreview(pool, event.data); setFrames(old => next.length || old.length ? next : old); } catch { clear(); }
        expiry = setTimeout(clear, 4000);
      };
    }
    connect();
    document.addEventListener('visibilitychange', connect);
    return () => { document.removeEventListener('visibilitychange', connect); clearTimeout(retry); stream?.close(); clear(); };
  }, [pool, live]);
  return live && frames[0]?.poolAddress === pool ? pendingRows(frames, rows) : [];
}
