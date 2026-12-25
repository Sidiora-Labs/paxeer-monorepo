'use client';
import { createContext, useContext, type ReactNode } from 'react';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import { useMarketLive } from '@/page-modules/token/market-session-context';
import type { MarketLive } from '@/widgets/coin/trades-table';
import { useEarlyHolderCount, type EarlyHolderCountState } from '@/core/market/use-early-holder-count';
import { tradePreviewStatsEnabled } from '@/page-modules/token/trade-preview';

const TerminalLiveContext = createContext<{ pool: string; live: MarketLive; earlyHolder: EarlyHolderCountState } | null>(null);

/** One market session for the open pair, shared by every terminal panel that needs live fills, price or stream state. */
export function TerminalLiveProvider({ poolAddress, children }: { poolAddress: string; children: ReactNode }) {
  const pool = poolAddress.toLowerCase();
  const detail = usePoolSnapshot(pool);
  const live = useMarketLive(pool, { poolDetail: detail.data });
  const earlyHolder = useEarlyHolderCount({ pool, liveStats: live.state.stats ?? detail.data?.stats ?? null, previews: live.allPreviews, enabled: tradePreviewStatsEnabled() });
  return <TerminalLiveContext.Provider value={{ pool, live, earlyHolder }}>{children}</TerminalLiveContext.Provider>;
}

/** The shared live session for `poolAddress`, or null outside a TerminalLiveProvider for that pool. */
export function useOptionalTerminalLive(poolAddress: string | null): MarketLive | null {
  const value = useContext(TerminalLiveContext);
  if (!value || poolAddress === null || value.pool !== poolAddress.toLowerCase()) return null;
  return value.live;
}

/** The shared live session for `poolAddress`; throws when no TerminalLiveProvider for that pool is mounted above. */
export function useTerminalLive(poolAddress: string): MarketLive {
  const live = useOptionalTerminalLive(poolAddress);
  if (!live) throw new Error(`TerminalLiveProvider for ${poolAddress.toLowerCase()} is not mounted`);
  return live;
}

export function useTerminalEarlyHolderCount(poolAddress: string): EarlyHolderCountState {
  const value = useContext(TerminalLiveContext);
  if (!value || value.pool !== poolAddress.toLowerCase()) throw new Error(`TerminalLiveProvider for ${poolAddress.toLowerCase()} is not mounted`);
  return value.earlyHolder;
}
