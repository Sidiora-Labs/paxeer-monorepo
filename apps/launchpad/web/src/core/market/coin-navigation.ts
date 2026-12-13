'use client';

import { createContext, useEffect, type MouseEvent, type PointerEvent, type TouchEvent } from 'react';
import type { PoolSnapshot, PoolStats } from './pool-resolver';
import { chartSettings } from '@/widgets/coin/use-chart-settings';
import { scheduleChartAssets } from './chart-assets';
import { startHistory, confirmHistory } from './opening-history';

export interface CoinSeed {
  poolAddress: string;
  tokenAddress?: string | null;
  name: string;
  symbol: string;
  image: string | null;
  stats?: PoolStats | null;
}

export const PendingSnapshot = createContext<Promise<{ data: PoolSnapshot | null }> | undefined>(undefined);
export const PendingPool = createContext<string | null>(null);

export function newerStats(current: PoolStats | null, incoming?: PoolStats | null) {
  if (!current) return incoming ?? null;
  if (!incoming || incoming.poolAddress.toLowerCase() !== current.poolAddress.toLowerCase()) return current;
  const a = current.watermark, b = incoming.watermark;
  if (BigInt(a.height) !== BigInt(b.height)) return BigInt(a.height) > BigInt(b.height) ? current : incoming;
  return BigInt(a.projectionRevision) > BigInt(b.projectionRevision) ? current : incoming;
}

let destination: CoinSeed | undefined;

export function consumeSeed(seed: CoinSeed) {
  if (destination === seed) destination = undefined;
}
let hover: ReturnType<typeof setTimeout> | undefined;
let hovered: Element | undefined;
let restore: { path: string; pool: string; index: number; positions: number[] } | undefined;

export function seedFor(pool: string) {
  return destination?.poolAddress === pool.toLowerCase() ? destination : undefined;
}

function cancelHover() {
  clearTimeout(hover);
  hovered = undefined;
}

export function prepareChart() {
  void import('@/widgets/trading/tv-chart').catch(() => {});
}

function intent(row: CoinSeed) {
  prepareChart();
  startHistory(row.poolAddress, chartSettings().interval);
}

function link(event: MouseEvent | TouchEvent) {
  return event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="/coin/"]') : null;
}

function ancestors(item: Element) {
  const result: HTMLElement[] = [];
  for (let parent = item.parentElement; parent; parent = parent.parentElement) result.push(parent);
  return result;
}

export function coinLink(row: CoinSeed) {
  return {
    onPointerMove(event: PointerEvent) {
      const target = link(event);
      if (!target || hovered === target || event.pointerType !== 'mouse' || event.buttons) return;
      cancelHover();
      hovered = target;
      hover = setTimeout(() => {
        if (target.isConnected && !document.hidden) intent(row);
      }, 80);
    },
    onPointerLeave: cancelHover,
    onPointerDown(event: PointerEvent) {
      cancelHover();
      // Touch contacts can start a scroll. Wait for the confirmed tap.
      if (event.pointerType !== 'touch' && event.button === 0 && link(event)) intent(row);
    },
    onClickCapture(event: MouseEvent) {
      const target = link(event);
      if (!target || event.defaultPrevented || event.button || event.metaKey || event.shiftKey || event.ctrlKey || event.altKey) return;
      cancelHover();
      intent(row);
      confirmHistory(row.poolAddress);
      destination = row;
      const matches = document.querySelectorAll('main a[href="/coin/' + row.poolAddress + '"]');
      restore = {
        path: location.pathname + location.search, pool: row.poolAddress,
        index: Array.from(matches).indexOf(target),
        positions: ancestors(target).map(el => el.scrollTop),
      };
    },
  };
}

// The board scrolls inside each column. Browser history only restores the document.
export function useCoinList() {
  useEffect(() => {
    destination = undefined;
    const stop = scheduleChartAssets();
    const saved = restore;
    restore = undefined;
    let observer: MutationObserver | undefined;
    let frame = 0;
    if (saved && saved.path === location.pathname + location.search && saved.positions.some(Boolean)) {
      const apply = () => {
        const target = document.querySelectorAll('main a[href="/coin/' + saved.pool + '"]')[saved.index];
        if (!target) return;
        observer?.disconnect();
        frame = requestAnimationFrame(() => {
          ancestors(target).forEach((el, i) => { if (saved.positions[i]) el.scrollTop = saved.positions[i]; });
        });
      };
      observer = new MutationObserver(apply);
      observer.observe(document.body, { childList: true, subtree: true });
      apply();
    }
    document.addEventListener('scroll', cancelHover, true);
    return () => {
      stop();
      document.removeEventListener('scroll', cancelHover, true);
      cancelHover();
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, []);
}
