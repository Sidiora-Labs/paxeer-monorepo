'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AccountApiError } from './account-transport';
import { dataApiUrl } from '@/core/sdk-config';
import { periodWindows, type RollingPeriod } from '@/widgets/leaderboard/period-control';
import type { PortfolioWindow } from './portfolio-transport';

export interface CoinProfit { tokenAddress: string; poolAddress: string; profitRaw: string }
interface Profit { profitRaw: string | null; coins: CoinProfit[]; quality?: string }

const Range = createContext<{ range: PortfolioWindow; setRange: (range: PortfolioWindow) => void } | null>(null);

export function ProfitWindow({ children }: { children: ReactNode }) {
  const [range, setRange] = useState<PortfolioWindow>('1D');
  return <Range.Provider value={{ range, setRange }}>{children}</Range.Provider>;
}

export function useProfit(wallet: string) {
  const shared = useContext(Range);
  const [local, setLocal] = useState<PortfolioWindow>('1D');
  const { range, setRange } = shared ?? { range: local, setRange: setLocal };
  const window = periodWindows[range.toLowerCase() as RollingPeriod];
  const address = wallet.toLowerCase();
  const query = useQuery({
    queryKey: ['trader-profit', address, window],
    queryFn: async ({ signal }): Promise<Profit> => {
      const response = await fetch(dataApiUrl(`/v2/leaderboards/trader/${address}?window=${window}`), { signal, credentials: 'omit' });
      if (!response.ok) throw new AccountApiError(response.status, response.status >= 500 ? 'INTERNAL' : 'UNAVAILABLE');
      const result: Profit = await response.json();
      const amount = (raw: string) => typeof raw === 'string' && /^-?\d{1,156}$/.test(raw);
      if ((result.profitRaw !== null && !amount(result.profitRaw)) || !Array.isArray(result.coins) || result.coins.length > 12 ||
        result.coins.some(coin => !amount(coin.profitRaw) || ![coin.poolAddress, coin.tokenAddress].every(value => /^0x[a-f0-9]{40}$/i.test(value)))) throw new Error('Invalid profit response');
      return result;
    },
    retry: false,
  });
  return { range, setRange, query };
}
