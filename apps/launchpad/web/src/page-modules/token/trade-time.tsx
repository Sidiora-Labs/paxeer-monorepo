'use client';

import { useEffect, useRef, useState } from 'react';
import { displayRpc } from '@/core/display-rpc';

const times = new Map<string, Promise<string>>();

export function blockTime(hash: string): Promise<string> {
  const known = times.get(hash);
  if (known) return known;
  const pending = displayRpc().request({
    method: 'eth_getBlockByHash', params: [hash as `0x${string}`, false],
  }).then(block => {
    if (!block || block.hash?.toLowerCase() !== hash || !block.timestamp) throw new Error('Block unavailable');
    return new Date(Number(BigInt(block.timestamp)) * 1000).toISOString();
  });
  if (times.size >= 256) times.delete(times.keys().next().value!);
  times.set(hash, pending);
  void pending.catch(() => times.delete(hash));
  return pending;
}

export function TradeTime({ hash }: { hash: string }) {
  const cell = useRef<HTMLTableCellElement>(null);
  const [iso, setIso] = useState<string>();
  useEffect(() => {
    if (!cell.current || typeof IntersectionObserver === 'undefined') return;
    let active = true;
    // Fetch only rows in view, including the part of a phone row reached by swiping.
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void blockTime(hash.toLowerCase()).then(value => { if (active) setIso(value); }, () => {});
    });
    observer.observe(cell.current.parentElement!);
    return () => { active = false; observer.disconnect(); };
  }, [hash]);
  return (
    <td ref={cell} className="text-right text-xs tabular-nums text-text-muted">
      {iso ? <time dateTime={iso} title={iso}>{iso.slice(11, 19)}<br />{iso.slice(0, 10)}</time> : '—'}
    </td>
  );
}
